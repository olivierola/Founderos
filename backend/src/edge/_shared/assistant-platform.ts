// Les outils de la CONSOLE : ce que l'assistant savait déjà faire couvrait les
// agents, les équipes, les missions, les connecteurs, les tableaux de bord et
// les workflows. Trois sections du produit n'avaient aucun outil, et ce sont
// trois choses qu'on lui demande tous les jours :
//
//   · les SETS D'OUTILS (pools) : ce qu'un agent a le droit d'atteindre ;
//   · la BASE DE CONNAISSANCE (collections RAG) : ce que les agents savent ;
//   · les MACHINES : où les agents travaillent.
//
// Sans eux, « donne à Camille l'accès à Slack et à la base produit » finissait
// en marche à suivre pour l'utilisateur. Une console qui explique où cliquer
// n'est pas une console.
//
// Ce qu'on ne fait PAS ici, volontairement :
//   · CRÉER une machine. Une machine d'équipe se fabrique en montant un
//     conteneur Docker sur le poste de quelqu'un ; ce n'est pas une chose
//     qu'une phrase dans un chat doit déclencher. On lit, on met en pause, on
//     reprend.
//   · SUPPRIMER un set ou une collection. Détruire reste un geste de la page,
//     devant la liste de ce qu'on détruit.

import type { ToolContext, AssistantTool } from "./assistant-tools.ts";
import { Deno } from "../../compat/index.ts";

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v.trim() : fallback);
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean) : str(v) ? [str(v)] : [];

const FUNCTIONS_URL = Deno.env.get("SUPABASE_URL") ?? "";

/** Un agent du projet, retrouvé par son identifiant OU par son nom. Le modèle
 *  reçoit des noms dans la conversation ; lui imposer un uuid le pousse à en
 *  inventer un. */
async function resolveAgent(ctx: ToolContext, needle: string): Promise<{ id: string; name: string } | string> {
  const want = needle.toLowerCase();
  if (!want) return "ERROR: précise l'agent (son nom suffit).";
  const { data } = await ctx.admin
    .from("internal_agents")
    .select("id, name")
    .eq("project_id", ctx.projectId)
    .neq("status", "archived");
  const rows = (data ?? []) as Array<{ id: string; name: string }>;
  if (!rows.length) return "ERROR: aucun agent dans ce projet.";
  const hit = rows.find((r) => r.id === needle)
    ?? rows.find((r) => r.name.toLowerCase() === want)
    ?? rows.find((r) => r.name.toLowerCase().includes(want));
  if (!hit) return `ERROR: agent « ${needle} » introuvable. Agents : ${rows.map((r) => r.name).join(", ")}.`;
  return hit;
}

// ═══════════════════════════════════════════════════════════════════════════
// Les sets d'outils (resource_pools)
// ═══════════════════════════════════════════════════════════════════════════

const POOL_ACTIONS = [
  "list", "show", "create", "search_resources", "add_resources", "assign", "unassign",
] as const;

