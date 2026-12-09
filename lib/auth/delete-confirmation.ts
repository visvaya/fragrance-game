/** The words that confirm deleting an account, in either language. */
const CONFIRMATION_WORDS = new Set(["delete", "usuń"]);

/**
 * Whether the typed text is a confirmation word, ignoring case and surrounding spaces. A typed
 * `ń` can arrive as `n` plus a combining accent, so the text is composed first.
 * @param value - What the player typed.
 * @returns True for `delete` or `usuń`.
 */
export function isDeleteConfirmation(value: string): boolean {
  return CONFIRMATION_WORDS.has(
    value.trim().normalize("NFC").toLocaleLowerCase(),
  );
}
