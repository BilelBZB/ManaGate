/** Independent skill admission control, followed by pinned ECC's published top-one probes. No bodies in receipts. */
import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {parse,stringify} from "yaml";
import {discoverSkills,rankSkills,openSkill} from "../dist/core/tools/local-skills.js";
import {findSkills} from "../dist/core/tools/skills.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const control=JSON.parse(await fs.readFile(new URL("./fixtures/p2-control.json",import.meta.url))).skills;
const root=await fs.mkdtemp(path.resolve(".tmp-dist/skill-control-"));
for(const [id,description,tags] of control.profiles){
  const dir=path.join(root,"skills",id);await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,"SKILL.md"),"---\n"+stringify({name:id,description,technologies:tags.split(" "),version:"1"})+"---\nSynthetic instructions for "+id+"\n");
}
async function score(queries,search,open){
  let correct=0,positive=0,found=0,selected=0,hits=0,nulls=0,fp=0,cost=0,body=0,requests=0;
  for(const [q,expected] of queries){
    const out=await search(q),id=out[0]?.id??null;correct+=Number(id===expected);
    if(expected){positive++;if(out.some(r=>r.id===expected))found++;}else{nulls++;fp+=Number(out.length>0);}
    hits+=out.filter(r=>r.id===expected).length;selected+=out.length;
    cost+=await countTokens(JSON.stringify(out));requests+=await countTokens(q);
    if(open&&id===expected&&id)body+=await countTokens(await openSkill(root,id,out[0].revision));
  }
  return {queries:queries.length,correctTop1:correct,positive,foundTop5:found,returned:selected,precisionAt5:selected?hits/selected:null,nulls,falsePositives:fp,queryTokens:requests,discoveryTokens:cost,explicitBodyTokens:body};
}
const rows={oldControl:await score(control.queries,findSkills),control:await score(control.queries,q=>discoverSkills(root,q),true)};
const cache=process.argv[2];if(!cache)throw Error("Supply pinned ECC bare cache");
const rev="4adeee6732a12d1540f49a4d50a38ce8c97f9a53";
const git=(args,options={})=>execFileSync("git",["--git-dir="+cache,...args],{maxBuffer:64<<20,...options});
const show=p=>git(["show",rev+":"+p],{encoding:"utf8"});
const files=git(["ls-tree","-r","--name-only",rev,"skills"],{encoding:"utf8"}).split("\n").filter(f=>/^skills\/[^/]+\/SKILL\.md$/.test(f));
const data=git(["cat-file","--batch"],{input:files.map(f=>rev+":"+f+"\n").join("")});
const triggers=JSON.parse(show("manifests/context-packs/skill-triggers@1.json")).triggers;
const modules=JSON.parse(show("manifests/install-modules.json")).modules;
let offset=0;const items=[];
for(const f of files){
  const n=data.indexOf(10,offset),size=Number(data.subarray(offset,n).toString().split(" ").at(-1));if(!Number.isSafeInteger(size))throw Error("Bad Git object");
  const head=data.subarray(n+1,n+1+Math.min(size,8192)).toString().replace(/^\uFEFF/,"");offset=n+2+size;
  const header=/^---\r?\n([\s\S]*?)\r?\n---/.exec(head);if(!header)throw Error("Missing locked metadata");
  const m=parse(header[1],{maxAliasCount:0}),id=f.split("/")[1];
  items.push({id,description:String(m.description).trim().slice(0,512),conditions:triggers["skill:"+id]??[],technologies:[],dependencies:[],version:"ecc",origin:"pinned",revision:rev,domain:modules.find(m=>m.paths.includes("skills/"+id))?.id??"",estimatedTokens:Math.ceil(size/4)});
}
const probes=show("tests/lib/context-retrieval.test.js").split("const TOP1_PROBES = [")[1].split("];")[0];
const queries=[...probes.matchAll(/\['([^']+)', 'skill:([^']+)'\]/g)].map(m=>[m[1],m[2]]);
if(!queries.length)throw Error("Published ECC probes missing");
rows.eccCorpus={entries:items.length,base:await score(queries,findSkills),candidate:await score(queries,q=>rankSkills(items,q))};
console.log(JSON.stringify(rows));
