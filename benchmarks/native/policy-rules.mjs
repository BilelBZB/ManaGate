import {createHash} from "node:crypto";

/**
 * Translate `credentialRules` into the redaction rules the native engine compiles in.
 *
 * The only source of redaction rules is `src/core/redaction/value.ts`; this is the one place that
 * rewrites a JavaScript literal into a pattern the Rust `regex` crate accepts. `i` becomes an
 * inline `(?i)`, an escaped forward slash loses its escape, and `\b` is narrowed to its ASCII form
 * so a word boundary means the same thing on both sides.
 */
export function redactionRules(credentialRules) {
  return credentialRules.map(({pattern, replacement}) => ({
    pattern: (pattern.ignoreCase ? "(?i)" : "") + translateEscapes(pattern.source),
    replacement,
  }));
}

/** ECMAScript `\s` (WhiteSpace and LineTerminator), as the body of a Rust character class. */
const JS_SPACE = "\\t\\n\\x0B\\x0C\\r \\x{a0}\\x{1680}\\x{2000}-\\x{200a}\\x{2028}\\x{2029}\\x{202f}\\x{205f}\\x{3000}\\x{feff}";

/**
 * Rewrite the class escapes whose meaning differs between JavaScript (no `u` flag) and the Rust
 * `regex` crate: `\s`/`\S` (Rust omits U+FEFF and adds U+0085), `\d`/`\w` (Rust is Unicode-wide),
 * `\b` (ASCII in JavaScript), and an escaped `/`. Escapes are read token by token, so `\\s` (a
 * literal backslash then `s`) is left alone; inside a class the negated forms become nested classes.
 */
export function translateEscapes(source) {
  const sets = {s: JS_SPACE, d: "0-9", w: "0-9A-Za-z_"};
  let out = "", inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\" && i + 1 < source.length) {
      const e = source[++i], lower = e.toLowerCase();
      if (lower in sets) {
        const body = sets[lower], negated = e !== lower;
        out += inClass ? (negated ? "[^" + body + "]" : body) : (negated ? "[^" + body + "]" : "[" + body + "]");
      } else if (e === "b" && !inClass) out += "(?-u:\\b)";
      else if (e === "/") out += "/";
      else out += "\\" + e;
      continue;
    }
    if (c === "[" && !inClass) inClass = true;
    else if (c === "]" && inClass) inClass = false;
    out += c;
  }
  return out;
}

/**
 * Digest of a rule list, in order, pattern and replacement.
 *
 * `filters::policy_digest` computes the same thing over the policy the binary was built with, so
 * comparing the two catches a native binary whose compiled-in policy no longer matches `value.ts`:
 * a rule added, reordered or reworded on the TypeScript side without a rebuild.
 */
export function redactionDigest(rules) {
  const hash = createHash("sha256");
  for (const {pattern, replacement} of rules) hash.update(pattern).update("\0").update(replacement).update("\0");
  return hash.digest("hex");
}
