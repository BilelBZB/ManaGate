/**
 * The single decision about what a PEM private key looks like, for every TypeScript caller.
 *
 * `native/src/stream.rs` holds the Rust half, line for line; the two are compared on the shared
 * fixture by `benchmarks/native/parity.mjs`. No other source file may name the marker, which
 * `tests/redaction-sources.test.ts` enforces: a second, narrower copy is how a DSA or ENCRYPTED
 * key without an END marker used to reach a Bridge mission unredacted.
 */

/** BEGIN marker ending its line (plain, RSA, EC, OPENSSH, DSA, ENCRYPTED, PGP … PRIVATE KEY [BLOCK]). */
export const PRIVATE_KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[ \t]*\r?$/gm;
/** END marker, anywhere on its line. */
export const PRIVATE_KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** A PEM body line: base64 only, of any length (the parity contract includes a 780 000-character line). */
export const PEM_BODY = /^[A-Za-z0-9+/=]*$/;
/** Headers that legacy encrypted PEM files place before the body. */
export const PEM_HEADER = /^(?:Proc-Type|DEK-Info|Comment|Version):/;
/** An END marker is at most this long; a shorter unfinished line may still become one. */
export const PEM_END_MAX = 128;
/** What replaces a key, whichever path masked it. */
export const PRIVATE_KEY_MASK = "[REDACTED PRIVATE KEY]";

/**
 * Decide whether the BEGIN marker ending at `end` opens a real key, by looking at the next line.
 *
 * Returns `true` for a key, `false` for a mention in prose, `undefined` when more input is needed.
 * A marker quoted in a diagnostic (`expected a PEM block starting with -----BEGIN PRIVATE KEY-----`)
 * is followed by ordinary text, so nothing after it is discarded.
 */
export function opensPrivateKey(buffer: string, end: number, flush: boolean): boolean | undefined {
  const rest = buffer.slice(end).replace(/^\r?\n/, "");
  const nl = rest.indexOf("\n");
  if (nl < 0 && !flush) {
    // A long unfinished next line decides alone: 64 base64 characters is a standard PEM line.
    const partial = rest.trim();
    if (partial.length >= 64 && PEM_BODY.test(partial)) return true;
    return rest.length > PEM_END_MAX && !PEM_BODY.test(partial) ? false : undefined;
  }
  const line = (nl < 0 ? rest : rest.slice(0, nl)).trim();
  if (nl < 0 && flush) return PEM_BODY.test(line);
  return (line.length >= 16 && PEM_BODY.test(line)) || PEM_HEADER.test(line) || PRIVATE_KEY_END.test(line);
}

/**
 * Mask every private key in a complete text, leaving everything else exactly as it was.
 *
 * Same rule as the streaming state machine, and as `stream::redact_private_keys` in Rust: a marker
 * only opens a key when the line after it could belong to one, the body is discarded until the END
 * marker or the first line that could not, and the text after a key is kept. A regular expression
 * cannot do this — matching lazily from a marker to the next END swallows whatever stands between
 * a quoted marker and a real key further down, which is how a `Caused by:` line used to disappear.
 */
export function redactPrivateKeys(text: string): string {
  if (!text.includes("-----BEGIN")) return text;
  let out = "";
  let rest = text;
  scan: while (true) {
    PRIVATE_KEY_BEGIN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PRIVATE_KEY_BEGIN.exec(rest))) {
      if (opensPrivateKey(rest, match.index + match[0].length, true) !== true) continue;
      out += rest.slice(0, match.index) + PRIVATE_KEY_MASK;
      let body = rest.slice(match.index + match[0].length);
      while (true) {
        const nl = body.indexOf("\n");
        const raw = nl < 0 ? body : body.slice(0, nl);
        const end = PRIVATE_KEY_END.exec(raw);
        if (end) {
          rest = body.slice(end.index + end[0].length);
          continue scan;
        }
        const line = raw.trim();
        if (nl >= 0 && (PEM_BODY.test(line) || PEM_HEADER.test(line))) {
          body = body.slice(nl + 1);
          continue;
        }
        // A line that cannot belong to a key ends the key, and is read in place after a break.
        if (nl < 0 && PEM_BODY.test(line)) return out;
        out += "\n";
        rest = body;
        continue scan;
      }
    }
    return out + rest;
  }
}
