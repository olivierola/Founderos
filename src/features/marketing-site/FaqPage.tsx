import { useMemo, useState } from "react";
import { PROVIDERS } from "@/lib/providers";

import { Card, Container, SearchField, Section } from "./vx/VxKit";
import { VxPage, VxPageHero, splitTitle } from "./vx/VxPage";
import { VxFaq, VxSteps } from "./vx/VxSections";

/* ===================== FAQ =====================
   Built on deepgram.com's resource modules (25/11/2026): a title hero with
   the breadcrumb and a search field, the three questions asked on every first
   call answered open in three ruled columns, then pill tabs per category over
   one ruled list, with the category's name and count on the left.

   The editorial rule for the answers: a claim plus the specific that makes it
   checkable. "Yes, it's secure" is not an answer. "Encrypted at rest with
   AES-GCM, never returned in plaintext" is. */

type Item = { q: string; a: string };
type Group = { id: string; label: string; items: Item[] };

/* Asked on essentially every first call, so they are answered before the page
   asks anyone to click anything. */
const HEADLINE: Item[] = [
  {
    q: "What does Cyber actually do?",
    a: "We help companies adopt super intelligence safely. In practice that is three things: we assess where your processes and data stand today, we build the secured foundation so super intelligence has something solid to work on, and we guide adoption across your organisation with the governance and change enablement that makes it stick.",
  },
  {
    q: "How do you handle data security?",
    a: "Credentials are encrypted at rest with AES-GCM and never returned in plaintext to the browser. Every Cloud collaborator runs against scoped tool grants, write actions are approval-gated, and every call is recorded in an exportable audit log. We connect to your systems rather than copying your data into ours.",
  },
  {
    q: "How long before we see something real?",
    a: "Four to eight weeks to the first secured milestone in production. Not a demo: one Cloud collaborator doing one real piece of work, inside your tenant, with the audit trail switched on.",
  },
];

const GROUPS: Group[] = [
  {
    id: "company",
    label: "Working with us",
    items: [
      {
        q: "We are not sure we are ready for super intelligence. Where do we start?",
        a: "With the readiness assessment. It rates every process from L1 to L5 and tells you which work is ready for a Cloud collaborator today, which needs a foundation first, and which should wait. It takes two to three weeks. Most teams find two or three quick wins and one structural gap they did not know about.",
      },
      {
        q: "What industries and company sizes do you work with?",
        a: "From twenty-person teams to enterprises with several thousand seats, with the deepest experience in services, logistics, finance and software. The framework is the same everywhere; the depth of the governance layer scales with your regulatory surface.",
      },
      {
        q: "Are you a consultancy or a software vendor?",
        a: "Both, deliberately. The platform is ours, which is why we can promise things like tenant-level isolation and approval gates on write actions rather than hoping a vendor ships them. The consulting is what makes the platform land, because software alone has never changed how a few hundred people work.",
      },
      {
        q: "What if the assessment says we are not ready?",
        a: "Then we say so, and the roadmap starts with the foundation work rather than with a Cloud collaborator. We would rather lose a quarter of scope than deliver an assistant onto a process that cannot support it.",
      },
    ],
  },
  {
    id: "security",
    label: "Security & data",
    items: [
      {
        q: "Do Cloud collaborators run on our own infrastructure?",
        a: "They can. Agents run inside your tenant with your identity controls and data residency, and you can route inference to a model you host yourself. Your prompts, your data and the resulting IP stay yours.",
      },
      {
        q: "What does the model provider keep?",
        a: "Nothing we can avoid sending, and nothing for training. We document per deployment which provider handles which class of data, in which region, with what retention. That document is part of the delivery, not an appendix you have to ask for.",
      },
      {
        q: "Can a Cloud collaborator act without a human?",
        a: "Reads are free; writes are gated by default. You decide per Cloud collaborator and per toolkit which write actions can be auto-approved once a pattern has proven itself, and every approval, automatic or not, is recorded with its approver.",
      },
      {
        q: "What happens to our data if we leave?",
        a: "You export it and we delete ours. There is no lock-in clause, no proprietary format for the knowledge base, and the Cloud collaborator definitions leave with you.",
      },
    ],
  },
  {
    id: "platform",
    label: "Agents & platform",
    items: [
      {
        q: "What can a Cloud collaborator actually do?",
        a: "Read and write in the systems you connect it to, run multi-step missions with a plan it revises as it goes, call your own tools over MCP, hand work to sub-agents when tasks are independent, and stop to ask a human when it hits an approval gate or an ambiguity.",
      },
      {
        q: "Which systems can you connect to?",
        a: `${PROVIDERS.length} providers today across CRM, billing, support, code hosting, storage and messaging, plus anything that speaks MCP or exposes an HTTP API. No platform migration is required; Cloud collaborators layer onto the environment you already run.`,
      },
      {
        q: "Can Cloud collaborators work in Slack or Teams?",
        a: "Yes. Agents can be mentioned in a channel or replied to in a thread on both, and they post their results back where the conversation started.",
      },
      {
        q: "What stops a Cloud collaborator from looping forever?",
        a: "A controller watches for repeated states and forces a replan or an escalation, and every run carries explicit budgets in time, tokens and tool calls. When a budget runs out the run stops cleanly and keeps whatever it already produced.",
      },
      {
        q: "Which models do you use?",
        a: "The platform routes between models rather than betting on one: a cheap model for routing and extraction, a stronger one when a run escalates. On Enterprise you can bring your own provider keys or point inference at a model you host.",
      },
    ],
  },
  {
    id: "billing",
    label: "Pricing & billing",
    items: [
      {
        q: "What is a credit?",
        a: "One unit of super intelligence work. Credits cover what your Cloud collaborators actually spend at the model providers: language models, vectorisation, transcription. A conversational reply costs about 20 credits, a full mission 300 to 800, indexing a 100-page document about 5.",
      },
      {
        q: "What happens when I run out?",
        a: "Agents stop cleanly and keep whatever they already produced, so nothing is lost mid-run. You can buy a credit pack, which never expires, or move up a plan. Either restores service immediately.",
      },
      {
        q: "Can I change plans later?",
        a: "Yes, anytime. Upgrading is instant and restarts your billing period with the new allowance; downgrading applies at the end of the current period.",
      },
      {
        q: "How does annual billing work?",
        a: "Annual plans are billed once a year for the price of ten months, about 17% off versus monthly.",
      },
      {
        q: "What counts as a ‘service’?",
        a: "One collaborator-centred workspace: its own Cloud collaborators, rooms, schedules and knowledge base. Agencies typically run one service per client.",
      },
      {
        q: "What payment methods do you take?",
        a: "Card via Stripe on every plan. Wire transfer and purchase orders are available on Enterprise.",
      },
    ],
  },
  {
    id: "governance",
    label: "Governance & compliance",
    items: [
      {
        q: "Are you EU AI Act ready?",
        a: "The platform produces what the Act asks a deployer for: a registry of every AI system with its owner and data scope, a risk class per system with the reasoning recorded, documented human oversight where it exists, and exportable logs. The registry syncs from the runtime rather than from a form, so it cannot drift out of date.",
      },
      {
        q: "How long are audit logs kept?",
        a: "Ninety days on Individual, one year on Pro, two years on Agencies, three years plus export on Enterprise.",
      },
      {
        q: "Who decides what a Cloud collaborator is allowed to touch?",
        a: "You do, per Cloud collaborator, through scoped tool grants. The grant, its approver and its date are part of the registry, so nobody in your organisation can widen a Cloud collaborator's reach without leaving a trace.",
      },
      {
        q: "Can we run our own approval workflow?",
        a: "Yes. Approvals can be routed to a named person, a role, or a channel, and repeated identical requests can be auto-approved once you have decided a pattern is safe.",
      },
    ],
  },
  {
    id: "support",
    label: "Support & delivery",
    items: [
      {
        q: "What does the managed retainer include?",
        a: "A named architect, functional consultant and developer who already know your environment, keeping the platform healthy, drift monitored, governance current and the roadmap moving. It is a monthly engagement, not a ticket queue.",
      },
      {
        q: "How fast do you respond?",
        a: "Email support on Individual, priority on Pro and Agencies, a dedicated CSM on Enterprise. SLAs run from 99% to 99.9% depending on plan, and customer success replies within four hours during EU business days.",
      },
      {
        q: "Do you train our team, or do you keep the keys?",
        a: "We train. The point of the engagement is that you can operate what we built: every Cloud collaborator, policy and workflow is documented and handed over, and a hundred percent of the resulting IP is yours.",
      },
    ],
  },
];

