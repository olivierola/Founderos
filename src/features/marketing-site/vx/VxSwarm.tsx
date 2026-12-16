import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRightIcon,
  CalendarCheckIcon,
  ChartLineUpIcon,
  CodeIcon,
  DatabaseIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  HeadsetIcon,
  MagnifyingGlassIcon,
  MegaphoneIcon,
  ReceiptIcon,
  ScalesIcon,
  ShieldCheckIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { BRAND_NAME } from "@/components/Logo";
import { SWARM_RAMP, type SwarmShape } from "@/components/swarm/engine";
import { SwarmField } from "@/components/swarm/SwarmField";
import { cn } from "@/lib/utils";
import { PROVIDERS } from "@/lib/providers";
import { saveHeroBrief } from "@/lib/heroBrief";
import { USE_CASES } from "../hn/useCases";
import { Btn, Container } from "./VxKit";
import { useVxMode } from "./mode";

/* ══ The home page, on swarm-ai.framer.website's plan (10/12/2026) ═══════════
   Its sections, in its order, with its motion, carrying our own product:

     the opening: a title, a line and two pills over a field of strokes that
     gather into a humanoid head that holds still and breathes, a ring parting it around the cursor, the name set
     edge to edge at the foot → a dark rounded panel where a sample run plays
     out over a flowing field, with a "Press to scatter" pill → a row of
     rounds that rise and fall like a wave → a statement lit word by word as
     it scrolls past → four sticky steps whose particles take a new shape at
     each one → two rings of particles, one per place to run it. The foot (a
     dark panel with its own call to action) comes from the shell.

   The run shown is a sample, and says so; nothing here is a customer or a
   measured result. */

function useTone() {
  const [mode] = useVxMode();
  return mode === "night" ? "dark" : "light";
}

/* ── The opening ─────────────────────────────────────────────────────────── */

/** The strokes gather into a head and shoulders, held in a three-quarter view. */
const HEAD: SwarmShape = { kind: "head" };

export function SwarmHero() {
  const tone = useTone();
  return (
    <section className="relative -mt-[70px] flex min-h-[640px] flex-col overflow-hidden pt-[70px] md:h-[100svh] md:max-h-[980px]">
      <SwarmField
        shape={HEAD}
        tone={tone}
        density={0.014}
        maxCount={19000}
        free={0.06}
        tint={0.24}
        drift={1.4}
        roam
        ring={{ size: 0.2, width: 18, push: 15 }}
        fit={{ x: 0.5, y: 0.5, w: 0.5, h: 0.9 }}
      />
      <Container className="relative">
        <div className="flex flex-col justify-between gap-8 pt-4 lg:flex-row">
          <h1 data-enter style={{ animationDelay: "60ms" }} className="text-[clamp(40px,3.7vw,54px)] font-medium leading-[1.02] tracking-[-0.035em]">
            Collaborators that work.
            <br />
            You keep the last word.
          </h1>
          <div data-enter style={{ animationDelay: "160ms" }} className="max-w-[300px] lg:pt-1">
            <p className="text-[17px] leading-[1.45] text-[color:var(--vx-muted)]">
              {BRAND_NAME} runs always-on collaborators inside your own systems. They read where the data lives, stop in
              front of you before they change anything, and keep a trace of every call.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Btn to="/signup" variant="accent">Start for free</Btn>
              <Btn href="#run" variant="white">See a run</Btn>
            </div>
          </div>
        </div>
        <p data-enter style={{ animationDelay: "260ms" }} className="vx-label mt-24 hidden text-[color:var(--vx-muted)] md:block lg:mt-44">
          One stroke, one tool call
          <br />
          Run your cursor through them
        </p>
      </Container>
      {/* The question stands in front of the name (in the flow on small screens, where the name is small). */}
      <div className="relative mt-auto">
        <div className="relative z-[1] mx-auto mb-5 w-full px-5 md:absolute md:inset-x-0 md:top-1/2 md:mb-0 md:-translate-y-1/2">
          <HeroAsk />
        </div>
        <Giant />
      </div>
    </section>
  );
}

/** Jobs a first collaborator could take, shown in turn while the field is empty. */
const ASKS = [
  "Answer support tickets before 9am",
  "Chase unpaid invoices every Monday",
  "Brief me on every deal that moves",
  "Qualify the leads that land in the CRM",
  "Draft the weekly board update",
];

