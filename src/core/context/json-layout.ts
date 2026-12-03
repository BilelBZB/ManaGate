/** Restore JSON.stringify's multiline layout from validated compact JSON with a bounded output size. */
export function jsonLayout(compact:string, indent:string, newline:string, limit:number):string|undefined {
  if (!/^[\t ]{1,10}$/.test(indent) || (newline!=="\n" && newline!=="\r\n") || compact.length>limit) return;
  const pieces:string[]=[];
  let start=0, depth=0, extra=0;
  const insert=(index:number,text:string) => {
    extra+=text.length;
    if (extra+compact.length>limit) return false;
    pieces.push(compact.slice(start,index),text);start=index;
    return true;
  };
  for (let i=0;i<compact.length;i++) {
    const ch=compact[i]!;
    if (ch==='"') {
      while (++i<compact.length && compact[i]!=='"') if (compact[i]==="\\") i++;
    } else if (ch==="{" || ch==="[") {
      if (++depth>256) return;
      if (compact[i+1]!=="}" && compact[i+1]!=="]" && !insert(i+1,newline+indent.repeat(depth))) return;
    } else if (ch==="}" || ch==="]") {
      depth--;
      if (compact[i-1]!=="{" && compact[i-1]!=="[" && !insert(i,newline+indent.repeat(depth))) return;
    } else if (ch==="," && !insert(i+1,newline+indent.repeat(depth))) return;
    else if (ch===":" && !insert(i+1," ")) return;
  }
  pieces.push(compact.slice(start));
  return pieces.join("");
}
