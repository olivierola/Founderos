import { useEffect } from "react";
import { Navigate, useParams } from "react-router-dom";
import { PROVIDERS } from "@/lib/providers";
import { POSTS_BY_DATE } from "./blogPosts";
import { Btn } from "./vx/VxKit";
import { VxPage, VxPageHero, splitTitle } from "./vx/VxPage";
import { VxCapabilities, VxFaq, VxMadeOf, VxPosts } from "./vx/VxSections";
import { CHECK, DOC, LINES, SHIELD, SwarmBento, SwarmPills, SwarmSteps, SwarmTrio, TILES, type SwarmStep } from "./vx/VxSwarmKit";
import { PRODUCTS } from "./hn/site";

/* ═══ A product ══════════════════════════════════════════════════════════════
   swarm-ai.framer.website/product, section for section (10/12/2026):

     the title across from a grey line and two pills → a dark panel held on
     screen while four steps scroll past, its strokes taking a new shape at
     each, with "Press to scatter" and mono chips → the bento "Built for
     teams that …" → a title over a wave of pills → a dark panel of three
     large claims. Then ours: what a collaborator is made of, the capability
     grid, related articles and the questions.

   Numbers are counts we can check in the code or the product, never usage:
   we have no measured volume. The bento says its figures are a sample. */

type Content = {
  title: string;
  lead: string;
  demo: "workforce" | "govern";
  steps: SwarmStep[];
  chips: { value: string; label: string }[];
  bento: { title: string; lead: string };
  trio: { title: string; lead: string; items: { big: string; body: string }[] };
  inside: { title: string; lead: string; items: { title: string; body: string; sample: string[] }[] };
  grid: { title: string; items: { title: string; body: string }[] };
  categories: string[];
  faq: { q: string; a: string }[];
};

