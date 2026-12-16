import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import {
  CaretDownIcon as CaretDown,
  CheckIcon as Check,
  LinkSimpleIcon as LinkSimple,
  LinkedinLogoIcon as Linkedin,
  OpenAiLogoIcon as OpenAi,
  ShareNetworkIcon as Share,
} from "@phosphor-icons/react";
import { siClaude, siPerplexity, siX } from "simple-icons";
import { cn } from "@/lib/utils";
import { POSTS_BY_DATE, formatDate, getPost, type Block, type Post } from "./blogPosts";
import { Card, Container, Section } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";

/* ═══ One post ═══════════════════════════════════════════════════════════════
   deepgram.com's article page, module for module:

   · a split opening — on the left, the category, the title set centred and the
     byline; on the right, the cover with the author's card on it;
   · a twelve-column body — the contents on the left (sticky, the section in
     view marked), the text in the middle opening on a large intro line, and a
     share column on the right with "open in an assistant" links;
   · related articles, then the closing band.

   The body blocks are the closed vocabulary of blogPosts.ts, so no post can
   bring a layout the design system has not sized. */

const slugify = (s: string) =>
  "article-" +
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);

function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case "h2":
      return (
        <h2 id={slugify(block.text)} className="dg-h4 mt-14 scroll-mt-28 text-pretty text-[color:var(--vx-text)] first:mt-0">
          {block.text}
        </h2>
      );
    case "p":
      return <p className="dg-body-m mt-5 !leading-[1.5] text-[color:var(--vx-muted)]">{block.text}</p>;
    case "list":
      return (
        <ul className="dg-body-m mt-5 flex list-outside list-disc flex-col gap-2 pl-[1.5em] !leading-[1.5] text-[color:var(--vx-muted)]">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "quote":
      return (
        <figure className="mt-10 border-l-2 border-[color:var(--vx-line-2)] pl-6">
          <blockquote className="dg-h5 text-pretty text-[color:var(--vx-text)]">“{block.text}”</blockquote>
          {block.by && <figcaption className="dg-eyebrow mt-4 text-[color:var(--vx-muted)]">{block.by}</figcaption>}
        </figure>
      );
    case "callout":
      return (
        <aside className="dg-glass-light mt-10 rounded-lg p-6">
          <p className="dg-eyebrow text-[color:var(--vx-muted)]">{block.title}</p>
          <p className="dg-body-m mt-3 !leading-[1.5] text-[color:var(--vx-text)]">{block.text}</p>
        </aside>
      );
  }
}

/* ── The contents ───────────────────────────────────────────────────────────
   "Intro" plus one line per section; the section in view is marked. On a
   phone it folds into a <details> above the text. */
type TocItem = { id: string; label: string };

function useActiveSection(items: TocItem[]) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { rootMargin: "-90px 0px -65% 0px" },
    );
    els.forEach((e) => io.observe(e));
    // Above the first section nothing intersects the band: fall back to it.
    const first = els[0];
    const onScroll = () => {
      if (first && first.getBoundingClientRect().top > window.innerHeight * 0.35) setActive(first.id);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [items]);
  return active;
}

