/** Ordered nested columns share object keys across rows. The order and every JSON value survive reconstruction. */
type Column=string|[string,Column[]];
const record=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
function schema(rows:unknown[],depth:number):Column[]|undefined{
  if(depth>8||!rows.length||!record(rows[0]))return;
  const keys=Object.keys(rows[0]),signature=JSON.stringify(keys);
  if(!keys.length||keys.length>128||!rows.every(r=>record(r)&&JSON.stringify(Object.keys(r))===signature))return;
  return keys.map(key=>{
    const child=schema(rows.map(r=>(r as Record<string,unknown>)[key]),depth+1);
    return child?[key,child]:key;
  });
}
function cells(row:Record<string,unknown>,columns:Column[]):unknown[]{
  return columns.flatMap(c=>typeof c==="string"?[row[c]]:cells(row[c[0]] as Record<string,unknown>,c[1]));
}
export function nestedTable(rows:Record<string,unknown>[],before:string,after:string):string|undefined{
  const columns=schema(rows,0);
  if(!columns?.some(Array.isArray))return;
  return JSON.stringify({format:"mana.table.v2",columns,rows:rows.map(r=>cells(r,columns)),before,after});
}
export function decodeNestedTable(columns:unknown,rows:unknown[],before:string,after:string):string{
  let nodes=0;
  function width(group:unknown,depth:number):number{
    if(depth>8||!Array.isArray(group)||!group.length||group.length>128)throw Error("Invalid nested columns");
    const keys=new Set<string>();let size=0;
    for(const c of group){
      const key=Array.isArray(c)?c[0]:c;
      if(typeof key!=="string"||keys.has(key)||++nodes>8192)throw Error("Invalid nested column");
      keys.add(key);
      if(Array.isArray(c)&&c.length!==2)throw Error("Invalid nested column");
      size+=Array.isArray(c)?width(c[1],depth+1):1;
    }
    return size;
  }
  const fields=width(columns,0);
  const output:string[]=[];let chars=before.length+after.length+2;
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==fields)throw Error("Invalid nested row");
    let i=0;
    const build=(group:Column[]):Record<string,unknown>=>Object.fromEntries(group.map(c=>typeof c==="string"?[c,row[i++]]:[c[0],build(c[1])]));
    const text=JSON.stringify(build(columns as Column[]));chars+=text.length+(output.length?1:0);
    if(chars>2*1024*1024)throw Error("Expanded table exceeds limit");
    output.push(text);
  }
  return before+"["+output.join(",")+"]"+after;
}
