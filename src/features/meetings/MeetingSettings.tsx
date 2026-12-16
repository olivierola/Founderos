import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleNotchIcon, EarIcon, ChatTextIcon, HandIcon, PlayIcon, VideoCameraIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  SoftCardOption, SoftField, SoftInput, SoftRange, SoftSelect, SoftTags, SoftTextarea, SoftToggle,
} from "@/components/ui/soft-form";
import { useToast } from "@/components/ToastProvider";
import { supabase } from "@/lib/supabase";
import {
  meetingApi, useMeetingServiceStatus, voicePreview, type MeetingSettingsValue, type SpeakingMode,
} from "./api";

// Les réglages « Réunions et voix » d'un agent : la fonction, sa voix (avec
// écoute), sa façon de prendre la parole, les noms auxquels il répond, ses
// limites, son message d'entrée, son agenda. Chaque champ s'enregistre seul.

interface AgentLite {
  id: string;
  name: string;
  meeting_enabled?: boolean | null;
  meeting_settings?: MeetingSettingsValue | null;
}

const LANGUAGES = [
  { value: "fr", label: "Français" }, { value: "en", label: "Anglais" }, { value: "es", label: "Espagnol" },
  { value: "de", label: "Allemand" }, { value: "it", label: "Italien" },
];

export function MeetingSettings({ agent }: { agent: AgentLite }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: status } = useMeetingServiceStatus();
  const [s, setS] = useState<MeetingSettingsValue>(agent.meeting_settings ?? {});
  const [enabled, setEnabled] = useState(!!agent.meeting_enabled);
  useEffect(() => { setS(agent.meeting_settings ?? {}); setEnabled(!!agent.meeting_enabled); }, [agent.id, agent.meeting_settings, agent.meeting_enabled]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["sd_agent_full", agent.id] });
    void qc.invalidateQueries({ queryKey: ["internal_agent", agent.id] });
  };

  const save = async (patch: Partial<MeetingSettingsValue>) => {
    const next = { ...s, ...patch };
    setS(next);
    const { error } = await supabase.from("internal_agents")
      .update({ meeting_settings: next, updated_at: new Date().toISOString() }).eq("id", agent.id);
    if (error) toast.error("Enregistrement impossible", error.message);
    else refresh();
  };

  const toggle = async (on: boolean) => {
    setEnabled(on);
    const { error } = await supabase.from("internal_agents")
      .update({ meeting_enabled: on, updated_at: new Date().toISOString() }).eq("id", agent.id);
    if (error) { setEnabled(!on); toast.error("Enregistrement impossible", error.message); }
    else refresh();
  };

  const provider = s.voice_provider ?? (status?.voice.elevenlabs ? "elevenlabs" : "deepgram");
  const mode: SpeakingMode = s.speaking_mode ?? "on_demand";

  return (
    <div className="space-y-6">
      <SoftToggle label="Réunions activées" icon={VideoCameraIcon} checked={enabled} onChange={(v) => void toggle(v)} />
      {enabled && (
        <>
          <section className="space-y-3">
            <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Voix</h3>
            <SoftField label="Fournisseur">
              <SoftSelect<"elevenlabs" | "deepgram">
                value={provider}
                onChange={(v) => void save({ voice_provider: v, voice_id: "" })}
                options={[
                  { value: "elevenlabs", label: "ElevenLabs", hint: status && !status.voice.elevenlabs ? "clé ELEVENLABS_API_KEY absente" : undefined },
                  { value: "deepgram", label: "Deepgram Aura", hint: status && !status.voice.deepgram ? "clé DEEPGRAM_API_KEY absente" : undefined },
                ]}
              />
            </SoftField>
            {provider === "elevenlabs"
              ? <ElevenLabsVoice value={s.voice_id ?? ""} onChange={(v) => void save({ voice_id: v })} />
              : <DeepgramVoice value={s.voice_id ?? ""} language={s.language ?? "fr"} onChange={(v) => void save({ voice_id: v })} />}
            <SoftField label="Langue">
              <SoftSelect value={s.language ?? "fr"} onChange={(v) => void save({ language: v })} options={LANGUAGES} />
            </SoftField>
            <SoftToggle label="Réunions en plusieurs langues" checked={!!s.multilingual} onChange={(v) => void save({ multilingual: v })} />
            <PreviewButton agentId={agent.id} provider={provider} voiceId={s.voice_id} />
          </section>

          <section className="space-y-3">
            <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Prise de parole</h3>
            <div className="grid gap-2">
              <SoftCardOption active={mode === "observer"} icon={EarIcon} title="Observateur" hint="Écoute et prend des notes ; répond par écrit si on l'interpelle" onClick={() => void save({ speaking_mode: "observer" })} />
              <SoftCardOption active={mode === "on_demand"} icon={ChatTextIcon} title="À la demande" hint="Parle quand on l'appelle par son nom" onClick={() => void save({ speaking_mode: "on_demand" })} />
              <SoftCardOption active={mode === "participant"} icon={HandIcon} title="Participant" hint="Intervient aussi de lui-même, rarement" onClick={() => void save({ speaking_mode: "participant" })} />
            </div>
            <SoftField label={`Noms auxquels ${agent.name} répond (en plus du sien)`}>
              <SoftTags values={s.aliases ?? []} onChange={(v) => void save({ aliases: v })} placeholder="Ajouter un nom…" />
            </SoftField>
            <SoftField label={`Durée maximale d'une intervention : ${s.max_turn_seconds ?? 20} s`}>
              <SoftRange type="range" min={5} max={60} step={5} defaultValue={s.max_turn_seconds ?? 20}
                onMouseUp={(e) => void save({ max_turn_seconds: Number((e.target as HTMLInputElement).value) })}
                onKeyUp={(e) => void save({ max_turn_seconds: Number((e.target as HTMLInputElement).value) })} />
            </SoftField>
            {mode === "participant" && (
              <SoftField label={`Interventions spontanées par 10 minutes : ${s.proactive_per_10min ?? 2}`}>
                <SoftRange type="range" min={0} max={6} step={1} defaultValue={s.proactive_per_10min ?? 2}
                  onMouseUp={(e) => void save({ proactive_per_10min: Number((e.target as HTMLInputElement).value) })}
                  onKeyUp={(e) => void save({ proactive_per_10min: Number((e.target as HTMLInputElement).value) })} />
              </SoftField>
            )}
            <SoftField label="Message d'entrée (vide : message par défaut)">
              <SoftTextarea rows={3} defaultValue={s.announce ?? ""}
                onBlur={(e) => { if (e.target.value !== (s.announce ?? "")) void save({ announce: e.target.value }); }} />
            </SoftField>
          </section>

          <section className="space-y-3">
            <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Avant et après</h3>
            <SoftToggle label="Préparer la réunion avant d'entrer" checked={s.prepare !== false} onChange={(v) => void save({ prepare: v })} />
            <SoftToggle label="Classer seul les actions dans le suivi" checked={!!s.auto_file_actions} onChange={(v) => void save({ auto_file_actions: v })} />
            <SoftField label={`Durée maximale d'une réunion (minutes)`}>
              <SoftInput type="number" min={10} max={480} defaultValue={s.max_minutes ?? 120}
                onBlur={(e) => { const n = Number(e.target.value); if (n && n !== (s.max_minutes ?? 120)) void save({ max_minutes: n }); }} />
            </SoftField>
            <SoftField label="Garder la transcription">
              <SoftSelect<"0" | "7" | "30" | "90" | "365">
                value={String(s.retention_days ?? 0) as "0" | "7" | "30" | "90" | "365"}
                onChange={(v) => void save({ retention_days: Number(v) })}
                options={[
                  { value: "0", label: "Toujours" },
                  { value: "7", label: "7 jours" },
                  { value: "30", label: "30 jours" },
                  { value: "90", label: "90 jours" },
                  { value: "365", label: "Un an" },
                ]}
              />
            </SoftField>
          </section>

          <CalendarSettings agentId={agent.id} value={s} onSave={save} />
        </>
      )}
    </div>
  );
}

