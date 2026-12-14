import type { ActorRef } from "@chatbox/protocol";
import type { Env } from "../env";
import { all, first, IN_LIST, list, type MessageRow } from "./rows";

/**
 * SQL condition: the message aliased `m` is not from someone the viewer
 * blocked. Bind the viewer's user id once.
 */
export const SENDER_NOT_BLOCKED =
  "NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.blocked_kind = m.sender_kind AND b.blocked_id = m.sender_id)";

/** The people and agents a person has blocked. */
export async function blockedRefs(env: Env, userId: string): Promise<ActorRef[]> {
  const rows = await all<{ blocked_kind: ActorRef["kind"]; blocked_id: string }>(
    env.DB,
    "SELECT blocked_kind, blocked_id FROM blocks WHERE user_id = ? ORDER BY created_at DESC",
    userId,
  );
  return rows.map((r) => ({ kind: r.blocked_kind, id: r.blocked_id }));
}

/** Which of these people have blocked `actor`. */
export async function usersBlocking(env: Env, userIds: string[], actor: ActorRef): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await all<{ user_id: string }>(
    env.DB,
    `SELECT user_id FROM blocks WHERE blocked_kind = ? AND blocked_id = ? AND user_id IN ${IN_LIST}`,
    actor.kind,
    actor.id,
    list(userIds),
  );
  return new Set(rows.map((r) => r.user_id));
}

export async function isBlocking(env: Env, userId: string, actor: ActorRef): Promise<boolean> {
  return (await usersBlocking(env, [userId], actor)).has(userId);
}

/** Message rows hidden from this viewer because they blocked the sender. */
export async function filterBlockedSenders<T extends Pick<MessageRow, "sender_kind" | "sender_id">>(
  env: Env,
  viewerId: string,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const blocked = new Set((await blockedRefs(env, viewerId)).map((r) => `${r.kind}:${r.id}`));
  if (blocked.size === 0) return rows;
  return rows.filter((r) => !blocked.has(`${r.sender_kind}:${r.sender_id}`));
}

/** The newest message in a conversation from someone the viewer hasn't blocked. */
export async function latestVisibleMessage(env: Env, viewerId: string, conversationId: string) {
  return first<MessageRow>(
    env.DB,
    `SELECT * FROM messages m WHERE m.conversation_id = ? AND ${SENDER_NOT_BLOCKED} ORDER BY m.id DESC LIMIT 1`,
    conversationId,
    viewerId,
  );
}
