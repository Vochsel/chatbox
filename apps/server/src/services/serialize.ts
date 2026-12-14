import { filterBlockedSenders, latestVisibleMessage, SENDER_NOT_BLOCKED } from "./blocks";
import type {
  ActorRef,
  Agent,
  Conversation,
  Media,
  Message,
  MessageEffect,
  Participant,
  Profile,
  Reaction,
  User,
} from "@chatbox/protocol";
import type { Principal } from "../env";
import { toMedia, type Ctx } from "./media";
import {
  all,
  IN_LIST,
  list,
  refKey,
  type AgentRow,
  type ConversationRow,
  type MediaRow,
  type MessageRow,
  type ParticipantRow,
  type ReactionRow,
  type UserRow,
} from "./rows";

type Viewer = Pick<Principal, "kind" | "id">;

/**
 * Turns rows into API shapes with a fixed number of queries, however many
 * conversations or messages are asked for.
 */
export class Loader {
  constructor(
    private readonly ctx: Ctx,
    private readonly viewer: Viewer,
  ) {}

  private get db() {
    return this.ctx.env.DB;
  }

  async media(ids: Iterable<string>): Promise<Map<string, Media>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await all<MediaRow>(this.db, `SELECT * FROM media WHERE id IN ${IN_LIST}`, list(unique));
    const out = new Map<string, Media>();
    for (const row of rows) out.set(row.id, await toMedia(this.ctx, row));
    return out;
  }

  async profiles(refs: Iterable<ActorRef>): Promise<Map<string, Profile>> {
    const userIds: string[] = [];
    const agentIds: string[] = [];
    for (const ref of refs) (ref.kind === "user" ? userIds : agentIds).push(ref.id);
    const [users, agents] = await Promise.all([
      userIds.length ? all<UserRow>(this.db, `SELECT * FROM users WHERE id IN ${IN_LIST}`, list(userIds)) : [],
      agentIds.length ? all<AgentRow>(this.db, `SELECT * FROM agents WHERE id IN ${IN_LIST}`, list(agentIds)) : [],
    ]);
    const avatars = await this.media(
      [...users, ...agents].map((r) => r.avatar_media_id).filter((id): id is string => !!id),
    );
    const out = new Map<string, Profile>();
    for (const row of users) out.set(`user:${row.id}`, this.user(row, avatars));
    for (const row of agents) out.set(`agent:${row.id}`, agentProfile(row, avatars));
    for (const id of userIds) if (!out.has(`user:${id}`)) out.set(`user:${id}`, deletedUser(id));
    for (const id of agentIds) if (!out.has(`agent:${id}`)) out.set(`agent:${id}`, deletedAgent(id));
    return out;
  }

  user(row: UserRow, avatars: Map<string, Media>): User {
    return {
      id: row.id,
      kind: "user",
      name: row.name,
      // People see each other's numbers, as in iMessage. Agents never do.
      phone: this.viewer.kind === "user" ? row.phone : null,
      avatar_url: row.avatar_media_id ? (avatars.get(row.avatar_media_id)?.url ?? null) : null,
      registered: row.registered_at !== null,
    };
  }

  async messages(rows: MessageRow[]): Promise<Message[]> {
    if (rows.length === 0) return [];
    const mediaIds = rows.flatMap((r) => (r.unsent_at ? [] : (JSON.parse(r.attachments) as string[])));
    const [media, reactions] = await Promise.all([
      this.media(mediaIds),
      all<ReactionRow>(
        this.db,
        `SELECT * FROM reactions WHERE message_id IN ${IN_LIST} ORDER BY created_at`,
        list(rows.map((r) => r.id)),
      ),
    ]);
    const byMessage = new Map<string, Reaction[]>();
    for (const r of reactions) {
      const entry: Reaction = {
        type: r.type as Reaction["type"],
        emoji: r.emoji || null,
        actor: { kind: r.actor_kind, id: r.actor_id },
        created_at: r.created_at,
      };
      byMessage.set(r.message_id, [...(byMessage.get(r.message_id) ?? []), entry]);
    }
    return rows.map((row) => toMessage(row, media, byMessage.get(row.id) ?? [], this.viewer));
  }

  async message(row: MessageRow): Promise<Message> {
    return (await this.messages([row]))[0]!;
  }

  async conversations(rows: ConversationRow[]): Promise<Conversation[]> {
    if (rows.length === 0) return [];
    const ids = list(rows.map((r) => r.id));
    const lastIds = rows.map((r) => r.last_message_id).filter((id): id is string => !!id);
    const visibleLast = new Map<string, string | null>();
    const [participants, lastRows, unread] = await Promise.all([
      all<ParticipantRow>(
        this.db,
        `SELECT * FROM participants WHERE conversation_id IN ${IN_LIST} AND left_at IS NULL ORDER BY joined_at`,
        ids,
      ),
      lastIds.length ? all<MessageRow>(this.db, `SELECT * FROM messages WHERE id IN ${IN_LIST}`, list(lastIds)) : ([] as MessageRow[]),
      all<{ conversation_id: string; n: number }>(
        this.db,
        `SELECT m.conversation_id, COUNT(*) AS n
           FROM messages m
           JOIN participants p ON p.conversation_id = m.conversation_id AND p.kind = ? AND p.participant_id = ?
          WHERE m.conversation_id IN ${IN_LIST}
            AND (p.last_read_message_id IS NULL OR m.id > p.last_read_message_id)
            AND NOT (m.sender_kind = ? AND m.sender_id = ?)
            AND m.unsent_at IS NULL
            AND (p.hidden_before IS NULL OR m.created_at > p.hidden_before)
            AND ${SENDER_NOT_BLOCKED}
          GROUP BY m.conversation_id`,
        this.viewer.kind,
        this.viewer.id,
        ids,
        this.viewer.kind,
        this.viewer.id,
        this.viewer.id,
      ),
    ]);
    // A preview never shows someone the viewer blocked: use their newest visible message instead.
    if (this.viewer.kind === "user" && lastRows.length) {
      const visible = new Set((await filterBlockedSenders(this.ctx.env, this.viewer.id, lastRows)).map((r) => r.id));
      for (const [i, row] of lastRows.entries()) {
        if (visible.has(row.id)) continue;
        const fallback = await latestVisibleMessage(this.ctx.env, this.viewer.id, row.conversation_id);
        const conversation = rows.find((r) => r.id === row.conversation_id);
        if (conversation) visibleLast.set(conversation.id, fallback?.id ?? null);
        if (fallback) lastRows[i] = fallback;
      }
    }
    const [profiles, photos, lastMessages] = await Promise.all([
      this.profiles(participants.map((p) => ({ kind: p.kind, id: p.participant_id }))),
      this.media(rows.map((r) => r.photo_media_id).filter((id): id is string => !!id)),
      this.messages(lastRows),
    ]);
    const lastById = new Map(lastMessages.map((m) => [m.id, m]));
    const unreadBy = new Map(unread.map((u) => [u.conversation_id, u.n]));

    return rows.map((row) => {
      const members = participants.filter((p) => p.conversation_id === row.id);
      const mine = members.find((p) => p.kind === this.viewer.kind && p.participant_id === this.viewer.id);
      const lastId = visibleLast.has(row.id) ? visibleLast.get(row.id) : row.last_message_id;
      const last = lastId ? (lastById.get(lastId) ?? null) : null;
      const hidden = mine?.hidden_before && last && last.created_at <= mine.hidden_before;
      return {
        id: row.id,
        type: row.type,
        name: row.name,
        photo_url: row.photo_media_id ? (photos.get(row.photo_media_id)?.url ?? null) : null,
        participants: members.map(
          (p): Participant => ({
            kind: p.kind,
            id: p.participant_id,
            role: p.role,
            joined_at: p.joined_at,
            last_read_message_id: p.last_read_message_id,
            last_read_at: p.last_read_at,
            trigger: p.kind === "agent" ? effectiveTrigger(row, p, profiles) : null,
            profile: profiles.get(`${p.kind}:${p.participant_id}`)!,
          }),
        ),
        last_message: hidden ? null : last,
        unread_count: unreadBy.get(row.id) ?? 0,
        settings: {
          pinned: mine?.pinned === 1,
          muted_until: mine?.muted_until ?? null,
        },
        max_agent_streak: row.max_agent_streak,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });
  }

  async conversation(row: ConversationRow): Promise<Conversation> {
    return (await this.conversations([row]))[0]!;
  }
}

