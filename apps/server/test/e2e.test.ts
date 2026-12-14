import type {
  Conversation,
  Message,
  MessagePage,
  OwnedAgent,
  RealtimeEvent,
  Session,
  WebhookEvent,
  WebhookReply,
} from "@chatbox/protocol";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

const base = inject("baseUrl");
const mockPort = inject("mockPort");

// --- A mock agent server and Expo push endpoint --------------------------------

type Received = { agent: string; event: WebhookEvent; validSignature: boolean };
const webhooks: Received[] = [];
const pushes: { to: string; title: string; body: string; data: Record<string, string> }[] = [];
const secrets = new Map<string, string>();
const replies = new Map<string, (event: WebhookEvent) => WebhookReply | undefined>();
let mock: Server;

function verify(body: string, header: string | undefined, secret: string): boolean {
  const parts = Object.fromEntries((header ?? "").split(",").map((p) => p.split("=") as [string, string]));
  if (!parts.t || !parts.v1) return false;
  const expected = createHmac("sha256", secret).update(`${parts.t}.${body}`).digest("hex");
  return expected.length === parts.v1.length && timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

beforeAll(async () => {
  mock = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url === "/push") {
        pushes.push(...(JSON.parse(body) as typeof pushes));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));
        return;
      }
      const agent = req.url!.split("/").pop()!;
      const event = JSON.parse(body) as WebhookEvent;
      webhooks.push({ agent, event, validSignature: verify(body, req.headers["chatbox-signature"] as string, secrets.get(agent) ?? "") });
      const reply = replies.get(agent)?.(event);
      res.writeHead(200, { "content-type": "application/json" }).end(reply ? JSON.stringify(reply) : "ok");
    });
  });
  await new Promise<void>((resolve) => mock.listen(mockPort, "127.0.0.1", resolve));
});

afterAll(() => new Promise<void>((resolve) => mock.close(() => resolve())));

// --- Helpers -------------------------------------------------------------------

type Caller = { token: string };

