import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const root=new URL("../",import.meta.url);
const manifest=JSON.parse(await readFile(new URL("references/internal/claude-code/provenance.json",root),"utf8"));
const source=(await readFile(new URL(manifest.archivedExcerpt,root),"utf8")).replace(/\r\n/g,"\n");
const ast=ts.createSourceFile(manifest.archivedExcerpt,source,ts.ScriptTarget.Latest,true);
for(const expected of manifest.declarations) {
  const declaration=ast.statements.find(node=>node.name?.text===expected.name);
  if(!declaration) throw new Error("Missing Claude declaration: "+expected.name);
  const bytes=source.slice(declaration.getStart(ast),declaration.end);
  if(createHash("sha256").update(bytes).digest("hex")!==expected.sha256) throw new Error("Claude source mismatch: "+expected.name);
}
console.log("Verified "+manifest.declarations.length+" Claude Code declarations against the recorded source excerpts.");
