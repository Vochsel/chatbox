import { SIGNATURE_HEADER } from "@chatbox/sdk";
import { signWebhook } from "@chatbox/sdk";
import type { PiHarness, PiOperationResult } from "agents/harness/pi";
import { describe, expect, it, vi } from "vitest";
import { ChatboxPiBridge, messageToInput, type BridgeStorage } from "../src/index";

const secret = "whsec_pi";
const ann = { kind: "user", id: "usr_ann", name: "Ann", phone: "+14155550100", avatar_url: null, registered: true };

function event(id = "evt_1", overrides: Record<string, unknown> = {}) {
  return {
    id,
    type: "message.received",
    agent_id: "agt_pi",
    created_at: "",
    trigger: "direct",
    agent_streak: 0,
    sender: ann,
    conversation: { id: "cnv_1", type: "direct", name: null, participants: [] },
    message: { id: `msg_${id}`, text: "What's 47 × 19?", attachments: [] },
    ...overrides,
  };
}

class MemoryStorage implements BridgeStorage {
  map = new Map<string, unknown>();
  async get<T>(key: string) {
    return this.map.get(key) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.map.set(key, structuredClone(value));
  }
  async delete(key: string) {
    return this.map.delete(key);
  }
  async list<T>({ prefix }: { prefix: string }) {
    return new Map([...this.map].filter(([k]) => k.startsWith(prefix))) as Map<string, T>;
  }
}

function setup(result: Partial<PiOperationResult> = { status: "done", text: "893" }, options: Record<string, unknown> = {}) {
  let sessions = 0;
  const waits = new Map<string, (r: PiOperationResult) => void>();
  const manual = options.manual === true;
  const harness = {
    sessions: { create: vi.fn(async () => ({ id: `s${++sessions}` })) },
    submit: vi.fn(async (_input: unknown, opts: { operationId: string; session: string }) => ({
      operationId: opts.operationId,
      session: opts.session,
      accepted: true,
    })),
    wait: vi.fn(
      (operationId: string, opts: { session: string }) =>
        new Promise<PiOperationResult>((resolve) => {
          const settle = (r: PiOperationResult) => resolve(r);
          if (manual) waits.set(operationId, settle);
          else settle({ operationId, session: opts.session, status: "done", ...result } as PiOperationResult);
        }),
    ),
  };
  const calls: { method: string; path: string; body: unknown }[] = [];
  let failPosts = typeof options.failPosts === "number" ? options.failPosts : 0;
  const fetch = vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const path = new URL(String(url)).pathname;
    calls.push({ method: init.method ?? "GET", path, body });
    if (path.endsWith("/messages") && failPosts > 0) {
      failPosts--;
      return Response.json({ error: { code: "unavailable", message: "Busy" } }, { status: 503 });
    }
    return Response.json({ id: "msg_reply", text: body?.text ?? null });
  }) as unknown as typeof globalThis.fetch;
  const storage = new MemoryStorage();
  const background: Promise<unknown>[] = [];
  const bridge = new ChatboxPiBridge({
    harness: harness as unknown as PiHarness,
    storage,
    apiKey: "cb_sk_pi",
    webhookSecret: secret,
    baseUrl: "https://chat.example",
    waitUntil: (task) => background.push(task),
    fetch,
    ...options,
  });
  const settled = () => Promise.all(background);
  return { bridge, harness, storage, calls, settled, waits };
}

async function webhook(body: object, signature?: string) {
  const raw = JSON.stringify(body);
  return new Request("https://agent.example/chatbox", {
    method: "POST",
    headers: { [SIGNATURE_HEADER]: signature ?? (await signWebhook(raw, secret)) },
    body: raw,
  });
}

