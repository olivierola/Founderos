import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PlusIcon as Plus,
  TrashIcon as Trash2,
  CircleNotchIcon as Loader2,
  CheckIcon as Check,
  WarningIcon as AlertTriangle,
  CloudIcon as Cloud,
  HardDrivesIcon as Server,
  ComputerTowerIcon,
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon as ExternalLink,
  PathIcon as Route,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";
import { callEdge } from "@/lib/edge";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ConfirmProvider";
import {
  CLOUD_PRESETS, LOCAL_PRESETS, REMOTE_PRESETS,
  isLocalEndpoint, presetUrl, probeFromBrowser,
  type BrowserProbe, type EndpointPreset,
} from "./modelPresets";

// Company-registered models: bring-your-own cloud API (key), a model running on
// the company's own machines (LM Studio, Ollama, llama.cpp, vLLM…), or a rented
// GPU endpoint (RunPod, Vast.ai…). All three are stored as aiops_providers rows
// of kind cloud_endpoint — aiops-infra tests the endpoint and discovers the
// models it serves. Agents then pick one of these in their settings (or keep
// the Cyber default).
//
// Un endpoint local ne vit que sur le poste ou le réseau de l'utilisateur : la
// plateforme ne le voit pas depuis le cloud. Il est donc testé depuis le
// navigateur, et la carte dit franchement si les agents pourront l'atteindre.

interface ProviderRow {
  id: string; kind: string; name: string;
  config: {
    base_url?: string; model_routes?: Record<string, string>; manual_models?: string[];
    local?: boolean; runtime?: string;
  } | null;
  status: string; status_detail: string | null;
  metadata: { models?: string[]; local?: boolean; reachable_from_platform?: boolean; browser_ok?: boolean } | null;
}

/**
 * Les routes d'un connecteur : un modèle par palier et par critère. Le runtime
 * choisit la route d'après la requête (palier, puis code / vision / long
 * contexte détectés) et retombe sur le palier, puis sur « Moyen », quand un
 * critère n'a pas de modèle. Même table côté serveur (ROUTE_KEYS, llm-upstream).
 */
const ROUTES: Array<{ key: string; label: string; hint: string }> = [
  { key: "light", label: "Léger", hint: "Salutations, réponses courtes, appels rapides." },
  { key: "standard", label: "Moyen (défaut)", hint: "Le travail courant : outils, rédaction, recherche." },
  { key: "heavy", label: "Lourd", hint: "Raisonnement, analyse, plans complexes — et l'escalade quand un run bloque." },
  { key: "code", label: "Code", hint: "Écrire, corriger ou relire du code, du SQL, une config." },
  { key: "vision", label: "Vision", hint: "Lire une image ou une capture jointe à la demande." },
  { key: "long_context", label: "Long contexte", hint: "Gros documents, transcrits très longs." },
  { key: "image", label: "Génération d'images", hint: "L'outil generate_image des agents." },
  { key: "judge", label: "Juges & extraction", hint: "Classements, contrats de réussite, extraction JSON — un petit modèle suffit." },
];

/** Le moteur derrière un connecteur enregistré (LM Studio, RunPod…). */
const ALL_PRESETS = [...CLOUD_PRESETS, ...LOCAL_PRESETS, ...REMOTE_PRESETS];
const runtimeLabel = (id: string | undefined): string | null =>
  (id && !id.endsWith("other") ? ALL_PRESETS.find((p) => p.id === id)?.label ?? null : null);

