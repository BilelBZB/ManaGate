import fs from "node:fs";
import assert from "node:assert/strict";
const inputs=process.argv.slice(2);
if(inputs.length!==2)throw Error("Supply the frozen AB report and the final CD report");
const [ab,cd]=inputs.map(f=>JSON.parse(fs.readFileSync(f,"utf8")));
assert.equal(ab.oracle,cd.oracle);
assert.deepEqual(ab.indices.map(i=>[i.cohort,i.sourceDigest]),cd.indices.map(i=>[i.cohort,i.sourceDigest]));
const groups=[];
function percentile(values,p){const ordered=values.toSorted((a,b)=>a-b);return ordered[Math.ceil(p*ordered.length)-1];}
for(const split of ["tune","control"])for(const budget of [2000,8000])for(const arm of "ABCD"){
  const rows=(arm==="A"||arm==="B"?ab:cd).rows.filter(r=>r.cohort===split&&r.budget===budget&&r.arm===arm);
  assert.equal(rows.length,split==="tune"?8:4);assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  const sum=f=>rows.reduce((n,r)=>n+f(r),0);
  const counts=key=>[sum(r=>r.got[key]),sum(r=>r.need[key])].join("/");
  groups.push({split,budget,arm,files:counts("files"),symbols:counts("symbols"),facts:counts("facts"),
    requests:sum(r=>r.queryTokens+r.readRequests),navigation:sum(r=>r.mapOrPlanTokens),reads:sum(r=>r.readCost),
    total:sum(r=>r.total),extra:sum(r=>r.supplemental),p50:Math.round(percentile(rows.map(r=>r.ms),.5)),p95:Math.round(percentile(rows.map(r=>r.ms),.95))});
}
console.table(groups);
for(const report of [ab,cd])for(const {cohort,initial,warm,bytes,initialMs,warmMs,edges,annotations} of report.indices){
  const statuses={};
  for(const [key,n]of Object.entries(edges)){const status=key.split("/").at(-1).toLowerCase();statuses[status]=(statuses[status]??0)+n;}
  console.log(JSON.stringify({cohort,initial,warm,bytes,initialMs:Math.round(initialMs),warmMs:Math.round(warmMs),peakRssKiB:report.peakRssKiB,
    statuses,annotatedHits:annotations.filter(a=>a.hit).length,annotatedTotal:annotations.length}));
}
