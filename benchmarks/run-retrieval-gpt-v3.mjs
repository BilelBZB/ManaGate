/** Mana Gate: frozen GPT v3 holdout; four local Linux measurements, no build/provider/network.
 * Uses the existing corrected blind adapter at ab924a1. Does not change its scoring or reads.
 * Run from an existing checkout descended from TOOLING, after committing/publishing these files.
 * node benchmarks/run-retrieval-gpt-v3.mjs --candidate=/path/mana-472 --reference=/path/mana-ec --out=/new/dir
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const CORPUS_SHA256='61343f7f6aa919557869cbf774b1397d50490e0ff97de0f29d187599e070df32';
export const TOOLING='ab924a1198dabc75bd21d416fd88f6780a446d87';
export const CORPUS_PATH='benchmarks/retrieval/qualification-gpt-v3.json';
export const EXPECTED_BINARIES={
 candidate:{commit:'472a200aec453bead24ab1bdedadc1829814c966',sha256:'904aba657607496be77f6294820df4d7266ed2938beb76c82e3630149724a1c1'},
 reference:{commit:'ec3a0230f2634d92ba9d3c133667c74aefcc6975',sha256:'fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733'}
};
export const PLAN=[
 {id:'reference-default',binary:'reference',mode:'default'},
 {id:'candidate-default',binary:'candidate',mode:'default'},
 {id:'candidate-hybrid',binary:'candidate',mode:'hybrid'},
 {id:'reference-hybrid',binary:'reference',mode:'hybrid'}
];
const TOOLS=['benchmarks/verify-retrieval-holdout.mjs','benchmarks/retrieval-qualification-gpt.mjs',
 'benchmarks/retrieval-qualification-gpt-selftest.mjs','benchmarks/test-retrieval-adapter-labsetup.mjs'];
const OWN_FILES=[CORPUS_PATH,CORPUS_PATH+'.sha256','benchmarks/run-retrieval-gpt-v3.mjs',
 'benchmarks/test-retrieval-gpt-v3-batch.mjs','docs/r2c/QUALIF_RETRIEVAL_GPT_V3_LOT_COMPLET.md'];
export const PRIOR=['annotated-v1','tuning-v1','qualification-gpt-v1','qualification-gpt-v2'].map(n=>'benchmarks/retrieval/'+n+'.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
const ok=r=>r.verdict!=='technical-failure'&&r.firstCall?.status===0;
const sum=(rs,k)=>rs.reduce((n,r)=>n+r[k],0);
const digest=file=>{const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.alloc(1<<20);
 try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null))>0;)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest('hex');};

/** Unknown costs are null; technical errors never count as successful retrieval. */
export function aggregate(rows){
 const good=rows.filter(ok),cost=rows.every(r=>r.costComplete===true&&validCount(r.tokensFirst)&&validCount(r.tokensCumulative));
 return {questions:rows.length,technicalFailures:rows.length-good.length,
  rereadFailures:rows.reduce((n,r)=>n+(r.rereads??[]).filter(x=>x.status!==0||x.verdict!=='ok').length,0),
  located:good.filter(r=>r.located).length,completeFirst:good.filter(r=>r.completeFirst).length,
  completeAfter:good.filter(r=>r.completeAfter).length,requiredFound:sum(good,'requiredFound'),requiredExpected:sum(rows,'requiredExpected'),
  calls:sum(rows,'calls'),costComplete:cost,tokensFirst:cost?sum(rows,'tokensFirst'):null,tokensCumulative:cost?sum(rows,'tokensCumulative'):null};
}
function keyed(rows){const out=new Map();for(const r of rows){const k=r.id+'|'+r.mode;assert.ok(!out.has(k),'duplicate row '+k);out.set(k,r);}return out;}
function elementMap(row){const m=new Map();for(const e of row.elements??[]){assert.equal(typeof e.required,'string');assert.ok(!m.has(e.required),'duplicate expected element');m.set(e.required,e.correctProvenance===true);}return m;}
/** Compares literal elements, not just totals; swapping one fact for another is a loss AND gain. */
export function compareRows(before,after){
 const a=keyed(before),b=keyed(after);assert.deepEqual([...a.keys()].sort(),[...b.keys()].sort(),'different comparison scopes');
 return [...a].map(([key,x])=>{
  const y=b.get(key);assert.equal(x.requiredExpected,y.requiredExpected,'changed denominator '+key);
  const ax=elementMap(x),ay=elementMap(y);assert.equal(ax.size,x.requiredExpected);assert.equal(ay.size,y.requiredExpected);
  assert.deepEqual([...ax.keys()].sort(),[...ay.keys()].sort(),'changed element identities '+key);
  const comparable=ok(x)&&ok(y);
  return {key,comparable,technicalBefore:!ok(x),technicalAfter:!ok(y),
   gainedComplete:comparable&&!x.completeAfter&&y.completeAfter,lostComplete:comparable&&x.completeAfter&&!y.completeAfter,
   gainedElements:comparable?[...ax.keys()].filter(k=>!ax.get(k)&&ay.get(k)):null,
   lostElements:comparable?[...ax.keys()].filter(k=>ax.get(k)&&!ay.get(k)):null,
   beforeElements:ok(x)?x.requiredFound:null,afterElements:ok(y)?y.requiredFound:null,
   beforeTokens:x.costComplete?x.tokensCumulative:null,afterTokens:y.costComplete?y.tokensCumulative:null};
 });
}
export function expectedKeys(c){return c.questions.flatMap(q=>(q.source==='*'?['find (session)','find --sessions','find --sessions --here']:['line','passage','hybrid','grep']).map(m=>q.id+'|'+m)).sort();}
/** Strict report completeness, mode provenance and element identities; no thresholds invented. */
export function validateReport(report,c,expectedHash,mode){
 assert.equal(report.launcherSha256,expectedHash,'wrong report binary');assert.equal(report.retrievalMode,mode,'wrong retrieval mode');
 assert.equal(report.corpus.sha256,CORPUS_SHA256,'wrong corpus');assert.equal(report.corpus.revision,c.revision,'wrong source revision');
 assert.equal(report.plan.maxHits,2);assert.equal(report.plan.maxLines,40);
 assert.deepEqual(report.rows.map(r=>r.id+'|'+r.mode).sort(),expectedKeys(c),'missing, extra or duplicate result rows');
 const qs=new Map(c.questions.map(q=>[q.id,q]));
 for(const r of report.rows){const q=qs.get(r.id);assert.equal(r.requiredExpected,q.required.length);
  const es=elementMap(r);assert.deepEqual([...es.keys()].sort(),[...q.required].sort(),'changed expected elements');
  for(const k of ['requiredFound','requiredExpected','requiredFoundFirst','calls'])assert.ok(validCount(r[k]),'invalid '+k);
  assert.equal(r.requiredFound,[...es.values()].filter(Boolean).length,'element/count disagreement');
  assert.ok(r.requiredFoundFirst<=r.requiredFound&&r.requiredFound<=r.requiredExpected);
  assert.equal(r.calls,1+(r.rereads??[]).length);assert.ok(r.calls<=(r.mode==='grep'?2:3));
  if(r.completeAfter){assert.ok(ok(r));assert.equal(r.requiredFound,r.requiredExpected);}
  if(r.completeFirst){assert.ok(ok(r));assert.equal(r.requiredFoundFirst,r.requiredExpected);}
  if(r.costComplete){assert.ok(validCount(r.tokensFirst)&&validCount(r.tokensCumulative));assert.ok(r.tokensCumulative>=r.tokensFirst);}
 }
 return true;
}
/** Extra preflight: all FOUR earlier corpora, including GPT v2, must be present in TOOLING. */
export function verifyPriorOverlap(c,readAt){
 const files=new Set(Object.values(c.sources).map(s=>s.file)),queries=new Set(c.questions.map(q=>q.query));const report={};
 for(const f of PRIOR){const old=JSON.parse(readAt(TOOLING,f));
  for(const s of Object.values(old.sources))assert.ok(!files.has(typeof s==='string'?s:s.file),'reused source from '+f);
  for(const q of old.questions)assert.ok(!queries.has(q.query),'reused query from '+f);
  report[f]='no-common-source-or-query';}
 return report;
}
export function safeEnvironment(scratch,inherited=process.env){
 const allowed=['PATH','Path','SystemRoot','SYSTEMROOT','windir','ComSpec','COMSPEC','PATHEXT','SystemDrive','LANG','LC_ALL','TZ'];
 const env=Object.fromEntries(allowed.filter(k=>inherited[k]!==undefined).map(k=>[k,inherited[k]]));
 Object.assign(env,{HOME:path.join(scratch,'home'),USERPROFILE:path.join(scratch,'home'),TMPDIR:scratch,TMP:scratch,TEMP:scratch,
  MANA_VALIDATION_DIR:scratch,MANA_KEEP_BENCH_EVIDENCE:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(scratch,'empty-gitconfig'),GIT_OPTIONAL_LOCKS:'0'});
 return env;
}
function groups(rows,c){const qs=new Map(c.questions.map(q=>[q.id,q])),mode={},language={},category={};
 for(const r of rows){(mode[r.mode]??=[]).push(r);(language[r.mode+'|'+qs.get(r.id).language]??=[]).push(r);
  for(const cat of qs.get(r.id).categories??[])(category[r.mode+'|'+cat]??=[]).push(r);}
 const apply=o=>Object.fromEntries(Object.entries(o).map(([k,rs])=>[k,aggregate(rs)]));
 return {byMode:apply(mode),byLanguage:apply(language),byCategory:apply(category)};
}
export function campaignStatus(runs){
 if(runs.length!==PLAN.length||runs.some(r=>r.status!=='measured'))return 'partial';
 const ss=runs.flatMap(r=>Object.values(r.summary.byMode));
 if(ss.some(s=>s.technicalFailures||s.rereadFailures))return 'measurements-completed-with-technical-errors';
 if(ss.some(s=>!s.costComplete))return 'measurements-completed-with-unknown-cost';
 return 'measurements-completed';
}
function writeNew(file,data){fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});}
function main(){
 const options={};for(const arg of process.argv.slice(2)){const i=arg.indexOf('=');assert.ok(arg.startsWith('--')&&i>2&&i<arg.length-1,'use --name=value');const key=arg.slice(2,i);assert.ok(!Object.hasOwn(options,key),'duplicate option');options[key]=arg.slice(i+1);}
 for(const key of Object.keys(options))assert.ok(['candidate','reference','out','repo'].includes(key),'unknown option '+key);
 assert.ok(options.candidate&&options.reference&&options.out,'--candidate, --reference, --out required');
 assert.equal(process.platform,'linux','pins existing Linux binaries; Windows needs separate qualification');
 const repo=path.resolve(options.repo??process.cwd()),out=path.resolve(options.out);
 const realRepo=fs.realpathSync(repo);assert.ok(!fs.existsSync(out),'output must not exist; receipts are never overwritten');
 const git=(...args)=>{const r=spawnSync('git',['-C',repo,...args],{maxBuffer:64*1024*1024});if(r.error)throw r.error;assert.equal(r.status,0,r.stderr?.toString());return r.stdout;};
 git('merge-base','--is-ancestor',TOOLING,'HEAD');
 assert.equal(git('diff','--name-only',TOOLING,'HEAD','--','native','src').toString().trim(),'','engine source differs from frozen candidate tooling tree');
 assert.equal(git('diff','--name-only','HEAD','--','native','src').toString().trim(),'','uncommitted product edit');
 const head=git('rev-parse','HEAD').toString().trim(),bytes=fs.readFileSync(path.join(repo,CORPUS_PATH));
 assert.equal(sha(bytes),CORPUS_SHA256,'corpus changed');const corpus=JSON.parse(bytes);
 for(const f of OWN_FILES)assert.equal(digest(path.join(repo,f)),sha(git('show','HEAD:'+f)),'commit exact preparation file before measuring: '+f);
 const tools={};for(const f of TOOLS){const published=git('show',TOOLING+':'+f);assert.equal(digest(path.join(repo,f)),sha(published),'pinned corrected tool changed: '+f);tools[f]=sha(published);}
 const overlap=verifyPriorOverlap(corpus,(ref,f)=>git('show',ref+':'+f).toString());
 const binaries=Object.fromEntries(['candidate','reference'].map(k=>[k,path.resolve(options[k])]));
 for(const k of Object.keys(binaries))assert.equal(digest(binaries[k]),EXPECTED_BINARIES[k].sha256,'wrong '+k+' binary; no rebuild authorized');
 const free=p=>{const st=fs.statfsSync(p);return Number(st.bsize)*Number(st.bavail);};
 let parent=path.dirname(out);while(!fs.existsSync(parent))parent=path.dirname(parent);
 assert.ok(free(parent)>512*1024*1024,'insufficient space for receipts; do not clean automatically');
 fs.mkdirSync(out,{recursive:true});const scratch=path.join(out,'scratch');fs.mkdirSync(scratch);fs.mkdirSync(path.join(scratch,'home'));fs.writeFileSync(path.join(scratch,'empty-gitconfig'),'');
 const env=safeEnvironment(scratch),receipt={format:'mana.retrieval-gpt-v3-batch.v1',head,tooling:TOOLING,repository:realRepo,tools,corpusSha256:CORPUS_SHA256,sourcesRevision:corpus.revision,
  platform:process.platform,node:process.version,binaries:EXPECTED_BINARIES,overlap,freeBefore:free(out),steps:[],runs:[],providerCalls:0,builds:0,status:'running',qualification:'not-decided-by-this-script'};
 const save=()=>fs.writeFileSync(path.join(out,'batch-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
 const call=(label,args)=>{const stdout=path.join(out,label+'.stdout.log'),stderr=path.join(out,label+'.stderr.log');const of=fs.openSync(stdout,'wx'),ef=fs.openSync(stderr,'wx'),t=Date.now();let r;
  try{r=spawnSync(process.execPath,args,{cwd:repo,env,stdio:['ignore',of,ef]});}finally{fs.closeSync(of);fs.closeSync(ef);}
  const step={label,args,exit:r.status,signal:r.signal,error:r.error?.message??null,elapsedMs:Date.now()-t,stdoutSha256:digest(stdout),stderrSha256:digest(stderr)};receipt.steps.push(step);save();return step;};
 save();
 try{
  for(const [label,args] of [
   ['runner-selftest',['benchmarks/test-retrieval-gpt-v3-batch.mjs']],
   ['preflight',['benchmarks/verify-retrieval-holdout.mjs',CORPUS_PATH,repo,'--sha256='+CORPUS_SHA256]],
   ['adapter-selftest',['benchmarks/retrieval-qualification-gpt-selftest.mjs']],
   ['lab-result-id-test',['benchmarks/test-retrieval-adapter-labsetup.mjs',binaries.candidate]]
  ]){const s=call(label,args);assert.equal(s.exit,0,label+' failed; no holdout run');}
  for(const p of PLAN){
   if(free(out)<=512*1024*1024){receipt.runs.push({...p,status:'not-executed-space'});save();continue;}
   for(const k of Object.keys(binaries))assert.equal(digest(binaries[k]),EXPECTED_BINARIES[k].sha256,'binary changed during campaign');
   for(const f of TOOLS)assert.equal(digest(path.join(repo,f)),tools[f],'tool changed during campaign');
   const dir=path.join(out,p.id),s=call(p.id,['benchmarks/retrieval-qualification-gpt.mjs',binaries[p.binary],CORPUS_PATH,'--out='+dir,'--retrieval-mode='+p.mode]);
   if(s.exit!==0){receipt.runs.push({...p,status:'technical-failure',exit:s.exit});save();continue;}
   try{const file=path.join(dir,'report.json'),report=JSON.parse(fs.readFileSync(file,'utf8'));validateReport(report,corpus,EXPECTED_BINARIES[p.binary].sha256,p.mode);
    receipt.runs.push({...p,status:'measured',reportSha256:digest(file),summary:groups(report.rows,corpus)});
   }catch(e){receipt.runs.push({...p,status:'invalid-report',error:e.message});}save();
  }
  const differentials={};for(const mode of ['default','hybrid']){const a=receipt.runs.find(r=>r.id==='reference-'+mode),b=receipt.runs.find(r=>r.id==='candidate-'+mode);
   if(a?.status==='measured'&&b?.status==='measured'){const read=r=>JSON.parse(fs.readFileSync(path.join(out,r.id,'report.json'),'utf8')).rows;differentials[mode]=compareRows(read(a),read(b));}}
  writeNew(path.join(out,'quality-differential.json'),differentials);
  receipt.status=campaignStatus(receipt.runs);receipt.freeAfter=free(out);save();
  const lines=['# Retrieval GPT v3 — résultats de mesure','','Statut : '+receipt.status+'. Ce statut ne clôture pas R2b.','','| Passage | Mode | Complètes | Éléments | Tokens cumulés | Erreurs techniques/relecture |','|---|---|---:|---:|---:|---:|'];
  for(const r of receipt.runs){if(r.status!=='measured'){lines.push(`| ${r.id} | ${r.status} | — | — | inconnu | — |`);continue;}
   for(const [mode,s] of Object.entries(r.summary.byMode))lines.push(`| ${r.id} | ${mode} | ${s.completeAfter}/${s.questions} | ${s.requiredFound}/${s.requiredExpected} | ${s.tokensCumulative??'inconnu'} | ${s.technicalFailures}/${s.rereadFailures} |`);}
  lines.push('','Le témoin find(session) part d’une session vide : son absence de résultat est attendue.','Grep reçoit des termes figés par l’annotateur : c’est un témoin assisté.','Les catégories se recoupent, ne pas sommer leurs totaux.','Les coûts incluent les identifiants variables : ±3 % n’est pas un intervalle statistique établi.','Aucun résultat fournisseur, aucune mesure de latence release. Les cinq limites connues restent consignées.');
  fs.writeFileSync(path.join(out,'SYNTHESE.md'),lines.join('\n')+'\n',{flag:'wx'});
  const files=[];function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.name==='scratch')continue;const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(e.isFile()&&e.name!=='MANIFEST.sha256')files.push(p);}}walk(out);
  fs.writeFileSync(path.join(out,'MANIFEST.sha256'),files.sort().map(f=>digest(f)+'  '+path.relative(out,f).split(path.sep).join('/')).join('\n')+'\n',{flag:'wx'});
  console.log(JSON.stringify({status:receipt.status,qualification:receipt.qualification,receipt:path.join(out,'batch-receipt.json'),summary:path.join(out,'SYNTHESE.md')}));
  if(receipt.status!=='measurements-completed')process.exitCode=1;
 }catch(e){receipt.status='blocked';receipt.error=e.message;receipt.freeAfter=free(out);save();throw e;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{main();}catch(e){console.error(e.message);process.exitCode=1;}}