export function RegisteredModels() {
  const confirm = useConfirm();
  const { workspaceId, projectId } = useCurrentContext();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [routing, setRouting] = useState<ProviderRow | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const { data: providers, isLoading } = useQuery({
    queryKey: ["aiops_registered_models", projectId],
    enabled: !!projectId,
    queryFn: async () => {
      const { data } = await supabase
        .from("aiops_providers_public")
        .select("id, kind, name, config, status, status_detail, metadata")
        .eq("project_id", projectId!).eq("kind", "cloud_endpoint")
        .order("created_at", { ascending: false });
      return (data ?? []) as ProviderRow[];
    },
  });

  async function remove(id: string) {
    if (!(await confirm("Supprimer ce modèle ? Les agents qui l'utilisent repasseront au modèle par défaut."))) return;
    await supabase.from("aiops_providers").delete().eq("id", id);
    queryClient.invalidateQueries({ queryKey: ["aiops_registered_models", projectId] });
  }

  /** Re-tester : un endpoint local repasse d'abord par le navigateur, seul
   *  point d'où le poste répond. La clé n'est jamais renvoyée au navigateur,
   *  donc un refus d'authentification compte ici comme « il tourne ». */
  async function retest(p: ProviderRow) {
    setTesting(p.id);
    try {
      let browser: { ok: boolean; models: string[] } | undefined;
      if (p.config?.local) {
        const r = await probeFromBrowser(p.config.base_url ?? "", "");
        browser = { ok: r.reached, models: r.models };
      }
      await callEdge("aiops-infra", {
        action: "provider.test", workspace_id: workspaceId, project_id: projectId,
        provider_id: p.id, browser,
      });
    } catch { /* le statut du connecteur dit déjà ce qui ne va pas */ } finally {
      setTesting(null);
      queryClient.invalidateQueries({ queryKey: ["aiops_registered_models", projectId] });
    }
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Cloud className="h-4 w-4 text-primary" /> Vos modèles
          <span className="text-xs font-normal text-muted-foreground">vos APIs cloud, vos modèles en local, vos endpoints GPU</span>
        </div>
        <Button size="sm" onClick={() => setAdding(true)}><Plus className="mr-1.5 h-3.5 w-3.5" /> Ajouter un modèle</Button>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>
      ) : (providers ?? []).length === 0 ? (
        <Card className="flex flex-col items-center gap-2 p-8 text-center">
          <Cloud className="h-6 w-6 text-muted-foreground/40" />
          <p className="text-sm font-medium">Aucun modèle enregistré</p>
          <p className="max-w-md text-xs text-muted-foreground">Ajoutez une API cloud (avec sa clé), un modèle qui tourne chez vous (LM Studio, Ollama, vLLM) ou un endpoint GPU loué (RunPod, Vast.ai) pour que vos agents l'utilisent à la place du modèle par défaut Cyber.</p>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(providers ?? []).map((p) => {
            const local = !!p.config?.local;
            const engine = runtimeLabel(p.config?.runtime);
            return (
            <Card key={p.id} className="group p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    {local ? <ComputerTowerIcon className="h-[18px] w-[18px]" /> : <Server className="h-[18px] w-[18px]" />}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{p.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{p.config?.base_url}</div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button onClick={() => retest(p)} title="Tester la connexion"
                    className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100">
                    {testing === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowsClockwiseIcon className="h-3.5 w-3.5" />}
                  </button>
                  <button onClick={() => remove(p.id)} title="Supprimer"
                    className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {p.status === "connected" ? (
                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400"><Check className="h-3 w-3" /> connecté · {(p.metadata?.models ?? []).length} modèle{(p.metadata?.models ?? []).length > 1 ? "s" : ""}</span>
                ) : local && p.metadata?.browser_ok ? (
                  // Le serveur tourne bien sur le poste : ce n'est pas une
                  // panne, c'est la plateforme qui ne le voit pas.
                  <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400"><AlertTriangle className="h-3 w-3" /> joignable depuis ce poste seulement</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400" title={p.status_detail ?? ""}><AlertTriangle className="h-3 w-3" /> {p.status_detail ? "erreur" : p.status}</span>
                )}
                {(local || engine) && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {local ? `local${engine ? ` · ${engine}` : ""}` : engine}
                  </span>
                )}
              </div>
              {/* A connected endpoint can still carry a note (no catalogue to
                  list) — it is actionable, so it belongs on the card, not in a
                  tooltip. */}
              {p.status === "connected" && p.status_detail && (
                <p className="mt-1.5 text-[10px] leading-snug text-amber-600 dark:text-amber-400">{p.status_detail}</p>
              )}
              {p.status !== "connected" && p.status_detail && (
                <p className="mt-1.5 line-clamp-3 text-[10px] leading-snug text-muted-foreground">{p.status_detail}</p>
              )}

              {/* Les modèles par tâche : ce que le runtime choisit selon la requête. */}
              <div className="mt-3 border-t border-border/60 pt-2.5">
                {Object.keys(p.config?.model_routes ?? {}).length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {ROUTES.filter((r) => p.config?.model_routes?.[r.key]).map((r) => (
                      <span key={r.key} title={p.config!.model_routes![r.key]} className="max-w-full truncate rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        <span className="font-medium text-foreground">{r.label}</span> · {p.config!.model_routes![r.key]!.split(",")[0]}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[10px] text-muted-foreground">Un seul modèle pour tout — choisissez-en un par tâche pour que l'agent prenne le bon à chaque requête.</p>
                )}
                <button
                  type="button"
                  onClick={() => setRouting(p)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  <Route className="h-3.5 w-3.5" /> Modèles par tâche
                </button>
              </div>
            </Card>
            );
          })}
        </div>
      )}

      {routing && (
        <ModelRoutesDialog
          provider={routing}
          onClose={() => setRouting(null)}
          onSaved={() => { setRouting(null); queryClient.invalidateQueries({ queryKey: ["aiops_registered_models", projectId] }); }}
        />
      )}

      <AddModelDialog
        open={adding}
        onOpenChange={setAdding}
        onAdded={() => queryClient.invalidateQueries({ queryKey: ["aiops_registered_models", projectId] })}
        workspaceId={workspaceId}
        projectId={projectId}
      />
    </div>
  );
}

