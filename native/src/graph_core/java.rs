//! Static second-pass Java and Spring resolution, port of src/core/graph/{java-resolve,spring}.ts
//! at 770eca58. Input is already extracted graph evidence; no parser, classpath or runtime bean
//! discovery is performed here. Unknown bindings/overloads remain unresolved or ambiguous.
use super::{array, field, str_array};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
static MODULE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.*?)(?:^|/)src/(?:main|test)/java/").expect("module path"));
static GENERIC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<[^\r\n\x{2028}\x{2029}]*>").expect("generic type"));
static ARRAY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:\[\]|\.\.\.)+$").expect("array type"));
fn module_of(file: &str) -> &str {
    MODULE
        .captures(file)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
        .unwrap_or("")
}
fn test_file(file: &str) -> bool {
    file.starts_with("src/test/") || file.contains("/src/test/")
}
fn erase(s: &str) -> String {
    ARRAY
        .replace_all(&GENERIC.replace_all(s, ""), "")
        .into_owned()
}
fn j(v: &Value) -> &Value {
    v.get("java").unwrap_or(&Value::Null)
}
fn truth(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|v| v != 0.0),
        _ => true,
    }
}
fn js_name(v: &Value, k: &str) -> String {
    match v.get(k) {
        None => "undefined".into(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
    }
}
fn unique(items: impl IntoIterator<Item = usize>) -> Vec<usize> {
    let mut seen = HashSet::new();
    items.into_iter().filter(|v| seen.insert(*v)).collect()
}
fn known_packages(name: &str) -> &'static [&'static str] {
    match name {
        "Component" | "Service" | "Repository" | "Controller" => {
            &["org.springframework.stereotype"]
        }
        "RestController" => &["org.springframework.web.bind.annotation"],
        "Configuration" | "Bean" => &["org.springframework.context.annotation"],
        "Autowired" => &["org.springframework.beans.factory.annotation"],
        "Inject" => &["jakarta.inject", "javax.inject"],
        "Test" => &["org.junit.jupiter.api", "org.junit"],
        "ParameterizedTest" => &["org.junit.jupiter.params"],
        _ => &[],
    }
}

/// Resolve annotation names only from the documented package or unambiguous import evidence.
pub fn framework_annotations(raw: &[String], imports: &[String]) -> Vec<String> {
    let mut out = vec![];
    for name in raw {
        let simple = name.rsplit('.').next().unwrap_or("");
        let packages = known_packages(simple);
        if packages.is_empty() {
            continue;
        }
        let suffix = format!(".{simple}");
        let explicit: Vec<_> = imports
            .iter()
            .filter(|i| i.ends_with(suffix.as_str()))
            .collect();
        let matched = if name.contains('.') {
            packages.iter().any(|p| name == &format!("{p}.{simple}"))
        } else if !explicit.is_empty() {
            explicit.len() == 1
                && packages
                    .iter()
                    .any(|p| explicit[0] == &format!("{p}.{simple}"))
        } else {
            packages.iter().any(|p| imports.contains(&format!("{p}.*")))
        };
        if matched {
            out.push(simple.into());
        }
    }
    out
}

