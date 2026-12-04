import assert from "node:assert/strict";
import test from "node:test";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StreamingRedactor } from "../src/core/redaction/stream-redactor.js";
import { redactSensitiveText } from "../src/core/redaction/value.js";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/** Stream `text` through the redactor in chunks of `size` characters. */
async function stream(text: string, size = 7): Promise<string> {
  const parts: string[] = [];
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
  await pipeline(Readable.from(pieces), new StreamingRedactor(), new Writable({ write(c, _e, cb) { parts.push(c.toString()); cb(); } }));
  return parts.join("");
}
const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\nqWZ2c3VwZXJzZWNyZXRrZXltYXRlcmlhbA==\n";

test("a quoted BEGIN marker no longer erases the rest of the output", async () => {
  const log = "ERROR Invalid key: expected a PEM block starting with -----BEGIN PRIVATE KEY-----\n"
    + Array.from({ length: 50 }, (_, i) => `ERROR cause detail ${i}`).join("\n")
    + "\nBUILD FAILURE: Caused by: java.security.InvalidKeyException: bad key length\n";
  for (const size of [1, 7, 4096]) {
    const out = await stream(log, size);
    assert.equal(out, log, "chunk size " + size);
  }
  // The 52 ordinary lines of the audit fixture survive, none of them dropped.
  assert.equal(log.trimEnd().split("\n").length, 52);
});

test("real keys of every PEM flavour are redacted, across chunk boundaries", async () => {
  for (const kind of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED ", "DSA "]) {
    const key = `before\n-----BEGIN ${kind}PRIVATE KEY-----\n${body}-----END ${kind}PRIVATE KEY-----\nafter\n`;
    for (const size of [1, 5, 64, 100000]) {
      const out = await stream(key, size);
      assert.equal(out, "before\n[REDACTED PRIVATE KEY]\nafter\n", kind + " size " + size);
    }
  }
});

test("a BEGIN marker in mid-line opens the key and keeps its prefix", async () => {
  const out = await stream("ssl error: -----BEGIN PRIVATE KEY-----\n" + body + "-----END PRIVATE KEY-----\ndone\n");
  assert.equal(out, "ssl error: [REDACTED PRIVATE KEY]\ndone\n");
});

test("legacy encrypted headers, indented YAML keys and unterminated keys stay redacted", async () => {
  const legacy = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,AB12\n\n" + body + "-----END RSA PRIVATE KEY-----\nok\n";
  assert.equal(await stream(legacy), "[REDACTED PRIVATE KEY]\nok\n");
  const yaml = "tls:\n  key: |\n    -----BEGIN PRIVATE KEY-----\n    " + body.replace(/\n/g, "\n    ").trimEnd() + "\n    -----END PRIVATE KEY-----\nnext: 1\n";
  const out = await stream(yaml);
  assert.ok(!out.includes("MIIEvQIBADAN") && out.includes("next: 1"), out);
  assert.equal(await stream("-----BEGIN PRIVATE KEY-----\nabc"), "[REDACTED PRIVATE KEY]");
});

test("a single-line key of 780 000 characters is redacted without a partial leak", async () => {
  const giant = "p\n-----BEGIN PRIVATE KEY-----\n" + "q".repeat(780_000) + "\n-----END PRIVATE KEY-----\nz";
  for (const size of [65_536, 4096]) {
    const out = await stream(giant, size);
    assert.equal(out, "p\n[REDACTED PRIVATE KEY]\nz", "size " + size);
    assert.ok(!out.includes("qqqq"));
  }
});

test("a key interrupted by prose stops discarding at the first line that cannot belong to it", async () => {
  const out = await stream("-----BEGIN PRIVATE KEY-----\n" + body + "Caused by: java.io.EOFException\nend\n");
  assert.ok(!out.includes("MIIEvQIBADAN"));
  assert.ok(out.endsWith("\nCaused by: java.io.EOFException\nend\n"), JSON.stringify(out));
});

test("JSON members, Basic authorization, Slack and Google keys are redacted", () => {
  const cases: [string, string][] = [
    ['{"user":"app","password":"Sup3r\\"S3cret!"}', '{"user":"app","password":"[REDACTED]"}'],
    ['{"client_secret" : "abc def"}', '{"client_secret" : "[REDACTED]"}'],
    ["Authorization: Basic YXBwOlN1cDNyUzNjcmV0IQ==", "Authorization: Basic [REDACTED]"],
    ["SLACK=xoxb-123456789012-123456789012-AbCdEfGhIjKl", "SLACK=[REDACTED]"],
    ["key=AIzaSyA1234567890abcdefghijklmnopqrstuv", "key=[REDACTED]"],
    ["Basic usage of the tool", "Basic usage of the tool"],
    ["The PRIVATE KEY of the account is stored in a vault", "The PRIVATE KEY of the account is stored in a vault"],
    ["xoxb-short", "xoxb-short"],
  ];
  for (const [input, expected] of cases) assert.equal(redactSensitiveText(input), expected, input);
});

