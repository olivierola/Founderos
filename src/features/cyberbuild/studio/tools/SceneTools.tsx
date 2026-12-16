import { useMemo } from "react";
import { ChatCircleDotsIcon, CopyIcon, TrashIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import type { ObjectSpec, SceneSpec } from "../../render/scene3d";
import type { Path } from "./doc";
import { addObj, DIMENSIONS, dimValue, duplicateObj, LIGHTS, lightsKey, objAt, PRIMITIVES, readSpec, removeObj, round, setDim, TYPE_LABEL, updateObj, writeSpec } from "./sceneSpec";
import { ColorField, Hint, NumberField, Row, Section, smallBtn, Toggle } from "./ui";
import type { StudioCtl } from "./useStudio";

// Les outils de la 3D : l'objet choisi (place, dimensions, matière), l'arbre
// de la scène, les formes à ajouter, la caméra, l'ambiance.

type V3 = [number, number, number];
const v3 = (v: unknown, d: number): V3 => (Array.isArray(v) ? [0, 1, 2].map((i) => (typeof v[i] === "number" ? v[i] : d)) : [d, d, d]) as V3;

function useSpec(ctl: StudioCtl) {
  const spec = useMemo(() => readSpec(ctl.draft.text), [ctl.draft.text]);
  const put = (next: SceneSpec, label: string, key?: string) => ctl.draft.set(writeSpec(next), label, key);
  return { spec, put };
}

export function SceneUnreadable({ ctl }: { ctl: StudioCtl }) {
  const { spec } = useSpec(ctl);
  if (spec) return null;
  return <div className="px-3.5 py-3"><Hint>La scène n'est pas un JSON lisible : corrigez-la dans l'onglet Code, ou annulez la dernière retouche (Ctrl Z).</Hint></div>;
}

export function ObjectSection({ ctl }: { ctl: StudioCtl }) {
  const { spec, put } = useSpec(ctl);
  const path = ctl.scenePath;
  const o = spec && path ? objAt(spec, path) : null;
  if (!spec || !path || !o) return null;
  const key = path.join(".");
  const upd = (fn: (x: ObjectSpec) => void, label: string, k: string) => put(updateObj(spec, path, fn), label, `${k}:${key}`);
  const pos = v3(o.position, 0), rot = v3(o.rotation, 0);
  const uniform = o.scale === undefined || typeof o.scale === "number";
  const sc = typeof o.scale === "number" ? o.scale : 1;
  const scv = v3(o.scale, 1);
  const name = o.name ?? TYPE_LABEL[o.type] ?? o.type;
  const m = o.material ?? {};
  const isGroup = o.type === "group";
  return (
    <Section id="object" title={`Objet · ${name}`} aside={<button onClick={() => ctl.setScenePath(null)} className="text-[11.5px] text-muted-foreground hover:text-foreground">Désélectionner</button>}>
      <Row label="Nom"><input value={o.name ?? ""} placeholder={TYPE_LABEL[o.type] ?? o.type} onChange={(e) => upd((x) => { x.name = e.target.value; }, "nom de l'objet", "name")} className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-[12.5px] outline-none focus:border-foreground/30" /></Row>
      <Vec label="Position" value={pos} step={0.05} onChange={(v) => upd((x) => { x.position = v; }, "position", "pos")} />
      <Vec label="Rotation °" value={rot} step={5} digits={0} onChange={(v) => upd((x) => { x.rotation = v; }, "rotation", "rot")} />
      {uniform
        ? <Row label="Échelle"><NumberField value={sc} step={0.05} min={0.01} onChange={(v) => upd((x) => { x.scale = v; }, "échelle", "scale")} /><button onClick={() => upd((x) => { x.scale = [sc, sc, sc]; }, "échelle par axe", "scale")} className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground">par axe</button></Row>
        : <Vec label="Échelle" value={scv} step={0.05} onChange={(v) => upd((x) => { x.scale = v; }, "échelle", "scale")} />}
      {(DIMENSIONS[o.type] ?? []).map((d) => (
        <Row key={d.key + (d.index ?? "")} label={d.label}><NumberField value={dimValue(o, d)} step={d.step} min={d.min} digits={3} onChange={(v) => upd((x) => setDim(x, d, v), d.label.toLowerCase(), `dim:${d.key}:${d.index ?? ""}`)} /></Row>
      ))}
      {!isGroup && (
        <>
          <div className="pt-1 text-[11.5px] text-muted-foreground">Matière</div>
          <Row label="Couleur"><ColorField value={m.color ?? "#cccccc"} brand={ctl.brand} onChange={(h) => h && upd((x) => { x.material = { ...x.material, color: h }; }, "couleur", "color")} /></Row>
          <Slider label="Métal" value={m.metalness ?? 0.1} onChange={(v) => upd((x) => { x.material = { ...x.material, metalness: v }; }, "aspect métal", "metal")} />
          <Slider label="Rugosité" value={m.roughness ?? 0.6} onChange={(v) => upd((x) => { x.material = { ...x.material, roughness: v }; }, "rugosité", "rough")} />
          <Slider label="Opacité" value={m.opacity ?? 1} onChange={(v) => upd((x) => { x.material = { ...x.material, opacity: v }; }, "opacité", "opacity")} />
          <Row label="Lueur"><ColorField value={m.emissive ?? null} brand={ctl.brand} allowNone onChange={(h) => upd((x) => { const mat = { ...x.material }; if (h) { mat.emissive = h; mat.emissiveIntensity = mat.emissiveIntensity ?? 0.6; } else { delete mat.emissive; delete mat.emissiveIntensity; } x.material = mat; }, "lueur", "emissive")} /></Row>
        </>
      )}
      <div className="flex flex-wrap gap-1.5 pt-1">
        <button onClick={() => ctl.onKey({ key: "d", ctrl: true, shift: false, alt: false })} className={smallBtn}><CopyIcon className="h-3.5 w-3.5" />Dupliquer</button>
        <button onClick={() => ctl.onKey({ key: "delete", ctrl: false, shift: false, alt: false })} className={cn(smallBtn, "hover:text-red-700")}><TrashIcon className="h-3.5 w-3.5" />Supprimer</button>
      </div>
      <button onClick={() => ctl.ask({ target: name, tag: o.type, text: "" })} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border text-[12.5px] hover:bg-accent">
        <ChatCircleDotsIcon className="h-4 w-4" />Demander à l'équipe pour cet objet
      </button>
    </Section>
  );
}

function Vec({ label, value, onChange, step, suffix, digits = 3 }: { label: string; value: V3; onChange: (v: V3) => void; step: number; suffix?: string; digits?: number }) {
  return (
    <Row label={label}>
      {(["x", "y", "z"] as const).map((axis, i) => (
        <NumberField key={axis} label={axis} value={value[i]!} step={step} digits={digits} suffix={suffix} onChange={(n) => { const v = [...value] as V3; v[i] = round(n); onChange(v); }} />
      ))}
    </Row>
  );
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <Row label={label}>
      <input type="range" min={0} max={100} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} className="h-1 flex-1 accent-foreground" />
      <span className="w-9 text-right text-[11.5px] tabular-nums text-muted-foreground">{Math.round(value * 100)} %</span>
    </Row>
  );
}

