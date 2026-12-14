# Echo agent

The smallest Chatbox agent: a Node webhook server in [one file](src/server.ts).

- Shows the typing bubble, then echoes what you said, with your photos and voice notes sent back.
- Hearts any message that says "love".
- In a group it answers only when @mentioned or replied to.

## Run it

1. Start the Chatbox server (`pnpm dev:server`), sign in to the app, and create an agent under **Settings → Agents**. Copy its API key and webhook secret.
2. Start the agent:

   ```bash
   CHATBOX_BASE_URL=http://localhost:8787 \
   CHATBOX_API_KEY=cb_sk_… \
   CHATBOX_WEBHOOK_SECRET=whsec_… \
   PORT=3000 \
   pnpm --filter @chatbox/example-echo-agent start
   ```

3. Set the agent's webhook URL to `http://localhost:3000/webhook`, then message it from the app.

The reply is sent inline, in the webhook response:

```ts
return {
  reaction: "love",
  messages: [{ text: `You said: ${message.text}`, attachments: [...] }],
};
```

For a slower agent, such as one that calls a model, return nothing and reply
later with `chatbox.send(...)` or `chatbox.stream(...)`.
