use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs;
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

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Binding {
    Local(SymbolId),
    Reexport(u32),
    /// An index signature parameter, with its own local identity.
    IndexParameter(u32),
    /// A class member: the module-local symbol naming the class (its declaration or an import
    /// binding) and the interned member name.
    Member(SymbolId, u32),
}

/// Member names shared by every module of one analysis.
static NAME_TABLE: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

fn intern(name: &str) -> u32 {
    let mut names = NAME_TABLE.lock().unwrap_or_else(|e| e.into_inner());
    match names.iter().position(|n| n == name) {
        Some(i) => i as u32,
        None => {
            names.push(name.to_owned());
            (names.len() - 1) as u32
        }
    }
}

/// The name interned as `id`.
fn intern_name(id: u32) -> String {
    let names = NAME_TABLE.lock().unwrap_or_else(|e| e.into_inner());
    names.get(id as usize).cloned().unwrap_or_default()
}

thread_local! {
    /// Return types inferred from `return` statements, by the start of the parameter list.
    static INFERRED: std::cell::RefCell<std::collections::HashMap<u32, Ty>> = Default::default();
}

thread_local! {
    /// Synthetic owners of the object literals without contextual type, by span start.
    static FRESH: std::cell::RefCell<std::collections::HashMap<u32, SymbolId>> = Default::default();
}

thread_local! {
    /// Synthetic owners of the type literals of the module being analysed, by span start.
    static TYPE_LITERALS: std::cell::RefCell<std::collections::HashMap<u32, SymbolId>> =
        Default::default();
}

/// Angular dependency-injection entry points imported in a module: `inject` from
/// `@angular/core` and `TestBed` from `@angular/core/testing`. Both return the instance type of a
/// class token (`inject<T>(token: ProviderToken<T>): T`).
#[derive(Default, Clone, Copy)]
struct Injectors {
    inject: Option<SymbolId>,
    test_bed: Option<SymbolId>,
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

/// Ordered keys of a fresh literal that copies a fully known function return.
enum LiteralPart {
    Own(u32),
    Call(SymbolId),
}

struct Module {
    source: String,
    /// Constructor parameters that also declare a member: `(class, member name)`.
    parameter_properties: BTreeMap<SymbolId, (SymbolId, u32)>,
    /// The declaring identifier of each parameter property.
    parameter_property_sites: BTreeMap<SymbolId, Span>,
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
    /// Imports from a bare specifier whose package is not installed (no `node_modules/<pkg>` or
    /// `node_modules/@types/<pkg>` above the file). TypeScript types them as the error type,
    /// which behaves like `any`: accesses through them are never references.
    absent_imports: BTreeSet<SymbolId>,
    /// `import * as ns from "spec"`: the namespace binding and its specifier.
    namespaces: BTreeMap<SymbolId, String>,
    /// A namespace is complete only when every reference is a direct, read-only named access.
    namespace_sites: BTreeMap<SymbolId, Vec<(String, Hit)>>,
    /// Modules with a complete list of directly exported, unaliased lexical bindings.
    namespace_exports_complete: bool,
    /// Other module routes not modelled by namespace reference search (barrels, import types...).
    namespace_opaque_sources: BTreeSet<String>,
    namespace_opaque_world: bool,
    /// Enum members as lexical symbols (bare names inside their enum's initializers).
    enum_members: BTreeSet<SymbolId>,
    /// Whether this module narrows types (`instanceof`, an anonymous `x is T`).
    narrowing: bool,
    /// Names of the type guards (`x is T`) declared here that may be called from anywhere:
    /// `name` matches identifier calls, `.name` member calls.
    guards: std::collections::HashSet<String>,
    /// Guards confined to this module: non-exported functions whose every reference is a
    /// direct identifier call here. Only identifier calls in this module can reach them.
    local_guards: std::collections::HashSet<String>,
    /// Names called here (identifiers and member names).
    callees: std::collections::HashSet<String>,
    /// Variables narrowed by `x instanceof C` (`any` becomes `C`), by root identifier.
    narrowed_roots: BTreeSet<SymbolId>,
    /// Calls by callee name with the root variables of their arguments: a type guard narrows
    /// its argument.
    /// `None`: an argument rooted elsewhere (`this.x`), narrowed conservatively.
    guard_calls: Vec<(String, Option<Vec<SymbolId>>)>,
    /// Every name read as a property (`a.name`, destructuring keys) or declared as a member or
    /// property signature (classes, interfaces, type literals), whatever its owner: a shorthand
    /// `{ name }` can only link a variable to other property sites through one of these.
    property_names: BTreeSet<u32>,
    /// Members declared by each type: `(owner, name)`.
    declared_members: std::collections::HashSet<(SymbolId, u32)>,
    /// Declared types of members, methods as function types: `(owner, name) -> type`.
    fields: std::collections::HashMap<(SymbolId, String), Ty>,
    /// `extends` of classes and interfaces (module-local symbols).
    extends: std::collections::HashMap<SymbolId, Vec<SymbolId>>,
    /// Type relationships relevant to reference search, including implements. Kept separate
    /// from member lookup: an implements clause is not an inherited runtime property.
    reference_heritage: Vec<(SymbolId, Ty)>,
    /// Types whose members cannot all be listed (global base, index signature, accessors).
    opaque_bases: std::collections::HashSet<SymbolId>,
    /// `type X = …`.
    aliases: std::collections::HashMap<SymbolId, Ty>,
    /// Types of the values bound in this module (variables, parameters, functions).
    values: std::collections::HashMap<SymbolId, Ty>,
    /// Member uses resolved at query time.
    entries: Vec<Entry>,
    /// A declaration that could supply a global array/iterator type under noLib.
    array_globals: bool,
    /// Complete inline discriminated type aliases and the exact variants of proven uses.
    inline_union_peers: BTreeMap<SymbolId, Vec<SymbolId>>,
    proven_union_sites: BTreeMap<u32, Vec<SymbolId>>,
    /// Type literals only reachable through one parameter of an anonymous callback: the span of
    /// that function, outside which no use can have their type (`confined_literals`).
    confined_literals: BTreeMap<SymbolId, Span>,
    /// Type literals only used as the element type of a local array annotation with an empty or
    /// absent initializer: without a global `Array` (noLib) no value of theirs is reachable, so
    /// their members are referenced only inside the annotation (checked at query time).
    nolib_array_literals: BTreeMap<SymbolId, Span>,
    /// Anonymous object literal owners whose explicit members can be enumerated.
    fresh_owners: BTreeSet<SymbolId>,
    /// Plain, non-spreading object literals, with a complete list of own data properties.
    spread_sources: BTreeSet<SymbolId>,
    /// Ordered members of supported spread literals; unknown shapes remain opaque.
    literal_spreads: BTreeMap<SymbolId, Vec<LiteralPart>>,
    /// Functions with a single declaration, no generics/overloads or reassignment.
    spread_functions: BTreeSet<SymbolId>,
    /// Shorthand keys `{ x }` of object literals without contextual type: key start -> owner.
    fresh_keys: std::collections::HashMap<u32, SymbolId>,
    /// Whether `@types/node` is absent for this module (Node globals are then `any`).
    node_absent: bool,
    /// Unshadowed uses of `undefined`.
    undefined_refs: Vec<Span>,
    /// Type references naming no declaration (`Partial<T>`, `Record<…>` under `noLib`): the
    /// oracle groups them by name.
    unresolved_types: Vec<(String, Span)>,
    /// Error symbols for qualified type references in the captured, module-only universe.
    error_qualified_types: Vec<(Vec<String>, Span)>,
    error_qualified_safe: bool,
    /// Closed, non-generic interfaces with required, primitive property signatures.
    primitive_records: BTreeMap<SymbolId, BTreeMap<u32, u8>>,
    /// A single string index signature, without any named member or other signature.
    pure_string_indexes: BTreeSet<SymbolId>,
    /// Single-use annotated parameters cannot have been narrowed by an earlier read.
    single_use_parameters: BTreeSet<SymbolId>,
    /// Unexported const literal tables with only type-query and direct read accesses.
    readonly_tables: BTreeSet<SymbolId>,
    /// Class declarations (usable as values).
    classes: std::collections::HashSet<SymbolId>,
    /// Enums whose members are all literal-valued: the enum object is a declared type whose
    /// members are primitives; as a type it is a union of literals (a primitive).
    enums: std::collections::HashSet<SymbolId>,
    /// Where each unresolved name was recorded (diagnosis with `MANA_IMPACT_DEBUG`, and the
    /// span check of confined type literals).
    unresolved_sites: Vec<(u32, u32)>,
    /// Member reads whose untyped receiver provably keeps its declared type (flow analysis):
    /// no narrowing in the module can retype them.
    flow_any: BTreeSet<u32>,
    /// Absent global type names that a `flow_any` proof assumed (see `flow_proved`).
    flow_assumed: BTreeMap<u32, BTreeSet<String>>,
    /// Global type names declared here: top-level declarations of a script, `declare global`.
    global_types: BTreeSet<String>,
    /// Static members: `(owner, name)`.
    static_members: std::collections::HashSet<(SymbolId, u32)>,
    /// Object literals with no spread and only static or literal keys (no index signature).
    index_free_literals: std::collections::HashSet<SymbolId>,
    /// Enums with a computed (non-constant) member: their members keep their identity as
    /// properties of the enum object, but a qualified type `E.X` is not modelled.
    computed_enums: std::collections::HashSet<SymbolId>,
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

/// Which import specifiers the oracle leaves unresolved, hence typed `any`.
///
/// `symbolImpact` builds its program from the indexed sources alone: fixed compiler options
/// (`NodeNext`, `noLib`), no `tsconfig.json`, and a host whose `fileExists`/`readFile` see only
/// those sources. A bare specifier (`rxjs`, `@angular/core`, `node:fs`, `#internal`) can therefore
/// never reach `node_modules`, `@types` or a `paths`/`baseUrl` mapping: it is unresolved, whether
/// or not the package is installed. The one exception is an ambient `declare module` in an
/// indexed declaration file, which names modules without any lookup: then nothing is absent.
struct Packages {
    enabled: bool,
}

impl Packages {
    fn new(root: &Path, sources: &[String]) -> Self {
        let ambient = sources.iter().any(|name| {
            name.ends_with(".d.ts")
                && fs::read_to_string(root.join(name)).is_ok_and(|t| t.contains("declare module"))
        });
        Packages { enabled: !ambient }
    }

