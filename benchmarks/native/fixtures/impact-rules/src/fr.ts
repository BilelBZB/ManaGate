export function mk(name: string) { const count = 1; return { name, count }; }
export function use(): number { const { count } = mk("x"); const o = mk("y"); return count + o.count; }
export function plain(): number { const total = 2; const obj = { total }; return obj.total + total; }
