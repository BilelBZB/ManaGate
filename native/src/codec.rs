//! Key-sharing JSON table codec (R6, lot L3) — port of `src/core/context/codec.ts`,
//! `json-layout.ts` and `nested-table.ts`.
//!
//! A JSON document whose rows share the same keys can be delivered as a table
//! (`mana.table.v1` flat, `v2` nested columns, `v3` keyed records or API envelope, `v4` original
//! multi-line layout around one of the others). A candidate is offered only when decoding restores
//! the original text byte for byte, so every rule here follows JavaScript exactly:
//! `JSON.parse`/`JSON.stringify` through [`crate::js_json`] (number printing, array-index keys
//! enumerated first, duplicate keys), lengths counted in UTF-16 code units, `trim` and `\s` with the
//! ECMAScript whitespace set.
//!
//! Known limit: a lone surrogate escape (`"\ud800"`) cannot live in a Rust `String`. A document
//! that contains one yields no candidate (`None`) and an encoded table that contains one fails to
//! decode; the TypeScript implementation would accept both. The delivery then keeps another
//! truthful representation, so the divergence costs compression, never correctness.
//!
//! Contract: `benchmarks/native/codec-parity.mjs` compares `mana internal codec` with
//! `tableCandidates` and `decodeTable` on fixtures, generated documents and corrupted tables.

use crate::js_json::{
    self, from_entries, is_js_space, js_trim, parse, quote, stringify, utf16_len, JsValue,
};

/// Maximum size, in UTF-16 code units, of a text the codec reads or restores.
const MAX_SIZE: usize = 2 * 1024 * 1024;

/// A nested column: a leaf key, or a key whose values are records sharing their own columns.
#[derive(Debug, Clone)]
enum Column {
    Leaf(String),
    Group(String, Vec<Column>),
}

fn is_record(v: &JsValue) -> bool {
    matches!(v, JsValue::Object(_))
}

fn keys_of(v: &JsValue) -> Vec<&str> {
    match v {
        JsValue::Object(members) => members.iter().map(|(k, _)| k.as_str()).collect(),
        _ => Vec::new(),
    }
}

/// `typeof v === "string" && !/\S/.test(v)`.
fn whitespace(v: Option<&JsValue>) -> Option<&str> {
    match v {
        Some(JsValue::String(s)) if s.chars().all(is_js_space) => Some(s),
        _ => None,
    }
}

fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_js_space)
}

fn trim_end(s: &str) -> &str {
    s.trim_end_matches(is_js_space)
}

fn json_string(s: &str) -> String {
    let mut out = String::new();
    quote(s, &mut out);
    out
}

/// `jsonLayout`: restore `JSON.stringify(value, null, indent)` from validated compact JSON, or
/// `None` when the layout is invalid, deeper than 256 or would exceed `limit` UTF-16 units.
pub fn json_layout(compact: &str, indent: &str, newline: &str, limit: i64) -> Option<String> {
    let indent_ok =
        (1..=10).contains(&indent.len()) && indent.bytes().all(|b| b == b' ' || b == b'\t');
    if !indent_ok || (newline != "\n" && newline != "\r\n") || utf16_len(compact) as i64 > limit {
        return None;
    }
    let base = utf16_len(compact) as i64;
    let bytes = compact.as_bytes();
    let mut out = String::with_capacity(compact.len() * 2);
    let (mut start, mut depth, mut extra) = (0usize, 0i64, 0i64);
    // Structural characters are ASCII, so byte offsets and UTF-16 offsets select the same pieces.
    let mut insert = |index: usize, text: &str, start: &mut usize, out: &mut String| -> bool {
        extra += text.len() as i64;
        if extra + base > limit {
            return false;
        }
        out.push_str(&compact[*start..index]);
        out.push_str(text);
        *start = index;
        true
    };
    let pad = |depth: i64| -> String {
        let mut s = String::from(newline);
        for _ in 0..depth.max(0) {
            s.push_str(indent);
        }
        s
    };
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => loop {
                i += 1;
                if i >= bytes.len() || bytes[i] == b'"' {
                    break;
                }
                if bytes[i] == b'\\' {
                    i += 1;
                }
            },
            b'{' | b'[' => {
                depth += 1;
                if depth > 256 {
                    return None;
                }
                let next = bytes.get(i + 1);
                if next != Some(&b'}')
                    && next != Some(&b']')
                    && !insert(i + 1, &pad(depth), &mut start, &mut out)
                {
                    return None;
                }
            }
            b'}' | b']' => {
                depth -= 1;
                let previous = if i > 0 { bytes.get(i - 1) } else { None };
                if previous != Some(&b'{')
                    && previous != Some(&b'[')
                    && !insert(i, &pad(depth), &mut start, &mut out)
                {
                    return None;
                }
            }
            b',' => {
                if !insert(i + 1, &pad(depth), &mut start, &mut out) {
                    return None;
                }
            }
            b':' => {
                if !insert(i + 1, " ", &mut start, &mut out) {
                    return None;
                }
            }
            _ => {}
        }
        i += 1;
    }
    out.push_str(&compact[start.min(compact.len())..]);
    Some(out)
}

