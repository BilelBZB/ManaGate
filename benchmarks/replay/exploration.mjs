import path from "node:path";
import {createHash} from "node:crypto";

const reads=new Set(["cat","type","get-content","gc","head","tail","nl","sed"]);
const searches=new Set(["rg","grep","select-string","get-childitem","ls","find","fd"]);
const exe=v=>path.win32.basename(v??"").toLowerCase().replace(/\.exe$/,"");
const windows=new Set(["powershell","pwsh"]),unix=new Set(["sh","bash"]);
function identity(file,cwd){
  if(!file||/[\0\n*?]/.test(file))return null;
  const os=/^[a-z]:|\\/i.test((cwd||"")+file)?path.win32:path.posix;
  if(!os.isAbsolute(file)&&!os.isAbsolute(cwd||""))return null;
  const p=os.resolve(cwd||os.sep,file);
  return createHash("sha256").update(os===path.win32?p.toLowerCase():p).digest("hex");
}
/** Tokenize for measurement only. Retain active separators; quoted pipes and semicolons are data. */
export function tokenize(command,ps){
  const segments=[];let args=[],word="",open="",started=false,uncertain=false;
  const emit=()=>{if(started)args.push(word);word="";started=false;};
  const segment=sep=>{emit();if(args.length)segments.push({args,sep,uncertain});args=[];uncertain=false;};
  for(let i=0;i<command.length;i++){
    const c=command[i];
    if((ps?c===String.fromCharCode(96):c==="\\")&&open!=="'"){
      if(i+1<command.length){word+=command[++i];started=true;}else uncertain=true;
    }else if(open){
      if(c===open){
        if(ps&&open==="'"&&command[i+1]==="'"){word+="'";i++;}else open="";
      }else{if(open==='"'&&c==="$")uncertain=true;word+=c;}
    }else if(c==='"'||c==="'"){open=c;started=true;}
    else if(c==="|"||c===";"||c==="&"||c==="\n"){const sep=command[i+1]===c&&(c==="|"||c==="&")?c+command[++i]:c;segment(sep);}
    else if(/\s/.test(c))emit();
    else if(c==="#"&&!started){const end=command.indexOf("\n",i);if(end<0)break;i=end-1;}
    else {if(/[\$<>(){}]/.test(c))uncertain=true;word+=c;started=true;}
  }
  if(open)uncertain=true;
  segment("");return segments;
}
function windowArgs(argv){
  const result={};for(let i=1;i<argv.length;i+=2){
    const flag=argv[i].toLowerCase();if(!["-first","-last","-skip"].includes(flag)||!/^\d+$/.test(argv[i+1]??""))return;
    if(flag in result)return;result[flag]=Number(argv[i+1]);
  }
  return Object.keys(result).length?result:undefined;
}
function literal(argv,cwd){
  const name=exe(argv[0]);
  if(searches.has(name)){
    if(name==="find"&&argv.some(v=>["-exec","-execdir","-delete","-ok","-okdir"].includes(v)))return {type:"mixed",certainty:"probable"};
    return {type:"search"};
  }
  if(!reads.has(name))return null;
  const operands=[];let first,last,skip=0,range=null,supported=true;
  for(let i=1;i<argv.length;i++){
    let t=argv[i],flag=t.toLowerCase();
    if(name==="sed"&&flag==="-n"){
      const m=/^(\d+)(?:,(\d+))?p$/.exec(argv[++i]??"");if(!m)return null;
      range=[+m[1],+(m[2]??m[1])];continue;
    }
    if(["-path","-literalpath","-raw","--"].includes(flag))continue;
    if(["head","tail"].includes(name)&&/^-\d+$/.test(t)){if(name==="head")first=-Number(t);else last=-Number(t);continue;}
    if(["-totalcount","-first","-last","-tail","-head","-skip","-n","--lines"].includes(flag)&&/^\d+$/.test(argv[i+1]??"")){
      const n=Number(argv[++i]);if(flag==="-skip")skip=n;else if(["-tail","-last"].includes(flag)||name==="tail")last=n;else first=n;continue;
    }
    if(t.startsWith("-"))supported=false;else operands.push(t);
  }
  if(name==="sed"&&(!range||!supported))return null;
  if(!range&&supported){if(first!==undefined)range=[skip+1,skip+first];else if(last!==undefined)range=["last",last];}
  const file=operands.length===1&&supported?operands[0]:null;
  return {type:"read",target:identity(file,cwd),java:!!file&&/\.java$/i.test(file),range};
}
function commandMatch(cmd,cwd,depth=0,ps=/^[a-z]:|\\/i.test(cwd??"")){
  if(depth>2||!cmd)return null;
  const segments=Array.isArray(cmd)?[{args:cmd,sep:"",uncertain:false}]:tokenize(cmd,ps);
  if(!segments.length)return null;
  if(segments.length===1){
    const a=segments[0].args,wrapper=exe(a[0]);
    if(windows.has(wrapper)||unix.has(wrapper)){
      const i=a.findIndex(v=>(windows.has(wrapper)?["-command","-c"]:["-lc","-c"]).includes(v.toLowerCase()));
      if(i>0&&i===a.length-2){
        const m=commandMatch(a[i+1],cwd,depth+1,windows.has(wrapper));
        return m&&segments[0].uncertain?{type:"mixed",certainty:"probable"}:m;
      }
    }
  }
  const sources=segments.map(s=>literal(s.args,cwd)),hit=sources.find(Boolean);
  if(!hit)return null;
  if(sources[0]&&hit.certainty!=="probable"&&!segments.some(s=>s.uncertain)&&segments.slice(1).every((s,i)=>segments[i].sep==="|"&&["select","select-object"].includes(exe(s.args[0]))&&windowArgs(s.args)) && !segments.at(-1).sep){
    const result={...hit,certainty:"certain"};
    let unknownWindow=result.range?.[0]==="last";
    for(const s of segments.slice(1)){
      const w=windowArgs(s.args);
      if(w["-last"]!==undefined){result.range=result.range?null:["last",w["-last"]];unknownWindow=true;}
      else if(w["-first"]!==undefined&&!unknownWindow){const base=Number.isInteger(result.range?.[0])?result.range[0]:1;
        const start=base+(w["-skip"]??0);result.range=[start,Math.min(Number.isInteger(result.range?.[1])?result.range[1]:Infinity,start+w["-first"]-1)];}
      else {result.range=null;unknownWindow=true;}
    }
    return result;
  }
  return {type:"mixed",certainty:"probable"};
}
/** Count lexical pipelines/compound shell commands without treating quoted operators as separators. */
export function compoundCommand(cmd,cwd,depth=0,ps=/^[a-z]:|\\/i.test(cwd??"")){
  if(!cmd||depth>2)return false;
  const segments=Array.isArray(cmd)?[{args:cmd,sep:""}]:tokenize(cmd,ps);
  if(segments.length>1)return true;
  const a=segments[0]?.args??[],wrapper=exe(a[0]);
  if(!windows.has(wrapper)&&!unix.has(wrapper))return false;
  const flags=windows.has(wrapper)?["-command","-c"]:["-lc","-c"];
  const i=a.findIndex(v=>flags.includes(v.toLowerCase()));
  return i>0&&i===a.length-2&&compoundCommand(a[i+1],cwd,depth+1,windows.has(wrapper));
}

