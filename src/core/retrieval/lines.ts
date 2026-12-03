import {createReadStream} from "node:fs";
import {ResultStore} from "../storage/store.js";

/** Seek one-based RAW line windows without materializing earlier lines or splitting UTF-8 output. */
export async function readLineWindow(store:ResultStore,session:string,id:string,stream:"stdout"|"stderr",start:number,count:number){
  if(!Number.isSafeInteger(start)||start<1||!Number.isSafeInteger(count)||count<1||count>200)throw Error("Expected start >= 1 and 1..200 lines");
  const resolved=await store.resolveResultId(session,id);
  const input=createReadStream(store.paths(session,resolved)[stream]);
  const chunks:Buffer[]=[];
  let line=1,bytes=0,offset=0,nextByte:number|undefined;
  const limit=16384;
  try{
    outer:for await(const chunk of input){
      const buf=chunk as Buffer;
      for(let i=0;i<buf.length;){
        const newline=buf.indexOf(10,i),end=newline===-1?buf.length:newline+1;
        if(line>=start){
          const take=Math.min(end-i,limit-bytes);
          if(take){chunks.push(buf.subarray(i,i+take));bytes+=take;}
          if(take<end-i){nextByte=offset+i+take;break outer;}
        }
        if(newline>=0 && ++line-start===count)break outer;
        i=end;
      }
      offset+=buf.length;
    }
  }finally{input.destroy();}
  let body=Buffer.concat(chunks);
  if(nextByte!==undefined){
    const decoder=new TextDecoder("utf-8",{fatal:true});
    while(body.length){
      try{decoder.decode(body);break;}catch{body=body.subarray(0,-1);nextByte--;}
    }
  }
  const result={stream,start,text:body.toString("utf8"),nextByte};
  await store.recordRetrieval(session,resolved,"page","cli",JSON.stringify(result));
  return result;
}
