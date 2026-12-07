#!/usr/bin/env node
import { promises as fs } from "node:fs";
import process from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readLocalText } from "../core/tools/read-local.js";
import {recordTime} from "../core/metrics/profile.js";
import type {ManaResult} from "../domain/types.js";
import type { CoverageProvider } from "../core/coverage/analyzer.js";
import { aroundResult, boundedRaw, grepResult } from "../core/retrieval/read.js";
import { readResultPage } from "../core/retrieval/page.js";
import { resolveSessionId } from "../core/state/session.js";
import { SessionStateStore } from "../core/state/store.js";
import { ResultStore } from "../core/storage/store.js";

function emitObservation(result:ManaResult){
  if(result.rawStreams){process.stdout.write(result.rawStreams.stdout);process.stderr.write(result.rawStreams.stderr);}
  else console.log(result.text);
}

async function emitContext(text:string,kind:"graph"|"skill"|"catalog"|"bridge",cwd:string,missionId?:string){
  const store=new ResultStore();
  const session=missionId?await (await import("../core/bridge/service.js")).missionSession(cwd,missionId):await resolveSessionId(cwd,store.getHome());
  await store.recordRetrieval(session,"",kind,"cli",text);
  process.stdout.write(text);
}

async function stdinText(maxBytes:number):Promise<string>{
  process.stdin.setEncoding("utf8");
  let input="",size=0;
  for await(const chunk of process.stdin){size+=Buffer.byteLength(chunk);if(size>maxBytes)throw Error("Input exceeds byte limit");input+=chunk;}
  return input;
}

function usage(): never {
  console.error(`Mana Gate

Usage:
  mana run [--observe] -- <command> [args...]
  mana reduce [--memory] -- <command> [args...]
  mana reduce --shell <powershell|bash> -- <one pipeline argument>
  mana session policy
  mana observe <capture.json>
  mana context pack <token-budget> <result-id...>
  mana result show <id|last>
  mana result page <id|last> <stdout|stderr> [byte-offset] [byte-budget]
  mana result grep <id|last> <pattern>
  mana result around <id|last> <pattern> [lines]
  mana debug raw <id|last> [max-lines]
  mana stats | gain
  mana activate <codex|gemini> --minimal [--mcp]
  mana activate <codex|claude> --adoption
  mana adoption report [--verify]
  mana adoption label <codex|claude> <call-id> <requested|spontaneous>
  mana activate claude --observe
  mana activate <codex|claude|gemini> [--prompt-evidence] | deactivate <codex|claude|gemini>
  mana doctor [--context] | mcp
  mana hook <codex|claude|gemini>
  mana context search <id> [--passages|--hybrid] <query>
  mana context find <query>
  mana codec decode <file>
  mana benchmark <runs.jsonl>
  mana benchmark transcript <codex-rollout.jsonl>
  mana discover <codex|claude> <transcript>
  mana session [codex|claude transcript]
  mana result show <id> [first-last]  (one-based canonical lines)
  mana recall <id> [stdout|stderr [offset [bytes]] | --preview <stream> <age-in-turns> | --grep <pattern> | --lines <stream> <start> <count> | --ranges <stream> <ranges>]
  mana result report <id> [report-number [byte-offset]]
  mana result diagnostics <id> [offset]
  mana result delta <base> <target>
  mana result restore <base> <patch.json>
  mana coverage result <id>
  mana coverage <codex|claude> <jsonl-file-or-directory>
  mana state
  mana state goal <text|--clear>
  mana state checkpoint [files...]
  mana state resume
  mana skills search <terms>
  mana skills select <id> [--multi [--compact]] <goal>
  mana skills sections <id>
  mana skills show <id> [--section <line> <sha256>]
  mana skills discover <terms>
  mana skills open-local <id> <revision>
  mana bridge import <mission.md|mission.json|delta.json>
  mana bridge export <id> <md|json> [version]
  mana bridge diff <id> <base-version> [target-version]
  mana bridge context <id> <query>
  mana bridge record <id> <base-sha> <event.json>
  mana bridge handoff <id> <terms>
  mana bridge report <id> [result-id...]
  mana bridge verify <id> <report.json>
  mana session hook                  # JSON on stdin; prints a scoped session ID
  mana graph validate <graph.json>
  mana graph index
  mana graph map "<mission>" [token-budget]
  mana graph select "<mission>" [token-budget]
  mana graph impact <typescript-file> <line> <column>
  mana graph search <query> [limit]
  mana graph query <graph.json> <query> [limit]
  mana tools search <query> [catalog.md] [limit]
`);
  process.exit(2);
}

