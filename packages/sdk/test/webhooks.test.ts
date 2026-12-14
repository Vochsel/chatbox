import { describe, expect, it, vi } from "vitest";
import {
  createWebhookHandler,
  SIGNATURE_HEADER,
  signWebhook,
  verifyWebhook,
  WebhookVerificationError,
} from "../src/index";

const secret = "whsec_test_secret";
const event = {
  id: "evt_1",
  type: "message.received",
  agent_id: "agt_1",
  created_at: "2026-12-14T00:00:00.000Z",
  message: { id: "msg_1", text: "hi there" },
  trigger: "direct",
};
const body = JSON.stringify(event);

async function signedRequest(raw: string, signature?: string): Promise<Request> {
  return new Request("https://agent.example/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signature ?? (await signWebhook(raw, secret)) },
    body: raw,
  });
}

describe("verifyWebhook", () => {
  it("accepts a body it signed", async () => {
    const header = await signWebhook(body, secret);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    const parsed = await verifyWebhook(body, header, secret);
    expect(parsed.id).toBe("evt_1");
    expect(parsed.type).toBe("message.received");
  });

  it("matches a known HMAC", async () => {
    // printf '1700000000.{}' | openssl dgst -sha256 -hmac whsec_test_secret
    const header = await signWebhook("{}", secret, 1_700_000_000);
    expect(header).toBe("t=1700000000,v1=ceb8863f7208fa249a6cd8f951e993c7563412aca65866f6272283debe143ab3");
    // Signed fine, but `{}` is not an event.
    await expect(verifyWebhook("{}", header, secret, { now: 1_700_000_000_000 })).rejects.toThrow(/event type/);
  });

  it("rejects a tampered body", async () => {
    const header = await signWebhook(body, secret);
    await expect(verifyWebhook(body.replace("hi there", "bye"), header, secret)).rejects.toBeInstanceOf(
      WebhookVerificationError,
    );
  });

  it("rejects the wrong secret", async () => {
    const header = await signWebhook(body, "whsec_other");
    await expect(verifyWebhook(body, header, secret)).rejects.toThrow(/does not match/);
  });

  it("rejects an old timestamp", async () => {
    const header = await signWebhook(body, secret, 1_700_000_000);
    await expect(verifyWebhook(body, header, secret, { now: (1_700_000_000 + 301) * 1000 })).rejects.toThrow(
      /tolerance/,
    );
    await expect(verifyWebhook(body, header, secret, { now: (1_700_000_000 + 299) * 1000 })).resolves.toBeTruthy();
  });

  it("rejects missing and malformed headers", async () => {
    await expect(verifyWebhook(body, null, secret)).rejects.toThrow(/Missing/);
    await expect(verifyWebhook(body, "garbage", secret)).rejects.toThrow(/Malformed/);
  });

  it("accepts any of several v1 signatures (secret rotation)", async () => {
    const good = await signWebhook(body, secret, 1_700_000_000);
    const other = await signWebhook(body, "whsec_old", 1_700_000_000);
    const header = `${other},v1=${good.split("v1=")[1]}`;
    await expect(verifyWebhook(body, header, secret, { now: 1_700_000_000_000 })).resolves.toBeTruthy();
  });
});

describe("createWebhookHandler", () => {
  it("answers a message inline from a string", async () => {
    const handler = createWebhookHandler({
      secret,
      onMessage: (e) => `You said: ${e.message.text}`,
    });
    const response = await handler(await signedRequest(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ messages: [{ text: "You said: hi there" }] });
  });

  it("returns 204 when there is no reply", async () => {
    const handler = createWebhookHandler({ secret, onMessage: () => undefined });
    expect((await handler(await signedRequest(body))).status).toBe(204);
  });

  it("returns 401 on a bad signature", async () => {
    const onMessage = vi.fn();
    const handler = createWebhookHandler({ secret, onMessage });
    const response = await handler(await signedRequest(body, "t=1,v1=00"));
    expect(response.status).toBe(401);
    expect(onMessage).not.toHaveBeenCalled();
  });

  it("routes reactions and other events", async () => {
    const onReaction = vi.fn(() => ({ reaction: "love" }));
    const onEvent = vi.fn();
    const handler = createWebhookHandler({ secret: async () => secret, onReaction, onEvent });
    const reaction = JSON.stringify({ ...event, type: "reaction.added" });
    const ping = JSON.stringify({ id: "evt_2", type: "ping", agent_id: "agt_1", created_at: "" });
    expect(await (await handler(await signedRequest(reaction))).json()).toEqual({ reaction: "love" });
    expect((await handler(await signedRequest(ping))).status).toBe(204);
    expect(onReaction).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledOnce();
  });

  it("answers 500 when the handler throws, so the server retries", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createWebhookHandler({
      secret,
      onMessage: () => {
        throw new Error("boom");
      },
    });
    expect((await handler(await signedRequest(body))).status).toBe(500);
    spy.mockRestore();
  });

  it("rejects non-POST", async () => {
    const handler = createWebhookHandler({ secret });
    expect((await handler(new Request("https://agent.example/webhook"))).status).toBe(405);
  });
});
