import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { parser as java } from "@lezer/java";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "../storage/paths.js";
import { parseGraph, type ManaGraph } from "./validate.js";

interface Entry { hash: string; graph: ManaGraph }
interface Index { version: 1; entries: Record<string, Entry> }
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
  if (/\.java$/i.test(file)) {
    const starts = [0];
    for (let i=0; i<source.length; i++) if (source[i] === "\n") starts.push(i+1);
    const lineOf = (offset: number) => {
      let lo=0, hi=starts.length;
      while (lo+1 < hi) { const mid=(lo+hi)>>>1; if (starts[mid]! <= offset) lo=mid; else hi=mid; }
      return lo+1;
    };
    const owners: {end:number; id:string}[] = [];
    java.parse(source).iterate({enter(cursor) {
      while (owners.length && owners.at(-1)!.end <= cursor.from) owners.pop();
      const definition = cursor.node.getChild("Definition");
      const target = definition ?? (cursor.name === "MethodInvocation" ? cursor.node.getChild("MethodName")
        : cursor.name === "ImportDeclaration" ? cursor.node.getChild("ScopedIdentifier") : null);
      if (!target) return;
      const relation = definition ? "declares" : cursor.name === "MethodInvocation" ? "call_site" : "imports";
      const id = add(source.slice(target.from,target.to),target.from,lineOf(target.from),relation,owners.at(-1)?.id);
      if (definition) owners.push({end:cursor.to,id});
    }});
  } else {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
      file.endsWith(".json") ? ts.ScriptKind.JSON : file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node, parent: string) => {
      let target: ts.Node | undefined;
      let relation = "declares";
      if (ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isInterfaceDeclaration(node)
        || ts.isTypeAliasDeclaration(node) || ts.isMethodDeclaration(node) || ts.isEnumDeclaration(node)) target=node.name;
      else if (ts.isImportDeclaration(node)) { target=node.moduleSpecifier; relation="imports"; }
      else if (ts.isCallExpression(node) && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression))) {
        target=ts.isIdentifier(node.expression) ? node.expression : node.expression.name; relation="call_site";
      } else if (file.endsWith(".json") && ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && configKeys.has(node.name.text)) {
        target=node.name; relation="config_key";
      }
      if (target) {
        const pos=target.getStart(ast);
        const id=add(ts.isStringLiteral(target) ? target.text : target.getText(ast), pos, ast.getLineAndCharacterOfPosition(pos).line+1, relation, parent);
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

/** Index Git-visible source files and reuse extraction only for matching content hashes. */
export async function indexWorkspace(workspace: string, home = getManaHome()) {
  const {root,dir,index} = await storage(workspace,home);
  return withFileLock(path.join(dir,".lock"), async () => {
    const previous = await loadIndex(index).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return {version:1, entries:{}} as Index;
    });
    const files = execFileSync("git",["ls-files","-z","--cached","--others","--exclude-standard","--","."],
      {cwd:root,encoding:"utf8",maxBuffer:32*1024*1024}).split("\0").filter(Boolean);
    const next: Index = {version:1, entries:Object.create(null)};
    let parsed=0, reused=0, skipped=0;
    for (const file of new Set(files)) {
      if (!/\.(tsx?|java)$|(?:^|\/)(?:package|tsconfig|angular)\.json$/i.test(file)
        || /(?:^|\/)(?:\.git|\.mana[^/]*|node_modules|target|dist|build|coverage|references\/upstream|secrets?|credentials)(?:\/|$)/i.test(file)
        || /(?:^|\/)\.[^/]+/.test(file) || /(?:secret|credential|private[-_]?key)/i.test(path.basename(file))) continue;
      const full = path.resolve(root,file);
      const real = await fs.realpath(full).catch((e: NodeJS.ErrnoException) => {if (e.code === "ENOENT") return ""; throw e;});
      if (!real || path.relative(full,real) !== "" || path.relative(root,real).startsWith("..")) { skipped++; continue; }
      const stat = await fs.lstat(full);
      if (!stat.isFile() || stat.size > 2*1024*1024) {skipped++;continue;}
      const bytes=await fs.readFile(full), hash=digest(bytes);
      const old=previous.entries[file];
      if (old?.hash === hash) {next.entries[file]=old;reused++;}
      else {next.entries[file]={hash,graph:extractFile(file,bytes.toString("utf8"))};parsed++;}
    }
    const temp = index+"."+randomUUID()+".tmp";
    await fs.writeFile(temp,JSON.stringify(next),{flag:"wx",mode:0o600});
    await fs.rename(temp,index);
    return {parsed,reused,skipped,removed:Object.keys(previous.entries).filter(f=>!next.entries[f]).length};
  });
}

/** Read the persisted graph of the selected workspace. */
export async function workspaceGraph(workspace: string, home=getManaHome()): Promise<ManaGraph> {
  const index=await loadIndex((await storage(workspace,home)).index);
  const graphs=Object.values(index.entries).map(e=>e.graph);
  return parseGraph({nodes:graphs.flatMap(g=>g.nodes),edges:graphs.flatMap(g=>g.edges)});
}