test("the new tokens are also redacted through the stream, split across chunks", async () => {
  const log = "line one\nAuthorization: Basic YXBwOlN1cDNyUzNjcmV0IQ==\nSLACK=xoxb-123456789012-123456789012-AbCdEfGhIjKl\nkey=AIzaSyA1234567890abcdefghijklmnopqrstuv\n{\"password\":\"zz top\"}\nlast\n";
  for (const size of [1, 3, 64]) {
    const out = await stream(log, size);
    assert.ok(!out.includes("YXBwOlN1"), "basic " + size + " " + out);
    assert.ok(!out.includes("AbCdEfGhIjKl"), "slack " + size);
    assert.ok(!out.includes("AIzaSyA1234567890"), "google " + size);
    assert.ok(out.startsWith("line one\n") && out.endsWith("\nlast\n"), out);
  }
});

test("the shared TypeScript/Rust fixture streams to its recorded expectation", async () => {
  // Resolved from the repository root: the compiled test does not sit next to the fixture.
  const dir = path.resolve("benchmarks/native/fixtures/redaction");
  const names = (await readdir(dir)).filter((f) => f.endsWith(".txt")).sort();
  assert.ok(names.length >= 6, "fixture directory is empty");
  for (const name of names) {
    const raw = await readFile(path.join(dir, name), "utf8");
    const expected = await readFile(path.join(dir, name.replace(/\.txt$/, ".expected")), "utf8");
    for (const size of [1, 7, 4096]) {
      assert.equal(await stream(raw, size), expected, name + " size " + size);
    }
  }
});

test("a quoted marker never absorbs the text up to a later key's END", () => {
  // The whole-value rule used to match lazily from the first BEGIN it saw to the next END, which
  // swallowed the diagnostic standing between a quoted marker and a real key further down.
  const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\nqWZ2c3VwZXJzZWNyZXRrZXltYXRlcmlhbA==";
  const log = "ERROR expected a block starting with -----BEGIN PRIVATE KEY-----\n"
    + "Caused by: java.security.InvalidKeyException: bad key length\n"
    + "-----BEGIN PRIVATE KEY-----\n" + body + "\n-----END PRIVATE KEY-----\n"
    + "BUILD FAILURE\n";
  const out = redactSensitiveText(log);
  assert.ok(out.includes("Caused by: java.security.InvalidKeyException"), "the diagnostic was absorbed: " + out);
  assert.ok(out.includes("ERROR expected a block starting with -----BEGIN PRIVATE KEY-----"), out);
  assert.ok(!out.includes("MIIEvQIBADAN"), "the real key leaked: " + out);
  assert.ok(out.endsWith("BUILD FAILURE\n"), out);
});

test("the whole-value rule masks an interrupted key, like the stream and like Rust", () => {
  for (const kind of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED ", "DSA "]) {
    const key = "note\n-----BEGIN " + kind + "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n";
    assert.equal(redactSensitiveText(key), "note\n[REDACTED PRIVATE KEY]", kind);
  }
  // A marker alone, with prose after it, is a mention and keeps its text.
  assert.equal(
    redactSensitiveText("-----BEGIN PRIVATE KEY-----\nsee the runbook for how to install it\n"),
    "-----BEGIN PRIVATE KEY-----\nsee the runbook for how to install it\n",
  );
});

test("the requires prefilter ignores case, as the rules themselves do", () => {
  // `Authorization: Basic` is matched case-insensitively, so the prefilter that decides whether to
  // run the rule at all must be case-insensitive too, or lowercase input escapes in TypeScript only.
  assert.equal(redactSensitiveText("authorization: basic YXBwOlN1cDNyUzNjcmV0IQ=="), "authorization: basic [REDACTED]");
  assert.equal(redactSensitiveText("AUTHORIZATION: BASIC YXBwOlN1cDNyUzNjcmV0IQ=="), "AUTHORIZATION: BASIC [REDACTED]");
  assert.equal(redactSensitiveText('{"PASSWORD":"Sup3rS3cret!"}'), '{"PASSWORD":"[REDACTED]"}');
});

test("a JSON member whose closing quote never arrives is masked to the end of the line", () => {
  assert.equal(redactSensitiveText('{"password":"Sup3rS3cret!'), '{"password":"[REDACTED]');
  assert.equal(
    redactSensitiveText('{"token":"abc\nnext line stays\n'),
    '{"token":"[REDACTED]\nnext line stays\n',
  );
  assert.equal(
    redactSensitiveText('  "client_secret" : "half'),
    '  "client_secret" : "[REDACTED]',
  );
});

test("a truncated JSON member is masked the same way through the stream", async () => {
  for (const size of [1, 5, 64]) {
    assert.equal(await stream('{"password":"Sup3rS3cret!', size), '{"password":"[REDACTED]', "size " + size);
    assert.equal(
      await stream('{"token":"abc\nnext line stays\n', size),
      '{"token":"[REDACTED]\nnext line stays\n',
      "size " + size,
    );
  }
});
