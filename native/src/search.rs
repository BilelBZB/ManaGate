//! Evidence search over the per-result FTS5 index, native twin of `searchEvidence`
//! (`src/core/retrieval/search.ts`), `searchPassages` (`passages.ts`), `hybridAnchors` and
//! `wordParts` (`hybrid.ts`), `suggestTerms` (`spelling.ts`), `verifyRaw` (`verified-raw.ts`) and
//! `findEvidence` (`find.ts`) (R6 L5).
//!
//! The index is the same file TypeScript builds with `node:sqlite` (`search.sqlite` next to the
//! evidence, table `lines`, optional `symbols_v1`), built under the same `.fts.lock`, with the same
//! SQLite release (3.54.1, bundled by `libsqlite3-sys`), so either engine can read what the other
//! wrote. Numbers are bound as REAL like `node:sqlite`. Lines are cut as `readline` does and split
//! into 4096 UTF-16 unit parts without separating a surrogate pair.
//! Contract: `benchmarks/native/search-parity.mjs`.

use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, JsValue};
use crate::retrieval::{Selection, Store};
use regex::Regex;
use rusqlite::{params, types::Value, Connection};
use std::path::Path;
use std::sync::OnceLock;

/// Search failure. `Expired` is what `findEvidence` counts as an expired copy (`ENOENT`,
/// unknown or expired result ID); anything else is thrown by TypeScript.
#[derive(Debug)]
pub enum SearchError {
    /// Missing evidence or unknown ID.
    Expired(String),
    /// Any other failure.
    Fatal(String),
}

type Res<T> = Result<T, SearchError>;

fn fatal<E: std::fmt::Display>(e: E) -> SearchError {
    SearchError::Fatal(e.to_string())
}

fn io_err(e: std::io::Error) -> SearchError {
    if e.kind() == std::io::ErrorKind::NotFound {
        SearchError::Expired(format!("ENOENT: {e}"))
    } else {
        SearchError::Fatal(e.to_string())
    }
}

fn from_store(e: String) -> SearchError {
    if e.starts_with("Unknown or expired result ID") {
        SearchError::Expired(e)
    } else {
        SearchError::Fatal(e)
    }
}

/// Search mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// One row per matching line part.
    Line,
    /// Passages around ranked matches.
    Passage,
    /// Passages for narrative questions, lines otherwise.
    Auto,
    /// Passages with sparse identifier postings fused in.
    Hybrid,
}

fn re(cell: &'static OnceLock<Regex>, source: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(source).expect("static pattern"))
}

/// `query.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 12)`.
pub fn query_words(query: &str) -> Vec<String> {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(&CELL, r"[\p{L}\p{N}_]+")
        .find_iter(query)
        .take(12)
        .map(|m| m.as_str().to_owned())
        .collect()
}

/// One row of an FTS query.
#[derive(Debug, Clone)]
struct Row {
    rowid: i64,
    stream: JsValue,
    line: JsValue,
    part: JsValue,
    excerpt: JsValue,
    rank: JsValue,
    all_terms: JsValue,
}

fn js(v: Value) -> JsValue {
    match v {
        Value::Null => JsValue::Null,
        Value::Integer(i) => JsValue::Number(i as f64),
        Value::Real(r) => JsValue::Number(r),
        Value::Text(t) => JsValue::String(t),
        Value::Blob(_) => JsValue::Null,
    }
}

fn number(v: &JsValue) -> f64 {
    match v {
        JsValue::Number(n) => *n,
        JsValue::String(s) => crate::delivery::js_number(s),
        JsValue::Null => 0.0,
        _ => f64::NAN,
    }
}

fn js_string(v: &JsValue) -> String {
    match v {
        JsValue::String(s) => s.clone(),
        JsValue::Number(n) => js_json::number_to_string(*n),
        JsValue::Null => "null".into(),
        other => js_json::stringify(other, ""),
    }
}

/// Rows of a query whose columns are `rowid?, stream, line, part, excerpt, rank, allTerms`.
fn query_rows(
    db: &Connection,
    sql: &str,
    args: &[&dyn rusqlite::ToSql],
    with_rowid: bool,
) -> Res<Vec<Row>> {
    let mut stmt = db.prepare_cached(sql).map_err(fatal)?;
    let rows = stmt
        .query_map(args, |r| {
            let o = usize::from(with_rowid);
            Ok(Row {
                rowid: if with_rowid { r.get(0)? } else { 0 },
                stream: js(r.get(o)?),
                line: js(r.get(o + 1)?),
                part: js(r.get(o + 2)?),
                excerpt: js(r.get(o + 3)?),
                rank: js(r.get(o + 4)?),
                all_terms: js(r.get(o + 5)?),
            })
        })
        .map_err(fatal)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(fatal)?;
    Ok(rows)
}

/// `readline` lines (`\r\n`, `\n`, lone `\r`) of the decoded stream.
fn readline_lines(text: &str) -> Vec<String> {
    if text.is_empty() {
        return vec![];
    }
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = normalized.split('\n').map(str::to_owned).collect();
    if normalized.ends_with('\n') {
        lines.pop();
    }
    lines
}

/// Build the `lines` table when it is absent.
fn ensure_index(db: &Connection, stdout: &Path, stderr: &Path) -> Res<()> {
    let exists: Option<String> = db
        .query_row(
            "SELECT name FROM sqlite_master WHERE name='lines'",
            [],
            |r| r.get(0),
        )
        .ok();
    if exists.is_some() {
        return Ok(());
    }
    db.execute_batch("BEGIN IMMEDIATE").map_err(fatal)?;
    let built = (|| -> Res<()> {
        db.execute_batch(
            "CREATE VIRTUAL TABLE lines USING fts5(body,stream UNINDEXED,line UNINDEXED,part UNINDEXED)",
        )
        .map_err(fatal)?;
        let mut insert = db
            .prepare("INSERT INTO lines VALUES(?,?,?,?)")
            .map_err(fatal)?;
        for (stream, file) in [("stdout", stdout), ("stderr", stderr)] {
            let bytes = std::fs::read(file).map_err(io_err)?;
            let text = String::from_utf8_lossy(&bytes);
            for (n, line) in readline_lines(&text).iter().enumerate() {
                let units: Vec<u16> = line.encode_utf16().collect();
                let mut offset = 0;
                while offset < units.len() {
                    let mut end = (offset + 4096).min(units.len());
                    if end < units.len() && (0xD800..=0xDBFF).contains(&units[end - 1]) {
                        end -= 1;
                    }
                    let body = String::from_utf16_lossy(&units[offset..end]);
                    insert
                        .execute(params![body, stream, (n + 1) as f64, offset as f64])
                        .map_err(fatal)?;
                    offset = end;
                }
            }
        }
        db.execute_batch("COMMIT").map_err(fatal)
    })();
    if built.is_err() {
        // TypeScript leaves the transaction open and closes the database, which rolls it back.
        let _ = db.execute_batch("ROLLBACK");
    }
    built
}

const STOP_WORDS: &str = "a an the and or of to in on at by is be it as do i for are but not you all can how its who did with this that from have which where what does when les des une pour dans avec";

