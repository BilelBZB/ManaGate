import { randomBytes } from "node:crypto";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * Generates a short, agent-friendly identifier without ambiguous characters.
 * The generated ID is intentionally easier for a language model to repeat than a ULID/UUID.
 */
export function createShortId(length = 8): string {
  const bytes = randomBytes(length);
  let output = "";
  for (let i = 0; i < length; i += 1) {
    output += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return output;
}
