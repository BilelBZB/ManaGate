import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import { StreamingRedactor } from "../src/core/redaction/stream-redactor.js";

async function run(chunks: string[], overlap = 128): Promise<string> {
  const redactor = new StreamingRedactor(overlap);
  let output = "";
  redactor.on("data", (chunk) => { output += chunk.toString(); });
  Readable.from(chunks).pipe(redactor);
  await new Promise<void>((resolve, reject) => {
    redactor.once("end", resolve);
    redactor.once("error", reject);
  });
  return output;
}

test("redacts a GitHub token split over stream boundaries", async () => {
  const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456";
  const output = await run([`token=${token.slice(0, 12)}`, token.slice(12)]);
  assert.equal(output.includes(token), false);
  assert.equal(output.includes("[REDACTED]"), true);
});

test("never emits a long PEM private key even when it exceeds overlap", async () => {
  const body = "A".repeat(2_000);
  const key = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
  const output = await run([
    `before\n${key.slice(0, 90)}`,
    key.slice(90, 900),
    key.slice(900, 1_700),
    `${key.slice(1_700)}\nafter`,
  ]);
  assert.equal(output.includes(body.slice(0, 50)), false);
  assert.match(output, /before/);
  assert.match(output, /\[REDACTED PRIVATE KEY\]/);
  assert.match(output, /after/);
});

test("redacts a token that straddles the rolling emission boundary", async () => {
  const token = "ghp_" + "Z".repeat(36);
  const output = await run(["prefix\n" + token.slice(0,20), token.slice(20) + " ".repeat(110), "\ntail"]);
  assert.equal(output.includes(token),false);
  assert.match(output,/prefix\n\[REDACTED\]/);
  assert.match(output,/tail$/);
});

test("redacts credentials embedded in database URIs", async () => {
  const output = await run(["postgresql://alice:super-secret@example.test/db"]);
  assert.equal(output.includes("super-secret"), false);
  assert.match(output, /alice:\[REDACTED\]@/);
});

test("redacts labeled API keys and OpenAI/Anthropic-style sk tokens", async () => {
  const output = await run([
    "OPENAI_API_KEY=sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890\n",
    "token=sk-ant-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890\n",
  ]);
  assert.equal(output.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"), false);
  assert.match(output, /\[REDACTED\]/);
});
