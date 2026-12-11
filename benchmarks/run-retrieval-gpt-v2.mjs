/** Four-run, no-provider qualification batch. No product build, source edit, cleanup or network.
 * Run from an existing checkout containing b6f81f6 and the committed GPT v2 corpus.
 * node benchmarks/run-retrieval-gpt-v2.mjs --candidate=/path/mana-abf --reference=/path/mana-ec --out=/new/dir
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const CORPUS_SHA256 = '27ad8efc8c7de7b150944a8280c72f879f17f84bdae8478447a1eeb7b5d087d2';
export const TOOLING = 'b6f81f601753118ff2222f4ce80db08f579f8a77';
export const EXPECTED_BINARIES = {
  candidate: {commit: 'abf10f33bc407f184e3f8b6485a66c15ba14312f', sha256: 'bdcf27c4b10afce0c817dd0c110184b20b9212833c4be8a3e6187274eb7e6544'},
  reference: {commit: 'ec3a0230f2634d92ba9d3c133667c74aefcc6975', sha256: 'fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733'}
};
const CORPUS_PATH = 'benchmarks/retrieval/qualification-gpt-v2.json';
const TOOLS = ['benchmarks/verify-retrieval-holdout.mjs', 'benchmarks/retrieval-qualification-gpt.mjs', 'benchmarks/retrieval-qualification-gpt-selftest.mjs'];
const PLAN = [
  {id: 'reference-default', binary: 'reference', mode: 'default'},
  {id: 'candidate-default', binary: 'candidate', mode: 'default'},
  {id: 'candidate-hybrid', binary: 'candidate', mode: 'hybrid'},
  {id: 'reference-hybrid', binary: 'reference', mode: 'hybrid'}
];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const digest = file => sha(fs.readFileSync(file));
const writeNew = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2)+'\n', {flag: 'wx'});
const sum = (rs, key) => rs.reduce((n,r)=>n+r[key],0);
const validCount = n => Number.isInteger(n) && n >= 0;

/** A technical error never becomes a success. Missing costs remain null. */
export function aggregate(rows) {
  const valid = rows.filter(r => r.verdict !== 'technical-failure' && r.firstCall?.status === 0);
  const completeCosts = rows.every(r => r.costComplete === true && validCount(r.tokensFirst) && validCount(r.tokensCumulative));
  return {
    questions: rows.length,
    technicalFailures: rows.length-valid.length,
    rereadFailures: rows.reduce((n,r)=>n+(r.rereads??[]).filter(x=>x.status!==0 || x.verdict!=='ok').length,0),
    located: valid.filter(r=>r.located).length,
    completeFirst: valid.filter(r=>r.completeFirst).length,
    completeAfter: valid.filter(r=>r.completeAfter).length,
    requiredFound: sum(valid,'requiredFound'), requiredExpected: sum(rows,'requiredExpected'),
    calls: sum(rows,'calls'),
    costComplete: completeCosts,
    tokensFirst: completeCosts ? sum(rows,'tokensFirst') : null,
    tokensCumulative: completeCosts ? sum(rows,'tokensCumulative') : null
  };
}

