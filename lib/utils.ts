import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merges class names (clsx) and resolves conflicting Tailwind utilities, the last one winning. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * No-op function – intentionally empty. Use where an event handler is required
 * for browser compatibility (e.g. iOS :active CSS state) but no action is needed.
 */
export const noop = (): undefined => undefined;

/** Lowercases and strips diacritics, also folding letters NFD leaves intact (ł, ø, æ, œ, ß), for accent-insensitive matching. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036F]/g, "")
    .replaceAll("ł", "l")
    .replaceAll("ø", "o")
    .replaceAll("æ", "ae")
    .replaceAll("œ", "oe")
    .replaceAll("ß", "ss");
}
