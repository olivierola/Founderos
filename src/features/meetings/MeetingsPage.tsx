import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftIcon, CircleNotchIcon, FlaskIcon, VideoCameraIcon, WarningCircleIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { SoftField, SoftInput, SoftSelect } from "@/components/ui/soft-form";
import { useToast } from "@/components/ToastProvider";
import { supabase } from "@/lib/supabase";
import {
  LIVE, MODE_LABEL, PLATFORM_LABEL, meetingApi, useAgentMeetings, useMeetingServiceStatus, when,
  type Meeting, type MeetingSettingsValue, type SpeakingMode,
} from "./api";
import { MeetingDetail } from "./MeetingDetail";
import { StatusPill } from "./StatusPill";

// Les réunions d'un agent (?view=meetings) : l'envoyer dans une réunion Teams,
// Meet ou Zoom, ouvrir la salle d'essai, suivre ses réunions. Une réunion
// s'ouvre en détail sur ?view=meetings&m=<id>.

interface AgentLite {
  id: string;
  name: string;
  meeting_enabled?: boolean | null;
  meeting_settings?: MeetingSettingsValue | null;
}

export function MeetingsPage({ agent }: { agent: AgentLite }) {
  const [params, setParams] = useSearchParams();
  const open = params.get("m");
  const openMeeting = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("m", id); else next.delete("m");
    next.set("view", "meetings");
    setParams(next);
  };
  if (open) return <MeetingDetail meetingId={open} agentName={agent.name} onBack={() => openMeeting(null)} />;
  return <MeetingsList agent={agent} onOpen={openMeeting} />;
}

