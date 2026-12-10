//! Diagnostic formats from RTK tsc_cmd and Mana's source-location contract.
use crate::{filters, registry, tokens};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::LazyLock;
static LOCATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(.+?)(?:\(([0-9]+),([0-9]+)\):|:([0-9]+):([0-9]+)\s+-)\s+(?:error|warning)\s+((?:TS|NG)[0-9]+):\s+.+$").unwrap()
});
static GLOBAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:error|warning)\s+((?:TS|NG)[0-9]+):\s+.+$").unwrap());
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    kind: String,
    id: String,
    stdout: String,
    stderr: String,
    exit: Option<i32>,
    timed_out: bool,
    table: bool,
}
fn diagnostics(raw: &str, stream: &str) -> Vec<Value> {
    let mut rows = Vec::new();
    for (i, line) in filters::strip_ansi(raw).lines().enumerate() {
        if let Some(c) = LOCATION.captures(line) {
            let coordinate = |a, b| {
                c.get(a)
                    .or_else(|| c.get(b))
                    .and_then(|v| v.as_str().parse::<u64>().ok())
            };
            if let (Some(row), Some(col)) = (coordinate(2, 4), coordinate(3, 5)) {
                rows.push(json!({"file":&c[1],"line":row,"column":col,"id":&c[6],"stream":stream,"rawLine":i+1}));
            }
        } else if let Some(c) = GLOBAL.captures(line) {
            rows.push(json!({"id":&c[1],"stream":stream,"rawLine":i+1}));
        }
    }
    rows
}
pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Value, Box<dyn std::error::Error>> {
    let i: Input = serde_json::from_slice(bytes)?;
    if !matches!(
        i.kind.as_str(),
        "NPM" | "ANGULAR" | "TYPESCRIPT" | "POSTGRESQL"
    ) {
        return Err("unsupported developer observation".into());
    }
    let stdout = filters::redact(&i.stdout);
    let stderr = filters::redact(&i.stderr);
    let status = if i.timed_out || i.exit.is_none() {
        "UNKNOWN"
    } else if i.exit == Some(0) {
        "PASS"
    } else {
        "FAIL"
    };
    let frame = |body: &str| {
        // PASS means exit code 0 without timeout, so both fields would only repeat it.
        let mut lines = vec![if status == "PASS" {
            format!("[{}] process_status=PASS", i.kind)
        } else {
            format!(
                "[{}] process_status={status} exit_code={} timed_out={}",
                i.kind,
                i.exit.map_or_else(|| "unknown".into(), |n| n.to_string()),
                i.timed_out
            )
        }];
        if !body.is_empty() {
            lines.push(body.into())
        }
        if !stderr.is_empty() {
            lines.push(format!("stderr:\n{stderr}"))
        }
        lines.push(format!("result={}", i.id));
        lines.join("\n")
    };
    let compiler = matches!(i.kind.as_str(), "ANGULAR" | "TYPESCRIPT");
    let mut diags = Vec::new();
    if compiler {
        diags = diagnostics(&stdout, "stdout");
        diags.extend(diagnostics(&stderr, "stderr"));
        if filters::strip_ansi(&stdout).contains('\x1b')
            || filters::strip_ansi(&stderr).contains('\x1b')
        {
            return Err("unqualified terminal format".into());
        }
    }
    let full = frame(&stdout);
    let table = if i.table && i.kind == "POSTGRESQL" && status == "PASS" && stderr.is_empty() {
        registry::reduce(&registry::Route::Postgres, &stdout)
    } else {
        None
    };
    let text = table.as_deref().unwrap_or(&stdout).replace("\r\n", "\n");
    let folded = registry::reduce(&registry::Route::Build, &text);
    let compact = frame(folded.as_deref().unwrap_or(&text));
    let full_cost = tokens(&full);
    let compact_cost = if compact == full {
        full_cost
    } else {
        tokens(&compact)
    };
    let lossy = compact_cost < full_cost;
    let separator = if !stdout.is_empty() && !stderr.is_empty() && !stdout.ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let mut result = json!({"status":status,"text":if lossy{compact}else{full},"rawTokens":tokens(&format!("{stdout}{separator}{stderr}")),"sentTokens":compact_cost.min(full_cost),"lossy":lossy,"parseStatus":if diags.is_empty(){"raw"}else{"parsed"}});
    if compiler {
        result["diagnostics"] = json!(diags)
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    #[test]
    fn keeps_compiler_coordinates_and_streams() {
        let d = super::diagnostics(
            "warning TS5023: option\n\x1b[31mC:\\src dir\\a.ts:2:7 - error NG8001: name\x1b[0m\n",
            "stderr",
        );
        assert_eq!(d[0]["id"], "TS5023");
        assert_eq!(d[1]["file"], "C:\\src dir\\a.ts");
        assert_eq!(d[1]["column"], 7);
        assert_eq!(d[1]["rawLine"], 2);
        assert_eq!(d[1]["stream"], "stderr");
    }
}
