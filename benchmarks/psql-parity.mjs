import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {compactPsql} from "../dist/reducers/psql.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

const rtk=path.resolve(process.argv[2]);
const dir=await fs.mkdtemp(path.resolve(".tmp-dist","psql-corpus-"));
const windows=process.platform==="win32";
const proxy=path.join(dir,windows?"psql.cmd":"psql");
await fs.writeFile(proxy,windows?'@echo off\r\ntype "%MANA_CORPUS_FILE%"\r\n':'#!/bin/sh\ncat "$MANA_CORPUS_FILE"\n',{mode:0o700});
const env={...process.env,PATH:dir+path.delimiter+process.env.PATH,CLAUDE_CONFIG_DIR:dir,RTK_DB_PATH:path.join(dir,"history.db"),RTK_RECALL_DB:path.join(dir,"recall.db"),MANA_CORPUS_FILE:path.join(dir,"input.txt")};
const fixture=async name=>fs.readFile("benchmarks/fixtures/postgresql-"+name+"/raw.stdout","utf8");
const table=await fixture("table"),expanded=await fixture("expanded");
const longRows=[" key | value","-----+------",...Array.from({length:40},(_,i)=>" "+(100+i)+" | SKU-"+(100+i)),"(40 rows)"].join("\n")+"\n";
const longRecords=Array.from({length:25},(_,i)=>"-[ RECORD "+(i+1)+" ]-----\nid | SKU-"+(100+i)).join("\n")+"\n";
const cases={table,expanded,copy:"COPY 5\n",empty:"",longRows,longRecords,multiple:table+table,lateNotice:expanded+"NOTICE: stock adjustment pending\n"};
const rows=[];
for(const [name,input] of Object.entries(cases)){
  await fs.writeFile(env.MANA_CORPUS_FILE,input);
  // Even an unexpected path resolution can only request a version. No DB connection or query.
  const native=spawnSync(rtk,["psql","--version"],{cwd:dir,env,encoding:"utf8",timeout:10000,windowsHide:true});
  if(native.status!==0)throw Error("RTK corpus process failed: "+(native.error?.message??native.stderr));
  const reference=native.stdout.replaceAll("\r\n","\n").trimEnd();
  const mana=(compactPsql(input)??input).trimEnd();
  if(name==="table"&&!reference.includes("sku-004"))throw Error("Controlled psql output did not reach RTK");
  const ids=[...new Set(input.match(/sku-\d+/gi)??[])];
  const preserved=text=>ids.filter(id=>text.includes(id)).length;
  rows.push({name,exact:mana===reference,ids:ids.length,referencePreserved:preserved(reference),manaPreserved:preserved(mana),rawTokens:await countTokens(input),referenceTokens:await countTokens(reference),manaTokens:await countTokens(mana)});
}
console.log(JSON.stringify({version:spawnSync(rtk,["--version"],{encoding:"utf8"}).stdout.trim(),scope:"Identical synthetic psql stdout passed through RTK CLI and the Mana parser. Bodies normalized for line endings. No DB or provider calls.",rows},null,2));
if(rows.some(r=>r.manaPreserved!==r.ids)||rows.slice(0,4).some(r=>!r.exact))process.exitCode=1;