struct Resolver<'a> {
    nodes: &'a [Value],
    by_id: HashMap<&'a str, usize>,
    types: HashMap<String, Vec<usize>>,
    members: HashMap<String, Vec<usize>>,
    bindings: HashMap<String, Vec<usize>>,
}
impl<'a> Resolver<'a> {
    fn new(nodes: &'a [Value]) -> Self {
        let mut r = Self {
            nodes,
            by_id: nodes
                .iter()
                .enumerate()
                .map(|(i, n)| (field(n, "id"), i))
                .collect(),
            types: HashMap::new(),
            members: HashMap::new(),
            bindings: HashMap::new(),
        };
        for (i, n) in nodes.iter().enumerate() {
            let info = j(n);
            let kind = field(info, "kind");
            let owner = field(info, "owner");
            let qual = field(info, "qualified");
            if matches!(kind, "class" | "interface" | "record" | "enum")
                && !truth(info.get("local"))
                && !qual.is_empty()
            {
                r.types.entry(qual.into()).or_default().push(i);
            }
            if !owner.is_empty() && matches!(kind, "method" | "constructor") {
                r.members
                    .entry(format!("{owner}#{}", field(n, "label")))
                    .or_default()
                    .push(i);
            }
            if !owner.is_empty() && matches!(kind, "binding" | "field") {
                let scope = if kind == "field" {
                    owner.to_owned()
                } else {
                    js_name(info, "callable")
                };
                r.bindings
                    .entry(format!("{scope}#{}", field(n, "label")))
                    .or_default()
                    .push(i);
            }
        }
        r
    }
    fn node(&self, i: usize) -> &Value {
        &self.nodes[i]
    }
    fn file(&self, i: usize) -> &str {
        field(self.node(i), "source_file")
    }
    fn info(&self, i: usize) -> &Value {
        j(self.node(i))
    }
    fn unit(&self, i: usize) -> &Value {
        self.by_id
            .get(format!("file:{}", self.file(i)).as_str())
            .map(|&u| self.info(u))
            .unwrap_or(&Value::Null)
    }
    fn same_module(&self, a: usize, b: usize) -> bool {
        module_of(self.file(a)) == module_of(self.file(b))
    }
    fn matches(&self, site: usize, names: Vec<String>) -> Vec<usize> {
        let list = unique(
            names
                .iter()
                .flat_map(|f| self.types.get(f).into_iter().flatten().copied()),
        )
        .into_iter()
        .filter(|&n| !test_file(self.file(n)) || test_file(self.file(site)))
        .collect::<Vec<_>>();
        let local: Vec<_> = list
            .iter()
            .copied()
            .filter(|&n| self.same_module(site, n))
            .collect();
        if local.is_empty() {
            list
        } else {
            local
        }
    }
    fn lookup(&self, site: usize, raw: &str) -> Vec<usize> {
        let name = erase(raw);
        let unit = self.unit(site);
        if name.is_empty() || unit.is_null() {
            return vec![];
        }
        if name.contains('.') && name.as_bytes().first().is_some_and(u8::is_ascii_lowercase) {
            return self.matches(site, vec![name]);
        }
        let first = name.split('.').next().unwrap_or("");
        let suffix = &name[first.len()..];
        let imports = str_array(unit, "imports");
        let explicit = imports
            .iter()
            .filter(|i| i.ends_with(format!(".{first}").as_str()))
            .map(|i| format!("{i}{suffix}"))
            .collect::<Vec<_>>();
        if let Some(&owner) = self.by_id.get(field(self.info(site), "owner")) {
            let qualified = field(self.info(owner), "qualified");
            if !qualified.is_empty() {
                let nested = self.matches(site, vec![format!("{qualified}.{name}")]);
                if !nested.is_empty() {
                    return nested;
                }
            }
        }
        if !explicit.is_empty() {
            return self.matches(site, explicit);
        }
        let package = field(unit, "package");
        let local = self.matches(
            site,
            vec![if package.is_empty() {
                name.clone()
            } else {
                format!("{package}.{name}")
            }],
        );
        if !local.is_empty() {
            return local;
        }
        self.matches(
            site,
            imports
                .iter()
                .filter_map(|i| {
                    i.strip_suffix('*')
                        .filter(|p| p.ends_with('.'))
                        .map(|p| format!("{p}{name}"))
                })
                .collect(),
        )
    }
    fn variable(&self, site: usize, name: &str) -> Vec<usize> {
        let info = self.info(site);
        let owner = js_name(info, "owner");
        let callable = js_name(info, "callable");
        let fields = self
            .bindings
            .get(&format!(
                "{owner}#{}",
                name.strip_prefix("this.").unwrap_or(name)
            ))
            .cloned()
            .unwrap_or_default();
        if name.starts_with("this.") {
            return fields;
        }
        let off = field(self.node(site), "id")
            .rsplit(':')
            .next()
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(f64::NAN);
        let locals = self
            .bindings
            .get(&format!("{callable}#{name}"))
            .into_iter()
            .flatten()
            .copied()
            .filter(|&n| {
                let info = self.info(n);
                info.get("scopeStart")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
                    <= off
                    && off
                        < info
                            .get("scopeEnd")
                            .and_then(Value::as_f64)
                            .unwrap_or(f64::INFINITY)
            })
            .collect::<Vec<_>>();
        if locals.is_empty() {
            fields
        } else {
            locals
        }
    }
    fn identity(&self, site: usize, t: &str) -> String {
        if matches!(
            t,
            "byte" | "short" | "int" | "long" | "float" | "double" | "char" | "boolean"
        ) {
            return t.into();
        }
        let found = self.lookup(site, t);
        if found.len() == 1 && t == erase(t) {
            return field(self.node(found[0]), "id").into();
        }
        if t == "String"
            && found.is_empty()
            && !str_array(self.unit(site), "imports")
                .iter()
                .any(|i| i.ends_with(".String"))
        {
            return "java.lang.String".into();
        }
        String::new()
    }
    fn emit(
        &self,
        edges: &mut Vec<Value>,
        site: usize,
        relation: &str,
        targets: &[usize],
        certain: bool,
    ) {
        let info = self.info(site);
        let from = if let Some(v) = info.get("callable").and_then(Value::as_str) {
            v.to_owned()
        } else if let Some(v) = info.get("owner").and_then(Value::as_str) {
            v.to_owned()
        } else {
            format!("file:{}", self.file(site))
        };
        for &target in if targets.is_empty() {
            std::slice::from_ref(&site)
        } else {
            targets
        } {
            let status = if targets.is_empty() {
                "unresolved"
            } else if targets.len() > 1 {
                "ambiguous"
            } else if certain
                && self.same_module(site, target)
                && !truth(self.unit(site).get("incomplete"))
            {
                "resolved"
            } else {
                "inferred"
            };
            edges.push(self.edge(
                &from,
                field(self.node(target), "id"),
                relation,
                status,
                site,
            ));
        }
    }
    fn edge(&self, from: &str, to: &str, relation: &str, status: &str, site: usize) -> Value {
        let mut v = json!({"source":from,"target":to,"relation":relation,"status":status,"confidence":status.to_ascii_uppercase(),"site":field(self.node(site),"id"),"source_file":self.file(site)});
        if let Some(loc) = self.node(site).get("source_location") {
            v["source_location"] = loc.clone();
        }
        v
    }
    fn resolve(&self, edges: &mut Vec<Value>) {
        for site in 0..self.nodes.len() {
            let info = self.info(site);
            let kind = field(info, "kind");
            if kind == "type-site" {
                self.emit(
                    edges,
                    site,
                    field(info, "relation"),
                    &self.lookup(site, field(self.node(site), "label")),
                    true,
                );
                continue;
            }
            let owner = field(info, "owner");
            if kind != "call" || owner.is_empty() {
                continue;
            }
            let receiver = info.get("receiver").and_then(Value::as_str).unwrap_or("?");
            let local = self.variable(site, receiver);
            let owners = if receiver == "this" {
                self.by_id
                    .get(owner)
                    .copied()
                    .into_iter()
                    .collect::<Vec<_>>()
            } else if !local.is_empty() {
                local
                    .iter()
                    .flat_map(|&v| self.lookup(v, field(self.info(v), "declared")))
                    .collect()
            } else {
                self.lookup(site, receiver)
            };
            let args = str_array(info, "argumentTypes");
            let label = field(self.node(site), "label");
            let candidates = unique(owners.iter().flat_map(|&o| {
                self.members
                    .get(&format!("{}#{label}", field(self.node(o), "id")))
                    .into_iter()
                    .flatten()
                    .copied()
            }))
            .into_iter()
            .filter(|&n| {
                let params = array(self.info(n), "params");
                params.len() == args.len()
                    || params.last().is_some_and(|p| {
                        field(p, "type").ends_with("...") && args.len() >= params.len() - 1
                    })
            })
            .collect::<Vec<_>>();
            let arg_types = args
                .iter()
                .map(|a| {
                    if let Some(var) = a.strip_prefix('@') {
                        let vars = self.variable(site, var);
                        if vars.len() == 1 {
                            self.identity(vars[0], field(self.info(vars[0]), "declared"))
                        } else {
                            String::new()
                        }
                    } else if a == "String" {
                        "java.lang.String".into()
                    } else {
                        self.identity(site, a)
                    }
                })
                .collect::<Vec<_>>();
            let exact = candidates
                .iter()
                .copied()
                .filter(|&n| {
                    let Some(params) = self.info(n).get("params").and_then(Value::as_array) else {
                        return false;
                    };
                    params.len() == args.len()
                        && arg_types
                            .iter()
                            .zip(params)
                            .all(|(a, p)| !a.is_empty() && *a == self.identity(n, field(p, "type")))
                })
                .collect::<Vec<_>>();
            let certain = owners.len() == 1
                && local.len() <= 1
                && (receiver == "this"
                    || !local.is_empty()
                    || candidates
                        .iter()
                        .all(|&n| truth(self.info(n).get("static"))));
            self.emit(
                edges,
                site,
                "calls",
                if exact.is_empty() {
                    &candidates
                } else {
                    &exact
                },
                certain && exact.len() == 1,
            );
        }
    }
    fn spring(&self, edges: &mut Vec<Value>) {
        let mut constructors = HashMap::<String, usize>::new();
        let mut test_classes = HashSet::<String>::new();
        for n in self.nodes {
            let info = j(n);
            let owner = field(info, "owner");
            if owner.is_empty() {
                continue;
            }
            if field(info, "kind") == "constructor" {
                *constructors.entry(owner.into()).or_default() += 1;
            }
            if str_array(info, "annotations")
                .iter()
                .any(|a| a == "Test" || a == "ParameterizedTest")
            {
                test_classes.insert(owner.into());
            }
        }
        let mut seen = HashSet::<(String, String, String, usize)>::new();
        let mut additions = Vec::new();
        let mut add = |from: &str, to: &str, relation: &str, status: &str, site: usize| {
            if seen.insert((from.into(), to.into(), relation.into(), site)) {
                additions.push(self.edge(from, to, relation, status, site));
            }
        };
        for (site, n) in self.nodes.iter().enumerate() {
            let info = j(n);
            let owner = field(info, "owner");
            let Some(&owner_id) = self.by_id.get(owner) else {
                continue;
            };
            if !str_array(self.info(owner_id), "annotations")
                .iter()
                .any(|a| {
                    matches!(
                        a.as_str(),
                        "Component"
                            | "Service"
                            | "Repository"
                            | "Controller"
                            | "RestController"
                            | "Configuration"
                    )
                })
            {
                continue;
            }
            let kind = field(info, "kind");
            let anns = str_array(info, "annotations");
            let inject = anns.iter().any(|a| a == "Autowired" || a == "Inject");
            let bean = kind == "method" && anns.iter().any(|a| a == "Bean");
            let injected_params =
                kind == "constructor" && (inject || constructors.get(owner) == Some(&1));
            let mut requirements: Vec<(&str, &str, &str)> = vec![];
            let id = field(n, "id");
            if bean {
                requirements.push((id, "bean_product", field(info, "declared")));
            }
            if inject && kind == "field" {
                requirements.push((owner, "injects", field(info, "declared")));
            }
            if injected_params || bean {
                for p in array(info, "params") {
                    requirements.push((if bean { id } else { owner }, "injects", field(p, "type")));
                }
            }
            for (source, relation, t) in requirements {
                let targets = self.lookup(site, t);
                let status = if targets.len() > 1 {
                    "ambiguous"
                } else if targets.is_empty() {
                    "unresolved"
                } else {
                    "inferred"
                };
                for &to in if targets.is_empty() {
                    std::slice::from_ref(&site)
                } else {
                    &targets
                } {
                    add(source, field(self.node(to), "id"), relation, status, site);
                }
            }
        }
        // Type-reference edges already emitted by resolve(), not by the Spring pass itself.
        for e in edges.iter() {
            let status = field(e, "status");
            if field(e, "relation") != "type_ref"
                || !matches!(status, "resolved" | "inferred" | "ambiguous")
            {
                continue;
            }
            let (Some(&site), Some(&target)) = (
                self.by_id.get(field(e, "site")),
                self.by_id.get(field(e, "target")),
            ) else {
                continue;
            };
            let owner = field(self.info(site), "owner");
            if owner.is_empty()
                || !test_classes.contains(owner)
                || field(self.node(target), "id") == owner
                || self.file(target) == self.file(site)
            {
                continue;
            }
            add(
                owner,
                field(self.node(target), "id"),
                "tests_type",
                if status == "ambiguous" {
                    "ambiguous"
                } else {
                    "inferred"
                },
                site,
            );
        }
        edges.extend(additions);
    }
}

/// Append static Java resolution and Spring wiring edges to an extracted graph. Do not call
/// twice on the same already resolved graph. Parsing/validation remains the caller's job.
pub fn resolve_java(graph: &Value) -> Value {
    let nodes = array(graph, "nodes");
    let mut edges = array(graph, "edges").to_vec();
    let resolver = Resolver::new(nodes);
    resolver.resolve(&mut edges);
    resolver.spring(&mut edges);
    json!({"nodes":nodes,"edges":edges})
}
