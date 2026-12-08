use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io;
use std::path::Path;

use oxc_allocator::Allocator;
use oxc_ast::AstKind;
use oxc_parser::Parser;
use oxc_semantic::{SemanticBuilder, SymbolId};
use oxc_span::{GetSpan, SourceType, Span};
use oxc_syntax::module_record::{ExportExportName, ExportImportName, ImportImportName};
use serde::Serialize;

const MAX_SOURCE_BYTES: usize = 64 * 1024 * 1024;
const MAX_REFERENCES: usize = 128;
/// Reported engine: lexical bindings, explicit relative imports, and members resolved through
/// declared types (`this`, annotated parameters, fields, parameter properties, `new` expressions).
const BACKEND: &str = "oxc-lexical";
const SCOPE: &str =
    "indexed project TypeScript sources, lexical bindings and explicit relative imports/exports";

fn invalid(message: impl std::fmt::Display) -> io::Error {
    io::Error::other(message.to_string())
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Binding {
    Local(SymbolId),
    Reexport(u32),
    /// A class member: the module-local symbol naming the class (its declaration or an import
    /// binding) and the interned member name.
    Member(SymbolId, u32),
}

/// Member names shared by every module of one analysis.
fn intern(name: &str) -> u32 {
    use std::sync::Mutex;
    static NAMES: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut names = NAMES.lock().unwrap_or_else(|e| e.into_inner());
    match names.iter().position(|n| n == name) {
        Some(i) => i as u32,
        None => {
            names.push(name.to_owned());
            (names.len() - 1) as u32
        }
    }
}

/// The symbol a `: T` annotation names, when `T` is a plain identifier reference.
fn annotated(
    scope: &oxc_semantic::Scoping,
    annotation: Option<&oxc_ast::ast::TSTypeAnnotation<'_>>,
) -> Option<SymbolId> {
    use oxc_ast::ast::{TSType, TSTypeName};
    let TSType::TSTypeReference(reference) = &annotation?.type_annotation else {
        return None;
    };
    let TSTypeName::IdentifierReference(name) = &reference.type_name else {
        return None;
    };
    scope.get_reference(name.reference_id.get()?).symbol_id()
}

/// The class symbol of `new C(...)`.
fn constructed(
    scope: &oxc_semantic::Scoping,
    value: Option<&oxc_ast::ast::Expression<'_>>,
) -> Option<SymbolId> {
    use oxc_ast::ast::Expression;
    let Some(Expression::NewExpression(new)) = value else {
        return None;
    };
    let Expression::Identifier(callee) = &new.callee else {
        return None;
    };
    scope.get_reference(callee.reference_id.get()?).symbol_id()
}

#[derive(Clone, Copy)]
struct Hit {
    span: Span,
    write: bool,
}

struct Link {
    source: String,
    name: String,
    binding: Binding,
    upstream_site: Option<Span>,
    equivalent: bool,
}

struct Module {
    source: String,
    /// Constructor parameters that also declare a member: `(class, member name)`.
    parameter_properties: BTreeMap<SymbolId, (SymbolId, u32)>,
    /// Classes and interfaces declared in this module (member owners with a declaration).
    declared_types: BTreeSet<SymbolId>,
    /// Member names used here on a value whose type was not resolved (`x.name`, `{ name }`
    /// in an untyped literal, destructuring): any member with such a name may have uses the
    /// declared-type analysis cannot see.
    unresolved_names: BTreeSet<u32>,
    /// Starts of shorthand properties (`{ name }` in literals and destructuring): TypeScript
    /// also links those identifiers to the property of the object's type.
    shorthands: BTreeSet<u32>,
    occurrences: BTreeMap<Binding, Vec<Hit>>,
    exports: BTreeMap<String, Option<Binding>>,
    links: Vec<Link>,
}

impl Module {
    fn hit(&mut self, binding: Binding, span: Span, write: bool) {
        self.occurrences
            .entry(binding)
            .or_default()
            .push(Hit { span, write });
    }

    fn export(&mut self, name: String, binding: Binding) {
        self.exports
            .entry(name)
            .and_modify(|existing| {
                if *existing != Some(binding) {
                    *existing = None;
                }
            })
            .or_insert(Some(binding));
    }
}

fn export_name(name: &ExportExportName<'_>) -> Option<String> {
    match name {
        ExportExportName::Name(name) => Some(name.name.to_string()),
        ExportExportName::Default(_) => Some("default".into()),
        ExportExportName::Null => None,
    }
}

fn parse(file: &str, source: String) -> io::Result<Module> {
    let arena = Allocator::default();
    let kind = SourceType::from_path(file).map_err(invalid)?;
    let parsed = Parser::new(&arena, &source, kind).parse();
    if parsed.fatal_error || !parsed.diagnostics.is_empty() {
        return Err(invalid(format!(
            "Cannot parse TypeScript source for native impact: {file}"
        )));
    }
    let semantic = SemanticBuilder::new()
        .with_build_nodes(true)
        .build(&parsed.program)
        .semantic;
    let scope = semantic.scoping();
    let mut module = Module {
        source: String::new(),
        parameter_properties: BTreeMap::new(),
        declared_types: BTreeSet::new(),
        unresolved_names: BTreeSet::new(),
        shorthands: BTreeSet::new(),
        occurrences: BTreeMap::new(),
        exports: BTreeMap::new(),
        links: Vec::new(),
    };
    for node in semantic.nodes().iter() {
        match node.kind() {
            AstKind::BindingIdentifier(identifier) => {
                if let Some(id) = identifier.symbol_id.get() {
                    // TypeScript `declarationIsWriteAccess`: variables only with an initializer,
                    // functions only with a body, catch bindings never, other declarations always.
                    let write = match semantic.nodes().parent_kind(node.id()) {
                        AstKind::VariableDeclarator(v) => v.init.is_some(),
                        AstKind::Function(f) => f.body.is_some(),
                        AstKind::CatchParameter(_) => false,
                        _ => true,
                    };
                    module.hit(Binding::Local(id), identifier.span, write);
                }
            }
            AstKind::IdentifierReference(identifier) => {
                if let Some(id) = identifier.reference_id.get() {
                    let reference = scope.get_reference(id);
                    if let Some(symbol) = reference.symbol_id() {
                        // `{ name }` is a ShorthandPropertyAssignment: a declaration TypeScript
                        // reports as a write.
                        let shorthand = matches!(
                            semantic.nodes().parent_kind(node.id()),
                            AstKind::ObjectProperty(p) if p.shorthand
                        );
                        module.hit(
                            Binding::Local(symbol),
                            node.kind().span(),
                            reference.is_write() || shorthand,
                        );
                    }
                }
            }
            _ => {}
        }
    }
    members(&semantic, &mut module);
    let record = &parsed.module_record;
    let root = scope.root_scope_id();
    for import in &record.import_entries {
        let local = match scope
            .get_bindings(root)
            .get(import.local_name.name.as_str())
        {
            Some(&id) => Binding::Local(id),
            None => continue,
        };
        let (name, upstream_site, equivalent) = match &import.import_name {
            ImportImportName::Name(name) => {
                let equivalent = name.name == import.local_name.name;
                (
                    name.name.to_string(),
                    (!equivalent).then_some(name.span),
                    equivalent,
                )
            }
            ImportImportName::Default(_) => ("default".into(), None, false),
            ImportImportName::NamespaceObject => continue,
        };
        module.links.push(Link {
            source: import.module_request.name.to_string(),
            name,
            binding: local,
            upstream_site,
            equivalent,
        });
    }
    for export in &record.local_export_entries {
        if let (Some(name), Some(local)) =
            (export_name(&export.export_name), export.local_name.name())
        {
            if let Some(&symbol) = scope.get_bindings(root).get(local.as_str()) {
                let binding = Binding::Local(symbol);
                module.export(name, binding);
                if let ExportExportName::Name(name) = &export.export_name {
                    module.hit(binding, name.span, false);
                }
            }
        }
    }
    for export in &record.indirect_export_entries {
        if let (Some(name), Some(request), ExportImportName::Name(import)) = (
            export_name(&export.export_name),
            &export.module_request,
            &export.import_name,
        ) {
            let binding = Binding::Reexport(export.span.start);
            let equivalent = name == import.name.as_str();
            module.export(name, binding);
            if let Some(span) = export.export_name.span() {
                module.hit(binding, span, true);
            }
            module.links.push(Link {
                source: request.name.to_string(),
                name: import.name.to_string(),
                binding,
                upstream_site: (!equivalent).then_some(import.span),
                equivalent,
            });
        }
    }
    module.source = source;
    Ok(module)
}

/// Members resolved through declared types: declarations in classes (methods, accessors,
/// fields, parameter properties) and interfaces (property and method signatures), properties
/// of object literals initialising an annotated variable, and `x.member` where `x` is `this`,
/// a parameter or variable annotated with (or initialised by `new`) a class or interface, or a
/// chain of such members. Inheritance, inference and contextual typing are not modelled; a
/// position with no resolved member is refused rather than guessed.
fn members(semantic: &oxc_semantic::Semantic<'_>, module: &mut Module) {
    use oxc_ast::ast::{
        BindingPattern, ClassElement, Expression, MethodDefinitionKind, ObjectPropertyKind,
        PropertyKey, TSSignature,
    };
    use std::collections::HashMap;
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let mut variables: HashMap<SymbolId, SymbolId> = HashMap::new();
    let mut fields: HashMap<(SymbolId, String), SymbolId> = HashMap::new();
    let binding_symbol = |pattern: &BindingPattern<'_>| match pattern {
        BindingPattern::BindingIdentifier(id) => id
            .symbol_id
            .get()
            .map(|s| (s, id.name.to_string(), id.span)),
        _ => None,
    };
    let static_key = |key: &PropertyKey<'_>| match key {
        PropertyKey::StaticIdentifier(k) => Some((k.name.to_string(), k.span)),
        _ => None,
    };
    let mut literals: Vec<(SymbolId, &oxc_ast::ast::ObjectExpression<'_>)> = Vec::new();
    for node in nodes.iter() {
        match node.kind() {
            AstKind::Class(class) => {
                let Some(owner) = class.id.as_ref().and_then(|id| id.symbol_id.get()) else {
                    continue;
                };
                module.declared_types.insert(owner);
                for element in &class.body.body {
                    match element {
                        ClassElement::MethodDefinition(method) => {
                            if method.kind == MethodDefinitionKind::Constructor {
                                for param in &method.value.params.items {
                                    if param.accessibility.is_none() && !param.readonly {
                                        continue;
                                    }
                                    let Some((symbol, name, _)) = binding_symbol(&param.pattern)
                                    else {
                                        continue;
                                    };
                                    // A parameter property is one symbol: the parameter and
                                    // `this.name` are the same member.
                                    module
                                        .parameter_properties
                                        .insert(symbol, (owner, intern(&name)));
                                    if let Some(t) =
                                        annotated(scope, param.type_annotation.as_deref())
                                    {
                                        fields.insert((owner, name), t);
                                    }
                                }
                                continue;
                            }
                            if let (false, Some((name, span))) =
                                (method.computed, static_key(&method.key))
                            {
                                module.hit(
                                    Binding::Member(owner, intern(&name)),
                                    span,
                                    method.value.body.is_some(),
                                );
                            }
                        }
                        ClassElement::PropertyDefinition(field) => {
                            if let (false, Some((name, span))) =
                                (field.computed, static_key(&field.key))
                            {
                                module.hit(
                                    Binding::Member(owner, intern(&name)),
                                    span,
                                    field.value.is_some(),
                                );
                                if let Some(t) = annotated(scope, field.type_annotation.as_deref())
                                    .or_else(|| constructed(scope, field.value.as_ref()))
                                {
                                    fields.insert((owner, name), t);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            AstKind::TSInterfaceDeclaration(interface) => {
                let Some(owner) = interface.id.symbol_id.get() else {
                    continue;
                };
                module.declared_types.insert(owner);
                for signature in &interface.body.body {
                    let (computed, key, annotation) = match signature {
                        TSSignature::TSPropertySignature(p) => {
                            (p.computed, &p.key, p.type_annotation.as_deref())
                        }
                        TSSignature::TSMethodSignature(m) => (m.computed, &m.key, None),
                        _ => continue,
                    };
                    if let (false, Some((name, span))) = (computed, static_key(key)) {
                        module.hit(Binding::Member(owner, intern(&name)), span, false);
                        if let Some(t) = annotated(scope, annotation) {
                            fields.insert((owner, name), t);
                        }
                    }
                }
            }
            AstKind::FormalParameter(param) => {
                if let (Some((symbol, _, _)), Some(t)) = (
                    binding_symbol(&param.pattern),
                    annotated(scope, param.type_annotation.as_deref()),
                ) {
                    variables.insert(symbol, t);
                }
            }
            AstKind::VariableDeclarator(variable) => {
                if let Some((symbol, _, _)) = binding_symbol(&variable.id) {
                    let declared = annotated(scope, variable.type_annotation.as_deref());
                    if let (Some(t), Some(Expression::ObjectExpression(object))) =
                        (declared, variable.init.as_ref())
                    {
                        literals.push((t, object));
                    }
                    if let Some(t) = declared.or_else(|| constructed(scope, variable.init.as_ref()))
                    {
                        variables.insert(symbol, t);
                    }
                }
            }
            _ => {}
        }
    }
    let attributed: BTreeSet<_> = literals.iter().map(|(_, o)| o.span).collect();
    for node in nodes.iter() {
        match node.kind() {
            AstKind::ObjectExpression(object) if !attributed.contains(&object.span) => {
                for property in &object.properties {
                    if let ObjectPropertyKind::ObjectProperty(p) = property {
                        if let Some((name, _)) = static_key(&p.key) {
                            module.unresolved_names.insert(intern(&name));
                        }
                    }
                }
            }
            AstKind::BindingProperty(p) => {
                if let Some((name, _)) = static_key(&p.key) {
                    module.unresolved_names.insert(intern(&name));
                }
                if p.shorthand {
                    module.shorthands.insert(p.key.span().start);
                }
            }
            AstKind::ObjectProperty(p) if p.shorthand => {
                module.shorthands.insert(p.key.span().start);
            }
            AstKind::ComputedMemberExpression(_) | AstKind::TSIndexSignature(_) => {
                // `x[key]` and index signatures can reach any member name.
            }
            _ => {}
        }
    }
    for (owner, object) in literals {
        for property in &object.properties {
            if let ObjectPropertyKind::ObjectProperty(p) = property {
                if let (false, Some((name, span))) = (p.computed, static_key(&p.key)) {
                    module.hit(Binding::Member(owner, intern(&name)), span, true);
                }
            }
        }
    }
    // Every use of a parameter property's parameter is a use of the member.
    let aliases: Vec<_> = module
        .parameter_properties
        .iter()
        .map(|(symbol, (owner, name))| (*symbol, *owner, *name))
        .collect();
    for (symbol, owner, name) in aliases {
        let hits = module
            .occurrences
            .get(&Binding::Local(symbol))
            .cloned()
            .unwrap_or_default();
        for hit in hits {
            module.hit(Binding::Member(owner, name), hit.span, hit.write);
        }
    }
    // `this` inside a class body, through arrow functions but not through other functions.
    let enclosing_class = |id: oxc_semantic::NodeId| -> Option<SymbolId> {
        for (ancestor, node) in nodes.ancestors_enumerated(id) {
            match node.kind() {
                AstKind::Function(_) => {
                    if !matches!(nodes.parent_kind(ancestor), AstKind::MethodDefinition(_)) {
                        return None;
                    }
                }
                AstKind::Class(class) => {
                    return class.id.as_ref().and_then(|c| c.symbol_id.get());
                }
                _ => {}
            }
        }
        None
    };
    fn owner_of(
        expression: &Expression<'_>,
        this: Option<SymbolId>,
        scope: &oxc_semantic::Scoping,
        variables: &std::collections::HashMap<SymbolId, SymbolId>,
        fields: &std::collections::HashMap<(SymbolId, String), SymbolId>,
        depth: usize,
    ) -> Option<SymbolId> {
        if depth > 8 {
            return None;
        }
        match expression {
            Expression::ThisExpression(_) => this,
            Expression::Identifier(id) => id
                .reference_id
                .get()
                .and_then(|r| scope.get_reference(r).symbol_id())
                .and_then(|s| variables.get(&s).copied()),
            Expression::StaticMemberExpression(inner) => {
                let parent = owner_of(&inner.object, this, scope, variables, fields, depth + 1)?;
                fields
                    .get(&(parent, inner.property.name.to_string()))
                    .copied()
            }
            Expression::ParenthesizedExpression(p) => {
                owner_of(&p.expression, this, scope, variables, fields, depth + 1)
            }
            _ => None,
        }
    }
    for node in nodes.iter() {
        let AstKind::StaticMemberExpression(access) = node.kind() else {
            continue;
        };
        let this = enclosing_class(node.id());
        let resolved = owner_of(&access.object, this, scope, &variables, &fields, 0);
        if resolved.is_none() {
            module
                .unresolved_names
                .insert(intern(&access.property.name));
        }
        if let Some(owner) = resolved {
            let write = match nodes.parent_kind(node.id()) {
                AstKind::AssignmentExpression(assign) => assign.left.span() == access.span,
                AstKind::UpdateExpression(update) => update.argument.span() == access.span,
                _ => false,
            };
            module.hit(
                Binding::Member(owner, intern(&access.property.name)),
                access.property.span,
                write,
            );
        }
    }
}

/// Follow import and re-export links from `(file, binding)` to the declaring module.
fn canonical<'a>(
    modules: &'a BTreeMap<String, Module>,
    mut file: &'a str,
    mut binding: Binding,
) -> (&'a str, Binding) {
    for _ in 0..32 {
        let Some(link) = modules[file].links.iter().find(|l| l.binding == binding) else {
            break;
        };
        let Some(target) = relative_target(modules, file, &link.source) else {
            break;
        };
        let Some(Some(export)) = modules[target].exports.get(&link.name) else {
            break;
        };
        file = target;
        binding = *export;
    }
    (file, binding)
}

/// References of the class member at `offset` in `file`, when exactly one member is there.
fn member_references<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    offset: usize,
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    // Only members of a class or interface declared in an indexed source: a type from an
    // unresolved package has no declaration to anchor references to.
    let key = |file: &'a str, binding: Binding| match binding {
        Binding::Member(owner, name) => match canonical(modules, file, Binding::Local(owner)) {
            (f, Binding::Local(s)) if modules[f].declared_types.contains(&s) => {
                Some((f, Binding::Local(s), name))
            }
            _ => None,
        },
        _ => None,
    };
    let mut selected = BTreeSet::new();
    for (binding, hits) in &modules[file].occurrences {
        if hits
            .iter()
            .any(|h| (h.span.start as usize..h.span.end as usize).contains(&offset))
        {
            if let Some(k) = key(file, *binding) {
                selected.insert(k);
            }
        }
    }
    let mut selected = selected.into_iter();
    let wanted = selected
        .next()
        .filter(|_| selected.next().is_none())
        .ok_or_else(|| invalid("No unambiguous lexical TypeScript binding at this position"))?;
    if modules
        .values()
        .any(|m| m.unresolved_names.contains(&wanted.2))
    {
        return Err(invalid(
            "Member has uses whose type the native analysis cannot resolve",
        ));
    }
    let mut refs = BTreeMap::new();
    for (name, module) in modules {
        for (binding, hits) in &module.occurrences {
            if key(name, *binding) != Some(wanted) {
                continue;
            }
            let starts = line_starts(&module.source);
            for hit in hits {
                let offset = hit.span.start as usize;
                let line = starts.partition_point(|start| *start <= offset);
                let column = module.source[starts[line - 1]..offset]
                    .encode_utf16()
                    .count()
                    + 1;
                refs.entry((name.as_str(), line, column))
                    .and_modify(|w| *w |= hit.write)
                    .or_insert(hit.write);
            }
        }
    }
    Ok(refs)
}

fn relative_target<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &str,
    specifier: &str,
) -> Option<&'a str> {
    if !specifier.starts_with("./") && !specifier.starts_with("../") {
        return None;
    }
    let mut parts = file.split('/').collect::<Vec<_>>();
    parts.pop();
    for part in specifier.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    let candidates = if let Some(stem) = path.strip_suffix(".js") {
        vec![format!("{stem}.ts"), format!("{stem}.tsx")]
    } else {
        vec![
            path.clone(),
            format!("{path}.ts"),
            format!("{path}.tsx"),
            format!("{path}/index.ts"),
            format!("{path}/index.tsx"),
        ]
    };
    let mut matches = candidates
        .iter()
        .filter_map(|path| modules.get_key_value(path).map(|(key, _)| key.as_str()));
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

fn line_starts(source: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (offset, ch) in source.char_indices() {
        if ch == '\r' && source.as_bytes().get(offset + 1) == Some(&b'\n') {
            continue;
        }
        if matches!(ch, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            starts.push(offset + ch.len_utf8());
        }
    }
    starts
}

fn cursor(source: &str, line: usize, column: usize) -> Option<usize> {
    let starts = line_starts(source);
    let start = *starts.get(line.checked_sub(1)?)?;
    let end = starts.get(line).copied().unwrap_or(source.len());
    let mut units = column.checked_sub(1)?;
    for (offset, ch) in source[start..end].char_indices() {
        if units < ch.len_utf16() {
            return Some(start + offset);
        }
        units -= ch.len_utf16();
    }
    None
}

#[derive(Serialize, PartialEq, Eq, PartialOrd, Ord)]
struct Reference<'a> {
    file: &'a str,
    line: usize,
    column: usize,
    write: bool,
}

fn impact(
    modules: &BTreeMap<String, Module>,
    file: &str,
    line: usize,
    column: usize,
) -> io::Result<crate::js_json::JsValue> {
    let module = modules
        .get(file)
        .ok_or_else(|| invalid("Select an indexed TypeScript source"))?;
    let offset =
        cursor(&module.source, line, column).ok_or_else(|| invalid("Position outside source"))?;
    let contains = |span: Span| (span.start as usize..span.end as usize).contains(&offset);
    let mut selected: BTreeSet<_> = module
        .occurrences
        .iter()
        .filter_map(|(binding, hits)| {
            hits.iter()
                .any(|hit| contains(hit.span))
                .then_some((file, *binding))
        })
        .collect();
    let mut adjacent: BTreeMap<_, Vec<_>> = BTreeMap::new();
    let mut import_sites: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for (name, module) in modules {
        for link in &module.links {
            if let Some(target) = relative_target(modules, name, &link.source) {
                if let Some(Some(export)) = modules[target].exports.get(&link.name) {
                    let from = (name.as_str(), link.binding);
                    let to = (target, *export);
                    adjacent.entry(to).or_default().push(from);
                    if link.equivalent {
                        adjacent.entry(from).or_default().push(to);
                    }
                    if let Some(span) = link.upstream_site {
                        import_sites
                            .entry(to)
                            .or_default()
                            .push((name.as_str(), Hit { span, write: false }));
                        if name == file && contains(span) {
                            selected.insert(to);
                        }
                    }
                }
            }
        }
    }
    // A parameter property selects its member; any other lexical binding wins over members.
    let properties = &modules[file].parameter_properties;
    if selected
        .iter()
        .any(|(_, b)| matches!(b, Binding::Member(..)))
    {
        selected.retain(|(_, b)| !matches!(b, Binding::Local(s) if properties.contains_key(s)));
    }
    let members_only = selected
        .iter()
        .all(|(_, b)| matches!(b, Binding::Member(..)));
    selected.retain(|(_, b)| !matches!(b, Binding::Member(..)));
    let _ = members_only;
    let refs = if selected.is_empty() {
        member_references(modules, file, offset)?
    } else {
        lexical_references(modules, &adjacent, &import_sites, selected)?
    };
    format(refs)
}

#[allow(clippy::type_complexity)]
fn lexical_references<'a>(
    modules: &'a BTreeMap<String, Module>,
    adjacent: &BTreeMap<(&'a str, Binding), Vec<(&'a str, Binding)>>,
    import_sites: &BTreeMap<(&'a str, Binding), Vec<(&'a str, Hit)>>,
    selected: BTreeSet<(&'a str, Binding)>,
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    let mut selected = selected.into_iter();
    let binding = selected
        .next()
        .filter(|_| selected.next().is_none())
        .ok_or_else(|| invalid("No unambiguous lexical TypeScript binding at this position"))?;
    let mut seen = BTreeSet::new();
    let mut refs = BTreeMap::new();
    let mut pending = VecDeque::from([binding]);
    while let Some(key @ (file, binding)) = pending.pop_front() {
        if !seen.insert(key) {
            continue;
        }
        if let Some(neighbors) = adjacent.get(&key) {
            pending.extend(neighbors);
        }
        let local = modules[file]
            .occurrences
            .get(&binding)
            .into_iter()
            .flatten()
            .map(|hit| (file, *hit));
        if modules[file]
            .occurrences
            .get(&binding)
            .into_iter()
            .flatten()
            .any(|hit| modules[file].shorthands.contains(&hit.span.start))
        {
            return Err(invalid(
                "Binding is also a shorthand property the native analysis cannot type",
            ));
        }
        let imports = import_sites.get(&key).into_iter().flatten().copied();
        for (file, hit) in local.chain(imports) {
            let source = &modules[file].source;
            let starts = line_starts(source);
            let offset = hit.span.start as usize;
            let line = starts.partition_point(|start| *start <= offset);
            let column = source[starts[line - 1]..offset].encode_utf16().count() + 1;
            refs.entry((file, line, column))
                .and_modify(|write| *write |= hit.write)
                .or_insert(hit.write);
        }
    }
    Ok(refs)
}

fn format(refs: BTreeMap<(&str, usize, usize), bool>) -> io::Result<crate::js_json::JsValue> {
    let mut hits: Vec<_> = refs
        .into_iter()
        .map(|((file, line, column), write)| Reference {
            file,
            line,
            column,
            write,
        })
        .collect();
    // `a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column`.
    hits.sort_by(|a, b| {
        crate::collate::locale_compare(a.file, b.file)
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
    });
    // `[...new Set(tests)]`: first appearance in reference order.
    let mut tests: Vec<&str> = Vec::new();
    for hit in &hits {
        let test = [".spec.ts", ".test.ts", ".spec.tsx", ".test.tsx"]
            .iter()
            .any(|suffix| hit.file.ends_with(suffix));
        if test && !tests.contains(&hit.file) {
            tests.push(hit.file);
        }
    }
    use crate::js_json::JsValue;
    let n = |x: usize| JsValue::Number(x as f64);
    let s = |x: &str| JsValue::String(x.to_owned());
    // `symbolImpact` member order: backend, scope, references, total, omitted, tests.
    Ok(JsValue::Object(vec![
        ("backend".into(), s(BACKEND)),
        ("scope".into(), s(SCOPE)),
        (
            "references".into(),
            JsValue::Array(
                hits[..hits.len().min(MAX_REFERENCES)]
                    .iter()
                    .map(|h| {
                        JsValue::Object(vec![
                            ("file".into(), s(h.file)),
                            ("line".into(), n(h.line)),
                            ("column".into(), n(h.column)),
                            ("write".into(), JsValue::Bool(h.write)),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("total".into(), n(hits.len())),
        (
            "omitted".into(),
            n(hits.len().saturating_sub(MAX_REFERENCES)),
        ),
        (
            "tests".into(),
            JsValue::Array(tests.iter().map(|t| s(t)).collect()),
        ),
    ]))
}

pub fn symbol_impact(
    root: &Path,
    file: &str,
    line: usize,
    column: usize,
) -> io::Result<crate::js_json::JsValue> {
    let root = crate::runtime::realpath(root)?;
    let file = std::path::absolute(root.join(file))?;
    let file = file
        .strip_prefix(&root)
        .map_err(|_| invalid("Select an indexed TypeScript source"))?
        .to_str()
        .ok_or_else(|| invalid("Select an indexed TypeScript source"))?
        .replace('\\', "/");
    let mut total = 0;
    let mut modules = BTreeMap::new();
    for name in crate::graph_workspace::visible_sources(&root)? {
        if !(name.ends_with(".ts") || name.ends_with(".tsx")) {
            continue;
        }
        if let Some((source, _)) = crate::graph_workspace::source_snapshot(&root, &name)? {
            total += source.len();
            if total > MAX_SOURCE_BYTES {
                return Err(invalid("Semantic analysis exceeds the workspace budget"));
            }
            modules.insert(name.clone(), parse(&name, source)?);
        }
    }
    impact(&modules, &file, line, column)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lexical_bindings_and_explicit_reexports_do_not_merge_shadowed_names() {
        let modules = [
            (
                "first.ts",
                "export let count = 0; count++;\r\nfunction local(count: number) { return count; }",
            ),
            ("barrel.ts", "export { count as total } from './first.js';"),
            (
                "usage.test.ts",
                "import { total as n } from './barrel';\r\nconst x = '😀'; n;",
            ),
        ]
        .into_iter()
        .map(|(file, source)| (file.into(), parse(file, source.into()).unwrap()))
        .collect();
        let json = |v: crate::js_json::JsValue| -> serde_json::Value {
            serde_json::from_str(&crate::js_json::stringify(&v, "")).unwrap()
        };
        let exported = json(impact(&modules, "first.ts", 1, 12).unwrap());
        assert_eq!(exported["total"], 7);
        assert_eq!(
            json(impact(&modules, "barrel.ts", 1, 21).unwrap())["total"],
            4
        );
        assert_eq!(
            json(impact(&modules, "usage.test.ts", 1, 19).unwrap())["total"],
            2
        );
        assert_eq!(exported["tests"], serde_json::json!(["usage.test.ts"]));
        assert!(exported["references"]
            .as_array()
            .unwrap()
            .iter()
            .any(|hit| hit["file"] == "usage.test.ts" && hit["line"] == 2 && hit["column"] == 17));
        assert_eq!(
            json(impact(&modules, "first.ts", 2, 16).unwrap())["total"],
            2
        );
    }
}
