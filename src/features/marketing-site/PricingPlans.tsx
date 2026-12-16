import { useEffect, useState } from "react";
import NumberFlow from "@number-flow/react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Btn } from "./vx/VxKit";
import { GlyphTile } from "./vx/VxSwarmKit";

import { fetchPlans, type BillingPlan } from "@/lib/billing";

/**
 * La grille tarifaire.
 *
 * Le contenu DOIT rester aligné sur `billing_plans` (migration 0194) — prix,
 * crédits inclus et limites y sont la source de vérité. Un prospect qui lit ici
 * autre chose que ce qu'il paiera à l'écran de facturation, c'est un litige.
 * Annuel = 10 mois payés (≈ -17 %).
 *
 * Les boutons passent par `/subscribe/:plan`, qui décide selon la session :
 * inscription pour un visiteur anonyme (avec l'offre mémorisée), paiement
 * Stripe pour un membre connecté.
 *
 * Les libellés ne promettent PAS d'essai gratuit : le produit n'en a pas
 * (aucun `trial_period_days` n'est envoyé à Stripe). Annoncer un essai puis
 * débiter à la souscription est le genre de promesse qui se règle en litige.
 *
 * ── La forme ────────────────────────────────────────────────────────────────
 * Les cartes de twingate.com/pricing (09/12/2026), voir PlanCard.
 */

type Plan = {
  name: string;
  /** La ligne sous le nom : ce que CE palier apporte de plus que le
   *  precedent. Elle portait « Includes the full collaborator runtime » sur
   *  les trois cartes — trois fois la meme phrase, sur deux lignes. */
  includes: string;
  description: string;
  /** null = sur devis. */
  price: number | null;
  yearlyPrice: number | null;
  href: string;
  buttonText: string;
  /** Le second bouton, en contour. */
  secondary?: { label: string; href: string };
  popular?: boolean;
  featuresLabel: string;
  features: string[];
};

const PLANS: Plan[] = [
  {
    name: "Individual",
    includes: "The full runtime",
    description: "One operator, their Cloud collaborators, one service.",
    price: 29,
    yearlyPrice: 290,
    href: "/subscribe/individual",
    buttonText: "Get started",
    featuresLabel: "Key features include",
    features: [
      "12,000 credits / month",
      "3 collaborators · 1 service",
      "2 GB knowledge storage",
      "Governance registry",
      "Runtime guardrails",
      "90-day audit retention",
    ],
  },
  {
    name: "Pro",
    includes: "Adds approvals and export",
    description: "A team running a supervised fleet of Cloud collaborators.",
    price: 99,
    yearlyPrice: 990,
    href: "/subscribe/pro",
    buttonText: "Get started",
    secondary: { label: "Book a demo", href: "/contact" },
    popular: true,
    featuresLabel: "Every Individual feature, plus",
    features: [
      "60,000 credits / month",
      "10 collaborators · 3 services · 5 seats",
      "Human-in-the-loop approvals",
      "Audit export · 1-year retention",
      "5 MCP tool servers",
      "Priority support",
    ],
  },
  {
    name: "Agencies",
    includes: "Adds white-label",
    description: "Several clients, several services, defensible governance.",
    price: 349,
    yearlyPrice: 3490,
    href: "/subscribe/agencies",
    buttonText: "Get started",
    secondary: { label: "Book a demo", href: "/contact" },
    featuresLabel: "Every Pro feature, plus",
    features: [
      "220,000 credits / month",
      "50 collaborators · 15 services · 20 seats",
      "White-label",
      "2-year audit retention",
      "10 concurrent collaborator runs",
    ],
  },
];

const ENTERPRISE: Plan = {
  name: "Enterprise",
  includes: "Runs on your own infrastructure",
  description: "Volume commitment, your own provider keys, a named engineer.",
  price: null,
  yearlyPrice: null,
  href: "/contact",
  buttonText: "Talk to sales",
  secondary: { label: "Book a demo", href: "/contact" },
  featuresLabel: "Features include",
  features: [
    "Negotiated credit volume",
    "Unlimited collaborators, services and seats",
    "Bring your own provider keys",
    "99.9% SLA · dedicated engineer",
    "3-year audit retention + export",
  ],
};

