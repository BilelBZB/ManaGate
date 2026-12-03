//! Declarative order and captures follow RTK's TOML engine. Specs come from Mana's pinned registry.
use regex::Regex;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::LazyLock;

#[derive(Deserialize)]
pub struct Rule { pub pattern: String, pub replacement: String }
#[derive(Deserialize)]
struct Message {pattern:String, unless:Option<String>, message:String}
#[derive(Deserialize)]
pub struct Spec {
    pub command:String, strip:Vec<String>, keep:Vec<String>, matches:Vec<Message>, replace:Vec<Rule>,
    ansi:bool, pub stderr:bool, head:usize, tail:usize, max:usize, width:usize, empty:String
}
#[derive(Deserialize)]
pub struct Policy {
    pub profiles:BTreeMap<String,Spec>, pub commands:BTreeMap<String,Vec<String>>, pub redaction:Vec<Rule>
}
pub static POLICY:LazyLock<Policy>=LazyLock::new(||serde_json::from_str(include_str!(env!("MANA_LAB_POLICY"))).expect("compiled policy"));
static ANSI:LazyLock<Regex>=LazyLock::new(||Regex::new(r"\x1b\[[0-?]*[ -/]*[@-~]").unwrap());
static SECRET:LazyLock<Vec<(Regex,String)>>=LazyLock::new(||POLICY.redaction.iter().map(|r|(Regex::new(&r.pattern).expect("redaction regex"),r.replacement.clone())).collect());
pub fn redact(raw:&str)->String{
    let mut text=raw.to_owned();
    for (re,replace) in SECRET.iter(){if re.is_match(&text){text=re.replace_all(&text,replace.as_str()).into_owned();}}
    // An interrupted PEM must remain confidential even without its END marker.
    static BEGIN:LazyLock<Regex>=LazyLock::new(||Regex::new(r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----").unwrap());
    if let Some(marker)=BEGIN.find(&text){text.truncate(marker.start());text.push_str("[REDACTED PRIVATE KEY]");}
    text
}
pub fn body(raw:&str,s:&Spec)->Result<String,regex::Error>{
    let mut text=if s.ansi{ANSI.replace_all(raw,"").into_owned()}else{raw.to_owned()};
    let mut lines:Vec<String>=text.lines().map(str::to_owned).collect();
    for rule in &s.replace{
        let re=Regex::new(&rule.pattern)?;
        for line in &mut lines{*line=re.replace_all(line,&*rule.replacement).into_owned();}
    }
    text=lines.join("\n");
    for rule in &s.matches{
        if Regex::new(&rule.pattern)?.is_match(&text) &&
           !rule.unless.as_ref().map(|p|Regex::new(p).map(|r|r.is_match(&text))).transpose()?.unwrap_or(false){
            return Ok(rule.message.clone());
        }
    }
    let compile=|p:&[String]|p.iter().map(|v|Regex::new(v)).collect::<Result<Vec<_>,_>>();
    let strip=compile(&s.strip)?;let keep=compile(&s.keep)?;
    lines.retain(|l|!strip.iter().any(|r|r.is_match(l))&&(keep.is_empty()||keep.iter().any(|r|r.is_match(l))));
    if s.width>0{for line in &mut lines{
        // Distill truncate.rs uses a cheap byte bound followed by Unicode scalar boundaries.
        if line.len()>s.width && line.chars().count()>s.width{
            *line=line.chars().take(s.width.saturating_sub(3)).collect::<String>()+"...";
        }
    }}
    let n=lines.len();
    if s.head+s.tail>0 && n>s.head+s.tail{
        lines.splice(s.head..n-s.tail,[format!("... ({} lines omitted)",n-s.head-s.tail)]);
    }
    if s.max>0 && lines.len()>s.max{
        let omitted=lines.len()-s.max;lines.truncate(s.max);lines.push(format!("... ({omitted} lines truncated)"));
    }
    let result=lines.join("\n");
    Ok(if result.trim().is_empty()&&!s.empty.is_empty(){s.empty.clone()}else{result})
}
pub fn route(command:&str,args:&[String])->Option<&'static str>{
    let rendered=std::iter::once(command).chain(args.iter().map(String::as_str)).collect::<Vec<_>>().join(" ");
    POLICY.commands.get(command)?.iter().find(|name|command=="g++"||Regex::new(&POLICY.profiles[*name].command).is_ok_and(|r|r.is_match(&rendered))).map(String::as_str)
}
