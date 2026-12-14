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
