//! Syntax-only graph extraction. Workspace resolution remains in graph_core.
use serde_json::{json, Value};
use std::io;
use tree_sitter::{Node, Parser};

pub(crate) const VERSION: &str = "rust-ast-2";

fn children(node: Node<'_>) -> impl Iterator<Item = Node<'_>> {
    (0..node.named_child_count()).filter_map(move |index| node.named_child(index as u32))
}

fn text<'source>(node: Node<'_>, source: &'source str) -> &'source str {
    &source[node.byte_range()]
}

struct Graph<'source> {
    file: &'source str,
    source: &'source str,
    prefix: usize,
    angular_clients: Vec<String>,
    utf16: Vec<(usize, usize)>,
    nodes: Vec<Value>,
    edges: Vec<Value>,
}

impl Graph<'_> {
    fn offset(&self, byte: usize) -> usize {
        let byte = byte.saturating_sub(self.prefix);
        let index = self.utf16.partition_point(|(start, _)| *start <= byte);
        self.utf16[index - 1].1
    }

    fn add(&mut self, label: &str, at: Node<'_>, relation: &str, parent: &str) -> String {
        self.add_at(
            label,
            at.start_byte(),
            at.start_position().row + 1,
            relation,
            parent,
        )
    }

    fn add_at(
        &mut self,
        label: &str,
        at: usize,
        line: usize,
        relation: &str,
        parent: &str,
    ) -> String {
        let id = format!("file:{}#{relation}:{}", self.file, self.offset(at));
        self.nodes.push(json!({"id":id,"label":label,"file_type":"code","source_file":self.file,"source_location":line}));
        self.edges.push(json!({"source":parent,"target":id,"relation":relation,"confidence":"EXTRACTED","source_file":self.file,"source_location":line}));
        id
    }

    fn java(
        &mut self,
        node: Node<'_>,
        parent: &str,
        unit: &JavaUnit<'_>,
        owner: Option<(&str, &str)>,
        callable: Option<&str>,
        depth: usize,
    ) -> io::Result<()> {
        // A syntax error subtree is skipped, as the TypeScript extractor skips Lezer error
        // nodes: nothing is invented from text the parser could not read.
        if node.is_error() || node.is_missing() {
            return Ok(());
        }
        if depth > 512 {
            return Err(io::Error::other("Graph syntax nesting exceeds its limit"));
        }
        let kind = match node.kind() {
            "class_declaration" => Some("class"),
            "interface_declaration" => Some("interface"),
            "enum_declaration" => Some("enum"),
            "record_declaration" => Some("record"),
            "method_declaration" => Some("method"),
            "constructor_declaration" | "compact_constructor_declaration" => Some("constructor"),
            _ => None,
        };
        let mut declaration = None;
        let mut qualified = None;
        if let (Some(kind), Some(name)) = (kind, node.child_by_field_name("name")) {
            let label = text(name, self.source);
            let id = self.add(label, name, "declares", parent);
            let modifiers = children(node).find(|n| n.kind() == "modifiers");
            let annotations: Vec<_> = modifiers
                .into_iter()
                .flat_map(children)
                .filter_map(|n| n.child_by_field_name("name"))
                .map(|n| text(n, self.source).to_owned())
                .collect();
            let known = crate::graph_core::java::framework_annotations(&annotations, &unit.imports);
            let params: Vec<_> = node
                .child_by_field_name("parameters")
                .into_iter()
                .flat_map(children)
                .filter_map(|p| {
                    let name = p.child_by_field_name("name")?;
                    let typ = p.child_by_field_name("type")?;
                    Some(json!({"name":text(name,self.source),"type":type_name(typ,self.source)}))
                })
                .collect();
            let mut info = json!({"kind":kind,"params":params});
            if let Some((id, _)) = owner {
                info["owner"] = json!(id);
            }
            if !known.is_empty() {
                info["annotations"] = json!(known);
            }
            if matches!(kind, "method" | "constructor") {
                if let Some((_, name)) = owner {
                    info["qualified"] = json!(format!("{name}#{label}"));
                }
                let types: Vec<_> = params
                    .iter()
                    .filter_map(|param| param["type"].as_str())
                    .collect();
                info["signature"] = json!(format!("{label}({})", types.join(",")));
                info["declared"] = json!(node
                    .child_by_field_name("type")
                    .map(|n| type_name(n, self.source))
                    .unwrap_or_default());
                info["static"] = json!(modifiers.is_some_and(|n| (0..n.child_count())
                    .any(|i| n.child(i as u32).is_some_and(|m| m.kind() == "static"))));
            } else {
                let namespace = owner.map_or(unit.package, |(_, name)| name);
                let name = if namespace.is_empty() {
                    label.into()
                } else {
                    format!("{namespace}.{label}")
                };
                info["qualified"] = json!(&name);
                let enclosed_by_method =
                    callable.is_some_and(|id| owner.is_none_or(|(owner, _)| id != owner));
                let local_owner = owner.is_some_and(|(owner, _)| {
                    self.nodes
                        .iter()
                        .any(|entry| entry["id"] == owner && entry["java"]["local"] == true)
                });
                if enclosed_by_method || local_owner {
                    info["local"] = json!(true);
                }
                info["headerEndLine"] = json!(
                    node.child_by_field_name("body")
                        .unwrap_or(node)
                        .start_position()
                        .row
                        + 1
                );
                qualified = Some(name);
            }
            self.java_info(node, Some(info));
            if kind == "method" {
                if let Some(route) = spring_route(node, self.source, &unit.imports) {
                    self.add(&route, node, "handles_http", &id);
                    self.java_info(node, None);
                }
            }
            declaration = Some(id);
        } else if matches!(node.kind(), "import_declaration" | "package_declaration") {
            if let Some(name) = java_path(node) {
                let relation = if node.kind() == "package_declaration" {
                    "package"
                } else {
                    "imports"
                };
                self.add(text(name, self.source), name, relation, parent);
                self.java_info(node, None);
            }
        } else if matches!(node.kind(), "type_identifier" | "scoped_type_identifier")
            && text(node, self.source) != "var"
            && node
                .parent()
                .is_some_and(|p| p.kind() != "scoped_type_identifier")
        {
            let mut relation = "type_ref";
            let mut enclosing = node.parent();
            while let Some(ancestor) = enclosing {
                match ancestor.kind() {
                    "superclass" | "extends_interfaces" => {
                        relation = "extends";
                        break;
                    }
                    "super_interfaces" => {
                        relation = "implements";
                        break;
                    }
                    "type_arguments"
                    | "class_declaration"
                    | "interface_declaration"
                    | "record_declaration"
                    | "enum_declaration" => break,
                    _ => enclosing = ancestor.parent(),
                }
            }
            let mut info = json!({"kind":"type-site","relation":relation});
            if let Some((id, _)) = owner {
                info["owner"] = json!(id);
            }
            if let Some(id) = callable {
                info["callable"] = json!(id);
            }
            self.add(
                &type_name(node, self.source),
                node,
                "type_site",
                callable.unwrap_or(parent),
            );
            self.java_info(node, Some(info));
        } else if matches!(node.kind(), "variable_declarator" | "formal_parameter")
            && node.child_by_field_name("name").is_some()
        {
            let name = node.child_by_field_name("name").expect("checked node name");
            let attributes = if node.kind() == "variable_declarator" {
                node.parent().unwrap_or(node)
            } else {
                node
            };
            let record_component = node.kind() == "formal_parameter"
                && node
                    .parent()
                    .and_then(|params| params.parent())
                    .is_some_and(|container| container.kind() == "record_declaration");
            let field = attributes.kind() == "field_declaration" || record_component;
            let mut info = json!({"kind":if field {"field"} else {"binding"},
                "declared":attributes.child_by_field_name("type").map(|n| type_name(n,self.source)).filter(|name|name!="var").unwrap_or_default()});
            if let Some((id, _)) = owner {
                info["owner"] = json!(id);
            }
            if let Some(id) = callable {
                info["callable"] = json!(id);
            }
            if !field {
                info["scopeStart"] = json!(self.offset(name.end_byte()));
                let mut enclosing = node.parent();
                while let Some(ancestor) = enclosing {
                    if matches!(
                        ancestor.kind(),
                        "block"
                            | "for_statement"
                            | "enhanced_for_statement"
                            | "catch_clause"
                            | "lambda_expression"
                            | "method_declaration"
                            | "constructor_declaration"
                    ) {
                        info["scopeEnd"] = json!(self.offset(ancestor.end_byte()));
                        break;
                    }
                    enclosing = ancestor.parent();
                }
            }
            let modifiers = children(attributes).find(|n| n.kind() == "modifiers");
            let annotations: Vec<_> = modifiers
                .into_iter()
                .flat_map(children)
                .filter_map(|n| n.child_by_field_name("name"))
                .map(|n| text(n, self.source).to_owned())
                .collect();
            let known = crate::graph_core::java::framework_annotations(&annotations, &unit.imports);
            if !known.is_empty() {
                info["annotations"] = json!(known);
            }
            self.add(text(name, self.source), name, "declares", parent);
            self.java_info(node, Some(info));
        } else if matches!(
            node.kind(),
            "resource" | "catch_formal_parameter" | "enhanced_for_statement"
        ) {
            if let Some(name) = node.child_by_field_name("name") {
                self.add(text(name, self.source), name, "declares", parent);
                let range = if node.kind() == "enhanced_for_statement" {
                    name
                } else {
                    node
                };
                self.java_info(range, None);
            }
        } else if node.kind() == "lambda_expression" {
            if let Some(parameters) = node.child_by_field_name("parameters") {
                if parameters.kind() == "identifier" {
                    self.add(
                        text(parameters, self.source),
                        parameters,
                        "declares",
                        parent,
                    );
                    self.java_info(node, None);
                } else if parameters.kind() == "inferred_parameters" {
                    for parameter in
                        children(parameters).filter(|child| child.kind() == "identifier")
                    {
                        self.add(text(parameter, self.source), parameter, "declares", parent);
                        self.java_info(parameters, None);
                    }
                }
            }
        } else if node.kind() == "method_invocation" {
            if let Some(name) = node.child_by_field_name("name") {
                let receiver = node.child_by_field_name("object").map_or("this", |object| {
                    match object.kind() {
                        "identifier" | "this" | "field_access" | "type_identifier" => {
                            text(object, self.source)
                        }
                        _ => "?",
                    }
                });
                let arguments: Vec<_> = node
                    .child_by_field_name("arguments")
                    .into_iter()
                    .flat_map(children)
                    .filter(|n| !n.is_extra())
                    .map(|n| match n.kind() {
                        "string_literal" => "String".into(),
                        "character_literal" => "char".into(),
                        "true" | "false" => "boolean".into(),
                        "identifier" => format!("@{}", text(n, self.source)),
                        "decimal_integer_literal"
                        | "hex_integer_literal"
                        | "binary_integer_literal"
                        | "octal_integer_literal" => {
                            if text(n, self.source).ends_with(['l', 'L']) {
                                "long".into()
                            } else {
                                "int".into()
                            }
                        }
                        _ => "?".into(),
                    })
                    .collect();
                let mut info = json!({"kind":"call","receiver":receiver,"argumentTypes":arguments});
                if let Some((owner, _)) = owner {
                    info["owner"] = json!(owner);
                }
                if let Some(callable) = callable {
                    info["callable"] = json!(callable);
                }
                self.add(
                    text(name, self.source),
                    name,
                    "call_site",
                    callable.unwrap_or(parent),
                );
                self.java_info(node, Some(info));
            }
        }
        let scoped_parent = declaration.as_deref().unwrap_or(parent);
        let scoped_owner = qualified
            .as_deref()
            .map(|name| (scoped_parent, name))
            .or(owner);
        let scoped_callable = declaration.as_deref().or(callable);
        for child in children(node) {
            self.java(
                child,
                scoped_parent,
                unit,
                scoped_owner,
                scoped_callable,
                depth + 1,
            )?;
        }
        Ok(())
    }

    fn java_info(&mut self, node: Node<'_>, info: Option<Value>) {
        if let Some(value) = self.nodes.last_mut() {
            value["startLine"] = json!(node.start_position().row + 1);
            let end = node.end_position();
            value["endLine"] = json!(end.row + usize::from(end.column > 0));
            if let Some(info) = info {
                value["java"] = info;
            }
        }
        if let Some(edge) = self.edges.last_mut() {
            edge["status"] = json!("extracted");
        }
    }

    fn estree(
        &mut self,
        node: &Value,
        parent: &str,
        lines: &[usize],
        depth: usize,
    ) -> io::Result<()> {
        if depth > 512 {
            return Err(io::Error::other("Graph syntax nesting exceeds its limit"));
        }
        let kind = node["type"].as_str().unwrap_or("");
        let mut scope = None;
        let declaration = match kind {
            "ClassDeclaration"
            | "FunctionDeclaration"
            | "TSDeclareFunction"
            | "TSInterfaceDeclaration"
            | "TSTypeAliasDeclaration"
            | "TSEnumDeclaration" => node.get("id"),
            "MethodDefinition" | "TSAbstractMethodDefinition" if node["kind"] != "constructor" => {
                node.get("key")
            }
            _ => None,
        };
        if let Some(target) = declaration.filter(|v| v.is_object()) {
            let at = estree_span(target, self.source)?;
            // TypeScript prints the cooked label only for a string-literal name.
            let name = match target["value"]
                .as_str()
                .filter(|_| target["type"] == "Literal")
            {
                Some(name) => name,
                None => &self.source[at.clone()],
            };
            scope = Some(self.add_at(
                name,
                at.start,
                lines.partition_point(|begin| *begin <= at.start),
                "declares",
                parent,
            ));
        } else if kind == "ImportDeclaration" {
            let target = &node["source"];
            if let Some(module) = target["value"].as_str() {
                if module == "@angular/common/http" {
                    return Err(io::Error::new(
                        io::ErrorKind::Unsupported,
                        "Graph fallback cannot resolve Angular HttpClient receivers",
                    ));
                }
                let at = estree_span(target, self.source)?.start;
                self.add_at(
                    module,
                    at,
                    lines.partition_point(|begin| *begin <= at),
                    "imports",
                    parent,
                );
            }
        } else if kind == "CallExpression" {
            let function = &node["callee"];
            let name = match function["type"].as_str() {
                Some("Identifier") => Some(function),
                Some("MemberExpression") if function["computed"] == false => {
                    function.get("property")
                }
                _ => None,
            };
            if let Some(name) = name {
                let at = estree_span(name, self.source)?;
                self.add_at(
                    &self.source[at.clone()],
                    at.start,
                    lines.partition_point(|begin| *begin <= at.start),
                    "call_site",
                    parent,
                );
            }
        }
        let mut kids = Vec::new();
        if let Some(values) = node.as_object() {
            for (name, value) in values {
                if matches!(name.as_str(), "comments" | "tokens" | "range" | "loc") {
                    continue;
                }
                if value["type"].is_string() {
                    kids.push(value);
                } else if let Some(array) = value.as_array() {
                    kids.extend(array.iter().filter(|item| item["type"].is_string()));
                }
            }
        }
        kids.sort_by_key(|child| child["start"].as_u64().unwrap_or(u64::MAX));
        for child in kids {
            self.estree(child, scope.as_deref().unwrap_or(parent), lines, depth + 1)?;
        }
        Ok(())
    }

    fn script(&mut self, node: Node<'_>, parent: &str, depth: usize) -> io::Result<()> {
        self.script_with_decorators(node, parent, depth, &[])
    }

    fn script_with_decorators(
        &mut self,
        node: Node<'_>,
        parent: &str,
        depth: usize,
        decorators: &[Node<'_>],
    ) -> io::Result<()> {
        if depth > 512 {
            return Err(io::Error::other("Graph syntax nesting exceeds its limit"));
        }
        let mut scope = None;
        let kind = node.kind();
        if kind == "class_body" {
            let mut pending = Vec::new();
            for member in children(node) {
                if member.kind() == "decorator" {
                    pending.push(member);
                } else if member.kind() == "method_definition" {
                    self.script_with_decorators(member, parent, depth + 1, &pending)?;
                    pending.clear();
                } else {
                    for decorator in pending.drain(..) {
                        self.script(decorator, parent, depth + 1)?;
                    }
                    self.script(member, parent, depth + 1)?;
                }
            }
            for decorator in pending {
                self.script(decorator, parent, depth + 1)?;
            }
            return Ok(());
        }
        if kind == "export_statement" {
            if let Some(declaration) = node.child_by_field_name("declaration").filter(|child| {
                matches!(
                    child.kind(),
                    "class_declaration" | "abstract_class_declaration"
                )
            }) {
                let decorators: Vec<_> = children(node)
                    .filter(|child| child.kind() == "decorator")
                    .collect();
                if !decorators.is_empty() {
                    // Tree-sitter attaches decorators before the export token to the wrapper.
                    // The TypeScript oracle treats them as children of the declared class.
                    return self.script_with_decorators(
                        declaration,
                        parent,
                        depth + 1,
                        &decorators,
                    );
                }
            }
        }
        if matches!(
            kind,
            "class_declaration"
                | "abstract_class_declaration"
                | "function_declaration"
                | "generator_function_declaration"
                | "function_signature"
                | "interface_declaration"
                | "type_alias_declaration"
                | "enum_declaration"
                | "method_definition"
        ) {
            if let Some(name) = node.child_by_field_name("name").filter(|name| {
                !(kind == "method_definition"
                    && node.parent().is_some_and(|p| p.kind() == "class_body")
                    && text(*name, self.source) == "constructor")
            }) {
                scope = Some(self.add(text(name, self.source), name, "declares", parent));
            }
        } else if kind == "import_statement" {
            if let Some(module) = node.child_by_field_name("source") {
                let label = string_literal(text(module, self.source))?;
                self.add(&label, module, "imports", parent);
            }
        } else if kind == "call_expression" {
            if let Some(func) = node.child_by_field_name("function") {
                let method = match func.kind() {
                    "identifier" => Some(func),
                    "member_expression" => func.child_by_field_name("property"),
                    _ => None,
                };
                if let Some(name) = method {
                    let id = self.add(text(name, self.source), name, "call_site", parent);
                    if !self.angular_clients.is_empty() {
                        if let Some(route) =
                            angular_route(node, func, self.source, &self.angular_clients)
                        {
                            self.add(&route, name, "uses_http", &id);
                        }
                    }
                }
            }
        } else if self.prefix == 1 && kind == "pair" {
            if let Some(key) = node
                .child_by_field_name("key")
                .filter(|key| key.kind() == "string")
            {
                let label = string_literal(text(key, self.source))?;
                if matches!(
                    label.as_str(),
                    "dependencies"
                        | "devDependencies"
                        | "peerDependencies"
                        | "optionalDependencies"
                        | "extends"
                        | "$schema"
                        | "compilerOptions"
                ) {
                    self.add(&label, key, "config_key", parent);
                }
            }
        }
        for child in decorators.iter().copied().chain(children(node)) {
            self.script(child, scope.as_deref().unwrap_or(parent), depth + 1)?;
        }
        Ok(())
    }
}

