declare function r6Check(value: unknown, check: (e: never) => boolean): void;
interface R6CbBase { r6CbShared: number }
export const r6CbOut = { r6CbAlone: 0, r6CbGlobal: "", r6CbShared: 1, r6CbFn: 0 };
r6Check(1, (e: { r6CbAlone?: string }) => !e.r6CbAlone);
r6Check(2, (e: Error & { r6CbGlobal?: string }) => !e.r6CbGlobal && !!e.message);
r6Check(3, (e: R6CbBase & { r6CbShared: number }) => e.r6CbShared > 0);
r6Check(4, function (e: { r6CbFn?: number }) { return e.r6CbFn === 1; });
// Negative: the parameter flows whole, or the callback has a name.
r6Check(5, (e: { r6CbEscape?: number }) => r6CbKeep(e));
function r6CbKeep(v: unknown) { return !!v; }
const r6CbNamed = (e: { r6CbNamedOut?: number }) => !!e.r6CbNamedOut;
r6Check(6, r6CbNamed);
export const r6CbLiteral = r6CbNamed({ r6CbNamedOut: 1 });
export const r6CbOthers = { r6CbEscape: 1 };
