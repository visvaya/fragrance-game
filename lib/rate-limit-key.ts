import { createHmac } from "node:crypto";

import { deriveServerKey } from "@/lib/server-key";

const HKDF_INFO = "eauxle/rate-limit-key/v1";

/**
 * Derives the rate-limit key from a server secret with HKDF-SHA256. The label keeps it apart
 * from every other key derived from the same secret.
 * @param secret - Server-only secret.
 * @returns 32-byte key used only for rate-limit keys.
 */
export function deriveRateLimitKey(secret: string): Buffer {
  return deriveServerKey(secret, HKDF_INFO);
}

/**
 * The name under which Redis counts one client's requests: an HMAC of its IP address or player
 * id. Limits work as before, while anyone reading the keys (a leaked Redis token) learns neither
 * the address nor the id, and cannot test guesses without the server secret.
 * @param key - Key from `deriveRateLimitKey`.
 * @param identifier - IP address or player id.
 * @returns Base64url HMAC-SHA256 of the identifier.
 */
export function rateLimitKey(key: Buffer, identifier: string): string {
  return createHmac("sha256", key).update(identifier).digest("base64url");
}