function prefersStill() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** The opening's call to action: name a job, then sign up with it (the onboarding starts from it). */
function HeroAsk() {
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (text || focused || prefersStill()) return;
    const id = window.setInterval(() => setAt((n) => (n + 1) % ASKS.length), 3200);
    return () => window.clearInterval(id);
  }, [text, focused]);
  // Le champ grandit avec le texte (et suit la largeur de l'écran), jusqu'à cinq lignes environ.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [text]);
  return (
    <form
      ref={form}
      data-enter
      style={{ animationDelay: "220ms" }}
      className="vx-ask"
      onSubmit={(e) => {
        e.preventDefault();
        saveHeroBrief(text);
        navigate("/signup");
      }}
    >
      <label htmlFor="vx-ask" className="sr-only">What should your first collaborator take off your plate?</label>
      <div className="vx-ask-field">
        <textarea
          ref={area}
          id="vx-ask"
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Entrée envoie, Maj+Entrée va à la ligne.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              form.current?.requestSubmit();
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={500}
          className="vx-ask-input"
        />
        {!text && <span key={at} aria-hidden className="vx-ask-hint">{ASKS[at]}</span>}
      </div>
      <div className="vx-ask-bar">
        <button type="submit" className="vx-ask-go" aria-label="Start with this job">
          <ArrowRightIcon weight="bold" className="h-[18px] w-[18px]" />
        </button>
      </div>
    </form>
  );
}

/** The name, set edge to edge at the foot of the opening. */
function Giant({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const word = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(200);
  useLayoutEffect(() => {
    const fit = () => {
      const b = box.current, w = word.current;
      if (!b || !w) return;
      const probe = 200;
      w.style.fontSize = probe + "px";
      const ratio = b.clientWidth / Math.max(1, w.scrollWidth);
      const next = Math.floor(probe * ratio * 0.995);
      w.style.fontSize = next + "px";
      setSize(next);
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (box.current) ro.observe(box.current);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} aria-hidden className={cn("pointer-events-none select-none overflow-hidden px-1", className)}>
      <span
        ref={word}
        className="vx-giant inline-block whitespace-nowrap text-[color:var(--vx-text)]"
        style={{ fontSize: size, marginBottom: -size * 0.04 }}
      >
        {BRAND_NAME.toUpperCase()}
      </span>
    </div>
  );
}

/* ── The run panel ───────────────────────────────────────────────────────── */

function useClock() {
  const [s, setS] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setS((v) => (v + 1) % 3600), 1000);
    return () => window.clearInterval(id);
  }, []);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function Float({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <div
      className={cn("rounded-[18px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-4 text-[color:var(--vx-text)]", className)}
      style={{ animation: `vx-float 7s ease-in-out ${-delay}s infinite` }}
    >
      {children}
    </div>
  );
}

