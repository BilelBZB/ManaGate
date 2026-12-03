//! Restricted experiment, never installed as an agent tool. Argv stays separate, with no shell.
use crate::filters;
use regex::Regex;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::fs::{self,OpenOptions};
use std::io::{self,Read,Write};
use std::path::{Path,PathBuf};
use std::process::{Command,Stdio};
use std::sync::LazyLock;
use std::time::{SystemTime,UNIX_EPOCH};

type Error=Box<dyn std::error::Error>;
const LIMIT:usize=512*1024;
fn hash(data:&[u8])->String{format!("{:x}",Sha256::digest(data))}
fn identity(out:&str,err:&str)->String{hash(format!("{}:{}",hash(out.as_bytes()),hash(err.as_bytes())).as_bytes())}
fn bounded(mut input:impl Read)->io::Result<String>{
    let mut bytes=Vec::new();
    input.by_ref().take((LIMIT+1) as u64).read_to_end(&mut bytes)?;
    if bytes.len()>LIMIT{
        io::copy(&mut input,&mut io::sink())?;
        return Err(io::Error::other("native laboratory stream exceeded 512 KiB"));
    }
    String::from_utf8(bytes).map_err(|_|io::Error::other("native laboratory requires UTF-8"))
}
fn private_write(path:PathBuf,bytes:&[u8])->io::Result<()>{
    let mut options=OpenOptions::new();options.create_new(true).write(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
    let mut file=options.open(path)?;file.write_all(bytes)?;file.sync_all()
}
fn directory(root:&Path)->PathBuf{root.join("sessions").join("LAB").join("results")}
fn persist(root:&Path,out:&str,err:&str,exit:i32,sub:&str)->Result<String,Error>{
    fs::create_dir_all(directory(root))?;
    for n in 0..16{
        let now=SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let id=hash(format!("{}-{now}-{n}",std::process::id()).as_bytes())[..8].to_uppercase();
        let dir=directory(root).join(&id);
        let mut builder=fs::DirBuilder::new();
        #[cfg(unix)] { use std::os::unix::fs::DirBuilderExt; builder.mode(0o700); }
        match builder.create(&dir){Err(e) if e.kind()==io::ErrorKind::AlreadyExists=>continue,res=>res?}
        private_write(dir.join("stdout.log"),out.as_bytes())?;
        private_write(dir.join("stderr.log"),err.as_bytes())?;
        // A result is published only after both streams and the commit marker are durable.
        let meta=json!({"id":id,"sessionId":"LAB","executable":"git","args":[sub],"exitCode":exit,"rawSha256":identity(out,err)});
        private_write(dir.join("metadata.json"),&serde_json::to_vec(&meta)?)?;
        return Ok(id);
    }
    Err("result collision".into())
}
pub fn recall(root:&Path,id:&str,stream:&str)->Result<(),Error>{
    if id.len()!=8||!id.bytes().all(|b|b.is_ascii_hexdigit())||!["stdout","stderr"].contains(&stream){return Err("invalid laboratory reference".into());}
    let dir=directory(root).join(id);
    let meta:Value=serde_json::from_slice(&fs::read(dir.join("metadata.json"))?)?;
    let out=bounded(fs::File::open(dir.join("stdout.log"))?)?;
    let err=bounded(fs::File::open(dir.join("stderr.log"))?)?;
    if meta["id"]!=id || meta["rawSha256"]!=identity(&out,&err){return Err("evidence integrity mismatch".into());}
    io::stdout().write_all(if stream=="stdout"{out.as_bytes()}else{err.as_bytes()})?;Ok(())
}
fn status(raw:&str)->Option<String>{
    let lines=raw.split('\n').collect::<Vec<_>>();
    let start=lines.iter().position(|l|*l=="Untracked files:")?;
    let first=(start+1..lines.len()).find(|&i|lines[i].starts_with('\t'))?;
    if lines[start+1..first].iter().any(|l|!l.trim().is_empty()&&!l.trim_start().starts_with('(')){return None;}
    let n=lines[first..].iter().take_while(|l|l.starts_with('\t')).count();
    if n<4{return None;}
    let header=format!("Untracked files ({n}; first and last shown):");
    Some([&lines[..start],&[header.as_str(),lines[first],lines[first+n-1]],&lines[first+n..]].concat().join("\n"))
}
static HUNK:LazyLock<Regex>=LazyLock::new(||Regex::new(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@").unwrap());
static CRITICAL:LazyLock<Regex>=LazyLock::new(||Regex::new(r"(?i)\b(conflict|warning|error|fatal|fixes|reverts|breaking change|sqlstate)\b").unwrap());
fn diff(raw:&str)->Option<String>{
    let lines=raw.split('\n').collect::<Vec<_>>();
    let mut out=Vec::new();let(mut i,mut old,mut new)=(0,0usize,0usize);let mut hunk=false;let mut folded=false;
    while i<lines.len(){
        let line=lines[i];
        if let Some(cap)=HUNK.captures(line){old=cap[1].parse().ok()?;new=cap[2].parse().ok()?;hunk=true;}
        else if line.starts_with("diff ")||line.starts_with("@@@"){hunk=false;}
        else if hunk&&line.starts_with(' '){
            let n=lines[i..].iter().take_while(|l|l.starts_with(' ')).count();
            if n>3 && !lines[i..i+n].iter().any(|l|CRITICAL.is_match(l)){
                out.push(line.to_string());out.push(format!("[context {} lines old {} new {}; raw {}..{}]",n-2,old+1,new+1,i+2,i+n-1));
                out.push(lines[i+n-1].to_string());folded=true;
            }else{out.extend(lines[i..i+n].iter().map(|l|l.to_string()));}
            i+=n;old+=n;new+=n;continue;
        }else if hunk && line.starts_with('+'){new+=1;}else if hunk && line.starts_with('-'){old+=1;}
        out.push(line.to_string());i+=1;
    }
    folded.then(||out.join("\n"))
}
pub fn run(args:&[String],count:impl Fn(&str)->usize)->Result<i32,Error>{
    let [policy,command,sub]=args else{return Err("expected memory|store git status|diff".into())};
    if command!="git"||!["status","diff"].contains(&sub.as_str())||!["memory","store"].contains(&policy.as_str()){return Err("unsupported native laboratory command".into());}
    let mut child=Command::new("git").arg(sub).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let out=child.stdout.take().unwrap();let err=child.stderr.take().unwrap();
    let (a,b,exit)=std::thread::scope(|scope|{
        let a=scope.spawn(||bounded(out));let b=scope.spawn(||bounded(err));let exit=child.wait();
        (a.join().unwrap(),b.join().unwrap(),exit)
    });
    let out=filters::redact(&a?);let err=filters::redact(&b?);let code=exit?.code().unwrap_or(1);
    let id=if policy=="store"{std::env::var_os("MANA_HOME").and_then(|root|persist(Path::new(&root),&out,&err,code,sub).ok())}else{None};
    let mut shown=out.clone();
    if let Some(id)=id.filter(|_|code==0 && err.is_empty()){
        let body=if sub=="status"{status(&out)}else{diff(&out)};
        if let Some(body)=body{
            let candidate=format!("[GIT] process_status=PASS exit_code=0 timed_out=false\n{body}\nresult={id}\n");
            if count(&candidate)<count(&out){shown=candidate;}
        }
    }
    io::stdout().write_all(shown.as_bytes())?;io::stderr().write_all(err.as_bytes())?;Ok(code)
}
