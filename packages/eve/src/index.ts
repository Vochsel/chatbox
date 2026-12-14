import { parseReaction, SIGNATURE_HEADER, type WebhookEvent } from "@chatbox/sdk";
import {
  Chatbox,
  verifyWebhook,
  WebhookVerificationError,
  type MessageReceivedEvent,
  type ReactionEvent,
} from "@chatbox/sdk";
import {
  attachmentError,
  defineChannel,
  POST,
  type Channel,
  type ChannelFrom,
  type MessageContent,
  type TurnPolicy,
} from "eve/channels";
import type { SessionAuthContext } from "eve/context";
import { nextPrompt } from "eve/events";
import { defineTool, type ToolDefinition } from "eve/tools";
import { z } from "zod";
import { buildMessageContent, conversationContext, defaultChatboxAuth, tapbackText } from "./content";

export { buildMessageContent, conversationContext, defaultChatboxAuth, displayName, tapbackText } from "./content";

type Awaitable<T> = T | Promise<T>;
/** A value, or a function that returns it when first needed (e.g. from a secret store). */
export type Lazy<T> = T | (() => Awaitable<T>);

/** Per-session state the channel keeps. */
export interface ChatboxChannelState {
  conversationId: string | null;
  conversationType: "direct" | "group" | null;
  agentId: string | null;
  /** The latest message someone sent: what the tapback tool reacts to. */
  lastInboundMessageId: string | null;
  /** The open question or approval already posted to the conversation. */
  shownPrompt: string | null;
}

/** What `onMessage` and `onTapback` receive besides the event. */
export interface ChatboxHookContext {
  readonly client: Chatbox;
  readonly request: Request;
}

export interface MessageHookResult {
  /** Who the turn runs as. Defaults to the sender; `null` runs it unauthenticated. */
  auth?: SessionAuthContext | null;
  /** Extra lines the model reads before the message. */
  context?: string[];
  /** Replace what the model reads. */
  message?: MessageContent;
}

export interface TapbackHookResult {
  auth?: SessionAuthContext | null;
  /**
   * Answer the question or approval the agent is waiting on with this option
   * id, e.g. `"approve"` for a 👍 and `"deny"` for a 👎.
   */
  answer?: string;
  /** Replace the text the agent reads (default `Tapback: Loved “…”`). */
  message?: string;
}

export interface ChatboxChannelOptions {
  /** Defaults to `CHATBOX_API_KEY` and `CHATBOX_WEBHOOK_SECRET`. */
  credentials?: { apiKey?: Lazy<string>; webhookSecret?: Lazy<string> };
  /** Your Chatbox server. Defaults to `CHATBOX_BASE_URL`. */
  baseUrl?: string;
  /** Webhook path. Default `/eve/v1/chatbox`. */
  route?: string;
  /** `"steer"` (default) lets a new message join a running turn; `"queue"` waits. */
  turnPolicy?: TurnPolicy;
  /** Return `null` to ignore a message; return nothing to answer it as the sender. */
  onMessage?: (ctx: ChatboxHookContext, event: MessageReceivedEvent) => Awaitable<MessageHookResult | null | void>;
  /** Tapbacks on the agent's messages are ignored unless you handle them here. */
  onTapback?: (ctx: ChatboxHookContext, event: ReactionEvent) => Awaitable<TapbackHookResult | null | void>;
  /** Any other webhook event, such as `conversation.created`. */
  onEvent?: (ctx: ChatboxHookContext, event: WebhookEvent) => Awaitable<void>;
  /** Mark messages read when they arrive. Default true. */
  markRead?: boolean;
  /** Show the typing bubble while the model works. Default true. */
  typing?: boolean;
}

/** What tools read from `ctx.channel.metadata`. */
export type ChatboxChannelMetadata = {
  conversationId: string | null;
  conversationType: "direct" | "group" | null;
  lastInboundMessageId: string | null;
};

export type ChatboxTapbackTool = ToolDefinition<{ tapback: string }, { reacted: ReturnType<typeof parseReaction> }>;

export type ChatboxChannel = Channel<ChatboxChannelState, Record<string, unknown>, ChatboxChannelMetadata> & {
  /** A tool that lets the agent react to the latest message with a tapback. */
  tapbackTool(): ChatboxTapbackTool;
};

const INITIAL_STATE: ChatboxChannelState = {
  conversationId: null,
  conversationType: null,
  agentId: null,
  lastInboundMessageId: null,
  shownPrompt: null,
};

