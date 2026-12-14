import {
  EVENT_ID_HEADER,
  EVENT_TYPE_HEADER,
  SIGNATURE_HEADER,
  WebhookReply,
  type WebhookEvent,
} from "@chatbox/protocol";
import { DurableObject } from "cloudflare:workers";
import type { Env, Principal } from "../env";
import { signWebhookBody } from "../lib/crypto";
import { fanoutTyping } from "../services/fanout";
import type { Ctx } from "../services/media";
import { react, sendMessage } from "../services/messages";
import { first, type AgentRow } from "../services/rows";

/** Seconds to wait before each retry. */
const BACKOFF = [10, 60, 300, 1800, 7200, 21600];
const MAX_ATTEMPTS = BACKOFF.length + 1;
const TIMEOUT_MS = 15_000;

type OutboxRow = {
  seq: number;
  id: string;
  payload: string;
  origin: string;
  attempts: number;
  next_at: number;
};

export type DeliveryResult = { ok: boolean; status: number | null; body: string; error?: string; duration_ms: number };

/**
 * One per agent: a durable queue of webhook events, delivered in order and
 * retried with backoff when the agent's server is down.
 */
export class AgentOutbox extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS outbox (
      seq      INTEGER PRIMARY KEY AUTOINCREMENT,
      id       TEXT NOT NULL UNIQUE,
      agent_id TEXT NOT NULL,
      payload  TEXT NOT NULL,
      origin   TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at  INTEGER NOT NULL
    )`);
  }

  async enqueue(agentId: string, event: WebhookEvent, origin: string): Promise<void> {
    this.sql.exec(
      "INSERT OR IGNORE INTO outbox (id, agent_id, payload, origin, next_at) VALUES (?, ?, ?, ?, ?)",
      event.id,
      agentId,
      JSON.stringify(event),
      origin,
      Date.now(),
    );
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > Date.now()) await this.ctx.storage.setAlarm(Date.now());
  }

  /** Deliver one event now and report what the agent's server said (for "Send test"). */
  async deliverNow(agentId: string, event: WebhookEvent): Promise<DeliveryResult> {
    const agent = await this.agent(agentId);
    if (!agent?.webhook_url) return { ok: false, status: null, body: "", error: "The agent has no webhook URL.", duration_ms: 0 };
    return this.deliver(agent, JSON.stringify(event), event.id, event.type);
  }

  override async alarm(): Promise<void> {
    const due = this.sql
      .exec<OutboxRow>("SELECT * FROM outbox WHERE next_at <= ? ORDER BY seq LIMIT 50", Date.now())
      .toArray();
    const agentId = due[0] ? (JSON.parse(due[0].payload) as WebhookEvent).agent_id : null;
    const agent = agentId ? await this.agent(agentId) : null;

    for (const row of due) {
      if (!agent?.webhook_url) {
        this.sql.exec("DELETE FROM outbox WHERE seq = ?", row.seq);
        continue;
      }
      const event = JSON.parse(row.payload) as WebhookEvent;
      const result = await this.deliver(agent, row.payload, event.id, event.type);
      if (result.ok) {
        this.sql.exec("DELETE FROM outbox WHERE seq = ?", row.seq);
        this.ctx.waitUntil(this.applyReply(agent, event, row.origin, result.body));
        continue;
      }
      const attempts = row.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        console.warn(`webhook ${event.id} to ${agent.handle} dropped after ${attempts} attempts`, result);
        this.sql.exec("DELETE FROM outbox WHERE seq = ?", row.seq);
      } else {
        const next = Date.now() + BACKOFF[attempts - 1]! * 1000;
        this.sql.exec("UPDATE outbox SET attempts = ?, next_at = ? WHERE seq = ?", attempts, next, row.seq);
      }
    }

    const next = this.sql.exec<{ next: number | null }>("SELECT MIN(next_at) AS next FROM outbox").one().next;
    if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now()));
  }

  private async agent(agentId: string): Promise<AgentRow | null> {
    return first<AgentRow>(this.env.DB, "SELECT * FROM agents WHERE id = ?", agentId);
  }

  private async deliver(agent: AgentRow, body: string, eventId: string, type: string): Promise<DeliveryResult> {
    const started = Date.now();
    try {
      const response = await fetch(agent.webhook_url!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Chatbox-Webhooks/1",
          [SIGNATURE_HEADER]: await signWebhookBody(agent.webhook_secret, body, Math.floor(Date.now() / 1000)),
          [EVENT_ID_HEADER]: eventId,
          [EVENT_TYPE_HEADER]: type,
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = (await response.text()).slice(0, 65_536);
      return { ok: response.ok, status: response.status, body: text, duration_ms: Date.now() - started };
    } catch (error) {
      return { ok: false, status: null, body: "", error: String(error), duration_ms: Date.now() - started };
    }
  }

  /** An agent can answer inline, like TwiML: `{"messages": [...], "reaction": "like", "typing": true}`. */
  private async applyReply(agent: AgentRow, event: WebhookEvent, origin: string, body: string): Promise<void> {
    if (event.type !== "message.received" || !body.trim().startsWith("{")) return;
    let reply: WebhookReply;
    try {
      const parsed = WebhookReply.safeParse(JSON.parse(body));
      if (!parsed.success) return;
      reply = parsed.data;
    } catch {
      return;
    }
    const principal: Principal = { kind: "agent", id: agent.id, ownerId: agent.owner_user_id };
    const ctx: Ctx = { env: this.env, origin, waitUntil: (p) => this.ctx.waitUntil(p) };
    const conversationId = event.conversation.id;
    try {
      if (reply.reaction) await react(ctx, principal, event.message.id, reply.reaction);
      for (const message of reply.messages ?? []) await sendMessage(ctx, principal, conversationId, message);
      if (reply.typing && !reply.messages?.length) await fanoutTyping(this.env, conversationId, { kind: "agent", id: agent.id }, "start");
    } catch (error) {
      console.warn(`inline reply from ${agent.handle} failed`, error);
    }
  }
}
