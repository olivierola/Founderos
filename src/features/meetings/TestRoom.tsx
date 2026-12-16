import { useCallback, useEffect, useRef, useState } from "react";
import { MicrophoneIcon, MicrophoneSlashIcon, PaperPlaneRightIcon, SignOutIcon, CircleNotchIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { roomSocketUrl } from "./api";

// La salle d'essai : parler à l'agent au micro du navigateur. Le son part en
// PCM 16 bits vers /meeting/v1/room ; la voix de l'agent revient de la même
// façon et se joue à la suite, coupée net quand le serveur dit « flush »
// (quelqu'un a pris la parole). L'annulation d'écho du navigateur évite que
// l'agent s'entende lui-même.

interface ChatLine { author: string; text: string; mine?: boolean }

function toInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export function TestRoom({ meetingId, agentName }: { meetingId: string; agentName: string }) {
  const [state, setState] = useState<"idle" | "connecting" | "live" | "ended" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const ws = useRef<WebSocket | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const proc = useRef<ScriptProcessorNode | null>(null);
  const nextTime = useRef(0);
  const sources = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef(false);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "nearest" }); }, [chat]);

  const stopPlayback = useCallback(() => {
    for (const s of sources.current) { try { s.stop(); } catch { /* déjà finie */ } }
    sources.current = [];
    nextTime.current = 0;
    setSpeaking(false);
  }, []);

  const teardown = useCallback(() => {
    try { proc.current?.disconnect(); } catch { /* déjà débranché */ }
    stream.current?.getTracks().forEach((t) => t.stop());
    stopPlayback();
    void ctx.current?.close().catch(() => {});
    proc.current = null; stream.current = null; ctx.current = null;
    setLevel(0);
  }, [stopPlayback]);

  const leave = useCallback(() => {
    try { ws.current?.close(1000); } catch { /* déjà fermée */ }
    ws.current = null;
    teardown();
    setState("ended");
  }, [teardown]);

  useEffect(() => () => { try { ws.current?.close(1000); } catch { /* fermée */ } teardown(); }, [teardown]);

  const play = (buf: ArrayBuffer) => {
    const c = ctx.current;
    if (!c) return;
    const pcm = new Int16Array(buf);
    if (!pcm.length) return;
    const audio = c.createBuffer(1, pcm.length, 16_000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = c.createBufferSource();
    src.buffer = audio;
    src.connect(c.destination);
    const at = Math.max(c.currentTime + 0.03, nextTime.current);
    src.start(at);
    nextTime.current = at + audio.duration;
    sources.current.push(src);
    setSpeaking(true);
    src.onended = () => {
      sources.current = sources.current.filter((s) => s !== src);
      if (!sources.current.length) setSpeaking(false);
    };
  };

  const enter = async () => {
    setError(null);
    setState("connecting");
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      stream.current = mic;
      // 16 kHz si le navigateur l'accepte ; sinon, le serveur ré-échantillonne.
      let c: AudioContext;
      try { c = new AudioContext({ sampleRate: 16_000 }); } catch { c = new AudioContext(); }
      ctx.current = c;
      const socket = new WebSocket(await roomSocketUrl(meetingId, c.sampleRate));
      socket.binaryType = "arraybuffer";
      ws.current = socket;
      socket.onmessage = (e) => {
        if (typeof e.data !== "string") { play(e.data as ArrayBuffer); return; }
        let m: { type?: string; author?: string; text?: string };
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === "ready") setState("live");
        else if (m.type === "flush") stopPlayback();
        else if (m.type === "chat" && m.text) setChat((l) => [...l, { author: m.author ?? agentName, text: m.text! }]);
        else if (m.type === "ended") leave();
      };
      socket.onclose = (e) => {
        if (ws.current !== socket) return;
        ws.current = null;
        teardown();
        if (e.code !== 1000) { setError(e.reason || "la salle s'est fermée"); setState("error"); }
        else setState("ended");
      };
      socket.onerror = () => { setError("connexion à la salle impossible"); };
      const source = c.createMediaStreamSource(mic);
      const node = c.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < input.length; i += 8) sum += input[i] * input[i];
        setLevel(Math.min(1, Math.sqrt(sum / (input.length / 8)) * 4));
        if (mutedRef.current || socket.readyState !== WebSocket.OPEN) return;
        socket.send(toInt16(input).buffer);
      };
      source.connect(node);
      // Un nœud muet : le processeur ne tourne que branché à la sortie.
      const sink = c.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(c.destination);
      proc.current = node;
    } catch (err) {
      teardown();
      setError(err instanceof Error ? err.message : String(err));
      setState("error");
    }
  };

  const send = () => {
    const text = draft.trim();
    if (!text || ws.current?.readyState !== WebSocket.OPEN) return;
    ws.current.send(JSON.stringify({ type: "chat", text }));
    setChat((l) => [...l, { author: "Vous", text, mine: true }]);
    setDraft("");
  };

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors",
          speaking ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
        )}>
          <span className="text-[15px] font-semibold">{agentName.slice(0, 1).toUpperCase()}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium">Salle d'essai</div>
          <div className="text-[12px] text-muted-foreground">
            {state === "idle" && `Parlez à ${agentName} au micro, ou écrivez-lui.`}
            {state === "connecting" && "Connexion…"}
            {state === "live" && (speaking ? `${agentName} parle` : muted ? "Votre micro est coupé" : "À l'écoute")}
            {state === "ended" && "Vous avez quitté la salle."}
            {state === "error" && (error ?? "Erreur")}
          </div>
        </div>
        {state === "live" && (
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        )}
        {(state === "idle" || state === "error") && (
          <Button size="sm" onClick={() => void enter()}>
            <MicrophoneIcon className="mr-1.5 h-4 w-4" />Entrer dans la salle
          </Button>
        )}
        {state === "connecting" && <CircleNotchIcon className="h-5 w-5 animate-spin text-muted-foreground" />}
        {state === "live" && (
          <>
            <Button size="sm" variant="outline" onClick={() => setMuted((m) => !m)}>
              {muted ? <MicrophoneSlashIcon className="mr-1.5 h-4 w-4" /> : <MicrophoneIcon className="mr-1.5 h-4 w-4" />}
              {muted ? "Rétablir le micro" : "Couper le micro"}
            </Button>
            <Button size="sm" variant="ghost" onClick={leave}>
              <SignOutIcon className="mr-1.5 h-4 w-4" />Quitter
            </Button>
          </>
        )}
      </div>

      {(state === "live" || chat.length > 0) && (
        <div className="mt-4">
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:none]">
            {chat.map((c, i) => (
              <div key={i} className={cn("text-[13px]", c.mine ? "text-muted-foreground" : "text-foreground")}>
                <span className="font-medium">{c.author}</span> : {c.text}
              </div>
            ))}
            <div ref={chatEnd} />
          </div>
          {state === "live" && (
            <div className="mt-2 flex items-center gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") send(); }}
                placeholder={`Écrire à ${agentName}…`}
                className="h-9 min-w-0 flex-1 rounded-xl bg-muted/50 px-3 text-sm outline-none placeholder:text-muted-foreground/60 focus:bg-background focus:ring-2 focus:ring-primary/30"
              />
              <Button size="icon" variant="ghost" onClick={send} aria-label="Envoyer"><PaperPlaneRightIcon className="h-4 w-4" /></Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
