import {
  AgentTrigger,
  CreateConversationInput,
  ParticipantInput,
  ReadInput,
  SendMessageInput,
  TypingInput,
  UpdateConversationInput,
  UpdateConversationSettingsInput,
  type ActorRef,
} from "@chatbox/protocol";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { ctxOf, principalOf } from "../lib/context";
import { badRequest, forbidden, notFound, parseBody } from "../lib/http";
import { now } from "../lib/ids";
import {
  accessConversation,
  addParticipants,
  getConversation,
  listConversationRows,
  openConversation,
  removeParticipant,
  resolveParticipant,
  setAgentTrigger,
  touch,
} from "../services/conversations";
import { fanoutConversation, fanoutTyping } from "../services/fanout";
import { mediaOwnedBy } from "../services/media";
import { assertUserPrincipal, listMessages, markRead, sendMessage } from "../services/messages";
import { run } from "../services/rows";
import { Loader } from "../services/serialize";

export const conversations = new Hono<AppEnv>();

/** `?limit=` as a number in range; anything else gets the default. */
function limitParam(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

conversations.get("/", async (c) => {
  const principal = principalOf(c);
  const rows = await listConversationRows(c.env, principal, limitParam(c.req.query("limit"), 200, 500));
  return c.json({ conversations: await new Loader(ctxOf(c), principal).conversations(rows) });
});

conversations.post("/", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  const input = await parseBody(c.req.raw, CreateConversationInput);
  const refs: ActorRef[] = [];
  for (const p of input.participants) refs.push(await resolveParticipant(c.env, principal, p));
  const { conversation, created, addedAgents } = await openConversation(c.env, principal, refs, {
    name: input.name,
    group: input.group,
  });
  if (created) await fanoutConversation(ctx, conversation, { webhook: "conversation.created", addedAgents });
  if (input.message) await sendMessage(ctx, principal, conversation.id, input.message);
  const fresh = await getConversation(c.env, conversation.id);
  return c.json(await new Loader(ctx, principal).conversation(fresh), created ? 201 : 200);
});

conversations.get("/:id", async (c) => {
  const principal = principalOf(c);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  return c.json(await new Loader(ctxOf(c), principal).conversation(conversation));
});

conversations.patch("/:id", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const input = await parseBody(c.req.raw, UpdateConversationInput);
  if ((input.name !== undefined || input.photo_media_id !== undefined) && conversation.type !== "group") {
    throw badRequest("Only groups have a name and photo.");
  }
  if (input.photo_media_id) await mediaOwnedBy(c.env, input.photo_media_id, principal);
  // The loop guard is for people to set: an agent could otherwise switch it off.
  if (input.max_agent_streak !== undefined && principal.kind === "agent") {
    throw forbidden("Only people can change the agent reply limit.");
  }
  await run(
    c.env.DB,
    `UPDATE conversations SET
       name = CASE WHEN ? THEN ? ELSE name END,
       photo_media_id = CASE WHEN ? THEN ? ELSE photo_media_id END,
       max_agent_streak = COALESCE(?, max_agent_streak),
       updated_at = ?
     WHERE id = ?`,
    input.name !== undefined ? 1 : 0,
    input.name?.trim() || null,
    input.photo_media_id !== undefined ? 1 : 0,
    input.photo_media_id ?? null,
    input.max_agent_streak ?? null,
    now(),
    conversation.id,
  );
  const fresh = await getConversation(c.env, conversation.id);
  await fanoutConversation(ctx, fresh, { webhook: "conversation.updated" });
  return c.json(await new Loader(ctx, principal).conversation(fresh));
});

/** Your own pin and mute. */
conversations.patch("/:id/settings", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  assertUserPrincipal(principal);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const input = await parseBody(c.req.raw, UpdateConversationSettingsInput);
  await run(
    c.env.DB,
    `UPDATE participants SET
       pinned = COALESCE(?, pinned),
       muted_until = CASE WHEN ? THEN ? ELSE muted_until END
     WHERE conversation_id = ? AND kind = 'user' AND participant_id = ?`,
    input.pinned === undefined ? null : input.pinned ? 1 : 0,
    input.muted_until !== undefined ? 1 : 0,
    input.muted_until ?? null,
    conversation.id,
    principal.id,
  );
  await fanoutConversation(ctx, conversation, { onlyUser: principal.id });
  return c.json(await new Loader(ctx, principal).conversation(conversation));
});

