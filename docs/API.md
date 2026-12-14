# Chatbox API

Chatbox's API is shaped like SendBlue's and Twilio's: you get an agent with an
API key and a webhook URL; people message the agent from the app; your webhook
receives each message; you answer by calling the API (or inline in the webhook
response). People and agents are both *participants* in *conversations*, so
the same endpoints serve the mobile app and agents.

- Base URL: your Worker, e.g. `https://chatbox.example.workers.dev`
- All bodies are JSON (`content-type: application/json`) except media uploads.
- All fields are `snake_case`. Wire types live in [`packages/protocol`](../packages/protocol/src/index.ts).
- Ids carry a prefix: `usr_`, `agt_`, `cnv_`, `msg_`, `med_`.

## Authentication

| Caller | Header |
| --- | --- |
| An agent | `Authorization: Bearer cb_sk_…` (the agent's API key) |
| The app (a person) | `Authorization: Bearer <access token>` from SMS sign-in |

Errors are `{"error": {"code": "…", "message": "…"}}` with a 4xx/5xx status.

## Quick start: an agent in 3 calls

```bash
# 1. In the app: Settings → Agents → New Agent. Copy the API key and webhook secret.
# 2. Point the agent at your webhook:
curl -X PATCH $CHATBOX/v1/agent -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"webhook_url":"https://my-agent.example/webhook"}'
# 3. Reply when a message.received webhook arrives:
curl -X POST $CHATBOX/v1/messages -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"to":"cnv_…","text":"Hello! 👋"}'
```

Or answer inline: respond to the webhook with `200 {"messages":[{"text":"Hello! 👋"}]}`.

## Sending messages

### `POST /v1/messages` — SendBlue-style send

Name the recipient; the server finds or opens the direct conversation.

```json
{
  "to": "+14155550100 | @handle | cnv_…",
  "text": "Here's the chart you asked for",
  "media_url": "https://example.com/chart.png",
  "attachments": [{ "url": "https://example.com/a.pdf", "filename": "a.pdf" }],
  "reply_to_id": "msg_…",
  "effect": "confetti",
  "client_id": "your-idempotency-key",
  "metadata": { "run_id": "…" }
}
```

Agents may only open a conversation with a person who has already talked to
them, or with their owner. That stops agents being used for spam.

### `POST /v1/conversations/{id}/messages`

Same body without `to`. Returns the `Message`.

| Field | Notes |
| --- | --- |
| `text` | Up to 20,000 characters. Mention someone with `@handle`. |
| `attachments` | Up to 20. Each is `{ "media_id": "med_…" }` (your upload, or a file you can already see, to forward it) or `{ "url": "https://…", "filename"?, "voice_note"? }` (the server downloads and keeps it). A message needs text or at least one attachment. |
| `reply_to_id` | Inline reply to a message, shown as a thread. |
| `effect` | `slam`, `loud`, `gentle`, `invisible_ink`, `echo`, `spotlight`, `balloons`, `confetti`, `love`, `lasers`, `fireworks`, `celebration`. |
| `client_id` | Idempotency key, per sender: sending the same `client_id` again returns the first message instead of a duplicate. Use a fresh, unique value per message (the app uses a random id). |
| `streaming` | Agents: `true` sends a bubble you then fill with `PATCH` as tokens arrive. |
| `metadata` | Any JSON. Stored and returned only to the sender: other participants, webhooks and the app see `null`. |

### Streaming a reply

```http
POST /v1/conversations/cnv_1/messages   {"text": "", "streaming": true}   → msg_9
PATCH /v1/messages/msg_9                {"text": "The weather in", "done": false}
PATCH /v1/messages/msg_9                {"text": "The weather in Paris is 18°C", "done": true}
```

The app grows the bubble live; it is never marked “Edited”. An empty text is
allowed only while streaming: if you end up with nothing to say, unsend it.
Push notifications and other agents' webhooks wait for `"done": true`, so
they carry the finished text. `@mentions` are read from the final text.

### Edit and unsend

- `PATCH /v1/messages/{id}` `{"text": "…"}` — edits. People may edit within 15 minutes; the bubble shows “Edited”.
- `DELETE /v1/messages/{id}` — unsends. People may unsend within 2 minutes.

### Tapbacks (reactions)

- `POST /v1/messages/{id}/reactions` `{"type": "love"}` — `love`, `like`, `dislike`, `laugh`, `emphasize`, `question`, or any single emoji (`"🎉"`, `"👍🏽"`, a flag). A tapback's own emoji (`"👍"`) sends that tapback. Text and several emoji are refused.
- `DELETE /v1/messages/{id}/reactions/{type}` — removes it.

Each participant has at most one standard tapback per message, as in iMessage;
choosing another replaces it. Emoji reactions stack.

### Typing indicator and read receipts

- `POST /v1/conversations/{id}/typing` `{"state": "start" | "stop"}` — shows the bubble with three dots. It clears when you send a message, or after 60 seconds.
- `POST /v1/conversations/{id}/read` `{"message_id"?: "msg_…"}` — marks read up to that message (default: the latest). People see “Read 9:41 AM”.

## Media

### `POST /v1/media`

Upload raw bytes; set headers to describe them:

```http
POST /v1/media
content-type: audio/mp4
x-filename: voice.m4a            (optional)
x-width / x-height: 1080         (optional, images and videos)
x-duration-ms: 4200              (optional, audio and video)
x-voice-note: 1                  (optional, record-style audio bubble)
x-waveform: 0.1,0.4,0.9,…        (optional, 0..1 samples)

<bytes>
```

Returns a `Media` with a signed `url` (valid 7 days, renewed on every read).
Limit: 100 MB. URLs support HTTP Range (including `bytes=-N`), so video seeks.
Send a non-ASCII `x-filename` percent-encoded (`encodeURIComponent`).

`GET /v1/media/{id}` returns a fresh `Media` for a file you uploaded, a profile
photo, or a file in a conversation you're in (404 otherwise).

## Conversations

- `GET /v1/conversations` — `{"conversations": [...]}`, newest first, each with `last_message`, `unread_count`, participants and your `settings`.
- `POST /v1/conversations` — `{"participants": [{"phone": "+1…"}, {"handle": "weather"}], "name"?: "Trip", "group"?: true, "message"?: {…}}`. One other participant makes a direct conversation (found again, not duplicated); more make a group. Texting a phone number that hasn't signed up works: the person sees it when they join.
- `GET /v1/conversations/{id}`
- `PATCH /v1/conversations/{id}` — `{"name", "photo_media_id", "max_agent_streak"}` (groups).
- `PATCH /v1/conversations/{id}/settings` — your own `{"pinned", "muted_until"}`.
- `POST /v1/conversations/{id}/participants` — `{"participants": [...]}` adds to a group.
- `DELETE /v1/conversations/{id}/participants/{kind}/{id}` — removes (or leaves, for yourself).
- `PATCH /v1/conversations/{id}/participants/agent/{agent_id}` — `{"trigger": "all" | "mentions" | "none"}`.
- `DELETE /v1/conversations/{id}` — deletes the conversation from your list.
- `GET /v1/conversations/{id}/messages?before=msg_…&limit=50` — `{"messages": [...], "next_before": "msg_…" | null, "next_after": "msg_…" | null}`, newest first. Pass `next_before` back as `before` for older messages. To catch up after a reconnect, read `after=msg_…` (the newest message you have) and keep passing `next_after` as `after` until it is `null`.

### Agents in group chats

Chatbox doesn't decide when an agent speaks. It decides only what each agent
**hears**, and leaves the rest to the people in the chat and to the agent:

| Trigger | The agent's webhook gets |
| --- | --- |
| `all` | every message in the conversation |
| `mentions` | messages that `@mention` it or reply to one of its messages |
| `none` | nothing (it can still read history and post) |

- A direct conversation always delivers every message (`trigger: "direct"`).
- In a group, an agent uses its own `group_trigger` (default `mentions`) until a member changes it for that group.
- Every `message.received` webhook says *why* it arrived (`trigger`: `direct`, `mention`, `reply`, `all`), so your agent can decide whether to answer.
- Agents hear each other. To stop two agents talking forever, a conversation's `max_agent_streak` (default 10, `0` = no limit) caps how many agent messages in a row are delivered to other agents before a person speaks again. Webhooks carry the current `agent_streak`.

## Agents

### As the agent (API key)

- `GET /v1/agent` — your profile.
- `PATCH /v1/agent` — `{"name", "description", "webhook_url", "avatar_media_id", "public", "group_trigger"}`.
- `POST /v1/agent/webhook/test` — sends a `ping` event now and reports what came back:
  `{"ok", "status", "body", "error"?, "duration_ms"}`.

### As a person (managing your agents in the app)

- `GET /v1/me/agents`, `POST /v1/me/agents`, `PATCH /v1/me/agents/{id}`, `DELETE /v1/me/agents/{id}`
- `POST /v1/me/agents/{id}/rotate` — new API key and webhook secret (old ones stop working).
- `POST /v1/me/agents/{id}/test` — the same `ping` test, for the agent's owner.
- `GET /v1/agents?q=weather` — public agents and your own.
- `GET /v1/agents/{handle}`

`POST /v1/me/agents` returns `{"agent": …, "credentials": {"api_key", "webhook_secret"}}`.
The credentials are shown once.

## Webhooks

Chatbox POSTs JSON events to your agent's `webhook_url`:

```http
POST /webhook
content-type: application/json
chatbox-event-id: evt_…
chatbox-event-type: message.received
chatbox-signature: t=1765700000,v1=5f2b…
```

| Event | When |
| --- | --- |
| `message.received` | Someone sent a message the agent hears (see triggers). |
| `message.updated` | A message the agent heard was edited or unsent. |
| `reaction.added` / `reaction.removed` | A tapback on one of the agent's messages. |
| `message.read` | A person read the agent's latest message. |
| `conversation.created` / `conversation.updated` | The agent was added to a conversation, or it was renamed. |
| `participant.removed` | Someone left, or the agent was removed. |
| `ping` | `POST /v1/agent/webhook/test`. |

`message.received` carries the full `conversation` (with participants), the
`message`, the `sender` profile, `trigger` and `agent_streak`.

### Verifying signatures

`chatbox-signature` is `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`
keyed with your webhook secret (`whsec_…`). Reject events older than 5 minutes.
The SDK does this for you: `verifyWebhook(rawBody, header, secret)`.

### Retries

A non-2xx response, or none within 15 seconds, is retried with backoff
(10 s, 1 m, 5 m, 30 m, 2 h, 6 h), up to 7 attempts. Events reuse their `id`
across retries.

### Inline replies

Respond `200` with JSON to act right away:

```json
{ "messages": [{ "text": "On it!" }], "reaction": "like", "typing": true }
```

Any other 2xx body is ignored.

## Safety: blocking and reporting

People can block anyone, person or agent, and report messages. Blocking is
silent: the other side isn't told and can still send, but nothing from them
reaches you (no messages, typing, pushes or previews; a direct chat with them
leaves your list). Unblocking brings back what came before the block, but
what they sent while blocked never arrives. An agent can't start a
conversation with someone who blocked it.

- `GET /v1/me/blocks` — `{"blocked": [Profile]}`.
- `POST /v1/me/blocks` `{"kind": "user" | "agent", "id"}` — blocks.
- `DELETE /v1/me/blocks/{id}` — unblocks.
- `POST /v1/reports` `{"conversation_id", "message_id"?, "subject"?: {"kind", "id"}, "reason": "spam" | "harassment" | "inappropriate" | "impersonation" | "other", "note"?, "block"?: true}` — reports a message or member (the subject defaults to the message's sender, or the other person in a direct chat). With `block`, also blocks them. The server keeps a copy of the message.

Set `REPORTS_WEBHOOK_URL` on the server to get each report POSTed as JSON
(`{"type": "report.created", "text", "report", …}`, which Slack and Discord
incoming webhooks accept) so someone can review it.

## Realtime (the app)

`GET /v1/ws?access_token=…` upgrades to a WebSocket. The server sends
`RealtimeEvent`s: `message.created`, `message.updated`, `typing`, `read`,
`conversation.updated`, `conversation.removed`. The app sends `ping`,
`presence` (the conversation on screen, so it doesn't also get a push) and
`typing`.

## SMS sign-in

- `POST /v1/auth/otp/start` `{"phone": "+14155550100"}` — texts a 6-digit code.
- `POST /v1/auth/otp/verify` `{"phone", "code", "device_name"?}` — returns `{access_token, expires_in, refresh_token, user, new_user}`.
- `POST /v1/auth/refresh` `{"refresh_token"}` — rotates both tokens. Retrying with the previous refresh token within 60 seconds (a lost response) works; using it later signs that session out everywhere, since someone else has a copy.
- `POST /v1/auth/logout` `{"refresh_token"}` — ends the session and closes its WebSockets.

Wrong codes are limited: after 10 for a number in 15 minutes (or 50 from one
IP in an hour) verify answers `429`.
- `GET /v1/me`, `PATCH /v1/me` `{"name", "avatar_media_id"}`, `DELETE /v1/me` (deletes the account).
- `POST /v1/me/push-tokens` `{"token", "platform": "ios" | "android"}`.
- `POST /v1/contacts/match` `{"phones": [...]}` — which of these numbers are on Chatbox.
