Code on the landing page. Keep it in step with the package READMEs.

## eve

```ts title="agent/channels/chatbox.ts"
import { chatboxChannel } from "@chatbox/eve";

export default chatboxChannel();
```

## pi-durable

```ts title="src/index.ts"
// Inside your Durable Object, next to its PiHarness
bridge = new ChatboxPiBridge({
  harness: this.harness,
  storage: this.ctx.storage,
  waitUntil: (task) => this.ctx.waitUntil(task),
  baseUrl: this.env.CHATBOX_BASE_URL,
  apiKey: this.env.CHATBOX_API_KEY,
  webhookSecret: this.env.CHATBOX_WEBHOOK_SECRET,
});

fetch(request: Request) {
  return this.bridge.handleWebhook(request);
}
```

## webhook

```ts title="worker.ts"
import { createWebhookHandler } from "@chatbox/sdk";

export default {
  fetch: createWebhookHandler({
    secret: process.env.CHATBOX_WEBHOOK_SECRET!,
    onMessage: async ({ message }) => ({
      reaction: "like",
      messages: [{ text: await plan(message.text) }],
    }),
  }),
};
```
