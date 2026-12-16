import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MagnifyingGlassIcon as Search } from "@phosphor-icons/react";
import { CATEGORIES, POSTS_BY_DATE, formatDate } from "./blogPosts";
import { Container, PillTabs } from "./vx/VxKit";
import { VxPage } from "./vx/VxPage";
import { GlyphTile, Label, PostTile, SwarmTitle, postShape } from "./vx/VxSwarmKit";

/* ═══ Journal ════════════════════════════════════════════════════════════════
   swarm-ai.framer.website/journal, section for section (10/12/2026):

     the word drawn in strokes as the title, a line under it and a grey lead
     across → the latest note in a wide card, a dark tile of strokes on the
     left and the title set large on the right → "Earlier posts", a grid of
     cards each headed by a tile drawn in strokes, light and dark in turn.

   The category pills and the search are ours: they filter what is actually
   written. There is no newsletter form: a form that takes an email and drops
   it is a promise we do not keep. */

const TABS = ["All", ...CATEGORIES] as const;

export function BlogPage() {
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const category = TABS[tab] ?? "All";
  const latest = POSTS_BY_DATE[0];

  const posts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return POSTS_BY_DATE.slice(1).filter((p) => {
      if (category !== "All" && p.category !== category) return false;
      if (!q) return true;
      return [p.title, p.excerpt, p.category].join(" ").toLowerCase().includes(q);
    });
  }, [category, query]);

  return (
    <VxPage>
      <SwarmTitle
        word="Journal"
        label="Notes from the field."
        lead="What we have learned building a runtime that lets a collaborator touch real systems, and what changed in the product."
      />

      {latest && (
        <section className="pb-20">
          <Container>
            <Link
              to={`/blog/${latest.slug}`}
              className="group grid overflow-hidden rounded-[22px] border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] p-3 lg:grid-cols-[1.1fr_1fr]"
            >
              <GlyphTile shape={postShape(latest.category)} dark className="aspect-[16/10] lg:aspect-auto lg:min-h-[420px]" />
              <div className="flex flex-col justify-center px-4 py-8 lg:px-12">
                <div className="flex items-center gap-2.5">
                  <span className="vx-label rounded-full bg-[color:var(--vx-fill-2)] px-2 py-0.5">{latest.category}</span>
                  <span className="vx-label text-[color:var(--vx-quiet)]">{formatDate(latest.date)}</span>
                </div>
                <h2 className="mt-5 text-[clamp(30px,3vw,44px)] leading-[1.06] tracking-[-0.03em] text-balance">{latest.title}</h2>
                <p className="mt-4 max-w-[48ch] text-[15px] leading-[1.5] text-[color:var(--vx-muted)]">{latest.excerpt}</p>
                <p className="vx-label mt-8 text-[color:var(--vx-quiet)]">
                  {latest.author.name} · {latest.readMinutes} min
                </p>
              </div>
            </Link>
          </Container>
        </section>
      )}

      <section className="pb-24 md:pb-32">
        <Container>
          <Label>Earlier posts</Label>
          <div className="mt-6 flex min-w-0 flex-wrap items-center justify-between gap-4">
            <PillTabs tabs={[...TABS]} value={tab} onChange={setTab} className="min-w-0 flex-1 py-1.5" />
            <label className="relative w-full sm:w-[280px]">
              <span className="sr-only">Search the journal</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--vx-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search"
                className="h-[44px] w-full rounded-full border border-[color:var(--vx-line)] bg-[color:var(--vx-card)] pl-10 pr-4 text-[15px] outline-none transition-colors placeholder:text-[color:var(--vx-muted)] focus:border-[color:var(--vx-line-2)]"
              />
            </label>
          </div>

          <div className="mt-10 grid gap-x-5 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
            {posts.map((p, i) => (
              <PostTile key={p.slug} post={p} dark={i % 3 === 1} date={formatDate(p.date)} />
            ))}
          </div>

          {posts.length === 0 && <p className="mt-10 text-center text-[15px] text-[color:var(--vx-muted)]">Nothing matches that yet. Try another word.</p>}
        </Container>
      </section>
    </VxPage>
  );
}