/// `wordParts(text)`.
pub fn word_parts(text: &str) -> Vec<String> {
    static A: OnceLock<Regex> = OnceLock::new();
    static B: OnceLock<Regex> = OnceLock::new();
    static W: OnceLock<Regex> = OnceLock::new();
    let first = re(&A, r"(\p{Lu})(\p{Lu}\p{Ll})").replace_all(text, "$1 $2");
    let second = re(&B, r"(\p{Ll}|[0-9])(\p{Lu})").replace_all(&first, "$1 $2");
    let lower = second.to_lowercase();
    re(&W, r"[\p{L}0-9]+")
        .find_iter(&lower)
        .map(|m| m.as_str().to_owned())
        .collect()
}

fn glossary(word: &str) -> Option<&'static str> {
    Some(match word {
        "erreur" => "error",
        "échec" => "failure",
        "colonne" => "column",
        "requête" => "query",
        "commande" => "command",
        "fichier" => "file",
        "chemin" => "path",
        "révision" => "revision",
        "délai" => "timeout",
        "rappel" => "recall",
        "verrou" => "lock",
        "mémoire" => "memory",
        _ => return None,
    })
}

fn quote(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

/// `indexSymbols(db)`: sparse postings for compound identifiers.
fn index_symbols(db: &Connection) -> Res<()> {
    let exists = db
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE name='symbols_v1'",
            [],
            |_| Ok(()),
        )
        .is_ok();
    if exists {
        return Ok(());
    }
    static TOKENS: OnceLock<Regex> = OnceLock::new();
    db.execute_batch("BEGIN IMMEDIATE").map_err(fatal)?;
    let built = (|| -> Res<()> {
        db.execute_batch("CREATE VIRTUAL TABLE symbols_v1 USING fts5(parts,content='')")
            .map_err(fatal)?;
        let rows: Vec<(i64, String)> = {
            let mut stmt = db.prepare("SELECT rowid,body FROM lines").map_err(fatal)?;
            let collected = stmt
                .query_map([], |r| Ok((r.get(0)?, js_string(&js(r.get(1)?)))))
                .map_err(fatal)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(fatal)?;
            collected
        };
        let mut add = db
            .prepare("INSERT INTO symbols_v1(rowid,parts) VALUES(?,?)")
            .map_err(fatal)?;
        for (rowid, body) in rows {
            let mut parts: Vec<String> = Vec::new();
            for token in re(&TOKENS, r"[\p{L}0-9_]+").find_iter(&body) {
                let sub = word_parts(token.as_str());
                if sub.len() > 1 {
                    for w in sub {
                        if !parts.contains(&w) {
                            parts.push(w);
                        }
                    }
                }
            }
            if !parts.is_empty() {
                add.execute(params![rowid as f64, parts.join(" ")])
                    .map_err(fatal)?;
            }
        }
        db.execute_batch("COMMIT").map_err(fatal)
    })();
    if built.is_err() {
        let _ = db.execute_batch("ROLLBACK");
    }
    built
}

/// `hybridAnchors(db, words, original, limit)`: reciprocal rank fusion of literal lines,
/// identifier parts and glossary translations.
fn hybrid_anchors(
    db: &Connection,
    words: &[String],
    original: Vec<Row>,
    limit: i64,
) -> Res<Vec<Row>> {
    index_symbols(db)?;
    let mut expanded: Vec<String> = Vec::new();
    for w in words {
        let mut add = word_parts(w);
        if let Some(g) = glossary(&w.to_lowercase()) {
            add.push(g.to_owned());
        }
        for x in add {
            if !expanded.contains(&x) {
                expanded.push(x);
            }
        }
    }
    expanded.truncate(20);
    if expanded.is_empty() {
        return Ok(original);
    }
    let quoted: Vec<String> = expanded.iter().map(|s| quote(s)).collect();
    let expr = quoted.join(" OR ");
    let exact = quoted.join(" AND ");
    let mut lanes = vec![
        original,
        query_rows(
            db,
            "SELECT l.rowid,l.stream,l.line,l.part,substr(l.body,1,400) excerpt,bm25(symbols_v1) rank,(l.rowid IN (SELECT rowid FROM symbols_v1 WHERE symbols_v1 MATCH ?)) allTerms FROM symbols_v1 JOIN lines l ON l.rowid=symbols_v1.rowid WHERE symbols_v1 MATCH ? ORDER BY allTerms DESC,rank,l.rowid LIMIT ?",
            &[&exact, &expr, &limit],
            true,
        )?,
    ];
    if words.iter().any(|w| glossary(&w.to_lowercase()).is_some()) {
        lanes.push(query_rows(
            db,
            "SELECT rowid,stream,line,part,snippet(lines,0,'','','...',24) excerpt,bm25(lines) rank,0 allTerms FROM lines WHERE lines MATCH ? ORDER BY rank,rowid LIMIT ?",
            &[&expr, &limit],
            true,
        )?);
    }
    let mut merged: Vec<(i64, Row, f64)> = Vec::new();
    for (lane, rows) in lanes.into_iter().enumerate() {
        for (i, row) in rows.into_iter().enumerate() {
            let weight = if lane == 0 {
                1.0
            } else if lane == 1 && row.all_terms == JsValue::Number(1.0) {
                1.05
            } else {
                0.65
            };
            let add = weight / (12 + i) as f64;
            match merged.iter_mut().find(|(id, _, _)| *id == row.rowid) {
                Some(m) => m.2 += add,
                None => merged.push((row.rowid, row, add)),
            }
        }
    }
    merged.sort_by(|a, b| {
        b.2.partial_cmp(&a.2)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.0.cmp(&b.0))
    });
    Ok(merged.into_iter().map(|(_, r, _)| r).collect())
}

/// Bounded edit distance with adjacent transpositions (`spelling.ts`), on UTF-16 units.
fn distance(a: &[u16], b: &[u16], max: usize) -> usize {
    if a.len().abs_diff(b.len()) > max {
        return max + 1;
    }
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    let mut older = previous.clone();
    for i in 1..=a.len() {
        let mut current = vec![i];
        let mut best = i;
        for j in 1..=b.len() {
            let mut d = (previous[j] + 1)
                .min(current[j - 1] + 1)
                .min(previous[j - 1] + usize::from(a[i - 1] != b[j - 1]));
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(older[j - 2] + 1);
            }
            current.push(d);
            best = best.min(d);
        }
        if best > max {
            return max + 1;
        }
        older = previous;
        previous = current;
    }
    previous[b.len()]
}

