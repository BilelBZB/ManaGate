//! R6/L8: real embedded SQLite/FTS5 probe for the future native doctor command.
//! Uses the rusqlite dependency already introduced by L5 at 770eca58. It opens no real store.
//! No activation or client configuration changes. Not wired to the product until L8.
use rusqlite::Connection;
use serde_json::{json, Value};

fn probe() -> rusqlite::Result<(String, bool)> {
    let db = Connection::open_in_memory()?;
    let version = db.query_row("SELECT sqlite_version()", [], |row| row.get::<_, String>(0))?;
    db.execute_batch("CREATE VIRTUAL TABLE mana_fts5_probe USING fts5(body);\n        INSERT INTO mana_fts5_probe(body) VALUES ('mana synthetic probe');\n        INSERT INTO mana_fts5_probe(body) VALUES ('unrelated fixture');")?;
    let (body,rank,snippet):(String,f64,String)=db.query_row("SELECT body,bm25(mana_fts5_probe),snippet(mana_fts5_probe,0,'[',']','...',8) FROM mana_fts5_probe WHERE mana_fts5_probe MATCH 'synthetic'",[],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?)))?;
    db.execute_batch(
        "CREATE VIRTUAL TABLE mana_vocab_probe USING fts5vocab(mana_fts5_probe,'row')",
    )?;
    let count: i64 = db.query_row(
        "SELECT count(*) FROM mana_vocab_probe WHERE term='synthetic'",
        [],
        |row| row.get(0),
    )?;
    Ok((
        version,
        body == "mana synthetic probe"
            && rank.is_finite()
            && snippet.contains("[synthetic]")
            && count == 1,
    ))
}

/// Produce an explicit pass/fail for the embedded engine, independent of Node or external sqlite3.
/// The product doctor must separately report real index health and client recognition/use.
pub fn embedded_sqlite_probe() -> Value {
    match probe() {
        Ok((version, fts5)) => {
            json!({"sqliteVersion":version,"fts5":fts5,"probe":"in-memory MATCH/bm25/snippet/fts5vocab"})
        }
        Err(_) => {
            json!({"sqliteVersion":rusqlite::version(),"fts5":false,"probe":"in-memory MATCH/bm25/snippet/fts5vocab","error":"Embedded SQLite FTS5 functional probe failed"})
        }
    }
}
