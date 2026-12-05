/** Grade inert JSON against operator-owned source text. Submitted paths are never opened. */
export function grade(text,files,questions){
  const facts=[],errors={schema:0,invented:0,unsupported:0};
  const result=()=>({passed:facts.length===questions.length&&facts.every(f=>f.supported)&&!Object.values(errors).some(Boolean),
    correct:facts.filter(f=>f.correct).length,supported:facts.filter(f=>f.supported).length,total:questions.length,
    references:facts.reduce((sum,f)=>sum+f.references,0),errors,facts});
  const exact=(obj,keys)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join()===keys;
  let data;
  try{if(typeof text!=="string"||Buffer.byteLength(text)>65536)throw Error();data=JSON.parse(text);}
  catch{errors.schema++;return result();}
  if(!exact(data,"facts")||!Array.isArray(data.facts)||data.facts.length>questions.length){errors.schema++;return result();}
  const seen=new Set();
  for(const item of data.facts){
    const q=questions.find(q=>q.id===item?.id);
    if(!q||seen.has(q.id)||!exact(item,"answer,id,references")||typeof item.answer!=="string"||
      !Array.isArray(item.references)||item.references.length>8){errors.schema++;continue;}
    seen.add(q.id);
    const covered=new Set();let bad=0;
    for(const ref of item.references){
      const parts=typeof ref==="string"&&/^([^:\r\n\\]+):([1-9]\d*)-([1-9]\d*)$/.exec(ref);
      const lines=parts&&files.get(parts[1])?.split(/\r?\n/);
      const lo=Number(parts?.[2]),hi=Number(parts?.[3]);
      const lineCount=lines?.length-(lines?.at(-1)===""?1:0);
      if(!lines||!Number.isSafeInteger(hi)||hi<lo||hi>lineCount||hi-lo>=16){errors.invented++;bad++;continue;}
      const cited=lines.slice(lo-1,hi).join("\n");
      let hits=0;
      q.evidence.forEach((e,i)=>{if(e.file===parts[1])e.anchors.forEach((a,j)=>{if(cited.includes(a)){covered.add(i+"."+j);hits++;}});});
      if(!hits){errors.unsupported++;bad++;}
    }
    const correct=item.answer===q.answer;
    facts.push({id:q.id,correct,supported:correct&&!bad&&covered.size===q.evidence.reduce((n,e)=>n+e.anchors.length,0),references:item.references.length});
  }
  return result();
}

/** Positive control from frozen evidence, used only in the synthetic rehearsal. */
export function goodAnswer(files,questions){
  return {facts:questions.map(q=>({id:q.id,answer:q.answer,references:q.evidence.flatMap(e=>{
    const lines=files.get(e.file).split(/\r?\n/);
    const hits=e.anchors.map(a=>lines.findIndex(l=>l.includes(a))+1);
    if(hits.includes(0))throw Error("Frozen source anchor missing");
    return [...new Set(hits)].map(n=>e.file+":"+n+"-"+n);
  })}))};
}
