/**
 * Contract: native Adaptive engine-cost feedback (native/src/engine_cost.rs) against
 * `engineScope`, `expectedCost`, `decisionFor` and `recordEngineCost`
 * (src/core/context/engine-cost.ts) and `workspaceKey` (src/core/state/session.ts).
 *
 * Inputs (seeded):
 *  - collation: random keys over the key alphabet `[A-Za-z0-9_.:/-]` and realistic row keys,
 *    compared with `String.prototype.localeCompare` (ICU, default locale);
 *  - workspaces: nested directories with `.git` as a directory or a file, none at all, relative
 *    paths with `..` and trailing separators;
 *  - books: valid, expired, wrong version, over 128 rows, over 512 KiB, malformed JSON, invalid
 *    rows and samples (negative, fractional, unsafe numbers, long keys), unknown members, duplicate
 *    keys; scopes under every eligibility rule and environment switch (`MANA_CONTEXT_MODE`,
 *    `MANA_ENGINE_FEEDBACK=fixed`);
 *  - costs and decisions for every engine, recalled or not, exploring or not;
 *  - event sequences (deliveries, repeated deliveries, recalls of known and unknown samples,
 *    invalid receipts and values) replayed on two copies of the same book with a frozen clock that
 *    repeats instants, so that ties on `at` exercise the `localeCompare` order. Files are compared
 *    byte for byte after every event.
 *
 * Usage: node benchmarks/native/engine-cost-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: engine-cost-parity.mjs <mana-launcher>");
const imp=p=>import(new URL("file://"+path.join(root,"dist",...p.split("/")).split(path.sep).join("/")).href);
const {engineScope,expectedCost,decisionFor,recordEngineCost,ENGINE_POLICY}=await imp("core/context/engine-cost.js");
const {workspaceKey}=await imp("core/state/session.js");
const {ResultStore}=await imp("core/storage/store.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??300);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"engine-cost-parity-"));
const realNow=Date.now;
let clock=realNow();
Date.now=()=>clock;

const child=spawn(launcher,["internal","engine-cost"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
const ask=async req=>{child.stdin.write(JSON.stringify(req)+"\n");return JSON.parse((await lines.next()).value);};
const mismatches=[];const record=m=>{if(mismatches.length<50)mismatches.push(m);else mismatches.length++;};
const stats={collations:0,workspaces:0,scopes:0,scopesWithRows:0,fileChanges:0,tiedRows:0,costs:0,decisions:0,events:0,writes:0};

// 1. Collation of row keys.
const alphabet="_-:./0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const engines=["full","reference","delta","spans","unchanged","table","raw","diagnostics","pack"];
const kinds=["GENERIC","MAVEN","GIT","NPM","SEARCH","Generic","git.status","x-y_z"];
const realKey=r=>kinds[Math.floor(r()*kinds.length)]+":"+Math.floor(r()*20)+":"+(r()<0.5?"cli":r()<0.5?"mcp":"CLI")+"/"+engines[Math.floor(r()*engines.length)];
{const r=rng(5);
  for(let i=0;i<20000;i++){
    const word=()=>Array.from({length:1+Math.floor(r()*10)},()=>alphabet[Math.floor(r()*alphabet.length)]).join("");
    const a=r()<0.5?word():realKey(r),b=r()<0.3?a.slice(0,-1)+alphabet[Math.floor(r()*alphabet.length)]:r()<0.5?word():realKey(r);
    stats.collations++;
    const want=Math.sign(a.localeCompare(b)),got=(await ask({op:"compare",a,b})).order;
    if(want!==got)record({kind:"collation",a,b,want,got});
  }}

// 2. Workspace keys.
const tree=path.join(work,"tree");
fs.mkdirSync(path.join(tree,"repo","sub","deep"),{recursive:true});fs.mkdirSync(path.join(tree,"repo",".git"));
fs.mkdirSync(path.join(tree,"wt","pkg"),{recursive:true});fs.writeFileSync(path.join(tree,"wt",".git"),"gitdir: elsewhere\n");
fs.mkdirSync(path.join(tree,"plain","a"),{recursive:true});
const cwds=[path.join(tree,"repo"),path.join(tree,"repo","sub","deep"),path.join(tree,"repo","sub","deep","..","..","sub")+path.sep,path.join(tree,"wt","pkg"),
  path.join(tree,"plain","a"),path.join(tree,"plain","a","."),path.relative(process.cwd(),path.join(tree,"plain","a"))];

// 3. Books, scopes, costs and decisions.
const homeJs=path.join(work,"home-js"),homeRs=path.join(work,"home-rs");
function sample(r,i){
  const s={id:"S"+Math.floor(r()*99)+"/R"+i,raw:Math.floor(r()*5000),delivered:Math.floor(r()*800),envelope:Math.floor(r()*40),recall:Math.floor(r()*300)};
  const p=r();
  if(p<0.03)s.raw=-1;else if(p<0.06)s.recall=1.5;else if(p<0.08)delete s.id;else if(p<0.1)s.extra={x:1};
  return s;
}
function book(r,group){
  const p=r();
  if(p<0.03)return "{not json";
  if(p<0.05)return JSON.stringify({version:"engine0",rows:[]});
  const n=p<0.07?129:Math.floor(r()*12);
  const rows=Array.from({length:n},(_,i)=>{
    const key=r()<0.7?group+"/"+engines[Math.floor(r()*engines.length)]:realKey(r);
    const row={key,observations:1+Math.floor(r()*30),raw:Math.floor(r()*1e5),delivered:Math.floor(r()*1e4),recall:Math.floor(r()*500),envelope:Math.floor(r()*300),
      at:clock-Math.floor(r()*(r()<0.1?20:2)*86400_000),recent:Array.from({length:Math.floor(r()*(r()<0.1?6:5))},(_,j)=>sample(r,j))};
    const q=r();
    if(q<0.03)row.observations=0;else if(q<0.05)row.key="k".repeat(170);else if(q<0.07)row.at=2**60;else if(q<0.1)row.note="kept";
    return row;
  });
  let text=JSON.stringify({version:ENGINE_POLICY,rows,extra:true},null,r()<0.5?2:0);
  if(r()<0.02)text+=" ".repeat(520*1024);
  return text;
}
const writeBook=(home,project,text)=>{const f=path.join(home,"workspaces",project,"engine-cost.json");fs.mkdirSync(path.dirname(f),{recursive:true});if(text===undefined)fs.rmSync(f,{force:true});else fs.writeFileSync(f,text);return f;};
/** The contract's own reading of `projectKey`: nearest enclosing `.git` file or directory. */
function projectOf(cwd){
  let dir=path.resolve(cwd);
  for(;;){
    if(fs.existsSync(path.join(dir,".git")))return workspaceKey(dir);
    const parent=path.dirname(dir);
    if(parent===dir)return workspaceKey(cwd);
    dir=parent;
  }
}
const same=(a,b)=>Object.is(a,b)||a===b;