fn angular_route(
    call: Node<'_>,
    function: Node<'_>,
    source: &str,
    clients: &[String],
) -> Option<String> {
    let receiver = function.child_by_field_name("object")?;
    if receiver.kind() != "member_expression"
        || receiver.child_by_field_name("object")?.kind() != "this"
    {
        return None;
    }
    let field = text(receiver.child_by_field_name("property")?, source);
    let verb = http_verb(text(function.child_by_field_name("property")?, source))?;
    let arg = children(call.child_by_field_name("arguments")?).find(|n| !n.is_extra())?;
    if arg.kind() != "string" {
        return None;
    }
    let url = string_literal(text(arg, source)).ok()?;
    if !url.starts_with('/') || !literal_route(&url) {
        return None;
    }
    let mut enclosing = call.parent();
    let class = loop {
        let n = enclosing?;
        if matches!(n.kind(), "class_declaration" | "abstract_class_declaration") {
            break n;
        }
        enclosing = n.parent();
    };
    let typed = |node: Node<'_>| {
        let Some(name) = node
            .child_by_field_name("name")
            .or_else(|| node.child_by_field_name("pattern"))
        else {
            return false;
        };
        let Some(typ) = node
            .child_by_field_name("type")
            .and_then(|n| children(n).next())
        else {
            return false;
        };
        text(name, source) == field
            && typ.kind() == "type_identifier"
            && clients.iter().any(|local| local == text(typ, source))
    };
    let recognized = children(class.child_by_field_name("body")?).any(|member| {
        if matches!(
            member.kind(),
            "public_field_definition" | "field_definition"
        ) {
            return typed(member);
        }
        if member.kind() != "method_definition"
            || !member
                .child_by_field_name("name")
                .is_some_and(|name| text(name, source) == "constructor")
        {
            return false;
        }
        member
            .child_by_field_name("parameters")
            .is_some_and(|params| {
                children(params).any(|p| {
                    (0..p.child_count())
                        .filter_map(|i| p.child(i as u32))
                        .any(|n| {
                            matches!(
                                n.kind(),
                                "accessibility_modifier" | "readonly" | "override_modifier"
                            )
                        })
                        && typed(p)
                })
            })
    });
    recognized.then(|| format!("{verb} {url}"))
}

