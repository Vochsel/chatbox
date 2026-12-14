import { isBlocking } from "./blocks";
import type { ActorRef, AgentTrigger, ParticipantInput } from "@chatbox/protocol";
import type { Env, Principal } from "../env";
import { badRequest, forbidden, notFound } from "../lib/http";
import { newId, now } from "../lib/ids";
import { normalizePhone } from "../lib/phone";
import { all, first, refKey, run, type AgentRow, type ConversationRow, type ParticipantRow, type UserRow } from "./rows";

export async function getConversation(env: Env, id: string): Promise<ConversationRow> {
  const row = await first<ConversationRow>(env.DB, "SELECT * FROM conversations WHERE id = ?", id);
  if (!row) throw notFound("That conversation");
  return row;
}

export async function membership(env: Env, conversationId: string, who: ActorRef): Promise<ParticipantRow | null> {
  return first<ParticipantRow>(
    env.DB,
    "SELECT * FROM participants WHERE conversation_id = ? AND kind = ? AND participant_id = ? AND left_at IS NULL",
    conversationId,
    who.kind,
    who.id,
  );
}

/** The conversation, if the caller is in it. 404 otherwise, so ids don't leak. */
export async function accessConversation(
  env: Env,
  principal: Principal,
  id: string,
): Promise<{ conversation: ConversationRow; me: ParticipantRow }> {
  const conversation = await getConversation(env, id);
  const me = await membership(env, id, principal);
  if (!me) throw notFound("That conversation");
  return { conversation, me };
}

/** Find a person by number, creating a placeholder so they can be messaged before they sign up. */
export async function userForPhone(env: Env, phone: string): Promise<UserRow> {
  const existing = await first<UserRow>(env.DB, "SELECT * FROM users WHERE phone = ?", phone);
  if (existing) return existing;
  const at = now();
  const row: UserRow = {
    id: newId("user"),
    phone,
    name: null,
    avatar_media_id: null,
    registered_at: null,
    created_at: at,
    updated_at: at,
  };
  await run(
    env.DB,
    "INSERT INTO users (id, phone, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(phone) DO NOTHING",
    row.id,
    phone,
    at,
    at,
  );
  return (await first<UserRow>(env.DB, "SELECT * FROM users WHERE phone = ?", phone))!;
}

export async function agentByHandle(env: Env, handle: string): Promise<AgentRow | null> {
  return first<AgentRow>(env.DB, "SELECT * FROM agents WHERE handle = ?", handle.replace(/^@/, ""));
}

/**
 * Who may bring an agent into a conversation: anyone, for a public agent;
 * its owner, for a private one.
 */
function canUseAgent(principal: Principal, agent: AgentRow): boolean {
  if (agent.public === 1) return true;
  if (principal.kind === "user") return agent.owner_user_id === principal.id;
  return principal.id === agent.id || principal.ownerId === agent.owner_user_id;
}

/**
 * Agents may only reach their owner, or people who have written to them in a
 * conversation they're both still in (and who haven't blocked them), so an
 * API key can't be used to spam phone numbers.
 */
async function agentMayContact(env: Env, agent: Principal & { kind: "agent" }, userId: string): Promise<boolean> {
  if (agent.ownerId === userId) return true;
  if (await isBlocking(env, userId, { kind: "agent", id: agent.id })) return false;
  const shared = await first<{ n: number }>(
    env.DB,
    `SELECT 1 AS n FROM participants a
       JOIN participants u ON u.conversation_id = a.conversation_id
      WHERE a.kind = 'agent' AND a.participant_id = ? AND a.left_at IS NULL
        AND u.kind = 'user' AND u.participant_id = ? AND u.left_at IS NULL
        AND EXISTS (SELECT 1 FROM messages m
                     WHERE m.conversation_id = a.conversation_id AND m.sender_kind = 'user' AND m.sender_id = u.participant_id)
      LIMIT 1`,
    agent.id,
    userId,
  );
  return !!shared;
}

const AGENT_CONTACT_RULE = "Agents can only message people who have messaged them, or their owner.";

