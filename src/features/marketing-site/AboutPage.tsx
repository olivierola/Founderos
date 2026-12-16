import { Link } from "react-router-dom";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { SwarmField } from "@/components/swarm/SwarmField";
import { PROVIDERS } from "@/lib/providers";
import { Btn, Container } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { VxCapabilities, VxTimeline } from "./vx/VxSections";
import { SwarmStatement } from "./vx/VxSwarm";
import { CHECK, LINES, Label, SplitHead, SwarmStatsRow, SwarmSteps } from "./vx/VxSwarmKit";

/* ═══ About ══════════════════════════════════════════════════════════════════
   swarm-ai.framer.website/about, section for section (10/12/2026):

     the title across from a grey line → a statement lit word by word as it
     scrolls → a row of ruled figures → (the people slot: we show no portrait
     we have not been given, so it carries our story instead) → "How we work",
     three rules held on screen while the strokes take a new shape for each,
     the last drawing "You" → a dark panel of ways to work with us. Then ours:
     what we hold to, and the vision.

   We state no fact about the company we cannot back: no headcount, no
   offices beyond where we work, no funding, no customers. The timeline is the
   changelog's own dated entries; the slot where the reference shows its
   leadership carries what we hold to instead. */

/* From the changelog, as published there. Most recent first. */
const STORY = [
  {
    time: "September 2026",
    title: "Cloud collaborators you can hear and measure",
    points: [
      "Dictation in every composer: chat, rooms, the assistant and the public widget",
      "A public stats page per Cloud collaborator, switched on one by one",
      "A health alert and a real credit gauge, with an alert at 80%",
    ],
  },
  {
    time: "August 2026",
    title: "Billing, reports and dashboards",
    points: [
      "Usage-based billing: measured credits, quotas per plan, capped overage",
      "Agent reports become editable: the report is the editor",
      "Dashboards per service: rooms, schedules, activity, artifacts",
      "A workflow editor with two views of one graph",
    ],
  },
  {
    time: "July 2026",
    title: "Tools from anywhere",
    points: [
      "Tools from a remote MCP server, with OAuth or a static header",
      "Multi-file skills, read on demand rather than loaded in one block",
      "One admin area for organisation, subscriptions and governance",
    ],
  },
];

const VALUES: { title: string; line: string }[] = [
  { title: "Proof over promises", line: "Show what the product does." },
  { title: "Safe by default", line: "The careful path is the default one." },
  { title: "Your data stays yours", line: "Connect to it, never copy it." },
  { title: "Build for real work", line: "Not for the demo." },
  { title: "Say the limit", line: "Every mechanism comes with its limit." },
  { title: "Think long term", line: "Build something that lasts." },
];

const VISION = [
  {
    title: "More work than people",
    body: "Every company already has more work than people. Cloud collaborators can take a large share of it, the reconciling, the chasing, the screening, the reporting, but only if the company can see and control what they do.",
  },
  {
    title: "Run by agents, supervised by people",
    body: "We believe the next generation of work software will be run by Cloud collaborators, and supervised by the people who answer for the work.",
  },
  {
    title: "Controls in the product",
    body: "An approval gate on every write, a second check that can only add caution, a log you can replay, and keys that never leave the server. A Cloud workforce that runs inside your own tenant, on your terms.",
  },
];

const RULES = [
  {
    tag: "Approve",
    quote: "Every write waits for a person.",
    name: "The approval gate",
    role: "Reading runs freely; writing, sending, deleting and paying stop and ask",
  },
  {
    tag: "Trace",
    quote: "Every call can be replayed.",
    name: "The audit trail",
    role: "Arguments, result and duration for every call, exportable",
  },
  {
    tag: "Own",
    quote: "Your data, your keys, your model.",
    name: "Your tenant",
    role: "Credentials decrypted server-side only; inference on an endpoint you host if you choose",
  },
];

