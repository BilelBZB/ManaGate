import fs from "node:fs/promises";
import path from "node:path";
import {classifyInvocation} from "../../dist/core/execution/registry.js";
import {hash} from "./transcript.mjs";
import {compositionOf} from "./exploration.mjs";
import {prepare} from "./measure.mjs";

const json=async p=>JSON.parse(await fs.readFile(p,"utf8"));
const ratio=(a,b)=>b?+(100*(1-a/b)).toFixed(3):null;
function check(condition,label){if(!condition)throw Error(label);}
function sum(to,from){
  for(const [key,value] of Object.entries(from)){
    if(typeof value==="number")to[key]=(to[key]??0)+value;
    else if(value&&typeof value==="object"&&!Array.isArray(value))sum(to[key]??={},value);
  }
  return to;
}
function add(table,key,n,tokens){const b=table[key]??={n:0,tokens:0};b.n+=n;b.tokens+=tokens;}
async function receipts(dir,i){
  const lines=await fs.readFile(path.join(dir,"session-"+i,"observations.jsonl"),"utf8");
  const map=new Map();
  for(const s of lines.trimEnd().split("\n")){
    const r=JSON.parse(s),key=[r.ordinal,r.arm,r.scenario,r.trained].join("/");
    check(!map.has(key),"Duplicate physical receipt");map.set(key,r);
  }
  return (e,arm,scenario,trained=false)=>map.get([e.at,arm,scenario,trained].join("/"));
}
/** Codex never intercepts an arbitrary native shell. Separate compatible bodies from merely visible wire costs. */
function access(e){
  if(e.multimedia||["apply-patch","mcp-other"].includes(e.category))return "unavailable";
  if(e.category==="mcp-mana")return e.codeMode?"possible-mcp-in-cell":"managed-mcp";
  if(e.eligible){
    const units=e.parts??[e];
    const supported=units.filter(p=>["specialized","filter","generic"].includes(classifyInvocation(p.cmd)?.route?.mode));
    if(supported.length===units.length)return "compatible-cli";
    if(supported.length)return "mixed-routing";
    return "potential-shell";
  }
  if(e.staticCalls||e.category==="shell-direct")return "potential-unbound";
  if(["read-tool","search-tool"].includes(e.category))return "context-only";
  return "unavailable";
}
function table(headers,rows){return ["| "+headers.join(" | ")+" |","|"+headers.map(()=>"---").join("|")+"|",...rows.map(r=>"| "+r.join(" | ")+" |")].join("\n");}

