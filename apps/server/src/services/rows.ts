import type { ActorRef, ParticipantKind } from "@chatbox/protocol";

export type UserRow = {
  id: string;
  phone: string;
  name: string | null;
  avatar_media_id: string | null;
  registered_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentRow = {
  id: string;
  handle: string;
  name: string;
  description: string | null;
  avatar_media_id: string | null;
  owner_user_id: string;
  webhook_url: string | null;
  webhook_secret: string;
  public: number;
  group_trigger: "all" | "mentions" | "none";
  created_at: string;
  updated_at: string;
};

export type ConversationRow = {
  id: string;
  type: "direct" | "group";
  direct_key: string | null;
  name: string | null;
  photo_media_id: string | null;
  created_by_kind: ParticipantKind;
  created_by_id: string;
  max_agent_streak: number;
  agent_streak: number;
  last_message_id: string | null;
  created_at: string;
  updated_at: string;
};

export type ParticipantRow = {
  conversation_id: string;
  kind: ParticipantKind;
  participant_id: string;
  role: "admin" | "member";
  joined_at: string;
  left_at: string | null;
  last_read_message_id: string | null;
  last_read_at: string | null;
  pinned: number;
  muted_until: string | null;
  hidden_before: string | null;
  agent_trigger: "all" | "mentions" | "none" | null;
};

export type MessageRow = {
  id: string;
  conversation_id: string;
  sender_kind: ParticipantKind;
  sender_id: string;
  text: string | null;
  attachments: string;
  reply_to_id: string | null;
  effect: string | null;
  mentions: string;
  client_id: string | null;
  metadata: string | null;
  streaming: number;
  edited_at: string | null;
  edit_count: number;
  unsent_at: string | null;
  created_at: string;
};

export type ReactionRow = {
  message_id: string;
  actor_kind: ParticipantKind;
  actor_id: string;
  type: string;
  emoji: string;
  created_at: string;
};

export type MediaRow = {
  id: string;
  owner_kind: ParticipantKind;
  owner_id: string;
  r2_key: string;
  content_type: string;
  size: number;
  filename: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  waveform: string | null;
  voice_note: number;
  created_at: string;
};

export const refKey = (ref: ActorRef) => `${ref.kind}:${ref.id}`;

/** Bind a list as one parameter: `IN (SELECT value FROM json_each(?))`. D1 caps bound parameters at 100. */
export const IN_LIST = "(SELECT value FROM json_each(?))";
export const list = (values: Iterable<string>) => JSON.stringify([...new Set(values)]);

export async function all<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...params).all<T>()).results;
}

export async function first<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return db.prepare(sql).bind(...params).first<T>();
}

export async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<D1Result> {
  return db.prepare(sql).bind(...params).run();
}
