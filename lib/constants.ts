export const MAX_GUESSES = 6;
export const MASK_CHAR = "⎵";
export const GENERIC_PLACEHOLDER = "?";
export const BULLET_CHAR = "•";
export const MIDDLE_DOT_CHAR = "·";
/**
 * Longest wait for one server-side request to Supabase. The slowest query the app ran on
 * production took 3.6 s (pg_stat_statements, 2026-11-28); without a limit a stalled database
 * kept a search waiting about a minute.
 */
export const SUPABASE_REQUEST_TIMEOUT_MS = 10_000;
/** Most active sessions listed for one player; today a player has one or two. */
export const MAX_LISTED_SESSIONS = 50;
/** Longest age of the last sign-in for a sensitive action such as deleting the account. */
export const RECENT_SIGN_IN_MAX_AGE_MS = 10 * 60 * 1000;
/** Query parameter that marks the return from the sign-in that deleting an account needs. */
export const ACCOUNT_DELETION_QUERY_KEY = "account";
/** Value of {@link ACCOUNT_DELETION_QUERY_KEY} for that return. */
export const ACCOUNT_DELETION_QUERY_VALUE = "delete";
/**
 * Where Google sends a player back after that sign-in; the sessions dialog of the header
 * reopens the confirmation step when it finds the query on load.
 */
export const RESUME_ACCOUNT_DELETION_PATH = `/?${ACCOUNT_DELETION_QUERY_KEY}=${ACCOUNT_DELETION_QUERY_VALUE}`;
