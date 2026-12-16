import { useCallback, useReducer, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cb, type Artifact } from "../../api";

// Le brouillon d'une œuvre : les retouches directes s'y accumulent (annuler,
// rétablir), puis partent en une seule version avec une note qui les résume.
// Un brouillon survit au changement d'œuvre tant que la page reste ouverte.

interface Step { text: string; label: string }
interface DraftState { base: string; baseVersion: number; text: string; past: Step[]; future: Step[]; mergeKey: string | null; mergeAt: number }

const store = new Map<string, DraftState>();
const fresh = (content: string, version: number): DraftState => ({ base: content, baseVersion: version, text: content, past: [], future: [], mergeKey: null, mergeAt: 0 });
const MERGE_MS = 1400;

export interface Draft {
  text: string;
  dirty: boolean;
  /** Une version plus récente est arrivée pendant les retouches. */
  stale: boolean;
  count: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Remplace le texte ; deux gestes de même clé rapprochés (glisser un curseur, taper) ne font qu'une étape. */
  set: (next: string, label: string, mergeKey?: string) => void;
  undo: () => void;
  redo: () => void;
  discard: () => void;
  save: (extraNote?: string) => Promise<boolean>;
  saving: boolean;
  labels: string[];
}

export function useDraft(artifact: Pick<Artifact, "id" | "version"> | null, content: string | null | undefined): Draft {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const id = artifact?.id ?? null;
  const version = artifact?.version ?? 0;

  let st = id ? store.get(id) : undefined;
  if (id && typeof content === "string") {
    const dirty = st ? st.text !== st.base : false;
    if (!st || (!dirty && (st.baseVersion !== version || st.base !== content))) { st = fresh(content, version); store.set(id, st); }
  }

  const set = useCallback((next: string, label: string, mergeKey?: string) => {
    const s = id ? store.get(id) : undefined;
    if (!s || next === s.text) return;
    const now = Date.now();
    const merge = !!mergeKey && s.mergeKey === mergeKey && now - s.mergeAt < MERGE_MS && s.past.length > 0;
    if (!merge) s.past.push({ text: s.text, label });
    else s.past[s.past.length - 1]!.label = label;
    s.future = [];
    s.text = next;
    s.mergeKey = mergeKey ?? null;
    s.mergeAt = now;
    if (s.past.length > 200) s.past.shift();
    bump();
  }, [id]);

  const undo = useCallback(() => {
    const s = id ? store.get(id) : undefined;
    const prev = s?.past.pop();
    if (!s || !prev) return;
    s.future.push({ text: s.text, label: prev.label });
    s.text = prev.text;
    s.mergeKey = null;
    bump();
  }, [id]);

  const redo = useCallback(() => {
    const s = id ? store.get(id) : undefined;
    const next = s?.future.pop();
    if (!s || !next) return;
    s.past.push({ text: s.text, label: next.label });
    s.text = next.text;
    s.mergeKey = null;
    bump();
  }, [id]);

  const discard = useCallback(() => {
    if (!id || typeof content !== "string") return;
    store.set(id, fresh(content, version));
    bump();
  }, [id, content, version]);

  const save = useCallback(async (extraNote?: string) => {
    const s = id ? store.get(id) : undefined;
    if (!s || !id || s.text === s.base) return true;
    const labels = summarize(s.past.map((p) => p.label));
    setSaving(true);
    try {
      const note = [extraNote, labels.length ? `Retouches : ${labels.join(" ; ")}` : "Retouches à la main"].filter(Boolean).join(". ");
      const r = await cb<{ version?: { version: number } }>("POST", `/artifacts/${id}/versions`, { content: s.text, note: note.slice(0, 600) });
      store.set(id, fresh(s.text, r?.version?.version ?? s.baseVersion + 1));
      await qc.invalidateQueries({ queryKey: ["cb"] });
      toast.success("Nouvelle version enregistrée");
      bump();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setSaving(false);
    }
  }, [id, qc]);

  const text = st?.text ?? content ?? "";
  const dirty = !!st && st.text !== st.base;
  return {
    text, dirty, stale: dirty && !!st && st.baseVersion !== version, count: st?.past.length ?? 0,
    canUndo: !!st?.past.length, canRedo: !!st?.future.length, set, undo, redo, discard, save, saving,
    labels: summarize(st?.past.map((p) => p.label) ?? []),
  };
}

/** Les libellés des retouches, sans doublons, les plus récents en dernier. */
function summarize(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of labels.slice().reverse()) if (l && !seen.has(l)) { seen.add(l); out.unshift(l); }
  return out.slice(-8);
}
