/** Public fixture export and orchestrator-only, hash-pinned rehearsal materials. */
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {repo, sha} from "./storage.mjs";
import {outsideProfile} from "./windows-layout.mjs";
import {checkGrader} from "./grader-sandbox.mjs";

let checkedPrivateWork;
/** An existing protected work area can host the trusted dry fixtures only after a real read-denial probe. */
export async function qualifyPrivateWork(publicCell, options) {
  const root=await outsideProfile(process.env.MANA_P3_PRIVATE_WORK);
  const probe=await fs.mkdtemp(path.join(root,"canary-")),sentinel=path.join(probe,"synthetic");
  await fs.writeFile(sentinel,"synthetic",{flag:"wx"});
  const {checks}=await checkGrader(publicCell,sentinel,options?.externalFile??path.join(process.env.JAVA_HOME,"lib","ct.sym"),options);
  if(!checks.inside||!checks.outerReadDenied||!checks.outerWriteDenied)throw Error("Private rehearsal area is visible from the cell");
  checkedPrivateWork=root;
}

/** Oracle bytes remain in the original vault. Working copies have a separately checked parent. */
export async function privateWorkRoot(){
  if(!process.env.MANA_P3_CELL_ROOT)return privateRoot();
  if(!checkedPrivateWork || path.relative(checkedPrivateWork,path.resolve(process.env.MANA_P3_PRIVATE_WORK)))throw Error("Unqualified private staging area");
  return checkedPrivateWork;
}

const agreed = {
  "occupancy": {
    "bookings.mjs":"d7161d6112cdbeae4efdf97cacf3ab04d7fd156c004d4c69851aa7c53c7502e8",
    "occupancy.mjs":"574f7b5cef7e4cfdf5cb1d20ea41dd8c025759df02427bfe07a8b0f473220fbc",
    "independent.test.mjs":"5e3413421e5feca2a0990f6276f43c4cd74a71da04b1aec31299ab7b9678c269"
  },
  "downtime": {
    "IndependentContractTest.java": "2b95709eac2d16f2b10275eb1e6eb61d9723baaa843e4f665ce306a3ce66fdbf",
    "StockService.java": "26cb777635ae668a063e5318e4b48c52e79d7d068e7d3ab69a0f3f636ac07048",
    "StockController.java": "51314b17e9040bd5af767d29e2f139eedf5408c7868021c4fef09df6bd265c71"
  },
  "freight": {
    "IndependentContractTest.java": "567a2b57d2b9342f2125c7c65282895fcf31e92cbc7b5e190ff7cfd99d73ec7f",
    "StockService.java": "1659cd153500647f5904e0ee95b4a57fb8ea1325b6f4867bfa7def57bf699647",
    "StockController.java": "0d3dfd443a74a90fdf75c3e62a7dcf25e7089af9194b63910ec0bb98d380c01a"
  }
};
export const isSealed = key => key!=="occupancy" && Object.hasOwn(agreed, key);
const publicFiles = {
  "MISSION.md":"MISSION.md",
  "StockController.java":"src/main/java/bench/StockController.java",
  "StockService.java":"src/main/java/bench/StockService.java",
  "StockRepository.java":"src/main/java/bench/StockRepository.java",
  "PublicContractTest.java":"src/test/java/bench/PublicContractTest.java"
};

/** Construct the whole cell-facing project from a positive list. No host configuration or history travels. */
export async function publicInputs(key) {
  if (!isSealed(key)) throw Error("Mission retired or unknown");
  const source = path.join(repo, "benchmarks/p3/fixtures", key);
  const files = {"pom.xml": await fs.readFile(path.join(repo, "benchmarks/tasks/stock/pom.xml"), "utf8")};
  for (const [file, dest] of Object.entries(publicFiles)) files[dest] = await fs.readFile(path.join(source, file), "utf8");
  return files;
}

/** Export only public inputs into a newly created directory; refuse an existing destination. */
export async function exportPublic(key, destination) {
  const files = await publicInputs(key);
  await fs.mkdir(destination);
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(destination, rel);
    await fs.mkdir(path.dirname(file), {recursive:true});
    await fs.writeFile(file, content, {flag:"wx"});
  }
  return Object.fromEntries(Object.entries(files).map(([rel, content]) => [rel, sha(content)]));
}

export async function privateRoot() {
  const provided = process.env.MANA_P3_ORACLE_DIR;
  if (!provided || !path.isAbsolute(provided)) throw Error("An absolute orchestrator-only oracle directory is required");
  const vault = await fs.realpath(provided);
  if (path.relative(vault, path.resolve(provided)) !== "") throw Error("Linked private directory");
  for (let dir=vault;;dir=path.dirname(dir)) {
    if (await fs.lstat(path.join(dir, ".git")).then(()=>true).catch(e=>{if(e.code==="ENOENT")return false;throw e;})) {
      throw Error("Oracle must be outside every checkout");
    }
    if (path.dirname(dir)===dir) return vault;
  }
}

/** Only trusted synthetic rehearsals may execute on the orchestrator. Each gets a new directory in its vault. */
export async function privateTrial() {
  const root = await privateWorkRoot();
  const disk = await fs.statfs(root);
  if (disk.bsize * disk.bavail < 10 * 1024**3) throw Error("Disk floor");
  return fs.mkdtemp(path.join(root,"rehearsal-"));
}

export async function assertPrivateTrial(dir) {
  const rel=path.relative(await privateWorkRoot(),await fs.realpath(dir));
  if(!/^rehearsal-[\w-]+$/.test(rel)) throw Error("Private material requested outside a rehearsal");
}

/** Verify frozen contents and refuse any private artifact already present as a blob in Mana Git. */
export async function oracleBytes(key, name) {
  if (!Object.hasOwn(agreed,key) || !Object.hasOwn(agreed[key],name)) throw Error("Unknown verifier input");
  const file=path.join(await privateRoot(),key,name);
  if (path.relative(file, await fs.realpath(file)) !== "" || !(await fs.lstat(file)).isFile()) throw Error("Linked oracle input");
  const bytes=await fs.readFile(file);
  if (sha(bytes)!==agreed[key][name]) throw Error("Private commitment mismatch");
  const git=(args, input)=>spawnSync("git",["-c","safe.directory="+path.resolve(repo).replaceAll("\\","/"),"-C",repo,...args],{input,encoding:"utf8",windowsHide:true});
  const object=git(["hash-object","--stdin"], bytes);
  if(object.status!==0) throw Error("Cannot identify private artifact");
  const probe=git(["cat-file","--batch-check"],object.stdout);
  if(probe.status!==0 || probe.stdout.trim()!==object.stdout.trim()+" missing") throw Error("Private blob is present or Git history could not be checked");
  return bytes;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const [op,key,dir]=process.argv.slice(2);
  if(op!=="export" || !dir || process.argv.length!==5) throw Error("Usage: sealed.mjs export MISSION NEW_DIRECTORY");
  console.log(JSON.stringify(await exportPublic(key,dir)));
}
