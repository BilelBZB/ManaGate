function outline(body: string) {
  const sections: { line: number }[] = [];
  const lines = body.split("\n");
  for (const l of lines) { if (l) continue; }
  return { lines, sections };
}
export interface Q { line: number; }
export function use(body: string, q: Q): number {
  const { sections } = outline(body);
  const r = sections.map((s) => ({ line: s.line }));
  void r;
  return q.line;
}
