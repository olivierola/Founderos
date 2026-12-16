// Le script injecté dans la page de réunion, AVANT ses propres scripts
// (context.addInitScript). Il fait de la page une paire d'oreilles et une
// bouche pour l'agent, sans périphérique audio :
//
//   · le micro : getUserMedia rend une piste qui sort d'un AudioContext ; la
//     voix de l'agent y est jouée (window.__fos.play, PCM16 16 kHz en base64) ;
//     la caméra : une image sobre avec le nom de l'agent ;
//   · les oreilles : chaque piste audio distante d'un RTCPeerConnection est
//     mêlée, ramenée à 16 kHz et remontée toutes les 100 ms
//     (window.__fosAudio, exposée par le bot) ; une page qui joue le son de la
//     réunion par WebAudio (client web de Zoom) est captée à la sortie
//     (AudioNode.connect vers la destination), seulement s'il n'y a pas de
//     piste WebRTC, pour ne pas entendre deux fois.
//
// Le script est sérialisé par Playwright : il doit tenir seul (aucun import,
// aucune variable extérieure).

/* eslint-disable @typescript-eslint/no-explicit-any */
export function installMeetingAudio(): void {
  const w = window as any;
  if (w.__fos) return;
  const RATE = 16000;
  const fos: any = {
    ctx: null, dest: null, rtcGain: null, tapGain: null,
    tracks: new Set<string>(), keep: [] as any[], taps: new Map<any, any>(),
    rtcCount: 0, nextTime: 0, sources: [] as any[], label: "", micUsed: false,
  };
  w.__fos = fos;

  // Typé large : l'appel garde la surcharge « nœud » (pas « AudioParam »).
  const origConnect: any = AudioNode.prototype.connect;

  function ensure(): AudioContext {
    if (fos.ctx) return fos.ctx;
    const ctx = new AudioContext();
    fos.ctx = ctx;
    fos.dest = ctx.createMediaStreamDestination();
    fos.rtcGain = ctx.createGain();
    fos.tapGain = ctx.createGain();
    const mix = ctx.createGain();
    origConnect.call(fos.rtcGain, mix);
    origConnect.call(fos.tapGain, mix);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    origConnect.call(mix, proc);
    origConnect.call(proc, sink);
    origConnect.call(sink, ctx.destination);
    const ratio = ctx.sampleRate / RATE;
    let pending: Int16Array[] = [];
    let pendingLen = 0;
    let last = Date.now();
    proc.onaudioprocess = (e: AudioProcessingEvent) => {
      const input = e.inputBuffer.getChannelData(0);
      const n = Math.floor(input.length / ratio);
      const out = new Int16Array(n);
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * ratio);
        const b = Math.min(input.length, Math.floor((i + 1) * ratio));
        let s = 0;
        for (let k = a; k < b; k++) s += input[k];
        const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
        out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
      }
      pending.push(out);
      pendingLen += n;
      if (Date.now() - last < 100) return;
      const all = new Int16Array(pendingLen);
      let o = 0;
      for (const p of pending) { all.set(p, o); o += p.length; }
      pending = [];
      pendingLen = 0;
      last = Date.now();
      const bytes = new Uint8Array(all.buffer);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
      try { if (w.__fosAudio) w.__fosAudio(btoa(bin)); } catch { /* le bot est parti */ }
    };
    return ctx;
  }

  // ── La caméra : le nom de l'agent sur fond sombre ──
  function videoTrack(): MediaStreamTrack {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const g = c.getContext("2d")!;
    const draw = () => {
      g.fillStyle = "#26262b";
      g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#e8e8ea";
      g.font = "600 34px sans-serif";
      g.textAlign = "center";
      g.fillText(fos.label || "Agent IA", 320, 190);
    };
    draw();
    setInterval(draw, 1000);
    return (c as any).captureStream(5).getVideoTracks()[0];
  }

  // ── Le micro et la caméra ──
  const md = navigator.mediaDevices as any;
  if (md && md.getUserMedia) {
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = async (c: any) => {
      const wantAudio = !!(c && c.audio);
      const wantVideo = !!(c && c.video);
      if (!wantAudio && !wantVideo) return orig(c);
      const ctx = ensure();
      try { await ctx.resume(); } catch { /* reprise plus tard */ }
      const tracks: MediaStreamTrack[] = [];
      if (wantAudio) { tracks.push(fos.dest.stream.getAudioTracks()[0].clone()); fos.micUsed = true; }
      if (wantVideo) tracks.push(videoTrack());
      return new MediaStream(tracks);
    };
  }

  // ── Les oreilles : les pistes WebRTC distantes ──
  function attachRemote(track: MediaStreamTrack) {
    if (fos.tracks.has(track.id)) return;
    fos.tracks.add(track.id);
    const ctx = ensure();
    const ms = new MediaStream([track]);
    // Chrome ne fait passer l'audio WebRTC distant dans WebAudio que s'il est
    // aussi lu par un élément média.
    const el = new Audio();
    el.muted = true;
    el.srcObject = ms;
    el.play().catch(() => {});
    fos.keep.push(el);
    const src = ctx.createMediaStreamSource(ms);
    origConnect.call(src, fos.rtcGain);
    fos.rtcCount++;
    fos.tapGain.gain.value = 0;
    track.addEventListener("ended", () => {
      try { src.disconnect(); } catch { /* déjà débranchée */ }
      fos.rtcCount--;
      if (fos.rtcCount <= 0) fos.tapGain.gain.value = 1;
    });
  }

  const Orig = w.RTCPeerConnection;
  if (Orig) {
    const Hooked: any = function (this: any, ...args: any[]) {
      const pc = new Orig(...args);
      pc.addEventListener("track", (ev: any) => { if (ev.track && ev.track.kind === "audio") attachRemote(ev.track); });
      return pc;
    };
    Hooked.prototype = Orig.prototype;
    Object.setPrototypeOf(Hooked, Orig);
    w.RTCPeerConnection = Hooked;
    w.webkitRTCPeerConnection = Hooked;
  }

  // ── Les oreilles : le son joué par WebAudio (Zoom web) ──
  AudioNode.prototype.connect = function (this: AudioNode, dest: any, ...rest: any[]) {
    const r = (origConnect as any).apply(this, [dest, ...rest]);
    try {
      if (dest instanceof AudioDestinationNode) {
        const mine = ensure();
        if (this.context !== mine) {
          let tap = fos.taps.get(this.context);
          if (!tap) {
            tap = (this.context as AudioContext).createMediaStreamDestination();
            fos.taps.set(this.context, tap);
            origConnect.call(mine.createMediaStreamSource(tap.stream), fos.tapGain);
          }
          origConnect.call(this, tap);
        }
      }
    } catch { /* un nœud exotique : tant pis pour ce son-là */ }
    return r;
  } as any;

  // ── La bouche : la voix de l'agent, au fil des trames ──
  fos.play = (b64: string) => {
    const ctx = ensure();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const bin = atob(b64);
    const n = bin.length >> 1;
    if (!n) return;
    const buf = ctx.createBuffer(1, n, RATE);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
      if (v >= 0x8000) v -= 0x10000;
      ch[i] = v / 0x8000;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    origConnect.call(src, fos.dest);
    const at = Math.max(ctx.currentTime + 0.02, fos.nextTime);
    src.start(at);
    fos.nextTime = at + buf.duration;
    fos.sources.push(src);
    src.onended = () => { fos.sources = fos.sources.filter((s: any) => s !== src); };
  };
  fos.stop = () => {
    for (const s of fos.sources) { try { s.stop(); } catch { /* déjà finie */ } }
    fos.sources = [];
    fos.nextTime = 0;
  };
}