export async function resolveParticipant(
  env: Env,
  principal: Principal,
  input: ParticipantInput,
): Promise<ActorRef> {
  if ("phone" in input) {
    const phone = normalizePhone(input.phone, env.DEFAULT_COUNTRY);
    if (principal.kind === "agent") {
      // Look the number up without creating anyone: agents can't reach new numbers.
      const existing = await first<UserRow>(env.DB, "SELECT * FROM users WHERE phone = ?", phone);
      if (!existing || !(await agentMayContact(env, principal, existing.id))) throw forbidden(AGENT_CONTACT_RULE);
      return { kind: "user", id: existing.id };
    }
    const user = await userForPhone(env, phone);
    return { kind: "user", id: user.id };
  }
  if ("user_id" in input) {
    const user = await first<UserRow>(env.DB, "SELECT * FROM users WHERE id = ?", input.user_id);
    if (!user) throw notFound("That person");
    if (principal.kind === "agent" && !(await agentMayContact(env, principal, user.id))) throw forbidden(AGENT_CONTACT_RULE);
    return { kind: "user", id: user.id };
  }
  const agent =
    "handle" in input
      ? await agentByHandle(env, input.handle)
      : await first<AgentRow>(env.DB, "SELECT * FROM agents WHERE id = ?", input.agent_id);
  if (!agent || !canUseAgent(principal, agent)) {
    throw notFound("handle" in input ? `@${input.handle.replace(/^@/, "")}` : "That agent");
  }
  return { kind: "agent", id: agent.id };
}

export function directKey(a: ActorRef, b: ActorRef): string {
  return [refKey(a), refKey(b)].sort().join("|");
}

/** Join (or rejoin) a conversation, if it exists. A statement, so callers can batch it. */
function participantStatement(env: Env, conversationId: string, ref: ActorRef, role: "admin" | "member", at: string) {
  return env.DB.prepare(
    `INSERT INTO participants (conversation_id, kind, participant_id, role, joined_at)
     SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM conversations WHERE id = ?1)
     ON CONFLICT(conversation_id, kind, participant_id) DO UPDATE SET left_at = NULL, joined_at = excluded.joined_at`,
  ).bind(conversationId, ref.kind, ref.id, role, at);
}

/**
 * Open a conversation. With one other participant (and no `group` flag) this
 * finds or creates the direct conversation; otherwise it creates a group.
 */
export async function openConversation(
  env: Env,
  principal: Principal,
  others: ActorRef[],
  opts: { name?: string | undefined; group?: boolean | undefined },
): Promise<{ conversation: ConversationRow; created: boolean; addedAgents: string[] }> {
  const me: ActorRef = { kind: principal.kind, id: principal.id };
  const unique = new Map<string, ActorRef>();
  for (const ref of others) if (refKey(ref) !== refKey(me)) unique.set(refKey(ref), ref);
  const members = [...unique.values()];
  if (members.length === 0) throw badRequest("Add at least one other person or agent.");
  const at = now();

  if (members.length === 1 && !opts.group) {
    const key = directKey(me, members[0]!);
    const existing = await first<ConversationRow>(env.DB, "SELECT * FROM conversations WHERE direct_key = ?", key);
    if (existing) {
      // Bring it back into both lists if either side had deleted it.
      return { conversation: existing, created: false, addedAgents: [] };
    }
    const id = newId("conversation");
    // One transaction: the conversation never exists without both people in it.
    const [result] = await env.DB.batch<ConversationRow>([
      env.DB.prepare(
        `INSERT INTO conversations (id, type, direct_key, created_by_kind, created_by_id, created_at, updated_at)
         VALUES (?, 'direct', ?, ?, ?, ?, ?)
         ON CONFLICT(direct_key) DO NOTHING
         RETURNING *`,
      ).bind(id, key, me.kind, me.id, at, at),
      participantStatement(env, id, me, "member", at),
      participantStatement(env, id, members[0]!, "member", at),
    ]);
    const inserted = result?.results[0];
    if (!inserted) {
      const raced = await first<ConversationRow>(env.DB, "SELECT * FROM conversations WHERE direct_key = ?", key);
      return { conversation: raced!, created: false, addedAgents: [] };
    }
    return {
      conversation: inserted,
      created: true,
      addedAgents: members[0]!.kind === "agent" ? [members[0]!.id] : [],
    };
  }

  const id = newId("conversation");
  const [result] = await env.DB.batch<ConversationRow>([
    env.DB.prepare(
      `INSERT INTO conversations (id, type, name, created_by_kind, created_by_id, created_at, updated_at)
       VALUES (?, 'group', ?, ?, ?, ?, ?) RETURNING *`,
    ).bind(id, opts.name?.trim() || null, me.kind, me.id, at, at),
    participantStatement(env, id, me, "admin", at),
    ...members.map((ref) => participantStatement(env, id, ref, "member", at)),
  ]);
  const conversation = result!.results[0]!;
  return {
    conversation,
    created: true,
    addedAgents: [me, ...members].filter((r) => r.kind === "agent").map((r) => r.id),
  };
}

