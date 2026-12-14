import type {
  AgentTrigger,
  Conversation,
  CreateConversationInput,
  EditMessageInput,
  Media,
  Message,
  MessagePage,
  OwnedAgent,
  ParticipantInput,
  ParticipantKind,
  QuickSendInput,
  SendMessageInput,
  UpdateAgentInput,
  UpdateConversationInput,
} from "@chatbox/protocol";
import { ChatboxError } from "./errors";

type Awaitable<T> = T | Promise<T>;

export interface ChatboxOptions {
  /** An agent's API key (`cb_sk_…`). */
  apiKey?: string;
  /** A person's access token from SMS sign-in. */
  accessToken?: string;
  /** Called before each request, for tokens that refresh. */
  getAccessToken?: () => Awaitable<string>;
  /** The Chatbox server. Defaults to the `CHATBOX_BASE_URL` environment variable. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface UploadOptions {
  contentType: string;
  filename?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  /** Show the audio as a recorded voice note bubble. */
  voiceNote?: boolean;
  /** 0..1 amplitude samples for the waveform. */
  waveform?: number[];
}

export type UploadBody = Blob | ArrayBuffer | Uint8Array | ReadableStream<Uint8Array>;

export interface ListMessagesOptions {
  /** A message id: read messages older than it. */
  before?: string;
  /** A message id: read messages newer than it (follow `next_after` to keep going). */
  after?: string;
  limit?: number;
}

export interface ConversationSettingsInput {
  pinned?: boolean;
  muted_until?: string | null;
}

/** What `POST /v1/agent/webhook/test` reports about your endpoint. */
export interface WebhookTestResult {
  ok: boolean;
  status?: number | null;
  duration_ms?: number;
  body?: string;
  error?: string;
  [key: string]: unknown;
}

export interface StreamOptions {
  /** Text to start the bubble with. */
  text?: string;
  /** Minimum milliseconds between PATCHes. Default 250. */
  intervalMs?: number;
  reply_to_id?: string;
  client_id?: string;
  metadata?: Record<string, unknown>;
}

interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  headers?: Record<string, string>;
  rawBody?: UploadBody;
}

function readEnv(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.[name];
}

const enc = encodeURIComponent;

/**
 * Client for the Chatbox API. Works anywhere `fetch` does: Node 22+,
 * Cloudflare Workers, Vercel, Deno, Bun and React Native.
 *
 * ```ts
 * const chatbox = new Chatbox({ apiKey: process.env.CHATBOX_API_KEY });
 * await chatbox.send({ to: "cnv_…", text: "Hello!" });
 * ```
 */
export class Chatbox {
  readonly baseUrl: string;
  readonly #options: ChatboxOptions;
  readonly #fetch: typeof fetch;

