import type { ActorRef, Conversation, Media, Message, MessageEffect, RealtimeEvent } from "@chatbox/protocol";
import { api, ApiError } from "./api";
import { session } from "./session";
import { createStore } from "./store";
import { uploadFile, type LocalFile } from "./upload";

/** A message as the app holds it: server messages, plus ones still sending. */
export type ChatMessage = Message & {
  local?: { status: "sending" | "failed"; error?: string; files: LocalFile[] };
};

export type Thread = {
  /** Newest first, ready for an inverted list. */
  messages: ChatMessage[];
  nextBefore: string | null;
  loaded: boolean;
  loadingOlder: boolean;
};

type ChatState = {
  conversations: Record<string, Conversation>;
  /** Conversation ids, most recent activity first. */
  order: string[];
  loaded: boolean;
  threads: Record<string, Thread>;
  /** conversation id → "kind:id" → when the typing bubble expires (ms). */
  typing: Record<string, Record<string, number>>;
  /** Messages that arrived live with an effect, so it plays once. */
  freshEffects: Record<string, MessageEffect>;
  viewing: string | null;
};

export const chat = createStore<ChatState>({
  conversations: {},
  order: [],
  loaded: false,
  threads: {},
  typing: {},
  freshEffects: {},
  viewing: null,
});

const EMPTY_THREAD: Thread = { messages: [], nextBefore: null, loaded: false, loadingOlder: false };
const TYPING_TTL_MS = 8_000;

export const actorKey = (actor: ActorRef) => `${actor.kind}:${actor.id}`;
const myId = () => session.get().user?.id ?? "";
export const isMine = (m: Pick<Message, "sender">) => m.sender.kind === "user" && m.sender.id === myId();

function activity(c: Conversation): string {
  return c.last_message?.created_at ?? c.updated_at;
}

function ordered(conversations: Record<string, Conversation>): string[] {
  return Object.values(conversations)
    .sort((a, b) => (activity(a) < activity(b) ? 1 : activity(a) > activity(b) ? -1 : 0))
    .map((c) => c.id);
}

// --- Conversations -----------------------------------------------------------

export async function loadConversations(): Promise<void> {
  const { conversations } = await api.conversations.list();
  chat.set((s) => {
    const byId: Record<string, Conversation> = {};
    for (const c of conversations) byId[c.id] = c;
    return { ...s, conversations: byId, order: ordered(byId), loaded: true };
  });
}

export function upsertConversation(conversation: Conversation): void {
  chat.set((s) => {
    const conversations = { ...s.conversations, [conversation.id]: conversation };
    return { ...s, conversations, order: ordered(conversations) };
  });
}

export function removeConversation(id: string): void {
  chat.set((s) => {
    const { [id]: _gone, ...conversations } = s.conversations;
    const { [id]: _thread, ...threads } = s.threads;
    return { ...s, conversations, threads, order: s.order.filter((x) => x !== id) };
  });
}

export async function fetchConversation(id: string): Promise<Conversation> {
  const conversation = await api.conversations.get(id);
  upsertConversation(conversation);
  return conversation;
}

function patchConversation(id: string, patch: (c: Conversation) => Conversation): void {
  chat.set((s) => {
    const current = s.conversations[id];
    if (!current) return s;
    const conversations = { ...s.conversations, [id]: patch(current) };
    return { ...s, conversations, order: ordered(conversations) };
  });
}

// --- Threads -----------------------------------------------------------------

function setThread(id: string, update: (t: Thread) => Thread): void {
  chat.set((s) => ({ ...s, threads: { ...s.threads, [id]: update(s.threads[id] ?? EMPTY_THREAD) } }));
}

export async function loadThread(id: string): Promise<void> {
  const page = await api.conversations.messages(id, { limit: 50 });
  setThread(id, (t) => {
    // Keep anything still sending; the page replaces the rest.
    const pending = t.messages.filter((m) => m.local);
    return { ...t, messages: merge(page.messages, pending), nextBefore: page.next_before, loaded: true };
  });
}

export async function loadOlder(id: string): Promise<void> {
  const thread = chat.get().threads[id];
  if (!thread?.nextBefore || thread.loadingOlder) return;
  setThread(id, (t) => ({ ...t, loadingOlder: true }));
  try {
    const page = await api.conversations.messages(id, { before: thread.nextBefore, limit: 50 });
    setThread(id, (t) => ({
      ...t,
      messages: merge(t.messages, page.messages),
      nextBefore: page.next_before,
      loadingOlder: false,
    }));
  } catch {
    setThread(id, (t) => ({ ...t, loadingOlder: false }));
  }
}

