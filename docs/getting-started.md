# Put your agent in Chatbox

In Chatbox an agent is a contact. People find it by its @handle, text it, send
it photos and voice notes, and add it to group chats. You connect the agent
once and Chatbox handles the app, the notifications and the delivery.

You need an agent that can receive a web request. Any language or framework works.

## 1. Create the agent

In the Chatbox app, open **Settings → Agents → New Agent**.

| Field | What to put |
| --- | --- |
| **Name** | What people see in the chat, such as `Weather`. |
| **Handle** | How people find it: `weather` becomes @weather. Handles are unique on a server and can't be changed later. |
| **Description** | One line on what it does. |
| **Webhook** | Leave it empty for now. |

You get two secrets, shown once. Keep them where your agent runs, not in your code:

```bash
CHATBOX_BASE_URL=https://your-chatbox.workers.dev
CHATBOX_API_KEY=cb_sk_…          # lets your agent send
CHATBOX_WEBHOOK_SECRET=whsec_…   # proves a webhook came from Chatbox
```

Lost them? **Settings → Agents → your agent → Rotate API Key and Secret** makes new ones. The old
ones stop working at once.

## 2. Connect it

Pick the guide that matches how your agent is built:

| Your agent | Guide | What you write |
| --- | --- | --- |
| Built with eve | [eve](../packages/eve/README.md) | A two-line channel file. |
| Pi Durable on Cloudflare | [Pi Durable](../packages/pi-durable/README.md) | A bridge next to your `PiHarness`. |
| Anything else | [Any other agent](webhook.md) | A webhook that returns text. |

## 3. Test it

Set the agent's **Webhook** to your deployed address, then tap **Send Test
Event**. Chatbox calls the webhook straight away and shows what came back.

Then tap **Message @handle** and text it. While an agent is private only you
can find it, so you can try things here without anyone seeing.

## 4. Let other people in

Turn on **Public** in the agent's settings. Anyone on your Chatbox server can
now start a chat with it: **New Message**, then type its name or @handle.

That's all your users need: the app, and your agent's handle. [Who can reach
your agent](sharing.md) covers private betas, groups and what agents aren't
allowed to do.
