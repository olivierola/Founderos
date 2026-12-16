"use client";
// NOYAU VERROUILLÉ. Le lien entre l'aperçu et le Studio de Cyberlogie (mode
// développement uniquement, monté par src/app/layout.tsx) :
//   - la page courante est annoncée au Studio (barre d'adresse) ;
//   - en mode « Sélectionner », l'élément survolé est encadré et l'élément
//     cliqué est décrit au Studio (balise, texte, sélecteur, page), qui le cite
//     dans la demande faite aux agents.
// N'écoute que la fenêtre parente ; ne fait rien hors d'une iframe.
import { useEffect } from "react";

type Msg = { source?: string; type?: string; on?: boolean };

function selectorOf(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== document.body && parts.length < 6) {
    let part = cur.tagName.toLowerCase();
    if (cur.id) { parts.unshift(`${part}#${cur.id}`); break; }
    const testId = cur.getAttribute("data-testid");
    if (testId) { parts.unshift(`${part}[data-testid="${testId}"]`); break; }
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(" > ");
}

export function CyberInspector() {
  useEffect(() => {
    if (window.parent === window) return;
    const post = (data: Record<string, unknown>) => window.parent.postMessage({ source: "cyber-app", ...data }, "*");
    let on = false;
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #6d5bd0;border-radius:4px;background:rgba(109,91,208,.08);display:none;transition:all 60ms";
    const tag = document.createElement("div");
    tag.style.cssText = "position:absolute;left:-2px;top:-22px;font:500 11px/18px Inter,system-ui,sans-serif;color:#fff;background:#6d5bd0;padding:0 6px;border-radius:4px;white-space:nowrap";
    box.appendChild(tag);
    document.documentElement.appendChild(box);

    const announce = () => post({ type: "route", path: location.pathname + location.search, title: document.title });
    const move = (e: MouseEvent) => {
      if (!on) return;
      const el = e.target as Element | null;
      if (!el || el === box) return;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: "block", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      tag.textContent = el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "");
    };
    const click = (e: MouseEvent) => {
      if (!on) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.target as HTMLElement;
      post({
        type: "selected",
        path: location.pathname,
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 160),
        selector: selectorOf(el),
        classes: Array.from(el.classList).slice(0, 6).join(" "),
      });
      setOn(false);
    };
    const key = (e: KeyboardEvent) => { if (on && e.key === "Escape") { setOn(false); post({ type: "inspect-off" }); } };
    function setOn(v: boolean) {
      on = v;
      document.documentElement.style.cursor = v ? "crosshair" : "";
      if (!v) box.style.display = "none";
    }
    const onMessage = (e: MessageEvent<Msg>) => {
      if (e.source !== window.parent || e.data?.source !== "cyberlogie") return;
      if (e.data.type === "ping") { post({ type: "pong", version: "1.2.0" }); announce(); }
      if (e.data.type === "inspect") setOn(!!e.data.on);
    };

    // Les navigations côté client (Next) : pushState et replaceState.
    const wrap = (fn: History["pushState"]) => function (this: History, ...args: Parameters<History["pushState"]>) { fn.apply(this, args); setTimeout(announce, 0); };
    const push = history.pushState, replace = history.replaceState;
    history.pushState = wrap(push);
    history.replaceState = wrap(replace);
    window.addEventListener("popstate", announce);
    window.addEventListener("message", onMessage);
    document.addEventListener("mousemove", move, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    post({ type: "pong", version: "1.2.0" });
    announce();
    return () => {
      history.pushState = push;
      history.replaceState = replace;
      window.removeEventListener("popstate", announce);
      window.removeEventListener("message", onMessage);
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
      box.remove();
    };
  }, []);
  return null;
}