export function OutlinerSection({ ctl }: { ctl: StudioCtl }) {
  const { spec, put } = useSpec(ctl);
  if (!spec) return null;
  const sk = ctl.scenePath?.join(".");
  const rows: Array<{ o: ObjectSpec; path: Path; depth: number }> = [];
  const walk = (list: ObjectSpec[] | undefined, base: Path, depth: number) => (list ?? []).forEach((o, i) => { rows.push({ o, path: [...base, i], depth }); if (o.type === "group" && depth < 6) walk(o.children, [...base, i], depth + 1); });
  walk(spec.objects, [], 0);
  return (
    <Section id="outliner" title="Objets" aside={<span className="text-[11.5px] text-muted-foreground">{rows.length}</span>}>
      {!rows.length && <Hint>La scène est vide : ajoutez une forme ci-dessous.</Hint>}
      <div className="-mx-1.5">
        {rows.map(({ o, path, depth }) => {
          const k = path.join(".");
          return (
            <div key={k} className={cn("group flex h-8 items-center gap-1.5 rounded-md pr-1.5 hover:bg-accent/60", sk === k && "bg-accent")} style={{ paddingLeft: 8 + depth * 14 }}>
              <button onClick={() => ctl.setScenePath(sk === k ? null : path)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border border-black/10" style={{ background: o.type === "group" ? "transparent" : o.material?.color ?? "#ccc" }} />
                <span className="truncate text-[12.5px]">{o.name ?? TYPE_LABEL[o.type] ?? o.type}</span>
                <span className="shrink-0 text-[10.5px] text-muted-foreground">{TYPE_LABEL[o.type] ?? o.type}</span>
              </button>
              <button onClick={() => { const r = duplicateObj(spec, path); put(r.spec, "objet dupliqué"); ctl.setScenePath(r.path); }} aria-label="Dupliquer" className="hidden text-muted-foreground hover:text-foreground group-hover:block"><CopyIcon className="h-3.5 w-3.5" /></button>
              <button onClick={() => { put(removeObj(spec, path), "objet supprimé"); ctl.setScenePath(null); }} aria-label="Supprimer" className="hidden text-muted-foreground hover:text-red-700 group-hover:block"><TrashIcon className="h-3.5 w-3.5" /></button>
            </div>
          );
        })}
      </div>
      <Hint>Cliquez un objet dans la vue : un premier clic prend l'ensemble, le suivant descend d'un niveau.</Hint>
    </Section>
  );
}

export function AddSection({ ctl }: { ctl: StudioCtl }) {
  const { spec, put } = useSpec(ctl);
  if (!spec) return null;
  return (
    <Section id="add" title="Ajouter une forme" defaultOpen={false}>
      <div className="grid grid-cols-4 gap-1.5">
        {PRIMITIVES.map((p) => (
          <button key={p.type} onClick={() => { const r = addObj(spec, p.make()); put(r.spec, `${p.label.toLowerCase()} ajouté`); ctl.setScenePath(r.path); }} className={cn(smallBtn, "h-8 justify-center px-1")}>{p.label}</button>
        ))}
      </div>
    </Section>
  );
}

export function CameraSection({ ctl }: { ctl: StudioCtl }) {
  const { spec, put } = useSpec(ctl);
  if (!spec) return null;
  const keep = () => {
    const cam = ctl.scene.current?.camera();
    if (cam) put({ ...spec, camera: cam }, "point de vue gardé");
  };
  return (
    <Section id="camera" title="Caméra">
      <div className="grid grid-cols-4 gap-1.5">
        {([["front", "Face"], ["side", "Côté"], ["top", "Dessus"], ["three", "3/4"]] as const).map(([v, l]) => (
          <button key={v} onClick={() => ctl.scene.current?.setView(v)} className={cn(smallBtn, "h-8 justify-center")}>{l}</button>
        ))}
      </div>
      <Toggle checked={ctl.view.autoRotate} onChange={(v) => ctl.setView({ autoRotate: v })} label="Tourner autour" />
      <Row label="Focale"><NumberField value={spec.camera?.fov ?? 40} min={10} max={100} step={1} digits={0} suffix="°" onChange={(v) => put({ ...spec, camera: { ...spec.camera, fov: v } }, "focale", "fov")} /></Row>
      <div className="flex gap-1.5">
        <button onClick={keep} className={cn(smallBtn, "h-8 flex-1 justify-center")}>Garder ce point de vue</button>
        {spec.camera?.position && <button onClick={() => { const { camera, ...rest } = spec; void camera; put(rest, "cadrage automatique"); }} className={cn(smallBtn, "h-8 justify-center")}>Cadrage auto</button>}
      </div>
      <Hint>Le point de vue gardé sert aux vignettes, à la critique et aux exports.</Hint>
    </Section>
  );
}

export function AmbianceSection({ ctl }: { ctl: StudioCtl }) {
  const { spec, put } = useSpec(ctl);
  if (!spec) return null;
  const lk = lightsKey(spec);
  const ground = spec.ground !== false;
  return (
    <Section id="ambiance" title="Ambiance">
      <Row label="Fond"><ColorField value={spec.background ?? "#f2efe9"} brand={ctl.brand} onChange={(h) => h && put({ ...spec, background: h }, "fond", "bg")} /></Row>
      <Toggle checked={ground} onChange={(v) => put({ ...spec, ground: v ? { color: "#e7e1d8" } : false }, v ? "sol affiché" : "sol masqué")} label="Sol" />
      {ground && <Row label="Couleur du sol"><ColorField value={(spec.ground && spec.ground.color) || "#e7e1d8"} brand={ctl.brand} onChange={(h) => h && put({ ...spec, ground: { ...(spec.ground || {}), color: h } }, "couleur du sol", "ground")} /></Row>}
      <div className="pt-1 text-[11.5px] text-muted-foreground">Lumière</div>
      <div className="grid grid-cols-2 gap-1.5">
        {LIGHTS.map((l) => (
          <button key={l.key} onClick={() => put({ ...spec, lights: l.lights }, `lumière ${l.label.toLowerCase()}`)} className={cn(smallBtn, "h-8 justify-center", lk === l.key && "border-foreground bg-foreground text-background hover:bg-foreground/90")}>{l.label}</button>
        ))}
      </div>
      {!lk && spec.lights?.length ? <Hint>La scène a son propre éclairage ({spec.lights.length} lumière{spec.lights.length > 1 ? "s" : ""}).</Hint> : null}
    </Section>
  );
}
