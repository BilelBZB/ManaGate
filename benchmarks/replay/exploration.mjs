import path from "node:path";
import {hash} from "./transcript.mjs";

const reading=new Set(["cat","type","get-content","gc"]);
const searching=new Set(["rg","grep","find","ls","get-childitem","select-string","fd"]);
const fileOptions=new Set(["-literalpath","-path","-raw"]);
const countOptions=new Set(["-totalcount","-first","-last","-tail","-head","-skip"]);

/** A lexical file identity may be compared, never opened. Reject variables, globs and expressions. */
function identity(file,cwd){
  if(typeof file!=="string"||!file||/[\0\n$*?`{}]/.test(file))return null;
  const os=/^[a-z]:|\\/i.test((cwd||"")+file)?path.win32:path.posix;
  if(!os.isAbsolute(file)&&!os.isAbsolute(cwd||""))return null;
  const resolved=os.resolve(cwd||os.sep,file);
  return hash(os===path.win32?resolved.toLowerCase():resolved);
}
function literal(argv,cwd){
  const cmd=path.win32.basename(argv[0]||"").replace(/\.exe$/i,"").toLowerCase();
  if(searching.has(cmd))return {type:"search"};
  if(!reading.has(cmd))return null;
  let candidate=null;
  for(let i=1;i<argv.length;i++){
    const token=argv[i],flag=token.toLowerCase();
    if(fileOptions.has(flag))continue;
    if(countOptions.has(flag)&&/^\d+$/.test(argv[i+1]||"")){i++;continue;}
    if(token.startsWith("-")||candidate!==null)return {type:"read"};
    candidate=token;
  }
  return {type:"read",target:identity(candidate,cwd),java:/\.java$/i.test(candidate||"")};
}
/** A single read piped through literal line windows is identifiable; mixed command output is not apportioned. */
export function explorationOf(e){
  if(e.fileRead)return {type:"read",target:identity(e.fileRead,e.cwd),java:/\.java$/i.test(e.fileRead)};
  if(!e.shell)return null;
  if(Array.isArray(e.cmd))return literal(e.cmd,e.cwd);
  const command=(e.cmd||"").trim();
  if(/[\n;&`$()<>]/.test(command))return null;
  const [first,...rest]=command.split("|");
  if(rest.some(s=>!/^\s*(?:select-object|select)\s+(?:(?:-first|-last|-skip)\s+\d+\s*)+$/i.test(s)))return null;
  const tokens=first.match(/"[^"]*"|'[^']*'|[^\s'"]+/g);
  if(!tokens||tokens.join(" ")!==first.trim().replace(/\s+/g," "))return null;
  return literal(tokens.map(t=>t.replace(/^(["'])(.*)\1$/,"$2")),e.cwd);
}
export function explorationTotals(session){
  const seen=new Set(),r={reads:0,searches:0,tokens:0,readTokens:0,searchTokens:0,repeatedReads:0,repeatedTokens:0,javaReads:0,javaTokens:0,repeatedJavaTokens:0};
  for(const e of session.events.filter(e=>e.type==="observation")){
    const match=explorationOf(e);if(!match)continue;
    const tokens=e.sourceTokens;r.tokens+=tokens;
    if(match.type==="search"){r.searches++;r.searchTokens+=tokens;continue;}
    r.reads++;r.readTokens+=tokens;
    if(match.java){r.javaReads++;r.javaTokens+=tokens;}
    if(match.target&&seen.has(match.target)){r.repeatedReads++;r.repeatedTokens+=tokens;if(match.java)r.repeatedJavaTokens+=tokens;}
    if(match.target)seen.add(match.target);
  }
  return r;
}
