import { promises as fs } from "node:fs";
import { ResultStore } from "../storage/store.js";

/** Read one UTF-8 page of a redacted stream. Offsets and budgets are bytes. */
export async function readResultPage(sessionId: string, requested: string, stream: "stdout" | "stderr",
  offset = 0, budget = 8192, store = new ResultStore()) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(budget) || budget < 4 || budget > 65536) {
    throw new Error("Expected a nonnegative byte offset and a budget of 4..65536 bytes");
  }
  const result = await store.resolveResultId(sessionId, requested);
  const file = await fs.open(store.paths(sessionId, result)[stream], "r");
  try {
    const { size } = await file.stat();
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
    const page = { result, stream, offset, nextOffset: offset + end < size ? offset + end : null,
      size, text: bytes.toString("utf8", 0, end) };
    await store.recordRetrieval(sessionId, result, "page", "cli", JSON.stringify(page));
    return page;
  } finally { await file.close(); }
}
