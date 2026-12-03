// Adapted from RTK c089965b, src/cmds/cloud/psql_cmd.rs.
function compactResult(lines:string[]):string|undefined {
  const footer=/^\((\d+) rows?\)$/;
  const last=footer.exec(lines.at(-1)?.trim()??"");
  if(last)lines.pop();
  if(!lines.length || lines.some(line=>/\b(?:ERROR|WARNING|FATAL|SQLSTATE|NOTICE|DETAIL|HINT|CONTEXT):/i.test(line)))return;
  const record=/^-\[ RECORD (\d+) \]-+$/;
  if(record.test(lines[0]!.trim())){
    const output:string[]=[];
    let fields:string[]=[],number:string|undefined;
    for(const entry of lines){
      const line=entry.trim(),header=record.exec(line);
      if(header){
        if(number){
          if(!fields.length)return;
          output.push("["+number+"] "+fields.join(" "));
        }
        number=header[1];fields=[];continue;
      }
      if(!line)continue;
      const at=line.indexOf("|");
      if(at<=0||!number)return;
      fields.push(line.slice(0,at).trim()+"="+line.slice(at+1).trim());
    }
    if(!number||!fields.length)return;
    output.push("["+number+"] "+fields.join(" "));
    if(last && Number(last[1])!==output.length)return;
    return output.join("\n");
  }
  if(lines.length<2 || !/^-+(?:\+-+)+$/.test(lines[1]!.trim()))return;
  const columns=lines[1]!.trim().split("+").length;
  const output:string[]=[];
  for(const [index,line] of lines.entries()){
    if(index===1)continue;
    const values=line.split("|");
    if(values.length!==columns || line.includes("\t") || /^\s*[-+]+\s*$/.test(line))return;
    output.push(values.map(cell=>cell.trim()).join("\t"));
  }
  if(last && Number(last[1])!==output.length-1)return;
  return output.join("\n");
}

/** Keep each explicitly terminated result and trailing diagnostic in order. Unsupported segments stay verbatim. */
export function compactPsql(raw:string):string|undefined {
  const lines=raw.trimEnd().split(/\r?\n/),sections:string[]=[];
  let first=0,converted=false;
  for(let i=0;i<lines.length;i++){
    if(!/^\(\d+ rows?\)$/.test(lines[i]!.trim()) && i+1<lines.length)continue;
    const group=lines.slice(first,i+1);first=i+1;
    const original=group.join("\n");
    const start=group.findIndex(line=>line.trim()!=="");
    const compact=start<0?undefined:compactResult(group.slice(start));
    converted ||= compact!==undefined;
    sections.push(compact??original);
  }
  return converted?sections.join("\n"):undefined;
}
