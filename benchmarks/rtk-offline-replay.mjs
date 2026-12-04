/** Separate RTK 0.49.0 stdin comparator. Never imported by the no-child Mana runner. */
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
import {inventory} from "./offline-replay.mjs";
import {prepare,armTotals,charge,scoreFacts,observationText} from "./replay/measure.mjs";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

const destination=fileURLToPath(new URL("../.mana-replay/",import.meta.url));
const filters=new Set(["tsc","pytest","ctest","rg","grep","find","phpunit","mypy","vitest"]);

/** Only constant filter names reach argv. Explicit output formats retain their original bytes. */
export function pipeArgs(e){
  if(e.args.some(s=>/^(?:--(?:format|pretty|porcelain|null|json|xml|name-only|name-status|raw|numstat|stat|files|files-with-matches)(?:=|$)|-[z0])/.test(s)))return null;
  if(e.exe==="git" && ["log","diff","status"].includes(e.args[0]))return ["pipe","-f","git-"+e.args[0]];
  return filters.has(e.exe)?["pipe","-f",e.exe]:["pipe"];
}

/** Fingerprint the documented RTK locations, including SQLite sidecars at explicit DB paths. */
function usualLocations(){
  const env=process.env,home=os.homedir();
  const roots=[env.APPDATA,env.LOCALAPPDATA,env.XDG_DATA_HOME||path.join(home,".local","share"),
    env.XDG_CONFIG_HOME||path.join(home,".config"),env.XDG_CACHE_HOME||path.join(home,".cache"),
    env.XDG_STATE_HOME||path.join(home,".local","state")].filter(Boolean).map(p=>path.join(p,"rtk"));
  if(process.platform==="darwin")for(const p of ["Application Support","Caches","Preferences"])roots.push(path.join(home,"Library",p,"rtk"));
  if(env.RTK_TEE_DIR)roots.push(env.RTK_TEE_DIR);
  for(const db of [env.RTK_DB_PATH,env.RTK_RECALL_DB].filter(Boolean))for(const suffix of ["","-wal","-shm","-journal"])roots.push(db+suffix);
  return [...new Set(roots.map(p=>path.resolve(p)))].sort();
}
async function fingerprint(roots){
  const digest=createHash("sha256");let files=0;
  async function visit(p){
    let st;
    try{st=await fs.lstat(p,{bigint:true});}catch(e){if(e.code==="ENOENT"){digest.update(JSON.stringify([p,"absent"]));return;}throw e;}
    if(st.isSymbolicLink()||await fs.realpath(p)!==p)throw Error("Ambiguous RTK data path");
    digest.update(JSON.stringify([p,String(st.mtimeNs),String(st.size)]));
    if(st.isDirectory()){for(const name of (await fs.readdir(p)).sort())await visit(path.join(p,name));}
    else if(st.isFile()){files++;for await(const chunk of createReadStream(p))digest.update(chunk);}
    else throw Error("Unexpected RTK data object");
  }
  for(const root of roots)await visit(root);
  return {digest:digest.digest("hex"),files,locations:roots.length};
}
function isolatedEnv(root){
  const env=Object.fromEntries(["SystemRoot","WINDIR","SystemDrive"].flatMap(k=>process.env[k]?[[k,process.env[k]]]:[]));
  return {...env,PATH:"",HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,XDG_CONFIG_HOME:root,XDG_DATA_HOME:root,
    XDG_CACHE_HOME:root,XDG_STATE_HOME:root,TEMP:root,TMP:root,TMPDIR:root,CLAUDE_CONFIG_DIR:root,RTK_TELEMETRY_DISABLED:"1",
    RTK_DB_PATH:path.join(root,"history.db"),RTK_RECALL_DB:path.join(root,"recall.db"),RTK_RECALL:"0",RTK_TEE:"0",RTK_TEE_DIR:root,NO_COLOR:"1"};
}
async function removeOwnTemp(root,parent){
  const actual=await fs.realpath(root);
  if(actual!==root||path.dirname(actual)!==parent||!/^rtk-private-[A-Za-z0-9]{6}$/.test(path.basename(actual)))throw Error("Unexpected cleanup path");
  await fs.rm(actual,{recursive:true});
}

