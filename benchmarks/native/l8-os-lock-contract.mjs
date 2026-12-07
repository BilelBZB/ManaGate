/** L8 only: stable OS locks, inter-process contention, timeout and release on holder death.
 * All writes are in a new synthetic fixture. No existing locks or stores are read/modified.
 * Usage: node benchmarks/native/l8-os-lock-contract.mjs <l8_lock_probe> --json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
const bin=path.resolve(process.argv[2]??'');
assert.ok((await fs.stat(bin)).isFile(),"Supply the compiled l8_lock_probe example");
const work=await fs.mkdtemp(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),'mana-l8-oslock-'));
await fs.writeFile(path.join(work,'mana-l8-fixture.marker'),'synthetic L8 contract\n',{flag:'wx'});
await fs.writeFile(path.join(work,'counter.txt'),'0\n',{flag:'wx'});
const children=new Set();
function start(op,n=0){
  const child=spawn(bin,[op,work,String(n)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  children.add(child);let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);
  const done=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();reject(Error(`fixture child timed out: ${op}`));},90000);
    child.once('error',e=>{clearTimeout(timer);children.delete(child);reject(e);});
    child.once('close',(code,signal)=>{clearTimeout(timer);children.delete(child);resolve({code,signal,stdout,stderr});});
  });
  return {child,done};
}
async function probe(op,n){const p=start(op,n),r=await p.done;assert.equal(r.code,0,r.stderr);return r.stdout.trim();}
let report={format:'mana.l8-os-lock-contract.v1',platform:process.platform,fixture:work,expected:0,actual:null,lost:null,busy:false,afterDeath:false,stableLock:false};
try{
  const workers=8,rounds=100,churnRounds=20,churnWorkers=8;
  report.expected=workers*rounds+churnRounds*churnWorkers;
  await Promise.all(Array.from({length:workers},()=>probe('inc',rounds)));
  for(let i=0;i<churnRounds;i++)await Promise.all(Array.from({length:churnWorkers},()=>probe('inc',1)));
  report.actual=Number((await fs.readFile(path.join(work,'counter.txt'),'utf8')).trim());
  report.lost=report.expected-report.actual;
  const held=start('hold');
  const lines=createInterface({input:held.child.stdout});
  let readyTimer;
  try{
    await Promise.race([once(lines,'line').then(([l])=>assert.equal(l,'READY')),held.done.then(r=>{throw Error(`holder exited early: ${r.code} ${r.stderr}`);}),new Promise((_,reject)=>{readyTimer=setTimeout(()=>reject(Error('holder did not become ready')),10000);})]);
    report.busy=(await probe('try',0))==='BUSY';
    // Terminate only the holder process created by this synthetic test.
    held.child.kill();await held.done;
    report.afterDeath=(await probe('try',0))==='ACQUIRED';
  }finally{clearTimeout(readyTimer);lines.close();}
  report.stableLock=(await fs.stat(path.join(work,'counter.oslock'))).isFile();
  assert.equal(report.lost,0);assert.ok(report.busy&&report.afterDeath&&report.stableLock);
  report.status='PASS';
}catch(e){report.status='FAIL';report.error=String(e);process.exitCode=1;}
finally{for(const child of children)child.kill();console.log(JSON.stringify(report));await fs.writeFile(path.join(work,'report.json'),JSON.stringify(report,null,2)+'\n');}