/// Shared nested columns of `rows`, or `None` when the rows are not records with identical keys.
fn schema(rows: &[&JsValue], depth: usize) -> Option<Vec<Column>> {
    if depth > 8 || rows.is_empty() || !is_record(rows[0]) {
        return None;
    }
    let keys = keys_of(rows[0]);
    if keys.is_empty()
        || keys.len() > 128
        || !rows.iter().all(|r| is_record(r) && keys_of(r) == keys)
    {
        return None;
    }
    Some(
        keys.iter()
            .map(|key| {
                let values: Vec<&JsValue> = rows
                    .iter()
                    .map(|r| r.get(key).unwrap_or(&JsValue::Null))
                    .collect();
                match schema(&values, depth + 1) {
                    Some(child) => Column::Group((*key).to_owned(), child),
                    None => Column::Leaf((*key).to_owned()),
                }
            })
            .collect(),
    )
}

fn column_json(columns: &[Column]) -> JsValue {
    JsValue::Array(
        columns
            .iter()
            .map(|c| match c {
                Column::Leaf(k) => JsValue::String(k.clone()),
                Column::Group(k, child) => {
                    JsValue::Array(vec![JsValue::String(k.clone()), column_json(child)])
                }
            })
            .collect(),
    )
}

fn cells(row: &JsValue, columns: &[Column], out: &mut Vec<JsValue>) {
    for c in columns {
        match c {
            Column::Leaf(k) => out.push(row.get(k).cloned().unwrap_or(JsValue::Null)),
            Column::Group(k, child) => cells(row.get(k).unwrap_or(&JsValue::Null), child, out),
        }
    }
}

