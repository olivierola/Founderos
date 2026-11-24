import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MagnifyingGlassIcon, PushPinIcon, TrashIcon } from "@phosphor-icons/react";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ConfirmProvider";
import { useToast } from "@/components/ToastProvider";
import { PAGE_PAD_X } from "@/components/PageHeader";

/**
 * Ce que savent les agents de l'espace, en liste (refonte du 24/11/2026). La
 * carte (le graphe) montre des liens ; ici, on cherche, on vérifie et on
 * corrige : épingler ce qui compte, retirer ce qui est faux. C'est la vue par
 * défaut de Connaissances.
 */

interface Memory {
  id: string;
  agent_id: string | null;
  kind: string;
  content: string;
  source: string | null;
  is_pinned: boolean;
  created_at: string;
}

const KIND_LABEL: Record<string, string> = {
  fact: "Fait", preference: "Préférence", learning: "Leçon", context: "Contexte",
};

export function MemoryList({ workspaceId, agents }: {
  workspaceId: string;
  agents: Array<{ id: string; name: string }>;
}) {
  const qc = useQueryClient();
  const ask = useConfirm();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const agentIds = agents.map((a) => a.id);
  const key = ["sd_memory_list", workspaceId, agentIds.join(",")];

  const { data, isLoading } = useQuery({
    queryKey: key,
    enabled: !!workspaceId && agentIds.length > 0,
    queryFn: async () => {
      const { data: rows, error } = await supabase.from("internal_agent_memories")
        .select("id, agent_id, kind, content, source, is_pinned, created_at")
        .in("agent_id", agentIds)
        .order("is_pinned", { ascending: false }).order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);
      return (rows ?? []) as Memory[];
    },
  });

  const nameOf = useMemo(() => new Map(agents.map((a) => [a.id, a.name])), [agents]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((m) =>
      (!kind || m.kind === kind) && (!agentId || m.agent_id === agentId) &&
      (!needle || m.content.toLowerCase().includes(needle)));
  }, [data, q, kind, agentId]);
  const kinds = useMemo(() => [...new Set((data ?? []).map((m) => m.kind))], [data]);

  const update = (id: string, patch: Partial<Memory> | null) =>
    qc.setQueryData<Memory[]>(key, (old) => (old ?? []).flatMap((m) => (m.id !== id ? [m] : patch ? [{ ...m, ...patch }] : [])));

  async function togglePin(m: Memory) {
    update(m.id, { is_pinned: !m.is_pinned });
    const { error } = await supabase.from("internal_agent_memories").update({ is_pinned: !m.is_pinned }).eq("id", m.id);
    if (error) {
      update(m.id, { is_pinned: m.is_pinned });
      toast.error("Épinglage impossible", error.message);
    }
  }

  async function remove(m: Memory) {
    const ok = await ask({
      title: "Retirer ce souvenir ?",
      description: `« ${m.content.slice(0, 160)}${m.content.length > 160 ? "…" : ""} » ne sera plus utilisé par ${nameOf.get(m.agent_id ?? "") ?? "l'agent"}.`,
      confirmText: "Retirer",
    });
    if (!ok) return;
    const { error } = await supabase.from("internal_agent_memories").delete().eq("id", m.id);
    if (error) toast.error("Suppression impossible", error.message);
    else update(m.id, null);
  }

  return (
    <div className={cn("flex h-full flex-col gap-3 py-4", PAGE_PAD_X)}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-[240px] flex-1 items-center gap-2 rounded-md border border-border/70 bg-card px-2.5 py-1.5">
          <MagnifyingGlassIcon className="h-4 w-4 text-muted-foreground" />
          <input
            value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Chercher ce que savent les agents"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        <select
          value={agentId ?? ""} onChange={(e) => setAgentId(e.target.value || null)}
          className="rounded-md border border-border/70 bg-card px-2 py-1.5 text-[13px]"
        >
          <option value="">Tous les agents</option>
          {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="flex gap-1">
          {[null, ...kinds].map((k) => (
            <button
              key={k ?? "all"} type="button" onClick={() => setKind(k)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[12px] transition-colors",
                kind === k ? "border-foreground/30 bg-muted font-medium text-foreground" : "border-border/70 text-muted-foreground hover:text-foreground",
              )}
            >
              {k ? KIND_LABEL[k] ?? k : "Tout"}
            </button>
          ))}
        </div>
      </div>

      <div className="text-[12px] text-muted-foreground">
        {isLoading ? "Chargement…" : `${rows.length} souvenir${rows.length > 1 ? "s" : ""}${rows.length !== (data ?? []).length ? ` sur ${(data ?? []).length}` : ""}`}
      </div>

      <ul className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto rounded-md border border-border/70 bg-card">
        {!isLoading && rows.length === 0 && (
          <li className="px-4 py-10 text-center text-[13px] text-muted-foreground">
            {(data ?? []).length ? "Rien ne correspond." : "Les agents de cet espace n'ont encore rien retenu."}
          </li>
        )}
        {rows.map((m) => (
          <li key={m.id} className="group flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{m.content}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
                <span className="rounded bg-muted px-1.5 py-0.5">{KIND_LABEL[m.kind] ?? m.kind}</span>
                <span>{nameOf.get(m.agent_id ?? "") ?? "Agent"}</span>
                {m.source && <span>· {m.source === "user" ? "dit par une personne" : m.source === "agent" ? "appris en travaillant" : m.source}</span>}
                <span>· {new Date(m.created_at).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}</span>
              </div>
            </div>
            <button
              type="button" onClick={() => void togglePin(m)}
              title={m.is_pinned ? "Désépingler" : "Épingler : toujours dans le contexte de l'agent"}
              className={cn("rounded p-1 transition-colors", m.is_pinned ? "text-primary" : "text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100")}
            >
              <PushPinIcon className="h-4 w-4" weight={m.is_pinned ? "fill" : "regular"} />
            </button>
            <button
              type="button" onClick={() => void remove(m)} title="Retirer ce souvenir"
              className="rounded p-1 text-muted-foreground opacity-0 transition-colors hover:text-red-600 group-hover:opacity-100"
            >
              <TrashIcon className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
