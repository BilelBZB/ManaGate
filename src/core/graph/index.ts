import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { constants, accessSync, realpathSync, promises as fs } from "node:fs";
import { redactSensitiveText } from "../redaction/value.js";
import path from "node:path";
import ts from "typescript";
import { extractJava } from "./java-extract.js";
import { resolveJava } from "./java-resolve.js";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "../storage/paths.js";
import { parseGraph, type ManaGraph } from "./validate.js";
import { sqlObjects } from "./sql.js";
import { angularRoute } from "./routes.js";

interface Entry { hash: string; graph: ManaGraph }
interface Index { version: 1; extractor?: string; entries: Record<string, Entry> }
const digest = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const configKeys = new Set(["dependencies","devDependencies","peerDependencies","optionalDependencies","extends","$schema","compilerOptions"]);

/** Extract only syntactic evidence. Call sites have their own identities until resolved. */
export function extractFile(file: string, source: string): ManaGraph {
  const root = "file:" + file;
  const graph: ManaGraph = {nodes:[{id:root, label:file, file_type:"code", source_file:file}], edges:[]};
  const add = (label: string, offset: number, line: number, relation: string, parent = root) => {
    const id = root + "#" + relation + ":" + offset;
    graph.nodes.push({id,label,file_type:"code",source_file:file,source_location:line});
    graph.edges.push({source:parent,target:id,relation,confidence:"EXTRACTED",source_file:file,source_location:line});
    return id;
  };
  if (/\.sql$/i.test(file)) {
    for (const object of sqlObjects(source)) add(object.label,object.offset,object.line,object.relation);
  } else if (/\.java$/i.test(file)) {
    extractJava(file,source,graph);
  } else {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
      file.endsWith(".json") ? ts.ScriptKind.JSON : file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const clientNames=new Set<string>();
    for (const statement of ast.statements) {
      if(!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
        || statement.moduleSpecifier.text!=="@angular/common/http") continue;
      const bindings=statement.importClause?.namedBindings;
      if(bindings && ts.isNamedImports(bindings)) for(const item of bindings.elements) {
        if((item.propertyName??item.name).text==="HttpClient") clientNames.add(item.name.text);
      }
    }
    const visit = (node: ts.Node, parent: string) => {
      let target: ts.Node | undefined;
      let relation = "declares";
      if (ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isInterfaceDeclaration(node)
        || ts.isTypeAliasDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isEnumDeclaration(node)) target=node.name;
      else if (ts.isImportDeclaration(node)) { target=node.moduleSpecifier; relation="imports"; }
      else if (ts.isCallExpression(node) && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression))) {
        target=ts.isIdentifier(node.expression) ? node.expression : node.expression.name; relation="call_site";
      } else if (file.endsWith(".json") && ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && configKeys.has(node.name.text)) {
        target=node.name; relation="config_key";
      }
      if (target) {
        const pos=target.getStart(ast);
        const id=add(ts.isStringLiteral(target) ? target.text : target.getText(ast), pos, ast.getLineAndCharacterOfPosition(pos).line+1, relation, parent);
        if (clientNames.size && ts.isCallExpression(node)) {
          const route=angularRoute(node,ast,clientNames);
          if(route) add(route,pos,ast.getLineAndCharacterOfPosition(pos).line+1,"uses_http",id);
        }
        if (relation === "declares") parent=id;
      }
      ts.forEachChild(node, child => visit(child,parent));
    };
    visit(ast,root);
  }
  return graph;
}

async function storage(workspace: string, home: string) {
  const root = await fs.realpath(workspace);
  const dir = path.join(home,"graphs",digest(process.platform === "win32" ? root.toLowerCase() : root));
  return {root,dir,index:path.join(dir,"index.json")};
}

async function loadIndex(file: string): Promise<Index> {
  const index = JSON.parse(await fs.readFile(file,"utf8")) as Index;
  if (index.version !== 1 || !index.entries) throw new Error("Unsupported graph index");
  return index;
}

/** Enumerate the same Git-visible, nonsensitive source paths at index and retrieval time. */
export function visibleSources(root:string):string[]{
  // Resolve Git from an absolute host PATH entry. A project does not supply the executable or argv.
  const exe=process.platform==="win32"?"git.exe":"git";
  let git:string|undefined;
  for(const entry of (process.env.PATH??"").split(path.delimiter)){
    if(!path.isAbsolute(entry))continue;
    try{
      const candidate=realpathSync(path.join(entry,exe)),relative=path.relative(root,candidate);
      if(!path.isAbsolute(relative)&&relative!==".."&&!relative.startsWith(".."+path.sep))continue;
      accessSync(candidate,constants.X_OK);git=candidate;break;
    }catch{continue;}
  }
  if(!git)throw Error("Host Git unavailable for source visibility checks");
  const list=(flags:string[])=>execFileSync(git,["--no-optional-locks","-c","core.fsmonitor=false","-C",root,"ls-files","-z",...flags,"--exclude-standard","--","."],
    {encoding:"utf8",maxBuffer:32*1024*1024,timeout:10000,windowsHide:true}).split("\0").filter(Boolean);
  const files=list(["--cached","--others"]),ignored=new Set(list(["--cached","--ignored"]));
  return [...new Set(files)].filter(file=>{
    return !(ignored.has(file) || redactSensitiveText(file)!==file || !/\.(tsx?|java|sql)$|(?:^|\/)(?:package|tsconfig|angular)\.json$/i.test(file)
        || /(?:^|\/)(?:\.git|\.mana[^/]*|node_modules|target|dist|build|coverage|references\/upstream|secrets?|credentials)(?:\/|$)/i.test(file)
        || /(?:^|\/)\.[^/]+/.test(file) || /(?:secret|credential|private[-_]?key)/i.test(path.basename(file)));
  });
}

