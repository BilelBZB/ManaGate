import type {GraphNode,ManaGraph,RelationStatus} from "./validate.js";

const stereotypes=new Set(["Component","Service","Repository","Controller","RestController","Configuration"]);
const annotationPackages:Record<string,string[]> = {
  Component:["org.springframework.stereotype"],Service:["org.springframework.stereotype"],Repository:["org.springframework.stereotype"],
  Controller:["org.springframework.stereotype"],RestController:["org.springframework.web.bind.annotation"],
  Configuration:["org.springframework.context.annotation"],Bean:["org.springframework.context.annotation"],
  Autowired:["org.springframework.beans.factory.annotation"],Inject:["jakarta.inject","javax.inject"],
  Test:["org.junit.jupiter.api","org.junit"],ParameterizedTest:["org.junit.jupiter.params"]
};

/** Accept an annotation spelling only with a known fully qualified name or matching import. */
export function frameworkAnnotations(raw:string[],imports:string[]):string[]{
  return raw.flatMap(name=>{
    const simple=name.split(".").at(-1)!,packages=annotationPackages[simple];
    if(!packages)return [];
    if(name.includes("."))return packages.some(p=>name===p+"."+simple)?[simple]:[];
    const explicit=imports.filter(i=>i.endsWith("."+simple));
    if(explicit.length)return explicit.length===1&&packages.some(p=>explicit[0]===p+"."+simple)?[simple]:[];
    return packages.some(p=>imports.includes(p+".*"))?[simple]:[];
  });
}

/** Index static wiring evidence. A container's runtime bean choice is never asserted here. */
export function springRelations(graph:ManaGraph,lookup:(site:GraphNode,name:string)=>GraphNode[]){
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const constructors=new Map<string,number>(),testClasses=new Set<string>();
  const wired=(n:GraphNode)=>n.java?.annotations?.some(a=>stereotypes.has(a));
  for(const n of graph.nodes){
    const j=n.java;if(!j?.owner)continue;
    if(j.kind==="constructor")constructors.set(j.owner,(constructors.get(j.owner)??0)+1);
    if(j.annotations?.some(a=>a==="Test"||a==="ParameterizedTest"))testClasses.add(j.owner);
  }
  const seen=new Set<string>();
  function edge(from:string,to:string,relation:string,status:RelationStatus,site:GraphNode){
    const key=[from,to,relation,site.id].join("\u0000");if(seen.has(key))return;seen.add(key);
    graph.edges.push({source:from,target:to,relation,status,confidence:status.toUpperCase(),site:site.id,
      source_file:site.source_file,source_location:site.source_location});
  }
  for(const n of graph.nodes){
    const j=n.java;if(!j?.owner)continue;
    const owner=nodes.get(j.owner);if(!owner||!wired(owner))continue;
    const inject=j.annotations?.some(a=>a==="Autowired"||a==="Inject");
    const bean=j.kind==="method"&&j.annotations?.includes("Bean");
    const injectedParams=j.kind==="constructor"&&(inject||constructors.get(j.owner)===1);
    const requirements:{source:string;relation:string;type:string}[]=[];
    if(bean)requirements.push({source:n.id,relation:"bean_product",type:j.declared??""});
    if(inject&&j.kind==="field")requirements.push({source:owner.id,relation:"injects",type:j.declared??""});
    if(injectedParams||bean)for(const p of j.params??[])requirements.push({source:bean?n.id:owner.id,relation:"injects",type:p.type});
    for(const {source,relation,type:t} of requirements){
      const targets=lookup(n,t),status=targets.length>1?"ambiguous":targets.length?"inferred":"unresolved";
      for(const to of targets.length?targets:[n])edge(source,to.id,relation,status,n);
    }
  }
  for(const e of graph.edges.slice()){
    if(e.relation!=="type_ref"||!["resolved","inferred","ambiguous"].includes(e.status??""))continue;
    const site=nodes.get(e.site??""),owner=site?.java?.owner,target=nodes.get(e.target);
    if(!site||!owner||!testClasses.has(owner)||!target||target.id===owner||target.source_file===site.source_file)continue;
    edge(owner,target.id,"tests_type",e.status==="ambiguous"?"ambiguous":"inferred",site);
  }
}
