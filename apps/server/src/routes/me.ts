import {
  ActorRef,
  CreateAgentInput,
  idKind,
  UpdateAgentInput,
  type AgentCredentials,
  type OwnedAgent,
  type User,
} from "@chatbox/protocol";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "../env";
import { API_KEY_PREFIX } from "../lib/auth";
import { ctxOf, principalOf } from "../lib/context";
import { randomToken, sha256 } from "../lib/crypto";
import { badRequest, conflict, notFound, parseBody } from "../lib/http";
import { newId, now } from "../lib/ids";
import { tryNormalizePhone } from "../lib/phone";
import { mediaOwnedBy, type Ctx } from "../services/media";
import { assertUserPrincipal } from "../services/messages";
import { closeSessionSockets } from "../services/fanout";
import { block, blockedProfiles, unblock } from "../services/safety";
import { all, first, IN_LIST, list, run, type AgentRow, type UserRow } from "../services/rows";
import { agentProfile, Loader } from "../services/serialize";

export const me = new Hono<AppEnv>();

const RESERVED_HANDLES = new Set(["admin", "chatbox", "support", "help", "system", "deleted", "everyone", "here", "me"]);
const MAX_AGENTS = 25;

me.use(async (c, next) => {
  assertUserPrincipal(principalOf(c));
  await next();
});

export async function userProfile(ctx: Ctx, userId: string): Promise<User> {
  const profile = (await new Loader(ctx, { kind: "user", id: userId }).profiles([{ kind: "user", id: userId }])).get(
    `user:${userId}`,
  );
  if (profile?.kind !== "user") throw notFound("Your account");
  return profile;
}

me.get("/", async (c) => c.json(await userProfile(ctxOf(c), principalOf(c).id)));

// Blocking: the blocked side isn't told; you stop seeing their messages and typing,
// get no notifications from them, and your direct chat with them leaves your list.
me.get("/blocks", async (c) => c.json({ blocked: await blockedProfiles(ctxOf(c), principalOf(c).id) }));

me.post("/blocks", async (c) => {
  const ref = await parseBody(c.req.raw, ActorRef);
  await block(c.env, principalOf(c).id, ref);
  return c.json({ blocked: await blockedProfiles(ctxOf(c), principalOf(c).id) }, 201);
});

me.delete("/blocks/:id", async (c) => {
  const id = c.req.param("id");
  const kind = idKind(id);
  if (kind !== "user" && kind !== "agent") throw notFound("That person");
  await unblock(c.env, principalOf(c).id, { kind, id });
  return c.json({ blocked: await blockedProfiles(ctxOf(c), principalOf(c).id) });
});

me.patch("/", async (c) => {
  const principal = principalOf(c);
  const input = await parseBody(
    c.req.raw,
    z.object({ name: z.string().trim().min(1).max(64).optional(), avatar_media_id: z.string().nullable().optional() }),
  );
  if (input.avatar_media_id) {
    const media = await mediaOwnedBy(c.env, input.avatar_media_id, principal);
    if (!media.content_type.startsWith("image/")) throw badRequest("A profile photo must be an image.");
  }
  await run(
    c.env.DB,
    `UPDATE users SET name = COALESCE(?, name),
            avatar_media_id = CASE WHEN ? THEN ? ELSE avatar_media_id END,
            updated_at = ? WHERE id = ?`,
    input.name ?? null,
    input.avatar_media_id !== undefined ? 1 : 0,
    input.avatar_media_id ?? null,
    now(),
    principal.id,
  );
  return c.json(await userProfile(ctxOf(c), principal.id));
});

/** Deletes the account, its sessions and its agents. Others keep their copies of messages. */
me.delete("/", async (c) => {
  const userId = principalOf(c).id;
  const agents = await all<{ id: string }>(c.env.DB, "SELECT id FROM agents WHERE owner_user_id = ?", userId);
  const at = now();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE participants SET left_at = ? WHERE kind = 'user' AND participant_id = ? AND left_at IS NULL").bind(
      at,
      userId,
    ),
    c.env.DB.prepare(
      `UPDATE participants SET left_at = ? WHERE kind = 'agent' AND participant_id IN ${IN_LIST} AND left_at IS NULL`,
    ).bind(at, list(agents.map((a) => a.id))),
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  ctxOf(c).waitUntil(closeSessionSockets(c.env, userId, null));
  return c.json({ ok: true });
});

