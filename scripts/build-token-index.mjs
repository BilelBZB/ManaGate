import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import ranks from "gpt-tokenizer/bpeRanks/o200k_base";

// Derive a compact, read-only index from the already installed encoder. Never download a vocabulary.
const entries=[];
for(const [rank,value] of ranks.entries()){
  if(value===undefined)continue;
  const bytes=typeof value==="string"?Buffer.from(value,"utf8"):Buffer.from(value);
  if(bytes.length)entries.push({value:bytes.toString("latin1"),rank});
}
entries.sort((a,b)=>a.value<b.value?-1:a.value>b.value?1:0);
const bytes=entries.reduce((n,e)=>n+e.value.length,0);
const data=Buffer.alloc(12+8*entries.length+bytes);
data.write("MGT1");data.writeUInt32LE(entries.length,4);data.writeUInt32LE(bytes,8);
let offset=12+8*entries.length;
for(const [index,entry] of entries.entries()){
  data.writeUInt32LE(offset,12+index*8);
  data.writeUInt32LE(entry.rank,16+index*8);
  offset+=data.write(entry.value,offset,"latin1");
}
const target=path.resolve(process.argv[2]??"dist/core/metrics","o200k-ranks.bin");
await fs.mkdir(path.dirname(target),{recursive:true});
const encoded=Buffer.concat([data,createHash("sha256").update(data).digest()]);
// Rust embeds these exact bytes. Keep its Cargo fingerprint warm across TypeScript validations.
const previous=await fs.readFile(target).catch(e=>{if(e.code!=="ENOENT")throw e;return undefined;});
if(!previous?.equals(encoded))await fs.writeFile(target,encoded);
