// Le routeur des environnements : un seul port (CYBERLOGIE_PROXY_PORT, 8790)
// sert toutes les applications par leur nom d'hôte.
//   http://preview--mon-app.localhost:8790     l'aperçu (serveur de dev)
//   http://staging--mon-app.localhost:8790     un environnement déployé
//   http://task-1a2b3c4d--mon-app.localhost:8790  l'aperçu d'une tâche d'agent
//   https://app.client.com                     un domaine vérifié (alias)
// *.localhost résout vers 127.0.0.1 dans les navigateurs, sans DNS à poser.
// HTTP et WebSocket (rechargement à chaud de Next) passent.
import http from "node:http";
import net from "node:net";
import { cfg } from "./config.ts";

const routes = new Map<string, number>();
const aliases = new Map<string, string>();

const norm = (host: string) => host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

export function setRoute(host: string, port: number | null) {
  if (port) routes.set(norm(host), port);
  else routes.delete(norm(host));
}

export function setAlias(host: string, target: string | null) {
  if (target) aliases.set(norm(host), norm(target));
  else aliases.delete(norm(host));
}

export function resolvePort(hostHeader: string | undefined): number | null {
  if (!hostHeader) return null;
  const h = norm(hostHeader);
  return routes.get(h) ?? routes.get(aliases.get(h) ?? "") ?? null;
}

// ── Le trafic, par nom d'hôte servi (minute par minute, 24 h) ───────────────

export interface TrafficBucket { t: number; n: number; s2: number; s3: number; s4: number; s5: number; ms: number; max: number }
const MINUTE = 60_000;
const KEEP = 24 * 60;
const traffic = new Map<string, TrafficBucket[]>();

function recordRequest(hostHeader: string | undefined, status: number, ms: number) {
  if (!hostHeader) return;
  const h = norm(hostHeader);
  const key = routes.has(h) ? h : aliases.get(h) ?? h;
  const t = Math.floor(Date.now() / MINUTE) * MINUTE;
  let list = traffic.get(key);
  if (!list) { list = []; traffic.set(key, list); }
  let b = list[list.length - 1];
  if (!b || b.t !== t) { b = { t, n: 0, s2: 0, s3: 0, s4: 0, s5: 0, ms: 0, max: 0 }; list.push(b); if (list.length > KEEP) list.splice(0, list.length - KEEP); }
  b.n++;
  if (status >= 500) b.s5++; else if (status >= 400) b.s4++; else if (status >= 300) b.s3++; else b.s2++;
  b.ms += ms;
  b.max = Math.max(b.max, ms);
}

/** Le trafic d'un hôte (et de ses alias), minute par minute, sur `minutes`. */
export function trafficOf(host: string, minutes = KEEP): TrafficBucket[] {
  const since = Date.now() - minutes * MINUTE;
  const out = new Map<number, TrafficBucket>();
  const keys = [norm(host), ...[...aliases.entries()].filter(([, target]) => target === norm(host)).map(([a]) => a)];
  for (const k of keys) {
    for (const b of traffic.get(k) ?? []) {
      if (b.t < since) continue;
      const m = out.get(b.t) ?? { t: b.t, n: 0, s2: 0, s3: 0, s4: 0, s5: 0, ms: 0, max: 0 };
      m.n += b.n; m.s2 += b.s2; m.s3 += b.s3; m.s4 += b.s4; m.s5 += b.s5; m.ms += b.ms; m.max = Math.max(m.max, b.max);
      out.set(b.t, m);
    }
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

export function listRoutes() {
  return { routes: Object.fromEntries(routes), aliases: Object.fromEntries(aliases) };
}

/** Rien à cette adresse (404), ou un environnement connu qui ne répond pas (502). */
function notFound(res: http.ServerResponse, host: string, status = 404) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta charset="utf-8"><title>Cyberlogie</title><body style="font-family:system-ui;padding:40px;color:#333"><h1 style="font-size:18px">Rien ne tourne ici</h1><p>${host.replace(/[<>&"]/g, "")} : l'environnement est arrêté ou n'existe pas. Démarrez-le depuis Cyberlogie.</p></body>`);
}

let server: http.Server | null = null;

export function startProxy(): Promise<number | null> {
  const port = cfg.proxyPort();
  if (!port || server) return Promise.resolve(server ? port : null);
  server = http.createServer((req, res) => {
    const target = resolvePort(req.headers.host);
    const started = Date.now();
    res.on("finish", () => recordRequest(req.headers.host, res.statusCode, Date.now() - started));
    if (!target) return notFound(res, String(req.headers.host ?? ""));
    const up = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-host": req.headers.host, "x-forwarded-proto": "http" } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) notFound(res, String(req.headers.host ?? ""), 502); else res.end(); });
    req.pipe(up);
  });
  server.on("upgrade", (req, socket, head) => {
    const target = resolvePort(req.headers.host);
    if (!target) return socket.destroy();
    const up = net.connect(target, "127.0.0.1", () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return new Promise((resolve) => {
    server!.once("error", (e) => { console.error(`[cyberlogie] routeur : port ${port} indisponible (${e.message})`); server = null; resolve(null); });
    server!.listen(port, () => resolve(port));
  });
}

export async function stopProxy() {
  const s = server;
  server = null;
  if (s) await new Promise<void>((r) => s.close(() => r()));
}
