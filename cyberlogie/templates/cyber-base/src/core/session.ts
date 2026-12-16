// NOYAU VERROUILLÉ. Qui est connecté, dans quelle organisation, avec quel rôle.
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";
import { getDb } from "./db";
import { member } from "./db/auth-schema";
import { can, type Action, type OrgRole } from "./permissions";

export async function getSession() {
  return getAuth().api.getSession({ headers: await headers() });
}

/** La personne connectée, sinon la page de connexion. */
export async function requireUser() {
  const s = await getSession();
  if (!s) redirect("/sign-in");
  return s;
}

/** La personne, son organisation active et son rôle ; sans organisation, l'onboarding. */
export async function requireOrg() {
  const s = await requireUser();
  const orgId = s.session.activeOrganizationId;
  if (!orgId) redirect("/app/onboarding");
  const [m] = await getDb().select().from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, s.user.id))).limit(1);
  if (!m) redirect("/app/onboarding");
  return { ...s, orgId, role: m.role as OrgRole };
}

/** Comme requireOrg, et refuse si le rôle ne permet pas l'action. */
export async function requirePermission(action: Action) {
  const ctx = await requireOrg();
  if (!can(ctx.role, action)) throw new Error(`Action non permise : ${action}`);
  return ctx;
}

/** Un administrateur de la plateforme (rôle « admin » de Better Auth). */
export async function requirePlatformAdmin() {
  const s = await requireUser();
  if ((s.user as { role?: string | null }).role !== "admin") redirect("/app");
  return s;
}
