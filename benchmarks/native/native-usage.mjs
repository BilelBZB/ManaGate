/** Usage text in historical parity contracts (Rust-only decision of 11 December 2026).
 * The TypeScript oracle prints the frozen usage (`src/cli/usage.ts`) on invocation errors; the
 * native binary prints its own help (`native/src/help.rs`). This intentional difference is the
 * only one this helper absorbs: in an oracle stream, each occurrence of the frozen usage text is
 * replaced by the native usage text, byte for byte; everything else is still compared as is. */
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const frozen = fs.readFileSync(fileURLToPath(new URL("../../src/cli/usage.ts",import.meta.url)),"utf8");
/** The frozen TypeScript usage, as `console.error(USAGE)` prints it before its final newline. */
export const tsUsage = frozen.slice(frozen.indexOf("`")+1,frozen.lastIndexOf("`")).replace(/\r\n/g,"\n");

/** A function mapping an oracle stream (string or Buffer) to what the native binary must print. */
export function usageMapper(bin,env=process.env){
  const r = spawnSync(bin,[],{env,encoding:"utf8",input:""});
  if(r.status!==2||!r.stderr.startsWith("Mana Gate"))throw new Error("native usage not printed by "+bin);
  const native = r.stderr.endsWith("\n")?r.stderr.slice(0,-1):r.stderr;
  return s=>{
    const text = Buffer.isBuffer(s)?s.toString():s;
    if(typeof text!=="string"||!text.includes(tsUsage))return s;
    const mapped = text.split(tsUsage).join(native);
    return Buffer.isBuffer(s)?Buffer.from(mapped):mapped;
  };
}
