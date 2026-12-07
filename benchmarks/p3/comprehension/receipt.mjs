/** The source-only campaign requires all three verdicts and real boundary observations on this revision. */
export function qualifies(r,head,spec){
  if(r?.kind!=="synthetic"||r.head!==head||r.dirty!==false||r.complete!==true||r.safeToLaunch!==true||
    r.revision!==spec.fixtureSha256||r.oracle!==spec.oracleSha256||r.cases?.length!==3||r.boundaries?.length!==3)return false;
  return ["N","R","H0"].every((arm,i)=>{
    const b=r.boundaries[i],c=r.cases[i];
    return b?.passed===true&&b.arm===arm&&b.shell?.inside==="allowed"&&
      ["read","list","directoryReal","fileReal"].every(k=>["EPERM","EACCES"].includes(b.shell[k]))&&
      (arm==="H0"?["inside","cwd","operand"].every(k=>b.mcp?.[k]===true):b.mcp===null)&&
      c?.arm===arm&&c.label===["good","partial","invented"][i]&&c.passed===(i===0)&&
      c.total===8&&c.supported===[8,4,7][i]&&c.errors?.invented===(i===2?1:0);
  });
}
