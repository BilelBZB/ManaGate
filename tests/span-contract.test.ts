import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {expandSpanBody,foldDeliveredSpans} from "../src/core/context/span-contract.js";
import type {Anchor} from "../src/core/context/delivery.js";
import {ResultStore} from "../src/core/storage/store.js";

const digest=(s:string)=>createHash("sha256").update(s).digest("hex");

test("versioned coordinates recover repeated anchors, Unicode, CRLF and shifted line numbers after restart",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"mana-span-contract-"));
  const store=new ResultStore(home), session="SV1", id="ABCDEFGH";
  const lines=Array.from({length:12},(_,i)=>"\tÉchéance 東京 feuille ligne numéro "+i+" pour inventaire 🚀\r");
  const source=["préface\r",...lines.slice(0,4).map((s,i)=>(5+i)+s),"rupture\r",...lines.map((s,i)=>(21+i)+s),"fin"].join("\n");
  const next=["nouveau\r",...lines.map((s,i)=>(41+i)+s),"transition\r",...lines.slice(0,4).map((s,i)=>(5+i)+s),"fin suivante"].join("\n");
  const paths=await store.create(session,id);
  await store.writeJson(paths.reduced,{text:source});
  const old:Anchor={id,scope:"alpha",consumer:"editor",generation:3,mode:"full",raw:"",semantic:"",textSha:digest(source),at:Date.now()};
  const folded=await foldDeliveredSpans(next,{...old,id:"BBBBBBBB"},[old],session,store);
  assert.ok(folded);
  assert.equal(folded.contract.version,"mana.span.v1");
  assert.deepEqual(folded.contract.segments.map(s=>[s.source,s.length,s.delta]),[[6,12,20],[1,4,0]]);
  const body=folded.text.slice(0,folded.text.lastIndexOf("\nrecall:"));
  const targets=new Map([[id,(await new ResultStore(home).readReduced(session,id))!.text]]);
  const ctx={session,consumer:"editor",generation:3,now:old.at};
  assert.equal(expandSpanBody(folded.contract,body,targets,ctx),next);
  for(const changed of [{session:"other"},{consumer:"other"},{generation:4},{now:folded.contract.expiresAt}]) {
    assert.equal(expandSpanBody(folded.contract,body,targets,{...ctx,...changed}),undefined);
  }
  assert.equal(expandSpanBody(folded.contract,body,new Map([[id,source+"!"]]),ctx),undefined);
  assert.equal(expandSpanBody(folded.contract,body+"!",targets,ctx),undefined);
  assert.equal((await store.readReduced(session,id))!.text,source);
});

test("retention and acquiring a span lease agree on whether a proof is available",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"mana-pin-race-"));
  const store=new ResultStore(home,{maxAgeDays:0,maxSizeBytes:0});
  for(let i=0;i<8;i++){
    const session="RACE"+i,id="ABCDEFGH", paths=await store.create(session,id);
    await store.writeJson(paths.reduced,{text:"verified"});
    const pin=()=>store.holdTargets(session,[{id,textSha:digest("verified")}],Date.now()+60_000);
    const [held]=i%2 ? await Promise.all([pin(),store.prune()]) : (await Promise.all([store.prune(),pin()])).reverse();
    if(held) assert.equal((await store.readReduced(session,id))?.text,"verified");
    else assert.equal(await store.readReduced(session,id),undefined);
  }
});

test("disjoint segments can name different receipts and every suggested command uses its real id",async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),"mana-span-multiple-")),store=new ResultStore(home);
  const session="MANY", now=Date.now(),ids=["AAAAAAAA","BBBBBBBB"];
  const observations:Anchor[]=[],texts:string[]=[];
  for(const id of ids){
    const text=Array.from({length:15},(_,i)=>id+" inventory line "+i+" contains a confirmed quantity").join("\n");
    const files=await store.create(session,id);await store.writeJson(files.reduced,{text});texts.push(text);
    observations.push({id,scope:"s",consumer:"editor",generation:1,mode:"full",raw:"",semantic:"",textSha:digest(text),at:now});
  }
  const folded=await foldDeliveredSpans(texts.join("\ndivider\n"),{...observations[0]!,id:"CCCCCCCC"},observations,session,store);
  assert.ok(folded);assert.deepEqual(folded.contract.dependencies.map(d=>d.id).sort(),ids);
  assert.deepEqual(folded.text.split("\n").filter(l=>l.startsWith("recall: ")).sort(),ids.map(id=>"recall: mana result show "+id));
});
