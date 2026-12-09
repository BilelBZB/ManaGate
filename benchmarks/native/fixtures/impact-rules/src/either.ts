export interface Common { r6unionValue: number }
export interface Left extends Common { left: number }
export interface Right extends Common { right: number }
export interface Other { r6unionValue: string }
export function choose(a: Left, b: Right, cond: boolean, u: Other) {
  const c = cond ? a : b;
  return c.r6unionValue + u.r6unionValue;
}
export function coalesce(a: Left | undefined, b: Right) {
  return (a ?? b).r6unionValue;
}