export function effectiveTrigger(
  conversation: Pick<ConversationRow, "type">,
  participant: Pick<ParticipantRow, "agent_trigger" | "kind" | "participant_id">,
  profiles: Map<string, Profile>,
): "all" | "mentions" | "none" {
  if (participant.agent_trigger) return participant.agent_trigger;
  if (conversation.type === "direct") return "all";
  const profile = profiles.get(`agent:${participant.participant_id}`);
  return profile?.kind === "agent" ? profile.group_trigger : "mentions";
}

export function agentProfile(row: AgentRow, avatars: Map<string, Media>): Agent {
  return {
    id: row.id,
    kind: "agent",
    handle: row.handle,
    name: row.name,
    description: row.description,
    avatar_url: row.avatar_media_id ? (avatars.get(row.avatar_media_id)?.url ?? null) : null,
    public: row.public === 1,
    group_trigger: row.group_trigger,
  };
}

function deletedUser(id: string): User {
  return { id, kind: "user", name: "Deleted Account", phone: null, avatar_url: null, registered: false };
}

function deletedAgent(id: string): Agent {
  return {
    id,
    kind: "agent",
    handle: "deleted",
    name: "Deleted Agent",
    description: null,
    avatar_url: null,
    public: false,
    group_trigger: "none",
  };
}

export function toMessage(
  row: MessageRow,
  media: Map<string, Media>,
  reactions: Reaction[],
  viewer?: Viewer,
): Message {
  // Metadata is the sender's own bookkeeping: nobody else sees it.
  const ownMessage = viewer?.kind === row.sender_kind && viewer.id === row.sender_id;
  const unsent = row.unsent_at !== null;
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    sender: { kind: row.sender_kind, id: row.sender_id },
    text: unsent ? null : row.text,
    attachments: unsent
      ? []
      : (JSON.parse(row.attachments) as string[]).map((id) => media.get(id)).filter((m): m is Media => !!m),
    reply_to_id: row.reply_to_id,
    effect: row.effect as MessageEffect | null,
    mentions: JSON.parse(row.mentions) as ActorRef[],
    reactions: unsent ? [] : reactions,
    client_id: row.client_id,
    metadata: ownMessage && row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
    streaming: row.streaming === 1,
    edited_at: row.edited_at,
    unsent_at: row.unsent_at,
    created_at: row.created_at,
  };
}

export { refKey };
