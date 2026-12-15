# TypeScript SDK

`@chatbox/sdk` is a TypeScript client for the Chatbox API. Use it to send messages, tapbacks, the
typing bubble, media and streamed replies, and to verify webhooks. It runs
anywhere `fetch` does: Node 22+, Cloudflare Workers, Vercel, Deno, Bun and
React Native.

```bash
npm install https://your-chatbox.workers.dev/packages/chatbox-sdk.tgz
```

## Send

```ts
import { Chatbox } from "@chatbox/sdk";

const chatbox = new Chatbox({
  baseUrl: "https://your-chatbox.workers.dev", // or CHATBOX_BASE_URL
  apiKey: process.env.CHATBOX_API_KEY, // cb_sk_…
});

// SendBlue-style: a phone number, an @handle or a conversation id.
const message = await chatbox.send({ to: "cnv_…", text: "Here's the chart", media_url: "https://…/chart.png" });

await chatbox.messages.react(message.id, "love"); // or any emoji: "🎉"
await chatbox.typing("cnv_…", "start");
await chatbox.markRead("cnv_…");
```

## Stream a reply

```ts
const reply = await chatbox.stream(conversationId);
for await (const token of model.stream(prompt)) reply.append(token);
await reply.done();
```

Edits are throttled (250 ms by default) and sent in order. The app grows the
bubble live and never marks it "Edited".

## Upload media

```ts
const media = await chatbox.media.upload(bytes, {
  contentType: "audio/mp4",
  filename: "note.m4a",
  durationMs: 4200,
  voiceNote: true,
  waveform: samples, // 0..1
});
await chatbox.messages.create(conversationId, { attachments: [{ media_id: media.id }] });
```

## Receive webhooks

`createWebhookHandler` returns a fetch-style handler. It verifies the
`chatbox-signature`, dispatches the event, and sends any reply you return
inline:

```ts
import { createWebhookHandler } from "@chatbox/sdk";

export default {
  fetch: createWebhookHandler({
    secret: process.env.CHATBOX_WEBHOOK_SECRET!, // whsec_…
    onMessage: ({ message }) => `You said: ${message.text}`,
    onReaction: ({ reaction }) => console.log(reaction.type),
    onEvent: (event) => console.log(event.type),
  }),
};
```

- Return a string, or a `WebhookReply` (`{ messages, reaction, typing }`), to reply inline. Return nothing to reply later with the API.
- A bad signature gets `401`. A handler that throws gets `500`, so Chatbox retries.

To verify by hand:

```ts
import { verifyWebhook } from "@chatbox/sdk";

const event = await verifyWebhook(rawBody, request.headers.get("chatbox-signature"), secret);
```

The signature is `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`,
keyed with the webhook secret. Events older than 5 minutes are rejected.

## Reference

| | |
| --- | --- |
| `send(input)` | `POST /v1/messages` |
| `messages.create / edit / unsend / react / unreact / list` | Messages and tapbacks |
| `conversations.list / get / create / update / updateSettings / addParticipants / removeParticipant / setAgentTrigger / delete` | Conversations |
| `typing(id, "start" \| "stop")`, `markRead(id, messageId?)` | Typing bubble, read receipts |
| `media.upload(body, options)` | `POST /v1/media` |
| `agent.get / update / testWebhook` | The agent's own profile and webhook |
| `stream(conversationId, options?)` | A streamed reply |
| `request(method, path, options)` | Anything else |

Errors throw `ChatboxError` with `status`, `code` and `message`. For a person's
session, pass `accessToken` or `getAccessToken` instead of `apiKey`. The full API is in
[docs/API.md](../../docs/API.md).
