import {visitRaw} from "./verified-raw.js";
import {ResultStore} from "../storage/store.js";

/** Seek one-based RAW line windows without materializing earlier lines or splitting UTF-8 output. */
export async function readLineWindow(store:ResultStore,session:string,id:string,stream:"stdout"|"stderr",start:number,count:number){
  if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<1||count>200)throw Error("Expected start >= 1 and 1..200 lines");
  const resolved=await store.resolveResultId(session,id);
  let done=false;
  const chunks:Buffer[]=[];
  let line=1,bytes=0,offset=0,nextByte:number|undefined;
  const limit=16384;
  await visitRaw(store,session,resolved,(_channel,buf)=>{
      if(done)return;
      for(let i=0;i<buf.length;){
        const newline=buf.indexOf(10,i),end=newline===-1?buf.length:newline+1;
        if(line>=start){
          const take=Math.min(end-i,limit-bytes);
          if(take){chunks.push(buf.subarray(i,i+take));bytes+=take;}
          if(take<end-i){nextByte=offset+i+take;done=true;return;}
        }
        if(newline>=0 && ++line-start===count){done=true;return;}
        i=end;
      }
      offset+=buf.length;
  },stream);
  let body=Buffer.concat(chunks);
  if(nextByte!==undefined){
    const decoder=new TextDecoder("utf-8",{fatal:true});
    while(body.length){
      try{decoder.decode(body);break;}catch{body=body.subarray(0,-1);nextByte--;}
    }
  }
  const result={stream,start,text:body.toString("utf8"),nextByte};
  await store.recordRetrieval(session,resolved,"page","cli",JSON.stringify(result),undefined,{kind:"raw",stream,ranges:body.length?[[start-1,Math.min(start+count-1,line)]]:[]});
  return result;
}

/** Retrieve disjoint one-based inclusive ranges in a single verified scan and one attributed ledger event. */
export async function readLineRanges(store:ResultStore,session:string,id:string,stream:"stdout"|"stderr",spec:string){
  if(spec.length>500||!/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(spec))throw Error("Expected comma-separated line ranges");
  const ranges=spec.split(",").map(token=>{
    const [a,b]=token.split("-").map(Number);return {first:a!,last:b??a!,parts:[] as Buffer[],seen:0};
  });
  let last=0,count=0;
  for(const r of ranges){
    if(!Number.isSafeInteger(r.first)||!Number.isSafeInteger(r.last)||r.first<=last||r.last<r.first)throw Error("Expected ordered disjoint positive ranges");
    last=r.last;count+=r.last-r.first+1;
  }
  if(ranges.length>32||count>200)throw Error("Grouped recall exceeds 32 ranges or 200 lines");
  const resolved=await store.resolveResultId(session,id);
  if(!(await store.readReduced(session,resolved))?.delivery?.rawSha256)throw Error("Grouped recall requires verified RAW evidence");
  let row=1,cursor=0,bytes=0;
  await visitRaw(store,session,resolved,(_,chunk)=>{
    for(let i=0;i<chunk.length&&cursor<ranges.length;){
      const newline=chunk.indexOf(10,i),end=newline<0?chunk.length:newline+1,r=ranges[cursor]!;
      if(row>=r.first){
        bytes+=end-i;if(bytes>16384)throw Error("Grouped recall exceeds 16 KiB; request a smaller window");
        r.parts.push(chunk.subarray(i,end));r.seen=row;
      }
      if(newline>=0){row++;if(row>r.last)cursor++;}
      i=end;
    }
  },stream);
  if(ranges.some(r=>r.seen!==r.last))throw Error("Requested range exceeds available lines");
  const output={stream,ranges:ranges.map(r=>[r.first,Buffer.concat(r.parts).toString("utf8")] as const)};
  await store.recordRetrieval(session,resolved,"page","cli",JSON.stringify(output),undefined,
    {kind:"raw",stream,ranges:ranges.map(r=>[r.first-1,r.last])});
  return output;
}
