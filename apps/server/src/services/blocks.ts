import type { ActorRef } from "@chatbox/protocol";
import type { Env } from "../env";
import { all, first, IN_LIST, list, type MessageRow } from "./rows";

/**
 * SQL condition: the viewer can see the message aliased `m`. It isn't from
 * someone they block now, and it wasn't sent while they blocked its sender.
 * Bind the viewer's user id once.
 */
export const MESSAGE_VISIBLE = `NOT EXISTS (SELECT 1 FROM (SELECT ? AS viewer) v WHERE
     EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = v.viewer AND b.blocked_kind = m.sender_kind AND b.blocked_id = m.sender_id)
  OR EXISTS (SELECT 1 FROM message_hides h WHERE h.user_id = v.viewer AND h.message_id = m.id))`;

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

/** The message rows this viewer can see (see MESSAGE_VISIBLE). */
export async function filterVisible<T extends Pick<MessageRow, "id" | "sender_kind" | "sender_id">>(
  env: Env,
  viewerId: string,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const blocked = new Set((await blockedRefs(env, viewerId)).map((r) => `${r.kind}:${r.id}`));
  const hidden = new Set(
    (
      await all<{ message_id: string }>(
        env.DB,
        `SELECT message_id FROM message_hides WHERE user_id = ? AND message_id IN ${IN_LIST}`,
        viewerId,
        list(rows.map((r) => r.id)),
      )
    ).map((r) => r.message_id),
  );
  return rows.filter((r) => !blocked.has(`${r.sender_kind}:${r.sender_id}`) && !hidden.has(r.id));
}

/** People who don't see this message: they block its sender, or did when it was sent. */
export async function usersNotSeeing(
  env: Env,
  userIds: string[],
  row: Pick<MessageRow, "id" | "sender_kind" | "sender_id">,
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const blocking = await usersBlocking(env, userIds, { kind: row.sender_kind, id: row.sender_id });
  const hidden = await all<{ user_id: string }>(
    env.DB,
    `SELECT user_id FROM message_hides WHERE message_id = ? AND user_id IN ${IN_LIST}`,
    row.id,
    list(userIds),
  );
  for (const r of hidden) blocking.add(r.user_id);
  return blocking;
}

/** Keep a new message from people blocking its sender, for good. */
export async function hideFrom(env: Env, messageId: string, userIds: Iterable<string>): Promise<void> {
  const statements = [...userIds].map((userId) =>
    env.DB.prepare("INSERT OR IGNORE INTO message_hides (user_id, message_id) VALUES (?, ?)").bind(userId, messageId),
  );
  if (statements.length) await env.DB.batch(statements);
}

/** The newest message in a conversation from someone the viewer hasn't blocked. */
export async function latestVisibleMessage(env: Env, viewerId: string, conversationId: string) {
  return first<MessageRow>(
    env.DB,
    `SELECT * FROM messages m WHERE m.conversation_id = ? AND ${MESSAGE_VISIBLE} ORDER BY m.id DESC LIMIT 1`,
    conversationId,
    viewerId,
  );
}
