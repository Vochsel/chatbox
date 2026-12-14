import { Hono } from "hono";
import type { AppEnv } from "../env";
import { bearer, principalForToken } from "../lib/auth";
import { unauthorized } from "../lib/http";
import { verifyJwt } from "../lib/jwt";

/** `GET /v1/ws?access_token=…`: the app's realtime connection, held by the person's UserHub. */
export const realtime = new Hono<AppEnv>();

realtime.get("/", async (c) => {
  const token = c.req.query("access_token") ?? bearer(c.req.header("authorization"));
  // The same check as every request, so a signed-out session can't reconnect.
  const principal = token ? await principalForToken(c.env, token) : null;
  const claims = token && principal?.kind === "user" ? await verifyJwt(token, c.env.JWT_SECRET) : null;
  if (!principal || principal.kind !== "user" || !claims) throw unauthorized();
  const hub = c.env.USER_HUB.get(c.env.USER_HUB.idFromName(principal.id));
  const headers = new Headers(c.req.raw.headers);
  headers.set("x-chatbox-user", principal.id);
  headers.set("x-chatbox-session", claims.sid);
  return hub.fetch(new Request(c.req.raw.url, { headers }));
});
