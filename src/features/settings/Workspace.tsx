import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BuildingsIcon as Building2,
  CircleNotchIcon as Loader2,
  FolderIcon as FolderGit2,
} from "@phosphor-icons/react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { renameWorkspace, renameProject } from "@/hooks/useWorkspace";
import { PlatformConnection } from "@/features/governance/aiops/PlatformConnection";

const ROLE_LABEL: Record<string, string> = { owner: "Propriétaire", admin: "Administrateur", member: "Membre", viewer: "Lecture seule" };

export function SettingsWorkspacePage() {
  const { workspace, workspaceId, role, projectId, project } = useCurrentContext();
  const queryClient = useQueryClient();
  const canEdit = role === "owner" || role === "admin";

  const [wsName, setWsName] = useState("");
  const [projName, setProjName] = useState("");
  const [savingWs, setSavingWs] = useState(false);
  const [savingProj, setSavingProj] = useState(false);
  const [savedWs, setSavedWs] = useState(false);
  const [savedProj, setSavedProj] = useState(false);

  useEffect(() => setWsName(workspace?.name ?? ""), [workspace?.name]);
  useEffect(() => setProjName(project?.name ?? ""), [project?.name]);

  const { data: members, isLoading } = useQuery({
    queryKey: ["workspace_members", workspaceId],
    enabled: !!workspaceId,
    queryFn: async () => {
      const { data } = await supabase
        .from("workspace_members")
        .select("role, user_id, created_at, profiles:profiles!workspace_members_user_id_fkey(email, full_name)")
        .eq("workspace_id", workspaceId!);
      // Un nom, pas un identifiant : la personne d'abord, son e-mail sinon.
      return (data ?? []).map((m: any) => ({
        role: m.role as string, user_id: m.user_id as string,
        email: (m.profiles?.email ?? null) as string | null, full_name: (m.profiles?.full_name ?? null) as string | null,
      }));
    },
  });


  async function saveWs() {
    if (!workspaceId || !wsName.trim()) return;
    setSavingWs(true);
    setSavedWs(false);
    try {
      await renameWorkspace(workspaceId, wsName.trim());
      await queryClient.invalidateQueries({ queryKey: ["current-context"] });
      await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      setSavedWs(true);
    } finally {
      setSavingWs(false);
    }
  }

  async function saveProj() {
    if (!projectId || !projName.trim()) return;
    setSavingProj(true);
    setSavedProj(false);
    try {
      await renameProject(projectId, projName.trim());
      await queryClient.invalidateQueries({ queryKey: ["current-context"] });
      await queryClient.invalidateQueries({ queryKey: ["project_settings", projectId] });
      setSavedProj(true);
    } finally {
      setSavingProj(false);
    }
  }

  return (
    <div>
      <PageHeader title="Organisation" description="Le nom de l'organisation et du projet, et la connexion aux modèles." />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">Organisation</span>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Nom</label>
              <Input value={wsName} onChange={(e) => setWsName(e.target.value)} disabled={!canEdit} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Identifiant (dans les adresses)</label>
              <Input value={workspace?.slug ?? ""} disabled />
            </div>
            <div className="flex items-center gap-3">
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Votre rôle</label>
                <div>
                  <Badge variant={role === "owner" ? "default" : "outline"}>{ROLE_LABEL[role ?? ""] ?? role ?? "—"}</Badge>
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Offre</label>
                <div>
                  <Badge variant="secondary">{(workspace as any)?.plan ?? "free"}</Badge>
                </div>
              </div>
            </div>
            {canEdit && (
              <div className="flex items-center gap-3 pt-1">
                <Button
                  size="sm"
                  onClick={saveWs}
                  disabled={savingWs || !wsName.trim() || wsName.trim() === workspace?.name}
                >
                  {savingWs && <Loader2 className="h-4 w-4 animate-spin" />} Enregistrer
                </Button>
                {savedWs && <span className="text-xs text-emerald-400">Enregistré.</span>}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-center gap-2">
              <FolderGit2 className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">Projet</span>
            </div>
            {project ? (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">Nom</label>
                  <Input value={projName} onChange={(e) => setProjName(e.target.value)} disabled={!canEdit} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">Identifiant (dans les adresses)</label>
                  <Input value={project.slug ?? ""} disabled />
                </div>
                {canEdit && (
                  <div className="flex items-center gap-3 pt-1">
                    <Button
                      size="sm"
                      onClick={saveProj}
                      disabled={savingProj || !projName.trim() || projName.trim() === project.name}
                    >
                      {savingProj && <Loader2 className="h-4 w-4 animate-spin" />} Enregistrer
                    </Button>
                    {savedProj && <span className="text-xs text-emerald-400">Enregistré.</span>}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Aucun projet ouvert.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <PlatformConnection className="mt-6" />

      <Card className="mt-6">
        <CardContent className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-medium">Membres</span>
            {members && <a href="members" className="text-xs text-muted-foreground hover:text-foreground">{members.length} membre{members.length > 1 ? "s" : ""} · gérer</a>}
          </div>
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {(members ?? []).map((m: any) => (
                <li key={m.user_id} className="flex items-center justify-between py-2">
                  <span className="text-[13px]">{m.full_name ?? m.email ?? "Membre"}</span>
                  <Badge variant={m.role === "owner" ? "default" : "outline"}>{ROLE_LABEL[m.role] ?? m.role}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