/** Les nombres de la grille viennent de `billing_plans` — la table qui FACTURE.
 *
 *  Ils étaient écrits en dur ici. Ils concordaient le jour où je les ai
 *  comparés, ce qui est exactement le problème : rien ne les tient ensemble, et
 *  le jour où un prix bouge en base, la page publique continue d'annoncer
 *  l'ancien. Un visiteur voit 29 €, sa carte est débitée d'autre chose.
 *
 *  La table est lisible sans compte (policy « Anyone reads active plans »), donc
 *  la page marketing peut l'interroger telle quelle. Si l'appel échoue — réseau,
 *  Supabase en rade — on retombe sur les valeurs écrites : une grille tarifaire
 *  légèrement datée vaut mieux qu'une page de prix vide.
 *
 *  Les puces qualitatives (« White-label », « Priority support ») restent
 *  éditoriales : ce sont des promesses commerciales, pas des quotas. */
function usePlanPricing() {
  const [byCode, setByCode] = useState<Record<string, BillingPlan>>({});
  useEffect(() => {
    let cancelled = false;
    void fetchPlans()
      .then((plans) => {
        if (cancelled) return;
        setByCode(Object.fromEntries(plans.map((p) => [p.code, p])));
      })
      .catch(() => { /* on garde les valeurs écrites */ });
    return () => { cancelled = true; };
  }, []);
  return byCode;
}

const fmtCredits = (n: number) => n.toLocaleString("en-US");

/** Remplace les nombres d'un palier par ceux de la base, quand elle répond. */
function reconcile(plan: Plan, row: BillingPlan | undefined): Plan {
  if (!row) return plan;
  const l = row.limits ?? {};
  const quantified: string[] = [
    `${fmtCredits(row.included_credits)} credits / month`,
    [
      l.agents != null && l.agents >= 0 ? `${l.agents} Cloud collaborators` : null,
      l.services != null && l.services >= 0 ? `${l.services} service${l.services > 1 ? "s" : ""}` : null,
      l.seats != null && l.seats >= 0 ? `${l.seats} seat${l.seats > 1 ? "s" : ""}` : null,
    ].filter(Boolean).join(" · "),
  ].filter((s) => s.length > 0);

  // Les deux premières puces d'un palier sont toujours les quotas ; le reste
  // est du discours et ne bouge pas.
  return {
    ...plan,
    price: row.is_quote ? null : Math.round(row.price_cents_eur / 100),
    yearlyPrice: row.is_quote || row.annual_price_cents_eur == null
      ? null
      : Math.round(row.annual_price_cents_eur / 100),
    features: [...quantified, ...plan.features.slice(quantified.length)],
  };
}

/** Reconciled plans, for any page that shows the grid. */
export function usePlans() {
  const byCode = usePlanPricing();
  return {
    plans: PLANS.map((p) => reconcile(p, byCode[p.name.toLowerCase()])),
    enterprise: reconcile(ENTERPRISE, byCode.enterprise),
  };
}

/* ── One plan card ──────────────────────────────────────────────────────────
   swarm-ai.framer.website/pricing (10/12/2026): a tile on top where a figure
   is drawn in strokes with a mono caption under it, the plan's name in a
   small label, the price large with its unit beside it, a line, a list run
   with short pink dashes, and the pill at the foot. The plan the reference
   wants read is the dark one. Our figure is how many collaborators the plan
   runs, read from the plan's own quota line. */
function collaboratorsOf(plan: Plan): string {
  const m = plan.features.join(" ").match(/(\d[\d,]*)\s+(?:Cloud\s+)?collaborators/i);
  return m ? m[1] : "∞";
}

