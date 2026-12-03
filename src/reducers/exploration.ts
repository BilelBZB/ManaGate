const diagnostic=/\b(?:error|fatal|warning|conflict|sqlstate|caused by|exception|failed)\b|\b(?:TS|NG)\d{3,}/i;

/** Group consecutive rg matches and retain the original file positions and targeted RAW windows. */
export function groupMatches(raw:string){
  const lines=raw.replace(/\r?\n$/,"").split(/\r?\n/),out:string[]=[];
  let current="",matches:{number:string;text:string;rawLine:number}[]=[];
  function flush(){
    if(!matches.length)return;
    out.push(current);
    let hidden=0;
    for(const [i,m] of matches.entries()){
      if(matches.length>16 && i>=6 && i<matches.length-3 && !diagnostic.test(m.text)){hidden++;continue;}
      if(hidden){out.push("["+hidden+" matches: recall --lines stdout "+(m.rawLine-hidden)+" "+Math.min(200,hidden)+"]");hidden=0;}
      out.push(m.number+":"+m.text);
    }
    matches=[];
  }
  for(const [i,line] of lines.entries()){
    const mark=/:(\d+):/.exec(line);
    if(!mark||!mark.index||/:\d+:/.test(line.slice(mark.index+mark[0].length-1)))return;
    const name=line.slice(0,mark.index);
    if(name!==current){flush();current=name;}
    matches.push({number:mark[1]!,text:line.slice(mark.index+mark[0].length),rawLine:i+1});
  }
  flush();return out.join("\n");
}
/** Consecutive directory runs retain original spelling and order. Basenames occupy separate lines. */
export function groupPaths(raw:string){
  const paths=raw.replace(/\r?\n$/,"").split(/\r?\n/);
  if(paths.some(s=>!s||/[\0\t\r"]/.test(s)))return;
  let prefix="",saved=false;const rows:string[]=[];
  for(const p of paths){
    const at=Math.max(p.lastIndexOf("/"),p.lastIndexOf("\\"))+1,dir=p.slice(0,at);
    if(dir!==prefix){rows.push(dir||"./");prefix=dir;}
    else if(dir)saved=true;
    rows.push(p.slice(at));
  }
  return saved?rows.join("\n"):undefined;
}