const CONTENT: Record<string, Content> = {
  agents: {
    title: "One workspace for every Cloud collaborator",
    lead: "Start from a template, bring your company context, connect your tools and hand over the first mission. No code, no integration project.",
    demo: "workforce",
    steps: [
      { title: "Read", body: "It starts where the data already lives: the ledger, the inbox, the CRM. Every read is a call you can open.", shape: LINES },
      { title: "Split", body: "The mission becomes steps you can see before the first one runs, each with the tool it needs.", shape: TILES },
      { title: "Check", body: "Before anything changes, it stops in front of you with the exact call it wants to make, and why.", shape: CHECK },
      { title: "Hand back", body: "You approve, it writes, and you get the finished work with the record of every call behind it.", shape: DOC },
    ],
    chips: [
      { value: "1", label: "brief" },
      { value: "4", label: "steps" },
      { value: "1", label: "approval" },
      { value: "1", label: "trace" },
    ],
    bento: {
      title: "Built for teams that answer for the work.",
      lead: "The parts you notice after the first mission, when a collaborator becomes part of how the team works.",
    },
    trio: {
      title: "Your data stays yours.",
      lead: "A collaborator reads what you grant it and acts with keys it never sees. Nothing is copied over to us.",
      items: [
        { big: "AES-256", body: "Connector credentials encrypted at rest, decrypted server-side at call time only." },
        { big: "0 writes", body: "Nothing written, sent, deleted or paid without a person approving the exact call." },
        { big: "Your cloud", body: "Run it in ours, or the same runtime on your own infrastructure with your own model." },
      ],
    },
    inside: {
      title: "Inside Cyber Workforce",
      lead: "Each Cloud collaborator is described by three separate texts, and the context it receives is assembled per task: only what that task needs.",
      items: [
        {
          title: "Instructions",
          body: "What the Cloud collaborator must do: its job, its rules and the outcome you expect, written the way you would brief a colleague.",
          sample: ["Reconcile invoices monthly", "Flag gaps above €50", "Never write without approval"],
        },
        {
          title: "Soul",
          body: "How it speaks and what it refuses. The same voice in every conversation, whoever asks.",
          sample: ["Short, plain answers", "Refuses to guess a figure", "Same voice in every room"],
        },
        {
          title: "Preferences",
          body: "What you have taught it along the way, applied when the task calls for it, not pasted into every prompt.",
          sample: ["Drafts go out as PDF", "Gaps grouped by supplier", "Learned from your edits"],
        },
      ],
    },
    grid: {
      title: "Everything a Cloud collaborator needs to deliver",
      items: [
        { title: "Templates for every team", body: "Finance, recruiting, support, reporting and sales. Start from one and adjust it in plain language." },
        { title: "Skills it learns by watching", body: "Record a task once by doing it. The Cloud collaborator turns it into a skill it can reuse." },
        { title: "Knowledge it can search", body: "Collections of PDFs, documents and spreadsheets, built once and shared across Cloud collaborators." },
        { title: "Missions on your calendar", body: "Run a mission now, every Monday at 9:00, or once on the first of the month. Each step is checked before the next." },
        { title: "Rooms with people in them", body: "Mention a Cloud collaborator to bring it into a conversation. What it produces stays attached to the room." },
        { title: "Reports, written properly", body: "A dedicated writer drafts every report from your figures with each source cited, then exports what is on screen as PDF." },
      ],
    },
    categories: ["Agents", "Adoption", "Engineering"],
    faq: [
      { q: "Do we need engineers to set up a Cloud collaborator?", a: "No. Cloud collaborators are configured in plain language through the assistant, and connectors sign in with accounts you already have. A self-hosted model or a custom MCP connector is where engineering helps." },
      { q: "Which systems can a Cloud collaborator use?", a: "Any connector you authorise in the service, and anything exposed through a remote MCP server. Each Cloud collaborator only gets the tools you grant it." },
      { q: "Can a Cloud collaborator act without asking?", a: "Reads run directly. Writes, sends, deletions and payments wait for approval unless you switch that specific Cloud collaborator to autonomous mode yourself." },
      { q: "Which model runs our Cloud collaborators?", a: "The platform's model by default. You can point a Cloud collaborator at an OpenAI-compatible endpoint you host instead, so prompts stay on your network." },
      { q: "How is usage billed?", a: "In credits, consumed by what Cloud collaborators actually do. Each plan includes a monthly volume; overage never switches itself on." },
      { q: "Can we stop a run?", a: "Yes, from the composer, at any time. Nothing pending is written once you stop it." },
    ],
  },
  govern: {
    title: "Govern every Cloud collaborator before an auditor asks",
    lead: "A registry synced from what actually runs, guardrails enforced at runtime, approvals in the conversation and an audit trail that exports.",
    demo: "govern",
    steps: [
      { title: "Sync", body: "The registry reads the collaborators that actually run. Nobody keeps an inventory by hand.", shape: TILES },
      { title: "Guard", body: "Rules are checked at runtime against prompts, tool calls and results: log, warn or block.", shape: SHIELD },
      { title: "Approve", body: "Every write stops for a person, in the conversation, with the exact call it wants to make.", shape: CHECK },
      { title: "Record", body: "Arguments, result and duration of every call, replayable end to end and exported as a file.", shape: LINES },
    ],
    chips: [
      { value: "1", label: "registry" },
      { value: "3", label: "guardrail levels" },
      { value: "2", label: "checks per write" },
      { value: "1", label: "audit trail" },
    ],
    bento: {
      title: "Built for teams that answer to an auditor.",
      lead: "Controls that live in the product, not in a policy document someone has to remember.",
    },
    trio: {
      title: "Evidence, not a slide.",
      lead: "We show the mechanisms and the records. Certifications will be listed once they are issued, not before.",
      items: [
        { big: "Runtime", body: "Guardrails enforced while the collaborator works, not reviewed after the fact." },
        { big: "Every call", body: "On the record with its arguments, result, duration and the run it belongs to." },
        { big: "Export", body: "The audit trail leaves as a file in the shape a reviewer asks for." },
      ],
    },
    inside: {
      title: "Inside Cyber Govern",
      lead: "The inventory comes from the systems that actually run Cloud collaborators, not from a form someone forgets to update.",
      items: [
        {
          title: "Registry",
          body: "Every Cloud collaborator, its declared risk, its tool scope and its policies, in one place and synced from runtime.",
          sample: ["5 Cloud collaborators", "Synced just now", "0 unregistered"],
        },
        {
          title: "Guardrails",
          body: "Rules Cloud collaborators follow, read in their context or enforced at runtime against prompts, tool calls and results.",
          sample: ["Personal data · block", "Profanity · warn", "Large export · log"],
        },
        {
          title: "Audit trail",
          body: "Arguments, result, duration and run for every call, replayable end to end and exportable for review.",
          sample: ["ledger.create_credit_note", "1.4 s · success", "Open replay"],
        },
      ],
    },
    grid: {
      title: "Governance that keeps itself current",
      items: [
        { title: "Synced from what actually runs", body: "The registry reads the Cloud collaborators in the product. A registry nobody maintains by hand cannot drift." },
        { title: "Your frameworks, your status", body: "Add the compliance frameworks you work to and keep their status. Nothing is pre-declared on your behalf." },
        { title: "Log, warn or block", body: "Three levels, tested against the traffic you choose: prompts, tool calls, results, or all of them." },
        { title: "A baseline in one click", body: "A new project starts with no rules. Install the recommended baseline, then adjust it to your policy." },
        { title: "Autonomy is a decision", body: "Switching a Cloud collaborator to autonomous mode is explicit, per collaborator, recorded and reversible." },
        { title: "Your own model endpoint", body: "Point a Cloud collaborator at an OpenAI-compatible endpoint you host, so prompts stay on your network." },
      ],
    },
    categories: ["Governance", "Security"],
    faq: [
      { q: "Do you hold SOC 2 or ISO 27001?", a: "Not today, and we won't display them until we do. What we provide are the mechanisms and the evidence: registry, policies, approvals and an exportable audit log." },
      { q: "Where does the registry come from?", a: "From the Cloud collaborators that actually run in the product. You classify their risk and attach policies; you don't maintain the inventory by hand." },
      { q: "What exactly is logged?", a: "For every tool call: the arguments passed, the start of what came back, whether it succeeded, how long it took and the run it belongs to." },
      { q: "Can a guardrail block an action?", a: "Yes. Guardrails run at three levels, log, warn and block, against prompts, tool calls, results, or all of them." },
      { q: "Can prompts stay inside our network?", a: "Yes, by pointing a Cloud collaborator at an OpenAI-compatible endpoint you host. The endpoint's availability and hardening are then yours." },
      { q: "Does this help with the EU AI Act?", a: "It gives you the registry, the risk classification and the records the Act asks a deployer for. Whether you comply is a statement you make; we pre-declare nothing." },
    ],
  },
};

