export interface C { id: string; }
export const m: C = {
  id: "1",
  extra: "x",
};
export function f(c: C): string { return c.id; }
f({ id: "2", extra: "y" });
export const n: string = { other: 1 } as any;
export const k: () => void = { other2: 1 } as any;
export const arr: C[] = [{ id: "3", extra: "z" }];
