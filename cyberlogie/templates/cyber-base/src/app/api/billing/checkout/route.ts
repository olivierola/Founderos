import { NextResponse } from "next/server";
import { createCheckout, type PlanId } from "@/core/billing";
import { requirePermission } from "@/core/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ctx = await requirePermission("billing.manage");
  const plan = String((await req.formData()).get("plan")) as PlanId;
  const url = await createCheckout(ctx.orgId, ctx.user.email, plan);
  return NextResponse.redirect(url, 303);
}