    /// Whether `specifier` is a bare specifier the oracle cannot resolve. Relative and absolute
    /// paths are resolved against the sources by the module links instead.
    fn absent(&self, _file: &str, specifier: &str) -> bool {
        self.enabled
            && !specifier.is_empty()
            && !specifier.starts_with('.')
            && !specifier.starts_with('/')
    }
}

fn parse(file: &str, source: String, packages: &Packages) -> io::Result<Module> {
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
        parameter_property_sites: BTreeMap::new(),
        declared_types: BTreeSet::new(),
        unresolved_names: BTreeSet::new(),
        shorthands: BTreeSet::new(),
        occurrences: BTreeMap::new(),
        exports: BTreeMap::new(),
        links: Vec::new(),
        absent_imports: BTreeSet::new(),
        namespaces: BTreeMap::new(),
        namespace_sites: BTreeMap::new(),
        namespace_exports_complete: false,
        namespace_opaque_sources: BTreeSet::new(),
        namespace_opaque_world: !packages.enabled,
        enum_members: scope
            .symbol_ids()
            .filter(|s| scope.symbol_flags(*s).is_enum_member())
            .collect(),
        narrowing: false,
        guards: Default::default(),
        local_guards: Default::default(),
        callees: Default::default(),
        narrowed_roots: BTreeSet::new(),
        guard_calls: Vec::new(),
        property_names: BTreeSet::new(),
        declared_members: Default::default(),
        fields: Default::default(),
        extends: Default::default(),
        reference_heritage: Vec::new(),
        opaque_bases: Default::default(),
        aliases: Default::default(),
        values: Default::default(),
        entries: Vec::new(),
        array_globals: scope.symbol_names().any(|name| {
            matches!(
                name,
                "Array" | "ReadonlyArray" | "Iterable" | "Iterator" | "IterableIterator" | "Symbol"
            )
        }),
        inline_union_peers: BTreeMap::new(),
        confined_literals: BTreeMap::new(),
        nolib_array_literals: BTreeMap::new(),
        proven_union_sites: BTreeMap::new(),
        fresh_owners: BTreeSet::new(),
        spread_sources: BTreeSet::new(),
        literal_spreads: BTreeMap::new(),
        spread_functions: BTreeSet::new(),
        fresh_keys: Default::default(),
        node_absent: false,
        undefined_refs: Vec::new(),
        unresolved_types: Vec::new(),
        error_qualified_types: Vec::new(),
        error_qualified_safe: false,
        primitive_records: BTreeMap::new(),
        pure_string_indexes: BTreeSet::new(),
        single_use_parameters: BTreeSet::new(),
        readonly_tables: BTreeSet::new(),
        classes: Default::default(),
        enums: Default::default(),
        unresolved_sites: Vec::new(),
        flow_any: BTreeSet::new(),
        flow_assumed: BTreeMap::new(),
        global_types: BTreeSet::new(),
        static_members: Default::default(),
        computed_enums: Default::default(),
        index_free_literals: Default::default(),
    };
    let mut index_query_sites = Vec::new();
    for node in semantic.nodes().iter() {
        match node.kind() {
            AstKind::BindingIdentifier(identifier) => {
                if let Some(id) = identifier.symbol_id.get() {
                    // TypeScript `declarationIsWriteAccess`: variables only with an initializer,
                    // functions only with a body, other declarations (catch bindings included,
                    // as the TypeScript 5.9 reference service reports them) always.
                    // Anything in an ambient context (`declare …`, `declare global`, an ambient
                    // namespace or module) is a write: TypeScript assumes it may come from JS.
                    let ambient = semantic
                        .nodes()
                        .ancestors(node.id())
                        .any(|a| match a.kind() {
                            AstKind::Function(f) => f.declare,
                            AstKind::VariableDeclaration(d) => d.declare,
                            AstKind::Class(c) => c.declare,
                            AstKind::TSGlobalDeclaration(_)
                            | AstKind::TSExternalModuleDeclaration(_) => true,
                            AstKind::TSNamespaceDeclaration(n) => n.declare,
                            _ => false,
                        });
                    let write = ambient
                        || match semantic.nodes().parent_kind(node.id()) {
                            AstKind::VariableDeclarator(v) => v.init.is_some(),
                            AstKind::Function(f) => f.body.is_some(),
                            _ => true,
                        };
                    module.hit(Binding::Local(id), identifier.span, write);
                }
            }
            AstKind::IdentifierReference(identifier) => {
                if let Some(id) = identifier.reference_id.get() {
                    let reference = scope.get_reference(id);
                    if reference.symbol_id().is_none() && identifier.name == "undefined" {
                        module.undefined_refs.push(identifier.span);
                    }
                    if reference.symbol_id().is_none()
                        && matches!(
                            semantic.nodes().parent_kind(node.id()),
                            AstKind::TSTypeReference(r) if r.type_name.span() == identifier.span
                        )
                    {
                        module
                            .unresolved_types
                            .push((identifier.name.to_string(), identifier.span));
                    }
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
            // Index signature parameters are not lexical symbols in Oxc. A simple
            // signature has just its declaration; a direct `typeof parameter` also
            // contributes that exact type-query token. Never merge separate signatures.
            AstKind::TSIndexSignatureName(parameter) => {
                use oxc_ast::ast::{TSType, TSTypeName, TSTypeQueryExprName};
                let AstKind::TSIndexSignature(index) = semantic.nodes().parent_kind(node.id())
                else {
                    continue;
                };
                let key_is_primitive = matches!(
                    parameter.type_annotation.type_annotation,
                    TSType::TSStringKeyword(_)
                        | TSType::TSNumberKeyword(_)
                        | TSType::TSSymbolKeyword(_)
                );
                let direct_query = match &index.type_annotation.type_annotation {
                    TSType::TSTypeQuery(query) if query.type_arguments.is_none() => {
                        match &query.expr_name {
                            TSTypeQueryExprName::IdentifierReference(id)
                                if id.name == parameter.name
                                    && source.get(id.span.start as usize..id.span.end as usize)
                                        == Some(id.name.as_str()) =>
                            {
                                Some(id.span)
                            }
                            _ => None,
                        }
                    }
                    _ => None,
                };
                let value_is_simple = match &index.type_annotation.type_annotation {
                    TSType::TSStringKeyword(_)
                    | TSType::TSNumberKeyword(_)
                    | TSType::TSBooleanKeyword(_)
                    | TSType::TSBigIntKeyword(_)
                    | TSType::TSSymbolKeyword(_)
                    | TSType::TSAnyKeyword(_)
                    | TSType::TSUnknownKeyword(_) => true,
                    TSType::TSTypeReference(reference) => {
                        reference.type_arguments.is_none()
                            && matches!(&reference.type_name, TSTypeName::IdentifierReference(id) if id.name != parameter.name)
                    }
                    _ => false,
                };
                if key_is_primitive && (value_is_simple || direct_query.is_some()) {
                    let start = parameter.span.start as usize;
                    let end = start + parameter.name.len();
                    // The decoded identifier can have a different source spelling. Only admit
                    // exact token spans; escaped identifiers keep the existing refusal.
                    if source.get(start..end) == Some(parameter.name.as_str())
                        && source
                            .get(end..parameter.span.end as usize)
                            .is_some_and(|tail| tail.trim_start().starts_with(':'))
                    {
                        let span = Span::new(start as u32, end as u32);
                        let binding = Binding::IndexParameter(span.start);
                        module.hit(binding, span, true);
                        if let Some(query_span) = direct_query {
                            index_query_sites.push((binding, query_span));
                        }
                    }
                }
            }
            // `x is T`: TypeScript references the parameter `x` of the enclosing signature.
            AstKind::TSTypePredicate(predicate) => {
                let oxc_ast::ast::TSTypePredicateName::Identifier(name) = &predicate.parameter_name
                else {
                    continue;
                };
                let params = semantic
                    .nodes()
                    .ancestors(node.id())
                    .find_map(|n| match n.kind() {
                        AstKind::Function(f) => Some(&f.params),
                        AstKind::ArrowFunctionExpression(f) => Some(&f.params),
                        AstKind::TSMethodSignature(m) => Some(&m.params),
                        AstKind::TSFunctionType(f) => Some(&f.params),
                        _ => None,
                    });
                let symbol = params.and_then(|params| {
                    params.items.iter().find_map(|p| match &p.pattern {
                        oxc_ast::ast::BindingPattern::BindingIdentifier(id)
                            if id.name == name.name =>
                        {
                            id.symbol_id.get()
                        }
                        _ => None,
                    })
                });
                if let Some(symbol) = symbol {
                    module.hit(Binding::Local(symbol), name.span, false);
                }
            }
            _ => {}
        }
    }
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
            ImportImportName::NamespaceObject => {
                if let Binding::Local(symbol) = local {
                    let spec = import.module_request.name.to_string();
                    if packages.absent(file, &spec) {
                        module.absent_imports.insert(symbol);
                    }
                    module.namespaces.insert(symbol, spec);
                }
                continue;
            }
        };
        module.links.push(Link {
            source: import.module_request.name.to_string(),
            name,
            binding: local,
            upstream_site,
            equivalent,
        });
    }
    for link in &module.links {
        if let Binding::Local(symbol) = link.binding {
            if packages.absent(file, &link.source) {
                module.absent_imports.insert(symbol);
            }
        }
    }
    module.node_absent = packages.absent(file, "node:fs");
    collect_error_qualified_types(
        &semantic,
        &mut module,
        packages.enabled && record.has_module_syntax && !file.ends_with(".d.ts"),
    );
    // Injection is typed only when TypeScript can see the package declaring it.
    let injector = |source: &str, name: &str| {
        module.links.iter().find_map(|l| match l.binding {
            Binding::Local(s)
                if l.source == source
                    && l.name == name
                    && l.equivalent
                    && !module.absent_imports.contains(&s) =>
            {
                Some(s)
            }
            _ => None,
        })
    };
    let injectors = Injectors {
        inject: injector("@angular/core", "inject"),
        test_bed: injector("@angular/core/testing", "TestBed"),
    };
    members(&semantic, &mut module, injectors);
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
    // A namespace's export names are not necessarily the identities of the local bindings:
    // aliases, re-exports, merged declarations and default exports require separate semantics.
    module.namespace_exports_complete = record.star_export_entries.is_empty()
        && record.indirect_export_entries.is_empty()
        && !file.ends_with(".d.ts")
        && record.local_export_entries.iter().all(|export| {
            let (Some(name), Some(local)) =
                (export_name(&export.export_name), export.local_name.name())
            else {
                return false;
            };
            if name != local.as_str() {
                return false;
            }
            matches!(module.exports.get(&name), Some(Some(Binding::Local(s)))
                if scope.symbol_declarations(*s).count() == 1
                    && !module.namespaces.contains_key(s)
                    && !module.links.iter().any(|link| link.binding == Binding::Local(*s)))
        });
    for export in record
        .star_export_entries
        .iter()
        .chain(record.indirect_export_entries.iter())
    {
        if let Some(request) = &export.module_request {
            module
                .namespace_opaque_sources
                .insert(request.name.to_string());
        }
    }
    // Do not remove a conservative refusal when another route could hide references to the
    // same export. These routes retain their existing unsupported status, not a guessed match.
    for node in semantic.nodes().iter() {
        use oxc_ast::ast::Expression;
        let literal = match node.kind() {
            AstKind::TSImportType(import) => Some(&import.source),
            AstKind::TSExternalModuleReference(import) => Some(&import.expression),
            AstKind::ImportExpression(import) => match &import.source {
                Expression::StringLiteral(s) => Some(s.as_ref()),
                _ => {
                    module.namespace_opaque_world = true;
                    None
                }
            },
            AstKind::TSGlobalDeclaration(_) | AstKind::TSExportAssignment(_) => {
                module.namespace_opaque_world = true;
                None
            }
            _ => None,
        };
        if let Some(s) = literal {
            match s.value.as_str() {
                Some(spec) => {
                    module.namespace_opaque_sources.insert(spec.to_owned());
                }
                None => module.namespace_opaque_world = true,
            }
        }
    }
    for &symbol in module.namespaces.keys() {
        // A whole namespace passed as a value, a destructuring, a type query on the whole
        // namespace or a computed name can introduce reference sites beyond this simple walk.
        // Only publish sites for imports whose entire use set has been accounted for.
        if scope.symbol_is_mutated(symbol)
            || scope.symbol_declarations(symbol).count() != 1
            || module
                .exports
                .values()
                .any(|binding| *binding == Some(Binding::Local(symbol)))
        {
            continue;
        }
        if let Some(sites) = namespace_sites(&semantic, symbol, &module.absent_imports) {
            module.namespace_sites.insert(symbol, sites);
        }
    }
    // Oxc does not introduce an index signature parameter scope. For a proven direct
    // `typeof parameter` value annotation, TypeScript resolves the token to that parameter,
    // even if an outer binding uses the same spelling. Move only that exact token.
    for (binding, span) in index_query_sites {
        for (key, hits) in &mut module.occurrences {
            if matches!(key, Binding::Local(_)) {
                hits.retain(|hit| hit.span != span);
            }
        }
        module.undefined_refs.retain(|site| *site != span);
        module.hit(binding, span, false);
    }
    module.source = source;
    Ok(module)
}

/// Collect the compiler's error symbols for qualified type names, not runtime property names.
/// No ambient declarations, script globals or unmodelled qualified contexts may contribute.
fn collect_error_qualified_types(
    semantic: &oxc_semantic::Semantic<'_>,
    module: &mut Module,
    enabled: bool,
) {
    use oxc_ast::ast::TSTypeName;
    fn parts<'a>(
        name: &'a TSTypeName<'a>,
        out: &mut Vec<(&'a str, Span)>,
    ) -> Option<&'a oxc_ast::ast::IdentifierReference<'a>> {
        match name {
            TSTypeName::IdentifierReference(id) => {
                out.push((id.name.as_str(), id.span));
                Some(id)
            }
            TSTypeName::QualifiedName(q) => {
                let root = parts(&q.left, out)?;
                out.push((q.right.name.as_str(), q.right.span));
                Some(root)
            }
            _ => None,
        }
    }
    module.error_qualified_safe = enabled;
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    for node in nodes.iter() {
        match node.kind() {
            AstKind::TSGlobalDeclaration(_) | AstKind::TSNamespaceDeclaration(_) => {
                module.error_qualified_safe = false
            }
            AstKind::TSQualifiedName(q) => {
                let mut names = Vec::new();
                let Some(root) = parts(&q.left, &mut names) else {
                    continue;
                };
                let binding = root
                    .reference_id
                    .get()
                    .and_then(|r| scope.get_reference(r).symbol_id());
                if binding.is_some_and(|s| !module.absent_imports.contains(&s)) {
                    continue;
                }
                // Only the outermost qualification is responsible for emitting the prefix chain.
                if matches!(nodes.parent_kind(node.id()), AstKind::TSQualifiedName(_)) {
                    continue;
                }
                if !matches!(nodes.parent_kind(node.id()), AstKind::TSTypeReference(r) if r.type_name.span() == q.span)
                {
                    module.error_qualified_safe = false;
                    continue;
                }
                names.push((q.right.name.as_str(), q.right.span));
                let mut prefix = Vec::new();
                for (i, (name, span)) in names.into_iter().enumerate() {
                    prefix.push(name.to_owned());
                    if i != 0 || binding.is_none() {
                        module.error_qualified_types.push((prefix.clone(), span));
                    }
                }
            }
            _ => {}
        }
    }
}

/// Collect exact uses of one namespace import, with Oxc lexical identity rather than spelling.
/// Initially only read-only dot access and type qualification are admitted. No inference of
/// namespaces through assignment, destructuring, a computed key or an arbitrary expression.
fn namespace_sites(
    semantic: &oxc_semantic::Semantic<'_>,
    symbol: SymbolId,
    absent_imports: &BTreeSet<SymbolId>,
) -> Option<Vec<(String, Hit)>> {
    use oxc_ast::ast::TSTypeName;
    let nodes = semantic.nodes();
    let mut sites = Vec::new();
    for reference in semantic.scoping().get_resolved_references(symbol) {
        let at = reference.node_id();
        let span = nodes.kind(at).span();
        let parent = nodes.parent_id(at);
        let (name, site) = match nodes.kind(parent) {
            AstKind::StaticMemberExpression(access) if access.object.span() == span => {
                // Exclude assignment targets, including nested/destructured targets, and all
                // updates. A read of `ns.x.y` within an assignment can conservatively wait.
                let accessed = access.span;
                if nodes
                    .ancestors(parent)
                    .any(|ancestor| match ancestor.kind() {
                        AstKind::AssignmentExpression(assign) => {
                            let left = assign.left.span();
                            left.start <= accessed.start && accessed.end <= left.end
                        }
                        AstKind::UpdateExpression(update) => {
                            let target = update.argument.span();
                            target.start <= accessed.start && accessed.end <= target.end
                        }
                        AstKind::ForInStatement(_) | AstKind::ForOfStatement(_) => true,
                        _ => false,
                    })
                {
                    return None;
                }
                (access.property.name.to_string(), access.property.span)
            }
            AstKind::TSQualifiedName(qualified) if qualified.left.span() == span => {
                (qualified.right.name.to_string(), qualified.right.span)
            }
            // `x: typeof ns`, or `type T = typeof ns` used only as `x: T`: an immutable
            // parameter of the namespace object type whose uses are complete namespace reads.
            AstKind::TSTypeQuery(query)
                if query.expr_name.span() == span
                    && query.type_arguments.is_none()
                    && matches!(
                        nodes.parent_kind(parent),
                        AstKind::TSTypeAnnotation(_) | AstKind::TSTypeAliasDeclaration(_)
                    ) =>
            {
                if let Some(param) = typed_namespace_parameter(semantic, parent) {
                    sites.extend(namespace_value_sites(semantic, param, absent_imports, 1)?);
                    continue;
                }
                let AstKind::TSTypeAliasDeclaration(alias) = nodes.parent_kind(parent) else {
                    return None;
                };
                if alias.type_parameters.is_some()
                    || alias.declare
                    || alias.type_annotation.span() != query.span
                {
                    return None;
                }
                let alias_symbol = alias.id.symbol_id.get()?;
                if semantic.scoping().symbol_declarations(alias_symbol).count() != 1 {
                    return None;
                }
                for use_ in semantic.scoping().get_resolved_references(alias_symbol) {
                    let reference = nodes.parent_id(use_.node_id());
                    let AstKind::TSTypeReference(r) = nodes.kind(reference) else {
                        return None;
                    };
                    if r.type_arguments.is_some() {
                        return None;
                    }
                    let param = typed_namespace_parameter(semantic, reference)?;
                    sites.extend(namespace_value_sites(semantic, param, absent_imports, 1)?);
                }
                continue;
            }
            AstKind::TSTypeQuery(query) if query.expr_name.span() == span => {
                // The oracle cannot resolve a bare package import. `Missing.Type<typeof ns>`
                // is consequently the error type, not a namespace type that could expose more
                // member references. Admit ONLY this directly nested type argument; a normal
                // `type T = typeof ns` still needs the full namespace type analysis.
                let params_id = nodes.parent_id(parent);
                let AstKind::TSTypeParameterInstantiation(params) = nodes.kind(params_id) else {
                    return None;
                };
                let AstKind::TSTypeReference(reference) = nodes.parent_kind(params_id) else {
                    return None;
                };
                if !params.params.iter().any(|t| t.span() == query.span) {
                    return None;
                }
                let mut name = &reference.type_name;
                while let TSTypeName::QualifiedName(qualified) = name {
                    name = &qualified.left;
                }
                let TSTypeName::IdentifierReference(id) = name else {
                    return None;
                };
                if !id
                    .reference_id
                    .get()
                    .and_then(|r| semantic.scoping().get_reference(r).symbol_id())
                    .is_some_and(|s| absent_imports.contains(&s))
                {
                    return None;
                }
                continue;
            }
            // `const alias = ns`: the alias is the same namespace object; all its uses must
            // themselves be complete namespace reads.
            AstKind::VariableDeclarator(v)
                if v.init.as_ref().is_some_and(|i| i.span() == span)
                    && v.type_annotation.is_none()
                    && matches!(nodes.parent_kind(parent), AstKind::VariableDeclaration(d) if d.kind.is_const()) =>
            {
                let oxc_ast::ast::BindingPattern::BindingIdentifier(id) = &v.id else {
                    return None;
                };
                let alias = id.symbol_id.get()?;
                sites.extend(namespace_value_sites(semantic, alias, absent_imports, 1)?);
                continue;
            }
            _ => return None,
        };
        sites.push((
            name,
            Hit {
                span: site,
                write: false,
            },
        ));
    }
    Some(sites)
}

/// The parameter whose annotation is exactly this type node: `(x: <type>)`, an immutable,
/// required, plain identifier parameter without default.
fn typed_namespace_parameter(
    semantic: &oxc_semantic::Semantic<'_>,
    ty: oxc_semantic::NodeId,
) -> Option<SymbolId> {
    let nodes = semantic.nodes();
    let annotation = nodes.parent_id(ty);
    let AstKind::TSTypeAnnotation(a) = nodes.kind(annotation) else {
        return None;
    };
    if a.type_annotation.span() != nodes.kind(ty).span() {
        return None;
    }
    let AstKind::FormalParameter(p) = nodes.parent_kind(annotation) else {
        return None;
    };
    if p.initializer.is_some() || p.optional || p.accessibility.is_some() || p.readonly {
        return None;
    }
    let oxc_ast::ast::BindingPattern::BindingIdentifier(id) = &p.pattern else {
        return None;
    };
    let symbol = id.symbol_id.get()?;
    let scope = semantic.scoping();
    (scope.symbol_declarations(symbol).count() == 1 && !scope.symbol_is_mutated(symbol))
        .then_some(symbol)
}

/// Uses of a value bound to a namespace object (an alias or a parameter): every use must be a
/// direct, read-only `value.name` access, recorded as a namespace site; anything else refuses.
fn namespace_value_sites(
    semantic: &oxc_semantic::Semantic<'_>,
    symbol: SymbolId,
    absent_imports: &BTreeSet<SymbolId>,
    depth: usize,
) -> Option<Vec<(String, Hit)>> {
    let scope = semantic.scoping();
    if depth > 4
        || scope.symbol_declarations(symbol).count() != 1
        || scope.symbol_is_mutated(symbol)
    {
        return None;
    }
    let nodes = semantic.nodes();
    let mut sites = Vec::new();
    for reference in scope.get_resolved_references(symbol) {
        let at = reference.node_id();
        let span = nodes.kind(at).span();
        let parent = nodes.parent_id(at);
        match nodes.kind(parent) {
            AstKind::StaticMemberExpression(access) if access.object.span() == span => {
                let accessed = access.span;
                if nodes
                    .ancestors(parent)
                    .any(|ancestor| match ancestor.kind() {
                        AstKind::AssignmentExpression(assign) => {
                            let left = assign.left.span();
                            left.start <= accessed.start && accessed.end <= left.end
                        }
                        AstKind::UpdateExpression(update) => {
                            let target = update.argument.span();
                            target.start <= accessed.start && accessed.end <= target.end
                        }
                        AstKind::ForInStatement(_) | AstKind::ForOfStatement(_) => true,
                        _ => false,
                    })
                {
                    return None;
                }
                sites.push((
                    access.property.name.to_string(),
                    Hit {
                        span: access.property.span,
                        write: false,
                    },
                ));
            }
            AstKind::VariableDeclarator(v)
                if v.init.as_ref().is_some_and(|i| i.span() == span)
                    && v.type_annotation.is_none()
                    && matches!(nodes.parent_kind(parent), AstKind::VariableDeclaration(d) if d.kind.is_const()) =>
            {
                let oxc_ast::ast::BindingPattern::BindingIdentifier(id) = &v.id else {
                    return None;
                };
                sites.extend(namespace_value_sites(
                    semantic,
                    id.symbol_id.get()?,
                    absent_imports,
                    depth + 1,
                )?);
            }
            _ => return None,
        }
    }
    Some(sites)
}

/// Members resolved through declared types: declarations in classes (methods, accessors,
/// fields, parameter properties) and interfaces (property and method signatures), properties
/// of object literals initialising an annotated variable, and `x.member` where `x` is `this`,
/// a parameter or variable annotated with (or initialised by `new`) a class or interface, or a
/// chain of such members. Inheritance, inference and contextual typing are not modelled; a
/// position with no resolved member is refused rather than guessed.
/// A type, relative to the module that recorded it, evaluated across modules at query time.
///
/// Only what decides whether a member access names a declared class, interface or type-literal
/// member is modelled. Anything else is `Unknown`, and an `Unknown` use of the queried member's
/// name makes the query refuse instead of guessing.
#[derive(Clone, Debug)]
enum Ty {
    /// A type symbol of this module: class, interface, type literal, alias or import binding.
    Sym(SymbolId),
    /// `any`, or TypeScript's error type for an import of an absent package.
    Any,
    /// A primitive, literal, function value or global non-generic type: its members are never
    /// workspace members.
    Prim,
    /// Nothing the analysis can prove.
    Unknown,
    /// An object literal without contextual type: only its own fresh properties.
    Fresh,
    /// A function type: parameter types and return type.
    Fn(Vec<Ty>, Box<Ty>),
    /// The value bound to a symbol of this module (variable, parameter, function, import).
    Var(SymbolId),
    /// Member `name` of a value of the inner type.
    Prop(Box<Ty>, String),
    /// Element of an array (or `any`) value.
    Elem(Box<Ty>),
    /// A fixed, required tuple, not an ordinary Array (which needs the absent library).
    Tuple(Vec<Ty>),
    /// A positional read/destructuring element from a fixed tuple.
    TupleAt(Box<Ty>, usize),
    /// The remaining fixed tuple after destructuring.
    TupleTail(Box<Ty>, usize),
    /// A readonly tuple, or a tuple with optional elements and/or a final `...E[]` rest (each a
    /// distinct tuple target): its fixed prefix (optional
    /// elements included, read as their element type) and the rest's element type. Only
    /// positional reads and the rest of a destructuring are modelled; `length`, members and
    /// dynamic indexes are unknown (a distinct tuple target from every fixed tuple).
    OpenTuple(Vec<Ty>, Option<Box<Ty>>),
    /// A plain array literal spread in a destructured array under noLib.
    NoLibArraySpread,
    /// Computed access retains the key's type for exact `keyof` lookup.
    Index(Box<Ty>, Box<Ty>),
    /// Computed access with a key declared exactly `number`.
    NumberIndex(Box<Ty>),
    /// Keys of the operand, rather than the operand's object type.
    KeyOf(Box<Ty>),
    /// Result of calling a value of the inner (function) type.
    Apply(Box<Ty>),
    /// Declared type of parameter `index` of a function value.
    Param(Box<Ty>, usize),
    /// Parameter `param` of a callback passed as argument `arg` to a function value.
    Callback(Box<Ty>, usize, usize),
    /// `await` of a value.
    Awaited(Box<Ty>),
    /// An unresolved global name (`JSON`, `Object`, `process`…): the error type under `noLib`.
    Global,
    /// A declared union `A | B | …` (null and undefined removed).
    Union(Vec<Ty>),
    /// A declared intersection `A & B & …`.
    Inter(Vec<Ty>),
    /// `ns.Type` in a type position: the type a namespace exports under that name.
    NsType(Box<Ty>, String),
    /// A qualified name in a type position may name an enum member, never an instance field.
    EnumQualifier(Box<Ty>),
    /// `new C(…)`: an instance of the class value `C` evaluates to.
    Instance(Box<Ty>),
    /// `a ? b : c`, `a ?? b`, `a || b`: the union of two types.
    Either(Box<Ty>, Box<Ty>),
    /// What a callback passed as argument `arg` to a function value must return.
    CallbackReturn(Box<Ty>, usize),
    /// An object literal with spread elements: `any` when one spread operand is `any`
    /// (`getSpreadType`), otherwise the literal's own type (second field).
    Spread(Vec<Ty>, Box<Ty>),
}

/// A [`Ty`] evaluated across modules.
enum Value<'a> {
    /// A declared or imported type, after following imports: `(module, symbol)`.
    Owner(&'a str, SymbolId),
    Any,
    Prim,
    Unknown,
    Fresh,
    Fn(&'a str, Vec<Ty>, Ty),
    Tuple(&'a str, Vec<Ty>),
    /// An open tuple (see `Ty::OpenTuple`): only positional reads and a destructuring rest.
    OpenTuple(&'a str, Vec<Ty>, Option<Ty>),
    /// A class used as a value (its constructor).
    Class(&'a str, SymbolId),
    /// A union of declared types (primitives dropped): each constituent's own members. A
    /// constituent is one type or an intersection of types (several entries).
    Owners(Vec<Vec<(&'a str, SymbolId)>>),
    /// An intersection of declared types: a member is the one constituent declaring it.
    Both(Vec<(&'a str, SymbolId)>),
    /// A module namespace (`import * as ns`): its members are the module's exports.
    Namespace(&'a str),
}

/// Where a member name is declared for a type, following `extends`.
enum Declared<'a> {
    At(&'a str, SymbolId),
    /// Inherited from an absent package: `any`.
    Any,
    /// Not declared, and the type (or a base) cannot list all its members.
    Missing,
    /// Not declared by a type whose members are all listed: no symbol (an error in TypeScript).
    Absent,
}

/// A member read through a typed value (`o.name`) or a key of an object literal whose contextual
/// type is known (`{ name: … }`), resolved at query time.
struct Entry {
    /// The type of `o`, or the contextual type of the literal.
    object: Ty,
    name: u32,
    span: Span,
    write: bool,
    /// An object-literal key (answers itself when its contextual type is `any`).
    key: bool,
}

/// The type an annotation denotes.
fn annotation_ty(scope: &oxc_semantic::Scoping, ty: &oxc_ast::ast::TSType<'_>) -> Ty {
    use oxc_ast::ast::{TSType, TSTypeName};
    match ty {
        TSType::TSTypeReference(reference) => {
            // `ns.Type`: the member type of a namespace value, `any` when the namespace is a
            // global (`NodeJS`) or an unresolved import.
            fn qualified(scope: &oxc_semantic::Scoping, name: &TSTypeName<'_>) -> Ty {
                match name {
                    TSTypeName::IdentifierReference(id) => match id
                        .reference_id
                        .get()
                        .and_then(|r| scope.get_reference(r).symbol_id())
                    {
                        Some(symbol) => Ty::Var(symbol),
                        None => Ty::Any,
                    },
                    TSTypeName::QualifiedName(q) => Ty::NsType(
                        Box::new(qualified(scope, &q.left)),
                        q.right.name.to_string(),
                    ),
                    _ => Ty::Unknown,
                }
            }
            if matches!(reference.type_name, TSTypeName::QualifiedName(_)) {
                return qualified(scope, &reference.type_name);
            }
            let TSTypeName::IdentifierReference(name) = &reference.type_name else {
                return Ty::Unknown;
            };
            let symbol = name
                .reference_id
                .get()
                .and_then(|r| scope.get_reference(r).symbol_id());
            match symbol {
                Some(symbol) => Ty::Sym(symbol),
                // Without the standard library every global type is the error type: `any`.
                None => Ty::Any,
            }
        }
        TSType::TSTypeLiteral(literal) => TYPE_LITERALS
            .with(|t| t.borrow().get(&literal.span.start).copied())
            .map_or(Ty::Unknown, Ty::Sym),
        // Arrays need the global `Array`, absent under `noLib`: elements, methods and iteration
        // are the error type.
        TSType::TSArrayType(_) => Ty::Any,
        TSType::TSTupleType(tuple) => {
            // Fixed required elements make a `Tuple`. Optional elements, a final `...E[]` rest
            // and named members (each another tuple target) make an `OpenTuple` (positional
            // reads only). Any other rest stays unknown.
            use oxc_ast::ast::TSTupleElement;
            enum Slot<'t, 'a> {
                Required(&'t TSType<'a>),
                Optional(&'t TSType<'a>),
                Rest(&'t TSType<'a>),
            }
            fn slot<'t, 'a>(element: &'t TSTupleElement<'a>) -> Option<(Slot<'t, 'a>, bool)> {
                match element {
                    TSTupleElement::TSOptionalType(o) => {
                        Some((Slot::Optional(&o.type_annotation), false))
                    }
                    TSTupleElement::TSRestType(r) => match &r.type_annotation {
                        TSType::TSArrayType(array) => {
                            Some((Slot::Rest(&array.element_type), false))
                        }
                        _ => None,
                    },
                    other => match other.as_ts_type()? {
                        TSType::TSNamedTupleMember(named) => {
                            let (inner, _) = slot(&named.element_type)?;
                            let inner = match inner {
                                Slot::Required(t) if named.optional => Slot::Optional(t),
                                Slot::Required(t) => Slot::Required(t),
                                _ if named.optional => return None,
                                inner => inner,
                            };
                            Some((inner, true))
                        }
                        t => Some((Slot::Required(t), false)),
                    },
                }
            }
            let mut prefix = Vec::new();
            let mut open = false;
            let mut rest = None;
            let count = tuple.element_types.len();
            for (index, element) in tuple.element_types.iter().enumerate() {
                let Some((kind, named)) = slot(element) else {
                    return Ty::Unknown;
                };
                open |= named;
                match kind {
                    Slot::Required(t) => prefix.push(annotation_ty(scope, t)),
                    Slot::Optional(t) => {
                        open = true;
                        prefix.push(annotation_ty(scope, t));
                    }
                    Slot::Rest(t) if index + 1 == count => {
                        open = true;
                        rest = Some(Box::new(annotation_ty(scope, t)));
                    }
                    Slot::Rest(_) => return Ty::Unknown,
                }
            }
            if open && prefix.is_empty() {
                // `[...E[]]` is normalised to the plain array `E[]`, not a tuple; an all-rest
                // named tuple is left unknown as well.
                Ty::Unknown
            } else if open {
                Ty::OpenTuple(prefix, rest)
            } else {
                Ty::Tuple(prefix)
            }
        }
        TSType::TSTypeOperatorType(op)
            if op.operator == oxc_ast::ast::TSTypeOperatorOperator::Keyof =>
        {
            Ty::KeyOf(Box::new(annotation_ty(scope, &op.type_annotation)))
        }
        TSType::TSTypeOperatorType(op)
            if op.operator == oxc_ast::ast::TSTypeOperatorOperator::Readonly =>
        {
            // A readonly tuple is another tuple target (its `length` is not a fixed tuple's):
            // positional reads stay exact, the rest is an `OpenTuple`'s.
            match annotation_ty(scope, &op.type_annotation) {
                Ty::Tuple(items) => Ty::OpenTuple(items, None),
                open @ Ty::OpenTuple(..) => open,
                _ if matches!(op.type_annotation, TSType::TSTupleType(_)) => Ty::Unknown,
                other => other,
            }
        }
        TSType::TSTypeOperatorType(op) => annotation_ty(scope, &op.type_annotation),
        TSType::TSParenthesizedType(p) => annotation_ty(scope, &p.type_annotation),
        TSType::TSUnionType(union) => {
            // `T | null | undefined` is `T` once narrowed, which is how members are read.
            let kept: Vec<_> = union
                .types
                .iter()
                .filter(|t| !matches!(t, TSType::TSNullKeyword(_) | TSType::TSUndefinedKeyword(_)))
                .collect();
            match kept.as_slice() {
                [one] => annotation_ty(scope, one),
                many if many
                    .iter()
                    .all(|t| matches!(annotation_ty(scope, t), Ty::Prim)) =>
                {
                    Ty::Prim
                }
                many => Ty::Union(many.iter().map(|t| annotation_ty(scope, t)).collect()),
            }
        }
        TSType::TSFunctionType(f) => Ty::Fn(
            f.params
                .items
                .iter()
                .map(|p| param_annotation(scope, p))
                .collect(),
            Box::new(annotation_ty(scope, &f.return_type.type_annotation)),
        ),
        // `typeof x`: the type of the value `x`.
        TSType::TSTypeQuery(query) => match &query.expr_name {
            oxc_ast::ast::TSTypeQueryExprName::IdentifierReference(name)
                if query.type_arguments.is_none() =>
            {
                name.reference_id
                    .get()
                    .and_then(|r| scope.get_reference(r).symbol_id())
                    .map_or(Ty::Any, Ty::Var)
            }
            _ => Ty::Unknown,
        },
        // `unknown` has no members until narrowed (narrowing is guarded separately).
        TSType::TSAnyKeyword(_) | TSType::TSUnknownKeyword(_) => Ty::Any,
        // `T["key"]`: the type of member `key` of `T`. Any index of `any` (an unresolved
        // global such as `Parameters<…>` under noLib) is `any`.
        TSType::TSIndexedAccessType(access)
            if matches!(annotation_ty(scope, &access.object_type), Ty::Any) =>
        {
            Ty::Any
        }
        TSType::TSIndexedAccessType(access) => match &access.index_type {
            TSType::TSLiteralType(literal) => match &literal.literal {
                oxc_ast::ast::TSLiteral::StringLiteral(key) => match key.value.as_str() {
                    Some(name) => Ty::Prop(
                        Box::new(annotation_ty(scope, &access.object_type)),
                        name.to_owned(),
                    ),
                    None => Ty::Unknown,
                },
                _ => Ty::Unknown,
            },
            _ => Ty::Unknown,
        },
        TSType::TSIntersectionType(i) => {
            Ty::Inter(i.types.iter().map(|t| annotation_ty(scope, t)).collect())
        }
        TSType::TSStringKeyword(_)
        | TSType::TSNumberKeyword(_)
        | TSType::TSBooleanKeyword(_)
        | TSType::TSBigIntKeyword(_)
        | TSType::TSSymbolKeyword(_)
        | TSType::TSVoidKeyword(_)
        | TSType::TSNeverKeyword(_)
        | TSType::TSNullKeyword(_)
        | TSType::TSUndefinedKeyword(_)
        | TSType::TSObjectKeyword(_)
        | TSType::TSLiteralType(_)
        | TSType::TSTemplateLiteralType(_) => Ty::Prim,
        _ => Ty::Unknown,
    }
}

fn optional_annotation(
    scope: &oxc_semantic::Scoping,
    annotation: Option<&oxc_ast::ast::TSTypeAnnotation<'_>>,
) -> Option<Ty> {
    annotation.map(|a| annotation_ty(scope, &a.type_annotation))
}

fn param_annotation(scope: &oxc_semantic::Scoping, p: &oxc_ast::ast::FormalParameter<'_>) -> Ty {
    optional_annotation(scope, p.type_annotation.as_deref()).unwrap_or(Ty::Unknown)
}

/// An `async` function returns a `Promise` and a generator an iterator: without the standard
/// library (the language service runs with `noLib`), both are the error type, so `any`.
fn settled(is_async: bool, generator: bool, t: Ty) -> Ty {
    match t {
        Ty::Fn(params, _) if is_async || generator => Ty::Fn(params, Box::new(Ty::Any)),
        t => t,
    }
}

/// `(params) => return`, from a function's own annotations.
fn function_ty(
    scope: &oxc_semantic::Scoping,
    params: &oxc_ast::ast::FormalParameters<'_>,
    returns: Option<&oxc_ast::ast::TSTypeAnnotation<'_>>,
) -> Ty {
    Ty::Fn(
        params
            .items
            .iter()
            .map(|p| param_annotation(scope, p))
            .collect(),
        Box::new(
            optional_annotation(scope, returns)
                .or_else(|| INFERRED.with(|i| i.borrow().get(&params.span.start).cloned()))
                .unwrap_or(Ty::Unknown),
        ),
    )
}

/// A nullish assignment of a matching literal into a local, explicitly typed dictionary.
/// The result has the index signature's value type: the existing value and the new literal
/// have the same contextual declaration. Require proof of the complete literal shape rather
/// than silently treating every contextual object as its annotation.
fn nullish_record_owner(
    semantic: &oxc_semantic::Semantic<'_>,
    assign: &oxc_ast::ast::AssignmentExpression<'_>,
) -> Option<SymbolId> {
    use oxc_ast::ast::{
        AssignmentOperator, AssignmentTarget, Expression, ObjectPropertyKind, PropertyKey,
        PropertyKind, TSSignature, TSType, TSTypeName,
    };
    if assign.operator != AssignmentOperator::LogicalNullish {
        return None;
    }
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let symbol = |e: &Expression<'_>| match e.without_parentheses() {
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id()),
        _ => None,
    };
    let AssignmentTarget::ComputedMemberExpression(access) = &assign.left else {
        return None;
    };
    let dictionary = symbol(&access.object)?;
    let declaration = scope.symbol_declaration(dictionary);
    let AstKind::VariableDeclarator(variable) = nodes.kind(declaration) else {
        return None;
    };
    // A non-exported const cannot be reassigned. TypeScript only narrows `table[key]` from
    // references in the same function body, so other uses elsewhere (an alias at module level,
    // another function) cannot change this read's type. Script globals and augmented
    // namespaces are deliberately excluded.
    let function_of = |at: oxc_semantic::NodeId| {
        nodes.ancestors(at).find_map(|n| {
            matches!(
                n.kind(),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
            .then_some(n.id())
        })
    };
    let Expression::Identifier(table_ref) = access.object.without_parentheses() else {
        return None;
    };
    let site_function = function_of(scope.get_reference(table_ref.reference_id.get()?).node_id());
    let isolated = site_function.is_some()
        && scope.get_resolved_references(dictionary).all(|r| {
            r.node_id()
                == scope
                    .get_reference(table_ref.reference_id.get().unwrap())
                    .node_id()
                || function_of(r.node_id()) != site_function
        });
    if !nodes
        .program()
        .body
        .iter()
        .any(|s| s.is_module_declaration())
        || scope.symbol_declarations(dictionary).count() != 1
        || scope.symbol_is_mutated(dictionary)
        || !isolated
        || !matches!(nodes.parent_kind(declaration), AstKind::VariableDeclaration(v) if v.kind.is_const())
        || nodes.ancestors(declaration).any(|n| {
            matches!(
                n.kind(),
                AstKind::ExportNamedDeclaration(_)
                    | AstKind::TSNamespaceDeclaration(_)
                    | AstKind::TSGlobalDeclaration(_)
            )
        })
        || !matches!(&variable.init, Some(Expression::ObjectExpression(o)) if o.properties.is_empty())
    {
        return None;
    }
    let TSType::TSTypeLiteral(map) = &variable.type_annotation.as_ref()?.type_annotation else {
        return None;
    };
    let [TSSignature::TSIndexSignature(index)] = map.members.as_slice() else {
        return None;
    };
    if index.readonly
        || index.r#static
        || !matches!(
            index.parameter.type_annotation.type_annotation,
            TSType::TSStringKeyword(_)
        )
    {
        return None;
    }
    // Only a string literal or an unmodified, explicitly string-typed parameter is proven to
    // select the string index. An arbitrary computed expression may select something else.
    if !matches!(&access.expression, Expression::StringLiteral(_)) {
        let key = symbol(&access.expression)?;
        let AstKind::FormalParameter(parameter) = nodes.kind(scope.symbol_declaration(key)) else {
            return None;
        };
        if scope.symbol_declarations(key).count() != 1
            || scope.symbol_is_mutated(key)
            || parameter.optional
            || parameter.initializer.is_some()
            || !matches!(
                parameter
                    .type_annotation
                    .as_ref()
                    .map(|a| &a.type_annotation),
                Some(TSType::TSStringKeyword(_))
            )
        {
            return None;
        }
    }
    let TSType::TSTypeReference(reference) = &index.type_annotation.type_annotation else {
        return None;
    };
    let TSTypeName::IdentifierReference(name) = &reference.type_name else {
        return None;
    };
    let owner = scope.get_reference(name.reference_id.get()?).symbol_id()?;
    let AstKind::TSInterfaceDeclaration(interface) = nodes.kind(scope.symbol_declaration(owner))
    else {
        return None;
    };
    if reference.type_arguments.is_some()
        || scope.symbol_declarations(owner).count() != 1
        || interface.type_parameters.is_some()
        || !interface.extends.is_empty()
        || interface.declare
    {
        return None;
    }
    let Expression::ObjectExpression(literal) = assign.right.without_parentheses() else {
        return None;
    };
    // The result is `NonNullable<table[key]> | <literal>`. Every interface property must also
    // be a key of the literal, so that each interface member read through the result is a
    // property of both constituents (its reference family joins the contextually typed key).
    // Extra literal keys are excess properties: reads of them name no interface member. The
    // value expressions do not change member identity.
    if literal.properties.len() < interface.body.body.len() || literal.properties.is_empty() {
        return None;
    }
    let mut fields = BTreeMap::new();
    for member in &interface.body.body {
        let TSSignature::TSPropertySignature(property) = member else {
            return None;
        };
        let PropertyKey::StaticIdentifier(key) = &property.key else {
            return None;
        };
        if property.optional || property.readonly || property.computed || key.name == "__proto__" {
            return None;
        }
        let kind = match &property.type_annotation.as_ref()?.type_annotation {
            TSType::TSNumberKeyword(_) => 0,
            TSType::TSStringKeyword(_) => 1,
            TSType::TSBooleanKeyword(_) => 2,
            _ => return None,
        };
        if fields.insert(key.name.as_str(), kind).is_some() {
            return None;
        }
    }
    let mut seen = BTreeSet::new();
    for item in &literal.properties {
        let ObjectPropertyKind::ObjectProperty(property) = item else {
            return None;
        };
        let PropertyKey::StaticIdentifier(key) = &property.key else {
            return None;
        };
        if property.computed
            || property.method
            || property.shorthand
            || property.kind != PropertyKind::Init
            || key.name == "__proto__"
        {
            return None;
        }
        if !seen.insert(key.name.as_str()) {
            return None;
        }
        fields.remove(key.name.as_str());
    }
    fields.is_empty().then_some(owner)
}

/// The type of an expression, deferred to query time where it crosses modules.
fn expression_ty(
    e: &oxc_ast::ast::Expression<'_>,
    this: Option<SymbolId>,
    semantic: &oxc_semantic::Semantic<'_>,
    injectors: Injectors,
) -> Ty {
    use oxc_ast::ast::{Argument, ChainElement, Expression};
    let scope = semantic.scoping();
    let again = |e: &Expression<'_>| expression_ty(e, this, semantic, injectors);
    let symbol = |id: &oxc_ast::ast::IdentifierReference<'_>| {
        id.reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
    };
    let call = |call: &oxc_ast::ast::CallExpression<'_>| -> Ty {
        // `inject(C)` / `TestBed.inject(C)`: the instance type of the token (checked at query time).
        if call.arguments.len() == 1 && call.type_arguments.is_none() {
            let injector = match &call.callee {
                Expression::Identifier(callee) => {
                    injectors.inject.is_some() && symbol(callee) == injectors.inject
                }
                Expression::StaticMemberExpression(member) => {
                    member.property.name == "inject"
                        && matches!(&member.object, Expression::Identifier(object)
                            if injectors.test_bed.is_some() && symbol(object) == injectors.test_bed)
                }
                _ => false,
            };
            if injector {
                if let Argument::Identifier(token) = &call.arguments[0] {
                    return symbol(token).map_or(Ty::Unknown, Ty::Sym);
                }
            }
        }
        Ty::Apply(Box::new(again(&call.callee)))
    };
    match e {
        Expression::ThisExpression(_) => this.map_or(Ty::Unknown, Ty::Sym),
        Expression::Identifier(id) => match symbol(id) {
            Some(s) => Ty::Var(s),
            None if id.name == "undefined" => Ty::Prim,
            // Unresolved globals (`console`, `JSON`, `process`…).
            None => Ty::Global,
        },
        Expression::StaticMemberExpression(m) => {
            Ty::Prop(Box::new(again(&m.object)), m.property.name.to_string())
        }
        Expression::ComputedMemberExpression(m) => match &m.expression {
            Expression::StringLiteral(key) => match key.value.as_str() {
                Some(k) => Ty::Prop(Box::new(again(&m.object)), k.to_owned()),
                None => Ty::Unknown,
            },
            Expression::NumericLiteral(n)
                if n.value >= 0.0 && n.value.fract() == 0.0 && n.value <= u32::MAX as f64 =>
            {
                Ty::TupleAt(Box::new(again(&m.object)), n.value as usize)
            }
            // A key whose declared type is exactly `number` (an immutable parameter annotated
            // `number`): no literal type can select a tuple element through it.
            Expression::Identifier(key)
                if symbol(key).is_some_and(|k| {
                    let scope = semantic.scoping();
                    scope.symbol_declarations(k).count() == 1
                        && !scope.symbol_is_mutated(k)
                        && matches!(semantic.nodes().kind(scope.symbol_declaration(k)),
                            AstKind::FormalParameter(p) if p.initializer.is_none() && !p.optional
                                && matches!(p.type_annotation.as_ref().map(|a| &a.type_annotation),
                                    Some(oxc_ast::ast::TSType::TSNumberKeyword(_))))
                }) =>
            {
                Ty::NumberIndex(Box::new(again(&m.object)))
            }
            _ => Ty::Index(Box::new(again(&m.object)), Box::new(again(&m.expression))),
        },
        Expression::CallExpression(c) => call(c),
        Expression::ChainExpression(chain) => match &chain.expression {
            ChainElement::CallExpression(c) => call(c),
            ChainElement::StaticMemberExpression(m) => {
                Ty::Prop(Box::new(again(&m.object)), m.property.name.to_string())
            }
            ChainElement::ComputedMemberExpression(m) => Ty::Elem(Box::new(again(&m.object))),
            ChainElement::TSNonNullExpression(n) => again(&n.expression),
            _ => Ty::Unknown,
        },
        Expression::NewExpression(n) => match &n.callee {
            Expression::Identifier(callee) => match symbol(callee) {
                Some(s) => Ty::Instance(Box::new(Ty::Var(s))),
                None => Ty::Any,
            },
            callee => Ty::Instance(Box::new(again(callee))),
        },
        // `import()` is a `Promise`; without lib declarations the oracle types it as `any`.
        Expression::ImportExpression(_) => Ty::Any,
        Expression::ParenthesizedExpression(p) => again(&p.expression),
        Expression::TSNonNullExpression(n) => again(&n.expression),
        Expression::TSSatisfiesExpression(s) => again(&s.expression),
        Expression::TSAsExpression(a) => match &a.type_annotation {
            oxc_ast::ast::TSType::TSTypeReference(r) if matches!(&r.type_name, oxc_ast::ast::TSTypeName::IdentifierReference(n) if n.name == "const") => {
                again(&a.expression)
            }
            t => annotation_ty(scope, t),
        },
        Expression::TSTypeAssertion(a) => annotation_ty(scope, &a.type_annotation),
        Expression::AwaitExpression(a) => Ty::Awaited(Box::new(again(&a.argument))),
        // `a = b` is `b`; `a ??= b` / `a ||= b` is either side; `a &&= b` keeps `b`.
        Expression::AssignmentExpression(assign) => {
            use oxc_ast::ast::{AssignmentOperator, AssignmentTarget};
            let left = match &assign.left {
                AssignmentTarget::AssignmentTargetIdentifier(i) => match symbol(i) {
                    Some(s) => Ty::Var(s),
                    None => Ty::Any,
                },
                AssignmentTarget::StaticMemberExpression(m) => {
                    Ty::Prop(Box::new(again(&m.object)), m.property.name.to_string())
                }
                AssignmentTarget::ComputedMemberExpression(m) => {
                    Ty::Elem(Box::new(again(&m.object)))
                }
                _ => Ty::Unknown,
            };
            match assign.operator {
                AssignmentOperator::Assign | AssignmentOperator::LogicalAnd => again(&assign.right),
                AssignmentOperator::LogicalNullish | AssignmentOperator::LogicalOr => {
                    if let Some(owner) = nullish_record_owner(semantic, assign) {
                        Ty::Sym(owner)
                    } else {
                        Ty::Either(Box::new(left), Box::new(again(&assign.right)))
                    }
                }
                _ => Ty::Prim,
            }
        }
        Expression::ConditionalExpression(c) => Ty::Either(
            Box::new(again(&c.consequent)),
            Box::new(again(&c.alternate)),
        ),
        // `a && b` keeps only the falsy part of `a` (never `any`), so members resolve on `b`.
        Expression::LogicalExpression(l) if l.operator == oxc_ast::ast::LogicalOperator::And => {
            again(&l.right)
        }
        Expression::LogicalExpression(l) => {
            Ty::Either(Box::new(again(&l.left)), Box::new(again(&l.right)))
        }
        Expression::StringLiteral(_)
        | Expression::NumericLiteral(_)
        | Expression::BooleanLiteral(_)
        | Expression::NullLiteral(_)
        | Expression::BigIntLiteral(_)
        | Expression::RegExpLiteral(_)
        | Expression::TemplateLiteral(_)
        | Expression::UnaryExpression(_)
        | Expression::BinaryExpression(_)
        | Expression::UpdateExpression(_) => Ty::Prim,
        Expression::ArrayExpression(_) => Ty::Any,
        Expression::ArrowFunctionExpression(f) => settled(
            f.r#async,
            false,
            function_ty(scope, &f.params, f.return_type.as_deref()),
        ),
        Expression::FunctionExpression(f) => settled(
            f.r#async,
            f.generator,
            function_ty(scope, &f.params, f.return_type.as_deref()),
        ),
        Expression::ObjectExpression(o) => {
            let own = FRESH
                .with(|f| f.borrow().get(&o.span.start).copied())
                .map_or(Ty::Unknown, Ty::Sym);
            let spreads: Vec<Ty> = o
                .properties
                .iter()
                .filter_map(|p| match p {
                    oxc_ast::ast::ObjectPropertyKind::SpreadProperty(s) => Some(again(&s.argument)),
                    _ => None,
                })
                .collect();
            if spreads.is_empty() {
                own
            } else {
                Ty::Spread(spreads, Box::new(own))
            }
        }
        _ => Ty::Unknown,
    }
}

/// Whether a contextual type is "none" (`Fresh`), possibly through members or elements of it.
fn fresh_rooted(t: &Ty) -> bool {
    match t {
        Ty::Fresh => true,
        Ty::Prop(inner, _) | Ty::Elem(inner) => fresh_rooted(inner),
        _ => false,
    }
}

/// Type the bindings of a destructuring pattern whose value has type `t`; record each key read as
/// a member use (its start in `keys`).
fn bind_pattern(
    module: &mut Module,
    pattern: &oxc_ast::ast::BindingPattern<'_>,
    t: Ty,
    keys: &mut std::collections::HashSet<u32>,
) {
    use oxc_ast::ast::{BindingPattern, PropertyKey};
    match pattern {
        BindingPattern::BindingIdentifier(id) => {
            if let Some(symbol) = id.symbol_id.get() {
                module.values.insert(symbol, t);
            }
        }
        BindingPattern::AssignmentPattern(a) => bind_pattern(module, &a.left, t, keys),
        BindingPattern::ArrayPattern(array) => {
            for (i, element) in array.elements.iter().enumerate() {
                if let Some(element) = element {
                    bind_pattern(module, element, Ty::TupleAt(Box::new(t.clone()), i), keys);
                }
            }
            if let Some(rest) = &array.rest {
                if let BindingPattern::BindingIdentifier(id) = &rest.argument {
                    if let Some(symbol) = id.symbol_id.get() {
                        module.values.insert(
                            symbol,
                            Ty::TupleTail(Box::new(t.clone()), array.elements.len()),
                        );
                    }
                }
            }
        }
        BindingPattern::ObjectPattern(object) => {
            for property in &object.properties {
                let PropertyKey::StaticIdentifier(key) = &property.key else {
                    continue;
                };
                if property.computed {
                    continue;
                }
                keys.insert(key.span.start);
                // A shorthand key also declares the variable: TypeScript reports it as a write.
                module.entries.push(Entry {
                    object: t.clone(),
                    name: intern(&key.name),
                    span: key.span,
                    write: property.shorthand,
                    key: false,
                });
                let member = Ty::Prop(Box::new(t.clone()), key.name.to_string());
                bind_pattern(module, &property.value, member, keys);
            }
        }
    }
}

/// A numeric constant expression of this enum. The earlier bindings are established by Oxc,
/// not by spelling. We need the member identity and its primitive type, not its numeric value.
fn enum_numeric(
    expression: &oxc_ast::ast::Expression<'_>,
    scope: &oxc_semantic::Scoping,
    earlier: &BTreeSet<SymbolId>,
    depth: usize,
) -> bool {
    use oxc_ast::ast::Expression;
    use oxc_syntax::operator::{BinaryOperator as B, UnaryOperator as U};
    if depth > 32 {
        return false;
    }
    let nested = |e| enum_numeric(e, scope, earlier, depth + 1);
    match expression {
        Expression::NumericLiteral(_) => true,
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
            .is_some_and(|s| earlier.contains(&s)),
        Expression::ParenthesizedExpression(p) => nested(&p.expression),
        Expression::UnaryExpression(u) => {
            matches!(u.operator, U::UnaryPlus | U::UnaryNegation | U::BitwiseNot)
                && nested(&u.argument)
        }
        Expression::BinaryExpression(b) => {
            matches!(
                b.operator,
                B::Addition
                    | B::Subtraction
                    | B::Multiplication
                    | B::Division
                    | B::Remainder
                    | B::Exponential
                    | B::ShiftLeft
                    | B::ShiftRight
                    | B::ShiftRightZeroFill
                    | B::BitwiseOR
                    | B::BitwiseXOR
                    | B::BitwiseAnd
            ) && nested(&b.left)
                && nested(&b.right)
        }
        _ => false,
    }
}

/// The value/namespace path preceding the last identifier of a qualified type name.
fn qualifier_value(scope: &oxc_semantic::Scoping, name: &oxc_ast::ast::TSTypeName<'_>) -> Ty {
    use oxc_ast::ast::TSTypeName;
    match name {
        TSTypeName::IdentifierReference(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
            .map_or(Ty::Any, Ty::Var),
        TSTypeName::QualifiedName(q) => Ty::Prop(
            Box::new(qualifier_value(scope, &q.left)),
            q.right.name.to_string(),
        ),
        _ => Ty::Unknown,
    }
}

/// A type name in an extends/implements clause, resolved in the same captured-source
/// universe as ordinary annotations. It describes declaration identity, not substitution.
fn heritage_type(scope: &oxc_semantic::Scoping, name: &oxc_ast::ast::TSTypeName<'_>) -> Ty {
    use oxc_ast::ast::TSTypeName;
    match name {
        TSTypeName::IdentifierReference(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
            .map_or(Ty::Any, Ty::Sym),
        TSTypeName::QualifiedName(q) => Ty::NsType(
            Box::new(qualifier_value(scope, &q.left)),
            q.right.name.to_string(),
        ),
        _ => Ty::Unknown,
    }
}

/// Resolve a positive guard at the first straight-line statement of its true branch.
/// The parameter must have an explicit any/unknown type, no reassignment and no earlier
/// references. No inference is made across a nested branch, closure, later statement or
/// call argument. All unproved sites retain the existing conservative narrowing guards.
fn guarded_owner(
    semantic: &oxc_semantic::Semantic<'_>,
    access: oxc_semantic::NodeId,
    object: &oxc_ast::ast::Expression<'_>,
) -> Option<SymbolId> {
    use oxc_ast::ast::{BindingPattern, Expression, TSType, TSTypeName};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let symbol = |e: &Expression<'_>| match e.without_parentheses() {
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id()),
        _ => None,
    };
    let Some(root) = symbol(object) else {
        return nodes.ancestors(access).find_map(|ancestor| {
            let AstKind::IfStatement(test) = ancestor.kind() else {
                return None;
            };
            let (span, target) = complete_this_guard(semantic, ancestor.id(), test)?;
            (span == nodes.kind(access).span()).then_some(target)
        });
    };
    let parameter = scope.symbol_declaration(root);
    if scope.symbol_declarations(root).count() != 1 || scope.symbol_is_mutated(root) {
        return None;
    }
    let untyped_parameter = |s| {
        let AstKind::FormalParameter(p) = nodes.kind(scope.symbol_declaration(s)) else {
            return false;
        };
        scope.symbol_declarations(s).count() == 1
            && !scope.symbol_is_mutated(s)
            && p.initializer.is_none()
            && !p.optional
            && matches!(
                p.type_annotation.as_ref().map(|a| &a.type_annotation),
                Some(TSType::TSAnyKeyword(_) | TSType::TSUnknownKeyword(_))
            )
    };
    if !untyped_parameter(root) {
        // A straight-line immutable alias of an untyped formal parameter starts with
        // that same untyped value. Never generalise to a previously narrowed initializer.
        let AstKind::VariableDeclarator(alias) = nodes.kind(parameter) else {
            return None;
        };
        let init = alias.init.as_ref()?;
        let original = symbol(init)?;
        let declaration = nodes.parent_id(parameter);
        if alias.type_annotation.is_some()
            || !matches!(nodes.kind(declaration), AstKind::VariableDeclaration(v) if v.kind.is_const())
            || !matches!(nodes.parent_kind(declaration), AstKind::FunctionBody(_))
            || !untyped_parameter(original)
            || scope
                .get_resolved_references(original)
                .any(|r| nodes.kind(r.node_id()).span().start < init.span().start)
        {
            return None;
        }
        let original_function = nodes
            .ancestors(scope.symbol_declaration(original))
            .find_map(|n| {
                matches!(
                    n.kind(),
                    AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                )
                .then_some(n.id())
            });
        let alias_function = nodes.ancestors(parameter).find_map(|n| {
            matches!(
                n.kind(),
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            )
            .then_some(n.id())
        });
        if original_function.is_none() || original_function != alias_function {
            return None;
        }
    }
    let enclosing_function = |at| {
        nodes.ancestors(at).find_map(|n| match n.kind() {
            AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => Some(n.id()),
            _ => None,
        })
    };
    if enclosing_function(parameter) != enclosing_function(access) {
        return None;
    }
    let mut child = nodes.kind(access).span();
    let mut statement = false;
    let mut found = None;
    for parent in nodes.ancestors(access) {
        // Walk actual AST parents, including equal-span wrappers. Never skip an intervening
        // conditional, short-circuit expression, nested function or other flow boundary.
        let span = parent.kind().span();
        match parent.kind() {
            AstKind::ParenthesizedExpression(_)
            | AstKind::TSNonNullExpression(_)
            | AstKind::BinaryExpression(_)
                if !statement => {}
            AstKind::AssignmentExpression(a)
                if !statement
                    && a.right.span() == child
                    && matches!(
                        a.left,
                        oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(_)
                    ) => {}
            AstKind::CallExpression(c) if !statement && c.callee.span() == child => {}
            AstKind::ReturnStatement(_) | AstKind::ExpressionStatement(_) if !statement => {
                statement = true;
            }
            AstKind::BlockStatement(block)
                if statement && block.body.first().is_some_and(|s| s.span() == child) => {}
            AstKind::IfStatement(test) if statement && test.consequent.span() == child => {
                found = Some((parent.id(), test));
                break;
            }
            _ => return None,
        }
        child = span;
    }
    let (guard_id, guard) = found?;
    // The guard itself must be a statement in the parameter's function, not in an outer
    // conditional/loop. Earlier references may have narrowed an untyped parameter already.
    if !matches!(nodes.parent_kind(guard_id), AstKind::FunctionBody(_))
        || scope.get_resolved_references(root).any(|r| {
            let start = nodes.kind(r.node_id()).span().start;
            start < guard.span.start
                || (guard.test.span().end <= start && start < object.span().start)
        })
    {
        return None;
    }
    let (target, instance) = match guard.test.without_parentheses() {
        Expression::BinaryExpression(binary)
            if binary.operator == oxc_syntax::operator::BinaryOperator::Instanceof
                && symbol(&binary.left) == Some(root) =>
        {
            (symbol(&binary.right)?, true)
        }
        Expression::CallExpression(call)
            if call.arguments.len() == 1
                && call.type_arguments.is_none()
                && call.arguments[0].as_expression().and_then(symbol) == Some(root) =>
        {
            let guard_symbol = symbol(&call.callee)?;
            if scope.symbol_declarations(guard_symbol).count() != 1
                || scope.symbol_is_mutated(guard_symbol)
            {
                return None;
            }
            let AstKind::Function(f) = nodes.kind(scope.symbol_declaration(guard_symbol)) else {
                return None;
            };
            if f.type_parameters.is_some()
                || f.r#async
                || f.generator
                || f.params.items.len() != 1
                || f.params.rest.is_some()
            {
                return None;
            }
            let TSType::TSTypePredicate(predicate) = &f.return_type.as_ref()?.type_annotation
            else {
                return None;
            };
            let oxc_ast::ast::TSTypePredicateName::Identifier(param) = &predicate.parameter_name
            else {
                return None;
            };
            let BindingPattern::BindingIdentifier(binding) = &f.params.items[0].pattern else {
                return None;
            };
            if predicate.asserts || param.name != binding.name {
                return None;
            }
            let TSType::TSTypeReference(reference) =
                &predicate.type_annotation.as_ref()?.type_annotation
            else {
                return None;
            };
            if reference.type_arguments.is_some() {
                return None;
            }
            let TSTypeName::IdentifierReference(id) = &reference.type_name else {
                return None;
            };
            (
                id.reference_id
                    .get()
                    .and_then(|r| scope.get_reference(r).symbol_id())?,
                false,
            )
        }
        _ => return None,
    };
    exact_guard_target(semantic, target, instance).then_some(target)
}

/// `if (x instanceof C) { … (assert(x), x.p) … }` with `function assert(v): asserts v is { … }`.
///
/// TypeScript narrows `x` after the assertion with `getNarrowedType(C, L)`: the candidate `L` is
/// kept when it is a subtype of `C`, `C` when it is assignable to `L`, and otherwise the
/// intersection `C & L`. This proves only the last case, exactly: `C` (a local class narrowed by
/// an exact `instanceof`, without heritage) and `L` (the asserted type literal, required primitive
/// property signatures) share a property whose primitive types differ, so neither type is a
/// subtype of, or assignable to, the other. Those properties are not literal types (a mutable
/// class field, a keyword annotation), so the intersection is not reduced to `never`. Then
/// `x.p` references the declaration of `p` in each constituent declaring it.
///
/// Refused (None) whenever any condition is not proven: another narrowing between the guard and
/// the access, a closure boundary, a mutated variable, several assertions, generic or overloaded
/// assertion functions, inheritance, optional, computed, readonly or non-primitive members.
fn assertion_intersection(
    semantic: &oxc_semantic::Semantic<'_>,
    access: oxc_semantic::NodeId,
    object: &oxc_ast::ast::Expression<'_>,
) -> Option<(SymbolId, SymbolId)> {
    use oxc_ast::ast::{
        Argument, ClassElement, Expression, PropertyKey, Statement, TSSignature, TSType,
        TSTypePredicateName,
    };
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let symbol_of = |e: &Expression<'_>| match e.without_parentheses() {
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id()),
        _ => None,
    };
    let root = symbol_of(object)?;
    if scope.symbol_is_mutated(root) {
        return None;
    }
    // `x` is an untyped formal parameter (`any` or `unknown`): `instanceof C` narrows it to `C`.
    if scope.symbol_declarations(root).count() != 1 {
        return None;
    }
    let AstKind::FormalParameter(param) = nodes.kind(scope.symbol_declaration(root)) else {
        return None;
    };
    if param.initializer.is_some()
        || param.optional
        || !matches!(
            param.type_annotation.as_ref().map(|a| &a.type_annotation),
            Some(TSType::TSAnyKeyword(_) | TSType::TSUnknownKeyword(_))
        )
    {
        return None;
    }
    // The guarding `if (x instanceof C)` and the function the access belongs to.
    let function_of = |id: oxc_semantic::NodeId| {
        nodes
            .ancestors(id)
            .find(|a| {
                matches!(
                    a.kind(),
                    AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
                )
            })
            .map(|a| a.id())
    };
    let access_span = nodes.kind(access).span();
    let guard = nodes.ancestors(access).find_map(|a| {
        let AstKind::IfStatement(test) = a.kind() else {
            return None;
        };
        let Expression::BinaryExpression(b) = test.test.without_parentheses() else {
            return None;
        };
        if b.operator != oxc_syntax::operator::BinaryOperator::Instanceof
            || symbol_of(&b.left) != Some(root)
            || !test.consequent.span().contains_inclusive(access_span)
        {
            return None;
        }
        Some((test.consequent.span(), symbol_of(&b.right)?))
    })?;
    let (guard, class) = guard;
    if !exact_guard_target(semantic, class, true) {
        return None;
    }
    let AstKind::Class(class_node) = nodes.kind(scope.symbol_declaration(class)) else {
        return None;
    };
    if class_node.heritage.is_some() || class_node.type_parameters.is_some() {
        return None;
    }
    let home = function_of(access);
    if function_of(scope.symbol_declaration(root)) != home {
        return None;
    }
    // Asserting calls on `x` inside the guarded branch that precede the access in its flow:
    // earlier operands of an enclosing comma expression, earlier statements of enclosing blocks.
    let mut calls: Vec<&oxc_ast::ast::CallExpression<'_>> = Vec::new();
    let mut child = access;
    for ancestor in nodes.ancestors(access) {
        if !guard.contains_inclusive(ancestor.kind().span()) {
            break;
        }
        let child_span = nodes.kind(child).span();
        match ancestor.kind() {
            AstKind::SequenceExpression(seq) => {
                for e in &seq.expressions {
                    if e.span().end > child_span.start {
                        break;
                    }
                    if let Expression::CallExpression(c) = e.without_parentheses() {
                        calls.push(c);
                    } else {
                        return None;
                    }
                }
            }
            AstKind::ParenthesizedExpression(_)
            | AstKind::ReturnStatement(_)
            | AstKind::ExpressionStatement(_) => {}
            AstKind::BlockStatement(block) => {
                for st in &block.body {
                    if st.span().end > child_span.start {
                        break;
                    }
                    match st {
                        Statement::ExpressionStatement(es) => {
                            if let Expression::CallExpression(c) =
                                es.expression.without_parentheses()
                            {
                                calls.push(c);
                            }
                        }
                        // Any other earlier statement might narrow: not modelled.
                        _ => return None,
                    }
                }
            }
            // Any other construct (conditional, short-circuit, nested function…) is a flow
            // boundary this proof does not model.
            _ => return None,
        }
        child = ancestor.id();
    }
    // Calls that take `x` as an argument; exactly one, an assertion on `x`.
    let on_root: Vec<&&oxc_ast::ast::CallExpression<'_>> = calls
        .iter()
        .filter(|c| {
            c.arguments.iter().any(|a| {
                a.as_expression()
                    .is_some_and(|e| symbol_of(e) == Some(root))
            })
        })
        .collect();
    let [call] = on_root.as_slice() else {
        return None;
    };
    let callee = symbol_of(&call.callee)?;
    if scope.symbol_declarations(callee).count() != 1 {
        return None;
    }
    let call_node = nodes
        .iter()
        .find(|n| matches!(n.kind(), AstKind::CallExpression(c) if c.span == call.span))?;
    if function_of(call_node.id()) != home {
        return None;
    }
    let AstKind::Function(function) = nodes.kind(scope.symbol_declaration(callee)) else {
        return None;
    };
    if function.type_parameters.is_some() || function.r#async || function.generator {
        return None;
    }
    let predicate = match &function.return_type.as_ref()?.type_annotation {
        TSType::TSTypePredicate(p) if p.asserts => p,
        _ => return None,
    };
    let TSTypePredicateName::Identifier(name) = &predicate.parameter_name else {
        return None;
    };
    let TSType::TSTypeLiteral(literal) = &predicate.type_annotation.as_ref()?.type_annotation
    else {
        return None;
    };
    let index = function.params.items.iter().position(|p| {
        matches!(&p.pattern, oxc_ast::ast::BindingPattern::BindingIdentifier(b) if b.name == name.name)
    })?;
    if call
        .arguments
        .iter()
        .take(index + 1)
        .any(|a| matches!(a, Argument::SpreadElement(_)))
    {
        return None;
    }
    if symbol_of(call.arguments.get(index)?.as_expression()?) != Some(root) {
        return None;
    }
    let keyword = |t: &TSType<'_>| match t {
        TSType::TSStringKeyword(_) => Some(1u8),
        TSType::TSNumberKeyword(_) => Some(2),
        TSType::TSBooleanKeyword(_) => Some(3),
        _ => None,
    };
    let mut asserted = BTreeMap::new();
    for member in &literal.members {
        let TSSignature::TSPropertySignature(p) = member else {
            return None;
        };
        let PropertyKey::StaticIdentifier(key) = &p.key else {
            return None;
        };
        if p.computed || p.optional || p.readonly {
            return None;
        }
        asserted.insert(
            key.name.to_string(),
            keyword(&p.type_annotation.as_ref()?.type_annotation)?,
        );
    }
    let mut conflict = false;
    for element in &class_node.body.body {
        match element {
            ClassElement::PropertyDefinition(p) => {
                if p.computed || p.r#static {
                    return None;
                }
                let PropertyKey::StaticIdentifier(key) = &p.key else {
                    return None;
                };
                let kind = match p.type_annotation.as_ref() {
                    Some(t) => keyword(&t.type_annotation),
                    // A mutable field widens its literal initializer to the primitive type.
                    None if !p.readonly && !p.declare => match p.value.as_ref() {
                        Some(Expression::NumericLiteral(_)) => Some(2),
                        Some(Expression::StringLiteral(_)) => Some(1),
                        Some(Expression::BooleanLiteral(_)) => Some(3),
                        _ => None,
                    },
                    None => None,
                };
                if let Some(theirs) = asserted.get(key.name.as_str()) {
                    match kind {
                        Some(k) if k != *theirs && !p.readonly => conflict = true,
                        Some(_) => {}
                        None => return None,
                    }
                }
            }
            ClassElement::MethodDefinition(m) if !m.computed && !m.r#static => {}
            _ => return None,
        }
    }
    if !conflict {
        return None;
    }
    let owner = TYPE_LITERALS.with(|t| t.borrow().get(&literal.span.start).copied())?;
    Some((class, owner))
}

fn exact_guard_target(
    semantic: &oxc_semantic::Semantic<'_>,
    target: SymbolId,
    instance: bool,
) -> bool {
    exact_guard_target_at(semantic, target, instance, 0)
}

fn exact_guard_target_at(
    semantic: &oxc_semantic::Semantic<'_>,
    target: SymbolId,
    instance: bool,
    depth: usize,
) -> bool {
    use oxc_ast::ast::{ClassElement, Expression};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    if depth > 4
        || scope.symbol_declarations(target).count() != 1
        || scope.symbol_is_mutated(target)
    {
        return false;
    }
    // Reuse the ordinary member-identity model only for a simple, non-generic declared
    // type. No constructor aliases, custom hasInstance (a computed static) or signature merging.
    // `instanceof` narrows to the instance type whatever the class extends: a base that is an
    // unresolved global (absent under noLib, so no hasInstance) or a simple local class is
    // admitted; inherited members are then resolved (or refused) by the ordinary lookup.
    match nodes.kind(scope.symbol_declaration(target)) {
        AstKind::Class(class) => {
            let heritage_ok = match class.heritage.as_ref() {
                None => true,
                Some(h) if instance && h.type_arguments.is_none() => {
                    match h.expression.without_parentheses() {
                        Expression::Identifier(base) => {
                            match base
                                .reference_id
                                .get()
                                .and_then(|r| scope.get_reference(r).symbol_id())
                            {
                                None => true,
                                Some(b) => exact_guard_target_at(semantic, b, true, depth + 1),
                            }
                        }
                        _ => false,
                    }
                }
                Some(_) => false,
            };
            class.type_parameters.is_none()
                && heritage_ok
                && (instance || class.implements.is_empty())
                && class.decorators.is_empty()
                && class.body.body.iter().all(|e| match e {
                    ClassElement::PropertyDefinition(p) => !p.computed && !p.r#static,
                    ClassElement::MethodDefinition(m) => !m.computed && !m.r#static,
                    _ => false,
                })
        }
        AstKind::TSInterfaceDeclaration(i) if !instance => {
            i.type_parameters.is_none() && i.extends.is_empty()
        }
        _ => false,
    }
}

/// The type a user-defined guard `function g(v: unknown): v is T` asserts, for a simple,
/// single-declaration, non-generic, non-asserting predicate on its only parameter.
fn type_guard_target(
    semantic: &oxc_semantic::Semantic<'_>,
    callee: &oxc_ast::ast::Expression<'_>,
) -> Option<SymbolId> {
    use oxc_ast::ast::{BindingPattern, Expression, TSType, TSTypeName};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let Expression::Identifier(id) = callee.without_parentheses() else {
        return None;
    };
    let guard_symbol = scope.get_reference(id.reference_id.get()?).symbol_id()?;
    if scope.symbol_declarations(guard_symbol).count() != 1 || scope.symbol_is_mutated(guard_symbol)
    {
        return None;
    }
    // `function g(v): v is T` or `const g = (v): v is T => …` (an immutable const).
    let (type_parameters, is_async, generator, params, return_type) =
        match nodes.kind(scope.symbol_declaration(guard_symbol)) {
            AstKind::Function(f) => (
                f.type_parameters.is_some(),
                f.r#async,
                f.generator,
                &f.params,
                f.return_type.as_ref(),
            ),
            AstKind::VariableDeclarator(v)
                if matches!(nodes.parent_kind(scope.symbol_declaration(guard_symbol)),
                    AstKind::VariableDeclaration(d) if d.kind.is_const())
                    && v.type_annotation.is_none() =>
            {
                let Some(Expression::ArrowFunctionExpression(a)) =
                    v.init.as_ref().map(|i| i.without_parentheses())
                else {
                    return None;
                };
                (
                    a.type_parameters.is_some(),
                    a.r#async,
                    false,
                    &a.params,
                    a.return_type.as_ref(),
                )
            }
            _ => return None,
        };
    if type_parameters || is_async || generator || params.items.len() != 1 || params.rest.is_some()
    {
        return None;
    }
    let TSType::TSTypePredicate(predicate) = &return_type?.type_annotation else {
        return None;
    };
    let oxc_ast::ast::TSTypePredicateName::Identifier(param) = &predicate.parameter_name else {
        return None;
    };
    let BindingPattern::BindingIdentifier(binding) = &params.items[0].pattern else {
        return None;
    };
    if predicate.asserts || param.name != binding.name {
        return None;
    }
    let TSType::TSTypeReference(reference) = &predicate.type_annotation.as_ref()?.type_annotation
    else {
        return None;
    };
    if reference.type_arguments.is_some() {
        return None;
    }
    let TSTypeName::IdentifierReference(target) = &reference.type_name else {
        return None;
    };
    target
        .reference_id
        .get()
        .and_then(|r| scope.get_reference(r).symbol_id())
}

/// `type T = G<…>` (or `= G`) where `G` resolves to nothing in this module: the name of an
/// assumed-absent global type (the project is checked for a global declaration at query time).
fn absent_global_alias(semantic: &oxc_semantic::Semantic<'_>, target: SymbolId) -> Option<String> {
    use oxc_ast::ast::{TSType, TSTypeName};
    let scope = semantic.scoping();
    if scope.symbol_declarations(target).count() != 1 {
        return None;
    }
    let AstKind::TSTypeAliasDeclaration(alias) =
        semantic.nodes().kind(scope.symbol_declaration(target))
    else {
        return None;
    };
    if alias.type_parameters.is_some() || alias.declare {
        return None;
    }
    let TSType::TSTypeReference(reference) = &alias.type_annotation else {
        return None;
    };
    let TSTypeName::IdentifierReference(name) = &reference.type_name else {
        return None;
    };
    let unresolved = name
        .reference_id
        .get()
        .is_none_or(|r| scope.get_reference(r).symbol_id().is_none());
    unresolved.then(|| name.name.to_string())
}

/// A named import from a relative module, used as an `instanceof` target: the instance type
/// is resolved across modules at query time (a non-class there evaluates to no member).
fn imported_class_binding(semantic: &oxc_semantic::Semantic<'_>, symbol: SymbolId) -> bool {
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    if scope.symbol_declarations(symbol).count() != 1 || scope.symbol_is_mutated(symbol) {
        return false;
    }
    let declaration = scope.symbol_declaration(symbol);
    let AstKind::ImportSpecifier(specifier) = nodes.kind(declaration) else {
        return false;
    };
    if specifier.import_kind.is_type() {
        return false;
    }
    nodes.ancestors(declaration).any(|n| matches!(n.kind(),
        AstKind::ImportDeclaration(i) if i.source.value.starts_with('.') && !i.import_kind.is_type()))
}

/// Control-flow state of an explicitly untyped reference (`any`/`unknown`) where it is read.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Flow {
    /// The declared untyped type reaches the read: no narrowing applies.
    Declared,
    /// Narrowed to exactly this simple class or interface.
    Narrowed(SymbolId),
    /// Anything the analysis does not model.
    Unproved,
}

/// A narrowable reference: a variable, or `this.name` inside one method.
#[derive(Clone, PartialEq, Eq)]
enum FlowRoot {
    Var(SymbolId),
    This(String, oxc_semantic::NodeId),
}

/// A conservative replay of TypeScript's flow typing for one untyped reference, restricted to
/// straight-line code: block statements, `if`, early `return`/`throw` guards, `&&`/`||`/`?:`,
/// plain assignments and the reference's own declaration. Every other construct that can
/// narrow, reassign or capture the reference (calls taking it, loops, `switch`, `try`, closures,
/// condition aliases, other operators) yields `Unproved`, so callers keep their refusal.
struct FlowCx<'s, 'a> {
    semantic: &'s oxc_semantic::Semantic<'a>,
    root: FlowRoot,
    /// References that may narrow or replace the root (anything but a property read through it).
    bare: Vec<Span>,
    /// All references, with their node: exact property reads and guard operands.
    sites: Vec<(oxc_semantic::NodeId, Span)>,
    /// A reference escapes the model (a const condition alias, a bare `this`).
    escaped: bool,
    /// Explicitly `any` (an assignment resets to it); `unknown` is not reset by assignment.
    any: std::cell::Cell<bool>,
    /// The declared type is `any`/`unknown`: only then are guards modelled. Any other declared
    /// type is only proved through a path with no narrowing-capable reference at all.
    untyped: std::cell::Cell<bool>,
    /// Global type names a proof assumed absent (checked against the project at query time).
    assumed: std::cell::RefCell<BTreeSet<String>>,
    /// Uses of consts whose initializer mentions the root (possible condition aliases).
    alias_uses: Vec<Span>,
    depth: usize,
}

fn this_function(
    semantic: &oxc_semantic::Semantic<'_>,
    at: oxc_semantic::NodeId,
) -> Option<oxc_semantic::NodeId> {
    semantic.nodes().ancestors(at).find_map(|n| match n.kind() {
        AstKind::Function(_) => Some(n.id()),
        _ => None,
    })
}

fn untyped_annotation(t: Option<&oxc_ast::ast::TSTypeAnnotation<'_>>) -> Option<bool> {
    use oxc_ast::ast::TSType;
    match t.map(|a| &a.type_annotation) {
        Some(TSType::TSAnyKeyword(_)) => Some(true),
        Some(TSType::TSUnknownKeyword(_)) => Some(false),
        _ => None,
    }
}

impl<'s, 'a> FlowCx<'s, 'a> {
    fn new(semantic: &'s oxc_semantic::Semantic<'a>, root: FlowRoot, depth: usize) -> Self {
        let nodes = semantic.nodes();
        let scope = semantic.scoping();
        let mut cx = FlowCx {
            semantic,
            root,
            bare: Vec::new(),
            sites: Vec::new(),
            escaped: false,
            any: std::cell::Cell::new(false),
            untyped: std::cell::Cell::new(false),
            assumed: Default::default(),
            alias_uses: Vec::new(),
            depth,
        };
        // An argument of a call to a local function whose return type is explicitly not a
        // predicate or assertion cannot narrow (an inferred return type might be a predicate).
        let plain_callee = |callee: &oxc_ast::ast::Expression<'_>| {
            let oxc_ast::ast::Expression::Identifier(id) = callee.without_parentheses() else {
                return false;
            };
            let Some(symbol) = id
                .reference_id
                .get()
                .and_then(|r| scope.get_reference(r).symbol_id())
            else {
                return false;
            };
            if scope.symbol_declarations(symbol).count() != 1 || scope.symbol_is_mutated(symbol) {
                return false;
            }
            let return_type = match nodes.kind(scope.symbol_declaration(symbol)) {
                AstKind::Function(f) => f.return_type.as_ref(),
                _ => return false,
            };
            return_type.is_some_and(|t| {
                !matches!(
                    t.type_annotation,
                    oxc_ast::ast::TSType::TSTypePredicate(_)
                        | oxc_ast::ast::TSType::TSAnyKeyword(_)
                        | oxc_ast::ast::TSType::TSTypeReference(_)
                        | oxc_ast::ast::TSType::TSTypeQuery(_)
                )
            })
        };
        let read_through = |node: oxc_semantic::NodeId, span: Span| match nodes.parent_kind(node) {
            AstKind::StaticMemberExpression(m) => m.object.span() == span,
            AstKind::ComputedMemberExpression(m) => m.object.span() == span,
            AstKind::CallExpression(c) => {
                c.callee.span() != span
                    && c.arguments.iter().any(|a| a.span() == span)
                    && plain_callee(&c.callee)
            }
            _ => false,
        };
        let mut found = Vec::new();
        match &cx.root {
            FlowRoot::Var(symbol) => {
                for r in scope.get_resolved_references(*symbol) {
                    let node = r.node_id();
                    found.push((node, nodes.kind(node).span()));
                }
            }
            FlowRoot::This(name, function) => {
                let within = nodes.kind(*function).span();
                for node in nodes.iter() {
                    let span = node.kind().span();
                    if span.start < within.start || span.end > within.end {
                        continue;
                    }
                    let is_this = match node.kind() {
                        AstKind::StaticMemberExpression(m) => {
                            matches!(m.object, oxc_ast::ast::Expression::ThisExpression(_))
                                .then(|| m.property.name == name.as_str())
                        }
                        AstKind::ComputedMemberExpression(m) => matches!(
                            m.object,
                            oxc_ast::ast::Expression::ThisExpression(_)
                        )
                        .then(|| {
                            !matches!(&m.expression, oxc_ast::ast::Expression::StringLiteral(k)
                                        if k.value.as_str() != Some(name.as_str()))
                        }),
                        AstKind::ThisExpression(_) => {
                            let member_object = match nodes.parent_kind(node.id()) {
                                AstKind::StaticMemberExpression(m) => m.object.span() == span,
                                AstKind::ComputedMemberExpression(m) => m.object.span() == span,
                                _ => false,
                            };
                            if !member_object
                                && this_function(semantic, node.id()) == Some(*function)
                            {
                                cx.escaped = true;
                            }
                            None
                        }
                        _ => None,
                    };
                    if is_this == Some(true)
                        && this_function(semantic, node.id()) == Some(*function)
                    {
                        found.push((node.id(), span));
                    }
                }
            }
        }
        let mut alias_symbols = Vec::new();
        for (node, span) in found {
            if !read_through(node, span) {
                cx.bare.push(span);
                // `const ok = x instanceof C; if (ok) …` narrows `x` through an alias: record the
                // const so that a condition using it is not modelled (see `apply`).
                let aliased = nodes.ancestors(node).find_map(|n| match n.kind() {
                    AstKind::VariableDeclarator(v) => Some(
                        matches!(nodes.parent_kind(n.id()), AstKind::VariableDeclaration(d) if d.kind.is_const())
                            && v.init.as_ref().is_some_and(|i| {
                                i.span().start <= span.start && span.end <= i.span().end
                            })
                            && {
                                if let oxc_ast::ast::BindingPattern::BindingIdentifier(id) = &v.id {
                                    if let Some(alias) = id.symbol_id.get() {
                                        alias_symbols.push(alias);
                                    }
                                }
                                !matches!(v.id, oxc_ast::ast::BindingPattern::BindingIdentifier(_))
                            },
                    ),
                    AstKind::Function(_)
                    | AstKind::ArrowFunctionExpression(_)
                    | AstKind::BlockStatement(_)
                    | AstKind::FunctionBody(_) => Some(false),
                    _ => None,
                });
                cx.escaped |= aliased == Some(true);
            }
            cx.sites.push((node, span));
        }
        for alias in alias_symbols {
            for r in scope.get_resolved_references(alias) {
                cx.alias_uses.push(nodes.kind(r.node_id()).span());
            }
        }
        cx
    }