/** After a reconnect: fetch whatever arrived while the socket was down. */
export async function catchUp(id: string): Promise<void> {
  const thread = chat.get().threads[id];
  const newest = thread?.messages.find((m) => !m.local);
  if (!thread?.loaded || !newest) return loadThread(id);
  const page = await api.conversations.messages(id, { after: newest.id, limit: 200 });
  for (const m of [...page.messages].reverse()) upsertMessage(m);
}

function newerFirst(a: ChatMessage, b: ChatMessage): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function merge(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of [...a, ...b]) byId.set(m.id, m);
  return [...byId.values()].sort(newerFirst);
}

/** Insert or replace a message. A server copy replaces the local one with the same client_id. */
export function upsertMessage(message: ChatMessage, opts: { live?: boolean } = {}): void {
  const cid = message.conversation_id;
  const state = chat.get();
  const thread = state.threads[cid];
  if (thread) {
    const messages = thread.messages.filter(
      (m) => m.id !== message.id && !(m.local && message.client_id && m.client_id === message.client_id && !message.local),
    );
    const existing = thread.messages.find((m) => m.id === message.id);
    // Ignore stale copies: an older version must not overwrite a newer edit.
    if (existing && !existing.local && !message.local && version(existing) > version(message)) return;
    messages.push(message);
    messages.sort(newerFirst);
    setThread(cid, (t) => ({ ...t, messages }));
  }

  const conversation = state.conversations[cid];
  if (!conversation) {
    if (!message.local) void fetchConversation(cid).catch(() => {});
    return;
  }
  const isNew = opts.live && !thread?.messages.some((m) => m.id === message.id);
  const last = conversation.last_message;
  const becomesLast = !message.local && (!last || last.id === message.id || last.created_at <= message.created_at);
  const fromOthers = !isMine(message);
  patchConversation(cid, (c) => ({
    ...c,
    last_message: becomesLast ? message : c.last_message,
    unread_count: !fromOthers
      ? message.local
        ? c.unread_count
        : 0
      : isNew && chat.get().viewing !== cid
        ? c.unread_count + 1
        : c.unread_count,
  }));

  if (isNew && message.effect) {
    chat.set((s) => ({ ...s, freshEffects: { ...s.freshEffects, [message.id]: message.effect! } }));
  }
  if (!message.local && fromOthers) setTyping(cid, message.sender, "stop");
}

function version(m: Message): string {
  return m.unsent_at ?? m.edited_at ?? (m.streaming ? "" : "~") + m.created_at;
}

export function consumeEffect(messageId: string): void {
  chat.set((s) => {
    if (!s.freshEffects[messageId]) return s;
    const { [messageId]: _done, ...rest } = s.freshEffects;
    return { ...s, freshEffects: rest };
  });
}

// --- Typing ------------------------------------------------------------------

let typingTimer: ReturnType<typeof setTimeout> | null = null;

export function setTyping(conversationId: string, actor: ActorRef, state: "start" | "stop"): void {
  const key = actorKey(actor);
  chat.set((s) => {
    const current = s.typing[conversationId] ?? {};
    if (state === "stop" && !(key in current)) return s;
    const next = { ...current };
    if (state === "start") next[key] = Date.now() + TYPING_TTL_MS;
    else delete next[key];
    return { ...s, typing: { ...s.typing, [conversationId]: next } };
  });
  if (state === "start") scheduleTypingSweep();
}

function scheduleTypingSweep() {
  if (typingTimer) return;
  typingTimer = setTimeout(() => {
    typingTimer = null;
    const now = Date.now();
    let pending = false;
    chat.set((s) => {
      let changed = false;
      const typing: ChatState["typing"] = {};
      for (const [cid, actors] of Object.entries(s.typing)) {
        const live = Object.fromEntries(Object.entries(actors).filter(([, until]) => until > now));
        if (Object.keys(live).length !== Object.keys(actors).length) changed = true;
        if (Object.keys(live).length) pending = true;
        typing[cid] = live;
      }
      return changed ? { ...s, typing } : s;
    });
    if (pending) scheduleTypingSweep();
  }, 1_000);
}

// --- Realtime ----------------------------------------------------------------

export function applyEvent(event: RealtimeEvent): void {
  switch (event.type) {
    case "message.created":
      return upsertMessage(event.message, { live: true });
    case "message.updated":
      return upsertMessage(event.message);
    case "typing":
      if (event.actor.kind === "user" && event.actor.id === myId()) return;
      return setTyping(event.conversation_id, event.actor, event.state);
    case "read":
      return patchConversation(event.conversation_id, (c) => ({
        ...c,
        unread_count: event.actor.kind === "user" && event.actor.id === myId() ? 0 : c.unread_count,
        participants: c.participants.map((p) =>
          p.kind === event.actor.kind && p.id === event.actor.id
            ? { ...p, last_read_message_id: event.message_id, last_read_at: event.read_at }
            : p,
        ),
      }));
    case "conversation.updated":
      return upsertConversation(event.conversation);
    case "conversation.removed":
      return removeConversation(event.conversation_id);
    default:
      return;
  }
}

