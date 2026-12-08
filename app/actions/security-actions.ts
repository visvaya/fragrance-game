"use server";

import { z } from "zod";

import { getClientIp } from "@/lib/client-ip";
import { COMMON_PASSWORDS } from "@/lib/constants/common-passwords";
import { checkRateLimit } from "@/lib/redis";

/**
 * Comparable form of a password: lower case, letters and digits only. The forms require a symbol
 * and both letter cases, which almost no list entry has, so "Password1!" must match "Password1".
 */
const comparable = (password: string) =>
  password.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");

const COMMON_PASSWORDS_SET = new Set(
  COMMON_PASSWORDS.map((password) => comparable(password)),
);

const passwordInputSchema = z.string().min(1).max(128);

/**
 * Server Action to check if a password is too common.
 * Runs server-side to avoid sending the full blacklist to the client.
 * Limited per client IP, so the list cannot be enumerated through this action.
 * @param password - The password to validate.
 * @returns `{ isSafe: true }` if the password is acceptable, or `{ isSafe: false }` if it is too common.
 * @throws {Error} When the per-IP limit is exceeded; the forms show their generic error.
 */
export async function validatePasswordSafety(
  password: string,
): Promise<{ isSafe: boolean }> {
  await checkRateLimit("passwordCheck", await getClientIp());
  const parsed = passwordInputSchema.safeParse(password);
  if (!parsed.success) {
    return { isSafe: false };
  }

  const isSafe = !COMMON_PASSWORDS_SET.has(comparable(parsed.data));
  return { isSafe };
}