/**
 * Les modèles d'un connecteur, par tâche. Chaque champ accepte un identifiant
 * de modèle, ou plusieurs séparés par des virgules : le premier sert, les
 * suivants sont des replis (natifs chez OpenRouter). Un champ vide : la tâche
 * retombe sur son palier, puis sur « Moyen », puis sur le modèle de l'agent.
 */
function ModelRoutesDialog({ provider, onClose, onSaved }: {
  provider: ProviderRow; onClose: () => void; onSaved: () => void;
}) {
  const known = provider.metadata?.models ?? [];
  const [routes, setRoutes] = useState<Record<string, string>>(() => ({ ...(provider.config?.model_routes ?? {}) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = `routes-models-${provider.id}`;

  async function save() {
    setSaving(true); setError(null);
    try {
      const clean: Record<string, string> = {};
      for (const r of ROUTES) {
        const v = (routes[r.key] ?? "").split(",").map((s) => s.trim()).filter(Boolean).join(",");
        if (v) clean[r.key] = v;
      }
      const { error: err } = await supabase.from("aiops_providers")
        .update({ config: { ...(provider.config ?? {}), model_routes: clean }, updated_at: new Date().toISOString() })
        .eq("id", provider.id);
      if (err) throw err;
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Modèles par tâche · {provider.name}</DialogTitle></DialogHeader>
        <p className="-mt-1 text-xs text-muted-foreground">
          À chaque requête, l'agent prend le modèle qui correspond : son palier (léger, moyen, lourd), et le critère
          détecté (code, vision, long contexte). Plusieurs modèles séparés par des virgules servent de replis.
        </p>
        <datalist id={listId}>{known.map((m) => <option key={m} value={m} />)}</datalist>
        <div className="max-h-[56vh] space-y-2.5 overflow-y-auto pr-1">
          {ROUTES.map((r) => (
            <div key={r.key} className="grid grid-cols-[132px_1fr] items-start gap-2">
              <div className="pt-1.5">
                <div className="text-[12.5px] font-medium">{r.label}</div>
                <div className="text-[10.5px] leading-snug text-muted-foreground">{r.hint}</div>
              </div>
              <Input
                list={listId}
                value={routes[r.key] ?? ""}
                onChange={(e) => setRoutes((prev) => ({ ...prev, [r.key]: e.target.value }))}
                placeholder={r.key === "standard" ? "modèle par défaut de l'agent" : "— hérite du palier —"}
                className="h-8 text-[12.5px]"
              />
            </div>
          ))}
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Enregistrer
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type AddMode = "cloud" | "local" | "remote";
const MODE_LABEL: Record<AddMode, string> = { cloud: "API cloud", local: "En local", remote: "Endpoint GPU" };

/** Ce que la plateforme voit de l'endpoint (action provider.probe). */
interface PlatformProbe { ok: boolean; models: string[]; note: string | null; error: string | null }

/** Le résultat d'un test, d'un côté : ce poste, ou la plateforme. */
function ProbeLine({ label, ok, reached, models, error, failHint }: {
  label: string; ok: boolean; reached: boolean; models: string[]; error: string | null; failHint: string;
}) {
  const good = "text-emerald-600 dark:text-emerald-400";
  const warn = "text-amber-600 dark:text-amber-400";
  return (
    <p className="text-[11px] leading-snug">
      <span className="text-muted-foreground">{label} : </span>
      {ok && models.length > 0 ? (
        <span className={good}>
          répond, {models.length} modèle{models.length > 1 ? "s" : ""}
          <span className="text-muted-foreground"> ({models.slice(0, 3).join(", ")}{models.length > 3 ? "…" : ""})</span>
        </span>
      ) : ok ? (
        <span className={good}>répond, sans catalogue à lister</span>
      ) : reached ? (
        <span className={warn}>répond mais refuse la liste ({error})</span>
      ) : (
        <span className={warn}>pas de réponse ({error}), {failHint}</span>
      )}
    </p>
  );
}

function AddModelDialog({
  open, onOpenChange, onAdded, workspaceId, projectId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdded: () => void;
  workspaceId: string | null | undefined;
  projectId: string | null | undefined;
}) {
  const [mode, setMode] = useState<AddMode>("cloud");
  const [presetIds, setPresetIds] = useState<Record<AddMode, string>>({
    cloud: CLOUD_PRESETS[0].id, local: LOCAL_PRESETS[0].id, remote: REMOTE_PRESETS[0].id,
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [manualModels, setManualModels] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le test, des deux côtés, et l'URL sur laquelle il a porté : le navigateur
  // (seul point d'où un serveur local répond) et la plateforme (celle qui
  // appellera le modèle pour les agents).
  const [probe, setProbe] = useState<{ url: string; browser: BrowserProbe; platform: PlatformProbe } | null>(null);
  const [probing, setProbing] = useState(false);

  const presets = mode === "cloud" ? CLOUD_PRESETS : mode === "local" ? LOCAL_PRESETS : REMOTE_PRESETS;
  const preset: EndpointPreset = presets.find((p) => p.id === presetIds[mode]) ?? presets[0];
  // L'URL se saisit quand le preset n'en impose pas ; en local elle reste
  // toujours modifiable (le port change d'une installation à l'autre).
  const urlEditable = mode === "local" || (!preset.template && !preset.base_url);
  const resolvedBaseUrl = preset.template
    ? presetUrl(preset, fields)
    : (urlEditable ? baseUrl.trim() : preset.base_url ?? "");
  const local = isLocalEndpoint(resolvedBaseUrl);
  const resolvedName = name.trim() || (preset.id.endsWith("other") ? "" : preset.label);
  const manualList = manualModels.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const fresh = probe && probe.url === resolvedBaseUrl ? probe : null;
  // LM Studio publie son API maison sur /api/v0 ; l'API compatible OpenAI,
  // celle qu'il nous faut, est sur /v1. L'erreur se voit, autant la dire.
  const pathWarning = /\/api\/v\d/.test(resolvedBaseUrl)
    ? "Cette URL pointe vers une API maison. L'API compatible OpenAI est sur /v1 (ex. http://localhost:1234/v1)."
    : null;

  // Changer de moteur repose l'URL par défaut et oublie le test précédent.
  useEffect(() => {
    setProbe(null); setError(null);
    if (mode === "local") setBaseUrl(preset.base_url ?? "");
    else if (!preset.template && !preset.base_url) setBaseUrl("");
    setFields(Object.fromEntries((preset.fields ?? []).map((f) => [f.key, f.value ?? ""])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, preset.id]);

  /** Les deux tests en parallèle : ce poste, et la plateforme. */
  async function runProbe(): Promise<{ browser: BrowserProbe; platform: PlatformProbe } | null> {
    if (!resolvedBaseUrl) { setError("Endpoint (base URL) requis."); return null; }
    setProbing(true); setError(null);
    try {
      const url = resolvedBaseUrl;
      const key = apiKey.trim();
      const [browser, platform] = await Promise.all([
        probeFromBrowser(url, key),
        callEdge<PlatformProbe>("aiops-infra", {
          action: "provider.probe", workspace_id: workspaceId, project_id: projectId,
          base_url: url, api_key: key || undefined,
        }).catch((e): PlatformProbe => ({ ok: false, models: [], note: null, error: e instanceof Error ? e.message : String(e) })),
      ]);
      setProbe({ url, browser, platform });
      return { browser, platform };
    } finally { setProbing(false); }
  }

  async function submit() {
    setError(null);
    if (!workspaceId || !projectId) return;
    if (!resolvedBaseUrl) { setError(preset.template ? "Complétez les champs de l'endpoint." : "Endpoint (base URL) requis."); return; }
    if (preset.keyRequired && !apiKey.trim()) { setError(`${preset.keyLabel ?? "Clé API"} requise.`); return; }
    if (!resolvedName) { setError("Nom requis."); return; }

    // Un endpoint local ne répond souvent qu'au navigateur : on le teste ici,
    // et on transmet le résultat à la plateforme, qui ne le joindra peut-être
    // pas elle-même. Rien n'est bloqué tant qu'un des deux côtés répond, ou
    // que les modèles sont saisis à la main.
    let browser: { ok: boolean; models: string[] } | undefined;
    if (local) {
      const result = fresh ?? await runProbe();
      if (!result) return;
      if (!result.browser.reached && !result.platform.ok && manualList.length === 0) {
        setError(`Aucune réponse de ${resolvedBaseUrl}, ni depuis ce poste (${result.browser.error ?? "injoignable"}), ni depuis la plateforme (${result.platform.error ?? "injoignable"}). Démarrez le serveur, vérifiez le port et le chemin /v1, ou saisissez les identifiants de modèles pour l'enregistrer quand même.`);
        return;
      }
      browser = { ok: result.browser.reached, models: result.browser.models };
    }

    setSaving(true);
    try {
      const res = await callEdge<{ provider?: { status?: string; status_detail?: string } }>("aiops-infra", {
        action: "provider.connect",
        workspace_id: workspaceId, project_id: projectId,
        kind: "cloud_endpoint",
        name: resolvedName,
        config: {
          base_url: resolvedBaseUrl,
          // Used only when the endpoint exposes no /models catalogue.
          manual_models: manualList,
          // Ce que la carte et le runtime doivent savoir du connecteur.
          local, runtime: preset.id,
        },
        browser,
        // A private endpoint may have no auth at all — send nothing rather than
        // an empty string, which some servers reject as a malformed header.
        api_key: apiKey.trim() || undefined,
      });
      // Un local vérifié depuis le navigateur revient en « error » tant que la
      // plateforme ne l'atteint pas : la ligne est créée, la carte l'explique.
      if (res.provider?.status === "error" && !browser?.ok) {
        setError(res.provider.status_detail || "Connexion refusée par le fournisseur.");
        return; // keep the dialog open so the user can fix the key/endpoint
      }
      onAdded();
      onOpenChange(false);
      setName(""); setBaseUrl(""); setApiKey(""); setManualModels(""); setProbe(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Ajouter un modèle</DialogTitle></DialogHeader>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
          <div className="flex gap-1 rounded-full border border-border p-0.5 text-xs">
            {(["cloud", "local", "remote"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)}
                className={cn("flex-1 rounded-full px-3 py-1.5 font-medium transition-colors", mode === m ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {mode === "cloud" ? "Fournisseur" : mode === "local" ? "Moteur local" : "Hébergeur"}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {presets.map((p) => (
                <button key={p.id} onClick={() => setPresetIds((prev) => ({ ...prev, [mode]: p.id }))}
                  className={cn("truncate rounded-lg border px-2 py-1.5 text-left text-[11px] transition-colors", preset.id === p.id ? "border-primary bg-primary/5" : "border-border hover:border-foreground/30")}>
                  {p.label}
                </button>
              ))}
            </div>
            {!urlEditable && !preset.template && preset.base_url && (
              <p className="mt-1 truncate text-[11px] text-muted-foreground">{preset.base_url}</p>
            )}
            {preset.hint && <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{preset.hint}</p>}
          </div>

          {/* Les champs qui composent l'URL (ID d'endpoint RunPod, hôte, port). */}
          {(preset.fields ?? []).map((f) => (
            <div key={f.key}>
              <label className="mb-1 block text-xs text-muted-foreground">{f.label}</label>
              <Input value={fields[f.key] ?? ""} onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))} placeholder={f.placeholder} />
            </div>
          ))}
          {preset.template && (
            <p className="-mt-1.5 truncate text-[11px] text-muted-foreground">{resolvedBaseUrl || preset.template}</p>
          )}

          {urlEditable && (
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">Endpoint (OpenAI-compatible, …/v1)</label>
              <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={mode === "local" ? "http://localhost:1234/v1" : mode === "cloud" ? "https://ma-ressource.openai.azure.com/openai/v1" : "https://mon-endpoint.example.com/v1"} />
              {pathWarning && <p className="mt-1 text-[11px] leading-snug text-amber-600 dark:text-amber-400">{pathWarning}</p>}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {preset.keyLabel ?? "Clé API"}{" "}
              {!preset.keyRequired && <span className="text-muted-foreground/60">(optionnelle)</span>}
            </label>
            <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
              placeholder={preset.keyPrefix ?? (mode === "local" ? "laisser vide si le serveur n'en demande pas" : "")} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Nom {!preset.id.endsWith("other") && <span className="text-muted-foreground/60">(optionnel)</span>}</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={preset.id.endsWith("other") ? "Mon modèle" : preset.label} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              Identifiants de modèles <span className="text-muted-foreground/60">(optionnel)</span>
            </label>
            <Input value={manualModels} onChange={(e) => setManualModels(e.target.value)} placeholder={preset.example} />
            <p className="mt-1 text-[11px] text-muted-foreground">
              Séparés par des virgules. Utile uniquement si l'endpoint n'expose pas de catalogue <code>/models</code> sinon
              il est découvert automatiquement.
            </p>
          </div>

          {/* Test depuis le navigateur : indispensable pour un serveur local,
              utile pour un endpoint distant qu'on vient d'ouvrir. */}
          {mode !== "cloud" && (
            <div className="rounded-lg border border-border/70 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {local ? "Serveur local : testez-le depuis ce poste." : "Vérifiez que l'endpoint répond."}
                </span>
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" disabled={probing || !resolvedBaseUrl} onClick={() => void runProbe()}>
                  {probing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null} Tester
                </Button>
              </div>
              {fresh && (
                <div className="mt-1.5 space-y-1">
                  <ProbeLine
                    label="Depuis ce poste"
                    ok={fresh.browser.ok} reached={fresh.browser.reached}
                    models={fresh.browser.models} error={fresh.browser.error}
                    failHint="serveur arrêté, mauvais port, chemin autre que /v1, ou CORS fermé pour cette page"
                  />
                  <ProbeLine
                    label="Depuis la plateforme"
                    ok={fresh.platform.ok} reached={fresh.platform.ok}
                    models={fresh.platform.models} error={fresh.platform.error}
                    failHint={local ? "normal pour une adresse locale quand la plateforme tourne ailleurs" : "endpoint injoignable ou clé refusée"}
                  />
                  <p className="pt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {fresh.platform.ok
                      ? "La plateforme joint l'endpoint : vos agents peuvent l'utiliser."
                      : fresh.browser.reached
                        ? "Le serveur tourne sur ce poste, mais les agents tournent côté plateforme. Exposez l'endpoint (tunnel, reverse proxy) et enregistrez l'URL publique, ou faites tourner la plateforme sur ce réseau."
                        : "Personne ne joint cet endpoint pour l'instant."}
                  </p>
                </div>
              )}
              {!fresh && local && (
                <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
                  Les agents tournent côté plateforme : ce modèle ne leur servira que si la plateforme l'atteint, donc
                  depuis ce poste ou ce réseau. Sinon, exposez l'endpoint (tunnel, reverse proxy).
                </p>
              )}
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            La clé est stockée chiffrée côté serveur (AES-256) et n'est jamais renvoyée au navigateur.
          </p>
          {error && <p className="text-xs text-destructive">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            {preset.docUrl && (
              <a href={preset.docUrl} target="_blank" rel="noopener noreferrer" className="mr-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
                {mode === "cloud" ? `Où trouver ma clé ${preset.label} ?` : `Doc ${preset.label}`} <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Annuler</Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />} Ajouter & tester
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
