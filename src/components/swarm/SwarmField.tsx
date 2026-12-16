import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { SWARM_RAMP, SwarmEngine, type SwarmEnter, type SwarmFit, type SwarmOptions, type SwarmShape, type SwarmTone } from "./engine";

/**
 * A canvas of particles (see engine.ts) laid over its parent. It never takes
 * the pointer: the cursor is read from the window, so whatever sits above the
 * field stays clickable. It stops drawing when it leaves the screen.
 */
export function SwarmField({
  shape = FLOW,
  tone = "light",
  density = 0.0045,
  maxCount = 9000,
  fit = CENTRE,
  interactive = true,
  free = 0.2,
  scatter = 0,
  ramp = SWARM_RAMP,
  tint,
  drift,
  roam = false,
  ring,
  enter,
  className,
  style,
}: {
  shape?: SwarmShape;
  /** The ground the strokes sit on: ink strokes on light, white on dark. */
  tone?: SwarmTone;
  density?: number;
  maxCount?: number;
  fit?: SwarmFit;
  interactive?: boolean;
  free?: number;
  /** Bump it to throw the strokes outward once. */
  scatter?: number;
  /** The palette, warm to cold; softened at night by the engine. */
  ramp?: readonly string[];
  /** The share of dashes that take the palette; the rest take the ink. */
  tint?: number;
  /** How far a dash breathes around its home, in pixels. */
  drift?: number;
  /** The cursor ring wanders on its own when nobody points. */
  roam?: boolean;
  ring?: SwarmOptions["ring"];
  /** Gathered when first seen (shapes), as it scrolls in, or simply there (fields). */
  enter?: SwarmEnter;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const engine = useRef<SwarmEngine | null>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    let eng: SwarmEngine;
    try {
      eng = new SwarmEngine(cv, { shape, tone, density, maxCount, fit, interactive, free, ramp, tint, drift, roam, ring, enter });
    } catch {
      return;
    }
    engine.current = eng;
    const box = cv.getBoundingClientRect();
    eng.resize(box.width, box.height);

    const ro = new ResizeObserver(([e]) => {
      const r = e.contentRect;
      eng.resize(r.width, r.height);
    });
    ro.observe(cv);

    const io = new IntersectionObserver(([e]) => eng.setVisible(e.isIntersecting), { rootMargin: "120px" });
    io.observe(cv);

    const move = (ev: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      eng.pointer(x, y, x >= -20 && y >= -20 && x <= r.width + 20 && y <= r.height + 20);
    };
    const leave = () => eng.pointer(-9999, -9999, false);
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", leave);

    /* A glyph drawn before the display face arrived is drawn again with it. */
    document.fonts?.ready.then(() => eng.refreshGlyph()).catch(() => {});

    /* No start here: the observer above starts the field when it comes on
       screen, so a shape gathers in front of the reader. */
    return () => {
      eng.stop();
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", leave);
      engine.current = null;
    };
    // The engine is built once; later props go through `update` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fitKey = `${fit.x}:${fit.y}:${fit.w}:${fit.h}`;
  const shapeKey = shape.kind === "glyph" ? `g${shape.text}` : shape.kind === "mask" ? `m${shape.key}` : shape.kind;
  useEffect(() => {
    engine.current?.update({ shape, tone, fit, interactive, free, ramp, density, maxCount, tint, drift, roam, ring });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeKey, tone, fitKey, interactive, free, ramp.join(), density, maxCount, tint, drift, roam, ring?.size, ring?.width, ring?.push]);

  useEffect(() => {
    if (scatter) engine.current?.scatter();
  }, [scatter]);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 h-full w-full", className)}
      style={style}
    />
  );
}

const FLOW: SwarmShape = { kind: "flow" };
const CENTRE: SwarmFit = { x: 0.5, y: 0.5, w: 0.8, h: 0.8 };

export type { SwarmShape, SwarmTone, SwarmFit };

/** Light or dark, read from the app's theme class on <html>, kept in step. */
export function useDocumentTone(): SwarmTone {
  const read = (): SwarmTone =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
  const [tone, setTone] = useState<SwarmTone>(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setTone(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return tone;
}

/**
 * A sparse field of specks for the app's headers and bands: it follows the
 * app's theme, barely breathes, stays light on the CPU, and fades out toward
 * the left so the title it sits behind stays clean. The parent must be
 * `relative`, and its other children too (the canvas is absolute).
 */
export function SwarmBackdrop({ className, density = 0.0032, from = 35 }: { className?: string; density?: number; from?: number }) {
  const tone = useDocumentTone();
  const mask = `linear-gradient(to right, transparent ${from}%, black ${Math.min(100, from + 40)}%)`;
  return (
    <SwarmField
      tone={tone}
      density={density}
      maxCount={1400}
      free={1}
      drift={3}
      tint={0.22}
      className={className}
      style={{ maskImage: mask, WebkitMaskImage: mask }}
    />
  );
}