/** Index Git-visible source files and reuse extraction only for matching content hashes. */
export async function indexWorkspace(workspace: string, home = getManaHome()) {
  const {root,dir,index} = await storage(workspace,home);
  return withFileLock(path.join(dir,".lock"), async () => {
    const previous = await loadIndex(index).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return {version:1, entries:{}} as Index;
    });
    // The native launcher refreshed this index with its own extractor just before delegating
    // `graph impact`: read it as is rather than replacing it with a Lezer extraction.
    const fresh=process.env.MANA_GRAPH_INDEX_FRESH;
    if (fresh && previous.extractor===fresh) return {parsed:0,reused:Object.keys(previous.entries).length,skipped:0,removed:0};
    const next: Index = {version:1, entries:Object.create(null)};
    let parsed=0, reused=0, skipped=0;
    for (const file of visibleSources(root)) {
      const full = path.resolve(root,file);
      const real = await fs.realpath(full).catch((e: NodeJS.ErrnoException) => {if (e.code === "ENOENT") return ""; throw e;});
      if (!real || path.relative(full,real) !== "" || path.relative(root,real).startsWith("..")) { skipped++; continue; }
      const stat = await fs.lstat(full);
      if (!stat.isFile() || stat.size > 2*1024*1024) {skipped++;continue;}
      const bytes=await fs.readFile(full), hash=digest(bytes);
      const old=previous.entries[file];
      if (old?.hash === hash && previous.extractor==="java-select-6") {next.entries[file]=old;reused++;}
      else {
        const source=bytes.toString("utf8");
        if(redactSensitiveText(source)!==source){skipped++;continue;}
        next.entries[file]={hash,graph:extractFile(file,source)};parsed++;
      }
    }
    const temp = index+"."+randomUUID()+".tmp";
    next.extractor="java-select-6";
    await fs.writeFile(temp,JSON.stringify(next),{flag:"wx",mode:0o600});
    await fs.rename(temp,index);
    return {parsed,reused,skipped,removed:Object.keys(previous.entries).filter(f=>!next.entries[f]).length};
  });
}

/** Read the persisted graph of the selected workspace. */
export async function workspaceGraph(workspace: string, home=getManaHome()): Promise<ManaGraph> {
  const index=await loadIndex((await storage(workspace,home)).index);
  const graphs=Object.values(index.entries).map(entry=>{
    const root=entry.graph.nodes[0];if(root)root.sha256=entry.hash;
    return entry.graph;
  });
  const graph={nodes:graphs.flatMap(g=>g.nodes),edges:graphs.flatMap(g=>g.edges)};
  const byId=new Map(graph.nodes.map(n=>[n.id,n]));
  const handlers=new Map<string,string[]>();
  const routes=graph.edges.filter(e=>e.relation==="handles_http" || e.relation==="uses_http");
  for(const e of routes.filter(r=>r.relation==="handles_http")) {
    const label=byId.get(e.target)!.label;
    const targets=handlers.get(label)??[];
    targets.push(e.target);
    handlers.set(label,targets);
  }
  for(const e of routes.filter(r=>r.relation==="uses_http")) {
    const targets=handlers.get(byId.get(e.target)!.label)??[];
    for(const target of targets) graph.edges.push({...e,source:e.target,target,relation:"http_route_candidate",
      confidence:targets.length===1?"INFERRED":"AMBIGUOUS"});
  }
  for (const edge of [...graph.edges]) {
    if (edge.relation!=="imports") continue;
    const dependency=byId.get(edge.target);
    if (!dependency || !dependency.label.startsWith(".")) continue;
    const base=path.posix.normalize(path.posix.join(path.posix.dirname(edge.source_file),dependency.label));
    const stem=base.replace(/\.js$/,"");
    const candidates=[...new Set([base,stem+".ts",stem+".tsx",stem+"/index.ts",stem+"/index.tsx"])]
      .filter(f=>Object.hasOwn(index.entries,f));
    for (const candidate of candidates) graph.edges.push({...edge,source:edge.target,target:"file:"+candidate,
      relation:"local_import_candidate",confidence:candidates.length===1?"INFERRED":"AMBIGUOUS"});
  }
  resolveJava(graph);
  return parseGraph(graph);
}
