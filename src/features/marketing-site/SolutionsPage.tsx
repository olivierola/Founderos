import { Link } from "react-router-dom";
import {
  ArrowRightIcon,
  ChartLineUpIcon,
  GaugeIcon,
  RocketLaunchIcon,
  ShieldCheckIcon,
  StackIcon,
  UsersThreeIcon,
  WrenchIcon,
} from "@phosphor-icons/react";
import { SOLUTIONS } from "./solutions";
import { Btn, Container } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { SplitHead, SwarmIndex, type IndexRow } from "./vx/VxSwarmKit";

/* ═══ Solutions ══════════════════════════════════════════════════════════════
   On swarm-ai.framer.website/agents (10/12/2026): the title across from a
   line and two pills, then the sticky dark card that draws the icon of the
   row under the cursor beside the list of the six blocks. Then ours: what
   each block commits to, named before it starts.

   The list comes from solutions.ts: the nav, the footer and the detail pages
   read the same array. The right-hand column is each block's own first fact
   (its duration), as written on its page. */

const ICON: Record<string, IndexRow["icon"]> = {
  readiness: GaugeIcon,
  agents: UsersThreeIcon,
  foundation: StackIcon,
  adoption: RocketLaunchIcon,
  governance: ShieldCheckIcon,
  managed: WrenchIcon,
};

export function SolutionsPage() {
  const rows: IndexRow[] = SOLUTIONS.map((x) => ({
    key: "solution-" + x.slug,
    icon: ICON[x.slug] ?? ChartLineUpIcon,
    name: x.menu.label,
    line: x.menu.blurb,
    stat: x.meta[0]?.value,
    statLabel: x.meta[0]?.label,
    to: `/solutions/${x.slug}`,
  }));
  return (
    <VxPage>
      <VxPageHero
        chip="Solutions"
        title="Six blocks for adopting AI safely."
        lead="Each one is a piece of work with a start and an end: an assessment, a secured fleet, a foundation, an adoption, a governance, a managed run."
        actions={
          <>
            <Btn to="/contact" variant="accent">Book a demo</Btn>
            <Btn to="/solutions/readiness" variant="white">Start with the assessment</Btn>
          </>
        }
      />

      <SwarmIndex rows={rows} caption="Point at a block" count={`${SOLUTIONS.length} blocks, none needs the next`} />

      {/* What each block commits to, in its own words. The figures are the
          ones written on each solution page; nothing is rounded up here. */}
      <section className="pb-24 md:pb-32">
        <Container>
          <SplitHead
            label="What each one commits to"
            title="Named before it starts."
            lead="No open-ended consulting: every block says how long it takes, where it runs and what you hold at the end."
          />
          <div className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {SOLUTIONS.map((x) => (
              <Link
                key={x.slug}
                to={`/solutions/${x.slug}`}
                data-rise
                className="group flex flex-col rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-6"
              >
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-[22px] leading-[1.15] tracking-[-0.02em]">{x.menu.label}</h3>
                  <span className="vx-label text-[color:var(--vx-quiet)]">{x.num}</span>
                </div>
                <dl className="mt-6 grid gap-3 border-t border-[color:var(--vx-line)] pt-5">
                  {x.meta.map((m) => (
                    <div key={m.label} className="flex justify-between gap-4">
                      <dt className="vx-label text-[color:var(--vx-quiet)]">{m.label}</dt>
                      <dd className="text-right text-[14px]">{m.value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="vx-label mt-7 text-[color:var(--vx-muted)]">You hold</p>
                <ul className="mt-3 flex flex-col gap-2">
                  {x.deliverables.slice(0, 3).map((d) => (
                    <li key={d} className="flex items-start gap-3 text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">
                      <span className="mt-[9px] h-[1.5px] w-2.5 shrink-0 bg-[color:var(--vx-hot)]" aria-hidden />
                      {d}
                    </li>
                  ))}
                </ul>
                <span className="mt-auto flex items-center justify-between pt-8 text-[14px]">
                  Read the block
                  <ArrowRightIcon size={17} className="transition-transform group-hover:translate-x-1" />
                </span>
              </Link>
            ))}
          </div>
        </Container>
      </section>
    </VxPage>
  );
}
