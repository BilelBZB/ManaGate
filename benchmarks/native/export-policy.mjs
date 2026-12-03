import fs from "node:fs/promises";
import {profiles,commands} from "../../dist/reducers/filter-data.js";
import {NOISE,CRITICAL} from "../../dist/reducers/liquibase/compact.js";
import {credentialRules} from "../../dist/core/redaction/value.js";
const redaction=credentialRules.map(({pattern,replacement})=>({pattern:(pattern.ignoreCase?"(?i)":"")+pattern.source.replaceAll("\\/","/").replaceAll("\\b","(?-u:\\b)"),replacement}));
const data=JSON.stringify({profiles,commands,redaction,liquibase:{noise:NOISE.map(r=>r.source),critical:CRITICAL.source}});
if(await fs.readFile(process.argv[2],"utf8").catch(e=>{if(e.code!=="ENOENT")throw e;return null;})!==data)await fs.writeFile(process.argv[2],data);
