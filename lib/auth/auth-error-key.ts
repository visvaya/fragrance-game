/** Auth error codes with a message of their own in `Auth.errors` (codes of `@supabase/auth-js`). */
const KNOWN_CODES = [
  "captcha_failed",
  "email_address_invalid",
  "email_exists",
  "email_not_confirmed",
  "invalid_credentials",
  "otp_expired",
  "over_email_send_rate_limit",
  "over_request_rate_limit",
  "reauthentication_needed",
  "reauthentication_not_valid",
  "same_password",
  "session_expired",
  "signup_disabled",
  "user_already_exists",
  "user_banned",
  "weak_password",
] as const;

/** Key in the `Auth.errors` messages. */
export type AuthErrorKey = (typeof KNOWN_CODES)[number] | "unknown";

/**
 * Message key for an error code from the auth provider. The provider's own text is English and
 * technical, so players only see the translated message; an unknown or missing code gets the
 * general one.
 * @param code - `error.code` of the provider, or `error_code` of an error redirect.
 */
export function authErrorKey(code: string | null | undefined): AuthErrorKey {
  return KNOWN_CODES.find((known) => known === code) ?? "unknown";
}
