import { Chatbox, createWebhookHandler } from "@chatbox/sdk";
import type { Conversation, Message, Session } from "@chatbox/protocol";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, expect, inject, it } from "vitest";

const base = inject("baseUrl");
const port = inject("mockPort") + 10;
let server: Server;
const streamed: Promise<Message>[] = [];

/** The SDK, end to end against the real Worker: client calls, signed webhooks, inline replies, streaming. */
async function signIn(phone: string): Promise<Session> {
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(
      (r) => r.json(),
    );
  const start = (await post("/v1/auth/otp/start", { phone })) as { dev_code: string; phone: string };
  return (await post("/v1/auth/otp/verify", { phone: start.phone, code: start.dev_code })) as Session;
}

let person: Chatbox;
let agent: Chatbox;

beforeAll(async () => {
  const session = await signIn(`+1415555${String(Date.now() % 10000).padStart(4, "0")}`);
  person = new Chatbox({ accessToken: session.access_token, baseUrl: base });
  const handle = `sdk${Date.now().toString(36).slice(-6)}`;
  const created = await person.request<{ credentials: { api_key: string; webhook_secret: string } }>("POST", "/v1/me/agents", {
    body: { handle, name: "SDK Agent", webhook_url: `http://127.0.0.1:${port}/` },
  });
  agent = new Chatbox({ apiKey: created.credentials.api_key, baseUrl: base });

  const handler = createWebhookHandler({
    secret: created.credentials.webhook_secret,
    onMessage: async (event) => {
      if (event.message.text === "stream please") {
        streamed.push(
          (async () => {
            const stream = await agent.stream(event.conversation.id);
            for (const word of ["Once ", "upon ", "a ", "time"]) stream.append(word);
            return stream.done();
          })(),
        );
        return null;
      }
      return `You said: ${event.message.text}`;
    },
  });
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const response = await handler(
      new Request(`http://127.0.0.1:${port}${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  (globalThis as { handle?: string }).handle = handle;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function waitFor<T>(fn: () => Promise<T | undefined>, ms = 10_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("timed out");
}

it("answers inline through createWebhookHandler", async () => {
  const handle = (globalThis as { handle?: string }).handle!;
  const conversation: Conversation = await person.conversations.create({
    participants: [{ handle }],
    message: { text: "ping from the SDK" },
  });
  const reply = await waitFor(async () => {
    const page = await person.messages.list(conversation.id);
    return page.messages.find((m) => m.text === "You said: ping from the SDK");
  });
  expect(reply.sender.kind).toBe("agent");
  expect((await agent.agent.testWebhook()).ok).toBe(true);
});

it("streams a reply with chatbox.stream()", async () => {
  const handle = (globalThis as { handle?: string }).handle!;
  const conversation = await person.conversations.create({ participants: [{ handle }] });
  await person.messages.create(conversation.id, { text: "stream please" });
  await waitFor(async () => streamed[0]);
  const final = await streamed[0]!;
  expect(final).toMatchObject({ text: "Once upon a time", streaming: false, edited_at: null });
});
