// Windows run parity. Only generated file names enter a fixed batch script, never an assembled
// command containing a quoted path. Quoting that whole string with CreateProcess' rules would
// pass backslash-quote to cmd.exe, which used to report a path error instead of printing the data.
import assert from "node:assert/strict";
import {isUtf8} from "node:buffer";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Independent fixture table: System.Text.Encoding.GetEncoding(850).GetString([byte[]](128..255)).
const high="ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0";
assert.equal(high.length,128);
const sha=b=>createHash("sha256").update(b).digest("hex");
function asUtf8(bytes){
  let text="";
  for(let start=0;start<bytes.length;){
    const lf=bytes.indexOf(10,start),end=lf===-1?bytes.length:lf+1;
    const line=bytes.subarray(start,end);
    text+=isUtf8(line)?line.toString():Array.from(line,b=>b<128?String.fromCharCode(b):high[b-128]).join("");
    start=end;
  }
  return Buffer.from(text);
}

const script="mana-parity-emit.cmd";
/** Install the command fixtures and prepare UTF-8 counterparts of the generated non-UTF-8 data.
 * The oracle can consume those files under exactly the same argv for its separate functional run.
 */
export function windowsCapture(tools,data){
  fs.writeFileSync(path.join(tools,script),[
    "@echo off",
    'if not "%~1"=="" type "%MANA_PARITY_OUT%\\%~1"',
    'if not "%~2"=="" type "%MANA_PARITY_ERR%\\%~2" 1>&2',
    "exit /b %~3",""
  ].join("\r\n"));
  fs.writeFileSync(path.join(tools,"liquibase.cmd"),[
    "@echo off",
    'if defined MANA_PARITY_LIQUIBASE (type "%MANA_PARITY_LIQUIBASE%") else type "%~1"',
    'if not "%~2"=="-" type "%~2" 1>&2',
    "exit /b %~3",""
  ].join("\r\n"));
  const decoded=path.join(data,"utf8");
  fs.mkdirSync(decoded);
  const changes=new Map();
  function prepare(file){
    const bytes=fs.readFileSync(file);
    if(isUtf8(bytes))return;
    const expected=asUtf8(bytes);
    fs.writeFileSync(path.join(decoded,path.basename(file)),expected,{flag:"wx"});
    changes.set(file,{source:sha(bytes),expected:sha(expected)});
  }

  // In mixed pairs the valid stream must stay byte-for-byte identical. Use its existing
  // source file in both runs by selecting a separate data directory for each channel.
  function command(out,err,code){
    const args=["/d","/v:off","/c",script,path.basename(out),path.basename(err),String(code)];
    return ["cmd",args];
  }
  function inspect(step,cwd,env){
    const [exe,...args]=step.argv;
    if(exe==="liquibase"&&changes.has(args[0])){
      const file=args[0];
      return {changes:{stdout:changes.get(file)},env:{MANA_PARITY_LIQUIBASE:path.join(decoded,path.basename(file))}};
    }
    if(exe!=="cmd"||args[3]!==script)return;
    const rows={},files=args.slice(4,6);
    const raw=spawnSync(exe,args,{cwd,env,windowsHide:true,timeout:60000});
    if(raw.error)throw raw.error;
    assert.equal(raw.status,Number(args[6]));
    for(const [i,name] of files.entries()){
      const stream=i===0?"stdout":"stderr",file=path.join(data,name);
      assert.deepEqual(raw[stream],name?fs.readFileSync(file):Buffer.alloc(0),"cmd.exe "+stream+" did not emit the requested bytes");
      if(changes.has(file))rows[stream]=changes.get(file);
    }
    if(!Object.keys(rows).length)return;
    return {changes:rows,env:{MANA_PARITY_OUT:rows.stdout?decoded:data,MANA_PARITY_ERR:rows.stderr?decoded:data}};
  }
  return {command,prepare,inspect};
}
