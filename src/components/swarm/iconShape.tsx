import { useEffect, useState, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SwarmShape } from "./engine";

/* An icon component drawn in strokes: rendered once to an image, then
   sampled like any mask. The image loads asynchronously, so the shape is
   handed over when it is ready, and the field keeps its last one meanwhile. */
const iconImages = new Map<string, Promise<HTMLImageElement>>();

export type IconLike = ComponentType<{ size?: number | string; weight?: "bold" | "fill" | "regular"; color?: string }>;

function loadIcon(key: string, Icon: IconLike) {
  let p = iconImages.get(key);
  if (!p) {
    p = new Promise((resolve, reject) => {
      let svg = renderToStaticMarkup(<Icon size={256} weight="bold" color="#000" />);
      /* An image from a data URL needs the namespace; Phosphor already sets
         it, and a second copy makes the SVG invalid. */
      if (!svg.includes("xmlns=")) svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    iconImages.set(key, p);
  }
  return p;
}

export function useIconShape(key: string, Icon: IconLike | undefined, fallback: SwarmShape): SwarmShape {
  const [shape, setShape] = useState<SwarmShape>(fallback);
  useEffect(() => {
    if (!Icon) return;
    let live = true;
    loadIcon(key, Icon)
      .then((img) => {
        if (!live) return;
        setShape({ kind: "mask", key: `icon:${key}`, draw: (ctx, s) => ctx.drawImage(img, s * 0.04, s * 0.04, s * 0.92, s * 0.92) });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key, Icon]);
  return shape;
}
