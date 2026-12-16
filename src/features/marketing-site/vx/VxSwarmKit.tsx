import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { SWARM_RAMP, type SwarmShape, type SwarmTone } from "@/components/swarm/engine";
import { SwarmField } from "@/components/swarm/SwarmField";
import { useIconShape, type IconLike } from "@/components/swarm/iconShape";
import { cn } from "@/lib/utils";
import { Container } from "./VxKit";
import { useVxMode } from "./mode";

/* ══ The interior pages' blocks, on swarm-ai.framer.website (10/12/2026) ═════
   What the reference's interior pages are built from, each carrying our own
   content wherever it is used:

     a sticky dark panel whose strokes take a new shape at each step → a bento
     of light and dark cards → a title over a wave of pills → a dark panel of
     three large claims → a sticky dark card that draws the icon of the row
     under the cursor → a dark feature panel with a figure drawn in strokes →
     a row of ruled figures → light cards headed by a word drawn in strokes →
     a word drawn in strokes as a page title → a two-column FAQ.

   Every figure placed in these blocks by the pages is a count we can check or
   a sample that says it is one. */

export function useTone(): SwarmTone {
  const [mode] = useVxMode();
  return mode === "night" ? "dark" : "light";
}

/** How far a tall section has been scrolled through, 0 to 1. */
export function useScrollThrough(ref: RefObject<HTMLElement | null>) {
  const [prog, setProg] = useState(0);
  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const total = Math.max(1, r.height - window.innerHeight);
        setProg(Math.min(0.999, Math.max(0, -r.top / total)));
      });
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, [ref]);
  return prog;
}

/* ── Shapes ──────────────────────────────────────────────────────────────── */

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
};

/** Lines of text, as a document reads before anyone has touched it. */
export const LINES: SwarmShape = {
  kind: "mask",
  key: "lines",
  draw: (ctx, s) => {
    const rows = [
      [0.1, 0.42], [0.1, 0.62], [0.16, 0.5], [0.16, 0.7], [0.1, 0.34],
      [0.22, 0.56], [0.16, 0.44], [0.1, 0.66], [0.16, 0.38],
    ];
    rows.forEach(([x, w], i) => {
      const y = s * (0.14 + i * 0.085);
      roundRect(ctx, s * x, y, s * w, s * 0.035, s * 0.018);
      if (i % 3 === 1) roundRect(ctx, s * (x + w + 0.03), y, s * 0.14, s * 0.035, s * 0.018);
    });
  },
};

/** A grid of tiles: one mission split into steps that run side by side. */
export const TILES: SwarmShape = {
  kind: "mask",
  key: "tiles",
  draw: (ctx, s) => {
    const n = 6, m = 4, g = s * 0.035, w = (s * 0.9 - g * (n - 1)) / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) roundRect(ctx, s * 0.05 + i * (w + g), s * 0.2 + j * (w + g), w, w, w * 0.22);
  },
};

export const CHECK: SwarmShape = {
  kind: "mask",
  key: "check",
  draw: (ctx, s) => {
    ctx.lineWidth = s * 0.17;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.16, s * 0.52);
    ctx.lineTo(s * 0.4, s * 0.76);
    ctx.lineTo(s * 0.84, s * 0.26);
    ctx.stroke();
  },
};

/** A page with its corner folded: the work handed back. */
export const DOC: SwarmShape = {
  kind: "mask",
  key: "doc",
  draw: (ctx, s) => {
    const x = s * 0.22, y = s * 0.08, w = s * 0.56, h = s * 0.84, f = s * 0.16, lw = s * 0.06;
    ctx.lineWidth = lw;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - f, y);
    ctx.lineTo(x + w, y + f);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.stroke();
    for (let i = 0; i < 4; i++) roundRect(ctx, x + s * 0.09, y + s * (0.3 + i * 0.12), s * (i === 3 ? 0.22 : 0.38), s * 0.04, s * 0.02);
  },
};

