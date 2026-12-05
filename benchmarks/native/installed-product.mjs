import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";

/** Exercise the components from the extracted platform archive, outside the source checkout. */
export async function qualifyProduct(exe,work){
  const root=path.dirname(exe),project=path.join(work,"daily-work"),brand=path.join(root,"assets/branding");
  const sums=(await fs.readFile(path.join(brand,"SHA256SUMS"),"utf8")).trim().split(/\r?\n/);
  for(const entry of sums){
    const m=/^([a-f0-9]{64})  ([a-zA-Z0-9_./-]+)$/.exec(entry);
    assert.ok(m&&!m[2].split("/").includes("..")&&!path.isAbsolute(m[2]));
    assert.equal(createHash("sha256").update(await fs.readFile(path.join(brand,m[2]))).digest("hex"),m[1],m[2]);
  }
  await fs.mkdir(project);execFileSync("git",["init","--quiet"],{cwd:project});
  const env={...process.env,MANA_HOME:path.join(work,"product-home"),MANA_CONTEXT_ID:"installed-product",MANA_MCP_PROFILE:"full"};
  const run=(...args)=>execFileSync(exe,args,{cwd:project,env,encoding:"utf8",timeout:25000,windowsHide:true});
  await fs.writeFile(path.join(project,"BinStock.java"),"public class BinStock { public long available() { return 7L; } }\n");
  assert.ok(JSON.parse(run("graph","index")).parsed>=1);
  assert.match(run("graph","search","BinStock"),/BinStock/);
  assert.match(run("skills","search","spring"),/springboot-tdd/);
  assert.ok(run("skills","show","springboot-tdd").trim().length>100);
  const id=randomUUID(),spec={title:"Package qualification",objective:"Track available stock",decisions:[],constraints:["Offline"],acceptance:["Stock value retained"],instructions:[]};
  await fs.writeFile(path.join(project,"mission.json"),JSON.stringify({schema:"mana.mission.v1",id,version:1,spec}));
  run("bridge","import","mission.json");
  assert.match(run("bridge","handoff",id,"stock"),/Track available stock/);
  const c=new Client({name:"installed-package-check",version:"1"});
  let tools;
  try{
    await c.connect(new StdioClientTransport({command:exe,args:["mcp"],cwd:project,env,stderr:"pipe"}));
    tools=(await c.listTools()).tools.map(t=>t.name);assert.ok(tools.includes("mana_lookup"));
    const r=await c.callTool({name:"mana_lookup",arguments:{kind:"graph",query:"BinStock"}});assert.ok(!r.isError);assert.match(r.content[0].text,/BinStock/);
  }finally{await c.close();}
  const guide=path.join(project,"AGENTS.md");
  assert.equal(JSON.parse(run("activate","codex","--minimal")).state,"active");
  assert.ok((await fs.readFile(guide,"utf8")).includes("mana"));
  assert.equal(JSON.parse(run("deactivate","codex")).state,"inactive");
  assert.equal(await fs.stat(guide).catch(()=>null),null);
  return {brandChecksums:sums.length,graph:true,skills:true,bridge:true,mcpTools:tools.length,activationRoundTrip:true};
}
