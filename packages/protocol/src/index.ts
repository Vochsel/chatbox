/**
 * Chatbox wire protocol.
 *
 * One set of shapes shared by the API server, the TypeScript SDK, the agent
 * adapters and the mobile app. Everything on the wire is snake_case JSON.
 */
import { z } from "zod";

export * from "./tapbacks";
export * from "./ids";

import { TAPBACKS } from "./tapbacks";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** ISO-8601 timestamp string. */
export const Timestamp = z.string();

export const ParticipantKind = z.enum(["user", "agent"]);
export type ParticipantKind = z.infer<typeof ParticipantKind>;

/** A reference to whoever did something: a person or an agent. */
export const ActorRef = z.object({
  kind: ParticipantKind,
  id: z.string(),
});
export type ActorRef = z.infer<typeof ActorRef>;

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export const MediaKind = z.enum(["image", "video", "audio", "file"]);
export type MediaKind = z.infer<typeof MediaKind>;

export const Media = z.object({
  id: z.string(),
  kind: MediaKind,
  content_type: z.string(),
  size: z.number().int().nonnegative(),
  filename: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  duration_ms: z.number().int().nullable(),
  /** Normalised 0..1 amplitude samples, for audio waveforms. */
  waveform: z.array(z.number()).nullable(),
  /** A recorded voice note (shown as a waveform bubble), not an audio file. */
  voice_note: z.boolean(),
  /** Signed, time-limited download URL. Supports HTTP Range requests. */
  url: z.string(),
  created_at: Timestamp,
});
export type Media = z.infer<typeof Media>;

export function mediaKindFor(contentType: string): MediaKind {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  return "file";
}

// ---------------------------------------------------------------------------
// People and agents
// ---------------------------------------------------------------------------

export const User = z.object({
  id: z.string(),
  kind: z.literal("user"),
  name: z.string().nullable(),
  /** E.164. Only present for yourself and people you share a conversation with. */
  phone: z.string().nullable(),
  avatar_url: z.string().nullable(),
  /** False for a number someone texted that has not signed up yet. */
  registered: z.boolean(),
});
export type User = z.infer<typeof User>;

export const AgentTrigger = z.enum(["all", "mentions", "none"]);
export type AgentTrigger = z.infer<typeof AgentTrigger>;

export const Agent = z.object({
  id: z.string(),
  kind: z.literal("agent"),
  handle: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  avatar_url: z.string().nullable(),
  /** Anyone can find and message a public agent. Private agents only their owner. */
  public: z.boolean(),
  /** What the agent hears in group chats unless a member overrides it. */
  group_trigger: AgentTrigger,
});
export type Agent = z.infer<typeof Agent>;

/** An agent as its owner sees it: includes delivery settings. */
export const OwnedAgent = Agent.extend({
  owner_user_id: z.string(),
  webhook_url: z.string().nullable(),
  created_at: Timestamp,
});
export type OwnedAgent = z.infer<typeof OwnedAgent>;

/** Returned once, when an agent is created or a key is rotated. */
export const AgentCredentials = z.object({
  api_key: z.string(),
  webhook_secret: z.string(),
});
export type AgentCredentials = z.infer<typeof AgentCredentials>;

export const Profile = z.discriminatedUnion("kind", [User, Agent]);
export type Profile = z.infer<typeof Profile>;

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export const ConversationType = z.enum(["direct", "group"]);
export type ConversationType = z.infer<typeof ConversationType>;

export const Participant = z.object({
  kind: ParticipantKind,
  id: z.string(),
  role: z.enum(["admin", "member"]),
  joined_at: Timestamp,
  /** Last message this participant has read, for read receipts. */
  last_read_message_id: z.string().nullable(),
  last_read_at: Timestamp.nullable(),
  /** Agents only: what this agent hears in this conversation. */
  trigger: AgentTrigger.nullable(),
  profile: Profile,
});
export type Participant = z.infer<typeof Participant>;

export const ConversationSettings = z.object({
  pinned: z.boolean(),
  muted_until: Timestamp.nullable(),
});
export type ConversationSettings = z.infer<typeof ConversationSettings>;

