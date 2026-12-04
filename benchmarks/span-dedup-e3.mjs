/**
 * E3 — cross-turn deduplication on the recorded six-observation sequence.
 *
 * The sequence is `cat`, `grep -n`, `sed -n`, `git diff`, `cat` after an edit and `grep -n` after
 * the same edit, rebuilt by `repro/audit3/e3-make-sequence.sh` from `src/core/context/delivery.ts`.
 * The columns are the ones the audit used, so the figures compare directly:
 *
 * - `raw`: every observation delivered whole;
 * - `today`: what Mana delivered before this change, where a repeat became a byte delta;
 * - `usable today`: the same, but a byte delta is charged at its raw cost because the model cannot
 *   read it and has to fetch the block again;
 * - `spans`: the sequence through `dedupBlocks`, which is also what the `spans` delivery mode
 *   emits, and which the model can read directly.
 *
 * Usage: node benchmarks/span-dedup-e3.mjs <directory holding b1.txt … b6.txt>
 * The sequence directory is produced by the audit script; `tests/fixtures/span-dedup` holds the
 * recording made at 49eb7b8 and is used when no directory is given.
 */
import {readFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {makeRawDelta} from "../dist/core/context/raw-delta.js";
import {dedupBlocks} from "../dist/core/context/span-dedup.js";
import {isCriticalLine} from "../dist/core/context/signals.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const dir=path.resolve(process.argv[2]??path.join(root,"tests/fixtures/span-dedup"));
const names=["cat delivery.ts","grep -n offer","sed -n 120,200p","git diff","cat (after edit)","grep -n offer (after edit)"];
const raw=[1,2,3,4,5,6].map(n=>readFileSync(path.join(dir,"b"+n+".txt"),"utf8"));
const stream=text=>({stdout:Buffer.from(text),stderr:Buffer.alloc(0)});
const lead="GENERIC PASS exit=0 result=ABCDEFGH";
// What the previous code delivered: a byte delta for the repeated `cat`, `unchanged` for the
// repeated `grep` whose bytes are identical.
const today=[raw[0],raw[1],raw[2],raw[3],
  lead+" base_result=IJKLMNOP\n"+JSON.stringify(makeRawDelta(stream(raw[0]),stream(raw[4]))),
  lead+" unchanged=IJKLMNOP sha256="+"f".repeat(64)];
const sequence=raw.map((text,i)=>({text,label:"result B"+(i+1)}));
// As delivered: a run holding a line the diagnostic classifier flags is never folded. On a source
// listing that classifier fires on ordinary words such as `Error`, which is why this column is the
// conservative one. Mana only offers span folding for observations with no critical line at all,
// so in the delivery path the guard cannot refuse a fold; it is insurance for any other caller.
const {blocks:folded,stats}=dedupBlocks(sequence,{isProtectedLine:isCriticalLine});
// The mechanism alone, which is what Headroom measures and what the parity fixture pins.
const {blocks:unguarded,stats:unguardedStats}=dedupBlocks(sequence);

const keys=["raw","today","usable","spans","spansUnguarded"];
const rows=[];
const totals=Object.fromEntries(keys.map(key=>[key,0]));
for(let i=0;i<6;i++){
  const row={block:names[i],
    raw:await countTokens(raw[i]),
    today:await countTokens(today[i]),
    spans:await countTokens(folded[i]),
    spansUnguarded:await countTokens(unguarded[i])};
  // A byte delta is not readable by the model: charge the block at its raw cost.
  row.usable=i===4?row.raw:row.today;
  rows.push(row);
  for(const key of keys)totals[key]+=row[key];
}
const share=value=>Math.round(1000*(1-value/totals.raw))/10;
console.log(JSON.stringify({
  scope:"o200k_base, local tokenizer, no provider call; one recorded agent sequence",
  sequence:dir.startsWith(root)?path.relative(root,dir).split(path.sep).join("/"):"external",
  rows,totals,
  reductionPercent:Object.fromEntries(keys.slice(1).map(key=>[key,share(totals[key])])),
  stats,unguardedStats,
  byteDeltaDelivered:false,
},null,2));
