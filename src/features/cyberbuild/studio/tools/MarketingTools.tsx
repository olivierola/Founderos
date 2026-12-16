import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BookmarkSimpleIcon, ChatCircleIcon, DotsThreeIcon, HeartIcon, PaperPlaneTiltIcon, ShareFatIcon, ThumbsUpIcon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { cb, sizeOf, useCatalog, useCbAction } from "../../api";
import { ArtifactView } from "../../render/ArtifactView";
import { DECLINE_GROUPS } from "./studios";
import { GrowText, Hint, Section, Toggle } from "./ui";
import type { StudioCtl } from "./useStudio";
import { useSettled } from "./VisualTools";

// Le studio campagne et l'impression vus en situation : l'œuvre dans un
// téléphone, un fil, un navigateur, une messagerie, au mur. Et ses déclinaisons.

function useBox() {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return { ref, ...box };
}

const Bar = ({ w, className }: { w: string; className?: string }) => <div className={cn("h-2 rounded-full bg-black/[0.07]", className)} style={{ width: w }} />;

function Avatar({ ctl, size = 32 }: { ctl: StudioCtl; size?: number }) {
  const color = ctl.brand[0]?.hex ?? "#6d5bd0";
  return <div className="grid shrink-0 place-items-center rounded-full font-semibold text-white" style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}>{ctl.project.name.trim()[0]?.toUpperCase() ?? "C"}</div>;
}

export function Situation({ ctl, assets }: { ctl: StudioCtl; assets: Record<string, string> }) {
  const { ref, w, h } = useBox();
  const text = useSettled(ctl.draft.text, 250);
  const a = ctl.artifact;
  const ratio = ctl.size.h / ctl.size.w;
  const art = (className?: string) => <ArtifactView artifact={a} content={text} assets={assets} thumb className={className} />;
  let body: ReactNode = null;
  if (w && h) {
    if (a.preset === "story") body = <Phone ctl={ctl} h={Math.min(h - 40, 760)}>{art()}</Phone>;
    else if (a.preset === "social_square" || a.preset === "linkedin") body = <FeedCard ctl={ctl} width={Math.min(w - 48, a.preset === "linkedin" ? 520 : 440)} ratio={ratio} pro={a.preset === "linkedin"} maxH={h - 40}>{art()}</FeedCard>;
    else if (a.preset === "banner") body = <Browser width={Math.min(w - 48, 1120)} height={h - 40} ratio={ratio}>{art()}</Browser>;
    else if (a.preset === "email") body = <Mail ctl={ctl} width={Math.min(w - 48, 980)} height={h - 40} ratio={ratio}>{art()}</Mail>;
    else if (a.preset === "slide") body = <Stage width={Math.min(w - 48, ((h - 90) * 16) / 9)}>{art()}</Stage>;
    else if (a.unit === "mm") body = <Wall ctl={ctl} w={w} h={h}>{art()}</Wall>;
    else body = <div style={{ width: Math.min(w - 48, (h - 48) / ratio), height: Math.min(w - 48, (h - 48) / ratio) * ratio }}>{art()}</div>;
  }
  return <div ref={ref} className="absolute inset-0 flex items-center justify-center overflow-hidden bg-[#eceae6] dark:bg-[#1c1c1f]">{body}</div>;
}

