/** Run only local recognition probes against installed clients in an isolated profile. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.statSync(launcher).isFile(), "Expected the native launcher");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "doctor-installed-"));
const project = path.join(work, "project");
const profile = path.join(work, "profile");
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => /^(path|pathext|systemroot|windir|comspec|systemdrive|processor_architecture)$/i.test(name)));
Object.assign(env, {
  HOME:profile, USERPROFILE:profile, HOMEDRIVE:path.parse(profile).root.slice(0,2),
  HOMEPATH:profile.slice(2), APPDATA:path.join(profile,"roaming"), LOCALAPPDATA:path.join(profile,"local"),
  XDG_CONFIG_HOME:path.join(profile,"xdg"), CODEX_HOME:path.join(profile,"codex"),
  CLAUDE_CONFIG_DIR:path.join(profile,"claude"), MANA_HOME:path.join(work,"mana"),
  TEMP:path.join(work,"tmp"), TMP:path.join(work,"tmp"),
});
for(const dir of [project,env.APPDATA,env.LOCALAPPDATA,env.XDG_CONFIG_HOME,env.CODEX_HOME,env.CLAUDE_CONFIG_DIR,env.TEMP]){
  fs.mkdirSync(dir,{recursive:true});
}
function call(args,input){
  const child=spawnSync(launcher,args,{cwd:project,env,input,encoding:"utf8",timeout:45000,windowsHide:true});
  assert.ifError(child.error);
  assert.equal(child.status,0,args.join(" ")+": "+child.stderr);
  return child.stdout;
}
for(const client of ["codex","claude"]) call(["activate",client,"--adoption"]);
const doctor=JSON.parse(call(["doctor"]));
const inputs=[
  {id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"local-recipe",version:"1"}}},
  {method:"notifications/initialized"},
  {id:2,method:"tools/list"},
].map(message=>JSON.stringify({jsonrpc:"2.0",...message})).join("\r\n")+"\r\n";
env.MANA_MCP_PROFILE="context";
const mcp=call(["mcp"],inputs).trim().split(/\r?\n/).map(line=>JSON.parse(line));
assert.ok(mcp.find(message=>message.id===1)?.result?.serverInfo);
const directTools=mcp.find(message=>message.id===2)?.result?.tools?.map(tool=>tool.name);
assert.deepEqual(directTools,["mana_lookup"]);
const clients=Object.fromEntries(["codex","claude"].map(client=>[client,{
  version:doctor.continuity[client].version,
  hooksAvailable:doctor.continuity[client].available,
  hooksInstalled:doctor.continuity[client].installed,
  installed:doctor.adoption[client].installed,
  recognition:doctor.adoption[client].recognition,
  toolsReportedByClient:null,
  usage:doctor.adoption[client].successfulMcpUse,
}]));
for(const client of ["codex","claude"]) call(["deactivate",client]);
const receipt={
  format:"mana.doctor-installed-contract.v1",platform:process.platform,
  launcherSha256:createHash("sha256").update(fs.readFileSync(launcher)).digest("hex"),
  isolatedProfiles:true,providerSessions:0,fts5:doctor.fts5,clients,directTools,
};
fs.writeFileSync(path.join(work,"report.json"),JSON.stringify(receipt,null,2)+"\n");
console.log(JSON.stringify({...receipt,receipt:path.join(work,"report.json")}));
