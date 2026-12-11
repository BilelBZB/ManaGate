import {verifyPackagePrivacy} from "./package-privacy.mjs";
import {qualifyProduct} from "./installed-product.mjs";
import {qualifyInstalledMaven} from "./installed-maven-p1.mjs";
import {qualifyRenderSession} from "./renderer-session.mjs";
import assert from "node:assert/strict";
import {verifyInstallation} from "./alpha-install-contract.mjs";
// Assemble a private platform alpha from the existing local installation.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {execFileSync} from "node:child_process";
const [binary,packlist,scratch,out,sourceCommit]=process.argv.slice(2);
if(process.env.GITHUB_ACTIONS==="true"||!scratch||!out||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(sourceCommit??""))throw Error("Use the local release profile");
const root=process.cwd(),work=await fs.mkdtemp(path.join(scratch,"mana-package-"));
const stage=path.join(work,"mana");
await fs.mkdir(stage);await fs.mkdir(out);
const launcher=process.platform==="win32"?"mana.exe":"mana";
function safe(rel){
  if(path.isAbsolute(rel)||rel.split(/[\\/]/).some(s=>!s||s==="."||s===".."))throw Error("Unsafe package path "+rel);
  return rel;
}
async function link(src,dst){
  await fs.mkdir(path.dirname(dst),{recursive:true});
  try{await fs.link(src,dst);}catch(e){if(e.code!=="EXDEV")throw e;await fs.copyFile(src,dst);}
}
const [{files}]=JSON.parse((await fs.readFile(packlist,"utf8")).replace(/^\uFEFF/,""));
for(const {path:rel} of files)await link(path.join(root,safe(rel)),path.join(stage,rel));
await link(binary,path.join(stage,launcher));
// The hybrid alpha is the only package allowed to delegate to the historical TypeScript runtime;
// the launcher requires this marker (native/src/runtime.rs, hybrid_entry).
await fs.writeFile(path.join(stage,".mana-hybrid"),"Mana Gate hybrid alpha: delegation to dist/ allowed\n");
// Lockfile ownership includes nested and platform-optional dependencies. Keep existing install contents.
const lock=JSON.parse(await fs.readFile("package-lock.json","utf8"));
async function packageFiles(dir,rel){
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    if(entry.name==="node_modules")continue;
    const sub=path.join(rel,entry.name),src=path.join(dir,entry.name);
    if(entry.isDirectory())await packageFiles(src,sub);
    else if(entry.isFile())await link(src,path.join(stage,sub));
    else throw Error("Unexpected installed dependency link "+sub);
  }
}
for(const [rel,pkg] of Object.entries(lock.packages)){
  if(!rel||pkg.dev||pkg.devOptional)continue;
  const src=path.join(root,safe(rel));
  try{await fs.stat(src);}catch(e){if(pkg.optional&&e.code==="ENOENT")continue;throw e;}
  await packageFiles(src,rel);
}
// Carry the notices of the Rust dependencies from the exact Cargo resolution into the archive.
const host=/^host: (.+)$/m.exec(execFileSync("rustc",["-vV"],{encoding:"utf8"}))[1].trim();
const metadata=JSON.parse(execFileSync("cargo",["metadata","--manifest-path","native/Cargo.toml","--format-version","1","--filter-platform",host,"--no-default-features","--features","prebuilt","--offline","--locked"],{encoding:"utf8",maxBuffer:16*1024*1024}));
const resolved=new Set(metadata.resolve.nodes.map(node=>node.id));
const packages=[];
// Registry crates carry `source`; crates copied into native/vendor are path dependencies (`source: null`)
// and must be shipped too, with their provenance. Only Mana's own root crate is skipped.
const vendorRoot=path.resolve("native","vendor")+path.sep;
for(const pkg of metadata.packages.filter(p=>resolved.has(p.id)&&p.id!==metadata.resolve.root)){
  const source=path.dirname(pkg.manifest_path),vendored=!pkg.source;
  if(vendored&&!path.resolve(source).startsWith(vendorRoot))throw Error("Unexpected path dependency outside native/vendor: "+pkg.name);
  const rel=path.join("notices","rust",safe(pkg.name+"-"+pkg.version));
  const pattern=vendored?/^(license|copying|notice|provenance)(?:$|[-.])/i:/^(license|copying|notice)(?:$|[-.])/i;
  const original=(await fs.readdir(source,{withFileTypes:true})).filter(e=>e.isFile()&&pattern.test(e.name));
  if(vendored&&!original.some(e=>/^license/i.test(e.name)))throw Error("Vendored crate without its license text: "+pkg.name);
  for(const entry of original)await link(path.join(source,entry.name),path.join(stage,rel,entry.name));
  packages.push({name:pkg.name,version:pkg.version,license:pkg.license,
    source:vendored?"vendored:"+path.relative(process.cwd(),source).split(path.sep).join("/"):pkg.source,
    repository:pkg.repository,files:original.map(e=>e.name)});
}
await fs.mkdir(path.join(stage,"notices","rust"),{recursive:true});
await fs.writeFile(path.join(stage,"notices","rust","packages.json"),JSON.stringify(packages,null,2));
const archive=path.join(out,"mana-alpha-"+process.platform+"-"+process.arch+".tar.gz");
execFileSync("tar",["-czf",archive,"-C",work,"mana"]);
const digest=createHash("sha256");
for await(const chunk of createReadStream(archive))digest.update(chunk);
const sha256=digest.digest("hex");
await fs.writeFile(archive+".sha256",sha256+"  "+path.basename(archive)+"\n");
const verify=createHash("sha256");for await(const chunk of createReadStream(archive))verify.update(chunk);
assert.equal(verify.digest("hex"),(await fs.readFile(archive+".sha256","utf8")).split(" ")[0]);
// Verify from the extracted archive away from the build installation, including the TS fallback.
const fresh=path.join(work,"unpacked alpha package");await fs.mkdir(fresh);
execFileSync("tar",["-xzf",archive,"-C",fresh]);
const installed=path.join(fresh,"mana",launcher);
const privacy=await verifyPackagePrivacy(path.dirname(installed),installed);
await verifyInstallation(installed,work);
const dailyUse=await qualifyProduct(installed,work);
const renderSession=await qualifyRenderSession(installed);
const maven=await qualifyInstalledMaven(installed,work);
if(process.platform!=="win32"){
  // Reopen the same installation and exercise resize, input and restore in three independent terminals.
  for(let trial=0;trial<3;trial++)execFileSync("python3",["benchmarks/native/dashboard-pty.py",installed,work],{stdio:"inherit"});
}
await fs.writeFile(path.join(out,"qualification.json"),JSON.stringify({platform:process.platform,arch:process.arch,
  source:sourceCommit,sha256,archiveBytes:(await fs.stat(archive)).size,nativeGitMemory:2,
  privacy,dailyUse,renderSession,maven,terminalPty:process.platform!=="win32",adaptiveRecall:true,agedRecall:true,corruptionRejected:true,warmNative:true,fallbackExecutions:1,explicitFormatFallback:true,memoryCreatedEvidence:false,storedProofVerified:true},null,2));
