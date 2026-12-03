import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {mkdtemp,mkdir} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const project=fileURLToPath(new URL("../",import.meta.url));
await mkdir(path.join(project,".tmp-dist"),{recursive:true});
const home=await mkdtemp(path.join(project,".tmp-dist","schema-"));
const rows=[];
for(const profile of ["developer","context","full"]){
  const c=new Client({name:"mana-bench",version:"1"});
  try{
    await c.connect(new StdioClientTransport({command:process.execPath,args:[path.join(project,"dist/cli/index.js"),"mcp"],cwd:project,
      env:{MANA_HOME:home,MANA_SESSION_ID:"BENCH_"+profile,MANA_MCP_PROFILE:profile}}));
    const {tools}=await c.listTools();
    if(profile==="context"){
      if(tools.length!==1 || tools[0].name!=="mana_lookup")throw Error("Unexpected context tool surface");
      for(const [kind,query] of [["skill","spring"],["catalog","weather"]]){
        const reply=await c.callTool({name:"mana_lookup",arguments:{kind,query}});
        if(reply.isError || !reply.content[0]?.text)throw Error("Lookup failed: "+kind);
      }
    }
    rows.push({experiment:{context:"M-min",developer:"M-dev",full:"M-full"}[profile],profile,tools:tools.map(t=>t.name),schemaTokens:await countTokens(JSON.stringify(tools))});
  }finally{await c.close();}
}
console.log(JSON.stringify({scope:"serialized tools/list array",tokenizer:"o200k_base",rows},null,2));
