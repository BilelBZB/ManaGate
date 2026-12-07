/** L8 native activation/diagnostic contract on disposable synthetic workspaces.
 * The installed MCP command intentionally differs from the hybrid oracle: it is mana mcp.
 * No real client, provider, or user's project is contacted. The package has no dist or Node modules.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"activation-native-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
const clean={...process.env,MANA_NATIVE_TRACE:"1"};
for(const k of ["MANA_HOME","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_PROFILE_FILE","MANA_MCP_ROOT","MANA_MCP_PROFILE","NODE_OPTIONS"])delete clean[k];
let checks=0;
function run(root,home,args,ok=true){
  const r=spawnSync(bin,args,{cwd:root,env:{...clean,MANA_HOME:home},encoding:"utf8",timeout:30000,windowsHide:true});
  if(r.error)throw r.error;
  assert.equal(r.status===0,ok,args.join(" ")+": "+r.stderr);
  assert.ok(r.stderr.includes('"path":"integration-native"'),"unexpected delegation");
  checks++;
  return ok?JSON.parse(r.stdout):r;
}
const configs={codex:".codex/config.toml",claude:".mcp.json",gemini:".gemini/settings.json"};
const guides={codex:"AGENTS.md",claude:"CLAUDE.md",gemini:"GEMINI.md"};
const variants=[["codex",[]],["codex",["--minimal"]],["codex",["--minimal","--mcp"]],["codex",["--adoption"]],["codex",["--prompt-evidence"]],["claude",[]],["claude",["--observe"]],["claude",["--adoption"]],["claude",["--prompt-evidence"]],["gemini",[]],["gemini",["--minimal"]],["gemini",["--minimal","--mcp"]]];
const tree=root=>{
  const out={};const visit=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())visit(p);else out[path.relative(root,p)]=fs.readFileSync(p).toString("base64");}};
  visit(root);return out;
};
for(const [i,[client,flags]] of variants.entries()){
  const root=path.join(work,"project-"+i),home=path.join(work,"home-"+i);
  fs.mkdirSync(root);
  const config=path.join(root,configs[client]);fs.mkdirSync(path.dirname(config),{recursive:true});
  fs.writeFileSync(config,client==="codex"?'model = "fixture"\r\n':'{"existing":{"preserve":true}}\r\n');
  fs.writeFileSync(path.join(root,guides[client]),"# Existing guide\r\nKeep original.\r\n");
  const before=tree(root);
  const activated=run(root,home,["activate",client,...flags]);assert.equal(activated.state,"active");
  const current=fs.readFileSync(config,"utf8");
  const hasMcp=!flags.includes("--observe")&&(!flags.includes("--minimal")||flags.includes("--mcp"));
  if(hasMcp){
    if(client==="codex"){assert.ok(current.includes("args = [\"mcp\"]"));assert.ok(current.includes(JSON.stringify(fs.realpathSync.native(bin))));}
    else{const mana=JSON.parse(current).mcpServers.mana;assert.deepEqual(mana.args,["mcp"]);assert.equal(fs.realpathSync.native(mana.command),fs.realpathSync.native(bin));}
  }
  const doc=run(root,home,["doctor"]);assert.equal(doc.runtime,"rust");assert.equal(doc.fts5,true);assert.equal(doc.clients[client],"active");
  assert.equal(run(root,home,["deactivate",client]).state,"inactive");assert.deepEqual(tree(root),before);
  run(root,home,["deactivate",client]);assert.deepEqual(tree(root),before);
}
// An edited managed config is not overwritten or removed by deactivation.
const root=path.join(work,"edited"),home=path.join(work,"edited-home");fs.mkdirSync(root);
run(root,home,["activate","claude"]);
const cfg=path.join(root,".mcp.json");const modified=fs.readFileSync(cfg,"utf8")+"\n";
fs.writeFileSync(cfg,modified);run(root,home,["deactivate","claude"],false);assert.equal(fs.readFileSync(cfg,"utf8"),modified);
console.log(JSON.stringify({format:"mana.activation-native-contract.v1",platform:process.platform,checks,profiles:variants.length,mismatches:0,work}));
