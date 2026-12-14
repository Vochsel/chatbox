import type { Media, Profile } from "@chatbox/protocol";
import type { MessageReceivedEvent } from "@chatbox/sdk";
import type { ImageContent, TextContent, UserMessage } from "@earendil-works/pi-ai";

/** What pi takes as a user message: text, or text and images. */
export type PiInput = UserMessage["content"];

export interface InputOptions {
  /** Send images to the model as images. Turn off for text-only models. Default true. */
  images?: boolean;
  /** Larger images reach the model as a link instead. Default 5 MB. */
  maxImageBytes?: number;
  fetch?: typeof fetch;
}

export function displayName(profile: Profile): string {
  if (profile.kind === "agent") return profile.name || `@${profile.handle}`;
  return profile.name || profile.phone || "Someone";
}

function describeAttachment(media: Media): string {
  if (media.voice_note) {
    const seconds = media.duration_ms ? `, ${Math.round(media.duration_ms / 1000)}s` : "";
    return `[Voice note${seconds}: ${media.url}]`;
  }
  const name = media.filename ?? media.kind;
  return `[Attachment: ${name} (${media.content_type}, ${media.size} bytes): ${media.url}]`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function loadImage(media: Media, options: InputOptions): Promise<ImageContent | null> {
  if (media.size > (options.maxImageBytes ?? 5 * 1024 * 1024)) return null;
  try {
    const response = await (options.fetch ?? fetch)(media.url);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { type: "image", data: toBase64(bytes), mimeType: media.content_type };
  } catch {
    return null;
  }
}

/**
 * A Chatbox message as pi input. In a group the text reads `Name: message`.
 * Images become image parts; other files, and images that can't be loaded,
 * become a line with their (signed) URL.
 */
export async function messageToInput(event: MessageReceivedEvent, options: InputOptions = {}): Promise<PiInput> {
  const { message, conversation, sender } = event;
  const lines: string[] = [];
  if (message.text) lines.push(message.text);

  const images: ImageContent[] = [];
  for (const media of message.attachments) {
    const image = media.kind === "image" && options.images !== false ? await loadImage(media, options) : null;
    if (image) images.push(image);
    else lines.push(describeAttachment(media));
  }

  let text = lines.join("\n");
  if (conversation.type === "group") text = `${displayName(sender)}: ${text || "(sent an image)"}`;
  if (images.length === 0) return text;
  const parts: (TextContent | ImageContent)[] = [];
  if (text) parts.push({ type: "text", text });
  parts.push(...images);
  return parts;
}
