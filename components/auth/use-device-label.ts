import { useTranslations } from "next-intl";

import {
  isServerAgent,
  parseUserAgent,
  userAgentOf,
} from "@/lib/auth/user-agent";

import type { Json } from "@/types/supabase";

/**
 * Returns a function that turns a session's device info into the label of the sessions list:
 * "Unknown device" for sessions created by a server or script, otherwise "<browser> on <OS>".
 */
export function useDeviceLabel(): (deviceInfo: Json | null) => string {
  const t = useTranslations("Sessions");
  return (deviceInfo) => {
    const userAgent = userAgentOf(deviceInfo);
    if (isServerAgent(userAgent)) return t("unknownDevice");

    const { browser, os } = parseUserAgent(userAgent);
    if (!browser && !os) return `${userAgent.slice(0, 30)}...`;

    return t("browserOnOs", {
      browser: browser ?? t("unknownBrowser"),
      os: os ?? t("unknownOS"),
    });
  };
}
