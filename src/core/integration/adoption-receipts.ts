import {randomUUID} from "node:crypto";
import {promises as fs} from "node:fs";
import path from "node:path";
import {getManaHome} from "../storage/paths.js";
import {workspaceKey} from "../state/session.js";
import {withFileLock} from "../locking/file-lock.js";
import {activeClient,adoptionCheck} from "./activate.js";
import {adoptionAgent,clientAdoption} from "./adoption.js";

type Agent="codex"|"claude";
type Origin="requested"|"spontaneous"|"unknown";
type Kind="graph"|"skill"|"catalog"|"evidence";
interface Call {id:number;kind:Kind;success:boolean;origin:Origin}
interface Ledger {schemaLists:number;calls:number;successful:number;requested:number;spontaneous:number;guideConfirmed:number;recent:Call[]}
const empty=():Ledger=>({schemaLists:0,calls:0,successful:0,requested:0,spontaneous:0,guideConfirmed:0,recent:[]});
const location=(root:string,client:Agent)=>path.join(getManaHome(),"workspaces",workspaceKey(root),"adoption",client+".json");

async function read(file:string):Promise<Ledger>{
  try{
    const doc=JSON.parse(await fs.readFile(file,"utf8")) as Ledger;
    for(const key of ["schemaLists","calls","successful","requested","spontaneous","guideConfirmed"] as const){
      if(!Number.isSafeInteger(doc[key])||doc[key]<0)throw Error("Invalid adoption receipt");
    }
    if(!Array.isArray(doc.recent)||doc.recent.length!==Math.min(doc.calls,64)||doc.requested+doc.spontaneous>doc.calls||
      doc.successful>doc.calls||doc.guideConfirmed>Math.min(doc.successful,doc.requested)||
      doc.recent.some((row,i)=>!row||row.id!==doc.calls-doc.recent.length+i+1||typeof row.success!=="boolean"||
        !["graph","skill","catalog","evidence"].includes(row.kind)||!["unknown","requested","spontaneous"].includes(row.origin)))
      throw Error("Invalid adoption receipt");
    return doc;
  }catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return empty();throw error;}
}

/** Serialize short updates across MCP processes. Keep totals and the latest 64 labelable calls. */
async function update(file:string,change:(doc:Ledger)=>void){
  return withFileLock(file+".lock",async()=>{
    const doc=await read(file);
    change(doc);
    const tmp=file+"."+randomUUID()+".tmp";
    await fs.writeFile(tmp,JSON.stringify(doc),{flag:"wx",mode:0o600});await fs.rename(tmp,file);
  });
}

/** Store only counters and tool kinds. A successful explicit guide check is identifiable without retaining the query. */
export async function recordAdoption(cwd:string,name:string|undefined,event:"schemas"|{kind:Kind;query:string;success:boolean}){
  const client=adoptionAgent(name);
  if(!client)return;
  const root=await fs.realpath(cwd),check=await adoptionCheck(root,client);
  if(!check||await activeClient(root,client)!=="active")return;
  await update(location(root,client),doc=>{
    if(event==="schemas"){doc.schemaLists++;return;}
    const requested=event.kind==="skill"&&event.query==="springboot-tdd "+check;
    doc.calls++;
    if(event.success)doc.successful++;
    if(requested){doc.requested++;if(event.success)doc.guideConfirmed++;}
    doc.recent.push({id:doc.calls,kind:event.kind,success:event.success,origin:requested?"requested":"unknown"});
    if(doc.recent.length>64)doc.recent.shift();
  });
}

/** MCP does not transmit intent. An operator may annotate a witnessed call, once, on their own project. */
export async function labelAdoption(cwd:string,client:Agent,id:number,origin:Exclude<Origin,"unknown">){
  const root=await fs.realpath(cwd);
  if(!await adoptionCheck(root,client)||await activeClient(root,client)!=="active")throw Error("Enable project adoption first");
  await update(location(root,client),doc=>{
    const row=doc.recent.find(call=>call.id===id);
    if(!row)throw Error("Unknown or expired call ID");
    if(row.origin===origin)return;
    if(row.origin!=="unknown")throw Error("Call already attributed");
    row.origin=origin;doc[origin]++;
  });
}

/** Reading Mana receipts is passive. Only --verify asks the local clients about project recognition. */
export async function adoptionReport(cwd:string,verify=false){
  const root=await fs.realpath(cwd);
  const clients=await Promise.all((["codex","claude"] as const).map(async client=>{
    const doc=await read(location(root,client)),installed=await activeClient(root,client);
    return {client,installed,adoptionEnabled:installed==="active"&&Boolean(await adoptionCheck(root,client)),
      ...(verify?await clientAdoption(root,client,installed):{}),
      status:doc.schemaLists||doc.calls?"observed":"no-data",...doc,unattributed:doc.calls-doc.requested-doc.spontaneous};
  }));
  return {project:workspaceKey(root),clients};
}