    fn bare_in(&self, span: Span) -> usize {
        self.bare
            .iter()
            .filter(|b| span.start <= b.start && b.end <= span.end)
            .count()
    }

    fn is_root(&self, e: &oxc_ast::ast::Expression<'_>) -> bool {
        use oxc_ast::ast::Expression;
        let scope = self.semantic.scoping();
        match (&self.root, e.without_parentheses()) {
            (FlowRoot::Var(symbol), Expression::Identifier(id)) => {
                id.reference_id
                    .get()
                    .and_then(|r| scope.get_reference(r).symbol_id())
                    == Some(*symbol)
            }
            (FlowRoot::This(name, _), Expression::StaticMemberExpression(m)) => {
                matches!(m.object, Expression::ThisExpression(_))
                    && m.property.name == name.as_str()
            }
            _ => false,
        }
    }

    /// The state at the root's declaration (parameter, variable or class field).
    fn initial(&self) -> Flow {
        let nodes = self.semantic.nodes();
        let scope = self.semantic.scoping();
        match &self.root {
            FlowRoot::Var(symbol) => {
                if scope.symbol_declarations(*symbol).count() != 1 {
                    return Flow::Unproved;
                }
                match nodes.kind(scope.symbol_declaration(*symbol)) {
                    AstKind::FormalParameter(p)
                        if matches!(
                            p.pattern,
                            oxc_ast::ast::BindingPattern::BindingIdentifier(_)
                        ) =>
                    {
                        // Its declared type (annotation, default or contextual type) reaches the
                        // body; guards are modelled only for an explicit any/unknown.
                        let untyped = if p.initializer.is_none() && !p.optional {
                            untyped_annotation(p.type_annotation.as_deref())
                        } else {
                            None
                        };
                        self.any.set(untyped == Some(true));
                        self.untyped.set(untyped.is_some());
                        Flow::Declared
                    }
                    // `catch (e)`: `any` without strict options (the oracle's configuration).
                    AstKind::CatchParameter(c)
                        if matches!(
                            c.pattern,
                            oxc_ast::ast::BindingPattern::BindingIdentifier(_)
                        ) =>
                    {
                        let untyped = match c.type_annotation.as_deref() {
                            None => Some(true),
                            some => untyped_annotation(some),
                        };
                        self.any.set(untyped == Some(true));
                        self.untyped.set(untyped.is_some());
                        Flow::Declared
                    }
                    // A destructured binding keeps its declared (element or property) type.
                    AstKind::VariableDeclarator(v)
                        if !matches!(v.id, oxc_ast::ast::BindingPattern::BindingIdentifier(_)) =>
                    {
                        self.any.set(false);
                        self.untyped.set(false);
                        Flow::Declared
                    }
                    AstKind::VariableDeclarator(v)
                        if matches!(v.id, oxc_ast::ast::BindingPattern::BindingIdentifier(_)) =>
                    {
                        if let Some(any) = untyped_annotation(v.type_annotation.as_deref()) {
                            self.any.set(any);
                            self.untyped.set(true);
                            return Flow::Declared;
                        }
                        let plain = |cx: &Self| {
                            cx.any.set(false);
                            cx.untyped.set(false);
                            Flow::Declared
                        };
                        if v.type_annotation.is_some() {
                            return plain(self);
                        }
                        let Some(init) = &v.init else {
                            return plain(self);
                        };
                        // An unannotated copy of a reference starts with the copied reference's
                        // flow type there; only an unnarrowed copy of an untyped one is modelled.
                        let root = match init.without_parentheses() {
                            oxc_ast::ast::Expression::Identifier(id) => match id
                                .reference_id
                                .get()
                                .and_then(|r| scope.get_reference(r).symbol_id())
                            {
                                Some(s) => FlowRoot::Var(s),
                                None => return plain(self),
                            },
                            oxc_ast::ast::Expression::StaticMemberExpression(m)
                                if matches!(
                                    m.object,
                                    oxc_ast::ast::Expression::ThisExpression(_)
                                ) =>
                            {
                                let decl = scope.symbol_declaration(*symbol);
                                match this_function(self.semantic, decl) {
                                    Some(f) => FlowRoot::This(m.property.name.to_string(), f),
                                    None => return Flow::Unproved,
                                }
                            }
                            // Any other initializer: its declared type, not modelled as untyped.
                            _ => return plain(self),
                        };
                        if self.depth > 3 {
                            return Flow::Unproved;
                        }
                        let inner = FlowCx::new(self.semantic, root, self.depth + 1);
                        let target = init.without_parentheses().span();
                        let Some(&(site, _)) = inner.sites.iter().find(|(_, s)| *s == target)
                        else {
                            return Flow::Unproved;
                        };
                        match inner.state_before(site) {
                            Flow::Declared => {
                                self.any.set(inner.any.get());
                                self.untyped.set(inner.untyped.get());
                                Flow::Declared
                            }
                            _ => Flow::Unproved,
                        }
                    }
                    _ => Flow::Unproved,
                }
            }
            FlowRoot::This(name, function) => {
                use oxc_ast::ast::{ClassElement, MethodDefinitionKind, PropertyKey};
                let method = nodes.parent_id(*function);
                let AstKind::MethodDefinition(m) = nodes.kind(method) else {
                    return Flow::Unproved;
                };
                if m.r#static || m.computed || m.kind == MethodDefinitionKind::Constructor {
                    return Flow::Unproved;
                }
                let AstKind::Class(class) = nodes.parent_kind(nodes.parent_id(method)) else {
                    return Flow::Unproved;
                };
                let mut found = Vec::new();
                for element in &class.body.body {
                    match element {
                        ClassElement::PropertyDefinition(p) if matches!(&p.key, PropertyKey::StaticIdentifier(k) if k.name == name.as_str()) =>
                        {
                            found.push(if p.r#static || p.computed || p.declare {
                                None
                            } else {
                                untyped_annotation(p.type_annotation.as_deref())
                            });
                        }
                        ClassElement::MethodDefinition(d) if matches!(&d.key, PropertyKey::StaticIdentifier(k) if k.name == name.as_str()) =>
                        {
                            // A getter typed `any`/`unknown` reads as that type; never reset it
                            // by an assignment (there may be no setter).
                            found.push(match d.kind {
                                MethodDefinitionKind::Get if !d.r#static && !d.computed => {
                                    untyped_annotation(d.value.return_type.as_deref())
                                        .map(|_| false)
                                }
                                _ => None,
                            });
                        }
                        ClassElement::AccessorProperty(_) | ClassElement::TSIndexSignature(_) => {
                            return Flow::Unproved;
                        }
                        _ => {}
                    }
                }
                match found.as_slice() {
                    [Some(any)] => {
                        self.any.set(*any);
                        self.untyped.set(true);
                        Flow::Declared
                    }
                    _ => Flow::Unproved,
                }
            }
        }
    }

    /// Effect of a condition on the root, on the given branch.
    fn apply(&self, test: &oxc_ast::ast::Expression<'_>, branch: bool, prior: Flow) -> Flow {
        use oxc_ast::ast::Expression;
        let t = test.span();
        if self
            .alias_uses
            .iter()
            .any(|u| t.start <= u.start && u.end <= t.end)
        {
            return Flow::Unproved;
        }
        if self.bare_in(test.span()) == 0 {
            return prior;
        }
        match test.without_parentheses() {
            Expression::UnaryExpression(u)
                if u.operator == oxc_syntax::operator::UnaryOperator::LogicalNot =>
            {
                self.apply(&u.argument, !branch, prior)
            }
            // `a && b` is true when both are; false when `a` is false, or `a` true and `b` false
            // (and dually for `||`). Paths meet as a union: the untyped declared type absorbs
            // any narrowing; two different narrowings are not modelled.
            Expression::LogicalExpression(l)
                if matches!(
                    l.operator,
                    oxc_syntax::operator::LogicalOperator::And
                        | oxc_syntax::operator::LogicalOperator::Or
                ) =>
            {
                let and = l.operator == oxc_syntax::operator::LogicalOperator::And;
                if branch == and {
                    // Both operands take this branch, left first.
                    let left = self.apply(&l.left, branch, prior);
                    self.apply(&l.right, branch, left)
                } else {
                    let short = self.apply(&l.left, branch, prior);
                    let through = self.apply(&l.right, branch, self.apply(&l.left, !branch, prior));
                    match (short, through) {
                        (Flow::Unproved, _) | (_, Flow::Unproved) => Flow::Unproved,
                        (a, b) if a == b => a,
                        (Flow::Declared, _) | (_, Flow::Declared) if self.untyped.get() => {
                            Flow::Declared
                        }
                        _ => Flow::Unproved,
                    }
                }
            }
            Expression::BinaryExpression(b)
                if b.operator == oxc_syntax::operator::BinaryOperator::Instanceof
                    && self.is_root(&b.left)
                    && self.bare_in(test.span()) == 1
                    && prior == Flow::Declared
                    && self.untyped.get() =>
            {
                let Expression::Identifier(c) = b.right.without_parentheses() else {
                    return Flow::Unproved;
                };
                let scope = self.semantic.scoping();
                let Some(target) = c
                    .reference_id
                    .get()
                    .and_then(|r| scope.get_reference(r).symbol_id())
                else {
                    return Flow::Unproved;
                };
                if !branch {
                    Flow::Declared
                } else if exact_guard_target(self.semantic, target, true)
                    || imported_class_binding(self.semantic, target)
                {
                    Flow::Narrowed(target)
                } else {
                    Flow::Unproved
                }
            }
            Expression::CallExpression(call)
                if call.arguments.len() == 1
                    && call.type_arguments.is_none()
                    && !call.optional
                    && call.arguments[0]
                        .as_expression()
                        .is_some_and(|a| self.is_root(a))
                    && self.bare_in(test.span()) == 1
                    && prior == Flow::Declared =>
            {
                match type_guard_target(self.semantic, &call.callee) {
                    // A predicate on an alias of an absent global type (noLib) narrows to the
                    // error type: `any` stays `any`-like, any other type is unchanged.
                    Some(target)
                        if branch && absent_global_alias(self.semantic, target).is_some() =>
                    {
                        if let Some(name) = absent_global_alias(self.semantic, target) {
                            self.assumed.borrow_mut().insert(name);
                        }
                        prior
                    }
                    Some(_) if !branch && self.untyped.get() => Flow::Declared,
                    Some(target)
                        if self.untyped.get()
                            && exact_guard_target(self.semantic, target, false) =>
                    {
                        Flow::Narrowed(target)
                    }
                    _ => Flow::Unproved,
                }
            }
            _ => Flow::Unproved,
        }
    }

    /// The state after a statement that is entirely before the read.
    fn step(&self, statement: &oxc_ast::ast::Statement<'_>, prior: Flow) -> Flow {
        use oxc_ast::ast::{AssignmentTarget, Expression, Statement};
        let span = statement.span();
        if let FlowRoot::Var(symbol) = &self.root {
            let declared = self
                .semantic
                .nodes()
                .kind(self.semantic.scoping().symbol_declaration(*symbol))
                .span();
            if span.start <= declared.start && declared.end <= span.end {
                return if matches!(statement, Statement::VariableDeclaration(_)) {
                    self.initial()
                } else {
                    Flow::Unproved
                };
            }
        }
        if self.bare_in(span) == 0 {
            return prior;
        }
        match statement {
            Statement::ExpressionStatement(e) => {
                let Expression::AssignmentExpression(a) = &e.expression else {
                    return Flow::Unproved;
                };
                let target = match &a.left {
                    AssignmentTarget::AssignmentTargetIdentifier(id) => {
                        let scope = self.semantic.scoping();
                        matches!(&self.root, FlowRoot::Var(s)
                            if id.reference_id.get().and_then(|r| scope.get_reference(r).symbol_id()) == Some(*s))
                    }
                    AssignmentTarget::StaticMemberExpression(m) => {
                        matches!(&self.root, FlowRoot::This(name, _)
                            if matches!(m.object, Expression::ThisExpression(_)) && m.property.name == name.as_str())
                    }
                    _ => false,
                };
                // Assigning an explicitly `any` reference resets its flow type to `any`.
                if a.operator == oxc_syntax::operator::AssignmentOperator::Assign
                    && target
                    && prior != Flow::Unproved
                    && self.any.get()
                {
                    Flow::Declared
                } else {
                    Flow::Unproved
                }
            }
            // `if (guard) return;`: the rest of the block is the guard's false branch.
            Statement::IfStatement(i) if i.alternate.is_none() => {
                // Every jump leaves the statement sequence: `break`/`continue` never fall through
                // to the next statement of this block either.
                let terminal = |s: &Statement<'_>| {
                    matches!(
                        s,
                        Statement::ReturnStatement(_)
                            | Statement::ThrowStatement(_)
                            | Statement::BreakStatement(_)
                            | Statement::ContinueStatement(_)
                    )
                };
                // A block of plain statements (no control flow) ending in return/throw.
                let ends = match &i.consequent {
                    Statement::BlockStatement(b) => match b.body.split_last() {
                        Some((last, rest)) => {
                            terminal(last)
                                && rest.iter().all(|s| {
                                    matches!(
                                        s,
                                        Statement::ExpressionStatement(_)
                                            | Statement::VariableDeclaration(_)
                                    )
                                })
                        }
                        None => false,
                    },
                    other => terminal(other),
                };
                if ends
                    && self.bare_in(i.test.span())
                        == self.bare_in(span) - self.bare_in(i.consequent.span())
                {
                    self.apply(&i.test, false, prior)
                } else {
                    Flow::Unproved
                }
            }
            _ => Flow::Unproved,
        }
    }

    /// The flow state immediately before `node` is evaluated.
    fn state_before(&self, node: oxc_semantic::NodeId) -> Flow {
        if self.escaped {
            return Flow::Unproved;
        }
        let nodes = self.semantic.nodes();
        let mut child = node;
        // Pending branch effects, innermost first, applied once the outer state is known.
        let mut effects: Vec<(oxc_semantic::NodeId, bool)> = Vec::new();
        let start = loop {
            let parent = nodes.parent_id(child);
            if parent == child {
                return Flow::Unproved;
            }
            let child_span = nodes.kind(child).span();
            let parent_kind = nodes.kind(parent);
            let earlier = |span: Span| {
                self.bare
                    .iter()
                    .any(|b| span.start <= b.start && b.end <= child_span.start)
            };
            match parent_kind {
                AstKind::BlockStatement(_) | AstKind::FunctionBody(_) => {
                    let statements = match parent_kind {
                        AstKind::BlockStatement(b) => &b.body,
                        AstKind::FunctionBody(b) => &b.statements,
                        _ => unreachable!(),
                    };
                    let before = if let AstKind::FunctionBody(_) = parent_kind {
                        self.entry(nodes.parent_id(parent))
                    } else if let AstKind::CatchClause(clause) = nodes.parent_kind(parent) {
                        // A catch body starts with its own parameter's declared type.
                        let own = match (&self.root, &clause.param) {
                            (FlowRoot::Var(symbol), Some(param)) => matches!(&param.pattern,
                                oxc_ast::ast::BindingPattern::BindingIdentifier(id) if id.symbol_id.get() == Some(*symbol)),
                            _ => false,
                        };
                        if own {
                            self.initial()
                        } else {
                            Flow::Unproved
                        }
                    } else {
                        self.state_before(parent)
                    };
                    let mut state = before;
                    for statement in statements.iter() {
                        if statement.span().start >= child_span.start {
                            break;
                        }
                        state = self.step(statement, state);
                    }
                    break state;
                }
                AstKind::IfStatement(i) => {
                    if i.consequent.span() == child_span {
                        effects.push((parent, true));
                    } else if i.alternate.as_ref().is_some_and(|a| a.span() == child_span) {
                        effects.push((parent, false));
                    } else if i.test.span() != child_span {
                        return Flow::Unproved;
                    }
                }
                AstKind::ConditionalExpression(c) => {
                    if c.consequent.span() == child_span {
                        effects.push((parent, true));
                    } else if c.alternate.span() == child_span {
                        effects.push((parent, false));
                    } else if c.test.span() != child_span {
                        return Flow::Unproved;
                    }
                }
                AstKind::LogicalExpression(l) => {
                    if l.right.span() == child_span {
                        match l.operator {
                            oxc_syntax::operator::LogicalOperator::And => {
                                effects.push((parent, true))
                            }
                            oxc_syntax::operator::LogicalOperator::Or => {
                                effects.push((parent, false))
                            }
                            _ if self.bare_in(l.left.span()) == 0 => {}
                            _ => return Flow::Unproved,
                        }
                    }
                }
                AstKind::AssignmentExpression(a) if a.right.span() == child_span => {
                    if self
                        .bare
                        .iter()
                        .any(|b| a.left.span().start <= b.start && b.end <= a.left.span().end)
                    {
                        return Flow::Unproved;
                    }
                }
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => {
                    return Flow::Unproved;
                }
                // The body of `for (const x of …)`: each iteration assigns the head's variable,
                // so a variable declared there starts every iteration with its declared type.
                AstKind::ForOfStatement(f) if f.body.span() == child_span => {
                    break self.loop_head(&f.left);
                }
                AstKind::ForInStatement(f) if f.body.span() == child_span => {
                    break self.loop_head(&f.left);
                }
                // The iterated expression is evaluated once, before the loop starts.
                AstKind::ForOfStatement(f)
                    if f.right.span() == child_span && self.bare_in(f.left.span()) == 0 => {}
                AstKind::ForInStatement(f)
                    if f.right.span() == child_span && self.bare_in(f.left.span()) == 0 => {}
                AstKind::ParenthesizedExpression(_)
                | AstKind::TSNonNullExpression(_)
                | AstKind::TSAsExpression(_)
                | AstKind::TSSatisfiesExpression(_)
                | AstKind::StaticMemberExpression(_)
                | AstKind::ComputedMemberExpression(_)
                | AstKind::ChainExpression(_)
                | AstKind::CallExpression(_)
                | AstKind::NewExpression(_)
                | AstKind::BinaryExpression(_)
                | AstKind::UnaryExpression(_)
                | AstKind::AwaitExpression(_)
                | AstKind::TemplateLiteral(_)
                | AstKind::ArrayExpression(_)
                | AstKind::ObjectExpression(_)
                | AstKind::ObjectProperty(_)
                | AstKind::SpreadElement(_)
                | AstKind::SequenceExpression(_)
                | AstKind::ReturnStatement(_)
                | AstKind::ThrowStatement(_)
                | AstKind::ExpressionStatement(_)
                | AstKind::VariableDeclarator(_)
                | AstKind::VariableDeclaration(_) => {
                    if earlier(parent_kind.span()) {
                        return Flow::Unproved;
                    }
                }
                _ => return Flow::Unproved,
            }
            child = parent;
        };
        // Apply the branch effects from the outermost condition inwards.
        let mut state = start;
        for (at, branch) in effects.into_iter().rev() {
            let test = match nodes.kind(at) {
                AstKind::IfStatement(i) => &i.test,
                AstKind::ConditionalExpression(c) => &c.test,
                AstKind::LogicalExpression(l) => &l.left,
                _ => return Flow::Unproved,
            };
            state = self.apply(test, branch, state);
            if state == Flow::Unproved {
                break;
            }
        }
        state
    }

    /// The state at the start of a `for…of`/`for…in` body for a variable declared in its head.
    fn loop_head(&self, left: &oxc_ast::ast::ForStatementLeft<'_>) -> Flow {
        let FlowRoot::Var(symbol) = &self.root else {
            return Flow::Unproved;
        };
        let oxc_ast::ast::ForStatementLeft::VariableDeclaration(declaration) = left else {
            return Flow::Unproved;
        };
        let at = self
            .semantic
            .nodes()
            .kind(self.semantic.scoping().symbol_declaration(*symbol))
            .span();
        if declaration.span.start <= at.start && at.end <= declaration.span.end {
            self.initial()
        } else {
            Flow::Unproved
        }
    }

    /// The state at the start of a function body.
    fn entry(&self, function: oxc_semantic::NodeId) -> Flow {
        let nodes = self.semantic.nodes();
        match &self.root {
            FlowRoot::Var(symbol) => {
                let declaration = self.semantic.scoping().symbol_declaration(*symbol);
                let owner = nodes.ancestors(declaration).find_map(|n| match n.kind() {
                    AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => Some(n.id()),
                    _ => None,
                });
                if matches!(nodes.kind(declaration), AstKind::FormalParameter(_))
                    && owner == Some(function)
                {
                    self.initial()
                } else {
                    Flow::Unproved
                }
            }
            FlowRoot::This(_, method) if *method == function => self.initial(),
            FlowRoot::This(..) => Flow::Unproved,
        }
    }
}