describe("ChatboxPiBridge", () => {
  it("submits a message durably and posts pi's answer", async () => {
    const t = setup();
    const response = await t.bridge.handleWebhook(await webhook(event()));
    expect(response.status).toBe(204);
    await t.settled();

    expect(t.harness.submit).toHaveBeenCalledWith("What's 47 × 19?", {
      session: "s1",
      operationId: "evt_1",
      whenBusy: undefined,
      entry: {
        kind: "chatbox.message",
        data: { conversation_id: "cnv_1", message_id: "msg_evt_1", sender: { kind: "user", id: "usr_ann", name: "Ann" } },
      },
    });
    expect(t.calls).toEqual(
      expect.arrayContaining([
        { method: "POST", path: "/v1/conversations/cnv_1/read", body: { message_id: "msg_evt_1" } },
        { method: "POST", path: "/v1/conversations/cnv_1/typing", body: { state: "start" } },
        { method: "POST", path: "/v1/conversations/cnv_1/messages", body: { text: "893", client_id: "pi:evt_1" } },
      ]),
    );
    expect(t.storage.map.get("chatbox:session:cnv_1")).toBe("s1");
    expect([...t.storage.map.keys()].some((k) => k.startsWith("chatbox:pending:"))).toBe(false);
  });

  it("keeps one pi session per conversation, even for simultaneous first messages", async () => {
    const t = setup();
    await Promise.all([t.bridge.receive(event("evt_a") as never), t.bridge.receive(event("evt_b") as never)]);
    await t.bridge.receive(event("evt_c", { conversation: { id: "cnv_2", type: "direct", name: null, participants: [] } }) as never);
    await t.settled();
    expect(t.harness.sessions.create).toHaveBeenCalledTimes(2);
    expect(t.harness.submit.mock.calls.map((c) => c[1].session)).toEqual(["s1", "s1", "s2"]);
  });

  it("stops typing and posts nothing when pi leaves it unanswered", async () => {
    const t = setup({ status: "unanswered", reason: "no_model", text: undefined });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await t.bridge.receive(event() as never);
    await t.settled();
    expect(t.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(0);
    expect(t.calls).toContainEqual({ method: "POST", path: "/v1/conversations/cnv_1/typing", body: { state: "stop" } });
    warn.mockRestore();
  });

  it("resumes replies still owed after an eviction", async () => {
    const t = setup();
    await t.storage.put("chatbox:pending:evt_9", {
      operationId: "evt_9",
      conversationId: "cnv_1",
      sessionId: "s1",
      messageId: "msg_9",
    });
    await t.bridge.resumePending();
    await t.settled();
    expect(t.harness.wait).toHaveBeenCalledWith("evt_9", { session: "s1" });
    expect(t.calls).toContainEqual({ method: "POST", path: "/v1/conversations/cnv_1/messages", body: { text: "893", client_id: "pi:evt_9" } });
    expect(t.storage.map.has("chatbox:pending:evt_9")).toBe(false);
  });

  it("waits on an operation once, however often its webhook is retried", async () => {
    const t = setup({}, { manual: true, typing: false, markRead: false });
    await t.bridge.receive(event() as never);
    await t.bridge.receive(event() as never);
    await vi.waitFor(() => expect(t.waits.size).toBe(1));
    t.waits.get("evt_1")!({ operationId: "evt_1", session: "s1", status: "done", text: "893" });
    await t.settled();
    expect(t.harness.wait).toHaveBeenCalledTimes(1);
    expect(t.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(1);
  });

  it("answers a steered run once, even when its operations settle together", async () => {
    const t = setup({}, { manual: true, typing: false, markRead: false, whenBusy: "steer" });
    await t.bridge.receive(event("evt_a") as never);
    await t.bridge.receive(event("evt_b") as never);
    await vi.waitFor(() => expect(t.waits.size).toBe(2));
    for (const id of ["evt_a", "evt_b"]) t.waits.get(id)!({ operationId: id, session: "s1", status: "done", text: "Both done." });
    await t.settled();
    expect(t.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(1);
    expect([...t.storage.map.keys()].some((k) => k.startsWith("chatbox:pending:"))).toBe(false);
  });

  it("retries posting an answer when the server is busy", async () => {
    const t = setup(undefined, { typing: false, markRead: false, failPosts: 1 });
    await t.bridge.receive(event() as never);
    await t.settled();
    const posts = t.calls.filter((c) => c.path.endsWith("/messages"));
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toEqual({ text: "893", client_id: "pi:evt_1" });
    expect(t.storage.map.has("chatbox:pending:evt_1")).toBe(false);
  });

  it("ignores a reply that is still streaming", async () => {
    const t = setup();
    await t.bridge.receive(event("evt_s", { message: { id: "msg_s", text: "", attachments: [], streaming: true } }) as never);
    expect(t.harness.submit).not.toHaveBeenCalled();
  });

  it("ignores its own messages and rejects bad signatures", async () => {
    const t = setup();
    await t.bridge.receive(event("evt_x", { sender: { kind: "agent", id: "agt_pi", handle: "pi", name: "Pi" } }) as never);
    expect(t.harness.submit).not.toHaveBeenCalled();
    expect((await t.bridge.handleWebhook(await webhook(event(), "t=1,v1=00"))).status).toBe(401);
  });

  it("uses sessionFor, e.g. the root session for direct messages", async () => {
    const t = setup({}, { sessionFor: () => "1" });
    await t.bridge.receive(event() as never);
    expect(t.harness.sessions.create).not.toHaveBeenCalled();
    expect(t.harness.submit.mock.calls[0]![1].session).toBe("1");
  });
});

describe("messageToInput", () => {
  const image = {
    id: "med_1",
    kind: "image",
    content_type: "image/png",
    size: 3,
    filename: "chart.png",
    voice_note: false,
    duration_ms: null,
    url: "https://chat.example/v1/media/med_1?sig=x",
  };
  const voice = { ...image, id: "med_2", kind: "audio", content_type: "audio/mp4", voice_note: true, duration_ms: 4200, url: "https://chat.example/v/2" };
  const fetchBytes = (async () => new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;

  it("names the sender in a group", async () => {
    const input = await messageToInput(event("e", { conversation: { id: "c", type: "group", participants: [] } }) as never);
    expect(input).toBe("Ann: What's 47 × 19?");
  });

  it("sends images as image parts and other files as links", async () => {
    const input = await messageToInput(
      event("e", { message: { id: "m", text: "look", attachments: [image, voice] } }) as never,
      { fetch: fetchBytes },
    );
    expect(input).toEqual([
      { type: "text", text: "look\n[Voice note, 4s: https://chat.example/v/2]" },
      { type: "image", data: "AQID", mimeType: "image/png" },
    ]);
  });

  it("links images for text-only models", async () => {
    const input = await messageToInput(event("e", { message: { id: "m", text: null, attachments: [image] } }) as never, {
      images: false,
    });
    expect(input).toBe("[Attachment: chart.png (image/png, 3 bytes): https://chat.example/v1/media/med_1?sig=x]");
  });
});