export const MessageEffect = z.enum([
  "slam",
  "loud",
  "gentle",
  "invisible_ink",
  "echo",
  "spotlight",
  "balloons",
  "confetti",
  "love",
  "lasers",
  "fireworks",
  "celebration",
]);
export type MessageEffect = z.infer<typeof MessageEffect>;

export const Reaction = z.object({
  /** One of the standard tapbacks, or "emoji". */
  type: z.enum([...TAPBACKS, "emoji"]),
  /** The emoji, for `type: "emoji"`. */
  emoji: z.string().nullable(),
  actor: ActorRef,
  created_at: Timestamp,
});
export type Reaction = z.infer<typeof Reaction>;

export const Message = z.object({
  id: z.string(),
  conversation_id: z.string(),
  sender: ActorRef,
  text: z.string().nullable(),
  attachments: z.array(Media),
  reply_to_id: z.string().nullable(),
  effect: MessageEffect.nullable(),
  /** Mentioned participants, e.g. "@weather what's it like?". */
  mentions: z.array(ActorRef),
  reactions: z.array(Reaction),
  /** The client's own id for the message, so a retried send is not doubled. */
  client_id: z.string().nullable(),
  /** Arbitrary JSON an agent attached, e.g. its run id. Never shown. */
  metadata: z.record(z.string(), z.unknown()).nullable(),
  /** An agent is still writing this message (streamed with edits). */
  streaming: z.boolean(),
  edited_at: Timestamp.nullable(),
  unsent_at: Timestamp.nullable(),
  created_at: Timestamp,
});
export type Message = z.infer<typeof Message>;

export const Conversation = z.object({
  id: z.string(),
  type: ConversationType,
  /** Group name. Direct conversations take the other person's name. */
  name: z.string().nullable(),
  photo_url: z.string().nullable(),
  participants: z.array(Participant),
  last_message: Message.nullable(),
  unread_count: z.number().int().nonnegative(),
  /** Your own settings for this conversation. Agents get defaults. */
  settings: ConversationSettings,
  /**
   * Agent-to-agent safety valve: after this many agent messages in a row with
   * no human message, agents stop hearing each other until a person writes.
   * 0 turns the limit off.
   */
  max_agent_streak: z.number().int().nonnegative(),
  created_at: Timestamp,
  updated_at: Timestamp,
});
export type Conversation = z.infer<typeof Conversation>;

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** Who to add to a conversation: a phone number, an agent @handle, or an id. */
export const ParticipantInput = z.union([
  z.object({ phone: z.string().min(3) }),
  z.object({ handle: z.string().min(1) }),
  z.object({ user_id: z.string() }),
  z.object({ agent_id: z.string() }),
]);
export type ParticipantInput = z.infer<typeof ParticipantInput>;

export const AttachmentInput = z.union([
  /** A file already uploaded with `POST /v1/media`. */
  z.object({ media_id: z.string() }),
  /** A public URL. The server downloads and stores it, so it never expires. */
  z.object({
    url: z.string().url(),
    filename: z.string().optional(),
    voice_note: z.boolean().optional(),
  }),
]);
export type AttachmentInput = z.infer<typeof AttachmentInput>;

export const SendMessageInput = z
  .object({
    text: z.string().max(20_000).optional(),
    attachments: z.array(AttachmentInput).max(20).optional(),
    reply_to_id: z.string().optional(),
    effect: MessageEffect.optional(),
    client_id: z.string().max(128).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    /** Agents: the message will be completed with edits (token streaming). */
    streaming: z.boolean().optional(),
  })
  .refine((v) => (v.text && v.text.length > 0) || (v.attachments && v.attachments.length > 0) || v.streaming, {
    message: "A message needs text or at least one attachment.",
  });
export type SendMessageInput = z.infer<typeof SendMessageInput>;

/**
 * SendBlue/Twilio-style one-shot send: name the recipient, and the server
 * finds or opens the direct conversation.
 */
