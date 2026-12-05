/** Offline qualification with the P2.0b inventory, oracle, permissions and immutable masked evidence. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {inventory,lockEnvironment,folderBytes} from "./offline-replay.mjs";
import {installAblations} from "./replay/ablation.mjs";
import {prepare} from "./replay/measure.mjs";

async function qualify(manifest) {
  const restore=lockEnvironment(),loader=installAblations();
  try {
    const {materialize,simulate}=await import("./replay/engines.mjs");
    const parent=path.resolve(".mana-replay"), snapshot=await inventory(manifest,{expectedFiles:9});
    const root=await fs.mkdtemp(path.join(parent,"p2-completion-"));
    const report={version:1,files:snapshot.files,sessions:[],scope:"local cold replay, measured once in a fresh home per variant"};
    const write=()=>fs.writeFile(path.join(root,"aggregate.json"),JSON.stringify(report,null,2));
    for(const [index,s] of snapshot.sessions.entries()){
      const input=await prepare(s);
      if(!input.observations)continue;
      const dir=path.join(root,"s"+index),project=path.join(dir,"project");
      const disk=await fs.statfs(root);assert.ok(disk.bsize*disk.bavail>10*1024**3,"Disk floor");
      await fs.mkdir(path.join(project,".git"),{recursive:true});
      const source=await materialize(s,dir),row={index,observations:input.observations,visible:input.textTokens,eligible:input.eligible,arms:{}};
      report.sessions.push(row);
      for(const [arm,scenario,grouped] of [
        ["N","none",false],["M","targeted",false],["H","targeted",false],["H","targeted",true],
        ["H","none",false],["H","canonical",false],["noHistory","none",false],["noCodec","none",false],["fixed","none",false]
      ]){
        const id=[arm,scenario,grouped?"group":"single"].join("-"),cpu=process.cpuUsage();
        const result=await simulate(s,{root:path.join(dir,id),project,source,arm,scenario,grouped});
        const used=process.cpuUsage(cpu);
        row.arms[id]={...result,cpuMs:(used.user+used.system)/1000};
        await write();
        console.log("Session",index,"completed",id);
      }
    }
    assert.equal(report.sessions.length,4);
    assert.equal(report.sessions.reduce((a,s)=>a+s.observations,0),4399);
    assert.equal(report.sessions.reduce((a,s)=>a+s.visible,0),4113707);
    report.logicalBytes=await folderBytes(root);
    report.complete=true;
    await write();
    console.log("Qualified aggregates",path.basename(root));
  } finally {loader.deregister();restore();}
}
try{if(process.argv.length!==3)throw Error("One explicit manifest required");await qualify(process.argv[2]);}
catch(error){console.error("Qualification failed",error.code??error.name);process.exitCode=1;}
