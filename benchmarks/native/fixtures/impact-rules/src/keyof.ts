export interface Keyed { keyedValue: number }
export interface Other { keyedValue: string }
export const first: Keyed = {keyedValue:1};
export const second: Keyed = {keyedValue:2};
export const table = {first,second};
export type Name = keyof typeof table;
export function read(name: Name, o: Other) { return table[name].keyedValue + o.keyedValue; }
export const mixed = {first, other:{otherValue:2}};
export type MixedName = keyof typeof mixed;
export function unknown(name: MixedName) { return mixed[name]; }
export interface MixedLeft { heteroValue: number }
export interface MixedRight { heteroValue: string }
const left: MixedLeft = {heteroValue:1};
const right: MixedRight = {heteroValue:"x"};
const hetero = {left,right};
type HeteroName = keyof typeof hetero;
export function heteroRead(name: HeteroName) { return hetero[name].heteroValue; }
