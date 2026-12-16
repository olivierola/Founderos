import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { CircleNotchIcon, ImageIcon, WarningIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// Les images de la suite Cyber : collées, glissées ou choisies dans la saisie,
// envoyées au backend qui les fait décrire par un modèle de vision (le texte
// sert de contexte aux agents), puis montrées dans la discussion.

export interface SuiteAsset {
  id: string; name: string; mime: string; size: number; width: number | null; height: number | null; kind: string;
  status: "analyzing" | "ready" | "failed"; description: string | null; palette: string[]; url: string; created_at: string;
  prompt?: string | null;
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];
const MAX_BYTES = 10 * 1024 * 1024;

export const fileToDataUrl = (file: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error ?? new Error("lecture impossible"));
  r.readAsDataURL(file);
});

/** L'adresse complète d'une image servie par le backend (lien signé, sans session). */
export const assetSrc = (base: string, a: Pick<SuiteAsset, "url"> | null | undefined) => (a?.url ? (a.url.startsWith("http") ? a.url : `${base}${a.url}`) : "");

export interface Pending { key: string; name: string; preview: string; status: "uploading" | "ready" | "failed"; asset?: SuiteAsset; error?: string }

/** Les images jointes à une saisie : ajout (collage, dépôt, choix), envoi, retrait. */
export function useAttachments(upload: (input: { name: string; data: string }) => Promise<SuiteAsset>, max = 8) {
  const [items, setItems] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const up = useRef(upload);
  up.current = upload;
  const count = useRef(0);
  count.current = items.length;

  useEffect(() => () => { for (const i of items) if (i.preview.startsWith("blob:")) URL.revokeObjectURL(i.preview); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = useCallback((files: File[]) => {
    const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
    if (files.length && !images.length) { toast.error("Seules les images sont acceptées (PNG, JPEG, WebP, GIF, SVG)."); return; }
    const room = Math.max(0, max - count.current);
    if (images.length > room) toast.error(`${max} images au plus par message.`);
    for (const file of images.slice(0, room)) {
      if (file.size > MAX_BYTES) { toast.error(`« ${file.name} » dépasse 10 Mo.`); continue; }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const name = file.name && file.name !== "image.png" ? file.name : `capture-${new Date().toLocaleTimeString("fr-FR").replace(/:/g, "")}.png`;
      setItems((s) => [...s, { key, name, preview: URL.createObjectURL(file), status: "uploading" }]);
      void fileToDataUrl(file)
        .then((data) => up.current({ name, data }))
        .then((asset) => setItems((s) => s.map((i) => (i.key === key ? { ...i, status: "ready", asset } : i))))
        .catch((e) => setItems((s) => s.map((i) => (i.key === key ? { ...i, status: "failed", error: e instanceof Error ? e.message : String(e) } : i))));
    }
  }, [max]);

  const remove = useCallback((key: string) => setItems((s) => s.filter((i) => i.key !== key)), []);
  const clear = useCallback(() => setItems([]), []);

  return {
    items,
    ids: items.filter((i) => i.status === "ready" && i.asset).map((i) => i.asset!.id),
    assets: items.filter((i) => i.asset).map((i) => i.asset!),
    busy: items.some((i) => i.status === "uploading"),
    dragging,
    add, remove, clear,
    pick: () => picker.current?.click(),
    onPaste: (e: ClipboardEvent) => {
      const files = [...e.clipboardData.items].filter((it) => it.kind === "file").map((it) => it.getAsFile()).filter((f): f is File => !!f);
      if (!files.length) return;
      e.preventDefault();
      add(files);
    },
    dropProps: {
      onDragOver: (e: DragEvent) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); setDragging(true); } },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); },
      onDrop: (e: DragEvent) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDragging(false); add([...e.dataTransfer.files]); },
    },
    input: (
      <input ref={picker} type="file" accept={IMAGE_TYPES.join(",")} multiple hidden
        onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
    ),
  };
}

