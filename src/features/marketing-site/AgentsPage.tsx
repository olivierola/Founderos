import {
  BriefcaseIcon,
  ChatCircleDotsIcon,
  CodeIcon,
  FileTextIcon,
  GlobeIcon,
  MagnifyingGlassIcon,
  UsersThreeIcon,
  VideoCameraIcon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Btn, Container } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { VxFaq } from "./vx/VxSections";
import {
  BentoCard,
  DOC,
  LINES,
  SplitHead,
  SwarmIndex,
  SwarmStatsRow,
  SwarmSteps,
  SwarmTrio,
  TILES,
  type IndexRow,
} from "./vx/VxSwarmKit";

/* ═══ Agents ═════════════════════════════════════════════════════════════════
   swarm-ai.framer.website/agents (10/12/2026): the title across from a line
   and a pill, then a sticky dark card whose strokes draw the icon of the row
   under the cursor, beside the list of every kind of agent. Then what the
   reference has no page for and we do: agent teams, a mission taken on by a
   team step by step, what a team shares, and what every agent carries.

   Each kind listed exists in the product today. The right-hand column says
   where it works, not a score: we publish no rate we have not measured. */

const KINDS: IndexRow[] = [
  {
    key: "collaborator",
    icon: BriefcaseIcon,
    name: "Cloud collaborator",
    line: "Works inside your systems, takes missions and stops before it writes.",
    stat: "Your systems",
    statLabel: "works in",
    to: "/product/agents",
  },
  {
    key: "team",
    icon: UsersThreeIcon,
    name: "Agent team",
    line: "A lead and its members share one machine and one plan for a mission.",
    stat: "One mission",
    statLabel: "works on",
    tag: "Team",
  },
  {
    key: "specialist",
    icon: MagnifyingGlassIcon,
    name: "Specialist",
    line: "Called by a collaborator for one part of the job, with its own tools.",
    stat: "Inside a run",
    statLabel: "works in",
  },
  {
    key: "public",
    icon: GlobeIcon,
    name: "Public agent",
    line: "Answers your visitors on a widget or its own page, with opt-in stats.",
    stat: "Your website",
    statLabel: "works on",
  },
  {
    key: "embedded",
    icon: CodeIcon,
    name: "Embedded agent",
    line: "Runs inside your own product, through an API key and the SDK.",
    stat: "Your product",
    statLabel: "works in",
  },
  {
    key: "meeting",
    icon: VideoCameraIcon,
    name: "Meeting agent",
    line: "Joins the call, keeps the transcript and files the actions afterwards.",
    stat: "Your meetings",
    statLabel: "works in",
  },
  {
    key: "writer",
    icon: FileTextIcon,
    name: "Report writer",
    line: "Drafts reports from your own figures, every source cited, as PDF.",
    stat: "Your figures",
    statLabel: "works from",
  },
  {
    key: "assistant",
    icon: ChatCircleDotsIcon,
    name: "Assistant",
    line: "Sets the rest up with you in plain language, docked in the app.",
    stat: "The app",
    statLabel: "works in",
  },
];

const TEAM_STEPS = [
  { title: "Brief", body: "You give the team one brief, in your own words. The lead reads it and the context it points to.", shape: LINES },
  { title: "Agree", body: "The members confer on how to take it on, each from what it does best, before anything runs.", shape: { kind: "ring" } as const },
  { title: "Ask", body: "What the brief leaves open comes back to you as questions, not as guesses.", shape: { kind: "glyph", text: "?", weight: 600 } as const },
  { title: "Split", body: "The plan is cut into parts, one per member, visible to everyone in the team and to you.", shape: TILES },
  { title: "Hand off", body: "Work passes from member to member with its context, and comes back to you finished.", shape: DOC },
];

const FAQ = [
  {
    q: "What is the difference between a collaborator and a team?",
    a: "A collaborator takes a mission on its own. A team is a lead and several members that take one mission together: they agree on a plan, split it and hand work to each other, on a machine they share.",
  },
  {
    q: "Who decides which agent does what?",
    a: "You choose the members of a team. The lead proposes how to split a mission, and you see the plan before the work starts.",
  },
  {
    q: "Do agents in a team see each other's secrets?",
    a: "No. A team's protected folder is never shown to the models, and connector credentials stay on our side whatever the agent.",
  },
  {
    q: "Can an agent act without approval?",
    a: "Reads run directly. Writes, sends, deletions and payments wait for a person, for a team as for a single collaborator, unless you switch a specific agent to autonomous mode yourself.",
  },
  {
    q: "Which models do agents run on?",
    a: "Each agent has a model route: the platform's default, a tier you pick, or an OpenAI-compatible endpoint you host.",
  },
];