me.post("/push-tokens", async (c) => {
  const input = await parseBody(
    c.req.raw,
    z.object({ token: z.string().min(10).max(500), platform: z.enum(["ios", "android", "web"]) }),
  );
  const principal = principalOf(c);
  await run(
    c.env.DB,
    `INSERT INTO push_tokens (token, user_id, session_id, platform, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, platform = excluded.platform`,
    input.token,
    principal.id,
    principal.kind === "user" ? (principal.sessionId ?? null) : null,
    input.platform,
    now(),
  );
  return c.json({ ok: true });
});

me.delete("/push-tokens/:token", async (c) => {
  await run(
    c.env.DB,
    "DELETE FROM push_tokens WHERE token = ? AND user_id = ?",
    decodeURIComponent(c.req.param("token")),
    principalOf(c).id,
  );
  return c.json({ ok: true });
});

// --- Agents the person owns -------------------------------------------------

export async function ownedAgent(ctx: Ctx, row: AgentRow): Promise<OwnedAgent> {
  const avatars = await new Loader(ctx, { kind: "user", id: row.owner_user_id }).media(
    row.avatar_media_id ? [row.avatar_media_id] : [],
  );
  return {
    ...agentProfile(row, avatars),
    owner_user_id: row.owner_user_id,
    webhook_url: row.webhook_url,
    created_at: row.created_at,
  };
}

async function myAgent(env: Env, userId: string, agentId: string): Promise<AgentRow> {
  const row = await first<AgentRow>(env.DB, "SELECT * FROM agents WHERE id = ? AND owner_user_id = ?", agentId, userId);
  if (!row) throw notFound("That agent");
  return row;
}

export async function issueApiKey(env: Env, agentId: string): Promise<string> {
  const apiKey = `${API_KEY_PREFIX}${randomToken(32)}`;
  await run(
    env.DB,
    "INSERT INTO api_keys (id, agent_id, key_hash, created_at) VALUES (?, ?, ?, ?)",
    newId("apiKey"),
    agentId,
    await sha256(apiKey),
    now(),
  );
  return apiKey;
}

me.get("/agents", async (c) => {
  const rows = await all<AgentRow>(
    c.env.DB,
    "SELECT * FROM agents WHERE owner_user_id = ? ORDER BY created_at DESC",
    principalOf(c).id,
  );
  const ctx = ctxOf(c);
  return c.json({ agents: await Promise.all(rows.map((r) => ownedAgent(ctx, r))) });
});

