import { SIGNATURE_HEADER } from "@chatbox/protocol";
import { signWebhook } from "@chatbox/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatboxChannel } from "../src/index";

const secret = "whsec_eve";
const ann = { kind: "user", id: "usr_ann", name: "Ann", phone: "+14155550100", avatar_url: null, registered: true };

function messageEvent(type: "direct" | "group" = "direct") {
  return {
    id: "evt_9",
    type: "message.received",
    agent_id: "agt_bot",
    created_at: "",
    trigger: type === "group" ? "mention" : "direct",
    agent_streak: 0,
    sender: ann,
    conversation: { id: "cnv_7", type, name: null, participants: [] },
    message: { id: "msg_3", text: "hi @bot", attachments: [] },
  };
}

async function post(body: object, signature?: string) {
  const raw = JSON.stringify(body);
  return new Request("https://agent.example/eve/v1/chatbox", {
    method: "POST",
    headers: { [SIGNATURE_HEADER]: signature ?? (await signWebhook(raw, secret)) },
    body: raw,
  });
}

function harness(options: Parameters<typeof chatboxChannel>[0] = {}) {
  const channel = chatboxChannel({ baseUrl: "https://chat.example", credentials: { apiKey: "cb_sk_1", webhookSecret: secret }, ...options });
  const sends: { address: string; message: unknown; options: Record<string, unknown> }[] = [];
  const background: Promise<unknown>[] = [];
  const args = {
    from: (address: string) => ({
      send: async (message: unknown, opts: Record<string, unknown>) => {
        sends.push({ address, message, options: opts });
        return {};
      },
    }),
    waitUntil: (task: Promise<unknown>) => background.push(task),
    params: {},
  };
  const fetchMock = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", fetchMock);
  const route = channel.routes[0] as unknown as { handler: (r: Request, a: unknown) => Promise<Response> };
  return { channel, sends, background, fetchMock, handle: (request: Request) => route.handler(request, args) };
}

afterEach(() => vi.unstubAllGlobals());

describe("chatboxChannel route", () => {
  it("serves the default path", () => {
    expect(harness().channel.routes[0]).toMatchObject({ method: "POST", path: "/eve/v1/chatbox" });
  });

  it("sends a verified message to the conversation's session", async () => {
    const h = harness();
    const response = await h.handle(await post(messageEvent()));
    expect(response.status).toBe(204);
    expect(h.sends).toEqual([
      {
        address: "cnv_7",
        message: "hi @bot",
        options: {
          auth: expect.objectContaining({ principalId: "usr_ann", authenticator: "chatbox" }),
          idempotencyKey: "evt_9",
          state: { conversationId: "cnv_7", conversationType: "direct", agentId: "agt_bot", lastInboundMessageId: "msg_3" },
        },
      },
    ]);
    await Promise.all(h.background);
    expect(h.fetchMock).toHaveBeenCalledWith("https://chat.example/v1/conversations/cnv_7/read", expect.objectContaining({ method: "POST" }));
  });

  it("wraps group messages with the sender and context", async () => {
    const h = harness({ markRead: false });
    await h.handle(await post(messageEvent("group")));
    expect(h.sends[0]!.message).toBe("Ann: hi @bot");
    expect(h.sends[0]!.options).toMatchObject({ answerText: "hi @bot", context: [expect.stringContaining("@mentioned")] });
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a bad signature without sending", async () => {
    const h = harness();
    const response = await h.handle(await post(messageEvent(), "t=1,v1=00"));
    expect(response.status).toBe(401);
    expect(h.sends).toHaveLength(0);
  });

  it("lets onMessage ignore or reshape a message", async () => {
    const ignore = harness({ onMessage: () => null });
    await ignore.handle(await post(messageEvent()));
    expect(ignore.sends).toHaveLength(0);

    const reshape = harness({ onMessage: () => ({ auth: null, context: ["VIP"], message: "rewritten" }) });
    await reshape.handle(await post(messageEvent()));
    expect(reshape.sends[0]).toMatchObject({ message: "rewritten", options: { auth: null, context: ["VIP"] } });
  });

  it("ignores tapbacks unless onTapback answers", async () => {
    const tapback = {
      ...messageEvent(),
      type: "reaction.added",
      actor: ann,
      reaction: { type: "like", emoji: null, actor: { kind: "user", id: "usr_ann" }, created_at: "" },
      message: { id: "msg_bot", text: "Deploy now?", attachments: [] },
    };
    const off = harness();
    await off.handle(await post(tapback));
    expect(off.sends).toHaveLength(0);

    const on = harness({ onTapback: (_ctx, e) => (e.reaction.type === "like" ? { answer: "approve" } : null) });
    await on.handle(await post(tapback));
    expect(on.sends[0]).toMatchObject({
      message: "Tapback: Liked “Deploy now?”",
      options: { answerText: "approve", idempotencyKey: "evt_9" },
    });
  });

  it("offers a tapback tool", () => {
    const tool = harness().channel.tapbackTool() as unknown as { description: string; execute: unknown };
    expect(tool.description).toMatch(/tapback/);
    expect(typeof tool.execute).toBe("function");
  });
});
