import { describeReaction, type Profile } from "@chatbox/protocol";
import type { MessageReceivedEvent, ReactionEvent } from "@chatbox/sdk";
import type { MessageContent, MessagePart } from "eve/channels";
import type { SessionAuthContext } from "eve/context";

/** What a person or agent is called in a transcript. */
export function displayName(profile: Profile): string {
  if (profile.kind === "agent") return profile.name || `@${profile.handle}`;
  return profile.name || profile.phone || "Someone";
}

/**
 * The auth eve records for a Chatbox sender. `principalId` is the Chatbox id,
 * so eve's steering policy tells people in a group apart.
 */
export function defaultChatboxAuth(profile: Profile): SessionAuthContext {
  const attributes: Record<string, string> = { name: displayName(profile) };
  if (profile.kind === "user" && profile.phone) attributes.phone = profile.phone;
  if (profile.kind === "agent") attributes.handle = profile.handle;
  return {
    authenticator: "chatbox",
    principalType: profile.kind === "agent" ? "chatbox.agent" : "chatbox.user",
    principalId: profile.id,
    attributes,
  };
}

export interface BuiltContent {
  message: MessageContent;
  /** The bare text the person typed, when `message` wraps it (groups). */
  answerText?: string;
}

/**
 * A Chatbox message as eve message content: its text, prefixed with the
 * sender's name in a group, then one file part per attachment.
 */
export function buildMessageContent(event: MessageReceivedEvent): BuiltContent {
  const text = event.message.text ?? "";
  const group = event.conversation.type === "group";
  const wrapped = group && text ? `${displayName(event.sender)}: ${text}` : text;

  const files: MessagePart[] = event.message.attachments.map((media) => ({
    type: "file",
    data: new URL(media.url),
    mediaType: media.content_type,
    ...(media.filename ? { filename: media.filename } : {}),
  }));

  if (files.length === 0) {
    return group && text ? { message: wrapped, answerText: text } : { message: text };
  }
  const parts: MessagePart[] = [];
  if (wrapped) parts.push({ type: "text", text: wrapped });
  else if (group) parts.push({ type: "text", text: `${displayName(event.sender)} sent:` });
  parts.push(...files);
  return group && text ? { message: parts, answerText: text } : { message: parts };
}

/** Context the model sees before a message: who is in the chat and why it heard this. */
export function conversationContext(event: MessageReceivedEvent): string[] {
  const { conversation } = event;
  if (conversation.type !== "group") return [];
  const members = conversation.participants
    .filter((p) => !(p.kind === "agent" && p.id === event.agent_id))
    .map((p) => (p.kind === "agent" ? `${displayName(p.profile)} (AI agent)` : displayName(p.profile)));
  const name = conversation.name ? `“${conversation.name}”` : "a group chat";
  const reason = {
    mention: "You were @mentioned.",
    reply: "Someone replied to one of your messages.",
    all: "You hear every message in this group; reply only when you have something useful to add.",
    direct: "",
  }[event.trigger];
  return [`This is ${name} with ${members.join(", ")}. Messages are prefixed with the sender's name. ${reason}`.trim()];
}

/** iMessage's text form of a tapback: `Tapback: Loved “See you at 7”`. */
export function tapbackText(event: ReactionEvent): string {
  return `Tapback: ${describeReaction(event.reaction, event.message.text, event.type === "reaction.removed")}`;
}