fn angular_clients(root: Node<'_>, source: &str) -> Vec<String> {
    let mut names = Vec::new();
    for import in children(root).filter(|n| n.kind() == "import_statement") {
        if !import
            .child_by_field_name("source")
            .and_then(|n| string_literal(text(n, source)).ok())
            .is_some_and(|module| module == "@angular/common/http")
        {
            continue;
        }
        let Some(list) = children(import)
            .find(|n| n.kind() == "import_clause")
            .and_then(|clause| children(clause).find(|n| n.kind() == "named_imports"))
        else {
            continue;
        };
        names.extend(children(list).filter_map(|item| {
            let name = item.child_by_field_name("name")?;
            (text(name, source) == "HttpClient")
                .then(|| text(item.child_by_field_name("alias").unwrap_or(name), source).to_owned())
        }));
    }
    names
}

fn http_verb(name: &str) -> Option<&'static str> {
    match name {
        "GetMapping" | "get" => Some("GET"),
        "PostMapping" | "post" => Some("POST"),
        "PutMapping" | "put" => Some("PUT"),
        "DeleteMapping" | "delete" => Some("DELETE"),
        "PatchMapping" | "patch" => Some("PATCH"),
        _ => None,
    }
}

fn literal_route(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_'))
}

fn java_annotations<'a>(node: Node<'a>) -> impl Iterator<Item = Node<'a>> {
    children(node)
        .find(|n| n.kind() == "modifiers")
        .into_iter()
        .flat_map(children)
        .filter(|n| matches!(n.kind(), "annotation" | "marker_annotation"))
}

