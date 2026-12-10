import assert from "node:assert/strict";

/** An independent wire reader for differential checks; the first LF terminates the JSON header. */
export function verifyEnvelope(text, expected) {
  const bytes = Buffer.from(text);
  const lf = bytes.indexOf(10);
  assert.ok(lf >= 0);
  const {format, lines, passages, constraints, sha256_16, ...rest} = JSON.parse(bytes.subarray(0, lf).toString());
  // v2: the header shows the first 16 hex characters of the revision; the full digest stays in
  // the selection (and in `skills sections`), never reconstructed from the prefix.
  assert.equal(format, "mana.skill.v2");
  assert.match(expected.sha256, /^[0-9a-f]{64}$/);
  assert.equal(sha256_16, expected.sha256.slice(0, 16));
  // An omitted fullCommand is `mana skills show <skill>`; abstention always carries it.
  if (rest.mode === "abstain") assert.equal(typeof rest.fullCommand, "string");
  const identity = {...rest, sha256: expected.sha256, fullCommand: rest.fullCommand ?? "mana skills show " + rest.skill};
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