fn object(members: Vec<(&str, JsValue)>) -> JsValue {
    JsValue::Object(
        members
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

/// `nestedTable`: a `mana.table.v2` encoding when at least one column is itself a shared record.
fn nested_table(rows: &[JsValue], before: &str, after: &str) -> Option<String> {
    let refs: Vec<&JsValue> = rows.iter().collect();
    let columns = schema(&refs, 0)?;
    if !columns.iter().any(|c| matches!(c, Column::Group(..))) {
        return None;
    }
    let table_rows = rows
        .iter()
        .map(|r| {
            let mut out = Vec::new();
            cells(r, &columns, &mut out);
            JsValue::Array(out)
        })
        .collect();
    Some(stringify(
        &object(vec![
            ("format", JsValue::String("mana.table.v2".into())),
            ("columns", column_json(&columns)),
            ("rows", JsValue::Array(table_rows)),
            ("before", JsValue::String(before.into())),
            ("after", JsValue::String(after.into())),
        ]),
        "",
    ))
}

/// `arrayTables`: the flat table and, when some column nests, the nested table.
fn array_tables(rows: &[JsValue], before: &str, after: &str) -> Vec<String> {
    if rows.len() < 2 || !is_record(&rows[0]) {
        return Vec::new();
    }
    let keys = keys_of(&rows[0]);
    if keys.is_empty() || keys.len() > 128 {
        return Vec::new();
    }
    let mut values = Vec::with_capacity(rows.len());
    for row in rows {
        if !is_record(row) || keys_of(row) != keys {
            return Vec::new();
        }
        values.push(JsValue::Array(
            keys.iter()
                .map(|k| row.get(k).cloned().unwrap_or(JsValue::Null))
                .collect(),
        ));
    }
    let flat = stringify(
        &object(vec![
            ("format", JsValue::String("mana.table.v1".into())),
            (
                "keys",
                JsValue::Array(keys.iter().map(|k| JsValue::String((*k).into())).collect()),
            ),
            ("rows", JsValue::Array(values)),
            ("before", JsValue::String(before.into())),
            ("after", JsValue::String(after.into())),
        ]),
        "",
    );
    match nested_table(rows, before, after) {
        Some(nested) => vec![flat, nested],
        None => vec![flat],
    }
}

/// Keep candidates that restore `raw` exactly. A candidate that fails to decode aborts the whole
/// selection, as the exception does inside the TypeScript `try`.
fn verified(candidates: Vec<String>, raw: &str) -> Option<Vec<String>> {
    let mut kept = Vec::new();
    for c in candidates {
        if decode_table(&c).ok()? == raw {
            kept.push(c);
        }
    }
    Some(kept)
}

/// `/^[{\[](\r?\n)([ \t]{1,10})\S/` on the trimmed document.
fn detect_layout(trimmed: &str) -> Option<(&str, &str)> {
    let rest = trimmed.strip_prefix(['{', '['])?;
    let newline = if rest.starts_with("\r\n") {
        "\r\n"
    } else if rest.starts_with('\n') {
        "\n"
    } else {
        return None;
    };
    let rest = &rest[newline.len()..];
    let run = rest
        .bytes()
        .take_while(|b| *b == b' ' || *b == b'\t')
        .count();
    let next = rest[run..].chars().next()?;
    if !(1..=10).contains(&run) || is_js_space(next) {
        return None;
    }
    Some((newline, &rest[..run]))
}

/// `tableCandidates`: every key-sharing representation of `raw` that decodes back to it byte for
/// byte, `Some(vec![])` when none does, `None` when the text is not an eligible JSON document.
pub fn table_candidates(raw: &str) -> Option<Vec<String>> {
    let trimmed = js_trim(raw);
    if utf16_len(raw) > MAX_SIZE || !(trimmed.starts_with('[') || trimmed.starts_with('{')) {
        return None;
    }
    let doc = parse(trimmed).ok()?;
    let compact = stringify(&doc, "");
    let before = &raw[..raw.len() - trim_start(raw).len()];
    let after = &raw[trim_end(raw).len()..];
    if compact != trimmed {
        let (newline, indent) = detect_layout(trimmed)?;
        if json_layout(&compact, indent, newline, MAX_SIZE as i64).as_deref() != Some(trimmed) {
            return None;
        }
        let inner = table_candidates(&compact)?;
        let wrapped = inner
            .into_iter()
            .map(|table| {
                format!(
                    "{{\"format\":\"mana.table.v4\",\"indent\":{},\"newline\":{},\"table\":{},\"before\":{},\"after\":{}}}",
                    json_string(indent),
                    json_string(newline),
                    table,
                    json_string(before),
                    json_string(after)
                )
            })
            .collect();
        return verified(wrapped, raw);
    }
    let candidates = match &doc {
        JsValue::Array(rows) => array_tables(rows, before, after),
        JsValue::Object(members) => {
            // Keyed tables retain the outer record IDs. Factor the largest row set in an API envelope.
            let keyed = members.len() > 1 && members.iter().all(|(_, v)| is_record(v));
            let mut fields: Vec<(&str, usize)> = members
                .iter()
                .filter_map(|(k, v)| match v {
                    JsValue::Array(items) if items.len() >= 2 => Some((k.as_str(), items.len())),
                    _ => None,
                })
                .collect();
            fields.sort_by(|a, b| b.1.cmp(&a.1)); // stable, like Array.prototype.sort
            let field = fields.first().map(|f| f.0);
            if !keyed && field.is_none() {
                return None;
            }
            let (frame, rows): (JsValue, Vec<JsValue>) = if keyed {
                (
                    JsValue::Array(
                        members
                            .iter()
                            .map(|(k, _)| JsValue::String(k.clone()))
                            .collect(),
                    ),
                    members.iter().map(|(_, v)| v.clone()).collect(),
                )
            } else {
                let field = field.unwrap_or_default();
                let mut frame = doc.clone();
                let rows = match doc.get(field) {
                    Some(JsValue::Array(items)) => items.clone(),
                    _ => Vec::new(),
                };
                frame.set(field, JsValue::Null);
                (frame, rows)
            };
            let field_json = if keyed {
                "null".to_owned()
            } else {
                json_string(field.unwrap_or_default())
            };
            let frame_json = stringify(&frame, "");
            array_tables(&rows, "", "")
                .into_iter()
                .map(|table| {
                    format!(
                        "{{\"format\":\"mana.table.v3\",\"field\":{},\"frame\":{},\"table\":{},\"before\":{},\"after\":{}}}",
                        field_json,
                        frame_json,
                        table,
                        json_string(before),
                        json_string(after)
                    )
                })
                .collect()
        }
        _ => return None,
    };
    verified(candidates, raw)
}

/// `encodeTable`: the first verified candidate.
pub fn encode_table(raw: &str) -> Option<String> {
    table_candidates(raw)?.into_iter().next()
}

fn truthy(v: &JsValue) -> bool {
    match v {
        JsValue::Null => false,
        JsValue::Bool(b) => *b,
        JsValue::Number(n) => *n != 0.0 && !n.is_nan(),
        JsValue::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn str_of<'a>(v: Option<&'a JsValue>) -> Option<&'a str> {
    match v {
        Some(JsValue::String(s)) => Some(s),
        _ => None,
    }
}

/// The inner table of a v3/v4 wrapper: a record whose format is allowed and whose own
/// `before`/`after` are empty strings.
fn inner_table<'a>(d: &'a JsValue, allowed: &[&str]) -> Option<&'a JsValue> {
    let table = d.get("table")?;
    let format = str_of(table.get("format"))?;
    (is_record(table)
        && allowed.contains(&format)
        && str_of(table.get("before")) == Some("")
        && str_of(table.get("after")) == Some(""))
    .then_some(table)
}

