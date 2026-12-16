"use server";
import { revalidatePath } from "next/cache";
import { createApiKey, revokeApiKey } from "@/core/api-keys";
import { audit } from "@/core/audit";
import { requirePermission } from "@/core/session";

export async function createKeyAction(_prev: { secret?: string } | null, form: FormData) {
  const ctx = await requirePermission("apikeys.manage");
  const { id, secret } = await createApiKey(ctx.orgId, String(form.get("name") || "Clé"), ctx.user.id);
  await audit({ organizationId: ctx.orgId, actorId: ctx.user.id, action: "apikey.create", target: id });
  revalidatePath("/app/settings/api-keys");
  return { secret };
}

export async function revokeKeyAction(form: FormData) {
  const ctx = await requirePermission("apikeys.manage");
  await revokeApiKey(ctx.orgId, String(form.get("id")));
  await audit({ organizationId: ctx.orgId, actorId: ctx.user.id, action: "apikey.revoke", target: String(form.get("id")) });
  revalidatePath("/app/settings/api-keys");
}
