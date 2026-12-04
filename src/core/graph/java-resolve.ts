import {springRelations} from "./spring.js";
import type { GraphNode, ManaGraph, RelationStatus } from "./validate.js";

const kinds = new Set(["class","interface","record","enum"]);
const moduleOf = (file:string) => /^(.*?)(?:^|\/)src\/(?:main|test)\/java\//.exec(file)?.[1] ?? "";
const sameModule = (a:GraphNode,b:GraphNode) => moduleOf(a.source_file) === moduleOf(b.source_file);
const erased = (type:string) => type.replace(/<.*>/g,"").replace(/(?:\[\]|\.\.\.)+$/g,"");
function append(index:Map<string,GraphNode[]>,key:string,node:GraphNode) {
  const values=index.get(key);
  if(values)values.push(node);else index.set(key,[node]);
}

/** Link indexed syntax in a second pass. Unknown classpaths, overload conversions and dispatch stay explicit. */
export function resolveJava(graph:ManaGraph) {
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const types=new Map<string,GraphNode[]>(), members=new Map<string,GraphNode[]>(), bindings=new Map<string,GraphNode[]>();
  for(const n of graph.nodes){
    const j=n.java;if(!j)continue;
    if(kinds.has(j.kind)&&!j.local&&j.qualified)append(types,j.qualified,n);
    if(j.owner&&["method","constructor"].includes(j.kind))append(members,j.owner+"#"+n.label,n);
    if(j.owner&&["binding","field"].includes(j.kind))append(bindings,(j.kind==="field"?j.owner:j.callable)+"#"+n.label,n);
  }
  function lookup(site:GraphNode,raw:string):GraphNode[]{
    const name=erased(raw),unit=nodes.get("file:"+site.source_file)?.java;
    if(!name||!unit)return [];
    const scope=site.java?.owner?nodes.get(site.java.owner):undefined;
    const matches=(names:string[])=>{
      const list=[...new Set(names.flatMap(f=>types.get(f)??[]))].filter(n=>!/(?:^|\/)src\/test\//.test(n.source_file)||/(?:^|\/)src\/test\//.test(site.source_file));
      const local=list.filter(n=>sameModule(site,n));return local.length?local:list;
    };
    if(name.includes(".") && /^[a-z]/.test(name))return matches([name]);
    const first=name.split(".")[0]!,suffix=name.slice(first.length);
    const imports=unit.imports??[],explicit=imports.filter(i=>i.endsWith("."+first)).map(i=>i+suffix);
    const nested=scope?.java?.qualified?matches([scope.java.qualified+"."+name]):[];
    if(nested.length)return nested;
    if(explicit.length)return matches(explicit);
    const local=matches([unit.package?unit.package+"."+name:name]);
    return local.length?local:matches(imports.filter(i=>i.endsWith(".*")).map(i=>i.slice(0,-1)+name));
  }
  function variable(site:GraphNode,name:string):GraphNode[]{
    const j=site.java!,fields=bindings.get(j.owner+"#"+name.replace(/^this\./,""))??[];
    if(name.startsWith("this."))return fields;
    const offset=Number(site.id.slice(site.id.lastIndexOf(":")+1));
    const locals=(bindings.get(j.callable+"#"+name)??[]).filter(n=>(n.java?.scopeStart??0)<=offset && offset<(n.java?.scopeEnd??Infinity));
    return locals.length?locals:fields;
  }
  function emit(site:GraphNode,relation:string,targets:GraphNode[],certain:boolean) {
    for(const target of targets.length?targets:[site]){
      const status:RelationStatus=!targets.length?"unresolved":targets.length>1?"ambiguous":
        certain&&sameModule(site,target)&&!nodes.get("file:"+site.source_file)?.java?.incomplete?"resolved":"inferred";
      graph.edges.push({source:site.java?.callable??site.java?.owner??"file:"+site.source_file,target:target.id,
        relation,status,confidence:status.toUpperCase(),source_file:site.source_file,source_location:site.source_location,site:site.id});
    }
  }
  for(const site of graph.nodes){
    const j=site.java;
    if(j?.kind==="type-site"){emit(site,j.relation!,lookup(site,site.label),true);continue;}
    if(j?.kind!=="call"||!j.owner)continue;
    const receiver=j.receiver??"?",local=variable(site,receiver);
    const owners=receiver==="this"?[nodes.get(j.owner)!]:local.length?
      local.flatMap(v=>lookup(v,v.java?.declared??"")):lookup(site,receiver);
    const args=j.argumentTypes??[];
    const candidates=[...new Set(owners.flatMap(o=>members.get(o.id+"#"+site.label)??[]))].filter(n=>{
      const params=n.java!.params??[];
      return params.length===args.length||!!params.at(-1)?.type.endsWith("...")&&args.length>=params.length-1;
    });
    function identity(at:GraphNode,t:string){
      const simple=/^(?:byte|short|int|long|float|double|char|boolean)$/.test(t);
      if(simple)return t;
      const found=lookup(at,t);
      if(found.length===1 && t===erased(t))return found[0]!.id;
      if(t==="String"&&!found.length&&!(nodes.get("file:"+at.source_file)?.java?.imports??[]).some(i=>i.endsWith(".String")))return "java.lang.String";
      return "";
    }
    const argTypes=args.map(a=>{
      if(!a.startsWith("@"))return a==="String"?"java.lang.String":identity(site,a);
      const vars=variable(site,a.slice(1));return vars.length===1?identity(vars[0]!,vars[0]!.java!.declared??""):"";
    });
    const exact=candidates.filter(n=>n.java!.params?.length===args.length&&argTypes.every((a,i)=>a!==""&&a===identity(n,n.java!.params![i]!.type)));
    const certain=owners.length===1&&local.length<=1&&(receiver==="this"||!!local.length||candidates.every(n=>n.java!.static));
    emit(site,"calls",exact.length?exact:candidates,certain&&exact.length===1);
  }
  springRelations(graph,lookup);
}
