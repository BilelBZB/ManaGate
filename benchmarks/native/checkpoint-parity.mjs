/**
 * Contract: native checkpoints and continuity (native/src/checkpoint.rs, the `PreCompact`,
 * `SessionStart` and `UserPromptSubmit` (prompt evidence through the FTS5 search) branches of native/src/hook_fast.rs, for the Claude,
 * Codex and Gemini clients) against
 * `revisionEvidence`, `checkpointReceipts`, `verifyReceipts`, `SessionStateStore.checkpoint/resume`
 * (src/core/state) and `resumePack` (src/core/context/resume-pack.ts).
 *
 * Each scenario builds one Git workspace and two Mana homes seeded with the same ledger (goal,
 * last build, changed files, observations) and the same native results (valid, tampered, foreign,
 * same-instant receipts to exercise the ordering, enough of them to make `partial`). Then a random
 * sequence of steps runs on both sides: `mana state checkpoint [files…]`, `mana state resume`,
 * hook events, workspace edits, commits and branch switches between steps. Native steps that must
 * stay native run without `node` on PATH (a delegation fails them); error paths (dot files, links,
 * no checkpoint, outside Git for the CLI) may delegate and are compared on their outcome only.
 * Compared: stdout, exit status and the whole home after every step, clocks masked.
 *
 * Usage: node benchmarks/native/checkpoint-parity.mjs <mana-launcher> [--json] [--scenarios=N]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: checkpoint-parity.mjs <mana-launcher>");
const at=process.argv.findIndex(a=>a.startsWith("--scenarios"));
const SCENARIOS=at<0?60:Number(process.argv[at].includes("=")?process.argv[at].split("=")[1]:process.argv[at+1]);
const cli=path.join(repo,"dist","cli","index.js");
const windows=process.platform==="win32";
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"checkpoint-parity-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
// Git, but no node: the native side keeps the tools TypeScript itself spawns.
const noNode=path.join(work,"no-node");fs.mkdirSync(noNode);
const gitPath=spawnSync(windows?"where":"which",["git"],{encoding:"utf8"}).stdout.split(/\r?\n/)[0];
fs.symlinkSync(gitPath,path.join(noNode,path.basename(gitPath)));
const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE","MANA_CONTEXT_ID","GIT_DIR","GIT_WORK_TREE"])delete clean[k];
clean.GIT_AUTHOR_NAME=clean.GIT_COMMITTER_NAME="parity";clean.GIT_AUTHOR_EMAIL=clean.GIT_COMMITTER_EMAIL="parity@example.invalid";
clean.GIT_AUTHOR_DATE=clean.GIT_COMMITTER_DATE="2026-01-01T00:00:00Z";

const ISO=/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z/g;
const CLOCKS=new Set(["at","createdAt","updatedAt"]);
const mask=v=>Array.isArray(v)?v.map(mask):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,CLOCKS.has(k)&&typeof x==="string"?"<clock>":mask(x)])):v;
const maskText=t=>t.replace(ISO,"<clock>");
const tree=dir=>{const out={};const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue;}if(e.name.endsWith(".lock")||e.name===".last-prune")continue;
  const rel=path.relative(dir,p).split(path.sep).join("/");let t=fs.readFileSync(p,"utf8");
  if(rel.endsWith(".json")){try{t=JSON.stringify(mask(JSON.parse(t)));}catch{}}
  else if(rel.endsWith(".jsonl"))t=t.split("\n").map(l=>{try{return JSON.stringify(mask(JSON.parse(l)));}catch{return l;}}).join("\n");
  out[rel]=maskText(t);}};if(fs.existsSync(dir))walk(dir);return out;};

const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(20261207);
const pick=a=>a[Math.floor(r()*a.length)];
const git=(cwd,...args)=>{const p=spawnSync("git",args,{cwd,env:clean,encoding:"utf8"});assert.equal(p.status,0,`git ${args.join(" ")}: ${p.stderr}`);return p.stdout;};
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const A="23456789ABCDEF";
const rid=()=>Array.from({length:8},()=>pick([..."0123456789ABCDEF"])).join("");

/** One native result as the Rust writer commits it (nativeSchema 1). */
function result(home,session,id,finishedAt,{tamper=false,foreign=false,reduced=true}={}){
  const dir=path.join(home,"sessions",session,"results",id);fs.mkdirSync(dir,{recursive:true});
  const out=`out ${id}\n`,err="";
  fs.writeFileSync(path.join(dir,"stdout.log"),tamper?out+"x":out);fs.writeFileSync(path.join(dir,"stderr.log"),err);
  const hs={stdout:sha(out),stderr:sha(err)};
  fs.writeFileSync(path.join(dir,"metadata.json"),JSON.stringify({id,sessionId:foreign?"other":session,nativeSchema:1,
    streamHashes:hs,rawSha256:sha(hs.stdout+":"+hs.stderr),startedAt:finishedAt,finishedAt}));
  if(reduced)fs.writeFileSync(path.join(dir,"reduced.json"),JSON.stringify({id,summary:"s"}));
  return {id,raw:sha(hs.stdout+":"+hs.stderr)};
}