const WAYS = [
  { name: "Start in our cloud", kind: "Self-serve", where: "Minutes", to: "/signup" },
  { name: "Run it in yours", kind: "Enterprise", where: "Your infrastructure", to: "/contact" },
  { name: "Build with us", kind: "Partnership", where: "Paris · Lisbon", to: "/contact" },
  { name: "Write about it", kind: "Press", where: "Anywhere", to: "/contact" },
];

export function AboutPage() {
  return (
    <VxPage>
      <VxPageHero
        chip="About"
        title="We build the colleague we wanted to work with."
        lead="A runtime that lets an AI collaborator touch a company's real systems, and leaves a trace anyone can check."
      />

      <SwarmStatement text="Most AI tools ask for trust first. We think trust has to be earned, one approved action at a time." />

      <section className="pb-24">
        <Container>
          <SwarmStatsRow
            items={[
              { value: "2026", label: "the year the first collaborator shipped" },
              { value: "2", label: "products on one runtime" },
              { value: String(PROVIDERS.length), label: "connectors wired in" },
              { value: "8", label: "kinds of agent, one set of rules" },
            ]}
          />
        </Container>
      </section>

      <VxTimeline chip="Our story" title="What we have built, in order." lead="Each line here shipped, and the date it shipped on is in the changelog." items={STORY} />

      <SwarmSteps
        bare
        label="How we work · three rules we don't bend"
        steps={[
          { title: "Ask before writing", body: RULES[0].role + ". " + RULES[0].quote, shape: CHECK },
          { title: "Keep the trace", body: RULES[1].role + ". " + RULES[1].quote, shape: LINES },
          { title: "You have the last word", body: "Collaborators propose and explain. People decide what happens.", shape: { kind: "glyph", text: "You", weight: 500 } },
        ]}
      />

      <section className="px-3 pt-10 sm:px-5">
        <div className="vx-dark vx-panel relative overflow-hidden bg-[color:var(--vx-page)]">
          <SwarmField tone="dark" density={0.0016} />
          <div className="relative px-7 py-14 sm:px-14 sm:py-[70px]">
            <SplitHead
              label="Work with us"
              title="Four ways in."
              lead="Whether you want a first collaborator this afternoon or the runtime on your own servers, the conversation starts the same way."
            />
            <ul className="mt-14 border-t border-[color:var(--vx-line)]">
              {WAYS.map((w) => (
                <li key={w.name}>
                  <Link to={w.to} className="group grid grid-cols-[1fr_auto] items-center gap-4 border-b border-[color:var(--vx-line)] py-5 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
                    <span className="text-[18px] tracking-[-0.015em]">{w.name}</span>
                    <span className="vx-label hidden text-[color:var(--vx-quiet)] sm:block">{w.kind}</span>
                    <span className="vx-label hidden text-[color:var(--vx-quiet)] sm:block">{w.where}</span>
                    <ArrowRightIcon size={17} className="transition-transform group-hover:translate-x-1" />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-10">
              <Btn to="/contact" variant="accent">Write to us</Btn>
            </div>
          </div>
        </div>
      </section>

      <VxCapabilities
        chip="What we hold to"
        title="Six things we will not trade away."
        label="Principle"
        items={VALUES.map((v) => ({ title: v.title, body: v.line }))}
      />

      <section className="pb-24 md:pb-32">
        <Container>
          <Label>Our vision</Label>
          <div className="mt-8 grid gap-10 border-t border-[color:var(--vx-line)] pt-10 md:grid-cols-3">
            {VISION.map((v) => (
              <div key={v.title} data-rise>
                <h3 className="text-[26px] leading-[1.1] tracking-[-0.025em]">{v.title}</h3>
                <p className="mt-4 text-[15px] leading-[1.55] text-[color:var(--vx-muted)]">{v.body}</p>
              </div>
            ))}
          </div>
        </Container>
      </section>
    </VxPage>
  );
}
