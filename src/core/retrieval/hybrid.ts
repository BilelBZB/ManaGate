import type {DatabaseSync} from "node:sqlite";

/** Query-time decomposition, shared with skill discovery. Preserve the exact token in the caller's first lane. */
export function wordParts(text:string):string[]{
  return text.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu,"$1 $2").replace(/(\p{Ll}|\d)(\p{Lu})/gu,"$1 $2")
    .toLowerCase().match(/[\p{L}\d]+/gu)??[];
}

const glossary:Record<string,string>={erreur:"error",échec:"failure",colonne:"column",requête:"query",commande:"command",
  fichier:"file",chemin:"path",révision:"revision",délai:"timeout",rappel:"recall",verrou:"lock",mémoire:"memory"};

/** Optional sparse FTS postings for compound identifiers, sharing rowids and the existing per-proof lock/lifetime. */
function indexSymbols(db:DatabaseSync){
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='symbols_v1'").get())return;
  db.exec("BEGIN IMMEDIATE");
  try{
    db.exec("CREATE VIRTUAL TABLE symbols_v1 USING fts5(parts,content='')");
    const add=db.prepare("INSERT INTO symbols_v1(rowid,parts) VALUES(?,?)");
    for(const row of db.prepare("SELECT rowid,body FROM lines").iterate()){
      const parts=new Set<string>();
      for(const token of String(row.body).match(/[\p{L}\d_]+/gu)??[]){
        const sub=wordParts(token);
        if(sub.length>1)for(const w of sub)parts.add(w);
      }
      if(parts.size)add.run(Number(row.rowid),[...parts].join(" "));
    }
    db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
}

/** Reciprocal rank fusion across literal lines and sparse identifiers. Rendering stays in the shared passage engine. */
export function hybridAnchors(db:DatabaseSync,words:string[],original:ReturnType<ReturnType<DatabaseSync["prepare"]>["all"]>,limit:number){
  indexSymbols(db);
  const expanded=[...new Set(words.flatMap(w=>[...wordParts(w),...(glossary[w.toLowerCase()]?[glossary[w.toLowerCase()]!]:[])]))].slice(0,20);
  if(!expanded.length)return original;
  const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
  const expr=expanded.map(quote).join(" OR ");
  const exact=expanded.map(quote).join(" AND ");
  const lanes=[original,db.prepare("SELECT l.rowid,l.stream,l.line,l.part,substr(l.body,1,400) excerpt,bm25(symbols_v1) rank,(l.rowid IN (SELECT rowid FROM symbols_v1 WHERE symbols_v1 MATCH ?)) allTerms FROM symbols_v1 JOIN lines l ON l.rowid=symbols_v1.rowid WHERE symbols_v1 MATCH ? ORDER BY allTerms DESC,rank,l.rowid LIMIT ?").all(exact,expr,limit)];
  if(words.some(w=>glossary[w.toLowerCase()]))lanes.push(db.prepare("SELECT rowid,stream,line,part,snippet(lines,0,'','','...',24) excerpt,bm25(lines) rank,0 allTerms FROM lines WHERE lines MATCH ? ORDER BY rank,rowid LIMIT ?").all(expr,limit));
  const merged=new Map<number,{row:(typeof original)[number];score:number}>();
  for(const [lane,rows] of lanes.entries())for(const [i,row] of rows.entries()){
    const id=Number(row.rowid),prior=merged.get(id);
    const weight=lane===0?1:lane===1&&row.allTerms===1?1.05:0.65;
    merged.set(id,{row:prior?.row??row,score:(prior?.score??0)+weight/(12+i)});
  }
  return [...merged.values()].sort((a,b)=>b.score-a.score||Number(a.row.rowid)-Number(b.row.rowid)).map(r=>r.row);
}
