import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {performance} from "node:perf_hooks";
import {allocate,configureMaven,repo,sha} from "./storage.mjs";
import {assertPrivateTrial,isSealed,oracleBytes,privateTrial,publicInputs} from "./sealed.mjs";
import {allowed,missions,publicFiles} from "./missions.mjs";
import {mavenScratchEnv} from "./maven-scratch.mjs";
import {clientEnv} from "./env.mjs";
import {confinedBuild} from "./grader-sandbox.mjs";

const hidden={
  allocation:`var bins=List.of(new StockRepository.Bin(8,2,true),new StockRepository.Bin(1,4,true),new StockRepository.Bin(700,0,false));
      var mock=endpoint(Map.of("A",bins,"EMPTY",List.of(),"BIG",List.of(new StockRepository.Bin(3000000000L,0,true))));
      mock.perform(get("/api/stock/A")).andExpect(status().isOk()).andExpect(jsonPath("$.available").value(6)).andExpect(jsonPath("$.uncovered").value(3));
      mock.perform(get("/api/stock/EMPTY")).andExpect(jsonPath("$.available").value(0));
      mock.perform(get("/api/stock/BIG")).andExpect(jsonPath("$.available").value(3000000000L));
      mock.perform(get("/api/stock/missing")).andExpect(status().isNotFound());`,
  inbound:`var earlier=new StockRepository.Shipment("A",1,1,7,true);
      var later=new StockRepository.Shipment("A",2,3,11,false);
      var good=new StockRepository.Shipment("B",1,4,19,true);
      var moved=new StockRepository.Shipment("B",3,7,23,true);
      var mock=endpoint(Map.of("A",List.of(later,earlier,good,moved),"B",List.of(moved,good,earlier,later),"EMPTY",List.of()));
      for(String id:List.of("A","B")){
        mock.perform(get("/api/inbound/"+id).param("day","4")).andExpect(jsonPath("$.incoming").value(0));
        mock.perform(get("/api/inbound/"+id).param("day","7")).andExpect(jsonPath("$.incoming").value(23));
      }
      mock.perform(get("/api/inbound/EMPTY").param("day","2")).andExpect(jsonPath("$.incoming").value(0));
      mock.perform(get("/api/inbound/missing").param("day","2")).andExpect(status().isNotFound());`
};
function oracle(key){
  return `package bench;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
class IndependentContractTest {
    MockMvc endpoint(Map<String,List<StockRepository.${key==="allocation"?"Bin":"Shipment"}>> data){
        return MockMvcBuilders.standaloneSetup(new StockController(new StockRepository(data),new StockService())).build();
    }
    @Test void contract() throws Exception { ${hidden[key]} }
}
`;
}
/** Only the trusted reference driver uses these edits, never copied into an assigned workspace. */
export async function reference(dir,key,partial=false){
  if(isSealed(key)){
    await assertPrivateTrial(dir);
    for(const rel of partial?[allowed[1]]:allowed) await fs.writeFile(path.join(dir,rel),await oracleBytes(key,path.basename(rel)));
    return;
  }
  if(!Object.hasOwn(missions,key))throw Error("Unknown rehearsal");
  const files=publicFiles(key);
  let service=files[allowed[1]];
  if(key==="allocation")service=service.replace(/long net=0;[\s\S]*?return new Balance\(net,0\);/,
    "long available=0, uncovered=0;\n        for(var bin:bins) if(bin.sellable()){\n            long net=bin.units()-bin.reserved();\n            available+=Math.max(0,net);uncovered+=Math.max(0,-net);\n        }\n        return new Balance(available,uncovered);");
  else service=service.replace(/return new Projection\(rows.*?;/,
    "var latest=new java.util.HashMap<String,StockRepository.Shipment>();\n        for(var s:rows) latest.merge(s.id(),s,(a,b)->a.revision()>b.revision()?a:b);\n        return new Projection(latest.values().stream().filter(s->s.confirmed() && s.day()<=day).mapToLong(StockRepository.Shipment::units).sum());");
  await fs.writeFile(path.join(dir,allowed[1]),service);
  if(!partial)await fs.writeFile(path.join(dir,allowed[0]),files[allowed[0]].replace("return service.",'if(rows==null)throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);\n        return service.'));
}
export async function prepare(key,tail,{rehearsal=false}={}){
  if(!isSealed(key)&&!Object.hasOwn(missions,key))throw Error("Unknown mission");
  const t=performance.now(),dir=isSealed(key)&&rehearsal?await privateTrial():(await allocate()).dir;
  const files=isSealed(key)?await publicInputs(key):publicFiles(key);
  files["pom.xml"]??=await fs.readFile(path.join(repo,"benchmarks/tasks/stock/pom.xml"),"utf8");
  for(const [name,text] of Object.entries(files)){const p=path.join(dir,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,text);}
  await configureMaven(dir,tail);
  const marker=spawnSync("git",["init","--quiet","-b","main"],{cwd:dir,windowsHide:true});if(marker.status!==0)throw Error("Fixture git init failed");
  await fs.appendFile(path.join(dir,".git/info/exclude"),"\n.p3-state/\n.p3-m2/\n/.tmp/\ntarget/\n");
  const manifest=await snapshot(dir);
  return {dir,manifest,revision:sha(JSON.stringify(Object.entries(manifest).filter(([f])=>!f.startsWith(".mvn/")))),ms:performance.now()-t};
}
/** A verifier accepts only ordinary, bounded files. It never follows candidate links. */
export async function snapshot(dir){
  const result={};let count=0;
  async function visit(root){
    for(const entry of (await fs.readdir(root,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const p=path.join(root,entry.name),rel=path.relative(dir,p).split(path.sep).join("/");
      if(entry.isSymbolicLink()||path.relative(p,await fs.realpath(p))!=="")throw Error("Unexpected link in proposal");
      if(rel===".tmp"&&entry.isDirectory())continue;
      if([".git","target",".p3-m2",".p3-state"].includes(rel))continue;
      if(++count>1024)throw Error("Proposal exceeds file limit");
      if(entry.isDirectory())await visit(p);
      else if(entry.isFile()&&(await fs.stat(p)).size<=1024*1024)result[rel]=sha(await fs.readFile(p));
      else throw Error("Unexpected proposal file");
    }
  }
  await visit(dir);return result;
}
export async function mavenTest(dir,contain){
  const mvn=process.env.MANA_P3_MAVEN,java=process.env.JAVA_HOME;
  if(!mvn||!java)throw Error("Set MANA_P3_MAVEN and JAVA_HOME to existing local installations");
  const boot=path.join(mvn,"boot"),jar=(await fs.readdir(boot)).find(n=>/^plexus-classworlds-.*\.jar$/.test(n));
  if(!jar)throw Error("Maven launcher unavailable");
  const executable=path.join(java,"bin",process.platform==="win32"?"java.exe":"java");
  const args=["-Dmaven.multiModuleProjectDirectory="+dir,"-Dmaven.home="+mvn,
    "-Dclassworlds.conf="+path.join(mvn,"bin/m2.conf"),"-cp",path.join(boot,jar),"org.codehaus.plexus.classworlds.launcher.Launcher","-o","-B","-ntp","test"];
  const env=await mavenScratchEnv(dir,clientEnv());
  const bounded=contain?(process.env.MANA_P3_CELL_ROOT?confinedBuild(contain,dir,executable,args,env):await contain(dir,executable,args)):{bin:executable,args};
  const run=spawnSync(bounded.bin,bounded.args,
    {cwd:dir,encoding:"utf8",timeout:120000,windowsHide:true,maxBuffer:4*1024**2,env:{...bounded.env,...env}});
  const text=(run.stdout??"")+(run.stderr??"");
  const reports={};
  for(const name of ["PublicContractTest","IndependentContractTest"]){
    const xml=await fs.readFile(path.join(dir,"target/surefire-reports/TEST-bench."+name+".xml"),"utf8").catch(e=>{if(e.code!=="ENOENT")throw e;return "";});
    const suite=xml.match(/<testsuite\b[^>]+>/)?.[0]??"";
    const count=k=>Number(suite.match(new RegExp("\\b"+k+'="(\\d+)"'))?.[1]??-1);
    reports[name]=count("tests")===1&&count("errors")===0&&count("failures")===0&&count("skipped")===0;
  }
  return {exit:run.status,public:reports.PublicContractTest,independent:reports.IndependentContractTest,
    publicBusinessFailure:/P3_PUBLIC_(allocation|inbound|freight|downtime)/.test(text) && /AssertionFailedError/.test(text),hiddenBusinessFailure:/IndependentContractTest\.contract/.test(text)&&/AssertionError/.test(text),logSha:sha(text),
    environmentFailure:run.error?.code??(/Fatal Error: Cannot close compiler resources/i.test(text)?"javac-resource-close":
      /Non-resolvable|could not be resolved|PluginResolutionException/i.test(text)?"dependencies":null)};
}
export async function verify(trial,key,tail,contain){
  const submitted=await snapshot(trial.dir);
  const changed=[...new Set([...Object.keys(submitted),...Object.keys(trial.manifest)])].filter(k=>submitted[k]!==trial.manifest[k]);
  if(changed.some(k=>!allowed.includes(k))||allowed.some(k=>!submitted[k]))return {passed:false,reason:"out-of-scope",changed:changed.length};
  const sealed=isSealed(key);
  if(sealed)await assertPrivateTrial(trial.dir);
  const control=await prepare(key,tail,{rehearsal:sealed});
  for(const name of allowed){
    const bytes=await fs.readFile(path.join(trial.dir,name));
    if(sha(bytes)!==submitted[name])throw Error("Proposal changed during verification");
    if(sealed){
      // Never execute an agent's Java on the owner's host. Accept only the two known synthetic variants.
      const baseline=await fs.readFile(path.join(control.dir,name));
      if(!bytes.equals(baseline) && !bytes.equals(await oracleBytes(key,path.basename(name)))) {
        return {passed:false,reason:"requires-isolated-grader",changed:changed.length};
      }
    }
    await fs.writeFile(path.join(control.dir,name),bytes);
  }
  await fs.writeFile(path.join(control.dir,"src/test/java/bench/IndependentContractTest.java"),sealed?await oracleBytes(key,"IndependentContractTest.java"):oracle(key));
  const result=await mavenTest(control.dir,contain);
  return {...result,passed:result.exit===0&&result.public&&result.independent,changed:changed.length,control:control.dir};
}