/** A shield: the rules a collaborator works inside. */
export const SHIELD: SwarmShape = {
  kind: "mask",
  key: "shield",
  draw: (ctx, s) => {
    ctx.lineWidth = s * 0.08;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.08);
    ctx.lineTo(s * 0.84, s * 0.2);
    ctx.bezierCurveTo(s * 0.84, s * 0.58, s * 0.72, s * 0.8, s * 0.5, s * 0.92);
    ctx.bezierCurveTo(s * 0.28, s * 0.8, s * 0.16, s * 0.58, s * 0.16, s * 0.2);
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = s * 0.07;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.36, s * 0.5);
    ctx.lineTo(s * 0.46, s * 0.6);
    ctx.lineTo(s * 0.65, s * 0.38);
    ctx.stroke();
  },
};

export const ENVELOPE: SwarmShape = {
  kind: "mask",
  key: "envelope",
  draw: (ctx, s) => {
    roundRect(ctx, s * 0.08, s * 0.22, s * 0.84, s * 0.56, s * 0.06);
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineWidth = s * 0.05;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.1, s * 0.25);
    ctx.lineTo(s * 0.5, s * 0.56);
    ctx.lineTo(s * 0.9, s * 0.25);
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  },
};

/* Phosphor icons drawn in strokes: the hook lives with the engine, so the app
   can use it too. */
export { useIconShape };

/* ── Small parts ─────────────────────────────────────────────────────────── */

export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("vx-label text-[color:var(--vx-muted)]", className)}>{children}</p>;
}

export function ScatterPill({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-[38px] items-center gap-2.5 rounded-full bg-[#f1f2f6] px-4 text-[14px] font-medium text-[#0b0c13] transition-transform active:scale-95",
        className,
      )}
    >
      <span className="h-2 w-2 rounded-full bg-[color:var(--vx-hot)]" aria-hidden />
      Press to scatter
    </button>
  );
}

/** A mono chip whose first word takes a colour from the ramp. */
export function StatChip({ value, label, i = 0 }: { value: ReactNode; label: string; i?: number }) {
  return (
    <span className="vx-label inline-flex items-center gap-1.5 rounded-full bg-[color:var(--vx-fill-2)] px-2.5 py-1 normal-case text-[color:var(--vx-muted)]">
      <span style={{ color: SWARM_RAMP[i % SWARM_RAMP.length] }}>{value}</span>
      {label}
    </span>
  );
}

/** The reference's section head: a mono label and a title on the left, a
    grey line and actions across from it. */
