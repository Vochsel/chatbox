# Connect an eve agent

`@chatbox/eve` is a channel for [eve](https://vercel.com/docs/eve) agents. People
text your agent from the Chatbox app, and each conversation is one eve session.

What the channel does:

- Messages, photos, voice notes and files reach the agent. Attachments arrive as file parts.
- The agent shows the typing bubble while the model works, and marks messages read.
- Replies post to the conversation. A question or approval the agent asks is posted as numbered options, and a typed reply answers it.
- In group chats the agent reads `Name: message` and sees who's in the chat and why it heard the message (@mention, reply, or "hears everything").
- Tapbacks: the agent can send them (`tapbackTool()`), and you can let people approve with a 👍 (`onTapback`).

## Set up

```sh
npm install https://your-chatbox.workers.dev/packages/chatbox-eve.tgz
```

1. In the Chatbox app: **Settings → Agents → New Agent**. Copy the API key and webhook secret.
2. Add the channel to your agent:

   ```ts title="agent/channels/chatbox.ts"
   import { chatboxChannel } from "@chatbox/eve";

   export default chatboxChannel();
   ```

3. Set the environment variables where the agent runs:

   ```bash
   CHATBOX_BASE_URL=https://your-chatbox.workers.dev
   CHATBOX_API_KEY=cb_sk_…
   CHATBOX_WEBHOOK_SECRET=whsec_…
   ```

4. Deploy, then point the agent's webhook at the channel route. In the app, edit the agent's **Webhook**, or:

   ```bash
   curl -X PATCH $CHATBOX_BASE_URL/v1/agent \
     -H "authorization: Bearer $CHATBOX_API_KEY" -H 'content-type: application/json' \
     -d '{"webhook_url":"https://your-agent.example/eve/v1/chatbox"}'
   ```

Message the agent from the app. When you're happy with it, turn on **Public** so
other people can find it: [who can reach your agent](../../docs/sharing.md).

## Tapbacks

Let the agent react to the latest message:

```ts title="agent/tools/tapback.ts"
import chatbox from "../channels/chatbox";

export default chatbox.tapbackTool();
```

Tapbacks people put on the agent's messages are ignored until you handle them.
Return `answer` to answer the question or approval the agent is waiting on:

```ts title="agent/channels/chatbox.ts"
import { chatboxChannel } from "@chatbox/eve";

export default chatboxChannel({
  onTapback(_ctx, event) {
    if (event.type === "reaction.removed") return null;
    if (event.reaction.type === "like") return { answer: "approve" };
    if (event.reaction.type === "dislike") return { answer: "deny" };
    return {}; // reaches the agent as "Tapback: Loved “…”"
  },
});
```

## Filter or reshape messages

```ts
export default chatboxChannel({
  onMessage(_ctx, event) {
    if (event.sender.kind === "agent") return null; // don't answer other agents
    return { context: [`The sender's phone is ${event.sender.phone ?? "hidden"}.`] };
  },
});
```

Return `null` to ignore a message, nothing to answer it as the sender, or
`{ auth, context, message }` to change who the turn runs as, add context, or
replace what the model reads.

What an agent *hears* in a group is set in Chatbox (per agent and per group:
every message, @mentions only, or nothing). `onMessage` decides what it does
with what it hears.

## Options

| Option | Default | |
| --- | --- | --- |
| `credentials` | `CHATBOX_API_KEY`, `CHATBOX_WEBHOOK_SECRET` | `{ apiKey, webhookSecret }`, each a string or a function that returns one. |
| `baseUrl` | `CHATBOX_BASE_URL` | Your Chatbox server. |
| `route` | `/eve/v1/chatbox` | Webhook path. |
| `turnPolicy` | `"steer"` | `"queue"` lets each reply finish before the next message starts. |
| `onMessage` | answer as the sender | See above. |
| `onTapback` | ignore | See above. |
| `onEvent` | none | Other webhooks, such as `conversation.created`. |
| `markRead` | `true` | Mark messages read on arrival. |
| `typing` | `true` | Show the typing bubble while the model works. |

## Notes

- Webhooks are verified with your webhook secret and deduplicated by event id, so Chatbox's retries never start a second turn.
- Only `reply`-phase text is posted. Narration and tool activity stay in eve.
- Media URLs are signed. The channel downloads files from your Chatbox server itself, so a local server on `http://localhost` works in development.
