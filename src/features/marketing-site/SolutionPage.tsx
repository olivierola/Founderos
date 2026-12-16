import { useEffect } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { SOLUTIONS, getSolution, type Solution } from "./solutions";
import { VxHeroActions, VxPage, VxPageHero, splitTitle } from "./vx/VxPage";
import { Container } from "./vx/VxKit";
import { VxCapabilities, VxFaq, VxSpecs } from "./vx/VxSections";
import { CHECK, DOC, LINES, SHIELD, SplitHead, SwarmFeature, SwarmSteps, TILES } from "./vx/VxSwarmKit";
import type { SwarmShape } from "@/components/swarm/engine";

/** The shapes the approach's steps take, in turn. */
const STEP_SHAPES: SwarmShape[] = [LINES, TILES, SHIELD, CHECK, DOC, { kind: "ring" }];

/* ═══ One solution ═══════════════════════════════════════════════════════════
   On swarm-ai.framer.website/product (10/12/2026): the title across from a
   line and two pills → the facts of the engagement → the problem → the
   approach as the sticky dark panel whose strokes take a new shape at each
   step → the figure drawn in strokes beside what it means → what is handed
   over → "Before you ask."

   Everything comes from solutions.ts, the same data the nav and the footer
   read. Where the reference quotes measured results, we state the problem the
   solution exists for: no customer has agreed to be quoted yet. */

/** The plan card: every step of the approach, the one in focus in full ink. */
function StepsCard({ s, at }: { s: Solution; at: number }) {
  return (
    <div className="w-full max-w-[420px] rounded-lg bg-[color:var(--vx-card)] p-5 text-[color:var(--vx-text)] hn-shadow-lg">
      <div className="text-[12px] font-semibold">{s.approach.title}</div>
      <ol className="mt-4 space-y-2">
        {s.approach.steps.map((st, i) => (
          <li
            key={st.t}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2.5 text-[13px] transition-colors",
              i === at ? "bg-[color:var(--vx-go)] text-[color:var(--vx-text)]" : i < at ? "bg-[color:var(--vx-fill)] text-[color:var(--vx-text)]" : "text-[color:var(--vx-quiet)]",
            )}
          >
            {i < at ? (
              <CheckCircle weight="fill" className="h-4 w-4 shrink-0 text-[#2f7d12]" />
            ) : (
              <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold", i === at ? "bg-[color:var(--vx-card)] text-[color:var(--vx-text)]" : "border border-current")}>
                {i + 1}
              </span>
            )}
            {st.t}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The reference keeps a section's lead to a sentence or two. */
/** A point is one sentence. Its first clause makes the heading, the rest
    makes the body — so a page of cards reads as a page, not as a list of
    "Point 01". */
function split(text: string) {
  const m = text.match(/^(.{12,58}?)(?:\s[—:,–]\s|\.\s|\s\u2014\s)(.+)$/);
  if (m) return { title: m[1].replace(/[.,:;]$/, ""), body: m[2] };
  const words = text.split(/\s+/);
  return { title: words.slice(0, 5).join(" "), body: words.slice(5).join(" ") };
}

function firstSentences(text: string, n: number) {
  const parts = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  return parts.slice(0, n).join("").trim();
}

export function SolutionPage() {
  const { slug } = useParams();
  const solution = getSolution(slug);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  if (!solution) return <Navigate to="/solutions" replace />;

  const [head, tail] = splitTitle(solution.title, 2);

  return (
    <VxPage>
      <VxPageHero
        chip={solution.nav}
        title={head}
        lit={tail}
        lead={solution.lead}
        actions={<VxHeroActions second={{ label: "All solutions", to: "/solutions" }} />}
      />

      {/* What the engagement actually commits to, before anything else. */}
      <VxSpecs items={solution.meta} />

      {/* Each symptom keeps its own first clause as its title: a reader
          scanning the page gets the problem from the headings alone. */}
      <VxCapabilities
        chip="The problem"
        title={solution.problem.title}
        lead={firstSentences(solution.problem.body, 2)}
        items={solution.problem.points.map(split)}
        label="Symptom"
      />

      <section className="pb-12 pt-10">
        <Container>
          <SplitHead label="Our approach" title={solution.approach.title} lead={solution.approach.body} />
        </Container>
      </section>

      <SwarmSteps
        steps={solution.approach.steps.map((st, i) => ({ title: st.t, body: st.b, shape: STEP_SHAPES[i % STEP_SHAPES.length] }))}
        chips={solution.meta.map((m) => ({ value: m.value, label: m.label.toLowerCase() }))}
      />

      {solution.proof && (
        <div className="pt-24">
          <SwarmFeature
            glyph={`${solution.proof.figure} ${solution.proof.unit}`}
            tags={[solution.nav, "Named before it starts"]}
            title={solution.proof.label.charAt(0).toUpperCase() + solution.proof.label.slice(1)}
            body={firstSentences(solution.problem.body, 1)}
          />
        </div>
      )}

      <VxCapabilities
        chip="What you get"
        title="What is handed over at the end."
        lead="Named, so there is no argument later about what the engagement owed you."
        ground="soft"
        label="Deliverable"
        items={solution.deliverables.map(split)}
      />

      <VxFaq title="Before you ask." items={solution.faq} />
    </VxPage>
  );
}