/// `suggestTerms(db, words)`: `(words, substitutions)` or `None`.
fn suggest_terms(
    db: &Connection,
    words: &[String],
) -> Res<Option<(Vec<String>, Vec<(String, String)>)>> {
    let possible: Vec<&String> = words
        .iter()
        .filter(|w| (5..=48).contains(&w.len()) && w.bytes().all(|b| b.is_ascii_lowercase()))
        .collect();
    if possible.is_empty() {
        return Ok(None);
    }
    db.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS temp.mana_vocab USING fts5vocab(main,lines,'row')",
    )
    .map_err(fatal)?;
    let mut changes: Vec<(String, String)> = Vec::new();
    let mut done: Vec<&String> = Vec::new();
    for word in possible {
        if done.contains(&word) {
            continue;
        }
        done.push(word);
        let upper = format!("{word}\u{ffff}");
        let present = db
            .prepare_cached("SELECT term FROM mana_vocab WHERE term>=? AND term<? LIMIT 1")
            .map_err(fatal)?
            .query_row(params![word, upper], |_| Ok(()))
            .is_ok();
        if present {
            continue;
        }
        let prefix: String = word.chars().take(1).collect();
        let candidates: Vec<(JsValue, JsValue)> = {
            let mut stmt = db
                .prepare_cached(
                    "SELECT term,doc FROM mana_vocab WHERE term>=? AND term<? LIMIT 513",
                )
                .map_err(fatal)?;
            let collected = stmt
                .query_map(params![prefix, format!("{prefix}\u{ffff}")], |r| {
                    Ok((js(r.get(0)?), js(r.get(1)?)))
                })
                .map_err(fatal)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(fatal)?;
            collected
        };
        if candidates.len() > 512 {
            continue;
        }
        let max = if word.len() >= 8 { 2 } else { 1 };
        let target: Vec<u16> = word.encode_utf16().collect();
        let (mut winner, mut score, mut frequency): (Option<String>, usize, f64) =
            (None, max + 1, 0.0);
        for (term, doc) in candidates {
            let term = js_string(&term);
            if term.is_empty() || !term.bytes().all(|b| b.is_ascii_lowercase()) {
                continue;
            }
            let units: Vec<u16> = term.encode_utf16().collect();
            let d = distance(&target, &units, max);
            let doc = number(&doc);
            if d <= max && (d < score || (d == score && doc > frequency)) {
                winner = Some(term);
                score = d;
                frequency = doc;
            }
        }
        if let Some(w) = winner {
            changes.push((word.clone(), w));
        }
        if changes.len() == 2 {
            break;
        }
    }
    if changes.is_empty() {
        return Ok(None);
    }
    let mapped = words
        .iter()
        .map(|w| {
            changes
                .iter()
                .find(|(k, _)| k == w)
                .map_or_else(|| w.clone(), |(_, v)| v.clone())
        })
        .collect();
    Ok(Some((mapped, changes)))
}

/// `searchPassages(db, words, limit, hybrid)`.
fn search_passages(
    db: &Connection,
    words: &[String],
    limit: usize,
    hybrid: bool,
) -> Res<Vec<JsValue>> {
    let mut unique: Vec<String> = Vec::new();
    for w in words {
        let l = w.to_lowercase();
        if !unique.contains(&l) {
            unique.push(l);
        }
    }
    let stop: Vec<&str> = STOP_WORDS.split(' ').collect();
    let meaningful: Vec<String> = unique
        .iter()
        .filter(|w| !stop.contains(&w.as_str()))
        .cloned()
        .collect();
    let wanted = if meaningful.is_empty() {
        unique
    } else {
        meaningful
    };
    let cap = 100.min(limit * 3) as i64;
    let search = |words: &[String]| -> Res<Vec<Row>> {
        let terms: Vec<String> = words
            .iter()
            .map(|w| {
                let literal = quote(w);
                if w.bytes().any(|b| b.is_ascii_digit() || b == b'_') {
                    literal
                } else {
                    literal + "*"
                }
            })
            .collect();
        query_rows(
            db,
            "SELECT rowid,stream,line,part,snippet(lines,0,'','','...',24) AS excerpt,bm25(lines) AS rank, (rowid IN (SELECT rowid FROM lines WHERE lines MATCH ?)) AS allTerms FROM lines WHERE lines MATCH ? ORDER BY allTerms DESC,rank,rowid LIMIT ?",
            &[&terms.join(" AND "), &terms.join(" OR "), &cap],
            true,
        )
    };
    let literal = search(&wanted)?;
    let original = if hybrid {
        hybrid_anchors(db, words, literal, cap)?
    } else {
        literal
    };
    let one = JsValue::Number(1.0);
    let suggestions = if original.iter().any(|r| r.all_terms == one) {
        None
    } else {
        suggest_terms(db, &wanted)?
    };
    let corrected: Vec<Row> = match &suggestions {
        Some((words, _)) => search(words)?
            .into_iter()
            .filter(|r| r.all_terms == one)
            .collect(),
        None => vec![],
    };
    let corrected_ids: Vec<i64> = corrected.iter().map(|r| r.rowid).collect();
    let mut anchors = corrected;
    anchors.extend(
        original
            .into_iter()
            .filter(|r| !corrected_ids.contains(&r.rowid)),
    );
    let mut hits = Vec::new();
    let mut displayed: Vec<i64> = Vec::new();
    for m in anchors {
        let id = m.rowid;
        if displayed.contains(&id) {
            continue;
        }
        let line = number(&m.line);
        let part = number(&m.part);
        let stream = js_string(&m.stream);
        let mut excerpt = js_string(&m.excerpt);
        let (mut from, mut to) = (line, line);
        if part == 0.0 {
            let mut stmt = db
                .prepare_cached("SELECT rowid,body,line,part,stream FROM lines WHERE rowid BETWEEN ? AND ? ORDER BY rowid")
                .map_err(fatal)?;
            let neighbors: Vec<(i64, String, f64, JsValue, JsValue)> = stmt
                .query_map(params![(id - 3).max(1) as f64, (id + 3) as f64], |r| {
                    Ok((
                        r.get(0)?,
                        js_string(&js(r.get(1)?)),
                        number(&js(r.get(2)?)),
                        js(r.get(3)?),
                        js(r.get(4)?),
                    ))
                })
                .map_err(fatal)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(fatal)?
                .into_iter()
                .filter(|row| {
                    row.4 == JsValue::String(stream.clone()) && (row.2 - line).abs() <= 2.0
                })
                .collect();
            let center = neighbors.iter().position(|row| row.0 == id);
            let usable = |i: isize| {
                i >= 0
                    && (i as usize) < neighbors.len()
                    && neighbors[i as usize].3 == JsValue::Number(0.0)
                    && neighbors[i as usize].1.len() <= 400
            };
            if let Some(center) = center.filter(|c| usable(*c as isize)) {
                let (mut start, mut end) = (center, center);
                let mut bytes = neighbors[center].1.len() as f64;
                for step in [1isize, -1] {
                    let mut i = center as isize + step;
                    while usable(i) {
                        let row = &neighbors[i as usize];
                        if displayed.contains(&row.0) {
                            break;
                        }
                        let gap = (row.2 - neighbors[(i - step) as usize].2).abs();
                        let cost = row.1.len() as f64 + gap;
                        if !(1.0..=2.0).contains(&gap) || bytes + cost > 720.0 {
                            break;
                        }
                        bytes += cost;
                        start = start.min(i as usize);
                        end = end.max(i as usize);
                        i += step;
                    }
                }
                let rows = &neighbors[start..=end];
                from = rows[0].2;
                to = rows[rows.len() - 1].2;
                excerpt = rows
                    .iter()
                    .enumerate()
                    .map(|(i, row)| {
                        let gap = if i == 0 { 0.0 } else { row.2 - rows[i - 1].2 };
                        "\n".repeat(gap.max(0.0) as usize) + &row.1
                    })
                    .collect();
                for row in rows {
                    displayed.push(row.0);
                }
            }
        }
        displayed.push(id);
        let via = corrected_ids.contains(&id);
        let mut hit = vec![
            ("stream".to_owned(), JsValue::String(stream)),
            ("line".to_owned(), JsValue::Number(line)),
            ("part".to_owned(), JsValue::Number(part)),
            ("from".to_owned(), JsValue::Number(from)),
            ("to".to_owned(), JsValue::Number(to)),
            ("excerpt".to_owned(), JsValue::String(excerpt)),
            (
                "allTerms".to_owned(),
                JsValue::Number(if via { 0.0 } else { number(&m.all_terms) }),
            ),
            ("rank".to_owned(), JsValue::Number(number(&m.rank))),
        ];
        if via {
            let subs = suggestions
                .as_ref()
                .map(|s| s.1.clone())
                .unwrap_or_default();
            hit.push((
                "matchedVia".to_owned(),
                js_json::from_entries(subs.into_iter().map(|(k, v)| (k, JsValue::String(v)))),
            ));
        }
        hits.push(JsValue::Object(hit));
        if hits.len() == limit {
            break;
        }
    }
    Ok(hits)
}

