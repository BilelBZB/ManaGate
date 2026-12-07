//! R6 L8 native diagnostic. Passive read side; the FTS5 functional probe opens only an
//! in-memory database. Client recognition stays "unknown" without an actual client response.
use super::{Client,active_client,adoption_report,journal,changes};
use crate::js_json::{self,JsValue};
use std::path::{Path,PathBuf};
use std::fs;

fn s(v:&str)->JsValue{JsValue::String(v.into())}
fn from_serde(v:&serde_json::Value)->JsValue{js_json::parse(&v.to_string()).unwrap_or(JsValue::Null)}
fn host_client(root:&Path,client:Client)->Option<PathBuf>{
    let extensions:Vec<String>=if cfg!(windows){
        std::env::var("PATHEXT").unwrap_or_else(|_|".COM;.EXE;.BAT;.CMD".into())
            .split(';').map(|x|x.to_lowercase()).collect()
    }else{vec![String::new()]};
    for d in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()){
        if !d.is_absolute(){continue;}
        for ext in &extensions{
            let p=d.join(format!("{}{ext}",client.name()));
            if let Ok(real)=crate::runtime::realpath(&p){
                // A diagnostic must not execute a project-local substitute.
                if real.starts_with(root){continue;}
                if fs::metadata(&real).is_ok_and(|m|m.is_file()){return Some(real);}
            }
        }
    }
    None
}
fn prior_use(home:&Path,root:&Path,client:Client)->bool{
    home.join("workspaces").join(crate::session::workspace_key(root)).join("adoption").join(client.name()).is_dir()
}
fn recognition(home:&Path,root:&Path,client:Client,installed:&str)->&'static str{
    if installed!="active"{return if installed=="changed"{"changed"}else if installed=="inactive"{"inactive"}else{"unknown"};}
    let raw=fs::read_to_string(journal(home,root,client)).ok();
    let list=raw.as_deref().and_then(|r|changes(r).ok()).unwrap_or_default();
    let config=match client{Client::Codex=>".codex/config.toml",Client::Claude=>".mcp.json",Client::Gemini=>".gemini/settings.json"};
    if !list.iter().any(|x|super::str_of(x,"file")==config){
        return match client{Client::Codex=>"instructions-only",Client::Claude=>"observation-only",Client::Gemini=>"instructions-only"};
    }
    "unknown"
}
pub(super) fn run_cli(args:&[String])->Option<i32>{
    if args.len()!=1||args[0]!="doctor"{return None;}
    let result=(||->Result<JsValue,Box<dyn std::error::Error>>{
        let home=PathBuf::from(crate::execute::mana_home().ok_or("Mana home unavailable")?);
        let root=crate::runtime::realpath(&std::env::current_dir()?)?;
        let probe=crate::l8_doctor_probe::embedded_sqlite_probe();
        let mut clients=Vec::new();let mut adoption=Vec::new();let mut continuity=Vec::new();
        for client in [Client::Codex,Client::Claude,Client::Gemini]{
            let installed=active_client(&home,&root,client).unwrap_or("unknown");
            clients.push((client.name().into(),s(installed)));
            let available=match client{
                Client::Codex=>vec!["SessionStart","UserPromptSubmit [--prompt-evidence]"],
                Client::Claude=>vec!["SessionStart(compact|resume)","UserPromptSubmit [--prompt-evidence]"],
                Client::Gemini=>vec![],
            };
            let expected=match client{Client::Codex=>"0.172.0",Client::Claude=>"2.1.336",Client::Gemini=>"0.67.0"};
            let bin=host_client(&root,client);
            let mut cont=JsValue::Object(vec![
                ("available".into(),JsValue::Array(available.into_iter().map(s).collect())),
                ("installed".into(),JsValue::Array(super::activation::continuity_status(&root,client).iter().map(|x|s(x)).collect())),
                ("version".into(),JsValue::Null),("verified".into(),JsValue::Bool(false)),("cached".into(),JsValue::Bool(false)),
                ("expected".into(),JsValue::Array(vec![s(expected)])),
                ("binaryFound".into(),JsValue::Bool(bin.is_some())),
                ("versionStatus".into(),s("not-probed")),
            ]);
            if let Some(bin)=bin{cont.set("binary",s(&bin.to_string_lossy()));}
            continuity.push((client.name().into(),cont));
            if client!=Client::Gemini{
                let recognized=recognition(&home,&root,client,installed);
                let action=match recognized{"changed"=>Some("Review the edited project configuration."),
                    "unknown"=>Some("Open the client in this project and check its MCP configuration and approvals."),_=>None};
                adoption.push((client.name().into(),JsValue::Object(vec![
                    ("installed".into(),s(installed)),("recognition".into(),s(recognized)),
                    ("successfulMcpUse".into(),s(if prior_use(&home,&root,client){"observed"}else{"not-observed"})),
                    ("action".into(),action.map_or(JsValue::Null,s))])));
            }
        }
        let graph=match crate::graph_workspace::workspace_graph(&root,&home){
            Ok(g)=>serde_json::json!({"status":"readable","nodes":g["nodes"].as_array().map_or(0,Vec::len),"edges":g["edges"].as_array().map_or(0,Vec::len)}),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>serde_json::json!({"status":"index_missing"}),
            Err(_)=>serde_json::json!({"status":"unavailable"}),
        };
        let store=match fs::metadata(&home){
            Ok(m) if m.is_dir()=> "present",Ok(_)=>"non-directory",
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>"not-created",Err(_)=>"unavailable",
        };
        let mut out=JsValue::Object(vec![
            ("runtime".into(),s("rust")),("version".into(),s(serde_json::from_str::<serde_json::Value>(include_str!("../../../package.json")).ok().and_then(|v|v.get("version").and_then(|x|x.as_str()).map(str::to_owned)).as_deref().unwrap_or(env!("CARGO_PKG_VERSION")))),
            ("platform".into(),s(if cfg!(windows){"win32"}else if cfg!(target_os="macos"){"darwin"}else{std::env::consts::OS})),
            ("architecture".into(),s(std::env::consts::ARCH)),
            ("sqliteVersion".into(),from_serde(&probe["sqliteVersion"])),
            ("fts5".into(),from_serde(&probe["fts5"])),("fts5Probe".into(),from_serde(&probe)),
            ("clients".into(),JsValue::Object(clients)),("adoption".into(),JsValue::Object(adoption)),("continuity".into(),JsValue::Object(continuity)),
            ("contextMode".into(),s(&std::env::var("MANA_CONTEXT_MODE").unwrap_or_else(|_|"auto".into()))),
            ("tokenizer".into(),s("o200k_base")),("store".into(),s(&home.to_string_lossy())),("storeStatus".into(),s(store)),
            ("graph".into(),from_serde(&graph)),("recognitionProbe".into(),s("not-run")),
        ]);
        if let Ok(r)=adoption_report(&home,&root){out.set("adoptionReceipts",r);}
        Ok(out)
    })();
    Some(match result{Ok(v)=>super::print(&js_json::stringify(&v,"")),Err(e)=>{eprintln!("Mana doctor: {e}");1}})
}