/// The flow state of a member read's receiver when it is exactly a narrowable reference.
fn receiver_flow(
    semantic: &oxc_semantic::Semantic<'_>,
    access: oxc_semantic::NodeId,
    object: &oxc_ast::ast::Expression<'_>,
) -> (Flow, BTreeSet<String>) {
    use oxc_ast::ast::Expression;
    let scope = semantic.scoping();
    let unproved = || (Flow::Unproved, BTreeSet::new());
    let root = match object {
        Expression::Identifier(id) => match id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
        {
            Some(s) => FlowRoot::Var(s),
            None => return unproved(),
        },
        Expression::StaticMemberExpression(m)
            if matches!(m.object, Expression::ThisExpression(_)) =>
        {
            match this_function(semantic, access) {
                Some(f) => FlowRoot::This(m.property.name.to_string(), f),
                None => return unproved(),
            }
        }
        _ => return unproved(),
    };
    let cx = FlowCx::new(semantic, root, 0);
    let state = cx.state_before(access);
    let assumed = cx.assumed.into_inner();
    match state {
        Flow::Declared => (state, assumed),
        // A narrowing never rests on an absent-global assumption.
        Flow::Narrowed(_) if assumed.is_empty() => (state, assumed),
        _ => (Flow::Unproved, BTreeSet::new()),
    }
}

/// Narrowing-aware receiver type: `Some(Ty::Sym(target))` for a proved narrowing, `None` (and a
/// recorded proof) when the declared untyped type provably reaches the read. Only consulted where
/// this module narrows the receiver's root, so ordinary reads keep their usual analysis.
fn flow_object(
    semantic: &oxc_semantic::Semantic<'_>,
    module: &mut Module,
    access: oxc_semantic::NodeId,
    object: &oxc_ast::ast::Expression<'_>,
    entry_start: u32,
) -> Option<Ty> {
    use oxc_ast::ast::Expression;
    let scope = semantic.scoping();
    let relevant = match object {
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
            .is_some_and(|s| {
                module.narrowed_roots.contains(&s)
                    || module.narrowing
                    || module.guard_calls.iter().any(|(_, args)| match args {
                        Some(args) => args.contains(&s),
                        None => true,
                    })
            }),
        Expression::StaticMemberExpression(m) => {
            module.narrowing && matches!(m.object, Expression::ThisExpression(_))
        }
        _ => false,
    };
    if !relevant {
        return None;
    }
    match receiver_flow(semantic, access, object) {
        (Flow::Narrowed(target), _) => Some(Ty::Sym(target)),
        (Flow::Declared, assumed) => {
            module.flow_any.insert(entry_start);
            if !assumed.is_empty() {
                module.flow_assumed.insert(entry_start, assumed);
            }
            None
        }
        (Flow::Unproved, _) => None,
    }
}

/// Prove all effects of a particularly simple property guard: a normal instance method
/// consisting of `if (this.field instanceof C) return this.field.member; return <literal>`.
/// Both reads refer to the same explicitly untyped data property. No getter, mutation,
/// inherited field, extra true-branch operation or later reference can escape the proof.
fn complete_this_guard(
    semantic: &oxc_semantic::Semantic<'_>,
    guard_id: oxc_semantic::NodeId,
    guard: &oxc_ast::ast::IfStatement<'_>,
) -> Option<(Span, SymbolId)> {
    use oxc_ast::ast::{
        ClassElement, Expression, MethodDefinitionKind, PropertyKey, Statement, TSType,
    };
    let nodes = semantic.nodes();
    let scope = semantic.scoping();
    if guard.alternate.is_some() {
        return None;
    }
    let Expression::BinaryExpression(binary) = &guard.test else {
        return None;
    };
    if binary.operator != oxc_syntax::operator::BinaryOperator::Instanceof {
        return None;
    }
    let Expression::StaticMemberExpression(left) = &binary.left else {
        return None;
    };
    if left.optional || !matches!(left.object, Expression::ThisExpression(_)) {
        return None;
    }
    let Expression::Identifier(id) = &binary.right else {
        return None;
    };
    let target = scope.get_reference(id.reference_id.get()?).symbol_id()?;
    if !exact_guard_target(semantic, target, true) {
        return None;
    }
    let Statement::ReturnStatement(returned) = &guard.consequent else {
        return None;
    };
    let Expression::StaticMemberExpression(access) = returned.argument.as_ref()? else {
        return None;
    };
    let Expression::StaticMemberExpression(right) = &access.object else {
        return None;
    };
    if access.optional
        || right.optional
        || !matches!(right.object, Expression::ThisExpression(_))
        || left.property.name != right.property.name
    {
        return None;
    }
    let body_id = nodes.parent_id(guard_id);
    let AstKind::FunctionBody(body) = nodes.kind(body_id) else {
        return None;
    };
    let [first, Statement::ReturnStatement(last)] = body.statements.as_slice() else {
        return None;
    };
    if first.span() != guard.span
        || !matches!(
            last.argument,
            Some(
                Expression::StringLiteral(_)
                    | Expression::NumericLiteral(_)
                    | Expression::BooleanLiteral(_)
            )
        )
    {
        return None;
    }
    let function_id = nodes.parent_id(body_id);
    let AstKind::Function(function) = nodes.kind(function_id) else {
        return None;
    };
    if function.r#async
        || function.generator
        || function.type_parameters.is_some()
        || function.this_param.is_some()
        || !function.params.items.is_empty()
        || function.params.rest.is_some()
    {
        return None;
    }
    let method_id = nodes.parent_id(function_id);
    let AstKind::MethodDefinition(method) = nodes.kind(method_id) else {
        return None;
    };
    if method.kind != MethodDefinitionKind::Method
        || method.r#static
        || method.computed
        || method.optional
        || !method.decorators.is_empty()
    {
        return None;
    }
    let AstKind::Class(class) = nodes.parent_kind(nodes.parent_id(method_id)) else {
        return None;
    };
    let owner = class.id.as_ref()?.symbol_id.get()?;
    if !exact_guard_target(semantic, owner, true) {
        return None;
    }
    let mut matched = 0;
    for element in &class.body.body {
        if let ClassElement::PropertyDefinition(field) = element {
            if matches!(&field.key, PropertyKey::StaticIdentifier(k) if k.name == left.property.name)
            {
                if field.r#static
                    || field.computed
                    || field.optional
                    || field.declare
                    || field.value.is_some()
                    || !field.decorators.is_empty()
                    || !matches!(
                        field.type_annotation.as_ref().map(|a| &a.type_annotation),
                        Some(TSType::TSAnyKeyword(_) | TSType::TSUnknownKeyword(_))
                    )
                {
                    return None;
                }
                matched += 1;
            }
        } else if let ClassElement::MethodDefinition(m) = element {
            if matches!(&m.key, PropertyKey::StaticIdentifier(k) if k.name == left.property.name) {
                return None;
            }
        }
    }
    (matched == 1).then_some((access.span, target))
}

/// The subset of inline discriminated aliases for which both contextual literals and a
/// straight-line discriminator guard can be proved without a type checker. The field kinds
/// are intentionally restricted to literal/primitive values and their simple arrays.
#[derive(Clone)]
enum InlineField {
    String,
    Number,
    Boolean,
    Tag(String),
    Array(Box<InlineField>),
    /// Any other annotation (a type reference, a union, a nested literal…): the field exists,
    /// which is all the reference family needs, but no literal value is proven to match it, so
    /// a literal giving it a value never selects its variant (a refusal, never a wrong variant:
    /// the required distinct tag already excludes every other variant).
    Other,
}

impl InlineField {
    fn annotation(t: &oxc_ast::ast::TSType<'_>) -> Option<Self> {
        use oxc_ast::ast::{TSLiteral, TSType};
        Some(match t {
            TSType::TSStringKeyword(_) => Self::String,
            TSType::TSNumberKeyword(_) => Self::Number,
            TSType::TSBooleanKeyword(_) => Self::Boolean,
            TSType::TSLiteralType(l) => match &l.literal {
                TSLiteral::StringLiteral(s) => Self::Tag(s.value.as_str()?.to_owned()),
                _ => Self::Other,
            },
            TSType::TSArrayType(a) => {
                let element = Self::annotation(&a.element_type)?;
                if matches!(element, Self::Array(_) | Self::Other) {
                    return Some(Self::Other);
                }
                Self::Array(Box::new(element))
            }
            _ => Self::Other,
        })
    }

    fn accepts(&self, expression: &oxc_ast::ast::Expression<'_>) -> bool {
        use oxc_ast::ast::Expression;
        match (self, expression.without_parentheses()) {
            (Self::String, Expression::StringLiteral(_))
            | (Self::Number, Expression::NumericLiteral(_))
            | (Self::Boolean, Expression::BooleanLiteral(_)) => true,
            (Self::Tag(tag), Expression::StringLiteral(s)) => {
                s.value.as_str() == Some(tag.as_str())
            }
            (Self::Array(t), Expression::ArrayExpression(a)) => a
                .elements
                .iter()
                .all(|e| e.as_expression().is_some_and(|e| t.accepts(e))),
            _ => false,
        }
    }
}

struct InlineVariant {
    owner: SymbolId,
    fields: BTreeMap<String, (bool, InlineField)>,
}

struct InlineUnion {
    discriminator: String,
    variants: Vec<InlineVariant>,
}

impl InlineUnion {
    fn tag<'a>(&self, variant: &'a InlineVariant) -> Option<&'a str> {
        match variant.fields.get(&self.discriminator) {
            Some((false, InlineField::Tag(tag))) => Some(tag),
            _ => None,
        }
    }
}

fn inline_union_definition(
    alias: &oxc_ast::ast::TSTypeAliasDeclaration<'_>,
) -> Option<InlineUnion> {
    use oxc_ast::ast::{PropertyKey, TSSignature, TSType};
    if alias.type_parameters.is_some() || alias.declare {
        return None;
    }
    let TSType::TSUnionType(union) = &alias.type_annotation else {
        return None;
    };
    if !(2..=16).contains(&union.types.len()) {
        return None;
    }
    let mut variants = Vec::new();
    for t in &union.types {
        let TSType::TSTypeLiteral(literal) = t else {
            return None;
        };
        let owner = TYPE_LITERALS.with(|ids| ids.borrow().get(&literal.span.start).copied())?;
        let mut fields = BTreeMap::new();
        for signature in &literal.members {
            let TSSignature::TSPropertySignature(property) = signature else {
                return None;
            };
            let PropertyKey::StaticIdentifier(key) = &property.key else {
                return None;
            };
            if property.computed || key.name == "__proto__" {
                return None;
            }
            let field =
                InlineField::annotation(&property.type_annotation.as_ref()?.type_annotation)?;
            if fields
                .insert(key.name.to_string(), (property.optional, field))
                .is_some()
            {
                return None;
            }
        }
        variants.push(InlineVariant { owner, fields });
    }
    // Distinct required literal tags prevent the constituents being collapsed by assignability.
    let discriminator = variants.first()?.fields.keys().find(|name| {
        let mut seen = BTreeSet::new();
        variants.iter().all(|v| matches!(v.fields.get(*name), Some((false, InlineField::Tag(tag))) if seen.insert(tag)))
    })?.clone();
    Some(InlineUnion {
        discriminator,
        variants,
    })
}

fn inline_alias<'a>(
    scope: &oxc_semantic::Scoping,
    groups: &'a BTreeMap<SymbolId, InlineUnion>,
    annotation: &oxc_ast::ast::TSType<'_>,
) -> Option<&'a InlineUnion> {
    use oxc_ast::ast::{TSType, TSTypeName};
    let TSType::TSTypeReference(reference) = annotation else {
        return None;
    };
    if reference.type_arguments.is_some() {
        return None;
    }
    let TSTypeName::IdentifierReference(id) = &reference.type_name else {
        return None;
    };
    groups.get(&scope.get_reference(id.reference_id.get()?).symbol_id()?)
}

