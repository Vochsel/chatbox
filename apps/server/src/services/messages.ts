import { SENDER_NOT_BLOCKED } from "./blocks";
import {
  extractHandles,
  parseReaction,
  type ActorRef,
  type AttachmentInput,
  type Message,
  type Reaction,
  type SendMessageInput,
} from "@chatbox/protocol";
import type { Principal } from "../env";
import { badRequest, forbidden, HttpError, notFound } from "../lib/http";
import { newId, now } from "../lib/ids";
import { accessConversation } from "./conversations";
import { fanoutMessageUpdate, fanoutNewMessage, fanoutRead, fanoutReaction } from "./fanout";
import { mediaToAttach, storeMediaFromUrl, type Ctx } from "./media";
import { all, first, run, type AgentRow, type ConversationRow, type MessageRow } from "./rows";
import { Loader } from "./serialize";

const EDIT_WINDOW_MS = 15 * 60_000;
const UNSEND_WINDOW_MS = 2 * 60_000;
const MAX_EDITS = 5;

async function resolveAttachments(ctx: Ctx, principal: Principal, inputs: AttachmentInput[]): Promise<string[]> {
  const ids: string[] = [];
  for (const input of inputs) {
    if ("media_id" in input) ids.push((await mediaToAttach(ctx.env, input.media_id, principal)).id);
    else {
      const row = await storeMediaFromUrl(ctx.env, principal, input.url, {
        filename: input.filename,
        voiceNote: input.voice_note,
      });
      ids.push(row.id);
    }
  }
  return ids;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** One emoji, skin tones, flags and joined sequences included: not text or punctuation. */
function isSingleEmoji(value: string | null | undefined): boolean {
  if (!value) return false;
  if ([...graphemes.segment(value)].length !== 1) return false;
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(value);
}

/** @handles in the text that name agents in this conversation. */
async function resolveMentions(ctx: Ctx, conversationId: string, text: string | undefined): Promise<ActorRef[]> {
  const handles = extractHandles(text);
  if (handles.length === 0) return [];
  const agents = await all<Pick<AgentRow, "id" | "handle">>(
    ctx.env.DB,
    `SELECT a.id, a.handle FROM agents a
       JOIN participants p ON p.kind = 'agent' AND p.participant_id = a.id
      WHERE p.conversation_id = ? AND p.left_at IS NULL`,
    conversationId,
  );
  return agents.filter((a) => handles.includes(a.handle.toLowerCase())).map((a) => ({ kind: "agent", id: a.id }));
}

export async function sendMessage(
  ctx: Ctx,
  principal: Principal,
  conversationId: string,
  input: SendMessageInput,
): Promise<Message> {
  const env = ctx.env;
  const { conversation } = await accessConversation(env, principal, conversationId);
  const loader = new Loader(ctx, principal);

  if (input.client_id) {
    const existing = await first<MessageRow>(
      env.DB,
      "SELECT * FROM messages WHERE sender_kind = ? AND sender_id = ? AND client_id = ?",
      principal.kind,
      principal.id,
      input.client_id,
    );
    if (existing) return loader.message(existing);
  }
  if (input.streaming && principal.kind !== "agent") throw badRequest("Only agents stream messages.");
  if (input.reply_to_id) {
    const target = await first<MessageRow>(env.DB, "SELECT conversation_id FROM messages WHERE id = ?", input.reply_to_id);
    if (!target || target.conversation_id !== conversationId) throw badRequest("reply_to_id isn't in this conversation.");
  }

  const attachments = await resolveAttachments(ctx, principal, input.attachments ?? []);
  const mentions = await resolveMentions(ctx, conversationId, input.text);
  const at = now();
  const row: MessageRow = {
    id: newId("message"),
    conversation_id: conversationId,
    sender_kind: principal.kind,
    sender_id: principal.id,
    text: input.text ?? null,
    attachments: JSON.stringify(attachments),
    reply_to_id: input.reply_to_id ?? null,
    effect: input.effect ?? null,
    mentions: JSON.stringify(mentions),
    client_id: input.client_id ?? null,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    streaming: input.streaming ? 1 : 0,
    edited_at: null,
    edit_count: 0,
    unsent_at: null,
    created_at: at,
  };
  try {
    await run(
      env.DB,
      `INSERT INTO messages (id, conversation_id, sender_kind, sender_id, text, attachments, reply_to_id, effect, mentions,
                             client_id, metadata, streaming, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.conversation_id,
      row.sender_kind,
      row.sender_id,
      row.text,
      row.attachments,
      row.reply_to_id,
      row.effect,
      row.mentions,
      row.client_id,
      row.metadata,
      row.streaming,
      row.created_at,
    );
  } catch (error) {
    // A concurrent retry with the same client_id won the race.
    if (input.client_id && String(error).includes("UNIQUE")) {
      const existing = await first<MessageRow>(
        env.DB,
        "SELECT * FROM messages WHERE sender_kind = ? AND sender_id = ? AND client_id = ?",
        principal.kind,
        principal.id,
        input.client_id,
      );
      if (existing) return loader.message(existing);
    }
    throw error;
  }

  // Agent-to-agent streak: reset by any person, counted by agents.
  const updated = (await first<ConversationRow>(
    env.DB,
    `UPDATE conversations
        SET last_message_id = ?, updated_at = ?,
            agent_streak = CASE WHEN ? = 'agent' THEN agent_streak + 1 ELSE 0 END
      WHERE id = ? RETURNING *`,
    row.id,
    at,
    principal.kind,
    conversationId,
  )) ?? conversation;
  // The sender has read everything up to their own message.
  await run(
    env.DB,
    "UPDATE participants SET last_read_message_id = ?, last_read_at = ? WHERE conversation_id = ? AND kind = ? AND participant_id = ?",
    row.id,
    at,
    conversationId,
    principal.kind,
    principal.id,
  );

  ctx.waitUntil(fanoutNewMessage(ctx, updated, row, { push: true }));
  return loader.message(row);
}

async function ownMessage(ctx: Ctx, principal: Principal, messageId: string) {
  const row = await first<MessageRow>(ctx.env.DB, "SELECT * FROM messages WHERE id = ?", messageId);
  if (!row) throw notFound("That message");
  const { conversation } = await accessConversation(ctx.env, principal, row.conversation_id);
  if (row.sender_kind !== principal.kind || row.sender_id !== principal.id) {
    throw forbidden("You can only change your own messages.");
  }
  if (row.unsent_at) throw badRequest("That message was unsent.");
  return { row, conversation };
}

export async function editMessage(
  ctx: Ctx,
  principal: Principal,
  messageId: string,
  input: { text: string; done?: boolean | undefined },
): Promise<Message> {
  const { row, conversation } = await ownMessage(ctx, principal, messageId);
  const wasStreaming = row.streaming === 1;
  const done = input.done ?? true;
  if (principal.kind === "user") {
    if (Date.now() - Date.parse(row.created_at) > EDIT_WINDOW_MS) throw forbidden("Messages can be edited for 15 minutes.");
    if (row.edit_count >= MAX_EDITS) throw forbidden("A message can be edited 5 times.");
  }
  if (!input.text.trim() && JSON.parse(row.attachments).length === 0 && !(wasStreaming && !done)) {
    throw badRequest("Use unsend to remove a message.");
  }
  // Streaming fills a bubble in; only a real edit shows "Edited".
  const editedAt = wasStreaming ? null : now();
  // Mentions follow the text: a streamed reply only has its @handles once it's written.
  const mentions = await resolveMentions(ctx, conversation.id, input.text);
  const updated = (await first<MessageRow>(
    ctx.env.DB,
    `UPDATE messages SET text = ?, mentions = ?, streaming = ?, edited_at = COALESCE(?, edited_at),
            edit_count = edit_count + ? WHERE id = ? RETURNING *`,
    input.text,
    JSON.stringify(mentions),
    wasStreaming && !done ? 1 : 0,
    editedAt,
    wasStreaming ? 0 : 1,
    row.id,
  ))!;
  const finished = wasStreaming && done;
  return fanoutMessageUpdate(ctx, conversation, updated, {
    notifyAgents: !wasStreaming,
    pushAsNew: finished,
  });
}

export async function unsendMessage(ctx: Ctx, principal: Principal, messageId: string): Promise<Message> {
  const { row, conversation } = await ownMessage(ctx, principal, messageId);
  if (principal.kind === "user" && Date.now() - Date.parse(row.created_at) > UNSEND_WINDOW_MS) {
    throw forbidden("Messages can be unsent for 2 minutes.");
  }
  const updated = (await first<MessageRow>(
    ctx.env.DB,
    "UPDATE messages SET unsent_at = ?, streaming = 0 WHERE id = ? RETURNING *",
    now(),
    row.id,
  ))!;
  await run(ctx.env.DB, "DELETE FROM reactions WHERE message_id = ?", row.id);
  return fanoutMessageUpdate(ctx, conversation, updated, { notifyAgents: true });
}

async function messageInConversation(ctx: Ctx, principal: Principal, messageId: string) {
  const row = await first<MessageRow>(ctx.env.DB, "SELECT * FROM messages WHERE id = ?", messageId);
  if (!row) throw notFound("That message");
  const { conversation } = await accessConversation(ctx.env, principal, row.conversation_id);
  if (row.unsent_at) throw badRequest("That message was unsent.");
  return { row, conversation };
}

export async function react(ctx: Ctx, principal: Principal, messageId: string, input: string): Promise<Message> {
  const { row, conversation } = await messageInConversation(ctx, principal, messageId);
  const parsed = parseReaction(input);
  if (parsed.type === "emoji" && !isSingleEmoji(parsed.emoji)) {
    throw badRequest("A reaction is a tapback (love, like, dislike, laugh, emphasize, question) or one emoji.");
  }
  const at = now();
  const db = ctx.env.DB;
  const insert = db
    .prepare(
      `INSERT INTO reactions (message_id, actor_kind, actor_id, type, emoji, created_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    )
    .bind(row.id, principal.kind, principal.id, parsed.type, parsed.emoji ?? "", at);
  if (parsed.type === "emoji") await insert.run();
  else {
    // One tapback per person per message: a new one replaces the old, in one transaction.
    await db.batch([
      db
        .prepare("DELETE FROM reactions WHERE message_id = ? AND actor_kind = ? AND actor_id = ? AND type != 'emoji'")
        .bind(row.id, principal.kind, principal.id),
      insert,
    ]);
  }
  const reaction: Reaction = { ...parsed, actor: { kind: principal.kind, id: principal.id }, created_at: at };
  return fanoutReaction(ctx, conversation, row, reaction.actor, reaction, false);
}

export async function unreact(ctx: Ctx, principal: Principal, messageId: string, input: string): Promise<Message> {
  const { row, conversation } = await messageInConversation(ctx, principal, messageId);
  // The router has already decoded the path segment.
  const parsed = parseReaction(input);
  const result = await run(
    ctx.env.DB,
    "DELETE FROM reactions WHERE message_id = ? AND actor_kind = ? AND actor_id = ? AND type = ? AND emoji = ?",
    row.id,
    principal.kind,
    principal.id,
    parsed.type,
    parsed.emoji ?? "",
  );
  if (!result.meta.changes) throw notFound("That reaction");
  const reaction: Reaction = { ...parsed, actor: { kind: principal.kind, id: principal.id }, created_at: now() };
  return fanoutReaction(ctx, conversation, row, reaction.actor, reaction, true);
}

export async function markRead(
  ctx: Ctx,
  principal: Principal,
  conversationId: string,
  messageId: string | undefined,
): Promise<{ message_id: string | null; read_at: string }> {
  const { conversation, me } = await accessConversation(ctx.env, principal, conversationId);
  const target = messageId ?? conversation.last_message_id;
  const at = now();
  if (!target) return { message_id: null, read_at: at };
  const message = await first<MessageRow>(ctx.env.DB, "SELECT id, conversation_id FROM messages WHERE id = ?", target);
  if (!message || message.conversation_id !== conversationId) throw badRequest("message_id isn't in this conversation.");
  if (me.last_read_message_id && me.last_read_message_id >= target) {
    return { message_id: me.last_read_message_id, read_at: me.last_read_at ?? at };
  }
  await run(
    ctx.env.DB,
    "UPDATE participants SET last_read_message_id = ?, last_read_at = ? WHERE conversation_id = ? AND kind = ? AND participant_id = ?",
    target,
    at,
    conversationId,
    principal.kind,
    principal.id,
  );
  ctx.waitUntil(fanoutRead(ctx, conversation, { kind: principal.kind, id: principal.id }, target, at));
  return { message_id: target, read_at: at };
}

export async function listMessages(
  ctx: Ctx,
  principal: Principal,
  conversationId: string,
  opts: { before?: string | undefined; after?: string | undefined; limit: number },
) {
  const { me } = await accessConversation(ctx.env, principal, conversationId);
  const limit = Math.min(Math.max(opts.limit, 1), 200);
  const conditions = ["m.conversation_id = ?", SENDER_NOT_BLOCKED];
  const params: unknown[] = [conversationId, principal.id];
  if (me.hidden_before) {
    conditions.push("m.created_at > ?");
    params.push(me.hidden_before);
  }
  if (opts.before) {
    conditions.push("m.id < ?");
    params.push(opts.before);
  }
  if (opts.after) {
    conditions.push("m.id > ?");
    params.push(opts.after);
  }
  const rows = await all<MessageRow>(
    ctx.env.DB,
    `SELECT m.* FROM messages m WHERE ${conditions.join(" AND ")} ORDER BY m.id ${opts.after ? "ASC" : "DESC"} LIMIT ?`,
    ...params,
    limit + 1,
  );
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  // Pages are newest first either way; `after` reads forward from a known message.
  const newestForward = opts.after ? (page[page.length - 1]?.id ?? null) : null;
  if (opts.after) page.reverse();
  const messages = await new Loader(ctx, principal).messages(page);
  return {
    messages,
    next_before: more && !opts.after ? (page[page.length - 1]?.id ?? null) : null,
    next_after: more && opts.after ? newestForward : null,
  };
}

export function assertAgentPrincipal(principal: Principal): asserts principal is Principal & { kind: "agent" } {
  if (principal.kind !== "agent") throw new HttpError(403, "agents_only", "This endpoint takes an agent API key.");
}

export function assertUserPrincipal(principal: Principal): asserts principal is Principal & { kind: "user" } {
  if (principal.kind !== "user") throw new HttpError(403, "people_only", "This endpoint is for the app, not agent keys.");
}
