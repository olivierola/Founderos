import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cl, type Target } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { area, Empty, field, Mono, Panel, Segmented, useAction, useConfirm } from "../ui";

type Kind = "kubernetes" | "compose";

const KIND_LABEL: Record<Target["kind"], string> = { local: "Cette machine", kubernetes: "Kubernetes", compose: "Hôte Docker" };

export function TargetsTab({ workspaceId }: TabProps) {
  const { act, busy } = useAction();
  const [confirmNode, ask] = useConfirm();
  const { data: targets } = useQuery({ queryKey: ["cl", "targets", workspaceId], queryFn: () => cl<{ targets: Target[] }>("GET", `/targets?workspace_id=${workspaceId}`).then((r) => r.targets) });
  const [kind, setKind] = useState<Kind>("kubernetes");
  const [name, setName] = useState("");
  const [formula, setFormula] = useState<"cloud" | "self_hosted">("cloud");
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [secret, setSecret] = useState("");
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setCfg((c) => ({ ...c, [k]: e.target.value }));
  const ready = kind === "kubernetes" ? !!cfg.registry && !!secret : !!cfg.host && !!cfg.registry && !!secret;

  async function add() {
    const config = kind === "kubernetes"
      ? { registry: cfg.registry ?? "", base_domain: cfg.base_domain ?? "", ingress_class: cfg.ingress_class || "nginx", cluster_issuer: cfg.cluster_issuer || "letsencrypt" }
      : { host: cfg.host ?? "", user: cfg.user || "root", ssh_port: cfg.ssh_port || "22", registry: cfg.registry ?? "", base_port: cfg.base_port || "3000", base_domain: cfg.base_domain ?? "" };
    const r = await act("add", () => cl("POST", "/targets", { workspace_id: workspaceId, name: name || (kind === "kubernetes" ? "Kubernetes" : cfg.host), kind, formula, config, secret }), "Cible ajoutée");
    if (r !== undefined) { setSecret(""); setCfg({}); setName(""); }
  }

  async function remove(t: Target) {
    if (await ask({ title: `Retirer ${t.name} ?`, body: "Les applications qui l'utilisent repassent sur cette machine. Rien n'est supprimé chez la cible.", confirm: "Retirer", danger: true })) {
      await act(t.id, () => cl("DELETE", `/targets/${t.id}`), "Cible retirée");
    }
  }

  return (
    <PageShell>
      {confirmNode}
      <PageHeader
        title="Formule et cibles"
        description="Où vont staging et production. Sans cible, tout tourne sur cette machine. Cyber Cloud : notre Kubernetes chez OVH. Chez le client : son cluster Kubernetes, ou un simple hôte Docker joint en SSH."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Cibles de l'espace" flush>
          {!targets?.length ? <div className="p-4"><Empty>Aucune cible : les déploiements restent sur cette machine.</Empty></div> : (
            <ul className="divide-y divide-border/60">
              {targets.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{t.name}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {KIND_LABEL[t.kind]} · {t.formula === "cloud" ? "Cyber Cloud" : "chez le client"}
                      {t.config.host && <> · <Mono>{t.config.user ?? "root"}@{t.config.host}</Mono></>}
                      {t.config.base_domain && <> · <Mono>{t.config.base_domain}</Mono></>}
                    </div>
                  </div>
                  <span className={cn("text-[11.5px]", t.has_secret ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>{t.has_secret ? (t.kind === "compose" ? "clé SSH posée" : "kubeconfig posé") : "secret manquant"}</span>
                  <Button size="sm" variant="ghost" disabled={busy === t.id} onClick={() => void remove(t)}>Retirer</Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Ajouter une cible">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Segmented value={kind} onChange={(k) => { setKind(k); setCfg({}); setSecret(""); }} options={[{ value: "kubernetes", label: "Kubernetes" }, { value: "compose", label: "Hôte Docker" }]} />
              <select className="h-9 rounded-lg border border-border bg-background px-3 text-[13px]" value={formula} onChange={(e) => setFormula(e.target.value as "cloud" | "self_hosted")} aria-label="Formule">
                <option value="cloud">Cyber Cloud</option>
                <option value="self_hosted">Chez le client</option>
              </select>
            </div>
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "kubernetes" ? "Nom (ex. OVH Managed Kubernetes)" : "Nom (ex. Serveur du client)"} />
            {kind === "compose" && (
              <div className="grid grid-cols-[1fr_110px_80px] gap-2">
                <input className={field} value={cfg.host ?? ""} onChange={set("host")} placeholder="Hôte (ex. 51.68.12.34)" />
                <input className={field} value={cfg.user ?? ""} onChange={set("user")} placeholder="root" />
                <input className={field} value={cfg.ssh_port ?? ""} onChange={set("ssh_port")} placeholder="22" />
              </div>
            )}
            <input className={field} value={cfg.registry ?? ""} onChange={set("registry")} placeholder="Registre d'images (ex. xxxx.c1.gra9.container-registry.ovh.net/cyber)" />
            <div className={cn("grid gap-2", kind === "compose" && "grid-cols-[1fr_110px]")}>
              <input className={field} value={cfg.base_domain ?? ""} onChange={set("base_domain")} placeholder={kind === "kubernetes" ? "Domaine de base (ex. apps.cyber.cloud)" : "Domaine de base (facultatif)"} />
              {kind === "compose" && <input className={field} value={cfg.base_port ?? ""} onChange={set("base_port")} placeholder="Port 3000" />}
            </div>
            <textarea className={`${area} font-mono`} rows={5} value={secret} onChange={(e) => setSecret(e.target.value)}
              placeholder={kind === "kubernetes" ? "kubeconfig (chiffré, jamais relu)" : "Clé privée SSH (chiffrée, jamais relue)"} />
            <p className="text-[12px] text-muted-foreground">
              {kind === "kubernetes"
                ? "Cyberlogie pousse l'image puis installe le chart Helm du template. Il lui faut docker, helm et kubectl."
                : "Cyberlogie pousse l'image, copie le compose du template et lance docker compose sur l'hôte. Production sur le port de base, staging sur le suivant. Il lui faut docker et ssh."}
            </p>
            <div className="flex justify-end">
              <Button size="sm" disabled={!ready || busy === "add"} onClick={() => void add()}>Ajouter</Button>
            </div>
          </div>
        </Panel>
      </div>
    </PageShell>
  );
}
