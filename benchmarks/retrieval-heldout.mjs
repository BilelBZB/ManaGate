// Frozen source-scoped questions from Context Mode. Only metrics and positions are exported.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {performance} from "node:perf_hooks";
import {ResultStore} from "../dist/core/storage/store.js";
import {searchEvidence} from "../dist/core/retrieval/search.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {redactSensitiveText} from "../dist/core/redaction/value.js";
const project=process.cwd();
const lock=JSON.parse(await fs.readFile("references/upstream/research.lock.json","utf8")).repositories["mksglu/context-mode"];
const base=path.resolve(process.env.MANA_RESEARCH_ROOT??path.join(project,".mana-upstream-cache/research"),"mksglu/context-mode",lock.revision);
async function readFixture(relative){
  const spec=lock.files.find(f=>f.path===relative);
  if(!spec)throw Error("Missing locked fixture "+relative);
  const bytes=await fs.readFile(path.join(base,relative));
  if(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")!==spec.sha)throw Error("Changed reference fixture");
  return bytes.toString("utf8");
}
const corpus=JSON.parse(await readFixture("e2e/fixtures/search/heldout.json"));
const home=await fs.mkdtemp(path.resolve(".tmp-dist/fts-heldout-")),store=new ResultStore(home);
const {namedSession}=await import("../dist/core/state/named-session.js");
const session=await namedSession(home,home,"HOLDOUT");
const moduleFiles=["store/fts","store/db","store/schema","store/open-read","store/words","store/snippet","contracts/constants","contracts/errors","index/chunk"];
for(const file of moduleFiles)await readFixture("src/core/"+file+".ts");
const upstream=file=>import(pathToFileURL(path.join(base,"src/core",file+".ts")).href);
const [{applyMigrations},{chunkText},{ftsInsert,ftsQuery}]=await Promise.all([upstream("store/schema"),upstream("index/chunk"),upstream("store/fts")]);
const db={raw:new DatabaseSync(path.join(home,"reference.sqlite"))};applyMigrations(db.raw,0);
const ctx={worktree:"fixture"};
const ids=new Map();
for(const [i,s] of corpus.sources.entries()){
  const id=(i+1).toString(16).toUpperCase().padStart(8,"0");
  ids.set(s.label,id);
  const raw=s.fixture?await readFixture(s.fixture):s.concat?(await Promise.all(s.concat.map(readFixture))).join(s.sep):
    JSON.parse(await readFixture(s.mcpTools)).map(t=>"### "+t.name+"\n\n"+t.description).join("\n\n---\n\n");
  const files=store.paths(session,id);await fs.mkdir(files.directory,{recursive:true});
  const safe=redactSensitiveText(raw);
  ftsInsert(db,{sessionId:session,worktree:ctx.worktree,agent:"codex",kind:"content",label:s.label,createdAt:i+1},chunkText(safe,"md"));
  await fs.writeFile(files.stdout,safe);await fs.writeFile(files.stderr,"");
  await fs.writeFile(files.metadata,JSON.stringify({id,sessionId:session,finishedAt:"2026-01-01T00:00:00Z"}));
  // Build once before timing either arm.
  await searchEvidence(store,session,id,"warmup",1,"internal");
}
const arms={};
for(const mode of ["contextMode","line","passage","auto","hybrid"]){
  const per=[];
  for(const q of corpus.queries){
    const t=performance.now();
    const res=mode==="contextMode"?{hits:ftsQuery(db,q.query,"session",ctx,session,10,0,q.source)}:
      await searchEvidence(store,session,ids.get(q.source),q.query,10,"internal",mode);
    const ms=+(performance.now()-t).toFixed(2);
    // FTS brackets mark hits, even inside code identifiers. Also retain unmodified text for literal brackets.
    const rank=res.hits.findIndex(hit=>q.expect.some(e=>String(hit.excerpt??hit.snippet).includes(e)||String(hit.excerpt??hit.snippet).replace(/\[([^\][\n]+)\]/g,"$1").includes(e)))+1;
    per.push({id:q.id,kind:q.kind,rank:rank||null,tokens:await countTokens(JSON.stringify(res)),ms});
  }
  arms[mode]={recallAt5:per.filter(r=>r.rank&&r.rank<=5).length/per.length,
    mrrAt10:+(per.reduce((n,r)=>n+(r.rank?1/r.rank:0),0)/per.length).toFixed(3),
    tokens:per.reduce((n,r)=>n+r.tokens,0),p50Ms:per.map(r=>r.ms).sort((a,b)=>a-b)[Math.floor(per.length/2)],per};
}
db.raw.close();
const {measureWire}=await import("./retrieval-wire.mjs");
const wire=await measureWire(home,ids,corpus.queries);
console.log(JSON.stringify({reference:lock.revision,referenceQueries:corpus.queries.length,scope:"Source given, first 10 displayed excerpts, exact expected substring, optional FTS highlight removal. Local o200k tokens include each arm’s result object, excluding MCP envelopes. Context Mode uses its pinned chunkText, ftsInsert, ftsQuery and snippet rendering on the same redacted source. Index construction excluded from timing. No provider.",arms,wire},null,2));
