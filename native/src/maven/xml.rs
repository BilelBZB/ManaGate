//! Project untrusted Surefire/Failsafe XML into the existing, redacted archive contract.
use crate::filters::redact;
use roxmltree::{Document, Node, ParsingOptions};
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Serialize)]
struct Case {
    id: String,
    outcome: &'static str,
    #[serde(rename = "type")]
    kind: String,
    message: String,
    detail: String,
}
fn testcase(node: Node<'_, '_>) -> Case {
    let outcome_node = ["error", "failure", "skipped"]
        .into_iter()
        .find_map(|name| {
            node.children()
                .find(|c| c.has_tag_name(name))
                .map(|c| (name, c))
        });
    let (outcome, detail) = outcome_node.map_or(("passed", None), |(name, n)| (name, Some(n)));
    let attr = |name| redact(detail.and_then(|d| d.attribute(name)).unwrap_or(""));
    let id = ["classname", "name"]
        .into_iter()
        .filter_map(|k| node.attribute(k))
        .filter(|s| !s.is_empty())
        .map(redact)
        .collect::<Vec<_>>()
        .join(".");
    let text = detail
        .into_iter()
        .flat_map(|d| d.children())
        .filter(|n| n.is_text())
        .filter_map(|n| n.text())
        .collect::<String>();
    Case {
        id,
        outcome,
        kind: attr("type"),
        message: attr("message"),
        detail: redact(&text),
    }
}
fn count(node: Node<'_, '_>, key: &str) -> Option<u64> {
    let Some(value) = node.attribute(key) else {
        return (key != "tests").then_some(0);
    };
    if !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value
        .parse::<u64>()
        .ok()
        .filter(|n| *n <= 9_007_199_254_740_991)
}
fn suite(node: Node<'_, '_>) -> Option<Value> {
    let tests = count(node, "tests")?;
    let cases: Vec<_> = node
        .children()
        .filter(|c| c.has_tag_name("testcase"))
        .map(testcase)
        .collect();
    let listed = cases.len() as u64;
    let mut partial = listed != tests || cases.iter().any(|c| c.id.is_empty());
    let mut counts = [0u64; 3];
    for (index, (outcome, key)) in [
        ("failure", "failures"),
        ("error", "errors"),
        ("skipped", "skipped"),
    ]
    .into_iter()
    .enumerate()
    {
        let reported = count(node, key)?;
        let observed = cases.iter().filter(|c| c.outcome == outcome).count() as u64;
        partial |= if node.attribute(key).is_some() {
            reported != observed
        } else {
            listed < tests
        };
        counts[index] = reported.max(observed);
    }
    partial |= counts.iter().sum::<u64>() > tests;
    Some(
        json!({"tests":tests,"failures":counts[0],"errors":counts[1],"skipped":counts[2],"cases":cases,"partial":partial}),
    )
}
pub(super) fn project(xml: &str) -> Option<Vec<Value>> {
    let doc = Document::parse_with_options(
        xml,
        ParsingOptions {
            allow_dtd: false,
            nodes_limit: 200_000,
            ..Default::default()
        },
    )
    .ok()?;
    let root = doc.root_element();
    if root.has_tag_name("testsuite") {
        return Some(vec![suite(root)?]);
    }
    if !root.has_tag_name("testsuites") {
        return None;
    }
    let suites: Vec<_> = root
        .children()
        .filter(|c| c.has_tag_name("testsuite"))
        .map(suite)
        .collect::<Option<_>>()?;
    (!suites.is_empty()).then_some(suites)
}
pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Value, Box<dyn std::error::Error>> {
    let xml: String = serde_json::from_slice(bytes)?;
    Ok(match project(&xml) {
        Some(suites) => json!({"suites":suites}),
        None => json!({"unusable":true}),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_dtd_broken_xml_and_unsafe_counters() {
        for xml in [
            "<!DOCTYPE testsuite [<!ENTITY x 'private'>]><testsuite tests='0'/>",
            "<testsuite tests='1'>",
            "<testsuite tests='9007199254740992'/>",
            "<testsuite tests=' 0'/>",
            "<testsuites/>",
        ] {
            assert!(project(xml).is_none());
        }
    }
    #[test]
    fn mixed_suites_and_cdata_project_only_test_evidence() {
        let parsed=project("<testsuites><testsuite tests='2' errors='1'><properties><property value='ignore me'/></properties><testcase classname='Stock' name='été'><error message='A &amp; B'><![CDATA[SQLSTATE 42P01]]></error></testcase><testcase name='ignored'><skipped/></testcase><system-err>ignore me</system-err></testsuite><testsuite tests='2' failures='1'/></testsuites>").unwrap();
        assert_eq!(parsed[0]["cases"][0]["id"], "Stock.été");
        assert_eq!(parsed[0]["cases"][0]["message"], "A & B");
        assert_eq!(parsed[0]["cases"][0]["detail"], "SQLSTATE 42P01");
        assert_eq!(parsed[0]["skipped"], 1);
        assert_eq!(parsed[0]["partial"], false);
        assert_eq!(parsed[1]["partial"], true);
        assert!(!serde_json::to_string(&parsed)
            .unwrap()
            .contains("ignore me"));
    }
}
