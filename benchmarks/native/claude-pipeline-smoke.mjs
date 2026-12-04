/** Exercise an installed Claude Code client with a localhost-only static tool-use fixture.
 * No transcripts, credentials, settings or model from an existing agent profile are used.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root=fileURLToPath(new URL("../../",import.meta.url));
const dir=fs.mkdtempSync(path.join(root,".tmp-dist","claude-hook-"));
const project=path.join(dir,"project"),config=path.join(dir,"config"),home=path.join(dir,"mana-home");
for(const p of [project,config,home])fs.mkdirSync(p);
assert.equal(spawnSync("git",["init","-q"],{cwd:project}).status,0);
const sample="observed stable pipeline output\n".repeat(90);
fs.writeFileSync(path.join(project,"observation.txt"),sample);
const entry=path.join(root,"dist/cli/index.js");
const settings=path.join(dir,"settings.json");
const hookCommand='"'+process.execPath.replaceAll("\\","/")+'" "'+entry.replaceAll("\\","/")+'" hook claude';
const probe=path.join(dir,"shape.cjs");
fs.writeFileSync(probe,'const fs=require("node:fs");const r=JSON.parse(fs.readFileSync(0,"utf8")).tool_response;fs.writeFileSync('+JSON.stringify(path.join(dir,"shape.json"))+',JSON.stringify(Object.fromEntries(Object.entries(r??{}).map(([k,v])=>[k,typeof v==="boolean"?v:typeof v==="string"?{type:"string",length:v.length}:typeof v]))));console.log("{}");');
const shapeCommand='"'+process.execPath.replaceAll("\\","/")+'" "'+probe.replaceAll("\\","/")+'"';
fs.writeFileSync(settings,JSON.stringify({hooks:{PostToolUse:[{matcher:"Bash",hooks:[{type:"command",command:hookCommand},{type:"command",command:shapeCommand}]}]}}));
let turns=0,returned=false,sawResult=false;
const service=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  if(!/^\/v1\/messages(?:\?|$)/.test(req.url)){res.writeHead(404);res.end("{}");return;}
  const incoming=JSON.parse(Buffer.concat(chunks).toString());
  const last=incoming.messages?.at(-1)?.content;
  sawResult ||= Array.isArray(last)&&last.some(c=>c.type==="tool_result");
  if(Array.isArray(last)){
    returned ||= last.some(block=>block.type==="tool_result" && !block.is_error &&
      (typeof block.content==="string"?block.content:Array.isArray(block.content)?block.content.map(c=>c.text??"").join(""):"").includes(sample.trimEnd()));
  }
  const tool=turns++===0;
  if(turns>3){res.writeHead(400);res.end("{}");return;}
  const block=tool?{type:"tool_use",id:"toolu_fixture",name:"Bash",input:{command:"cat observation.txt | cat",description:"Read the synthetic fixture"}}:{type:"text",text:"finished"};
  const msg={id:"msg_fixture",type:"message",role:"assistant",model:incoming.model,content:[block],stop_reason:tool?"tool_use":"end_turn",stop_sequence:null,usage:{input_tokens:1,output_tokens:1}};
  if(!incoming.stream){res.setHeader("Content-Type","application/json");res.end(JSON.stringify(msg));return;}
  res.setHeader("Content-Type","text/event-stream");
  const emit=(type,data)=>res.write("event: "+type+"\ndata: "+JSON.stringify({type,...data})+"\n\n");
  emit("message_start",{message:{...msg,content:[],stop_reason:null}});
  emit("content_block_start",{index:0,content_block:tool?{...block,input:{}}:{type:"text",text:""}});
  emit("content_block_delta",{index:0,delta:tool?{type:"input_json_delta",partial_json:JSON.stringify(block.input)}:{type:"text_delta",text:block.text}});
  emit("content_block_stop",{index:0});emit("message_delta",{delta:{stop_reason:msg.stop_reason,stop_sequence:null},usage:{output_tokens:1}});
  emit("message_stop",{});res.end();
});
await new Promise((ok,fail)=>{service.on("error",fail);service.listen(0,"127.0.0.1",ok);});
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|ProgramFiles(?:\(x86\))?|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS)$/i.test(k)));
Object.assign(env,{TEMP:dir,TMP:dir,TMPDIR:dir,USERPROFILE:config,HOME:config,APPDATA:config,LOCALAPPDATA:config,CLAUDE_CONFIG_DIR:config,MANA_HOME:home,
 ANTHROPIC_BASE_URL:"http://127.0.0.1:"+service.address().port,ANTHROPIC_API_KEY:"local-fixture-only",CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:"1",
 DISABLE_AUTOUPDATER:"1",DISABLE_TELEMETRY:"1",HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1",CI:"1"});
try{
  const args=["--print","--setting-sources","project","--settings",settings,"--strict-mcp-config","--mcp-config",'{"mcpServers":{}}',"--tools","Bash","--permission-mode","default","--no-session-persistence","--model","sonnet","Use the single synthetic read."];
  const child=spawn(process.argv[2]??"claude",args,{cwd:project,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
  let error="",output="";
  child.stderr.on("data",b=>{error=(error+b).slice(-4096);});
  child.stdout.on("data",b=>{output=(output+b).slice(-4096);});
  const timer=setTimeout(()=>child.kill(),55000);
  let code;
  try{code=await new Promise((ok,fail)=>{child.once("close",ok);child.once("error",fail);});}finally{clearTimeout(timer);}
  const ledger=fs.readdirSync(home,{recursive:true}).filter(p=>p.endsWith(".json")||p.endsWith(".jsonl"))
    .map(p=>fs.readFileSync(path.join(home,p),"utf8")).join("\n");
  const counters=[...new Set(ledger.match(/claude\.(?:pipeline-[a-z-]+|unsupported-shape|short-output|replaced)/g)??[])];
  const receipt={code,localTurns:turns,toolResult:sawResult,originalVisible:returned,counters};
  fs.writeFileSync(path.join(dir,"receipt.json"),JSON.stringify(receipt));
  console.log(JSON.stringify({...receipt,directory:path.basename(dir)}));
  if(code!==0||!sawResult||!returned||!counters.some(k=>k.startsWith("claude.pipeline-"))){
    // Diagnostic output remains exclusively in the isolated synthetic work directory.
    fs.writeFileSync(path.join(dir,"client-errors.txt"),error+"\n"+output);
    process.exitCode=1;
  }
}finally{service.closeAllConnections();await new Promise(ok=>service.close(ok));}
