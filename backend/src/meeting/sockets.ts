// Les WebSockets des réunions, sur le serveur HTTP du backend :
//   /meeting/v1/room?m=<réunion>&token=<jwt>&rate=<Hz>   la salle d'essai (navigateur)
//   /meeting/v1/attendee/audio?m=<réunion>&t=<jeton>      l'audio d'un bot Attendee

import type { IncomingMessage, Server } from "node:http";
import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "../edge/_shared/supabase-admin.ts";
import { canAccessAgent, displayName, userFromToken } from "./access.ts";
import { checkMeetingToken, meetingManager } from "./manager.ts";

function refuse(socket: Duplex, status: number, message: string) {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(message)}\r\nConnection: close\r\n\r\n${message}`,
  );
}

let seq = 0;

export function attachMeetingSockets(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/meeting/v1/")) return;
    accept(wss, req, socket, head, url).catch((err) => {
      console.error("[meeting] socket :", err instanceof Error ? err.message : err);
      refuse(socket, 500, "internal_error");
    });
  });
}

async function accept(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer, url: URL) {
  const meetingId = url.searchParams.get("m") ?? "";
  const manager = meetingManager();
  if (!manager) return refuse(socket, 503, "meetings_not_started");

  if (url.pathname === "/meeting/v1/attendee/audio") {
    if (!checkMeetingToken(meetingId, url.searchParams.get("t") ?? "")) return refuse(socket, 401, "bad_token");
    const transport = manager.attendeeTransport(meetingId);
    if (!transport) return refuse(socket, 409, "no_session");
    wss.handleUpgrade(req, socket, head, (ws) => transport.attachAudio(ws));
    return;
  }

  if (url.pathname === "/meeting/v1/room") {
    const admin = createServiceClient() as unknown as SupabaseClient;
    const user = await userFromToken(admin, url.searchParams.get("token") ?? "");
    if (!user) return refuse(socket, 401, "Invalid session");
    const { data } = await admin.from("agent_meetings").select("agent_id").eq("id", meetingId).maybeSingle();
    const agentId = (data as { agent_id?: string } | null)?.agent_id;
    if (!agentId || !await canAccessAgent(admin, user.id, agentId)) return refuse(socket, 403, "forbidden");
    const transport = manager.roomTransport(meetingId);
    if (!transport) return refuse(socket, 409, "no_session");
    const name = await displayName(admin, user.id, user.email);
    const rate = Number(url.searchParams.get("rate")) || 16_000;
    wss.handleUpgrade(req, socket, head, (ws) => transport.attach(ws, { ref: `user:${user.id}:${++seq}`, name, rate }));
    return;
  }

  refuse(socket, 404, "not_found");
}