fn spring_mapping(node: Node<'_>, source: &str) -> Option<String> {
    let Some(arguments) = node.child_by_field_name("arguments") else {
        return Some(String::new());
    };
    let mut operands = children(arguments).filter(|n| !n.is_extra());
    let first = operands.next()?;
    if operands.next().is_some() {
        return None;
    }
    let value = if first.kind() == "element_value_pair" {
        let key = first.child_by_field_name("key")?;
        if !matches!(text(key, source), "value" | "path") {
            return None;
        }
        first.child_by_field_name("value")?
    } else {
        first
    };
    (value.kind() == "string_literal").then_some(())?;
    let parsed = string_literal(text(value, source)).ok()?;
    literal_route(&parsed).then_some(parsed)
}

fn spring_route(method: Node<'_>, source: &str, imports: &[String]) -> Option<String> {
    const PACKAGE: &str = "org.springframework.web.bind.annotation.";
    let supported = |name| {
        imports.iter().any(|import| {
            import
                .strip_prefix(PACKAGE)
                .is_some_and(|path| path == "*" || path == name)
        })
    };
    let name = |annotation: Node<'_>| {
        annotation
            .child_by_field_name("name")
            .map(|n| text(n, source))
    };
    let mut mappings = java_annotations(method).filter_map(|annotation| {
        let name = name(annotation)?;
        Some((
            http_verb(name)?,
            supported(name)
                .then(|| spring_mapping(annotation, source))
                .flatten()?,
        ))
    });
    let (verb, path) = mappings.next()?;
    if mappings.next().is_some() {
        return None;
    }
    let mut enclosing = method.parent();
    let class = loop {
        let node = enclosing?;
        if node.kind() == "class_declaration" {
            break node;
        }
        enclosing = node.parent();
    };
    let mut prefixes = java_annotations(class).filter(|a| name(*a) == Some("RequestMapping"));
    let prefix = match prefixes.next() {
        Some(a) if supported("RequestMapping") && prefixes.next().is_none() => {
            spring_mapping(a, source)?
        }
        Some(_) => return None,
        None => String::new(),
    };
    let route = [prefix.as_str(), path.as_str()]
        .into_iter()
        .flat_map(|part| part.split('/'))
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    Some(format!("{verb} /{route}"))
}

