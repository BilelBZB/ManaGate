//! Standalone L7 differential entry point: avoids edits to the live launcher and lib.rs while
//! Claude's branch is moving. Build as a Cargo example using the same feature/profile as Mana.
#![allow(dead_code)]
#[path = "../src/graph_core/mod.rs"]
mod graph_core;
// The production module will use crate::js_json; reuse the real implementation here too.
pub use mana_core::js_json;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
fn dispatch(req: &Value) -> Result<Value, String> {
    let arg = |k: &str| req.get(k).unwrap_or(&Value::Null);
    let string = |k: &str| arg(k).as_str().unwrap_or("");
    let limit = || arg("limit").as_f64().unwrap_or(20.0);
    match string("op") {
        "validate" => Ok(json!(graph_core::validate_extraction(arg("graph")))),
        "parse" => graph_core::parse_graph(arg("graph")),
        "sql" => Ok(json!(graph_core::sql::sql_objects(string("text")))),
        "annotations" => Ok(json!(graph_core::java::framework_annotations(
            &graph_core::str_array(req, "raw"),
            &graph_core::str_array(req, "imports")
        ))),
        "java" => {
            let g = graph_core::java::resolve_java(arg("graph"));
            graph_core::parse_graph(&g)
        }
        "query" => {
            let g = graph_core::parse_graph(arg("graph"))?;
            graph_core::query_graph(&g, string("query"), limit())
        }
        "rank" => {
            let g = graph_core::parse_graph(arg("graph"))?;
            Ok(json!(graph_core::ranking::ranked_files(
                &g,
                string("query"),
                limit() as usize
            )?))
        }
        "map" => {
            let g = graph_core::parse_graph(arg("graph"))?;
            let budget = arg("budget").as_f64().unwrap_or(256.0);
            if !budget.is_finite() || budget.fract() != 0.0 || !(1.0..=4096.0).contains(&budget) {
                return Err("Map budget must be 1..4096 tokens".into());
            }
            Ok(json!(graph_core::ranking::repo_map(
                &g,
                string("query"),
                budget as usize,
                arg("javaRelations").as_bool().unwrap_or(false),
                mana_core::tokens
            )?))
        }
        "mission" => {
            let g = graph_core::parse_graph(arg("graph"))?;
            graph_core::ranking::mission_graph(&g, string("query"), limit(), mana_core::tokens)
        }
        _ => Err("Unknown graph contract operation".into()),
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let request: Value = serde_json::from_str(&line?)?;
        let reply = match dispatch(&request) {
            Ok(v) => json!({"value":v}),
            Err(e) => json!({"error":e}),
        };
        serde_json::to_writer(&mut out, &reply)?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
