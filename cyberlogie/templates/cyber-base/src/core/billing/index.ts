// NOYAU VERROUILLÉ. La facturation par organisation, avec Stripe. Sans
// STRIPE_SECRET_KEY, tout le monde est en plan gratuit et les boutons de paiement
// l'expliquent.
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { getDb } from "../db";
import { subscription } from "../db/schema";
import { env } from "../env";
import { newId } from "../ids";
import { audit } from "../audit";
import { PLANS, planOfPrice, priceIdOf, type Plan, type PlanId } from "./plans";

export { PLANS, type Plan, type PlanId };

export function billingEnabled() {
  return !!env().STRIPE_SECRET_KEY;
}

let stripe: Stripe | null = null;
export function getStripe(): Stripe {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe n'est pas configuré (STRIPE_SECRET_KEY)");
  stripe ??= new Stripe(key);
  return stripe;
}

export async function getSubscription(organizationId: string) {
  const [s] = await getDb().select().from(subscription).where(eq(subscription.organizationId, organizationId)).limit(1);
  return s ?? null;
}

/** Le plan en vigueur : un abonnement actif, sinon gratuit. */
export async function currentPlan(organizationId: string): Promise<Plan> {
  const s = await getSubscription(organizationId);
  if (!s || !["active", "trialing", "past_due"].includes(s.status)) return PLANS.free;
  return PLANS[(s.plan as PlanId) in PLANS ? (s.plan as PlanId) : "free"];
}

async function customerFor(organizationId: string, email: string): Promise<string> {
  const s = await getSubscription(organizationId);
  if (s?.stripeCustomerId) return s.stripeCustomerId;
  const customer = await getStripe().customers.create({ email, metadata: { organizationId } });
  await getDb().insert(subscription).values({ id: newId("sub_"), organizationId, plan: "free", status: "active", stripeCustomerId: customer.id })
    .onConflictDoUpdate({ target: subscription.organizationId, set: { stripeCustomerId: customer.id, updatedAt: new Date() } });
  return customer.id;
}

export async function createCheckout(organizationId: string, email: string, plan: PlanId): Promise<string> {
  const price = priceIdOf(plan);
  if (!price) throw new Error(`Aucun prix Stripe pour le plan ${plan}`);
  const session = await getStripe().checkout.sessions.create({
    mode: "subscription",
    customer: await customerFor(organizationId, email),
    line_items: [{ price, quantity: 1 }],
    success_url: `${env().APP_URL}/app/settings/billing?ok=1`,
    cancel_url: `${env().APP_URL}/app/settings/billing`,
    metadata: { organizationId },
    subscription_data: { metadata: { organizationId } },
  });
  return session.url!;
}

export async function createPortal(organizationId: string, email: string): Promise<string> {
  const session = await getStripe().billingPortal.sessions.create({ customer: await customerFor(organizationId, email), return_url: `${env().APP_URL}/app/settings/billing` });
  return session.url;
}

/** Applique un abonnement Stripe à la ligne de l'organisation. */
export async function syncSubscription(sub: Stripe.Subscription) {
  const organizationId = sub.metadata?.organizationId;
  if (!organizationId) return;
  const item = sub.items.data[0];
  const plan = planOfPrice(item?.price?.id);
  const periodEnd = (item as unknown as { current_period_end?: number })?.current_period_end;
  const values = {
    plan: sub.status === "canceled" ? "free" : plan,
    status: sub.status,
    stripeCustomerId: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripeSubscriptionId: sub.id,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    updatedAt: new Date(),
  };
  await getDb().insert(subscription).values({ id: newId("sub_"), organizationId, ...values })
    .onConflictDoUpdate({ target: subscription.organizationId, set: values });
  await audit({ organizationId, action: "billing.subscription", target: sub.id, metadata: { status: sub.status, plan } });
}

/** Le webhook Stripe, signature vérifiée. */
export async function handleStripeEvent(rawBody: string, signature: string | null) {
  const secret = env().STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET manquant");
  const event = getStripe().webhooks.constructEvent(rawBody, signature ?? "", secret);
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(event.data.object as Stripe.Subscription);
      break;
    case "checkout.session.completed": {
      const s = event.data.object as Stripe.Checkout.Session;
      if (s.subscription) await syncSubscription(await getStripe().subscriptions.retrieve(String(s.subscription)));
      break;
    }
  }
  return event.type;
}
