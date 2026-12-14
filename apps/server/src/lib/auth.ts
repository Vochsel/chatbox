import { createMiddleware } from "hono/factory";
import type { AppEnv, Env, Principal } from "../env";
import { first, run } from "../services/rows";
import { sha256 } from "./crypto";
import { unauthorized } from "./http";
import { verifyJwt } from "./jwt";

export const API_KEY_PREFIX = "cb_sk_";

export async function principalForToken(env: Env, token: string): Promise<Principal | null> {
  if (token.startsWith(API_KEY_PREFIX)) {
    const hash = await sha256(token);
    const row = await first<{ key_id: string; agent_id: string; owner_user_id: string; last_used_at: string | null }>(
      env.DB,
      `SELECT k.id AS key_id, k.agent_id, a.owner_user_id, k.last_used_at
         FROM api_keys k JOIN agents a ON a.id = k.agent_id
        WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
      hash,
    );
    if (!row) return null;
    // Record use at most once an hour, to keep writes down.
    if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3_600_000) {
      await run(env.DB, "UPDATE api_keys SET last_used_at = ? WHERE id = ?", new Date().toISOString(), row.key_id);
    }
    return { kind: "agent", id: row.agent_id, ownerId: row.owner_user_id };
  }
  const claims = await verifyJwt(token, env.JWT_SECRET);
  if (!claims) return null;
  // Signing out, or deleting the account, ends the session at once.
  const session = await first<{ id: string }>(
    env.DB,
    "SELECT id FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    claims.sid,
    claims.sub,
  );
  return session ? { kind: "user", id: claims.sub, sessionId: session.id } : null;
}

export function bearer(header: string | undefined): string | null {
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = bearer(c.req.header("authorization"));
  if (!token) throw unauthorized("Send an API key or access token as a Bearer token.");
  const principal = await principalForToken(c.env, token);
  if (!principal) throw unauthorized(token.startsWith(API_KEY_PREFIX) ? "That API key isn't valid." : undefined);
  c.set("principal", principal);
  await next();
});
