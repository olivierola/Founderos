// NOYAU VERROUILLÉ. Les plans et leurs limites. Les prix Stripe viennent de
// l'environnement (STRIPE_PRICE_PRO, STRIPE_PRICE_BUSINESS).
import { env } from "../env";

export type PlanId = "free" | "pro" | "business";

export interface Plan { id: PlanId; name: string; priceMonthly: number; limits: { members: number; apiKeys: number }; features: string[] }

export const PLANS: Record<PlanId, Plan> = {
  free: { id: "free", name: "Free", priceMonthly: 0, limits: { members: 3, apiKeys: 1 }, features: ["3 membres", "1 clé d'API"] },
  pro: { id: "pro", name: "Pro", priceMonthly: 29, limits: { members: 20, apiKeys: 10 }, features: ["20 membres", "10 clés d'API", "Webhooks"] },
  business: { id: "business", name: "Business", priceMonthly: 99, limits: { members: 200, apiKeys: 100 }, features: ["200 membres", "SSO", "Support prioritaire"] },
};

export function priceIdOf(plan: PlanId): string | null {
  const e = env();
  if (plan === "pro") return e.STRIPE_PRICE_PRO ?? null;
  if (plan === "business") return e.STRIPE_PRICE_BUSINESS ?? null;
  return null;
}

export function planOfPrice(priceId: string | null | undefined): PlanId {
  const e = env();
  if (priceId && priceId === e.STRIPE_PRICE_PRO) return "pro";
  if (priceId && priceId === e.STRIPE_PRICE_BUSINESS) return "business";
  return "free";
}
