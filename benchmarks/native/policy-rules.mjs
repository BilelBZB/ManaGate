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
    pattern: (pattern.ignoreCase ? "(?i)" : "") + pattern.source.replaceAll("\\/", "/").replaceAll("\\b", "(?-u:\\b)"),
    replacement,
  }));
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
