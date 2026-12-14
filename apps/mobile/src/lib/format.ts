import { type Conversation, type Message, type Participant, type Profile } from "@chatbox/protocol";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";

export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const parsed = parsePhoneNumberFromString(phone);
  if (!parsed) return phone;
  return parsed.country === "US" || parsed.country === "CA" ? parsed.formatNational() : parsed.formatInternational();
}

export function displayName(profile: Profile | undefined | null): string {
  if (!profile) return "Unknown";
  if (profile.kind === "agent") return profile.name;
  return profile.name ?? (formatPhone(profile.phone) || "Unknown");
}

export function firstName(profile: Profile | undefined | null): string {
  if (!profile) return "Someone";
  if (profile.kind === "agent") return profile.name;
  return profile.name?.split(" ")[0] ?? (formatPhone(profile.phone) || "Someone");
}

export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
}

export function others(conversation: Conversation, meId: string | undefined): Participant[] {
  return conversation.participants.filter((p) => !(p.kind === "user" && p.id === meId));
}

export function conversationTitle(conversation: Conversation, meId: string | undefined): string {
  if (conversation.name) return conversation.name;
  const rest = others(conversation, meId);
  if (rest.length === 0) return "Just You";
  if (conversation.type === "direct" || rest.length === 1) return displayName(rest[0]!.profile);
  const names = rest.map((p) => firstName(p.profile));
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} & ${names[2]}`;
  return `${names[0]}, ${names[1]} & ${names.length - 2} others`;
}

export function profileFor(conversation: Conversation | undefined, actor: { kind: string; id: string }): Profile | undefined {
  return conversation?.participants.find((p) => p.kind === actor.kind && p.id === actor.id)?.profile;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function daysAgo(date: Date, now = new Date()): number {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(now) - start(date)) / 86_400_000);
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** The time on the right of a row in the conversation list. */
export function listTimestamp(iso: string): string {
  const date = new Date(iso);
  const days = daysAgo(date);
  if (days <= 0) return formatTime(iso);
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: "long" });
  return date.toLocaleDateString(undefined, { year: "2-digit", month: "numeric", day: "numeric" });
}

/** The centered header between messages, e.g. "Today 9:41 AM". */
export function chatTimestamp(iso: string): { day: string; time: string } {
  const date = new Date(iso);
  const days = daysAgo(date);
  const time = formatTime(iso);
  if (days <= 0) return { day: "Today", time };
  if (days === 1) return { day: "Yesterday", time };
  if (days < 7) return { day: date.toLocaleDateString(undefined, { weekday: "long" }), time };
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return {
    day: date.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
    }),
    time: `at ${time}`,
  };
}

export function isSameDay(a: string, b: string): boolean {
  return sameDay(new Date(a), new Date(b));
}

export function formatDuration(ms: number | null | undefined): string {
  const total = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** One line of a message, for the conversation list, replies and notifications. */
export function messagePreview(message: Message | null, conversation?: Conversation, meId?: string): string {
  if (!message) return "";
  const mine = message.sender.kind === "user" && message.sender.id === meId;
  if (message.unsent_at) return mine ? "You unsent a message." : `${firstName(profileFor(conversation, message.sender))} unsent a message.`;
  const prefix =
    conversation?.type === "group" && !mine && message.sender
      ? `${firstName(profileFor(conversation, message.sender))}: `
      : "";
  if (message.text) return prefix + message.text.replace(/\s+/g, " ").trim();
  const first = message.attachments[0];
  if (!first) return prefix + (message.streaming ? "…" : "");
  const count = message.attachments.length;
  if (first.voice_note) return `${prefix}Audio Message`;
  switch (first.kind) {
    case "image":
      return prefix + (count > 1 ? `${count} Photos` : "Photo");
    case "video":
      return prefix + (count > 1 ? `${count} Videos` : "Video");
    case "audio":
      return `${prefix}Audio`;
    default:
      return `${prefix}Attachment: ${first.filename ?? "1 File"}`;
  }
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;

export function findUrls(text: string): string[] {
  return text.match(URL_PATTERN) ?? [];
}

export type TextPart = { text: string; kind: "text" | "url" | "mention" };

/** Splits message text into plain runs, links and @mentions. */
export function textParts(text: string): TextPart[] {
  const pattern = /(\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|((?<![\w@])@[a-z0-9][a-z0-9_-]{1,31})/gi;
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index), kind: "text" });
    parts.push({ text: match[0], kind: match[1] ? "url" : "mention" });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), kind: "text" });
  return parts;
}

/** Messages of only one to three emoji are shown large, without a bubble. */
export function isBigEmoji(text: string | null): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 24) return false;
  if (!/^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(trimmed)) return false;
  if (/^[\d#*\s]+$/.test(trimmed)) return false;
  const segments =
    typeof Intl !== "undefined" && "Segmenter" in Intl
      ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed.replace(/\s/g, ""))].length
      : Array.from(trimmed.replace(/\s/g, "")).length;
  return segments <= 3;
}
