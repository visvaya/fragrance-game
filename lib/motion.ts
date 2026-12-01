/** Whether the system asks for less motion. */
export const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * How code scrolls: at once for players who ask for less motion. An explicit "smooth" would win
 * against the global style rule.
 */
export const scrollBehavior = (): ScrollBehavior =>
  prefersReducedMotion() ? "instant" : "smooth";
