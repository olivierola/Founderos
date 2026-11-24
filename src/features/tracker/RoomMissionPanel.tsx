import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { ChatsCircleIcon } from "@phosphor-icons/react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fetchMission, fetchMissionEvents, MISSION_STATUS_META } from "@/features/service-dashboards/model";

// Une mission décidée dans une room (0326) : l'assistant de la room la pilote.
// Ici, à la place du cadrage, on montre qui la pilote, où, où elle en est, et
// son journal de pilotage.

const fmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function RoomMissionPanel({ projectId, roomId, dashboardId }: {
  projectId: string; roomId: string; dashboardId: string;
}) {
  const navigate = useNavigate();
  const { workspaceSlug, projectSlug } = useParams();
  const { data: mission } = useQuery({
    queryKey: ["mission", projectId],
    queryFn: () => fetchMission(projectId),
    refetchInterval: 20_000,
  });
  const { data: room } = useQuery({
    queryKey: ["room_title", roomId],
    queryFn: async () => {
      const { data } = await supabase.from("service_rooms").select("title").eq("id", roomId).maybeSingle();
      return (data as { title: string | null } | null)?.title || "Room sans titre";
    },
  });
  const { data: events } = useQuery({
    queryKey: ["pj_mission_events", projectId],
    queryFn: () => fetchMissionEvents(projectId),
    refetchInterval: 20_000,
  });

  const status = mission ? MISSION_STATUS_META[mission.status] : null;
  const progress = Math.max(0, Math.min(100, mission?.progress ?? 0));
  const journal = [...(events ?? [])].reverse().slice(0, 40);

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-3xl space-y-5">
        <section className="rounded-xl border border-border bg-card px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <ChatsCircleIcon className="h-5 w-5 shrink-0 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-13">
              Pilotée par l'assistant de la room <span className="font-medium">« {room ?? "…"} »</span>
            </p>
            {status && <span className={cn("rounded-full px-2 py-0.5 text-11 font-medium", status.tone)}>{status.label}</span>}
            <Button size="sm" variant="outline"
              onClick={() => navigate(`/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}/room/${roomId}`)}>
              Ouvrir la room
            </Button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
            </div>
            <span className="text-12 tabular-nums text-muted-foreground">{progress} %</span>
          </div>
          <p className="mt-2 text-12 text-muted-foreground">
            Déplacer une carte dans Work items est une consigne : « À faire » la relance, « Terminé » la clôt.
          </p>
        </section>

        {mission?.plan_rationale && (
          <section className="space-y-1.5">
            <h3 className="text-12 font-semibold uppercase tracking-wide text-muted-foreground">Le découpage</h3>
            <p className="whitespace-pre-wrap text-13">{mission.plan_rationale}</p>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="text-12 font-semibold uppercase tracking-wide text-muted-foreground">Journal de pilotage</h3>
          {journal.length === 0 ? (
            <p className="text-13 text-muted-foreground">Rien pour l'instant.</p>
          ) : (
            <ol className="divide-y divide-border rounded-xl border border-border bg-card">
              {journal.map((e) => (
                <li key={e.id} className="flex gap-3 px-4 py-2.5 text-13">
                  <span className="w-28 shrink-0 text-12 tabular-nums text-muted-foreground">{fmt.format(new Date(e.created_at))}</span>
                  <span className="min-w-0 flex-1">{e.message}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
