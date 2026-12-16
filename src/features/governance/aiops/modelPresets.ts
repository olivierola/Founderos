// Les façons d'amener un modèle dans AI Ops, et leurs réglages par défaut.
//
// Trois familles, toutes servies par le même connecteur `cloud_endpoint` (une
// base URL compatible OpenAI + une clé éventuelle) :
//   • cloud  : une API hébergée par un éditeur (OpenAI, Mistral, OpenRouter…) ;
//   • local  : un serveur qui tourne sur le poste ou le réseau de l'entreprise
//              (LM Studio, Ollama, llama.cpp, vLLM…) ;
//   • remote : un endpoint loué sur un GPU distant (RunPod, Vast.ai, Hugging
//              Face Endpoints…), joignable par la plateforme comme n'importe
//              quelle API.
//
// Un preset ne fait que pré-remplir : l'URL finale reste modifiable, et
// « Autre » laisse tout saisir à la main.

export interface EndpointField {
  key: string;
  label: string;
  placeholder: string;
  value?: string;
}

export interface EndpointPreset {
  id: string;
  label: string;
  /** URL fixe. Vide : elle vient de `template` + `fields`, ou de la saisie. */
  base_url?: string;
  /** Gabarit d'URL, les champs entre accolades viennent de `fields`. */
  template?: string;
  fields?: EndpointField[];
  /** Exemple d'identifiant de modèle, affiché sous « Identifiants de modèles ». */
  example: string;
  /** Ce qu'il faut faire côté serveur pour que l'endpoint réponde. */
  hint?: string;
  /** Page de documentation du moteur / fournisseur. */
  docUrl?: string;
  /** Intitulé du champ clé, et si une clé est obligatoire. */
  keyLabel?: string;
  keyPrefix?: string;
  keyRequired?: boolean;
}

