import { createServer } from "node:http";
import { Chatbox, createWebhookHandler } from "@chatbox/sdk";

const chatbox = new Chatbox({
  baseUrl: process.env.CHATBOX_BASE_URL,
  apiKey: process.env.CHATBOX_API_KEY,
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const handleWebhook = createWebhookHandler({
  secret: process.env.CHATBOX_WEBHOOK_SECRET ?? "",

  async onMessage({ conversation, message, sender, trigger }) {
    // In a group where this agent hears everything, answer only when @mentioned or replied to.
    if (trigger === "all") return;

    await chatbox.typing(conversation.id, "start");
    await sleep(800);

    // Answer inline: these messages are sent as the agent's reply.
    return {
      reaction: message.text?.toLowerCase().includes("love") ? "love" : undefined,
      messages: [
        {
          text: message.text ? `You said: ${message.text}` : `Thanks for that, ${sender.name ?? "friend"}!`,
          attachments: message.attachments.map((media) => ({ media_id: media.id })),
          reply_to_id: conversation.type === "group" ? message.id : undefined,
        },
      ],
    };
  },

  onReaction({ reaction, actor, type }) {
    console.log(`${actor.name} ${type === "reaction.added" ? "added" : "removed"} ${reaction.emoji ?? reaction.type}`);
  },

  onEvent(event) {
    console.log(`event: ${event.type}`);
  },
});

const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/webhook") {
    res.writeHead(req.url === "/" ? 200 : 404).end(req.url === "/" ? "Echo agent is running. POST /webhook" : "");
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }
  const response = await handleWebhook(
    new Request(`http://localhost${req.url}`, { method: "POST", headers, body: Buffer.concat(chunks) }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`Echo agent listening on http://localhost:${port}/webhook`));
