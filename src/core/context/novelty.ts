// Adapted for Mana Gate from Headroom (Copyright 2025 Headroom Contributors).
// See references/upstream/notices/headroom for the original license and notice.
/** Headroom adaptive_sizer.find_knee, adapted to a bounded sample of consecutive log lines. */
export function noveltyPreview(text: string, maxChars: number) {
  const sample = text.slice(0, maxChars),
    lines = sample.split("\n");
  if (lines.length < 4) return sample;
  const seen = new Set<string>();
  const curve = lines.map((line) => {
    const words = line.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
    for (let i = 1; i < words.length; i++)
      seen.add(words[i - 1] + " " + words[i]);
    return seen.size;
  });
  const min = curve[0]!,
    range = curve.at(-1)! - min;
  if (range === 0) return lines.slice(0, 2).join("\n");
  let best = 0,
    end = lines.length;
  for (let i = 1; i < curve.length - 1; i++) {
    const deviation = (curve[i]! - min) / range - i / (curve.length - 1);
    if (deviation > best) {
      best = deviation;
      end = i + 1;
    }
  }
  return best < 0.05 ? sample : lines.slice(0, Math.max(2, end)).join("\n");
}