/// `decodeNestedTable`.
fn decode_nested(
    columns: &JsValue,
    rows: &[JsValue],
    before: &str,
    after: &str,
) -> Result<String, String> {
    fn width(group: &JsValue, depth: usize, nodes: &mut usize) -> Result<usize, String> {
        let JsValue::Array(items) = group else {
            return Err("Invalid nested columns".into());
        };
        if depth > 8 || items.is_empty() || items.len() > 128 {
            return Err("Invalid nested columns".into());
        }
        let mut keys = std::collections::HashSet::new();
        let mut size = 0;
        for c in items {
            let key = match c {
                JsValue::Array(pair) => pair.first(),
                other => Some(other),
            };
            let Some(JsValue::String(key)) = key else {
                return Err("Invalid nested column".into());
            };
            *nodes += 1;
            if keys.contains(key.as_str()) || *nodes > 8192 {
                return Err("Invalid nested column".into());
            }
            keys.insert(key.as_str());
            if let JsValue::Array(pair) = c {
                if pair.len() != 2 {
                    return Err("Invalid nested column".into());
                }
                size += width(&pair[1], depth + 1, nodes)?;
            } else {
                size += 1;
            }
        }
        Ok(size)
    }
    fn build(group: &[JsValue], row: &[JsValue], i: &mut usize) -> JsValue {
        from_entries(group.iter().map(|c| match c {
            JsValue::String(k) => {
                let value = row.get(*i).cloned().unwrap_or(JsValue::Null);
                *i += 1;
                (k.clone(), value)
            }
            JsValue::Array(pair) => {
                let key = str_of(pair.first()).unwrap_or_default().to_owned();
                let child = match pair.get(1) {
                    Some(JsValue::Array(items)) => build(items, row, i),
                    _ => JsValue::Object(Vec::new()),
                };
                (key, child)
            }
            _ => (String::new(), JsValue::Null),
        }))
    }
    let mut nodes = 0;
    let fields = width(columns, 0, &mut nodes)?;
    let JsValue::Array(group) = columns else {
        return Err("Invalid nested columns".into());
    };
    let mut output: Vec<String> = Vec::new();
    let mut chars = utf16_len(before) + utf16_len(after) + 2;
    for row in rows {
        let JsValue::Array(cells) = row else {
            return Err("Invalid nested row".into());
        };
        if cells.len() != fields {
            return Err("Invalid nested row".into());
        }
        let mut i = 0;
        let text = stringify(&build(group, cells, &mut i), "");
        chars += utf16_len(&text) + usize::from(!output.is_empty());
        if chars > MAX_SIZE {
            return Err("Expanded table exceeds limit".into());
        }
        output.push(text);
    }
    Ok(format!("{before}[{}]{after}", output.join(",")))
}

