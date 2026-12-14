import { RealtimeClientMessage, type RealtimeEvent } from "@chatbox/protocol";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { membership } from "../services/conversations";
import { fanoutTyping, type Presence } from "../services/fanout";

type SocketState = {
  userId: string;
  /** The sign-in session the socket was opened with, so signing out can close it. */
  sessionId: string | null;
  active: boolean;
  viewing: string | null;
  /** Last time the client told us anything (ms). */
  seen: number;
};

/** A socket that hasn't pinged in this long may be a suspended app: don't trust its presence. */
const STALE_MS = 70_000;

/**
 * One per person. Holds their app's WebSockets (phone, tablet…) using the
 * hibernation API, so idle connections cost nothing.
 */
export class UserHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
  }

  override async fetch(request: Request): Promise<Response> {
    const userId = request.headers.get("x-chatbox-user");
    const sessionId = request.headers.get("x-chatbox-session");
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket" || !userId) {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, sessionId, active: true, viewing: null, seen: Date.now() } satisfies SocketState);
    server.send(JSON.stringify({ type: "ready", user_id: userId } satisfies RealtimeEvent));
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const state = ws.deserializeAttachment() as SocketState;
    let parsed: RealtimeClientMessage;
    try {
      parsed = RealtimeClientMessage.parse(JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)));
    } catch {
      return;
    }
    state.seen = Date.now();
    if (parsed.type === "ping") {
      ws.send(JSON.stringify({ type: "pong" } satisfies RealtimeEvent));
    } else if (parsed.type === "presence") {
      state.active = parsed.state === "active";
      state.viewing = state.active ? parsed.conversation_id : null;
    } else if (parsed.type === "typing") {
      const actor = { kind: "user" as const, id: state.userId };
      if (await membership(this.env, parsed.conversation_id, actor)) {
        this.ctx.waitUntil(fanoutTyping(this.env, parsed.conversation_id, actor, parsed.state));
      }
    }
    ws.serializeAttachment(state);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  /** Close the sockets of a session that ended (all of them for null), e.g. on sign-out. */
  async closeSessions(sessionId: string | null): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      const state = ws.deserializeAttachment() as SocketState | null;
      if (sessionId !== null && state?.sessionId !== sessionId) continue;
      try {
        ws.close(4001, "Signed out");
      } catch {
        // Already closed.
      }
    }
  }

  /** Send an event to every connected device. Reports whether one is looking at the app. */
  async publish(event: RealtimeEvent): Promise<Presence> {
    const sockets = this.ctx.getWebSockets();
    const payload = JSON.stringify(event);
    let active = false;
    let viewing: string | null = null;
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        continue;
      }
      const state = ws.deserializeAttachment() as SocketState | null;
      if (!state) continue;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      const fresh = Date.now() - Math.max(state.seen, lastPing) < STALE_MS;
      if (state.active && fresh) {
        active = true;
        viewing = state.viewing ?? viewing;
      }
    }
    return { sockets: sockets.length, active, viewing };
  }
}
