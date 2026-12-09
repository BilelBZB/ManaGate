/** Compare decoded JSON values after substituting only this side's synthetic home.
 * Windows paths are escaped when JSON is serialized. A text substitution afterwards
 * does not recognize the original path, so otherwise identical captures differ.
 * Do not canonicalize arbitrary paths, separators, other fixture roots, or field names.
 */
export function normalizeFixtureHome(value, home) {
  if (typeof value === "string") return value.split(home).join("<home>");
  if (Array.isArray(value)) return value.map(entry=>normalizeFixtureHome(entry,home));
  if (value!==null && typeof value==="object") {
    return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,normalizeFixtureHome(entry,home)]));
  }
  return value;
}
