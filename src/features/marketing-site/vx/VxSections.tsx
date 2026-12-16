import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowsLeftRightIcon as Arrows,
  CheckIcon as Check,
  FingerprintIcon as Fingerprint,
  HandPalmIcon as HandPalm,
  LightningIcon as Lightning,
  PlugsConnectedIcon as Plugs,
  ShieldCheckIcon as ShieldCheck,
  SquaresFourIcon as Squares,
  UsersThreeIcon as Users,
  BookOpenTextIcon as BookOpen,
  GaugeIcon as Gauge,
  QuotesIcon as Quotes,
  FolderSimpleIcon as Folder,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/Logo";
import { ALL_TOOLS, ToolMark } from "../tools";
import { formatDate } from "../blogPosts";
import { Btn, Card, Chip, Container, Head, Section, TextLink, Tile, type IconType } from "./VxKit";
import { PostTile } from "./VxSwarmKit";

/* ══ The landing's sections ══════════════════════════════════════════════════
   One block per section of markvexa.framer.website, in its order, with our
   own content. Where the reference shows proof it has and we do not — named
   customers, portraits with testimonials under them, "2.4× more qualified
   opportunities" — the slot carries something we can stand behind and says
   what it is. */

/* ── The statement ────────────────────────────────────────────────────────── */

export function VxStatement() {
  return (
    <Section className="!pb-10 !pt-24 md:!pt-32">
      <Container>
        <p data-rise className="vx-h2 mx-auto max-w-[22ch] text-center text-balance">
          Cyber connects your tools, your rules and your record, so your team can{" "}
          <span className="text-[color:var(--vx-ghost)]">stop supervising every step</span> and start handing over the work.
        </p>
      </Container>
    </Section>
  );
}

/* ── The tools we connect to ──────────────────────────────────────────────── */

