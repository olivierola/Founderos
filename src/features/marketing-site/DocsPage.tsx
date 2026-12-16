import { useMemo, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react";

import { Container, SearchField, Section } from "./vx/VxKit";
import { VxPage, VxPageHero, splitTitle } from "./vx/VxPage";

/* ═══ Documentation ══════════════════════════════════════════════════════════
   L'ancienne page était une façade. Un champ de recherche qui n'était relié à
   rien, trois raccourcis vers un « tour produit de 5 minutes », un « guide
   d'architecture » et « 80+ recettes de widgets » qui n'existent pas — et des
   <div> présentés comme des liens. Une page de documentation qui ne documente
   rien coûte plus cher que pas de page du tout : elle est le premier endroit où
   un acheteur technique va vérifier qu'on est sérieux.

   Celle-ci porte le contenu réel. Pas de liens vers des pages à écrire : ce
   qu'il y a à dire est ici, sur une page, et la recherche filtre ce qui y est
   effectivement écrit. Quand un site de docs complet existera, cette page en
   deviendra le sommaire — d'ici là elle se suffit.

   Chaque affirmation ci-dessous décrit un comportement vérifié dans le produit
   au moment de l'écriture (23/09/2026), limites comprises. Traduite en anglais
   le 01/10/2026 pour que tout le site parle une seule langue.

   La forme (25/11/2026) suit les pages ressources de deepgram.com : un titre
   avec son fil d'Ariane, une table des matières collante à gauche en étiquettes
   mono, la prose en Work Sans à droite, et les points à retenir dans des
   cartes vitrées. */

interface Topic {
  id: string;
  section: string;
  title: string;
  body: string;
  points?: string[];
}

const TOPICS: Topic[] = [
  // ── Concepts ──────────────────────────────────────────────────────────────
  {
    id: "workspace",
    section: "The objects",
    title: "Workspace, project, service",
    body:
      "A workspace carries billing, members and roles. It contains projects, and a project contains services. A service is the unit that matters day to day: a collaborator-centred dashboard with its own rooms, schedules, connections and knowledge base. An agency usually keeps one service per client.",
    points: [
      "Quotas (agents, services, seats, storage) apply to the workspace, not to the project",
      "A connection to an external tool belongs to ONE service, or to one person within that service",
    ],
  },
  {
    id: "agent",
    section: "The objects",
    title: "Internal and public Cloud collaborators",
    body:
      "An internal Cloud collaborator works for your team: it has tools, missions, a schedule, and it hands in deliverables. A public Cloud collaborator faces your customers, it is the one behind a website widget, a Slack or a Teams channel. Both appear in the same directory, told apart by a badge; you configure them in the dashboard of the service that employs them.",
  },
  {
    id: "three-files",
    section: "The objects",
    title: "The three files of a Cloud collaborator",
    body:
      "A Cloud collaborator is described by three separate texts. The instructions say what it must do. The soul says how it speaks and what it refuses. The preferences keep what you have taught it along the way. The context sent to the model is assembled per task: only the skills and preferences relevant to the task at hand go in.",
  },

  // ── Getting started ───────────────────────────────────────────────────────
  {
    id: "first-agent",
    section: "Getting started",
    title: "Create your first Cloud collaborator",
    body:
      "Start from a Cloud collaborator template rather than a blank page: it comes with instructions, a coherent set of tools and typical missions you adjust. Then describe your company's context, what you do, for whom, in what vocabulary. That context feeds every Cloud collaborator's system prompt, so you fill it in once and it serves everywhere.",
    points: [
      "A Cloud collaborator without substantial instructions stays flagged “to configure” until it has something to work with",
      "Skills are added as you go: you can record one by doing the task yourself",
    ],
  },
  {
    id: "connect",
    section: "Getting started",
    title: "Connect your tools",
    body:
      "A connection is authorised from the service's Connectors tab, with your own account and through OAuth when the tool offers it. You then choose, Cloud collaborator by Cloud collaborator, which tools of that connection it is granted. A Cloud collaborator can only call what it has been granted.",
    points: [
      "An internal system without a ready-made connector goes through a remote MCP server, declared once",
      "Credentials are encrypted at rest and decrypted only server-side, at call time",
    ],
  },
  {
    id: "knowledge",
    section: "Getting started",
    title: "Give it knowledge",
    body:
      "A knowledge collection groups documents your Cloud collaborators can search. Drop in PDFs, Word documents, spreadsheets; the content is chunked and indexed. The same collection can be attached to several Cloud collaborators, you build it once.",
  },

  // ── Day to day ────────────────────────────────────────────────────────────
  {
    id: "approvals",
    section: "Day to day",
    title: "Approve an action",
    body:
      "When a Cloud collaborator wants to do something that writes, sends, deletes or pays, it stops and asks you, in the conversation. The run stays alive while it waits. You can approve once, allow repeats of the same action up front, or allow everything for a given tool.",
    points: [
      "Reads, searching, listing, looking something up, run without asking",
      "Two checks decide: a list of verbs, then a judgement on what the list lets through. The second can only add an approval",
      "A Cloud collaborator you switch to autonomous mode no longer waits: an explicit, reversible choice",
    ],
  },
  {
    id: "missions",
    section: "Day to day",
    title: "Missions and scheduling",
    body:
      "A mission is work handed to a Cloud collaborator, with an expected result. It can run on demand, on a cadence, or at a set date. The Cloud collaborator breaks its mission into steps, checks its own work at each stage, and says when it is going round in circles rather than insisting.",
  },
  {
    id: "deliverables",
    section: "Day to day",
    title: "Deliverables and reports",
    body:
      "What a Cloud collaborator produces lands in the service's artifacts: documents, spreadsheets, presentations. Reports are written by a dedicated system Cloud collaborator, from the figures in your data, with sources cited. A report opens in an editor and can be reworked by hand; the PDF export starts from what is on screen.",
  },
  {
    id: "rooms",
    section: "Day to day",
    title: "Rooms",
    body:
      "A room is a conversation between several people and Cloud collaborators. Mention a Cloud collaborator to bring it in, follow its work live, and the artifacts it produces stay attached to the room. A Cloud collaborator can also hand independent sub-tasks to short-lived Cloud collaborators working in parallel.",
  },

  // ── Governance ────────────────────────────────────────────────────────────
  {
    id: "guardrails",
    section: "Governance",
    title: "Guardrails",
    body:
      "A guardrail is a written rule Cloud collaborators must follow. It can be documentary, read by the Cloud collaborator in its context, or enforced at runtime, with a detection pattern tested against the traffic: prompts, tool calls, results, or all of them. Three levels: log, warn, block.",
    points: ["A new project has no guardrails: install the recommended baseline in one click, then adjust it"],
  },
  {
    id: "audit",
    section: "Governance",
    title: "Log and traceability",
    body:
      "Every tool call records the arguments passed, the start of what came back, whether it succeeded, how long it took and the run it belongs to, which you open to replay the whole sequence. The log exports. Long values are truncated in storage: you read enough to judge, not a copy of your data.",
  },
  {
    id: "registry",
    section: "Governance",
    title: "Registry and compliance",
    body:
      "The registry lists your Cloud collaborators, declared risks, policies, controls and the human decisions taken. You add your compliance frameworks and keep their status. We pre-declare no status: compliance is a statement that commits you, not a box ticked by default.",
  },

  // ── Models & costs ────────────────────────────────────────────────────────
  {
    id: "models",
    section: "Models & costs",
    title: "Which model runs a Cloud collaborator",
    body:
      "By default a Cloud collaborator runs on the platform's model. You can instead point it at an OpenAI-compatible endpoint you host, vLLM on your network, a GPU pod of your own, and your prompts then never leave your infrastructure. The choice is made Cloud collaborator by Cloud collaborator.",
  },
  {
    id: "credits",
    section: "Models & costs",
    title: "Credits and quotas",
    body:
      "Usage is measured in credits, consumed by what Cloud collaborators actually do. Each plan includes a monthly volume and sets limits: Cloud collaborators, services, seats, storage, concurrent runs. Overage never switches itself on, you allow it and you cap it.",
    points: [
      "An alert fires at 80% of the included volume, before you hit the wall",
      "There is no free trial: the subscription is billed when you subscribe",
    ],
  },
];

const SECTIONS = Array.from(new Set(TOPICS.map((t) => t.section)));

/* Each section's heading, in one sentence. */
const SECTION_TITLE: Record<string, string> = {
  "The objects": "What the product is made of",
  "Getting started": "Where to start",
  "Day to day": "What happens next",
  Governance: "What protects you",
  "Models & costs": "What it costs, and on which model",
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function DocsPage() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const topics = q
    ? TOPICS.filter((t) => (t.title + " " + t.body + " " + t.section).toLowerCase().includes(q))
    : TOPICS;
  const sections = SECTIONS.filter((sec) => topics.some((t) => t.section === sec));
  const [head, tail] = splitTitle("How it works, on one page", 2);

  return (
    <VxPage>
      <VxPageHero
        chip="Docs"
        title={head}
        lit={tail}
        lead="The product's objects, getting started, what happens day to day and what governance covers. Everything is here; the search only filters what is written."
      />

      <Section>
        <Container>
          <div data-rise className="mx-auto max-w-[560px]">
            <SearchField value={query} onChange={setQuery} placeholder="Search: approval, credits, MCP…" label="Search the docs" />
          </div>

          <div className="mt-16 grid gap-12 lg:grid-cols-[240px_1fr] lg:gap-16">
            <nav data-rise className="lg:sticky lg:top-8 lg:self-start" aria-label="Contents">
              <p className="vx-label text-[color:var(--vx-muted)]">{topics.length} topics</p>
              <ul className="mt-6 flex flex-col gap-5">
                {sections.map((sec) => (
                  <li key={sec}>
                    <p className="vx-label text-[color:var(--vx-text)]">{SECTION_TITLE[sec] ?? sec}</p>
                    <ul className="mt-3 flex flex-col gap-2">
                      {topics.filter((t) => t.section === sec).map((t) => (
                        <li key={t.title}>
                          <a href={`#${slug(t.title)}`} className="vx-link text-[15px]">{t.title}</a>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="flex flex-col gap-16">
              {sections.map((sec) => (
                <section key={sec} data-rise>
                  <p className="vx-label text-[color:var(--vx-brand)]">{sec}</p>
                  <h2 className="vx-h2 mt-5 text-balance">{SECTION_TITLE[sec] ?? sec}</h2>
                  <div className="mt-10 flex flex-col gap-10">
                    {topics.filter((t) => t.section === sec).map((t) => (
                      <article key={t.title} id={slug(t.title)} className="scroll-mt-24">
                        <h3 className="vx-h3">{t.title}</h3>
                        <p className="vx-body mt-4 max-w-[72ch] whitespace-pre-line">{t.body}</p>
                      </article>
                    ))}
                  </div>
                </section>
              ))}
              {topics.length === 0 && <p className="vx-body">Nothing matches that yet. Try another word.</p>}
            </div>
          </div>
        </Container>
      </Section>
    </VxPage>
  );
}
