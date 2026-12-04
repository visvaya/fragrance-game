"use client";

import { useState } from "react";

import { formatDistanceToNow } from "date-fns";
import { Loader2, Monitor, Smartphone, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BULLET_CHAR } from "@/lib/constants";
import { parseUserAgent, userAgentOf } from "@/lib/auth/user-agent";
import { useDeviceLabel } from "@/components/auth/use-device-label";
import { getDateLocale } from "@/lib/i18n/date-fns";

import type { Json } from "@/types/supabase";

/** The columns of a `user_sessions` row that the card shows. */
/**
 * One signed-in session as the card shows it.
 * @internal
 */
export type Session = {
  device_info: Json | null;
  id: string;
  ip_address: unknown;
  last_active_at: string | null;
};

type SessionCardProperties = {
  readonly isCurrent: boolean;
  readonly onRevoke: (id: string) => Promise<{ success: boolean }>;
  readonly session: Session;
};

/** Displays a single user session with device info, IP, and a revoke button. */
export function SessionCard({
  isCurrent,
  onRevoke,
  session,
}: SessionCardProperties) {
  const [loading, setLoading] = useState(false);
  const t = useTranslations("Sessions");
  const locale = useTranslations("Locale")("code");
  const deviceLabel = useDeviceLabel();

  const handleRevoke = async () => {
    setLoading(true);
    try {
      const result = await onRevoke(session.id);
      if (!result.success) toast.error(t("revokeError"));
    } catch {
      toast.error(t("revokeError"));
    } finally {
      setLoading(false);
    }
  };

  const getIcon = () => {
    const { deviceType } = parseUserAgent(userAgentOf(session.device_info));
    return deviceType === "desktop" ? (
      <Monitor className="size-5" />
    ) : (
      <Smartphone className="size-5" />
    );
  };

  return (
    <Card className="flex items-center justify-between p-4">
      <div className="flex items-center gap-4">
        <div className="rounded-full bg-muted p-2">{getIcon()}</div>
        <div>
          <p className="text-sm font-medium">
            {deviceLabel(session.device_info)}
          </p>
          <div className="flex flex-col text-xs text-muted-foreground sm:flex-row sm:gap-2">
            <span>{String(session.ip_address)}</span>
            <span className="hidden sm:inline">{BULLET_CHAR}</span>
            <span>
              {session.last_active_at
                ? t("lastActive", {
                    time: formatDistanceToNow(
                      new Date(session.last_active_at),
                      { addSuffix: true, locale: getDateLocale(locale) },
                    ),
                  })
                : null}
            </span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {isCurrent ? (
          <Badge variant="secondary">{t("currentDevice")}</Badge>
        ) : null}
        {!isCurrent && (
          <Button
            aria-label={t("revoke")}
            disabled={loading}
            onClick={handleRevoke}
            size="icon"
            variant="ghost"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4 text-muted-foreground hover:text-destructive" />
            )}
          </Button>
        )}
      </div>
    </Card>
  );
}
