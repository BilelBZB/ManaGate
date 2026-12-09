//! Serialize mission metadata as JSON within YAML front matter.
//! JSON object syntax is valid YAML 1.2; the existing importer still accepts
//! legacy YAML and fenced transfers. No custom YAML folding or scalar emitter.
//! Historical serializer provenance and notices remain in private history.
use crate::js_json::{self, JsValue};
use std::fmt::Write as _;

fn text(v: &JsValue) -> Option<&str> {
    match v {
        JsValue::String(s) => Some(s.as_str()),
        _ => None,
    }
}

fn metadata_json(members: &[(String, JsValue)]) -> String {
    let metadata = JsValue::Object(
        members.iter().filter(|(key, _)| key != "spec").cloned().collect()
    );
    let raw = js_json::stringify(&metadata, "  ");
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\u{7f}'..='\u{9f}' | '\u{2028}' | '\u{2029}' | '\u{fffe}' | '\u{ffff}' => {
                let _ = write!(&mut out, "\\u{:04x}", ch as u32);
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Native serializeMission(d, "md") for validated mission documents. No storage access.
pub fn serialize(doc: &JsValue) -> Option<String> {
    let JsValue::Object(members) = doc else {
        return None;
    };
    let spec = doc.get("spec")?;
    let mut out = vec![
        "---".to_owned(),
        metadata_json(members),
        "---".to_owned(),
        "# Mana Bridge".to_owned(),
    ];
    for (key, title) in [
        ("title", "Titre"),
        ("objective", "Objectif"),
        ("decisions", "Décisions validées"),
        ("constraints", "Contraintes"),
        ("acceptance", "Critères d’acceptation"),
        ("instructions", "Instructions"),
    ] {
        out.push(String::new());
        out.push(format!("## {title}"));
        match spec.get(key)? {
            JsValue::String(s) => out.extend(s.split('\n').map(|l| format!("> {l}"))),
            JsValue::Array(a) => {
                for v in a {
                    out.push(format!("- {}", text(v)?.replace('\n', "\n  ")));
                }
            }
            _ => return None,
        }
    }
    Some(out.join("\n") + "\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::{decode_transfer, mission_hash, parse_mission};

    #[test]
    fn new_markdown_preserves_mission_data_and_digest() {
        let cases = ["true", "42", "null", "0xABCDEF", "A: quote \"value\"",
            "A\tB\nC\rD", "A\u{7}\u{85}\u{2028}\u{2029}Z",
            "é 日本語 🚀", "---\n# Mana Bridge\n&alias *ref"];
        for text in cases {
            let input = js_json::parse(r#"{"schema":"mana.mission.v1","id":"00000000-0000-4000-8000-000000000001","version":1,"spec":{"title":"Synthetic","objective":"Preserve evidence","decisions":[],"constraints":[],"acceptance":["Checks pass"],"instructions":[]},"events":[]}"#).unwrap();
            let mut input = input;
            input.set("events", JsValue::Array(vec![JsValue::Object(vec![
                ("kind".into(), JsValue::String("decision".into())),
                ("text".into(), JsValue::String(text.into()))
            ])]));
            let doc = parse_mission(&input).expect("valid synthetic mission");
            let markdown = serialize(&doc).expect("serialize");
            assert!(markdown.starts_with("---\n{\n"));
            let restored = parse_mission(&decode_transfer(&markdown).expect("decode")).expect("validate");
            assert_eq!(mission_hash(&restored), mission_hash(&doc));
        }
    }
}