/** Observe le chat de la réunion et remonte chaque nouveau message
 *  (window.__fosChat). Les messages déjà là à l'installation sont ignorés. */
export function observeChat(cfg: { item: string[]; author: string[]; text: string[] }): void {
  const w = window as any;
  if (w.__fosChatObserver) return;
  const seen = new WeakSet<Element>();
  let primed = false;
  const textOf = (root: Element, sels: string[]) => {
    for (const s of sels) {
      const el = root.matches(s) ? root : root.querySelector(s);
      const t = (el as HTMLElement | null)?.innerText?.trim();
      if (t) return t;
    }
    return "";
  };
  const authorOf = (el: Element) => {
    let cur: Element | null = el;
    for (let depth = 0; cur && depth < 5; depth++, cur = cur.parentElement) {
      const t = textOf(cur, cfg.author);
      if (t) return t;
      const attr = cur.getAttribute("data-sender-name");
      if (attr) return attr;
    }
    return "";
  };
  const scan = () => {
    for (const sel of cfg.item) {
      document.querySelectorAll(sel).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        if (!primed) return;
        const author = authorOf(el);
        let text = textOf(el, cfg.text) || (el as HTMLElement).innerText || "";
        if (author && text.startsWith(author)) text = text.slice(author.length);
        text = text.trim();
        if (text) { try { w.__fosChat(JSON.stringify({ author, text })); } catch { /* bot parti */ } }
      });
    }
  };
  scan();
  primed = true;
  w.__fosChatObserver = new MutationObserver(() => scan());
  w.__fosChatObserver.observe(document.body, { childList: true, subtree: true });
}