const ALL_ITEMS = GROUPS.flatMap((g) => g.items.map((it) => ({ ...it, group: g.label })));

export function FaqPage() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    ...g,
    items: q ? g.items.filter((it) => (it.q + " " + it.a).toLowerCase().includes(q)) : g.items,
  })).filter((g) => g.items.length > 0);
  const [head, tail] = splitTitle("Everything teams ask, answered properly", 2);

  return (
    <VxPage>
      <VxPageHero
        chip="FAQ"
        title={head}
        lit={tail}
        lead="What a Cloud collaborator is allowed to do, where your data goes, what it costs, and what we will not promise."
      />

      <Section>
        <Container>
          <div data-rise className="mx-auto max-w-[560px]">
            <SearchField value={query} onChange={setQuery} placeholder="Search the questions…" label="Search the questions" />
          </div>
          <div data-rise className="mt-14 flex flex-col gap-4">
            {HEADLINE.map((it) => (
              <Card key={it.q} tone="brand" className="p-7">
                <h2 className="vx-h4">{it.q}</h2>
                <p className="vx-body mt-3 !text-[color:var(--vx-text)]">{it.a}</p>
              </Card>
            ))}
          </div>
        </Container>
      </Section>

      {groups.map((g) => (
        <VxFaq key={g.id} chip={g.label} title={g.label} items={g.items} />
      ))}

      {/* The page cannot answer everything; say where the rest is written. */}
      <VxSteps
        chip="Still not answered"
        title="Where the rest is written down."
        lead="Everything on this site describes a mechanism that exists in the product, limits included."
        steps={[
          { t: "The docs", b: "How the product behaves, object by object, on one page." },
          { t: "The changelog", b: "What shipped and when, with the date on every line." },
          { t: "A person", b: "Write to us and someone who built it replies within one working day." },
        ]}
      />

      {groups.length === 0 && (
        <Section>
          <Container>
            <p className="vx-body text-center">Nothing matches that yet. Try another word.</p>
          </Container>
        </Section>
      )}
    </VxPage>
  );
}
