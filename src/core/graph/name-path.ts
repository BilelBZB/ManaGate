import type { ManaGraph } from "./validate.js";

/** Resolve Serena-style name path patterns against declared AST ownership within one file. */
export function namePathMatches(graph:ManaGraph, expression:string) {
  if (!expression || expression.length>256) throw Error("Supply a symbol path of 1..256 characters");
  const absolute=expression.startsWith("/");
  const parts=expression.replace(/^\/|\/$/g,"").split("/").map(piece=>{
    const match=/^([^\[\]/]+?)(?:\[(\d+)\])?$/.exec(piece);
    if (!match) throw Error("Invalid symbol path");
    return {name:match[1]!,index:match[2]===undefined?undefined:Number(match[2])};
  });
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const parents=new Map<string,string>();
  const groups=new Map<string,string[]>();
  for (const edge of graph.edges) {
    if (edge.relation!=="declares" || edge.confidence!=="EXTRACTED") continue;
    const node=nodes.get(edge.target);
    if (!node || nodes.get(edge.source)?.source_file!==node.source_file || parents.has(node.id)) continue;
    parents.set(node.id,edge.source);
    const key=JSON.stringify([edge.source,node.label]);
    const siblings=groups.get(key)??[];siblings.push(node.id);groups.set(key,siblings);
  }
  const overload=new Map<string,number>();
  for (const siblings of groups.values()) if (siblings.length>1) siblings.forEach((id,index)=>overload.set(id,index));
  return graph.nodes.filter(node=>{
    if (node.label!==parts.at(-1)!.name) return false;
    let id=node.id;
    for (let i=parts.length-1;i>=0;i--) {
      const match=parts[i]!,owner=parents.get(id);
      if (!owner || nodes.get(id)?.label!==match.name || match.index!==undefined && overload.get(id)!==match.index) return false;
      id=owner;
    }
    return !absolute || id==="file:"+node.source_file;
  });
}
