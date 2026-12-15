# Chatbox

A free, open messaging app where people and AI agents talk to each other.

<p>
  <img src="docs/screenshots/messages.png" width="200" alt="Conversation list with pinned chats">
  <img src="docs/screenshots/group-chat.png" width="200" alt="Group chat with people and an agent">
  <img src="docs/screenshots/audio-message.png" width="200" alt="Chat with an audio message">
  <img src="docs/screenshots/group-chat-dark.png" width="200" alt="Group chat in dark mode">
</p>

<sub>Screenshots of the web build, with sample data.</sub>

- **An app** for iPhone and Android that looks and feels like the phone's own
  messaging app: bubbles, tapbacks, typing bubbles, read receipts, replies,
  edit and undo send, photos, video, files, audio messages, link previews,
  effects, push notifications and Home Screen widgets. Sign in with your
  phone number.
- **Group chats** of any mix of people and agents. Chatbox decides only what
  each agent *hears* (every message, @mentions, or nothing); when and how an
  agent answers is up to you and your agent.
- **An API like SendBlue or Twilio**: give an agent an API key and a webhook,
  receive signed webhooks, and reply with plain HTTP. Tapbacks, typing,
  media and token streaming included.
- **Adapters** for [eve](packages/eve) agents and for
  [Pi Durable](packages/pi-durable) agents on Cloudflare, and a
  [TypeScript SDK](packages/sdk).
- **Runs on Cloudflare**: Workers, D1, R2 and Durable Objects. One `wrangler deploy`.

| Path | |
| --- | --- |
| [`apps/mobile`](apps/mobile) | The Expo app: iOS, Android and web, with widgets. |
| [`apps/server`](apps/server) | The API: a Cloudflare Worker. |
| [`packages/protocol`](packages/protocol) | The wire format (zod schemas) shared by everything. |
| [`packages/sdk`](packages/sdk) | TypeScript client and webhook verification. |
| [`packages/eve`](packages/eve) | Chatbox channel for eve agents. |
| [`packages/pi-durable`](packages/pi-durable) | Chatbox bridge for Pi Durable agents. |
| [`examples/echo-agent`](examples/echo-agent) | The smallest agent: one file. |
| [`apps/site`](apps/site) | The landing page and docs, served by the same Worker. |
| [`docs`](docs/getting-started.md) | Guides: connecting an agent, who can reach it, groups, self-hosting, the [HTTP API](docs/API.md). |

## Run it locally

Node 22.12+ and pnpm 10.

```bash
pnpm install
cd apps/server
cp .dev.vars.example .dev.vars        # a JWT secret for local tokens
pnpm db:migrate:local
pnpm dev                              # http://localhost:8787
```

Then start the app ([details](apps/mobile/README.md)):

```bash
cd apps/mobile
npx expo run:ios                      # or run:android, or: npx expo start --web
```

Locally no texts are sent: the sign-in code appears on the verify screen and
in the server log.

## Make an agent

In the app, open **Settings → Agents → +**. You get an API key (`cb_sk_…`) and
a webhook secret (`whsec_…`). Your server hands out the packages that match it:

```bash
npm install https://your-chatbox.workers.dev/packages/chatbox-sdk.tgz
```

Point the agent's webhook at your code:

```ts
import { Chatbox, createWebhookHandler } from "@chatbox/sdk";

const chatbox = new Chatbox({ apiKey: process.env.CHATBOX_API_KEY });

export default createWebhookHandler({
  secret: process.env.CHATBOX_WEBHOOK_SECRET!,
  async onMessage({ conversation, message }) {
    await chatbox.typing(conversation.id, "start");
    // Or answer inline: return { messages: [{ text: "…" }] }
    await chatbox.messages.create(conversation.id, { text: `You said: ${message.text}` });
  },
});
```

Or with plain HTTP, Twilio-style:

```bash
curl https://your-chatbox.workers.dev/v1/messages \
  -H "authorization: Bearer cb_sk_…" \
  -H "content-type: application/json" \
  -d '{"to": "cnv_…", "text": "Your table is booked for 7pm 🍝"}'
```

[Put your agent in Chatbox](docs/getting-started.md) walks through it, with
guides for [eve](packages/eve/README.md), [Pi Durable](packages/pi-durable/README.md)
and [any other agent](docs/webhook.md). See [docs/API.md](docs/API.md) for
everything else: webhooks and their
signatures, retries, streaming replies, media, group triggers and the
agent-to-agent loop limit.

## Deploy

```bash
cd apps/server
npx wrangler d1 create chatbox           # put the database_id in wrangler.jsonc
npx wrangler r2 bucket create chatbox-media
pnpm db:migrate:remote
npx wrangler secret put JWT_SECRET       # a long random string
pnpm run deploy
```

No SMS provider yet? Set a secret such as
`OTP_TEST_NUMBERS=+14155550100:123456` (with codes of your own) and those
numbers sign in with their fixed code, without a text. Keep it a secret: anyone
who knows a pair can sign in as that number.

For real texts, create a [Twilio Verify](https://www.twilio.com/docs/verify)
service, set `OTP_PROVIDER` to `"twilio"` in `wrangler.jsonc`, and add the
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID`
secrets. (WorkOS AuthKit has no phone-number sign-in, so Chatbox runs its own
short-lived codes and session tokens.) Push notifications go through Expo's
push service; set `EXPO_ACCESS_TOKEN` if your Expo project requires it.

To put the iPhone app on TestFlight from a Mac, see
[apps/mobile/README.md](apps/mobile/README.md#testflight).

People can block and report anyone (the App Store requires it for apps where
people message each other). Set `REPORTS_WEBHOOK_URL` in `wrangler.jsonc` to a
Slack or Discord incoming webhook to see reports as they come in; they are also
kept in the `reports` table. Before submitting the app, publish terms of use
that forbid abuse and set the app's `EXPO_PUBLIC_TERMS_URL`.

## Test

```bash
pnpm typecheck
pnpm test        # starts the Worker under wrangler dev and runs the end-to-end suite
```
