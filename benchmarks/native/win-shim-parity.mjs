/**
 * Contract: Windows development shims of the native `mana run` (native/src/win_shim.rs) against
 * `cross-spawn` 7.1.2, used by `launcher()` in src/core/process/runner.ts.
 *
 * Every platform: the four escapers of `cross-spawn/lib/util/escape.js` and `path.win32.normalize`
 * / `path.win32.join` on generated strings (metacharacters, quotes, backslash runs, `%`, Unicode,
 * drive, rooted, UNC and relative paths, `.` and `..`).
 * Windows only: `cross-spawn/lib/parse.js` on real files in a temporary tree (`.cmd`, `.bat`,
 * `.exe`, bare names, shebang files, quoted PATH entries, PATHEXT variants, commands with a path,
 * a dot or trailing spaces, missing commands); the native plan must equal the program and the
 * verbatim arguments cross-spawn computes, or delegate where documented (unresolved, shebang,
 * line break, no PATH).
 *
 * Usage: node benchmarks/native/win-shim-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {createInterface} from "node:readline";

const require=createRequire(import.meta.url);
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: win-shim-parity.mjs <mana-launcher>");
const escape=require("cross-spawn/lib/util/escape.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??3000);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const r=rng(42);
const pick=a=>a[Math.floor(r()*a.length)];
const atoms=["a","Z","0"," ","\t","\"","\\","\\\\","%","%PATH%","^","&","|","<",">","(",")","[","]","!","`",";",",","*","?","=","é","😀","/",".","..","C:","\\\\srv\\share","-D","x y"];
const str=(n=Math.floor(r()*8))=>Array.from({length:n},()=>pick(atoms)).join("");

const child=spawn(launcher,["internal","win-shim"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const ask=async q=>{child.stdin.write(JSON.stringify(q)+"\n");return JSON.parse((await lines.next()).value);};
const mismatches=[];let checks=0;
const check=(label,want,got)=>{checks++;try{assert.deepEqual(got,want);}catch{mismatches.push({label,want,got});}};

for(let i=0;i<generated;i++){
  const v=str();
  const kind=pick(["command","argument","batchCommand","batchArgument"]);
  check("escape "+kind+" "+JSON.stringify(v),escape[kind](v),await ask({op:"escape",kind,value:v}));
  const p=pick(["","C:","C:\\","\\","\\\\srv\\share","\\\\srv\\share\\","./","../","x\\"])+str();
  check("normalize "+JSON.stringify(p),path.win32.normalize(p),await ask({op:"normalize",value:p}));
  const a=pick(["","C:\\w","C:\\w\\","\\\\srv\\share","rel"]),b=str(3);
  check("join "+JSON.stringify([a,b]),path.win32.join(a,b),await ask({op:"join",a,b}));
}

let resolved=0,delegated=0;
if(process.platform==="win32"){
  const parse=require("cross-spawn/lib/parse.js");
  const root=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"win-shim-"));
  const dirs=["cwd","bin a","bin2","q"].map(d=>path.join(root,d));for(const d of dirs)fs.mkdirSync(d);
  const files=[["bin a","mvn.cmd"],["bin a","npm.cmd"],["bin a","npm"],["bin2","tsc.cmd"],["bin2","ng.bat"],["bin2","gradle.exe"],["cwd","mvnw.cmd"],["cwd","mvnw"],["q","liquibase.bat"],["q","npx"],["bin2","gradlew.cmd"]];
  for(const [d,f] of files)fs.writeFileSync(path.join(root,d,f),f==="npx"?"#!/usr/bin/env node\n":"@echo off\r\n");
  const cwd=dirs[0];
  const names=["mvn","mvn.cmd","MVN","npm","npx","tsc","ng","gradle","gradlew","mvnw","liquibase","liquibase.bat","mvnd","ng.cmd","./mvnw","mvnw.cmd ",path.join(root,"bin2","tsc.cmd")];
  for(let i=0;i<Math.max(200,generated/10);i++){
    const env={SystemRoot:process.env.SystemRoot??"C:\\Windows",COMSPEC:process.env.COMSPEC??"C:\\Windows\\system32\\cmd.exe"};
    const k=r();
    if(k>0.05)env.PATH=[pick(["","\""+dirs[1]+"\"",dirs[1]]),dirs[2],dirs[3]].filter(Boolean).join(";");
    if(k>0.2)env.PATHEXT=pick([".COM;.EXE;.BAT;.CMD",".EXE;.CMD",".CMD;.BAT;.EXE;.COM;.JS"]);
    const command=pick(names),args=Array.from({length:Math.floor(r()*4)},()=>str(3)).concat(r()<0.05?["a\nb"]:[]);
    // The native side reads the same variables from the child environment it builds.
    const saved={PATHEXT:process.env.PATHEXT,PATH:process.env.PATH};
    process.env.PATHEXT=env.PATHEXT;if(env.PATHEXT===undefined)delete process.env.PATHEXT;
    let want;
    try{const p=parse(command,args,{cwd,env});want=p.file===undefined&&!/\.(?:com|exe)$/i.test(command)?{delegate:true}:{command:p.command,args:p.args,verbatim:!!p.options.windowsVerbatimArguments};}
    catch{want={delegate:true};}
    finally{if(saved.PATHEXT===undefined)delete process.env.PATHEXT;else process.env.PATHEXT=saved.PATHEXT;}
    const got=await ask({op:"parse",command,args,cwd,env});
    if(got.delegate){delegated++;continue;} // delegation runs the TypeScript launcher: always equivalent
    resolved++;check("parse "+JSON.stringify({command,args,env}),want,got);
  }
  fs.rmSync(root,{recursive:true,force:true});
}
child.stdin.end();await new Promise(res=>child.on("close",res));
const report={format:"mana.win-shim-parity.v1",platform:process.platform,checks,resolved,delegated,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"win-shim parity mismatches");