/** Pair each physical N receipt before joining arms. No evidence contents appear in dashboard outputs. */
export async function dashboard({root,mana,rtk,baseline,oldR,legacy,current,probes,runtime}){
  const report=await json(path.join(mana,"report.json")),before=await json(path.join(baseline,"report.json")),historicalR=await json(path.join(oldR,"report.json"));
  const ref=await json(path.join(rtk,"report.json")),control=await json(path.join(legacy,"report.json"));
  check(report.version===2&&before.version===1&&ref.guards.fingerprintsEqual&&ref.guards.temporaryDirectoryRemoved,"Unqualified inputs");
  check(JSON.stringify(before.inventory)===JSON.stringify(report.inventory)&&JSON.stringify(report.inventory)===JSON.stringify(current.counts),"Inventory changed");
  check(before.files===report.files&&before.files===current.files&&report.sessions.length===current.sessions.length&&ref.rows.length===current.sessions.length,"Corpus mismatch");
  const input={},arms={},previous={},legacyArms={},coverage={},scope={},scopeEffects={},address={},cross={},missingCalls={},otherTool={},diffs=[];
  const sessions=[],composition={},cells={multi:0,split:0},providers=[],hooks={total:0,start:0};
  for(const [i,s] of current.sessions.entries()){
    const nr=report.sessions[i],br=before.sessions[i],rr=ref.rows[i],lc=control.sessions[i],stats=await prepare(s);
    check(JSON.stringify(stats)===JSON.stringify(nr.input)&&JSON.stringify(stats)===JSON.stringify(rr.input),"Unpaired current metadata");
    check([br.historicalProvider,nr.historicalProvider,rr.provider,lc.historicalProvider].every(p=>JSON.stringify(p)===JSON.stringify(s.provider)),"Historical counters changed");
    providers.push({index:i,kind:nr.kind,historical:s.provider});
    hooks.total+=s.counts.hooks;hooks.start+=s.sessionStartHooks;
    if(!stats.observations){check(br.input.observations===0,"Unpaired counters-only session");continue;}
    sum(input,stats);sum(missingCalls,{missing:s.counts.missing,orphan:s.counts.orphan});
    const oldReceipt=await receipts(baseline,i),newReceipt=await receipts(mana,i);
    let joined=0;
    const multiCells=new Set(),splitCells=new Set();
    for(const e of s.events.filter(e=>e.type==="observation")){
      const a=oldReceipt(e,"N","none"),b=newReceipt(e,"N","none");
      if(!a||!b||a.tokens!==b.tokens||b.tokens!==e.rawTokens||a.turns!==b.turns)diffs.push({session:i,ordinal:e.at,old:a?.tokens??null,new:b?.tokens??null});
      if(!a||!b)continue;
      joined++;
      if(e.category==="cell-multi-shell"&&e.cellKey){multiCells.add(e.cellKey);if(e.eligible&&e.parts?.length>1)splitCells.add(e.cellKey); }
      const old=oldReceipt(e,"H","none").mode!=="passthrough",fresh=e.eligible;
      const group=old?(fresh?"both":"removed"):(fresh?"added":"neither");
      add(scope,group,1,e.rawTokens);
      for(const [arm,scenario,trained] of [["M","none",false],["H","none",false],["H","none",true],["H","targeted",false],["H","targeted",true]]){
        const x=oldReceipt(e,arm,scenario,trained),y=newReceipt(e,arm,scenario,trained);
        const cost=r=>r.tokens+r.recallRequest+r.recallResponse;
        const key=[arm,scenario,trained?"trained":"cold",group].join("/");
        sum(scopeEffects[key]??={},{observations:1,baselineCost:cost(x),currentCost:cost(y),difference:cost(y)-cost(x)});
      }
      const c=e.category??"unknown",how=access(e);
      add(coverage,c,1,e.rawTokens);add(composition,compositionOf(e),1,e.rawTokens);
      if(a.family==="other-tool")add(otherTool,c,1,e.rawTokens);
      const addr=address[how]??={};sum(addr,{observations:1,visibleTokens:e.rawTokens});
      const units=e.parts&&e.eligible?e.parts:[e];
      const supported=e.eligible?units.filter(p=>["specialized","filter","generic"].includes(classifyInvocation(p.cmd)?.route?.mode)):[];
      const bodies=supported.reduce((n,p)=>n+p.sourceTokens,0);
      sum(addr,{compatibleBodyTokens:bodies,managedMcpVisibleTokens:how==="managed-mcp"?e.rawTokens:0});
      const k=[e.tool??"unknown",c,e.family,how].join("|");
      sum(cross[k]??={},{observations:1,visibleTokens:e.rawTokens,compatibleBodyTokens:bodies});
      for(const [j,p] of (e.eligible?units:[]).entries()){
        const id=hash("replay-observation:"+(e.parts?e.at+"/"+j:e.at)).slice(0,8).toUpperCase();
        check(hash(await fs.readFile(path.join(mana,"session-"+i,"evidence","sessions","EVIDENCE","results",id,"stdout.log")))===hash(p.body),"Masked replay evidence mismatch");
      }
    }
    cells.multi+=multiCells.size;cells.split+=splitCells.size;
    if(joined!==br.input.observations)diffs.push({session:i,oldObservations:br.input.observations,pairedObservations:joined});
    for(const [k,a] of Object.entries({...nr.arms,"R/none/cold":rr.metrics})){
      check(a.attributed+a.unattributed===a.ledgerPayload,"Retrieval count mismatch");
      sum(arms[k]??={},a);
    }
    for(const [k,a] of Object.entries({...br.arms,"R/none/cold":historicalR.rows[i].metrics}))sum(previous[k]??={},a);
    for(const [k,a] of Object.entries(lc.arms)){
      const frozen=br.arms[k];
      for(const key of ["total","criticalPresent","factsAfterRecall","factsTotal","recalls","recallResponse"])
        check(a[key]===frozen[key],"Historical full-recall reproduction differs");
      sum(legacyArms[k]??={},a);
    }
    sessions.push({index:i,visible:stats.observations,eligible:stats.eligible,priorEligible:br.input.eligible,split:stats.split,
      costs:Object.fromEntries(Object.entries({...nr.arms,"R/none/cold":rr.metrics}).map(([k,a])=>[k,a.total])),historicalMissingReasons:lc.arms["H/full/trained"].missingReasons});
  }
  const out=await fs.mkdtemp(path.join(root,"summary-b-"));
  if(diffs.length){await fs.writeFile(path.join(out,"pairing-differences.json"),JSON.stringify(diffs));throw Error("Physical receipts changed");}
  const keys=["categories","tools","toolTypes","families","cross","eligibility","access"];
  for(const key of keys){
    const buckets=Object.values(input[key]);check(buckets.reduce((n,b)=>n+b.observations,0)===input.observations&&buckets.reduce((n,b)=>n+b.tokens,0)===input.textTokens,"Classification does not reconcile");
  }
  check(Object.values(scope).reduce((n,b)=>n+b.tokens,0)===previous["N/none/cold"].total,"Original N mismatch");
  const base=arms["N/none/cold"].total;
  for(const a of Object.values(arms))a.savingPct=ratio(a.total,base);
  const usableTokens=Object.entries(scope).filter(([k])=>k==="both"||k==="added").reduce((n,[,b])=>n+b.tokens,0);
  const oldUsable=Object.entries(scope).filter(([k])=>k==="both"||k==="removed").reduce((n,[,b])=>n+b.tokens,0);
  for(const a of Object.values(arms))a.savingPctComparable=ratio(a.total-(base-usableTokens),usableTokens);
  for(const a of Object.values(previous)){a.savingPct=ratio(a.total,base);a.savingPctComparable=ratio(a.total-(base-oldUsable),oldUsable);}
  check(arms["N/none/cold"].criticalPresent===arms["N/none/cold"].criticalTotal,"N critical baseline differs");
  const launches=input.splitUnits+input.eligible-input.split;
  const startup={shellLaunchOpportunities:launches,recordedHooks:hooks.total,recordedSessionStarts:hooks.start,
    nodeMs:launches*probes.node.p50Ms,nativeMs:launches*probes.native.p50Ms,beforeSessionStartMs:hooks.start*probes.beforeSessionStart.p50Ms};
  const aRows=Object.entries(arms).map(([k,a])=>[k,a.total,a.savingPct,a.savingPctComparable,a.criticalPresent+"/"+a.criticalTotal,a.factsVisible+"/"+a.factsTotal,
    a.factsAfterRecall+"/"+a.factsTotal,a.neutralVisible+"/"+a.neutralTotal,a.neutralAfter+"/"+a.neutralTotal,a.recalls,a.recallRequest,a.recallResponse]);
  for(const key of ["shell-direct","cell-literal","cell-multi-shell","cell-dynamic","apply-patch","mcp-mana","mcp-other","read-tool","search-tool","other-tool","unknown"])coverage[key]??={n:0,tokens:0};
  const categoryRows=Object.entries(coverage).sort((a,b)=>b[1].tokens-a[1].tokens).map(([k,b])=>[k,b.n,b.tokens,input.categories[k]?.eligible??0]);
  const groupRows=Object.entries(scope).map(([k,b])=>[k,b.n,b.tokens]);
  const x=input.exploration;
  const boundCompound=(composition["shell-compound-bound"]?.tokens??0)+(composition["multi-cell-bound"]?.tokens??0);
  const knownBodies=Object.values(address).reduce((n,b)=>n+b.compatibleBodyTokens,0);
  const recommendation=boundCompound>x.javaTokens&&boundCompound>x.tokens
    ?"Prioriser la couverture des commandes composées dont les sorties sont déjà associables. Mesurer séparément la part routée, la fidélité des diagnostics et le coût complet, sur les mêmes observations."
    :"Comparer la couverture des commandes composées et la sélection de contexte sur leurs observations attribuées avant de choisir un lot.";
  const note=["# Qualification du rejeu P2.0b","",table(["Catégorie observée","Observations","Tokens visibles","Comparables"],categoryRows),"",
    table(["Périmètre apparié","Observations","Tokens N"],groupRows),"",table(["Parcours","Tokens","Gain total %","Gain comparables %","Critiques visibles","Hist. visibles","Hist. avec rappel","Neutres visibles","Neutres avec rappel","Appels","Requêtes","Réponses"],aRows),
    "","## Accès possible avec le produit actuel","",table(["Surface","Observations","Tokens visibles","Corps compatibles CLI","Visibles sur MCP Mana"],Object.entries(address).map(([k,b])=>[k,b.observations,b.visibleTokens,b.compatibleBodyTokens,b.managedMcpVisibleTokens])),
    "","Les cellules Codex et les sorties partielles restent dans le coût visible. La compatibilité CLI suppose un routage autorisé. L’interception effective n’est pas observée. Le volume potentiel des cellules opaques inclut des enveloppes et des résultats que Mana ne peut pas isoler.",
    "","## Distribution sur les sessions","",table(["Session","Observations","Ancien périmètre","Nouveau périmètre","N","R","M sans rappel","H entraîné sans rappel"],sessions.map(s=>[s.index+1,s.visible,s.priorEligible,s.eligible,...["N/none/cold","R/none/cold","M/none/cold","H/none/trained"].map(k=>s.costs[k])])),
    "","## Témoin historique","",table(["P2.0","Tokens","Gain total %","Critiques visibles","Historiques restitués"],Object.entries(previous).filter(([k])=>["N/none/cold","R/none/cold","M/none/cold","H/none/trained","H/targeted/trained","H/full/trained"].includes(k)).map(([k,a])=>[k,a.total,a.savingPct,a.criticalPresent+"/"+a.criticalTotal,a.factsAfterRecall+"/"+a.factsTotal])),
    "","## Exposition simulée","",table(["Parcours","Tokens × tours","Part estimée cachée","Non cachée estimée","Cache inconnu"],Object.entries(arms).filter(([k])=>["N/none/cold","R/none/cold","M/none/cold","H/none/trained","H/targeted/trained","H/raw/trained"].includes(k)).map(([k,a])=>[k,a.cumulative,Math.round(a.estimatedCached),Math.round(a.estimatedUncached),a.unknownCache])),
    "","Les compteurs fournisseur historiques et les projections de démarrage à partir du relevé conservé figurent dans le JSON. Les projections Node et natif sont deux alternatives pour les mêmes lancements possibles.",
    "","## Attribution et exploration","",table(["Motif exclusif","Observations","Tokens visibles"],Object.entries(input.eligibility).map(([k,b])=>[k,b.observations,b.tokens])),
    "",table(["Composition de la cellule ou du shell","Observations","Tokens visibles"],Object.entries(composition).map(([k,b])=>[k,b.n,b.tokens])),
    "",table(["Source de l’exploration","Unités","Tokens de corps"],[["Lectures certaines",x.reads,x.readTokens],["Recherches certaines",x.searches,x.searchTokens],["Mixtes probables",x.probable,x.probableTokens],["Sans attribution à l’exploration",x.unattributable,x.unattributableTokens],["Dont relectures du même chemin",x.repeatedReads,x.repeatedTokens],["Dont lectures Java",x.javaReads,x.javaTokens]]),
    "","Plages connues : "+x.knownRanges+". Relectures de même plage : "+x.sameRange+". Relectures après changement de génération : "+x.acrossGeneration+". Les lignes « dont » recoupent les lectures certaines. Une relecture peut être utile après une modification.",
    "","Sorties avec marqueur de troncature : "+input.truncated+" ("+input.truncatedTokens+" tokens visibles). Appels sans sortie : "+missingCalls.missing+". Sorties sans appel associé : "+missingCalls.orphan+".",
    "","Cellules multi-shell distinctes : "+cells.multi+", dont "+cells.split+" découpées. Observations physiques découpées : "+input.split+" ("+input.splitUnits+" commandes). Sorties finales rattachées à un appel via wait : "+input.continuations+", dont "+input.boundContinuations+" comparables.",
    "","## Outils, familles et accès","",table(["Outil normalisé","Catégorie","Famille","Accès","Observations","Tokens visibles","Corps compatibles"],Object.entries(cross).sort((a,b)=>b[1].visibleTokens-a[1].visibleTokens).map(([k,b])=>[...k.split("|"),b.observations,b.visibleTokens,b.compatibleBodyTokens])),
    "","## Comparaison à périmètre constant","",table(["Variante / périmètre","Observations","Avant","Après","Écart de coût"],Object.entries(scopeEffects).map(([k,b])=>[k,b.observations,b.baselineCost,b.currentCost,b.difference])),
    "","Ces coûts par observation incluent les enveloppes et rappels. Les instructions et schémas sont comptés une fois dans les totaux de session.",
    "","## Explication des écarts historiques","",table(["Livraison / récupération / différence littérale","Faits historiques absents"],Object.entries(legacyArms["H/full/trained"].missingReasons)),
    "","Les plages ciblées utilisent les faits historiques manquants de la source. Le score neutre est mesuré sans participer au ciblage. Les lignes du RAW explicitement demandé sont vérifiées par empreinte. Les comparaisons portent sur le texte visible et ne donnent aucun gain fournisseur.",
    "","## Arbitrage pour P2.1","",recommendation+" Le volume visible des commandes composées ou cellules multiples déjà associées atteint "+boundCompound+" tokens. Le registre actuel reconnaît "+knownBodies+" tokens de corps sur l’ensemble des commandes.",
    "","L’exploration certaine représente "+x.tokens+" tokens de corps, dont "+x.javaTokens+" pour des lectures Java. Les "+x.probableTokens+" tokens de sorties mixtes à indice d’exploration ne peuvent pas être ventilés entre lecture et autres activités. Un lot Graph Java nécessiterait une cohorte avec des lectures Java démontrées et un motif indépendant de relecture.",
    "","Le différentiel entre rappel ciblé et RAW intégral donne un coût conditionnel de récupération. L’adoption des rappels, l’utilité de chaque lecture pour la mission et les économies fournisseur restent inconnues.",
    "","Les croisements outil × famille × surface, le détail des exclusions, les changements de génération, les mesures initiales, les sommes avant/après par périmètre et les compteurs par session figurent dans dashboard.json.",""];
  await fs.writeFile(path.join(out,"dashboard.json"),JSON.stringify({version:"2.0b",files:report.files,sessions,input,coverage,oldOtherTool:otherTool,
    original:previous,historicalReproduction:legacyArms,arms,scope,scopeEffects,address,cross,composition,cells,providers,startup,runtime,missingCalls,rtkGuards:ref.guards,rtkVersion:ref.version,pairingDifferences:diffs},null,2));
  await fs.writeFile(path.join(out,"P2-0b.md"),note.join("\n"));
  console.log("Qualified paired dashboard .mana-replay/"+path.basename(out)+"/P2-0b.md");
}
