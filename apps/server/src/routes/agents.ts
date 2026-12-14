import { UpdateAgentInput } from "@chatbox/protocol";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { ctxOf, principalOf } from "../lib/context";
import { notFound, parseBody } from "../lib/http";
import { newId, now } from "../lib/ids";
import { mediaOwnedBy } from "../services/media";
import { assertAgentPrincipal } from "../services/messages";
import { all, first, type AgentRow } from "../services/rows";
import { agentProfile, Loader } from "../services/serialize";
import { ownedAgent, updateAgent } from "./me";

/** `/v1/agent`: an agent managing itself with its API key. */
export const agentSelf = new Hono<AppEnv>();

agentSelf.use(async (c, next) => {
  assertAgentPrincipal(principalOf(c));
  await next();
});

async function self(c: { env: AppEnv["Bindings"] }, id: string): Promise<AgentRow> {
  const row = await first<AgentRow>(c.env.DB, "SELECT * FROM agents WHERE id = ?", id);
  if (!row) throw notFound("This agent");
  return row;
}

agentSelf.get("/", async (c) => c.json(await ownedAgent(ctxOf(c), await self(c, principalOf(c).id))));

agentSelf.patch("/", async (c) => {
  const principal = principalOf(c);
  const input = await parseBody(c.req.raw, UpdateAgentInput);
  if (input.avatar_media_id) await mediaOwnedBy(c.env, input.avatar_media_id, principal);
  await updateAgent(c.env, principal.id, input);
  return c.json(await ownedAgent(ctxOf(c), await self(c, principal.id)));
});

/** Sends a `ping` event right now and reports what the webhook answered. */
agentSelf.post("/webhook/test", async (c) => {
  const id = principalOf(c).id;
  const outbox = c.env.AGENT_OUTBOX.get(c.env.AGENT_OUTBOX.idFromName(id));
  const result = await outbox.deliverNow(id, { id: newId("event"), type: "ping", agent_id: id, created_at: now() });
  return c.json(result);
});

/** `/v1/agents`: the directory people search when starting a conversation. */
export const directory = new Hono<AppEnv>();

directory.get("/", async (c) => {
  const principal = principalOf(c);
  const q = (c.req.query("q") ?? "").trim().replace(/^@/, "").toLowerCase();
  const owner = principal.kind === "user" ? principal.id : principal.ownerId;
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const rows = await all<AgentRow>(
    c.env.DB,
    `SELECT * FROM agents
      WHERE (public = 1 OR owner_user_id = ?)
        AND (? = '' OR handle LIKE ? OR name LIKE ?)
      ORDER BY (owner_user_id = ?) DESC, (handle = ?) DESC, name
      LIMIT 50`,
    owner,
    q,
    like,
    like,
    owner,
    q,
  );
  const loader = new Loader(ctxOf(c), principal);
  const avatars = await loader.media(rows.map((r) => r.avatar_media_id).filter((id): id is string => !!id));
  return c.json({ agents: rows.map((r) => agentProfile(r, avatars)) });
});

directory.get("/:handle", async (c) => {
  const principal = principalOf(c);
  const owner = principal.kind === "user" ? principal.id : principal.ownerId;
  const row = await first<AgentRow>(c.env.DB, "SELECT * FROM agents WHERE handle = ?", c.req.param("handle").replace(/^@/, ""));
  if (!row || (row.public !== 1 && row.owner_user_id !== owner)) throw notFound("That agent");
  const avatars = await new Loader(ctxOf(c), principal).media(row.avatar_media_id ? [row.avatar_media_id] : []);
  return c.json(agentProfile(row, avatars));
});