/// `/^(?:how|what|…|où)(?=\s|[?!]|$)/iu` on the trimmed query.
fn narrative(query: &str) -> bool {
    static CELL: OnceLock<Regex> = OnceLock::new();
    re(
        &CELL,
        "(?i)^(?:how|what|why|where|which|when|comment|pourquoi|quel(?:le)?s?|où)(?:[\t\n\u{b}\u{c}\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}?!]|$)",
    )
    .is_match(js_json::js_trim(query))
}

/// `verifyRaw(store, session, id)`.
fn verify_raw(store: &Store, id: &str) -> Res<()> {
    let reduced = store.read_reduced(id).map_err(SearchError::Fatal)?;
    let expected = reduced
        .as_ref()
        .and_then(|r| r.get("delivery"))
        .and_then(|d| d.get("rawSha256"));
    let expected = match expected {
        None | Some(JsValue::Null) | Some(JsValue::Bool(false)) => return Ok(()),
        Some(JsValue::String(s)) if s.is_empty() => return Ok(()),
        Some(JsValue::Number(n)) if *n == 0.0 || n.is_nan() => return Ok(()),
        Some(v) => v.clone(),
    };
    let paths = store.paths(id);
    let hash = crate::raw_delta::evidence_hash(Path::new(&paths.stdout), Path::new(&paths.stderr))
        .map_err(io_err)?;
    if JsValue::String(hash) != expected {
        return Err(SearchError::Fatal(format!(
            "RAW integrity mismatch for {id}"
        )));
    }
    Ok(())
}

/// `searchEvidence(store, session, ref, query, limit, source, mode)`.
pub fn search_evidence(
    store: &Store,
    reference: &str,
    query: &str,
    limit: usize,
    source: &str,
    mode: Mode,
) -> Res<JsValue> {
    let words = query_words(query);
    if words.is_empty() || !(1..=50).contains(&limit) {
        return Err(SearchError::Fatal(
            "Expected search terms and a limit of 1..50".into(),
        ));
    }
    let id = store.resolve(reference).map_err(from_store)?;
    verify_raw(store, &id)?;
    let paths = store.paths(&id);
    let directory = Path::new(&paths.directory);
    let mut outcome: Option<Res<Vec<JsValue>>> = None;
    let locked = with_file_lock(&directory.join(".fts.lock"), LockOptions::default(), || {
        outcome = Some((|| {
            let db = Connection::open(directory.join("search.sqlite")).map_err(fatal)?;
            ensure_index(&db, Path::new(&paths.stdout), Path::new(&paths.stderr))?;
            let passages = mode == Mode::Hybrid
                || mode == Mode::Passage
                || (mode == Mode::Auto && narrative(query));
            if passages {
                let n = if mode == Mode::Auto {
                    limit.min(3)
                } else {
                    limit
                };
                return search_passages(&db, &words, n, mode == Mode::Hybrid);
            }
            // Line mode ignores stop words and one-letter words when a meaningful term remains
            // (Rust-only improvement of 11 December 2026: an English "a" folded to the French
            // "à" used to outrank every real term). `allTerms` means all meaningful terms.
            let stop: Vec<&str> = STOP_WORDS.split(' ').collect();
            let meaningful: Vec<&String> = words
                .iter()
                .filter(|w| {
                    // A capital single letter (a drive "C", a grade "A") is kept.
                    let l = w.to_lowercase();
                    let single = l.chars().count() == 1;
                    !(single && *w == &l || !single && stop.contains(&l.as_str()))
                })
                .collect();
            let terms: Vec<&String> = if meaningful.is_empty() {
                words.iter().collect()
            } else {
                meaningful
            };
            let and = terms
                .iter()
                .map(|w| format!("\"{w}\""))
                .collect::<Vec<_>>()
                .join(" AND ");
            let or = terms
                .iter()
                .map(|w| format!("\"{w}\""))
                .collect::<Vec<_>>()
                .join(" OR ");
            let rows = query_rows(
                &db,
                "SELECT stream,line,part,snippet(lines,0,'[',']','...',24) AS excerpt,bm25(lines) AS rank, (rowid IN (SELECT rowid FROM lines WHERE lines MATCH ?)) AS allTerms FROM lines WHERE lines MATCH ? ORDER BY allTerms DESC,rank,rowid LIMIT ?",
                &[&and, &or, &(limit as i64)],
                false,
            )?;
            Ok(rows
                .into_iter()
                .map(|r| {
                    JsValue::Object(vec![
                        ("stream".into(), r.stream),
                        ("line".into(), r.line),
                        ("part".into(), r.part),
                        ("excerpt".into(), r.excerpt),
                        ("rank".into(), r.rank),
                        ("allTerms".into(), r.all_terms),
                    ])
                })
                .collect())
        })());
        Ok(())
    });
    locked.map_err(fatal)?;
    let hits = outcome.unwrap_or_else(|| Err(SearchError::Fatal("lock".into())))?;
    let found = !hits.is_empty();
    let output = JsValue::Object(vec![
        ("result".into(), JsValue::String(id.clone())),
        ("hits".into(), JsValue::Array(hits)),
    ]);
    if source != "internal" {
        let candidates = if found { vec![id.clone()] } else { vec![] };
        store
            .record(
                Some(&id),
                "search",
                source,
                Some(&js_json::stringify(&output, "")),
                Some(&Selection::Search(candidates)),
            )
            .map_err(SearchError::Fatal)?;
    }
    Ok(output)
}