/// `decodeTable`: restore the original text of an encoded table, or an error for any malformed,
/// inconsistent or oversized encoding.
pub fn decode_table(encoded: &str) -> Result<String, String> {
    if utf16_len(encoded) > MAX_SIZE * 2 {
        return Err("Encoded table exceeds limit".into());
    }
    let d = parse(encoded).map_err(|e| e.0)?;
    let invalid = || "Invalid Mana table".to_owned();
    if !truthy(&d) {
        return Err(invalid());
    }
    let (Some(before), Some(after)) = (whitespace(d.get("before")), whitespace(d.get("after")))
    else {
        return Err(invalid());
    };
    let format = str_of(d.get("format"));
    if format == Some("mana.table.v4") {
        let table = inner_table(&d, &["mana.table.v1", "mana.table.v2", "mana.table.v3"]);
        let (Some(table), Some(indent)) = (table, str_of(d.get("indent"))) else {
            return Err("Invalid layout table".into());
        };
        let compact = decode_table(&stringify(table, ""))?;
        let limit = MAX_SIZE as i64 - utf16_len(before) as i64 - utf16_len(after) as i64;
        let newline = str_of(d.get("newline")).unwrap_or("");
        let restored = json_layout(&compact, indent, newline, limit)
            .ok_or_else(|| "Invalid or oversized table layout".to_owned())?;
        return Ok(format!("{before}{restored}{after}"));
    }
    if format == Some("mana.table.v3") {
        let table =
            inner_table(&d, &["mana.table.v1", "mana.table.v2"]).ok_or("Invalid inner table")?;
        let rows = match parse(&decode_table(&stringify(table, ""))?) {
            Ok(JsValue::Array(rows)) => rows,
            _ => return Err("Invalid inner table".into()),
        };
        let doc = match d.get("field") {
            Some(JsValue::Null) => {
                let frame: Option<Vec<&str>> = match d.get("frame") {
                    Some(JsValue::Array(items)) => items
                        .iter()
                        .map(|k| match k {
                            JsValue::String(s) => Some(s.as_str()),
                            _ => None,
                        })
                        .collect(),
                    _ => None,
                };
                let unique = frame
                    .as_ref()
                    .map(|f| f.iter().collect::<std::collections::HashSet<_>>().len());
                match frame {
                    Some(frame) if frame.len() == rows.len() && unique == Some(rows.len()) => {
                        from_entries(frame.into_iter().map(str::to_owned).zip(rows))
                    }
                    _ => return Err("Invalid keyed table".into()),
                }
            }
            Some(JsValue::String(field)) => match d.get("frame") {
                Some(frame @ JsValue::Object(_)) if frame.get(field) == Some(&JsValue::Null) => {
                    let mut doc = frame.clone();
                    doc.set(field, JsValue::Array(rows));
                    doc
                }
                _ => return Err("Invalid table envelope".into()),
            },
            _ => return Err("Invalid table envelope".into()),
        };
        let result = format!("{before}{}{after}", stringify(&doc, ""));
        if utf16_len(&result) > MAX_SIZE {
            return Err("Expanded table exceeds limit".into());
        }
        return Ok(result);
    }
    let Some(JsValue::Array(rows)) = d.get("rows") else {
        return Err(invalid());
    };
    if format == Some("mana.table.v2") {
        return decode_nested(
            d.get("columns").unwrap_or(&JsValue::Null),
            rows,
            before,
            after,
        );
    }
    let keys: Option<Vec<&str>> = match d.get("keys") {
        Some(JsValue::Array(items)) if items.len() <= 128 => items
            .iter()
            .map(|k| match k {
                JsValue::String(s) => Some(s.as_str()),
                _ => None,
            })
            .collect(),
        _ => None,
    };
    let keys = match keys {
        Some(keys)
            if format == Some("mana.table.v1")
                && keys.iter().collect::<std::collections::HashSet<_>>().len() == keys.len() =>
        {
            keys
        }
        _ => return Err(invalid()),
    };
    let mut length = utf16_len(before) + utf16_len(after) + 2;
    let mut out: Vec<String> = Vec::with_capacity(rows.len());
    for row in rows {
        let JsValue::Array(cells) = row else {
            return Err("Invalid table row".into());
        };
        if cells.len() != keys.len() {
            return Err("Invalid table row".into());
        }
        let item = stringify(
            &from_entries(
                keys.iter()
                    .map(|k| (*k).to_owned())
                    .zip(cells.iter().cloned()),
            ),
            "",
        );
        length += utf16_len(&item) + usize::from(!out.is_empty());
        if length > MAX_SIZE {
            return Err("Expanded table exceeds limit".into());
        }
        out.push(item);
    }
    Ok(format!("{before}[{}]{after}", out.join(",")))
}

