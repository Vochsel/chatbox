import { RealtimeEvent, type RealtimeClientMessage } from "@chatbox/protocol";
import { AppState, type AppStateStatus } from "react-native";
import { accessToken } from "./api";
import { applyEvent, chat, loadConversations, resyncThreads } from "./chat";
import { WS_URL } from "./config";
import { session } from "./session";
import { createStore } from "./store";

/**
 * One WebSocket per signed-in app. It reconnects with backoff, tells the
 * server which conversation is on screen (so those messages don't also buzz
 * the phone) and resyncs anything missed while it was down.
 */
export const connection = createStore<{ state: "idle" | "connecting" | "open" | "offline" }>({ state: "idle" });

const BACKOFF_MS = [500, 1_000, 2_000, 5_000, 10_000, 30_000];
const PING_MS = 25_000;

let socket: WebSocket | null = null;
let attempts = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let appState: AppStateStatus = (AppState.currentState ?? "active") as AppStateStatus;
let running = false;
let connecting = false;
let hasConnectedBefore = false;

function sendRaw(message: RealtimeClientMessage): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function sendPresence() {
  sendRaw({
    type: "presence",
    state: appState === "active" ? "active" : "background",
    conversation_id: appState === "active" ? chat.get().viewing : null,
  });
}

async function connect() {
  if (!running || socket || connecting || appState !== "active") return;
  connecting = true;
  connection.set({ state: "connecting" });
  let token: string | null;
  try {
    token = await accessToken();
  } finally {
    connecting = false;
  }
  if (!running || socket) return;
  if (!token) {
    connection.set({ state: "offline" });
    return scheduleReconnect();
  }
  const ws = new WebSocket(`${WS_URL}/v1/ws?access_token=${encodeURIComponent(token)}`);
  socket = ws;

  ws.onopen = () => {
    attempts = 0;
    connection.set({ state: "open" });
    sendPresence();
    pingTimer = setInterval(() => sendRaw({ type: "ping" }), PING_MS);
    if (hasConnectedBefore) void resync();
    hasConnectedBefore = true;
  };
  ws.onmessage = (message) => {
    try {
      const parsed = RealtimeEvent.safeParse(JSON.parse(String(message.data)));
      if (parsed.success) applyEvent(parsed.data);
    } catch {}
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    if (!running) return connection.set({ state: "idle" });
    connection.set({ state: "offline" });
    scheduleReconnect();
  };
  ws.onerror = () => ws.close();
}

function scheduleReconnect() {
  if (retryTimer || !running || appState !== "active") return;
  const delay = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)]!;
  attempts += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connect();
  }, delay);
}

async function resync() {
  try {
    await loadConversations();
    await resyncThreads();
  } catch {}
}

function disconnect() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const ws = socket;
  socket = null;
  ws?.close();
}

/** Starts the connection; returns a function that stops it. */
export function startRealtime(): () => void {
  running = true;
  hasConnectedBefore = false;
  void connect();

  const appSub = AppState.addEventListener("change", (next) => {
    const wasActive = appState === "active";
    appState = next;
    if (next === "active") {
      if (socket) sendPresence();
      else {
        attempts = 0;
        void connect();
      }
      if (!wasActive) void resync();
    } else {
      sendPresence();
    }
  });
  let viewing = chat.get().viewing;
  const unsubscribeChat = chat.subscribe(() => {
    if (chat.get().viewing !== viewing) {
      viewing = chat.get().viewing;
      sendPresence();
    }
  });
  const unsubscribeSession = session.subscribe(() => {
    if (session.get().status !== "signedIn") stop();
  });
  function stop() {
    running = false;
    appSub.remove();
    unsubscribeChat();
    unsubscribeSession();
    disconnect();
  }
  return stop;
}

let typingSentAt: Record<string, number> = {};

/** Typing start is throttled to every 3 seconds; the server expires it after a few more. */
export function sendTyping(conversationId: string, state: "start" | "stop"): void {
  const now = Date.now();
  if (state === "start") {
    if (now - (typingSentAt[conversationId] ?? 0) < 3_000) return;
    typingSentAt[conversationId] = now;
  } else {
    if (!typingSentAt[conversationId]) return;
    delete typingSentAt[conversationId];
  }
  sendRaw({ type: "typing", conversation_id: conversationId, state });
}

export function resetTyping() {
  typingSentAt = {};
}
