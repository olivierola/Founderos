import { NextResponse } from "next/server";
import { createPortal } from "@/core/billing";
import { requirePermission } from "@/core/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const ctx = await requirePermission("billing.manage");
  return NextResponse.redirect(await createPortal(ctx.orgId, ctx.user.email), 303);
}
