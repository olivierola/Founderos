import type { StudioKind } from "./kits";

/** Les onglets qui ouvrent le studio sur `…/<onglet>/new`, et ce qu'ils créent. */
export const STUDIO_KINDS: Record<string, StudioKind> = {
  workflows: "workflow",
  connectors: "tool",
  pools: "pool",
};
