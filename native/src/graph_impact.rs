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

fn invalid(message: impl std::fmt::Display) -> io::Error {
    io::Error::other(message.to_string())
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Binding {
    Local(SymbolId),
    Reexport(u32),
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
        occurrences: BTreeMap::new(),
        exports: BTreeMap::new(),
        links: Vec::new(),
    };
    for node in semantic.nodes().iter() {
        match node.kind() {
            AstKind::BindingIdentifier(identifier) => {
                if let Some(id) = identifier.symbol_id.get() {
                    let flags = scope.symbol_flags(id);
                    let write = flags.is_variable()
                        || flags.is_class()
                        || flags.is_function()
                        || flags.is_import();
                    module.hit(Binding::Local(id), identifier.span, write);
                }
            }
            AstKind::IdentifierReference(identifier) => {
                if let Some(id) = identifier.reference_id.get() {
                    let reference = scope.get_reference(id);
                    if let Some(symbol) = reference.symbol_id() {
                        module.hit(
                            Binding::Local(symbol),
                            node.kind().span(),
                            reference.is_write(),
                        );
                    }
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
) -> io::Result<serde_json::Value> {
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
    let hits: Vec<_> = refs
        .into_iter()
        .map(|((file, line, column), write)| Reference {
            file,
            line,
            column,
            write,
        })
        .collect();
    let tests: BTreeSet<_> = hits
        .iter()
        .map(|hit| hit.file)
        .filter(|file| {
            [".spec.ts", ".test.ts", ".spec.tsx", ".test.tsx"]
                .iter()
                .any(|suffix| file.ends_with(suffix))
        })
        .collect();
    Ok(serde_json::json!({
        "backend": "oxc-lexical",
        "scope": "indexed project TypeScript sources, lexical bindings and explicit relative imports/exports",
        "references": &hits[..hits.len().min(MAX_REFERENCES)],
        "total": hits.len(),
        "omitted": hits.len().saturating_sub(MAX_REFERENCES),
        "tests": tests,
    }))
}

pub fn symbol_impact(
    root: &Path,
    file: &str,
    line: usize,
    column: usize,
) -> io::Result<serde_json::Value> {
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
        let exported = impact(&modules, "first.ts", 1, 12).unwrap();
        assert_eq!(exported["total"], 7);
        assert_eq!(impact(&modules, "barrel.ts", 1, 21).unwrap()["total"], 4);
        assert_eq!(
            impact(&modules, "usage.test.ts", 1, 19).unwrap()["total"],
            2
        );
        assert_eq!(exported["tests"], serde_json::json!(["usage.test.ts"]));
        assert!(
            exported["references"]
                .as_array()
                .unwrap()
                .iter()
                .any(|hit| hit["file"] == "usage.test.ts"
                    && hit["line"] == 2
                    && hit["column"] == 17)
        );
        assert_eq!(impact(&modules, "first.ts", 2, 16).unwrap()["total"], 2);
    }
}
