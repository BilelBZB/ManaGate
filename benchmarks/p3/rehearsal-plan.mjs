/** Frozen dry cases expected by the provider qualification gate. */
export const cases = [
  ["N","freight","reference"], ["R","freight","reference"], ["H0","freight","no-adoption"],
  ["H1","downtime","partial"], ["H2","downtime","reference"]
];

export function qualifiesRehearsal(receipt, head) {
  return receipt?.format === "mana.p3.v1" && receipt.kind === "synthetic" &&
    receipt.head === head && receipt.dirty === false && receipt.complete === true &&
    Array.isArray(receipt.cells) && receipt.cells.length === cases.length &&
    cases.every(([arm,mission,mode],i)=>{
      const c=receipt.cells[i];
      return c?.arm === arm && c.mission === mission && c.mode === mode && c.cacheIntact === true &&
        c.result?.valid === true && c.result.functionalSuccess === (mode !== "partial") &&
        (arm !== "H0" || c.result.observed === false);
    });
}
