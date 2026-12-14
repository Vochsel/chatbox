import {
  EVENT_ID_HEADER,
  EVENT_TYPE_HEADER,
  SIGNATURE_HEADER,
  WebhookEvent,
  type WebhookReply,
} from "@chatbox/protocol";
import { WebhookVerificationError } from "./errors";

export { EVENT_ID_HEADER, EVENT_TYPE_HEADER, SIGNATURE_HEADER };

export type MessageReceivedEvent = Extract<WebhookEvent, { type: "message.received" }>;
export type MessageUpdatedEvent = Extract<WebhookEvent, { type: "message.updated" }>;
export type ReactionEvent = Extract<WebhookEvent, { type: "reaction.added" | "reaction.removed" }>;

const encoder = new TextEncoder();

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  let hex = "";
  for (const byte of signature) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * The `chatbox-signature` header value for a body:
 * `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`.
 */
export async function signWebhook(
  body: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

export interface VerifyOptions {
  /** Reject events signed longer ago than this. Default 300 (5 minutes). */
  toleranceSeconds?: number;
  /** The current time, in milliseconds. For tests. */
  now?: number | Date;
  /** Check the body against the full `WebhookEvent` schema. Default false. */
  validate?: boolean;
}

/**
 * Check a webhook's signature and age, then parse it. Pass the raw request
 * body exactly as received: re-serialized JSON will not verify.
 *
 * @throws WebhookVerificationError
 */
export async function verifyWebhook(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options: VerifyOptions = {},
): Promise<WebhookEvent> {
  if (!secret) throw new WebhookVerificationError("No webhook secret configured.");
  if (!signatureHeader) throw new WebhookVerificationError(`Missing ${SIGNATURE_HEADER} header.`);

  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === "t") timestamp = Number(value);
    else if (key === "v1") signatures.push(value.toLowerCase());
  }
  if (timestamp === undefined || !Number.isFinite(timestamp) || signatures.length === 0) {
    throw new WebhookVerificationError("Malformed signature header.");
  }

  const nowMs = options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
  const tolerance = options.toleranceSeconds ?? 300;
  if (Math.abs(nowMs / 1000 - timestamp) > tolerance) {
    throw new WebhookVerificationError("Webhook timestamp is outside the tolerance window.");
  }

  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  if (!signatures.some((candidate) => timingSafeEqual(candidate, expected))) {
    throw new WebhookVerificationError("Webhook signature does not match.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new WebhookVerificationError("Webhook body is not JSON.");
  }
  if (options.validate) {
    const result = WebhookEvent.safeParse(parsed);
    if (!result.success) throw new WebhookVerificationError(`Unexpected webhook body: ${result.error.message}`);
    return result.data;
  }
  if (typeof parsed !== "object" || parsed === null || typeof (parsed as { type?: unknown }).type !== "string") {
    throw new WebhookVerificationError("Webhook body has no event type.");
  }
  return parsed as WebhookEvent;
}

/** A string is shorthand for one text reply. */
export type ReplyLike = string | WebhookReply | null | undefined | void;

type Handler<E> = (event: E, request: Request) => ReplyLike | Promise<ReplyLike>;

export interface WebhookHandlerOptions {
  /** The agent's webhook secret (`whsec_…`), or a function that returns it. */
  secret: string | (() => string | Promise<string>);
  /** A `message.received` event. Return a reply to answer inline. */
  onMessage?: Handler<MessageReceivedEvent>;
  /** A tapback added to or removed from one of the agent's messages. */
  onReaction?: Handler<ReactionEvent>;
  /** Any event the handlers above don't take. */
  onEvent?: Handler<WebhookEvent>;
  toleranceSeconds?: number;
}

function toReply(value: ReplyLike): WebhookReply | null {
  if (value == null) return null;
  if (typeof value === "string") return value ? { messages: [{ text: value }] } : null;
  return value;
}

/**
 * A fetch-style handler for your webhook endpoint. It verifies the
 * signature (401 if it fails), dispatches the event, and sends any reply
 * you return inline. A handler that throws answers 500, so Chatbox retries.
 *
 * ```ts
 * export default {
 *   fetch: createWebhookHandler({
 *     secret: env.CHATBOX_WEBHOOK_SECRET,
 *     onMessage: (event) => `You said: ${event.message.text}`,
 *   }),
 * };
 * ```
 */
export function createWebhookHandler(options: WebhookHandlerOptions): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
    }
    const body = await request.text();
    const secret = typeof options.secret === "function" ? await options.secret() : options.secret;

    let event: WebhookEvent;
    try {
      event = await verifyWebhook(body, request.headers.get(SIGNATURE_HEADER), secret, {
        toleranceSeconds: options.toleranceSeconds,
      });
    } catch (error) {
      if (error instanceof WebhookVerificationError) {
        return Response.json({ error: { code: "invalid_signature", message: error.message } }, { status: 401 });
      }
      throw error;
    }

    let result: ReplyLike;
    try {
      if (event.type === "message.received" && options.onMessage) {
        result = await options.onMessage(event, request);
      } else if ((event.type === "reaction.added" || event.type === "reaction.removed") && options.onReaction) {
        result = await options.onReaction(event, request);
      } else if (options.onEvent) {
        result = await options.onEvent(event, request);
      }
    } catch (error) {
      console.error(`Chatbox webhook ${event.id} (${event.type}) failed:`, error);
      return Response.json({ error: { code: "handler_failed", message: "The webhook handler failed." } }, { status: 500 });
    }

    const reply = toReply(result);
    return reply ? Response.json(reply) : new Response(null, { status: 204 });
  };
}
