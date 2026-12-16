import { useRef } from "react";
import { useVxRise, useVxSkin } from "./vx/VxKit";
import { VxFooter, VxStickyNav } from "./vx/VxChrome";
import { HomeBlog, HomeCode, HomeIntegrations } from "./vx/VxHome";
import {
  SwarmCases,
  SwarmFigures,
  SwarmHero,
  SwarmKinds,
  SwarmLand,
  SwarmRules,
  SwarmRun,
  SwarmStatement,
  SwarmStory,
  SwarmStrip,
} from "./vx/VxSwarm";

/* ══ The landing ═════════════════════════════════════════════════════════════
   Rebuilt on swarm-ai.framer.website (10/12/2026), section for section and in
   its order, with our own product and copy:

     the bar over the opening (a head of strokes that parts around the
     cursor, the name edge to edge at its foot) → a sample run in a dark panel
     with "Press to scatter" → the rounds that rise and fall → the statement
     lit word by word → four sticky steps, the strokes taking a new shape at
     each; then our own blocks (10/12/2026): the strip of systems after the
     opening, the figures, what teams hand over, the rules, collaborators as
     code, integrations; then where to run it, two rings → the blog → the foot, a dark panel with the call
     to action. */
export default function LandingPage() {
  const root = useRef<HTMLDivElement>(null);
  useVxSkin();
  useVxRise(root);

  return (
    <div ref={root} className="vx min-h-screen overflow-x-clip">
      <VxStickyNav />
      <main>
        <SwarmHero />
        <SwarmStrip />
        <SwarmRun />
        <SwarmKinds />
        <SwarmStatement />
        <SwarmStory />
        <SwarmFigures />
        <SwarmCases />
        <SwarmRules />
        <HomeCode />
        <HomeIntegrations />
        <SwarmLand />
        <HomeBlog />
      </main>
      <VxFooter />
    </div>
  );
}

export { LandingPage };
