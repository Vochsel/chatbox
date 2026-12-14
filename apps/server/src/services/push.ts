import { SENDER_NOT_BLOCKED } from "./blocks";
import type { Env } from "../env";
import { all, run } from "./rows";

export type PushNote = {
  title: string;
  subtitle?: string;
  body: string;
  data: Record<string, string>;
  badge?: number;
  /** Groups notifications per conversation (iOS thread). */
  threadId?: string;
};

/** Send through Expo's free push service, which relays to APNs and FCM. */
export async function sendPush(env: Env, userId: string, note: PushNote): Promise<void> {
  // Only devices still signed in: a token's session must be live.
  const tokens = await all<{ token: string }>(
    env.DB,
    `SELECT t.token FROM push_tokens t LEFT JOIN sessions s ON s.id = t.session_id
      WHERE t.user_id = ? AND (t.session_id IS NULL OR (s.revoked_at IS NULL AND s.expires_at > ?))`,
    userId,
    new Date().toISOString(),
  );
  if (tokens.length === 0) return;
  const messages = tokens.map(({ token }) => ({
    to: token,
    title: note.title,
    ...(note.subtitle ? { subtitle: note.subtitle } : {}),
    body: note.body,
    data: note.data,
    sound: "default",
    channelId: "messages",
    categoryId: "message",
    mutableContent: true,
    priority: "high",
    ...(note.badge !== undefined ? { badge: note.badge } : {}),
    ...(note.threadId ? { threadId: note.threadId } : {}),
  }));
  try {
    const response = await fetch(env.EXPO_PUSH_URL || "https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(messages),
    });
    if (!response.ok) {
      console.warn("push failed", response.status, await response.text());
      return;
    }
    const result = (await response.json()) as {
      data?: { status: string; details?: { error?: string } }[];
    };
    // Forget tokens for apps that were uninstalled.
    const dead = (result.data ?? [])
      .map((ticket, i) => (ticket.details?.error === "DeviceNotRegistered" ? tokens[i]?.token : undefined))
      .filter((t): t is string => !!t);
    for (const token of dead) await run(env.DB, "DELETE FROM push_tokens WHERE token = ?", token);
  } catch (error) {
    console.warn("push failed", error);
  }
}

export async function unreadTotal(env: Env, userId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    env.DB,
    `SELECT COUNT(*) AS n
       FROM messages m
       JOIN participants p ON p.conversation_id = m.conversation_id
      WHERE p.kind = 'user' AND p.participant_id = ? AND p.left_at IS NULL
        AND (p.last_read_message_id IS NULL OR m.id > p.last_read_message_id)
        AND NOT (m.sender_kind = 'user' AND m.sender_id = ?)
        AND m.unsent_at IS NULL
        AND (p.hidden_before IS NULL OR m.created_at > p.hidden_before)
        AND ${SENDER_NOT_BLOCKED}`,
    userId,
    userId,
    userId,
  );
  return rows[0]?.n ?? 0;
}