async function api<T>(caller: Caller | null, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(caller ? { authorization: `Bearer ${caller.token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw Object.assign(new Error(`${method} ${path} → ${response.status} ${text}`), { status: response.status });
  return JSON.parse(text) as T;
}

async function status(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 200;
  } catch (error) {
    return (error as { status: number }).status;
  }
}

let phoneCounter = 0;
function freshPhone(): string {
  const n = (Date.now() % 9000) + 1000 + phoneCounter++;
  return `+1415555${String(n).padStart(4, "0").slice(-4)}`;
}

async function signIn(name: string): Promise<Caller & { session: Session; phone: string }> {
  const phone = freshPhone();
  const start = await api<{ dev_code: string; phone: string }>(null, "POST", "/v1/auth/otp/start", { phone });
  const session = await api<Session>(null, "POST", "/v1/auth/otp/verify", { phone: start.phone, code: start.dev_code });
  const caller = { token: session.access_token, session, phone: start.phone };
  await api(caller, "PATCH", "/v1/me", { name });
  return caller;
}

async function makeAgent(owner: Caller, handle: string, opts: Record<string, unknown> = {}) {
  const created = await api<{ agent: OwnedAgent; credentials: { api_key: string; webhook_secret: string } }>(
    owner,
    "POST",
    "/v1/me/agents",
    { handle, name: handle, webhook_url: `http://127.0.0.1:${mockPort}/webhook/${handle}`, ...opts },
  );
  secrets.set(handle, created.credentials.webhook_secret);
  return { agent: created.agent, token: created.credentials.api_key, credentials: created.credentials };
}

async function eventually<T>(fn: () => T | undefined | Promise<T | undefined>, what: string, ms = 10_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = await fn();
    if (value !== undefined && value !== false) return value as T;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function socket(caller: Caller) {
  const events: RealtimeEvent[] = [];
  const ws = new WebSocket(`${base.replace("http", "ws")}/v1/ws?access_token=${caller.token}`);
  ws.addEventListener("message", (e) => events.push(JSON.parse(String(e.data)) as RealtimeEvent));
  const ready = eventually(() => events.find((e) => e.type === "ready"), "socket ready");
  return { ws, events, ready, send: (data: unknown) => ws.send(JSON.stringify(data)) };
}

const handle = (name: string) => `${name}${Date.now().toString(36).slice(-5)}`;

// --- Tests ---------------------------------------------------------------------

describe("Chatbox API", () => {
  let alice: Awaited<ReturnType<typeof signIn>>;
  let bob: Awaited<ReturnType<typeof signIn>>;
  let echo: Awaited<ReturnType<typeof makeAgent>>;

  beforeAll(async () => {
    alice = await signIn("Alice");
    bob = await signIn("Bob");
    echo = await makeAgent(alice, handle("echo"), { public: true });
    replies.set(echo.agent.handle, (event) =>
      event.type === "message.received"
        ? { messages: [{ text: `echo: ${event.message.text}` }], reaction: "like" }
        : undefined,
    );
  });

  it("signs in with an SMS code and refreshes the session", async () => {
    expect(alice.session.new_user).toBe(true);
    expect(alice.session.user.phone).toBe(alice.phone);
    const me = await api<{ name: string }>(alice, "GET", "/v1/me");
    expect(me.name).toBe("Alice");
    const refreshed = await api<Session>(null, "POST", "/v1/auth/refresh", { refresh_token: alice.session.refresh_token });
    expect(refreshed.refresh_token).not.toBe(alice.session.refresh_token);
    // Sent again straight away (a retry after a lost response), the old token still works...
    const retried = await api<Session>(null, "POST", "/v1/auth/refresh", { refresh_token: alice.session.refresh_token });
    expect(retried.refresh_token).not.toBe(refreshed.refresh_token);
    // ...but once it's two rotations old it's refused.
    expect(await status(api(null, "POST", "/v1/auth/refresh", { refresh_token: alice.session.refresh_token }))).toBe(401);
    alice.token = retried.access_token;
  });

  it("rejects a wrong code and accepts fixed test numbers", async () => {
    const phone = freshPhone();
    await api(null, "POST", "/v1/auth/otp/start", { phone });
    expect(await status(api(null, "POST", "/v1/auth/otp/verify", { phone, code: "000000" }))).toBe(401);
    const session = await api<Session>(null, "POST", "/v1/auth/otp/verify", { phone: "+15005550006", code: "424242" });
    expect(session.user.phone).toBe("+15005550006");
  });

  it("delivers a signed webhook and posts the agent's inline reply and tapback", async () => {
    const live = socket(alice);
    await live.ready;
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ handle: echo.agent.handle }],
      message: { text: "hello there" },
    });
    expect(conversation.type).toBe("direct");

    const hook = await eventually(
      () => webhooks.find((w) => w.agent === echo.agent.handle && w.event.type === "message.received"),
      "message.received webhook",
    );
    expect(hook.validSignature).toBe(true);
    if (hook.event.type !== "message.received") throw new Error();
    expect(hook.event.trigger).toBe("direct");
    expect(hook.event.sender).toMatchObject({ kind: "user", name: "Alice", phone: null });
    expect(webhooks.some((w) => w.agent === echo.agent.handle && w.event.type === "conversation.created")).toBe(true);

    const reply = await eventually(
      () =>
        live.events.find(
          (e): e is Extract<RealtimeEvent, { type: "message.created" }> =>
            e.type === "message.created" && e.message.text === "echo: hello there",
        ),
      "agent reply over the socket",
    );
    expect(reply.message.sender).toEqual({ kind: "agent", id: echo.agent.id });
    const page = await api<{ messages: Message[] }>(alice, "GET", `/v1/conversations/${conversation.id}/messages`);
    const mine = page.messages.find((m) => m.text === "hello there")!;
    await eventually(async () => {
      const fresh = await api<Message>(alice, "GET", `/v1/messages/${mine.id}`);
      return fresh.reactions.find((r) => r.type === "like" && r.actor.id === echo.agent.id);
    }, "agent tapback");
    live.ws.close();
  });

  it("finds the same direct conversation again instead of opening another", async () => {
    const a = await api<Conversation>(alice, "POST", "/v1/conversations", { participants: [{ phone: bob.phone }] });
    const b = await api<Conversation>(bob, "POST", "/v1/conversations", { participants: [{ phone: alice.phone }] });
    expect(a.id).toBe(b.id);
  });

  it("lets people choose what an agent hears in a group", async () => {
    const group = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ phone: bob.phone }, { handle: echo.agent.handle }],
      name: "Weekend",
    });
    expect(group.type).toBe("group");
    expect(group.participants.find((p) => p.kind === "agent")?.trigger).toBe("mentions");

    const before = webhooks.length;
    await api(alice, "POST", `/v1/conversations/${group.id}/messages`, { text: "no mention here" });
    await api(alice, "POST", `/v1/conversations/${group.id}/messages`, { text: `hey @${echo.agent.handle} what's up` });
    const mention = await eventually(
      () =>
        webhooks
          .slice(before)
          .find((w) => w.event.type === "message.received" && w.event.trigger === "mention"),
      "mention webhook",
    );
    if (mention.event.type !== "message.received") throw new Error();
    expect(mention.event.message.mentions).toEqual([{ kind: "agent", id: echo.agent.id }]);
    await new Promise((r) => setTimeout(r, 500));
    expect(
      webhooks.slice(before).some((w) => w.event.type === "message.received" && w.event.message.text === "no mention here"),
    ).toBe(false);

    const unread = await api<{ conversations: Conversation[] }>(bob, "GET", "/v1/conversations");
    const seen = unread.conversations.find((c) => c.id === group.id)!;
    expect(seen.name).toBe("Weekend");
    expect(seen.unread_count).toBeGreaterThanOrEqual(2);

    // Bob sets the agent to hear everything in this group.
    const updated = await api<Conversation>(bob, "PATCH", `/v1/conversations/${group.id}/participants/agent/${echo.agent.id}`, {
      trigger: "all",
    });
    expect(updated.participants.find((p) => p.kind === "agent")?.trigger).toBe("all");
    await api(bob, "POST", `/v1/conversations/${group.id}/messages`, { text: "now it hears this" });
    await eventually(
      () =>
        webhooks.find(
          (w) => w.event.type === "message.received" && w.event.message.text === "now it hears this" && w.event.trigger === "all",
        ),
      "trigger all webhook",
    );

  });

  it("stops agents talking to each other past max_agent_streak", async () => {
    const one = await makeAgent(alice, handle("one"));
    const two = await makeAgent(alice, handle("two"), { group_trigger: "all" });
    const group = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ handle: one.agent.handle }, { handle: two.agent.handle }],
    });
    await api(alice, "PATCH", `/v1/conversations/${group.id}`, { max_agent_streak: 1 });
    await api(one, "POST", `/v1/conversations/${group.id}/messages`, { text: "agent says one" });
    await api(one, "POST", `/v1/conversations/${group.id}/messages`, { text: "agent says two" });
    await eventually(
      () => webhooks.find((w) => w.agent === two.agent.handle && w.event.type === "message.received"),
      "first agent message delivered",
    );
    await new Promise((r) => setTimeout(r, 700));
    const heard = webhooks.filter((w) => w.agent === two.agent.handle && w.event.type === "message.received");
    expect(heard.map((w) => (w.event.type === "message.received" ? w.event.message.text : ""))).toEqual(["agent says one"]);
    if (heard[0]!.event.type === "message.received") expect(heard[0]!.event.agent_streak).toBe(1);

    // A person speaking resets the streak.
    await api(alice, "POST", `/v1/conversations/${group.id}/messages`, { text: "human here" });
    await api(one, "POST", `/v1/conversations/${group.id}/messages`, { text: "agent says three" });
    await eventually(
      () =>
        webhooks.find(
          (w) => w.agent === two.agent.handle && w.event.type === "message.received" && w.event.message.text === "agent says three",
        ),
      "delivery after reset",
    );
  });

  it("streams an agent reply with edits, without marking it edited", async () => {
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ handle: echo.agent.handle }],
    });
    const live = socket(alice);
    await live.ready;
    const draft = await api<Message>(echo, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "", streaming: true });
    expect(draft.streaming).toBe(true);
    await api(echo, "PATCH", `/v1/messages/${draft.id}`, { text: "The weather", done: false });
    const done = await api<Message>(echo, "PATCH", `/v1/messages/${draft.id}`, { text: "The weather is fine", done: true });
    expect(done).toMatchObject({ streaming: false, edited_at: null, text: "The weather is fine" });
    await eventually(
      () => live.events.find((e) => e.type === "message.updated" && e.message.id === draft.id && !e.message.streaming),
      "finished stream over the socket",
    );
    live.ws.close();
  });

  it("shows agent typing to people", async () => {
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ handle: echo.agent.handle }],
    });
    const live = socket(alice);
    await live.ready;
    await api(echo, "POST", `/v1/conversations/${conversation.id}/typing`, { state: "start" });
    const typing = await eventually(() => live.events.find((e) => e.type === "typing"), "typing event");
    expect(typing).toMatchObject({ actor: { kind: "agent", id: echo.agent.id }, state: "start" });
    live.ws.close();
  });

  it("uploads media and serves it by signed URL with Range support", async () => {
    const bytes = new Uint8Array(4096).map((_, i) => i % 256);
    const response = await fetch(`${base}/v1/media`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${echo.token}`,
        "content-type": "audio/mp4",
        "x-filename": "note.m4a",
        "x-duration-ms": "4200",
        "x-voice-note": "1",
        "x-waveform": "0.1,0.5,0.9",
      },
      body: bytes,
    });
    const media = (await response.json()) as { id: string; url: string; voice_note: boolean; kind: string; waveform: number[] };
    expect(media).toMatchObject({ kind: "audio", voice_note: true, waveform: [0.1, 0.5, 0.9] });
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ handle: echo.agent.handle }],
    });
    const message = await api<Message>(echo, "POST", `/v1/conversations/${conversation.id}/messages`, {
      attachments: [{ media_id: media.id }],
    });
    expect(message.attachments[0]?.id).toBe(media.id);

    const full = await fetch(message.attachments[0]!.url);
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes);
    const partial = await fetch(message.attachments[0]!.url, { headers: { range: "bytes=100-199" } });
    expect(partial.status).toBe(206);
    expect((await partial.arrayBuffer()).byteLength).toBe(100);
    const tail = await fetch(message.attachments[0]!.url, { headers: { range: "bytes=-96" } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get("content-range")).toBe("bytes 4000-4095/4096");
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.slice(4000));
    expect((await fetch(message.attachments[0]!.url.replace(/sig=\w/, "sig=0"))).status).toBe(403);
    // Only people in the conversation can look a file up.
    expect(await status(api(alice, "GET", `/v1/media/${media.id}`))).toBe(200);
    expect(await status(api(bob, "GET", `/v1/media/${media.id}`))).toBe(404);
    // A file you can see can be forwarded; a stranger's upload can't be attached.
    const forwarded = await api<Message>(alice, "POST", `/v1/conversations/${conversation.id}/messages`, {
      attachments: [{ media_id: media.id }],
    });
    expect(forwarded.attachments[0]?.id).toBe(media.id);
    const elsewhere = await api<Conversation>(bob, "POST", "/v1/conversations", { participants: [{ phone: alice.phone }] });
    expect(
      await status(api(bob, "POST", `/v1/conversations/${elsewhere.id}/messages`, { attachments: [{ media_id: media.id }] })),
    ).toBe(403);
  });

  it("sends read receipts and pushes notifications to people who aren't looking", async () => {
    await api(bob, "POST", "/v1/me/push-tokens", { token: "ExponentPushToken[bob-test]", platform: "ios" });
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", { participants: [{ phone: bob.phone }] });
    const live = socket(alice);
    await live.ready;
    const sent = await api<Message>(alice, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "are you there?" });
    const push = await eventually(() => pushes.find((p) => p.body === "are you there?"), "push to Bob");
    expect(push).toMatchObject({ to: "ExponentPushToken[bob-test]", title: "Alice" });

    await api(bob, "POST", `/v1/conversations/${conversation.id}/read`, {});
    const read = await eventually(() => live.events.find((e) => e.type === "read"), "read receipt");
    expect(read).toMatchObject({ message_id: sent.id, actor: { kind: "user" } });

    // Bob looking at the conversation: no push.
    const bobLive = socket(bob);
    await bobLive.ready;
    bobLive.send({ type: "presence", state: "active", conversation_id: conversation.id });
    await new Promise((r) => setTimeout(r, 200));
    await api(alice, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "you're looking at this" });
    await eventually(
      () => bobLive.events.find((e) => e.type === "message.created" && e.message.text === "you're looking at this"),
      "realtime to Bob",
    );
    await new Promise((r) => setTimeout(r, 500));
    expect(pushes.some((p) => p.body === "you're looking at this")).toBe(false);
    live.ws.close();
    bobLive.ws.close();
  });

  it("stops pushing to a device once its session ends", async () => {
    const hank = await signIn("Hank");
    await api(hank, "POST", "/v1/me/push-tokens", { token: "ExponentPushToken[hank-test]", platform: "ios" });
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", { participants: [{ phone: hank.phone }] });
    await api(alice, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "hi hank" });
    await eventually(() => pushes.find((p) => p.to === "ExponentPushToken[hank-test]"), "push to Hank");

    await api(null, "POST", "/v1/auth/logout", { refresh_token: hank.session.refresh_token });
    await api(alice, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "still there?" });
    await new Promise((r) => setTimeout(r, 500));
    expect(pushes.some((p) => p.body === "still there?")).toBe(false);
  });

  it("edits, unsends and reacts with the iMessage rules", async () => {
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", { participants: [{ phone: bob.phone }] });
    const message = await api<Message>(alice, "POST", `/v1/conversations/${conversation.id}/messages`, {
      text: "typo",
      client_id: "c-1",
    });
    const again = await api<Message>(alice, "POST", `/v1/conversations/${conversation.id}/messages`, {
      text: "typo",
      client_id: "c-1",
    });
    expect(again.id).toBe(message.id);

    const edited = await api<Message>(alice, "PATCH", `/v1/messages/${message.id}`, { text: "fixed" });
    expect(edited.edited_at).not.toBeNull();
    expect(await status(api(bob, "PATCH", `/v1/messages/${message.id}`, { text: "hijack" }))).toBe(403);

    await api(bob, "POST", `/v1/messages/${message.id}/reactions`, { type: "love" });
    const swapped = await api<Message>(bob, "POST", `/v1/messages/${message.id}/reactions`, { type: "😂" });
    expect(swapped.reactions.map((r) => r.type)).toEqual(["laugh"]);
    const emoji = await api<Message>(bob, "POST", `/v1/messages/${message.id}/reactions`, { type: "🎉" });
    expect(emoji.reactions.map((r) => r.emoji ?? r.type).sort()).toEqual(["laugh", "🎉"].sort());
    await api(bob, "DELETE", `/v1/messages/${message.id}/reactions/${encodeURIComponent("🎉")}`);
    const toned = await api<Message>(bob, "POST", `/v1/messages/${message.id}/reactions`, { type: "👍🏽" });
    expect(toned.reactions.some((r) => r.emoji === "👍🏽")).toBe(true);
    for (const type of ["%", "ok", "🎉🎉"]) {
      expect(await status(api(bob, "POST", `/v1/messages/${message.id}/reactions`, { type }))).toBe(400);
    }

    const unsent = await api<Message>(alice, "DELETE", `/v1/messages/${message.id}`);
    expect(unsent).toMatchObject({ text: null, reactions: [] });
    expect(unsent.unsent_at).not.toBeNull();
  });

  it("keeps metadata to its sender and pages forward with next_after", async () => {
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", { participants: [{ phone: bob.phone }] });
    const path = `/v1/conversations/${conversation.id}/messages`;
    const first = await api<Message>(alice, "POST", path, { text: "one", metadata: { secret: 1 } });
    expect(first.metadata).toEqual({ secret: 1 });
    await api(alice, "POST", path, { text: "two" });
    await api(alice, "POST", path, { text: "three" });

    const mine = await api<MessagePage>(alice, "GET", `${path}?limit=50`);
    expect(mine.messages.find((m) => m.id === first.id)?.metadata).toEqual({ secret: 1 });
    const theirs = await api<MessagePage>(bob, "GET", `${path}?limit=50`);
    expect(theirs.messages.find((m) => m.id === first.id)?.metadata).toBeNull();

    const page = await api<MessagePage>(bob, "GET", `${path}?after=${first.id}&limit=1`);
    expect(page.messages.map((m) => m.text)).toEqual(["two"]);
    const rest = await api<MessagePage>(bob, "GET", `${path}?after=${page.next_after}&limit=1`);
    expect(rest.messages.map((m) => m.text)).toEqual(["three"]);
    expect(rest.next_after).toBeNull();
    // A message needs something in it.
    expect(await status(api(echo, "POST", "/v1/messages", { to: alice.phone }))).toBe(400);
  });

  it("only lets an agent reach people who have talked to it", async () => {
    // Alice talked to echo, so echo can text her number.
    const sent = await api<Message>(echo, "POST", "/v1/messages", { to: alice.phone, text: "reminder: stand-up" });
    expect(sent.text).toBe("reminder: stand-up");
    const stranger = freshPhone();
    expect(await status(api(echo, "POST", "/v1/messages", { to: stranger, text: "spam" }))).toBe(403);

    // Being in a group together isn't enough: Gina has to have written there.
    const gina = await signIn("Gina");
    const group = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ phone: gina.phone }, { handle: echo.agent.handle }],
    });
    expect(await status(api(echo, "POST", "/v1/messages", { to: gina.phone, text: "hi" }))).toBe(403);
    await api(gina, "POST", `/v1/conversations/${group.id}/messages`, { text: "hello all" });
    expect(await status(api(echo, "POST", "/v1/messages", { to: gina.phone, text: "hi gina" }))).toBe(200);

    // Once removed from the group, it can't start new conversations with her.
    await api(alice, "DELETE", `/v1/conversations/${group.id}/participants/agent/${echo.agent.id}`);
    expect(
      await status(api(echo, "POST", "/v1/conversations", { participants: [{ phone: gina.phone }], group: true })),
    ).toBe(403);
  });

  it("tests the webhook and manages agents", async () => {
    const result = await api<{ ok: boolean; status: number }>(echo, "POST", "/v1/agent/webhook/test");
    expect(result).toMatchObject({ ok: true, status: 200 });
    expect(webhooks.some((w) => w.event.type === "ping" && w.validSignature)).toBe(true);

    const found = await api<{ agents: { handle: string }[] }>(bob, "GET", `/v1/agents?q=${echo.agent.handle.slice(0, 4)}`);
    expect(found.agents.map((a) => a.handle)).toContain(echo.agent.handle);
    expect(await status(api(bob, "POST", "/v1/me/agents", { handle: echo.agent.handle, name: "dupe" }))).toBe(409);

    const rotated = await api<{ api_key: string }>(alice, "POST", `/v1/me/agents/${echo.agent.id}/rotate`);
    expect(await status(api(echo, "GET", "/v1/agent"))).toBe(401);
    echo.token = rotated.api_key;
    secrets.set(echo.agent.handle, (rotated as unknown as { webhook_secret: string }).webhook_secret);
    expect((await api<OwnedAgent>(echo, "GET", "/v1/agent")).handle).toBe(echo.agent.handle);
  });

  it("hides a deleted conversation until someone writes again", async () => {
    const carol = await signIn("Carol");
    const conversation = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ phone: carol.phone }],
      message: { text: "first" },
    });
    await api(carol, "DELETE", `/v1/conversations/${conversation.id}`);
    let list = await api<{ conversations: Conversation[] }>(carol, "GET", "/v1/conversations");
    expect(list.conversations.some((c) => c.id === conversation.id)).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    await api(alice, "POST", `/v1/conversations/${conversation.id}/messages`, { text: "second" });
    list = await api<{ conversations: Conversation[] }>(carol, "GET", "/v1/conversations");
    expect(list.conversations.find((c) => c.id === conversation.id)?.last_message?.text).toBe("second");
    const page = await api<{ messages: Message[] }>(carol, "GET", `/v1/conversations/${conversation.id}/messages`);
    expect(page.messages.map((m) => m.text)).toEqual(["second"]);
  });

  it("blocks someone everywhere without telling them, and takes reports", async () => {
    const erin = await signIn("Erin");
    const frank = await signIn("Frank");
    const frankRef = { kind: "user" as const, id: frank.session.user.id };
    await api(erin, "POST", "/v1/me/push-tokens", { token: "ExponentPushToken[erin-test]", platform: "ios" });
    const direct = await api<Conversation>(frank, "POST", "/v1/conversations", {
      participants: [{ phone: erin.phone }],
      message: { text: "hi erin" },
    });
    const group = await api<Conversation>(alice, "POST", "/v1/conversations", {
      participants: [{ phone: erin.phone }, { phone: frank.phone }],
    });

    const blocked = await api<{ blocked: { id: string }[] }>(erin, "POST", "/v1/me/blocks", frankRef);
    expect(blocked.blocked.map((p) => p.id)).toEqual([frank.session.user.id]);
    expect(await status(api(erin, "POST", "/v1/me/blocks", { kind: "user", id: erin.session.user.id }))).toBe(400);
    let list = await api<{ conversations: Conversation[] }>(erin, "GET", "/v1/conversations");
    expect(list.conversations.some((c) => c.id === direct.id)).toBe(false);

    // Frank can still send, but Erin gets nothing: no event, no push, no unread, no preview.
    const live = socket(erin);
    await live.ready;
    const sent = await api<Message>(frank, "POST", `/v1/conversations/${direct.id}/messages`, { text: "you there?" });
    expect(sent.text).toBe("you there?");
    await api(alice, "POST", `/v1/conversations/${group.id}/messages`, { text: "from alice" });
    await new Promise((r) => setTimeout(r, 20));
    const fromFrank = await api<Message>(frank, "POST", `/v1/conversations/${group.id}/messages`, { text: "last word" });
    await eventually(() => live.events.find((e) => e.type === "message.created" && e.message.text === "from alice"), "Alice's message");
    await new Promise((r) => setTimeout(r, 500));
    const texts = live.events.flatMap((e) => (e.type === "message.created" ? [e.message.text] : []));
    expect(texts).not.toContain("you there?");
    expect(texts).not.toContain("last word");
    expect(pushes.some((p) => p.to === "ExponentPushToken[erin-test]" && /you there|last word/.test(p.body))).toBe(false);
    live.ws.close();

    const page = await api<{ messages: Message[] }>(erin, "GET", `/v1/conversations/${group.id}/messages`);
    expect(page.messages.map((m) => m.text)).toEqual(["from alice"]);
    expect(await status(api(erin, "GET", `/v1/messages/${fromFrank.id}`))).toBe(404);
    list = await api<{ conversations: Conversation[] }>(erin, "GET", "/v1/conversations");
    const groupForErin = list.conversations.find((c) => c.id === group.id);
    expect(groupForErin?.last_message?.text).toBe("from alice");
    expect(groupForErin?.unread_count).toBe(1);

    // Reports name the sender of a message, or need a subject in a group.
    const report = await api<{ subject: { id: string }; blocked: boolean }>(erin, "POST", "/v1/reports", {
      conversation_id: group.id,
      message_id: fromFrank.id,
      reason: "harassment",
    });
    expect(report).toMatchObject({ subject: frankRef, blocked: false });
    expect(await status(api(erin, "POST", "/v1/reports", { conversation_id: group.id, reason: "spam" }))).toBe(400);
    expect(
      await status(api(erin, "POST", "/v1/reports", { conversation_id: group.id, subject: { kind: "user", id: erin.session.user.id }, reason: "spam" })),
    ).toBe(403);
    expect(await status(api(bob, "POST", "/v1/reports", { conversation_id: group.id, reason: "spam" }))).toBe(404);

    // Unblocking brings the direct chat back, with what came before the block,
    // but what Frank sent while blocked never arrives.
    const after = await api<{ blocked: unknown[] }>(erin, "DELETE", `/v1/me/blocks/${frank.session.user.id}`);
    expect(after.blocked).toEqual([]);
    list = await api<{ conversations: Conversation[] }>(erin, "GET", "/v1/conversations");
    const directForErin = list.conversations.find((c) => c.id === direct.id);
    expect(directForErin?.last_message?.text).toBe("hi erin");
    const directPage = await api<{ messages: Message[] }>(erin, "GET", `/v1/conversations/${direct.id}/messages`);
    expect(directPage.messages.map((m) => m.text)).toEqual(["hi erin"]);
    const groupPage = await api<{ messages: Message[] }>(erin, "GET", `/v1/conversations/${group.id}/messages`);
    expect(groupPage.messages.map((m) => m.text)).toEqual(["from alice"]);
    expect(await status(api(erin, "GET", `/v1/messages/${fromFrank.id}`))).toBe(404);
    const unhidden = await api<Message>(frank, "POST", `/v1/conversations/${direct.id}/messages`, { text: "sorry about that" });
    expect((await api<Message>(erin, "GET", `/v1/messages/${unhidden.id}`)).text).toBe("sorry about that");

    // Reporting a direct chat can block in the same step.
    const blockedByReport = await api<{ subject: { id: string }; blocked: boolean }>(erin, "POST", "/v1/reports", {
      conversation_id: direct.id,
      reason: "spam",
      block: true,
    });
    expect(blockedByReport).toMatchObject({ subject: frankRef, blocked: true });
    const now = await api<{ blocked: { id: string }[] }>(erin, "GET", "/v1/me/blocks");
    expect(now.blocked.map((p) => p.id)).toEqual([frank.session.user.id]);
  });

  it("deletes an account", async () => {
    const dave = await signIn("Dave");
    await api(dave, "DELETE", "/v1/me");
    expect(await status(api(dave, "GET", "/v1/me"))).toBe(401);
  });
});