async function main(): Promise<void> {
  recordTime("cli.ready",performance.now());
  if(process.env.MANA_BENCH_IMPORT_START)recordTime("esm.cli",performance.now()-Number(process.env.MANA_BENCH_IMPORT_START));
  const [subcommand, ...rest] = process.argv.slice(2);
  const cwd = process.cwd();
  if(subcommand==="mcp"){await import("../mcp/server.js");return;}
  if (subcommand === "bridge") {
    const {ManaBridge}=await import("../core/bridge/service.js");
    const {decodeTransfer,serializeMission}=await import("../core/bridge/mission.js");
    const bridge=new ManaBridge(cwd);
    const [operation,id,arg,version]=rest;
    if (!id) usage();
    if (operation === "import") console.log(JSON.stringify(await bridge.import(decodeTransfer(await readLocalText(id,256*1024)))));
    else if (operation === "export" && (arg==="md" || arg==="json")) {
      await emitContext(serializeMission(await bridge.revision(id,version===undefined?undefined:Number(version)),arg),"bridge",cwd,id);
    } else if (operation === "diff" && arg) {
      const {payload,metrics}=await bridge.diff(id,Number(arg),version===undefined?undefined:Number(version));
      await emitContext(payload,"bridge",cwd,id);
      console.error(JSON.stringify(metrics));
    } else if (operation === "context" && arg) await emitContext(JSON.stringify(await bridge.context(id,rest.slice(2).join(" ")))+"\n","bridge",cwd,id);
    else if (operation === "record" && arg && version && rest.length===4)
      console.log(JSON.stringify(await bridge.record(id,arg,JSON.parse(await readLocalText(version,8192)))));
    else if (operation === "handoff" && arg)
      await emitContext(await bridge.handoff(id,rest.slice(2).join(" "))+"\n","bridge",cwd,id);
    else if (operation === "report") await emitContext(JSON.stringify(await bridge.report(id,rest.slice(2)))+"\n","bridge",cwd,id);
    else if (operation === "verify" && arg) console.log(JSON.stringify(await bridge.verify(id,JSON.parse(await readLocalText(arg,256*1024)))));
    else usage();
    return;
  }
  if (subcommand === "skills") {
    const {findSkills,readSkill} = await import("../core/tools/skills.js");
    if(rest[0]==="discover"||rest[0]==="open-local"){
      const {discoverSkills,openSkill}=await import("../core/tools/local-skills.js");
      const text=rest[0]==="discover"?JSON.stringify(await discoverSkills(cwd,rest.slice(1).join(" "))):await openSkill(cwd,rest[1]??"",rest[2]??"");
      await emitContext(text+"\n","skill",cwd);return;
    }
    if(rest[0]==="select"&&rest[1]){
      const {selectSkillSection,selectSkillSections}=await import("../core/tools/skill-sections.js");
      const multi=rest[2]==="--multi";
      const compact=multi && rest[3]==="--compact";
      const goal=rest.slice(compact?4:multi?3:2).join(" ");
      const body=await readSkill(rest[1]);
      if(compact){
        const {compactSkillSelection}=await import("../core/tools/skill-envelope.js");
        await emitContext(compactSkillSelection(await selectSkillSections(rest[1],body,goal)),"skill",cwd);
      }else{
        const result=multi?await selectSkillSections(rest[1],body,goal):await selectSkillSection(rest[1],body,goal);
        await emitContext(JSON.stringify(result)+"\n","skill",cwd);
      }
      return;
    }
    if (rest[0] === "search") await emitContext(JSON.stringify(findSkills(rest.slice(1).join(" ")))+"\n","skill",cwd);
    else if(rest[1] && (rest[0]==="sections"||rest[0]==="show"&&rest.length>2)){
      const {skillExcerpt}=await import("../core/tools/skill-sections.js");
      await emitContext(skillExcerpt(await readSkill(rest[1]),rest[0],rest.slice(2)),"skill",cwd);
    }else if (rest[0] === "show" && rest[1]) await emitContext(await readSkill(rest[1]),"skill",cwd);
    else usage();
    return;
  }
  if (subcommand === "session" && rest[0] === "hook") {
    let input = "";
    let bytes = 0;
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      bytes += Buffer.byteLength(chunk as string);
      if (bytes > 64 * 1024) throw new Error("Hook input too large");
      input += chunk;
    }
    console.log(await resolveSessionId(cwd, undefined, undefined, input));
    return;
  }
  if (subcommand === "graph") {
    const {parseGraph,queryGraph}=await import("../core/graph/validate.js");
    const [operation, file, query, limit] = rest;
    if (operation === "select" && file) {
      const {selectCode}=await import("../core/graph/selection.js");
      await emitContext((await selectCode(cwd,file,Number(query??1500))).text,"graph",cwd);return;
    }
    if (operation === "map" && file) {
      const { workspaceGraph } = await import("../core/graph/index.js");
      const { repoMap } = await import("../core/graph/map.js");
      await emitContext(await repoMap(await workspaceGraph(cwd), file, Number(query ?? 256)), "graph", cwd);
      return;
    }
    if(operation==="impact" && file && query && limit){
      const {symbolImpact}=await import("../core/graph/impact.js");
      await emitContext(JSON.stringify(await symbolImpact(cwd,file,Number(query),Number(limit)))+"\n","graph",cwd);return;
    }
    if (operation === "index" || operation === "search") {
      const { indexWorkspace, workspaceGraph } = await import("../core/graph/index.js");
      if (operation === "index") console.log(JSON.stringify(await indexWorkspace(cwd)));
      else if (file) await emitContext(JSON.stringify(queryGraph(await workspaceGraph(cwd),file,Number(query ?? 20)))+"\n","graph",cwd);
      else usage();
      return;
    }
    if (!file || (operation !== "validate" && operation !== "query")) usage();
    const graph = parseGraph(JSON.parse(await readLocalText(file)));
    if (operation === "validate") console.log(JSON.stringify({status:"VALID", nodes:graph.nodes.length, edges:graph.edges.length}));
    else {
      if (!query) usage();
      await emitContext(JSON.stringify(queryGraph(graph, query, limit === undefined ? 20 : Number(limit)))+"\n","graph",cwd);
    }
    return;
  }
  if (subcommand === "tools" && rest[0] === "search") {
    const {parseCatalog,searchCatalog}=await import("../core/tools/catalog.js");
    const [, query, catalogPath, limit] = rest;
    if (!query) usage();
    const defaultCatalog = fileURLToPath(new URL("../../references/upstream/snapshots/public-apis/README.md", import.meta.url));
    const file = path.resolve(catalogPath ?? process.env.MANA_API_CATALOG ?? defaultCatalog);
    const catalog = parseCatalog(await readLocalText(file));
    if (!catalog.entries.length) throw new Error("No API metadata parsed; check the catalog format and source");
    await emitContext(JSON.stringify(searchCatalog(catalog,query,limit === undefined ? 10 : Number(limit)))+"\n","catalog",cwd);
    return;
  }
  if(subcommand==="codec" && rest[0]==="decode" && rest[1]){
    const {decodeTable}=await import("../core/context/codec.js");
    process.stdout.write(decodeTable(await readLocalText(rest[1],4*1024*1024)));
    return;
  }
  if(subcommand==="hook" && ["codex","claude","gemini"].includes(rest[0]??"")){
    const {nativeHook}=await import("../core/context/native-hook.js");
    let input="",size=0; process.stdin.setEncoding("utf8");
    for await(const chunk of process.stdin){size+=Buffer.byteLength(chunk);if(size>16*1024*1024){console.log("{}");return;}input+=chunk;}
    const {timed,recordTime}=await import("../core/metrics/profile.js");
    recordTime("hook.dispatch",performance.now());
    console.log(JSON.stringify(await timed("hook.body",()=>nativeHook(rest[0]!,JSON.parse(input),cwd,undefined,rest[1]==="--observe"))));
    return;
  }
  if(subcommand==="activate"||subcommand==="deactivate"){
    const client=rest[0],flags=rest.slice(1);
    const minimal=flags.includes("--minimal"),promptEvidence=flags.includes("--prompt-evidence");
    // `--minimal` and `--mcp` stay Codex/Gemini only; `--prompt-evidence` applies to any client
    // that defines a per-turn event, and never to a deactivation, which replays its journal.
    const observing=flags.includes("--observe"),adopting=flags.includes("--adoption");
    const known=["--minimal","--mcp","--prompt-evidence","--observe","--adoption"];
    const badShape=(adopting&&(flags.length!==1||client==="gemini"))||(observing&&(client!=="claude"||flags.length!==1))||flags.some(f=>!known.includes(f))||new Set(flags).size!==flags.length
      ||(flags.includes("--mcp")&&!minimal)||(minimal&&(client==="claude"||promptEvidence));
    if((client!=="codex"&&client!=="claude"&&client!=="gemini")||flags.length&&(subcommand!=="activate"||badShape))usage();
    const {configureClient}=await import("../core/integration/activate.js");
    console.log(JSON.stringify({client,promptEvidence,state:await configureClient(cwd,client,subcommand==="activate",fileURLToPath(import.meta.url),adopting?"adoption":observing?"observe":minimal?(flags.includes("--mcp")?"minimal-mcp":"minimal"):"standard",promptEvidence)}));return;
  }
  if(subcommand==="adoption"){
    const {adoptionReport,labelAdoption}=await import("../core/integration/adoption-receipts.js");
    const [operation,client,id,origin]=rest;
    if(operation==="report" && (rest.length===1||rest.length===2&&client==="--verify")){
      console.log(JSON.stringify(await adoptionReport(cwd,client==="--verify")));return;
    }
    if(operation==="label" && rest.length===4 && (client==="codex"||client==="claude") && /^[1-9]\d*$/.test(id??"") && (origin==="requested"||origin==="spontaneous")){
      await labelAdoption(cwd,client,Number(id),origin);return;
    }
    return usage();
  }
  if(subcommand==="doctor" && rest[0]==="--context"){
    const {instructionCost}=await import("../core/integration/instruction-cost.js");
    console.log(JSON.stringify(await instructionCost(cwd)));return;
  }
  if(subcommand==="doctor"){
    const {activeClient,continuityHooks,installedContinuity,clientVersions}=await import("../core/integration/activate.js");
    const clients={codex:await activeClient(cwd,"codex"),claude:await activeClient(cwd,"claude"),gemini:await activeClient(cwd,"gemini")};
    // What activation would install per client, what this project actually carries, and whether the
    // installed client is one whose hook contract was verified against the frozen table.
    const versions=await clientVersions();
    const continuity=Object.fromEntries(await Promise.all((Object.keys(continuityHooks) as (keyof typeof continuityHooks)[]).map(async client=>[client,{
      available:continuityHooks[client].map(hook=>hook.event+(hook.matcher?"("+hook.matcher+")":"")+(hook.optional?" [--prompt-evidence]":"")),
      installed:await installedContinuity(cwd,client),
      ...versions[client],
    }])));
    const {clientAdoption}=await import("../core/integration/adoption.js");
    const [codex,claude]=await Promise.all([clientAdoption(cwd,"codex",clients.codex),clientAdoption(cwd,"claude",clients.claude)]);
    let fts5=false;
    try{const {DatabaseSync}=await import("node:sqlite");const db=new DatabaseSync(":memory:");try{db.exec("CREATE VIRTUAL TABLE probe USING fts5(body)");fts5=true;}finally{db.close();}}catch{}
    console.log(JSON.stringify({node:process.version,platform:process.platform,fts5,clients,adoption:{codex,claude},continuity,contextMode:process.env.MANA_CONTEXT_MODE??"auto",tokenizer:"o200k_base",store:new ResultStore().getHome()}));return;
  }
  if(subcommand==="benchmark" && rest[0]==="transcript" && rest[1]){
    const {transcriptMetrics}=await import("../core/metrics/transcript.js");
    console.log(JSON.stringify(await transcriptMetrics(rest[1]),null,2));return;
  }
  if(subcommand==="benchmark" && rest[0]){
    const {summarizeTrials}=await import("../core/metrics/trials.js");
    console.log(JSON.stringify(summarizeTrials((await readLocalText(rest[0],8*1024*1024)).trim().split(/\r?\n/).map(line=>JSON.parse(line))),null,2));return;
  }
  if(subcommand==="session" && rest[0]==="policy"){
    const {sessionPolicy}=await import("../core/context/session-policy.js");console.log(JSON.stringify(await sessionPolicy(cwd)));return;
  }
  if(subcommand==="run"||subcommand==="reduce"){
    if(subcommand==="reduce" && rest[0]==="--shell"){
      if(rest.length!==4 || !["powershell","bash"].includes(rest[1]!) || rest[2]!=="--")usage();
      const {nativeShell}=await import("./shell.js");
      process.exitCode=await nativeShell(rest);
      return;
    }
    const separator=rest.indexOf("--");
    const flags=separator<0?[]:rest.slice(0,separator);
    const observing=flags.includes("--observe");
    if(flags.some(f=>f!=="--memory" && f!=="--observe") || (observing && (subcommand!=="run" || flags.length!==1 || process.env.MANA_STORAGE==="memory")))usage();
    const [executable,...args]=separator<0?rest:rest.slice(separator+1);
    if(!executable)usage();
    const {runCli}=await import("./run.js");
    return runCli({executable,args,cwd},subcommand==="reduce",flags.includes("--memory")||process.env.MANA_STORAGE==="memory",observing);
  }
  const sessionId = await resolveSessionId(cwd);
  const store = new ResultStore();
  const stateStore = new SessionStateStore(store.getHome());
  if (subcommand === "gain" || subcommand === "session" && rest.length === 0) {
    if(subcommand==="gain" && rest.some(arg=>arg!=="--history")) usage();
    const stats=await (await import("../core/metrics/stats.js")).collectSessionStats(sessionId,store,rest.includes("--history"));
    const report=subcommand==="session"?{state:await stateStore.read(sessionId),stats}:stats;
    console.log(JSON.stringify(report,null,2));
    return;
  }
  if (subcommand === "discover" || subcommand === "session") {
    if ((rest[0] !== "codex" && rest[0] !== "claude") || !rest[1]) usage();
    console.log(JSON.stringify(await (await import("../core/coverage/analyzer.js")).analyzeCoverage(rest[0],rest[1]),null,2));
    return;
  }
  if (subcommand === "recall") {
    const [id, stream="stdout", offset="0", budget="8192"]=rest;
    if(!id) usage();
    if(stream==="--preview" && (offset==="stdout"||offset==="stderr") && rest.length===4){
      const {previewEvidence}=await import("../core/retrieval/preview.js");
      process.stdout.write(await previewEvidence(store,sessionId,id,offset,Number(budget)));
    }
    else if(stream==="--grep" && rest[2]) console.log(await grepResult(sessionId,id,rest[2],200,store,"cli"));
    else if(stream==="--ranges" && (offset==="stdout"||offset==="stderr") && rest.length===4){
      const {readLineRanges}=await import("../core/retrieval/lines.js");
      console.log(JSON.stringify(await readLineRanges(store,sessionId,id,offset,budget)));
    }
    else if(stream==="--lines" && (offset==="stdout"||offset==="stderr") && rest.length===5){
      const {readLineWindow}=await import("../core/retrieval/lines.js");
      console.log(JSON.stringify(await readLineWindow(store,sessionId,id,offset,Number(budget),Number(rest[4]))));
    }
    else if(stream==="stdout" || stream==="stderr") console.log(JSON.stringify(await readResultPage(sessionId,id,stream,Number(offset),Number(budget),store)));
    else usage();
    return;
  }
  if(subcommand==="context" && rest[0]==="find" && rest[1]){
    const {findEvidence}=await import("../core/retrieval/find.js");
    console.log(JSON.stringify(await findEvidence(store,sessionId,rest.slice(1).join(" "),"cli")));return;
  }
  if(subcommand==="context" && rest[0]==="search" && rest[1] && rest[2]){
    const {searchEvidence}=await import("../core/retrieval/search.js");
    const mode=rest[2]==="--hybrid"?"hybrid":rest[2]==="--passages"?"passage":"line";
    console.log(JSON.stringify(await searchEvidence(store,sessionId,rest[1],rest.slice(mode==="line"?2:3).join(" "),10,"cli",mode)));return;
  }
  if(subcommand==="context" && rest[0]==="pack") {
    const refs=rest.slice(2);
    if(refs.length<1 || refs.length>32) usage();
    const results=await Promise.all(refs.map(async ref=>{
      const id=await store.resolveResultId(sessionId,ref);
      const result=await store.readReduced(sessionId,id);
      if(!result || result.resultId!==id) throw new Error("Reduced observation unavailable: "+id);
      return result;
    }));
    const packed=await stateStore.pack(sessionId,results,Number(rest[1]));
    await store.recordRetrieval(sessionId,"","pack","cli",packed.text);
    process.stdout.write(packed.text);
    console.error(JSON.stringify(packed.metrics));
    return;
  }

  if (subcommand === "observe" && rest.length===1) {
    const {observe}=await import("../core/execution/observe.js");
    const result=await observe(JSON.parse(rest[0]==="-"?await stdinText(16*1024*1024):await readLocalText(rest[0]!,16*1024*1024)),cwd,sessionId,store);
    emitObservation(result);
    process.exitCode=result.exitCode??1;
    return;
  }

  if (subcommand === "result") {
    const [operation, requested, pattern, linesArg] = rest;
    if (!operation || !requested) usage();
    if ((operation==="delta" || operation==="restore") && pattern) {
      const {exportDelta,restoreEvidence}=await import("../core/retrieval/delta.js");
      const text=operation==="delta"?await exportDelta(store,sessionId,requested,pattern):await restoreEvidence(store,sessionId,requested,JSON.parse(await readLocalText(pattern,16*1024*1024)));
      process.stdout.write(text);return;
    }
    if (operation === "page") {
      if (pattern !== "stdout" && pattern !== "stderr") usage();
      console.log(JSON.stringify(await readResultPage(sessionId, requested, pattern,
        Number(linesArg ?? 0), Number(rest[4] ?? 8192), store)));
      return;
    }
    const resultId = await store.resolveResultId(sessionId, requested);

    if(operation==="report"){
      const {readReportPage}=await import("../core/retrieval/page.js");console.log(JSON.stringify(await readReportPage(sessionId,resultId,Number(pattern??0),Number(linesArg??0),store)));return;
    }
    if (operation === "diagnostics") {
      const offset=Number(pattern??0);
      if(!Number.isSafeInteger(offset)||offset<0) usage();
      const {verifyRaw}=await import("../core/retrieval/verified-raw.js");
      await verifyRaw(store,sessionId,resultId);
      const {scanSignals}=await import("../core/context/signals.js");
      const text=JSON.stringify(await scanSignals(store.paths(sessionId,resultId),"",offset));
      await store.recordRetrieval(sessionId,resultId,"diagnostics","cli",text);
      console.log(text);
      return;
    }
    if (operation === "show") {
      if(rest.length>3)usage();
      const {showReduced}=await import("../core/retrieval/reduced.js");
      const text=await showReduced(store,sessionId,resultId,pattern);
      if(text!==undefined){console.log(text);return;}
      if(pattern!==undefined)throw Error("No canonical range for this result");
      const raw = await boundedRaw(sessionId, resultId, 500, store, "cli");
      console.log(raw.text);
      return;
    }

    if (operation === "grep") {
      if (!pattern) usage();
      console.log(await grepResult(sessionId, resultId, pattern, 200, store, "cli"));
      return;
    }

    if (operation === "around") {
      if (!pattern) usage();
      const radius = Math.min(Math.max(Number(linesArg ?? 20), 1), 100);
      console.log(await aroundResult(sessionId, resultId, pattern, radius, store, "cli"));
      return;
    }
    usage();
  }

  if (subcommand === "debug") {
    const [operation, requested, maxLinesArg] = rest;
    if (operation !== "raw" || !requested) usage();
    const resultId = await store.resolveResultId(sessionId, requested);
    const {readCombined}=await import("../core/retrieval/verified-raw.js");
    const raw=await readCombined(sessionId,resultId,store);
    if (!maxLinesArg) {
      await store.recordRetrieval(sessionId,resultId,"raw","cli",raw,undefined,{kind:"full"});
      process.stdout.write(raw);
      return;
    }
    const limit = Math.max(1, Number(maxLinesArg));
    const text=raw.split(/\r?\n/).slice(0,limit).join("\n");
    await store.recordRetrieval(sessionId,resultId,"raw","cli",text,undefined,{kind:"raw",stream:"combined",ranges:[[0,limit]],text:raw});
    console.log(text);
    return;
  }

  if (subcommand === "coverage") {
    const [providerArg, transcriptPath] = rest;
    if(providerArg==="result" && transcriptPath){
      const report=await (await import("../core/coverage/integrity.js")).inspectIntegrity(store,sessionId,transcriptPath);
      console.log(JSON.stringify(report));if(report.damaged)process.exitCode=1;return;
    }
    if ((providerArg !== "codex" && providerArg !== "claude") || !transcriptPath) usage();
    const coverage = await (await import("../core/coverage/analyzer.js")).analyzeCoverage(providerArg as CoverageProvider, transcriptPath);
    console.log([
      `[MANA COVERAGE] provider=${coverage.provider}`,
      `files=${coverage.transcriptFiles}`,
      `mana_calls=${coverage.manaCalls} direct_shell_calls=${coverage.directShellCalls}`,
      `total_command_tool_calls=${coverage.totalCommandCalls}`,
      `coverage=${coverage.coveragePercent}%`,
      "note=coverage counts tool calls, not individual shell subcommands inside &&/pipes",
    ].join("\n"));
    return;
  }

  if (subcommand === "stats") {
    const stats = await (await import("../core/metrics/stats.js")).collectSessionStats(sessionId, store);
    console.log([
      `[MANA STATS] session=${stats.sessionId}`,
      `executions=${stats.executions} mcp=${stats.mcpExecutions} cli=${stats.cliExecutions}`,
      `raw_tokens=${stats.rawTokens} returned_tokens=${stats.returnedTokens}`,
      `saved_tokens=${stats.savedTokens} reduction=${stats.reductionPercent}%`,
      `avg_execution_ms=${stats.averageExecutionMs} avg_reducer_ms=${stats.averageReducerMs}`,
      `retrievals=${stats.retrievalCount} mcp_retrievals=${stats.mcpRetrievalCount} retrieval_rate=${stats.retrievalRatePercent}%`,
      "coverage=requires_agent_transcript_analysis",
    ].join("\n"));
    return;
  }

  if (subcommand === "state") {
    const [operation, ...args] = rest;
    if (operation === "checkpoint" || operation === "resume") {
      const result = operation === "checkpoint" ? await stateStore.checkpoint(sessionId,cwd,args) : await stateStore.resume(sessionId,cwd);
      console.log(JSON.stringify(result));
      return;
    }
    if (!operation) {
      console.log(JSON.stringify(await stateStore.read(sessionId), null, 2));
      return;
    }
    if (operation === "goal") {
      const clear = args[0] === "--clear";
      const goal = clear ? undefined : args.join(" ").trim();
      if (!clear && !goal) usage();
      console.log(JSON.stringify(await stateStore.setGoal(sessionId, goal), null, 2));
      return;
    }
    usage();
  }

  usage();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
