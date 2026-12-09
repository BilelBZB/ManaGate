function r7Seed(): number { return 4; }
export enum R7Computed { r7Fixed = 1, r7Made = r7Seed(), r7After = r7Fixed + 2 }
export const r7Read = R7Computed.r7Made + R7Computed.r7Fixed + R7Computed["r7After"];
export function r7Typed(v: R7Computed) { return v; }
export type R7MadeType = R7Computed.r7Fixed;
export const enum R7ConstComputed { r7Const = 1 }
export const r7ConstRead = R7ConstComputed.r7Const;
