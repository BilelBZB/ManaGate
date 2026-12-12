/** Binary witnesses are synthetic only. JSON input makes a statement about text, not source bytes. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {windowsCapture} from "./windows-capture-fixture.mjs";

if(process.platform!=="win32"){console.log("NOT EXECUTED (Windows)");process.exit(0);}
const bin=path.resolve(process.argv[2]);
const dir=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"streams-"));
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^MANA_/i.test(k)));
const sha=b=>createHash("sha256").update(b).digest("hex");
const script=path.join(dir,"emit.cjs");
fs.writeFileSync(script,"const b=require('fs').readFileSync(process.argv[2]);process.stdout.write(b);process.stderr.write(b);process.exitCode=7");
const utf="Accès refusé. été 🌞\n",oem="4163638a73207265667573822e0a",phrase="Accès refusé.\n";
const hex=t=>Buffer.from(t).toString("hex");
const cases=[
  ["oem",850,oem,phrase],["ansi",1252,"416363e873207265667573e92e0a",phrase],
  ["utf",850,hex(utf),utf],["mixed",850,hex(utf)+oem,utf+phrase],
  ["bom",850,"efbbbf"+hex(utf),"\ufeff"+utf],["invalid",850,"81","ü"],
  ["eof",850,oem.slice(0,-2),phrase.slice(0,-1)],
  ["secret",850,oem+hex("password=secret12345678\n"),phrase+"password=secret12345678\n"]
];
const rows=[];
for(const [name,page,bytes,text] of cases){
  const file=path.join(dir,name+".raw"),raw=Buffer.from(bytes,"hex");
  fs.writeFileSync(file,raw,{flag:"wx"});
  const args=[script,file];
  const direct=spawnSync(process.execPath,args,{env,cwd:dir,windowsHide:true});
  assert.equal(direct.status,7);
  for(const channel of ["stdout","stderr"])assert.deepEqual(direct[channel],raw);
  for(const mode of ["run","run-observe","json"]){
    const home=path.join(dir,name+"-"+mode);
    const input=mode==="json"?JSON.stringify({executable:process.execPath,args,stdout:text,stderr:text,exitCode:7,
      timedOut:false,startedAt:"2026-01-01T00:00:00Z",finishedAt:"2026-01-01T00:00:01Z"}):undefined;
    const cmd=input?["observe","-"]:["run",...(mode==="run"?[]:["--observe"]),"--",process.execPath,...args];
    const r=spawnSync(bin,cmd,{cwd:dir,input,env:{...env,MANA_HOME:home,MANA_SESSION_ID:"streams",MANA_OUTPUT_CODEPAGE:String(page)},windowsHide:true});
    assert.equal(r.status,7,name+" "+mode);
    const expected=Buffer.from(text.replace("secret12345678","[REDACTED]"));
    for(const channel of ["stdout","stderr"]){
      const files=fs.readdirSync(home,{recursive:true}).filter(f=>f.endsWith(channel+".log"));
      assert.equal(files.length,1);
      const log=fs.readFileSync(path.join(home,files[0]));
      assert.deepEqual(log,expected,name+" "+mode+" "+channel);
      assert.deepEqual(r[channel],expected,name+" "+mode+" wire "+channel);
      rows.push({name,mode,channel,source:sha(raw),decoded:sha(text),redacted:sha(expected),stored:sha(log),rawEqual:raw.equals(log)});
    }
  }
}
const capture=windowsCapture(dir,dir);
const special=path.join(dir,"été & (2) ! # ^ f.txt");
fs.writeFileSync(special,"cmd argument\n");
for(const files of [[special,""],["",special],[special,special]]){
  const [cmd,args]=capture.command(...files,7);
  capture.inspect({argv:[cmd,...args]},dir,{...env,MANA_PARITY_OUT:dir,MANA_PARITY_ERR:dir});
}
console.log(JSON.stringify({binary:sha(fs.readFileSync(bin)),rows,cmd:3}));
