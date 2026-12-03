/** Bounded Unicode preview. A complete first line is preferred within the character limit. */
export function excerpt(text:string,limit:number):string {
  const prefix=text.slice(0,limit).replace(/[\uD800-\uDBFF]$/,"");
  if(prefix.length===text.length)return text;
  const lines=prefix.lastIndexOf("\n");
  if(lines>0)return prefix.slice(0,lines);
  const boundary=prefix.search(/\s+\S*$/u);
  return boundary>=limit*0.75?prefix.slice(0,boundary):prefix;
}
