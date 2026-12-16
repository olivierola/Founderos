import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownRightIcon as ArrowDownRight,
  ArrowUpRightIcon as ArrowUpRight,
  CheckIcon as Check,
  ClockIcon as Clock,
  EyeIcon as Eye,
  HandIcon as Hand,
  KeyIcon as Key,
  ListChecksIcon as ListChecks,
  ScrollIcon as Scroll,
  StopCircleIcon as Stop,
  WalletIcon as Wallet,
} from "@phosphor-icons/react";
import { PROVIDERS } from "@/lib/providers";
import { cn } from "@/lib/utils";
import { POSTS_BY_DATE, formatDate } from "../blogPosts";
import { USE_CASES } from "../hn/useCases";
import { Btn, Chevron, Container, Section, TextLink } from "./VxKit";

/* ══ The home page, on twingate.com's plan (09/12/2026) ═══════════════════════
   Its sections, in its order and to its shapes, carrying our own product:

     the opening in two columns, the title's first phrase in yellow, a dotted
     card with a checklist on the right → the strip of names → three pillars →
     the centred platform title → three product boxes, each with its eyebrow
     colour and a mock-up on a tinted grid → the band of three figures over
     concentric rings → the stories grid (our workflows, not customers) → the
     masonry (our rules, where the reference has quotes) → the "as code" split
     with tabs → the integrations grid → the blog strip. The closing band and
     the foot come from the page shell.

   Where the reference shows customers, quotes and ratings we have none we can
   publish, so those slots carry what the product does, never invented proof. */

/* ── The opening ─────────────────────────────────────────────────────────── */