/// `mana internal codec`: one JSON request per stdin line, one JSON answer per line.
/// - `{"op":"candidates","raw":"…"}` → `{"candidates":["…",…]}` or `{"candidates":null}`;
/// - `{"op":"decode","encoded":"…"}` → `{"ok":"…"}` or `{"error":"…"}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let answer = match js_json::parse(&line) {
            Ok(req) => match (
                str_of(req.get("op")),
                str_of(req.get("raw")),
                str_of(req.get("encoded")),
            ) {
                (Some("candidates"), Some(raw), _) => object(vec![(
                    "candidates",
                    match table_candidates(raw) {
                        Some(list) => {
                            JsValue::Array(list.into_iter().map(JsValue::String).collect())
                        }
                        None => JsValue::Null,
                    },
                )]),
                (Some("decode"), _, Some(encoded)) => match decode_table(encoded) {
                    Ok(text) => object(vec![("ok", JsValue::String(text))]),
                    Err(e) => object(vec![("error", JsValue::String(e))]),
                },
                _ => object(vec![("error", JsValue::String("unknown request".into()))]),
            },
            Err(e) => object(vec![("error", JsValue::String(e.0))]),
        };
        out.write_all(stringify(&answer, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

/// `readLocalText(file, maxBytes)` (`src/core/tools/read-local.ts`): a regular file within the
/// limit, decoded as UTF-8 with replacement. `None` when TypeScript would throw.
pub fn read_local_text(file: &str, max_bytes: u64) -> Option<String> {
    read_local_checked(file, max_bytes).ok()
}

/// [`read_local_text`] with the message TypeScript throws when it is known: `Err(Some(message))`
/// is reproducible natively, `Err(None)` must be delegated.
pub fn read_local_checked(file: &str, max_bytes: u64) -> Result<String, Option<String>> {
    use std::io::Read;
    let info = std::fs::metadata(file).map_err(|e| node_fs_error(&e, "stat", file))?;
    if !info.is_file() || info.len() > max_bytes {
        return Err(Some(
            "Input must be a regular file within the size limit".to_owned(),
        ));
    }
    let mut bytes = Vec::new();
    let input = std::fs::File::open(file).map_err(|e| node_fs_error(&e, "open", file))?;
    input
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| node_io_error(&e, "read", None))?;
    if bytes.len() as u64 > max_bytes {
        return Err(Some("Input exceeds the size limit".to_owned()));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Node's message for a failed `fs.<syscall>(path)` when its errno has a fixed wording.
pub fn node_fs_error(error: &std::io::Error, syscall: &str, path: &str) -> Option<String> {
    node_io_error(error, syscall, Some(path))
}

/// The `read` syscall on an open handle does not carry a path in Node's error. Map only
/// known errno values; in particular, EPERM and EACCES are not interchangeable.
fn node_io_error(error: &std::io::Error, syscall: &str, path: Option<&str>) -> Option<String> {
    #[cfg(unix)]
    let (code, text) = {
        use nix::libc;
        match error.raw_os_error()? {
            libc::ENOENT => ("ENOENT", "no such file or directory"),
            libc::ENOTDIR => ("ENOTDIR", "not a directory"),
            libc::EACCES => ("EACCES", "permission denied"),
            libc::EPERM => ("EPERM", "operation not permitted"),
            libc::ENAMETOOLONG => ("ENAMETOOLONG", "name too long"),
            libc::ELOOP => ("ELOOP", "too many symbolic links encountered"),
            libc::EISDIR => ("EISDIR", "illegal operation on a directory"),
            libc::EMFILE => ("EMFILE", "too many open files"),
            libc::ENFILE => ("ENFILE", "file table overflow"),
            libc::EIO => ("EIO", "i/o error"),
            libc::ENOMEM => ("ENOMEM", "not enough memory"),
            libc::EBADF => ("EBADF", "bad file descriptor"),
            _ => return None,
        }
    };
    #[cfg(not(unix))]
    let (code, text) = match error.kind() {
        std::io::ErrorKind::NotFound => ("ENOENT", "no such file or directory"),
        std::io::ErrorKind::NotADirectory => ("ENOTDIR", "not a directory"),
        _ => return None,
    };
    Some(match path {
        Some(path) => format!("{code}: {text}, {syscall} '{path}'"),
        None => format!("{code}: {text}, {syscall}"),
    })
}

/// `mana codec decode <file>`: the original JSON text of a `mana.table.v1` encoding, written
/// without a trailing newline. `None` delegates (unreadable file, invalid table).
pub fn decode_cli(file: &str) -> Option<i32> {
    use std::io::Write;
    let text = match read_local_checked(file, 4 * 1024 * 1024) {
        Ok(text) => text,
        Err(Some(message)) => return Some(crate::error_exit(&message)),
        Err(None) => return None,
    };
    let decoded = match decode_table(&text) {
        Ok(decoded) => decoded,
        // The `throw Error(...)` texts of `decodeTable`; JSON syntax errors keep Node's wording.
        Err(message)
            if message.starts_with("Invalid ")
                || message.ends_with("exceeds limit")
                || message == "Invalid or oversized table layout" =>
        {
            return Some(crate::error_exit(&message));
        }
        // `JSON.parse(encoded)` threw: V8's message, when it can be printed.
        Err(_) => match crate::v8_json::printable_parse_error(&text) {
            Some(message) => {
                eprintln!("SyntaxError: {message}");
                return Some(1);
            }
            None => return None,
        },
    };
    let mut out = std::io::stdout().lock();
    Some(
        match out.write_all(decoded.as_bytes()).and_then(|()| out.flush()) {
            Ok(()) => 0,
            Err(_) => 1,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_and_layout_round_trip() {
        let raw = " [{\"a\":1,\"b\":\"x\"},{\"a\":2.5,\"b\":null}]\n";
        let c = table_candidates(raw).unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(decode_table(&c[0]).unwrap(), raw);
        let pretty = "[\n  {\n    \"a\": 1,\n    \"n\": {\n      \"x\": true\n    }\n  },\n  {\n    \"a\": 2,\n    \"n\": {\n      \"x\": false\n    }\n  }\n]";
        let c = table_candidates(pretty).unwrap();
        assert_eq!(c.len(), 2);
        assert!(c.iter().all(|t| decode_table(t).unwrap() == pretty));
    }

    #[test]
    fn envelope_and_errors() {
        let raw = "{\"total\":2,\"items\":[{\"id\":1},{\"id\":2}],\"next\":null}";
        let c = table_candidates(raw).unwrap();
        assert_eq!(decode_table(&c[0]).unwrap(), raw);
        assert!(table_candidates("[1,2]").unwrap().is_empty());
        assert!(table_candidates("{\"a\":1}").is_none());
        assert!(decode_table("{\"format\":\"mana.table.v1\",\"keys\":[\"a\",\"a\"],\"rows\":[],\"before\":\"\",\"after\":\"\"}").is_err());
    }
}