struct JavaUnit<'source> {
    package: &'source str,
    imports: Vec<String>,
}

fn java_path(node: Node<'_>) -> Option<Node<'_>> {
    children(node).find(|name| matches!(name.kind(), "identifier" | "scoped_identifier"))
}

fn type_name(node: Node<'_>, source: &str) -> String {
    text(node, source)
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .collect()
}

fn estree_span(node: &Value, source: &str) -> io::Result<std::ops::Range<usize>> {
    let offsets = node["start"].as_u64().zip(node["end"].as_u64());
    offsets
        .map(|(start, end)| start as usize..end as usize)
        .filter(|range| source.get(range.clone()).is_some())
        .ok_or_else(|| io::Error::other("Graph parser returned invalid source coordinates"))
}

fn line_starts(source: &str) -> Vec<usize> {
    let mut starts = vec![0];
    let mut chars = source.char_indices().peekable();
    while let Some((byte, ch)) = chars.next() {
        if ch == '\r' && chars.peek().is_some_and(|(_, next)| *next == '\n') {
            continue;
        }
        if matches!(ch, '\r' | '\n' | '\u{2028}' | '\u{2029}') {
            starts.push(byte + ch.len_utf8());
        }
    }
    starts
}

fn typescript_fallback(graph: &mut Graph<'_>, root: &str) -> io::Result<()> {
    if graph.source.len() > 512 * 1024 {
        return Err(io::Error::other("Graph fallback exceeds its source budget"));
    }
    let allocator = oxc_allocator::Allocator::default();
    let kind = oxc_span::SourceType::from_path(graph.file).map_err(io::Error::other)?;
    let parsed = oxc_parser::Parser::new(&allocator, graph.source, kind).parse();
    if parsed.fatal_error || !parsed.diagnostics.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Strict TypeScript parser did not accept the source",
        ));
    }
    let ast = serde_json::from_str(&parsed.program.to_estree_json(true, false))
        .map_err(io::Error::other)?;
    graph.estree(&ast, root, &line_starts(graph.source), 0)
}

