import {
  describeReaction,
  type ActorRef,
  type Message,
  type Profile,
  type Reaction,
  type RealtimeEvent,
  type TriggerReason,
  type WebhookEvent,
} from "@chatbox/protocol";
import type { Env } from "../env";
import { newId, now } from "../lib/ids";
import { attachmentPreview, type Ctx } from "./media";
import { hideFrom, isBlocking, usersBlocking, usersNotSeeing } from "./blocks";
import { sendPush, unreadTotal } from "./push";
import {
  all,
  first,
  IN_LIST,
  list,
  type AgentRow,
  type ConversationRow,
  type MediaRow,
  type MessageRow,
  type ParticipantRow,
  type UserRow,
} from "./rows";
import { Loader } from "./serialize";

export type Presence = { sockets: number; active: boolean; viewing: string | null };

export async function publishToUser(env: Env, userId: string, event: RealtimeEvent): Promise<Presence> {
  try {
    return await env.USER_HUB.get(env.USER_HUB.idFromName(userId)).publish(event);
  } catch (error) {
    console.warn("realtime publish failed", userId, error);
    return { sockets: 0, active: false, viewing: null };
  }
}

/** Close a person's open sockets: one session's, or all of them (null). */
export async function closeSessionSockets(env: Env, userId: string, sessionId: string | null): Promise<void> {
  try {
    await env.USER_HUB.get(env.USER_HUB.idFromName(userId)).closeSessions(sessionId);
  } catch (error) {
    console.warn("closing sockets failed", userId, error);
  }
}

export async function publishToUsers(env: Env, userIds: string[], event: RealtimeEvent) {
  const results = await Promise.all(userIds.map((id) => publishToUser(env, id, event)));
  return new Map(userIds.map((id, i) => [id, results[i]!]));
}

export async function enqueueWebhook(ctx: Ctx, agent: Pick<AgentRow, "id" | "webhook_url">, event: WebhookEvent) {
  if (!agent.webhook_url) return;
  const outbox = ctx.env.AGENT_OUTBOX.get(ctx.env.AGENT_OUTBOX.idFromName(agent.id));
  await outbox.enqueue(agent.id, event, ctx.origin);
}

async function activeParticipants(env: Env, conversationId: string): Promise<ParticipantRow[]> {
  return all<ParticipantRow>(
    env.DB,
    "SELECT * FROM participants WHERE conversation_id = ? AND left_at IS NULL",
    conversationId,
  );
}