export const QuickSendInput = z.object({
  /** A phone number, an @handle, or a conversation id (cnv_…). */
  to: z.string().min(1),
  text: z.string().max(20_000).optional(),
  attachments: z.array(AttachmentInput).max(20).optional(),
  /** Shorthand for one URL attachment, as in SendBlue and Twilio. */
  media_url: z.string().url().optional(),
  reply_to_id: z.string().optional(),
  effect: MessageEffect.optional(),
  client_id: z.string().max(128).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).refine((v) => (v.text && v.text.length > 0) || (v.attachments && v.attachments.length > 0) || v.media_url, {
  message: "Send text, attachments or a media_url.",
});
export type QuickSendInput = z.infer<typeof QuickSendInput>;

export const EditMessageInput = z.object({
  text: z.string().max(20_000),
  /** Agents: false while still streaming, true (default) when done. */
  done: z.boolean().optional(),
});
export type EditMessageInput = z.infer<typeof EditMessageInput>;

export const ReactInput = z.object({
  /** A standard tapback name, or any single emoji. */
  type: z.string().min(1).max(32),
});
export type ReactInput = z.infer<typeof ReactInput>;

export const CreateConversationInput = z.object({
  participants: z.array(ParticipantInput).min(1).max(32),
  /** Group name. Ignored for a direct conversation. */
  name: z.string().max(100).optional(),
  /** Force a group even with one other participant. */
  group: z.boolean().optional(),
  /** Optional first message. */
  message: SendMessageInput.optional(),
});
export type CreateConversationInput = z.infer<typeof CreateConversationInput>;

export const UpdateConversationInput = z.object({
  name: z.string().max(100).nullable().optional(),
  photo_media_id: z.string().nullable().optional(),
  max_agent_streak: z.number().int().min(0).max(1000).optional(),
});
export type UpdateConversationInput = z.infer<typeof UpdateConversationInput>;

export const UpdateConversationSettingsInput = z.object({
  pinned: z.boolean().optional(),
  muted_until: Timestamp.nullable().optional(),
});

export const TypingInput = z.object({ state: z.enum(["start", "stop"]) });

export const ReadInput = z.object({ message_id: z.string().optional() });

export const CreateAgentInput = z.object({
  handle: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i, "Letters, numbers, - and _ only."),
  name: z.string().min(1).max(64),
  description: z.string().max(500).optional(),
  webhook_url: z.string().url().nullable().optional(),
  avatar_media_id: z.string().nullable().optional(),
  public: z.boolean().optional(),
  group_trigger: AgentTrigger.optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInput>;

export const UpdateAgentInput = CreateAgentInput.partial().omit({ handle: true });
export type UpdateAgentInput = z.infer<typeof UpdateAgentInput>;

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

export const ReportReason = z.enum(["spam", "harassment", "inappropriate", "impersonation", "other"]);
export type ReportReason = z.infer<typeof ReportReason>;

export const ReportInput = z
  .object({
    conversation_id: z.string(),
    /** The message being reported. Its sender is the subject unless `subject` says otherwise. */
    message_id: z.string().optional(),
    /** The person or agent being reported. Defaults to the message's sender, or the other side of a direct chat. */
    subject: ActorRef.optional(),
    reason: ReportReason,
    note: z.string().max(1000).optional(),
    /** Also block the subject. */
    block: z.boolean().optional(),
  })
  .strict();
export type ReportInput = z.infer<typeof ReportInput>;

export const Report = z.object({
  id: z.string(),
  conversation_id: z.string(),
  message_id: z.string().nullable(),
  subject: ActorRef,
  reason: ReportReason,
  blocked: z.boolean(),
  created_at: Timestamp,
});
export type Report = z.infer<typeof Report>;

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const OtpStartInput = z.object({ phone: z.string().min(3) });
export const OtpStartResult = z.object({
  phone: z.string(),
  /** Seconds until a new code can be requested. */
  retry_after: z.number().int(),
  /** Only in local development with the console provider. */
  dev_code: z.string().optional(),
});
export type OtpStartResult = z.infer<typeof OtpStartResult>;

export const OtpVerifyInput = z.object({
  phone: z.string().min(3),
  code: z.string().min(4).max(10),
  device_name: z.string().max(100).optional(),
});

export const Session = z.object({
  access_token: z.string(),
  /** Seconds. */
  expires_in: z.number().int(),
  refresh_token: z.string(),
  user: User,
  /** True on the first sign-in, so the app can ask for a name and photo. */
  new_user: z.boolean(),
});
export type Session = z.infer<typeof Session>;

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export const MessagePage = z.object({
  messages: z.array(Message),
  /** Pass as `before` to read older messages. Null at the start. */
  next_before: z.string().nullable(),
  /** When reading with `after`: pass as `after` to read the next newer page. Null once caught up. */
  next_after: z.string().nullable(),
});
export type MessagePage = z.infer<typeof MessagePage>;

// ---------------------------------------------------------------------------
// Realtime (app WebSocket) events
// ---------------------------------------------------------------------------

export const RealtimeEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), user_id: z.string() }),
  z.object({ type: z.literal("message.created"), message: Message }),
  z.object({ type: z.literal("message.updated"), message: Message }),
  z.object({
    type: z.literal("typing"),
    conversation_id: z.string(),
    actor: ActorRef,
    state: z.enum(["start", "stop"]),
  }),
  z.object({
    type: z.literal("read"),
    conversation_id: z.string(),
    actor: ActorRef,
    message_id: z.string(),
    read_at: Timestamp,
  }),
  z.object({ type: z.literal("conversation.updated"), conversation: Conversation }),
  z.object({ type: z.literal("conversation.removed"), conversation_id: z.string() }),
  z.object({ type: z.literal("pong") }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEvent>;

/** What the app sends up its WebSocket. */
export const RealtimeClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping") }),
  /** Which conversation is on screen, so its messages don't also buzz the phone. */
  z.object({
    type: z.literal("presence"),
    state: z.enum(["active", "background"]),
    conversation_id: z.string().nullable(),
  }),
  z.object({
    type: z.literal("typing"),
    conversation_id: z.string(),
    state: z.enum(["start", "stop"]),
  }),
]);
export type RealtimeClientMessage = z.infer<typeof RealtimeClientMessage>;

