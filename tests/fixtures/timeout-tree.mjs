import {spawn} from "node:child_process";
import fs from "node:fs";
const code="require('fs').writeFileSync(process.argv[1],String(process.pid));setTimeout(()=>{},7500)";
spawn(process.execPath,["-e",code,process.argv[2]],{stdio:"ignore",windowsHide:true});
setTimeout(()=>{},8000);