// --- Actions -----------------------------------------------------------------

export function setViewing(id: string | null): void {
  chat.set((s) => ({ ...s, viewing: id }));
}

const readTimers: Record<string, ReturnType<typeof setTimeout>> = {};

/** Marks a conversation read, at most twice a second. */
export function markRead(id: string): void {
  const conversation = chat.get().conversations[id];
  if (conversation && conversation.unread_count > 0) patchConversation(id, (c) => ({ ...c, unread_count: 0 }));
  clearTimeout(readTimers[id]);
  readTimers[id] = setTimeout(() => {
    delete readTimers[id];
    void api.conversations.read(id).catch(() => {});
  }, 500);
}

export type Draft = {
  text?: string;
  files?: LocalFile[];
  replyToId?: string | null;
  effect?: MessageEffect | null;
};

function newClientId(): string {
  return `app_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function previewMedia(file: LocalFile, index: number): Media {
  return {
    id: `local_${index}`,
    kind: file.kind,
    content_type: file.mimeType,
    size: file.size ?? 0,
    filename: file.name,
    width: file.width ?? null,
    height: file.height ?? null,
    duration_ms: file.durationMs ?? null,
    waveform: file.waveform ?? null,
    voice_note: file.voiceNote ?? false,
    url: file.uri,
    created_at: new Date().toISOString(),
  };
}

/** Shows the message at once, uploads any files, then sends it. */
export async function send(conversationId: string, draft: Draft): Promise<void> {
  const clientId = newClientId();
  const files = draft.files ?? [];
  const local: ChatMessage = {
    id: `local_${clientId}`,
    conversation_id: conversationId,
    sender: { kind: "user", id: myId() },
    text: draft.text?.trim() || null,
    attachments: files.map(previewMedia),
    reply_to_id: draft.replyToId ?? null,
    effect: draft.effect ?? null,
    mentions: [],
    reactions: [],
    client_id: clientId,
    metadata: null,
    streaming: false,
    edited_at: null,
    unsent_at: null,
    created_at: new Date().toISOString(),
    local: { status: "sending", files },
  };
  if (draft.effect) chat.set((s) => ({ ...s, freshEffects: { ...s.freshEffects, [local.id]: draft.effect! } }));
  await deliver(local);
}

async function deliver(local: ChatMessage): Promise<void> {
  upsertMessage({ ...local, local: { ...local.local!, status: "sending", error: undefined } });
  try {
    const attachments: { media_id: string }[] = [];
    for (const file of local.local!.files) {
      const media = await uploadFile(file);
      attachments.push({ media_id: media.id });
    }
    const message = await api.conversations.send(local.conversation_id, {
      text: local.text ?? undefined,
      attachments: attachments.length ? attachments : undefined,
      reply_to_id: local.reply_to_id ?? undefined,
      effect: local.effect ?? undefined,
      client_id: local.client_id ?? undefined,
    });
    if (local.effect) {
      chat.set((s) => {
        const { [local.id]: _l, ...rest } = s.freshEffects;
        return { ...s, freshEffects: { ...rest, [message.id]: local.effect! } };
      });
    }
    upsertMessage(message);
  } catch (error) {
    upsertMessage({
      ...local,
      local: { ...local.local!, status: "failed", error: error instanceof Error ? error.message : String(error) },
    });
  }
}

export function retry(message: ChatMessage): Promise<void> {
  return deliver(message);
}

export function discard(message: ChatMessage): void {
  setThread(message.conversation_id, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== message.id) }));
}

export async function edit(message: ChatMessage, text: string): Promise<void> {
  upsertMessage({ ...message, text, edited_at: new Date().toISOString() });
  try {
    upsertMessage(await api.messages.edit(message.id, text));
  } catch (error) {
    upsertMessage(message);
    throw error;
  }
}

export async function unsend(message: ChatMessage): Promise<void> {
  upsertMessage(await api.messages.unsend(message.id));
}

/** Toggles a tapback or emoji reaction, like tapping it in the reaction bar. */
export async function toggleReaction(message: ChatMessage, type: string): Promise<void> {
  const me = myId();
  const mine = message.reactions.find(
    (r) => r.actor.kind === "user" && r.actor.id === me && (r.type === type || (r.type === "emoji" && r.emoji === type)),
  );
  try {
    upsertMessage(mine ? await api.messages.unreact(message.id, type) : await api.messages.react(message.id, type));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
}

export function useConversation(id: string): Conversation | undefined {
  return chat.use((s) => s.conversations[id]);
}

export function useThread(id: string): Thread {
  return chat.use((s) => s.threads[id] ?? EMPTY_THREAD);
}