/** Mutually exclusive physical-observation buckets. Static clues alone never establish execution. */
export function compositionOf(e){
  if(e.category==="cell-multi-shell")return e.eligible?"multi-cell-bound":"multi-cell-opaque";
  if(e.eligible)return compoundCommand(e.cmd,e.cwd)?"shell-compound-bound":"shell-single-bound";
  if(e.literals?.some(l=>compoundCommand(l.cmd,l.workdir??e.cwd)))return "compound-static-only";
  return "unclassified-or-other";
}
/** Count probable output as an indivisible mixed envelope. Never open a historical operand. */
export function explorationOf(e){
  if(e.fileRead||e.category==="read-tool")return {type:"read",certainty:"certain",target:identity(e.fileRead,e.cwd),java:/\.java$/i.test(e.fileRead??"")};
  if(e.category==="search-tool")return {type:"search",certainty:"certain"};
  if(e.codeMode&&!e.bound){
    if(e.literals?.some(l=>commandMatch(l.cmd,l.workdir??e.cwd)))return {type:"mixed",certainty:"probable"};
    return null;
  }
  return e.shell?commandMatch(e.cmd,e.cwd):null;
}
export function explorationTotals(s){
  const seen=new Map(),r={reads:0,searches:0,tokens:0,readTokens:0,searchTokens:0,repeatedReads:0,repeatedTokens:0,javaReads:0,javaTokens:0,repeatedJavaTokens:0,
    knownRanges:0,sameRange:0,acrossGeneration:0,probable:0,probableTokens:0,unattributable:0,unattributableTokens:0};
  let generation=0;
  for(const obs of s.events){
    if(obs.type==="compaction"){generation++;continue;}
    if(obs.type!=="observation")continue;
    for(const e of obs.eligible&&obs.parts?obs.parts:[obs]){
      const m=explorationOf(e),n=e.sourceTokens;
      if(!m){r.unattributable++;r.unattributableTokens+=n;continue;}
      if(m.certainty==="probable"){r.probable++;r.probableTokens+=n;continue;}
      r.tokens+=n;
      if(m.type==="search"){r.searches++;r.searchTokens+=n;continue;}
      r.reads++;r.readTokens+=n;if(m.java){r.javaReads++;r.javaTokens+=n;}
      if(m.range)r.knownRanges++;
      const prior=seen.get(m.target);
      if(prior){r.repeatedReads++;r.repeatedTokens+=n;if(m.java)r.repeatedJavaTokens+=n;
        if(prior.generation!==generation)r.acrossGeneration++;
        if(m.range&&JSON.stringify(m.range)===prior.range)r.sameRange++;
      }
      if(m.target)seen.set(m.target,{generation,range:JSON.stringify(m.range)});
    }
  }
  return r;
}