export function HomeHero() {
  const run = USE_CASES[0];
  return (
    <section className="pb-16 pt-14 md:pb-24 md:pt-20">
      <Container className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div>
          <Link
            to="/changelog"
            data-enter
            style={{ animationDelay: "40ms" }}
            className="inline-flex items-center gap-2.5 rounded-full border border-[color:var(--vx-line)] bg-[color:var(--vx-fill)] py-1 pl-1 pr-3 text-[14px] text-[color:var(--vx-muted)] transition-colors hover:text-[color:var(--vx-text)]"
          >
            <span className="rounded-full vx-fill-brand px-2 py-0.5 text-[12px] font-medium text-[color:var(--vx-on-inv)]">New</span>
            A public stats page for every collaborator
            <Chevron />
          </Link>
          <h1 data-enter style={{ animationDelay: "100ms" }} className="vx-display mt-7 text-balance">
            <span className="text-[color:var(--vx-hot-ink)]">AI collaborators</span> that ask before they act.
          </h1>
          <p data-enter style={{ animationDelay: "160ms" }} className="vx-lead mt-6 max-w-[46ch] text-pretty">
            Cyber runs always-on collaborators inside your own systems. They read where the data already lives, stop
            in front of you before they change anything, and keep a trace of every call.
          </p>
          <div data-enter style={{ animationDelay: "220ms" }} className="mt-9 flex flex-wrap items-center gap-6">
            <Btn to="/signup" variant="accent">Start for free</Btn>
            <TextLink to="/contact">Book a demo</TextLink>
          </div>
        </div>

        {/* The reference's dotted card with a checklist: here, one run. */}
        <div data-enter style={{ animationDelay: "260ms" }} className="vx-dots rounded-[12px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-6 sm:p-8">
          <div className="flex items-center justify-between">
            <p className="vx-label text-[color:var(--vx-brand)]">run · {run.agent.toLowerCase().replace(/\s+/g, "-")}</p>
            <span className="vx-label flex items-center gap-1.5 text-[color:var(--vx-go)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--vx-go)]" aria-hidden />
              running
            </span>
          </div>
          <p className="mt-5 text-[22px] font-light leading-[1.3] tracking-[-0.01em] text-[color:var(--vx-text)]">{run.title}</p>
          <ul className="mt-6 flex flex-col gap-2">
            {run.steps.map((s) => (
              <li key={s} className="flex items-center gap-3 rounded-[10px] border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] px-4 py-3 text-[14.5px] text-[color:var(--vx-text)]">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full vx-fill-hot text-[color:var(--vx-on-inv)]">
                  <Check weight="bold" className="h-3 w-3" />
                </span>
                {s}
              </li>
            ))}
            {run.waiting && (
              <li className="flex items-center gap-3 rounded-[10px] border border-[color:var(--vx-hot)] bg-[color:var(--vx-hot-pale)] px-4 py-3 text-[14.5px] text-[color:var(--vx-hot-ink)]">
                <Hand weight="bold" className="h-5 w-5 shrink-0" />
                {run.waiting}
              </li>
            )}
          </ul>
          <div className="mt-5 flex gap-2">
            <span className="inline-flex h-8 items-center rounded-full vx-fill-hot px-3.5 text-[13.5px] font-medium text-[color:var(--vx-on-inv)]">Approve</span>
            <span className="inline-flex h-8 items-center rounded-full bg-[color:var(--vx-fill-2)] px-3.5 text-[13.5px] font-medium text-[color:var(--vx-text)]">Reject with a note</span>
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ── The strip of names ──────────────────────────────────────────────────── */

export function HomeStrip() {
  const names = PROVIDERS.slice(0, 18).map((p) => p.name);
  const row = [...names, ...names];
  return (
    <section aria-label="Systems a collaborator connects to" className="border-y border-[color:var(--vx-line)] py-8">
      <Container>
        <p className="text-center text-[14px] font-light text-[color:var(--vx-quiet)]">Works inside the systems your teams already use</p>
      </Container>
      <div className="mt-6 overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_12%,#000_88%,transparent)]">
        <ul className="vx-marquee flex w-max gap-14">
          {row.map((n, i) => (
            <li key={i} aria-hidden={i >= names.length} className="whitespace-nowrap text-[21px] font-medium tracking-[-0.02em] text-[color:var(--vx-quiet)]">
              {n}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ── Three pillars ───────────────────────────────────────────────────────── */

const PILLARS = [
  {
    icon: Eye,
    title: "Reads where the data lives",
    body: "Documents, tickets, the ledger and past decisions, read on demand through connectors you scope, never pasted into a prompt.",
  },
  {
    icon: Hand,
    title: "Stops before every write",
    body: "A send, a change, a delete or a payment arrives with the exact call it wants to make, and waits for a person.",
  },
  {
    icon: Scroll,
    title: "Leaves the record behind",
    body: "Arguments, result and duration for every call, tied to the run and the person who approved it.",
  },
];

export function HomePillars() {
  return (
    <Section>
      <Container className="grid gap-12 md:grid-cols-3 md:gap-10">
        {PILLARS.map((p) => (
          <div key={p.title} data-rise>
            <p.icon className="h-7 w-7 text-[color:var(--vx-brand)]" weight="light" />
            <h3 className="mt-6 text-[24px] font-light leading-[1.25] tracking-[-0.015em]">{p.title}</h3>
            <p className="vx-body mt-3">{p.body}</p>
          </div>
        ))}
      </Container>
    </Section>
  );
}

/* ── The platform: a centred title, then three product boxes ───────────────── */

type Product = {
  eyebrow: string;
  color: string;
  title: string;
  lead: string;
  to: string;
  features: { title: string; body: string }[];
  mock: ReactNode;
};

const PRODUCTS_HOME: Product[] = [
  {
    eyebrow: "Workforce",
    color: "#eef35f",
    title: "Collaborators that hand in finished work",
    lead: "Give each one a mission, its tools and its rules. It plans, works across your systems and comes back with a deliverable.",
    to: "/product/agents",
    features: [
      { title: "Missions, not prompts", body: "A brief, a plan, questions when something is missing." },
      { title: "Teams of collaborators", body: "Specialists that split the work and hand it back." },
      { title: "Reachable where you work", body: "In the app, in Slack, in Teams, or inside your product." },
    ],
    mock: <MockRoster />,
  },
  {
    eyebrow: "Govern",
    color: "#b6abff",
    title: "Every write waits for a person",
    lead: "Guardrails per collaborator, approvals on every change, and an audit trail an auditor can read.",
    to: "/product/govern",
    features: [
      { title: "Approvals with the exact call", body: "Approve, reject or reject with a note." },
      { title: "Guardrails and budgets", body: "What a collaborator may touch, and what a run may spend." },
      { title: "An audit trail per call", body: "Replayable, exportable, tied to the run." },
    ],
    mock: <MockApproval />,
  },
  {
    eyebrow: "Connect",
    color: "#00cbaa",
    title: "Connectors you scope, pool by pool",
    lead: "Group connectors into pools and give each collaborator only the pools it needs. Secrets stay with us, never with the model.",
    to: "/integrations",
    features: [
      { title: `${PROVIDERS.length} connectors`, body: "Code, payments, data, messaging, files and more." },
      { title: "Pools per team", body: "Shared pools and personal ones, granted per collaborator." },
      { title: "Secrets never shown", body: "Keys are used on the collaborator's behalf, not handed to it." },
    ],
    mock: <MockPools />,
  },
];

export function HomePlatform() {
  return (
    <Section className="!pt-8">
      <Container>
        <div data-rise className="mx-auto max-w-[760px] text-center">
          <h2 className="vx-h2 text-balance">One platform for the work, the rules and the record</h2>
          <p className="vx-lead mx-auto mt-5 max-w-[54ch]">
            Two products on one runtime, and the connectors underneath. Start with one collaborator, keep the same
            controls at a hundred.
          </p>
        </div>

        <div className="mt-16 flex flex-col gap-6">
          {PRODUCTS_HOME.map((p) => (
            <article key={p.eyebrow} data-rise className="grid overflow-hidden rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-band)] lg:grid-cols-[1fr_1.08fr]">
              <div className="flex flex-col p-7 sm:p-10">
                <p className="text-[15px] font-medium" style={{ color: p.color }}>{p.eyebrow}</p>
                <h3 className="vx-h2 mt-4 !text-[clamp(28px,2.8vw,40px)] text-balance">{p.title}</h3>
                <p className="vx-body mt-4 max-w-[44ch]">{p.lead}</p>
                <div className="mt-7">
                  <Btn to={p.to} variant="ink">Learn more</Btn>
                </div>
                <ul className="mt-10 flex flex-col border-t border-[color:var(--vx-line)]">
                  {p.features.map((f) => (
                    <li key={f.title} className="border-b border-[color:var(--vx-line)]">
                      <Link to={p.to} className="group flex items-center justify-between gap-4 py-4">
                        <span>
                          <span className="block text-[15.5px] font-medium tracking-[-0.01em] text-[color:var(--vx-text)]">{f.title}</span>
                          <span className="mt-0.5 block text-[14px] font-light text-[color:var(--vx-muted)]">{f.body}</span>
                        </span>
                        <Chevron className="text-[color:var(--vx-quiet)] group-hover:text-[color:var(--vx-text)]" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="vx-grid relative grid min-h-[360px] place-items-center p-6 sm:p-10" style={{ backgroundColor: p.color }}>
                <div className="w-full max-w-[440px]">{p.mock}</div>
              </div>
            </article>
          ))}
        </div>
      </Container>
    </Section>
  );
}

function MockFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-[color:var(--vx-line-2)] bg-[color:var(--vx-page)] text-[color:var(--vx-text)] shadow-[0_30px_60px_-30px_rgba(0,0,0,0.6)]">
      <div className="flex items-center gap-1.5 border-b border-[color:var(--vx-line)] px-4 py-3">
        <span className="h-2 w-2 rounded-full bg-[color:var(--vx-fill-3)]" />
        <span className="h-2 w-2 rounded-full bg-[color:var(--vx-fill-3)]" />
        <span className="h-2 w-2 rounded-full bg-[color:var(--vx-fill-3)]" />
        <span className="vx-label ml-3 text-[color:var(--vx-quiet)]">{title}</span>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function MockRoster() {
  const rows = USE_CASES.slice(0, 4).map((u, i) => ({
    name: u.agent,
    team: u.team,
    state: (["Working", "Waiting for you", "Idle", "Working"] as const)[i],
  }));
  const tone = { Working: "#00cbaa", "Waiting for you": "#eef35f", Idle: "#8d8d96" } as const;
  return (
    <MockFrame title="collaborators">
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-3 rounded-[8px] bg-[color:var(--vx-fill)] px-3 py-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-[8px] bg-[color:var(--vx-raised)] text-[12px] font-medium text-[color:var(--vx-brand)]">
              {r.name.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] text-[color:var(--vx-text)]">{r.name}</span>
              <span className="block text-[12px] text-[color:var(--vx-quiet)]">{r.team}</span>
            </span>
            <span className="vx-label flex items-center gap-1.5 text-[11.5px]" style={{ color: tone[r.state] }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone[r.state] }} />
              {r.state}
            </span>
          </li>
        ))}
      </ul>
    </MockFrame>
  );
}

function MockApproval() {
  return (
    <MockFrame title="approval request">
      <p className="text-[13.5px] text-[color:var(--vx-muted)]">Finance collaborator wants to</p>
      <p className="mt-1 text-[17px] font-light">Create a credit note in the ledger</p>
      <pre className="vx-mono mt-4 overflow-hidden rounded-[8px] border border-[color:var(--vx-line)] bg-[color:var(--vx-fill)] p-3 text-[12px] leading-[1.6] text-[color:var(--vx-text)]">
{`ledger.create_credit_note({
  invoice: "INV-0312",
  amount: 1240.00,
  reason: "duplicate line"
})`}
      </pre>
      <div className="mt-4 flex gap-2">
        <span className="inline-flex h-8 items-center rounded-full vx-fill-hot px-3.5 text-[13px] font-medium text-[color:var(--vx-on-inv)]">Approve</span>
        <span className="inline-flex h-8 items-center rounded-full bg-[color:var(--vx-fill-2)] px-3.5 text-[13px] font-medium">Reject</span>
      </div>
    </MockFrame>
  );
}

function MockPools() {
  const pools = [
    { name: "Finance", items: PROVIDERS.filter((p) => p.category === "payments").slice(0, 2).map((p) => p.name) },
    { name: "Engineering", items: PROVIDERS.filter((p) => p.category === "repo" || p.category === "hosting").slice(0, 3).map((p) => p.name) },
    { name: "Personal", items: ["Mail", "Calendar"] },
  ];
  return (
    <MockFrame title="pools">
      <ul className="flex flex-col gap-2">
        {pools.map((p, i) => (
          <li key={p.name} className="rounded-[8px] bg-[color:var(--vx-fill)] px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px]">{p.name}</span>
              <span className={cn("flex h-4 w-7 items-center rounded-full p-0.5", i < 2 ? "justify-end bg-[color:var(--vx-go)]" : "bg-[color:var(--vx-fill-2)]")}>
                <span className="h-3 w-3 rounded-full bg-[color:var(--vx-inv)]" />
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {p.items.map((x) => (
                <span key={x} className="rounded-[6px] border border-[color:var(--vx-line)] px-2 py-0.5 text-[11.5px] text-[color:var(--vx-muted)]">{x}</span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </MockFrame>
  );
}

/* ── The band of figures over rings ──────────────────────────────────────── */

export function HomeFigures() {
  const figures = [
    { value: String(PROVIDERS.length), label: "Connectors, scoped per pool" },
    { value: "0", label: "Writes without a person's approval, by default" },
    { value: "100%", label: "Of tool calls logged with arguments and result" },
  ];
  return (
    <section className="relative overflow-hidden border-y border-[color:var(--vx-line)] bg-[color:var(--vx-band)] py-24 md:py-32">
      <svg aria-hidden viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 h-full w-full">
        {[80, 160, 240, 320, 400, 480, 560].map((r) => (
          <circle key={r} cx="600" cy="300" r={r} fill="none" stroke="rgba(245,245,255,0.07)" />
        ))}
      </svg>
      <Container className="relative">
        <h2 data-rise className="vx-h2 mx-auto max-w-[20ch] text-center text-balance">Built to be answerable from the first run</h2>
        <div className="mt-16 grid gap-12 text-center md:grid-cols-3">
          {figures.map((f) => (
            <div key={f.label} data-rise>
              <p className="text-[clamp(52px,5vw,68px)] font-light leading-none tracking-[-0.03em] text-[color:var(--vx-text)]">{f.value}</p>
              <p className="vx-body mx-auto mt-4 max-w-[24ch]">{f.label}</p>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── The stories grid: our workflows ─────────────────────────────────────── */

export function HomeStories() {
  const tones = ["vx-card-brand", "vx-card-accent", "vx-card-light", "vx-card-brand"];
  const lit = USE_CASES.slice(0, 4);
  const dark = USE_CASES.slice(0, 4);
  /* Two rows of four: a coloured card, then a dark tile, swapped on the
     second row, as the reference alternates them. */
  const cells: ReactNode[] = [];
  lit.forEach((u, i) => {
    const story = (
      <Link key={"s" + u.slug} to="/use-cases" className={cn(tones[i], "group flex min-h-[260px] flex-col justify-between p-6")}>
        <span className="text-[14px] font-medium">{u.team}</span>
        <span>
          <span className="block text-[19px] font-light leading-[1.3] tracking-[-0.01em]">{u.title}</span>
          <ArrowDownRight className="mt-5 h-5 w-5 transition-transform group-hover:translate-x-0.5 group-hover:translate-y-0.5" weight="bold" />
        </span>
      </Link>
    );
    const tile = (
      <div key={"t" + u.slug} className="flex min-h-[260px] flex-col justify-between rounded-[12px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-6">
        <span className="grid h-10 w-10 place-items-center rounded-[10px] bg-[color:var(--vx-raised)] text-[13px] font-medium text-[color:var(--vx-brand)]">
          {dark[i].agent.slice(0, 2).toUpperCase()}
        </span>
        <span className="text-[26px] font-light leading-[1.15] tracking-[-0.02em] text-[color:var(--vx-text)]">{dark[i].agent}</span>
      </div>
    );
    cells.push(...(i % 2 === 0 ? [story, tile] : [tile, story]));
  });
  return (
    <Section>
      <Container>
        <div data-rise className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="vx-h2 max-w-[18ch] text-balance">What teams hand over first</h2>
          </div>
          <Btn to="/use-cases" variant="ink">See every use case</Btn>
        </div>
        <div data-rise className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{cells}</div>
      </Container>
    </Section>
  );
}

/* ── The masonry: our rules, where the reference has quotes ──────────────── */

const RULES = [
  { icon: Hand, text: "Nothing is written, sent, deleted or paid without a person approving the exact call.", tag: "Approvals" },
  { icon: Key, text: "Connector secrets stay on our side. A collaborator acts with a key, it never reads one.", tag: "Secrets" },
  { icon: ListChecks, text: "Guardrails are set per collaborator: which tools, which pools, which arguments.", tag: "Guardrails" },
  { icon: Wallet, text: "Every run has a budget. When it is spent, the run stops and tells you why.", tag: "Budgets" },
  { icon: Stop, text: "Any run can be stopped from the app, mid-step, and picked up again later.", tag: "Control" },
  { icon: Clock, text: "The record keeps arguments, result and duration for every call, and exports as a file.", tag: "Audit" },
];

export function HomeRules() {
  return (
    <Section className="!pt-4">
      <Container>
        <h2 data-rise className="vx-h2 max-w-[20ch] text-balance">The rules every collaborator works under</h2>
        <div className="mt-12 gap-3 [column-fill:_balance] sm:columns-2 lg:columns-3">
          <div data-rise className="mb-3 break-inside-avoid rounded-[12px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-7">
            <p className="text-[68px] font-light leading-none tracking-[-0.03em] text-[color:var(--vx-hot-ink)]">0</p>
            <p className="vx-body mt-4">writes without approval, on every collaborator, by default.</p>
          </div>
          {RULES.map((r, i) => (
            <figure key={r.tag} data-rise className={cn("mb-3 break-inside-avoid rounded-[12px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-7", i % 3 === 1 && "pb-12")}>
              <r.icon className="h-6 w-6 text-[color:var(--vx-brand)]" weight="light" />
              <blockquote className="mt-5 text-[17px] font-light leading-[1.5] text-[color:var(--vx-text)]">{r.text}</blockquote>
              <figcaption className="vx-label mt-6 text-[color:var(--vx-quiet)]">{r.tag}</figcaption>
            </figure>
          ))}
        </div>
      </Container>
    </Section>
  );
}

/* ── "As code": the embedded API in tabs ─────────────────────────────────── */

const CODE: { tab: string; cta: string; code: string }[] = [
  {
    tab: "HTTP",
    cta: "Read the API reference",
    code: `curl https://<your-host>/embedded/v1/tools/call \\
  -H "Authorization: Bearer $FOUNDEROS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "create_deliverable",
    "args": {
      "kind": "markdown",
      "name": "Weekly report",
      "content": "# Week 49 ..."
    }
  }'`,
  },
  {
    tab: "SDK",
    cta: "Read the SDK guide",
    code: `const fos = new FounderOS({
  url: process.env.FOUNDEROS_URL,
  apiKey: process.env.FOUNDEROS_API_KEY,
});

// the tools this collaborator may use, from its pools
const { tools } = await fos.tools.list();

// a connector call, under the collaborator's guardrails
await fos.connectors.call("composio_SLACK_SEND_MESSAGE", {
  channel: "#ops",
  text: "Reconciliation done, 3 gaps listed.",
});`,
  },
  {
    tab: "Tools",
    cta: "See the tool catalogue",
    code: `GET /embedded/v1/tools

{
  "agent": { "name": "Ops collaborator", "is_orchestrator": false },
  "tools": [
    { "name": "create_deliverable", "description": "..." },
    { "name": "composio_SLACK_SEND_MESSAGE", "description": "..." },
    { "name": "grep", "description": "..." }
  ]
}`,
  },
];

export function HomeCode() {
  const [at, setAt] = useState(0);
  const c = CODE[at];
  return (
    <Section>
      <Container className="grid gap-4 lg:grid-cols-2">
        <div data-rise className="flex flex-col justify-between rounded-[20px] border border-[color:var(--vx-line)] p-7 sm:p-9">
          <div>
            <p className="text-[15px] font-medium text-[color:var(--vx-brand)]">Collaborators as code</p>
            <h2 className="vx-h2 mt-4 !text-[clamp(30px,3.2vw,44px)] text-balance">Put a collaborator inside your own product</h2>
            <p className="vx-body mt-5 max-w-[46ch]">
              An embedded collaborator runs in its own container and reaches the platform with one API key: its tools,
              its pools and its guardrails come with it, its secrets stay here.
            </p>
          </div>
          <div className="mt-12 border-t border-[color:var(--vx-line)] pt-6">
            <p className="text-[16px] font-light text-[color:var(--vx-text)]">The key only lets it act as that one collaborator, inside its pools, under its guardrails.</p>
            <p className="vx-label mt-4 text-[color:var(--vx-quiet)]">From the embedded gateway, /embedded/v1</p>
          </div>
        </div>

        <div data-rise className="rounded-[20px] border border-[color:var(--vx-line)] p-4 sm:p-5">
          <div role="tablist" className="grid grid-cols-3 gap-2">
            {CODE.map((x, i) => (
              <button
                key={x.tab}
                type="button"
                role="tab"
                aria-selected={i === at}
                onClick={() => setAt(i)}
                className={cn(
                  "h-10 rounded-[8px] text-[15px] font-medium transition-colors",
                  i === at ? "bg-[color:var(--vx-raised)] text-[color:var(--vx-text)]" : "text-[color:var(--vx-quiet)] hover:text-[color:var(--vx-text)]",
                )}
              >
                {x.tab}
              </button>
            ))}
          </div>
          <pre className="vx-mono mt-3 h-[380px] overflow-auto rounded-[10px] border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] p-5 text-[12.5px] leading-[1.7] text-[color:var(--vx-text)] [scrollbar-width:none]">
            {c.code}
          </pre>
          <Link
            to="/docs"
            className="mt-3 flex h-12 items-center justify-between rounded-[10px] border border-[color:var(--vx-line)] px-4 text-[15px] font-medium text-[color:var(--vx-text)] transition-colors hover:bg-[color:var(--vx-fill)]"
          >
            <span className="flex-1 text-center">{c.cta}</span>
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </Container>
    </Section>
  );
}

/* ── Integrations: words on the left, a grid of tiles on the right ───────── */

const CATEGORY_LABEL: Record<string, string> = {
  repo: "Code",
  payments: "Payments",
  hosting: "Hosting",
  backend: "Data",
  ai: "Models",
};

export function HomeIntegrations() {
  const tiles = PROVIDERS.slice(0, 12);
  return (
    <section className="border-y border-[color:var(--vx-line)] bg-[color:var(--vx-band)] py-20 md:py-28">
      <Container className="grid items-center gap-14 lg:grid-cols-[1fr_1.15fr]">
        <div data-rise>
          <p className="text-[15px] font-medium text-[color:var(--vx-hot-ink)]">Integrations</p>
          <h2 className="vx-h2 mt-4 text-balance">Work inside the stack you already have</h2>
          <p className="vx-body mt-5 max-w-[46ch]">
            {PROVIDERS.length} connectors out of the box, plus any MCP server or HTTP API you add. Each is authorised once,
            pooled, and granted to the collaborators that need it.
          </p>
          <div className="mt-8">
            <Btn to="/integrations" variant="ink">Explore integrations</Btn>
          </div>
        </div>
        <div data-rise className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map((p) => (
            <Link
              key={p.slug}
              to="/integrations"
              className="flex min-h-[132px] flex-col justify-between rounded-[12px] border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] p-4 transition-colors hover:border-[color:var(--vx-line-2)]"
            >
              <p.icon className="h-6 w-6 text-[color:var(--vx-text)]" />
              <span>
                <span className="block text-[15px] font-medium text-[color:var(--vx-text)]">{p.name}</span>
                <span className="mt-0.5 block text-[12.5px] text-[color:var(--vx-quiet)]">
                  {CATEGORY_LABEL[p.category] ?? p.category.charAt(0).toUpperCase() + p.category.slice(1)}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── The blog strip ──────────────────────────────────────────────────────── */

const COVERS = [
  ["#eef35f", "#00cbaa", "#9988ff"],
  ["#9988ff", "#eef35f", "#ffffff"],
  ["#00cbaa", "#b6abff", "#eef35f"],
];

function Cover({ i }: { i: number }) {
  const [a, b, c] = COVERS[i % COVERS.length];
  return (
    <svg viewBox="0 0 320 160" className="block h-auto w-full" aria-hidden>
      <rect width="320" height="160" fill="#17171f" />
      {i % 3 === 0 && (
        <g fill="none" strokeWidth="12">
          <rect x="44" y="44" width="64" height="64" stroke={a} />
          <rect x="128" y="36" width="72" height="72" stroke={b} />
          <rect x="216" y="48" width="56" height="56" stroke={c} />
        </g>
      )}
      {i % 3 === 1 &&
        [0, 1, 2, 3, 4, 5].map((k) => (
          <rect key={k} x={24 + k * 48} y={40 + ((k * 37) % 50)} width="36" height={110 - ((k * 37) % 50)} rx="4" fill={[a, b, c][k % 3]} opacity={0.9} />
        ))}
      {i % 3 === 2 && (
        <g>
          {[40, 80, 120].map((y, k) => (
            <g key={y}>
              <rect x="0" y={y - 12} width={150 + k * 20} height="24" rx="12" fill={[a, b, c][k]} opacity={0.85} />
              <circle cx={150 + k * 20} cy={y} r="16" fill="#e8e2c9" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

export function HomeBlog() {
  const posts = POSTS_BY_DATE.slice(0, 3);
  return (
    <Section>
      <Container>
        <div data-rise>
          <h2 className="vx-h2 text-balance">News and notes from our blog</h2>
          <div className="mt-6">
            <Btn to="/blog" variant="ink">Read the blog</Btn>
          </div>
        </div>
        <div className="mt-12 grid gap-8 md:grid-cols-3">
          {posts.map((p, i) => (
            <Link key={p.slug} to={"/blog/" + p.slug} data-rise className="group">
              <div className="overflow-hidden rounded-[12px] border border-[color:var(--vx-line)] transition-colors group-hover:border-[color:var(--vx-line-2)]">
                <Cover i={i} />
              </div>
              <p className="mt-5 text-[13px] font-medium text-[color:var(--vx-quiet)]">
                {p.author.name} <span aria-hidden>·</span> {formatDate(p.date)}
              </p>
              <h3 className="mt-2 text-[21px] font-light leading-[1.35] tracking-[-0.01em] text-[color:var(--vx-text)]">{p.title}</h3>
            </Link>
          ))}
        </div>
      </Container>
    </Section>
  );
}