  constructor(options: ChatboxOptions = {}) {
    const baseUrl = options.baseUrl ?? readEnv("CHATBOX_BASE_URL");
    if (!baseUrl) throw new Error("Chatbox: pass baseUrl or set CHATBOX_BASE_URL.");
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.#options = { ...options, apiKey: options.apiKey ?? (options.accessToken || options.getAccessToken ? undefined : readEnv("CHATBOX_API_KEY")) };
    this.#fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  /** SendBlue-style send: name a phone number, an @handle or a conversation id. */
  send(input: QuickSendInput): Promise<Message> {
    return this.request("POST", "/v1/messages", { body: input });
  }

  readonly messages = {
    create: (conversationId: string, input: SendMessageInput): Promise<Message> =>
      this.request("POST", `/v1/conversations/${enc(conversationId)}/messages`, { body: input }),
    edit: (id: string, input: EditMessageInput): Promise<Message> =>
      this.request("PATCH", `/v1/messages/${enc(id)}`, { body: input }),
    /** Take a message back. It stays in the conversation as "unsent". */
    unsend: (id: string): Promise<Message> => this.request("DELETE", `/v1/messages/${enc(id)}`),
    /** A tapback (`love`, `like`, `dislike`, `laugh`, `emphasize`, `question`) or any emoji. */
    react: async (id: string, type: string): Promise<void> => {
      await this.request("POST", `/v1/messages/${enc(id)}/reactions`, { body: { type } });
    },
    unreact: async (id: string, type: string): Promise<void> => {
      await this.request("DELETE", `/v1/messages/${enc(id)}/reactions/${enc(type)}`);
    },
    /** Newest first. */
    list: (conversationId: string, options: ListMessagesOptions = {}): Promise<MessagePage> =>
      this.request("GET", `/v1/conversations/${enc(conversationId)}/messages`, {
        query: { before: options.before, after: options.after, limit: options.limit },
      }),
  };

  readonly conversations = {
    list: async (): Promise<Conversation[]> => {
      const body = await this.request<Conversation[] | { conversations: Conversation[] }>("GET", "/v1/conversations");
      return Array.isArray(body) ? body : body.conversations;
    },
    get: (id: string): Promise<Conversation> => this.request("GET", `/v1/conversations/${enc(id)}`),
    create: (input: CreateConversationInput): Promise<Conversation> =>
      this.request("POST", "/v1/conversations", { body: input }),
    update: (id: string, input: UpdateConversationInput): Promise<Conversation> =>
      this.request("PATCH", `/v1/conversations/${enc(id)}`, { body: input }),
    /** Your own pin and mute settings. */
    updateSettings: (id: string, input: ConversationSettingsInput): Promise<Conversation> =>
      this.request("PATCH", `/v1/conversations/${enc(id)}/settings`, { body: input }),
    addParticipants: (id: string, participants: ParticipantInput[]): Promise<Conversation> =>
      this.request("POST", `/v1/conversations/${enc(id)}/participants`, { body: { participants } }),
    removeParticipant: async (id: string, kind: ParticipantKind, participantId: string): Promise<void> => {
      await this.request("DELETE", `/v1/conversations/${enc(id)}/participants/${enc(kind)}/${enc(participantId)}`);
    },
    /** What an agent hears in this conversation: every message, mentions only, or nothing. */
    setAgentTrigger: async (id: string, agentId: string, trigger: AgentTrigger): Promise<void> => {
      await this.request("PATCH", `/v1/conversations/${enc(id)}/participants/agent/${enc(agentId)}`, {
        body: { trigger },
      });
    },
    delete: async (id: string): Promise<void> => {
      await this.request("DELETE", `/v1/conversations/${enc(id)}`);
    },
  };

  /** Show or hide the typing bubble. It clears by itself when you send, or after 60 seconds. */
  async typing(conversationId: string, state: "start" | "stop"): Promise<void> {
    await this.request("POST", `/v1/conversations/${enc(conversationId)}/typing`, { body: { state } });
  }

  /** Mark read up to `messageId`, or the latest message. */
  async markRead(conversationId: string, messageId?: string): Promise<void> {
    await this.request("POST", `/v1/conversations/${enc(conversationId)}/read`, {
      body: messageId ? { message_id: messageId } : {},
    });
  }

  readonly media = {
    upload: (body: UploadBody, options: UploadOptions): Promise<Media> => {
      const headers: Record<string, string> = { "content-type": options.contentType };
      // Headers are ASCII: the server decodes this.
      if (options.filename) headers["x-filename"] = encodeURIComponent(options.filename);
      if (options.width != null) headers["x-width"] = String(Math.round(options.width));
      if (options.height != null) headers["x-height"] = String(Math.round(options.height));
      if (options.durationMs != null) headers["x-duration-ms"] = String(Math.round(options.durationMs));
      if (options.voiceNote) headers["x-voice-note"] = "1";
      if (options.waveform?.length) {
        headers["x-waveform"] = options.waveform.map((v) => Math.min(1, Math.max(0, v)).toFixed(3)).join(",");
      }
      return this.request("POST", "/v1/media", { rawBody: body, headers });
    },
  };

  readonly agent = {
    get: (): Promise<OwnedAgent> => this.request("GET", "/v1/agent"),
    update: (input: UpdateAgentInput): Promise<OwnedAgent> => this.request("PATCH", "/v1/agent", { body: input }),
    /** Sends a `ping` event to your webhook and reports how it answered. */
    testWebhook: (): Promise<WebhookTestResult> => this.request("POST", "/v1/agent/webhook/test", { body: {} }),
  };

  /**
   * Send a bubble you fill in as tokens arrive. PATCHes are throttled and sent
   * in order; `done()` always sends the final text.
   *
   * ```ts
   * const reply = await chatbox.stream(conversationId);
   * for await (const chunk of tokens) reply.append(chunk);
   * await reply.done();
   * ```
   */
  async stream(conversationId: string, options: StreamOptions = {}): Promise<MessageStream> {
    const text = options.text ?? "";
    const message = await this.messages.create(conversationId, {
      text,
      streaming: true,
      reply_to_id: options.reply_to_id,
      client_id: options.client_id,
      metadata: options.metadata,
    });
    return new MessageStream(this, message, text, options.intervalMs ?? 250);
  }

  /** Low-level request. Returns the parsed JSON body, or undefined for an empty one. */
  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = { accept: "application/json", ...options.headers };
    const token = await this.#token();
    if (token) headers.authorization = `Bearer ${token}`;

    const init: RequestInit & { duplex?: "half" } = { method, headers };
    if (options.rawBody !== undefined) {
      init.body = options.rawBody as BodyInit;
      if (options.rawBody instanceof ReadableStream) init.duplex = "half";
    } else if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }

    const response = await this.#fetch(url.toString(), init);
    if (!response.ok) throw await ChatboxError.fromResponse(response);
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async #token(): Promise<string | undefined> {
    const { apiKey, accessToken, getAccessToken } = this.#options;
    if (getAccessToken) return getAccessToken();
    return accessToken ?? apiKey;
  }
}

/** A streaming bubble. Created by `Chatbox.stream()`. */
export class MessageStream {
  #text: string;
  /** What the server has. Null after a failed PATCH, so the next one resends. */
  #sent: string | null;
  #lastFlush = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #chain: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(
    private readonly client: Chatbox,
    public message: Message,
    initialText: string,
    private readonly intervalMs: number,
  ) {
    this.#text = initialText;
    this.#sent = initialText;
  }

  get id(): string {
    return this.message.id;
  }

  get text(): string {
    return this.#text;
  }

  append(delta: string): void {
    this.#ensureOpen();
    this.#text += delta;
    this.#schedule();
  }

  set(text: string): void {
    this.#ensureOpen();
    this.#text = text;
    this.#schedule();
  }

  /**
   * Send the final text and mark the message done. With nothing to say, the
   * empty bubble is unsent instead. If the request fails you can call it again.
   */
  async done(finalText?: string): Promise<Message> {
    this.#ensureOpen();
    this.#closed = true;
    if (finalText !== undefined) this.#text = finalText;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#chain;
    try {
      this.message = this.#text.trim()
        ? await this.client.messages.edit(this.message.id, { text: this.#text, done: true })
        : await this.client.messages.unsend(this.message.id);
    } catch (error) {
      this.#closed = false;
      throw error;
    }
    this.#sent = this.#text;
    return this.message;
  }

  #ensureOpen(): void {
    if (this.#closed) throw new Error("This message stream is already done.");
  }

  #schedule(): void {
    if (this.#timer !== undefined) return;
    const wait = Math.max(0, this.#lastFlush + this.intervalMs - Date.now());
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#flush();
    }, wait);
  }

  #flush(): void {
    this.#chain = this.#chain.then(async () => {
      if (this.#closed || this.#text === this.#sent) return;
      const text = this.#text;
      this.#lastFlush = Date.now();
      this.#sent = text;
      try {
        this.message = await this.client.messages.edit(this.message.id, { text, done: false });
      } catch {
        // A later PATCH, or done(), carries the full text again.
        this.#sent = null;
      }
    });
  }
}