fn inline_literal_owner(
    semantic: &oxc_semantic::Semantic<'_>,
    at: oxc_semantic::NodeId,
    object: &oxc_ast::ast::ObjectExpression<'_>,
    groups: &BTreeMap<SymbolId, InlineUnion>,
) -> Option<SymbolId> {
    use oxc_ast::ast::{Expression, ObjectPropertyKind, PropertyKey, PropertyKind};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let group = match nodes.parent_kind(at) {
        AstKind::VariableDeclarator(v)
            if v.init.as_ref().is_some_and(|e| e.span() == object.span) =>
        {
            inline_alias(scope, groups, &v.type_annotation.as_ref()?.type_annotation)?
        }
        AstKind::CallExpression(call) if call.type_arguments.is_none() => {
            let index = call
                .arguments
                .iter()
                .position(|a| a.span() == object.span)?;
            let Expression::Identifier(callee) = &call.callee else {
                return None;
            };
            let symbol = scope
                .get_reference(callee.reference_id.get()?)
                .symbol_id()?;
            if scope.symbol_declarations(symbol).count() != 1 || scope.symbol_is_mutated(symbol) {
                return None;
            }
            let AstKind::Function(function) = nodes.kind(scope.symbol_declaration(symbol)) else {
                return None;
            };
            if function.type_parameters.is_some()
                || function.params.rest.is_some()
                || function.body.is_none()
            {
                return None;
            }
            let parameter = function.params.items.get(index)?;
            inline_alias(
                scope,
                groups,
                &parameter.type_annotation.as_ref()?.type_annotation,
            )?
        }
        // `value = { … }` with `value` a parameter annotated by the alias: TypeScript gives the
        // right side of an assignment to an identifier the declared type of that identifier.
        AstKind::AssignmentExpression(assign)
            if assign.right.span() == object.span
                && assign.operator == oxc_syntax::operator::AssignmentOperator::Assign =>
        {
            let oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(target) = &assign.left
            else {
                return None;
            };
            let symbol = scope
                .get_reference(target.reference_id.get()?)
                .symbol_id()?;
            if scope.symbol_declarations(symbol).count() != 1 {
                return None;
            }
            let AstKind::FormalParameter(parameter) = nodes.kind(scope.symbol_declaration(symbol))
            else {
                return None;
            };
            if parameter.optional || parameter.initializer.is_some() {
                return None;
            }
            inline_alias(
                scope,
                groups,
                &parameter.type_annotation.as_ref()?.type_annotation,
            )?
        }
        _ => return None,
    };
    let mut properties = BTreeMap::new();
    for property in &object.properties {
        let ObjectPropertyKind::ObjectProperty(p) = property else {
            return None;
        };
        let PropertyKey::StaticIdentifier(key) = &p.key else {
            return None;
        };
        if p.computed
            || p.method
            || p.shorthand
            || p.kind != PropertyKind::Init
            || properties.insert(key.name.as_str(), &p.value).is_some()
        {
            return None;
        }
    }
    let mut candidates = group.variants.iter().filter(|v| {
        properties
            .iter()
            .all(|(name, value)| v.fields.get(*name).is_some_and(|(_, t)| t.accepts(value)))
            && v.fields
                .iter()
                .all(|(name, (optional, _))| *optional || properties.contains_key(name.as_str()))
    });
    let first = candidates.next()?;
    candidates.next().is_none().then_some(first.owner)
}

/// Resolve all direct reads of a union parameter as a group. No writes, aliases, nested
/// functions, computed keys, or control-flow joins are accepted. A single top-level
/// equality guard that returns on its true branch can filter the remaining constituents.
fn inline_parameter_sites(
    semantic: &oxc_semantic::Semantic<'_>,
    root: SymbolId,
    groups: &BTreeMap<SymbolId, InlineUnion>,
) -> Option<Vec<(u32, Vec<SymbolId>)>> {
    use oxc_ast::ast::{Expression, Statement};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let parameter = scope.symbol_declaration(root);
    let AstKind::FormalParameter(p) = nodes.kind(parameter) else {
        return None;
    };
    if p.optional
        || p.initializer.is_some()
        || scope.symbol_declarations(root).count() != 1
        || scope.symbol_is_mutated(root)
    {
        return None;
    }
    let group = inline_alias(scope, groups, &p.type_annotation.as_ref()?.type_annotation)?;
    let function_node = nodes
        .ancestors(parameter)
        .find(|n| matches!(n.kind(), AstKind::Function(_)))?;
    let AstKind::Function(function) = function_node.kind() else {
        return None;
    };
    if function.type_parameters.is_some() || function.generator || function.r#async {
        return None;
    }
    let body = function.body.as_ref()?;
    let mut guard = None;
    for statement in &body.statements {
        match statement {
            Statement::ExpressionStatement(_)
            | Statement::ReturnStatement(_)
            | Statement::VariableDeclaration(_) => {}
            Statement::IfStatement(test) if guard.is_none() && test.alternate.is_none() => {
                let Expression::BinaryExpression(binary) = test.test.without_parentheses() else {
                    return None;
                };
                if binary.operator != oxc_syntax::operator::BinaryOperator::StrictEquality {
                    return None;
                }
                let Expression::StaticMemberExpression(access) = binary.left.without_parentheses()
                else {
                    return None;
                };
                let Expression::Identifier(id) = access.object.without_parentheses() else {
                    return None;
                };
                if scope.get_reference(id.reference_id.get()?).symbol_id() != Some(root)
                    || access.property.name != group.discriminator.as_str()
                {
                    return None;
                }
                let Expression::StringLiteral(value) = binary.right.without_parentheses() else {
                    return None;
                };
                let value = value.value.as_str()?;
                if !group.variants.iter().any(|v| group.tag(v) == Some(value)) {
                    return None;
                }
                let returned = match &test.consequent {
                    Statement::ReturnStatement(r) => r.span,
                    Statement::BlockStatement(block) => match block.body.as_slice() {
                        [Statement::ReturnStatement(r)] => r.span,
                        _ => return None,
                    },
                    _ => return None,
                };
                guard = Some((test.span, access.span, returned, value));
            }
            _ => return None,
        }
    }
    let mut sites = Vec::new();
    for reference in scope.get_resolved_references(root) {
        let at = reference.node_id();
        let parent = nodes.parent_id(at);
        let AstKind::StaticMemberExpression(access) = nodes.kind(parent) else {
            return None;
        };
        if access.object.span() != nodes.kind(at).span() || access.optional {
            return None;
        }
        let mut selection = None;
        if !guard.is_some_and(|(_, test, _, _)| test == access.span) {
            let mut child = access.span;
            let mut statement = None;
            for ancestor in nodes.ancestors(parent) {
                match ancestor.kind() {
                    AstKind::ParenthesizedExpression(_)
                    | AstKind::TSNonNullExpression(_)
                    | AstKind::BinaryExpression(_) => {}
                    AstKind::LogicalExpression(logical) if logical.left.span() == child => {}
                    AstKind::ReturnStatement(_) | AstKind::ExpressionStatement(_) => {
                        statement = Some(ancestor.kind().span());
                        break;
                    }
                    _ => return None,
                }
                child = ancestor.kind().span();
            }
            let statement = statement?;
            if let Some((whole, _, returned, tag)) = guard {
                if statement == returned {
                    selection = Some((tag, true));
                } else if body.statements.iter().any(|s| s.span() == statement) {
                    if statement.start >= whole.end {
                        selection = Some((tag, false));
                    } else if statement.end > whole.start {
                        return None;
                    }
                } else {
                    return None;
                }
            } else if !body.statements.iter().any(|s| s.span() == statement) {
                return None;
            }
        }
        let variants: Vec<_> = group
            .variants
            .iter()
            .filter(|v| selection.is_none_or(|(tag, equal)| (group.tag(v) == Some(tag)) == equal))
            .collect();
        if variants.is_empty()
            || variants
                .iter()
                .any(|v| !v.fields.contains_key(access.property.name.as_str()))
        {
            return None;
        }
        sites.push((
            access.property.span.start,
            variants.iter().map(|v| v.owner).collect(),
        ));
    }
    Some(sites)
}

