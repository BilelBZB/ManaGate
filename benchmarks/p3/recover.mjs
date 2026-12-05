/** Close an orphan reservation as invalid after confirming the owning harness has exited. No relaunch. */
import fs from "node:fs/promises";
import {providerLedger,settle} from "./budget.mjs";
const [id,flag]=process.argv.slice(2);
if(!id||flag!=="--mark-interrupted"||process.env.MANA_PROVIDER_APPROVED_CELL!==id)throw Error("Name the previously approved, interrupted cell");
const file=providerLedger(),ledger=JSON.parse(await fs.readFile(file,"utf8"));
const row=ledger.launches.find(r=>r.id===id&&r.state==="reserved");
if(!row||!Number.isSafeInteger(row.pid)||row.pid<1)throw Error("No matching process reservation");
try{process.kill(row.pid,0);throw Error("Harness process still present");}catch(e){if(e.code!=="ESRCH")throw e;}
await settle(file,id,{tokens:null,valid:false,reason:"interrupted-unmetered"});
console.log("Slot retained. Consumption unknown. No next cell until pilot comparability is established.");
