function get() { return {spreadText: "a"}; }
interface Other { spreadText: number }
const value = { tag: true, ...get() };
const overwrite = {...get(), spreadText: "b"};
const before = {spreadText: "b", ...get()};
export const a = value.spreadText;
export const b = overwrite.spreadText;
export const c = before.spreadText;
export function other(x: Other) { return x.spreadText; }
