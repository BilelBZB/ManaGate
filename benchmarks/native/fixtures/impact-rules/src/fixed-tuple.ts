export interface R6TupleLeft { r6TupleValue: number }
export interface R6TupleRight { r6TupleValue: string }
export function read(t: [R6TupleLeft, R6TupleRight], a: R6TupleLeft, b: R6TupleRight) {
  const [first, ...rest] = t;
  const [one, ...tail] = [a, b];
  const [unknown] = [...[a]];
  return first.r6TupleValue + rest[0].r6TupleValue + t[1].r6TupleValue + one.r6TupleValue + tail[0].r6TupleValue + unknown.r6TupleValue;
}