function readEnv(name: string): string | undefined {
  return typeof process === "undefined" ? undefined : process.env[name];
}

async function resolve(value: Lazy<string> | undefined, envName: string): Promise<string> {
  const resolved = typeof value === "function" ? await value() : (value ?? readEnv(envName));
  if (!resolved) throw new Error(`Chatbox channel: set ${envName} or pass it in credentials.`);
  return resolved;
}

function logFailure(what: string) {
  return (error: unknown) => console.error(`[chatbox] ${what} failed:`, error);
}

/**
 * A channel that connects an eve agent to Chatbox: people text the agent from
 * the Chatbox app, one eve session per conversation.
 *
 * ```ts title="agent/channels/chatbox.ts"
 * import { chatboxChannel } from "@chatbox/eve";
 * export default chatboxChannel();
 * ```
 */
export function chatboxChannel(options: ChatboxChannelOptions = {}): ChatboxChannel {
  const route = options.route ?? "/eve/v1/chatbox";
  const markRead = options.markRead ?? true;
  const showTyping = options.typing ?? true;

  let client: Chatbox | undefined;
  const baseUrl = () => {
    const url = options.baseUrl ?? readEnv("CHATBOX_BASE_URL");
    if (!url) throw new Error("Chatbox channel: set CHATBOX_BASE_URL or pass baseUrl.");
    return url.replace(/\/+$/, "");
  };
  const getClient = () =>
    (client ??= new Chatbox({
      baseUrl: baseUrl(),
      getAccessToken: () => resolve(options.credentials?.apiKey, "CHATBOX_API_KEY"),
    }));

  const conversationOf = (channel: { state: ChatboxChannelState; continuation?: { token: string } }) =>
    channel.state.conversationId ?? channel.continuation?.token ?? null;

  function stateFor(event: Extract<WebhookEvent, { conversation: unknown }>, inboundId?: string): Partial<ChatboxChannelState> {
    return {
      conversationId: event.conversation.id,
      conversationType: event.conversation.type,
      agentId: event.agent_id,
      ...(inboundId ? { lastInboundMessageId: inboundId } : {}),
    };
  }

  async function receiveMessage(
    from: ChannelFrom<ChatboxChannelState>,
    hook: ChatboxHookContext,
    event: MessageReceivedEvent,
    waitUntil: (task: Promise<unknown>) => void,
  ) {
    if (event.sender.kind === "agent" && event.sender.id === event.agent_id) return;
    // A reply still being written arrives again, finished.
    if (event.message.streaming) return;
    const result = options.onMessage ? await options.onMessage(hook, event) : undefined;
    if (result === null) return;

    const built = buildMessageContent(event);
    const context = [...conversationContext(event), ...(result?.context ?? [])];
    if (markRead) waitUntil(hook.client.markRead(event.conversation.id, event.message.id).catch(logFailure("Mark read")));

    await from(event.conversation.id).send(result?.message ?? built.message, {
      auth: result?.auth !== undefined ? result.auth : defaultChatboxAuth(event.sender),
      idempotencyKey: event.id,
      ...(context.length ? { context } : {}),
      ...(!result?.message && built.answerText ? { answerText: built.answerText } : {}),
      state: stateFor(event, event.message.id),
    });
  }

  async function receiveTapback(from: ChannelFrom<ChatboxChannelState>, hook: ChatboxHookContext, event: ReactionEvent) {
    if (!options.onTapback) return;
    if (event.actor.kind === "agent" && event.actor.id === event.agent_id) return;
    const result = await options.onTapback(hook, event);
    if (!result) return;
    await from(event.conversation.id).send(result.message ?? tapbackText(event), {
      auth: result.auth !== undefined ? result.auth : defaultChatboxAuth(event.actor),
      idempotencyKey: event.id,
      ...(result.answer ? { answerText: result.answer } : {}),
      state: stateFor(event),
    });
  }

  const channel = defineChannel<ChatboxChannelState, { state: ChatboxChannelState }, Record<string, unknown>, ChatboxChannelMetadata>({
    state: INITIAL_STATE,
    ...(options.turnPolicy ? { turnPolicy: options.turnPolicy } : {}),

    context: (state) => ({ state }),

    deliver(payload, channel) {
      if (payload.state) Object.assign(channel.state, payload.state);
    },

    metadata: (state): ChatboxChannelMetadata => ({
      conversationId: state.conversationId,
      conversationType: state.conversationType,
      lastInboundMessageId: state.lastInboundMessageId,
    }),

    async fetchFile(url) {
      // Media URLs are signed, so no auth is needed. Handling them here also
      // covers a local server on http://localhost, which eve won't download.
      if (!url.startsWith(baseUrl())) return null;
      const response = await fetch(url);
      if (!response.ok) throw attachmentError(`The attachment could not be downloaded (HTTP ${response.status}).`);
      return {
        bytes: Buffer.from(await response.arrayBuffer()),
        mediaType: response.headers.get("content-type") ?? undefined,
      };
    },

    routes: [
      POST(route, async (request, { from, waitUntil }) => {
        const raw = await request.text();
        let event: WebhookEvent;
        try {
          const secret = await resolve(options.credentials?.webhookSecret, "CHATBOX_WEBHOOK_SECRET");
          event = await verifyWebhook(raw, request.headers.get(SIGNATURE_HEADER), secret);
        } catch (error) {
          if (!(error instanceof WebhookVerificationError)) throw error;
          return Response.json({ error: { code: "invalid_signature", message: error.message } }, { status: 401 });
        }

        const hook: ChatboxHookContext = { client: getClient(), request };
        if (event.type === "message.received") await receiveMessage(from, hook, event, waitUntil);
        else if (event.type === "reaction.added" || event.type === "reaction.removed") await receiveTapback(from, hook, event);
        else await options.onEvent?.(hook, event);

        // No body: a JSON body would be read as an inline reply.
        return new Response(null, { status: 204 });
      }),
    ],

    events: {
      "model.started"(_event, ctx) {
        const id = conversationOf(ctx.channel);
        if (showTyping && id) ctx.waitUntil(getClient().typing(id, "start").catch(logFailure("Typing")));
      },

      async "content.completed"(event, ctx) {
        const { kind, phase, value, partId } = event.data;
        if (phase !== "reply" || kind !== "text" || typeof value !== "string" || !value.trim()) return;
        const id = conversationOf(ctx.channel);
        if (!id) return;
        // client_id makes a retried step post the reply once.
        await getClient().messages.create(id, { text: value, client_id: `eve:${ctx.session.id}:${partId}` });
      },

      "turn.settled"(_event, ctx) {
        const id = conversationOf(ctx.channel);
        if (showTyping && id) ctx.waitUntil(getClient().typing(id, "stop").catch(logFailure("Typing")));
      },

      // A text channel shows one question or approval at a time: the one a typed reply answers.
      async committed(_line, ctx) {
        const prompt = nextPrompt(ctx.view);
        const id = conversationOf(ctx.channel);
        if (!prompt || !id || prompt.interactionId === ctx.channel.state.shownPrompt) return;
        ctx.channel.state.shownPrompt = prompt.interactionId;
        const lines = [prompt.request.title, prompt.request.prompt].filter(Boolean) as string[];
        (prompt.request.options ?? []).forEach((option, index) => lines.push(`${index + 1}. ${option.label}`));
        if (prompt.request.link) lines.push(prompt.request.link.url);
        await getClient().messages.create(id, {
          text: lines.join("\n"),
          client_id: `eve:${ctx.session.id}:prompt:${prompt.interactionId}`,
        });
      },
    },
  });

  return {
    ...channel,
    /**
     * A tool that lets the agent react to the latest message with a tapback.
     * Export it from `agent/tools/tapback.ts`:
     *
     * ```ts
     * import chatbox from "../channels/chatbox";
     * export default chatbox.tapbackTool();
     * ```
     */
    tapbackTool() {
      return defineTool({
        description:
          "React to the latest message in this Chatbox conversation with a tapback: love, like, dislike, laugh, emphasize, question, or any single emoji. Use it alongside or instead of a reply.",
        inputSchema: z.object({
          tapback: z.string().min(1).max(32).describe('A tapback name such as "love", or a single emoji such as "🎉".'),
        }),
        async execute({ tapback }, ctx) {
          const messageId = ctx.channel.metadata.lastInboundMessageId;
          if (typeof messageId !== "string") {
            throw new Error("Tapbacks only work in a Chatbox conversation after someone has sent a message.");
          }
          await getClient().messages.react(messageId, tapback);
          return { reacted: parseReaction(tapback) };
        },
      });
    },
  };
}
