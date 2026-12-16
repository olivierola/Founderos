import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CaretDownIcon as CaretDown, ListIcon as Burger, XIcon as Close } from "@phosphor-icons/react";
import { BRAND_NAME, Logo, Wordmark } from "@/components/Logo";
import type { SwarmShape } from "@/components/swarm/engine";
import { SwarmField } from "@/components/swarm/SwarmField";
import { cn } from "@/lib/utils";
import { PRODUCTS } from "../hn/site";
import { SOLUTIONS } from "../solutions";
import { Btn, Container } from "./VxKit";
import { useVxMode } from "./mode";

/* ══ The bar and the foot ════════════════════════════════════════════════════
   Copied from swarm-ai.framer.website (10/12/2026):

     the bar floats over the page, no strip above it: the lockup on the left,
     the links in the middle, then "Sign in", a mono Night/Day pill and the
     ink pill on the right; it takes the page's ground once the page scrolls;
     the foot is a dark rounded panel, 20px in from the edges, with the flow of
     particles running through it, a title and two pills on the left and the
     link columns on the right, then a mono line under it. */

type Entry = { label: string; blurb?: string; to: string };
type Menu = { label: string; to: string; lead?: string; columns?: { title: string; items: Entry[] }[] };

const MENUS: Menu[] = [
  {
    label: "Platform",
    to: "/product/agents",
    lead: "Two products on one runtime: the workforce that does the work, and the governance that answers for it.",
    columns: [
      {
        title: "Products",
        items: PRODUCTS.map((p) => ({ label: p.name, blurb: p.blurb, to: "/product/" + p.slug })),
      },
      {
        title: "What it runs on",
        items: [
          { label: "Integrations", blurb: "Connectors you authorise, scope by scope.", to: "/integrations" },
          { label: "Use cases", blurb: "What a collaborator takes on, team by team.", to: "/use-cases" },
        ],
      },
    ],
  },
  { label: "Agents", to: "/agents" },
  {
    label: "Solutions",
    to: "/solutions",
    lead: "Six building blocks for adopting AI safely. Each one has a start, an end and something handed over.",
    columns: [
      {
        title: "Start here",
        items: SOLUTIONS.slice(0, 3).map((x) => ({ label: x.menu.label, blurb: x.menu.blurb, to: "/solutions/" + x.slug })),
      },
      {
        title: "Then",
        items: SOLUTIONS.slice(3).map((x) => ({ label: x.menu.label, blurb: x.menu.blurb, to: "/solutions/" + x.slug })),
      },
    ],
  },
  { label: "Docs", to: "/docs" },
  {
    label: "Resources",
    to: "/blog",
    lead: "What shipped, what we have written about putting collaborators to work, and the questions teams ask first.",
    columns: [
      {
        title: "Read",
        items: [
          { label: "Blog", blurb: "Field notes and what changed.", to: "/blog" },
          { label: "Changelog", blurb: "Every release, with its date.", to: "/changelog" },
        ],
      },
      {
        title: "Ask",
        items: [
          { label: "FAQ", blurb: "The questions teams ask first.", to: "/faq" },
          { label: "About", blurb: "Who builds Cyber, and why.", to: "/about" },
        ],
      },
    ],
  },
  { label: "Pricing", to: "/pricing" },
];

/** The bar, sticky. Every page opens on it. */
export function VxStickyNav() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <div
      className={cn(
        "sticky top-0 z-50 transition-colors duration-300",
        solid ? "bg-[color:var(--vx-page)]" : "bg-transparent",
      )}
    >
      <VxNav />
    </div>
  );
}

/** The Night / Day pill. */
function ModeToggle() {
  const [mode, toggle] = useVxMode();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={mode === "night" ? "Switch to day" : "Switch to night"}
      className="vx-mono inline-flex h-[38px] min-w-[64px] items-center justify-center rounded-full border border-[color:var(--vx-line-2)] px-3.5 text-[12px] font-medium text-[color:var(--vx-text)] transition-colors hover:bg-[color:var(--vx-fill-2)]"
    >
      {mode === "night" ? "Day" : "Night"}
    </button>
  );
}

