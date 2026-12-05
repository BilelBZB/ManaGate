import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {readLineRanges,readLineWindow} from "../../dist/core/retrieval/lines.js";
import {showReduced} from "../../dist/core/retrieval/reduced.js";
import {readCombined} from "../../dist/core/retrieval/verified-raw.js";

/** Resolve only omitted evidence through existing retrieval entry points, once per target/range per generation. */
export async function recalls(scenario,r,e,session,store,cache,grouped=false){
  const bodies=[],requests=[],responses=[],kinds=[];
  async function get(id,range,raw=false){
    kinds.push(raw?"raw":id===e.id?"canonical-self":"canonical-dependency");
    const key=[id,range?.join("-")??"all",raw].join("/");
    if(!cache.has(key)){
      let reply,text,command;
      if(range && raw){
        const result=await readLineWindow(store,session,id,"stdout",range[0],range[1]-range[0]+1);
        reply=JSON.stringify(result);text=result.text;
        command=["mana","recall",id,"--lines","stdout",range[0],range[1]-range[0]+1].join(" ");
      }else if(raw){
        if(!(await store.readReduced(session,id))?.delivery?.rawSha256)throw Error("Missing RAW digest");
        text=await readCombined(session,id,store);
        if(id===e.id && text!==e.body)throw Error("RAW reconstruction differs from masked capture");
        await store.recordRetrieval(session,id,"raw","cli",text,undefined,{kind:"full"});
        reply=text;command="mana debug raw "+id;
      }else{
        const span=range?.join("-");text=await showReduced(store,session,id,span);
        if(text===undefined)throw Error("Missing replay evidence");
        reply=text+"\n";command=["mana","result","show",id,span].filter(Boolean).join(" ");
      }
      requests.push(await countTokens(command));responses.push(await countTokens(reply));cache.set(key,text);
    }
    bodies.push(cache.get(key));
  }
  const spans=r.delivery?.span,mode=r.delivery?.mode;
  if(scenario==="raw"){
    // Stress policy: request the current observation's entire verified stream if its bytes are not visible.
    if(!r.text.includes(e.body))await get(e.id,undefined,true);
  }else if(scenario==="canonical"){
    if(spans){for(const dep of spans.dependencies)await get(dep.id);}
    else if(mode==="unchanged"&&r.delivery.base)await get(r.delivery.base);
    else if(["pack","reference","diagnostics","delta"].includes(mode)||r.lossy&&r.text.includes(e.id))await get(e.id);
  }else if(scenario==="full"){
    if(spans){for(const dep of spans.dependencies)await get(dep.id);}
    else if(r.lossy || ["reference","pack","delta","unchanged","diagnostics"].includes(mode)){
      const id=mode==="unchanged"&&r.delivery.base?r.delivery.base:e.id;
      // Use a verified RAW stream where a reduced body itself still omits input.
      const saved=await store.readReduced(session,id);
      const raw=r.lossy && (!saved || !saved.text.includes(e.body.trimEnd()));
      await get(id,undefined,raw);
    }
  }else if(scenario==="targeted"){
    const missing=[...(e.targetFacts??e.facts)].filter(([line])=>!r.text.includes(line));
    const groups=new Map();
    for(const [fact,i] of missing){
      let id=e.id,n=i+1,raw=true;
      for(const seg of spans?.segments??[]){
        const target=await store.readReduced(session,seg.target);
        const j=target?.text.split("\n").slice(seg.source,seg.source+seg.length).findIndex(l=>l.trimEnd()===fact.trimEnd());
        if(j>=0){id=seg.target;n=seg.source+j+1;raw=false;break;}
      }
      const k=id+"/"+raw,b=groups.get(k)??{id,raw,lines:new Set()};b.lines.add(n);groups.set(k,b);
    }
    for(const {id,raw,lines} of groups.values()){
      const sorted=[...lines].sort((a,b)=>a-b);
      if(grouped && raw && sorted.length>=2 && sorted.length<=200){
        const groups=[];
        for(const n of sorted){const prev=groups.at(-1);if(prev&&prev[1]+1===n)prev[1]=n;else groups.push([n,n]);}
        const ready=groups.every(r=>!cache.has([id,r.join("-"),true].join("/")));
        const spec=groups.map(([a,b])=>a===b?String(a):a+"-"+b).join(",");
        // Conservative byte admission from recorded RAW lengths; all evidence still comes from the real retrieval API.
        if(ready&&groups.length>1&&groups.length<=32&&spec.length<=500&&id===e.id&&
          Buffer.byteLength(e.body)<=16384){
          const bundle=await readLineRanges(store,session,id,"stdout",spec);
          kinds.push("raw-group");
          requests.push(await countTokens("mana recall "+id+" --ranges stdout "+spec));
          responses.push(await countTokens(JSON.stringify(bundle)));
          for(const [i,[,text]] of bundle.ranges.entries()){
            cache.set([id,groups[i].join("-"),true].join("/"),text);bodies.push(text);
          }
          continue;
        }
      }
      let start=0,end=0;
      for(const n of [...lines].sort((a,b)=>a-b)){
        if(start && (end+1!==n||n-start>=200)){await get(id,[start,end],raw);start=0;}
        if(!start)start=n;end=n;
      }
      if(start)await get(id,[start,end],raw);
    }
  }
  return {bodies,requests,responses,kinds};
}
