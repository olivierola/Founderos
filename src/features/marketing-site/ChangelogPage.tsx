import { Btn, Container } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { GlyphTile } from "./vx/VxSwarmKit";

/* ═══ Changelog ══════════════════════════════════════════════════════════════
   Le contenu a changé autant que la forme. L'ancienne version s'arrêtait au
   31 mai et racontait un AUTRE produit — synchronisation de déploiements,
   module SaaS Analytics, coffre à identifiants. Rien de la force de travail IA
   qu'on vend aujourd'hui. Un changelog figé depuis quatre mois dit au visiteur
   que le produit est à l'arrêt ; un changelog qui décrit un produit disparu lui
   dit qu'on ne relit pas nos propres pages.

   Les entrées ci-dessous correspondent à ce qui a réellement été livré. Elles
   restent écrites à la main : un changelog généré depuis les commits raconte
   des correctifs de typage, pas ce qui change pour celui qui s'en sert.

   La forme (10/12/2026) reprend swarm-ai.framer.website/changelog : le titre
   en face d'une ligne grise, puis une entrée par livraison — à gauche une
   tuile où la date (MM.JJ, à la place du numéro de version que nous n'avons
   pas) est dessinée en traits, la date entière et la nature en mono dessous ;
   à droite le titre et ses puces ; un filet entre chaque entrée. */

type Kind = "feature" | "fix" | "release";

interface Entry {
  date: string;
  tag: Kind;
  title: string;
  items: string[];
}

const CHANGELOG: Entry[] = [
  {
    date: "2026-09-19",
    tag: "feature",
    title: "A public stats page for a Cloud collaborator",
    items: [
      "Performance and audience of a public Cloud collaborator, switched on per Cloud collaborator",
      "A conversation's outcome is recorded as it happens, never estimated afterwards",
    ],
  },
  {
    date: "2026-09-19",
    tag: "feature",
    title: "Dictation in every composer, activity orbs, health loop",
    items: [
      "The composer listens everywhere: Cloud collaborator chat, rooms, assistant, public widget",
      "A working Cloud collaborator's state shows in its orb, derived from the family of tools it is using",
      "Health alert on the AI HQ dashboard and a real credit gauge, with an alert at 80%",
    ],
  },
  {
    date: "2026-08-19",
    tag: "feature",
    title: "Two-view workflow editor, complete Stripe webhook",
    items: [
      "One graph, edited either as a document with tokens or as a canvas of nodes",
      "Variables, a live log console, note / set / wait / stop blocks",
      "Renewals, failed payments, cancellations and refunds handled end to end",
      "Learning by demonstration: record a gesture, it becomes a skill",
    ],
  },
  {
    date: "2026-08-12",
    tag: "release",
    title: "Usage-based billing: credits, quotas and plans",
    items: [
      "A run consumes measured credits, not an estimated flat fee",
      "Quotas per plan, Cloud collaborators, services, seats, storage, concurrent runs",
      "Overage is switched on explicitly, and capped",
    ],
  },
  {
    date: "2026-08-11",
    tag: "feature",
    title: "Agent reports become editable",
    items: [
      "One deliverable format, rendered by React components",
      "The report IS the editor: opening a document can no longer lose a block",
      "A deliverable that was not written is no longer announced as published",
    ],
  },
  {
    date: "2026-08-06",
    tag: "release",
    title: "Dashboards per service",
    items: [
      "A collaborator-centred space, rooms, schedules, activity, artifacts",
      "Agent catalogue and invitations at organisation level",
    ],
  },
  {
    date: "2026-07-16",
    tag: "feature",
    title: "MCP servers, Cloud collaborator skills, Admin area",
    items: [
      "A Cloud collaborator can receive tools from a remote MCP server, with OAuth or a static header",
      "Multi-file skills, read on demand rather than loaded in one block",
      "Administration lives in a single area: organisation, subscriptions, super intelligence governance",
    ],
  },
];

const KIND_LABEL: Record<Kind, string> = {
  feature: "New",
  fix: "Fix",
  release: "Release",
};

function fmtDate(iso: string) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

/** The date as the tile draws it, month then day, in place of a version. */
function stamp(iso: string) {
  const [, m, d] = iso.split("-");
  return `${m}.${d}`;
}

export function ChangelogPage() {
  return (
    <VxPage>
      <VxPageHero
        chip="Changelog"
        title="What's new in Cyber."
        lead="Every release, newest first: what shipped, what was fixed, and the date it went out."
        actions={<Btn to="/blog" variant="white">Read the journal</Btn>}
      />
      <section className="pb-24 md:pb-32">
        <Container>
          <ol className="border-t-2 border-[color:var(--vx-line-2)]">
            {CHANGELOG.map((e) => (
              <li key={e.title} data-rise className="grid gap-6 border-b border-[color:var(--vx-line)] py-10 md:grid-cols-[300px_1fr] md:gap-12">
                <div>
                  <GlyphTile text={stamp(e.date)} className="aspect-[16/9] max-w-[300px]" />
                  <p className="vx-label mt-3 text-[color:var(--vx-muted)]">{KIND_LABEL[e.tag]}</p>
                  <p className="vx-label text-[color:var(--vx-quiet)]">{fmtDate(e.date)}</p>
                </div>
                <div className="md:pt-2">
                  <h2 className="text-[clamp(26px,2.6vw,36px)] font-normal leading-[1.1] tracking-[-0.03em]">{e.title}</h2>
                  <ul className="mt-5 flex flex-col gap-2">
                    {e.items.map((it) => (
                      <li key={it} className="flex items-start gap-3 text-[15px] leading-[1.5] text-[color:var(--vx-muted)]">
                        <span className="mt-[10px] h-[1.5px] w-2.5 shrink-0 bg-[color:var(--vx-hot)]" aria-hidden />
                        {it}
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ol>
        </Container>
      </section>
    </VxPage>
  );
}