/// A type literal written directly in the annotation of a parameter (alone, or as a member of
/// an intersection or union there) of a function expression passed straight as a call argument,
/// when that parameter is a plain identifier without default whose every reference is the object
/// of a property access. Values of the literal's type are then only that parameter: the callback
/// has no name, so no project call can type an object literal with it, and the parameter never
/// flows anywhere whole (not returned, passed, spread, aliased or named in `typeof`). A member of
/// such a literal can only be referenced inside the function. Local variables typed by a
/// literal are confined the same way (see the first loop).
fn collect_confined_literals(semantic: &oxc_semantic::Semantic<'_>, module: &mut Module) {
    use oxc_ast::ast::{BindingPattern, Expression, TSType};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    let literal_starts = |t: &TSType<'_>| -> Vec<u32> {
        let direct = |t: &TSType<'_>| match t {
            TSType::TSTypeLiteral(l) => Some(l.span.start),
            _ => None,
        };
        match t {
            TSType::TSTypeLiteral(l) => vec![l.span.start],
            TSType::TSIntersectionType(i) => i.types.iter().filter_map(direct).collect(),
            TSType::TSUnionType(u) => u.types.iter().filter_map(direct).collect(),
            _ => Vec::new(),
        }
    };
    let only_accessed = |symbol: oxc_semantic::SymbolId| {
        scope.get_resolved_references(symbol).all(|reference| {
            let at = reference.node_id();
            matches!(
                nodes.kind(nodes.parent_id(at)),
                AstKind::StaticMemberExpression(m) if m.object.span() == nodes.kind(at).span()
            )
        })
    };
    // The same confinement for a local variable whose type is the literal, by annotation or by
    // an `as` assertion of its initializer: not exported, never reassigned, only ever accessed
    // by property. Its scope is its block for `let`/`const`, its function for `var` (the module
    // at top level); object literals contextually typed by the assertion are inside it.
    for node in nodes.iter() {
        let AstKind::VariableDeclarator(variable) = node.kind() else {
            continue;
        };
        let BindingPattern::BindingIdentifier(id) = &variable.id else {
            continue;
        };
        let Some(symbol) = id.symbol_id.get() else {
            continue;
        };
        if scope.symbol_is_mutated(symbol)
            || nodes
                .ancestors(node.id())
                .any(|n| matches!(n.kind(), AstKind::ExportNamedDeclaration(_)))
        {
            continue;
        }
        let accessed = only_accessed(symbol);
        // `const xs: { … }[] = []`: the literal is only an array element type.
        if let Some(annotation) = variable.type_annotation.as_ref() {
            if let TSType::TSArrayType(array) = &annotation.type_annotation {
                let empty = match variable.init.as_ref().map(|e| e.without_parentheses()) {
                    None => true,
                    Some(Expression::ArrayExpression(a)) => a.elements.is_empty(),
                    _ => false,
                };
                // `typeof xs` is admitted only as the whole annotation of another constant that
                // is itself an empty array never reassigned nor named in a type: no array
                // literal is then ever contextually typed by the element literal.
                let empty_array_const = |declarator: &oxc_ast::ast::VariableDeclarator<'_>| {
                    let BindingPattern::BindingIdentifier(other) = &declarator.id else {
                        return false;
                    };
                    let Some(other) = other.symbol_id.get() else {
                        return false;
                    };
                    matches!(
                        declarator.init.as_ref().map(|e| e.without_parentheses()),
                        None | Some(Expression::ArrayExpression(_))
                    ) && declarator.init.as_ref().is_none_or(|e| {
                        matches!(e.without_parentheses(), Expression::ArrayExpression(a) if a.elements.is_empty())
                    }) && !scope.symbol_is_mutated(other)
                        && !scope.get_resolved_references(other).any(|r| {
                            nodes
                                .ancestors(r.node_id())
                                .any(|n| matches!(n.kind(), AstKind::TSTypeQuery(_)))
                        })
                };
                let named_in_type = scope.get_resolved_references(symbol).any(|r| {
                    let Some(query) = nodes
                        .ancestors(r.node_id())
                        .find(|n| matches!(n.kind(), AstKind::TSTypeQuery(_)))
                    else {
                        return false;
                    };
                    let whole_annotation = match nodes.parent_kind(query.id()) {
                        AstKind::TSTypeAnnotation(a) => {
                            a.type_annotation.span() == query.kind().span()
                        }
                        _ => false,
                    };
                    let declarator =
                        nodes
                            .ancestors(query.id())
                            .nth(1)
                            .and_then(|n| match n.kind() {
                                AstKind::VariableDeclarator(d) => Some(d),
                                _ => None,
                            });
                    !(whole_annotation && declarator.is_some_and(empty_array_const))
                });
                if empty && !named_in_type {
                    for start in literal_starts(&array.element_type) {
                        if let Some(owner) =
                            TYPE_LITERALS.with(|ids| ids.borrow().get(&start).copied())
                        {
                            module.nolib_array_literals.insert(owner, annotation.span);
                        }
                    }
                }
            }
        }
        let mut starts = variable
            .type_annotation
            .as_ref()
            .map(|a| literal_starts(&a.type_annotation))
            .unwrap_or_default();
        if variable.type_annotation.is_none() {
            if let Some(Expression::TSAsExpression(cast)) =
                variable.init.as_ref().map(|e| e.without_parentheses())
            {
                starts = literal_starts(&cast.type_annotation);
            }
        }
        if starts.is_empty() || !accessed {
            continue;
        }
        // `let`/`const` live in their block (or loop head), `var` in its function.
        let block_scoped = matches!(
            nodes.parent_kind(node.id()),
            AstKind::VariableDeclaration(d) if !matches!(d.kind, oxc_ast::ast::VariableDeclarationKind::Var)
        );
        let span = nodes
            .ancestors(node.id())
            .skip(1)
            .find(|n| match n.kind() {
                AstKind::ArrowFunctionExpression(_)
                | AstKind::Function(_)
                | AstKind::Program(_) => true,
                AstKind::BlockStatement(_)
                | AstKind::FunctionBody(_)
                | AstKind::StaticBlock(_)
                | AstKind::SwitchStatement(_)
                | AstKind::ForStatement(_)
                | AstKind::ForInStatement(_)
                | AstKind::ForOfStatement(_) => block_scoped,
                _ => false,
            })
            .map(|n| n.kind().span());
        let Some(span) = span else { continue };
        for start in starts {
            if let Some(owner) = TYPE_LITERALS.with(|ids| ids.borrow().get(&start).copied()) {
                module.confined_literals.insert(owner, span);
            }
        }
    }
    for node in nodes.iter() {
        let AstKind::FormalParameter(p) = node.kind() else {
            continue;
        };
        let BindingPattern::BindingIdentifier(id) = &p.pattern else {
            continue;
        };
        let (Some(symbol), Some(annotation)) = (id.symbol_id.get(), p.type_annotation.as_ref())
        else {
            continue;
        };
        if p.initializer.is_some() || scope.symbol_is_mutated(symbol) {
            continue;
        }
        let Some(function) = nodes.ancestors(node.id()).find(|n| {
            matches!(
                n.kind(),
                AstKind::ArrowFunctionExpression(_) | AstKind::Function(_)
            )
        }) else {
            continue;
        };
        let anonymous_argument = match function.kind() {
            AstKind::ArrowFunctionExpression(_) => true,
            AstKind::Function(f) => f.id.is_none() && f.is_expression(),
            _ => false,
        } && matches!(
            nodes.kind(nodes.parent_id(function.id())),
            AstKind::CallExpression(call)
                if call.arguments.iter().any(|a| a.span() == function.kind().span())
        );
        if !anonymous_argument {
            continue;
        }
        let only_accessed = scope.get_resolved_references(symbol).all(|reference| {
            let at = reference.node_id();
            matches!(
                nodes.kind(nodes.parent_id(at)),
                AstKind::StaticMemberExpression(m) if m.object.span() == nodes.kind(at).span()
            )
        });
        if !only_accessed {
            continue;
        }
        let literals: Vec<_> = match &annotation.type_annotation {
            TSType::TSTypeLiteral(l) => vec![l.span.start],
            TSType::TSIntersectionType(t) => t
                .types
                .iter()
                .filter_map(|t| match t {
                    TSType::TSTypeLiteral(l) => Some(l.span.start),
                    _ => None,
                })
                .collect(),
            TSType::TSUnionType(t) => t
                .types
                .iter()
                .filter_map(|t| match t {
                    TSType::TSTypeLiteral(l) => Some(l.span.start),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };
        for start in literals {
            if let Some(owner) = TYPE_LITERALS.with(|ids| ids.borrow().get(&start).copied()) {
                module
                    .confined_literals
                    .insert(owner, function.kind().span());
            }
        }
    }
}

fn collect_inline_union_sites(semantic: &oxc_semantic::Semantic<'_>, module: &mut Module) {
    use oxc_ast::ast::{ObjectPropertyKind, PropertyKey};
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    if !nodes
        .program()
        .body
        .iter()
        .any(|s| s.is_module_declaration())
    {
        return;
    }
    let mut groups = BTreeMap::new();
    for node in nodes.iter() {
        if let AstKind::TSTypeAliasDeclaration(alias) = node.kind() {
            if let Some(symbol) = alias.id.symbol_id.get() {
                if scope.symbol_declarations(symbol).count() == 1 {
                    if let Some(group) = inline_union_definition(alias) {
                        let peers: Vec<_> = group.variants.iter().map(|v| v.owner).collect();
                        for owner in &peers {
                            module.inline_union_peers.insert(*owner, peers.clone());
                        }
                        groups.insert(symbol, group);
                    }
                }
            }
        }
    }
    if groups.is_empty() {
        return;
    }
    for symbol in scope.symbol_ids() {
        if let Some(sites) = inline_parameter_sites(semantic, symbol, &groups) {
            module.proven_union_sites.extend(sites);
        }
    }
    for node in nodes.iter() {
        if let AstKind::ObjectExpression(object) = node.kind() {
            if let Some(owner) = inline_literal_owner(semantic, node.id(), object, &groups) {
                for property in &object.properties {
                    if let ObjectPropertyKind::ObjectProperty(p) = property {
                        if let PropertyKey::StaticIdentifier(key) = &p.key {
                            module
                                .proven_union_sites
                                .insert(key.span.start, vec![owner]);
                        }
                    }
                }
            }
        }
    }
}

/// Collect declarations, member types, value types and typed member uses of one module.
fn members(semantic: &oxc_semantic::Semantic<'_>, module: &mut Module, injectors: Injectors) {
    use oxc_ast::ast::{
        BindingPattern, ClassElement, Expression, MethodDefinitionKind, ObjectPropertyKind,
        PropertyKey, TSSignature,
    };
    let scope = semantic.scoping();
    let nodes = semantic.nodes();
    for symbol in scope.symbol_ids() {
        let at = scope.symbol_declaration(symbol);
        if scope.symbol_declarations(symbol).count() != 1 || scope.symbol_is_mutated(symbol) {
            continue;
        }
        match nodes.kind(at) {
            AstKind::FormalParameter(p)
                if p.type_annotation.is_some()
                    && !p.optional
                    && p.initializer.is_none()
                    && matches!(&p.pattern, BindingPattern::BindingIdentifier(id) if id.symbol_id.get() == Some(symbol))
                    && scope.get_resolved_references(symbol).count() == 1 =>
            {
                module.single_use_parameters.insert(symbol);
            }
            AstKind::VariableDeclarator(v)
                if scope.symbol_flags(symbol).is_const_variable()
                    && v.type_annotation.is_none()
                    && matches!(&v.id, BindingPattern::BindingIdentifier(id) if id.symbol_id.get() == Some(symbol))
                    && matches!(v.init.as_ref(), Some(Expression::ObjectExpression(_))) =>
            {
                let declaration = nodes.parent_id(at);
                if !matches!(nodes.parent_kind(declaration), AstKind::Program(_)) {
                    continue;
                }
                let safe = scope.get_resolved_references(symbol).all(|r| {
                    let id = r.node_id();
                    let span = nodes.kind(id).span();
                    match nodes.parent_kind(id) {
                        AstKind::TSTypeQuery(query) => query.expr_name.span() == span,
                        AstKind::ComputedMemberExpression(access) if access.object.span() == span => {
                            // Accept only a direct read of a property of the selected value.
                            matches!(nodes.parent_kind(nodes.parent_id(id)), AstKind::StaticMemberExpression(member) if member.object.span() == access.span)
                                && !nodes.ancestors(id).any(|n| matches!(n.kind(), AstKind::AssignmentExpression(_) | AstKind::UpdateExpression(_) | AstKind::ForInStatement(_) | AstKind::ForOfStatement(_)))
                        }
                        _ => false,
                    }
                });
                if safe {
                    module.readonly_tables.insert(symbol);
                }
            }
            _ => {}
        }
    }
    // Each type literal is an anonymous declared type: a synthetic owner past the module's
    // symbols, so its property signatures have references like interface members.
    TYPE_LITERALS.with(|t| {
        let mut t = t.borrow_mut();
        t.clear();
        for node in nodes.iter() {
            if let AstKind::TSTypeLiteral(literal) = node.kind() {
                let id = SymbolId::from_usize(scope.symbols_len() + t.len());
                t.insert(literal.span.start, id);
            }
        }
    });
    let static_key = |key: &PropertyKey<'_>| match key {
        PropertyKey::StaticIdentifier(k) => Some((k.name.to_string(), k.span)),
        PropertyKey::StringLiteral(k) => k.value.as_str().map(|v| (v.to_owned(), k.span)),
        _ => None,
    };
    let identifier_key = |key: &PropertyKey<'_>| match key {
        PropertyKey::StaticIdentifier(k) => Some((k.name.to_string(), k.span)),
        _ => None,
    };
    let binding_symbol = |pattern: &BindingPattern<'_>| match pattern {
        BindingPattern::BindingIdentifier(id) => id.symbol_id.get(),
        _ => None,
    };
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
    let ty = |e: &Expression<'_>, at: oxc_semantic::NodeId| {
        expression_ty(e, enclosing_class(at), semantic, injectors)
    };
    let mut declare = |module: &mut Module,
                       owner: SymbolId,
                       name: &str,
                       span: Span,
                       write: bool,
                       t: Option<Ty>| {
        module.hit(Binding::Member(owner, intern(name)), span, write);
        module.declared_members.insert((owner, intern(name)));
        module.property_names.insert(intern(name));
        if let Some(t) = t {
            module.fields.insert((owner, name.to_owned()), t);
        }
    };
    let signatures =
        |module: &mut Module,
         owner: SymbolId,
         members: &oxc_allocator::Vec<'_, TSSignature<'_>>,
         declare: &mut dyn FnMut(&mut Module, SymbolId, &str, Span, bool, Option<Ty>)| {
            module.declared_types.insert(owner);
            for signature in members {
                match signature {
                    TSSignature::TSPropertySignature(p) if !p.computed => {
                        if let Some((name, span)) = static_key(&p.key) {
                            let t = optional_annotation(scope, p.type_annotation.as_deref())
                                .unwrap_or(Ty::Unknown);
                            declare(module, owner, &name, span, false, Some(t));
                        }
                    }
                    TSSignature::TSMethodSignature(m) if !m.computed => {
                        if let Some((name, span)) = static_key(&m.key) {
                            let t = function_ty(scope, &m.params, m.return_type.as_deref());
                            declare(module, owner, &name, span, false, Some(t));
                        }
                    }
                    _ => {}
                }
            }
        };
    let heritage = |module: &mut Module, owner: SymbolId, base: Option<SymbolId>| {
        if let Some(base) = base {
            module.extends.entry(owner).or_default().push(base);
        }
    };
    // The contextual type of what a function returns: its annotation; none (a fresh literal)
    // when nothing types the function itself (a declaration, a method, an unannotated variable).
    let returned = |function: oxc_semantic::NodeId| -> Ty {
        let annotation = match nodes.kind(function) {
            AstKind::Function(f) => f.return_type.as_deref(),
            AstKind::ArrowFunctionExpression(f) => f.return_type.as_deref(),
            _ => return Ty::Unknown,
        };
        if let Some(t) = optional_annotation(scope, annotation) {
            return t;
        }
        let parent = nodes.parent_id(function);
        let span = nodes.kind(function).span();
        match nodes.kind(parent) {
            AstKind::CallExpression(call) => {
                match call.arguments.iter().position(|a| a.span() == span) {
                    Some(arg) => Ty::CallbackReturn(Box::new(ty(&call.callee, parent)), arg),
                    None => Ty::Unknown,
                }
            }
            AstKind::NewExpression(_) => Ty::Unknown,
            AstKind::VariableDeclarator(v) if v.type_annotation.is_some() => Ty::Unknown,
            AstKind::VariableDeclarator(_) | AstKind::MethodDefinition(_) | AstKind::Program(_) => {
                Ty::Fresh
            }
            AstKind::ExportNamedDeclaration(_) | AstKind::ExportDefaultDeclaration(_) => Ty::Fresh,
            AstKind::PropertyDefinition(p)
                if p.type_annotation.is_none()
                    && p.value.as_ref().is_some_and(|v| v.span() == span) =>
            {
                Ty::Fresh
            }
            _ if matches!(nodes.kind(function), AstKind::Function(f) if f.id.is_some()) => {
                Ty::Fresh
            }
            _ => Ty::Unknown,
        }
    };
    // The contextual type of an expression position, for object-literal keys.
    let contextual = |start: oxc_semantic::NodeId| -> Ty {
        let mut id = start;
        let mut path: Vec<Result<String, ()>> = Vec::new();
        let mut steps = 0;
        let base = loop {
            steps += 1;
            if steps > 16 {
                break Ty::Unknown;
            }
            let parent = nodes.parent_id(id);
            let span = nodes.kind(id).span();
            match nodes.kind(parent) {
                AstKind::ParenthesizedExpression(_)
                | AstKind::ConditionalExpression(_)
                | AstKind::LogicalExpression(_) => {}
                AstKind::VariableDeclarator(v)
                    if v.init.as_ref().is_some_and(|i| i.span() == span) =>
                {
                    break optional_annotation(scope, v.type_annotation.as_deref())
                        .unwrap_or(Ty::Fresh);
                }
                AstKind::CallExpression(call) => {
                    break match call.arguments.iter().position(|a| a.span() == span) {
                        Some(i) => Ty::Param(Box::new(ty(&call.callee, parent)), i),
                        None => Ty::Unknown,
                    };
                }
                AstKind::NewExpression(new) => {
                    break match (
                        new.arguments.iter().position(|a| a.span() == span),
                        &new.callee,
                    ) {
                        (Some(i), Expression::Identifier(c)) => match c
                            .reference_id
                            .get()
                            .and_then(|r| scope.get_reference(r).symbol_id())
                        {
                            Some(s) => Ty::Param(
                                Box::new(Ty::Prop(Box::new(Ty::Sym(s)), "constructor".into())),
                                i,
                            ),
                            None => Ty::Unknown,
                        },
                        _ => Ty::Unknown,
                    };
                }
                AstKind::ObjectProperty(p) if p.value.span() == span => {
                    path.push(static_key(&p.key).map(|(k, _)| k).ok_or(()));
                    // ObjectProperty -> ObjectExpression
                    id = nodes.parent_id(parent);
                    continue;
                }
                AstKind::ArrayExpression(_) => {
                    path.push(Err(()));
                    id = parent;
                    continue;
                }
                // `{...expr}`: TypeScript gives a spread assignment the contextual type of the
                // object literal itself (`getContextualType`, SpreadAssignment). Not array spreads.
                AstKind::SpreadElement(spread)
                    if spread.argument.span() == span
                        && matches!(
                            nodes.kind(nodes.parent_id(parent)),
                            AstKind::ObjectExpression(_)
                        ) =>
                {
                    id = nodes.parent_id(parent);
                    continue;
                }
                AstKind::ReturnStatement(_) => {
                    let function = nodes.ancestors(parent).find(|n| {
                        matches!(
                            n.kind(),
                            AstKind::ArrowFunctionExpression(_) | AstKind::Function(_)
                        )
                    });
                    break match function {
                        Some(f) => returned(f.id()),
                        None => Ty::Unknown,
                    };
                }
                AstKind::ArrowFunctionExpression(f)
                    if !matches!(f.body, oxc_ast::ast::ArrowFunctionBody::FunctionBody(_)) =>
                {
                    break returned(parent);
                }
                AstKind::AssignmentExpression(assign) if assign.right.span() == span => {
                    break match &assign.left {
                        oxc_ast::ast::AssignmentTarget::StaticMemberExpression(m) => {
                            Ty::Prop(Box::new(ty(&m.object, parent)), m.property.name.to_string())
                        }
                        oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(i) => i
                            .reference_id
                            .get()
                            .and_then(|r| scope.get_reference(r).symbol_id())
                            .map_or(Ty::Unknown, Ty::Var),
                        oxc_ast::ast::AssignmentTarget::ComputedMemberExpression(m) => {
                            Ty::Elem(Box::new(ty(&m.object, parent)))
                        }
                        _ => Ty::Unknown,
                    };
                }
                AstKind::PropertyDefinition(field)
                    if field.value.as_ref().is_some_and(|v| v.span() == span) =>
                {
                    break optional_annotation(scope, field.type_annotation.as_deref())
                        .unwrap_or(Ty::Unknown);
                }
                // `for (const x of [{…}])`: array literals iterated without contextual type.
                AstKind::ForOfStatement(f) if f.right.span() == span => break Ty::Fresh,
                // `[{…}].map(…)`, `({…}).x`: a member access receiver has no contextual type.
                AstKind::StaticMemberExpression(m) if m.object.span() == span => break Ty::Fresh,
                AstKind::ComputedMemberExpression(m) if m.object.span() == span => break Ty::Fresh,
                // `{…} as const` gives the literal no contextual type: its members are its own
                // (readonly) declarations, like any fresh literal.
                AstKind::TSAsExpression(a)
                    if matches!(&a.type_annotation, oxc_ast::ast::TSType::TSTypeReference(r)
                        if matches!(&r.type_name, oxc_ast::ast::TSTypeName::IdentifierReference(n) if n.name == "const")) =>
                {
                    break Ty::Fresh;
                }
                AstKind::TSAsExpression(a) => break annotation_ty(scope, &a.type_annotation),
                AstKind::TSSatisfiesExpression(a) => {
                    break annotation_ty(scope, &a.type_annotation);
                }
                _ => break Ty::Unknown,
            }
            id = parent;
        };
        path.into_iter().rev().fold(base, |t, step| match step {
            Ok(key) => Ty::Prop(Box::new(t), key),
            Err(()) => Ty::Elem(Box::new(t)),
        })
    };
    let mut destructured: std::collections::HashSet<u32> = Default::default();
    // Object literals without contextual type are anonymous declared types.
    let mut minted: Vec<(
        SymbolId,
        &oxc_ast::ast::ObjectExpression<'_>,
        oxc_semantic::NodeId,
    )> = Vec::new();
    FRESH.with(|f| f.borrow_mut().clear());
    let synthetic_base = scope.symbols_len() + TYPE_LITERALS.with(|t| t.borrow().len());
    for node in nodes.iter() {
        if let AstKind::ObjectExpression(object) = node.kind() {
            if fresh_rooted(&contextual(node.id())) {
                let id = SymbolId::from_usize(synthetic_base + minted.len());
                FRESH.with(|f| f.borrow_mut().insert(object.span.start, id));
                minted.push((id, object, node.id()));
            }
        }
    }
    // After minting: a returned literal's type is its anonymous declared type, never one minted
    // for another module.
    // Inferred return types: every `return` of a function (and an arrow's expression body) has
    // the same deferred type.
    INFERRED.with(|i| {
        let mut returns: std::collections::HashMap<u32, Vec<Ty>> = Default::default();
        for node in nodes.iter() {
            let (function, value) = match node.kind() {
                AstKind::ReturnStatement(r) => {
                    let Some(value) = &r.argument else { continue };
                    let Some(function) = nodes.ancestors(node.id()).find(|n| {
                        matches!(
                            n.kind(),
                            AstKind::ArrowFunctionExpression(_) | AstKind::Function(_)
                        )
                    }) else {
                        continue;
                    };
                    (function.kind(), value)
                }
                AstKind::ArrowFunctionExpression(f) => match f.get_expression() {
                    Some(value) => (node.kind(), value),
                    None => continue,
                },
                _ => continue,
            };
            let key = match function {
                AstKind::Function(f) if !f.generator => f.params.span.start,
                AstKind::ArrowFunctionExpression(f) => f.params.span.start,
                _ => continue,
            };
            returns.entry(key).or_default().push(ty(value, node.id()));
        }
        let mut inferred = i.borrow_mut();
        inferred.clear();
        for (key, types) in returns {
            let first = format!("{:?}", types[0]);
            if types.iter().all(|t| format!("{t:?}") == first) {
                inferred.insert(key, types[0].clone());
            }
        }
    });
    // A fresh literal's key: an identifier, or a quoted name (`"a-b": v`, the same property as
    // an identifier of that spelling); its hit spans the text inside the quotes, like `o["a-b"]`.
    let literal_key = |p: &oxc_ast::ast::ObjectProperty<'_>| {
        if p.computed {
            return None;
        }
        identifier_key(&p.key).or_else(|| match &p.key {
            PropertyKey::StringLiteral(k) => Some((
                k.value.as_str()?.to_string(),
                Span::new(k.span.start + 1, k.span.end.saturating_sub(1)),
            )),
            _ => None,
        })
    };
    for (owner, object, at) in &minted {
        module.fresh_owners.insert(*owner);
        module.declared_types.insert(*owner);
        let mut parts = Vec::new();
        let mut names = BTreeSet::new();
        let mut complete = true;
        let mut spreads = false;
        for property in &object.properties {
            match property {
                ObjectPropertyKind::ObjectProperty(p) => {
                    if let Some((name, _)) = literal_key(p)
                        .filter(|_| !p.method && p.kind == oxc_ast::ast::PropertyKind::Init)
                    {
                        let key = intern(&name);
                        if name == "__proto__" || !names.insert(key) {
                            complete = false;
                        }
                        parts.push(LiteralPart::Own(key));
                    } else {
                        complete = false;
                    }
                }
                ObjectPropertyKind::SpreadProperty(p) => {
                    spreads = true;
                    // Only a call to a known function with a plain literal return can be copied
                    // exactly. No inferred class shape, union, optional key or generic substitution.
                    match ty(&p.argument, *at) {
                        Ty::Apply(callee) => match *callee {
                            Ty::Var(s) => parts.push(LiteralPart::Call(s)),
                            _ => complete = false,
                        },
                        _ => complete = false,
                    }
                }
            }
        }
        if complete {
            if spreads {
                module.literal_spreads.insert(*owner, parts);
            } else {
                module.spread_sources.insert(*owner);
            }
        }
        // No spread and only static or literal keys: TypeScript gives this literal no index
        // signature, even when a quoted key makes its member list opaque here.
        if object.properties.iter().all(|property| match property {
            ObjectPropertyKind::ObjectProperty(p) => {
                !p.computed
                    || matches!(
                        p.key.as_expression(),
                        Some(Expression::StringLiteral(_) | Expression::NumericLiteral(_))
                    )
            }
            _ => false,
        }) {
            module.index_free_literals.insert(*owner);
        }
        for property in &object.properties {
            let ObjectPropertyKind::ObjectProperty(p) = property else {
                // A spread copies members of another type.
                module.opaque_bases.insert(*owner);
                continue;
            };
            let Some((name, span)) = literal_key(p) else {
                module.opaque_bases.insert(*owner);
                continue;
            };
            let value = ty(&p.value, *at);
            declare(module, *owner, &name, span, true, Some(value));
            if p.shorthand {
                module.fresh_keys.insert(span.start, *owner);
            }
        }
    }
    for node in nodes.iter() {
        match node.kind() {
            AstKind::Class(class) => {
                let Some(owner) = class.id.as_ref().and_then(|id| id.symbol_id.get()) else {
                    continue;
                };
                module.declared_types.insert(owner);
                module.classes.insert(owner);
                if let Some(h) = &class.heritage {
                    module
                        .reference_heritage
                        .push((owner, ty(&h.expression, node.id())));
                }
                for implemented in &class.implements {
                    module
                        .reference_heritage
                        .push((owner, heritage_type(scope, &implemented.expression)));
                }
                if let Some(Expression::Identifier(base)) =
                    class.heritage.as_ref().map(|h| &h.expression)
                {
                    let base = base
                        .reference_id
                        .get()
                        .and_then(|r| scope.get_reference(r).symbol_id());
                    // An unresolved base (a global class) may declare any member.
                    if base.is_none() {
                        module.opaque_bases.insert(owner);
                    }
                    heritage(module, owner, base);
                } else if class.heritage.is_some() {
                    module.opaque_bases.insert(owner);
                }
                for element in &class.body.body {
                    match element {
                        ClassElement::MethodDefinition(method) if !method.computed => {
                            let f = &method.value;
                            if method.kind == MethodDefinitionKind::Constructor {
                                module.fields.insert(
                                    (owner, "constructor".into()),
                                    Ty::Fn(
                                        f.params
                                            .items
                                            .iter()
                                            .map(|p| param_annotation(scope, p))
                                            .collect(),
                                        Box::new(Ty::Sym(owner)),
                                    ),
                                );
                                for param in &f.params.items {
                                    if param.accessibility.is_none() && !param.readonly {
                                        continue;
                                    }
                                    let BindingPattern::BindingIdentifier(id) = &param.pattern
                                    else {
                                        continue;
                                    };
                                    let Some(symbol) = id.symbol_id.get() else {
                                        continue;
                                    };
                                    // A parameter property is one symbol: the parameter and
                                    // `this.name` are the same member.
                                    module
                                        .parameter_properties
                                        .insert(symbol, (owner, intern(&id.name)));
                                    module.parameter_property_sites.insert(symbol, id.span);
                                    module.declared_members.insert((owner, intern(&id.name)));
                                    module.property_names.insert(intern(&id.name));
                                    let t = optional_annotation(
                                        scope,
                                        param.type_annotation.as_deref(),
                                    )
                                    .or_else(|| {
                                        param.initializer.as_ref().map(|init| {
                                            expression_ty(init, Some(owner), semantic, injectors)
                                        })
                                    })
                                    .unwrap_or(Ty::Unknown);
                                    module.fields.insert((owner, id.name.to_string()), t);
                                }
                                continue;
                            }
                            let Some((name, span)) = identifier_key(&method.key) else {
                                continue;
                            };
                            let t = match method.kind {
                                MethodDefinitionKind::Get => {
                                    optional_annotation(scope, f.return_type.as_deref())
                                        .unwrap_or(Ty::Unknown)
                                }
                                _ => settled(
                                    f.r#async,
                                    f.generator,
                                    function_ty(scope, &f.params, f.return_type.as_deref()),
                                ),
                            };
                            if method.r#static {
                                module.static_members.insert((owner, intern(&name)));
                            }
                            declare(module, owner, &name, span, f.body.is_some(), Some(t));
                        }
                        ClassElement::PropertyDefinition(field) if !field.computed => {
                            if let Some((name, span)) = identifier_key(&field.key) {
                                if field.r#static {
                                    module.static_members.insert((owner, intern(&name)));
                                }
                                let t =
                                    optional_annotation(scope, field.type_annotation.as_deref())
                                        .or_else(|| {
                                            field.value.as_ref().map(|v| {
                                                expression_ty(v, Some(owner), semantic, injectors)
                                            })
                                        })
                                        .unwrap_or(Ty::Unknown);
                                declare(module, owner, &name, span, field.value.is_some(), Some(t));
                            }
                        }
                        ClassElement::AccessorProperty(_) | ClassElement::TSIndexSignature(_) => {
                            module.opaque_bases.insert(owner);
                        }
                        _ => {}
                    }
                }
            }
            AstKind::TSEnumDeclaration(declaration) => {
                let Some(owner) = declaration.id.symbol_id.get() else {
                    continue;
                };
                // A single enum with literal initializers, or numeric constant expressions
                // using earlier members of this same enum. Merges and arbitrary computations
                // remain unmodelled. Bare references are joined to their owning member below.
                let mut earlier = BTreeSet::new();
                let literal = |e: &Expression<'_>| match e {
                    Expression::StringLiteral(_) | Expression::NumericLiteral(_) => true,
                    Expression::UnaryExpression(u) => {
                        matches!(u.argument, Expression::NumericLiteral(_))
                    }
                    _ => false,
                };
                let scope_id = declaration.body.scope_id.get();
                let supported = declaration.body.members.iter().all(|member| {
                    let numeric = member
                        .initializer
                        .as_ref()
                        .is_none_or(|e| enum_numeric(e, scope, &earlier, 0));
                    let supported = numeric || member.initializer.as_ref().is_some_and(literal);
                    if numeric {
                        if let (Some(id), oxc_ast::ast::TSEnumMemberName::Identifier(name)) =
                            (scope_id, &member.id)
                        {
                            if let Some(s) = scope.get_binding(id, name.name) {
                                if scope.symbol_flags(s).is_enum_member()
                                    && scope.symbol_declaration(s) == member.node_id.get()
                                {
                                    earlier.insert(s);
                                }
                            }
                        }
                    }
                    supported
                });
                // A computed member (`X = f()`) does not change member identity: `E.X` still
                // names that member of the enum object. Only a regular, non-ambient, non-const
                // enum is admitted; its qualified type names stay unmodelled (see entry_use).
                let computed = !supported && !declaration.r#const && !declaration.declare;
                if module.declared_types.contains(&owner)
                    || scope.symbol_declarations(owner).count() != 1
                    || !(supported || computed)
                {
                    module.enums.remove(&owner);
                    module.opaque_bases.insert(owner);
                    continue;
                }
                if computed {
                    module.computed_enums.insert(owner);
                }
                module.declared_types.insert(owner);
                module.enums.insert(owner);
                for member in &declaration.body.members {
                    let (name, span) = match &member.id {
                        oxc_ast::ast::TSEnumMemberName::Identifier(id) => {
                            (id.name.to_string(), id.span)
                        }
                        oxc_ast::ast::TSEnumMemberName::String(lit) => match lit.value.as_str() {
                            Some(v) => (v.to_owned(), lit.span),
                            None => continue,
                        },
                        _ => {
                            module.opaque_bases.insert(owner);
                            continue;
                        }
                    };
                    declare(module, owner, &name, span, true, Some(Ty::Prim));
                }
            }
            AstKind::TSInterfaceDeclaration(interface) => {
                let Some(owner) = interface.id.symbol_id.get() else {
                    continue;
                };
                if scope.symbol_declarations(owner).count() == 1
                    && interface.extends.is_empty()
                    && interface.type_parameters.is_none()
                    && !interface.declare
                {
                    use oxc_ast::ast::TSType;
                    let mut fields = BTreeMap::new();
                    let complete = interface.body.body.iter().all(|signature| {
                        let TSSignature::TSPropertySignature(p) = signature else {
                            return false;
                        };
                        if p.computed || p.optional {
                            return false;
                        }
                        let Some((name, _)) = identifier_key(&p.key) else {
                            return false;
                        };
                        let kind = match p.type_annotation.as_ref().map(|t| &t.type_annotation) {
                            Some(TSType::TSStringKeyword(_)) => 1,
                            Some(TSType::TSNumberKeyword(_)) => 2,
                            Some(TSType::TSBooleanKeyword(_)) => 3,
                            _ => return false,
                        };
                        fields.insert(intern(&name), kind).is_none()
                    });
                    if complete && !fields.is_empty() {
                        module.primitive_records.insert(owner, fields);
                    }
                }
                for base in &interface.extends {
                    module
                        .reference_heritage
                        .push((owner, heritage_type(scope, &base.type_name)));
                    match &base.type_name {
                        oxc_ast::ast::TSTypeName::IdentifierReference(name) => {
                            let s = name
                                .reference_id
                                .get()
                                .and_then(|r| scope.get_reference(r).symbol_id());
                            if s.is_none() {
                                module.opaque_bases.insert(owner);
                            }
                            heritage(module, owner, s);
                        }
                        _ => {
                            module.opaque_bases.insert(owner);
                        }
                    }
                }
                let indexes = interface
                    .body
                    .body
                    .iter()
                    .filter(|s| matches!(s, TSSignature::TSIndexSignature(_)))
                    .count();
                for signature in &interface.body.body {
                    if let TSSignature::TSIndexSignature(index) = signature {
                        if indexes > 1 {
                            module.opaque_bases.insert(owner);
                            continue;
                        }
                        module.opaque_bases.insert(owner);
                        module.fields.insert(
                            (owner, INDEX.into()),
                            annotation_ty(scope, &index.type_annotation.type_annotation),
                        );
                    }
                }
                signatures(module, owner, &interface.body.body, &mut declare);
            }
            AstKind::TSTypeLiteral(literal) => {
                let Some(owner) =
                    TYPE_LITERALS.with(|t| t.borrow().get(&literal.span.start).copied())
                else {
                    continue;
                };
                if let [TSSignature::TSIndexSignature(index)] = literal.members.as_slice() {
                    if !index.r#static
                        && matches!(
                            index.parameter.type_annotation.type_annotation,
                            oxc_ast::ast::TSType::TSStringKeyword(_)
                        )
                    {
                        module.pure_string_indexes.insert(owner);
                    }
                }
                let indexes = literal
                    .members
                    .iter()
                    .filter(|s| matches!(s, TSSignature::TSIndexSignature(_)))
                    .count();
                for signature in &literal.members {
                    if let TSSignature::TSIndexSignature(index) = signature {
                        if indexes > 1 {
                            module.opaque_bases.insert(owner);
                            continue;
                        }
                        module.opaque_bases.insert(owner);
                        module.fields.insert(
                            (owner, INDEX.into()),
                            annotation_ty(scope, &index.type_annotation.type_annotation),
                        );
                    }
                }
                signatures(module, owner, &literal.members, &mut declare);
            }
            AstKind::TSTypeAliasDeclaration(alias) => {
                if let Some(s) = alias.id.symbol_id.get() {
                    module
                        .aliases
                        .insert(s, annotation_ty(scope, &alias.type_annotation));
                }
            }
            AstKind::Function(f) => {
                if let Some(s) = f.id.as_ref().and_then(|id| id.symbol_id.get()) {
                    if f.body.is_some()
                        && !f.r#async
                        && !f.generator
                        && f.type_parameters.is_none()
                        && f.return_type.is_none()
                        && scope.symbol_redeclarations(s).len() <= 1
                        && !scope.symbol_is_mutated(s)
                    {
                        module.spread_functions.insert(s);
                    }
                    module.values.insert(
                        s,
                        settled(
                            f.r#async,
                            f.generator,
                            function_ty(scope, &f.params, f.return_type.as_deref()),
                        ),
                    );
                }
            }
            // A rest parameter annotated as an array: without the standard library, `any`
            // (a tuple annotation stays unknown).
            AstKind::FormalParameters(list) => {
                if let Some(rest) = &list.rest {
                    if let BindingPattern::BindingIdentifier(id) = &rest.rest.argument {
                        if let (Some(symbol), Some(t)) = (
                            id.symbol_id.get(),
                            optional_annotation(scope, rest.type_annotation.as_deref()),
                        ) {
                            module.values.insert(symbol, t);
                        }
                    }
                }
            }
            AstKind::FormalParameter(param) => {
                let declared = optional_annotation(scope, param.type_annotation.as_deref())
                    .or_else(|| param.initializer.as_ref().map(|init| ty(init, node.id())))
                    .or_else(|| {
                        // A callback's parameter takes its type from the function it is passed to.
                        let function = nodes.ancestors(node.id()).find(|n| {
                            matches!(
                                n.kind(),
                                AstKind::ArrowFunctionExpression(_) | AstKind::Function(_)
                            )
                        })?;
                        let index = match nodes.parent_kind(node.id()) {
                            AstKind::FormalParameters(list) => {
                                list.items.iter().position(|p| p.span == param.span)
                            }
                            _ => None,
                        }?;
                        // `{ key: (p) => … }` or `{ key(p) { … } }` in a contextually typed object
                        // literal: the parameter of that property's function type.
                        if let AstKind::ObjectProperty(property) = nodes.parent_kind(function.id())
                        {
                            let (key, _) = static_key(&property.key).filter(|_| {
                                !property.computed
                                    && property.value.span() == function.kind().span()
                            })?;
                            let object = nodes.parent_id(nodes.parent_id(function.id()));
                            if !matches!(nodes.kind(object), AstKind::ObjectExpression(_)) {
                                return None;
                            }
                            return Some(Ty::Param(
                                Box::new(Ty::Prop(Box::new(contextual(object)), key)),
                                index,
                            ));
                        }
                        let AstKind::CallExpression(call) = nodes.parent_kind(function.id()) else {
                            return None;
                        };
                        let arg = call
                            .arguments
                            .iter()
                            .position(|a| a.span() == function.kind().span())?;
                        Some(Ty::Callback(
                            Box::new(ty(&call.callee, function.id())),
                            arg,
                            index,
                        ))
                    });
                let Some(t) = declared else { continue };
                match binding_symbol(&param.pattern) {
                    Some(symbol) => {
                        module.values.insert(symbol, t);
                    }
                    None => bind_pattern(module, &param.pattern, t, &mut destructured),
                }
            }
            AstKind::VariableDeclarator(variable) => {
                let declared = optional_annotation(scope, variable.type_annotation.as_deref());
                match &variable.id {
                    BindingPattern::BindingIdentifier(id) => {
                        let Some(symbol) = id.symbol_id.get() else {
                            continue;
                        };
                        let t = declared
                            .or_else(|| variable.init.as_ref().map(|v| ty(v, node.id())))
                            .or_else(|| {
                                // `for (const x of xs)`
                                let mut ancestors = nodes.ancestors(node.id()).skip(1);
                                match ancestors.next().map(|n| n.kind()) {
                                    Some(AstKind::ForOfStatement(f)) => {
                                        Some(Ty::Elem(Box::new(ty(&f.right, node.id()))))
                                    }
                                    _ => None,
                                }
                            })
                            .unwrap_or(Ty::Unknown);
                        module.values.insert(symbol, t);
                    }
                    // `const [a, b] = [x, y]`: an array literal destructured in place is typed
                    // as a tuple, element by element (no global `Array` needed).
                    BindingPattern::ArrayPattern(array)
                        if declared.is_none()
                            && matches!(
                                variable.init.as_ref().map(|i| i.without_parentheses()),
                                Some(Expression::ArrayExpression(_))
                            ) =>
                    {
                        let Some(Expression::ArrayExpression(literal)) =
                            variable.init.as_ref().map(|i| i.without_parentheses())
                        else {
                            continue;
                        };
                        use oxc_ast::ast::ArrayExpressionElement;
                        let spread = literal
                            .elements
                            .iter()
                            .any(|e| matches!(e, ArrayExpressionElement::SpreadElement(_)));
                        if !spread {
                            let items: Vec<_> = literal
                                .elements
                                .iter()
                                .map(|e| {
                                    e.as_expression().map_or(Ty::Unknown, |e| ty(e, node.id()))
                                })
                                .collect();
                            for (i, element) in array.elements.iter().enumerate() {
                                if let Some(element) = element {
                                    // Past the end: `undefined`.
                                    let t = items.get(i).cloned().unwrap_or(Ty::Prim);
                                    bind_pattern(module, element, t, &mut destructured);
                                }
                            }
                            if let Some(rest) = &array.rest {
                                if let BindingPattern::BindingIdentifier(id) = &rest.argument {
                                    if let Some(symbol) = id.symbol_id.get() {
                                        module.values.insert(
                                            symbol,
                                            Ty::Tuple(
                                                items
                                                    .into_iter()
                                                    .skip(array.elements.len())
                                                    .collect(),
                                            ),
                                        );
                                    }
                                }
                            }
                        } else {
                            // A lone spread of an ordinary array literal has the absent Array
                            // type, NOT a known tuple of its syntax children. Do not flatten
                            // it to guess types. A spread of any other value is still unknown.
                            let plain = matches!(literal.elements.as_slice(), [ArrayExpressionElement::SpreadElement(s)] if matches!(s.argument.without_parentheses(), Expression::ArrayExpression(_)));
                            let t = if plain {
                                Ty::NoLibArraySpread
                            } else {
                                Ty::Unknown
                            };
                            for element in array.elements.iter().flatten() {
                                bind_pattern(module, element, t.clone(), &mut destructured);
                            }
                        }
                    }
                    pattern => {
                        let t = declared
                            .or_else(|| variable.init.as_ref().map(|v| ty(v, node.id())))
                            .or_else(|| {
                                match nodes.ancestors(node.id()).nth(1).map(|n| n.kind()) {
                                    Some(AstKind::ForOfStatement(f)) => {
                                        Some(Ty::Elem(Box::new(ty(&f.right, node.id()))))
                                    }
                                    _ => None,
                                }
                            });
                        if let Some(t) = t {
                            bind_pattern(module, pattern, t, &mut destructured);
                        }
                    }
                }
            }
            AstKind::BinaryExpression(binary)
                if binary.operator == oxc_syntax::operator::BinaryOperator::Instanceof =>
            {
                // Only a reference rooted at a variable is narrowed for later reads; `this.x`
                // and other roots narrow conservatively everywhere in the module.
                match expression_root(&binary.left, scope) {
                    Some(root) => {
                        module.narrowed_roots.insert(root);
                    }
                    None => {
                        let parent = nodes.parent_id(node.id());
                        let proved = matches!(nodes.kind(parent), AstKind::IfStatement(guard)
                            if guard.test.span() == binary.span && complete_this_guard(semantic, parent, guard).is_some());
                        if !proved {
                            module.narrowing = true;
                        }
                    }
                }
            }
            // A type guard narrows where it is called: record its name, and every callee name.
            AstKind::TSTypePredicate(_) => {
                let mut binding = None;
                let named = nodes.ancestors(node.id()).find_map(|n| match n.kind() {
                    AstKind::Function(f) => {
                        binding = f.id.as_ref().and_then(|id| id.symbol_id.get());
                        Some(f.id.as_ref().map(|id| id.name.to_string()))
                    }
                    AstKind::MethodDefinition(m) => Some(identifier_key(&m.key).map(|(k, _)| k)),
                    AstKind::TSMethodSignature(m) => Some(identifier_key(&m.key).map(|(k, _)| k)),
                    AstKind::VariableDeclarator(v) => Some(match &v.id {
                        BindingPattern::BindingIdentifier(id) => {
                            binding = id.symbol_id.get();
                            Some(id.name.to_string())
                        }
                        _ => None,
                    }),
                    _ => None,
                });
                // Confined: a single non-exported declaration only ever called directly here.
                let confined = binding.is_some_and(|symbol| {
                    let declaration = scope.symbol_declaration(symbol);
                    scope.symbol_declarations(symbol).count() == 1
                        && !scope.symbol_is_mutated(symbol)
                        && !nodes.ancestors(declaration).any(|a| {
                            matches!(
                                a.kind(),
                                AstKind::ExportNamedDeclaration(_)
                                    | AstKind::ExportDefaultDeclaration(_)
                            )
                        })
                        && scope.get_resolved_references(symbol).all(|r| {
                            let at = r.node_id();
                            matches!(nodes.parent_kind(at), AstKind::CallExpression(c)
                                if c.callee.span() == nodes.kind(at).span())
                        })
                });
                match named.flatten() {
                    Some(name) if confined => {
                        module.local_guards.insert(name);
                    }
                    Some(name) => {
                        module.guards.insert(format!(".{name}"));
                        module.guards.insert(name);
                    }
                    // An anonymous guard: narrowing anywhere in this module.
                    None => module.narrowing = true,
                }
            }
            AstKind::CallExpression(call) => {
                let callee = match &call.callee {
                    Expression::Identifier(id) => Some(id.name.to_string()),
                    Expression::StaticMemberExpression(m) => Some(format!(".{}", m.property.name)),
                    _ => None,
                };
                if let Some(callee) = callee {
                    module
                        .callees
                        .insert(callee.trim_start_matches('.').to_owned());
                    let mut roots = Vec::new();
                    let mut rooted = true;
                    for argument in &call.arguments {
                        match argument
                            .as_expression()
                            .and_then(|e| expression_root(e, scope))
                        {
                            Some(root) => roots.push(root),
                            // A literal or computed argument has nothing to narrow later.
                            None => {
                                rooted &= argument.as_expression().is_some_and(|e| {
                                    !matches!(
                                        e.without_parentheses(),
                                        Expression::ThisExpression(_)
                                            | Expression::StaticMemberExpression(_)
                                            | Expression::ComputedMemberExpression(_)
                                    )
                                })
                            }
                        }
                    }
                    module.guard_calls.push((callee, rooted.then_some(roots)));
                }
            }
            _ => {}
        }
    }
    for node in nodes.iter() {
        match node.kind() {
            // `E.X` in a type annotation names the same enum member as the value access.
            // Only a qualifier resolving to a supported enum can join a member's references.
            AstKind::TSQualifiedName(name) => {
                module.entries.push(Entry {
                    object: Ty::EnumQualifier(Box::new(qualifier_value(scope, &name.left))),
                    name: intern(&name.right.name),
                    span: name.right.span,
                    write: false,
                    key: false,
                });
            }
            // `T["key"]` in a type names member `key` of `T` (TypeScript reports the literal,
            // inside its quotes).
            AstKind::TSIndexedAccessType(access) => {
                use oxc_ast::ast::{TSLiteral, TSType};
                if let TSType::TSLiteralType(literal) = &access.index_type {
                    if let TSLiteral::StringLiteral(key) = &literal.literal {
                        if let Some(name) = key.value.as_str() {
                            module.property_names.insert(intern(name));
                            module.entries.push(Entry {
                                object: annotation_ty(scope, &access.object_type),
                                name: intern(name),
                                span: Span::new(key.span.start + 1, key.span.end.saturating_sub(1)),
                                write: false,
                                key: false,
                            });
                        }
                    }
                }
            }
            // `({ a, b: x } = value)`: each key reads a member of the value; a shorthand key
            // also writes its variable (reported as a write, like a destructuring declaration).
            AstKind::AssignmentExpression(assign) => {
                let object = ty(&assign.right, node.id());
                assign_target_entries(module, &assign.left, object);
            }
            AstKind::StaticMemberExpression(access) => {
                module.property_names.insert(intern(&access.property.name));
                // After an assertion proven to intersect the narrowed class (see
                // `assertion_intersection`): each constituent's declaration is referenced.
                if let Some((class, literal)) =
                    assertion_intersection(semantic, node.id(), &access.object)
                {
                    module
                        .proven_union_sites
                        .insert(access.property.span.start, vec![class, literal]);
                }
                let write = match nodes.parent_kind(node.id()) {
                    AstKind::AssignmentExpression(assign) => assign.left.span() == access.span,
                    AstKind::UpdateExpression(update) => update.argument.span() == access.span,
                    _ => false,
                };
                let object = match guarded_owner(semantic, node.id(), &access.object) {
                    Some(target) => Ty::Sym(target),
                    None => flow_object(
                        semantic,
                        module,
                        node.id(),
                        &access.object,
                        access.property.span.start,
                    )
                    .unwrap_or_else(|| ty(&access.object, node.id())),
                };
                module.entries.push(Entry {
                    object,
                    name: intern(&access.property.name),
                    span: access.property.span,
                    write,
                    key: false,
                });
            }
            AstKind::ComputedMemberExpression(access) => {
                // `o["name"]` is a property reference TypeScript resolves through `o`'s type; it
                // reports the literal inside its quotes, as a read even when assigned.
                if let Expression::StringLiteral(key) = &access.expression {
                    if let Some(name) = key.value.as_str() {
                        module.property_names.insert(intern(name));
                        // TypeScript never flags a string-literal access as a write.
                        let start = key.span.start + 1;
                        let object = match guarded_owner(semantic, node.id(), &access.object) {
                            Some(target) => Ty::Sym(target),
                            None => flow_object(semantic, module, node.id(), &access.object, start)
                                .unwrap_or_else(|| ty(&access.object, node.id())),
                        };
                        module.entries.push(Entry {
                            object,
                            name: intern(name),
                            span: Span::new(key.span.start + 1, key.span.end.saturating_sub(1)),
                            write: false,
                            key: false,
                        });
                    }
                }
            }
            AstKind::ObjectExpression(object) => {
                let minted = FRESH.with(|f| f.borrow().contains_key(&object.span.start));
                let context = contextual(node.id());
                for property in &object.properties {
                    let ObjectPropertyKind::ObjectProperty(p) = property else {
                        continue;
                    };
                    let Some((name, span)) = identifier_key(&p.key).filter(|_| !p.computed) else {
                        continue;
                    };
                    module.property_names.insert(intern(&name));
                    if p.shorthand {
                        module.shorthands.insert(p.key.span().start);
                    }
                    if minted {
                        continue;
                    }
                    module.entries.push(Entry {
                        object: context.clone(),
                        name: intern(&name),
                        span,
                        write: true,
                        key: true,
                    });
                }
            }
            AstKind::BindingProperty(p) => {
                if let Some((name, _)) = static_key(&p.key) {
                    module.property_names.insert(intern(&name));
                }
                if let Some((name, _)) =
                    static_key(&p.key).filter(|_| !destructured.contains(&p.key.span().start))
                {
                    module.unresolved_names.insert(intern(&name));
                    module
                        .unresolved_sites
                        .push((intern(&name), p.key.span().start));
                }
                if p.shorthand {
                    module.shorthands.insert(p.key.span().start);
                }
            }
            _ => {}
        }
    }
    // Global type declarations: every top-level declaration of a script, and `declare global`.
    {
        use oxc_ast::ast::{Declaration, Statement};
        let program = nodes.program();
        let script = !program.body.iter().any(|s| s.is_module_declaration());
        let mut names = Vec::new();
        let visit = |statements: &[Statement<'_>], names: &mut Vec<String>| {
            for statement in statements {
                let declaration = statement.as_declaration();
                match declaration {
                    Some(Declaration::TSTypeAliasDeclaration(d)) => {
                        names.push(d.id.name.to_string())
                    }
                    Some(Declaration::TSInterfaceDeclaration(d)) => {
                        names.push(d.id.name.to_string())
                    }
                    Some(Declaration::ClassDeclaration(d)) => {
                        names.extend(d.id.as_ref().map(|i| i.name.to_string()))
                    }
                    Some(Declaration::TSEnumDeclaration(d)) => names.push(d.id.name.to_string()),
                    Some(Declaration::TSNamespaceDeclaration(d)) => names.push(d.id.to_string()),
                    _ => {}
                }
            }
        };
        if script {
            visit(&program.body, &mut names);
        }
        for node in nodes.iter() {
            if let AstKind::TSGlobalDeclaration(d) = node.kind() {
                visit(&d.body.body, &mut names);
            }
        }
        module.global_types.extend(names);
    }
    // `catch (e)` binds `any` without strict options (the oracle's configuration), or its
    // explicit annotation.
    for node in nodes.iter() {
        if let AstKind::CatchParameter(c) = node.kind() {
            if let oxc_ast::ast::BindingPattern::BindingIdentifier(id) = &c.pattern {
                if let Some(symbol) = id.symbol_id.get() {
                    let t = match c.type_annotation.as_deref() {
                        None => Ty::Any,
                        Some(a) => annotation_ty(scope, &a.type_annotation),
                    };
                    module.values.entry(symbol).or_insert(t);
                }
            }
        }
    }
    // `const e = guarded.member` (or a copy of the guarded reference) inside a proved narrowing:
    // the variable's type follows the narrowed receiver, as in TypeScript's flow typing.
    for node in nodes.iter() {
        let AstKind::VariableDeclarator(v) = node.kind() else {
            continue;
        };
        let (oxc_ast::ast::BindingPattern::BindingIdentifier(id), None, Some(init)) =
            (&v.id, &v.type_annotation, &v.init)
        else {
            continue;
        };
        let Some(symbol) = id.symbol_id.get() else {
            continue;
        };
        let Expression::StaticMemberExpression(member) = init.without_parentheses() else {
            continue;
        };
        let Expression::Identifier(object) = &member.object else {
            continue;
        };
        let Some(root) = object
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id())
        else {
            continue;
        };
        if !module.narrowed_roots.contains(&root) || member.optional {
            continue;
        }
        let Some(&(site, _)) = FlowCx::new(semantic, FlowRoot::Var(root), 0)
            .sites
            .iter()
            .find(|(_, span)| *span == object.span)
        else {
            continue;
        };
        let access = nodes.parent_id(site);
        if let (Flow::Narrowed(target), _) = receiver_flow(semantic, access, &member.object) {
            module.values.insert(
                symbol,
                Ty::Prop(Box::new(Ty::Sym(target)), member.property.name.to_string()),
            );
        }
    }
    collect_inline_union_sites(semantic, module);
    collect_confined_literals(semantic, module);
    // Enum member symbols are lexically bound within the enum's body. Join those exact
    // bindings to the qualified member symbol; an unrelated X or a member of another enum
    // must not be joined simply because its spelling matches.
    let enum_aliases: Vec<_> = module
        .enum_members
        .iter()
        .filter_map(|&symbol| {
            let at = scope.symbol_declaration(symbol);
            let AstKind::TSEnumMember(member) = nodes.kind(at) else {
                return None;
            };
            let oxc_ast::ast::TSEnumMemberName::Identifier(name) = &member.id else {
                return None;
            };
            let owner = nodes.ancestors(at).find_map(|node| match node.kind() {
                AstKind::TSEnumDeclaration(declaration) => declaration.id.symbol_id.get(),
                _ => None,
            })?;
            let key = intern(&name.name);
            if module.enums.contains(&owner)
                && module.declared_members.contains(&(owner, key))
                && scope.symbol_declarations(symbol).count() == 1
            {
                Some((symbol, owner, key))
            } else {
                None
            }
        })
        .collect();
    for (symbol, owner, name) in enum_aliases {
        for hit in module
            .occurrences
            .remove(&Binding::Local(symbol))
            .unwrap_or_default()
        {
            module.hit(Binding::Member(owner, name), hit.span, hit.write);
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
}

/// Follow imports from a module-local symbol: `(module, symbol)`.
fn follow<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    symbol: SymbolId,
) -> Option<(&'a str, SymbolId)> {
    match canonical(modules, file, Binding::Local(symbol)) {
        (f, Binding::Local(s)) => Some((f, s)),
        _ => None,
    }
}