/** Version and probe are checked before any real input. The surrounding host must block network. */
export async function compareRTK(manifest,bin){
  bin=await fs.realpath(path.resolve(bin));await fs.mkdir(destination,{recursive:true});
  const parent=await fs.realpath(destination),roots=usualLocations(),before=await fingerprint(roots);
  const tmp=await fs.mkdtemp(path.join(parent,"rtk-private-")),env=isolatedEnv(tmp);
  const invoke=(args,input)=>spawnSync(bin,args,{cwd:tmp,env,input,encoding:"utf8",shell:false,windowsHide:true,timeout:15000,maxBuffer:16*1024**2});
  const rows=[],latencies=[];
  let stages=0;
  try{
    const version=invoke(["--version"],"");
    if(version.status!==0||version.stdout.trim()!=="rtk 0.49.0")throw Error("Unexpected RTK version");
    if(invoke(["pipe"],"offline probe\n").status!==0||(await fingerprint(roots)).digest!==before.digest)throw Error("Isolation preflight failed");
    const data=await inventory(manifest,{expectedFiles:9});
    for(const [index,s] of data.sessions.entries()){
      const input=await prepare(s),t=armTotals(),routes={},times=[];
      for(const e of s.events.filter(e=>e.type==="observation")){
        const parts=e.eligible&&e.parts?e.parts:[e],rendered=[];
        let changed=false,route="unchanged";
        for(const part of parts){
          let value=part.body??part.wire;
          const args=e.eligible?pipeArgs(part):null;
          if(args){
            const start=performance.now(),proc=invoke(args,value);times.push(performance.now()-start);stages++;
            if(proc.status===0&&typeof proc.stdout==="string"){value=proc.stdout;changed=true;route=args[2]??"auto";}
            else route="failed-native-fallback";
          }
          rendered.push(value);
        }
        const text=changed?rendered.join("\n"):observationText(e);
        const wire=changed?await countTokens(e.parts?e.frameParts(rendered):e.frame(text)):e.rawTokens;
        const body=changed?await countTokens(text):e.sourceTokens;
        if(e.parts&&e.eligible)route="split";
        t.observations++;t.delivered+=wire;t.bodyTokens+=body;t.envelopeTokens+=wire-body;charge(t,wire,e.exposure);
        scoreFacts(t,e,text);
        const bucket=t.byFamily[e.family]??={observations:0,tokens:0,estimatedCumulative:0};
        bucket.observations++;bucket.tokens+=wire;bucket.estimatedCumulative+=wire*e.exposure.turns;
        routes[route]=(routes[route]??0)+1;
      }
      t.total=t.delivered;t.estimatedUncached=t.cumulative-t.estimatedCached-t.unknownCache;
      rows.push({index,input,provider:s.provider,metrics:t,routes});latencies.push(...times);
    }
  }finally{
    await removeOwnTemp(tmp,parent);
    if((await fingerprint(roots)).digest!==before.digest)throw Error("RTK data changed outside isolation");
  }
  const out=await fs.mkdtemp(path.join(parent,"rtk-run-"));
  await fs.writeFile(path.join(out,"report.json"),JSON.stringify({version:"0.49.0",comparator:"stdin-only",rows,stages,
    guards:{checkedLocations:before.locations,checkedFiles:before.files,fingerprintsEqual:true,temporaryDirectoryRemoved:true}},null,2));
  latencies.sort((a,b)=>a-b);
  await fs.writeFile(path.join(out,"runtime.json"),JSON.stringify({calls:stages,p50Ms:latencies[Math.ceil(stages*.5)-1]??null,p95Ms:latencies[Math.ceil(stages*.95)-1]??null,
    parentPeakRssKiB:process.resourceUsage().maxRSS}));
  return out;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{if(process.argv.length!==4)throw Error("Expected explicit manifest and binary");
    console.log("RTK aggregate .mana-replay/"+path.basename(await compareRTK(process.argv[2],process.argv[3]))+"/report.json");
  }catch(e){console.error("RTK comparator stopped ("+(e.code??e.name)+"); private data withheld.");process.exitCode=1;}
}
