// La genèse d'un projet côté navigateur : le plan (project-genesis), puis la
// construction, étape par étape, avec les fonctions qui existent déjà
// (projet, espace, team_deploy avec les lots, machines). Chaque étape rend la
// main à l'écran, qui la montre se faire.

import { callEdge } from "@/lib/edge";
import { createProject } from "@/hooks/useWorkspace";
import { createServiceDashboard } from "@/features/service-dashboards/model";
import { deployTeam, type BlueprintLint, type DeployResponse, type TeamBlueprint } from "@/features/teamz/api";

export interface GenesisQuestion { id: string; question: string; options: string[]; default: string; why: string }
export interface GenesisMachine { needed: boolean; preset: string | null; name: string; why: string }

export interface GenesisPlan {
  ok: true;
  project: { name: string; description: string };
  service: { name: string };
  machine: GenesisMachine;
  questions: GenesisQuestion[];
  assumptions: string[];
  blueprint: TeamBlueprint;
  lint: BlueprintLint;
  origin: "architect" | "template" | "fallback";
  basedOn: string | null;
}

export interface Answer { question: string; answer: string }

export function planGenesis(workspaceId: string, brief: string, answers: Answer[]): Promise<GenesisPlan> {
  return callEdge<GenesisPlan>("project-genesis", { action: "plan", workspace_id: workspaceId, brief, answers });
}

export type StepKey = "project" | "service" | "team" | "pools" | "machine" | "kickoff";
export type StepState = "pending" | "running" | "done" | "warn" | "skipped" | "error";

export interface StepStatus { state: StepState; detail?: string }

export interface BuildResult {
  project: { id: string; slug: string; name: string };
  service: { id: string; name: string };
  deploy: DeployResponse | null;
  machine: { id: string; name: string; ready: boolean } | null;
}

interface MachineRow { id: string; provision_state?: string | null; status?: string }

/**
 * Construit le projet. `onStep` reçoit chaque changement d'étape : l'écran
 * coche ce que la base a confirmé, rien d'autre. Seuls le projet, l'espace et
 * l'équipe sont indispensables ; une machine ou une mission qui n'aboutit pas
 * laisse un projet utilisable, avec ce qu'il reste à faire.
 */
export async function buildGenesis(input: {
  workspace: { id: string; slug: string };
  userId: string | null;
  plan: GenesisPlan;
  names: { project: string; service: string };
  kickoff: boolean;
  onStep: (key: StepKey, status: StepStatus) => void;
}): Promise<BuildResult> {
  const { workspace, plan, onStep } = input;

  onStep("project", { state: "running" });
  const p = await createProject(workspace.id, input.names.project.trim() || plan.project.name) as { id: string; slug: string; name: string };
  onStep("project", { state: "done", detail: p.name });

  onStep("service", { state: "running" });
  const svc = await createServiceDashboard(workspace.id, p.id, input.userId, { name: input.names.service.trim() || plan.service.name });
  if (!svc) throw new Error("L'espace n'a pas pu être créé.");
  onStep("service", { state: "done", detail: svc.name });

  onStep("team", { state: "running" });
  onStep("pools", { state: "running" });
  const deploy = await deployTeam(svc.id, {
    blueprint: plan.blueprint, kickoff: input.kickoff, routines: true,
  });
  onStep("team", { state: "done", detail: `${deploy.agents.length} agents` });
  const pools = deploy.pools ?? [];
  const given = pools.filter((x) => x.assigned).length;
  onStep("pools", given === deploy.agents.length
    ? { state: "done", detail: `${given} lots` }
    : { state: "warn", detail: `${given} lots sur ${deploy.agents.length} : à compléter dans Ressources › Lots` });

  let machine: BuildResult["machine"] = null;
  if (plan.machine.needed && plan.machine.preset) {
    onStep("machine", { state: "running" });
    try {
      const created = await callEdge<{ ok?: boolean; machine?: MachineRow; error?: string }>("machines", {
        action: "create", dashboard_id: svc.id, name: plan.machine.name, provision: true, preset: plan.machine.preset,
      });
      const m = created?.machine;
      if (!m?.id) throw new Error(created?.error ?? "création refusée");
      // La machine se construit en arrière-plan ; on l'attend un peu pour la
      // donner à l'équipe tout de suite, sinon elle se donne plus tard.
      let ready = m.provision_state === "ready" || !m.provision_state;
      for (let i = 0; !ready && i < 10; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const list = await callEdge<{ machines?: MachineRow[] }>("machines", { action: "list", dashboard_id: svc.id }).catch(() => null);
        const row = (list?.machines ?? []).find((x) => x.id === m.id);
        if (row?.provision_state === "failed") throw new Error("la construction de la machine a échoué");
        ready = row?.provision_state === "ready";
      }
      if (ready) {
        await callEdge("machines", { action: "assign", dashboard_id: svc.id, machine_id: m.id, target: { type: "team", id: deploy.team.id } });
        onStep("machine", { state: "done", detail: `${plan.machine.name}, donnée à l'équipe` });
      } else {
        onStep("machine", { state: "warn", detail: "encore en construction : donnez-la à l'équipe dans Machines › Attributions" });
      }
      machine = { id: m.id, name: plan.machine.name, ready };
    } catch (e) {
      onStep("machine", { state: "warn", detail: `à créer dans Machines (${e instanceof Error ? e.message : "indisponible"})` });
    }
  } else {
    onStep("machine", { state: "skipped", detail: "pas nécessaire" });
  }

  onStep("kickoff", deploy.kickoffRunId
    ? { state: "done", detail: plan.blueprint.kickoff?.title ?? "lancée" }
    : { state: input.kickoff ? "warn" : "skipped", detail: input.kickoff ? "à lancer depuis Travail › Missions" : "à lancer quand vous voulez" });

  return { project: p, service: { id: svc.id, name: svc.name }, deploy, machine };
}