/// Member entries of a destructuring assignment target read from a value of type `object`.
fn assign_target_entries(
    module: &mut Module,
    target: &oxc_ast::ast::AssignmentTarget<'_>,
    object: Ty,
) {
    use oxc_ast::ast::{
        AssignmentTarget, AssignmentTargetMaybeDefault, AssignmentTargetProperty as P,
    };
    fn inner<'b, 'a>(m: &'b AssignmentTargetMaybeDefault<'a>) -> Option<&'b AssignmentTarget<'a>> {
        match m {
            AssignmentTargetMaybeDefault::AssignmentTargetWithDefault(d) => Some(&d.binding),
            other => other.as_assignment_target(),
        }
    }
    match target {
        AssignmentTarget::ObjectAssignmentTarget(pattern) => {
            for property in &pattern.properties {
                let (name, span, shorthand, nested) = match property {
                    P::AssignmentTargetPropertyIdentifier(p) => {
                        (p.binding.name.to_string(), p.binding.span, true, None)
                    }
                    P::AssignmentTargetPropertyProperty(p) => match &p.name {
                        oxc_ast::ast::PropertyKey::StaticIdentifier(k) if !p.computed => {
                            (k.name.to_string(), k.span, false, inner(&p.binding))
                        }
                        // A quoted or computed key: its member is not resolved, so every member
                        // of that name is refused rather than missed.
                        oxc_ast::ast::PropertyKey::StringLiteral(k) => {
                            if let Some(v) = k.value.as_str() {
                                module.unresolved_names.insert(intern(v));
                                module.unresolved_sites.push((intern(v), k.span.start));
                            }
                            continue;
                        }
                        _ => continue,
                    },
                };
                if shorthand {
                    module.shorthands.insert(span.start);
                }
                module.property_names.insert(intern(&name));
                module.entries.push(Entry {
                    object: object.clone(),
                    name: intern(&name),
                    span,
                    write: shorthand,
                    key: false,
                });
                if let Some(nested) = nested {
                    assign_target_entries(
                        module,
                        nested,
                        Ty::Prop(Box::new(object.clone()), name.clone()),
                    );
                }
            }
        }
        AssignmentTarget::ArrayAssignmentTarget(pattern) => {
            for element in pattern.elements.iter().flatten() {
                if let Some(nested) = inner(element) {
                    assign_target_entries(module, nested, Ty::Elem(Box::new(object.clone())));
                }
            }
        }
        _ => {}
    }
}

/// The variable a narrowable reference starts from (`x`, `x.a`, `x[i]`, `x!`, `(x)`).
fn expression_root(
    e: &oxc_ast::ast::Expression<'_>,
    scope: &oxc_semantic::Scoping,
) -> Option<SymbolId> {
    use oxc_ast::ast::Expression;
    match e.without_parentheses() {
        Expression::Identifier(id) => id
            .reference_id
            .get()
            .and_then(|r| scope.get_reference(r).symbol_id()),
        Expression::StaticMemberExpression(m) => expression_root(&m.object, scope),
        Expression::ComputedMemberExpression(m) => expression_root(&m.object, scope),
        Expression::TSNonNullExpression(n) => expression_root(&n.expression, scope),
        Expression::TSAsExpression(a) => expression_root(&a.expression, scope),
        _ => None,
    }
}

/// Every variable a deferred type is read through, following this module's own variables.
fn ty_roots(module: &Module, t: &Ty, depth: usize, out: &mut Vec<SymbolId>) -> bool {
    if depth > 16 {
        return false;
    }
    match t {
        Ty::Var(s) => {
            out.push(*s);
            match module.values.get(s) {
                Some(v) => ty_roots(module, v, depth + 1, out),
                None => true,
            }
        }
        Ty::Prop(t, _)
        | Ty::Elem(t)
        | Ty::TupleAt(t, _)
        | Ty::TupleTail(t, _)
        | Ty::Apply(t)
        | Ty::Awaited(t)
        | Ty::Param(t, _)
        | Ty::Callback(t, _, _)
        | Ty::CallbackReturn(t, _)
        | Ty::Instance(t)
        | Ty::NsType(t, _)
        | Ty::EnumQualifier(t) => ty_roots(module, t, depth + 1, out),
        Ty::KeyOf(t) | Ty::NumberIndex(t) => ty_roots(module, t, depth + 1, out),
        Ty::Either(a, b) | Ty::Index(a, b) => {
            ty_roots(module, a, depth + 1, out) && ty_roots(module, b, depth + 1, out)
        }
        Ty::Union(parts) | Ty::Inter(parts) | Ty::Tuple(parts) => {
            parts.iter().all(|p| ty_roots(module, p, depth + 1, out))
        }
        Ty::OpenTuple(prefix, rest) => {
            prefix.iter().all(|p| ty_roots(module, p, depth + 1, out))
                && rest
                    .as_deref()
                    .is_none_or(|r| ty_roots(module, r, depth + 1, out))
        }
        Ty::Spread(parts, own) => {
            parts.iter().all(|p| ty_roots(module, p, depth + 1, out))
                && ty_roots(module, own, depth + 1, out)
        }
        // `this.x` (a class's own type) is narrowed only through the module-wide flag.
        Ty::Sym(_)
        | Ty::Any
        | Ty::Global
        | Ty::Prim
        | Ty::Unknown
        | Ty::Fresh
        | Ty::Fn(..)
        | Ty::NoLibArraySpread => true,
    }
}

/// The field key of a type's index signature value type.
const INDEX: &str = "\u{0}index";

/// Resolve an explicitly recorded `keyof` through value/type aliases only. A matching
/// owner proves the key belongs to the same table; no arbitrary string or numeric key is
/// treated as a member name.
fn key_owner<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    ty: &Ty,
    depth: usize,
) -> Option<(&'a str, SymbolId)> {
    if depth > 24 {
        return None;
    }
    match ty {
        Ty::KeyOf(t) => match evaluate(modules, file, t, depth + 1) {
            Value::Owner(f, s) => Some((f, s)),
            _ => None,
        },
        Ty::Var(s) | Ty::Sym(s) => {
            let (f, s) = follow(modules, file, *s)?;
            let t = if matches!(ty, Ty::Var(_)) {
                modules[f].values.get(&s)?
            } else {
                modules[f].aliases.get(&s)?
            };
            key_owner(modules, f, t, depth + 1)
        }
        _ => None,
    }
}

/// Evaluate `ty`, recorded in `file`, across modules.
fn evaluate<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    ty: &Ty,
    depth: usize,
) -> Value<'a> {
    if depth > 24 {
        return Value::Unknown;
    }
    let again = |f: &'a str, t: &Ty| evaluate(modules, f, t, depth + 1);
    match ty {
        // Without the standard library, every global value is the error type.
        Ty::Any | Ty::Global => Value::Any,
        // TypeScript's spread of an `any` operand is `any`, whatever else the literal holds.
        Ty::Spread(operands, own) => {
            if operands
                .iter()
                .any(|t| matches!(again(file, t), Value::Any))
            {
                Value::Any
            } else {
                again(file, own)
            }
        }
        Ty::Prim | Ty::KeyOf(_) => Value::Prim,
        Ty::Unknown => Value::Unknown,
        Ty::Fresh => Value::Fresh,
        Ty::Fn(ps, r) => Value::Fn(file, ps.clone(), (**r).clone()),
        Ty::Tuple(items) => Value::Tuple(file, items.clone()),
        Ty::OpenTuple(prefix, rest) => {
            Value::OpenTuple(file, prefix.clone(), rest.as_deref().cloned())
        }
        Ty::NoLibArraySpread => {
            if modules.values().any(|m| m.array_globals) {
                Value::Unknown
            } else {
                Value::Any
            }
        }
        Ty::TupleAt(t, i) => match again(file, t) {
            Value::Tuple(f, items) => items.get(*i).map_or(Value::Unknown, |item| again(f, item)),
            // Prefix positions read their element type (an optional element read as its type,
            // `undefined` aside, as members are read); later positions read the rest element.
            Value::OpenTuple(f, prefix, rest) => match prefix.get(*i) {
                Some(item) => again(f, item),
                None => rest.map_or(Value::Unknown, |e| again(f, &e)),
            },
            _ => again(file, &Ty::Elem(t.clone())),
        },
        Ty::TupleTail(t, i) => match again(file, t) {
            Value::Tuple(f, items) if *i <= items.len() => {
                Value::Tuple(f, items.into_iter().skip(*i).collect())
            }
            // Past the prefix only `...E[]` remains: an ordinary array, the error type without
            // the library (unless the workspace declares an `Array` global).
            Value::OpenTuple(_, prefix, Some(_))
                if *i >= prefix.len() && !modules.values().any(|m| m.array_globals) =>
            {
                Value::Any
            }
            Value::Any | Value::Prim => Value::Any,
            _ => Value::Unknown,
        },
        Ty::Sym(s) => {
            let Some((f, s)) = follow(modules, file, *s) else {
                return Value::Unknown;
            };
            if modules[f].absent_imports.contains(&s) {
                return Value::Any;
            }
            match modules[f].aliases.get(&s) {
                Some(alias) => again(f, alias),
                // As a type, an enum is the union of its literal members.
                None if modules[f].enums.contains(&s) => Value::Prim,
                None => Value::Owner(f, s),
            }
        }
        Ty::Var(s) => {
            let Some((f, s)) = follow(modules, file, *s) else {
                return Value::Unknown;
            };
            if modules[f].absent_imports.contains(&s) {
                return Value::Any;
            }
            if let Some(spec) = modules[f].namespaces.get(&s) {
                return match relative_target(modules, f, spec) {
                    Some(target) => Value::Namespace(target),
                    None => Value::Unknown,
                };
            }
            match modules[f].values.get(&s) {
                Some(t) => again(f, t),
                None if modules[f].classes.contains(&s) => Value::Class(f, s),
                // The enum object: its members are the declared enum members.
                None if modules[f].enums.contains(&s) => Value::Owner(f, s),
                None => Value::Unknown,
            }
        }
        Ty::EnumQualifier(t) => again(file, t),
        Ty::NsType(base, name) => match again(file, base) {
            Value::Any => Value::Any,
            Value::Owner(f, s) if modules[f].computed_enums.contains(&s) => Value::Unknown,
            Value::Owner(f, s) if modules[f].enums.contains(&s) => {
                if modules[f].declared_members.contains(&(s, intern(name))) {
                    Value::Prim
                } else {
                    Value::Unknown
                }
            }
            Value::Namespace(m) => match modules[m].exports.get(name) {
                Some(Some(Binding::Local(s))) => again(m, &Ty::Sym(*s)),
                _ => Value::Unknown,
            },
            _ => Value::Unknown,
        },
        Ty::Inter(parts) => {
            let mut owners: Vec<(&'a str, SymbolId)> = Vec::new();
            for part in parts {
                match again(file, part) {
                    Value::Any => return Value::Any,
                    Value::Owner(f, s) => owners.push((f, s)),
                    Value::Both(more) => owners.extend(more),
                    _ => return Value::Unknown,
                }
            }
            owners.sort();
            owners.dedup();
            match owners.as_slice() {
                [(f, s)] => Value::Owner(f, *s),
                [] => Value::Unknown,
                _ => Value::Both(owners),
            }
        }
        Ty::Union(parts) => {
            let mut owners: Vec<Vec<(&'a str, SymbolId)>> = Vec::new();
            for part in parts {
                match again(file, part) {
                    Value::Any => return Value::Any,
                    Value::Prim => {}
                    Value::Owner(f, s) => owners.push(vec![(f, s)]),
                    Value::Both(group) => owners.push(group),
                    Value::Owners(more) => owners.extend(more),
                    _ => return Value::Unknown,
                }
            }
            owners.sort();
            owners.dedup();
            match owners.as_slice() {
                [] => Value::Prim,
                [one] => match one.as_slice() {
                    [(f, s)] => Value::Owner(f, *s),
                    _ => Value::Both(one.clone()),
                },
                _ => Value::Owners(owners),
            }
        }
        // An inferred union of two known object types has the same candidate declarations as
        // an annotated union. Keep the alternatives separate: `entry_use` can prove a common
        // declaration, but still refuses multiple distinct declarations and missing members.
        Ty::Either(a, b) => match (again(file, a), again(file, b)) {
            (Value::Any, _) | (_, Value::Any) => Value::Any,
            (Value::Unknown, _) | (_, Value::Unknown) => Value::Unknown,
            (Value::Prim, other) | (other, Value::Prim) => other,
            (Value::Owner(f, s), Value::Owner(g, t)) if f == g && s == t => Value::Owner(f, s),
            (Value::Fresh, Value::Fresh) => Value::Fresh,
            (left, right) => {
                let mut groups = Vec::new();
                for value in [left, right] {
                    match value {
                        Value::Owner(f, s) if modules[f].declared_types.contains(&s) => {
                            groups.push(vec![(f, s)])
                        }
                        Value::Both(group) => groups.push(group),
                        Value::Owners(more) => groups.extend(more),
                        _ => return Value::Unknown,
                    }
                }
                if groups
                    .iter()
                    .flatten()
                    .any(|(f, s)| !modules[*f].declared_types.contains(s))
                {
                    return Value::Unknown;
                }
                groups.sort();
                groups.dedup();
                match groups.as_slice() {
                    [one] => match one.as_slice() {
                        [(f, s)] => Value::Owner(f, *s),
                        _ => Value::Both(one.clone()),
                    },
                    _ => Value::Owners(groups),
                }
            }
        },
        Ty::CallbackReturn(t, arg) => match again(file, t) {
            Value::Any | Value::Prim => Value::Any,
            Value::Fn(f, ps, _) => match ps.get(*arg).map(|p| again(f, p)) {
                Some(Value::Fn(g, _, r)) => again(g, &r),
                Some(Value::Any) => Value::Any,
                _ => Value::Unknown,
            },
            _ => Value::Unknown,
        },
        Ty::Instance(t) => match again(file, t) {
            Value::Class(f, s) => Value::Owner(f, s),
            Value::Any => Value::Any,
            _ => Value::Unknown,
        },
        Ty::Prop(t, name) => match again(file, t) {
            Value::Any => Value::Any,
            Value::Unknown => Value::Unknown,
            // Members of primitives and functions need the absent global interfaces.
            Value::Prim | Value::Fn(..) => Value::Any,
            Value::Fresh => Value::Fresh,
            // Static members are not followed; open tuple members (`length`…) are not modelled.
            Value::Class(..) | Value::Tuple(..) | Value::OpenTuple(..) => Value::Unknown,
            // A union's member type is followed only when every constituent declares it through
            // one declaration; otherwise the constituent types would have to be combined.
            Value::Owners(groups) => {
                let mut found = None;
                for group in groups {
                    let mut here = None;
                    for (f, s) in group {
                        match declared(modules, f, s, name, 0) {
                            Declared::At(f, s) if here.is_none() => here = Some((f, s)),
                            Declared::Absent => {}
                            _ => return Value::Unknown,
                        }
                    }
                    match (here, found) {
                        (None, _) => return Value::Unknown,
                        (Some(h), None) => found = Some(h),
                        (Some(h), Some(f)) if h == f => {}
                        _ => return Value::Unknown,
                    }
                }
                match found
                    .and_then(|(f, s)| modules[f].fields.get(&(s, name.clone())).map(|t| (f, t)))
                {
                    Some((f, t)) => again(f, t),
                    None => Value::Unknown,
                }
            }
            Value::Namespace(m) => match modules[m].exports.get(name) {
                Some(Some(Binding::Local(s))) => again(m, &Ty::Var(*s)),
                _ => Value::Unknown,
            },
            Value::Both(owners) => {
                let mut found = None;
                for (f, s) in owners {
                    match declared(modules, f, s, name, 0) {
                        Declared::At(f, s) if found.is_none() => found = Some((f, s)),
                        Declared::Absent => {}
                        _ => return Value::Unknown,
                    }
                }
                match found
                    .and_then(|(f, s)| modules[f].fields.get(&(s, name.clone())).map(|t| (f, t)))
                {
                    Some((f, t)) => again(f, t),
                    None => Value::Unknown,
                }
            }
            Value::Owner(f, s) => match declared(modules, f, s, name, 0) {
                Declared::At(f, s) => match modules[f].fields.get(&(s, name.clone())) {
                    Some(t) => again(f, t),
                    None => Value::Unknown,
                },
                Declared::Any => Value::Any,
                Declared::Missing => Value::Unknown,
                Declared::Absent => Value::Any,
            },
        },
        Ty::Index(t, key) => {
            let object = again(file, t);
            // `o[k]` with an `any` key on a type without index signature reads `any` (implicit
            // any: the oracle runs without noImplicitAny). Only a type whose members are all
            // known (no base, no opaque base) qualifies; an index signature keeps its type.
            if let Value::Owner(f, s) = object {
                let m = &modules[f];
                if matches!(again(file, key), Value::Any)
                    && !m.fields.contains_key(&(s, INDEX.to_owned()))
                    && (!m.opaque_bases.contains(&s) || m.index_free_literals.contains(&s))
                    && !m.extends.contains_key(&s)
                    && (m.declared_types.contains(&s) || m.fresh_owners.contains(&s))
                {
                    return Value::Any;
                }
            }
            if let Value::Owner(f, s) = object {
                let m = &modules[f];
                // No inherited, computed, spread or index-signature keys: enumerate only
                // fully known tables. Every field must resolve to the SAME declaration's
                // type, so further narrowing of the key cannot change that identity.
                if key_owner(modules, file, key, depth + 1) == Some((f, s))
                    && m.fresh_owners.contains(&s)
                    && !m.opaque_bases.contains(&s)
                    && !m.extends.contains_key(&s)
                {
                    let mut common = None;
                    for (_, name) in m.declared_members.iter().filter(|(owner, _)| *owner == s) {
                        let Some(value) = m.fields.get(&(s, intern_name(*name))) else {
                            return Value::Unknown;
                        };
                        let Value::Owner(g, u) = again(f, value) else {
                            return Value::Unknown;
                        };
                        if !modules[g].declared_types.contains(&u)
                            || common.is_some_and(|p| p != (g, u))
                        {
                            return Value::Unknown;
                        }
                        common = Some((g, u));
                    }
                    if let Some((g, u)) = common {
                        return Value::Owner(g, u);
                    }
                }
            }
            again(file, &Ty::Elem(t.clone()))
        }
        // Under noLib, a tuple has no numeric index signature (it would come from the absent
        // `Array`): a `number` key reads `any`. Otherwise a numeric key reads an element.
        Ty::NumberIndex(t) => match again(file, t) {
            Value::Tuple(..) if !modules.values().any(|m| m.array_globals) => Value::Any,
            _ => again(file, &Ty::Elem(t.clone())),
        },
        Ty::Elem(t) => match again(file, t) {
            Value::Any | Value::Prim => Value::Any,
            // `o[k]` on a type with one index signature (and no base): its value type.
            Value::Owner(f, s) => match modules[f].fields.get(&(s, INDEX.to_owned())) {
                Some(t) if !modules[f].extends.contains_key(&s) => again(f, t),
                _ => Value::Unknown,
            },
            _ => Value::Unknown,
        },
        Ty::Apply(t) => match again(file, t) {
            Value::Fn(f, _, r) => again(f, &r),
            Value::Any | Value::Prim => Value::Any,
            _ => Value::Unknown,
        },
        Ty::Param(t, i) => match again(file, t) {
            Value::Fn(f, ps, _) => ps.get(*i).map_or(Value::Unknown, |p| again(f, p)),
            Value::Any | Value::Prim => Value::Any,
            _ => Value::Unknown,
        },
        Ty::Callback(t, arg, param) => match again(file, t) {
            Value::Any | Value::Prim => Value::Any,
            Value::Fn(f, ps, _) => match ps.get(*arg).map(|p| again(f, p)) {
                Some(Value::Fn(g, qs, _)) => qs.get(*param).map_or(Value::Unknown, |q| again(g, q)),
                Some(Value::Any) => Value::Any,
                _ => Value::Unknown,
            },
            _ => Value::Unknown,
        },
        Ty::Awaited(t) => match again(file, t) {
            Value::Any | Value::Prim => Value::Any,
            Value::Owner(f, s) if modules[f].declared_types.contains(&s) => Value::Owner(f, s),
            _ => Value::Unknown,
        },
    }
}

/// The type declaring member `name` for `(file, owner)`, following `extends`.
fn declared<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    owner: SymbolId,
    name: &str,
    depth: usize,
) -> Declared<'a> {
    let module = &modules[file];
    let key = intern(name);
    if let Some(parts) = module.literal_spreads.get(&owner) {
        // A later own key shadows a copied key. A later spread copies the original symbol
        // for its known keys, rather than joining a previous own declaration to that symbol.
        for part in parts.iter().rev() {
            match part {
                LiteralPart::Own(n) if *n == key => return Declared::At(file, owner),
                LiteralPart::Own(_) => {}
                LiteralPart::Call(s) => {
                    let Some((f, s)) = follow(modules, file, *s) else {
                        return Declared::Missing;
                    };
                    let m = &modules[f];
                    if !m.spread_functions.contains(&s) {
                        return Declared::Missing;
                    }
                    let Some(Ty::Fn(_, ret)) = m.values.get(&s) else {
                        return Declared::Missing;
                    };
                    let Ty::Sym(source) = ret.as_ref() else {
                        return Declared::Missing;
                    };
                    if !m.spread_sources.contains(source) {
                        return Declared::Missing;
                    }
                    if m.declared_members.contains(&(*source, key)) {
                        return Declared::At(f, *source);
                    }
                }
            }
        }
        return Declared::Absent;
    }
    if module.declared_members.contains(&(owner, key)) {
        return Declared::At(file, owner);
    }
    if depth > 16 || !module.declared_types.contains(&owner) || module.opaque_bases.contains(&owner)
    {
        return Declared::Missing;
    }
    for base in module.extends.get(&owner).into_iter().flatten() {
        let Some((f, s)) = follow(modules, file, *base) else {
            return Declared::Missing;
        };
        if modules[f].absent_imports.contains(&s) {
            return Declared::Any;
        }
        match declared(modules, f, s, name, depth + 1) {
            Declared::Absent => {}
            found => return found,
        }
    }
    // Every member of this hierarchy is listed: TypeScript resolves no symbol for the name.
    Declared::Absent
}

