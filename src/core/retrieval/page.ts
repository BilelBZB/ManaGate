import { promises as fs } from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import { ResultStore } from "../storage/store.js";

/** Read one UTF-8 page of a redacted stream. Offsets and budgets are bytes. */
export async function readResultPage(sessionId: string, requested: string, stream: "stdout" | "stderr",
  offset = 0, budget = 8192, store = new ResultStore()) {
  const result=await store.resolveResultId(sessionId,requested);
  const page={result,stream,...await filePage(store.paths(sessionId,result)[stream],offset,budget)};
  await store.recordRetrieval(sessionId,result,"page","cli",JSON.stringify(page));return page;
}

/** Inspect a bounded page of the captured report manifest (number 0) or an immutable suite projection. */
export async function readReportPage(sessionId:string,requested:string,number:number,offset:number,store=new ResultStore()){
  if(!Number.isSafeInteger(number)||number<0)throw Error("Invalid report number");
  const result=await store.resolveResultId(sessionId,requested);
  const reduced=await store.readReduced(sessionId,result);
  const hash=number===0?reduced?.integrity?.indexHash:reduced?.integrity?.reportHashes[number-1];
  if(!hash)throw Error("Report unavailable for this result");
  const file=path.join(store.paths(sessionId,result).directory,"reports",number===0?"index.json":number+".json");
  const page={result,number,sha256:hash,...await filePage(file,offset,8192,hash)};
  await store.recordRetrieval(sessionId,result,"report","cli",JSON.stringify(page));return page;
}

async function filePage(filename:string,offset:number,budget:number,hash?:string){
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(budget) || budget < 4 || budget > 65536) {
    throw new Error("Expected a nonnegative byte offset and a budget of 4..65536 bytes");
  }
  const file=await fs.open(filename,"r");
  try {
    const { size } = await file.stat();
    if(hash){const digest=createHash("sha256");for await(const chunk of file.createReadStream({start:0,autoClose:false}))digest.update(chunk);
      if(digest.digest("hex")!==hash)throw Error("Report integrity mismatch");}
    if (offset > size) throw new Error("Offset exceeds stream size");
    // One byte of lookahead determines whether the budget cuts a UTF-8 character.
    const bytes = Buffer.alloc(Math.min(size - offset, budget + 1));
    let bytesRead=0;
    while (bytesRead<bytes.length) {
      const read=await file.read(bytes,bytesRead,bytes.length-bytesRead,offset+bytesRead);
      if (!read.bytesRead) throw new Error("Result stream changed during retrieval");
      bytesRead+=read.bytesRead;
    }
    if (bytesRead && (bytes[0]! & 0xc0) === 0x80) throw new Error("Offset is inside a UTF-8 character");
    let end = bytesRead;
    if (bytesRead > budget) {
      end = budget;
      while ((bytes[end]! & 0xc0) === 0x80) end--;
      // Prefer a complete line when the break uses at least half the budget.
      const newline = bytes.subarray(0, end).lastIndexOf(10);
      if (newline + 1 >= budget / 2) end = newline + 1;
    }
    return { offset, nextOffset: offset + end < size ? offset + end : null,
      size, text: bytes.toString("utf8", 0, end) };

  } finally { await file.close(); }
}