export const managePools: AssistantTool = {
  name: "manage_pools",
  minRole: "member",
  scope: "Les sets d'outils (pools) : lire, créer, garnir, et dire quel agent reçoit lequel.",
  def: {
    name: "manage_pools",
    description:
      "Les SETS D'OUTILS du projet (appelés « pools » en base) : un set est un paquet de ressources (outils, "
      + "connaissances, compétences) et un agent n'atteint QUE l'union des sets qu'on lui a donnés. "
      + "Utilise-le dès qu'on parle d'accès, de droits, de « donner tel outil à tel agent », ou de ce qu'un agent peut atteindre. "
      + "Enchaîne search_resources (trouver les ressources) puis add_resources (les poser dans le set) puis assign (donner le set à l'agent).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...POOL_ACTIONS], description: "Ce que tu fais." },
        pool: { type: "string", description: "Le set concerné : son identifiant ou son nom (show, add_resources, assign, unassign)." },
        name: { type: "string", description: "Nom du set à créer (create)." },
        description: { type: "string", description: "À quoi sert ce set, en une ligne (create)." },
        agent: { type: "string", description: "L'agent concerné : son nom ou son identifiant (assign, unassign)." },
        query: { type: "string", description: "Ce qu'on cherche dans le registre des ressources (search_resources)." },
        kind: {
          type: "string",
          enum: ["toolset", "tool", "knowledge", "skill", "guardrail", "automation", "procedure", "agent"],
          description: "Restreindre la recherche à un type de ressource (search_resources).",
        },
        resource_ids: {
          type: "array", items: { type: "string" },
          description: "Les identifiants rendus par search_resources (add_resources). Ne les invente jamais.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  run: async (args, ctx) => {
    const action = str(args.action);
    const admin = ctx.admin;

    const findPool = async (needle: string): Promise<{ id: string; name: string } | string> => {
      if (!needle) return "ERROR: précise le set (son nom suffit).";
      const { data } = await admin.from("resource_pools")
        .select("id, name").eq("project_id", ctx.projectId).order("name");
      const rows = (data ?? []) as Array<{ id: string; name: string }>;
      const want = needle.toLowerCase();
      const hit = rows.find((r) => r.id === needle)
        ?? rows.find((r) => r.name.toLowerCase() === want)
        ?? rows.find((r) => r.name.toLowerCase().includes(want));
      if (!hit) {
        return rows.length
          ? `ERROR: set « ${needle} » introuvable. Sets : ${rows.map((r) => r.name).join(", ")}.`
          : "ERROR: aucun set dans ce projet. Crée-le d'abord (action create).";
      }
      return hit;
    };

    switch (action) {
      case "list": {
        const { data } = await admin.from("resource_pools")
          .select("id, name, description, service_dashboard_id, resource_pool_items(registry_id), agent_resource_pools(agent_id)")
          .eq("project_id", ctx.projectId).order("name");
        const rows = (data ?? []) as Array<Record<string, unknown>>;
        if (!rows.length) return "Aucun set d'outils dans ce projet.";
        return JSON.stringify(rows.map((r) => ({
          id: r.id, name: r.name, description: r.description,
          resources: (r.resource_pool_items as unknown[] | null)?.length ?? 0,
          agents: (r.agent_resource_pools as unknown[] | null)?.length ?? 0,
        })));
      }

      case "show": {
        const pool = await findPool(str(args.pool));
        if (typeof pool === "string") return pool;
        const [{ data: items }, { data: holders }] = await Promise.all([
          admin.from("resource_pool_items")
            .select("registry_id, resource_registry(id, name, kind, source, risk, status)")
            .eq("pool_id", pool.id).limit(200),
          admin.from("agent_resource_pools")
            .select("agent_id, internal_agents(id, name)").eq("pool_id", pool.id).limit(100),
        ]);
        return JSON.stringify({
          pool,
          resources: (items ?? []).map((i) => (i as Record<string, unknown>).resource_registry),
          agents: (holders ?? []).map((h) => (h as Record<string, unknown>).internal_agents),
        });
      }

      case "create": {
        const name = str(args.name);
        if (!name) return "ERROR: un set a besoin d'un nom.";
        const { data, error } = await admin.from("resource_pools").insert({
          workspace_id: ctx.workspaceId,
          project_id: ctx.projectId,
          service_dashboard_id: ctx.serviceDashboardId ?? null,
          name: name.slice(0, 80),
          description: str(args.description).slice(0, 1000) || null,
          created_by: ctx.userId,
        }).select("id, name").single();
        if (error) {
          return error.message.includes("duplicate") || error.code === "23505"
            ? `ERROR: un set nommé « ${name} » existe déjà dans ce projet.`
            : `ERROR: création impossible (${error.message}).`;
        }
        return JSON.stringify({
          created: data,
          next: "Garnis-le (search_resources puis add_resources), puis donne-le à un agent (assign).",
        });
      }

      case "search_resources": {
        const q = str(args.query);
        let query = admin.from("resource_registry")
          .select("id, name, description, kind, source, risk, status")
          .eq("status", "active")
          .or(`project_id.eq.${ctx.projectId},project_id.is.null`)
          .limit(40);
        if (str(args.kind)) query = query.eq("kind", str(args.kind));
        if (q) query = query.ilike("name", `%${q}%`);
        const { data } = await query;
        const rows = (data ?? []) as Array<Record<string, unknown>>;
        if (!rows.length) {
          return q
            ? `Aucune ressource ne correspond à « ${q} ». Une application se connecte d'abord dans Outils ; `
              + `une collection se crée avec manage_knowledge.`
            : "Le registre des ressources est vide pour ce projet.";
        }
        return JSON.stringify(rows);
      }

      case "add_resources": {
        const pool = await findPool(str(args.pool));
        if (typeof pool === "string") return pool;
        const ids = list(args.resource_ids);
        if (!ids.length) return "ERROR: aucune ressource à ajouter. Appelle search_resources d'abord et reprends les id rendus.";
        // On vérifie que chaque id existe VRAIMENT avant d'écrire : un uuid
        // inventé par le modèle partirait sinon en erreur de clé étrangère,
        // que personne ne sait lire.
        const { data: known } = await admin.from("resource_registry")
          .select("id, name").in("id", ids);
        const rows = (known ?? []) as Array<{ id: string; name: string }>;
        const unknown = ids.filter((id) => !rows.some((r) => r.id === id));
        if (!rows.length) return "ERROR: aucun de ces identifiants n'existe dans le registre. Reprends ceux de search_resources.";
        const { error } = await admin.from("resource_pool_items").upsert(
          rows.map((r) => ({ pool_id: pool.id, registry_id: r.id, added_by: ctx.userId })),
          { onConflict: "pool_id,registry_id" },
        );
        if (error) return `ERROR: ajout impossible (${error.message}).`;
        return JSON.stringify({
          pool: pool.name,
          added: rows.map((r) => r.name),
          ignored: unknown.length ? `${unknown.length} identifiant(s) inconnu(s)` : undefined,
        });
      }

      case "assign": case "unassign": {
        const pool = await findPool(str(args.pool));
        if (typeof pool === "string") return pool;
        const agent = await resolveAgent(ctx, str(args.agent));
        if (typeof agent === "string") return agent;
        if (action === "assign") {
          const { error } = await admin.from("agent_resource_pools").upsert(
            { agent_id: agent.id, pool_id: pool.id, assigned_by: ctx.userId },
            { onConflict: "agent_id,pool_id" },
          );
          if (error) return `ERROR: attribution impossible (${error.message}).`;
          return JSON.stringify({
            assigned: { agent: agent.name, pool: pool.name },
            note: "Cet agent est maintenant en mode sets : il n'atteint QUE l'union des sets qu'on lui a donnés.",
          });
        }
        await admin.from("agent_resource_pools").delete().eq("agent_id", agent.id).eq("pool_id", pool.id);
        return JSON.stringify({ unassigned: { agent: agent.name, pool: pool.name } });
      }

      default:
        return `ERROR: action inconnue « ${action} ». Actions : ${POOL_ACTIONS.join(", ")}.`;
    }
  },
};

// ═══════════════════════════════════════════════════════════════════════════
// La base de connaissance (rag_collections)
// ═══════════════════════════════════════════════════════════════════════════

const KNOWLEDGE_ACTIONS = ["list", "show", "create", "add_url", "add_text"] as const;

export const manageKnowledge: AssistantTool = {
  name: "manage_knowledge",
  minRole: "member",
  scope: "La base de connaissance : les collections, leurs sources, et l'ajout d'un document ou d'une page.",
  def: {
    name: "manage_knowledge",
    description:
      "La BASE DE CONNAISSANCE du projet : des collections, chacune nourrie de pages web et de textes, que les agents "
      + "interrogent. Utilise-le quand on parle de documentation, de connaissances, de « donne-lui notre doc », "
      + "de RAG ou de sources. Pour CHERCHER dans ce qui est déjà indexé, garde search_knowledge. "
      + "L'indexation d'une source prend quelques secondes : annonce-la comme lancée, pas comme terminée.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...KNOWLEDGE_ACTIONS], description: "Ce que tu fais." },
        collection: { type: "string", description: "La collection : son identifiant ou son nom (show, add_url, add_text)." },
        name: { type: "string", description: "Nom de la collection à créer (create)." },
        description: { type: "string", description: "Ce qu'elle contient, en une ligne (create)." },
        url: { type: "string", description: "L'adresse de la page à indexer (add_url)." },
        title: { type: "string", description: "Le titre de la source ajoutée (add_url, add_text)." },
        content: { type: "string", description: "Le texte à indexer (add_text)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  run: async (args, ctx) => {
    const action = str(args.action);
    const admin = ctx.admin;

    const findCollection = async (needle: string): Promise<{ id: string; name: string } | string> => {
      if (!needle) return "ERROR: précise la collection (son nom suffit).";
      const { data } = await admin.from("rag_collections")
        .select("id, name").eq("project_id", ctx.projectId).order("name");
      const rows = (data ?? []) as Array<{ id: string; name: string }>;
      const want = needle.toLowerCase();
      const hit = rows.find((r) => r.id === needle)
        ?? rows.find((r) => r.name.toLowerCase() === want)
        ?? rows.find((r) => r.name.toLowerCase().includes(want));
      if (!hit) {
        return rows.length
          ? `ERROR: collection « ${needle} » introuvable. Collections : ${rows.map((r) => r.name).join(", ")}.`
          : "ERROR: aucune collection dans ce projet. Crée-la d'abord (action create).";
      }
      return hit;
    };

    /** L'indexation passe par la fonction rag-ingest, qui découpe, vectorise et
     *  écrit les morceaux. La refaire ici produirait une seconde vérité. */
    const ingest = async (collectionId: string, body: Record<string, unknown>): Promise<string> => {
      const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
      if (!FUNCTIONS_URL || !key) return "ERROR: l'indexation n'est pas configurée sur ce déploiement.";
      try {
        const res = await fetch(`${FUNCTIONS_URL}/functions/v1/rag-ingest`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            workspace_id: ctx.workspaceId, project_id: ctx.projectId,
            collection_id: collectionId, ...body,
          }),
          signal: AbortSignal.timeout(60_000),
        });
        const json = await res.json().catch(() => null) as Record<string, unknown> | null;
        if (!res.ok || (json && typeof json.error === "string")) {
          return `ERROR: indexation refusée (${json?.error ?? res.status}).`;
        }
        return JSON.stringify({ ingested: json ?? true });
      } catch (e) {
        return `ERROR: indexation impossible (${e instanceof Error ? e.message : String(e)}).`;
      }
    };

    switch (action) {
      case "list": {
        const { data } = await admin.from("rag_collections")
          .select("id, name, description, enabled").eq("project_id", ctx.projectId).order("name");
        const rows = (data ?? []) as Array<{ id: string }>;
        if (!rows.length) return "Aucune collection de connaissance dans ce projet.";
        const { data: counts } = await admin.from("rag_sources")
          .select("collection_id, status").in("collection_id", rows.map((r) => r.id));
        const per = new Map<string, number>();
        for (const s of (counts ?? []) as Array<{ collection_id: string }>) {
          per.set(s.collection_id, (per.get(s.collection_id) ?? 0) + 1);
        }
        return JSON.stringify((data ?? []).map((c) => ({ ...c, sources: per.get((c as { id: string }).id) ?? 0 })));
      }

      case "show": {
        const col = await findCollection(str(args.collection));
        if (typeof col === "string") return col;
        const { data } = await admin.from("rag_sources")
          .select("id, type, title, source_ref, status, chunk_count")
          .eq("collection_id", col.id).order("created_at", { ascending: false }).limit(50);
        return JSON.stringify({ collection: col, sources: data ?? [] });
      }

      case "create": {
        const name = str(args.name);
        if (!name) return "ERROR: une collection a besoin d'un nom.";
        const { data, error } = await admin.from("rag_collections").insert({
          workspace_id: ctx.workspaceId,
          project_id: ctx.projectId,
          name: name.slice(0, 120),
          description: str(args.description).slice(0, 1000) || null,
          created_by: ctx.userId,
        }).select("id, name").single();
        if (error) return `ERROR: création impossible (${error.message}).`;
        return JSON.stringify({ created: data, next: "Nourris-la (add_url, add_text)." });
      }

      case "add_url": {
        const col = await findCollection(str(args.collection));
        if (typeof col === "string") return col;
        const url = str(args.url);
        if (!/^https?:\/\//i.test(url)) return "ERROR: add_url attend une adresse http(s) complète.";
        return await ingest(col.id, { type: "url", url, title: str(args.title) || url });
      }

      case "add_text": {
        const col = await findCollection(str(args.collection));
        if (typeof col === "string") return col;
        const content = str(args.content);
        if (content.length < 20) return "ERROR: le texte à indexer est trop court.";
        return await ingest(col.id, { type: "text", content, title: str(args.title) || "Note" });
      }

      default:
        return `ERROR: action inconnue « ${action} ». Actions : ${KNOWLEDGE_ACTIONS.join(", ")}.`;
    }
  },
};