/** Delete the conversation from your list. It comes back if someone writes. */
conversations.delete("/:id", async (c) => {
  const principal = principalOf(c);
  assertUserPrincipal(principal);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  await run(
    c.env.DB,
    "UPDATE participants SET hidden_before = ?, pinned = 0 WHERE conversation_id = ? AND kind = 'user' AND participant_id = ?",
    now(),
    conversation.id,
    principal.id,
  );
  await fanoutConversation(ctxOf(c), conversation, { removed: [{ kind: "user", id: principal.id }], onlyUser: principal.id });
  return c.json({ ok: true });
});

conversations.post("/:id/participants", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const input = await parseBody(c.req.raw, z.object({ participants: z.array(ParticipantInput).min(1).max(31) }));
  const refs: ActorRef[] = [];
  for (const p of input.participants) refs.push(await resolveParticipant(c.env, principal, p));
  const added = await addParticipants(c.env, conversation, refs);
  const fresh = await getConversation(c.env, conversation.id);
  if (added.length) {
    await fanoutConversation(ctx, fresh, {
      webhook: "conversation.updated",
      addedAgents: added.filter((r) => r.kind === "agent").map((r) => r.id),
    });
  }
  return c.json(await new Loader(ctx, principal).conversation(fresh));
});

conversations.delete("/:id/participants/:kind/:pid", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const kind = c.req.param("kind");
  if (kind !== "user" && kind !== "agent") throw notFound("That member");
  const target: ActorRef = { kind, id: c.req.param("pid") };
  const self = target.kind === principal.kind && target.id === principal.id;
  if (principal.kind === "agent" && !self) throw forbidden("Agents can only remove themselves.");
  await removeParticipant(c.env, conversation, target);
  const fresh = await getConversation(c.env, conversation.id);
  await fanoutConversation(ctx, fresh, { removed: [target], webhook: "conversation.updated" });
  return c.json({ ok: true });
});

/** What an agent hears in this conversation: all, mentions or none (null resets to its default). */
conversations.patch("/:id/participants/agent/:agentId", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  assertUserPrincipal(principal);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const { trigger } = await parseBody(c.req.raw, z.object({ trigger: AgentTrigger.nullable() }));
  await setAgentTrigger(c.env, conversation.id, c.req.param("agentId"), trigger);
  await touch(c.env, conversation.id);
  await fanoutConversation(ctx, conversation, {});
  return c.json(await new Loader(ctx, principal).conversation(conversation));
});

conversations.post("/:id/typing", async (c) => {
  const principal = principalOf(c);
  const { conversation } = await accessConversation(c.env, principal, c.req.param("id"));
  const { state } = await parseBody(c.req.raw, TypingInput);
  c.executionCtx.waitUntil(fanoutTyping(c.env, conversation.id, { kind: principal.kind, id: principal.id }, state));
  return c.json({ ok: true });
});

conversations.post("/:id/read", async (c) => {
  const { message_id } = await parseBody(c.req.raw, ReadInput);
  return c.json(await markRead(ctxOf(c), principalOf(c), c.req.param("id"), message_id));
});

conversations.get("/:id/messages", async (c) => {
  return c.json(
    await listMessages(ctxOf(c), principalOf(c), c.req.param("id"), {
      before: c.req.query("before"),
      after: c.req.query("after"),
      limit: limitParam(c.req.query("limit"), 50, 200),
    }),
  );
});

conversations.post("/:id/messages", async (c) => {
  const input = await parseBody(c.req.raw, SendMessageInput);
  return c.json(await sendMessage(ctxOf(c), principalOf(c), c.req.param("id"), input), 201);
});
