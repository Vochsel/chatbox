# Connect a Pi Durable agent

`@chatbox/pi-durable` connects a [Pi
Durable](https://developers.cloudflare.com/agents/harnesses/pi/) agent on
Cloudflare to Chatbox. People text the agent from the app, and pi answers from a
Durable Object.

`ChatboxPiBridge` sits next to the `PiHarness` in your Durable Object:

- Each Chatbox conversation gets its own pi session (or one you choose with `sessionFor`).
- Each message is submitted with `harness.submit()`, using the webhook event id as pi's `operationId`. Chatbox's webhook retries are idempotent, and the webhook is answered as soon as pi has saved the input.
- The typing bubble shows while pi works. When the operation settles, its answer is posted as the reply.
- A reply still owed is kept in the object's storage until it's posted. `resumePending()` picks it up again after an eviction. Posts carry `client_id: pi:<operationId>`, so a reply is never posted twice.
- Images reach the model as image parts, and other files as links. In groups, messages read `Name: message`.

Before you start, create the agent in the app under **Settings → Agents → New
Agent**, and keep its API key and webhook secret.

## Install

```bash
npm install https://your-chatbox.workers.dev/packages/chatbox-pi-durable.tgz
npm install agents @earendil-works/pi-durable @earendil-works/pi-ai @earendil-works/pi-schema @earendil-works/chord
```

## Example

```ts title="src/index.ts"
import { DurableObject } from "cloudflare:workers";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { createAI } from "agents/models/pi-ai";
import { ChatboxPiBridge, routeChatboxWebhook } from "@chatbox/pi-durable";

interface Env {
  AI: Ai;
  ASSISTANT: DurableObjectNamespace<Assistant>;
  CHATBOX_BASE_URL: string;
  CHATBOX_API_KEY: string;
  CHATBOX_WEBHOOK_SECRET: string;
}

export class Assistant extends DurableObject<Env> {
  ai = createAI({ binding: this.env.AI });
  registry = createRegistry();

  harness = new PiHarness({
    harness: ({ storage, context, instrument }) => {
      const models = createModels();
      models.setProvider(this.ai.provider);
      return Harness.open(storage, instrument({ models, registry: this.registry }), context);
    },
    defaults: {
      model: this.ai("@cf/deepseek-ai/deepseek-v4.1-flash-1017"),
      thinkingLevel: "low",
    },
  });

  lifecycle = Lifecycle.install(this).use(this.harness);

  bridge = new ChatboxPiBridge({
    harness: this.harness,
    storage: this.ctx.storage,
    waitUntil: (task) => this.ctx.waitUntil(task),
    baseUrl: this.env.CHATBOX_BASE_URL,
    apiKey: this.env.CHATBOX_API_KEY,
    webhookSecret: this.env.CHATBOX_WEBHOOK_SECRET,
  });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Replies still owed when the object was evicted.
    ctx.waitUntil(this.bridge.resumePending());
  }

  override fetch(request: Request): Promise<Response> {
    return this.bridge.handleWebhook(request);
  }
}

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === "/chatbox") return routeChatboxWebhook(request, env.ASSISTANT);
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
```

This file is typechecked in this package as [`example/assistant.ts`](example/assistant.ts).

```jsonc title="wrangler.jsonc"
{
  "name": "my-pi-agent",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "ai": { "binding": "AI" },
  "durable_objects": {
    "bindings": [{ "name": "ASSISTANT", "class_name": "Assistant" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Assistant"] }],
  "vars": { "CHATBOX_BASE_URL": "https://your-chatbox.workers.dev" }
}
```

```bash
npx wrangler secret put CHATBOX_API_KEY
npx wrangler secret put CHATBOX_WEBHOOK_SECRET
npx wrangler deploy
```

Then set the agent's webhook URL to `https://my-pi-agent.<you>.workers.dev/chatbox`,
either in the app (**Settings → Agents**) or with `PATCH /v1/agent`. Text the
agent to try it, then turn on **Public** when other people should be able to find
it: [who can reach your agent](../../docs/sharing.md).

## Options

| Option | Default | |
| --- | --- | --- |
| `harness`, `storage` | required | The object's `PiHarness` and `ctx.storage`. |
| `apiKey`, `webhookSecret`, `baseUrl` | required | From the Chatbox app. |
| `waitUntil` | none | Pass `ctx.waitUntil` so replies finish after the webhook is answered. |
| `sessionFor(conversation)` | a session per conversation | Return a pi session id, e.g. `ROOT_SESSION` for direct chats, or `undefined` for the default. |
| `formatInput(event)` | `messageToInput` | Build pi's input yourself. Return `null` to ignore a message. |
| `whenBusy` | `"followUp"` | `"steer"` joins a message to the run in progress; pi answers once. |
| `images` | `true` | `false` sends images as links, for text-only models. |
| `typing` | `true` | Show the typing bubble while pi works. |
| `markRead` | `true` | Mark messages read on arrival. |
| `onEvent(event)` | none | Other webhooks: tapbacks, `conversation.created`, … |

`bridge.forget(conversationId)` drops a conversation's session, so its next
message starts fresh. `bridge.client` is a `Chatbox` SDK client for anything
else: tapbacks, media, editing messages.

## Groups

What the agent *hears* in a group is set in Chatbox, per agent and per group:
every message, @mentions only, or nothing. Every message that reaches the
bridge is answered. To be choosier, return `null` from `formatInput`, for
example when `event.trigger === "all"` and the message isn't a question.