/// `findEvidence(store, session, query, source)`: lexical rank and recency across this session's
/// recent evidence.
pub fn find_evidence(store: &Store, query: &str, source: &str) -> Res<JsValue> {
    if js_json::js_trim(query).is_empty() || js_json::utf16_len(query) > 256 {
        return Err(SearchError::Fatal("Supply 1..256 characters".into()));
    }
    let state = crate::session_state::Ledger::new(&store.home, &store.session)
        .read()
        .map_err(fatal)?;
    let refs = crate::checkpoint::recent_evidence(&state)
        .map_err(|_| SearchError::Fatal("ledger shape".into()))?;
    let mode = if std::env::var("MANA_RETRIEVAL_MODE").as_deref() == Ok("hybrid") {
        Mode::Hybrid
    } else {
        Mode::Line
    };
    struct Hit {
        result: String,
        stream: String,
        line: f64,
        part: f64,
        excerpt: String,
        all_terms: bool,
        score: f64,
    }
    let mut hits: Vec<Hit> = Vec::new();
    let (mut expired, mut visited, mut expired_copies) = (0usize, 0usize, 0usize);
    for (age, ids) in refs.iter().take(32).enumerate() {
        if age >= 8 && age % 8 == 0 && hits.iter().any(|h| h.all_terms) {
            break;
        }
        visited += 1;
        let mut available = false;
        for id in ids {
            match search_evidence(store, id, query, 6, "internal", mode) {
                Ok(answer) => {
                    if let Some(JsValue::Array(list)) = answer.get("hits") {
                        for (index, hit) in list.iter().enumerate() {
                            let field = |k: &str| hit.get(k).cloned().unwrap_or(JsValue::Null);
                            hits.push(Hit {
                                result: id.clone(),
                                stream: js_string(&field("stream")),
                                line: number(&field("line")),
                                part: number(&field("part")),
                                excerpt: js_string(&field("excerpt")),
                                all_terms: field("allTerms") == JsValue::Number(1.0),
                                score: 1.0 / (61 + index) as f64 + 1.0 / (61 + age) as f64,
                            });
                        }
                    }
                    available = true;
                    break;
                }
                Err(SearchError::Expired(_)) => expired_copies += 1,
                Err(e) => return Err(e),
            }
        }
        if !available {
            expired += 1;
        }
    }
    hits.sort_by(|a, b| {
        b.all_terms.cmp(&a.all_terms).then(
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal),
        )
    });
    let mut seen: Vec<(String, String)> = Vec::new();
    let (mut distinct, mut duplicates) = (Vec::new(), Vec::new());
    for (i, hit) in hits.iter().enumerate() {
        let key = (hit.stream.clone(), hit.excerpt.clone());
        if seen.contains(&key) {
            duplicates.push(i);
            continue;
        }
        seen.push(key);
        distinct.push(i);
    }
    let mut page: Vec<usize> = distinct.iter().chain(duplicates.iter()).copied().collect();
    page.sort_by(|a, b| hits[*b].all_terms.cmp(&hits[*a].all_terms));
    page.truncate(8);
    let duplicate_excerpts = duplicates.iter().filter(|i| !page.contains(i)).count();
    let mut ids: Vec<String> = Vec::new();
    for i in &page {
        if !ids.contains(&hits[*i].result) {
            ids.push(hits[*i].result.clone());
        }
    }
    let num = |x: usize| JsValue::Number(x as f64);
    let mut result: Vec<(String, JsValue)> = Vec::new();
    if duplicate_excerpts > 0 {
        result.push(("duplicateExcerpts".into(), num(duplicate_excerpts)));
    }
    result.push(("searched".into(), num(visited - expired)));
    result.push(("expired".into(), num(expired)));
    if expired_copies > expired {
        result.push(("expiredCopies".into(), num(expired_copies)));
    }
    result.push(("olderOmitted".into(), num(refs.len() - visited)));
    if visited > 8 {
        result.push(("coldSearched".into(), num(visited - 8)));
    }
    result.push((
        "hits".into(),
        JsValue::Array(
            page.iter()
                .map(|i| {
                    let h = &hits[*i];
                    JsValue::Object(vec![
                        ("result".into(), JsValue::String(h.result.clone())),
                        ("stream".into(), JsValue::String(h.stream.clone())),
                        ("line".into(), JsValue::Number(h.line)),
                        ("part".into(), JsValue::Number(h.part)),
                        ("excerpt".into(), JsValue::String(h.excerpt.clone())),
                        ("allTerms".into(), JsValue::Bool(h.all_terms)),
                        ("score".into(), JsValue::Number(h.score)),
                    ])
                })
                .collect(),
        ),
    ));
    let result = JsValue::Object(result);
    let result_id = (ids.len() == 1).then(|| ids[0].clone());
    store
        .record(
            result_id.as_deref(),
            "search",
            source,
            Some(&js_json::stringify(&result, "")),
            Some(&Selection::Search(ids)),
        )
        .map_err(SearchError::Fatal)?;
    Ok(result)
}

/// Root of the project containing `dir`: the nearest ancestor holding `.git`, else `dir`.
pub fn project_root(dir: &Path) -> std::path::PathBuf {
    let mut d = Some(dir);
    while let Some(p) = d {
        if p.join(".git").exists() {
            return p.to_path_buf();
        }
        d = p.parent();
    }
    dir.to_path_buf()
}

/// Function words dropped from cross-session queries, English and French (accented forms
/// included). Constraint words (negations, exclusions, "only") are deliberately absent: they keep
/// their weight as query terms. Identifiers never reach this list (see `pooled_terms`).
const POOLED_STOP_WORDS: &str = "a an the and or of to in on at by is be it as do i for are but you all can how why its who did with this that from have which where what does when into about than then there their they them these those was were been being has had should would could will shall may might must so if such each other some any our your my we he she his her le la les un une des du de et ou que qu qui quoi dont où est sont été être avoir ai ont au aux ce ces cet cette se sa son ses leur leurs en il elle ils elles on nous vous je tu me te lui eux par sur sous pour dans avec entre vers chez comme mais donc ni car plus très tout tous toute toutes quel quelle quels quelles comment pourquoi quand après avant fait faire peut doit lorsque si aussi ainsi alors cela ça celle celui ceux celles même";

/// Weight of a match found only through a French/English translation, relative to a match of
/// the words actually typed (exact matches are preferred).
const TRANSLATED_WEIGHT: f64 = 0.8;

/// One cross-session query term and the FTS5 expressions that match it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct PooledTerm {
    /// The query word, or technical expression, as written.
    pub word: String,
    /// FTS5 expressions with their weight factor: the typed form (a prefix, `"stem"*`, 60 % of
    /// the word and at least five characters, for an ordinary word of five characters or more,
    /// plus the exact token; an expression is a phrase), then its translations at
    /// `TRANSLATED_WEIGHT`. The index folds case and diacritics.
    pub exprs: Vec<(String, f64)>,
    /// Translations added by `bilingual` (reported in the answer).
    pub added: Vec<&'static str>,
}

/// A technical identifier: a digit or underscore, an inner capital, or two capitals or more.
fn identifier(word: &str) -> bool {
    let chars: Vec<char> = word.chars().collect();
    chars.iter().any(|c| c.is_ascii_digit() || *c == '_')
        || chars.iter().skip(1).any(|c| c.is_uppercase())
        || (chars.len() >= 2 && chars.iter().all(|c| c.is_uppercase()))
}

/// Expressions of one word or expression: an expression of several words is a phrase; a word
/// is exact, plus a prefix when it is an ordinary word of five characters or more.
fn forms(text: &str, as_identifier: bool, weight: f64) -> Vec<(String, f64)> {
    let lower = text.to_lowercase();
    let parts: Vec<&str> = lower
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty())
        .collect();
    if parts.len() > 1 {
        return vec![(quote(&parts.join(" ")), weight)];
    }
    let n = lower.chars().count();
    if as_identifier || n < 5 {
        vec![(quote(&lower), weight)]
    } else {
        let keep = ((n * 3).div_ceil(5)).max(5);
        vec![
            (
                format!("{}*", quote(&lower.chars().take(keep).collect::<String>())),
                weight,
            ),
            (quote(&lower), weight),
        ]
    }
}

