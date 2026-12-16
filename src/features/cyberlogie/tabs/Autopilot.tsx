import { PageHeader, PageShell } from "@/components/PageHeader";
import { cl, useAutopilot, type Autopilot } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Callout, Panel, Segmented, Toggle, useAction } from "../ui";

const STEPS: Array<{ key: keyof Autopilot; title: string; body: string }> = [
  { key: "auto_start", title: "Lancer les tâches dès leur création", body: "Sinon elles restent en brouillon jusqu'à ce que vous les lanciez." },
  { key: "ai_review", title: "Relecture par un agent", body: "Quand la CI est verte, le relecteur de l'équipe lit le diff et rend un avis avant vous." },
  { key: "revise_on_review", title: "Corriger après la relecture", body: "Si le relecteur demande des changements, la tâche repart à son agent avec ses remarques." },
  { key: "scan_after_merge", title: "Analyse de sécurité après chaque fusion", body: "Secrets, noyau, migrations, variables et dépendances, sur main." },
  { key: "auto_merge", title: "Fusionner seul ce que la relecture approuve", body: "Seulement si la CI est verte, sans fichier du noyau touché et sans migration destructive. Le reste vous attend." },
];

export function AutopilotTab({ app }: TabProps) {
  const { data } = useAutopilot(app.id);
  const { act, busy } = useAction();
  const save = (patch: Partial<Autopilot>) => act("save", () => cl("PUT", `/apps/${app.id}/autopilot`, patch));

  return (
    <PageShell>
      <PageHeader title="Pilote automatique" description="Ce que l'équipe d'agents fait seule entre une demande et votre validation." />
      {data && (
        <div className="max-w-3xl space-y-4">
          <Panel title="Le parcours d'une tâche" flush>
            <ul className="divide-y divide-border/60">
              {STEPS.map((s) => (
                <li key={s.key} className="flex items-start gap-4 px-4 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-medium">{s.title}</div>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{s.body}</p>
                  </div>
                  <Toggle
                    checked={!!data[s.key]}
                    disabled={busy === "save" || (s.key === "revise_on_review" && !data.ai_review) || (s.key === "auto_merge" && !data.ai_review)}
                    onChange={(v) => void save({ [s.key]: v })}
                    label={s.title}
                  />
                </li>
              ))}
              <li className="flex items-start gap-4 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium">Corrections automatiques</div>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">Combien de fois une tâche repart à son agent quand la CI est rouge, que la relecture demande des changements ou qu'un conflit avec main apparaît.</p>
                </div>
                <Segmented
                  value={String(data.fix_attempts) as "0" | "1" | "2" | "3"}
                  options={[{ value: "0", label: "Aucune" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]}
                  onChange={(v) => void save({ fix_attempts: Number(v) })}
                />
              </li>
            </ul>
          </Panel>
          <Callout title="Ce qui reste à vous">
            Valider la production, appliquer une migration destructive et toucher au noyau verrouillé demandent toujours une personne. Le Pilote peut tout préparer, pas décider à votre place.
          </Callout>
        </div>
      )}
    </PageShell>
  );
}