/** Les vignettes d'une saisie, avant l'envoi. */
export function AttachmentStrip({ items, onRemove, className }: { items: Pending[]; onRemove: (key: string) => void; className?: string }) {
  if (!items.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {items.map((i) => (
        <div key={i.key} className="group/a relative h-14 w-14 overflow-hidden rounded-lg border border-border bg-muted" title={i.error ?? i.name}>
          <img src={i.preview} alt={i.name} className={cn("h-full w-full object-cover", i.status !== "ready" && "opacity-50")} />
          {i.status === "uploading" && <CircleNotchIcon className="absolute inset-0 m-auto h-4 w-4 animate-spin text-foreground" />}
          {i.status === "failed" && <WarningIcon className="absolute inset-0 m-auto h-4 w-4 text-red-600" />}
          <button onClick={() => onRemove(i.key)} aria-label={`Retirer ${i.name}`}
            className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-background/90 text-foreground opacity-0 transition-opacity group-hover/a:opacity-100 focus:opacity-100">
            <XIcon className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function AttachButton({ onClick, disabled, label = "Joindre une image" }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className="grid h-8 w-8 place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40">
      <ImageIcon className="h-4 w-4" />
    </button>
  );
}

/** Le voile d'un dépôt de fichiers au-dessus d'une zone. */
export function DropVeil({ show, children = "Déposez vos images" }: { show: boolean; children?: ReactNode }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[inherit] border-2 border-dashed border-foreground/30 bg-background/85 text-[13px] text-muted-foreground">
      {children}
    </div>
  );
}

/** Des images dans un message ; un clic ouvre l'image et ce que la vision en a compris. */
export function ImageGrid({ assets, base, className, align = "start" }: { assets: SuiteAsset[]; base: string; className?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState<SuiteAsset | null>(null);
  if (!assets.length) return null;
  const single = assets.length === 1;
  return (
    <>
      <div className={cn("flex flex-wrap gap-1.5", align === "end" && "justify-end", className)}>
        {assets.map((a) => (
          <button key={a.id} onClick={() => setOpen(a)} title={a.name}
            className={cn("overflow-hidden rounded-xl border border-border bg-muted transition-opacity hover:opacity-90", single ? "max-h-56 max-w-[260px]" : "h-20 w-20")}>
            <img src={assetSrc(base, a)} alt={a.name} loading="lazy" className={cn(single ? "max-h-56 w-auto object-contain" : "h-full w-full object-cover")} />
          </button>
        ))}
      </div>
      <ImageDialog asset={open} base={base} onClose={() => setOpen(null)} />
    </>
  );
}

export function ImageDialog({ asset, base, onClose, actions }: { asset: SuiteAsset | null; base: string; onClose: () => void; actions?: ReactNode }) {
  return (
    <Dialog open={!!asset} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl gap-0 overflow-hidden p-0">
        {asset && (
          <div className="grid max-h-[85vh] md:grid-cols-[1fr_320px]">
            <div className="grid min-h-[280px] place-items-center bg-muted/60 p-4">
              <img src={assetSrc(base, asset)} alt={asset.name} className="max-h-[78vh] max-w-full object-contain" />
            </div>
            <div className="min-h-0 space-y-3 overflow-y-auto border-l border-border p-5 scrollbar-hide">
              <DialogTitle className="text-[14px] font-medium">{asset.name}</DialogTitle>
              <div className="text-[12px] text-muted-foreground">
                {asset.width && asset.height ? `${asset.width} × ${asset.height} px · ` : ""}{Math.max(1, Math.round(asset.size / 1024))} Ko
              </div>
              {asset.palette?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {asset.palette.map((c) => (
                    <button key={c} onClick={() => { void navigator.clipboard.writeText(c); toast.success(`${c} copié`); }} title={c}
                      className="h-6 w-6 rounded-md border border-border" style={{ background: c }} />
                  ))}
                </div>
              )}
              {asset.prompt && <p className="text-[12.5px] text-muted-foreground">« {asset.prompt} »</p>}
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ce que les agents en savent</div>
                {asset.status === "analyzing"
                  ? <p className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground"><CircleNotchIcon className="h-3.5 w-3.5 animate-spin" />Analyse en cours</p>
                  : <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{asset.description || "Pas de description."}</p>}
              </div>
              {actions}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── La dictée (Web Speech API, Chrome et Edge) ─────────────────────────────

interface Recognition { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null }
type RecognitionCtor = new () => Recognition;

export function useDictation(onText: (t: string) => void) {
  const Ctor = typeof window === "undefined" ? undefined : ((window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition);
  const rec = useRef<Recognition | null>(null);
  const [on, setOn] = useState(false);
  const cb = useRef(onText);
  cb.current = onText;
  useEffect(() => () => rec.current?.stop(), []);
  return {
    supported: !!Ctor,
    on,
    toggle: () => {
      if (on) { rec.current?.stop(); return; }
      if (!Ctor) return;
      const r = new Ctor();
      r.lang = "fr-FR"; r.continuous = true; r.interimResults = false;
      r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) cb.current(e.results[i]![0].transcript.trim()); };
      r.onend = () => setOn(false);
      r.onerror = () => setOn(false);
      rec.current = r;
      r.start();
      setOn(true);
    },
  };
}
