import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";

import { getSessions, revokeSession } from "@/app/actions/auth-actions";
import { SessionCard } from "@/components/auth/session-card";
import { getRequestUser } from "@/lib/supabase/request-user";

/** Displays all active sessions for the authenticated user with option to revoke each. */
export default async function SessionsPage() {
  const { user } = await getRequestUser();
  const t = await getTranslations("Sessions");

  if (!user) {
    redirect("/auth/login");
  }

  const sessions = await getSessions();

  return (
    <div className="container mx-auto max-w-2xl py-8">
      <h1 className="mb-6 text-2xl font-bold">{t("title")}</h1>
      <p className="mb-6 text-muted-foreground">{t("description")}</p>

      <div className="space-y-4">
        {sessions.map((session) => (
          <SessionCard
            isCurrent={session.is_current}
            key={session.id}
            onRevoke={revokeSession}
            session={session}
          />
        ))}

        {sessions.length === 0 && (
          <p className="text-muted-foreground">{t("noSessions")}</p>
        )}
      </div>
    </div>
  );
}