export function VxTools() {
  const marks = ALL_TOOLS.filter((t) => t.path || t.logo).slice(0, 5);
  return (
    <Section className="!py-10">
      <Container>
        <p data-rise className="vx-label text-center text-[color:var(--vx-muted)]">
          Works on the systems your teams already run
        </p>
        <ul data-rise className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {marks.map((t) => (
            <li key={t.name} className="vx-card flex items-center gap-3 px-6 py-4">
              <ToolMark tool={t} size={22} />
              <span className="text-[17px] font-medium tracking-[-0.02em] text-[color:var(--vx-muted)]">{t.name}</span>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

/* ── What the product guarantees ──────────────────────────────────────────
   The reference's four round figures. Ours are the four the product can be
   held to, and the head says so. */

const FIGURES: { value: string; title: string; line: string; tone: "soft" | "brand" | "deep" | "accent" }[] = [
  { value: "0", title: "Writes without your approval", line: "By default, on every collaborator", tone: "soft" },
  { value: "100%", title: "Of tool calls logged", line: "Arguments, result and duration", tone: "brand" },
  { value: "256", title: "Bit AES-GCM on every credential", line: "Encrypted at rest, decrypted server-side", tone: "deep" },
  { value: "1", title: "Place the record lives", line: "Replayable and exportable", tone: "accent" },
];

export function VxFigures({ connectors }: { connectors: number }) {
  const list = [...FIGURES];
  list[3] = { ...list[3]!, value: String(connectors), title: "Connectors ready to authorise", line: "Plus any MCP server you declare" };
  return (
    <Section>
      <Container>
        <Head
          align="split"
          chip="What you can hold us to"
          title="No customer logos. Terms instead."
          lead="We have nothing to quote yet, so these are the product's own terms — each one checkable in the docs."
        />
        <div data-rise className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {list.map((f) => (
            <Card key={f.title} tone={f.tone} className="flex flex-col p-7">
              <p
                className={cn(
                  "text-[52px] font-medium leading-none tracking-[-0.045em]",
                  f.tone === "brand" && "text-[color:var(--vx-hot-ink)]",
                )}
              >
                {f.value}
              </p>
              <p className="vx-h4 mt-7">{f.title}</p>
              <p
                className={cn(
                  "vx-body-s mt-2",
                  f.tone === "brand" || f.tone === "deep" ? "!text-[color:var(--vx-muted)]" : f.tone === "accent" ? "!text-[color:var(--vx-muted)]" : "",
                )}
              >
                {f.line}
              </p>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}

/* ── The platform, six cards ──────────────────────────────────────────────── */

const FEATURES: { icon: IconType; title: string; body: string; lit?: boolean }[] = [
  {
    icon: Squares,
    title: "Staff a collaborator",
    body: "Give it a job, the tools it may touch and the rules it works under. It shows up, picks the work up and hands it back finished.",
  },
  {
    icon: HandPalm,
    title: "Keep the last word",
    body: "Every write, send, delete or payment stops in front of you with the exact call it wants to make. A second check can only add an approval, never remove one.",
    lit: true,
  },
  {
    icon: Plugs,
    title: "Work in your systems",
    body: "Connectors to the tools you already run, each authorised once with the scope you pick. Nothing is copied out to be useful.",
  },
  {
    icon: Lightning,
    title: "Hand over whole missions",
    body: "Not one prompt at a time: a brief, a plan, a team of collaborators splitting the work and reporting back.",
  },
  {
    icon: BookOpen,
    title: "Give it your context",
    body: "Documents, databases and past decisions, read on demand rather than pasted into a prompt.",
  },
  {
    icon: Fingerprint,
    title: "Answer the auditor",
    body: "Every call recorded with its arguments, its result and how long it took. The answer is a file, not a meeting.",
  },
];

export function VxPlatform() {
  return (
    <Section id="platform" className="bg-[color:var(--vx-soft)]">
      <Container>
        <Head
          align="split"
          chip="Platform"
          title="Everything a Cloud collaborator needs, connected."
          action={<Btn to="/product/agents" variant="white">Explore the platform</Btn>}
        />
        <div data-rise className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Card
              key={f.title}
              tone={f.lit ? "brand" : "white"}
              className="flex flex-col p-7"
            >
              <Tile icon={f.icon} />
              <h3 className="vx-h4 mt-7">{f.title}</h3>
              <p className={cn("vx-body mt-3", f.lit && "!text-[color:var(--vx-muted)]")}>{f.body}</p>
              <div className="mt-auto flex items-center gap-4 pt-10">
                <span className={cn("h-px flex-1", f.lit ? "bg-[color:var(--vx-fill-3)]" : "bg-[color:var(--vx-fill-2)]")} />
                <span className={cn("vx-label", f.lit ? "text-[color:var(--vx-muted)]" : "text-[color:var(--vx-muted)]")}>
                  Feature {String(i + 1).padStart(2, "0")}
                </span>
              </div>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}

/* ── How it works ─────────────────────────────────────────────────────────── */

const STEPS = [
  { t: "Connect your tools", b: "Authorise the systems a collaborator may read, with the scope you choose." },
  { t: "Set the rules", b: "What it may do on its own, and what has to wait for a person." },
  { t: "Hand over a mission", b: "In your words. It plans the steps and says what it is about to do." },
  { t: "Approve the writes", b: "Each one arrives with the exact call, and nothing moves until you say so." },
  { t: "Read the record", b: "Every call logged, replayable and exportable, run after run." },
];

export function VxHow() {
  return (
    <Section className="px-3">
      <div className="vx-panel vx-panel-deep px-5 py-20 sm:px-10 md:py-24">
        <Container className="!px-0">
          <div data-rise className="max-w-[720px]">
            <Chip tone="dark">How it works</Chip>
            <h2 className="vx-h2 mt-6 text-balance">A simpler path from first brief to finished work.</h2>
            <p className="vx-lead mt-5 max-w-[56ch] !text-[color:var(--vx-muted)]">
              Five steps take a team from scattered tools to work that arrives done, with its trace attached.
            </p>
          </div>
          <div data-rise className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((s, i) => (
              <div key={s.t} className="flex flex-col rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-fill)] p-6">
                <span className="flex h-7 w-10 items-center justify-center rounded-full vx-fill-hot text-[13px] font-semibold text-[color:var(--vx-text)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-6 text-[19px] font-medium leading-[1.2] tracking-[-0.02em]">{s.t}</h3>
                <p className="vx-body-s mt-3 !text-[color:var(--vx-muted)]">{s.b}</p>
              </div>
            ))}
          </div>
        </Container>
      </div>
    </Section>
  );
}

/* ── The benefits, beside a picture ───────────────────────────────────────── */

const BENEFITS = [
  "See what every collaborator did, without opening five tools.",
  "Let one of them act in your systems without handing over the keys.",
  "Give an auditor the whole record of a run, as a file.",
  "Put a new collaborator to work without an integration project.",
];

export function VxBenefits() {
  return (
    <Section>
      <Container>
        <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <div data-rise className="relative">
            <div className="overflow-hidden rounded-[24px]">
              <img
                src="/marketing/product-audit.jpg"
                alt="The audit trail in Cyber: every call with its arguments, result and duration"
                className="block aspect-[4/3] w-full object-cover object-left-top"
                loading="lazy"
                decoding="async"
              />
            </div>
            <span className="absolute bottom-6 left-6 inline-flex items-center gap-2 rounded-full vx-fill-hot px-4 py-2.5 text-[14px] font-semibold text-[color:var(--vx-text)]">
              <Gauge weight="bold" className="h-4 w-4" />
              Every call, on the record
            </span>
          </div>
          <div data-rise>
            <Chip>Benefits</Chip>
            <h2 className="vx-h2 mt-6 text-balance">Less supervising. More handing over.</h2>
            <p className="vx-lead mt-5">
              The product's job is to make a collaborator safe enough to trust with the real thing — and to leave you
              the proof afterwards.
            </p>
            <ul className="mt-8 flex flex-col gap-3">
              {BENEFITS.map((b) => (
                <li key={b} className="vx-card flex items-start gap-4 p-5">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full vx-fill-hot">
                    <Check weight="bold" className="h-4 w-4 text-[color:var(--vx-text)]" />
                  </span>
                  <span className="text-[16px] leading-[1.5] tracking-[-0.01em]">{b}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Container>
    </Section>
  );
}

/* ── Who it is for ────────────────────────────────────────────────────────── */

const ROLES: { icon: IconType; label: string }[] = [
  { icon: Users, label: "Operations leads" },
  { icon: ShieldCheck, label: "Security & compliance" },
  { icon: Gauge, label: "Finance teams" },
  { icon: Arrows, label: "Support managers" },
  { icon: Squares, label: "IT and platform" },
  { icon: Lightning, label: "Founders" },
];

export function VxWho() {
  return (
    <Section className="px-3 !pt-0">
      <div className="vx-panel vx-panel-pale px-5 py-16 sm:px-10 md:py-20">
        <Container className="!px-0">
          <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
            <div data-rise>
              <Chip>Who it is for</Chip>
              <h2 className="vx-h2 mt-6 text-balance">Built for the people who answer for the work.</h2>
              <p className="vx-body mt-6 max-w-[48ch]">
                The person who signs off a payment, the one who answers the auditor, the one who owns the tool a
                collaborator is about to touch.
              </p>
            </div>
            <ul data-rise className="flex flex-wrap content-center gap-3">
              {ROLES.map((r) => (
                <li key={r.label} className="inline-flex items-center gap-3 rounded-full bg-[color:var(--vx-card)] px-5 py-3">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-[color:var(--vx-deep)] text-[color:var(--vx-text)]">
                    <r.icon className="h-4 w-4" weight="bold" />
                  </span>
                  <span className="text-[16px] font-medium tracking-[-0.02em]">{r.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </div>
    </Section>
  );
}

/* ── Price ────────────────────────────────────────────────────────────────── */

export function VxPricing({
  plans,
}: {
  plans: { name: string; description: string; price: number | null; features: string[]; href: string; popular?: boolean }[];
}) {
  return (
    <Section id="pricing" className="bg-[color:var(--vx-soft)]">
      <Container>
        <Head
          chip="Pricing"
          title="The right plan for every stage."
          lead="Priced for the work, not the seat. Every plan runs the same runtime."
        />
        <div data-rise className="mt-14 grid gap-4 lg:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.name} tone={p.popular ? "brand" : "white"} className="flex flex-col p-8">
              <div className="flex items-center justify-between gap-4">
                <h3 className="vx-h3">{p.name}</h3>
                {p.popular && (
                  <span className="rounded-full vx-fill-hot px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[color:var(--vx-text)]">
                    Most popular
                  </span>
                )}
              </div>
              <p className={cn("vx-body mt-4 min-h-[48px]", p.popular && "!text-[color:var(--vx-muted)]")}>{p.description}</p>
              <p className="mt-7 flex items-baseline gap-2">
                <span className="text-[52px] font-medium leading-none tracking-[-0.045em]">
                  {p.price === null ? "Custom" : `€${p.price}`}
                </span>
                {p.price !== null && (
                  <span className={cn("vx-body", p.popular && "!text-[color:var(--vx-muted)]")}>/ month</span>
                )}
              </p>
              <span className={cn("mt-7 block h-px w-full", p.popular ? "bg-[color:var(--vx-fill-3)]" : "bg-[color:var(--vx-fill-2)]")} />
              <p className={cn("vx-label mt-7", p.popular ? "text-[color:var(--vx-hot-ink)]" : "text-[color:var(--vx-muted)]")}>Includes</p>
              <ul className="mt-5 flex flex-col gap-3">
                {p.features.slice(0, 5).map((f) => (
                  <li key={f} className={cn("flex items-start gap-3 text-[15px] leading-[1.5]", p.popular && "text-[color:var(--vx-text)]")}>
                    <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", p.popular ? "vx-fill-hot" : "bg-[color:var(--vx-fill-3)]")} />
                    {f}
                  </li>
                ))}
              </ul>
              <div className="mt-10 pt-1">
                <Btn to={p.href} variant={p.popular ? "accent" : "ink"} className="w-full">
                  Get started
                </Btn>
              </div>
            </Card>
          ))}
        </div>
        <div data-rise className="mt-10 flex justify-center">
          <Btn to="/pricing" variant="ink">Compare every plan</Btn>
        </div>
      </Container>
    </Section>
  );
}

/* ── Integrations ─────────────────────────────────────────────────────────── */

export function VxIntegrations({ connectors }: { connectors: number }) {
  const marks = ALL_TOOLS.filter((t) => t.path || t.logo).slice(0, 6);
  return (
    <Section>
      <Container>
        <Head
          chip="Integrations"
          title="Works with the tools your team already uses."
          lead={`${connectors} connectors ready to authorise, and any internal system through a remote MCP server you declare yourself.`}
        />
        <div data-rise className="mt-14 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {marks.map((t) => (
            <div key={t.name} className="vx-card flex flex-col items-center gap-4 px-4 py-7">
              <span className="grid h-14 w-14 place-items-center rounded-[16px] bg-[color:var(--vx-soft)]">
                <ToolMark tool={t} size={26} />
              </span>
              <span className="text-[15px] font-medium tracking-[-0.02em]">{t.name}</span>
            </div>
          ))}
        </div>
        <div data-rise className="mt-10 flex justify-center">
          <Btn to="/integrations" variant="white">See every connector</Btn>
        </div>
      </Container>
    </Section>
  );
}

/* ── The rules, where the reference puts its testimonials ─────────────────── */

const RULE_CARDS: { tag: string; quote: string; who: string; role: string; lit?: boolean }[] = [
  {
    tag: "The default",
    quote: "Read freely. Write only with your approval. Keep a trace of everything.",
    who: "Rule 01",
    role: "Every Cloud collaborator, unless you switch it to autonomous mode yourself",
  },
  {
    tag: "The second check",
    quote: "A second check can add an approval, never remove one. A model that misreads an action only makes the collaborator more careful.",
    who: "Rule 02",
    role: "The approval gate",
    lit: true,
  },
  {
    tag: "The record",
    quote: "Every call is written down with its arguments, its result and its duration, and you can take the file with you.",
    who: "Rule 03",
    role: "The audit trail",
  },
];

export function VxRules() {
  return (
    <Section>
      <Container>
        <Head
          align="split"
          chip="Our terms"
          title="Real rules, not real testimonials."
          lead="We will put customer words here when we have earned them. Until then, this is what the product promises."
        />
        <div data-rise className="mt-14 grid gap-4 lg:grid-cols-3">
          {RULE_CARDS.map((r) => (
            <Card key={r.who} tone={r.lit ? "brand" : "soft"} className="flex flex-col p-7">
              <div className="flex items-start justify-between gap-4">
                <Quotes weight="fill" className={cn("h-7 w-7", r.lit ? "text-[color:var(--vx-hot-ink)]" : "text-[color:var(--vx-text)]")} />
                <span
                  className={cn(
                    "rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em]",
                    r.lit ? "vx-fill-inv" : "bg-[color:var(--vx-fill-2)] text-[color:var(--vx-text)]",
                  )}
                >
                  {r.tag}
                </span>
              </div>
              <p className={cn("mt-7 text-[17px] leading-[1.5] tracking-[-0.01em]", r.lit && "text-[color:var(--vx-text)]")}>
                “{r.quote}”
              </p>
              <div className="mt-auto flex items-center gap-3 pt-10">
                <span
                  className={cn(
                    "grid h-10 w-10 place-items-center rounded-full text-[12px] font-semibold",
                    r.lit ? "vx-fill-hot text-[color:var(--vx-text)]" : "bg-[color:var(--vx-deep)] text-[color:var(--vx-text)]",
                  )}
                >
                  {r.who.replace("Rule ", "")}
                </span>
                <span>
                  <span className={cn("block text-[15px] font-medium", r.lit && "text-[color:var(--vx-text)]")}>{r.who}</span>
                  <span className={cn("vx-body-s block", r.lit && "!text-[color:var(--vx-muted)]")}>{r.role}</span>
                </span>
              </div>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}

/* ── The closing panel ────────────────────────────────────────────────────── */

export function VxCta({ children }: { children?: ReactNode }) {
  /* The Swarm register closes inside the foot (a dark panel with its own
     title and pills), so this band only carries what a page adds. */
  if (!children) return null;
  return (
    <Section className="!pb-6">
      <Container>{children}</Container>
    </Section>
  );
}

/* ── Generic blocks, for the interior pages ───────────────────────────────
   The same shapes the reference reuses from page to page: the grid of
   capability cards, a split of words and a picture, a band of numbered
   steps, a list of questions, and a simple grid of cards. */

/** The 3 × 2 grid of cards with a rule and a numbered label at the foot. The
    first card is filled with the brand, as on the reference's Features page. */
export function VxCapabilities({
  chip,
  title,
  lead,
  items,
  label = "Capability",
  ground = "white",
  litIndex = 0,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  items: { icon?: IconType; title: string; body: string }[];
  label?: string;
  ground?: "white" | "soft";
  litIndex?: number;
}) {
  return (
    <Section className={ground === "soft" ? "bg-[color:var(--vx-soft)]" : undefined}>
      <Container>
        <Head chip={chip} title={title} lead={lead} />
        <div data-rise className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((f, i) => {
            const lit = i === litIndex;
            return (
              <Card key={f.title} tone={lit ? "brand" : ground === "soft" ? "white" : "soft"} className="flex flex-col p-7">
                {f.icon && <Tile icon={f.icon} />}
                <h3 className={cn("vx-h4", f.icon && "mt-7")}>{f.title}</h3>
                <p className={cn("vx-body mt-3", lit && "!text-[color:var(--vx-muted)]")}>{f.body}</p>
                <div className="mt-auto flex items-center gap-4 pt-10">
                  <span className={cn("h-px flex-1", lit ? "bg-[color:var(--vx-fill-2)]" : "bg-[color:var(--vx-fill-2)]")} />
                  <span className={cn("vx-label", lit ? "text-[color:var(--vx-muted)]" : "text-[color:var(--vx-muted)]")}>
                    {label} {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}

/** Words on one side, a picture on the other, with a pill badge on it. */
export function VxSplit({
  chip,
  title,
  lead,
  points,
  image,
  alt,
  badge,
  flip = false,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  points?: string[];
  image: string;
  alt: string;
  badge?: string;
  flip?: boolean;
}) {
  return (
    <Section>
      <Container>
        <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <div data-rise className={cn("relative", flip && "lg:order-2")}>
            <div className="overflow-hidden rounded-[24px]">
              <img src={image} alt={alt} className="block aspect-[4/3] w-full object-cover object-left-top" loading="lazy" decoding="async" />
            </div>
            {badge && (
              <span className="absolute bottom-6 left-6 inline-flex items-center gap-2 rounded-full vx-fill-hot px-4 py-2.5 text-[14px] font-semibold text-[color:var(--vx-text)]">
                {badge}
              </span>
            )}
          </div>
          <div data-rise className={cn(flip && "lg:order-1")}>
            <Chip>{chip}</Chip>
            <h2 className="vx-h2 mt-6 text-balance">{title}</h2>
            {lead && <p className="vx-lead mt-5">{lead}</p>}
            {points && (
              <ul className="mt-8 flex flex-col gap-3">
                {points.map((b) => (
                  <li key={b} className="vx-card flex items-start gap-4 p-5">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full vx-fill-hot">
                      <Check weight="bold" className="h-4 w-4 text-[color:var(--vx-text)]" />
                    </span>
                    <span className="text-[16px] leading-[1.5] tracking-[-0.01em]">{b}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Container>
    </Section>
  );
}

/** The band of numbered steps, on the ink panel. */
export function VxSteps({
  chip,
  title,
  lead,
  steps,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  steps: { t: string; b: string }[];
}) {
  return (
    <Section className="px-3">
      <div className="vx-panel vx-panel-deep px-5 py-20 sm:px-10 md:py-24">
        <Container className="!px-0">
          <div data-rise className="max-w-[720px]">
            <Chip tone="dark">{chip}</Chip>
            <h2 className="vx-h2 mt-6 text-balance">{title}</h2>
            {lead && <p className="vx-lead mt-5 max-w-[56ch] !text-[color:var(--vx-muted)]">{lead}</p>}
          </div>
          <div
            data-rise
            className={cn(
              "mt-14 grid gap-4 sm:grid-cols-2",
              steps.length >= 5 ? "lg:grid-cols-5" : steps.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3",
            )}
          >
            {steps.map((s, i) => (
              <div key={s.t} className="flex flex-col rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-fill)] p-6">
                <span className="flex h-7 w-10 items-center justify-center rounded-full vx-fill-hot text-[13px] font-semibold text-[color:var(--vx-text)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-6 text-[19px] font-medium leading-[1.2] tracking-[-0.02em]">{s.t}</h3>
                <p className="vx-body-s mt-3 !text-[color:var(--vx-muted)]">{s.b}</p>
              </div>
            ))}
          </div>
        </Container>
      </div>
    </Section>
  );
}

/** The questions, as a column of cards that open. */
export function VxFaq({
  chip = "Questions",
  title,
  lead,
  items,
}: {
  chip?: string;
  title: ReactNode;
  lead?: ReactNode;
  items: { q: string; a: string }[];
}) {
  /* swarm-ai.framer.website: the label and the title held on the left, the
     questions ruled on the right, a plus that turns into a minus. */
  return (
    <section className="py-24 md:py-36">
      <Container className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <div>
          <div className="lg:sticky lg:top-28">
            <p className="vx-label text-[color:var(--vx-muted)]">{chip}</p>
            <h2 className="mt-5 max-w-[12ch] text-[clamp(36px,4vw,56px)] font-normal leading-[1.04] tracking-[-0.03em]">{title}</h2>
            {lead && <p className="mt-5 max-w-[36ch] text-[15px] leading-[1.5] text-[color:var(--vx-muted)]">{lead}</p>}
          </div>
        </div>
        <div data-rise className="border-t border-[color:var(--vx-line)]">
          {items.map((f, i) => (
            <details
              key={f.q}
              open={i === 0}
              className="group border-b border-[color:var(--vx-line)] py-5 [&_summary::-webkit-details-marker]:hidden"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6">
                <span className="text-[17px] tracking-[-0.01em]">{f.q}</span>
                <span className="relative h-4 w-4 shrink-0" aria-hidden>
                  <span className="absolute inset-x-0 top-1/2 h-[1.5px] -translate-y-1/2 bg-[color:var(--vx-text)]" />
                  <span className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-[color:var(--vx-text)] transition-transform duration-300 group-open:scale-y-0" />
                </span>
              </summary>
              <p className="mt-3 max-w-[62ch] text-[15px] leading-[1.55] text-[color:var(--vx-muted)]">{f.a}</p>
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}

/** A grid of article cards. */
export function VxPosts({
  chip = "Blog",
  title,
  lead,
  posts,
}: {
  chip?: string;
  title: ReactNode;
  lead?: ReactNode;
  posts: { slug: string; title: string; excerpt: string; date: string; category: string; cover: readonly [string, string] | string[] }[];
}) {
  return (
    <Section>
      <Container>
        <Head align="split" chip={chip} title={title} lead={lead} />
        <div className="mt-14 grid gap-x-5 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
          {posts.map((p, i) => (
            <PostTile key={p.slug} post={p} dark={i % 3 === 1} date={formatDate(p.date)} />
          ))}
        </div>
      </Container>
    </Section>
  );
}

/** A row of figures, in the shape the product pages already carry. */
export function VxStats({
  chip = "In numbers",
  title,
  lead,
  stats,
}: {
  chip?: string;
  title: ReactNode;
  lead?: ReactNode;
  stats: { value: number | string; prefix?: string; suffix?: string; label: string }[];
}) {
  const tones = ["soft", "brand", "deep", "accent"] as const;
  return (
    <Section>
      <Container>
        <Head align="split" chip={chip} title={title} lead={lead} />
        <div data-rise className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.slice(0, 4).map((s, i) => {
            const tone = tones[i % tones.length]!;
            return (
              <Card key={s.label} tone={tone} className="flex flex-col p-7">
                <p
                  className={cn(
                    "text-[52px] font-light leading-none tracking-[-0.03em]",
                  )}
                >
                  {s.prefix}
                  {s.value}
                  {s.suffix}
                </p>
                <p
                  className={cn(
                    "vx-body mt-6",
                    tone === "deep" ? "!text-[color:var(--vx-muted)]" : tone === "brand" || tone === "accent" ? "!text-[color:var(--vx-muted)]" : "",
                  )}
                >
                  {s.label}
                </p>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}

/* ── Specs ────────────────────────────────────────────────────────────────
   A strip of label/value pairs, directly under an interior opening. It is
   the quickest honest thing a page can say: how long, where it runs, what is
   gated. The data already existed on every solution; nothing showed it. */
export function VxSpecs({ items }: { items: { label: string; value: string }[] }) {
  return (
    <Section className="!py-0">
      <Container>
        <div data-rise className="grid divide-y divide-[color:var(--vx-line)] border-y border-[color:var(--vx-line)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {items.map((m) => (
            <div key={m.label} className="px-0 py-8 sm:px-8 sm:first:pl-0 sm:last:pr-0">
              <p className="vx-label text-[color:var(--vx-muted)]">{m.label}</p>
              <p className="mt-3 text-[26px] font-medium leading-[1.15] tracking-[-0.035em]">{m.value}</p>
            </div>
          ))}
        </div>
      </Container>
    </Section>
  );
}

/* ── One run ──────────────────────────────────────────────────────────────
   The thing no competitor's site shows, because most of them cannot: a run
   that STOPS. The steps the collaborator took, then the line that is waiting
   for a person, in the accent, because that pause is the product. */
export function VxRun({
  agent,
  title,
  steps,
  waiting,
  facts,
  tone = "white",
}: {
  agent: string;
  title: string;
  steps: string[];
  waiting?: string;
  facts?: { head: string; label: string }[];
  tone?: "white" | "soft";
}) {
  return (
    <Card tone={tone} className="flex h-full flex-col p-7">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-full vx-fill-brand text-[13px] font-semibold text-[color:var(--vx-text)]">
          {agent.slice(0, 1)}
        </span>
        <span className="text-[15px] font-medium tracking-[-0.02em]">{agent}</span>
      </div>

      <h3 className="vx-h4 mt-6 text-balance">{title}</h3>

      <ol className="mt-6 flex flex-col gap-3">
        {steps.map((s) => (
          <li key={s} className="flex items-start gap-3 text-[15px] leading-[1.5]">
            <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--vx-deep)]">
              <Check weight="bold" className="h-3 w-3 text-[color:var(--vx-text)]" />
            </span>
            {s}
          </li>
        ))}
      </ol>

      {waiting && (
        <p className="mt-5 flex items-start gap-3 rounded-[16px] vx-fill-hot px-4 py-3.5 text-[15px] font-medium leading-[1.4] text-[color:var(--vx-text)]">
          <HandPalm weight="fill" className="mt-0.5 h-4 w-4 shrink-0" />
          {waiting}
        </p>
      )}

      {facts && (
        <dl className="mt-auto grid grid-cols-2 gap-5 border-t border-[color:var(--vx-line)] pt-7">
          {facts.map((f) => (
            <div key={f.head}>
              <dt className="text-[22px] font-medium leading-none tracking-[-0.035em]">{f.head}</dt>
              <dd className="vx-body-s mt-2">{f.label}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

/* ── One figure, held alone ───────────────────────────────────────────────
   Where a solution carries a measured number, it gets a band of its own
   rather than a card in a row: it is the only number on the page. */
export function VxProof({ figure, unit, label }: { figure: string; unit: string; label: string }) {
  return (
    <Section className="px-3">
      <div className="vx-panel vx-panel-brand px-5 py-16 sm:px-10 md:py-20">
        <Container className="!px-0">
          <div data-rise className="flex flex-col items-start gap-8 lg:flex-row lg:items-end lg:justify-between">
            <p className="flex items-baseline gap-3">
              <span className="text-[88px] font-medium leading-[0.85] tracking-[-0.05em] text-[color:var(--vx-hot-ink)] md:text-[120px]">
                {figure}
              </span>
              <span className="vx-h3 text-[color:var(--vx-muted)]">{unit}</span>
            </p>
            <p className="vx-lead max-w-[42ch] !text-[color:var(--vx-text)]">{label}</p>
          </div>
        </Container>
      </div>
    </Section>
  );
}

/* ── A timeline ───────────────────────────────────────────────────────────
   Dated entries with what each one brought, listed rather than run together
   into one line. Used by the story on About. */
export function VxTimeline({
  chip,
  title,
  lead,
  items,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  items: { time: string; title: string; points: string[] }[];
}) {
  return (
    <Section>
      <Container>
        <Head align="split" chip={chip} title={title} lead={lead} />
        <ol data-rise className="mt-14 flex flex-col">
          {items.map((it, i) => (
            <li
              key={it.time + it.title}
              className="grid gap-5 border-t border-[color:var(--vx-line)] py-9 lg:grid-cols-[170px_1fr_1.4fr] lg:gap-10"
            >
              <p className="vx-label text-[color:var(--vx-brand)]">{it.time}</p>
              <h3 className="vx-h4 text-balance">{it.title}</h3>
              <ul className="flex flex-col gap-2.5">
                {it.points.map((p) => (
                  <li key={p} className="flex items-start gap-3 text-[15px] leading-[1.55] text-[color:var(--vx-muted)]">
                    <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--vx-fill-3)]" />
                    {p}
                  </li>
                ))}
              </ul>
              {i === items.length - 1 && <span className="sr-only">End of the story so far</span>}
            </li>
          ))}
        </ol>
      </Container>
    </Section>
  );
}

/* ── What a collaborator is made of ───────────────────────────────────────
   Three texts, each shown WITH the lines it actually holds. The sample rows
   were already written; nothing displayed them, and they are the most
   concrete thing the product page can show. */
export function VxMadeOf({
  chip,
  title,
  lead,
  items,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  items: { title: string; body: string; sample: string[] }[];
}) {
  return (
    <Section className="bg-[color:var(--vx-soft)]">
      <Container>
        <Head chip={chip} title={title} lead={lead} />
        <div data-rise className="mt-14 grid gap-5 lg:grid-cols-3">
          {items.map((it, i) => {
            const lit = i === 1;
            return (
              <Card
                key={it.title}
                tone={lit ? "brand" : "white"}
                className="vx-card-lift relative flex flex-col overflow-hidden p-8"
              >
                {/* Le chiffre en filigrane, au pied : l'ordre de la serie se
                    lit avant les titres. */}
                <span aria-hidden className="vx-ghost">{String(i + 1).padStart(2, "0")}</span>

                <h3 className="vx-h4 relative">{it.title}</h3>
                <p className={cn("vx-body relative mt-4", lit && "!text-[color:var(--vx-muted)]")}>{it.body}</p>

                {/* L'extrait se pose sur une FEUILLE : des lignes qui se
                    suivent, separees par un filet. Elles viennent d'un vrai
                    document, elles doivent en avoir l'air. */}
                <div className="relative mt-auto pt-8">
                  <p className={cn(
                    "vx-label mb-3 flex items-center gap-2",
                    lit ? "!text-[color:var(--vx-hot-ink)]" : "text-[color:var(--vx-muted)]",
                  )}>
                    <span aria-hidden className={cn("h-1 w-1 rounded-full", lit ? "vx-fill-hot" : "vx-fill-brand")} />
                    Sample lines
                  </p>
                  <ul className="vx-sheet">
                    {it.sample.map((row, k) => (
                      <li
                        key={row}
                        className={cn(
                          "flex items-baseline gap-3 px-4 py-3 text-[14px] leading-[1.45]",
                          lit ? "text-[color:var(--vx-text)]" : "text-[color:var(--vx-text)]",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "shrink-0 font-mono text-[11px] tabular-nums",
                            lit ? "text-[color:var(--vx-quiet)]" : "text-[color:var(--vx-ghost)]",
                          )}
                        >
                          {String(k + 1).padStart(2, "0")}
                        </span>
                        {row}
                      </li>
                    ))}
                  </ul>
                </div>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}

/* ── The scene ────────────────────────────────────────────────────────────
   A full-bleed painted landscape with the words laid over it: a title, a
   line, the mark, and three columns at the foot. It is the one place on the
   site that stops explaining and just sets a horizon — and it is the only
   section with no card, no border and no fill. */
export function VxScene({
  title,
  lead,
  columns,
}: {
  title: ReactNode;
  lead?: ReactNode;
  columns: { title: string; body: string }[];
}) {
  return (
    <section className="px-3">
      <div
        className="vx-panel relative flex min-h-[760px] flex-col bg-[color:var(--vx-deep)] bg-cover bg-center px-5 pb-14 pt-24 sm:px-8 md:min-h-[calc(100vh-24px)] md:pb-20 md:pt-32"
        style={{ backgroundImage: "url(/marketing/scene.webp)" }}
      >
        {/* The night is poured over the top of the picture so the words have
            something to sit on, thins through the middle where the aurora
            should be seen, and closes again at the foot. */}
        <span
          aria-hidden
          className="absolute inset-0 bg-[linear-gradient(180deg,rgba(4,8,18,0.88)_0%,rgba(4,8,18,0.66)_22%,rgba(5,10,22,0.34)_46%,rgba(5,10,22,0.3)_62%,rgba(4,8,18,0.6)_84%,rgba(3,6,14,0.88)_100%)]"
        />
        <Container className="relative flex flex-1 flex-col">
          <div data-rise className="mx-auto max-w-[760px] text-center text-[color:var(--vx-text)]">
            <h2 className="vx-h2 text-balance">{title}</h2>
            {lead && <p className="vx-lead mx-auto mt-5 max-w-[52ch] text-pretty !text-[color:var(--vx-text)]">{lead}</p>}
          </div>

          {/* the mark, between the words and the columns */}
          <div data-rise className="mx-auto my-14 md:my-20">
            <Logo size={74} color="#ffffff" />
          </div>

          <div data-rise className="mt-auto grid gap-10 text-[color:var(--vx-text)] sm:grid-cols-3 sm:gap-8">
            {columns.map((c) => (
              <div key={c.title}>
                <p className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.02em]">
                  <Folder weight="regular" className="h-[18px] w-[18px] text-[color:var(--vx-hot-ink)]" />
                  {c.title}
                </p>
                <p className="mt-4 max-w-[30ch] text-[15px] leading-[1.55] text-[color:var(--vx-muted)]">{c.body}</p>
              </div>
            ))}
          </div>
        </Container>
      </div>
    </section>
  );
}
