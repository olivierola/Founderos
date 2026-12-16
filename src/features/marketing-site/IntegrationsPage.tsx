import { useMemo, useState } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { PROVIDERS, type ProviderCategory } from "@/lib/providers";
import { cn } from "@/lib/utils";
import { SwarmField } from "@/components/swarm/SwarmField";
import { Btn, Container, PillTabs, SearchField } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { VxCapabilities, VxFaq } from "./vx/VxSections";
import { IconCard, Label, SplitHead } from "./vx/VxSwarmKit";

/* ═══ Integrations ═══════════════════════════════════════════════════════════
   swarm-ai.framer.website/integrations, section for section (10/12/2026):

     the title across from a line and two pills → a sticky dark card whose
     strokes draw the tool under the cursor, beside a grid of tool cards →
     a dark panel "Don't see yours?" with a request beside it. Then ours:
     what connecting means, the whole catalogue with search, the questions.

   What the page says is unchanged from the previous version, because it is
   what holds: these are the tools a Cloud collaborator knows how to connect
   to, the connection is authorised by you, its scope is explicit, and what
   writes waits for your approval. The list comes from `src/lib/providers.ts`,
   the connectors actually wired in; the full catalogue sits behind sign-in,
   and an honestly partial list beats an inflated number. */

const CATEGORY_LABEL: Record<ProviderCategory, string> = {
  repo: "Code",
  payments: "Payments",
  backend: "Back-end",
  hosting: "Hosting",
  ai: "AI & models",
  analytics: "Analytics",
  email: "Email",
  monitoring: "Monitoring",
  messaging: "Messaging",
  storage: "Storage",
  automation: "Automation",
  security: "Security",
  crm: "CRM & sales",
  marketing: "Marketing",
  hr: "HR",
  design: "Design",
  data: "Data",
  tooling: "Tooling",
};

const label = (c: string) => CATEGORY_LABEL[c as ProviderCategory] ?? c;

const PRINCIPLES = [
  {
    title: "You authorise",
    body: "The connection uses your own account, through OAuth when the tool offers it. You revoke it from the same place.",
  },
  {
    title: "The collaborator gets a scope",
    body: "A Cloud collaborator only sees the tools it has been granted. Outside that scope, the call stops dead.",
  },
  {
    title: "Writing waits for you",
    body: "Searching and reading run directly. Writing, sending and deleting ask for your approval in the conversation.",
  },
];

const FAQ = [
  {
    q: "Which systems can you connect to?",
    a: `${PROVIDERS.length} providers today across CRM, billing, support, code hosting, storage and messaging, plus anything that speaks MCP or exposes an HTTP API. No platform migration is required; Cloud collaborators layer onto the environment you already run.`,
  },
  {
    q: "Who authorises a connection?",
    a: "You do, from the service's Connectors tab, with your own account and through OAuth when the tool offers it. You then choose, Cloud collaborator by Cloud collaborator, which tools of that connection it is granted.",
  },
  {
    q: "Where are the credentials kept?",
    a: "Credentials are encrypted at rest and decrypted only server-side, at call time. The browser never sees them in clear.",
  },
  {
    q: "What about an internal system with no connector?",
    a: "It goes through a remote MCP server, yours or a vendor's, declared once with OAuth or an authentication header. That is the route for an internal system that will never have a ready-made connector.",
  },
  {
    q: "Can Cloud collaborators work in Slack or Teams?",
    a: "Yes. Agents can be mentioned in a channel or replied to in a thread on both, and they post their results back where the conversation started.",
  },
];

/* ── The catalogue ──────────────────────────────────────────────────────── */
function Catalogue() {
  const [search, setSearch] = useState("");
  const cats = useMemo(
    () => Array.from(new Set(PROVIDERS.map((p) => p.category))).sort((a, b) => label(a).localeCompare(label(b), "en")),
    [],
  );
  const tabs = ["all", ...cats];
  const [tab, setTab] = useState(0);
  const [all, setAll] = useState(false);
  const active = tabs[tab] ?? "all";

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PROVIDERS.filter((p) => {
      if (active !== "all" && p.category !== active) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.slug.includes(q) || p.description.toLowerCase().includes(q);
    });
  }, [search, active]);

  /* "All" with no search shows the first rows only, behind a pill: a wall of
     87 cards is a list nobody reads. A category or a search shows everything. */
  const capped = active === "all" && !search.trim() && !all;
  const visible = capped ? list.slice(0, 16) : list;

  return (
    <section id="catalogue" className="py-24 md:py-32">
      <Container>
        <div data-reveal className="grid gap-6 lg:grid-cols-12">
          <h2 className="text-[clamp(36px,4vw,56px)] font-normal leading-[1.04] tracking-[-0.03em] lg:col-span-7">{PROVIDERS.length} tools, already wired in.</h2>
          <div className="lg:col-span-5 lg:self-end">
            <SearchField value={search} onChange={setSearch} placeholder="Search a tool…" label="Search a tool" className="lg:ml-auto" />
          </div>
        </div>

        <PillTabs
          tabs={tabs.map((c) => `${c === "all" ? "All" : label(c)} ${c === "all" ? PROVIDERS.length : PROVIDERS.filter((p) => p.category === c).length}`)}
          value={tab}
          onChange={setTab}
          className="mt-10"
        />

        {list.length === 0 ? (
          <div className="mt-8 flex flex-col items-start gap-5 rounded-[20px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-8">
            <p className="text-[17px]">No tool matches. Tell us which one you need, we add them.</p>
            <Btn to="/contact" variant="ink">Request an integration</Btn>
          </div>
        ) : (
          <ul key={active} className="amp-in mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6 xl:grid-cols-4">
            {visible.map((p) => {
              const Icon = p.icon;
              return (
                <li key={p.slug} className="flex flex-col rounded-[18px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[color:var(--vx-soft)] text-[color:var(--vx-text)]">
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-[18px] tracking-[-0.015em]">{p.name}</h3>
                      <p className="vx-label mt-0.5 text-[color:var(--vx-quiet)]">{label(p.category)}</p>
                    </div>
                  </div>
                  <p className="mt-4 line-clamp-3 text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">{p.description}</p>
                </li>
              );
            })}
          </ul>
        )}
        {capped && list.length > visible.length && (
          <div className="mt-10 flex justify-center">
            <Btn onClick={() => setAll(true)} variant="ink">
              Show all {list.length} tools
            </Btn>
          </div>
        )}
      </Container>
    </section>
  );
}

