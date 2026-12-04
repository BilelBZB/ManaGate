import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

/** Exercise the extracted launcher, capture once and verify the actual Rust file collector and receipt chain. */
export async function qualifyInstalledMaven(binary,scratch) {
  const root=await fs.mkdtemp(path.join(scratch,"mvn-installed-"));
  const home=path.join(root,".mana-home"), env={...process.env,MANA_HOME:home,MANA_RENDERER:"native",MANA_SESSION_ID:"INSTALL"};
  const workspace=path.join(root,"app");await fs.mkdir(workspace);
  const fixture=path.join(workspace,"fixture.cjs");
  const script=`const fs=require("node:fs");
fs.appendFileSync("calls","x");
fs.mkdirSync("orders/target/failsafe-reports",{recursive:true});
if(process.argv.includes("test")){
  fs.writeFileSync("orders/target/failsafe-reports/TEST-stock.xml",'<testsuite tests="1"><testcase classname="Stock" name="reserve"/></testsuite>');
  console.log("[WARNING] sample");console.log("[WARNING] sample");console.log("[INFO] BUILD SUCCESS");process.exit(0);
}
fs.writeFileSync("orders/target/failsafe-reports/TEST-stock.xml",'<testsuite tests="1" failures="1"><testcase classname="Stock" name="reserve"><failure type="Database" message="SQLSTATE 42P01">root failure</failure></testcase></testsuite>');
console.log("[WARNING] harmless warning");
console.log("[ERROR] BUILD FAILURE");
process.exitCode=1;`;
  const win=process.platform==="win32",wrapper=path.join(workspace,win?"mvnw.cmd":"mvnw");
  await fs.writeFile(fixture,script);
  await fs.writeFile(wrapper,win?'@"'+process.execPath+'" "%~dp0fixture.cjs" %*\r\n':"#!/usr/bin/env node\n"+script,{mode:0o755});
  const run=(args)=>spawnSync(binary,args,{cwd:workspace,env,encoding:"utf8",timeout:60_000,windowsHide:true});
  const result=run(["run","--",wrapper,"verify"]);
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stdout,/Stock\.reserve/);assert.match(result.stdout,/SQLSTATE 42P01/);assert.match(result.stdout,/test_status=FAIL/);
  const receipt=run(["coverage","result","last"]);
  assert.equal(receipt.status,0,receipt.stderr);
  const verified=JSON.parse(receipt.stdout);
  assert.ok(verified.rawVerified&&verified.indexVerified&&verified.reports.length===1&&verified.reports[0].verified);
  const direct=run(["internal","maven-collect"]);
  assert.equal(direct.status,0,direct.stderr);const inventory=JSON.parse(direct.stdout);
  assert.equal(inventory.reports[0].path,"orders/target/failsafe-reports/TEST-stock.xml");
  assert.equal(inventory.reports[0].suites[0].cases[0].id,"Stock.reserve");
  assert.equal(await fs.readFile(path.join(workspace,"calls"),"utf8"),"x");
  const success=run(["run","--",wrapper,"test"]);
  assert.equal(success.status,0,success.stderr);assert.match(success.stdout,/test_status=PASS/);
  assert.match(success.stdout,/\[WARNING\] sample \(x2\)/);assert.equal(await fs.readFile(path.join(workspace,"calls"),"utf8"),"xx");
  return {launchesPerCommand:[1,1],execution:"node",discovery:"rust",xml:"rust",indexVerified:true,reportVerified:true};
}
