import { Btn, Chip, Container } from "./VxKit";
import { VxNav } from "./VxChrome";

/* ══ The opening ═════════════════════════════════════════════════════════════
   Measured off markvexa.framer.website at a 1440 viewport:

     panel      x12 y12, viewport − 24 wide, h 967, radius 28, padding 88/48/0;
     chip       y100, h32;
     title      y160, 72px / 500, line-height 1.02, tracking −3.24px, 920 wide;
     lead       three lines, centred;
     buttons    y447, h44 — the accent pill then the white one;
     photograph y519, 1000 × 460, radius 24 24 0 0, running off the panel foot,
                with one card standing on each of its sides.

   Where the reference shows a stock photograph of a team, we show the real
   product, and the two cards carry figures that describe it rather than
   results we have not measured. */

export function VxHero() {
  return (
    <section className="px-3 pt-3">
      {/* The panel reaches the top of the page and the bar stands inside it,
          so the blue is one field rather than a band under a white strip. */}
      <div className="vx-panel vx-panel-brand relative">
        <VxNav tone="brand" />
        <div className="px-5 pt-10 sm:px-8 md:pt-16">
        {/* the two marks the reference scatters in its panel */}
        <Star className="absolute left-[9%] top-[14%] hidden h-6 w-6 text-[color:var(--vx-hot-ink)] md:block" />
        <Star className="absolute right-[10%] top-[26%] hidden h-4 w-4 text-[color:var(--vx-hot-ink)] md:block" />

        <Container className="relative flex flex-col items-center text-center">
          <span data-enter style={{ animationDelay: "60ms" }}>
            <Chip tone="dark">One connected workspace</Chip>
          </span>

          <h1
            data-enter
            style={{ animationDelay: "130ms" }}
            className="vx-display mt-7 max-w-[15ch] text-balance"
          >
            Turn AI activity into{" "}
            <span className="text-[color:var(--vx-hot-ink)]">work you can sign off.</span>
          </h1>

          <p
            data-enter
            style={{ animationDelay: "200ms" }}
            className="vx-lead mt-6 max-w-[58ch] text-pretty !text-[color:var(--vx-muted)]"
          >
            Cyber runs always-on collaborators inside your own systems. They read where the data already
            lives, stop in front of you before they change anything, and keep a trace of every call.
          </p>

          <div data-enter style={{ animationDelay: "270ms" }} className="mt-9 flex flex-wrap justify-center gap-3">
            <Btn to="/contact" variant="accent">Book a demo</Btn>
            <Btn to="/product/agents" variant="white">Explore the platform</Btn>
          </div>
        </Container>

        {/* Where the reference puts a stock photograph of a team, we put the
            cast the user gave (30/11/2026): the collaborators staged as
            characters, each with its own look. */}
        <div data-enter style={{ animationDelay: "340ms" }} className="relative mx-auto mt-14 w-full max-w-[1000px]">
          <div className="overflow-hidden rounded-t-[24px] bg-[color:var(--vx-deep)]">
            <img
              src="/marketing/hero-cast.webp"
              alt="The cast of Cloud collaborators, each with its own look, standing together"
              className="block w-full"
              decoding="async"
            />
          </div>

          {/* one card on each side, as the reference floats its two figures */}
          <div className="pointer-events-none absolute -left-4 top-[14%] hidden w-[218px] rounded-[20px] bg-[color:var(--vx-card)] p-5 shadow-[0_24px_50px_-24px_rgba(0,0,0,0.45)] md:block lg:-left-10">
            <p className="text-[34px] font-medium leading-none tracking-[-0.04em] text-[color:var(--vx-text)]">0</p>
            <p className="vx-body-s mt-3 !text-[color:var(--vx-text)]">Writes without your approval</p>
            <p className="vx-body-s mt-1 !text-[13px]">By default, on every collaborator</p>
          </div>
          <div className="pointer-events-none absolute -right-4 bottom-[18%] hidden w-[230px] rounded-[20px] vx-fill-hot p-5 shadow-[0_24px_50px_-24px_rgba(0,0,0,0.45)] md:block lg:-right-10">
            <p className="text-[34px] font-medium leading-none tracking-[-0.04em] text-[color:var(--vx-text)]">100%</p>
            <p className="vx-body-s mt-3 !text-[color:var(--vx-text)]">Of tool calls logged</p>
            <p className="vx-body-s mt-1 !text-[13px] !text-[color:var(--vx-muted)]">Arguments, result and duration</p>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}

/** The four-pointed star the reference scatters across its opening. */
function Star({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 0c.6 6.1 5.3 10.8 11.4 11.4v1.2C17.3 13.2 12.6 17.9 12 24h-1.2C10.2 17.9 5.5 13.2-.6 12.6v-1.2C5.5 10.8 10.2 6.1 10.8 0z" />
    </svg>
  );
}
