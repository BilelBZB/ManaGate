import { promises as fs } from "node:fs";
/** Read a bounded, explicitly selected local input; reject non-regular files. */
export async function readLocalText(file: string, maxBytes = 16 * 1024 * 1024): Promise<string> {
  const info = await fs.stat(file);
  if (!info.isFile() || info.size > maxBytes) throw new Error("Input must be a regular file within the size limit");
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < buffer.length) {
      const {bytesRead} = await handle.read(buffer, total, buffer.length - total, null);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > maxBytes) throw new Error("Input exceeds the size limit");
    return buffer.subarray(0,total).toString("utf8");
  } finally { await handle.close(); }
}