/// Terms of a cross-session query. Every word of the query is read (no cut before filtering).
/// Technical expressions of the bilingual table are recognised first, as one term. Function
/// words and lower-case single letters are dropped, identifiers and capital single letters are
/// kept exact and never translated, duplicates are merged, then the first 12 terms are kept. A
/// query made only of function words keeps its words. Listed words and expressions add their
/// French/English translations to the same term.
pub(crate) fn pooled_terms(query: &str) -> Vec<PooledTerm> {
    static CELL: OnceLock<Regex> = OnceLock::new();
    let words: Vec<&str> = re(&CELL, r"[\p{L}\p{N}_]+")
        .find_iter(query)
        .map(|m| m.as_str())
        .collect();
    let folded: Vec<String> = words.iter().map(|w| crate::bilingual::fold(w)).collect();
    let stop: Vec<&str> = POOLED_STOP_WORDS.split(' ').collect();
    let translated = |base: Vec<(String, f64)>, added: &[&'static str]| {
        let mut exprs = base;
        for t in added {
            for e in forms(t, false, TRANSLATED_WEIGHT) {
                if !exprs.iter().any(|(x, _)| *x == e.0) {
                    exprs.push(e);
                }
            }
        }
        exprs
    };
    let mut seen: Vec<String> = Vec::new();
    let mut terms: Vec<PooledTerm> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        if let Some((n, added)) = crate::bilingual::expression_at(&folded, i) {
            let text = words[i..i + n].join(" ");
            let key = text.to_lowercase();
            if !seen.contains(&key) {
                seen.push(key);
                terms.push(PooledTerm {
                    exprs: translated(forms(&text, false, 1.0), &added),
                    word: text,
                    added,
                });
            }
            i += n;
            continue;
        }
        let w = words[i];
        i += 1;
        let lower = w.to_lowercase();
        let single = lower.chars().count() == 1;
        let id = identifier(w);
        let keep = id || (single && w != lower) || (!single && !stop.contains(&lower.as_str()));
        if keep && !seen.contains(&lower) {
            seen.push(lower);
            let added = if id || single {
                Vec::new()
            } else {
                crate::bilingual::word_translations(w)
            };
            terms.push(PooledTerm {
                exprs: translated(forms(w, id, 1.0), &added),
                word: w.to_owned(),
                added,
            });
        }
    }
    if terms.is_empty() {
        for w in &words {
            let lower = w.to_lowercase();
            if !seen.contains(&lower) {
                seen.push(lower);
                terms.push(PooledTerm {
                    exprs: forms(w, identifier(w), 1.0),
                    word: (*w).to_owned(),
                    added: Vec::new(),
                });
            }
        }
    }
    terms.truncate(12);
    terms
}

/// Statistics of one evidence for pooled ranking: line count, per-expression line
/// frequency, and its best candidate lines with the terms each holds.
struct EvidenceScan {
    lines: f64,
    frequency: Vec<f64>,
    candidates: Vec<Candidate>,
}

struct Candidate {
    stream: String,
    line: f64,
    excerpt: String,
    length: f64,
    present: Vec<bool>,
}

/// Candidate lines read per evidence before pooled ranking (internal; the answer stays at 8 hits).
const POOL_CANDIDATES: i64 = 32;

/// Scan one evidence under its index lock (same integrity check and index as `search_evidence`).
fn scan_evidence(store: &Store, reference: &str, exprs: &[String]) -> Res<EvidenceScan> {
    let id = store.resolve(reference).map_err(from_store)?;
    verify_raw(store, &id)?;
    let paths = store.paths(&id);
    let directory = Path::new(&paths.directory);
    let mut outcome: Option<Res<EvidenceScan>> = None;
    let locked = with_file_lock(&directory.join(".fts.lock"), LockOptions::default(), || {
        outcome = Some((|| {
            let db = Connection::open(directory.join("search.sqlite")).map_err(fatal)?;
            ensure_index(&db, Path::new(&paths.stdout), Path::new(&paths.stderr))?;
            let lines: f64 = db
                .query_row("SELECT count(*) FROM lines", [], |r| {
                    Ok(r.get::<_, i64>(0)? as f64)
                })
                .map_err(fatal)?;
            let mut frequency = Vec::with_capacity(exprs.len());
            for e in exprs {
                let n: i64 = db
                    .query_row("SELECT count(*) FROM lines WHERE lines MATCH ?", [e], |r| {
                        r.get(0)
                    })
                    .map_err(fatal)?;
                frequency.push(n as f64);
            }
            let any = exprs.join(" OR ");
            let mut stmt = db
                .prepare_cached(
                    "SELECT rowid,stream,line,snippet(lines,0,'[',']','...',24),length(body) FROM lines WHERE lines MATCH ? ORDER BY bm25(lines),rowid LIMIT ?",
                )
                .map_err(fatal)?;
            let rows: Vec<(i64, Value, Value, String, f64)> = stmt
                .query_map(params![any, POOL_CANDIDATES], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get::<_, i64>(4)? as f64,
                    ))
                })
                .map_err(fatal)?
                .collect::<Result<_, _>>()
                .map_err(fatal)?;
            let rowids = rows
                .iter()
                .map(|r| r.0.to_string())
                .collect::<Vec<_>>()
                .join(",");
            let mut present = vec![vec![false; exprs.len()]; rows.len()];
            if !rows.is_empty() {
                for (k, e) in exprs.iter().enumerate() {
                    let sql = format!(
                        "SELECT rowid FROM lines WHERE lines MATCH ? AND rowid IN ({rowids})"
                    );
                    let mut q = db.prepare(&sql).map_err(fatal)?;
                    let hit: Vec<i64> = q
                        .query_map([e], |r| r.get(0))
                        .map_err(fatal)?
                        .collect::<Result<_, _>>()
                        .map_err(fatal)?;
                    for (i, r) in rows.iter().enumerate() {
                        if hit.contains(&r.0) {
                            present[i][k] = true;
                        }
                    }
                }
            }
            let candidates = rows
                .into_iter()
                .zip(present)
                .map(|((_, stream, line, excerpt, length), present)| Candidate {
                    stream: js_string(&js(stream)),
                    line: number(&js(line)),
                    excerpt,
                    length,
                    present,
                })
                .collect();
            Ok(EvidenceScan {
                lines,
                frequency,
                candidates,
            })
        })());
        Ok(())
    });
    locked.map_err(fatal)?;
    outcome.unwrap_or_else(|| Err(SearchError::Fatal("lock".into())))
}

/// Weight of a line: the sum, over the query terms it holds, of each term's rarity (its best
/// matching expression, typed forms before translations), with rarity pooled over every
/// searched evidence. Matches are binary (a term counts once per line), so line length is not a
/// factor here: a BM25 length normalisation would only reward short lines over lines that cover
/// more of the question. Length breaks ties (shorter first).
fn pooled_score(present: &[bool], weight: &[f64], owner: &[usize], terms: usize) -> f64 {
    let mut best = vec![0.0f64; terms];
    for ((p, w), t) in present.iter().zip(weight).zip(owner) {
        if *p && *w > best[*t] {
            best[*t] = *w;
        }
    }
    best.iter().sum()
}

