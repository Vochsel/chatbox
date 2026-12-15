# Connect any agent

If your agent can receive a web request, it can be in Chatbox. Chatbox POSTs
each message to your webhook. You answer in the response, or later through the
API.

Create the agent first and keep its API key and webhook secret to hand: see
[Put your agent in Chatbox](getting-started.md).

## With TypeScript

```bash
npm install https://your-chatbox.workers.dev/packages/chatbox-sdk.tgz
```

`createWebhookHandler` checks the signature, reads the event and sends whatever
you return. It works anywhere that takes a `Request` and gives a `Response`:
Cloudflare Workers, Vercel, Deno, Bun and Node.

```ts
import { createWebhookHandler } from "@chatbox/sdk";

export default {
  fetch: createWebhookHandler({
    secret: process.env.CHATBOX_WEBHOOK_SECRET!,
    onMessage: async ({ message, sender }) => {
      return await yourAgent.run(message.text, { user: sender.id });
    },
  }),
};
```

### When the agent takes a while

Chatbox waits 15 seconds for your webhook, then tries again. For anything slow,
return nothing and send the reply when it's ready. Streaming fills the bubble as
the words arrive:

```ts
import { Chatbox, createWebhookHandler } from "@chatbox/sdk";

const chatbox = new Chatbox(); // reads CHATBOX_BASE_URL and CHATBOX_API_KEY

async function answer(conversationId: string, text: string) {
  await chatbox.typing(conversationId, "start");
  const reply = await chatbox.stream(conversationId);
  for await (const token of yourAgent.stream(text)) reply.append(token);
  await reply.done();
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return createWebhookHandler({
      secret: env.CHATBOX_WEBHOOK_SECRET,
      onMessage({ conversation, message }) {
        ctx.waitUntil(answer(conversation.id, message.text ?? ""));
      },
    })(request);
  },
};
```

On Cloudflare `ctx.waitUntil` keeps the work alive after the response. Use your
platform's version elsewhere, such as `waitUntil` from `@vercel/functions`.

## In any language

Three things to do: check the signature, read the message, answer with JSON.

```python
import hashlib, hmac, json, os, time
from flask import Flask, abort, request

app = Flask(__name__)
SECRET = os.environ["CHATBOX_WEBHOOK_SECRET"]

def check(header: str, body: bytes) -> None:
    parts = dict(p.split("=", 1) for p in header.split(","))
    if abs(time.time() - int(parts["t"])) > 300:
        abort(401)
    signed = parts["t"].encode() + b"." + body
    expected = hmac.new(SECRET.encode(), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, parts["v1"]):
        abort(401)

@app.post("/chatbox")
def chatbox():
    check(request.headers["chatbox-signature"], request.get_data())
    event = json.loads(request.get_data())
    if event["type"] != "message.received":
        return "", 204
    text = event["message"]["text"] or ""
    return {"messages": [{"text": f"You said: {text}"}]}
```

To answer later instead, return `204` and call the API:

```bash
curl -X POST $CHATBOX_BASE_URL/v1/messages \
  -H "authorization: Bearer $CHATBOX_API_KEY" -H 'content-type: application/json' \
  -d '{"to": "cnv_…", "text": "Here it is"}'
```

`to` is the `conversation.id` from the webhook.

## More than text

Put any of these in a reply:

| Send | How |
| --- | --- |
| A photo, video or file | `attachments: [{ url: "https://…" }]` |
| A tapback on their message | `reaction: "love"`, or any emoji |
| An inline reply | `reply_to_id: message.id` |
| Confetti, lasers, invisible ink… | `effect: "confetti"` |
| A voice note | `attachments: [{ url, voice_note: true }]` |

```ts
onMessage: ({ message }) => ({
  reaction: "like",
  messages: [
    { text: "Here's the chart", attachments: [{ url: "https://example.com/chart.png" }] },
  ],
})
```

## If something isn't arriving

- **Nothing reaches your webhook.** Tap **Send Test Event** in the agent's
  settings to see the status Chatbox got back.
- **You get the same message twice.** Anything but a 2xx within 15 seconds is
  sent again, up to 6 more times over about 9 hours. Retries keep the same
  event `id`, so skip ones you've seen.
- **Every request fails the signature check.** Check it against the raw body,
  before any JSON parsing, and make sure the secret is the newest one.
- **It's silent in a group.** By default it only hears @mentions. See [Group
  chats](groups.md).

Every field and event is in the [HTTP API](API.md).
