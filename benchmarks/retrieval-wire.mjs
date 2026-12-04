import path from "node:path";
import assert from "node:assert/strict";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

/** Record JSON-RPC requests and responses after negotiation, account setup once, discard response bodies. */
export async function measureWire(home,ids,queries){
  const arms={};
  for(const mode of ["line","passage","auto","hybrid"]){
    const client=new Client({name:"mana-local-retrieval",version:"1"});
    const transport=new StdioClientTransport({command:process.execPath,args:[path.resolve("dist/mcp/server.js")],cwd:home,
      env:{MANA_HOME:home,MANA_MCP_ROOT:home,MANA_SESSION_ID:"HOLDOUT",MANA_MCP_PROFILE:"context",MANA_RETRIEVAL_MODE:mode}});
    const frames=[];
    const send=transport.send.bind(transport);
    transport.send=async message=>{frames.push(JSON.stringify(message)+"\n");return send(message);};
    const tokens=async()=>{const sizes=await Promise.all(frames.splice(0).map(countTokens));return sizes.reduce((n,x)=>n+x,0);};
    try {
      await client.connect(transport);
      frames.length=0;
      const receive=transport.onmessage.bind(transport);
      transport.onmessage=(message,...rest)=>{frames.push(JSON.stringify(message)+"\n");receive(message,...rest);};
      const schema=await client.listTools();
      assert.deepEqual(schema.tools.map(t=>t.name),["mana_lookup"]);
      const setup=await tokens();
      const rows=[];
      for(const q of queries){
        const started=performance.now();
        const result=await client.callTool({name:"mana_lookup",arguments:{kind:"evidence",query:q.query,resultId:ids.get(q.source)}});
        const ms=+(performance.now()-started).toFixed(2);
        assert.ok(!result.isError);
        const data=JSON.parse(result.content[0].text);
        const rank=data.hits.findIndex(hit=>q.expect.some(e=>hit.excerpt.includes(e)||hit.excerpt.replace(/\[([^\][\n]+)\]/g,"$1").includes(e)))+1;
        assert.equal(frames.length,2);
        rows.push({id:q.id,rank:rank||null,tokens:await tokens(),ms});
      }
      arms[mode]={toolsListTokens:setup,calls:rows.length,rankedInFive:rows.filter(r=>r.rank&&r.rank<=5).length,
        totalTokens:setup+rows.reduce((n,r)=>n+r.tokens,0),p50Ms:rows.map(r=>r.ms).sort((a,b)=>a-b)[Math.floor(rows.length/2)],rows};
    }finally{await client.close();}
  }
  return arms;
}