export function ProductPage() {
  const { slug } = useParams();
  const product = PRODUCTS.find((p) => p.slug === slug);
  const content = slug ? CONTENT[slug] : undefined;

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  if (!product || !content) return <Navigate to="/" replace />;

  const related = POSTS_BY_DATE.filter((p) => content.categories.includes(p.category));
  const posts = (related.length >= 3 ? related : POSTS_BY_DATE).slice(0, 6);

  const [head, tail] = splitTitle(content.title, 3);

  return (
    <VxPage>
      <VxPageHero
        chip={product.name}
        title={head}
        lit={tail}
        lead={content.lead}
        actions={
          <>
            <Btn to="/contact" variant="accent">Book a demo</Btn>
            <Btn to="/pricing" variant="white">See pricing</Btn>
          </>
        }
      />

      <SwarmSteps steps={content.steps} chips={content.chips} />

      <SwarmBento title={content.bento.title} lead={content.bento.lead} />

      <SwarmPills
        label="Integrations"
        title="Plugs into your stack."
        lead={`Authorise a tool once and grant each collaborator only what it needs. ${PROVIDERS.length} connectors today, and anything that speaks MCP.`}
        names={PROVIDERS.slice(0, 11).map((p) => p.name)}
        actions={<Btn to="/integrations" variant="white">Every integration</Btn>}
      />

      <SwarmTrio label="Security" title={content.trio.title} lead={content.trio.lead} items={content.trio.items} />

      <VxMadeOf chip="Inside" title={content.inside.title} lead={content.inside.lead} items={content.inside.items} />

      <VxCapabilities chip="Capabilities" title={content.grid.title} items={content.grid.items} ground="soft" label="Capability" />

      <VxPosts chip="Journal" title="Related notes" lead="What we have written on this, and what changed." posts={posts} />

      <VxFaq title="Before you ask." items={content.faq} />
    </VxPage>
  );
}
