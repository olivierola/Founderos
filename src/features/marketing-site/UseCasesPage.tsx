import { Link } from "react-router-dom";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { PROVIDERS } from "@/lib/providers";
import { USE_CASES } from "./hn/useCases";
import { Btn, Container } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { VxFaq } from "./vx/VxSections";
import { GlyphTile, SplitHead, SwarmFeature, SwarmStatsRow } from "./vx/VxSwarmKit";

/* ═══ Use cases ══════════════════════════════════════════════════════════════
   swarm-ai.framer.website/customers, section for section (10/12/2026):

     the title across from a line and two pills → a dark feature panel, a
     figure drawn in strokes on one side and the story on the other → a row
     of ruled figures → "more stories" as light cards headed by a word drawn
     in strokes. Then ours: briefs ready to paste, and the questions.

   We have no customer who has agreed to be named, so the slot carries
   WORKFLOWS run on sample data, and says so on the panel and on every card.
   The words drawn are mechanisms ("Cited", "PDF"), never results. */

const MISSIONS = [
  {
    title: "Month-end reconciliation",
    prompt: "Compare March invoices in the ledger with their purchase orders. List every gap with its reason and draft a credit note for each one. Wait for my approval before posting anything.",
  },
  {
    title: "Screen against written criteria",
    prompt: "Read the applications for the Ops lead role against the criteria in our hiring doc. Write a note per candidate citing the criterion behind it, and leave every decision to me.",
  },
  {
    title: "The quarterly board report",
    prompt: "Pull the Q3 figures from the finance workbook, compare them with the plan, and write the narrative with every source cited. Send me the draft as a PDF.",
  },
  {
    title: "Supplier onboarding",
    prompt: "Ask the new supplier for their registration, insurance and bank details, check each document is valid, file them in the supplier record and flag anything missing or expired.",
  },
  {
    title: "The auditor's pack",
    prompt: "List every Cloud collaborator with its tool scope and policies, then export the call log for last quarter and assemble it into a pack for the auditor.",
  },
];

const FAQ = [
  {
    q: "Are these customer results?",
    a: "No. They are illustrative workflows with sample data, described exactly as the product runs them. When customers agree to be named, their own numbers will appear here.",
  },
  {
    q: "Can we run these on our own systems?",
    a: "Yes. Each workflow uses connectors you authorise in your service, and each Cloud collaborator only gets the tools you grant it. Reads run directly; writes wait for your approval.",
  },
  {
    q: "Do we need engineers to set one up?",
    a: "No. Templates exist for finance, recruiting, support, reporting and sales, and you describe the job in plain language. A custom MCP connector or a self-hosted model is where engineering helps.",
  },
  {
    q: "What happens when a step needs a human?",
    a: "The run stops in the conversation and waits. Approving picks the work up exactly where it paused; declining writes nothing. Both decisions are logged.",
  },
];

/** The word each workflow's card draws: what it hands back, not a result. */
const GLYPH: Record<string, string> = {
  screening: "Cited",
  reporting: "PDF",
  onboarding: "Flagged",
  audit: "Export",
};

export function UseCasesPage() {
  const [lead, ...more] = USE_CASES;
  return (
    <VxPage>
      <VxPageHero
        chip="Use cases"
        title="Hand it one mission."
        lead="Reconciliations, screenings, board reports, supplier files, the auditor's pack. What a collaborator takes on in each team, run on sample data exactly as the product runs it."
        actions={
          <>
            <Btn to="/signup" variant="accent">Start for free</Btn>
            <Btn to="/contact" variant="white">Book a demo</Btn>
          </>
        }
      />

      <SwarmFeature
        glyph="0 writes"
        tags={[lead.team, "Sample run"]}
        title={lead.title}
        body={
          <ul className="flex flex-col gap-2">
            {lead.steps.map((s) => (
              <li key={s} className="flex gap-2.5">
                <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--vx-text)]" aria-hidden />
                {s}
              </li>
            ))}
            {lead.waiting && (
              <li className="flex gap-2.5 text-[color:var(--vx-text)]">
                <span className="vx-pulse mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--vx-hot)]" aria-hidden />
                {lead.waiting}
              </li>
            )}
          </ul>
        }
        foot={
          <p className="vx-label text-[color:var(--vx-quiet)]">
            {lead.agent}, sample data. Not a customer result.
          </p>
        }
      />

      <section className="pb-10 pt-16">
        <Container>
          <SwarmStatsRow
            items={[
              { value: "5", label: "moves in every mission: brief, plan, read, stop, hand back" },
              { value: String(PROVIDERS.length), label: "connectors a collaborator can be granted" },
              { value: "1", label: "approval for every write, send, deletion or payment" },
            ]}
          />
        </Container>
      </section>

      <section className="py-24 md:py-32">
        <Container>
          <SplitHead
            label="More workflows"
            title="Four more missions, handed over."
            lead="Each card is a run the product can do today, with the steps it takes and the moment it stops for you."
          />
          <div className="mt-12 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {more.map((u, i) => (
              <Link
                key={u.slug}
                to={u.to}
                data-rise
                style={{ transitionDelay: `${i * 70}ms` }}
                className="group flex flex-col rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-3"
              >
                <GlyphTile text={GLYPH[u.slug] ?? u.facts[0].head} className="aspect-[16/10]" />
                <div className="flex flex-1 flex-col px-2 pb-2 pt-4">
                  <span className="vx-label w-fit rounded-full bg-[color:var(--vx-fill-2)] px-2 py-0.5 text-[color:var(--vx-text)]">{u.team}</span>
                  <h3 className="mt-3 text-[21px] leading-[1.15] tracking-[-0.02em]">{u.title}</h3>
                  <p className="mt-2 text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">{u.facts[0].label}</p>
                  <div className="mt-auto flex items-center justify-between pt-6">
                    <span className="vx-label text-[color:var(--vx-quiet)]">{u.agent}</span>
                    <ArrowRightIcon size={18} className="transition-transform group-hover:translate-x-1" />
                  </div>
                </div>
              </Link>
            ))}
          </div>
          <p className="vx-label mt-8 text-[color:var(--vx-quiet)]">Illustrative workflows with sample data. None of these is a customer result.</p>
        </Container>
      </section>

      <section className="pb-24 md:pb-32">
        <Container>
          <SplitHead label="Start in minutes" title="Briefs ready to paste." lead="Write a mission the way you would brief a colleague. These five work as they are." />
          <ol className="mt-12 border-t border-[color:var(--vx-line)]">
            {MISSIONS.map((m, i) => (
              <li key={m.title} data-rise className="grid gap-3 border-b border-[color:var(--vx-line)] py-7 md:grid-cols-[56px_0.8fr_1.4fr] md:gap-6">
                <span className="vx-label pt-1 text-[color:var(--vx-quiet)]">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="text-[22px] leading-[1.15] tracking-[-0.02em]">{m.title}</h3>
                <p className="vx-mono rounded-[12px] bg-[color:var(--vx-soft)] p-4 text-[13px] leading-[1.6] text-[color:var(--vx-muted)]">{m.prompt}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <VxFaq title="Before you ask." items={FAQ} />
    </VxPage>
  );
}