function MeetingsList({ agent, onOpen }: { agent: AgentLite; onOpen: (id: string) => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: meetings = [], isLoading } = useAgentMeetings(agent.id);
  const { data: status, error: statusError } = useMeetingServiceStatus();
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const enabled = !!agent.meeting_enabled;

  const groups = useMemo(() => ({
    live: meetings.filter((m) => LIVE.has(m.status)),
    next: meetings.filter((m) => m.status === "scheduled")
      .sort((a, b) => new Date(a.scheduled_at ?? 0).getTime() - new Date(b.scheduled_at ?? 0).getTime()),
    past: meetings.filter((m) => !LIVE.has(m.status) && m.status !== "scheduled"),
  }), [meetings]);

  const enable = async () => {
    const { error } = await supabase.from("internal_agents").update({ meeting_enabled: true, updated_at: new Date().toISOString() }).eq("id", agent.id);
    if (error) { toast.error("Activation impossible", error.message); return; }
    void qc.invalidateQueries({ queryKey: ["sd_agent_full", agent.id] });
    toast.success("Réunions activées");
  };

  const testRoom = async () => {
    setBusy(true);
    try {
      const { meeting } = await meetingApi<{ meeting: Meeting }>("/meetings", { agent_id: agent.id, test_room: true });
      onOpen(meeting.id);
    } catch (err) {
      toast.error("Salle d'essai indisponible", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const warnings: string[] = [];
  if (statusError) warnings.push("Le service des réunions ne répond pas : le backend local est-il démarré ?");
  else if (status) {
    if (!status.stt) warnings.push("L'écoute n'est pas configurée (DEEPGRAM_API_KEY) : l'agent ne peut pas entendre.");
    if (!status.voice.elevenlabs && !status.voice.deepgram) warnings.push("Aucune voix configurée : l'agent répondra par écrit.");
    if (!status.transports.browser && !status.transports.attendee) warnings.push("Ni le bot navigateur ni Attendee ne sont disponibles : seule la salle d'essai fonctionne.");
    if (!status.harness) warnings.push("Le moteur d'agents est arrêté : pas de recherche en fond pendant la réunion.");
  }

  return (
    <PageShell>
      <PageHeader
        leading={(
          <button type="button" onClick={() => navigate(-1)} aria-label="Retour"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowLeftIcon className="h-4 w-4" />
          </button>
        )}
        title="Réunions"
        description={`${agent.name} rejoint vos réunions Teams, Google Meet et Zoom, écoute, répond quand on l'interpelle et rend un compte rendu.`}
        actions={enabled ? (
          <>
            <Button variant="outline" size="sm" onClick={() => void testRoom()} disabled={busy}>
              {busy ? <CircleNotchIcon className="mr-1.5 h-4 w-4 animate-spin" /> : <FlaskIcon className="mr-1.5 h-4 w-4" />}
              Salle d'essai
            </Button>
            <Button size="sm" onClick={() => setComposing((v) => !v)}>
              <VideoCameraIcon className="mr-1.5 h-4 w-4" />Envoyer en réunion
            </Button>
          </>
        ) : undefined}
      />

      {!enabled && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 px-4 py-3">
          <span className="min-w-0 flex-1 text-[13px]">La fonction Réunions n'est pas activée pour {agent.name}.</span>
          <Button size="sm" onClick={() => void enable()}>Activer</Button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="mb-6 space-y-1.5">
          {warnings.map((w) => (
            <div key={w} className="flex items-start gap-2 text-[13px] text-amber-700 dark:text-amber-400">
              <WarningCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />{w}
            </div>
          ))}
        </div>
      )}

      {composing && enabled && (
        <SendToMeeting agent={agent} onDone={(id) => { setComposing(false); onOpen(id); }} onCancel={() => setComposing(false)} />
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><CircleNotchIcon className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : meetings.length === 0 ? (
        <p className="py-12 text-center text-[13px] text-muted-foreground">
          {enabled ? "Aucune réunion pour l'instant." : ""}
        </p>
      ) : (
        <div className="space-y-8">
          <MeetingGroup title="En cours" items={groups.live} onOpen={onOpen} />
          <MeetingGroup title="À venir" items={groups.next} onOpen={onOpen} />
          <MeetingGroup title="Passées" items={groups.past} onOpen={onOpen} />
        </div>
      )}
    </PageShell>
  );
}

function MeetingGroup({ title, items, onOpen }: { title: string; items: Meeting[]; onOpen: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <section>
      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{title} · {items.length}</h2>
      <div className="divide-y divide-border/60 rounded-2xl border border-border/60">
        {items.map((m) => (
          <button key={m.id} type="button" onClick={() => onOpen(m.id)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/40">
            <span className="w-24 shrink-0 text-[12px] text-muted-foreground">{PLATFORM_LABEL[m.platform]}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{m.title || "Réunion sans titre"}</span>
              <span className="block truncate text-[12px] text-muted-foreground">
                {when(m.started_at ?? m.scheduled_at)}{m.error && m.status === "failed" ? ` · ${m.error}` : ""}
              </span>
            </span>
            <StatusPill status={m.status} />
          </button>
        ))}
      </div>
    </section>
  );
}

function SendToMeeting({ agent, onDone, onCancel }: { agent: AgentLite; onDone: (id: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [later, setLater] = useState(false);
  const [at, setAt] = useState("");
  const [mode, setMode] = useState<SpeakingMode>(agent.meeting_settings?.speaking_mode ?? "on_demand");
  const [external, setExternal] = useState<"internal" | "external">("internal");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const { meeting } = await meetingApi<{ meeting: Meeting }>("/meetings", {
        agent_id: agent.id, meeting_url: url.trim(), title: title.trim() || undefined,
        scheduled_at: later && at ? new Date(at).toISOString() : undefined,
        speaking_mode: mode, confidentiality: external,
      });
      toast.success(later ? "Réunion programmée" : `${agent.name} rejoint la réunion`);
      onDone(meeting.id);
    } catch (err) {
      toast.error("Impossible d'envoyer l'agent", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mb-8 rounded-2xl border border-border/60 bg-card p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <SoftField label="Lien de la réunion" className="md:col-span-2">
          <SoftInput value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://teams.microsoft.com/…, https://meet.google.com/…, https://zoom.us/j/…" autoFocus />
        </SoftField>
        <SoftField label="Titre">
          <SoftInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Point hebdo" />
        </SoftField>
        <SoftField label="Quand">
          <SoftSelect<"now" | "later">
            value={later ? "later" : "now"}
            onChange={(v) => setLater(v === "later")}
            options={[{ value: "now", label: "Maintenant" }, { value: "later", label: "Plus tard" }]}
          />
        </SoftField>
        {later && (
          <SoftField label="Date et heure">
            <SoftInput type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
          </SoftField>
        )}
        <SoftField label="Prise de parole">
          <SoftSelect<SpeakingMode>
            value={mode}
            onChange={setMode}
            options={(Object.keys(MODE_LABEL) as SpeakingMode[]).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
          />
        </SoftField>
        <SoftField label="Participants">
          <SoftSelect<"internal" | "external">
            value={external}
            onChange={setExternal}
            options={[{ value: "internal", label: "Équipe interne" }, { value: "external", label: "Avec des externes" }]}
          />
        </SoftField>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>Annuler</Button>
        <Button size="sm" onClick={() => void submit()} disabled={busy || !url.trim() || (later && !at)}>
          {busy && <CircleNotchIcon className="mr-1.5 h-4 w-4 animate-spin" />}
          {later ? "Programmer" : "Envoyer maintenant"}
        </Button>
      </div>
    </section>
  );
}
