import assert from "node:assert/strict";

/** An independent wire reader for differential checks; the first LF terminates the JSON header. */
export function verifyEnvelope(text, expected) {
  const bytes = Buffer.from(text);
  const lf = bytes.indexOf(10);
  assert.ok(lf >= 0);
  const {format, lines, passages, constraints, ...identity} = JSON.parse(bytes.subarray(0, lf).toString());
  assert.equal(format, "mana.skill.v1");
  let offset = lf + 1;
  function read({lines: [start, end], bytes: length}) {
    assert.ok(Number.isSafeInteger(length) && length >= 0 && offset + length <= bytes.length);
    const text = bytes.subarray(offset, offset + length).toString("utf8");
    offset += length;
    return {start, end, text};
  }
  let result = identity;
  if (identity.mode === "full") {
    result = {...identity, start: lines[0], end: lines[1], text: bytes.subarray(offset).toString()};
    offset = bytes.length;
  }
  if (identity.mode === "sections") {
    result = {...identity, passages: passages.map(p => {
      const headings = p.headings.map(([line, title]) => ({line, title}));
      return {...read(p), title: headings.at(-1).title, headings};
    }), constraints: constraints.map(read)};
  }
  assert.equal(offset, bytes.length);
  assert.deepEqual(result, expected);
}
