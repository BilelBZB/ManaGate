import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import {indexWorkspace,workspaceGraph} from "../src/core/graph/index.js";

test("literal Angular/Spring matches retain ambiguity and exclude other HTTP-looking calls",async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"mana-routes-"));
  const root=path.join(temp,"repo"), home=path.join(temp,"cache");
  try {
    await fs.mkdir(root);
    execFileSync("git",["init","--quiet",root]);
    const java='import org.springframework.web.bind.annotation.*;\n@RestController @RequestMapping("/api") class Orders { @GetMapping("/orders") String list(){return "";} }';
    const client='import {HttpClient} from "@angular/common/http"; class Client {constructor(private http:HttpClient) {} list(){return this.http.get("/api/orders")} }';
    await fs.writeFile(path.join(root,"Orders.java"),java);
    await fs.writeFile(path.join(root,"client.ts"),client);
    await fs.writeFile(path.join(root,"other.ts"),'class Cache {get(){return this.cache.get("/api/orders")}}');
    await indexWorkspace(root,home);
    const candidates=async()=>(await workspaceGraph(root,home)).edges.filter(e=>e.relation==="http_route_candidate");
    assert.deepEqual((await candidates()).map(e=>[e.source_file,e.confidence]),[["client.ts","INFERRED"]]);
    await fs.writeFile(path.join(root,"Other.java"),java.replace("class Orders","class Other"));
    await indexWorkspace(root,home);
    assert.deepEqual((await candidates()).map(e=>e.confidence),["AMBIGUOUS","AMBIGUOUS"]);
  } finally {await fs.rm(temp,{recursive:true,force:true});}
});
