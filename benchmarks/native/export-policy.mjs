import fs from "node:fs/promises";
import {profiles,commands} from "../../dist/reducers/filter-data.js";
import {credentialRules} from "../../dist/core/redaction/value.js";
const redaction=credentialRules.map(({pattern,replacement})=>({pattern:(pattern.ignoreCase?"(?i)":"")+pattern.source.replaceAll("\\/","/").replaceAll("\\b","(?-u:\\b)"),replacement}));
await fs.writeFile(process.argv[2],JSON.stringify({profiles,commands,redaction}));
