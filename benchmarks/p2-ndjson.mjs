/** Bound an NDJSON opportunity on complete masked observations; never emit payloads or filenames. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {tableCandidates,decodeTable} from "../dist/core/context/codec.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

/** Only canonical objects with one consistent newline can share the existing reversible table. */
async function measure(raw){
  if(raw.length>2*1024*1024||!raw.startsWith("{"))return;
  const sep=raw.includes("\r\n")?"\r\n":"\n",final=raw.endsWith(sep),parts=raw.split(sep);
  if(final)parts.pop();
  if(parts.length<2||parts.length>8192||parts.some(line=>!line.startsWith("{")||!line.endsWith("}")))return;
  const rows=[];
  try{for(const line of parts){const value=JSON.parse(line);if(JSON.stringify(value)!==line)return;rows.push(value);}}catch{return;}
  const tokens=await countTokens(raw);
  let best=tokens;
  for(const candidate of tableCandidates(JSON.stringify(rows))??[]){
    const wire=JSON.stringify({format:"experiment.ndjson",newline:sep,final,table:JSON.parse(candidate)});
    const frame=JSON.parse(wire);
    const decoded=JSON.parse(decodeTable(JSON.stringify(frame.table))).map(row=>JSON.stringify(row)).join(frame.newline)+(frame.final?frame.newline:"");
    assert.equal(decoded,raw);
    best=Math.min(best,await countTokens(wire));
  }
  return {tokens,best};
}

const examples=[];
for(const rows of [3,64])for(const newline of ["\n","\r\n"]){
  const payload=Array.from({length:rows},(_,i)=>JSON.stringify({sensor_identifier:"S"+i,calibration_status:"pending",serial_group:"météo"})).join(newline)+newline;
  examples.push({rows,newline:newline==="\n"?"LF":"CRLF",...await measure(payload)});
}
assert.equal(await measure('{"x":1,"x":2}\n{"x":2}'),undefined);
assert.equal(await measure('{"x":1}\r\n{"x":2}\n'),undefined);
const totals={observations:0,candidates:0,smaller:0,nativeTokens:0,bestTokens:0};
if(process.argv[2]){
  if(!/^p2-completion-[a-zA-Z0-9]+$/.test(process.argv[2]))throw Error("Expected generated qualification run name");
  const root=await fs.realpath(path.join(".mana-replay",process.argv[2]));
  const report=JSON.parse(await fs.readFile(path.join(root,"aggregate.json")));
  assert.ok(report.complete);
  for(const s of report.sessions){
    const inputs=path.join(root,"s"+s.index,"evidence","sessions","EVIDENCE","results");
    for(const dir of await fs.readdir(inputs,{withFileTypes:true})){
      if(!dir.isDirectory()||!/^[0-9A-F]{8}$/.test(dir.name))throw Error("Invalid evidence directory");
      const file=path.join(inputs,dir.name,"stdout.log");
      assert.equal(path.relative(root,await fs.realpath(file)),path.relative(root,file));
      totals.observations++;
      if((await fs.stat(file)).size>2*1024*1024)continue;
      const sample=await measure(await fs.readFile(file,"utf8"));
      if(sample){totals.candidates++;totals.nativeTokens+=sample.tokens;totals.bestTokens+=sample.best;totals.smaller+=Number(sample.best<sample.tokens);}
    }
  }
}
console.log(JSON.stringify({examples,maskedObservations:totals}));
