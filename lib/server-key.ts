import { hkdfSync } from "node:crypto";

const KEY_LENGTH_BYTES = 32;

/**
 * Derives a 32-byte key from a server secret with HKDF-SHA256. Each use passes its own label,
 * so keys derived from one secret stay independent of each other.
 * @param secret - Server-only secret.
 * @param label - HKDF info naming the key's single purpose and version.
 * @returns 32-byte key.
 */
export function deriveServerKey(secret: string, label: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "", label, KEY_LENGTH_BYTES));
}
