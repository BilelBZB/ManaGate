//! Project-local skills, native twin of `src/core/tools/local-skills.ts` (R6 L5):
//! `inventory` (explicit roots, one directory level, bounded reads, YAML front matter only),
//! `rankSkills` (ECC ranker, `crate::ranking`), `discoverSkills` and `openSkill`.
//!
//! The revision receipt hashes the front matter and handle-based file identity.
//! Windows uses Win32 metadata rather than unstable Rust MetadataExt methods.
//! YAML remains data and is never executed.

use crate::js_json::{self, JsValue};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use yaml_rust2::Yaml;

#[derive(Clone)]
struct Meta {
    id: String,
    description: String,
    domain: String,
    technologies: Vec<String>,
    conditions: Vec<String>,
    dependencies: Vec<String>,
    version: String,
    origin: String,
    revision: String,
    estimated_tokens: f64,
}

impl Meta {
    fn to_js(&self) -> JsValue {
        let s = |v: &str| JsValue::String(v.to_owned());
        let list = |v: &[String]| JsValue::Array(v.iter().map(|x| s(x)).collect());
        JsValue::Object(vec![
            ("id".into(), s(&self.id)),
            ("description".into(), s(&self.description)),
            ("domain".into(), s(&self.domain)),
            ("technologies".into(), list(&self.technologies)),
            ("conditions".into(), list(&self.conditions)),
            ("dependencies".into(), list(&self.dependencies)),
            ("version".into(), s(&self.version)),
            ("origin".into(), s(&self.origin)),
            ("revision".into(), s(&self.revision)),
            (
                "estimatedTokens".into(),
                JsValue::Number(self.estimated_tokens),
            ),
        ])
    }
}

fn header_re() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    CELL.get_or_init(|| {
        Regex::new(r"^---\r?\n((?s:.)*?)\r?\n---(?:\r?\n|$)").expect("static pattern")
    })
}

fn valid_id(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 80
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `safe(v, n)`.
fn safe(v: Option<&Yaml>, n: usize) -> String {
    match v {
        Some(Yaml::String(s)) => {
            let t: Vec<u16> = js_json::js_trim(s).encode_utf16().take(n).collect();
            crate::filters::redact(&String::from_utf16_lossy(&t))
        }
        _ => String::new(),
    }
}

/// `String(value)` for scalars of the core schema.
fn js_string(v: &Yaml) -> Option<String> {
    Some(match v {
        Yaml::String(s) => s.clone(),
        Yaml::Integer(i) => js_json::number_to_string(*i as f64),
        Yaml::Real(r) => crate::metadata_yaml::number_string(crate::metadata_yaml::real_number(r)?),
        Yaml::Boolean(b) => b.to_string(),
        _ => return None,
    })
}

fn tags(v: Option<&Yaml>) -> Vec<String> {
    let items: Vec<Option<&Yaml>> = match v {
        Some(Yaml::Array(a)) => a.iter().map(Some).collect(),
        other => vec![other],
    };
    items
        .into_iter()
        .take(12)
        .map(|x| safe(x, 100))
        .filter(|x| !x.is_empty())
        .collect()
}

fn revision(header: &str, meta: &crate::file_identity::FileIdentity) -> String {
    let mut h = Sha256::new();
    h.update(header.as_bytes());
    h.update(meta.stamp().as_bytes());
    format!("{:x}", h.finalize())
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().replace('/', "\\").to_lowercase()
            == b.to_string_lossy().replace('/', "\\").to_lowercase()
    } else {
        a == b
    }
}

/// `inventory(root)`: `(id, meta, file)` in discovery order; `None` when TypeScript throws.
fn inventory(root: &Path) -> Option<Vec<(Meta, PathBuf)>> {
    let configured: Vec<String> =
        match js_json::parse(&std::env::var("MANA_SKILL_ROOTS").unwrap_or_else(|_| "[]".into()))
            .ok()?
        {
            JsValue::Array(a) if a.len() <= 4 => a
                .into_iter()
                .map(|d| match d {
                    JsValue::String(s) if Path::new(&s).is_absolute() => Some(s),
                    _ => None,
                })
                .collect::<Option<_>>()?,
            _ => return None,
        };
    let project = crate::runtime::realpath(root).ok()?;
    let mut dirs = vec![
        project.join(".agents").join("skills"),
        project.join("skills"),
    ];
    dirs.extend(configured.iter().map(PathBuf::from));
    let mut found: Vec<(Meta, PathBuf)> = Vec::new();
    let mut duplicates: Vec<String> = Vec::new();
    let mut visited: Vec<PathBuf> = Vec::new();
    let mut count = 0;
    for (index, dir) in dirs.iter().enumerate() {
        let text = dir.to_string_lossy();
        if text.starts_with("\\\\") || text.starts_with("//") {
            return None;
        }
        let real = match crate::runtime::realpath(dir) {
            Ok(r) => r,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return None,
        };
        if !same_path(&crate::runtime::resolve(dir), &real)
            || visited.iter().any(|p| same_path(p, &real))
        {
            continue;
        }
        visited.push(real.clone());
        for d in crate::runtime::node_readdir(&real).ok()? {
            count += 1;
            if count > 512 {
                return None;
            }
            let name = d.file_name().to_string_lossy().into_owned();
            if !d.file_type().ok()?.is_dir() || !valid_id(&name) {
                continue;
            }
            let file = real.join(&name).join("SKILL.md");
            match crate::runtime::realpath(&file) {
                Ok(p) if same_path(&p, &file) => {}
                Ok(_) => continue,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => return None,
            }
            use std::io::Read;
            let mut handle = std::fs::File::open(&file).ok()?;
            if !handle.metadata().ok()?.is_file() {
                continue;
            }
            let meta = crate::file_identity::identity(&handle).ok()?;
            if meta.size > 131072 {
                continue;
            }
            let mut buffer = Vec::new();
            (&mut handle)
                .take(meta.size.min(8192))
                .read_to_end(&mut buffer)
                .ok()?;
            if !crate::file_identity::unchanged(&handle, &file, &meta).ok()?
                || !same_path(&crate::runtime::realpath(&file).ok()?, &file)
            {
                continue;
            }
            let head = String::from_utf8_lossy(&buffer).into_owned();
            let Some(h) = header_re().captures(&head) else {
                continue;
            };
            let Some(v) = crate::metadata_yaml::read_single(&h[1]) else {
                continue;
            };
            let get = |k: &str| match &v {
                Yaml::Hash(m) => m.get(&Yaml::String(k.into())),
                _ => None,
            };
            if get("name") != Some(&Yaml::String(name.clone())) {
                continue;
            }
            match get("description") {
                Some(Yaml::String(d)) if !js_json::js_trim(d).is_empty() => {}
                _ => continue,
            }
            let version = match get("version") {
                None | Some(Yaml::Null) => String::new(),
                Some(y) => js_string(y)?,
            };
            let version_t: Vec<u16> = js_json::js_trim(&version).encode_utf16().take(32).collect();
            let m = Meta {
                id: name.clone(),
                description: safe(get("description"), 512),
                domain: safe(get("domain"), 80),
                technologies: tags(get("technologies")),
                conditions: tags(get("conditions")),
                dependencies: tags(get("dependencies")),
                version: crate::filters::redact(&String::from_utf16_lossy(&version_t)),
                origin: if index < 2 {
                    "project".into()
                } else {
                    format!("configured-{}", index - 1)
                },
                revision: revision(&h[0], &meta),
                estimated_tokens: (meta.size as f64 / 4.0).ceil(),
            };
            if found.iter().any(|(f, _)| f.id == m.id) {
                if !duplicates.contains(&m.id) {
                    duplicates.push(m.id.clone());
                }
            } else {
                found.push((m, file));
            }
        }
    }
    found.retain(|(m, _)| !duplicates.contains(&m.id));
    Some(found)
}

