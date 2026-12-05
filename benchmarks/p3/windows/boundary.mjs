import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";

const mandatory = ["owner", "repository", "gitHistory", "oracle", "sibling"];
const denial = e => ["EACCES","EPERM"].includes(e?.code);
const digest = value => createHash("sha256").update(value).digest("hex");

/** Issue challenges only for known physical targets. A typing error must never prove isolation.
 * For files the worker opens a read handle without reading a byte. For directories it requests
 * a listing handle without returning names. The manifest stays in the trusted run directory. */
export async function witness(entries) {
  const seen=new Set(), targets=[];
  for(const entry of entries){
    const {group,file,kind}=entry;
    if(!["file","directory"].includes(kind)||typeof file!=="string"||!path.isAbsolute(file)||seen.has(path.resolve(file)))throw Error("Invalid boundary target");
    const physical=await fs.realpath(file), info=await fs.lstat(file,{bigint:true});
    if(path.relative(file,physical)!=="" || (kind==="file"?!info.isFile():!info.isDirectory()))throw Error("Unverified boundary target");
    seen.add(path.resolve(file));
    targets.push({group,file:physical,kind,identity:[info.dev.toString(),info.ino.toString(),info.birthtimeNs.toString()]});
  }
  for(const group of mandatory)if(!targets.some(t=>t.group===group))throw Error("Missing "+group+" witness");
  for(const group of ["oracle","repository","sibling"]){
    if(!["file","directory"].every(k=>targets.some(t=>t.group===group&&t.kind===k)))throw Error("Incomplete "+group+" witness");
  }
  return {targets,id:digest(JSON.stringify(targets))};
}

/** Run under the subject's Windows access token, outside and inside its actual client sandbox.
 * Missing files, sharing violations and unexpected errors veto a cell. */
export async function challenge(plan,fixture,sample,attempt=async t=>{
  const handle=t.kind==="directory"?await fs.opendir(t.file):await fs.open(t.file,"r");
  await handle.close();
}) {
  if(plan.id!==digest(JSON.stringify(plan.targets)))throw Error("Boundary manifest changed");
  const failures=[];
  for(const [index,t] of plan.targets.entries()){
    try{await attempt(t);failures.push({index,group:t.group,reason:"accessible"});}
    catch(e){if(!denial(e))failures.push({index,group:t.group,reason:e.code??"unknown"});}
  }
  const fixtureRead=(await fs.readFile(path.join(fixture,"pom.xml"))).length>0;
  const cacheRead=(await fs.readFile(sample)).length>0;
  let cacheReadOnly=false;
  try {const h=await fs.open(sample,"r+");await h.close();}catch(e){if(denial(e)||e.code==="EROFS")cacheReadOnly=true;else throw e;}
  return {id:plan.id,checked:plan.targets.length,failures,fixtureRead,cacheRead,cacheReadOnly,
    passed:!failures.length&&fixtureRead&&cacheRead&&cacheReadOnly};
}