// ═══════════════════════════════════════════════════════════════════════════
// Les machines
// ═══════════════════════════════════════════════════════════════════════════

const MACHINE_ACTIONS = ["list", "show", "pause", "resume"] as const;

export const manageMachines: AssistantTool = {
  name: "manage_machines",
  minRole: "member",
  scope: "Le parc de machines : son état, et la mise en pause ou la reprise d'une machine.",
  def: {
    name: "manage_machines",
    description:
      "Les MACHINES du parc : les postes où les agents exécutent leur travail (conteneurs, VM, machines cloud). "
      + "Lis leur état, mets-en une en pause, reprends-la. "
      + "Tu ne peux PAS en créer une : une machine se fabrique en montant un conteneur sur un poste réel, ce qui se fait depuis la page Machines.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...MACHINE_ACTIONS], description: "Ce que tu fais." },
        machine: { type: "string", description: "La machine : son identifiant ou son nom (show, pause, resume)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  run: async (args, ctx) => {
    const action = str(args.action);
    const admin = ctx.admin;

    const find = async (needle: string): Promise<{ id: string; name: string } | string> => {
      if (!needle) return "ERROR: précise la machine (son nom suffit).";
      const { data } = await admin.from("machines")
        .select("id, name").eq("workspace_id", ctx.workspaceId).order("name");
      const rows = (data ?? []) as Array<{ id: string; name: string }>;
      const want = needle.toLowerCase();
      const hit = rows.find((r) => r.id === needle)
        ?? rows.find((r) => r.name.toLowerCase() === want)
        ?? rows.find((r) => r.name.toLowerCase().includes(want));
      if (!hit) {
        return rows.length
          ? `ERROR: machine « ${needle} » introuvable. Machines : ${rows.map((r) => r.name).join(", ")}.`
          : "ERROR: aucune machine dans cet espace.";
      }
      return hit;
    };

    switch (action) {
      case "list": {
        const { data } = await admin.from("machines")
          .select("id, name, kind, status, last_seen_at, last_error, info")
          .eq("workspace_id", ctx.workspaceId).order("name").limit(60);
        const rows = (data ?? []) as Array<Record<string, unknown>>;
        if (!rows.length) return "Aucune machine déclarée dans cet espace.";
        return JSON.stringify(rows.map((m) => ({
          id: m.id, name: m.name, kind: m.kind, status: m.status,
          last_seen_at: m.last_seen_at, last_error: m.last_error,
          // `info` porte le dernier relevé complet : on n'en garde que la charge,
          // le reste noierait la réponse.
          load: (m.info as Record<string, unknown> | null)?.load ?? null,
        })));
      }

      case "show": {
        const m = await find(str(args.machine));
        if (typeof m === "string") return m;
        const { data } = await admin.from("machines").select("*").eq("id", m.id).maybeSingle();
        return JSON.stringify(data ?? m);
      }

      case "pause": case "resume": {
        const m = await find(str(args.machine));
        if (typeof m === "string") return m;
        const status = action === "pause" ? "paused" : "active";
        const { error } = await admin.from("machines")
          .update({ status, updated_at: new Date().toISOString() }).eq("id", m.id);
        if (error) return `ERROR: changement d'état impossible (${error.message}).`;
        return JSON.stringify({ machine: m.name, status });
      }

      default:
        return `ERROR: action inconnue « ${action} ». Actions : ${MACHINE_ACTIONS.join(", ")}.`;
    }
  },
};

export const platformTools: AssistantTool[] = [managePools, manageKnowledge, manageMachines];

/**
 * La doctrine de la CONSOLE : ce qui change quand l'assistant n'est plus un
 * panneau à côté d'une page, mais la page elle-même.
 *
 * Dans le panneau, l'utilisateur regardait un écran et l'assistant commentait
 * ce qu'il voyait. Dans la console il n'y a RIEN d'autre à l'écran : si
 * l'assistant répond « va dans Outils › Applications », il renvoie l'utilisateur
 * là d'où il vient de partir. D'où les deux règles qui comptent : il fait, et
 * il montre.
 */
export const CONSOLE_DOCTRINE = `LA CONSOLE (quand la conversation occupe tout l'écran) :
L'utilisateur n'a aucune page sous les yeux : ta réponse EST son écran. Deux conséquences, et elles priment sur tes réflexes :
1. TU FAIS. Tu disposes d'outils pour créer et régler des agents, monter des équipes, construire des workflows, connecter des applications, composer des sets d'outils, nourrir la base de connaissance, tenir les missions et lire le parc de machines. Ne décris JAMAIS la marche à suivre dans l'interface pour une chose que tes outils savent faire : fais-la, puis dis ce que tu as fait. « Rendez-vous dans l'onglet… » est une réponse ratée.
2. TU MONTRES. Une réponse de console porte des composants, pas un paragraphe. Des chiffres appellent un kpi_grid, une évolution un chart, une comparaison un tableau markdown, un objet créé sa carte (entity_cards), une page à ouvrir un nav_card, une suite possible un bloc options. Du texte nu pour des données est une réponse ratée.
3. Quand une action est irréversible ou coûteuse (archiver, supprimer, envoyer à l'extérieur, dépenser), montre d'abord ce que tu vas faire avec un bloc options qui porte la confirmation, et n'agis qu'après la réponse.
4. Quand une demande suppose un objet qui n'existe pas encore (un set, une collection, un service), crée-le au passage et dis-le en une ligne ; ne t'arrête pas pour demander la permission de créer ce que la demande implique.
5. Après avoir agi, termine par où l'utilisateur peut VOIR le résultat : un nav_card vers la page concernée vaut mieux qu'une phrase.`;
