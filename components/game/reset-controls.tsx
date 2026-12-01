"use client";

import dynamic from "next/dynamic";

import { publicEnv } from "@/lib/public-env";

// Debug controls: the server refuses the reset unless the flag is on, and players never load them.
const isResetEnabled = publicEnv.NEXT_PUBLIC_GAME_RESET_ENABLED === "true";

const LazyResetButton = dynamic(
  async () => import("./reset-button").then((module_) => module_.ResetButton),
  { ssr: false },
);
const LazyMobileResetItem = dynamic(
  async () =>
    import("./mobile-reset-item").then((module_) => module_.MobileResetItem),
  { ssr: false },
);

/**
 * Reset button of the header bar; nothing unless the reset is enabled.
 * @param props - Component properties.
 * @param props.tooltipDisabled - Whether the tooltip should be disabled.
 */
export function ResetButton({
  tooltipDisabled,
}: Readonly<{ tooltipDisabled: boolean }>) {
  return isResetEnabled ? (
    <LazyResetButton tooltipDisabled={tooltipDisabled} />
  ) : null;
}

/** Reset item of the header menu; nothing unless the reset is enabled. */
export function MobileResetItem() {
  return isResetEnabled ? <LazyMobileResetItem /> : null;
}