/** Compare quality only after matching every question+mode, never by global counters alone. */
export function compareRows(before,after) {
  const keyed = rs => {
    const m=new Map();
    for (const r of rs) {const k=`${r.id}|${r.mode}`; assert.ok(!m.has(k),`duplicate row ${k}`);m.set(k,r);}
    return m;
  };
  const a=keyed(before),b=keyed(after);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), 'comparison scopes differ');
  const yes=r=>r.verdict!=='technical-failure' && r.firstCall?.status===0 && r.completeAfter;
  return [...a].map(([key,x])=>{
    const y=b.get(key);assert.equal(x.requiredExpected,y.requiredExpected,`required scope ${key}`);
    return {key, beforeComplete:!!yes(x), afterComplete:!!yes(y),
      gained:!yes(x)&&!!yes(y),lost:!!yes(x)&&!yes(y),
      beforeElements:x.requiredFound,afterElements:y.requiredFound,
      beforeTokens:x.costComplete?x.tokensCumulative:null,afterTokens:y.costComplete?y.tokensCumulative:null};
  });
}
function groups(rows, corpus) {
  const byMode={},byLanguage={},byCategory={};
  const qs=new Map(corpus.questions.map(q=>[q.id,q]));
  for(const r of rows){
    assert.ok(qs.has(r.id),`unknown row ${r.id}`);
    (byMode[r.mode]??=[]).push(r);
    (byLanguage[`${r.mode}|${qs.get(r.id).language}`]??=[]).push(r);
    for(const c of qs.get(r.id).categories??[]) (byCategory[`${r.mode}|${c}`]??=[]).push(r);
  }
  const ag=x=>Object.fromEntries(Object.entries(x).map(([k,rs])=>[k,aggregate(rs)]));
  return {byMode:ag(byMode),byLanguage:ag(byLanguage),byCategory:ag(byCategory)};
}
function expectedKeys(corpus){return corpus.questions.flatMap(q=>(q.source==='*'?['find (session)','find --sessions','find --sessions --here']:['line','passage','hybrid','grep']).map(m=>`${q.id}|${m}`)).sort();}
function validateReport(report,corpus,expectedBinary){
  assert.equal(report.launcherSha256,expectedBinary,'report binary');
  assert.equal(report.corpus.sha256,CORPUS_SHA256,'report corpus');
  assert.equal(report.corpus.revision,corpus.revision,'report source revision');
  assert.ok(Array.isArray(report.rows));
  assert.deepEqual(report.rows.map(r=>`${r.id}|${r.mode}`).sort(),expectedKeys(corpus),'missing/extra result rows');
  const questions=new Map(corpus.questions.map(q=>[q.id,q]));
  for(const r of report.rows){
    assert.equal(r.requiredExpected,questions.get(r.id).required.length,'required-element denominator changed');
    if(r.completeAfter)assert.equal(r.requiredFound,r.requiredExpected,'inconsistent complete answer');
    for(const k of ['requiredFound','requiredExpected','calls'])assert.ok(validCount(r[k]),`invalid ${k}`);
    assert.ok(r.requiredFound<=r.requiredExpected);
    if(r.costComplete)for(const k of ['tokensFirst','tokensCumulative'])assert.ok(validCount(r[k]),`invalid ${k}`);
  }
}
function safeEnvironment(scratch){
  const allowed=['PATH','Path','SystemRoot','SYSTEMROOT','windir','ComSpec','COMSPEC','PATHEXT','SystemDrive','LANG','LC_ALL','TZ'];
  const env=Object.fromEntries(allowed.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
  env.HOME=path.join(scratch,'home');env.USERPROFILE=env.HOME;
  env.TMPDIR=scratch;env.TMP=scratch;env.TEMP=scratch;
  env.MANA_VALIDATION_DIR=scratch;env.MANA_KEEP_BENCH_EVIDENCE='1';
  env.GIT_CONFIG_NOSYSTEM='1';env.GIT_CONFIG_GLOBAL=path.join(scratch,'empty-gitconfig');env.GIT_OPTIONAL_LOCKS='0';
  return env;
}
function main(){
  const options=Object.fromEntries(process.argv.slice(2).map(a=>{assert.ok(/^--[^=]+=.+/.test(a),'use --name=value');const i=a.indexOf('=');return[a.slice(2,i),a.slice(i+1)];}));
  for(const k of Object.keys(options))assert.ok(['candidate','reference','out','repo'].includes(k),`unknown ${k}`);
  assert.ok(options.candidate&&options.reference&&options.out,'--candidate, --reference, --out required');
  assert.equal(process.platform,'linux','this batch pins the two existing Linux binaries; Windows is a separate qualification');
  const repo=path.resolve(options.repo??process.cwd()),out=path.resolve(options.out);
  const paths=Object.fromEntries(['candidate','reference'].map(k=>[k,path.resolve(options[k])]));
  assert.ok(!fs.existsSync(out),'output directory must be new; never overwrite receipts');
  const cfile=path.join(repo,CORPUS_PATH), bytes=fs.readFileSync(cfile);assert.equal(sha(bytes),CORPUS_SHA256,'frozen corpus changed');
  const corpus=JSON.parse(bytes);
  const git=(...args)=>{const r=spawnSync('git',['-C',repo,...args],{maxBuffer:64*1024*1024});assert.equal(r.status,0,r.stderr?.toString());return r.stdout;};
  const head=git('rev-parse','HEAD').toString().trim();
  // Corpus must be committed before measuring. Publication is checked separately by the operator.
  assert.equal(sha(git('show',`HEAD:${CORPUS_PATH}`)),CORPUS_SHA256,'commit the frozen corpus before measuring');
  const tools={};
  for(const f of TOOLS){const published=git('show',`${TOOLING}:${f}`);assert.equal(digest(path.join(repo,f)),sha(published),`tool differs from pinned preparation: ${f}`);tools[f]=sha(published);}
  for(const k of ['candidate','reference'])assert.equal(digest(paths[k]),EXPECTED_BINARIES[k].sha256,`wrong ${k} binary; no rebuild authorized`);
  const free=p=>{const s=fs.statfsSync(p);return Number(s.bavail)*Number(s.bsize);};
  assert.ok(free(repo)>256*1024*1024,'insufficient space even for receipts; do not clean automatically');
  fs.mkdirSync(out,{recursive:true});const scratch=path.join(out,'scratch');fs.mkdirSync(scratch);fs.mkdirSync(path.join(scratch,'home'));
  fs.writeFileSync(path.join(scratch,'empty-gitconfig'),'');
  const env=safeEnvironment(scratch),receipt={format:'mana.retrieval-gpt-v2-batch.v1',head,tooling:TOOLING,tools,corpusSha256:CORPUS_SHA256,sourcesRevision:corpus.revision,platform:process.platform,node:process.version,binaries:EXPECTED_BINARIES,freeBefore:free(out),steps:[],runs:[],providerCalls:0,builds:0,status:'running'};
  const save=()=>fs.writeFileSync(path.join(out,'batch-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  const call=(label,args)=>{
    const outPath=path.join(out,label+'.stdout.log'),errPath=path.join(out,label+'.stderr.log');
    const of=fs.openSync(outPath,'wx'),ef=fs.openSync(errPath,'wx');const start=Date.now();let r;
    try{r=spawnSync(process.execPath,args,{cwd:repo,env,stdio:['ignore',of,ef]});}finally{fs.closeSync(of);fs.closeSync(ef);}
    const step={label,args,exit:r.status,signal:r.signal,error:r.error?.message??null,elapsedMs:Date.now()-start,stdoutSha256:digest(outPath),stderrSha256:digest(errPath)};receipt.steps.push(step);save();return step;
  };
  try{
    for(const [label,args] of [
      ['preflight',['benchmarks/verify-retrieval-holdout.mjs',CORPUS_PATH,repo,`--sha256=${CORPUS_SHA256}`]],
      ['adapter-selftest',['benchmarks/retrieval-qualification-gpt-selftest.mjs']]
    ]){const s=call(label,args);assert.equal(s.exit,0,`${label} failed; measurement blocked, inspect preserved logs`);}
    for(const p of PLAN){
      const dir=path.join(out,p.id);
      if(free(out)<=256*1024*1024){receipt.runs.push({...p,status:'not-executed-space'});save();continue;}
      // Engine runs see only the adapter's blind view. No new query or expected answer is fed here.
      const s=call(p.id,['benchmarks/retrieval-qualification-gpt.mjs',paths[p.binary],CORPUS_PATH,`--out=${dir}`,`--retrieval-mode=${p.mode}`]);
      if(s.exit!==0){receipt.runs.push({...p,status:'technical-failure',exit:s.exit});save();continue;}
      try{
        const report=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));
        validateReport(report,corpus,EXPECTED_BINARIES[p.binary].sha256);
        receipt.runs.push({...p,status:'measured',reportSha256:digest(path.join(dir,'report.json')),summary:groups(report.rows,corpus)});
      }catch(e){receipt.runs.push({...p,status:'invalid-report',error:e.message});}
      save();
    }
    const diffs={};
    for(const mode of ['default','hybrid']){
      const a=receipt.runs.find(r=>r.id===`reference-${mode}`),b=receipt.runs.find(r=>r.id===`candidate-${mode}`);
      if(a?.status==='measured'&&b?.status==='measured'){
        const x=JSON.parse(fs.readFileSync(path.join(out,a.id,'report.json'))),y=JSON.parse(fs.readFileSync(path.join(out,b.id,'report.json')));
        diffs[mode]=compareRows(x.rows,y.rows);
      }
    }
    writeNew(path.join(out,'quality-differential.json'),diffs);
    const lines=['# Retrieval GPT v2 — synthèse automatique','','Aucun seuil de qualification ajouté après lecture. Ces scores ne ferment pas tout R2b.','Le témoin `find (session)` part d’une session vide : son absence de réponse est attendue.','','| Passage | Mode | Complètes | Éléments | Tokens cumulés | Erreurs techniques/relecture |','|---|---|---:|---:|---:|---:|'];
    for(const r of receipt.runs){
      if(r.status!=='measured'){lines.push(`| ${r.id} | ${r.status} | — | — | inconnu | — |`);continue;}
      for(const [mode,s] of Object.entries(r.summary.byMode))lines.push(`| ${r.id} | ${mode} | ${s.completeAfter}/${s.questions} | ${s.requiredFound}/${s.requiredExpected} | ${s.tokensCumulative??'inconnu'} | ${s.technicalFailures}/${s.rereadFailures} |`);
    }
    lines.push('','Les coûts incluent les identifiants aléatoires de chaque laboratoire. Un écart ponctuel de quelques pourcents ne démontre pas à lui seul un gain ; aucune marge statistique de ±3 % n’est établie.','Les durées debug ne constituent pas un benchmark de performance release.','Les catégories peuvent se recouper : ne pas additionner leurs totaux.');
    fs.writeFileSync(path.join(out,'SYNTHESE.md'),lines.join('\n')+'\n',{flag:'wx'});
    receipt.status=receipt.runs.length===4&&receipt.runs.every(r=>r.status==='measured')?'measurements-completed':'partial';
    receipt.freeAfter=free(out);save();
    console.log(JSON.stringify({status:receipt.status,receipt:path.join(out,'batch-receipt.json'),summary:path.join(out,'SYNTHESE.md')}));
    if(receipt.status!=='measurements-completed')process.exitCode=1;
  }catch(e){receipt.status='blocked';receipt.error=e.message;receipt.freeAfter=free(out);save();throw e;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main();}catch(e){console.error(e.message);process.exitCode=1;}
}
