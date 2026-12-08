export enum LoadingState {
  NOT_LOADED = 'NOT_LOADED',
  LOADED = 'LOADED',
}
export enum N { A, B = 2, C = -1 }
export enum Calc { X = 1, Y = X + 1 }
export class K { state = LoadingState.NOT_LOADED; s: LoadingState = LoadingState.LOADED; }
export function g(k: K, v: LoadingState): number {
  k.state = LoadingState.LOADED;
  if (v === LoadingState.NOT_LOADED) return N.A + N.B;
  return v.length + Calc.Y;
}
const LOADED = 3;
export const z = LOADED;
