import { useRef, type ReactNode } from "react";
import { SwarmField } from "@/components/swarm/SwarmField";
import { cn } from "@/lib/utils";
import { Btn, Chip, Container, TextLink, useVxRise, useVxSkin } from "./VxKit";
import { VxFooter, VxStickyNav } from "./VxChrome";
import { useVxMode } from "./mode";

/* ══ The interior pages ══════════════════════════════════════════════════════
   swarm-ai.framer.website opens on a title ranged left and, across from it, a
   grey line and two pills; the particles drift behind both, under the bar.
   The foot (a dark panel with its own call to action) closes every page. */

export function VxPage({
  children,
  className,
}: {
  children: ReactNode;
  /** Kept for the older call sites: the call to action now lives in the foot. */
  cta?: boolean;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  useVxSkin();
  useVxRise(root);
  return (
    <div ref={root} className={cn("vx min-h-screen overflow-x-clip", className)}>
      <VxStickyNav />
      <main>{children}</main>
      <VxFooter />
    </div>
  );
}

/** The opening of every interior page. `lit` is the phrase set in the ramp. */
export function VxPageHero({
  chip,
  title,
  lit,
  lead,
  actions,
  className,
}: {
  chip: string;
  title: ReactNode;
  lit?: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const [mode] = useVxMode();
  return (
    <section className={cn("relative -mt-[70px] overflow-hidden pb-16 pt-[70px] md:pb-24", className)}>
      <SwarmField
        tone={mode === "night" ? "dark" : "light"}
        density={0.0016}
        style={{ maskImage: "linear-gradient(to bottom, black 55%, transparent)", WebkitMaskImage: "linear-gradient(to bottom, black 55%, transparent)" }}
      />
      <Container className="relative">
        <div className="grid gap-10 pt-14 md:pt-20 lg:grid-cols-[1.5fr_1fr] lg:gap-16">
          <div>
            <span data-enter style={{ animationDelay: "40ms" }}>
              <Chip>{chip}</Chip>
            </span>
            <h1 data-enter style={{ animationDelay: "100ms" }} className="vx-display mt-6 max-w-[17ch] text-balance">
              {lit ? (
                <>
                  {title} <span className="vx-lit">{lit}</span>
                </>
              ) : (
                title
              )}
            </h1>
          </div>
          {(lead || actions) && (
            <div data-enter style={{ animationDelay: "170ms" }} className="lg:pt-10">
              {lead && <p className="vx-lead max-w-[42ch] text-pretty">{lead}</p>}
              {actions && <div className="mt-7 flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
          )}
        </div>
      </Container>
    </section>
  );
}

/** The two pills the reference puts beside an interior title. */
export function VxHeroActions({ demo = "/contact", second }: { demo?: string; second?: { label: string; to: string } }) {
  return (
    <>
      <Btn to={demo} variant="accent">Book a demo</Btn>
      {second && <TextLink to={second.to}>{second.label}</TextLink>}
    </>
  );
}

/** Splits a plain title into what stays ink and what takes the ramp. */
export function splitTitle(title: string, tailWords = 2): [string, string] {
  const words = title.trim().split(/\s+/);
  if (words.length <= tailWords) return ["", title];
  return [words.slice(0, -tailWords).join(" "), words.slice(-tailWords).join(" ")];
}