me.post("/agents", async (c) => {
  const principal = principalOf(c);
  const input = await parseBody(c.req.raw, CreateAgentInput);
  const handle = input.handle.toLowerCase();
  if (RESERVED_HANDLES.has(handle)) throw conflict(`@${handle} is reserved.`);
  const count = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM agents WHERE owner_user_id = ?", principal.id);
  if ((count?.n ?? 0) >= MAX_AGENTS) throw badRequest(`You can have up to ${MAX_AGENTS} agents.`);
  if (input.avatar_media_id) await mediaOwnedBy(c.env, input.avatar_media_id, principal);

  const id = newId("agent");
  const webhookSecret = `whsec_${randomToken(24)}`;
  const at = now();
  try {
    await run(
      c.env.DB,
      `INSERT INTO agents (id, handle, name, description, avatar_media_id, owner_user_id, webhook_url, webhook_secret,
                           public, group_trigger, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      handle,
      input.name,
      input.description ?? null,
      input.avatar_media_id ?? null,
      principal.id,
      input.webhook_url ?? null,
      webhookSecret,
      input.public ? 1 : 0,
      input.group_trigger ?? "mentions",
      at,
      at,
    );
  } catch (error) {
    if (String(error).includes("UNIQUE")) throw conflict(`@${handle} is taken.`);
    throw error;
  }
  const apiKey = await issueApiKey(c.env, id);
  const row = await myAgent(c.env, principal.id, id);
  const credentials: AgentCredentials = { api_key: apiKey, webhook_secret: webhookSecret };
  return c.json({ agent: await ownedAgent(ctxOf(c), row), credentials }, 201);
});

me.patch("/agents/:id", async (c) => {
  const principal = principalOf(c);
  const row = await myAgent(c.env, principal.id, c.req.param("id"));
  const input = await parseBody(c.req.raw, UpdateAgentInput);
  if (input.avatar_media_id) await mediaOwnedBy(c.env, input.avatar_media_id, principal);
  await updateAgent(c.env, row.id, input);
  return c.json(await ownedAgent(ctxOf(c), await myAgent(c.env, principal.id, row.id)));
});

me.delete("/agents/:id", async (c) => {
  const row = await myAgent(c.env, principalOf(c).id, c.req.param("id"));
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE participants SET left_at = ? WHERE kind = 'agent' AND participant_id = ? AND left_at IS NULL").bind(
      now(),
      row.id,
    ),
    c.env.DB.prepare("DELETE FROM agents WHERE id = ?").bind(row.id),
  ]);
  return c.json({ ok: true });
});

/** New API key and webhook secret; the old ones stop working at once. */
me.post("/agents/:id/rotate", async (c) => {
  const row = await myAgent(c.env, principalOf(c).id, c.req.param("id"));
  const webhookSecret = `whsec_${randomToken(24)}`;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE agent_id = ? AND revoked_at IS NULL").bind(now(), row.id),
    c.env.DB.prepare("UPDATE agents SET webhook_secret = ?, updated_at = ? WHERE id = ?").bind(webhookSecret, now(), row.id),
  ]);
  const apiKey = await issueApiKey(c.env, row.id);
  return c.json({ api_key: apiKey, webhook_secret: webhookSecret } satisfies AgentCredentials);
});

/** Sends the agent a `ping` event now and reports what its webhook answered. */
me.post("/agents/:id/test", async (c) => {
  const row = await myAgent(c.env, principalOf(c).id, c.req.param("id"));
  const outbox = c.env.AGENT_OUTBOX.get(c.env.AGENT_OUTBOX.idFromName(row.id));
  return c.json(await outbox.deliverNow(row.id, { id: newId("event"), type: "ping", agent_id: row.id, created_at: now() }));
});

export async function updateAgent(env: Env, agentId: string, input: z.infer<typeof UpdateAgentInput>) {
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };
  if (input.name !== undefined) set("name", input.name);
  if (input.description !== undefined) set("description", input.description);
  if (input.webhook_url !== undefined) set("webhook_url", input.webhook_url);
  if (input.avatar_media_id !== undefined) set("avatar_media_id", input.avatar_media_id);
  if (input.public !== undefined) set("public", input.public ? 1 : 0);
  if (input.group_trigger !== undefined) set("group_trigger", input.group_trigger);
  if (sets.length === 0) return;
  set("updated_at", now());
  await run(env.DB, `UPDATE agents SET ${sets.join(", ")} WHERE id = ?`, ...params, agentId);
}

// --- Contacts ---------------------------------------------------------------

export const contacts = new Hono<AppEnv>();

/** Which of these numbers belong to people on Chatbox. */
contacts.post("/match", async (c) => {
  assertUserPrincipal(principalOf(c));
  const { phones } = await parseBody(c.req.raw, z.object({ phones: z.array(z.string()).max(1000) }));
  const normalized = new Map<string, string>();
  for (const raw of phones) {
    const phone = tryNormalizePhone(raw, c.env.DEFAULT_COUNTRY);
    if (phone) normalized.set(phone, raw);
  }
  const rows = normalized.size
    ? await all<Pick<UserRow, "id" | "phone" | "name">>(
        c.env.DB,
        `SELECT id, phone, name FROM users WHERE registered_at IS NOT NULL AND phone IN ${IN_LIST}`,
        list(normalized.keys()),
      )
    : [];
  return c.json({
    matches: rows.map((r) => ({ input: normalized.get(r.phone), phone: r.phone, user_id: r.id, name: r.name })),
  });
});