const storeJs=new ResultStore(homeJs);
for(let c=0;c<generated;c++){
  const r=rng(c+77);
  clock=realNow()-Math.floor(r()*1000);
  const cwd=cwds[Math.floor(r()*cwds.length)];
  const kind=kinds[Math.floor(r()*kinds.length)];
  const rawTokens=Math.floor(r()*(r()<0.3?300:100000)),returned=Math.floor(r()*(r()<0.3?80:3000));
  const source=r()<0.45?"cli":r()<0.9?"mcp":"internal";
  const args=[r()<0.2?"status":"log"];
  const mode=r()<0.1?(r()<0.5?"reduce":"minimal"):undefined,feedback=r()<0.08?"fixed":undefined;
  const structured=r()<0.3;
  const project=projectOf(cwd);
  const group=[kind,Math.floor(Math.log2(1+rawTokens)),source].join(":");
  // The same book in both homes (absent in one case in ten).
  const text=r()<0.1?undefined:book(r,group);
  for(const home of [homeJs,homeRs])writeBook(home,project,text);
  if(mode)process.env.MANA_CONTEXT_MODE=mode;else delete process.env.MANA_CONTEXT_MODE;
  if(feedback)process.env.MANA_ENGINE_FEEDBACK=feedback;else delete process.env.MANA_ENGINE_FEEDBACK;
  const result={kind,status:"PASS",integrity:structured?{structured:true}:undefined,returnedTokenEstimate:returned,rawTokenEstimate:rawTokens};
  const execution={source,args,cwd};
  stats.scopes++;
  const want=await engineScope(storeJs,result,execution);
  const got=(await ask({op:"scope",home:homeJs,cwd,kind,structured,returned,raw:rawTokens,source,arg0:args[0],mode,feedback,now:clock})).scope;
  if(JSON.stringify(want??null)!==JSON.stringify(got)){record({c,kind:"scope",want:JSON.stringify(want??null).slice(0,400),got:JSON.stringify(got).slice(0,400)});continue;}
  if(want?.rows.length)stats.scopesWithRows++;
  if(c%7===0){stats.workspaces++;const k=(await ask({op:"workspace",cwd})).key;if(want&&k!==want.project)record({kind:"workspace",cwd,want:want.project,got:k});}
  for(const engine of engines){
    for(const recalled of [false,true]){
      const body=Math.floor(r()*2000),cold=r()<0.5?0:Math.floor(r()*256)*(r()<0.5?0.65:0.2);
      stats.costs++;
      const w=expectedCost(want,engine,body,cold,recalled),g=(await ask({op:"cost",scope:want??null,engine,body,cold,recalled})).cost;
      if(!same(w,g))record({c,kind:"cost",engine,recalled,want:w,got:g});
      stats.decisions++;
      const wd=decisionFor(want,engine,rawTokens,w),gd=(await ask({op:"decision",scope:want??null,engine,raw:rawTokens,score:w})).decision;
      if(JSON.stringify(wd??null)!==JSON.stringify(gd))record({c,kind:"decision",want:wd,got:gd});
    }
  }
  // 4. Event sequences on both copies of the same book.
  if(!want||want.fixed||c%2)continue;
  let previous=fs.existsSync(path.join(homeJs,"workspaces",want.project,"engine-cost.json"))?fs.readFileSync(path.join(homeJs,"workspaces",want.project,"engine-cost.json"),"utf8"):null;
  for(let e=0;e<12;e++){
    if(r()<0.5)clock+=Math.floor(r()*3); // instants repeat: ties on `at`
    const engine=engines[Math.floor(r()*engines.length)];
    const receipt=r()<0.9?{project:want.project,group:want.group,engine,version:ENGINE_POLICY}:
      [{project:"XYZ",group:want.group,engine,version:ENGINE_POLICY},{project:want.project,group:"bad group",engine,version:ENGINE_POLICY},
       {project:want.project,group:want.group,engine:"other",version:ENGINE_POLICY},{project:want.project,group:want.group,engine,version:"old"}][Math.floor(r()*4)];
    const id="S1/R"+Math.floor(r()*6);
    const event=r()<0.4?{recall:r()<0.05?-3:Math.floor(r()*200)}:{raw:Math.floor(r()*4000),delivered:r()<0.05?2.5:Math.floor(r()*600),envelope:Math.floor(r()*30)};
    stats.events++;
    await recordEngineCost(storeJs,receipt,id,event);
    await ask({op:"record",home:homeRs,receipt,id,event,now:clock});
    const fj=path.join(homeJs,"workspaces",want.project,"engine-cost.json"),fr=path.join(homeRs,"workspaces",want.project,"engine-cost.json");
    const a=fs.existsSync(fj)?fs.readFileSync(fj,"utf8"):null,b=fs.existsSync(fr)?fs.readFileSync(fr,"utf8"):null;
    stats.writes++;
    if(a!==previous){stats.fileChanges++;const rows=JSON.parse(a).rows;stats.tiedRows+=rows.filter((x,i)=>i&&x.at===rows[i-1].at).length;}
    previous=a;
    if(a!==b){record({c,e,kind:"record",event,receipt,want:String(a).slice(0,500),got:String(b).slice(0,500)});break;}
  }
}
child.stdin.end();await new Promise(r=>child.on("close",r));
Date.now=realNow;
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.engine-cost-parity.v1",platform:process.platform,...stats,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,4))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"engine cost parity mismatches");