export function SwarmRun() {
  const run = USE_CASES[0];
  const clock = useClock();
  const [burst, setBurst] = useState(0);
  const rows = [
    { label: "Invoices read", value: 312, w: 0.92 },
    { label: "Lines matched", value: 418, w: 0.62 },
    { label: "Gaps listed", value: 3, w: 0.34 },
    { label: "Writes waiting", value: 1, w: 0.12 },
  ];
  return (
    <section id="run" className="scroll-mt-20 px-3 sm:px-5 lg:px-[90px]">
      <div className="vx-dark vx-panel relative min-h-[760px] bg-[color:var(--vx-page)] md:h-[774px]">
        <SwarmField tone="dark" density={0.0052} scatter={burst} />
        <div className="relative px-6 pb-8 pt-10 sm:px-12 sm:pt-[70px] md:absolute md:inset-0">
          <p className="vx-label text-[color:var(--vx-quiet)]">Sample run, {run.agent.toLowerCase()}</p>
          <h2 className="vx-h2 mt-5 max-w-[17ch]">Watch one mission, call by call.</h2>

          <div className="pointer-events-none mt-10 grid gap-4 md:pointer-events-auto md:mt-0 md:block">
            <Float className="md:absolute md:right-12 md:top-[70px] md:w-[300px]" delay={1}>
              <p className="vx-label text-[color:var(--vx-quiet)]">ledger/credit-note, collaborator 0417</p>
              <pre className="vx-mono mt-3 whitespace-pre text-[12.5px] leading-[1.7] text-[color:var(--vx-muted)]">
{`credit_note({
`}<span className="text-[#ff6b6b]">{`-  amount: 1240.00,
`}</span><span className="text-[#3ddc97]">{`+  amount: 1204.00,
`}</span>{`   reason: "PO 4471 price",
`}<span className="text-[#3ddc97]">{`+  approved_by: null,
`}</span>{`})`}
              </pre>
            </Float>

            <Float className="md:absolute md:left-12 md:top-[330px] md:w-[220px]" delay={3}>
              <div className="flex items-center justify-between">
                <p className="vx-label text-[color:var(--vx-quiet)]">On this run</p>
                <span className="vx-label tabular-nums text-[color:var(--vx-quiet)]">{clock}</span>
              </div>
              <ul className="mt-3 flex flex-col gap-3">
                {rows.map((r) => (
                  <li key={r.label}>
                    <div className="flex items-center justify-between text-[14px]">
                      <span>{r.label}</span>
                      <span className="vx-mono text-[13px] font-medium">{r.value}</span>
                    </div>
                    <div className="mt-1.5 h-[3px] rounded-full bg-[color:var(--vx-fill-2)]">
                      <div className="h-full rounded-full bg-[color:var(--vx-text)]" style={{ width: `${r.w * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </Float>

            <Float className="md:absolute md:bottom-12 md:left-1/2 md:w-[540px] md:-translate-x-1/2" delay={5}>
              <p className="text-[17px] leading-[1.3]">{run.title}.</p>
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="vx-label inline-flex items-center gap-1.5 rounded-full bg-[color:var(--vx-fill-2)] px-2 py-1">
                  <span className="text-[color:var(--vx-orange)]">{run.steps.length + 1}</span> steps
                </span>
                <span className="vx-label flex items-center gap-1.5 text-[color:var(--vx-quiet)]">
                  <span className="vx-pulse h-1.5 w-1.5 rounded-full bg-[color:var(--vx-hot)]" aria-hidden />
                  {run.waiting}
                </span>
              </div>
            </Float>
          </div>

          <div className="mt-8 flex justify-center md:absolute md:left-1/2 md:top-[260px] md:mt-0 md:-translate-x-1/2">
            <button
              type="button"
              onClick={() => setBurst((b) => b + 1)}
              className="inline-flex h-[42px] items-center gap-2.5 rounded-full bg-[#f1f2f6] px-5 text-[15px] font-medium text-[#0b0c13] transition-transform active:scale-95"
            >
              <span className="h-2 w-2 rounded-full bg-[color:var(--vx-hot)]" aria-hidden />
              Press to scatter
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── The rounds ──────────────────────────────────────────────────────────── */

const KINDS = [
  { icon: ReceiptIcon, label: "Finance" },
  { icon: UsersThreeIcon, label: "HR and recruiting" },
  { icon: HeadsetIcon, label: "Support" },
  { icon: ChartLineUpIcon, label: "Sales" },
  { icon: ScalesIcon, label: "Legal" },
  { icon: MegaphoneIcon, label: "Marketing" },
  { icon: CodeIcon, label: "Engineering" },
  { icon: DatabaseIcon, label: "Data" },
  { icon: EnvelopeSimpleIcon, label: "Inbox" },
  { icon: CalendarCheckIcon, label: "Meetings" },
  { icon: FileTextIcon, label: "Documents" },
  { icon: ShieldCheckIcon, label: "Compliance" },
  { icon: MagnifyingGlassIcon, label: "Research" },
];

export function SwarmKinds() {
  return (
    <section className="overflow-hidden pb-32 pt-28 md:pt-[200px]">
      <Container className="vx-label flex justify-between text-[color:var(--vx-muted)]">
        <span>A collaborator for every desk</span>
        <Link to="/use-cases" className="hover:text-[color:var(--vx-text)]">
          See what each one takes on
        </Link>
      </Container>
      <ul className="mt-10 flex justify-center gap-6 sm:gap-9">
        {KINDS.map(({ icon: Icon, label }, i) => (
          <li
            key={label}
            title={label}
            className="vx-bob grid h-[70px] w-[70px] shrink-0 place-items-center rounded-full bg-[color:var(--vx-soft)] text-[color:var(--vx-text)] sm:h-[92px] sm:w-[92px]"
            style={{ animationDelay: `${-i * 0.38}s` }}
          >
            <Icon className="h-6 w-6" weight="regular" />
            <span className="sr-only">{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── The statement, lit word by word ─────────────────────────────────────── */

export function SwarmStatement({
  text = "A model answers questions. A collaborator that reads your systems, asks before it writes and keeps the record is a colleague.",
}: {
  text?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const words = text.split(" ");
  const [lit, setLit] = useState(0);
  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        const p = Math.min(1, Math.max(0, (vh * 0.82 - r.top) / (r.height + vh * 0.3)));
        setLit(Math.round(p * words.length));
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
  }, [words.length]);
  return (
    <section className="pb-32 pt-10 md:pb-48">
      <Container>
        <p
          ref={ref}
          className="max-w-[16ch] text-[clamp(40px,6.4vw,92px)] font-medium leading-[1.02] tracking-[-0.035em] sm:max-w-[24ch]"
          style={{ fontFamily: "var(--vx-display-font)" }}
        >
          {words.map((w, i) => (
            <span key={i} className={cn("vx-word", i < lit && "is-lit")}>
              {w}{" "}
            </span>
          ))}
        </p>
      </Container>
    </section>
  );
}

/* ── Four sticky steps, the particles taking a new shape at each ─────────── */

const CHECK: SwarmShape = {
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

const STEPS: { title: string; body: string; shape: SwarmShape }[] = [
  {
    title: "Read",
    body: "It starts where your data already lives: the ledger, the inbox, the CRM. Every read is a call you can open.",
    shape: { kind: "flow" },
  },
  {
    title: "Plan",
    body: "The mission splits into steps you can see before the first one runs, each with the tool it needs.",
    shape: { kind: "loop" },
  },
  {
    title: "Ask",
    body: "Before anything changes, it stops in front of you with what it wants to write and why.",
    shape: { kind: "glyph", text: "?", weight: 600 },
  },
  {
    title: "Done",
    body: "You approve, it writes, and the run keeps the record: arguments, result and duration of every call.",
    shape: CHECK,
  },
];

export function SwarmStory() {
  const tone = useTone();
  const ref = useRef<HTMLElement>(null);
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
  }, []);
  const step = Math.floor(prog * STEPS.length);
  const cur = STEPS[step];
  return (
    <section ref={ref} className="relative" style={{ height: `${STEPS.length * 100}vh` }}>
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <SwarmField
          shape={cur.shape}
          tone={tone}
          density={cur.shape.kind === "flow" ? 0.0075 : 0.0055}
          free={0.08}
          fit={{ x: 0.68, y: 0.52, w: 0.46, h: 0.7 }}
          className={cn(cur.shape.kind === "flow" && "[clip-path:inset(0_0_0_35%)]")}
        />
        <Container className="relative flex h-full flex-col justify-center">
          <div className="relative min-h-[260px] max-w-[470px]">
            {STEPS.map((s, i) => (
              <div
                key={s.title}
                className={cn(
                  "absolute inset-x-0 top-0 transition-all duration-700 ease-out",
                  i === step ? "translate-y-0 opacity-100" : i < step ? "-translate-y-6 opacity-0" : "translate-y-6 opacity-0",
                )}
                aria-hidden={i !== step}
              >
                <h3 className="text-[clamp(64px,8vw,115px)] font-medium leading-[0.94] tracking-[-0.045em]">{s.title}</h3>
                <p className="mt-6 text-[19px] leading-[1.4] text-[color:var(--vx-muted)]">{s.body}</p>
              </div>
            ))}
          </div>
          <div className="vx-label absolute bottom-7 left-5 flex items-center gap-3.5 text-[color:var(--vx-muted)] sm:left-9">
            <span className="tabular-nums">
              {step + 1} of {STEPS.length}
            </span>
            <span className="relative h-[2px] w-[180px] rounded-full bg-[color:var(--vx-fill-2)]">
              <span className="absolute inset-y-0 left-0 rounded-full bg-[color:var(--vx-text)]" style={{ width: `${prog * 100}%` }} />
            </span>
          </div>
        </Container>
      </div>
    </section>
  );
}

/* ── Two rings, one per place to run it ──────────────────────────────────── */

const RING: SwarmShape = { kind: "ring" };
/* Orange to pink, and pink to violet. */
const WARM = SWARM_RAMP.slice(0, 2);
const COLD = SWARM_RAMP.slice(1);

export function SwarmLand() {
  const tone = useTone();
  const places = [
    {
      ramp: WARM,
      label: "Free to start",
      title: "In our cloud",
      body: "Hand a first mission to one collaborator, in a workspace that is ready in minutes.",
      cta: <Btn to="/signup" variant="accent">Start free</Btn>,
    },
    {
      ramp: COLD,
      label: "For teams with their own rules",
      title: "In yours",
      body: "The same runtime on your own infrastructure, with single sign-on and every call on the record.",
      cta: <Btn to="/contact" variant="white">Talk to us</Btn>,
    },
  ];
  return (
    <section className="pb-10 pt-24 md:pt-40">
      <Container>
        <h2 data-rise className="max-w-[12ch] text-[clamp(40px,5.3vw,76px)] font-normal leading-[1.02] tracking-[-0.03em]">
          Where should it run?
        </h2>
      </Container>
      <div className="mx-auto mt-8 grid max-w-[1440px] md:grid-cols-2">
        {places.map((p) => (
          <div key={p.title} className="relative grid aspect-square max-h-[640px] w-full place-items-center">
            <SwarmField shape={RING} ramp={p.ramp} tone={tone} density={0.0062} free={0.05} fit={{ x: 0.5, y: 0.5, w: 0.92, h: 0.92 }} />
            <div className="relative max-w-[340px] px-6 text-center">
              <p className="vx-label text-[color:var(--vx-muted)]">{p.label}</p>
              <h3 className="mt-3 text-[clamp(32px,3vw,42px)] font-normal leading-[1.02] tracking-[-0.03em]">{p.title}</h3>
              <p className="mt-3 text-[17px] leading-[1.4] text-[color:var(--vx-muted)]">{p.body}</p>
              <div className="mt-6 flex justify-center">{p.cta}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ══ More of the page (10/12/2026, "rajoute plus de sections") ═══════════════
   In the same language: mono labels, Funnel Display figures, dark cards with
   their own strokes, hairlines, nothing invented. */

/* ── The strip of systems ────────────────────────────────────────────────── */

export function SwarmStrip() {
  const names = PROVIDERS.slice(0, 20).map((p) => p.name);
  const row = [...names, ...names];
  return (
    <section aria-label="Systems a collaborator works in" className="py-14">
      <Container className="vx-label flex justify-between text-[color:var(--vx-muted)]">
        <span>Works inside the systems you already run</span>
        <span>{PROVIDERS.length} connectors</span>
      </Container>
      <div className="mt-7 overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_10%,#000_90%,transparent)]">
        <ul className="vx-marquee flex w-max gap-16">
          {row.map((n, i) => (
            <li
              key={i}
              aria-hidden={i >= names.length}
              className="whitespace-nowrap text-[30px] font-medium tracking-[-0.03em] text-[color:var(--vx-quiet)]"
              style={{ fontFamily: "var(--vx-display-font)" }}
            >
              {n}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ── The figures, counted up as they arrive ──────────────────────────────── */

function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen] as const;
}

function CountUp({ to, suffix = "", run }: { to: number; suffix?: string; run: boolean }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 1400);
      setV(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, to]);
  return (
    <>
      {v}
      {suffix}
    </>
  );
}

export function SwarmFigures() {
  const [ref, seen] = useInView<HTMLDivElement>();
  const figures = [
    { to: PROVIDERS.length, suffix: "", label: "connectors a collaborator can be given, scope by scope" },
    { to: 0, suffix: "", label: "writes, sends or payments without a person approving the exact call" },
    { to: 100, suffix: "%", label: "of tool calls on the record: arguments, result and duration" },
  ];
  return (
    <section className="py-24 md:py-36">
      <Container>
        <p className="vx-label text-[color:var(--vx-muted)]">By construction, not by promise</p>
        <div ref={ref} className="mt-10 grid border-t border-[color:var(--vx-line)] md:grid-cols-3">
          {figures.map((f, i) => (
            <div key={f.label} className={cn("pt-8 md:pr-10", i > 0 && "md:border-l md:border-[color:var(--vx-line)] md:pl-10")}>
              <p
                className="text-[clamp(72px,9vw,128px)] font-medium leading-[0.9] tracking-[-0.05em] tabular-nums"
                style={{ fontFamily: "var(--vx-display-font)" }}
              >
                <CountUp to={f.to} suffix={f.suffix} run={seen} />
              </p>
              <p className="mt-5 max-w-[30ch] text-[17px] leading-[1.4] text-[color:var(--vx-muted)]">{f.label}</p>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── What teams hand over: dark cards, each with its own strokes ─────────── */

const CASE_SHAPES: SwarmShape[] = [{ kind: "ring" }, { kind: "loop" }, { kind: "flow" }];

export function SwarmCases() {
  const cases = USE_CASES.slice(0, 6);
  return (
    <section className="pb-24 md:pb-36">
      <Container>
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <h2 data-rise className="max-w-[14ch] text-[clamp(40px,5vw,72px)] font-normal leading-[1.02] tracking-[-0.03em]">
            What teams hand over first.
          </h2>
          <Btn to="/use-cases" variant="white">Every use case</Btn>
        </div>
        <div className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {cases.map((c, i) => (
            <Link
              key={c.slug}
              to={c.to}
              data-rise
              style={{ transitionDelay: `${(i % 3) * 80}ms` }}
              className="vx-dark group relative flex min-h-[460px] flex-col overflow-hidden rounded-[22px] bg-[color:var(--vx-page)] p-7 transition-transform duration-300 hover:-translate-y-1"
            >
              <div className="relative -mx-7 -mt-7 h-[190px]">
                <SwarmField
                  tone="dark"
                  shape={CASE_SHAPES[i % CASE_SHAPES.length]}
                  ramp={i % 2 ? COLD : WARM}
                  density={0.006}
                  free={0.1}
                  fit={{ x: 0.5, y: 0.55, w: 0.62, h: 0.62 }}
                />
              </div>
              <p className="vx-label mt-4 text-[color:var(--vx-quiet)]">{c.team}</p>
              <h3 className="mt-3 text-[24px] font-normal leading-[1.15] tracking-[-0.02em]">{c.title}</h3>
              <ul className="mt-auto flex flex-col gap-2 pt-6">
                {c.steps.map((s) => (
                  <li key={s} className="flex items-start gap-2.5 text-[14px] leading-[1.4] text-[color:var(--vx-muted)]">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--vx-text)]" aria-hidden />
                    {s}
                  </li>
                ))}
                {c.waiting && (
                  <li className="flex items-start gap-2.5 text-[14px] leading-[1.4] text-[color:var(--vx-text)]">
                    <span className="vx-pulse mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--vx-hot)]" aria-hidden />
                    {c.waiting}
                  </li>
                )}
              </ul>
            </Link>
          ))}
        </div>
      </Container>
    </section>
  );
}

/* ── The rules: a sticky title, the rules running past it ────────────────── */

const RULES = [
  { tag: "Approvals", text: "Nothing is written, sent, deleted or paid without a person approving the exact call." },
  { tag: "Secrets", text: "Connector secrets stay on our side. A collaborator acts with a key, it never reads one." },
  { tag: "Guardrails", text: "Set per collaborator: which tools, which pools, which arguments." },
  { tag: "Budgets", text: "Every run has a budget. When it is spent, the run stops and tells you why." },
  { tag: "Control", text: "Any run can be stopped from the app, mid-step, and picked up again later." },
  { tag: "Audit", text: "The record keeps arguments, result and duration for every call, and exports as a file." },
];

export function SwarmRules() {
  return (
    <section className="pb-24 md:pb-36">
      <Container className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <div className="lg:sticky lg:top-28">
            <p className="vx-label text-[color:var(--vx-muted)]">The rules it never breaks</p>
            <h2 className="mt-5 max-w-[12ch] text-[clamp(40px,5vw,72px)] font-normal leading-[1.02] tracking-[-0.03em]">
              Free to read. Never free to write.
            </h2>
            <div className="mt-8">
              <Btn to="/product/govern" variant="white">How it is governed</Btn>
            </div>
          </div>
        </div>
        <ol className="border-t border-[color:var(--vx-line)]">
          {RULES.map((r, i) => (
            <li key={r.tag} data-rise className="grid grid-cols-[56px_1fr] gap-4 border-b border-[color:var(--vx-line)] py-9">
              <span className="vx-label pt-2 text-[color:var(--vx-quiet)]">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <p className="text-[clamp(22px,2.2vw,30px)] leading-[1.2] tracking-[-0.02em]" style={{ fontFamily: "var(--vx-display-font)" }}>
                  {r.text}
                </p>
                <p className="vx-label mt-4 text-[color:var(--vx-muted)]">{r.tag}</p>
              </div>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}
