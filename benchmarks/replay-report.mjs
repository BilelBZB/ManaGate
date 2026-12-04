/** Join paired local measurements. Recheck numeric receipts and masked evidence without publishing text. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {inventory} from "./offline-replay.mjs";
import {hash} from "./replay/transcript.mjs";
import {prepare} from "./replay/measure.mjs";
import {explorationTotals} from "./replay/exploration.mjs";

const root=fileURLToPath(new URL("../.mana-replay/",import.meta.url));
const json=async p=>JSON.parse(await fs.readFile(p,"utf8"));
function sum(to,from){
  for(const [k,v] of Object.entries(from)){
    if(typeof v==="number")to[k]=(to[k]??0)+v;
    else if(v&&typeof v==="object"&&!Array.isArray(v))sum(to[k]??={},v);
  }
  return to;
}
function dir(arg,prefix){
  if(typeof arg!=="string"||!arg.startsWith(prefix)||!/^[-A-Za-z0-9]+$/.test(arg))throw Error("Invalid private run identifier");
  return path.join(root,arg);
}
const pct=(x,y)=>y?+(100*(1-x/y)).toFixed(3):null;
async function main(){
  const [manifest,m,r,start]=process.argv.slice(2);
  if(!manifest||!start)throw Error("Expected manifest, Mana, RTK and startup run IDs");
  const mana=dir(m,"run-"),rtk=dir(r,"rtk-run-"),startup=dir(start,"startup-");
  const report=await json(path.join(mana,"report.json")),ref=await json(path.join(rtk,"report.json"));
  const runtime=await json(path.join(mana,"runtime.json")),probes=await json(path.join(startup,"report.json"));
  if(report.version===2){
    const [prior,priorR,control]=process.argv.slice(6);
    const {dashboard}=await import("./replay/dashboard.mjs");
    return dashboard({root,mana,rtk,probes,runtime,baseline:dir(prior,"run-"),oldR:dir(priorR,"rtk-run-"),legacy:dir(control,"run-"),current:await inventory(manifest,{expectedFiles:9})});
  }
  const current=await inventory(manifest,{legacy:true});
  assert.equal(current.sessions.length,report.sessions.length);assert.equal(ref.rows.length,report.sessions.length);
  const arms={},input={},exploration={},source={},kinds={},families={},provider=[],phaseCounts={};
  let hooks=0,shellCalls=0,eligible=0,criticalWhitespaceOnly=0,criticalTextMissing=0;
  for(const [i,s] of current.sessions.entries()){
    const m=report.sessions[i],r=ref.rows[i],stats=await prepare(s);
    // Compare aggregate identities without embedding failure values or source data in error messages.
    if(stats.observations!==m.input.observations||stats.textTokens!==m.input.textTokens||stats.eligible!==m.input.eligible||JSON.stringify(m.input)!==JSON.stringify(r.input)||
      JSON.stringify(s.provider)!==JSON.stringify(m.historicalProvider)||JSON.stringify(s.provider)!==JSON.stringify(r.provider))
      throw Error("Input pairing failed");
    provider.push({session:i,kind:m.kind,usage:s.provider,inconsistent:s.usageBad});
    kinds[m.kind]=(kinds[m.kind]??0)+1;
    if(!stats.observations)continue;
    const sessionDir=path.join(mana,"session-"+i);
    const original=(await fs.readFile(path.join(sessionDir,"observations.jsonl"),"utf8")).trim().split("\n").map(JSON.parse).filter(o=>o.arm==="N");
    const observations=s.events.filter(e=>e.type==="observation");
    assert.equal(observations.length,original.length);
    for(const [j,e] of observations.entries()){
      const n=original[j];
      if(n.ordinal!==e.at||n.tokens!==e.rawTokens||n.body!==e.sourceTokens||n.turns!==e.exposure.turns)throw Error("Ordered baseline receipts differ");
      if(e.eligible){
        const id=hash("replay-observation:"+e.at).slice(0,8).toUpperCase();
        const body=await fs.readFile(path.join(sessionDir,"evidence","sessions","EVIDENCE","results",id,"stdout.log"));
        if(hash(body)!==hash(e.body))throw Error("Masked evidence differs");
        const reduced=await json(path.join(sessionDir,"H","none","sessions","COLD","results",id,"reduced.json"));
        for(const line of e.critical)if(!reduced.text.includes(line)){
          if(reduced.text.includes(line.trim()))criticalWhitespaceOnly++;else criticalTextMissing++;
        }
      }
    }
    sum(input,stats);sum(exploration,explorationTotals(s));sum(source,s.counts);
    for(const key of Object.keys(stats.families))families[key]=(families[key]??0)+1;
    shellCalls+=stats.shellCalls;eligible+=stats.eligible;hooks+=s.sessionStartHooks;
    for(const [key,a] of Object.entries({...m.arms,"R/none/cold":r.metrics}))sum(arms[key]??={},a);
    sum(phaseCounts,r.routes);
  }
  const base=arms["N/none/cold"];
  for(const a of Object.values(arms)){
    a.savingPercent=pct(a.total,base.total);a.cumulativeSavingPercent=pct(a.cumulative,base.cumulative);
    if(a.attributed+a.unattributed!==a.ledgerPayload)throw Error("Recall tokens do not reconcile");
  }
  const h=arms["H/none/cold"],minimal=arms["M/none/cold"];
  const recommendations=[
    {topic:"coverage",untreatedObservations:input.routes["unbound-or-incomplete"]??0,eligible,shellCalls,
      observedEnvelopeTokens:base.delivered-base.bodyTokens,meaning:"Envelope size is not a recoverable saving. Bind recorded typed results at source; keep ambiguous outputs untouched."},
    {topic:"intent",explorationTokens:exploration.tokens,repeatedReadUpperBound:exploration.repeatedTokens,meaning:"Measured past reads, not proof they were avoidable."},
    {topic:"java-graph",javaFilesReadTokens:exploration.javaTokens,repeatJavaUpperBound:exploration.repeatedJavaTokens,meaning:"Lower bound on identified reads; evidence insufficient when paths cannot be bound."},
    {topic:"module-selection",minimalNet:base.total-minimal.total,historyMarginalTokens:arms["noHistory/none/cold"].total-h.total,
      codecMarginalTokens:arms["noCodec/none/cold"].total-h.total,policyMarginalTokens:arms["fixed/none/cold"].total-h.total},
    {topic:"resident",eligible,observedSessionStartHooks:hooks,observedHookEvents:source.hooks,probes,
      potentialPerSessionStartMs:probes.beforeSessionStart,observedHookProjectionMs:hooks?hooks*probes.beforeSessionStart.p50Ms:null,
      nodeStartProjectionMs:eligible*probes.node.p50Ms,nativeStartProjectionMs:eligible*probes.native.p50Ms}
  ];
  const out=await fs.mkdtemp(path.join(root,"summary-"));
  await fs.writeFile(path.join(out,"summary.json"),JSON.stringify({version:1,inventory:report.inventory,kinds,sessionsWithFamily:families,
    input,source,exploration,arms,criticalColdNoRecall:{criticalWhitespaceOnly,criticalTextMissing},historicalProviderBySession:provider,recommendations,rtk:{...ref.guards,stages:ref.stages,routes:phaseCounts,version:ref.version},
    runtime:{mana:runtime,rtk:await json(path.join(rtk,"runtime.json")),startup:probes}},null,2));
  const table=Object.entries(arms).map(([k,a])=>"| "+[k,a.total,a.savingPercent,a.cumulative,a.cumulativeSavingPercent,a.recalls,a.factsAfterRecall+"/"+a.factsTotal].join(" | ")+" |");
  const note=["# Rejeu P2.0","", "Comptage local o200k_base, scénarios simulés sur observations masquées. Les compteurs fournisseur historiques figurent par session dans summary.json.",
    "", "| Parcours | Tokens locaux | Économie % | Exposition cumulée | Économie cumulée % | Rappels | Faits présents après rappels |",
    "|---|---:|---:|---:|---:|---:|---:|",...table,"",
    "## Priorités issues du corpus","",
    "1. Couverture. "+eligible+" observations associables sur "+input.observations+". Instrumenter les identifiants appel/sortie, les lectures et la troncature avant de qualifier de nouveaux reducers.",
    "2. Intégrité et rappel. H à froid restitue "+h.criticalPresent+"/"+h.criticalTotal+" lignes critiques directement. Écarts limités aux espaces de bord : "+criticalWhitespaceOnly+". Autres écarts : "+criticalTextMissing+". Comparer les coûts et la qualité des trois politiques de rappel dans le tableau.",
    "3. Sélection par intention. "+exploration.tokens+" tokens d’exploration identifiés, dont "+exploration.repeatedTokens+" de relecture. Le gain effectif dépend de la tâche.",
    "4. Graph Java. "+exploration.javaTokens+" tokens de lectures Java identifiables, dont "+exploration.repeatedJavaTokens+" de relecture. Vérifier ce potentiel sur une cohorte Java dédiée.",
    "5. Chemin résident. Sur "+eligible+" lancements hypothétiques, "+Math.round(eligible*probes.node.p50Ms)+" ms Node ou "+Math.round(eligible*probes.native.p50Ms)+" ms natifs au p50 local. Les deux hypothèses sont alternatives.",
    "", "Les contributions marginales des modules, le partage du cache estimé, les coûts des enveloppes et rappels, les familles, les latences par session et les compteurs d’intégrité figurent dans summary.json.",
    "Le périmètre Graph Java et les limites méthodologiques figurent dans docs/reprise/REJEU_P2_0.md.",""];
  await fs.writeFile(path.join(out,"P2-0.md"),note.join("\n"));
  console.log("Paired summary .mana-replay/"+path.basename(out)+"/P2-0.md");
}
try{await main();}catch(e){console.error("Pairing failed ("+(e.code??e.name)+"); check aggregates locally.");process.exitCode=1;}
