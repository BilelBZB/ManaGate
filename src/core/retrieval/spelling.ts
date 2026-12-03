import type {DatabaseSync} from "node:sqlite";

/** Bounded edit distance with adjacent transpositions for human-entered search words. */
function distance(a:string,b:string,max:number):number {
  if(Math.abs(a.length-b.length)>max)return max+1;
  let previous=Array.from({length:b.length+1},(_,i)=>i),older=previous;
  for(let i=1;i<=a.length;i++){
    const current=[i];
    let best=i;
    for(let j=1;j<=b.length;j++){
      let d=Math.min(previous[j]!+1,current[j-1]!+1,previous[j-1]!+(a[i-1]===b[j-1]?0:1));
      if(i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1])d=Math.min(d,older[j-2]!+1);
      current.push(d);best=Math.min(best,d);
    }
    if(best>max)return max+1;
    older=previous;previous=current;
  }
  return previous[b.length]!;
}

/** Consult the current proof's FTS vocabulary on a lexical miss. No secondary term store is persisted. */
export function suggestTerms(db:DatabaseSync,words:string[]) {
  // Technical codes and short fragments retain their exact spelling.
  const possible=words.filter(w=>/^[a-z]{5,48}$/.test(w));
  if(!possible.length)return;
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.mana_vocab USING fts5vocab(main,lines,'row')");
  const present=db.prepare("SELECT term FROM mana_vocab WHERE term>=? AND term<? LIMIT 1");
  const nearby=db.prepare("SELECT term,doc FROM mana_vocab WHERE term>=? AND term<? LIMIT 513");
  const changes=new Map<string,string>();
  for(const word of new Set(possible)){
    if(present.get(word,word+"\uffff"))continue;
    const prefix=word.slice(0,1),candidates=nearby.all(prefix,prefix+"\uffff");
    if(candidates.length>512)continue;
    const max=word.length>=8?2:1;
    let winner:string|undefined,score=max+1,frequency=0;
    for(const c of candidates){
      const term=String(c.term);
      if(!/^[a-z]+$/.test(term))continue;
      const d=distance(word,term,max);
      if(d<=max && (d<score || d===score && Number(c.doc)>frequency)){
        winner=term;score=d;frequency=Number(c.doc);
      }
    }
    if(winner)changes.set(word,winner);
    if(changes.size===2)break;
  }
  if(!changes.size)return;
  return {words:words.map(w=>changes.get(w)??w),substitutions:Object.fromEntries(changes)};
}
