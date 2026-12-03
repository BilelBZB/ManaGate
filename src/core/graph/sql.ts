// Conservative adaptation of Graphify graphify/extractors/sql.py table recovery.
// The migration-language subset is PostgreSQL. Quoted bodies and comments are data.
const atom = /(?:"(?:[^"]|"")+"|[a-z_][\w$]*)/iy;
const table = /\bCREATE\s+(?:OR\s+(?:REPLACE|ALTER)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/iy;

/** Locate literal table declarations without scanning comments, strings or routine bodies as DDL. */
export function sqlTables(text:string) {
  const found:{label:string;offset:number;line:number}[]=[];
  let line=1, i=0, comment=0, quote="";
  while(i<text.length) {
    const ch=text[i]!;
    if(ch==="\n") line++;
    if(comment) {
      if(text.startsWith("/*",i)) {comment++;i+=2;}
      else if(text.startsWith("*/",i)) {comment--;i+=2;}
      else i++;
      continue;
    }
    if(quote) {
      if(text.startsWith(quote,i)) {
        i+=quote.length;
        if((quote==="'" || quote==='"') && text[i]===quote) i++;
        else quote="";
      } else if(quote==="'" && ch==="\\") {if(text[i+1]==="\n")line++;i+=2;}
      else i++;
      continue;
    }
    if(text.startsWith("--",i)) {const end=text.indexOf("\n",i+2);i=end<0?text.length:end;continue;}
    if(text.startsWith("/*",i)) {comment=1;i+=2;continue;}
    if(ch==="'" || ch==='"') {quote=ch;i++;continue;}
    if(ch==="$") {
      const delim=/\$(?:[a-z_]\w*)?\$/iy;
      delim.lastIndex=i;
      const match=delim.exec(text);
      if(match){quote=match[0];i+=quote.length;continue;}
    }
    table.lastIndex=i;
    const prefix=(ch==="c" || ch==="C") && table.exec(text);
    if(!prefix) {i++;continue;}
    const pos=table.lastIndex;
    atom.lastIndex=pos;
    const first=atom.exec(text);
    if(!first){i++;continue;}
    let label=first[0], end=atom.lastIndex;
    if(text[end]===".") {
      atom.lastIndex=end+1;
      const second=atom.exec(text);
      if(second){label+="."+second[0];end=atom.lastIndex;}
    }
    const atLine=line+(text.slice(i,pos).match(/\n/g)?.length??0);
    found.push({label,offset:pos,line:atLine});
    line+=(text.slice(i,end).match(/\n/g)?.length??0);
    i=end;
  }
  return found;
}
