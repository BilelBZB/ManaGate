/** Read-only preflight for the GPT retrieval holdout. Never launches Mana or installs dependencies. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const CORPUS_SHA256='565d44e302ef0f4c91db86ba1e026d85baca90fe250811e4b76a9813a0473c29';
const REVISION='ec3a0230f2634d92ba9d3c133667c74aefcc6975';
export function validateStructure(c) {
  assert.equal(c.format,'mana.retrieval-annotated.v2');
  assert.equal(c.role,'qualification-gpt-holdout-v1');
  assert.equal(c.revision,REVISION);
  assert.equal(Object.keys(c.sources).length,4);
  assert.equal(c.questions.length,24);
  const ids=new Set(),queries=new Set();let cross=0,fr=0,en=0,elements=0;
  for(const [label,s] of Object.entries(c.sources)) {
    assert.match(label,/^[a-z]+$/);
    assert.match(s.gitBlob,/^[0-9a-f]{40}$/);
    assert.ok(typeof s.session==='string' && s.session.startsWith('gpt-qual-'));
    assert.ok(typeof s.file==='string' && !path.isAbsolute(s.file) && !s.file.split(/[\\/]/).includes('..'));
  }
  for(const q of c.questions) {
    assert.match(q.id,/^gptq\d{2}$/); assert.ok(!ids.has(q.id),'duplicate question id');ids.add(q.id);
    assert.ok(typeof q.query==='string' && q.query.trim());assert.ok(!queries.has(q.query),'duplicate query');queries.add(q.query);
    assert.ok(q.language==='fr'||q.language==='en');q.language==='fr'?fr++:en++;
    for(const key of ['terms','required']) {
      assert.ok(Array.isArray(q[key]) && q[key].length>0);
      assert.ok(q[key].every(x=>typeof x==='string' && x.trim()));
      assert.equal(new Set(q[key]).size,q[key].length);
    }
    assert.ok(q.terms.length<=20);elements+=q.required.length;
    if(q.source==='*'){cross++;assert.ok(Object.hasOwn(c.sources,q.expect));}
    else{assert.ok(Object.hasOwn(c.sources,q.source));assert.equal(q.expect,undefined);}
    assert.ok(typeof q.evidenceSection==='string' && q.evidenceSection.length>0);
  }
  assert.equal(cross,6);assert.equal(fr,12);assert.equal(en,12);assert.equal(elements,54);
  return {questions:24,singleSource:18,crossSession:6,fr,en,requiredElements:elements};
}
function git(repo,args) {
  const r=spawnSync('git',['-C',repo,...args],{maxBuffer:32*1024*1024,windowsHide:true});
  if(r.error)throw r.error;
  assert.equal(r.status,0,`git ${args.join(' ')}: ${r.stderr?.toString('utf8')}`);
  return r.stdout;
}
export function verifySources(c,repo) {
  const summary={},texts={};
  for(const [label,s] of Object.entries(c.sources)) {
    const bytes=git(repo,['show',`${c.revision}:${s.file}`]);
    const blob=crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(blob,s.gitBlob,`source blob changed: ${s.file}`);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);texts[label]=text;
    summary[label]={file:s.file,gitBlob:blob,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};
  }
  const evidence=[];
  for(const q of c.questions) {
    const label=q.source==='*'?q.expect:q.source;
    const lines=texts[label].split('\n');
    for(const fact of q.required) {
      assert.ok(texts[label].includes(fact),`${q.id}: required element absent from frozen source: ${fact}`);
      evidence.push({id:q.id,source:label,required:fact,sourceLines:lines.flatMap((l,i)=>l.includes(fact)?[i+1]:[])});
    }
  }
  for(const p of ['benchmarks/retrieval/annotated-v1.json','benchmarks/retrieval/tuning-v1.json']) {
    const old=JSON.parse(git(repo,['show',`${c.revision}:${p}`]).toString('utf8'));
    const oldFiles=new Set(Object.values(old.sources).map(s=>typeof s==='string'?s:s.file));
    const oldQueries=new Set(old.questions.map(q=>q.query));
    assert.ok(Object.values(c.sources).every(s=>!oldFiles.has(s.file)),`source overlaps prior corpus: ${p}`);
    assert.ok(c.questions.every(q=>!oldQueries.has(q.query)),`query overlaps prior corpus: ${p}`);
  }
  return {sources:summary,evidence,priorSourceAndQueryOverlap:false};
}
function main() {
  const args=process.argv.slice(2),structureOnly=args.includes('--structure-only');
  const positional=args.filter(a=>a!=='--structure-only');
  assert.ok(positional.length===1||positional.length===2,'usage: node verify-retrieval-qualification-gpt.mjs <corpus.json> [repo] [--structure-only]');
  const bytes=fs.readFileSync(positional[0]);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),CORPUS_SHA256,'holdout digest changed');
  const c=JSON.parse(bytes.toString('utf8'));const structure=validateStructure(c);
  const sources=structureOnly?null:verifySources(c,path.resolve(positional[1]??'.'));
  console.log(JSON.stringify({format:'mana.retrieval-gpt-preflight.v1',corpusSha256:CORPUS_SHA256,structure,
    sourceCheck:structureOnly?'NOT_EXECUTED':'PASS',sourceDetails:sources,engineRuns:0},null,2));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try{main();}catch(e){console.error(`preflight failed: ${e.message}`);process.exitCode=1;}
}
