import type {RenderWorker} from "../native-worker.js";
import {collectNativeReports,type CapturedReport} from "./native-collect.js";
import path from "node:path";
import {promises as fs} from "node:fs";
import {createHash} from "node:crypto";
import {XMLParser,XMLValidator} from "fast-xml-parser";
import type {CommandExecution} from "../../domain/types.js";
import {redactSensitiveText} from "../../core/redaction/value.js";

const parser=new XMLParser({ignoreAttributes:false,attributeNamePrefix:"@",trimValues:false,parseTagValue:false,processEntities:true});
const list=(v:unknown):unknown[]=>v===undefined?[]:Array.isArray(v)?v:[v];
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==="object"?v as Record<string,unknown>:{};
const clean=(v:unknown)=>typeof v==="string"?redactSensitiveText(v):"";
export interface TestCase {id:string;outcome:"passed"|"skipped"|"failure"|"error";type:string;message:string;detail:string}
export interface Suite {partial:boolean;tests:number;failures:number;errors:number;skipped:number;cases:TestCase[]}
interface FileMark {stamp:string;mtime:number;size:number;modifiedNs:string}
const mark=(s:import("node:fs").BigIntStats):FileMark=>({stamp:[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join("/"),mtime:Number(s.mtimeNs)/1e6,size:Number(s.size),modifiedNs:String(s.mtimeNs)});

/** Ignore linked and generated trees. Capture metadata before execution to reject unchanged XML even with a future mtime. */
export async function reportFiles(root:string){
  const files=new Map<string,FileMark>();
  let unreadable=0,overflow=false;
  async function entries(dir:string){
    try{return await fs.readdir(dir,{withFileTypes:true});}
    catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")unreadable++;return [];}
  }
  async function walk(dir:string,depth:number):Promise<void>{
    for(const entry of await entries(dir)){
      if(overflow)return;
      if(!entry.isDirectory()||entry.name.startsWith(".")||["node_modules","dist","build","out","coverage"].includes(entry.name))continue;
      const full=path.join(dir,entry.name);
      if(entry.name!=="target"){if(depth<24)await walk(full,depth+1);else unreadable++;continue;}
      for(const reportDir of await entries(full)){
        if(!reportDir.isDirectory()||!["surefire-reports","failsafe-reports"].includes(reportDir.name))continue;
        const folder=path.join(full,reportDir.name);
        for(const entry of await entries(folder)){
          if(!entry.isFile()||!/^TEST-.*\.xml$/i.test(entry.name))continue;
          if(files.size>=4096){overflow=true;unreadable++;files.clear();return;}
          const file=path.join(folder,entry.name);
          try{files.set(file,mark(await fs.lstat(file,{bigint:true})));}catch{unreadable++;}
        }
      }
    }
  }
  await walk(root,0);return {files,unreadable};
}
function suite(node:unknown):Suite{
  const s=object(node);
  function count(key:string):number{
    const v=s["@"+key];if(v===undefined&&key!=="tests")return 0;
    if(typeof v!=="string"||!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error("invalid count");
    return Number(v);
  }
  const tests=count("tests"),failures=count("failures"),errors=count("errors"),skipped=count("skipped");
  const cases:TestCase[]=list(s.testcase).map(v=>{
    const c=object(v),outcome=Object.hasOwn(c,"error")?"error":Object.hasOwn(c,"failure")?"failure":Object.hasOwn(c,"skipped")?"skipped":"passed";
    const detail=c[outcome],attrs=object(detail);
    return {id:[clean(c["@classname"]),clean(c["@name"])].filter(Boolean).join("."),outcome,type:clean(attrs["@type"]),message:clean(attrs["@message"]),detail:clean(typeof detail==="string"?detail:attrs["#text"])};
  });
  const counts=([["failure","failures",failures],["error","errors",errors],["skipped","skipped",skipped]] as const).map(([outcome,key,reported])=>{
    const listed=cases.filter(c=>c.outcome===outcome).length;
    return {value:Math.max(reported,listed),conflict:s["@"+key]!==undefined && reported!==listed,missing:s["@"+key]===undefined};
  });
  const partial=cases.length!==tests || cases.some(c=>!c.id) || counts.reduce((n,c)=>n+c.value,0)>tests || counts.some(c=>c.conflict || (c.missing && cases.length<tests));
  return {tests,failures:counts[0]!.value,errors:counts[1]!.value,skipped:counts[2]!.value,cases,partial};
}
/** Keep the canonical JSON field order shared with existing receipt hashes. */
function canonicalSuites(suites:Suite[]):Suite[]{
  return suites.map(({tests,failures,errors,skipped,cases,partial})=>({
    tests,failures,errors,skipped,
    cases:cases.map(({id,outcome,type,message,detail})=>({id:clean(id),outcome,type:clean(type),message:clean(message),detail:clean(detail)})),partial,
  }));
}

class NativeQualificationError extends Error {}

/** Project a frozen report in the TypeScript fallback. */
function projectReport(xml:string):Suite[] {
  if(XMLValidator.validate(xml)!==true)throw Error("unusable XML");
  const root=parser.parse(xml);
  return list(root.testsuite??root.testsuites?.testsuite).map(suite);
}

export function causeLines(detail:string){
  return detail.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).filter((s,i)=>(i===0||/^(?:Caused by:|Suppressed:|Causé par\s*:)|\b(?:SQLSTATE|ORA-\d+)/i.test(s)));
}
/** Archive a redacted projection. System properties, arbitrary XML attributes and embedded process output stay out of agent-facing storage. */
export async function collectReports(execution:CommandExecution,before?:Awaited<ReturnType<typeof reportFiles>>,binary?:string,worker?:RenderWorker){
  const index:{number:number;source:string;state:string;xmlSha256?:string;sha256?:string}[]=[];
  const total={tests:0,failures:0,errors:0,skipped:0};
  const failed:TestCase[]=[];let stale=0,invalid=0,valid=0,partial=0;
  let captured:Map<string,CapturedReport>|undefined;
  let scan:Awaited<ReturnType<typeof reportFiles>>={files:new Map(),unreadable:0};
  if(execution.captureOrigin!=="client"){
    if(worker){
      try{
        const native=await collectNativeReports(execution.cwd,worker);
        scan.unreadable=native.unreadable;
        for(const [file,row] of native.files){
          const stat=await fs.lstat(file,{bigint:true}).catch(()=>undefined);
          if(!stat || !stat.isFile() || String(stat.mtimeNs)!==row.modifiedNs || (row.changedNs!==null && String(stat.ctimeNs)!==row.changedNs) || Number(stat.size)!==row.size){
            // A changed or vanished native report cannot certify the build.
            row.suites=null;
            scan.files.set(file,{stamp:"changed",mtime:Infinity,size:row.size,modifiedNs:""});
          }else scan.files.set(file,mark(stat));
        }
        captured=native.files;
      }catch(error){if(binary)throw new NativeQualificationError(String(error));}
    }
    if(!captured)scan=await reportFiles(execution.cwd);
  }
  const unreadable=scan.unreadable+(before?.unreadable??0);
  let projected=0;
  const pending:{number:number;data:string}[]=[];
  const archive=path.join(path.dirname(execution.stdoutPath),"reports");
  for(const [file,m] of [...scan.files].sort(([a],[b])=>a.localeCompare(b))){
    if(before?before.files.get(file)?.stamp===m.stamp:m.mtime<Date.parse(execution.startedAt)){stale++;continue;}
    const number=index.length+1,source=clean(path.relative(execution.cwd,file).split(path.sep).join("/"));
    let xmlSha256:string|undefined,suites:Suite[];
    try{
      const native=captured?.get(file);
      if(native){
        xmlSha256=native.xmlSha256??undefined;
        if(!native.suites || !xmlSha256)throw Error("unusable native report");
        suites=canonicalSuites(native.suites);
      }else{
        if(m.size>16*1024*1024)throw Error("size");
        const actual=await fs.realpath(file);
        if(path.relative(path.join(await fs.realpath(execution.cwd),path.relative(execution.cwd,file)),actual)!=="")throw Error("linked");
        const bytes=await fs.readFile(file);xmlSha256=createHash("sha256").update(bytes).digest("hex");
        const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);if(mark(await fs.lstat(file,{bigint:true})).stamp!==m.stamp||/<!DOCTYPE/i.test(xml))throw Error("unusable");
        suites=projectReport(xml);
      }
      if(!suites.length)throw Error("no test suite");
    }catch{invalid++;index.push({number,source,state:"unusable",xmlSha256});continue;}
    if(!captured){
      projected+=Buffer.byteLength(JSON.stringify(suites));
      if(projected>8*1024*1024){
        return {total:{tests:0,failures:0,errors:0,skipped:0},failed:[],stale,valid:0,invalid,partial:0,unreadable:unreadable+1,index:[],indexHash:undefined};
      }
    }
    const data=JSON.stringify({source,xmlSha256,suites})+"\n",sha256=createHash("sha256").update(data).digest("hex");
    pending.push({number,data});
    index.push({number,source,state:"captured",xmlSha256,sha256});valid++;
    for(const s of suites){if(s.partial)partial++;for(const k of ["tests","failures","errors","skipped"] as const)total[k]+=s[k];failed.push(...s.cases.filter(c=>c.outcome==="failure"||c.outcome==="error"));}
  }
  let indexHash:string|undefined;
  if(index.length){
    await fs.mkdir(archive,{recursive:true});
    for(const report of pending)await fs.writeFile(path.join(archive,report.number+".json"),report.data,{mode:0o600});
    const data=JSON.stringify(index)+"\n";indexHash=createHash("sha256").update(data).digest("hex");
    await fs.writeFile(path.join(archive,"index.json"),data,{mode:0o600});
  }
  return {total,failed,stale,valid,invalid,partial,unreadable,index,indexHash};
}
