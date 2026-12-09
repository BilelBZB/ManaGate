/**
 * Write JSON object syntax inside the Markdown YAML front matter.
 * JSON is a YAML 1.2 subset. Escape characters that YAML may treat as
 * line separators or reject in its printable character set.
 */
export function markdownMetadata(metadata: object): string {
  return JSON.stringify(metadata, null, 2).replace(
    /[\u007f-\u009f\u2028\u2029\ufffe\uffff]/g,
    ch => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
