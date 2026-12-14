import { OtpStartInput, OtpVerifyInput, type OtpStartResult, type Session } from "@chatbox/protocol";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "../env";
import { ctxOf } from "../lib/context";
import { randomToken, sha256, timingSafeEqual } from "../lib/crypto";
import { HttpError, parseBody, unauthorized } from "../lib/http";
import { newId, now } from "../lib/ids";
import { signJwt } from "../lib/jwt";
import { normalizePhone } from "../lib/phone";
import { userForPhone } from "../services/conversations";
import type { Ctx } from "../services/media";
import { limitOtpGuesses, otpProvider, rateLimitOtp, recordOtpFailure, testNumbers } from "../services/otp";
import { closeSessionSockets } from "../services/fanout";
import { first, run, type UserRow } from "../services/rows";
import { userProfile } from "./me";

const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_MS = 180 * 86_400_000;

export const auth = new Hono<AppEnv>();

function phoneFor(env: Env, input: string): string {
  const tests = testNumbers(env);
  const compact = input.replace(/[^\d+]/g, "");
  if (tests.has(compact)) return compact;
  return normalizePhone(input, env.DEFAULT_COUNTRY);
}

auth.post("/otp/start", async (c) => {
  const { phone: input } = await parseBody(c.req.raw, OtpStartInput);
  const phone = phoneFor(c.env, input);
  if (testNumbers(c.env).has(phone)) return c.json({ phone, retry_after: 0 } satisfies OtpStartResult);
  const retryAfter = await rateLimitOtp(c.env, phone, c.req.header("cf-connecting-ip") ?? null);
  const { devCode } = await otpProvider(c.env).start(phone);
  const result: OtpStartResult = { phone, retry_after: retryAfter };
  if (devCode && c.env.DEV_EXPOSE_OTP === "true") result.dev_code = devCode;
  return c.json(result);
});

auth.post("/otp/verify", async (c) => {
  const input = await parseBody(c.req.raw, OtpVerifyInput);
  const phone = phoneFor(c.env, input.phone);
  const code = input.code.replace(/\D/g, "");
  const ip = c.req.header("cf-connecting-ip") ?? null;
  await limitOtpGuesses(c.env, phone, ip);
  const fixed = testNumbers(c.env).get(phone);
  const valid = fixed ? timingSafeEqual(fixed, code) : await otpProvider(c.env).check(phone, code);
  if (!valid) {
    await recordOtpFailure(c.env, phone, ip);
    throw new HttpError(401, "invalid_code", "That code isn't right, or it expired.");
  }

  const user = await userForPhone(c.env, phone);
  const newUser = user.registered_at === null && user.name === null;
  if (!user.registered_at) {
    await run(c.env.DB, "UPDATE users SET registered_at = ?, updated_at = ? WHERE id = ?", now(), now(), user.id);
  }
  return c.json(await createSession(ctxOf(c), user.id, input.device_name ?? null, newUser));
});

/** A refresh token can be presented again this soon after it was rotated (a retry after a lost response). */
const REUSE_GRACE_MS = 60_000;

type SessionRow = {
  id: string;
  user_id: string;
  expires_at: string;
  refresh_hash: string;
  previous_refresh_hash: string | null;
  rotated_at: string | null;
};

auth.post("/refresh", async (c) => {
  const { refresh_token } = await parseBody(c.req.raw, z.object({ refresh_token: z.string() }));
  const hash = await sha256(refresh_token);
  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await first<SessionRow>(
      c.env.DB,
      `SELECT id, user_id, expires_at, refresh_hash, previous_refresh_hash, rotated_at FROM sessions
        WHERE (refresh_hash = ?1 OR previous_refresh_hash = ?1) AND revoked_at IS NULL`,
      hash,
    );
    if (!session || session.expires_at < now()) throw unauthorized();
    if (session.refresh_hash !== hash) {
      const recent = session.rotated_at && Date.now() - Date.parse(session.rotated_at) < REUSE_GRACE_MS;
      if (!recent) {
        // An old token came back long after it was replaced: someone else has a copy. End the session.
        await endSession(c.env, session.id);
        ctxOf(c).waitUntil(closeSessionSockets(c.env, session.user_id, session.id));
        throw unauthorized();
      }
    }
    const tokens = await issueTokens(c.env, session.user_id, session.id);
    // Only one rotation wins; a request that loses the race tries again with the new state.
    const result = await run(
      c.env.DB,
      `UPDATE sessions SET previous_refresh_hash = refresh_hash, refresh_hash = ?, rotated_at = ?, expires_at = ?
        WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL`,
      await sha256(tokens.refresh_token),
      now(),
      new Date(Date.now() + REFRESH_TTL_MS).toISOString(),
      session.id,
      session.refresh_hash,
    );
    if (!result.meta.changes) continue;
    const user = await first<UserRow>(c.env.DB, "SELECT * FROM users WHERE id = ?", session.user_id);
    if (!user) throw unauthorized();
    return c.json({ ...tokens, user: await userProfile(ctxOf(c), user.id), new_user: false } satisfies Session);
  }
  throw unauthorized();
});

auth.post("/logout", async (c) => {
  const { refresh_token } = await parseBody(c.req.raw, z.object({ refresh_token: z.string() }));
  const hash = await sha256(refresh_token);
  const session = await first<{ id: string; user_id: string }>(
    c.env.DB,
    "SELECT id, user_id FROM sessions WHERE (refresh_hash = ?1 OR previous_refresh_hash = ?1) AND revoked_at IS NULL",
    hash,
  );
  if (session) {
    await endSession(c.env, session.id);
    ctxOf(c).waitUntil(closeSessionSockets(c.env, session.user_id, session.id));
  }
  return c.json({ ok: true });
});

async function issueTokens(env: Env, userId: string, sessionId: string) {
  const iat = Math.floor(Date.now() / 1000);
  return {
    access_token: await signJwt({ sub: userId, sid: sessionId, iat, exp: iat + ACCESS_TTL_S }, env.JWT_SECRET),
    expires_in: ACCESS_TTL_S,
    refresh_token: `cbr_${randomToken(32)}`,
  };
}

async function createSession(ctx: Ctx, userId: string, deviceName: string | null, newUser: boolean): Promise<Session> {
  const sessionId = newId("session");
  const tokens = await issueTokens(ctx.env, userId, sessionId);
  await run(
    ctx.env.DB,
    "INSERT INTO sessions (id, user_id, refresh_hash, device_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    sessionId,
    userId,
    await sha256(tokens.refresh_token),
    deviceName,
    now(),
    new Date(Date.now() + REFRESH_TTL_MS).toISOString(),
  );
  return { ...tokens, user: await userProfile(ctx, userId), new_user: newUser };
}

/** Revoke a session and forget the push tokens it registered. */
async function endSession(env: Env, sessionId: string) {
  await env.DB.batch([
    env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").bind(now(), sessionId),
    env.DB.prepare("DELETE FROM push_tokens WHERE session_id = ?").bind(sessionId),
  ]);
}
