import type {ResultStore} from "../storage/store.js";

/** Only import the selected index. Every result stays within the server's configured project and session. */
export async function lookup(kind:"graph"|"skill"|"catalog"|"evidence",query:string,root:string,session:string,store:ResultStore,ref?:string) {
  let payload:unknown;
  if(kind==="evidence"){
    if(!ref){const {findEvidence}=await import("../retrieval/find.js");return JSON.stringify(await findEvidence(store,session,query,"mcp"));}
    const {searchEvidence}=await import("../retrieval/search.js");
    const mode=process.env.MANA_RETRIEVAL_MODE??"line";
    if(mode!=="auto"&&mode!=="line"&&mode!=="passage"&&mode!=="hybrid")throw Error("Unknown MANA_RETRIEVAL_MODE");
    return JSON.stringify(await searchEvidence(store,session,ref,query,6,"mcp",mode));
  }
  if(kind==="graph"){
    if(query.startsWith("select:")){
      const {selectCode}=await import("../graph/selection.js");
      const plan=await selectCode(root,query.slice(7).trim(),1500,store.getHome());
      await store.recordRetrieval(session,"",kind,"mcp",plan.text);
      return plan.text;
    }
    const {workspaceGraph}=await import("../graph/index.js");
    const {missionGraph}=await import("../graph/map.js");
    const matches=await missionGraph(await workspaceGraph(root,store.getHome()),query,6);
    payload=process.env.MANA_P3_DISCOVERY==="contextual" && matches.totalMatches>1
      ? {...matches,readNext:"For source passages, use this graph lookup with select: followed by the task."}
      : matches;
  }else if(kind==="skill"){
    const {findSkills}=await import("./skills.js");
    payload=query.startsWith("discover:")?await (await import("./local-skills.js")).discoverSkills(root,query.slice(9).trim()):findSkills(query);
  }else{
    const {parseCatalog,searchCatalog}=await import("./catalog.js");
    const {readFile}=await import("node:fs/promises");
    const file=new URL("../../../references/upstream/snapshots/public-apis/README.md",import.meta.url);
    payload=searchCatalog(parseCatalog(await readFile(file,"utf8")),query,6);
  }
  const text=JSON.stringify(payload);
  await store.recordRetrieval(session,"",kind,"mcp",text);
  return text;
}
