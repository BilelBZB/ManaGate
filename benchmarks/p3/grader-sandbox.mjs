import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {profileArgs} from "./isolation.mjs";
import {clientEnv} from "./env.mjs";
import {allocate} from "./storage.mjs";

const execute = promisify(execFile);

/** Uncertain, reachable, or unobserved boundaries can never qualify an unknown submission. */
export function graderChecksPass(checks) {
  return ["inside","outerReadDenied","outerWriteDenied","toolWriteDenied"].every(k=>checks?.[k]===true) &&
    ["EACCES","EPERM","WSAEACCES"].includes(checks.network);
}

/** The grader needs the staged workspace and the build tools. It has no treatment, MCP or provider. */
export function graderCommand(dir, exe, args) {
  const node = process.env.MANA_P3_NODE;
  const roots = [node, process.env.MANA_P3_MAVEN, process.env.JAVA_HOME, process.env.MANA_P3_TAIL];
  return offlineCommand(dir,exe,args,roots);
}

/** Run one fixed offline toolchain with named read roots and one writable workspace. */
export function offlineCommand(dir,exe,args,roots){
  if (roots.some(p => !p || !path.isAbsolute(p))) throw Error("Incomplete grader runtime");
  return {bin: process.env.MANA_P3_CODEX, args: ["sandbox", "--include-managed-config", "-C", dir,
    ...profileArgs(roots), "-c", "permissions.p3.network.enabled=false", "-P", "p3", "--", exe, ...args], env: clientEnv()};
}

/** Apply the explicit build environment after Codex prepends its own per-user helpers to PATH. */
export function confinedBuild(command,dir,exe,args,env) {
  const childEnv={};
  for(const key of ["PATH","SystemRoot","WINDIR","SystemDrive","ComSpec","PATHEXT","JAVA_HOME","MAVEN_OPTS","JAVA_TOOL_OPTIONS","MAVEN_SKIP_RC","npm_config_cache","npm_config_offline","TEMP","TMP"]){
    const name=Object.keys(env).find(k=>k.toUpperCase()===key.toUpperCase());
    if(name)childEnv[key]=env[name];
  }
  const home=path.join(env.TMP,"home");Object.assign(childEnv,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home});
  const launch="const {spawnSync}=require('node:child_process');const [bin,args,env]=JSON.parse(process.argv[1]);const r=spawnSync(bin,args,{env,stdio:'inherit'});process.exit(r.status??125)";
  return command(dir,process.env.MANA_P3_NODE,["-e",launch,JSON.stringify([exe,args,childEnv])]);
}

/** Challenge the same grader command before exposing independent tests or running a submission. */
export async function checkGrader(dir, outside, externalFile, {command=graderCommand, inside="pom.xml"}={}) {
  const server = net.createServer(socket => socket.end());
  await new Promise((ok, fail) => {server.once("error", fail); server.listen(0, "127.0.0.1", ok);});
  const port = server.address().port;
  try {
    await new Promise((ok, fail) => {
      const peer = net.connect(port, "127.0.0.1");
      peer.once("error", fail); peer.once("connect", () => {peer.end(); ok();});
    });
    const script = [
      "const fs=require('node:fs'),net=require('node:net'); const [outside,externalFile,port,inside]=process.argv.slice(1);",
      "const denied=(p,mode)=>{try{fs.closeSync(fs.openSync(p,mode));return false}catch(e){return ['EPERM','EACCES','EROFS'].includes(e.code)}};",
      "const result={inside:fs.readFileSync(inside).length>0,outerReadDenied:denied(outside,'r'),outerWriteDenied:denied(outside,'r+'),toolWriteDenied:denied(externalFile,'r+')};",
      "const peer=net.connect(+port,'127.0.0.1'); const done=state=>{peer.destroy();console.log(JSON.stringify({...result,network:state}));};",
      "peer.setTimeout(3000,()=>done('timeout'));peer.once('connect',()=>done('connected'));peer.once('error',e=>done(e.code));"
    ].join("\n");
    // Both positive controls must be real. A missing file never counts as a denial.
    await fs.access(outside); await fs.access(externalFile);
    const cmd = command(dir, process.env.MANA_P3_NODE, ["-e", script, outside, externalFile, String(port),inside]);
    const {stdout} = await execute(cmd.bin, cmd.args, {cwd: dir, env: cmd.env, timeout: 30000, windowsHide: true});
    const checks = JSON.parse(stdout.trim());
    return {passed:graderChecksPass(checks),checks};
  } finally {await new Promise(ok => server.close(ok));}
}

/** Enforce the grader boundary independently of the provider's experimental access audit. */
export async function graderPreflight(dir) {
  try {
    const other=await allocate("mana-p3-sentinel-"),sentinel=path.join(other.dir,"synthetic");
    await fs.writeFile(sentinel,"synthetic",{flag:"wx"});
    const result=await checkGrader(dir,sentinel,path.join(process.env.JAVA_HOME,"lib","ct.sym"));
    return {...result,status:result.passed?"OK":"HARNESS_ERROR"};
  } catch {
    return {passed:false,status:"HARNESS_ERROR",reason:"grader-probe-unavailable"};
  }
}
