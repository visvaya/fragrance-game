import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * Placeholder of the Turnstile widget's size. The widget is drawn over it, so it shows until
 * Cloudflare's frame has painted, without waiting for a readiness signal Turnstile does not give.
 * @param props - Component properties.
 * @param props.size - The widget's size: normal (300 x 65 px) unless the widget is compact.
 */
export function CaptchaLoader({
  size = "normal",
}: {
  readonly size?: "compact" | "normal";
}) {
  const t = useTranslations("Auth.register");
  return (
    <output
      className={cn(
        "mx-auto flex max-w-full animate-pulse items-center justify-center rounded bg-muted/20 text-xs text-muted-foreground motion-reduce:animate-none",
        // The Turnstile widget is a fixed 300 x 65 or 150 x 140 px frame, so this matches it in px.
        size === "compact" ? "h-[140px] w-[150px]" : "h-[65px] w-[300px]",
      )}
    >
      {t("captchaLoading")}
    </output>
  );
}