function PlanCard({ plan, yearly }: { plan: Plan; yearly: boolean }) {
  const amount = yearly ? plan.yearlyPrice : plan.price;
  /* Annual is billed at ten months, so the struck figure is the twelve months
     it replaces: a real comparison, not a decorative strike. */
  const struck = yearly && plan.price !== null ? plan.price * 12 : null;
  const custom = amount === null;
  const dark = !!plan.popular;
  const figure = collaboratorsOf(plan);

  return (
    <div
      className={cn(
        "flex h-full flex-col rounded-[20px] p-3",
        dark ? "vx-dark bg-[color:var(--vx-page)] text-[color:var(--vx-text)]" : "border border-[color:var(--vx-line)] bg-[color:var(--vx-card)]",
      )}
    >
      <GlyphTile text={figure} dark={dark} className="aspect-[16/9]" caption={figure === "∞" ? "collaborators, no cap" : "collaborators in the plan"} />
      <div className="flex flex-1 flex-col px-3 pb-3 pt-5">
        <div className="flex items-center gap-2.5">
          <p className="vx-label text-[color:var(--vx-muted)]">{plan.name}</p>
          {dark && <span className="vx-label rounded-full bg-[color:var(--vx-inv)] px-2 py-0.5 text-[color:var(--vx-on-inv)]">Most popular</span>}
        </div>
        <div className="mt-3 flex min-h-[52px] items-baseline gap-2.5">
          {custom ? (
            <span className="text-[40px] leading-none tracking-[-0.035em]">Custom</span>
          ) : (
            <>
              <span className="text-[44px] leading-none tracking-[-0.035em] tabular-nums">
                €<NumberFlow value={amount ?? 0} />
              </span>
              <span className="vx-label text-[color:var(--vx-muted)]">
                {yearly ? "a year" : "a month"}
                {struck !== null && <span className="ml-1.5 tabular-nums line-through">€{struck}</span>}
              </span>
            </>
          )}
        </div>
        <p className="mt-3 min-h-[44px] text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">{plan.description}</p>

        <ul className="mt-5 flex flex-col border-t border-[color:var(--vx-line)]">
          {plan.features.map((f) => (
            <li key={f} className="flex items-start gap-3 border-b border-[color:var(--vx-line)] py-2.5 text-[13.5px] leading-[1.4]">
              <span className="mt-[9px] h-[1.5px] w-2.5 shrink-0 bg-[color:var(--vx-hot)]" aria-hidden />
              {f}
            </li>
          ))}
        </ul>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-7">
          <Btn to={plan.href} variant={dark ? "accent" : "white"}>
            {plan.buttonText}
          </Btn>
          {plan.secondary && (
            <Link to={plan.secondary.href} className="px-2 text-[14px] text-[color:var(--vx-muted)] transition-colors hover:text-[color:var(--vx-text)]">
              {plan.secondary.label}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/** The switch the reference sets beside its title: two words and a toggle. */
export function YearlySwitch({ yearly, onChange }: { yearly: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2.5 text-[15px]">
      <span className={yearly ? "text-[color:var(--vx-muted)]" : "text-[color:var(--vx-text)]"}>Monthly</span>
      <button
        type="button"
        role="switch"
        aria-checked={yearly}
        aria-label="Bill yearly"
        onClick={() => onChange(!yearly)}
        className={cn(
          "flex h-[22px] w-[38px] items-center rounded-full p-[3px] transition-colors",
          yearly ? "justify-end vx-fill-hot" : "bg-[color:var(--vx-fill-3)]",
        )}
      >
        <span className={cn("h-4 w-4 rounded-full", yearly ? "bg-[color:var(--vx-page)]" : "bg-[color:var(--vx-inv)]")} />
      </button>
      <span className={yearly ? "text-[color:var(--vx-hot-ink)]" : "text-[color:var(--vx-muted)]"}>Yearly, 2 months free</span>
    </div>
  );
}

/** The row of plan cards. The switch lives in the page's opening and is
    passed down; on its own the grid keeps its own state. */
export function PricingPlans({ yearly: controlled }: { yearly?: boolean } = {}) {
  const [own] = useState(false);
  const yearly = controlled ?? own;
  const { plans, enterprise } = usePlans();

  return (
    <div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {[...plans, enterprise].map((p) => (
          <PlanCard key={p.name} plan={p} yearly={yearly} />
        ))}
      </div>
      <p className="vx-label mt-6 max-w-[90ch] normal-case text-[color:var(--vx-quiet)]">
        Every plan includes the encrypted secrets vault, the governance registry and the audit log. No free trial: you
        are billed at subscription, you can cancel any time, and your data leaves with you.
      </p>
    </div>
  );
}
