import ts from "typescript";
import {promises as fs} from "node:fs";
import path from "node:path";
import {indexWorkspace,workspaceGraph} from "./index.js";

/** Resolve references by TypeScript symbol identity in Git-visible workspace files.
 * The language service reads only the captured project sources. It never loads plugins.
 */
export async function symbolImpact(cwd:string,file:string,line:number,column:number,home?:string){
  if(![line,column].every(n=>Number.isSafeInteger(n)&&n>=1))throw Error("Use one-based line and column");
  const snapshot=await prepareSymbolImpact(cwd,home);
  try{return snapshot.query(file,line,column);}finally{snapshot.dispose();}
}

/** Capture the same bounded source universe once. A caller reusing the service must ensure
 * the input is a frozen workspace and dispose the service, as symbolImpact does. */
export async function prepareSymbolImpact(cwd:string,home?:string){
  const root=await fs.realpath(cwd);
  await indexWorkspace(root,home);
  const graph=await workspaceGraph(root,home);
  const names=new Set(graph.nodes.map(n=>n.source_file).filter((p):p is string=>!!p&&/\.tsx?$/.test(p)));
  const sources=new Map<string,string>();
  let total=0;
  for(const name of names){
    const full=path.resolve(root,name);
    if(path.relative(root,full).startsWith("..") || path.relative(full,await fs.realpath(full))!=="")throw Error("Source changed during impact analysis");
    const stat=await fs.stat(full);total+=stat.size;
    if(stat.size>2*1024*1024||total>64*1024*1024)throw Error("Semantic analysis exceeds the workspace budget");
    sources.set(full,await fs.readFile(full,"utf8"));
  }
  const read=(name:string)=>sources.get(path.resolve(name));
  const service=ts.createLanguageService({
    getCompilationSettings:()=>({module:ts.ModuleKind.NodeNext,moduleResolution:ts.ModuleResolutionKind.NodeNext,target:ts.ScriptTarget.ESNext,noLib:true,experimentalDecorators:true}),
    getCurrentDirectory:()=>root,getScriptFileNames:()=>[...sources.keys()],getScriptVersion:()=>"0",
    getScriptSnapshot:name=>{const value=read(name);return value===undefined?undefined:ts.ScriptSnapshot.fromString(value);},
    getDefaultLibFileName:()=>"",fileExists:name=>read(name)!==undefined,readFile:read,readDirectory:()=>[],
  });
  return {dispose:()=>service.dispose(),query(file:string,line:number,column:number){
    if(![line,column].every(n=>Number.isSafeInteger(n)&&n>=1))throw Error("Use one-based line and column");
    const target=path.resolve(root,file);
    if(!sources.has(target))throw Error("Select an indexed TypeScript source");
    const program=service.getProgram(),source=program?.getSourceFile(target);
    if(!source)throw Error("Cannot load selected source");
    const lines=source.getLineStarts(),start=lines[line-1],end=lines[line]??source.text.length;
    if(start===undefined||start+column-1>=end)throw Error("Position outside source");
    const refs=service.getReferencesAtPosition(target,start+column-1);
    if(!refs?.length)throw Error("No resolvable TypeScript symbol at this position");
    const hits=refs.flatMap(r=>{
      const src=program!.getSourceFile(r.fileName);if(!src||!sources.has(path.resolve(r.fileName)))return [];
      const pos=src.getLineAndCharacterOfPosition(r.textSpan.start);
      return [{file:path.relative(root,r.fileName).split(path.sep).join("/"),line:pos.line+1,column:pos.character+1,write:r.isWriteAccess}];
    }).sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line||a.column-b.column);
    return {backend:"typescript-language-service",scope:"indexed project sources, relative module resolution",references:hits.slice(0,128),
      total:hits.length,omitted:Math.max(0,hits.length-128),tests:[...new Set(hits.filter(h=>/\.(?:spec|test)\.tsx?$/.test(h.file)).map(h=>h.file))]};
  }};
}
