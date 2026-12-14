import { EditMessageInput, QuickSendInput, ReactInput } from "@chatbox/protocol";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { ctxOf, principalOf } from "../lib/context";
import { notFound, parseBody } from "../lib/http";
import { isBlocking } from "../services/blocks";
import { accessConversation, openConversation, resolveParticipant } from "../services/conversations";
import { fanoutConversation } from "../services/fanout";
import { editMessage, react, sendMessage, unreact, unsendMessage } from "../services/messages";
import { first, type MessageRow } from "../services/rows";
import { Loader } from "../services/serialize";

export const messages = new Hono<AppEnv>();

/**
 * SendBlue/Twilio-style send: `to` is a phone number, an @handle or a
 * conversation id; the direct conversation is found or opened.
 */
messages.post("/", async (c) => {
  const ctx = ctxOf(c);
  const principal = principalOf(c);
  const input = await parseBody(c.req.raw, QuickSendInput);
  let conversationId: string;
  if (input.to.startsWith("cnv_")) {
    conversationId = (await accessConversation(c.env, principal, input.to)).conversation.id;
  } else {
    const target = input.to.trim().startsWith("@") || /^[a-z][a-z0-9_-]*$/i.test(input.to.trim())
      ? { handle: input.to.trim() }
      : { phone: input.to };
    const ref = await resolveParticipant(c.env, principal, target);
    const opened = await openConversation(c.env, principal, [ref], {});
    if (opened.created) {
      await fanoutConversation(ctx, opened.conversation, {
        webhook: "conversation.created",
        addedAgents: opened.addedAgents,
      });
    }
    conversationId = opened.conversation.id;
  }
  const attachments = [...(input.attachments ?? []), ...(input.media_url ? [{ url: input.media_url }] : [])];
  const message = await sendMessage(ctx, principal, conversationId, {
    text: input.text,
    attachments,
    reply_to_id: input.reply_to_id,
    effect: input.effect,
    client_id: input.client_id,
    metadata: input.metadata,
  });
  return c.json(message, 201);
});

messages.get("/:id", async (c) => {
  const principal = principalOf(c);
  const row = await first<MessageRow>(c.env.DB, "SELECT * FROM messages WHERE id = ?", c.req.param("id"));
  if (!row) throw notFound("That message");
  const { me } = await accessConversation(c.env, principal, row.conversation_id);
  if (me.hidden_before && row.created_at <= me.hidden_before) throw notFound("That message");
  if (principal.kind === "user" && (await isBlocking(c.env, principal.id, { kind: row.sender_kind, id: row.sender_id }))) {
    throw notFound("That message");
  }
  return c.json(await new Loader(ctxOf(c), principal).message(row));
});

messages.patch("/:id", async (c) => {
  const input = await parseBody(c.req.raw, EditMessageInput);
  return c.json(await editMessage(ctxOf(c), principalOf(c), c.req.param("id"), input));
});

messages.delete("/:id", async (c) => c.json(await unsendMessage(ctxOf(c), principalOf(c), c.req.param("id"))));

messages.post("/:id/reactions", async (c) => {
  const { type } = await parseBody(c.req.raw, ReactInput);
  return c.json(await react(ctxOf(c), principalOf(c), c.req.param("id"), type));
});

messages.delete("/:id/reactions/:type", async (c) =>
  c.json(await unreact(ctxOf(c), principalOf(c), c.req.param("id"), c.req.param("type"))),
);