// ---------------------------------------------------------------------------
// Agent webhooks
// ---------------------------------------------------------------------------

/** Why an agent was sent a message. */
export const TriggerReason = z.enum([
  /** A direct (one-to-one) conversation: every message. */
  "direct",
  /** The agent was @mentioned. */
  "mention",
  /** Someone replied to one of the agent's messages. */
  "reply",
  /** The agent hears every message in this group. */
  "all",
]);
export type TriggerReason = z.infer<typeof TriggerReason>;

const WebhookBase = z.object({
  /** Unique per event; retries reuse it. Use it to deduplicate. */
  id: z.string(),
  agent_id: z.string(),
  created_at: Timestamp,
});

export const WebhookEvent = z.discriminatedUnion("type", [
  WebhookBase.extend({
    type: z.literal("message.received"),
    conversation: Conversation,
    message: Message,
    sender: Profile,
    trigger: TriggerReason,
    /** Agent messages in a row before this one, with no human message. */
    agent_streak: z.number().int(),
  }),
  WebhookBase.extend({
    type: z.literal("message.updated"),
    conversation: Conversation,
    message: Message,
  }),
  WebhookBase.extend({
    type: z.enum(["reaction.added", "reaction.removed"]),
    conversation: Conversation,
    message: Message,
    reaction: Reaction,
    actor: Profile,
  }),
  WebhookBase.extend({
    type: z.literal("message.read"),
    conversation: Conversation,
    message_id: z.string(),
    actor: Profile,
  }),
  WebhookBase.extend({
    type: z.enum(["conversation.created", "conversation.updated"]),
    conversation: Conversation,
  }),
  WebhookBase.extend({
    type: z.literal("participant.removed"),
    conversation: Conversation,
    participant: ActorRef,
  }),
  WebhookBase.extend({ type: z.literal("ping") }),
]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;
export type WebhookEventType = WebhookEvent["type"];

/**
 * An agent may answer a `message.received` webhook inline, like TwiML:
 * respond 200 with this JSON and the messages are sent as the agent's reply.
 */
export const WebhookReply = z.object({
  messages: z.array(SendMessageInput).max(10).optional(),
  /** A tapback on the message that triggered the webhook. */
  reaction: z.string().optional(),
  /** Show the typing indicator (for a reply that will arrive later by API). */
  typing: z.boolean().optional(),
});
export type WebhookReply = z.infer<typeof WebhookReply>;

export const SIGNATURE_HEADER = "chatbox-signature";
export const EVENT_ID_HEADER = "chatbox-event-id";
export const EVENT_TYPE_HEADER = "chatbox-event-type";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;
