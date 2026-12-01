"use client";

import { format } from "date-fns";
import {
  User as UserIcon,
  Mail,
  Shield,
  Trophy,
  Activity,
  Calendar,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { getDateLocale } from "@/lib/i18n/date-fns";

import type { User } from "@supabase/supabase-js";

type ProfileModalProperties = {
  onClose: () => void;
  open: boolean;
  user: User | null;
};

/** Returns a user_metadata value only when it is a string; the provider may send anything. */
function metadataString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Modal displaying the user's profile and statistics.
 * @param props - Component properties.
 * @param props.onClose - Modal close handler.
 * @param props.open - Whether the modal is open.
 * @param props.user - The current user data.
 */
export function ProfileModal({
  onClose,
  open,
  user,
}: Readonly<ProfileModalProperties>) {
  const t = useTranslations("Profile");
  const locale = useTranslations("Locale")("code");

  if (!user) return null;

  // Placeholder stats - in real app, fetch from DB
  const stats = [
    { icon: Activity, label: t("gamesPlayed"), value: "12" },
    { icon: Trophy, label: t("totalWins"), value: "8" },
    { icon: UserIcon, label: t("activeStreak"), value: "3" },
  ];

  const joinDate = user.created_at
    ? format(new Date(user.created_at), "PPP", {
        locale: getDateLocale(locale),
      })
    : "-";

  const initials = user.email ? user.email.slice(0, 2).toUpperCase() : "U";

  return (
    <Dialog onOpenChange={onClose} open={open}>
      {/* eslint-disable-next-line eauxle/restricted-syntax -- shadcn/ui standard dialog width: 425px is a design system convention */}
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-4">
          <Avatar className="size-24">
            <AvatarImage
              src={metadataString(user.user_metadata["avatar_url"])}
            />
            <AvatarFallback className="text-2xl">{initials}</AvatarFallback>
          </Avatar>

          <div className="space-y-1 text-center">
            <h2 className="font-[family-name:var(--font-playfair)] text-xl font-bold">
              {metadataString(user.user_metadata["full_name"]) ||
                user.email?.split("@")[0] ||
                t("anonymous")}
            </h2>
            <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Mail className="size-3" />
              <span>{user.email}</span>
            </div>
            <div className="mt-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Calendar className="size-3" />
              <span>
                {t("joined")}: {joinDate}
              </span>
            </div>
          </div>

          <div className="mt-2 flex gap-2">
            <Badge className="gap-1" variant="outline">
              <Shield className="size-3" />
              {user.app_metadata.provider === "email" ? "Email" : "OAuth"}
            </Badge>
          </div>
        </div>

        <Separator />

        <div className="grid grid-cols-3 gap-4 py-4">
          {stats.map((stat) => (
            <div
              className="flex flex-col items-center justify-center rounded-lg bg-muted/30 p-2 text-center"
              key={stat.label}
            >
              <stat.icon className="mb-1 size-5 text-primary" />
              <div className="text-lg font-bold">{stat.value}</div>
              <div className="text-xs text-muted-foreground">{stat.label}</div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
