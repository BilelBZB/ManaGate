interface Entry {
  id: string;
  name: string;
  description: string;
  triggers: readonly string[];
  domain?: string;
}

function words(value: string): string[] {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function trigrams(value: string): Set<string> {
  const result = new Set<string>();
  for (let offset = 0; offset + 3 <= value.length; offset++) result.add(value.slice(offset, offset + 3));
  return result;
}

function close(left: Set<string>, right: Set<string>): boolean {
  if (left.size < 2 || right.size < 2) return false;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared * 2 / (left.size + right.size) >= 0.75;
}

/** Rank bounded, admitted metadata. Fuzzy matches never count as selection evidence. */
export function prepareSkillRanking(entries: readonly Entry[]) {
  const index = entries.map(entry => {
    const name = words(entry.name).join(" ");
    const anchors = new Set(words([entry.name, ...entry.triggers].join(" ")));
    const terms = new Set(words([entry.name, entry.description, ...entry.triggers, entry.domain ?? ""].join(" ")));
    return {entry, name, anchors, terms, variants: [...terms].filter(term => term.length >= 4).map(trigrams)};
  });
  return (query: string, limit: number) => {
    const wordsInQuery = words(query);
    const terms = [...new Set(wordsInQuery)];
    const fuzzy = new Map(terms.filter(term => term.length >= 4).map(term => [term, trigrams(term)]));
    const phrase = wordsInQuery.join(" ");
    if (!phrase) return [];
    return index.map(({entry, name, anchors, terms: available, variants}) => {
      const exact = phrase === name;
      const matchedTerms = terms.filter(term => available.has(term));
      const anchorTerms = matchedTerms.filter(term => anchors.has(term));
      const similar = terms.filter(term => !available.has(term) && fuzzy.has(term) &&
        variants.some(variant => close(fuzzy.get(term)!, variant)));
      const score = (exact ? 40 : 0) + matchedTerms.length * 3 + anchorTerms.length * 4 + similar.length;
      return {id: entry.id, exact, matchedTerms, anchorTerms, score};
    }).filter(hit => hit.score > 0)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, limit);
  };
}
