import { afterEach, describe, expect, it, vi } from "vitest";
import { Chatbox, ChatboxError } from "../src/index";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function mockFetch(respond: (call: Call) => Response | unknown = () => ({})) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    let body: unknown = init.body;
    if (typeof body === "string" && headers["content-type"] === "application/json") body = JSON.parse(body);
    const call = { method: init.method ?? "GET", url: String(input), headers, body };
    calls.push(call);
    const result = respond(call);
    return result instanceof Response ? result : Response.json(result);
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

const message = (id: string, text = "") => ({ id, text, conversation_id: "cnv_1" });

describe("Chatbox client", () => {
  afterEach(() => vi.useRealTimers());

  it("sends SendBlue-style messages with the API key", async () => {
    const { calls, fetch } = mockFetch(() => message("msg_1", "hi"));
    const chatbox = new Chatbox({ apiKey: "cb_sk_123", baseUrl: "https://chat.example/", fetch });
    const sent = await chatbox.send({ to: "+14155550100", text: "hi", media_url: "https://x.example/a.png" });
    expect(sent.id).toBe("msg_1");
    expect(calls[0]).toMatchObject({
      method: "POST",
      url: "https://chat.example/v1/messages",
      headers: { authorization: "Bearer cb_sk_123", "content-type": "application/json" },
      body: { to: "+14155550100", text: "hi", media_url: "https://x.example/a.png" },
    });
  });

  it("builds the documented paths", async () => {
    const { calls, fetch } = mockFetch((call) => (call.method === "GET" ? { messages: [], next_before: null } : {}));
    const chatbox = new Chatbox({ accessToken: "tok", baseUrl: "https://chat.example", fetch });
    await chatbox.messages.create("cnv_1", { text: "yo" });
    await chatbox.messages.edit("msg_1", { text: "yo!", done: true });
    await chatbox.messages.unsend("msg_1");
    await chatbox.messages.react("msg_1", "love");
    await chatbox.messages.unreact("msg_1", "👍");
    await chatbox.messages.list("cnv_1", { before: "msg_9", limit: 20 });
    await chatbox.typing("cnv_1", "start");
    await chatbox.markRead("cnv_1");
    await chatbox.conversations.setAgentTrigger("cnv_1", "agt_1", "mentions");
    await chatbox.conversations.removeParticipant("cnv_1", "user", "usr_2");
    await chatbox.agent.update({ webhook_url: "https://agent.example/hook" });
    expect(calls.map((c) => `${c.method} ${c.url.replace("https://chat.example", "")}`)).toEqual([
      "POST /v1/conversations/cnv_1/messages",
      "PATCH /v1/messages/msg_1",
      "DELETE /v1/messages/msg_1",
      "POST /v1/messages/msg_1/reactions",
      `DELETE /v1/messages/msg_1/reactions/${encodeURIComponent("👍")}`,
      "GET /v1/conversations/cnv_1/messages?before=msg_9&limit=20",
      "POST /v1/conversations/cnv_1/typing",
      "POST /v1/conversations/cnv_1/read",
      "PATCH /v1/conversations/cnv_1/participants/agent/agt_1",
      "DELETE /v1/conversations/cnv_1/participants/user/usr_2",
      "PATCH /v1/agent",
    ]);
    expect(calls[3]!.body).toEqual({ type: "love" });
    expect(calls[6]!.body).toEqual({ state: "start" });
    expect(calls[0]!.headers.authorization).toBe("Bearer tok");
  });

  it("accepts a conversation list as an array or wrapped", async () => {
    const wrapped = mockFetch(() => ({ conversations: [{ id: "cnv_1" }] }));
    const bare = mockFetch(() => [{ id: "cnv_2" }]);
    expect((await new Chatbox({ apiKey: "k", baseUrl: "https://c", fetch: wrapped.fetch }).conversations.list())[0]!.id).toBe("cnv_1");
    expect((await new Chatbox({ apiKey: "k", baseUrl: "https://c", fetch: bare.fetch }).conversations.list())[0]!.id).toBe("cnv_2");
  });

  it("uploads raw bytes with descriptive headers", async () => {
    const { calls, fetch } = mockFetch(() => ({ id: "med_1" }));
    const chatbox = new Chatbox({ apiKey: "k", baseUrl: "https://chat.example", fetch });
    const bytes = new Uint8Array([1, 2, 3]);
    await chatbox.media.upload(bytes, {
      contentType: "audio/mp4",
      filename: "voix café.m4a",
      durationMs: 4200.4,
      voiceNote: true,
      waveform: [0, 0.5, 1.2],
    });
    expect(calls[0]).toMatchObject({
      method: "POST",
      url: "https://chat.example/v1/media",
      headers: {
        "content-type": "audio/mp4",
        "x-filename": "voix%20caf%C3%A9.m4a",
        "x-duration-ms": "4200",
        "x-voice-note": "1",
        "x-waveform": "0.000,0.500,1.000",
      },
    });
    expect(calls[0]!.body).toBe(bytes);
  });

  it("refreshes tokens through getAccessToken", async () => {
    let n = 0;
    const { calls, fetch } = mockFetch();
    const chatbox = new Chatbox({ getAccessToken: () => `t${++n}`, baseUrl: "https://c", fetch });
    await chatbox.typing("cnv_1", "stop");
    await chatbox.typing("cnv_1", "stop");
    expect(calls.map((c) => c.headers.authorization)).toEqual(["Bearer t1", "Bearer t2"]);
  });

  it("throws ChatboxError with the API's code", async () => {
    const { fetch } = mockFetch(() =>
      Response.json({ error: { code: "not_found", message: "No such conversation." } }, { status: 404 }),
    );
    const chatbox = new Chatbox({ apiKey: "k", baseUrl: "https://c", fetch });
    const error = await chatbox.conversations.get("cnv_x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatboxError);
    expect(error).toMatchObject({ status: 404, code: "not_found", message: "No such conversation." });
  });

  it("throttles streaming edits and always flushes on done", async () => {
    vi.useFakeTimers();
    const { calls, fetch } = mockFetch((call) => message("msg_s", (call.body as { text?: string }).text ?? ""));
    const chatbox = new Chatbox({ apiKey: "k", baseUrl: "https://c", fetch });
    const stream = await chatbox.stream("cnv_1", { intervalMs: 250 });
    expect(calls[0]!.body).toMatchObject({ text: "", streaming: true });

    stream.append("Hel");
    stream.append("lo");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual({ text: "Hello", done: false });

    stream.append(",");
    stream.append(" world");
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(2); // still inside the 250 ms window
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ text: "Hello, world", done: false });

    stream.append("!");
    const final = await stream.done();
    expect(calls).toHaveLength(4);
    expect(calls[3]!.body).toEqual({ text: "Hello, world!", done: true });
    expect(final.text).toBe("Hello, world!");
    expect(() => stream.append("more")).toThrow(/already done/);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(4);
  });

  it("unsends a stream that ends empty, and lets done() be retried", async () => {
    let failNext = false;
    const { calls, fetch } = mockFetch((call) => {
      if (failNext && call.method === "PATCH") {
        failNext = false;
        return Response.json({ error: { code: "unavailable", message: "Try again." } }, { status: 503 });
      }
      return message("msg_s", (call.body as { text?: string } | undefined)?.text ?? "");
    });
    const chatbox = new Chatbox({ apiKey: "k", baseUrl: "https://c", fetch });

    const empty = await chatbox.stream("cnv_1");
    await empty.done("  ");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://c/v1/messages/msg_s" });

    const retried = await chatbox.stream("cnv_1");
    failNext = true;
    await expect(retried.done("Hi")).rejects.toBeInstanceOf(ChatboxError);
    const final = await retried.done();
    expect(final.text).toBe("Hi");
    expect(calls.at(-1)!.body).toEqual({ text: "Hi", done: true });
  });
});
