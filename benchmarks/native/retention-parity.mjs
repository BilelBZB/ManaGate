/**
 * Contract: native proof-store retention (native/src/retention.rs) against `pruneManaStore`
 * (src/core/storage/retention.ts, which also runs `pruneEngineCosts`).
 *
 * Seeded synthetic stores (sessions, results of various sizes and ages, live and expired leases,
 * malformed lease names, empty sessions, engine-cost files old and recent) are built twice and
 * pruned once by each implementation; the remaining trees must be identical. Ages stay far from
 * the thresholds so the two clocks cannot disagree.
 *
 * Usage: node benchmarks/native/retention-parity.mjs <mana-launcher> [--stores=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: retention-parity.mjs <mana-launcher>");
const {pruneManaStore}=await import(new URL("file://"+path.join(root,"dist","core","storage","retention.js").split(path.sep).join("/")).href);
const stores=Number(/^--stores=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--stores="))??"")?.[1]??60);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"retention-parity-"));
const DAY=86_400_000,now=Date.now();
const id=r=>Array.from({length:8},()=>"0123456789ABCDEFGHJKMNPQRSTVWXYZ"[Math.floor(r()*32)]).join("");
const tree=dir=>{const out=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){const p=path.join(d,e.name);
  out.push(path.relative(dir,p).split(path.sep).join("/")+(e.isDirectory()?"/":""));if(e.isDirectory())walk(p);}};if(fs.existsSync(dir))walk(dir);return out;};
let removedTotal=0;const mismatches=[];
for(let n=0;n<stores;n++){
  const r=rng(n+11);
  const spec=[];
  const sessions=1+Math.floor(r()*4);
  for(let s=0;s<sessions;s++){
    const name="S"+s;
    const results=Math.floor(r()*8);
    for(let k=0;k<results;k++){
      const rid=id(r),ageDays=[0.01,1,5,13,20,40][Math.floor(r()*6)]+r()*0.2,size=Math.floor(r()*40_000);
      spec.push({kind:"result",session:name,rid,mtime:now-ageDays*DAY-k*1000,size});
      if(r()<0.25)spec.push({kind:"lease",session:name,name:rid+"."+String(now+(r()<0.5?DAY:-DAY))});
    }
    if(r()<0.2)spec.push({kind:"lease",session:name,name:"bad-name.123"});
    if(r()<0.2)spec.push({kind:"lease",session:name,name:id(r)+"."+String(now+DAY)}); // lease without result
    if(r()<0.15)spec.push({kind:"empty",session:name});
  }
  for(let w=0;w<Math.floor(r()*3);w++)spec.push({kind:"cost",dir:Array.from({length:16},()=>"0123456789abcdef"[Math.floor(r()*16)]).join(""),ageDays:r()<0.5?30:1});
  if(r()<0.3)spec.push({kind:"cost",dir:"NOT-HEX",ageDays:30});
  const maxAge=[14,7,30][Math.floor(r()*3)],maxSize=[2*1024**3,60_000,150_000,10_000][Math.floor(r()*4)];
  const homes=[path.join(work,n+"-ts"),path.join(work,n+"-rs")];
  for(const home of homes){
    for(const item of spec){
      if(item.kind==="result"){const d=path.join(home,"sessions",item.session,"results",item.rid);fs.mkdirSync(d,{recursive:true});
        fs.writeFileSync(path.join(d,"stdout.log"),Buffer.alloc(item.size,97));fs.writeFileSync(path.join(d,"metadata.json"),"{}");
        const t=new Date(item.mtime);fs.utimesSync(d,t,t);}
      else if(item.kind==="lease"){const d=path.join(home,"sessions",item.session,"leases");fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,item.name),"");}
      else if(item.kind==="empty")fs.mkdirSync(path.join(home,"sessions",item.session,"results"),{recursive:true});
      else {const d=path.join(home,"workspaces",item.dir);fs.mkdirSync(d,{recursive:true});const f=path.join(d,"engine-cost.json");fs.writeFileSync(f,"{}");
        const t=new Date(now-item.ageDays*DAY);fs.utimesSync(f,t,t);}
    }
  }
  const before=tree(homes[0]).length;
  await pruneManaStore(homes[0],{maxAgeDays:maxAge,maxSizeBytes:maxSize});
  const rs=spawnSync(launcher,["internal","prune",homes[1],String(maxAge),String(maxSize)],{encoding:"utf8",windowsHide:true});
  assert.equal(rs.status,0,rs.stderr);
  const a=tree(homes[0]),b=tree(homes[1]);
  removedTotal+=before-a.length;
  try{assert.deepEqual(b,a);}catch{mismatches.push({n,maxAge,maxSize,onlyTs:a.filter(x=>!b.includes(x)),onlyRust:b.filter(x=>!a.includes(x))});break;}
}
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.retention-parity.v1",platform:process.platform,stores,entriesRemoved:removedTotal,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches)console.error(JSON.stringify(m).slice(0,1200));
assert.equal(mismatches.length,0,"retention parity mismatches");
assert.ok(removedTotal>0,"the stores must exercise eviction");
