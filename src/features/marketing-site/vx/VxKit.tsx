import { useEffect, type ComponentType, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { paintVxMode } from "./mode";
import "./vx.css";

/* ══ The vocabulary ══════════════════════════════════════════════════════════
   The handful of shapes swarm-ai.framer.website builds its page from
   (10/12/2026): a wide column with a 36px gutter, a mono eyebrow, pills, an
   18px card, a 44px panel and a section head. */

export type IconType = ComponentType<{ className?: string; weight?: "regular" | "bold" | "fill" | "duotone" | "light" | "thin" }>;

/** The gutter: the reference runs its content edge to edge, 36px in. */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[1440px] px-5 sm:px-9", className)}>{children}</div>;
}

/** Puts the page ground (day or night) on <html> while a marketing page is mounted. */
export function useVxSkin() {
  useEffect(() => {
    document.documentElement.classList.add("vx-root");
    paintVxMode(true);
    return () => {
      document.documentElement.classList.remove("vx-root");
      paintVxMode(false);
    };
  }, []);
}

/** Fades blocks up as they arrive. One observer for the whole page. */
export function useVxRise(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const targets = host.querySelectorAll("[data-rise]");
    if (typeof IntersectionObserver === "undefined") {
      targets.forEach((t) => t.classList.add("is-in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.06 },
    );
    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, [root]);
}

/** The eyebrow: one short coloured word. `light` and `dark` are the yellow
    one (the names of the earlier register), the other two its siblings. */
export function Chip({
  children,
  tone = "light",
  className,
}: {
  children: ReactNode;
  tone?: "light" | "dark" | "lavender" | "teal";
  className?: string;
}) {
  return (
    <span className={cn("vx-chip", tone === "lavender" && "vx-chip-lavender", tone === "teal" && "vx-chip-teal", className)}>
      {children}
    </span>
  );
}

/** The chevron the reference ends every pill and text link with. */
export function Chevron({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn("vx-btn-disc", className)} fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="m6 3.5 4.5 4.5L6 12.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The second action beside a pill: the outlined pill of the reference. */
export function TextLink({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <Link to={to} className={cn("vx-btn vx-btn-white", className)}>
      {children}
      <Chevron />
    </Link>
  );
}

/** The button: a short pill, its label then a chevron. */
export function Btn({
  to,
  href,
  onClick,
  variant = "accent",
  className,
  children,
}: {
  to?: string;
  href?: string;
  /** Without `to` or `href` the pill is a real button. */
  onClick?: () => void;
  variant?: "accent" | "white" | "ink";
  className?: string;
  children: ReactNode;
}) {
  const cls = cn("vx-btn", `vx-btn-${variant}`, className);
  const inner = (
    <>
      {children}
      <Chevron />
    </>
  );
  if (to) return <Link to={to} onClick={onClick} className={cls}>{inner}</Link>;
  if (href) return <a href={href} onClick={onClick} className={cls}>{inner}</a>;
  return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
}

/** A card. `tone` picks which of the reference's four fills it takes. */
export function Card({
  tone = "white",
  className,
  children,
}: {
  tone?: "white" | "soft" | "brand" | "deep" | "accent" | "light";
  className?: string;
  children: ReactNode;
}) {
  const map = {
    light: "vx-card-light",
    white: "vx-card",
    soft: "vx-card-soft",
    brand: "vx-card-brand",
    deep: "vx-card-deep",
    accent: "vx-card-accent",
  } as const;
  return <div className={cn(map[tone], className)}>{children}</div>;
}

/** The square an icon sits in, top-left of a feature card. */
export function Tile({ icon: Icon, className }: { icon: IconType; className?: string }) {
  return (
    <span className={cn("vx-tile", className)}>
      <Icon className="h-5 w-5" weight="regular" />
    </span>
  );
}

/** A section's vertical rhythm. */
export function Section({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cn("py-20 md:py-32", className)}>
      {children}
    </section>
  );
}

/** Eyebrow, title and line — centred, or ranged left with the line on the
    right, which is how the reference heads its wider sections. */
export function Head({
  chip,
  title,
  lead,
  align = "center",
  tone = "light",
  action,
  className,
}: {
  chip: string;
  title: ReactNode;
  lead?: ReactNode;
  align?: "center" | "split" | "left";
  tone?: "light" | "dark" | "lavender" | "teal";
  action?: ReactNode;
  className?: string;
}) {
  if (align === "center") {
    return (
      <div data-rise className={cn("mx-auto flex max-w-[760px] flex-col items-center text-center", className)}>
        <Chip tone={tone}>{chip}</Chip>
        <h2 className="vx-h2 mt-4 text-balance">{title}</h2>
        {lead && <p className="vx-lead mt-5 max-w-[56ch] text-pretty">{lead}</p>}
      </div>
    );
  }
  return (
    <div data-rise className={cn("flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between", className)}>
      <div className="max-w-[620px]">
        <Chip tone={tone}>{chip}</Chip>
        <h2 className="vx-h2 mt-4 text-balance">{title}</h2>
      </div>
      {(lead || action) && (
        <div className="max-w-[460px] lg:pb-2">
          {lead && <p className="vx-body">{lead}</p>}
          {action && <div className="mt-6">{action}</div>}
        </div>
      )}
    </div>
  );
}

/** A row of pills, one of them live: the filter the blog, the catalogue and
    the price table all use. */
export function PillTabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: string[];
  value: number;
  onChange: (i: number) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} role="tablist">
      {tabs.map((t, i) => {
        const on = i === value;
        return (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(i)}
            className={cn(
              "h-9 rounded-full px-4 text-[14px] font-medium tracking-[-0.01em] transition-colors",
              on
                ? "vx-fill-inv"
                : "border border-[color:var(--vx-line)] text-[color:var(--vx-muted)] hover:bg-[color:var(--vx-fill)] hover:text-[color:var(--vx-text)]",
            )}
          >
            {t}
          </button>
        );
      })}
    </div>
  );
}

/** The one search field the site uses, on docs, the FAQ and the catalogue. */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
}) {
  return (
    <label className={cn("relative block w-full", className)}>
      <span className="sr-only">{label}</span>
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--vx-muted)]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-[44px] w-full rounded-full border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] pl-12 pr-5 text-[15px] text-[color:var(--vx-text)] outline-none transition-colors placeholder:text-[color:var(--vx-quiet)] focus:border-[color:var(--vx-brand)]"
      />
    </label>
  );
}

/** The shape the product pages' figures come in. */
export type Stat = { value: number | string; prefix?: string; suffix?: string; label: string };
