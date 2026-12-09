/** Decode a completed Graph impact subprocess. Never turn execution failures into typing gaps. */
const oracleRefusals=new Set([
  "Error: No resolvable TypeScript symbol at this position",
  "Error: Select an indexed TypeScript source",
]);
const nativeRefusals=new Set([
  "Error: Select an indexed TypeScript source",
  "Error: No unambiguous lexical TypeScript binding at this position",
  "Error: Member has uses whose type the native analysis cannot resolve",
  "Error: Enum members named by bare identifiers are not followed",
  "Error: Binding is exported to a namespace import the native analysis does not follow",
  "Error: Binding is also a shorthand property the native analysis cannot type",
]);

/** Returns normalized result text, or null for a recognized semantic refusal. Unexpected
 * exits, malformed answers, crashes, timeouts and fallback to the wrong backend abort the
 * contract. Do not copy raw child diagnostics (which may contain source text) into errors.
 */
export function impactResult(engine,result){
  const fail=reason=>{throw Error(`Graph impact ${engine}: ${reason}`);};
  if(engine!=="native"&&engine!=="oracle")fail("unknown engine");
  if(result.error||result.signal||!Number.isInteger(result.status))fail("subprocess did not complete normally");
  if(typeof result.stdout!=="string"||typeof result.stderr!=="string")fail("missing captured output");
  const text=result.stdout.trim();
  if(result.status!==0){
    const lines=result.stderr.trim().split(/\r?\n/);
    // Native diagnostic mode can write preceding trace lines; the actual refusal is last.
    const message=engine==="native"?lines.at(-1):lines[0];
    const recognized=engine==="native"
      ?nativeRefusals.has(message)||message.startsWith("Error: Cannot parse TypeScript source for native impact: ")
      :oracleRefusals.has(message);
    if(result.status!==1||text!==""||!recognized)fail(`unexpected exit ${result.status}`);
    return null;
  }
  let value;
  try{value=JSON.parse(text);}catch{fail("invalid JSON answer");}
  const backend=engine==="native"?"oxc-lexical":"typescript-language-service";
  if(value?.backend!==backend||typeof value.scope!=="string")fail("wrong or missing backend");
  const integer=(n,min)=>Number.isSafeInteger(n)&&n>=min;
  if(!Array.isArray(value.references)||value.references.length>128||!integer(value.total,0)||
    !integer(value.omitted,0)||value.total!==value.references.length+value.omitted||
    !Array.isArray(value.tests)||!value.tests.every(f=>typeof f==="string")||
    !value.references.every(r=>typeof r?.file==="string"&&integer(r.line,1)&&integer(r.column,1)&&typeof r.write==="boolean"))
    fail("invalid reference result");
  // Preserve the existing byte-level comparison of all semantic fields and their ordering.
  return text.replace(/"backend":"[^"]*","scope":"[^"]*"/,"");
}