/** The bar. `tone` and `compact` are kept for the older call sites. */
export function VxNav(_: { tone?: "page" | "brand"; compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const { pathname } = useLocation();
  const shut = useRef<number | undefined>(undefined);

  useEffect(() => {
    setOpen(false);
    setMenu(null);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* A short delay on the way out, so crossing the gap between an item and its
     panel does not close it under the pointer. */
  const hold = (label: string | null) => {
    window.clearTimeout(shut.current);
    if (label === null) shut.current = window.setTimeout(() => setMenu(null), 140);
    else setMenu(label);
  };

  const live = MENUS.find((m) => m.label === menu && m.columns);

  return (
    <header className="relative z-40" onMouseLeave={() => hold(null)}>
      <Container>
        <div className="relative flex h-[70px] items-center gap-7">
          <Link to="/" className="flex shrink-0 items-center gap-2 text-[color:var(--vx-text)]" aria-label="Cyber, home">
            <Logo size={19} color="currentColor" />
            <Wordmark size={16} />
          </Link>

          <nav aria-label="Main" className="absolute left-1/2 hidden -translate-x-1/2 lg:block">
            <ul className="flex items-center gap-7">
              {MENUS.map((m) => (
                <li key={m.label} onMouseEnter={() => hold(m.columns ? m.label : null)}>
                  <Link
                    to={m.to}
                    aria-expanded={m.columns ? menu === m.label : undefined}
                    onFocus={() => hold(m.columns ? m.label : null)}
                    className={cn(
                      "flex items-center gap-1 text-[15px] text-[color:var(--vx-text)] opacity-75 transition-opacity hover:opacity-100",
                      pathname.startsWith(m.to) && "opacity-100",
                    )}
                  >
                    {m.label}
                    {m.columns && (
                      <CaretDown weight="bold" className={cn("h-3 w-3 opacity-50 transition-transform", menu === m.label && "rotate-180")} />
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Link to="/login" className="mr-1.5 hidden text-[15px] text-[color:var(--vx-text)] opacity-75 transition-opacity hover:opacity-100 md:block">
              Sign in
            </Link>
            <ModeToggle />
            <Link
              to="/signup"
              className="vx-fill-inv hidden h-[38px] items-center rounded-full px-4 text-[15px] transition-opacity hover:opacity-85 sm:inline-flex"
            >
              Start for free
            </Link>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-label={open ? "Close the menu" : "Open the menu"}
              className="grid h-[38px] w-[38px] place-items-center rounded-full border border-[color:var(--vx-line-2)] text-[color:var(--vx-text)] lg:hidden"
            >
              {open ? <Close weight="bold" className="h-4 w-4" /> : <Burger weight="bold" className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </Container>

      {live && (
        <div className="absolute inset-x-0 top-[62px] hidden justify-center px-5 pt-2 lg:flex" onMouseEnter={() => hold(live.label)}>
          <div className="w-full max-w-[980px] overflow-hidden rounded-[18px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] text-[color:var(--vx-text)] shadow-[0_30px_60px_-30px_rgba(11,12,19,0.35)]">
            <div className="grid gap-10 p-7 lg:grid-cols-[0.9fr_2fr] lg:gap-12">
              <div>
                <p className="vx-chip">{live.label}</p>
                <p className="mt-4 max-w-[32ch] text-[16px] leading-[1.5] text-[color:var(--vx-muted)]">{live.lead}</p>
                <div className="mt-6">
                  <Btn to={live.to} variant="white" className="!h-10">See everything</Btn>
                </div>
              </div>
              <div className="grid gap-8 sm:grid-cols-2">
                {live.columns!.map((col) => (
                  <div key={col.title}>
                    <p className="vx-label text-[color:var(--vx-quiet)]">{col.title}</p>
                    <ul className="mt-3 flex flex-col gap-1">
                      {col.items.map((it) => (
                        <li key={it.to}>
                          <Link to={it.to} className="block rounded-[12px] p-3 transition-colors hover:bg-[color:var(--vx-fill-2)]">
                            <span className="block text-[15px] font-medium text-[color:var(--vx-text)]">{it.label}</span>
                            {it.blurb && <span className="mt-1 block text-[13.5px] leading-[1.45] text-[color:var(--vx-muted)]">{it.blurb}</span>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div className="border-b border-[color:var(--vx-line)] bg-[color:var(--vx-page)] lg:hidden">
          <Container className="flex flex-col py-4">
            {MENUS.map((m) => (
              <div key={m.label}>
                <Link to={m.to} className="block py-3 text-[17px] font-medium text-[color:var(--vx-text)]">
                  {m.label}
                </Link>
                {m.columns && (
                  <ul className="mb-2 flex flex-col gap-1 pl-4">
                    {m.columns.flatMap((c) => c.items).map((it) => (
                      <li key={it.to}>
                        <Link to={it.to} className="block py-2 text-[15px] text-[color:var(--vx-muted)]">
                          {it.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            <Link to="/login" className="py-3 text-[17px] font-medium text-[color:var(--vx-text)]">
              Sign in
            </Link>
            <div className="flex gap-2 pt-3">
              <Btn to="/signup" variant="accent">Start for free</Btn>
              <Btn to="/contact" variant="white">Book a demo</Btn>
            </div>
          </Container>
        </div>
      )}
    </header>
  );
}

/* Three columns of links, as the reference's foot. */
const FOOT: { label: string; to: string }[][] = [
  [
    ...PRODUCTS.map((p) => ({ label: p.name.replace("Cyber ", ""), to: "/product/" + p.slug })),
    { label: "Integrations", to: "/integrations" },
    { label: "Changelog", to: "/changelog" },
    { label: "Contact", to: "/contact" },
  ],
  [
    { label: "Agents", to: "/agents" },
    { label: "Solutions", to: "/solutions" },
    { label: "Use cases", to: "/use-cases" },
    { label: "About", to: "/about" },
    { label: "FAQ", to: "/faq" },
    { label: "Terms", to: "/docs" },
  ],
  [
    { label: "Pricing", to: "/pricing" },
    { label: "Blog", to: "/blog" },
    { label: "Docs", to: "/docs" },
    { label: "Sign in", to: "/login" },
  ],
];

/** The name, drawn in strokes across the foot, as the reference draws its own. */
const FOOT_WORD: SwarmShape = { kind: "glyph", text: BRAND_NAME.toUpperCase(), weight: 600 };

export function VxFooter() {
  return (
    <footer className="px-3 pb-6 pt-10 sm:px-5">
      <div className="vx-dark vx-panel relative min-h-[620px] bg-[color:var(--vx-page)] md:min-h-[780px]">
        <SwarmField
          tone="dark"
          shape={FOOT_WORD}
          density={0.013}
          maxCount={16000}
          free={0.1}
          tint={0.4}
          drift={1.4}
          roam
          ring={{ size: 0.2, width: 22, push: 13 }}
          enter="reveal"
          fit={{ x: 0.5, y: 0.73, w: 0.92, h: 0.4 }}
        />
        <div className="relative grid gap-12 px-7 pt-12 sm:px-14 sm:pt-14 lg:grid-cols-[1fr_auto]">
          <div>
            <h2 className="vx-h2 max-w-[16ch] text-balance">Hand over the first mission.</h2>
            <div className="mt-7 flex flex-wrap items-center gap-2">
              <Btn to="/signup" variant="accent">Start for free</Btn>
              <Btn to="/contact" variant="ink">Book a demo</Btn>
            </div>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-16 gap-y-8 sm:grid-cols-3">
            {FOOT.map((col, i) => (
              <ul key={i} className="flex flex-col gap-2">
                {col.map((l) => (
                  <li key={l.label}>
                    <Link to={l.to} className="text-[15px] text-[color:var(--vx-muted)] transition-colors hover:text-[color:var(--vx-text)]">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          </nav>
        </div>
      </div>
      <div className="vx-label flex flex-col justify-between gap-2 px-4 pt-6 text-[color:var(--vx-muted)] sm:flex-row sm:px-9">
        <span>© {new Date().getFullYear()} {BRAND_NAME}</span>
        <span className="flex items-center gap-2">
          <span className="vx-pulse h-1.5 w-1.5 rounded-full bg-[color:var(--vx-go)]" aria-hidden />
          Runs in our cloud or in yours
        </span>
      </div>
    </footer>
  );
}
