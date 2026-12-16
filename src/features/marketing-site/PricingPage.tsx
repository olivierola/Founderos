import { useMemo, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react";
import { SwarmField } from "@/components/swarm/SwarmField";
import { cn } from "@/lib/utils";
import { Btn, Container } from "./vx/VxKit";
import { VxFaq } from "./vx/VxSections";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { Label, SplitHead } from "./vx/VxSwarmKit";
import { PricingPlans, YearlySwitch, usePlans } from "./PricingPlans";

/* ═══ Pricing ════════════════════════════════════════════════════════════════
   swarm-ai.framer.website/pricing, section for section (10/12/2026):

     the title across from a grey line → a dark panel "How much … do you
     need?": a large figure over a slider, the price and a mono line under it,
     the strokes thickening as the slider moves → the plan cards, each headed
     by a figure drawn in strokes, the popular one dark → "Every plan, side
     by side." as a ruled table → "Before you ask." Then ours: the add-ons.

   Every figure in the table restates billing_plans (migration 0194); the
   cards read the table itself (PricingPlans.usePlans). */

type Row = { feature: string; individual: string; pro: string; agencies: string; ent: string };

const COMPARE_GROUPS: { label: string; lead: string; rows: Row[] }[] = [
  {
    label: "Usage",
    lead: "What each plan includes every month. Credits measure what Cloud collaborators actually do.",
    rows: [
      { feature: "Credits / month", individual: "12,000", pro: "60,000", agencies: "220,000", ent: "Negotiated" },
      { feature: "Cloud collaborators", individual: "3", pro: "10", agencies: "50", ent: "Unlimited" },
      { feature: "Services", individual: "1", pro: "3", agencies: "15", ent: "Unlimited" },
      { feature: "Seats", individual: "1", pro: "5", agencies: "20", ent: "Unlimited" },
      { feature: "Knowledge storage", individual: "2 GB", pro: "20 GB", agencies: "200 GB", ent: "Unlimited" },
      { feature: "Projects", individual: "2", pro: "10", agencies: "50", ent: "Unlimited" },
      { feature: "Concurrent collaborator runs", individual: "1", pro: "3", agencies: "10", ent: "50" },
    ],
  },
  {
    label: "Platform",
    lead: "The runtime is the same on every plan. What changes is how far governance and tooling reach.",
    rows: [
      { feature: "Encrypted secrets vault", individual: "✓", pro: "✓", agencies: "✓", ent: "✓" },
      { feature: "Governance registry", individual: "✓", pro: "✓", agencies: "✓", ent: "✓" },
      { feature: "Runtime guardrails", individual: "✓", pro: "✓", agencies: "✓", ent: "✓" },
      { feature: "Human-in-the-loop approvals", individual: "—", pro: "✓", agencies: "✓", ent: "✓" },
      { feature: "MCP tool servers", individual: "1", pro: "5", agencies: "25", ent: "Unlimited" },
      { feature: "White-label", individual: "—", pro: "—", agencies: "✓", ent: "✓" },
      { feature: "Audit log retention", individual: "90 days", pro: "1 year", agencies: "2 years", ent: "3 years + export" },
    ],
  },
  {
    label: "Security & support",
    lead: "Who answers, how fast, and whose keys run the models.",
    rows: [
      { feature: "Bring your own provider keys", individual: "—", pro: "—", agencies: "—", ent: "✓" },
      { feature: "SLA", individual: "99%", pro: "99%", agencies: "99.5%", ent: "99.9%" },
      { feature: "Support", individual: "Email", pro: "Priority", agencies: "Priority", ent: "Dedicated CSM" },
    ],
  },
];

/* ── Add-ons ────────────────────────────────────────────────────────────────
   Bought on top of a plan rather than instead of one, so they sit in their own
   block below the table and never inside the plan columns. */
const ADDONS = [
  {
    name: "Voice",
    tag: "Includes call recording",
    body: "Cloud collaborators that answer and place calls, with transcription and the same approval gates as everything else. Twilio and Deepgram, wired for you.",
    price: "€89",
    unit: "/ month",
  },
  {
    name: "Sandbox runners",
    tag: "Per service",
    body: "Dedicated compute for cloud engineers that write code, run tests and drive a browser. Isolated per service, scaled to the fleet you actually run.",
    price: "€149",
    unit: "/ month",
  },
  {
    name: "Managed run",
    tag: "Monthly retainer",
    body: "Our architect, functional consultant and developer on a monthly retainer, keeping the platform current as your systems and your models move.",
    price: "From €2,400",
    unit: "/ month",
  },
];

const PRICING_FAQ = [
  { q: "What is a credit?", a: "One unit of super intelligence work. Credits cover what your Cloud collaborators actually spend at the model providers: language models, vectorisation, transcription. A conversational reply costs about 20 credits, a full mission 300 to 800, indexing a 100-page document about 5." },
  { q: "What happens when I run out?", a: "Cloud collaborators stop cleanly and keep whatever they already produced, so nothing is lost mid-run. You can buy a credit pack (it never expires) or move up a plan; either restores service immediately." },
  { q: "Can I change plans later?", a: "Yes, anytime. Upgrading is instant and restarts your billing period with the new allowance; downgrading applies at the end of the current period." },
  { q: "How does annual billing work?", a: "Annual plans are billed once a year for the price of ten months, about 17% off versus monthly." },
  { q: "What counts as a 'service'?", a: "One collaborator-centred workspace: its own Cloud collaborators, rooms, schedules and knowledge base. Agencies typically run one service per client." },
  { q: "What payment methods?", a: "Card via Stripe. Wire transfer + PO available on Enterprise." },
];

const PLAN_COLS = [
  { key: "individual", label: "Individual" },
  { key: "pro", label: "Pro" },
  { key: "agencies", label: "Agencies" },
  { key: "ent", label: "Enterprise" },
] as const;

/** A cell of the table: a tick, a dash, or the figure itself. The reference
    sets the values of the paid tiers in yellow and the last column in white. */
function Cell({ value, last }: { value: string; last: boolean }) {
  if (value === "✓") return <Check aria-label="Included" weight="bold" className={cn("h-4 w-4", last ? "text-[color:var(--vx-text)]" : "text-[color:var(--vx-hot-ink)]")} />;
  if (value === "—") return <span aria-label="Not included" className="block h-px w-3 bg-[color:var(--vx-fill-3)]" />;
  return <span className={cn("text-[15px] tabular-nums", "text-[color:var(--vx-text)]")}>{value}</span>;
}

function CompareTable({ yearly, onYearly }: { yearly: boolean; onYearly: (v: boolean) => void }) {
  const { plans, enterprise } = usePlans();
  const all = [...plans, enterprise];
  const priceOf = (i: number) => {
    const p = all[i];
    const v = yearly ? p?.yearlyPrice : p?.price;
    return v == null ? "Custom" : `€${v} / ${yearly ? "yr" : "mo"}`;
  };
  const grid = "grid grid-cols-[1.6fr_repeat(4,1fr)] gap-4";
  return (
    <section id="compare" className="scroll-mt-24 py-24 md:py-32">
      <Container>
        <SplitHead label="Compare" title="Every plan, side by side." className="mb-12" />
        <div className="overflow-x-auto [scrollbar-width:none]">
          <div className="min-w-[820px] border-t border-[color:var(--vx-line)]">
            <div className={cn(grid, "items-start border-b border-[color:var(--vx-line)] py-8")}>
              <div>
                <p className="text-[22px] tracking-[-0.02em] text-[color:var(--vx-text)]">Every plan</p>
                <div className="mt-3">
                  <YearlySwitch yearly={yearly} onChange={onYearly} />
                </div>
              </div>
              {PLAN_COLS.map((c, i) => (
                <div key={c.key}>
                  <p className="text-[22px] tracking-[-0.02em] text-[color:var(--vx-text)]">{c.label}</p>
                  <p className="mt-1 text-[15px] font-light text-[color:var(--vx-muted)]">{priceOf(i)}</p>
                </div>
              ))}
            </div>
            {COMPARE_GROUPS.map((g) => (
              <div key={g.label} className="pt-9">
                <p className="text-[15px] font-medium text-[color:var(--vx-text)]">{g.label}</p>
                <ul className="mt-3">
                  {g.rows.map((r) => (
                    <li key={r.feature} className={cn(grid, "items-center py-2.5")}>
                      <span className="text-[15px] font-light text-[color:var(--vx-muted)]">{r.feature}</span>
                      {PLAN_COLS.map((c, i) => (
                        <span key={c.key} className="flex items-center">
                          <Cell value={r[c.key]} last={i === PLAN_COLS.length - 1} />
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <p className="vx-label mt-10 max-w-[100ch] normal-case text-[color:var(--vx-quiet)]">
          Annual plans are billed at ten months. An alert fires at 80% of the included volume, before you hit the wall.
          Overage never switches itself on: you allow it, and you cap it.
        </p>
      </Container>
    </section>
  );
}

/* ── How much will you hand over? ────────────────────────────────────────── */

const MIN = 5000;
const MAX = 400000;
/** Credits a full mission spends, the middle of the FAQ's 300 to 800. */
const PER_MISSION = 500;

const creditsAt = (t: number) => Math.round((MIN * Math.pow(MAX / MIN, t)) / 1000) * 1000;
const fmt = (n: number) => n.toLocaleString("en-US");

function Sizer() {
  const { plans } = usePlans();
  const [t, setT] = useState(0.55);
  const credits = creditsAt(t);
  const tiers = useMemo(
    () =>
      plans.map((p) => ({
        plan: p,
        included: parseInt((p.features[0] ?? "").replace(/[^\d]/g, ""), 10) || 0,
      })),
    [plans],
  );
  const fit = tiers.find((x) => x.included >= credits);
  const missions = Math.max(1, Math.round(credits / PER_MISSION));
  return (
    <section className="px-3 pb-24 sm:px-5 md:pb-32">
      <div className="vx-dark vx-panel relative min-h-[560px] overflow-hidden bg-[color:var(--vx-page)]">
        <SwarmField tone="dark" density={0.0012 + t * 0.0095} maxCount={12000} free={0.25} fit={{ x: 0.72, y: 0.5, w: 0.5, h: 0.8 }} className="[clip-path:inset(0_0_0_30%)]" />
        <div className="relative flex min-h-[560px] flex-col justify-between px-7 py-12 sm:px-14 sm:py-[70px]">
          <div>
            <Label className="text-[color:var(--vx-quiet)]">Size your workspace</Label>
            <h2 className="mt-5 max-w-[12ch] text-[clamp(36px,4vw,56px)] font-normal leading-[1.04] tracking-[-0.03em]">How much work will you hand over?</h2>
          </div>
          <div className="mt-14 max-w-[520px]">
            <Label className="text-[color:var(--vx-quiet)]">Credits a month</Label>
            <p className="mt-2 text-[clamp(56px,6vw,84px)] leading-none tracking-[-0.045em] tabular-nums">{fmt(credits)}</p>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(t * 1000)}
              onChange={(e) => setT(Number(e.target.value) / 1000)}
              aria-label="Credits a month"
              className="vx-range mt-6 w-full"
              style={{ ["--p" as string]: `${t * 100}%` }}
            />
            <div className="vx-label mt-2 flex justify-between text-[color:var(--vx-quiet)]">
              <span>{fmt(MIN)}</span>
              <span>{fmt(MAX)}</span>
            </div>
            <div className="mt-8 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-[color:var(--vx-line)] pt-6">
              <p className="flex items-baseline gap-2">
                <span className="text-[30px] tracking-[-0.03em]">{fit && fit.plan.price != null ? `€${fit.plan.price}` : "Custom"}</span>
                <span className="vx-label text-[color:var(--vx-quiet)]">{fit && fit.plan.price != null ? `a month, ${fit.plan.name}` : "Enterprise"}</span>
              </p>
              <p className="vx-label normal-case text-[color:var(--vx-muted)]">
                About <span className="text-[color:var(--vx-orange)]">{fmt(missions)}</span> full missions, at roughly {PER_MISSION} credits each
              </p>
            </div>
            {!fit && (
              <div className="mt-6">
                <Btn to="/contact" variant="accent">Talk to us</Btn>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function PricingPage() {
  const [yearly, setYearly] = useState(false);
  return (
    <VxPage>
      <VxPageHero
        chip="Pricing"
        title="Pay for the work done, not for empty seats."
        lead="Every plan runs the full runtime. Plans differ in how much work they include, how many collaborators they run and how long the record is kept."
      />

      <Sizer />

      <section className="pb-6">
        <Container>
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
            <Label>Plans</Label>
            <YearlySwitch yearly={yearly} onChange={setYearly} />
          </div>
          <PricingPlans yearly={yearly} />
        </Container>
      </section>

      <CompareTable yearly={yearly} onYearly={setYearly} />

      <section className="pb-24 md:pb-32">
        <Container>
          <SplitHead
            label="Add-ons"
            title="Bought on top of any plan."
            lead="Added or removed at any time and prorated to the day. None of them is required to run collaborators."
          />
          <div className="mt-12 grid gap-3 md:grid-cols-3">
            {ADDONS.map((a) => (
              <div key={a.name} data-rise className="flex flex-col rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-6">
                <Label>{a.tag}</Label>
                <h3 className="mt-3 text-[26px] tracking-[-0.025em]">{a.name}</h3>
                <p className="mt-3 text-[14.5px] leading-[1.5] text-[color:var(--vx-muted)]">{a.body}</p>
                <p className="mt-auto flex items-baseline gap-2 pt-8">
                  <span className="text-[32px] leading-none tracking-[-0.03em]">{a.price}</span>
                  <span className="vx-label text-[color:var(--vx-quiet)]">{a.unit}</span>
                </p>
              </div>
            ))}
          </div>
        </Container>
      </section>

      <VxFaq title="Before you ask." items={PRICING_FAQ} />
    </VxPage>
  );
}
