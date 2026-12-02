// Table columns and Markdown link extraction adapted from public-apis/scripts/validate/format.py.
// Copyright 2022 public-apis, MIT. See references/upstream/snapshots/public-apis/LICENSE.
export interface ApiEntry { name: string; url: string; description: string; category: string; auth: string; https: string; cors: string; sourceLine: number }
export interface ApiCatalog {entries: ApiEntry[]; malformedRows: number}

/** Import metadata only. The parser does not resolve or call any API. */
export function parseCatalog(markdown: string): ApiCatalog {
  let category = "";
  let malformedRows = 0;
  const entries: ApiEntry[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of markdown.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading) {category = heading[1]!.trim(); continue;}
    if (!category || !line.startsWith("|") || !line.endsWith("|")) continue;
    const cells = line.slice(1,-1).split(/(?<!\\)\|/).map(x=>x.trim().replace(/\\\|/g,"|"));
    if (/^(?:API|Name)$/i.test(cells[0]??"") || cells.every(c=>/^:?-+:?$/.test(c))) continue;
    if (cells.length !== 5) {malformedRows++;continue;}
    const [title, description, auth, https, cors] = cells as [string,string,string,string,string];
    const link = /^\[(.+)\]\((https?:\/\/[^\s]+)\)$/.exec(title);
    if (!link || !description) {malformedRows++;continue;}
    let url: URL;
    try {url=new URL(link[2]!); if (url.username||url.password) throw new Error("credentials");} catch {malformedRows++;continue;}
    const name=link[1]!;
    const key=JSON.stringify([category,name,url.href]);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({name,url:url.href,description,category,auth:auth.replace(/`/g,""),https,cors,sourceLine:index+1});
  }
  return {entries,malformedRows};
}

/** Deterministic all-term search; only a small ranked slice reaches the agent. */
export function searchCatalog(catalog: ApiCatalog, query: string, limit = 10) {
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) throw new Error("Catalog query cannot be empty");
  if (!Number.isInteger(limit)||limit<1||limit>50) throw new Error("Limit must be 1..50");
  const matches=catalog.entries.flatMap(entry=>{
    const title=`${entry.name} ${entry.category}`.toLowerCase();
    const text=`${title} ${entry.description} ${entry.auth} ${entry.url}`.toLowerCase();
    if(!terms.every(t=>text.includes(t)))return [];
    return [{entry,score:terms.reduce((score,t)=>score+(title.includes(t)?3:1),0)}];
  }).sort((a,b)=>b.score-a.score||a.entry.sourceLine-b.entry.sourceLine);
  return {catalogEntries:catalog.entries.length,malformedRows:catalog.malformedRows,totalMatches:matches.length,omittedMatches:Math.max(0,matches.length-limit),entries:matches.slice(0,limit).map(x=>x.entry)};
}