/// `mana context find --sessions [--here] <query>`: the same lexical search as `context find`,
/// across the recent evidence of the 16 most recently active sessions of this Mana home (memory
/// across sessions and agents). `--here` keeps only results produced inside the current project.
/// Other sessions are only read: one retrieval line is recorded in the current session, with the
/// complete answer, so its cost is accounted where it is spent. Hits name their session.
pub fn find_across_sessions(
    store: &Store,
    query: &str,
    here: Option<&Path>,
    source: &str,
) -> Res<JsValue> {
    if js_json::js_trim(query).is_empty() || js_json::utf16_len(query) > 256 {
        return Err(SearchError::Fatal("Supply 1..256 characters".into()));
    }
    let mode = if std::env::var("MANA_RETRIEVAL_MODE").as_deref() == Ok("hybrid") {
        Mode::Hybrid
    } else {
        Mode::Line
    };
    let mut sessions: Vec<(std::time::SystemTime, String)> =
        std::fs::read_dir(store.home.join("sessions"))
            .map(|d| {
                d.flatten()
                    .filter(|e| e.path().join("results").is_dir())
                    .map(|e| {
                        let at = std::fs::metadata(e.path().join("results"))
                            .and_then(|m| m.modified())
                            .unwrap_or(std::time::UNIX_EPOCH);
                        (at, e.file_name().to_string_lossy().into_owned())
                    })
                    .collect()
            })
            .unwrap_or_default();
    sessions.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    sessions.truncate(16);
    struct Hit {
        session: String,
        result: String,
        stream: String,
        line: f64,
        excerpt: String,
        all_terms: bool,
        score: f64,
    }
    let mut hits: Vec<Hit> = Vec::new();
    let (mut searched, mut skipped) = (0usize, 0usize);
    // Default line mode (Rust-only, 11 December 2026): one term list for the whole query (no
    // cut before stop-word filtering), and lines ranked across evidence by a BM25 weight whose
    // term rarity and line length are pooled over every searched evidence. Recency only breaks
    // ties: it used to dominate, since each evidence's local rank restarted at 1. With
    // MANA_RETRIEVAL_MODE=hybrid the previous per-evidence ranking is kept unchanged.
    let terms = pooled_terms(query);
    let mut exprs: Vec<String> = Vec::new();
    let mut owner: Vec<usize> = Vec::new();
    let mut factor: Vec<f64> = Vec::new();
    for (k, t) in terms.iter().enumerate() {
        for (e, f) in &t.exprs {
            exprs.push(e.clone());
            owner.push(k);
            factor.push(*f);
        }
    }
    let mut scans: Vec<(String, String, usize, usize, EvidenceScan)> = Vec::new();
    for (rank, (_, sid)) in sessions.iter().enumerate() {
        let other = Store::new(&store.home, sid);
        let Ok(state) = crate::session_state::Ledger::new(&store.home, sid).read() else {
            continue;
        };
        let Ok(refs) = crate::checkpoint::recent_evidence(&state) else {
            continue;
        };
        for (age, ids) in refs.iter().take(16).enumerate() {
            let Some(id) = ids.first() else { continue };
            if let Some(root) = here {
                let cwd = std::fs::read(
                    store
                        .home
                        .join("sessions")
                        .join(sid)
                        .join("results")
                        .join(id)
                        .join("metadata.json"),
                )
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                .and_then(|m| m["cwd"].as_str().map(std::path::PathBuf::from));
                if !cwd.is_some_and(|c| c.starts_with(root)) {
                    skipped += 1;
                    continue;
                }
            }
            if mode != Mode::Hybrid {
                // Default line mode: pooled ranking below.
                if let Ok(scan) = scan_evidence(&other, id, &exprs) {
                    searched += 1;
                    scans.push((sid.clone(), id.clone(), age, rank, scan));
                }
                continue;
            }
            let Ok(answer) = search_evidence(&other, id, query, 6, "internal", mode) else {
                continue;
            };
            searched += 1;
            if let Some(JsValue::Array(list)) = answer.get("hits") {
                for (index, hit) in list.iter().enumerate() {
                    let field = |k: &str| hit.get(k).cloned().unwrap_or(JsValue::Null);
                    hits.push(Hit {
                        session: sid.clone(),
                        result: id.clone(),
                        stream: js_string(&field("stream")),
                        line: number(&field("line")),
                        excerpt: js_string(&field("excerpt")),
                        all_terms: field("allTerms") == JsValue::Number(1.0)
                            || field("allTerms") == JsValue::Bool(true),
                        score: 1.0 / (61 + index) as f64
                            + 1.0 / (61 + age) as f64
                            + 1.0 / (61 + rank) as f64,
                    });
                }
            }
        }
    }
    if mode != Mode::Hybrid && !terms.is_empty() {
        let total: f64 = scans.iter().map(|s| s.4.lines).sum();
        let weight: Vec<f64> = (0..exprs.len())
            .map(|k| {
                let df: f64 = scans.iter().map(|s| s.4.frequency[k]).sum();
                factor[k] * (1.0 + (total - df + 0.5) / (df + 0.5)).ln()
            })
            .collect();
        let mut pooled: Vec<(f64, f64, usize, usize, Hit)> = Vec::new();
        for (sid, id, age, rank, scan) in &scans {
            for c in &scan.candidates {
                pooled.push((
                    pooled_score(&c.present, &weight, &owner, terms.len()),
                    c.length,
                    *age,
                    *rank,
                    Hit {
                        session: sid.clone(),
                        result: id.clone(),
                        stream: c.stream.clone(),
                        line: c.line,
                        excerpt: c.excerpt.clone(),
                        all_terms: (0..terms.len())
                            .all(|t| owner.iter().zip(&c.present).any(|(o, p)| *o == t && *p)),
                        score: 0.0,
                    },
                ));
            }
        }
        pooled.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
                .then(a.3.cmp(&b.3))
                .then(a.2.cmp(&b.2))
        });
        hits = pooled
            .into_iter()
            .map(|(score, _, _, _, mut h)| {
                h.score = (score * 1e6).round() / 1e6;
                h
            })
            .collect();
    } else {
        hits.sort_by(|a, b| {
            b.all_terms.cmp(&a.all_terms).then(
                b.score
                    .partial_cmp(&a.score)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
        });
    }
    let mut seen: Vec<String> = Vec::new();
    hits.retain(|h| {
        let fresh = !seen.contains(&h.excerpt);
        seen.push(h.excerpt.clone());
        fresh
    });
    hits.truncate(8);
    let num = |x: usize| JsValue::Number(x as f64);
    let result = JsValue::Object(vec![
        (
            "scope".into(),
            JsValue::String(
                if here.is_some() {
                    "sessions-here"
                } else {
                    "sessions"
                }
                .into(),
            ),
        ),
        ("sessions".into(), num(sessions.len())),
        ("searched".into(), num(searched)),
        ("outsideProject".into(), num(skipped)),
        (
            // Translations added to the query (traceability of the bilingual expansion).
            "expanded".into(),
            JsValue::Array(
                terms
                    .iter()
                    .filter(|t| !t.added.is_empty() && mode != Mode::Hybrid)
                    .map(|t| {
                        JsValue::Array(vec![
                            JsValue::String(t.word.clone()),
                            JsValue::Array(
                                t.added
                                    .iter()
                                    .map(|a| JsValue::String((*a).into()))
                                    .collect(),
                            ),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "hits".into(),
            JsValue::Array(
                hits.iter()
                    .map(|h| {
                        JsValue::Object(vec![
                            ("session".into(), JsValue::String(h.session.clone())),
                            ("result".into(), JsValue::String(h.result.clone())),
                            ("stream".into(), JsValue::String(h.stream.clone())),
                            ("line".into(), JsValue::Number(h.line)),
                            ("excerpt".into(), JsValue::String(h.excerpt.clone())),
                            ("allTerms".into(), JsValue::Bool(h.all_terms)),
                            ("score".into(), JsValue::Number(h.score)),
                        ])
                    })
                    .collect(),
            ),
        ),
    ]);
    // `expanded` only appears when a translation was added.
    let result = match result {
        JsValue::Object(mut fields) => {
            fields.retain(|(k, v)| {
                !(k == "expanded" && matches!(v, JsValue::Array(a) if a.is_empty()))
            });
            JsValue::Object(fields)
        }
        other => other,
    };
    store
        .record(
            None,
            "search",
            source,
            Some(&js_json::stringify(&result, "")),
            None,
        )
        .map_err(fatal)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parts_and_narrative() {
        assert_eq!(
            word_parts("parseHTTPResponse2xx"),
            ["parse", "http", "response2xx"]
        );
        assert!(narrative("  Why does it fail?"));
        assert!(narrative("OÙ est l'erreur"));
        assert!(!narrative("whyever"));
        assert_eq!(readline_lines("a\r\nb\rc\n"), ["a", "b", "c"]);
    }

    #[test]
    fn pooled_terms_filter_before_the_cut() {
        let words = |q: &str| {
            pooled_terms(q)
                .into_iter()
                .map(|t| t.word)
                .collect::<Vec<_>>()
        };
        // The decisive last word survives: function words are dropped before the 12-term cap.
        let long = "Quelle est la procédure documentée pour redémarrer le service après une panne sur le serveur Kestrel";
        assert_eq!(words(long).last().map(String::as_str), Some("Kestrel"));
        assert!(!words(long)
            .iter()
            .any(|w| ["est", "la", "le", "sur", "une", "pour"].contains(&w.as_str())));
        // Identifiers, numbers, a capital single letter and constraint words are kept.
        let tech = "why is the CLI not using io_uring without Node 24 on drive C";
        assert_eq!(
            words(tech),
            ["CLI", "not", "using", "io_uring", "without", "Node", "24", "drive", "C"]
        );
        assert_eq!(
            words("archive sans JavaScript, pas de copie"),
            ["archive", "sans", "JavaScript", "pas", "copie"]
        );
        // Only function words: they are kept rather than an empty query.
        assert_eq!(words("what is the"), ["what", "is", "the"]);
        // Never more than 12 terms; duplicates merged case-insensitively.
        assert_eq!(pooled_terms(&"alpha Alpha beta gamma delta epsilon zeta theta iota kappa lambda omicron sigma tau upsilon").len(), 12);
        assert_eq!(words("Rollback rollback"), ["Rollback"]);
    }

    #[test]
    fn pooled_term_expressions() {
        let expr = |q: &str| {
            pooled_terms(q)
                .into_iter()
                .map(|t| t.exprs.into_iter().map(|(e, _)| e).collect::<Vec<_>>())
                .collect::<Vec<_>>()
        };
        // Identifiers and short words are exact; longer words are a prefix (60 %, at least 5
        // characters) plus their exact token.
        assert_eq!(
            expr("CLI io_uring Node gain"),
            [["\"cli\""], ["\"io_uring\""], ["\"node\""], ["\"gain\""]]
        );
        assert_eq!(
            expr("telemetry"),
            [[
                "\"teleme\"*",
                "\"telemetry\"",
                "\"télémé\"*",
                "\"télémétrie\""
            ]]
        );
        assert_eq!(
            expr("verify"),
            [["\"verif\"*", "\"verify\"", "\"vérif\"*", "\"vérifier\""]]
        );
    }

    #[test]
    fn pooled_terms_translate_with_lower_weight() {
        let t = pooled_terms("protection des clés privées coupées entre deux fragments de sortie");
        let words: Vec<&str> = t.iter().map(|t| t.word.as_str()).collect();
        assert_eq!(
            words,
            [
                "protection",
                "clés privées",
                "coupées",
                "deux",
                "fragments",
                "sortie"
            ]
        );
        let keys = &t[1];
        assert_eq!(keys.added, ["private key"]);
        assert_eq!(
            keys.exprs,
            [
                ("\"clés privées\"".to_owned(), 1.0),
                ("\"private key\"".to_owned(), TRANSLATED_WEIGHT)
            ]
        );
        assert_eq!(t[4].added, ["chunk"]);
        assert_eq!(t[5].added, ["output"]);
        // An expression is one term: `point d'entrée` does not translate `entrée` as input, and
        // saves a place under the 12-term cap.
        let t = pooled_terms("l'ancien point d'entrée de la CLI n'est pas copié");
        let words: Vec<&str> = t.iter().map(|t| t.word.as_str()).collect();
        assert_eq!(words, ["ancien", "point d entrée", "CLI", "pas", "copié"]);
        assert_eq!(t[1].added, ["entry point", "entrypoint"]);
        assert!(t[2].added.is_empty(), "identifiers are not translated");
        assert_eq!(t[3].added, ["not"], "the negation crosses languages");
        // Alone, `entrée` is input; unknown words get nothing.
        assert_eq!(pooled_terms("entrée kestrelctl")[0].added, ["input"]);
        assert!(pooled_terms("entrée kestrelctl")[1].added.is_empty());
        // English to French, constraints kept.
        let t = pooled_terms("overwriting managed files without user edits");
        let added: Vec<Vec<&str>> = t.iter().map(|t| t.added.clone()).collect();
        assert_eq!(
            added,
            [
                vec!["écrasement"],
                vec!["géré"],
                vec!["fichier"],
                vec!["sans"],
                vec!["utilisateur"],
                vec!["modification"]
            ]
        );
    }

    #[test]
    fn pooled_score_counts_each_term_once_and_prefers_coverage() {
        let (weight, owner) = ([3.0, 0.1], [0, 1]);
        let score = |p: &[bool]| pooled_score(p, &weight, &owner, 2);
        assert!(score(&[true, false]) > score(&[false, true]));
        assert_eq!(score(&[false, false]), 0.0);
        assert_eq!(
            score(&[true, true]),
            3.1,
            "binary coverage: no length factor"
        );
        // One term matched by its prefix (0.5) and its exact token (2.0) counts once, at 2.0.
        assert_eq!(pooled_score(&[true, true], &[0.5, 2.0], &[0, 0], 1), 2.0);
    }
}
