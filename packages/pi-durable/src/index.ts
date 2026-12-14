import { SIGNATURE_HEADER, type Conversation, type WebhookEvent } from "@chatbox/protocol";
import {
  Chatbox,
  verifyWebhook,
  WebhookVerificationError,
  type MessageReceivedEvent,
} from "@chatbox/sdk";
import type { PiHarness, PiSessionId, PiWhenBusy } from "agents/harness/pi";
import { messageToInput, type PiInput } from "./input";

export { displayName, messageToInput, type InputOptions, type PiInput } from "./input";

type Awaitable<T> = T | Promise<T>;

/** The storage calls the bridge makes: a Durable Object's `ctx.storage` fits. */
export interface BridgeStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

/** A reply the bridge still owes: kept until it is posted, so eviction can't lose it. */
export interface PendingReply {
  operationId: string;
  conversationId: string;
  sessionId: PiSessionId;
  messageId: string;
}

export interface ChatboxPiBridgeOptions {
  harness: PiHarness;
  /** The Durable Object's `ctx.storage`. */
  storage: BridgeStorage;
  apiKey: string;
  webhookSecret: string;
  baseUrl: string;
  /** The Durable Object's `ctx.waitUntil`, to finish replies after the webhook is answered. */
  waitUntil?: (task: Promise<unknown>) => void;
  /**
   * The pi session a conversation uses. Return undefined for the default: a
   * session of its own, created on the conversation's first message.
   */
  sessionFor?: (conversation: Conversation) => Awaitable<PiSessionId | undefined>;
  /** Build pi's input yourself. Return null to ignore the message. */
  formatInput?: (event: MessageReceivedEvent) => Awaitable<PiInput | null>;
  /** A message that arrives mid-run: `followUp` (default) answers it after, `steer` joins the run. */
  whenBusy?: PiWhenBusy;
  /** Send images to the model as images. Turn off for text-only models. Default true. */
  images?: boolean;
  /** Show the typing bubble while pi works. Default true. */
  typing?: boolean;
  /** Mark messages read when they arrive. Default true. */
  markRead?: boolean;
  /** Webhook events other than `message.received`. */
  onEvent?: (event: WebhookEvent) => Awaitable<void>;
  fetch?: typeof fetch;
}

const SESSION_PREFIX = "chatbox:session:";
const PENDING_PREFIX = "chatbox:pending:";
/** The server clears a typing bubble after 60 s, so keep it alive while pi works. */
const TYPING_REFRESH_MS = 45_000;

/**
 * Connects a Durable Object running Cloudflare's `PiHarness` to Chatbox. Each
 * conversation gets its own pi session; each message is submitted durably,
 * keyed by its webhook event id, and pi's answer is posted back as the reply.
 *
 * ```ts
 * bridge = new ChatboxPiBridge({ harness: this.harness, storage: this.ctx.storage, … });
 * fetch(request) { return this.bridge.handleWebhook(request); }
 * ```
 */
export class ChatboxPiBridge {
  readonly client: Chatbox;
  readonly #options: ChatboxPiBridgeOptions;
  readonly #waiting = new Set<string>();
  readonly #creating = new Map<string, Promise<PiSessionId>>();
  readonly #lastReply = new Map<string, string>();

  constructor(options: ChatboxPiBridgeOptions) {
    this.#options = options;
    this.client = new Chatbox({ apiKey: options.apiKey, baseUrl: options.baseUrl, fetch: options.fetch });
  }