async function agentsById(env: Env, ids: string[]): Promise<Map<string, AgentRow>> {
  if (ids.length === 0) return new Map();
  const rows = await all<AgentRow>(env.DB, `SELECT * FROM agents WHERE id IN ${IN_LIST}`, list(ids));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Decide whether an agent hears a message, and why. */
export function triggerFor(
  conversation: ConversationRow,
  participant: ParticipantRow,
  agent: AgentRow,
  message: Pick<Message, "mentions" | "sender">,
  replyTo: Pick<MessageRow, "sender_kind" | "sender_id"> | null,
): TriggerReason | null {
  if (conversation.type === "direct") return participant.agent_trigger === "none" ? null : "direct";
  const mode = participant.agent_trigger ?? agent.group_trigger;
  if (mode === "none") return null;
  if (message.mentions.some((m) => m.kind === "agent" && m.id === agent.id)) return "mention";
  if (replyTo && replyTo.sender_kind === "agent" && replyTo.sender_id === agent.id) return "reply";
  return mode === "all" ? "all" : null;
}

function isMuted(p: ParticipantRow): boolean {
  return !!p.muted_until && p.muted_until > now();
}

function displayName(profile: Profile | undefined): string {
  if (!profile) return "Someone";
  if (profile.kind === "agent") return profile.name;
  return profile.name || profile.phone || "Someone";
}

function messagePreview(message: Message, attachments: MediaRow[]): string {
  if (message.effect === "invisible_ink") return "Sent with Invisible Ink";
  const text = message.text?.trim();
  if (text) return text.length > 180 ? `${text.slice(0, 179)}…` : text;
  return attachmentPreview(attachments);
}

/** Title and body the way Messages shows them: the group, then "Name: text". */
async function notificationFor(
  ctx: Ctx,
  conversation: ConversationRow,
  sender: Profile | undefined,
  members: Profile[],
  body: string,
) {
  const senderName = displayName(sender);
  if (conversation.type === "direct") return { title: senderName, body };
  const others = members.filter((m) => !(m.kind === sender?.kind && m.id === sender?.id));
  const groupName = conversation.name || others.map(displayName).slice(0, 3).join(", ");
  return { title: groupName, subtitle: senderName, body };
}

/**
 * A new message: realtime to every person, a push to those not looking at
 * the conversation, and a webhook to each agent that hears it.
 */
export async function fanoutNewMessage(
  ctx: Ctx,
  conversation: ConversationRow,
  row: MessageRow,
  opts: { push: boolean },
): Promise<void> {
  const env = ctx.env;
  const participants = await activeParticipants(env, conversation.id);
  const message = await new Loader(ctx, { kind: "user", id: "" }).message(row);
  const blockers = await usersBlocking(
    env,
    participants.filter((p) => p.kind === "user").map((p) => p.participant_id),
    { kind: row.sender_kind, id: row.sender_id },
  );
  // People who blocked the sender don't get the message at all, even if they unblock later.
  await hideFrom(env, row.id, blockers);
  const humans = participants.filter((p) => p.kind === "user" && !blockers.has(p.participant_id));
  const presence = await publishToUsers(
    env,
    humans.map((p) => p.participant_id),
    { type: "message.created", message },
  );

  const tasks: Promise<unknown>[] = [];
  if (opts.push && !message.streaming) tasks.push(pushNewMessage(ctx, conversation, row, message, participants, presence, blockers));
  // A streaming reply reaches agents once it's finished (see fanoutMessageUpdate), not as an empty bubble.
  if (!message.streaming) tasks.push(webhookNewMessage(ctx, conversation, row, message, participants));
  await Promise.all(tasks);
}

async function pushNewMessage(
  ctx: Ctx,
  conversation: ConversationRow,
  row: MessageRow,
  message: Message,
  participants: ParticipantRow[],
  presence: Map<string, Presence>,
  blockers: Set<string>,
) {
  const env = ctx.env;
  const recipients = participants.filter(
    (p) =>
      p.kind === "user" &&
      !(row.sender_kind === "user" && p.participant_id === row.sender_id) &&
      !blockers.has(p.participant_id) &&
      !isMuted(p) &&
      presence.get(p.participant_id)?.viewing !== conversation.id,
  );
  if (recipients.length === 0) return;
  const loader = new Loader(ctx, { kind: "user", id: recipients[0]!.participant_id });
  const profiles = await loader.profiles(participants.map((p) => ({ kind: p.kind, id: p.participant_id })));
  const sender = profiles.get(`${row.sender_kind}:${row.sender_id}`);
  const attachmentIds = JSON.parse(row.attachments) as string[];
  const attachments = attachmentIds.length
    ? await all<MediaRow>(env.DB, `SELECT * FROM media WHERE id IN ${IN_LIST}`, list(attachmentIds))
    : [];
  const note = await notificationFor(ctx, conversation, sender, [...profiles.values()], messagePreview(message, attachments));
  const registered = await all<Pick<UserRow, "id">>(
    env.DB,
    `SELECT id FROM users WHERE registered_at IS NOT NULL AND id IN ${IN_LIST}`,
    list(recipients.map((p) => p.participant_id)),
  );
  await Promise.all(
    registered.map(async ({ id }) =>
      sendPush(env, id, {
        ...note,
        data: { conversation_id: conversation.id, message_id: row.id },
        badge: await unreadTotal(env, id),
        threadId: conversation.id,
      }),
    ),
  );
}

async function webhookNewMessage(
  ctx: Ctx,
  conversation: ConversationRow,
  row: MessageRow,
  message: Message,
  participants: ParticipantRow[],
) {
  const env = ctx.env;
  const agentParticipants = participants.filter(
    (p) => p.kind === "agent" && !(row.sender_kind === "agent" && p.participant_id === row.sender_id),
  );
  if (agentParticipants.length === 0) return;
  // Agents stop hearing each other after max_agent_streak agent messages in a row.
  if (
    row.sender_kind === "agent" &&
    conversation.max_agent_streak > 0 &&
    conversation.agent_streak > conversation.max_agent_streak
  ) {
    return;
  }
  const agents = await agentsById(env, agentParticipants.map((p) => p.participant_id));
  const replyTo = row.reply_to_id
    ? await first<MessageRow>(env.DB, "SELECT sender_kind, sender_id FROM messages WHERE id = ?", row.reply_to_id)
    : null;

  await Promise.all(
    agentParticipants.map(async (p) => {
      const agent = agents.get(p.participant_id);
      if (!agent?.webhook_url) return;
      const trigger = triggerFor(conversation, p, agent, message, replyTo);
      if (!trigger) return;
      const loader = new Loader(ctx, { kind: "agent", id: agent.id });
      const [conv, profiles] = await Promise.all([
        loader.conversation(conversation),
        loader.profiles([message.sender]),
      ]);
      await enqueueWebhook(ctx, agent, {
        id: newId("event"),
        type: "message.received",
        agent_id: agent.id,
        created_at: now(),
        conversation: conv,
        message,
        sender: profiles.get(`${message.sender.kind}:${message.sender.id}`)!,
        trigger,
        agent_streak: conversation.agent_streak,
      });
    }),
  );
}

/**
 * An edited, unsent, finished-streaming or reacted-to message: realtime to
 * every person, and optionally a webhook to the agents that heard it.
 */
export async function fanoutMessageUpdate(
  ctx: Ctx,
  conversation: ConversationRow,
  row: MessageRow,
  opts: { notifyAgents: boolean; pushAsNew?: boolean },
): Promise<Message> {
  const env = ctx.env;
  const participants = await activeParticipants(env, conversation.id);
  const message = await new Loader(ctx, { kind: "user", id: "" }).message(row);
  const people = participants.filter((p) => p.kind === "user");
  const blockers = await usersNotSeeing(
    env,
    people.map((p) => p.participant_id),
    row,
  );
  const humans = people.filter((p) => !blockers.has(p.participant_id));
  const presence = await publishToUsers(
    env,
    humans.map((p) => p.participant_id),
    { type: "message.updated", message },
  );
  if (opts.pushAsNew) {
    // A streamed reply just finished: notify and deliver it as if it were new.
    await Promise.all([
      pushNewMessage(ctx, conversation, row, message, participants, presence, blockers),
      webhookNewMessage(ctx, conversation, row, message, participants),
    ]);
    return message;
  }
  if (opts.notifyAgents) {
    const agentParticipants = participants.filter(
      (p) => p.kind === "agent" && !(row.sender_kind === "agent" && p.participant_id === row.sender_id),
    );
    const agents = await agentsById(env, agentParticipants.map((p) => p.participant_id));
    await Promise.all(
      agentParticipants.map(async (p) => {
        const agent = agents.get(p.participant_id);
        if (!agent || !triggerFor(conversation, p, agent, message, null)) return;
        const conv = await new Loader(ctx, { kind: "agent", id: agent.id }).conversation(conversation);
        await enqueueWebhook(ctx, agent, {
          id: newId("event"),
          type: "message.updated",
          agent_id: agent.id,
          created_at: now(),
          conversation: conv,
          message,
        });
      }),
    );
  }
  return message;
}

export async function fanoutReaction(
  ctx: Ctx,
  conversation: ConversationRow,
  row: MessageRow,
  actor: ActorRef,
  reaction: Reaction,
  removed: boolean,
): Promise<Message> {
  const env = ctx.env;
  const message = await fanoutMessageUpdate(ctx, conversation, row, { notifyAgents: false });
  const author = { kind: row.sender_kind, id: row.sender_id };
  if (author.kind === actor.kind && author.id === actor.id) return message;

  if (author.kind === "agent") {
    const stillIn = await first<{ n: number }>(
      env.DB,
      "SELECT 1 AS n FROM participants WHERE conversation_id = ? AND kind = 'agent' AND participant_id = ? AND left_at IS NULL",
      conversation.id,
      author.id,
    );
    if (!stillIn) return message;
    const agent = (await agentsById(env, [author.id])).get(author.id);
    if (!agent) return message;
    const loader = new Loader(ctx, { kind: "agent", id: agent.id });
    const [conv, profiles] = await Promise.all([loader.conversation(conversation), loader.profiles([actor])]);
    await enqueueWebhook(ctx, agent, {
      id: newId("event"),
      type: removed ? "reaction.removed" : "reaction.added",
      agent_id: agent.id,
      created_at: now(),
      conversation: conv,
      message,
      reaction,
      actor: profiles.get(`${actor.kind}:${actor.id}`)!,
    });
  } else if (!removed) {
    // People get a notification when someone reacts to their message.
    const participant = await first<ParticipantRow>(
      env.DB,
      "SELECT * FROM participants WHERE conversation_id = ? AND kind = 'user' AND participant_id = ? AND left_at IS NULL",
      conversation.id,
      author.id,
    );
    if (!participant || isMuted(participant)) return message;
    if (await isBlocking(env, author.id, actor)) return message;
    const loader = new Loader(ctx, { kind: "user", id: author.id });
    const profiles = await loader.profiles([actor]);
    const actorProfile = profiles.get(`${actor.kind}:${actor.id}`);
    const description = describeReaction(reaction, row.text);
    const body = `${displayName(actorProfile)} ${description[0]!.toLowerCase()}${description.slice(1)}`;
    await sendPush(env, author.id, {
      title: conversation.type === "group" && conversation.name ? conversation.name : displayName(actorProfile),
      body,
      data: { conversation_id: conversation.id, message_id: row.id },
      threadId: conversation.id,
    });
  }
  return message;
}

export async function fanoutRead(
  ctx: Ctx,
  conversation: ConversationRow,
  reader: ActorRef,
  messageId: string,
  readAt: string,
) {
  const env = ctx.env;
  const participants = await activeParticipants(env, conversation.id);
  await publishToUsers(
    env,
    participants.filter((p) => p.kind === "user").map((p) => p.participant_id),
    { type: "read", conversation_id: conversation.id, actor: reader, message_id: messageId, read_at: readAt },
  );
  if (reader.kind !== "user") return;
  // Tell the agent whose message was read.
  const read = await first<MessageRow>(env.DB, "SELECT * FROM messages WHERE id = ?", messageId);
  if (!read || read.sender_kind !== "agent") return;
  // An agent that has left the conversation hears nothing more from it.
  if (!participants.some((p) => p.kind === "agent" && p.participant_id === read.sender_id)) return;
  const agent = (await agentsById(env, [read.sender_id])).get(read.sender_id);
  if (!agent) return;
  const loader = new Loader(ctx, { kind: "agent", id: agent.id });
  const [conv, profiles] = await Promise.all([loader.conversation(conversation), loader.profiles([reader])]);
  await enqueueWebhook(ctx, agent, {
    id: newId("event"),
    type: "message.read",
    agent_id: agent.id,
    created_at: now(),
    conversation: conv,
    message_id: messageId,
    actor: profiles.get(`user:${reader.id}`)!,
  });
}

export async function fanoutTyping(env: Env, conversationId: string, actor: ActorRef, state: "start" | "stop") {
  const participants = await activeParticipants(env, conversationId);
  const people = participants
    .filter((p) => p.kind === "user" && !(actor.kind === "user" && p.participant_id === actor.id))
    .map((p) => p.participant_id);
  const blockers = await usersBlocking(env, people, actor);
  await publishToUsers(
    env,
    people.filter((id) => !blockers.has(id)),
    { type: "typing", conversation_id: conversationId, actor, state },
  );
}

/**
 * Conversation metadata changed (created, renamed, members added): each
 * person gets their own view; agents get a webhook.
 */
export async function fanoutConversation(
  ctx: Ctx,
  conversation: ConversationRow,
  opts: {
    webhook?: "conversation.created" | "conversation.updated";
    /** People and agents no longer in it, who should hear they were removed. */
    removed?: ActorRef[];
    /** Only notify this person's devices (their own settings changed). */
    onlyUser?: string;
    /** Agents that were just added get conversation.created; the rest get updated. */
    addedAgents?: string[];
  } = {},
) {
  const env = ctx.env;
  const participants = await activeParticipants(env, conversation.id);
  // Someone who deleted the conversation doesn't get it back until a new message arrives.
  const hidden = opts.onlyUser ? new Set<string>() : await usersHiding(env, conversation.id);
  const users = opts.onlyUser
    ? [opts.onlyUser]
    : participants.filter((p) => p.kind === "user" && !hidden.has(p.participant_id)).map((p) => p.participant_id);
  await Promise.all(
    users.map(async (userId) => {
      const conv = await new Loader(ctx, { kind: "user", id: userId }).conversation(conversation);
      await publishToUser(env, userId, { type: "conversation.updated", conversation: conv });
    }),
  );
  for (const ref of opts.removed ?? []) {
    if (ref.kind === "user") {
      await publishToUser(env, ref.id, { type: "conversation.removed", conversation_id: conversation.id });
    }
  }
  if (opts.onlyUser || (!opts.webhook && !opts.removed?.length)) return;

  const agentIds = participants.filter((p) => p.kind === "agent").map((p) => p.participant_id);
  const removedAgentIds = (opts.removed ?? []).filter((r) => r.kind === "agent").map((r) => r.id);
  const agents = await agentsById(env, [...agentIds, ...removedAgentIds]);
  await Promise.all(
    [...agents.values()].map(async (agent) => {
      const conv = await new Loader(ctx, { kind: "agent", id: agent.id }).conversation(conversation);
      for (const ref of opts.removed ?? []) {
        await enqueueWebhook(ctx, agent, {
          id: newId("event"),
          type: "participant.removed",
          agent_id: agent.id,
          created_at: now(),
          conversation: conv,
          participant: ref,
        });
      }
      if (opts.webhook && !removedAgentIds.includes(agent.id)) {
        const type = opts.addedAgents?.includes(agent.id) ? "conversation.created" : opts.webhook;
        await enqueueWebhook(ctx, agent, {
          id: newId("event"),
          type,
          agent_id: agent.id,
          created_at: now(),
          conversation: conv,
        });
      }
    }),
  );
}

/** People who deleted this conversation and have had no new message in it since. */
async function usersHiding(env: Env, conversationId: string): Promise<Set<string>> {
  const rows = await all<{ participant_id: string }>(
    env.DB,
    `SELECT p.participant_id FROM participants p JOIN conversations c ON c.id = p.conversation_id
      WHERE p.conversation_id = ? AND p.kind = 'user' AND p.left_at IS NULL AND p.hidden_before IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = c.last_message_id AND m.created_at > p.hidden_before)`,
    conversationId,
  );
  return new Set(rows.map((r) => r.participant_id));
}