function Phone({ ctl, h, children }: { ctl: StudioCtl; h: number; children: ReactNode }) {
  const w = h * (9 / 19.5);
  return (
    <div className="relative rounded-[42px] bg-[#111] p-[10px]" style={{ width: w + 20, height: h + 20 }}>
      <div className="relative h-full w-full overflow-hidden rounded-[32px] bg-black">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2" style={{ height: (w * 16) / 9 }}>{children}</div>
        <div className="absolute inset-x-3 top-3 flex gap-1">{[1, 0.4, 0].map((f, i) => <div key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35"><div className="h-full bg-white" style={{ width: `${f * 100}%` }} /></div>)}</div>
        <div className="absolute left-3 top-6 flex items-center gap-2 rounded-full bg-black/30 py-1 pl-1 pr-3 text-[12px] font-medium text-white"><Avatar ctl={ctl} size={24} />{ctl.project.name}<span className="font-normal text-white/70">2 h</span></div>
        <div className="absolute inset-x-3 bottom-4 flex items-center gap-3">
          <div className="h-10 flex-1 rounded-full border border-white/60 bg-black/20 px-4 text-[12.5px] leading-10 text-white/85">Envoyer un message</div>
          <HeartIcon className="h-6 w-6 text-white" /><PaperPlaneTiltIcon className="h-6 w-6 text-white" />
        </div>
      </div>
    </div>
  );
}

function FeedCard({ ctl, width, ratio, pro, maxH, children }: { ctl: StudioCtl; width: number; ratio: number; pro: boolean; maxH: number; children: ReactNode }) {
  const chrome = pro ? 190 : 170;
  const w = Math.min(width, (maxH - chrome) / ratio);
  return (
    <div className="overflow-hidden rounded-xl border border-black/10 bg-white text-[#16181d] shadow-sm" style={{ width: w }}>
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar ctl={ctl} size={pro ? 40 : 32} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-semibold">{ctl.project.name}</div>
          <div className="text-[11.5px] text-neutral-500">{pro ? "1 240 abonnés · Sponsorisé" : "Sponsorisé"}</div>
        </div>
        <DotsThreeIcon className="h-5 w-5 text-neutral-500" />
      </div>
      {pro && <div className="space-y-1.5 px-3 pb-2.5"><Bar w="92%" /><Bar w="64%" /></div>}
      <div style={{ width: w, height: w * ratio }}>{children}</div>
      {pro ? (
        <div className="flex justify-around border-t border-black/5 py-2 text-[12px] text-neutral-600">
          {[[ThumbsUpIcon, "J'aime"], [ChatCircleIcon, "Commenter"], [ShareFatIcon, "Republier"], [PaperPlaneTiltIcon, "Envoyer"]].map(([Icon, l]) => { const I = Icon as typeof ThumbsUpIcon; return <span key={l as string} className="inline-flex items-center gap-1.5"><I className="h-4 w-4" />{l as string}</span>; })}
        </div>
      ) : (
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex items-center gap-3.5"><HeartIcon className="h-6 w-6" /><ChatCircleIcon className="h-6 w-6" /><PaperPlaneTiltIcon className="h-6 w-6" /><BookmarkSimpleIcon className="ml-auto h-6 w-6" /></div>
          <div className="text-[12.5px] font-semibold">218 J'aime</div>
          <div className="space-y-1.5"><Bar w="88%" /><Bar w="52%" /></div>
        </div>
      )}
    </div>
  );
}

function Browser({ width, height, ratio, children }: { width: number; height: number; ratio: number; children: ReactNode }) {
  const bannerH = width * ratio;
  return (
    <div className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-sm" style={{ width, height: Math.min(height, bannerH + 280) }}>
      <div className="flex h-9 items-center gap-1.5 border-b border-black/5 bg-[#f4f3f1] px-3">
        {["#e5e3df", "#e5e3df", "#e5e3df"].map((c, i) => <span key={i} className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />)}
        <div className="ml-3 h-5 flex-1 rounded-md bg-white px-2 text-[11px] leading-5 text-neutral-400">votre-site.fr</div>
      </div>
      <div className="flex h-11 items-center gap-6 px-5"><div className="h-3 w-20 rounded bg-black/15" />{[40, 52, 36, 46].map((x, i) => <Bar key={i} w={`${x}px`} />)}<div className="ml-auto h-6 w-20 rounded-full bg-black/10" /></div>
      <div style={{ width, height: bannerH }}>{children}</div>
      <div className="grid grid-cols-3 gap-4 p-5">{[0, 1, 2].map((i) => <div key={i} className="space-y-2"><div className="h-20 rounded-lg bg-black/[0.05]" /><Bar w="80%" /><Bar w="55%" /></div>)}</div>
    </div>
  );
}

function Mail({ ctl, width, height, ratio, children }: { ctl: StudioCtl; width: number; height: number; ratio: number; children: ReactNode }) {
  const pane = width - 230;
  const mailW = Math.min(pane - 48, 600);
  return (
    <div className="flex overflow-hidden rounded-xl border border-black/10 bg-white text-[#16181d] shadow-sm" style={{ width, height }}>
      <div className="w-[230px] shrink-0 space-y-1 border-r border-black/5 bg-[#f7f6f4] p-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className={cn("space-y-1.5 rounded-lg p-2.5", i === 0 && "bg-white shadow-sm")}>
            {i === 0 ? <><div className="truncate text-[12px] font-semibold">{ctl.project.name}</div><div className="truncate text-[11.5px]">{ctl.artifact.name}</div></> : <><Bar w="50%" /><Bar w="85%" /></>}
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto scrollbar-hide">
        <div className="border-b border-black/5 px-6 py-4">
          <div className="text-[16px] font-semibold">{ctl.artifact.name}</div>
          <div className="mt-1 flex items-center gap-2 text-[12px] text-neutral-500"><Avatar ctl={ctl} size={22} /><span className="font-medium text-[#16181d]">{ctl.project.name}</span>à moi · 09:41</div>
        </div>
        <div className="flex justify-center bg-[#f7f6f4] px-6 py-6">
          <div style={{ width: mailW, height: mailW * ratio }} className="bg-white">{children}</div>
        </div>
      </div>
    </div>
  );
}

function Stage({ width, children }: { width: number; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-[#16161a] p-6 pb-3" style={{ width: width + 48 }}>
      <div style={{ width, height: (width * 9) / 16 }} className="overflow-hidden rounded-[3px]">{children}</div>
      <div className="mt-3 flex items-center justify-between text-[11.5px] text-white/50"><span>Présentation</span><span className="tabular-nums">1 / 12</span></div>
    </div>
  );
}

/** Au mur, à l'échelle d'une silhouette de 1,75 m ; une carte de visite se pose à côté d'un téléphone. */
function Wall({ ctl, w, h, children }: { ctl: StudioCtl; w: number; h: number; children: ReactNode }) {
  const s = sizeOf(ctl.artifact);
  if (s.height < 120) {
    const k = Math.min((w - 80) / (s.width + 110), (h - 80) / Math.max(s.height, 150));
    return (
      <div className="flex items-end gap-[6%]">
        <div className="shadow-[0_2px_6px_rgba(0,0,0,0.18)]" style={{ width: s.width * k, height: s.height * k }}>{children}</div>
        <div className="rounded-[18px] border-[3px] border-neutral-400/70 bg-neutral-800/80" style={{ width: 72 * k, height: 150 * k }} title="Téléphone, 15 cm" />
      </div>
    );
  }
  const wallMm = Math.max(2600, s.height + 1300);
  const k = (h * 0.84) / wallMm;
  const floor = h * 0.16;
  const posterBottom = Math.max(400, 1550 - s.height / 2);
  return (
    <div className="absolute inset-0" style={{ background: "#ebe6de" }}>
      <div className="absolute inset-x-0 bottom-0" style={{ height: floor, background: "#d6cfc3" }} />
      <div className="absolute left-1/2 shadow-[0_2px_8px_rgba(0,0,0,0.18)]" style={{ width: s.width * k, height: s.height * k, bottom: floor + posterBottom * k, transform: "translateX(-50%)" }}>{children}</div>
      <div className="absolute flex items-end gap-1.5" style={{ bottom: floor, left: `calc(50% - ${(s.width / 2) * k + 520 * k}px)` }}>
        <svg viewBox="0 0 40 175" style={{ height: 1750 * k }} className="text-neutral-500/70" aria-hidden>
          <circle cx="20" cy="11" r="10" fill="currentColor" /><rect x="8" y="24" width="24" height="70" rx="11" fill="currentColor" /><rect x="10" y="88" width="9" height="87" rx="4.5" fill="currentColor" /><rect x="21" y="88" width="9" height="87" rx="4.5" fill="currentColor" />
        </svg>
        <span className="mb-1 text-[11px] text-neutral-500">1,75 m</span>
      </div>
    </div>
  );
}

// ── Zones et aperçu ────────────────────────────────────────────────────────

export function ZonesSection({ ctl }: { ctl: StudioCtl }) {
  const p = ctl.artifact.preset;
  const hasZones = p === "story" || p === "banner" || p === "email" || p === "slide" || p === "social_square";
  return (
    <Section id="zones" title="Diffusion">
      <Toggle checked={ctl.view.situation} onChange={(v) => ctl.setView({ situation: v })} label="Voir en situation" hint="L'œuvre dans son contexte de diffusion" />
      {hasZones && <Toggle checked={ctl.view.safe} onChange={(v) => ctl.setView({ safe: v })} label="Zones recouvertes ou rognées" />}
      <Toggle checked={ctl.view.gray} onChange={(v) => ctl.setView({ gray: v })} label="Niveaux de gris" hint="La hiérarchie doit tenir sans la couleur" />
      <Toggle checked={ctl.view.far} onChange={(v) => ctl.setView({ far: v })} label="Vue au défilement" hint="Comme une vignette qui passe dans un fil" />
    </Section>
  );
}

// ── Les déclinaisons ───────────────────────────────────────────────────────

export function DeclineSection({ ctl }: { ctl: StudioCtl }) {
  const { data: catalog } = useCatalog();
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const { act, busy } = useCbAction();
  const groups = DECLINE_GROUPS.map((g) => ({ ...g, presets: g.presets.filter((k) => catalog?.presets[k] && k !== ctl.artifact.preset) })).filter((g) => g.presets.length);
  const launch = async () => {
    if (ctl.draft.dirty && !(await ctl.draft.save("Avant déclinaison"))) return;
    const r = await act("decline", () => cb("POST", `/artifacts/${ctl.artifact.id}/decline`, { presets: picked, instructions: note.trim() || undefined }), `${picked.length} déclinaison${picked.length > 1 ? "s" : ""} confiée${picked.length > 1 ? "s" : ""} à l'équipe`);
    if (r) { setPicked([]); setNote(""); }
  };
  return (
    <Section id="decline" title="Déclinaisons" defaultOpen={ctl.kind === "marketing"}>
      {groups.map((g) => (
        <div key={g.label}>
          <div className="mb-1 text-[11.5px] text-muted-foreground">{g.label}</div>
          <div className="flex flex-wrap gap-1.5">
            {g.presets.map((k) => {
              const p = catalog!.presets[k]!;
              const on = picked.includes(k);
              return (
                <button key={k} onClick={() => setPicked((x) => (on ? x.filter((y) => y !== k) : [...x, k]))} aria-pressed={on}
                  className={cn("rounded-full border px-2.5 py-1 text-[12px] transition-colors", on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-accent")}>
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {picked.length > 0 && <GrowText value={note} onChange={setNote} rows={2} placeholder="Une consigne pour toutes (facultatif)" />}
      <button disabled={!picked.length || !!busy} onClick={() => void launch()} className="inline-flex h-8 w-full items-center justify-center rounded-md bg-foreground text-[12.5px] font-medium text-background disabled:opacity-30">
        {picked.length ? `Décliner en ${picked.length} format${picked.length > 1 ? "s" : ""}` : "Choisissez des formats"}
      </button>
      <Hint>Chaque format devient une œuvre, recomposée par l'équipe avec la même identité.</Hint>
    </Section>
  );
}