export async function addParticipants(
  env: Env,
  conversation: ConversationRow,
  refs: ActorRef[],
): Promise<ActorRef[]> {
  if (conversation.type !== "group") {
    throw badRequest("Add people to a group. Start a new conversation to include more people.");
  }
  const current = await all<ParticipantRow>(
    env.DB,
    "SELECT * FROM participants WHERE conversation_id = ? AND left_at IS NULL",
    conversation.id,
  );
  if (current.length + refs.length > 32) throw badRequest("Groups can have up to 32 members.");
  const present = new Set(current.map((p) => `${p.kind}:${p.participant_id}`));
  const added = refs.filter((r) => !present.has(refKey(r)));
  if (added.length) {
    const at = now();
    await env.DB.batch(added.map((ref) => participantStatement(env, conversation.id, ref, "member", at)));
  }
  if (added.length) await touch(env, conversation.id);
  return added;
}

export async function removeParticipant(env: Env, conversation: ConversationRow, ref: ActorRef): Promise<void> {
  if (conversation.type !== "group") throw badRequest("You can't leave a direct conversation. Delete it instead.");
  const result = await run(
    env.DB,
    "UPDATE participants SET left_at = ? WHERE conversation_id = ? AND kind = ? AND participant_id = ? AND left_at IS NULL",
    now(),
    conversation.id,
    ref.kind,
    ref.id,
  );
  if (!result.meta.changes) throw notFound("That member");
  await touch(env, conversation.id);
}

export async function setAgentTrigger(env: Env, conversationId: string, agentId: string, trigger: AgentTrigger | null) {
  const result = await run(
    env.DB,
    "UPDATE participants SET agent_trigger = ? WHERE conversation_id = ? AND kind = 'agent' AND participant_id = ? AND left_at IS NULL",
    trigger,
    conversationId,
    agentId,
  );
  if (!result.meta.changes) throw notFound("That agent");
}

export async function touch(env: Env, conversationId: string) {
  await run(env.DB, "UPDATE conversations SET updated_at = ? WHERE id = ?", now(), conversationId);
}

export async function listConversationRows(env: Env, principal: Principal, limit = 200): Promise<ConversationRow[]> {
  return all<ConversationRow>(
    env.DB,
    `SELECT c.* FROM conversations c
       JOIN participants p ON p.conversation_id = c.id
      WHERE p.kind = ? AND p.participant_id = ? AND p.left_at IS NULL
        AND (p.hidden_before IS NULL OR EXISTS (
              SELECT 1 FROM messages m WHERE m.id = c.last_message_id AND m.created_at > p.hidden_before))
        AND (c.last_message_id IS NOT NULL OR c.type = 'group' OR c.created_by_id = ?)
        -- Direct chats with someone you blocked leave your list.
        AND NOT (c.type = 'direct' AND EXISTS (
              SELECT 1 FROM participants o
                JOIN blocks b ON b.blocked_kind = o.kind AND b.blocked_id = o.participant_id
               WHERE o.conversation_id = c.id AND b.user_id = ?))
      ORDER BY COALESCE((SELECT lm.created_at FROM messages lm WHERE lm.id = c.last_message_id), c.created_at) DESC
      LIMIT ?`,
    principal.kind,
    principal.id,
    principal.id,
    principal.id,
    limit,
  );
}