/// What a member entry denotes: the declaring type, `any`, a library member, or unknown.
enum Use<'a> {
    Member(&'a str, SymbolId),
    /// `any`, a primitive or a member its fully listed type lacks: no workspace member.
    Untyped,
    /// A fresh literal property: no workspace member.
    Fresh,
    /// A member of a union: one of these declarations (which ones depends on narrowing or
    /// discrimination, not modelled), and none of any other type.
    Among(Vec<(&'a str, SymbolId)>),
    /// Each constituent is a proven reference target, not a guess about which was narrowed.
    UnionMembers(Vec<(&'a str, SymbolId)>),
    TupleLength(usize),
    /// `length` of a readonly, optional, variadic or named tuple: another tuple target's own
    /// member, never a fixed tuple's (not answered from its own position).
    OpenTupleLength,
    /// A member of a package type (installed, not indexed): not a workspace member.
    Package,
    Unknown,
}

/// A closed literal table read through a single-use `keyof typeof table` parameter.
/// Every possible value is a known required primitive record; no narrowed key or dynamic
/// property shape is inferred. This is a union access, not an equality of its declarations.
fn finite_table_members<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    entry: &Entry,
) -> Option<Vec<(&'a str, SymbolId)>> {
    if entry.key {
        return None;
    }
    let Ty::Index(object, key) = &entry.object else {
        return None;
    };
    let (Ty::Var(table), Ty::Var(parameter)) = (object.as_ref(), key.as_ref()) else {
        return None;
    };
    let module = &modules[file];
    if !module.single_use_parameters.contains(parameter) || !module.readonly_tables.contains(table)
    {
        return None;
    }
    let Value::Owner(f, s) = evaluate(modules, file, object, 0) else {
        return None;
    };
    let m = &modules[f];
    if key_owner(modules, file, key, 0) != Some((f, s))
        || !m.spread_sources.contains(&s)
        || m.opaque_bases.contains(&s)
        || m.extends.contains_key(&s)
    {
        return None;
    }
    let mut owners = BTreeSet::new();
    for (_, name) in m.declared_members.iter().filter(|(owner, _)| *owner == s) {
        let value = m.fields.get(&(s, intern_name(*name)))?;
        let Value::Owner(g, u) = evaluate(modules, f, value, 0) else {
            return None;
        };
        if !modules[g]
            .primitive_records
            .get(&u)?
            .contains_key(&entry.name)
        {
            return None;
        }
        owners.insert((g, u));
    }
    if owners.len() < 2 {
        return None;
    }
    Some(owners.into_iter().collect())
}

/// Prove that a simple intersection cannot collapse to an incompatible discriminant type.
fn compatible_record_intersection(
    modules: &BTreeMap<String, Module>,
    owners: &[(&str, SymbolId)],
) -> bool {
    let mut fields = BTreeMap::new();
    for (f, s) in owners {
        let Some(record) = modules[*f].primitive_records.get(s) else {
            return false;
        };
        for (name, kind) in record {
            if fields
                .insert(*name, *kind)
                .is_some_and(|prev| prev != *kind)
            {
                return false;
            }
        }
    }
    true
}

/// Whether a deferred receiver could have a more specific identity after a guard.
/// A flow proof holds when none of the global types it assumed absent is declared anywhere.
fn flow_proved(modules: &BTreeMap<String, Module>, m: &Module, start: u32) -> bool {
    m.flow_any.contains(&start)
        && m.flow_assumed.get(&start).is_none_or(|names| {
            !modules
                .values()
                .any(|other| names.iter().any(|n| other.global_types.contains(n)))
        })
}

fn may_narrow(modules: &BTreeMap<String, Module>, file: &str, entry: &Entry) -> bool {
    let m = &modules[file];
    if flow_proved(modules, m, entry.span.start) {
        return false;
    }
    if m.narrowing {
        return true;
    }
    let mut roots = m.narrowed_roots.clone();
    for (callee, args) in &m.guard_calls {
        if m.local_guards.contains(callee)
            || modules
                .values()
                .any(|module| module.guards.contains(callee))
        {
            match args {
                Some(args) => roots.extend(args.iter().copied()),
                None => return true,
            }
        }
    }
    let mut seen = Vec::new();
    !ty_roots(m, &entry.object, 0, &mut seen) || seen.iter().any(|s| roots.contains(s))
}

fn entry_use<'a>(modules: &'a BTreeMap<String, Module>, file: &'a str, entry: &Entry) -> Use<'a> {
    if let Some(owners) = modules[file].proven_union_sites.get(&entry.span.start) {
        let complete = owners.iter().all(|owner| {
            modules[file]
                .declared_members
                .contains(&(*owner, entry.name))
        });
        if complete {
            match owners.as_slice() {
                [owner] => return Use::Member(file, *owner),
                many if !many.is_empty() => {
                    return Use::UnionMembers(many.iter().map(|owner| (file, *owner)).collect());
                }
                _ => {}
            }
        }
        return Use::Unknown;
    }
    let name = intern_name(entry.name);
    if let Some(owners) = finite_table_members(modules, file, entry) {
        if !may_narrow(modules, file, entry) {
            return Use::UnionMembers(owners);
        }
    }
    if let Ty::EnumQualifier(qualifier) = &entry.object {
        return match evaluate(modules, file, qualifier, 0) {
            Value::Owner(f, s) if modules[f].computed_enums.contains(&s) => Use::Unknown,
            Value::Owner(f, s) if modules[f].enums.contains(&s) => {
                match declared(modules, f, s, &name, 0) {
                    Declared::At(f, s) => Use::Member(f, s),
                    Declared::Absent | Declared::Any => Use::Package,
                    Declared::Missing => Use::Unknown,
                }
            }
            // Other qualified type names denote namespace exports, not object properties.
            // An unmodelled qualifier might still refer to an enum: don't hide that gap.
            Value::Unknown => Use::Unknown,
            _ => Use::Package,
        };
    }
    match evaluate(modules, file, &entry.object, 0) {
        Value::Any => Use::Untyped,
        Value::Prim | Value::Fn(..) => Use::Untyped,
        Value::Tuple(_, items)
            if name == "length"
                && !entry.key
                && !may_narrow(modules, file, entry)
                && !modules.values().any(|m| m.array_globals) =>
        {
            Use::TupleLength(items.len())
        }
        Value::OpenTuple(..)
            if name == "length" && !entry.key && !may_narrow(modules, file, entry) =>
        {
            Use::OpenTupleLength
        }
        Value::Class(..) | Value::Tuple(..) | Value::OpenTuple(..) => Use::Unknown,
        Value::Fresh => Use::Fresh,
        Value::Unknown => Use::Unknown,
        // `ns.name` names a module export, never a member of a declared type.
        Value::Namespace(_) => Use::Package,
        Value::Both(owners) => {
            let compatible = !entry.key
                && compatible_record_intersection(modules, &owners)
                && !may_narrow(modules, file, entry);
            let mut among = Vec::new();
            for (f, s) in owners {
                match declared(modules, f, s, &name, 0) {
                    Declared::At(f, s) => among.push((f, s)),
                    Declared::Absent => {}
                    Declared::Any | Declared::Missing => return Use::Unknown,
                }
            }
            among.sort();
            among.dedup();
            match among.as_slice() {
                [] => Use::Untyped,
                [(f, s)] => Use::Member(f, *s),
                _ if compatible => Use::UnionMembers(among),
                _ => Use::Among(among),
            }
        }
        Value::Owners(owners) => {
            let all = owners.len();
            let mut among = Vec::new();
            let mut declaring = 0;
            for group in owners {
                let mut found = false;
                for (f, s) in group {
                    match declared(modules, f, s, &name, 0) {
                        Declared::At(f, s) => {
                            among.push((f, s));
                            found = true;
                        }
                        Declared::Absent => {}
                        Declared::Any | Declared::Missing => return Use::Unknown,
                    }
                }
                declaring += usize::from(found);
            }
            among.sort();
            among.dedup();
            match among.as_slice() {
                [] => Use::Untyped,
                // A literal key takes the property of the constituent that has it; an access on
                // a union whose other members lack it is an error unless narrowed (not modelled).
                // When every constituent declares it through one declaration (a shared base or
                // generic alias), the union property's root symbol is that declaration, whatever
                // narrowing selects.
                [(f, s)] if entry.key || all == 1 || declaring == all => Use::Member(f, *s),
                // An access (not a literal key) on constituents of one inline union alias whose
                // every variant declares the property: TypeScript's union property exists and its
                // root symbols are all the variant declarations, so the reference family is the
                // whole alias whatever narrowing selected (the selection only removes variants).
                _ if !entry.key
                    && declaring == all
                    && complete_inline_family(modules, &among, entry.name) =>
                {
                    Use::UnionMembers(among)
                }
                _ => Use::Among(among),
            }
        }
        Value::Owner(f, s) => match declared(modules, f, s, &name, 0) {
            Declared::At(f, s) => Use::Member(f, s),
            Declared::Any => Use::Untyped,
            Declared::Absent => Use::Untyped,
            Declared::Missing => {
                // A plain string index signature supplies a type, not a named symbol.
                if modules[f].pure_string_indexes.contains(&s) && !entry.key {
                    return Use::Untyped;
                }
                let package = modules[f].links.iter().any(|l| {
                    l.binding == Binding::Local(s)
                        && relative_target(modules, f, &l.source).is_none()
                });
                if package {
                    Use::Package
                } else {
                    Use::Unknown
                }
            }
        },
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

/// What a shorthand `{ x }` (or `const { x } = …`) at `span` adds to the variable's references.
enum Shorthand<'a> {
    /// Nothing: a fresh literal key or a key whose context is `any` or untyped.
    Nothing,
    /// The references of the contextual member it also names.
    Member((&'a str, Binding, u32)),
    /// A context the analysis cannot type.
    Refuse,
}

fn shorthand<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    span: Span,
) -> Shorthand<'a> {
    let module = &modules[file];
    // At the shorthand itself, TypeScript also joins the anonymous literal type's property and
    // its readers (a `const { x } = f()` of the returned literal, say).
    if let Some(owner) = module.fresh_keys.get(&span.start) {
        let name = intern(&module.source[span.start as usize..span.end as usize]);
        return Shorthand::Member((file, Binding::Local(*owner), name));
    }
    match module.entries.iter().find(|e| e.span.start == span.start) {
        Some(entry) => match entry_use(modules, file, entry) {
            Use::Fresh | Use::Untyped => Shorthand::Nothing,
            Use::Member(f, s) => Shorthand::Member((f, Binding::Local(s), entry.name)),
            Use::Package
            | Use::Unknown
            | Use::Among(_)
            | Use::UnionMembers(_)
            | Use::TupleLength(_)
            | Use::OpenTupleLength => Shorthand::Refuse,
        },
        None => Shorthand::Refuse,
    }
}

/// Line and UTF-16 column of `offset` in `source`.
fn position(source: &str, offset: usize) -> (usize, usize) {
    let starts = line_starts(source);
    let line = starts.partition_point(|start| *start <= offset);
    let column = source[starts[line - 1]..offset].encode_utf16().count() + 1;
    (line, column)
}

/// For a common property declared directly in an inline union alias, the oracle's declaration
/// and read queries join the sibling declarations. A contextual literal key, in contrast,
/// selects only its proven variant. Named interfaces do not get this transitive grouping.
fn inline_origin_family<'a>(
    modules: &'a BTreeMap<String, Module>,
    key: (&'a str, Binding, u32),
) -> BTreeSet<(&'a str, Binding, u32)> {
    if let Binding::Local(owner) = key.1 {
        let module = &modules[key.0];
        if let Some(peers) = module.inline_union_peers.get(&owner) {
            if peers
                .iter()
                .all(|p| module.declared_members.contains(&(*p, key.2)))
            {
                return peers
                    .iter()
                    .map(|p| (key.0, Binding::Local(*p), key.2))
                    .collect();
            }
        }
    }
    BTreeSet::from([key])
}

/// Whether `owners` are variants of one inline union alias (same module) every variant of
/// which declares `name`.
fn complete_inline_family(
    modules: &BTreeMap<String, Module>,
    owners: &[(&str, SymbolId)],
    name: u32,
) -> bool {
    let Some(&(file, first)) = owners.first() else {
        return false;
    };
    let module = &modules[file];
    let Some(peers) = module.inline_union_peers.get(&first) else {
        return false;
    };
    owners.iter().all(|(f, s)| *f == file && peers.contains(s))
        && peers
            .iter()
            .all(|p| module.declared_members.contains(&(*p, name)))
}

/// References of the member at `offset` in `file`, when exactly one member is there.
fn member_references<'a>(
    modules: &'a BTreeMap<String, Module>,
    file: &'a str,
    offset: usize,
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    // Only members of a class, interface or type literal declared in an indexed source: a type
    // from an unresolved package has no declaration to anchor references to.
    let key = |file: &'a str, binding: Binding| match binding {
        Binding::Member(owner, name) => match canonical(modules, file, Binding::Local(owner)) {
            (f, Binding::Local(s)) if modules[f].declared_types.contains(&s) => {
                Some((f, Binding::Local(s), name))
            }
            _ => None,
        },
        _ => None,
    };
    let inside = |span: Span| (span.start as usize..span.end as usize).contains(&offset);
    let mut selected = BTreeSet::new();
    let mut union_selected = None;
    for (binding, hits) in &modules[file].occurrences {
        if hits.iter().any(|h| inside(h.span)) {
            if let Some(k) = key(file, *binding) {
                let family = inline_origin_family(modules, k);
                selected.extend(family.iter().copied());
                if family.len() > 1 {
                    union_selected = Some(family);
                }
            }
        }
    }
    let mut own_key = None;
    let mut tuple_length = None;
    for entry in modules[file].entries.iter().filter(|e| inside(e.span)) {
        if std::env::var_os("MANA_IMPACT_DEBUG").is_some() {
            eprintln!(
                "entry {} key={} object={} value={}",
                crate::filters::redact(&intern_name(entry.name)),
                entry.key,
                crate::filters::redact(&format!("{:?}", entry.object)),
                match evaluate(modules, file, &entry.object, 0) {
                    Value::Any => "any",
                    Value::Unknown => "unknown",
                    Value::Owner(..) => "owner",
                    Value::Prim => "prim",
                    Value::Fresh => "fresh",
                    Value::Fn(..) => "fn",
                    Value::Class(..) => "class",
                    Value::Owners(_) => "owners",
                    Value::Both(_) => "both",
                    Value::Namespace(_) => "namespace",
                    Value::Tuple(..) => "tuple",
                    Value::OpenTuple(..) => "open-tuple",
                }
            );
        }
        match entry_use(modules, file, entry) {
            Use::Member(f, s) => {
                let key = (f, Binding::Local(s), entry.name);
                let family = if !entry.key
                    && modules[file]
                        .proven_union_sites
                        .contains_key(&entry.span.start)
                {
                    inline_origin_family(modules, key)
                } else {
                    BTreeSet::from([key])
                };
                selected.extend(family.iter().copied());
                if family.len() > 1 {
                    union_selected = Some(family);
                }
            }
            Use::UnionMembers(owners) => {
                let family: BTreeSet<_> = owners
                    .into_iter()
                    .flat_map(|(f, s)| {
                        inline_origin_family(modules, (f, Binding::Local(s), entry.name))
                    })
                    .collect();
                selected.extend(family.iter().copied());
                union_selected = Some(family);
            }
            // A key of a literal typed `any`, or one its fully listed contextual type lacks
            // (an excess property): a fresh property only that key names.
            Use::Untyped if entry.key => own_key = Some(entry),
            Use::TupleLength(arity) => tuple_length = Some(arity),
            _ => {}
        }
    }
    if selected.is_empty() {
        if let Some(arity) = tuple_length {
            let mut refs = BTreeMap::new();
            for (name, module) in modules {
                for entry in module.entries.iter().filter(|e| e.name == intern("length")) {
                    match entry_use(modules, name, entry) {
                        Use::TupleLength(n) if n == arity => {
                            let (line, column) =
                                position(&module.source, entry.span.start as usize);
                            refs.entry((name.as_str(), line, column))
                                .and_modify(|write| *write |= entry.write)
                                .or_insert(entry.write);
                        }
                        Use::Unknown | Use::Among(_) => {
                            return Err(invalid(
                                "Member has uses whose type the native analysis cannot resolve",
                            ));
                        }
                        Use::Untyped if !entry.key && may_narrow(modules, name, entry) => {
                            return Err(invalid(
                                "Member has uses whose type the native analysis cannot resolve",
                            ));
                        }
                        _ => {}
                    }
                }
                if module.unresolved_names.contains(&intern("length")) {
                    return Err(invalid(
                        "Member has uses whose type the native analysis cannot resolve",
                    ));
                }
            }
            return Ok(refs);
        }
        if let Some(entry) = own_key {
            let (line, column) = position(&modules[file].source, entry.span.start as usize);
            return Ok(BTreeMap::from([((file, line, column), true)]));
        }
    }
    if union_selected.as_ref() == Some(&selected) {
        let mut refs = BTreeMap::new();
        for &wanted in &selected {
            for (position, write) in member_refs_in(modules, wanted, Some(&selected))? {
                refs.entry(position)
                    .and_modify(|w| *w |= write)
                    .or_insert(write);
            }
        }
        return Ok(refs);
    }
    let mut selected = selected.into_iter();
    let wanted = selected
        .next()
        .filter(|_| selected.next().is_none())
        .ok_or_else(|| invalid("No unambiguous lexical TypeScript binding at this position"))?;
    member_refs(modules, wanted)
}

/// The TypeScript reference service joins overridden members and interface implementations
/// into one reference family: a search from a member also covers the same-named members of
/// every base type, and any candidate whose own base members meet that set. Two declarations
/// are therefore related exactly when they share a declaring ancestor-or-self. Returns the
/// family, or `None` when an unresolved or static link could change it (refuse, never guess).
fn related_member_family<'a>(
    modules: &'a BTreeMap<String, Module>,
    wanted: (&'a str, SymbolId),
    member: u32,
) -> Option<BTreeSet<(&'a str, SymbolId)>> {
    type Owner<'a> = (&'a str, SymbolId);
    let mut links: BTreeMap<Owner<'a>, Vec<Owner<'a>>> = BTreeMap::new();
    let mut bases: BTreeMap<Owner<'a>, Vec<Owner<'a>>> = BTreeMap::new();
    let mut uncertain = BTreeSet::new();
    for (file, module) in modules {
        for (symbol, base) in &module.reference_heritage {
            let derived = (file.as_str(), *symbol);
            let resolved = match evaluate(modules, file, base, 0) {
                Value::Owner(f, s) | Value::Class(f, s) => vec![(f, s)],
                Value::Both(owners) => owners,
                // The oracle cannot see a type from an absent package. It does not provide
                // another indexed member declaration.
                Value::Any => continue,
                _ => {
                    uncertain.insert(derived);
                    continue;
                }
            };
            for base in resolved {
                if !modules[base.0].declared_types.contains(&base.1) {
                    uncertain.insert(derived);
                    continue;
                }
                links.entry(derived).or_default().push(base);
                links.entry(base).or_default().push(derived);
                bases.entry(derived).or_default().push(base);
            }
        }
    }
    let component = |start: Owner<'a>| {
        let mut seen = BTreeSet::new();
        let mut pending = VecDeque::from([start]);
        while let Some(owner) = pending.pop_front() {
            if seen.insert(owner) {
                pending.extend(links.get(&owner).into_iter().flatten().copied());
            }
        }
        seen
    };
    let declares =
        |(file, owner): Owner<'a>| modules[file].declared_members.contains(&(owner, member));
    let related = component(wanted);
    // An unresolved base might connect this family to an indexed redeclaration. Keep the
    // refusal when that unresolved component carries the queried name; unrelated components
    // with no such declarations cannot hide a member redeclaration of that name.
    if uncertain
        .iter()
        .any(|&owner| related.contains(&owner) || component(owner).into_iter().any(declares))
    {
        return None;
    }
    if !related
        .iter()
        .any(|&owner| owner != wanted && declares(owner))
    {
        return Some(BTreeSet::from([wanted]));
    }
    // Declaring ancestor-or-self owners of `start`, through extends and implements.
    let lineage = |start: Owner<'a>| {
        let mut seen = BTreeSet::new();
        let mut pending = VecDeque::from([start]);
        while let Some(owner) = pending.pop_front() {
            if seen.insert(owner) {
                pending.extend(bases.get(&owner).into_iter().flatten().copied());
            }
        }
        seen.into_iter()
            .filter(|&o| declares(o))
            .collect::<BTreeSet<_>>()
    };
    let search = lineage(wanted);
    let family: BTreeSet<_> = related
        .iter()
        .copied()
        .filter(|&owner| declares(owner) && !lineage(owner).is_disjoint(&search))
        .collect();
    // A static member never joins an instance member family: model neither.
    if family
        .iter()
        .any(|(file, owner)| modules[*file].static_members.contains(&(*owner, member)))
    {
        return None;
    }
    family.contains(&wanted).then_some(family)
}

/// References of one declared member, `wanted = (module, owner, name)`.
fn member_refs<'a>(
    modules: &'a BTreeMap<String, Module>,
    wanted: (&'a str, Binding, u32),
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    member_refs_in(modules, wanted, None)
}

/// `member_refs`, as one member of a union family search whose whole set is `union`.
fn member_refs_in<'a>(
    modules: &'a BTreeMap<String, Module>,
    wanted: (&'a str, Binding, u32),
    union: Option<&BTreeSet<(&'a str, Binding, u32)>>,
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    let family = match wanted.1 {
        Binding::Local(owner) => related_member_family(modules, (wanted.0, owner), wanted.2)
            .ok_or_else(|| {
                invalid("Member has uses whose type the native analysis cannot resolve")
            })?,
        _ => BTreeSet::new(),
    };
    let in_family = |f: &'a str, s: SymbolId| {
        family.contains(&(f, s)) || (f, Binding::Local(s)) == (wanted.0, wanted.1)
    };
    let key = |file: &'a str, binding: Binding| match binding {
        Binding::Member(owner, name) => match canonical(modules, file, Binding::Local(owner)) {
            (f, Binding::Local(s)) if modules[f].declared_types.contains(&s) => {
                Some((f, Binding::Local(s), name))
            }
            _ => None,
        },
        _ => None,
    };
    // Declarations whose owner is neither a declared type nor a package import (a local
    // `InjectionToken` constant, a type parameter…) may denote the wanted member.
    let opaque =
        |file: &'a str, owner: SymbolId| match canonical(modules, file, Binding::Local(owner)) {
            (f, Binding::Local(s)) if modules[f].declared_types.contains(&s) => false,
            (f, binding) => !modules[f]
                .links
                .iter()
                .any(|l| l.binding == binding && relative_target(modules, f, &l.source).is_none()),
        };
    let mut hidden = modules.iter().any(|(name, m)| {
        m.occurrences.keys().any(|b| {
            let hit = matches!(b, Binding::Member(owner, member) if *member == wanted.2 && opaque(name, *owner));
            if hit && std::env::var_os("MANA_IMPACT_DEBUG").is_some() {
                if let Binding::Member(owner, _) = b { eprintln!("opaque {}: owner {owner:?}", crate::filters::redact(name)); }
            }
            hit
        })
    });
    // A confined type literal: only uses inside its callback can have its type.
    let confined = match wanted.1 {
        Binding::Local(owner) if family.len() <= 1 => {
            let module = &modules[wanted.0];
            module.confined_literals.get(&owner).copied().or_else(|| {
                module
                    .nolib_array_literals
                    .get(&owner)
                    .copied()
                    .filter(|_| !modules.values().any(|m| m.array_globals))
            })
        }
        _ => None,
    };
    let outside = |file: &str, offset: u32| {
        confined.is_some_and(|span| file != wanted.0 || !(span.start..span.end).contains(&offset))
    };
    if let Some(span) = confined {
        hidden = modules[wanted.0].occurrences.iter().any(|(b, hits)| {
            matches!(b, Binding::Member(owner, member) if *member == wanted.2 && opaque(wanted.0, *owner))
                && hits.iter().any(|h| (span.start..span.end).contains(&h.span.start))
        });
    }
    let mut skipped = false;
    let guards: std::collections::HashSet<&String> =
        modules.values().flat_map(|m| m.guards.iter()).collect();
    // `any` is narrowed only by `instanceof` and type guards. A use is affected when it reads
    // through a variable narrowed in its module (or when the module narrows a `this.x`, or calls
    // a guard on a non-variable argument).
    let narrowed_in = |file: &str| -> (bool, BTreeSet<SymbolId>) {
        let m = &modules[file];
        let mut roots = m.narrowed_roots.clone();
        let mut everywhere = m.narrowing;
        for (callee, args) in &m.guard_calls {
            if guards.contains(callee) || m.local_guards.contains(callee) {
                match args {
                    Some(args) => roots.extend(args.iter().copied()),
                    None => everywhere = true,
                }
            }
        }
        (everywhere, roots)
    };
    let narrows = |file: &str, entry: &Entry| {
        if flow_proved(modules, &modules[file], entry.span.start) {
            return false;
        }
        let (everywhere, roots) = narrowed_in(file);
        if everywhere {
            return true;
        }
        let mut seen = Vec::new();
        let complete = ty_roots(&modules[file], &entry.object, 0, &mut seen);
        !complete || seen.iter().any(|s| roots.contains(s))
    };
    let mut refs = BTreeMap::new();
    let debug = std::env::var_os("MANA_IMPACT_DEBUG").is_some();
    for (name, module) in modules {
        for entry in module
            .entries
            .iter()
            .filter(|e| e.name == wanted.2 && !outside(name, e.span.start))
        {
            match entry_use(modules, name, entry) {
                Use::Member(f, s) if in_family(f, s) => {
                    let (line, column) = position(&module.source, entry.span.start as usize);
                    refs.entry((name.as_str(), line, column))
                        .and_modify(|w| *w |= entry.write)
                        .or_insert(entry.write);
                }
                Use::Member(..)
                | Use::Package
                | Use::Fresh
                | Use::TupleLength(_)
                | Use::OpenTupleLength => {}
                Use::UnionMembers(owners) => {
                    if let Binding::Local(_) = wanted.1 {
                        if owners.iter().any(|&(f, s)| in_family(f, s)) {
                            let (line, column) =
                                position(&module.source, entry.span.start as usize);
                            refs.entry((name.as_str(), line, column))
                                .and_modify(|w| *w |= entry.write)
                                .or_insert(entry.write);
                        }
                    }
                }
                Use::Among(among) => {
                    let Binding::Local(_) = wanted.1 else {
                        continue;
                    };
                    // A literal key on a complete inline union names exactly one variant, which
                    // one is not proven here; when the search covers every variant it names a
                    // family member whichever it is (from the key itself the oracle keeps only
                    // its variant, so this never applies to a single-variant search).
                    if entry.key
                        && complete_inline_family(modules, &among, wanted.2)
                        && union.is_some_and(|u| {
                            among
                                .iter()
                                .all(|&(f, s)| u.contains(&(f, Binding::Local(s), wanted.2)))
                        })
                    {
                        if among.iter().any(|&(f, s)| in_family(f, s)) {
                            let (line, column) =
                                position(&module.source, entry.span.start as usize);
                            refs.entry((name.as_str(), line, column))
                                .and_modify(|w| *w |= entry.write)
                                .or_insert(entry.write);
                        }
                        continue;
                    }
                    let hit = among.iter().any(|&(f, s)| in_family(f, s));
                    if hit && debug {
                        let o = entry.span.start as usize;
                        let (line, column) = position(&module.source, o);
                        eprintln!(
                            "among {}:{line}:{column} key={}",
                            crate::filters::redact(name),
                            entry.key
                        );
                    }
                    hidden |= hit;
                }
                // A use typed `any` only matters where narrowing could retype it.
                Use::Untyped => {
                    let narrowed = narrows(name, entry);
                    if debug && narrowed {
                        let (line, column) = position(&module.source, entry.span.start as usize);
                        eprintln!("narrowed {}:{line}:{column}", crate::filters::redact(name));
                    }
                    skipped |= narrowed
                }
                Use::Unknown => {
                    if debug {
                        let o = entry.span.start as usize;
                        let mut ty = entry.object.clone();
                        for _ in 0..6 {
                            let inner = match &ty {
                                Ty::Var(v) => module.values.get(v).cloned(),
                                Ty::Prop(t, _) | Ty::Elem(t) | Ty::Awaited(t) => {
                                    Some((**t).clone())
                                }
                                Ty::CallbackReturn(t, _)
                                | Ty::Callback(t, _, _)
                                | Ty::Param(t, _) => Some((**t).clone()),
                                _ => None,
                            };
                            match inner {
                                Some(t) => {
                                    let v = match evaluate(modules, name, &t, 0) {
                                        Value::Any => "any",
                                        Value::Unknown => "unknown",
                                        Value::Owner(..) => "owner",
                                        Value::Fresh => "fresh",
                                        Value::Fn(..) => "fn",
                                        _ => "other",
                                    };
                                    eprintln!(
                                        "  via {} = {v}",
                                        crate::filters::redact(&format!("{t:?}"))
                                    );
                                    ty = t;
                                }
                                None => break,
                            }
                        }
                        let (line, column) = position(&module.source, o);
                        eprintln!("unknown {}:{line}:{column}", crate::filters::redact(name));
                    }
                    hidden = true;
                }
            }
        }
        if debug {
            for (n, o) in module
                .unresolved_sites
                .iter()
                .filter(|(n, _)| *n == wanted.2)
            {
                let o = *o as usize;
                let _ = n;
                let (line, column) = position(&module.source, o);
                eprintln!(
                    "unresolved {}:{line}:{column}",
                    crate::filters::redact(name)
                );
            }
        }
    }
    let narrowed = skipped;
    let unresolved = match confined {
        Some(span) => modules[wanted.0]
            .unresolved_sites
            .iter()
            .any(|(n, o)| *n == wanted.2 && (span.start..span.end).contains(o)),
        None => modules
            .values()
            .any(|m| m.unresolved_names.contains(&wanted.2)),
    };
    if hidden || narrowed || unresolved {
        return Err(invalid(
            "Member has uses whose type the native analysis cannot resolve",
        ));
    }
    for (name, module) in modules {
        for (binding, hits) in &module.occurrences {
            let Some((f, Binding::Local(s), n)) = key(name, *binding) else {
                continue;
            };
            if n != wanted.2 || !in_family(f, s) {
                continue;
            }
            for hit in hits {
                let (line, column) = position(&module.source, hit.span.start as usize);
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

/// A relative import that names no source in the oracle's program is unresolved there, hence
/// `any` (the oracle never reads a file that is not an indexed source). Only when no source can
/// match any spelling TypeScript tries, declaration files included; an ambiguous or partly
/// modelled resolution keeps its binding unknown.
fn unresolved_relative_imports(modules: &mut BTreeMap<String, Module>) {
    let mut absent = Vec::new();
    for (file, module) in modules.iter() {
        for link in &module.links {
            let Binding::Local(symbol) = link.binding else {
                continue;
            };
            let spec = link.source.as_str();
            if !(spec.starts_with("./") || spec.starts_with("../")) {
                continue;
            }
            let mut parts = file.split('/').collect::<Vec<_>>();
            parts.pop();
            let mut escaped = false;
            for part in spec.split('/') {
                match part {
                    "." | "" => {}
                    ".." => escaped |= parts.pop().is_none(),
                    _ => parts.push(part),
                }
            }
            if escaped {
                continue;
            }
            let path = parts.join("/");
            // Every spelling TypeScript tries for `path`, whatever its extension.
            let stem = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".mts", ".cjs", ".cts"]
                .iter()
                .find_map(|ext| path.strip_suffix(ext))
                .unwrap_or(&path);
            let base = |p: &str| {
                [
                    "", ".ts", ".tsx", ".d.ts", ".mts", ".cts", ".d.mts", ".d.cts",
                ]
                .iter()
                .map(|ext| format!("{p}{ext}"))
                .chain(
                    ["index.ts", "index.tsx", "index.d.ts"]
                        .iter()
                        .map(|i| format!("{p}/{i}")),
                )
                .collect::<Vec<_>>()
            };
            let near = |candidate: &String| {
                modules.contains_key(candidate)
                    || modules.keys().any(|k| k.eq_ignore_ascii_case(candidate))
            };
            if !base(&path).iter().chain(base(stem).iter()).any(near) {
                absent.push((file.clone(), symbol));
            }
        }
    }
    for (file, symbol) in absent {
        if let Some(module) = modules.get_mut(&file) {
            module.absent_imports.insert(symbol);
        }
    }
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
    // Namespace property tokens have no local lexical symbol. Resolve them to exactly the
    // exported binding, and put the property site in the same import-reference graph as
    // explicit named imports. Refuse the whole affected export family if a route is opaque.
    let opaque_world = modules.values().any(|module| module.namespace_opaque_world);
    let opaque_sources: BTreeSet<_> = modules
        .iter()
        .flat_map(|(name, module)| {
            module
                .namespace_opaque_sources
                .iter()
                .filter_map(|spec| relative_target(modules, name, spec))
        })
        .collect();
    let mut namespace_blocked = BTreeSet::new();
    for (name, module) in modules {
        for (symbol, spec) in &module.namespaces {
            let Some(target) = relative_target(modules, name, spec) else {
                continue;
            };
            let Some(sites) = module.namespace_sites.get(symbol).filter(|_| {
                !opaque_world
                    && !opaque_sources.contains(target)
                    && modules[target].namespace_exports_complete
            }) else {
                namespace_blocked.insert(target);
                continue;
            };
            for (export_name, hit) in sites {
                let Some(Some(export)) = modules[target].exports.get(export_name) else {
                    // The symbol may be an error symbol in TypeScript. Never map a missing
                    // export by spelling to an unrelated local declaration.
                    continue;
                };
                let to = (target, *export);
                import_sites
                    .entry(to)
                    .or_default()
                    .push((name.as_str(), *hit));
                if name == file && contains(hit.span) {
                    selected.insert(to);
                }
            }
        }
    }
    // On its declaration, a parameter property selects both the parameter and the member (the
    // member family covers both). On a use inside the constructor, TypeScript resolves the
    // parameter only: the lexical binding wins and the member is not searched.
    let properties = &modules[file].parameter_properties;
    let property_sites = &modules[file].parameter_property_sites;
    let on_declaration = |s: &SymbolId| property_sites.get(s).is_some_and(|span| contains(*span));
    let parameter_use = selected.iter().any(
        |(_, b)| matches!(b, Binding::Local(s) if properties.contains_key(s) && !on_declaration(s)),
    );
    if parameter_use {
        selected.retain(|(_, b)| !matches!(b, Binding::Member(..)));
    } else if selected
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
    // `undefined` is a built-in symbol: every unshadowed use of the name refers to it.
    let on_undefined = modules[file]
        .undefined_refs
        .iter()
        .any(|span| (span.start as usize..span.end as usize).contains(&offset));
    // An unresolved type name (a global under `noLib`): every unresolved type reference of
    // that name, and nothing else (not values, `typeof`, nor heritage clauses).
    let unresolved_type = modules[file]
        .unresolved_types
        .iter()
        .find(|(_, span)| (span.start as usize..span.end as usize).contains(&offset))
        .map(|(name, _)| name.clone());
    let qualified_error = modules[file]
        .error_qualified_types
        .iter()
        .find(|(_, span)| contains(*span))
        .map(|(name, _)| name);
    let refs = if let Some(path) = qualified_error
        .filter(|_| selected.is_empty() && modules.values().all(|m| m.error_qualified_safe))
    {
        let mut refs = BTreeMap::new();
        for (name, module) in modules {
            for (candidate, span) in &module.error_qualified_types {
                if candidate == path {
                    let (line, column) = position(&module.source, span.start as usize);
                    refs.insert((name.as_str(), line, column), false);
                }
            }
        }
        refs
    } else if let Some(type_name) = unresolved_type.filter(|_| selected.is_empty()) {
        let mut refs = BTreeMap::new();
        for (name, module) in modules {
            for (n, span) in &module.unresolved_types {
                if *n == type_name {
                    let (line, column) = position(&module.source, span.start as usize);
                    refs.insert((name.as_str(), line, column), false);
                }
            }
        }
        refs
    } else if selected.is_empty() && on_undefined {
        let mut refs = BTreeMap::new();
        for (name, module) in modules {
            for span in &module.undefined_refs {
                let (line, column) = position(&module.source, span.start as usize);
                refs.insert((name.as_str(), line, column), false);
            }
        }
        refs
    } else if selected.is_empty() {
        member_references(modules, file, offset)?
    } else {
        lexical_references(
            modules,
            &adjacent,
            &import_sites,
            &namespace_blocked,
            selected,
            (file, offset),
        )?
    };
    format(refs)
}

#[allow(clippy::type_complexity)]
fn lexical_references<'a>(
    modules: &'a BTreeMap<String, Module>,
    adjacent: &BTreeMap<(&'a str, Binding), Vec<(&'a str, Binding)>>,
    import_sites: &BTreeMap<(&'a str, Binding), Vec<(&'a str, Hit)>>,
    namespace_blocked: &BTreeSet<&'a str>,
    selected: BTreeSet<(&'a str, Binding)>,
    origin: (&str, usize),
) -> io::Result<BTreeMap<(&'a str, usize, usize), bool>> {
    let mut selected = selected.into_iter();
    let binding = selected
        .next()
        .filter(|_| selected.next().is_none())
        .ok_or_else(|| invalid("No unambiguous lexical TypeScript binding at this position"))?;
    // An enum member named bare inside its enum: its declaration and `E.member` uses are
    // member sites the lexical walk does not collect.
    if let (file, Binding::Local(s)) = binding {
        if modules[file].enum_members.contains(&s) {
            return Err(invalid(
                "Enum members named by bare identifiers are not followed",
            ));
        }
    }
    let mut seen = BTreeSet::new();
    let mut refs = BTreeMap::new();
    let mut pending = VecDeque::from([binding]);
    while let Some(key @ (file, binding)) = pending.pop_front() {
        if !seen.insert(key) {
            continue;
        }
        // Do not return an incomplete export family if any namespace route was not proved.
        let exported = modules[file].exports.values().any(|b| *b == Some(binding));
        if exported && namespace_blocked.contains(file) {
            return Err(invalid(
                "Binding is exported to a namespace import the native analysis does not follow",
            ));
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
        for hit in modules[file]
            .occurrences
            .get(&binding)
            .into_iter()
            .flatten()
        {
            // TypeScript joins the property only when the request names the shorthand itself;
            // from any other use of the binding, only the binding's own references are returned.
            let at_origin = file == origin.0
                && (hit.span.start as usize..hit.span.end as usize).contains(&origin.1);
            if !at_origin || !modules[file].shorthands.contains(&hit.span.start) {
                continue;
            }
            match shorthand(modules, file, hit.span) {
                Shorthand::Nothing => {}
                Shorthand::Member(wanted) => {
                    for (k, w) in member_refs(modules, wanted)? {
                        refs.entry(k).and_modify(|x| *x |= w).or_insert(w);
                    }
                }
                Shorthand::Refuse => {
                    return Err(invalid(
                        "Binding is also a shorthand property the native analysis cannot type",
                    ));
                }
            }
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

fn impact_file(root: &Path, file: &str) -> io::Result<String> {
    let file = std::path::absolute(root.join(file))?;
    Ok(file
        .strip_prefix(root)
        .map_err(|_| invalid("Select an indexed TypeScript source"))?
        .to_str()
        .ok_or_else(|| invalid("Select an indexed TypeScript source"))?
        .replace('\\', "/"))
}

fn impact_modules(root: &Path) -> io::Result<BTreeMap<String, Module>> {
    let mut total = 0;
    let mut modules = BTreeMap::new();
    let sources = crate::graph_workspace::visible_sources(root)?;
    let packages = Packages::new(root, &sources);
    for name in sources {
        if !(name.ends_with(".ts") || name.ends_with(".tsx")) {
            continue;
        }
        if let Some((source, _)) = crate::graph_workspace::source_snapshot(root, &name)? {
            total += source.len();
            if total > MAX_SOURCE_BYTES {
                return Err(invalid("Semantic analysis exceeds the workspace budget"));
            }
            modules.insert(name.clone(), parse(&name, source, &packages)?);
        }
    }
    if packages.enabled {
        unresolved_relative_imports(&mut modules);
    }
    Ok(modules)
}

pub fn symbol_impact(
    root: &Path,
    file: &str,
    line: usize,
    column: usize,
) -> io::Result<crate::js_json::JsValue> {
    let root = crate::runtime::realpath(root)?;
    let file = impact_file(&root, file)?;
    let modules = impact_modules(&root)?;
    impact(&modules, &file, line, column)
}

/// Opt-in local diagnostic, NOT a CLI or packaging qualification. Read the same admitted
/// sources as symbol_impact once. Bound requests; return the normal answer/error per query.
/// The harness must use a frozen corpus, check the tree before/after, and verify CLI samples.
pub fn run_batch_diagnostic() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{Read, Write};
    const INPUT_LIMIT: u64 = 2 * 1024 * 1024;
    const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;
    if std::env::var("MANA_IMPACT_BATCH").as_deref() != Ok("1") {
        return Err(invalid("Graph batch diagnostic is not enabled").into());
    }
    let mut input = String::new();
    io::stdin()
        .lock()
        .take(INPUT_LIMIT + 1)
        .read_to_string(&mut input)?;
    if input.len() as u64 > INPUT_LIMIT {
        return Err(invalid("Graph batch input exceeds budget").into());
    }
    let queries: Vec<(String, usize, usize)> =
        serde_json::from_str(&input).map_err(|_| invalid("Invalid graph batch queries"))?;
    if queries.is_empty()
        || queries.len() > 2048
        || queries.iter().any(|(f, l, c)| {
            f.len() > 4096 || *l == 0 || *c == 0 || *l > u32::MAX as usize || *c > u32::MAX as usize
        })
    {
        return Err(invalid("Invalid graph batch query bounds").into());
    }
    let root = crate::runtime::realpath(&std::env::current_dir()?)?;
    let modules = impact_modules(&root)?;
    let mut output = String::from("[");
    for (i, (file, line, column)) in queries.iter().enumerate() {
        let answer = match impact_file(&root, file)
            .and_then(|f| impact(&modules, &f, *line, *column))
        {
            Ok(value) => {
                serde_json::json!({"status":0,"stdout":crate::js_json::stringify(&value,"")+"\n","stderr":""})
            }
            Err(e) => serde_json::json!({"status":1,"stdout":"","stderr":format!("Error: {e}\n")}),
        };
        let answer = answer.to_string();
        if output.len() + answer.len() + 3 > OUTPUT_LIMIT {
            return Err(invalid("Graph batch output exceeds budget").into());
        }
        if i != 0 {
            output.push(',');
        }
        output.push_str(&answer);
    }
    output.push_str("]\n");
    io::stdout().lock().write_all(output.as_bytes())?;
    Ok(())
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
        .map(|(file, source)| {
            (
                file.into(),
                parse(file, source.into(), &Packages { enabled: false }).unwrap(),
            )
        })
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
