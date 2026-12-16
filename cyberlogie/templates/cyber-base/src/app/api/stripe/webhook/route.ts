import { handleStripeEvent } from "@/core/billing";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const type = await handleStripeEvent(await req.text(), req.headers.get("stripe-signature"));
    return Response.json({ received: true, type });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
