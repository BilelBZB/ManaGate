// Adapted from Headroom adaptive_sizer.py, fd5e1f5. See references/upstream/notices/headroom.
import {createHash} from "node:crypto";
import {deflateSync} from "node:zlib";

function fingerprint(text:string) {
  const chars=Array.from(text.toLowerCase()),votes=new Int32Array(64);
  for(let i=0;i<Math.max(1,chars.length-3);i++){
    // This non-security digest identifies 4-grams inside one bounded preview.
    const bytes=createHash("md5").update(chars.slice(i,i+4).join("")).digest();
    for(let b=0;b<64;b++) votes[b]=votes[b]!+((bytes[b>>3]!&(1<<(b%8)))?1:-1);
  }
  let fp=0n;
  for(let b=0;b<64;b++)if(votes[b]!>0)fp|=1n<<BigInt(b);
  return fp;
}
function near(a:bigint,b:bigint){
  let bits=a^b;
  for(let i=0;i<3 && bits;i++)bits&=bits-1n;
  return !bits;
}
function coverage(lines:string[]){
  const seen=new Set<string>();
  return lines.map(line=>{
    let words=line.toLowerCase().trim().split(/\s+/u);
    const word=words[0]??"";
    if(words.length===1 && /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/u.test(word))words=Array.from(word);
    if(words.length<=1)seen.add(JSON.stringify([word,""]));
    for(let i=1;i<words.length;i++)seen.add(JSON.stringify([words[i-1],words[i]]));
    return seen.size;
  });
}
function knee(curve:number[]){
  const n=curve.length,min=curve[0]!,range=curve[n-1]!-min;
  if(!range)return 1;
  let index=0,best=-1;
  for(let i=0;i<n;i++){
    const d=(curve[i]!-min)/range-i/(n-1);
    if(d>best){best=d;index=i;}
  }
  return best<0.05?undefined:index+1;
}
/** Compute the unweighted keep count on a bounded preview, including diversity floor and deflate validation. */
export function keepNovelLines(lines:string[]) {
  const n=lines.length;
  if(n<=8)return n;
  const clusters:bigint[]=[],exact=new Set<string>();
  for(const line of lines){
    const lower=line.toLowerCase();
    if(exact.has(lower))continue;
    exact.add(lower);
    const fp=fingerprint(lower);
    if(!clusters.some(rep=>near(rep,fp)))clusters.push(fp);
  }
  if(clusters.length<=3)return 3;
  const diversity=clusters.length/n,floor=Math.max(3,Math.floor(n*(0.3+0.7*diversity)));
  let k=Math.max(3,knee(coverage(lines))??floor,diversity>0.7?floor:0);
  if(k>=n)return n;
  const full=Buffer.from(lines.join("\n"));
  if(full.length>=200){
    const subset=Buffer.from(lines.slice(0,k).join("\n"));
    const ratio=(bytes:Buffer)=>bytes.length?deflateSync(bytes,{level:1}).length/bytes.length:1;
    if(Math.abs(ratio(full)-ratio(subset))>0.15)k=Math.min(n,Math.floor(k*1.2));
  }
  return k;
}
/** Used only for a recoverable reference after critical signals have been protected. */
export function noveltyPreview(text:string,maxChars:number) {
  const sample=text.slice(0,maxChars),lines=sample.split("\n");
  return lines.slice(0,keepNovelLines(lines)).join("\n");
}
