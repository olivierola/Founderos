import Link from "next/link";
import type { ReactNode } from "react";
import { getT } from "@/core/i18n";
import { requireUser } from "@/core/session";
import { SignOut } from "./SignOut";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const s = await requireUser();
  const t = await getT();
  const isAdmin = (s.user as { role?: string | null }).role === "admin";
  const links: Array<[string, string]> = [
    ["/app", t("nav.dashboard")],
    ["/app/notes", t("nav.notes")],
    ["/app/settings/members", t("nav.members")],
    ["/app/settings/billing", t("nav.billing")],
    ["/app/settings/api-keys", t("nav.apiKeys")],
    ...(isAdmin ? [["/admin", t("nav.admin")] as [string, string]] : []),
  ];
  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 shrink-0 flex-col gap-1 border-r border-zinc-200 bg-white p-4">
        <div className="mb-4 px-2 text-sm font-semibold">{process.env.APP_NAME || "Cyber App"}</div>
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="rounded-md px-2 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100">{label}</Link>
        ))}
        <div className="mt-auto px-2"><SignOut label={t("auth.signOut")} /></div>
      </aside>
      <main className="flex-1 p-8">{children}</main>
    </div>
  );
}