function Toc({ items, active }: { items: TocItem[]; active: string }) {
  const current = items.find((i) => i.id === active)?.label ?? items[0]?.label;
  const list = (onPick?: () => void) => (
    <ul className="dg-body-s flex flex-col gap-0.5">
      {items.map((i) => (
        <li key={i.id}>
          <a
            href={`#${i.id}`}
            onClick={onPick}
            aria-current={i.id === active ? "true" : undefined}
            className={cn(
              "block break-words rounded-sm px-3 py-2 text-[color:var(--vx-text)] transition-colors hover:bg-[color:var(--vx-fill)]",
              i.id === active && "bg-[color:var(--vx-soft)]",
            )}
          >
            {i.label}
          </a>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <details className="group/toc relative lg:hidden">
        <summary className="dg-body-s flex cursor-pointer list-none items-center justify-between gap-3 rounded-md border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] px-4 py-3 text-[color:var(--vx-text)]">
          <span className="min-w-0 truncate">
            <span className="text-[color:var(--vx-muted)]">Contents · </span>
            {current}
          </span>
          <CaretDown className="h-4 w-4 shrink-0 transition-transform group-open/toc:rotate-180" />
        </summary>
        <div className="mt-1 rounded-md border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] p-1">{list()}</div>
      </details>
      <nav aria-label="Contents" className="sticky top-24 hidden lg:block">
        <p className="dg-eyebrow mb-3 px-3 text-[color:var(--vx-muted)]">Contents</p>
        {list()}
      </nav>
    </>
  );
}

/* ── The share column ───────────────────────────────────────────────────── */
function Si({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d={path} />
    </svg>
  );
}

function ShareRow({ icon, label, href, onClick }: { icon: ReactNode; label: string; href?: string; onClick?: () => void }) {
  const cls = "group flex w-fit items-center gap-x-2 rounded-full pr-4 text-[color:var(--vx-text)]";
  const inner = (
    <>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[color:var(--vx-soft)] transition-colors group-hover:bg-[color:var(--vx-fill-2)]">{icon}</span>
      <span className="dg-eyebrow">{label}</span>
    </>
  );
  if (href)
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
        {inner}
      </a>
    );
  return (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

function ShareColumn({ post }: { post: Post }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window !== "undefined" ? window.location.origin + `/blog/${post.slug}` : `/blog/${post.slug}`;
  const ask = encodeURIComponent(`Summarise this article and tell me about Cyber: ${url}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard refused: nothing to show */
    }
  };
  return (
    <div className="flex flex-col gap-3 lg:sticky lg:top-24">
      <p className="dg-eyebrow flex items-center gap-2 text-[color:var(--vx-muted)]">
        <Share className="h-3.5 w-3.5" /> Share
      </p>
      <ShareRow
        icon={<Si path={siX.path} className="h-3.5 w-3.5" />}
        label="Share on X"
        href={`https://x.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(url)}`}
      />
      <ShareRow
        icon={<Linkedin className="h-4 w-4" />}
        label="Share on LinkedIn"
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`}
      />
      <ShareRow icon={copied ? <Check weight="bold" className="h-4 w-4" /> : <LinkSimple className="h-4 w-4" />} label={copied ? "Copied" : "Copy link"} onClick={copy} />
      <div className="my-2 h-px w-full bg-[color:var(--vx-fill-2)]" />
      <ShareRow icon={<OpenAi className="h-4 w-4" />} label="Open in ChatGPT" href={`https://chatgpt.com/?q=${ask}`} />
      <ShareRow icon={<Si path={siClaude.path} className="h-3.5 w-3.5" />} label="Open in Claude" href={`https://claude.ai/new?q=${ask}`} />
      <ShareRow icon={<Si path={siPerplexity.path} className="h-3.5 w-3.5" />} label="Open in Perplexity" href={`https://www.perplexity.ai/search/new?q=${ask}`} />
    </div>
  );
}

export function BlogPostPage() {
  const { slug } = useParams();
  const post = getPost(slug);

  // Router keeps the scroll position between routes, so moving from one article
  // to another would otherwise drop you mid-paragraph of a piece you never read.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  const toc = useMemo<TocItem[]>(
    () =>
      post
        ? [
            { id: "article-intro", label: "Intro" },
            ...post.body.filter((b): b is Extract<Block, { type: "h2" }> => b.type === "h2").map((b) => ({ id: slugify(b.text), label: b.text })),
          ]
        : [],
    [post],
  );
  const active = useActiveSection(toc);

  if (!post) return <Navigate to="/blog" replace />;

  // Same category first, then whatever is most recent — never the post itself.
  const related = POSTS_BY_DATE.filter((p) => p.slug !== post.slug)
    .sort((a, b) => Number(b.category === post.category) - Number(a.category === post.category))
    .slice(0, 6);

  return (
    <VxPage>
      <VxPageHero
        chip={post.category}
        title={post.title}
        lead={
          <>
            By {post.author.name}, <time dateTime={post.date}>{formatDate(post.date)}</time> · {post.readMinutes} min read
          </>
        }
      />

      <Section>
        <Container>
          <div className="grid gap-12 lg:grid-cols-[220px_minmax(0,1fr)_200px] lg:gap-14">
            <Toc items={toc} active={active} />
            <article id="article-intro" className="min-w-0">
              {post.body.map((block, i) => (
                <BlockView key={i} block={block} />
              ))}
              <p className="vx-body mt-14 border-t border-[color:var(--vx-line)] pt-8">
                Written by <strong className="text-[color:var(--vx-text)]">{post.author.name}</strong>, {post.author.role}. Questions
                about anything here? <Link to="/contact" className="text-[color:var(--vx-brand)] underline underline-offset-4">Talk to us</Link>.
              </p>
            </article>
            <ShareColumn post={post} />
          </div>
        </Container>
      </Section>

      <Section className="bg-[color:var(--vx-soft)]">
        <Container>
          <div className="flex items-end justify-between gap-6">
            <h2 className="vx-h2">Related articles</h2>
            <Link to="/blog" className="vx-link text-[15px]">View all</Link>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {related.slice(0, 3).map((p) => (
              <Link key={p.slug} to={`/blog/${p.slug}`} className="group">
                <Card className="h-full overflow-hidden p-3 transition-colors hover:border-[color:var(--vx-line-2)]">
                  <div
                    className="aspect-[16/10] w-full rounded-[18px]"
                    style={{ backgroundImage: `linear-gradient(140deg, ${p.cover[0]}, ${p.cover[1]})` }}
                  />
                  <div className="px-3 pb-4 pt-6">
                    <span className="vx-label text-[color:var(--vx-brand)]">{p.category}</span>
                    <h3 className="vx-h4 mt-3 text-balance">{p.title}</h3>
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </Container>
      </Section>
    </VxPage>
  );
}
