/** Reconcile the current private aggregates with the pinned stdin-only RTK run on identical masked inputs. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {pipeArgs} from "./rtk-offline-replay.mjs";
const json=async p=>JSON.parse(await fs.readFile(p,"utf8"));
const readNames=async dir=>(await fs.readdir(dir)).sort();

async function review(current,previous,reference){
  const root=await fs.realpath(".mana-replay");
  const checked=async (name,pattern)=>{
    assert.ok(pattern.test(name));
    const dir=await fs.realpath(path.join(root,name));
    assert.equal(path.dirname(dir),root);return dir;
  };
  const cur=await checked(current,/^p2-completion-[a-zA-Z0-9]+$/),prev=await checked(previous,/^run-[a-zA-Z0-9]+$/),ref=await checked(reference,/^rtk-run-[a-zA-Z0-9]+$/);
  const a=await json(path.join(cur,"aggregate.json")),b=await json(path.join(prev,"report.json")),r=await json(path.join(ref,"report.json"));
  assert.ok(a.complete&&a.files===9&&r.version==="0.49.0"&&r.comparator==="stdin-only"&&r.guards.fingerprintsEqual&&r.guards.temporaryDirectoryRemoved);
  assert.equal(r.rows.length,b.sessions.length);
  const rows=[],sums={},times={},baseline=a.sessions.reduce((n,s)=>n+s.visible,0);
  let paired=0,stages=0;
  for(const s of a.sessions){
    const idx=s.index,old=b.sessions[idx],rtk=r.rows[idx];
    assert.ok(JSON.stringify(old.input)===JSON.stringify(rtk.input));
    assert.equal(s.visible,old.input.textTokens);assert.equal(s.eligible,old.input.eligible);
    const dirs=[path.join(cur,"s"+idx),path.join(prev,"session-"+idx)];
    const evidence=dirs.map(d=>path.join(d,"evidence","sessions","EVIDENCE","results"));
    const names=await readNames(evidence[0]);assert.deepEqual(names,await readNames(evidence[1]));
    for(const id of names){
      assert.ok(/^[A-F0-9]{8}$/.test(id));
      for(const f of ["stdout.log","stderr.log"]){
        const [fresh,prior]=await Promise.all(evidence.map(d=>fs.readFile(path.join(d,id,f))));
        assert.ok(fresh.equals(prior),"Physical input changed");
      }
      const m=await Promise.all(dirs.map((d,i)=>json(path.join(d,...(i?[]:["H-targeted-single"]),"H","targeted","sessions","COLD","results",id,"metadata.json"))));
      const target=m.map(x=>pipeArgs({exe:x.executable,args:x.args}));
      assert.ok(JSON.stringify(target[0])===JSON.stringify(target[1]),"RTK filter changed");
      if(target[0])stages++;
      paired++;
    }
    const arms={...s.arms,R:{metrics:rtk.metrics},priorH:{metrics:old.arms["H/targeted/cold"]}};
    const totals={};
    for(const [key,{metrics,runtime,cpuMs}] of Object.entries(arms)){
      const sum=sums[key]??={};
      for(const [metric,value] of Object.entries(metrics))if(typeof value==="number")sum[metric]=(sum[metric]??0)+value;
      totals[key]=metrics.total;
      if(runtime)(times[key]??=[]).push({...runtime,cpuMs});
    }
    rows.push({index:idx,observations:s.observations,eligible:s.eligible,tokens:s.visible,totals});
  }
  assert.equal(stages,r.stages);
  const summary=Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,{...v,netPercent:100*(1-v.total/baseline),grossPercent:100*(1-v.delivered/baseline)}]));
  return {version:1,baseline,rows,paired,stages,rtk:r.version,summary,times,logicalBytes:a.logicalBytes};
}
try{
  if(process.argv.length!==5)throw Error("Expected current replay, previous paired Mana and RTK directories");
  console.log(JSON.stringify(await review(...process.argv.slice(2)),null,2));
}catch(error){console.error("Receipt reconciliation failed:",error.code??error.name,error.message?.startsWith("Physical")?"input changed":"");process.exitCode=1;}