export function SplitHead({
  label,
  title,
  lead,
  actions,
  className,
}: {
  label?: string;
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-end lg:gap-16", className)}>
      <div>
        {label && <Label>{label}</Label>}
        <h2 data-rise className={cn("max-w-[16ch] text-[clamp(40px,4.6vw,66px)] font-normal leading-[1.02] tracking-[-0.03em]", label && "mt-5")}>
          {title}
        </h2>
      </div>
      {(lead || actions) && (
        <div data-rise className="lg:pb-2">
          {lead && <p className="max-w-[44ch] text-[16px] leading-[1.5] text-[color:var(--vx-muted)]">{lead}</p>}
          {actions && <div className="mt-6 flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
    </div>
  );
}

/* ── The sticky dark story ───────────────────────────────────────────────── */

export type SwarmStep = { title: string; body: string; shape: SwarmShape };

/** A dark panel held on screen while the page scrolls through it; the strokes
    take a new shape at each step, and a pill throws them apart. */
export function SwarmSteps({
  steps,
  chips,
  id,
  bare,
  label,
}: {
  steps: SwarmStep[];
  chips?: { value: ReactNode; label: string }[];
  id?: string;
  /** On the page's own ground, without the dark panel or the pill: the
      reference's "How we work". */
  bare?: boolean;
  /** A mono line over the steps. */
  label?: string;
}) {
  const pageTone = useTone();
  const ref = useRef<HTMLElement>(null);
  const prog = useScrollThrough(ref);
  const [burst, setBurst] = useState(0);
  const step = Math.min(steps.length - 1, Math.floor(prog * steps.length));
  const cur = steps[step];
  return (
    <section id={id} ref={ref} className={cn("relative", !bare && "px-3 sm:px-5")} style={{ height: `${steps.length * 90 + 10}vh` }}>
      <div className={cn("sticky", bare ? "top-0 h-[100svh]" : "top-3 h-[calc(100svh-24px)]")}>
        <div className={cn("relative h-full", !bare && "vx-dark vx-panel bg-[color:var(--vx-page)]")}>
          <SwarmField
            shape={cur.shape}
            tone={bare ? pageTone : "dark"}
            density={cur.shape.kind === "flow" ? 0.0065 : 0.0062}
            maxCount={11000}
            free={0.1}
            scatter={burst}
            fit={{ x: 0.66, y: 0.5, w: 0.44, h: 0.62 }}
          />
          <div className={cn("relative flex h-full flex-col justify-center", bare ? "mx-auto max-w-[1440px] px-5 sm:px-9" : "px-7 sm:px-14")}>
            {label && <Label className="absolute left-5 top-24 sm:left-9">{label}</Label>}
            <div className="relative min-h-[280px] max-w-[440px]">
              {steps.map((s, i) => (
                <div
                  key={s.title}
                  aria-hidden={i !== step}
                  className={cn(
                    "absolute inset-x-0 top-0 transition-all duration-700 ease-out",
                    i === step ? "translate-y-0 opacity-100" : i < step ? "-translate-y-6 opacity-0" : "translate-y-6 opacity-0",
                  )}
                >
                  <h3 className="text-[clamp(56px,6.4vw,92px)] font-normal leading-[0.96] tracking-[-0.04em]">{s.title}</h3>
                  <p className="mt-6 max-w-[38ch] text-[17px] leading-[1.45] text-[color:var(--vx-muted)]">{s.body}</p>
                </div>
              ))}
            </div>
            {!bare && (
              <ScatterPill onClick={() => setBurst((b) => b + 1)} className="absolute right-7 top-7 sm:left-[46%] sm:right-auto sm:top-[22%]" />
            )}
            <div className="absolute inset-x-7 bottom-6 flex flex-wrap items-center justify-between gap-4 sm:inset-x-14">
              <div className="vx-label flex items-center gap-3.5 text-[color:var(--vx-muted)]">
                <span className="tabular-nums">
                  {step + 1} of {steps.length}
                </span>
                <span className="relative h-[2px] w-[120px] rounded-full bg-[color:var(--vx-fill-2)] sm:w-[160px]">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-[color:var(--vx-text)]" style={{ width: `${prog * 100}%` }} />
                </span>
              </div>
              {chips && (
                <div className="hidden flex-wrap gap-2 md:flex">
                  {chips.map((c, i) => (
                    <StatChip key={c.label} value={c.value} label={c.label} i={i} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── The bento ───────────────────────────────────────────────────────────── */

export function BentoCard({
  label,
  title,
  body,
  children,
  dark,
  className,
}: {
  label: string;
  title: string;
  body: string;
  children?: ReactNode;
  dark?: boolean;
  className?: string;
}) {
  return (
    <div
      data-rise
      className={cn(
        "flex flex-col rounded-[22px] p-4 sm:p-5",
        dark ? "vx-dark bg-[color:var(--vx-page)]" : "border border-[color:var(--vx-line)] bg-[color:var(--vx-card)]",
        className,
      )}
    >
      <div className="min-h-[150px] flex-1">{children}</div>
      <div className="px-1 pt-5">
        <Label className="text-[color:var(--vx-quiet)]">{label}</Label>
        <h3 className="mt-2 text-[20px] font-normal tracking-[-0.02em]">{title}</h3>
        <p className="mt-1.5 max-w-[52ch] text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">{body}</p>
      </div>
    </div>
  );
}

/** The platform's bento: where it runs, budgets, replays, approvals, the log.
    Every figure in it is sample data and the label says so. */
export function SwarmBento({ title, lead }: { title: ReactNode; lead: ReactNode }) {
  const places = [
    { name: "Our cloud", where: "eu-west", state: "Running", n: "3", unit: "collaborators" },
    { name: "Your cloud", where: "your VPC", state: "Running", n: "5", unit: "collaborators" },
    { name: "Your model", where: "OpenAI-compatible", state: "Ready", n: "1", unit: "endpoint" },
  ];
  const bars = [4, 7, 5, 9, 6, 12, 8, 14, 10, 6, 16, 9, 7, 11, 5, 8, 13, 6, 4, 9, 7, 5, 10, 6];
  const log = [
    ["09:41:12", "ledger.read", "312 rows"],
    ["09:41:19", "po.match", "418 lines"],
    ["09:42:03", "note.draft", "3 gaps"],
    ["09:42:05", "approval.wait", "credit note"],
  ];
  return (
    <section className="py-24 md:py-36">
      <Container>
        <SplitHead label="Features" title={title} lead={lead} />
        <div className="mt-12 grid gap-3 lg:grid-cols-3">
          <BentoCard
            dark
            className="lg:col-span-2"
            label="Where it runs"
            title="In our cloud or in yours"
            body="The same runtime on both, with single sign-on on yours and prompts that can stay on a model endpoint you host."
          >
            <div className="grid gap-2 sm:grid-cols-3">
              {places.map((p) => (
                <div key={p.name} className="rounded-[14px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-4">
                  <p className="vx-label flex items-center gap-1.5 text-[color:var(--vx-quiet)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--vx-go)]" aria-hidden />
                    {p.state}
                  </p>
                  <p className="mt-2 text-[17px]">{p.name}</p>
                  <p className="vx-label text-[color:var(--vx-quiet)]">{p.where}</p>
                  <p className="mt-6 flex items-baseline gap-1.5">
                    <span className="text-[24px] tracking-[-0.02em]">{p.n}</span>
                    <span className="vx-label text-[color:var(--vx-quiet)]">{p.unit}</span>
                  </p>
                </div>
              ))}
            </div>
          </BentoCard>
          <BentoCard label="Budgets" title="Caps that hold" body="A budget per run and per month. When it is spent, the run stops and tells you why.">
            <div className="rounded-[14px] bg-[color:var(--vx-soft)] p-4">
              <Label className="text-[color:var(--vx-quiet)]">This month, sample</Label>
              <p className="mt-2 flex items-baseline gap-2">
                <span className="text-[34px] leading-none tracking-[-0.03em]">41,200</span>
                <span className="vx-label text-[color:var(--vx-quiet)]">of 60,000 credits</span>
              </p>
              <div className="mt-4 h-[5px] rounded-full bg-[color:var(--vx-fill-2)]">
                <div className="h-full w-[69%] rounded-full bg-[color:var(--vx-hot)]" />
              </div>
              <p className="vx-label mt-3 text-[color:var(--vx-quiet)]">Run 0417 stopped at its 800-credit cap</p>
            </div>
          </BentoCard>
          <BentoCard label="Replays" title="Every run, replayable" body="Open any run and step through it call by call: what it read, what it wanted, what it got.">
            <div className="flex h-[150px] items-end gap-[3px] rounded-[14px] bg-[color:var(--vx-soft)] p-4">
              {bars.map((h, i) => (
                <span
                  key={i}
                  className={cn("flex-1 rounded-[2px]", i < 14 ? "bg-[color:var(--vx-text)]" : "bg-[color:var(--vx-fill-3)]")}
                  style={{ height: `${h * 6}%` }}
                />
              ))}
            </div>
          </BentoCard>
          <BentoCard label="Approvals" title="You stay in the loop" body="Every write, send, deletion or payment waits for a person to approve the exact call.">
            <div className="rounded-[14px] bg-[color:var(--vx-soft)] p-4">
              <Label className="text-[color:var(--vx-quiet)]">Finance collaborator asks</Label>
              <p className="mt-2 text-[15px] leading-[1.35]">Post a credit note of €1,204.00 against PO 4471?</p>
              <div className="mt-4 flex gap-2">
                <span className="rounded-full bg-[color:var(--vx-inv)] px-3 py-1 text-[13px] text-[color:var(--vx-on-inv)]">Approve</span>
                <span className="rounded-full border border-[color:var(--vx-line-2)] px-3 py-1 text-[13px]">Decline</span>
              </div>
            </div>
          </BentoCard>
          <BentoCard label="Audit log" title="Every call on the record" body="Arguments, result and duration for each call, exportable as a file for whoever asks.">
            <ul className="vx-mono flex flex-col gap-2 rounded-[14px] bg-[color:var(--vx-soft)] p-4 text-[12px] text-[color:var(--vx-muted)]">
              {log.map(([t, call, out]) => (
                <li key={t} className="flex justify-between gap-3">
                  <span className="text-[color:var(--vx-quiet)]">{t}</span>
                  <span className="flex-1 truncate text-[color:var(--vx-text)]">{call}</span>
                  <span>{out}</span>
                </li>
              ))}
            </ul>
          </BentoCard>
        </div>
      </Container>
    </section>
  );
}

/* ── A title over a wave of pills ────────────────────────────────────────── */

export function SwarmPills({
  label,
  title,
  lead,
  names,
  actions,
}: {
  label: string;
  title: ReactNode;
  lead: ReactNode;
  names: string[];
  actions?: ReactNode;
}) {
  return (
    <section className="overflow-hidden py-24 md:py-36">
      <Container>
        <SplitHead label={label} title={title} lead={lead} actions={actions} />
      </Container>
      <ul className="mx-auto mt-14 flex max-w-[1440px] flex-wrap justify-center gap-x-6 gap-y-10 px-5 sm:flex-nowrap sm:justify-between sm:px-9">
        {names.map((n, i) => (
          <li
            key={n}
            className="vx-bob shrink-0"
            style={{ animationDelay: `${-i * 0.42}s`, marginTop: `${Math.round(Math.sin(i * 1.7) * 26 + 26)}px` }}
          >
            <span className="inline-flex h-[40px] items-center rounded-full border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] px-4 text-[14px] font-medium">
              {n}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── A dark panel of three large claims ──────────────────────────────────── */

export function SwarmTrio({
  label,
  title,
  lead,
  items,
}: {
  label: string;
  title: ReactNode;
  lead: ReactNode;
  items: { big: string; body: string }[];
}) {
  return (
    <section className="px-3 sm:px-5">
      <div className="vx-dark vx-panel relative overflow-hidden bg-[color:var(--vx-page)]">
        <SwarmField tone="dark" density={0.0016} />
        <div className="relative px-7 py-14 sm:px-14 sm:py-[70px]">
          <SplitHead label={label} title={title} lead={lead} />
          <div className="mt-16 grid gap-10 border-t border-[color:var(--vx-line)] pt-10 md:grid-cols-3 md:gap-8">
            {items.map((it) => (
              <div key={it.big}>
                <p className="text-[clamp(36px,3.6vw,52px)] leading-none tracking-[-0.035em]">{it.big}</p>
                <p className="mt-4 max-w-[34ch] text-[15px] leading-[1.45] text-[color:var(--vx-muted)]">{it.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── The sticky card that draws the row under the cursor ─────────────────── */

export type IndexRow = {
  key: string;
  icon: IconLike;
  name: string;
  line: string;
  stat?: string;
  statLabel?: string;
  tag?: string;
  to?: string;
};

export function IconCard({ row, caption, count }: { row: IndexRow; caption: string; count: string }) {
  const shape = useIconShape(row.key, row.icon, TILES);
  return (
    <div className="vx-dark relative aspect-square w-full overflow-hidden rounded-[22px] bg-[color:var(--vx-page)]">
      <SwarmField tone="dark" shape={shape} density={0.011} maxCount={5200} free={0.12} fit={{ x: 0.5, y: 0.48, w: 0.6, h: 0.6 }} />
      <div className="vx-label absolute inset-x-5 bottom-4 flex justify-between text-[color:var(--vx-quiet)]">
        <span>{caption}</span>
        <span>{count}</span>
      </div>
    </div>
  );
}

/** A list of rows beside a sticky dark card; the card's strokes draw the
    icon of the row the cursor is on (or the first one). */
export function SwarmIndex({ rows, caption, count }: { rows: IndexRow[]; caption: string; count: string }) {
  const [on, setOn] = useState(0);
  const row = rows[on] ?? rows[0];
  return (
    <section className="pb-24 md:pb-36">
      <Container className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-12">
        <div className="hidden lg:block">
          <div className="sticky top-24">
            <IconCard row={row} caption={caption} count={count} />
          </div>
        </div>
        <ul className="border-t border-[color:var(--vx-line)]">
          {rows.map((r, i) => {
            const Icon = r.icon;
            const inner = (
              <>
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[color:var(--vx-soft)]">
                  <Icon size={17} weight="bold" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-3">
                    <span className="text-[clamp(24px,2.2vw,30px)] leading-[1.1] tracking-[-0.025em]">{r.name}</span>
                    {r.tag && <span className="vx-label rounded-full bg-[color:var(--vx-fill-2)] px-2 py-0.5 text-[color:var(--vx-muted)]">{r.tag}</span>}
                  </span>
                  <span className="mt-1 block text-[14px] text-[color:var(--vx-muted)]">{r.line}</span>
                </span>
                {r.stat && (
                  <span className="hidden text-right sm:block">
                    <span className="block text-[14px] font-medium tabular-nums">{r.stat}</span>
                    {r.statLabel && <span className="vx-label block text-[color:var(--vx-quiet)]">{r.statLabel}</span>}
                  </span>
                )}
                <ArrowRightIcon size={18} className="shrink-0 transition-transform group-hover:translate-x-1" />
              </>
            );
            const cls = cn(
              "group flex items-center gap-4 border-b border-[color:var(--vx-line)] py-5 transition-colors",
              i === on && "lg:text-[color:var(--vx-text)]",
            );
            return (
              <li key={r.key} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)}>
                {r.to ? (
                  <Link to={r.to} className={cls}>
                    {inner}
                  </Link>
                ) : (
                  <div className={cls}>{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}

/* ── A dark feature panel with a figure drawn in strokes ─────────────────── */

export function SwarmFeature({
  glyph,
  tags,
  title,
  body,
  foot,
}: {
  glyph: string;
  tags: string[];
  title: ReactNode;
  body: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <section className="px-3 sm:px-5">
      <div className="vx-dark vx-panel relative grid min-h-[560px] overflow-hidden bg-[color:var(--vx-page)] lg:grid-cols-2">
        <div className="relative min-h-[300px]">
          <SwarmField
            tone="dark"
            shape={{ kind: "glyph", text: glyph, weight: 500 }}
            density={0.014}
            maxCount={9000}
            free={0.08}
            fit={{ x: 0.5, y: 0.5, w: 0.86, h: 0.6 }}
          />
        </div>
        <div className="relative flex flex-col justify-center px-7 py-12 sm:px-14">
          <div className="flex flex-wrap gap-2">
            {tags.map((t, i) => (
              <span
                key={t}
                className={cn(
                  "vx-label rounded-full px-2.5 py-1",
                  i === 0 ? "bg-[color:var(--vx-inv)] text-[color:var(--vx-on-inv)]" : "bg-[color:var(--vx-fill-2)] text-[color:var(--vx-muted)]",
                )}
              >
                {t}
              </span>
            ))}
          </div>
          <h2 className="mt-6 max-w-[16ch] text-[clamp(32px,3.4vw,48px)] font-normal leading-[1.05] tracking-[-0.03em]">{title}</h2>
          <div className="mt-5 max-w-[46ch] text-[16px] leading-[1.5] text-[color:var(--vx-muted)]">{body}</div>
          {foot && <div className="mt-10">{foot}</div>}
        </div>
      </div>
    </section>
  );
}

/* ── A row of ruled figures ──────────────────────────────────────────────── */

const COLS: Record<number, string> = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4" };

export function SwarmStatsRow({ items, className }: { items: { value: string; label: string }[]; className?: string }) {
  return (
    <div className={cn("grid gap-8 sm:grid-cols-2", COLS[items.length] ?? "lg:grid-cols-4", className)}>
      {items.map((it) => (
        <div key={it.label} data-rise className="border-t border-[color:var(--vx-line)] pt-6">
          <p className="text-[clamp(40px,3.8vw,56px)] leading-none tracking-[-0.04em] tabular-nums">{it.value}</p>
          <p className="vx-label mt-3 max-w-[30ch] normal-case text-[color:var(--vx-muted)]">{it.label}</p>
        </div>
      ))}
    </div>
  );
}

/* ── A tile headed by a word in strokes ──────────────────────────────────── */

export function GlyphTile({
  text,
  shape,
  dark,
  className,
  caption,
}: {
  text?: string;
  shape?: SwarmShape;
  dark?: boolean;
  className?: string;
  caption?: string;
}) {
  const tone = useTone();
  const t: SwarmTone = dark ? "dark" : tone;
  const sh: SwarmShape = shape ?? { kind: "glyph", text: text ?? "", weight: 500 };
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[16px]",
        dark ? "vx-dark bg-[color:var(--vx-page)]" : "bg-[color:var(--vx-soft)]",
        className,
      )}
    >
      <SwarmField tone={t} shape={sh} density={0.013} maxCount={4200} free={0.14} fit={{ x: 0.5, y: 0.5, w: 0.74, h: 0.56 }} />
      {caption && <span className="vx-label absolute bottom-3 left-4 text-[color:var(--vx-quiet)]">{caption}</span>}
    </div>
  );
}

/* ── A word in strokes, as a page title ──────────────────────────────────── */

export function SwarmTitle({ word, label, lead }: { word: string; label: ReactNode; lead: ReactNode }) {
  const tone = useTone();
  return (
    <section className="relative -mt-[70px] overflow-hidden pt-[70px]">
      <div className="relative h-[clamp(240px,30vw,440px)]">
        <SwarmField
          tone={tone}
          shape={{ kind: "glyph", text: word, weight: 500 }}
          density={0.012}
          maxCount={14000}
          free={0.12}
          fit={{ x: 0.5, y: 0.56, w: 0.78, h: 0.7 }}
        />
        <h1 className="sr-only">{word}</h1>
      </div>
      <Container className="relative grid gap-6 pb-12 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <p data-enter className="text-[clamp(26px,2.4vw,34px)] leading-[1.1] tracking-[-0.025em]">
          {label}
        </p>
        <p data-enter className="max-w-[44ch] text-[15px] leading-[1.5] text-[color:var(--vx-muted)]">
          {lead}
        </p>
      </Container>
    </section>
  );
}

/* ── A journal card ──────────────────────────────────────────────────────── */

/** Each category draws its own shape, so the shelf reads as a set. */
const CATEGORY_SHAPE: Record<string, SwarmShape> = {
  Governance: TILES,
  Security: SHIELD,
  Agents: { kind: "loop" },
  Adoption: { kind: "ring" },
  Engineering: LINES,
};

export type PostLike = { slug: string; title: string; excerpt: string; date: string; category: string };

export function postShape(category: string): SwarmShape {
  return CATEGORY_SHAPE[category] ?? { kind: "loop" };
}

export function PostTile({ post, dark, date }: { post: PostLike; dark?: boolean; date: string }) {
  return (
    <Link to={`/blog/${post.slug}`} data-rise className="group flex flex-col">
      <GlyphTile shape={postShape(post.category)} dark={dark} className="aspect-[16/10] transition-transform duration-300 group-hover:-translate-y-1" />
      <div className="mt-4 flex items-center gap-2.5">
        <span className="vx-label rounded-full bg-[color:var(--vx-fill-2)] px-2 py-0.5 text-[color:var(--vx-text)]">{post.category}</span>
        <span className="vx-label text-[color:var(--vx-quiet)]">{date}</span>
      </div>
      <h3 className="mt-3 text-[21px] leading-[1.2] tracking-[-0.02em] text-balance">{post.title}</h3>
      <p className="mt-2 line-clamp-2 text-[14px] leading-[1.5] text-[color:var(--vx-muted)]">{post.excerpt}</p>
    </Link>
  );
}