/// `rankSkills(items, query)`.
fn rank(items: &[Meta], query: &str) -> Option<Vec<Meta>> {
    if js_json::js_trim(query).is_empty() || query.encode_utf16().count() > 256 {
        return None;
    }
    let entries = items
        .iter()
        .map(|m| crate::ranking::Entry {
            id: format!("skill:{}", m.id),
            name: m.id.clone(),
            description: m.description.clone(),
            triggers: m
                .technologies
                .iter()
                .chain(m.conditions.iter())
                .cloned()
                .collect(),
            owner_module_id: m.domain.clone(),
            pack_id: m.domain.clone(),
        })
        .collect();
    let index = crate::ranking::build(entries);
    Some(
        crate::ranking::search(&index, query, 5)
            .into_iter()
            .filter_map(|h| {
                items
                    .iter()
                    .find(|m| format!("skill:{}", m.id) == h.id)
                    .cloned()
            })
            .collect(),
    )
}

/// `discoverSkills(root, query)`.
pub fn discover(root: &Path, query: &str) -> Option<JsValue> {
    let items: Vec<Meta> = inventory(root)?.into_iter().map(|(m, _)| m).collect();
    Some(JsValue::Array(
        rank(&items, query)?.iter().map(Meta::to_js).collect(),
    ))
}

/// `openSkill(root, id, revision)`: the redacted body framed within 8192 tokens.
///
/// `Err(Some(message))`: TypeScript throws `new Error(message)`; `Err(None)`: delegate.
pub fn open(root: &Path, id: &str, wanted: &str) -> Result<String, Option<&'static str>> {
    const STALE: &str = "Skill missing, ambiguous or stale";
    const CHANGED: &str = "Skill changed";
    let Some((meta, file)) = inventory(root)
        .ok_or(None)?
        .into_iter()
        .find(|(m, _)| m.id == id)
    else {
        return Err(Some(STALE));
    };
    if meta.revision != wanted {
        return Err(Some(STALE));
    }
    use std::io::Read;
    // A vanished file is a Node `open` error: delegated.
    let mut handle = std::fs::File::open(&file).map_err(|_| None)?;
    let before = crate::file_identity::identity(&handle).map_err(|_| None)?;
    let real = crate::runtime::realpath(&file).map_err(|_| None)?;
    if before.size > 131072 || !same_path(&real, &file) {
        return Err(Some(CHANGED));
    }
    let mut bytes = Vec::new();
    (&mut handle)
        .take(131073)
        .read_to_end(&mut bytes)
        .map_err(|_| None)?;
    // Shorter than its size: TypeScript's read loop ends early. Longer: the size check below.
    if bytes.len() as u64 != before.size {
        return Err(Some(CHANGED));
    }
    let source = String::from_utf8_lossy(&bytes).into_owned();
    let header = header_re()
        .find(&source)
        .ok_or(Some(CHANGED))?
        .as_str()
        .to_owned();
    let unchanged = crate::file_identity::unchanged(&handle, &file, &before).map_err(|_| None)?;
    let real = crate::runtime::realpath(&file).map_err(|_| None)?;
    if !unchanged || !same_path(&real, &file) || revision(&header, &before) != wanted {
        return Err(Some(CHANGED));
    }
    let body = crate::filters::redact(&source[header.len()..]);
    let body = js_json::js_trim(&body).to_owned();
    if body.encode_utf16().count() > 16384 {
        return Err(Some("Skill body exceeds the interactive read limit"));
    }
    crate::checkpoint::within_budget(&[body], 8192).map_err(|_| None)
}
