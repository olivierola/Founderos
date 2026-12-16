import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon, CheckIcon, CircleNotchIcon, MicrophoneIcon, MicrophoneSlashIcon, PaperPlaneRightIcon, SignOutIcon, XIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { SoftSelect } from "@/components/ui/soft-form";
import { useToast } from "@/components/ToastProvider";
import { cn } from "@/lib/utils";
import {
  MODE_LABEL, PLATFORM_LABEL, meetingApi, useMeeting, when,
  type MeetingEvent, type MeetingOutput, type MeetingUtterance, type SpeakingMode,
} from "./api";
import { StatusPill } from "./StatusPill";
import { TestRoom } from "./TestRoom";

// Une réunion : ce qui s'y dit (en direct), ce que l'agent décide et pourquoi,
// les commandes (micro, mode, consigne privée, faire dire, faire sortir), puis
// le compte rendu, dont les actions se classent dans le suivi.

const EVENT_LABEL: Record<string, string> = {
  spoke: "A parlé", chat_sent: "A écrit", silent: "S'est tu", delegated: "A lancé un travail",
  fact_ready: "Résultat prêt", interrupted: "Interrompu", muted: "Micro coupé", unmuted: "Micro rétabli",
  whisper: "Consigne reçue", error: "Erreur", state: "État",
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function MeetingDetail({ meetingId, agentName, onBack }: { meetingId: string; agentName: string; onBack: () => void }) {
  const { meeting: mq, utterances, events, outputs, participants, live } = useMeeting(meetingId);
  // La dernière réunion connue : une relecture qui revient vide un instant ne
  // doit pas démonter la salle d'essai (elle couperait le micro et la connexion).
  const last = useRef<{ id: string; row: NonNullable<typeof mq.data> } | null>(null);
  if (mq.data) last.current = { id: meetingId, row: mq.data };
  const m = mq.data ?? (last.current?.id === meetingId ? last.current.row : null);
  if (mq.isLoading) return <div className="flex justify-center py-20"><CircleNotchIcon className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (!m) return <PageShell><p className="text-[13px] text-muted-foreground">Réunion introuvable.</p></PageShell>;
  const present = (participants.data ?? []).filter((p) => !p.left_at && !p.is_agent);

  return (
    <PageShell>
      <PageHeader
        leading={(
          <button type="button" onClick={onBack} aria-label="Retour aux réunions"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowLeftIcon className="h-4 w-4" />
          </button>
        )}
        title={m.title || "Réunion sans titre"}
        description={(
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusPill status={m.status} />
            <span>{PLATFORM_LABEL[m.platform]}</span>
            <span>·</span>
            <span>{when(m.started_at ?? m.scheduled_at)}</span>
            {present.length > 0 && <><span>·</span><span>{present.map((p) => p.display_name).join(", ")}</span></>}
          </span>
        )}
      />

      {m.status === "failed" && m.error && (
        <div className="mb-6 rounded-2xl bg-red-500/10 px-4 py-3 text-[13px] text-red-700 dark:text-red-400">{m.error}</div>
      )}
      {m.status === "waiting_room" && (
        <div className="mb-6 rounded-2xl bg-amber-500/10 px-4 py-3 text-[13px] text-amber-700 dark:text-amber-400">
          {agentName} attend en salle d'attente : quelqu'un dans la réunion doit le faire entrer.
        </div>
      )}

      {live && <Controls meetingId={m.id} muted={m.muted} mode={m.speaking_mode} />}
      {live && m.platform === "web" && <div className="mb-6"><TestRoom meetingId={m.id} agentName={agentName} /></div>}
      {m.status === "scheduled" && <ScheduledActions meetingId={m.id} />}

      {m.summary && <Report summary={m.summary} outputs={outputs.data ?? []} meetingId={m.id} usage={m.usage} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <Transcript items={utterances.data ?? []} live={live} purgedAt={m.transcript_purged_at} />
        <aside className="space-y-6">
          <Decisions items={events.data ?? []} />
          {m.live_summary && !m.summary && <TextBlock title="Notes en cours" text={m.live_summary} />}
          {m.brief && <TextBlock title="Préparation" text={m.brief} />}
        </aside>
      </div>
    </PageShell>
  );
}

function Controls({ meetingId, muted, mode }: { meetingId: string; muted: boolean; mode: SpeakingMode }) {
  const toast = useToast();
  const [whisper, setWhisper] = useState("");
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    try {
      await meetingApi(`/meetings/${meetingId}/control`, { action, ...extra });
      return true;
    } catch (err) {
      toast.error("Commande refusée", err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mb-6 space-y-3 rounded-2xl border border-border/60 bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run(muted ? "unmute" : "mute")}>
          {muted ? <MicrophoneIcon className="mr-1.5 h-4 w-4" /> : <MicrophoneSlashIcon className="mr-1.5 h-4 w-4" />}
          {muted ? "Lui rendre la parole" : "Couper son micro"}
        </Button>
        <div className="w-48">
          <SoftSelect<SpeakingMode>
            value={mode}
            onChange={(v) => void run("mode", { mode: v })}
            options={(Object.keys(MODE_LABEL) as SpeakingMode[]).map((k) => ({ value: k, label: MODE_LABEL[k] }))}
          />
        </div>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void run("leave")}>
          <SignOutIcon className="mr-1.5 h-4 w-4" />Faire sortir
        </Button>
      </div>
      <InlineSend placeholder="Souffler une consigne (les participants ne la voient pas)" value={whisper} onChange={setWhisper}
        onSend={async () => { if (await run("whisper", { text: whisper })) setWhisper(""); }} busy={busy === "whisper"} />
      <InlineSend placeholder="Lui faire dire…" value={say} onChange={setSay}
        onSend={async () => { if (await run("say", { text: say })) setSay(""); }} busy={busy === "say"} />
    </section>
  );
}

function InlineSend({ placeholder, value, onChange, onSend, busy }: {
  placeholder: string; value: string; onChange: (v: string) => void; onSend: () => void; busy: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && value.trim()) onSend(); }}
        placeholder={placeholder}
        className="h-9 min-w-0 flex-1 rounded-xl bg-muted/50 px-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:bg-background focus:ring-2 focus:ring-primary/30"
      />
      <Button size="icon" variant="ghost" disabled={busy || !value.trim()} onClick={onSend} aria-label="Envoyer">
        {busy ? <CircleNotchIcon className="h-4 w-4 animate-spin" /> : <PaperPlaneRightIcon className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function ScheduledActions({ meetingId }: { meetingId: string }) {
  const toast = useToast();
  return (
    <div className="mb-6 flex justify-end">
      <Button size="sm" variant="ghost" onClick={() => void meetingApi(`/meetings/${meetingId}/control`, { action: "cancel" })
        .then(() => toast.success("Réunion annulée"))
        .catch((e) => toast.error("Annulation impossible", e instanceof Error ? e.message : String(e)))}>
        <XIcon className="mr-1.5 h-4 w-4" />Annuler cette réunion
      </Button>
    </div>
  );
}

function Transcript({ items, live, purgedAt }: { items: MeetingUtterance[]; live: boolean; purgedAt: string | null }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live) end.current?.scrollIntoView({ block: "nearest" }); }, [items.length, live]);
  return (
    <section>
      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Transcription</h2>
      {items.length === 0 ? (
        <p className="py-8 text-[13px] text-muted-foreground">
          {live ? "Rien encore : la transcription apparaît ici en direct."
            : purgedAt ? `Transcription effacée le ${new Date(purgedAt).toLocaleDateString("fr-FR")} (durée de conservation de l'agent). Le compte rendu reste.`
              : "Aucune transcription."}
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((u) => (
            <div key={u.id} className={cn("text-[14px] leading-relaxed", u.kind === "whisper" && "rounded-xl bg-amber-500/10 px-3 py-2")}>
              <div className="flex items-baseline gap-2">
                <span className={cn("font-medium", u.by_agent && "text-primary")}>{u.speaker_name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{time(u.created_at)}</span>
                {u.kind === "chat" && <span className="font-mono text-[10px] uppercase text-muted-foreground">chat</span>}
                {u.kind === "whisper" && <span className="font-mono text-[10px] uppercase text-amber-700 dark:text-amber-400">consigne privée</span>}
                {u.interrupted && <span className="font-mono text-[10px] uppercase text-muted-foreground">coupé</span>}
              </div>
              <p className="whitespace-pre-wrap text-foreground/90">{u.text}</p>
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
    </section>
  );
}

function Decisions({ items }: { items: MeetingEvent[] }) {
  const shown = items.filter((e) => e.kind !== "state" || e.reason).slice(0, 40);
  return (
    <section>
      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Ce que fait l'agent</h2>
      {shown.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">Rien pour l'instant.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((e) => {
            const detail = e.detail as { task?: string; status?: string; answer?: string; error?: string };
            return (
              <li key={e.id} className="text-[13px]">
                <div className="flex items-baseline gap-2">
                  <span className="font-medium">{EVENT_LABEL[e.kind] ?? e.kind}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{time(e.created_at)}</span>
                  {e.latency_ms != null && e.kind === "spoke" && <span className="font-mono text-[11px] text-muted-foreground">{(e.latency_ms / 1000).toFixed(1)} s</span>}
                </div>
                <div className="text-muted-foreground">
                  {[e.kind === "state" ? detail.status : null, e.reason, detail.task, detail.error].filter(Boolean).join(" · ")}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function TextBlock({ title, text }: { title: string; text: string }) {
  return (
    <section>
      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{title}</h2>
      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">{text}</p>
    </section>
  );
}

function Report({ summary, outputs, meetingId, usage }: { summary: string; outputs: MeetingOutput[]; meetingId: string; usage: Record<string, unknown> | null }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (o: MeetingOutput, action: "file" | "dismiss") => {
    setBusy(o.id);
    try {
      await meetingApi(`/meetings/${meetingId}/outputs/${o.id}`, { action });
      if (action === "file") toast.success("Ajoutée au suivi", o.text);
    } catch (err) {
      toast.error("Action impossible", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };
  const by = (k: MeetingOutput["kind"]) => outputs.filter((o) => o.kind === k && o.status !== "dismissed");
  const u = usage ?? {};
  return (
    <section className="mb-8 rounded-2xl border border-border/60 bg-card p-5">
      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Compte rendu</h2>
      <p className="whitespace-pre-wrap text-[14px] leading-relaxed">{summary}</p>
      {by("decision").length > 0 && (
        <div className="mt-4">
          <div className="mb-1 text-[13px] font-medium">Décisions</div>
          <ul className="list-disc space-y-1 pl-5 text-[13px]">{by("decision").map((o) => <li key={o.id}>{o.text}</li>)}</ul>
        </div>
      )}
      {by("action").length > 0 && (
        <div className="mt-4">
          <div className="mb-1 text-[13px] font-medium">Actions</div>
          <ul className="space-y-1.5">
            {by("action").map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  {o.text}
                  {(o.owner_name || o.due_hint) && <span className="text-muted-foreground"> ({[o.owner_name, o.due_hint].filter(Boolean).join(", ")})</span>}
                </span>
                {o.status === "filed" ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase text-emerald-700 dark:text-emerald-400"><CheckIcon className="h-3.5 w-3.5" />Dans le suivi</span>
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled={busy === o.id} onClick={() => void act(o, "file")}>Créer dans le suivi</Button>
                    <Button size="sm" variant="ghost" disabled={busy === o.id} onClick={() => void act(o, "dismiss")}>Écarter</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {by("question").length > 0 && (
        <div className="mt-4">
          <div className="mb-1 text-[13px] font-medium">Questions ouvertes</div>
          <ul className="list-disc space-y-1 pl-5 text-[13px]">{by("question").map((o) => <li key={o.id}>{o.text}</li>)}</ul>
        </div>
      )}
      {(u.minutes != null || u.spoken_turns != null) && (
        <div className="mt-4 font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {[
            u.minutes != null ? `${u.minutes} min` : null,
            u.spoken_turns ? `${u.spoken_turns} prise(s) de parole` : null,
            u.chat_messages ? `${u.chat_messages} message(s)` : null,
            u.delegations ? `${u.delegations} travail(aux) en fond` : null,
          ].filter(Boolean).join(" · ")}
        </div>
      )}
    </section>
  );
}