/** What a team shares, drawn as the product shows it. Sample names. */
function TeamShares() {
  const roster = [
    { role: "Lead", name: "Finance collaborator", on: true },
    { role: "Member", name: "Researcher" },
    { role: "Member", name: "Reviewer" },
    { role: "Person", name: "You, who approve" },
  ];
  const plan = [
    { t: "Read March invoices", done: true },
    { t: "Match them to purchase orders", done: true },
    { t: "Draft the credit notes", done: false },
    { t: "Review before approval", done: false },
  ];
  return (
    <section className="py-24 md:py-36">
      <Container>
        <SplitHead
          label="Agent teams"
          title="What a team shares."
          lead="A team is more than several agents in one conversation: it has a lead, a plan, a machine and a folder of its own."
        />
        <div className="mt-12 grid gap-3 lg:grid-cols-3">
          <BentoCard dark className="lg:col-span-2" label="Roster" title="A lead and its members" body="The lead holds the brief and the plan; each member takes the part it is built for. You stay on the roster as the one who approves.">
            <ul className="grid gap-2 sm:grid-cols-2">
              {roster.map((r) => (
                <li key={r.name} className="flex items-center justify-between rounded-[14px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] px-4 py-3">
                  <span className="text-[15px]">{r.name}</span>
                  <span className={cn("vx-label rounded-full px-2 py-0.5", r.on ? "bg-[color:var(--vx-inv)] text-[color:var(--vx-on-inv)]" : "bg-[color:var(--vx-fill-2)] text-[color:var(--vx-muted)]")}>
                    {r.role}
                  </span>
                </li>
              ))}
            </ul>
          </BentoCard>
          <BentoCard label="Machine" title="One machine for the team" body="A Linux machine the members share: files written by one are there for the next.">
            <ul className="vx-mono flex flex-col gap-1.5 rounded-[14px] bg-[color:var(--vx-soft)] p-4 text-[12.5px] text-[color:var(--vx-muted)]">
              <li className="text-[color:var(--vx-text)]">/team</li>
              <li className="pl-4">workspace/</li>
              <li className="pl-8">invoices-march.csv</li>
              <li className="pl-8">credit-notes.md</li>
              <li className="pl-4">protected/ <span className="text-[color:var(--vx-hot)]">locked</span></li>
            </ul>
          </BentoCard>
          <BentoCard label="Protected folder" title="Secrets no model reads" body="The team's protected folder belongs to the machine's group. Its content is never put in front of a model.">
            <div className="grid h-[150px] place-items-center rounded-[14px] bg-[color:var(--vx-soft)]">
              <span className="vx-label rounded-full border border-[color:var(--vx-line-2)] px-3 py-1.5 text-[color:var(--vx-muted)]">Hidden from every model</span>
            </div>
          </BentoCard>
          <BentoCard label="Plan" title="One plan, visible to all" body="Who does which part, what is done and what is waiting, in front of the team and of you.">
            <ul className="flex flex-col gap-2 rounded-[14px] bg-[color:var(--vx-soft)] p-4 text-[14px]">
              {plan.map((p) => (
                <li key={p.t} className="flex items-center gap-2.5">
                  <span
                    className={cn("h-3.5 w-3.5 shrink-0 rounded-full border", p.done ? "border-transparent bg-[color:var(--vx-text)]" : "border-[color:var(--vx-line-2)]")}
                    aria-hidden
                  />
                  <span className={p.done ? "text-[color:var(--vx-muted)] line-through" : ""}>{p.t}</span>
                </li>
              ))}
            </ul>
          </BentoCard>
          <BentoCard label="Handoffs" title="Work passed with its context" body="When a member hands work on, the next one gets what it needs to carry on, not the whole history.">
            <ul className="vx-mono flex flex-col gap-2 rounded-[14px] bg-[color:var(--vx-soft)] p-4 text-[12px] text-[color:var(--vx-muted)]">
              <li><span className="text-[color:var(--vx-text)]">lead</span> → researcher: 3 suppliers to check</li>
              <li><span className="text-[color:var(--vx-text)]">researcher</span> → lead: 2 price changes found</li>
              <li><span className="text-[color:var(--vx-text)]">lead</span> → reviewer: draft credit notes</li>
              <li><span className="text-[color:var(--vx-text)]">reviewer</span> → you: ready to approve</li>
            </ul>
          </BentoCard>
        </div>
      </Container>
    </section>
  );
}

export function AgentsPage() {
  return (
    <VxPage>
      <VxPageHero
        chip="Agents"
        title="Eight kinds of agent."
        lit="One way to trust them."
        lead="Each one does a single kind of job well, and none of them writes without you. Alone or as a team, they run on the same rules."
        actions={
          <>
            <Btn to="/contact" variant="accent">Book a demo</Btn>
            <Btn to="/signup" variant="white">Start for free</Btn>
          </>
        }
      />

      <SwarmIndex rows={KINDS} caption="Point at an agent" count={`${KINDS.length} kinds, one runtime`} />

      <section className="pb-10">
        <Container>
          <SplitHead
            label="A team takes a mission"
            title="Five moves, start to finish."
            lead="What happens when you hand a mission to a team rather than to one collaborator."
          />
        </Container>
      </section>

      <SwarmSteps
        steps={TEAM_STEPS}
        chips={[
          { value: "1", label: "brief" },
          { value: "1", label: "lead" },
          { value: "1", label: "shared machine" },
          { value: "1", label: "plan" },
        ]}
      />

      <TeamShares />

      <SwarmTrio
        label="What every agent carries"
        title="Three texts, written once."
        lead="Every agent, alone or in a team, is described by three separate texts. The context it receives is assembled per task, with only what that task needs."
        items={[
          { big: "Instructions", body: "What it must do: its job, its rules and the outcome you expect, written as you would brief a colleague." },
          { big: "Soul", body: "How it speaks and what it refuses. The same voice in every conversation, whoever asks." },
          { big: "Preferences", body: "What you have taught it along the way, applied when the task calls for it." },
        ]}
      />

      <section className="py-24 md:py-32">
        <Container>
          <SplitHead label="The same rules for all" title="Set per agent, enforced on every call." />
          <SwarmStatsRow
            className="mt-12"
            items={[
              { value: "1 scope", label: "the tools an agent is granted, and nothing outside them" },
              { value: "1 budget", label: "per run and per month; a run stops when it is spent" },
              { value: "1 route", label: "the model it runs on: default, a tier, or your own endpoint" },
              { value: "1 trace", label: "arguments, result and duration of every call it makes" },
            ]}
          />
        </Container>
      </section>

      <VxFaq title="Before you ask." items={FAQ} />
    </VxPage>
  );
}