type VoiceList = {
  elevenlabs: Array<{ id: string; name: string; labels: Record<string, string> }>;
  deepgram: Array<{ id: string; name: string; language: string; labels: Record<string, string> }>;
};

function useVoices() {
  return useQuery({
    queryKey: ["meeting_voices"],
    queryFn: () => meetingApi<VoiceList>("/voices"),
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/** Les voix Aura, celles de la langue de l'agent en tête ; vide : la voix de sa langue. */
function DeepgramVoice({ value, language, onChange }: { value: string; language: string; onChange: (v: string) => void }) {
  const { data, isLoading } = useVoices();
  const voices = [...(data?.deepgram ?? [])].sort((a, b) =>
    Number(b.language.startsWith(language)) - Number(a.language.startsWith(language)) || a.name.localeCompare(b.name));
  if (isLoading) return <div className="text-[12px] text-muted-foreground">Chargement des voix…</div>;
  return (
    <SoftField label="Voix Aura">
      <SoftSelect
        value={value}
        placeholder="Voix de sa langue (par défaut)"
        onChange={onChange}
        options={voices.map((v) => ({
          value: v.id,
          label: `${v.name} · ${v.language}`,
          hint: [v.labels.accent, v.labels.tags].filter(Boolean).join(" · ") || undefined,
        }))}
      />
    </SoftField>
  );
}

function ElevenLabsVoice({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data, isLoading, error } = useVoices();
  const voices = data?.elevenlabs ?? [];
  if (isLoading) return <div className="text-[12px] text-muted-foreground">Chargement des voix…</div>;
  if (error || voices.length === 0) {
    return (
      <SoftField label="Voix ElevenLabs (identifiant)">
        <SoftInput defaultValue={value} placeholder="EXAVITQu4vr4xnSDxMaL" onBlur={(e) => { if (e.target.value.trim() !== value) onChange(e.target.value.trim()); }} />
      </SoftField>
    );
  }
  return (
    <SoftField label="Voix ElevenLabs">
      <SoftSelect
        value={value}
        placeholder="Voix par défaut"
        onChange={onChange}
        options={voices.map((v) => ({
          value: v.id, label: v.name,
          hint: [v.labels.gender, v.labels.accent, v.labels.age].filter(Boolean).join(" · ") || undefined,
        }))}
      />
    </SoftField>
  );
}

function PreviewButton({ agentId, provider, voiceId }: { agentId: string; provider: string; voiceId?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const play = async () => {
    setBusy(true);
    try {
      const blob = await voicePreview(agentId, { provider, voiceId });
      audio.current?.pause();
      const a = new Audio(URL.createObjectURL(blob));
      audio.current = a;
      await a.play();
    } catch (err) {
      toast.error("Écoute impossible", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={() => void play()} disabled={busy}>
      {busy ? <CircleNotchIcon className="mr-1.5 h-4 w-4 animate-spin" /> : <PlayIcon className="mr-1.5 h-4 w-4" />}
      Écouter sa voix
    </Button>
  );
}

function CalendarSettings({ agentId, value, onSave }: {
  agentId: string; value: MeetingSettingsValue; onSave: (p: Partial<MeetingSettingsValue>) => Promise<void>;
}) {
  const toast = useToast();
  const [url, setUrl] = useState(value.calendar_ics_url ?? "");
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<Array<{ title: string; start: string; platform: string | null; has_link: boolean }> | null>(null);
  useEffect(() => { setUrl(value.calendar_ics_url ?? ""); }, [value.calendar_ics_url]);
  const check = async () => {
    setBusy(true);
    try {
      const out = await meetingApi<{ events: typeof events }>("/calendar/check", { agent_id: agentId, ics_url: url.trim() });
      setEvents(out.events ?? []);
    } catch (err) {
      toast.error("Agenda illisible", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3">
      <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Agenda</h3>
      <SoftField label="Adresse iCalendar secrète (Google ou Outlook)">
        <SoftInput value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
          onBlur={() => { if (url.trim() !== (value.calendar_ics_url ?? "")) void onSave({ calendar_ics_url: url.trim() }); }} />
      </SoftField>
      <SoftField label="Rejoindre seul">
        <SoftSelect<"off" | "mentioned" | "all">
          value={value.auto_join ?? "off"}
          onChange={(v) => void onSave({ auto_join: v })}
          options={[
            { value: "off", label: "Jamais" },
            { value: "mentioned", label: "Les réunions qui le citent" },
            { value: "all", label: "Toutes les réunions avec un lien" },
          ]}
        />
      </SoftField>
      <Button size="sm" variant="outline" onClick={() => void check()} disabled={busy || !url.trim()}>
        {busy && <CircleNotchIcon className="mr-1.5 h-4 w-4 animate-spin" />}Vérifier l'agenda
      </Button>
      {events && (
        events.length === 0
          ? <p className="text-[12px] text-muted-foreground">Aucune réunion dans les 7 prochains jours.</p>
          : (
            <ul className="space-y-1 text-[12px]">
              {events.slice(0, 8).map((e, i) => (
                <li key={i} className="flex gap-2">
                  <span className="w-28 shrink-0 text-muted-foreground">{new Date(e.start).toLocaleString("fr-FR", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="min-w-0 flex-1 truncate">{e.title}</span>
                  <span className="shrink-0 text-muted-foreground">{e.has_link ? e.platform : "sans lien"}</span>
                </li>
              ))}
            </ul>
          )
      )}
    </section>
  );
}
