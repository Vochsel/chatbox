import type { MessageReceivedEvent, ReactionEvent } from "@chatbox/sdk";
import { describe, expect, it } from "vitest";
import { buildMessageContent, conversationContext, defaultChatboxAuth, tapbackText } from "../src/content";

const ann = { kind: "user", id: "usr_ann", name: "Ann", phone: "+14155550100", avatar_url: null, registered: true } as const;
const bot = {
  kind: "agent",
  id: "agt_bot",
  handle: "bot",
  name: "Bot",
  description: null,
  avatar_url: null,
  public: true,
  group_trigger: "mentions",
} as const;
const helper = { ...bot, id: "agt_helper", handle: "helper", name: "Helper" } as const;

function participant(profile: typeof ann | typeof bot | typeof helper) {
  return {
    kind: profile.kind,
    id: profile.id,
    role: "member",
    joined_at: "",
    last_read_message_id: null,
    last_read_at: null,
    trigger: profile.kind === "agent" ? "mentions" : null,
    profile,
  };
}

function event(overrides: { type?: "direct" | "group"; text?: string | null; attachments?: unknown[]; name?: string | null } = {}) {
  return {
    id: "evt_1",
    type: "message.received",
    agent_id: "agt_bot",
    created_at: "",
    trigger: overrides.type === "group" ? "mention" : "direct",
    agent_streak: 0,
    sender: ann,
    conversation: {
      id: "cnv_1",
      type: overrides.type ?? "direct",
      name: overrides.name ?? null,
      participants: [participant(ann), participant(bot), participant(helper)],
    },
    message: {
      id: "msg_1",
      text: overrides.text === undefined ? "hello" : overrides.text,
      attachments: overrides.attachments ?? [],
    },
  } as unknown as MessageReceivedEvent;
}

const photo = { id: "med_1", url: "https://chat.example/v1/media/med_1?sig=x", content_type: "image/jpeg", filename: "a.jpg" };

describe("buildMessageContent", () => {
  it("passes a direct message's text through", () => {
    expect(buildMessageContent(event())).toEqual({ message: "hello" });
  });

  it("prefixes the sender in a group and keeps the bare text to answer prompts", () => {
    expect(buildMessageContent(event({ type: "group" }))).toEqual({ message: "Ann: hello", answerText: "hello" });
  });

  it("adds attachments as file parts", () => {
    const built = buildMessageContent(event({ attachments: [photo] }));
    expect(built.message).toEqual([
      { type: "text", text: "hello" },
      { type: "file", data: new URL(photo.url), mediaType: "image/jpeg", filename: "a.jpg" },
    ]);
  });

  it("names the sender of a bare attachment in a group", () => {
    const built = buildMessageContent(event({ type: "group", text: null, attachments: [photo] }));
    expect(Array.isArray(built.message) && built.message[0]).toEqual({ type: "text", text: "Ann sent:" });
    expect(built.answerText).toBeUndefined();
  });
});

describe("defaultChatboxAuth", () => {
  it("identifies people and agents by their Chatbox id", () => {
    expect(defaultChatboxAuth(ann)).toEqual({
      authenticator: "chatbox",
      principalType: "chatbox.user",
      principalId: "usr_ann",
      attributes: { name: "Ann", phone: "+14155550100" },
    });
    expect(defaultChatboxAuth(helper)).toMatchObject({ principalType: "chatbox.agent", attributes: { handle: "helper" } });
  });
});

describe("conversationContext", () => {
  it("describes a group and why the agent heard the message", () => {
    const [line] = conversationContext(event({ type: "group", name: "Trip" }));
    expect(line).toContain("“Trip” with Ann, Helper (AI agent)");
    expect(line).toContain("@mentioned");
    expect(line).not.toContain("Bot");
  });

  it("adds nothing in a direct conversation", () => {
    expect(conversationContext(event())).toEqual([]);
  });
});

describe("tapbackText", () => {
  it("reads like iMessage", () => {
    const reaction = (type: string, removed = false) =>
      ({
        type: removed ? "reaction.removed" : "reaction.added",
        reaction: { type, emoji: null },
        message: { text: "See you at 7" },
      }) as unknown as ReactionEvent;
    expect(tapbackText(reaction("love"))).toBe("Tapback: Loved “See you at 7”");
    expect(tapbackText(reaction("like", true))).toBe("Tapback: Removed a like from “See you at 7”");
  });
});