fn first_syntax_issue(root: Node<'_>) -> Node<'_> {
    let mut node = root;
    while !node.is_error() && !node.is_missing() {
        let Some(child) = (0..node.child_count())
            .filter_map(|index| node.child(index as u32))
            .find(|child| child.has_error())
        else {
            break;
        };
        node = child;
    }
    node
}

fn string_literal(raw: &str) -> io::Result<String> {
    if raw.starts_with('"') {
        if let Ok(value) = serde_json::from_str(raw) {
            return Ok(value);
        }
    }
    let body = raw
        .get(1..raw.len().saturating_sub(1))
        .ok_or_else(|| io::Error::other("Invalid graph string literal"))?;
    if body.contains('\\') {
        return Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Graph import uses an unsupported string escape",
        ));
    }
    Ok(body.into())
}

pub(crate) fn extract(file: &str, source: &str) -> io::Result<Value> {
    let extension = file
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase());
    let language = match extension.as_deref() {
        Some("tsx") => tree_sitter_typescript::LANGUAGE_TSX,
        Some("ts" | "json") => tree_sitter_typescript::LANGUAGE_TYPESCRIPT,
        Some("js" | "jsx" | "mjs" | "cjs") => tree_sitter_javascript::LANGUAGE,
        Some("java") => tree_sitter_java::LANGUAGE,
        _ => {
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Unknown graph source type",
            ))
        }
    };
    let wrapped = (extension.as_deref() == Some("json")).then(|| format!("({source}\n)"));
    let input = wrapped.as_deref().unwrap_or(source);
    let mut parser = Parser::new();
    parser
        .set_language(&language.into())
        .map_err(io::Error::other)?;
    let tree = parser
        .parse(input, None)
        .ok_or_else(|| io::Error::other("Graph parser returned no tree"))?;
    let root = format!("file:{file}");
    let mut offset = 0;
    let mut utf16: Vec<_> = source
        .char_indices()
        .map(|(byte, ch)| {
            let start = offset;
            offset += ch.len_utf16();
            (byte, start)
        })
        .collect();
    utf16.push((source.len(), offset));
    let mut graph = Graph {
        file,
        source: input,
        prefix: usize::from(wrapped.is_some()),
        angular_clients: angular_clients(tree.root_node(), input),
        utf16,
        nodes: vec![json!({"id":root,"label":file,"file_type":"code","source_file":file})],
        edges: Vec::new(),
    };
    if tree.root_node().has_error()
        && matches!(extension.as_deref(), Some("ts" | "tsx"))
        && typescript_fallback(&mut graph, &root).is_ok()
    {
        return Ok(json!({"nodes":graph.nodes,"edges":graph.edges}));
    }
    // Java with syntax errors: like the TypeScript extractor, keep what parsed, mark the unit
    // incomplete (its type references then stay inferred) instead of failing the whole index.
    let java_incomplete = tree.root_node().has_error() && extension.as_deref() == Some("java");
    if tree.root_node().has_error() && !java_incomplete {
        let issue = first_syntax_issue(tree.root_node());
        let at = issue.start_position();
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "Native graph parser could not read {file}:{}:{} ({})",
                at.row + 1,
                at.column + 1,
                issue.kind()
            ),
        ));
    }
    if extension.as_deref() == Some("java") {
        let root_node = tree.root_node();
        let package = children(root_node)
            .find(|n| n.kind() == "package_declaration")
            .and_then(java_path)
            .map_or("", |n| text(n, input));
        let imports = children(root_node)
            .filter(|n| {
                n.kind() == "import_declaration"
                    && !(0..n.child_count())
                        .any(|i| n.child(i as u32).is_some_and(|m| m.kind() == "static"))
            })
            .filter_map(|n| {
                java_path(n).map(|name| {
                    let path = text(name, input);
                    if children(n).any(|m| m.kind() == "asterisk") {
                        format!("{path}.*")
                    } else {
                        path.into()
                    }
                })
            })
            .collect();
        let unit = JavaUnit { package, imports };
        graph.nodes[0]["java"] =
            json!({"kind":"unit","package":unit.package,"imports":unit.imports});
        if java_incomplete {
            graph.nodes[0]["java"]["incomplete"] = json!(true);
        }
        graph.nodes[0]["startLine"] = json!(1);
        graph.nodes[0]["endLine"] = json!(source.bytes().filter(|b| *b == b'\n').count() + 1);
        graph.java(root_node, &root, &unit, None, None, 0)?;
    } else {
        graph.script(tree.root_node(), &root, 0)?;
    }
    Ok(json!({"nodes":graph.nodes,"edges":graph.edges}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn typescript_ast_emits_nested_symbols_with_utf16_offsets() {
        let source =
            "/* \u{1f980} */ import { X } from './x';\nexport class A { read() { return this.x.get(); } }";
        let result = extract("a.ts", source).unwrap();
        let nodes = result["nodes"].as_array().unwrap();
        let edges = result["edges"].as_array().unwrap();
        let offset = source[..source.find("get").unwrap()].encode_utf16().count();
        assert_eq!(nodes[4]["id"], format!("file:a.ts#call_site:{offset}"));
        assert_eq!(edges[3]["source"], nodes[3]["id"]);
        assert_eq!(nodes[1]["label"], "./x");
        assert_eq!(nodes[4]["source_location"], 2);
    }
    /// `to` is a restricted keyword (JLS 3.9), a valid identifier outside module declarations.
    /// The historical Lezer oracle tokenizes it as the `exports … to` keyword and drops the
    /// parameter (4 nodes). The native extractor keeps the legal declaration (5 nodes): this is
    /// a functional correction of the oracle, not strict parity, and must not be reverted.
    /// A Java file with a syntax error no longer fails the whole index: like the Lezer oracle,
    /// what parsed is kept, error subtrees are skipped and the unit is marked incomplete (its
    /// type references then stay inferred). A valid file is never marked.
    #[test]
    fn java_syntax_error_marks_the_unit_incomplete() {
        let broken = extract(
            "Broken.java",
            "package b;\nclass Broken { void f( { int x = ; }\n",
        )
        .unwrap();
        assert_eq!(broken["nodes"][0]["java"]["incomplete"], true);
        assert!(broken["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["label"] == "Broken"));
        let ok = extract(
            "Ok.java",
            "package b;\nclass Ok { java.util.Map<String, java.util.List<String>> m; }\n",
        )
        .unwrap();
        assert!(ok["nodes"][0]["java"].get("incomplete").is_none());
    }
    #[test]
    fn java_restricted_keyword_parameter_is_declared() {
        let source = "class Ranges { long duration(long from, long to) { return to - from; } }";
        let result = extract("Ranges.java", source).unwrap();
        let nodes = result["nodes"].as_array().unwrap();
        let labels: Vec<_> = nodes
            .iter()
            .map(|n| n["label"].as_str().unwrap_or(""))
            .collect();
        assert_eq!(nodes.len(), 5, "{labels:?}");
        assert!(
            labels.contains(&"from") && labels.contains(&"to"),
            "{labels:?}"
        );
        let to = nodes.iter().find(|n| n["label"] == "to").unwrap();
        assert!(result["edges"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["target"] == to["id"] && e["relation"] == "declares"));
    }
    #[test]
    fn typescript_import_type_preserves_declared_symbols_without_inventing_calls() {
        let source = "export interface S { readonly value?: { rows: import('./items').Item[]; done: boolean }; }";
        let result = extract("a.ts", source).unwrap();
        assert_eq!(result["nodes"].as_array().unwrap().len(), 2);
        assert_eq!(result["edges"][0]["relation"], "declares");
        assert_eq!(result["nodes"][1]["label"], "S");
    }
}
