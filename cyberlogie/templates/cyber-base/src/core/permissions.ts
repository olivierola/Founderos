// NOYAU VERROUILLÉ. Les rôles d'une organisation et ce qu'ils permettent.
// Une fonctionnalité ajoute ses actions dans src/features/permissions.ts.
import { featurePermissions } from "../features/permissions";

export type OrgRole = "owner" | "admin" | "member";

const core = {
  "org.update": ["owner", "admin"],
  "org.delete": ["owner"],
  "members.invite": ["owner", "admin"],
  "members.remove": ["owner", "admin"],
  "billing.manage": ["owner"],
  "apikeys.manage": ["owner", "admin"],
  "webhooks.manage": ["owner", "admin"],
  "audit.read": ["owner", "admin"],
} as const satisfies Record<string, readonly OrgRole[]>;

const all: Record<string, readonly OrgRole[]> = { ...core, ...featurePermissions };

export type Action = keyof typeof core | keyof typeof featurePermissions;

export function can(role: OrgRole | string | null | undefined, action: Action): boolean {
  return !!role && (all[action] ?? []).includes(role as OrgRole);
}