  /** Verify a Chatbox webhook, submit its message to pi, and answer 204 at once. */
  async handleWebhook(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
    const raw = await request.text();
    let event: WebhookEvent;
    try {
      event = await verifyWebhook(raw, request.headers.get(SIGNATURE_HEADER), this.#options.webhookSecret);
    } catch (error) {
      if (!(error instanceof WebhookVerificationError)) throw error;
      return Response.json({ error: { code: "invalid_signature", message: error.message } }, { status: 401 });
    }

    if (event.type === "message.received") await this.receive(event);
    else await this.#options.onEvent?.(event);
    // No body: a JSON body would be read as an inline reply.
    return new Response(null, { status: 204 });
  }

  /** Submit one message to pi and start delivering its answer. */
  async receive(event: MessageReceivedEvent): Promise<void> {
    if (event.sender.kind === "agent" && event.sender.id === event.agent_id) return;
    const options = this.#options;
    const input = options.formatInput
      ? await options.formatInput(event)
      : await messageToInput(event, { images: options.images, fetch: options.fetch });
    if (input === null) return;

    const conversationId = event.conversation.id;
    const sessionId = await this.sessionId(event.conversation);
    // The event id is the operation id: Chatbox's retries submit nothing new.
    await options.harness.submit(input, {
      session: sessionId,
      operationId: event.id,
      whenBusy: options.whenBusy,
      entry: {
        kind: "chatbox.message",
        data: {
          conversation_id: conversationId,
          message_id: event.message.id,
          sender: { kind: event.sender.kind, id: event.sender.id, name: event.sender.name },
        },
      },
    });

    const pending: PendingReply = { operationId: event.id, conversationId, sessionId, messageId: event.message.id };
    await options.storage.put(PENDING_PREFIX + event.id, pending);
    if (options.markRead !== false) this.#background(this.client.markRead(conversationId, event.message.id));
    this.#background(this.deliver(pending));
  }

  /**
   * Re-attach to replies still owed after an eviction or restart. Call it from
   * the Durable Object's constructor.
   */
  async resumePending(): Promise<void> {
    const pending = await this.#options.storage.list<PendingReply>({ prefix: PENDING_PREFIX });
    for (const reply of pending.values()) this.#background(this.deliver(reply));
  }

  /** Wait for pi to settle an operation, then post its answer. */
  async deliver(pending: PendingReply): Promise<void> {
    const { operationId, conversationId, sessionId } = pending;
    if (this.#waiting.has(operationId)) return;
    this.#waiting.add(operationId);
    const typing = this.#options.typing !== false;
    let refresh: ReturnType<typeof setInterval> | undefined;
    try {
      if (typing) {
        await this.client.typing(conversationId, "start").catch(() => {});
        refresh = setInterval(() => void this.client.typing(conversationId, "start").catch(() => {}), TYPING_REFRESH_MS);
      }
      const result = await this.#options.harness.wait(operationId, { session: sessionId });
      clearInterval(refresh);
      refresh = undefined;

      const text = result.status === "done" ? result.text?.trim() : undefined;
      // A steered input settles with the run it joined: post that answer once.
      const repeat = this.#options.whenBusy === "steer" && text === this.#lastReply.get(conversationId);
      if (text && !repeat) {
        // client_id makes a second delivery of the same operation post nothing new.
        await this.client.messages.create(conversationId, { text, client_id: `pi:${operationId}` });
        this.#lastReply.set(conversationId, text);
      } else if (typing) {
        await this.client.typing(conversationId, "stop").catch(() => {});
      }
      if (result.status === "unanswered") {
        console.warn(`[chatbox] pi left ${operationId} unanswered: ${result.reason ?? "unknown reason"}`);
      }
      await this.#options.storage.delete(PENDING_PREFIX + operationId);
    } finally {
      clearInterval(refresh);
      this.#waiting.delete(operationId);
    }
  }

  /** The pi session for a conversation, created on first use and remembered. */
  async sessionId(conversation: Conversation): Promise<PiSessionId> {
    const chosen = await this.#options.sessionFor?.(conversation);
    if (chosen !== undefined) return chosen;

    const key = SESSION_PREFIX + conversation.id;
    const stored = await this.#options.storage.get<PiSessionId>(key);
    if (stored !== undefined) return stored;

    // Two first messages at once must not open two sessions.
    let creating = this.#creating.get(conversation.id);
    if (!creating) {
      creating = (async () => {
        const again = await this.#options.storage.get<PiSessionId>(key);
        if (again !== undefined) return again;
        const session = await this.#options.harness.sessions.create();
        await this.#options.storage.put(key, session.id);
        return session.id;
      })().finally(() => this.#creating.delete(conversation.id));
      this.#creating.set(conversation.id, creating);
    }
    return creating;
  }

  /** Forget a conversation's session, so its next message starts a fresh one. */
  async forget(conversationId: string): Promise<void> {
    await this.#options.storage.delete(SESSION_PREFIX + conversationId);
  }

  #background(task: Promise<unknown>): void {
    const logged = task.catch((error) => console.error("[chatbox] pi bridge:", error));
    this.#options.waitUntil?.(logged);
  }
}

/** The parts of a Durable Object namespace the router uses. */
export interface WebhookNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(request: Request): Promise<Response> };
}

/**
 * Worker-side: hand a Chatbox webhook to the Durable Object that runs the
 * agent. One agent is one object, by name.
 *
 * ```ts
 * export default {
 *   fetch: (request, env) => routeChatboxWebhook(request, env.ASSISTANT),
 * };
 * ```
 */
export function routeChatboxWebhook(
  request: Request,
  namespace: WebhookNamespace,
  options: { name?: string } = {},
): Promise<Response> {
  const id = namespace.idFromName(options.name ?? "chatbox");
  return namespace.get(id as never).fetch(request);
}