/* ── The sticky card and the featured tools ──────────────────────────────── */

const FEATURED = ["github", "slack", "notion", "stripe", "hubspot", "salesforce", "linear", "teams", "googlesheets", "sentry"];

function Featured() {
  const tools = useMemo(() => {
    const picked = FEATURED.map((slug) => PROVIDERS.find((p) => p.slug === slug)).filter((p): p is (typeof PROVIDERS)[number] => !!p);
    return (picked.length >= 6 ? picked : PROVIDERS.slice(0, 10)).slice(0, 10);
  }, []);
  const [on, setOn] = useState(0);
  const cur = tools[on] ?? tools[0];
  return (
    <section className="pb-24 md:pb-32">
      <Container className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:gap-6">
        <div className="hidden lg:block">
          <div className="sticky top-24">
            <IconCard row={{ key: cur.slug, icon: cur.icon, name: cur.name, line: "" }} caption="Point at a tool" count={`${PROVIDERS.length} tools, one scope each`} />
          </div>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((p, i) => {
            const Icon = p.icon;
            const n = p.fields.length;
            return (
              <li
                key={p.slug}
                data-rise
                onMouseEnter={() => setOn(i)}
                className={cn(
                  "flex min-h-[230px] flex-col rounded-[20px] border bg-[color:var(--vx-card)] p-5 transition-colors",
                  i === on ? "border-[color:var(--vx-line-2)]" : "border-[color:var(--vx-line)]",
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-[color:var(--vx-soft)]">
                    <Icon size={16} weight="bold" />
                  </span>
                  <span className="vx-label rounded-full bg-[color:var(--vx-fill-2)] px-2 py-0.5 text-[color:var(--vx-muted)]">{label(p.category)}</span>
                </div>
                <h3 className="mt-5 text-[28px] leading-none tracking-[-0.03em]">{p.name}</h3>
                <p className="mt-3 text-[14px] leading-[1.45] text-[color:var(--vx-muted)]">{p.description}</p>
                <div className="mt-auto flex items-center justify-between border-t border-[color:var(--vx-line)] pt-4">
                  <span className="vx-label text-[color:var(--vx-quiet)]">
                    {n === 0 ? "Sign in to connect" : `${n} field${n > 1 ? "s" : ""} to connect`}
                  </span>
                  <ArrowRightIcon size={17} />
                </div>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}

/* ── Don't see yours? ────────────────────────────────────────────────────── */

function Missing() {
  return (
    <section className="px-3 sm:px-5">
      <div className="vx-dark vx-panel relative overflow-hidden bg-[color:var(--vx-page)]">
        <SwarmField tone="dark" density={0.0018} />
        <div className="relative grid gap-10 px-7 py-14 sm:px-14 sm:py-[70px] lg:grid-cols-[1fr_1.1fr] lg:items-center">
          <div>
            <Label className="text-[color:var(--vx-quiet)]">MCP and HTTP</Label>
            <h2 className="mt-5 max-w-[14ch] text-[clamp(36px,4vw,56px)] font-normal leading-[1.04] tracking-[-0.03em]">
              Don&apos;t see yours? Plug it in over MCP.
            </h2>
            <p className="mt-5 max-w-[44ch] text-[15px] leading-[1.5] text-[color:var(--vx-muted)]">
              Declare a remote MCP server once, with OAuth or a header, and its tools can be granted like any other.
              Tell us which tool you need and we will wire it.
            </p>
            <div className="mt-7 flex flex-wrap gap-2">
              <Btn to="/contact" variant="accent">Request an integration</Btn>
              <Btn to="/docs" variant="white">Read the docs</Btn>
            </div>
          </div>
          <div className="rounded-[18px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-5">
            <div className="flex gap-1.5" aria-hidden>
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff5a3c]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff9a1f]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#3ddc97]" />
            </div>
            <pre className="vx-mono mt-5 overflow-x-auto whitespace-pre text-[12.5px] leading-[1.8] text-[color:var(--vx-muted)]">
{`server:  https://mcp.internal.example/erp
auth:    oauth
grant:   finance-collaborator
tools:   invoices.read, credit_note.create
`}<span className="text-[#3ddc97]">{`+ 2 tools granted, 1 waits for approval`}</span>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}

export function IntegrationsPage() {
  return (
    <VxPage>
      <VxPageHero
        chip="Integrations"
        title="Works with the tools you already use."
        lead="Connect a tool once, with your own account, and grant each collaborator only the part of it its job needs. Writing still waits for you."
        actions={
          <>
            <Btn to="/signup" variant="accent">Start for free</Btn>
            <Btn to="/contact" variant="white">Book a demo</Btn>
          </>
        }
      />

      <Featured />

      <Missing />

      <VxCapabilities chip="What connecting means" title="What a connection is, and what it is not." items={PRINCIPLES} ground="soft" label="Principle" />

      <Catalogue />

      <VxFaq title="Before you ask." items={FAQ} />
    </VxPage>
  );
}