// ── APIs cloud ──────────────────────────────────────────────────────────────
// Compatibles OpenAI, base URL connue : l'entreprise n'a qu'à coller sa clé.
// `docUrl` est la page qui délivre cette clé, chez CE fournisseur.
export const CLOUD_PRESETS: EndpointPreset[] = [
  { id: "openai", label: "OpenAI", base_url: "https://api.openai.com/v1", example: "gpt-4o", docUrl: "https://platform.openai.com/api-keys", keyPrefix: "sk-…", keyRequired: true },
  { id: "anthropic", label: "Anthropic", base_url: "https://api.anthropic.com/v1", example: "claude-sonnet-4-5", docUrl: "https://console.anthropic.com/settings/keys", keyPrefix: "sk-ant-…", keyRequired: true },
  { id: "deepseek", label: "DeepSeek", base_url: "https://api.deepseek.com/v1", example: "deepseek-chat", docUrl: "https://platform.deepseek.com/api_keys", keyPrefix: "sk-…", keyRequired: true },
  { id: "groq", label: "Groq", base_url: "https://api.groq.com/openai/v1", example: "llama-3.3-70b-versatile", docUrl: "https://console.groq.com/keys", keyPrefix: "gsk_…", keyRequired: true },
  { id: "mistral", label: "Mistral", base_url: "https://api.mistral.ai/v1", example: "mistral-large-latest", docUrl: "https://console.mistral.ai/api-keys", keyPrefix: "…", keyRequired: true },
  { id: "openrouter", label: "OpenRouter", base_url: "https://openrouter.ai/api/v1", example: "anthropic/claude-sonnet-4.5", docUrl: "https://openrouter.ai/keys", keyPrefix: "sk-or-…", keyRequired: true },
  // Runware n'expose pas de catalogue /models : les identifiants AIR se
  // saisissent ici, ou directement dans les modèles par tâche.
  { id: "runware", label: "Runware", base_url: "https://api.runware.ai/v1", example: "openai:gpt@5.4-mini, google:gemini@3.5-flash", docUrl: "https://runware.ai", keyPrefix: "…", keyRequired: true },
  { id: "together", label: "Together AI", base_url: "https://api.together.xyz/v1", example: "meta-llama/Llama-3.3-70B-Instruct-Turbo", docUrl: "https://api.together.ai/settings/api-keys", keyPrefix: "…", keyRequired: true },
  { id: "fireworks", label: "Fireworks", base_url: "https://api.fireworks.ai/inference/v1", example: "accounts/fireworks/models/llama-v3p3-70b-instruct", docUrl: "https://fireworks.ai/account/api-keys", keyPrefix: "fw_…", keyRequired: true },
  { id: "cerebras", label: "Cerebras", base_url: "https://api.cerebras.ai/v1", example: "llama-3.3-70b", docUrl: "https://cloud.cerebras.ai/platform", keyPrefix: "csk-…", keyRequired: true },
  { id: "xai", label: "xAI (Grok)", base_url: "https://api.x.ai/v1", example: "grok-4", docUrl: "https://console.x.ai", keyPrefix: "xai-…", keyRequired: true },
  { id: "gemini", label: "Google Gemini", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", example: "gemini-2.5-flash", docUrl: "https://aistudio.google.com/apikey", keyPrefix: "AIza…", keyRequired: true },
  // L'API v1 d'Azure prend la clé en Bearer et le nom du déploiement comme
  // `model`. Son /models liste les modèles de base, pas les déploiements : le
  // déploiement se saisit dans les identifiants de modèles.
  {
    id: "azure", label: "Azure OpenAI", base_url: "", example: "nom-de-votre-deploiement",
    hint: "Indiquez le nom de votre déploiement dans « Identifiants de modèles ».",
    docUrl: "https://portal.azure.com", keyPrefix: "…", keyRequired: true,
  },
];

// ── Modèles qui tournent chez vous ──────────────────────────────────────────
// Ports par défaut de chaque moteur. Ces serveurs n'ont presque jamais de clé :
// le champ reste optionnel (llama.cpp et vLLM acceptent --api-key).
export const LOCAL_PRESETS: EndpointPreset[] = [
  {
    id: "lmstudio", label: "LM Studio", base_url: "http://localhost:1234/v1",
    example: "qwen/qwen3-8b",
    hint: "Onglet Developer, « Start Server ». Activez CORS dans les réglages du serveur pour que cette page puisse le tester.",
    docUrl: "https://lmstudio.ai/docs/app/api/endpoints/openai",
  },
  {
    id: "ollama", label: "Ollama", base_url: "http://localhost:11434/v1",
    example: "llama3.1:8b",
    hint: "Ollama sert l'API compatible OpenAI sur /v1. Pour le test depuis le navigateur, démarrez-le avec OLLAMA_ORIGINS=*.",
    docUrl: "https://docs.ollama.com/openai",
  },
  {
    id: "llamacpp", label: "llama.cpp", base_url: "http://localhost:8080/v1",
    example: "le modèle chargé par llama-server",
    hint: "llama-server -m modele.gguf --port 8080. Ajoutez --api-key si vous voulez protéger l'accès.",
    docUrl: "https://github.com/ggml-org/llama.cpp/tree/master/tools/server",
  },
  {
    id: "vllm", label: "vLLM", base_url: "http://localhost:8000/v1",
    example: "meta-llama/Llama-3.1-8B-Instruct",
    hint: "vllm serve <modele> expose /v1 sur le port 8000, sur votre machine comme sur un serveur du réseau.",
    docUrl: "https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html",
  },
  {
    id: "jan", label: "Jan", base_url: "http://localhost:1337/v1",
    example: "llama3.2:3b",
    hint: "Jan, onglet Local API Server, « Start Server ».",
    docUrl: "https://jan.ai/docs/api-server",
  },
  {
    id: "localai", label: "LocalAI", base_url: "http://localhost:8080/v1",
    example: "gpt-4",
    hint: "local-ai run expose /v1 sur le port 8080.",
    docUrl: "https://localai.io/features/openai-functions/",
  },
  {
    id: "local_other", label: "Autre", base_url: "",
    example: "mon-modele",
    hint: "N'importe quel serveur compatible OpenAI : indiquez son URL, jusqu'au /v1 inclus.",
  },
];

// ── Endpoints loués sur un GPU distant ──────────────────────────────────────
export const REMOTE_PRESETS: EndpointPreset[] = [
  {
    id: "runpod_serverless", label: "RunPod Serverless",
    template: "https://api.runpod.ai/v2/{endpoint}/openai/v1",
    fields: [{ key: "endpoint", label: "ID de l'endpoint", placeholder: "ex. vllm-abc123xyz" }],
    example: "Qwen/Qwen3-8B",
    hint: "Déployez un worker vLLM dans RunPod Serverless, puis copiez l'ID de l'endpoint depuis son Overview. Le modèle est le dépôt Hugging Face servi par le worker.",
    docUrl: "https://docs.runpod.io/serverless/vllm/openai-compatibility",
    keyLabel: "Clé API RunPod", keyPrefix: "rpa_…", keyRequired: true,
  },
  {
    id: "runpod_pod", label: "RunPod Pod",
    template: "https://{pod}-{port}.proxy.runpod.net/v1",
    fields: [
      { key: "pod", label: "ID du pod", placeholder: "ex. 4k2x9abc1def" },
      { key: "port", label: "Port exposé", placeholder: "8000", value: "8000" },
    ],
    example: "meta-llama/Llama-3.1-8B-Instruct",
    hint: "Un pod qui fait tourner vLLM : le proxy RunPod publie son port HTTP. La clé est celle passée à vLLM (--api-key), s'il y en a une.",
    docUrl: "https://docs.runpod.io/pods/configuration/expose-ports",
  },
  {
    id: "vastai", label: "Vast.ai",
    template: "http://{host}:{port}/v1",
    fields: [
      { key: "host", label: "Hôte de l'instance", placeholder: "ex. 50.1.2.3" },
      { key: "port", label: "Port", placeholder: "8000", value: "8000" },
    ],
    example: "meta-llama/Llama-3.1-8B-Instruct",
    hint: "L'hôte et le port publiés par l'instance (onglet Instances, bouton Open). En HTTP simple, le navigateur ne pourra pas le tester, la plateforme si.",
    docUrl: "https://docs.vast.ai/serverless/deployment/vllm",
  },
  {
    id: "hf_endpoint", label: "Hugging Face Endpoint", base_url: "",
    example: "tgi",
    hint: "L'URL de votre Inference Endpoint dédié, suivie de /v1. La clé est votre token Hugging Face.",
    docUrl: "https://huggingface.co/docs/inference-endpoints/en/guides/openai",
    keyLabel: "Token Hugging Face", keyPrefix: "hf_…",
  },
  {
    id: "remote_other", label: "Autre", base_url: "",
    example: "mon-modele",
    hint: "N'importe quel endpoint compatible OpenAI, jusqu'au /v1 inclus.",
  },
];

/** L'URL d'un preset une fois ses champs remplis, vide si l'un manque. */
export function presetUrl(preset: EndpointPreset, values: Record<string, string>): string {
  if (!preset.template) return preset.base_url ?? "";
  let url = preset.template;
  for (const f of preset.fields ?? []) {
    const v = (values[f.key] ?? f.value ?? "").trim();
    if (!v) return "";
    url = url.replace(`{${f.key}}`, encodeURIComponent(v));
  }
  return url;
}

/**
 * Une adresse que seule la machine (ou le réseau) de l'utilisateur atteint :
 * boucle locale, plages privées RFC 1918, lien-local, noms .local / .internal.
 * Ces endpoints se testent depuis le navigateur, pas depuis la plateforme.
 */
export function isLocalEndpoint(raw: string): boolean {
  let host = "";
  try { host = new URL(raw).hostname.toLowerCase(); } catch { return false; }
  if (host === "localhost" || host === "::1" || host === "0.0.0.0") return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

export interface BrowserProbe {
  /** L'endpoint a répondu, modèles listés. */
  ok: boolean;
  /** Le serveur a répondu quelque chose, même un refus : il tourne. */
  reached: boolean;
  status: number | null;
  models: string[];
  error: string | null;
}

/**
 * Teste l'endpoint depuis le navigateur de l'utilisateur. C'est le seul point
 * d'où un serveur local répond : la plateforme, elle, ne voit pas le poste.
 * Un échec n'est pas bloquant (CORS fermé, page en HTTPS vers un serveur du
 * réseau en HTTP) : l'utilisateur peut toujours saisir les modèles à la main.
 */
export async function probeFromBrowser(baseUrl: string, apiKey: string): Promise<BrowserProbe> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  try {
    const res = await fetch(url, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { ok: false, reached: true, status: res.status, models: [], error: `/models répond ${res.status} ${res.statusText}` };
    }
    const json = await res.json().catch(() => ({})) as { data?: unknown[]; models?: unknown[] };
    const list = (json.data ?? json.models ?? []) as Array<Record<string, unknown>>;
    const models = list.map((m) => String(m?.id ?? m?.name ?? "")).filter(Boolean);
    return { ok: true, reached: true, status: res.status, models, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false, reached: false, status: null, models: [],
      error: /abort|timeout/i.test(msg) ? "pas de réponse en 6 s" : msg,
    };
  }
}