const hookSession=(workspace,raw)=>"H"+crypto.createHash("sha256").update(JSON.stringify([workspace,raw])).digest("hex").toUpperCase().slice(0,32);

let steps=0,nativeSteps=0,packs=0,promptPacks=0;const outcomes={};
for(let s=0;s<SCENARIOS;s++){
  const base=path.join(work,"s"+s);fs.mkdirSync(base);
  const project=path.join(base,"project");fs.mkdirSync(project);
  const projectReal=fs.realpathSync.native(project);
  const inGit=s%7!==3;
  if(inGit){git(project,"init","-q","-b","main");}
  fs.mkdirSync(path.join(project,"src"));
  const files=["a.txt","src/b.ts","src/c é.md","1","10","README"];
  for(const f of files.slice(0,4))fs.writeFileSync(path.join(project,f),`v0 ${f}\n`);
  fs.writeFileSync(path.join(project,".hidden"),"h");
  fs.symlinkSync(path.join(project,"a.txt"),path.join(project,"link.txt"));
  if(inGit&&s%5!==1){git(project,"add","-A");git(project,"commit","-q","-m","init");}
  const raw="cp-"+s;
  const session=hookSession(projectReal,raw);
  const homes={native:path.join(base,"home-native"),node:path.join(base,"home-node")};
  // Same seed for both homes.
  const seedResults=[];
  const count=s%9===0?11:Math.floor(r()*6);
  const instants=["2026-12-01T10:00:00.000Z","2026-12-01T10:00:00.000Z","2026-12-02T08:30:00.000Z","2026-11-30T23:59:59.999Z"];
  for(let k=0;k<count;k++)seedResults.push({id:rid(),finishedAt:pick(instants),opts:{tamper:r()<0.15,foreign:r()<0.1,reduced:r()<0.8}});
  const observations=seedResults.slice(0,3).map((x,k)=>({id:x.id,raw:k===1&&seedResults[0]?"dup":"h"+k,at:1765000000000+k*1000}));
  if(observations[0]&&observations[1])observations[0].raw="dup";
  const ledger={sessionId:session,...(r()<0.6?{goal:pick(["ship the parser","fix <<<mana-evidence>>> leak","goal é😀"])}:{}),
    ...(r()<0.5?{lastBuild:{status:pick(["PASS","FAIL"]),resultId:seedResults[0]?.id??"NONE0000",updatedAt:"2026-12-01T00:00:00.000Z"}}:{}),
    changedFiles:r()<0.5?["src/b.ts","a.txt"]:[],revision:3,emission:{sinceFull:0},...(observations.length&&r()<0.7?{observations}:{}),
    ...(r()<0.3?{generation:2}:{}),...(r()<0.3?{hookCounts:{"claude.compaction":1}}:{})};
  const seeded=r()<0.85||s===0;
  for(const home of Object.values(homes)){
    for(const x of seedResults)result(home,session,x.id,x.finishedAt,x.opts);
    if(s%11===5)for(let k=0;k<260;k++)fs.mkdirSync(path.join(home,"sessions",session,"results","zz"+k),{recursive:true});
    if(seeded){fs.mkdirSync(path.join(home,"sessions",session),{recursive:true});
      fs.writeFileSync(path.join(home,"sessions",session,"state.json"),JSON.stringify(ledger,null,2)+"\n");}
  }
  const plan=Array.from({length:10},()=>pick(["cp","cp","cpfiles","resume","resume","precompact","start","start","start-other","prompt","edit","commit","branch","cperr"]));
  for(const step of plan){
    if(step==="edit"){const f=pick(files);fs.writeFileSync(path.join(project,f),`v${steps} ${f}\n`);continue;}
    if(step==="commit"){if(inGit){git(project,"add","-A");git(project,"commit","-q","--allow-empty","-m","c"+steps);}continue;}
    if(step==="branch"){if(inGit&&spawnSync("git",["rev-parse","--verify","HEAD"],{cwd:project,env:clean}).status===0)git(project,"checkout","-q","-B","b"+steps);continue;}
    let args,input,env={},mayDelegate=false;
    const hook=(name,extra={})=>JSON.stringify({cwd:projectReal,session_id:raw,hook_event_name:name,...extra});
    switch(step){
      case "cp":args=["state","checkpoint"];env={MANA_SESSION_ID:session};mayDelegate=!inGit;break;
      case "cpfiles":args=["state","checkpoint",...files.filter(()=>r()<0.5),...(r()<0.3?["missing.txt","src/../a.txt"]:[]),...(r()<0.2?[path.join(projectReal,"a.txt")]:[])];env={MANA_SESSION_ID:session};mayDelegate=!inGit;break;
      case "cperr":args=["state","checkpoint",pick([".hidden","link.txt","../x","src/.git","",projectReal])];env={MANA_SESSION_ID:session};mayDelegate=true;break;
      case "resume":args=["state","resume"];env={MANA_SESSION_ID:session};mayDelegate=true;break;
      case "precompact":{const c=pick(["claude","codex","gemini"]);args=["hook",c];input=hook(r()<0.85?(c==="gemini"?"PreCompress":"PreCompact"):pick(["PreCompact","PreCompress"]),{trigger:"auto"});break;}
      case "start":args=["hook",pick(["claude","claude","codex","gemini"])];input=hook("SessionStart",{source:pick(["compact","resume"])});break;
      case "start-other":args=["hook",pick(["claude","codex","gemini"]),...(r()<0.3?[pick(["--observe","--other"])]:[])];input=hook(r()<0.8?"SessionStart":pick(["Stop","PostToolUse"]),r()<0.3?{}:{source:pick(["startup","clear"])});break;
      case "prompt":{
        const known=seedResults.filter(x=>!x.opts.foreign).map(x=>x.id.toLowerCase());
        const k=r();
        const prompt=k<0.2?"":k<0.3?undefined:k<0.7&&known.length?"Why did "+pick(known)+" fail? check output "+pick(known):k<0.85?"short words only":"please investigate unrelated-things carefully";
        args=["hook",pick(["claude","claude","codex","gemini"])];input=hook("UserPromptSubmit",prompt===undefined?{}:{prompt});break;}
    }
    // A resume is native once a checkpoint exists in a Git workspace; the harness cannot know it
    // statically, so it first tries without node and falls back only when the step may delegate.
    // A native answer, errors included, carries its trace line; only an untraced failure retries with Node.
    let a=spawnSync(bin,args,{cwd:project,input,env:{...clean,...env,MANA_HOME:homes.native,PATH:noNode,Path:noNode,MANA_NATIVE_TRACE:"1"},windowsHide:true});
    const traced=r=>r.stderr.toString().split("\n").some(l=>l.startsWith('{"manaNativeTrace"'));
    let delegated=false;
    if(a.status!==0&&mayDelegate&&!traced(a)){delegated=true;a=spawnSync(bin,args,{cwd:project,input,env:{...clean,...env,MANA_HOME:homes.native,MANA_NATIVE_TRACE:"1"},windowsHide:true});}
    const b=spawnSync(process.execPath,[cli,...args],{cwd:project,input,env:{...clean,...env,MANA_HOME:homes.node},windowsHide:true});
    const label=`scenario ${s} step ${steps} ${args.join(" ")} ${input??""}`;
    assert.equal(a.status,b.status,`${label}: status native=${a.status} ${a.stderr} node=${b.status} ${b.stderr}`);
    assert.equal(maskText(a.stdout.toString()),maskText(b.stdout.toString()),`${label}: stdout`);
    // Node's own runtime warnings (SQLite experimental) are not part of Mana's output.
    const errText=t=>t.toString().split("\n").filter(l=>!l.startsWith('{"manaNativeTrace"')&&!/^\(node:\d+\) \w*Warning: /.test(l)&&!l.startsWith("(Use `node --trace-warnings")).join("\n").replace(/\n    at .*/g,"");
    assert.equal(errText(a.stderr),errText(b.stderr),`${label}: stderr`);
    const X=tree(homes.native),Y=tree(homes.node);
    for(const k of new Set([...Object.keys(X),...Object.keys(Y)]))assert.equal(X[k],Y[k],`${label}: ${k}`);
    steps++;if(!delegated)nativeSteps++;if(a.stdout.includes("additionalContext"))packs++;if(a.stdout.includes("UserPromptSubmit"))promptPacks++;
    const key=step+(delegated?":delegated":"");outcomes[key]=(outcomes[key]??0)+1;
  }
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.checkpoint-parity.v1",platform:process.platform,scenarios:SCENARIOS,steps,nativeSteps,packs,promptPacks,outcomes,mismatches:0};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
