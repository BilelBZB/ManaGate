import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import os from "node:os";
import {promises as fs} from "node:fs";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {fileURLToPath} from "node:url";
import {parse} from "smol-toml";
import {adoptionCheck,configureClient} from "../src/core/integration/activate.js";
import {adoptionReport,labelAdoption,recordAdoption} from "../src/core/integration/adoption-receipts.js";
import {instructionCost} from "../src/core/integration/instruction-cost.js";

test("opt-in instructions match live tools/list, isolate clients, preserve bytes, distinguish intent and result",async()=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"mana-adoption-")),prior=process.env.MANA_HOME;
  const root=path.join(base,"project"),home=path.join(base,"home");
  await fs.mkdir(path.join(root,".codex"),{recursive:true});process.env.MANA_HOME=home;
  const cli=fileURLToPath(new URL("../src/cli/index.js",import.meta.url));
  try{
    for(const client of ["codex","claude"] as const){
      const name=client==="codex"?"codex-mcp-client":"claude-code";
      const file=client==="codex"?"AGENTS.override.md":"CLAUDE.md",config=client==="codex"?".codex/config.toml":".mcp.json";
      const instructions="\uFEFF# My project\r\nPreserve these settings.\r\n",settings=client==="codex"?"# user settings\r\n":"\uFEFF{\r\n  \"mcpServers\": {}\r\n}\r\n";
      await fs.writeFile(path.join(root,file),instructions);await fs.writeFile(path.join(root,config),settings);
      const cost=async()=>(await instructionCost(root)).files.find(f=>f.file===file)!.tokens;
      const before=await cost();
      await configureClient(root,client,true,cli,"adoption");
      const check=await adoptionCheck(await fs.realpath(root),client);
      assert.ok(check);assert.ok((await cost())-before<100);
      const installed=await fs.readFile(path.join(root,config),"utf8");
      const conf=client==="codex"?parse(installed).mcp_servers:JSON.parse(installed).mcpServers;
      const entry=(conf as {mana:{env:Record<string,string>;args:string[];command:string}}).mana;
      assert.equal(entry.env.MANA_MCP_PROFILE,"context");
      const sdk=new Client({name,version:"synthetic"});
      try{
        await sdk.connect(new StdioClientTransport({command:entry.command,args:entry.args,cwd:base,env:{...entry.env,MANA_HOME:home}}));
        const tools=(await sdk.listTools()).tools.map(t=>t.name);
        assert.deepEqual(tools,["mana_lookup"]);
        const guide=await fs.readFile(path.join(root,file),"utf8");
        assert.deepEqual([...new Set(guide.match(/\bmana_[a-z_]+/g))],tools);
        const reply=await sdk.callTool({name:"mana_lookup",arguments:{kind:"skill",query:"springboot-tdd "+check}});
        assert.ok(!reply.isError);
      }finally{await sdk.close();}
      await Promise.all([true,false].map(success=>recordAdoption(root,name,{kind:"graph",query:"NEVER_RECORD_THIS_QUERY",success})));
      await recordAdoption(root,"unknown-client","schemas");
      await labelAdoption(root,client,2,"spontaneous");await labelAdoption(root,client,2,"spontaneous");
      await assert.rejects(labelAdoption(root,client,2,"requested"));
      const report=(await adoptionReport(root)).clients.find(c=>c.client===client)!;
      assert.ok(report.schemaLists>=1);
      assert.deepEqual([report.guideConfirmed,report.calls,report.requested,report.spontaneous,report.successful,report.unattributed],[1,3,1,1,2,1]);
      assert.ok(!JSON.stringify(report).includes("NEVER_RECORD_THIS_QUERY"));
      await configureClient(root,client,false,cli);
      assert.equal(await fs.readFile(path.join(root,config),"utf8"),settings);
      assert.equal(await fs.readFile(path.join(root,file),"utf8"),instructions);
      await recordAdoption(root,name,"schemas");
      assert.equal((await adoptionReport(root)).clients.find(c=>c.client===client)!.schemaLists,report.schemaLists);
    }
    assert.ok((await adoptionReport(base)).clients.every(c=>c.status==="no-data"));
  }finally{if(prior===undefined)delete process.env.MANA_HOME;else process.env.MANA_HOME=prior;}
});
