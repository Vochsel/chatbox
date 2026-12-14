import { Hono } from "hono";
import type { AppEnv } from "../env";
import { bearer } from "../lib/auth";
import { unauthorized } from "../lib/http";
import { verifyJwt } from "../lib/jwt";

/** `GET /v1/ws?access_token=…`: the app's realtime connection, held by the person's UserHub. */
export const realtime = new Hono<AppEnv>();

realtime.get("/", async (c) => {
  const token = c.req.query("access_token") ?? bearer(c.req.header("authorization"));
  const claims = token ? await verifyJwt(token, c.env.JWT_SECRET) : null;
  if (!claims) throw unauthorized();
  const hub = c.env.USER_HUB.get(c.env.USER_HUB.idFromName(claims.sub));
  const headers = new Headers(c.req.raw.headers);
  headers.set("x-chatbox-user", claims.sub);
  return hub.fetch(new Request(c.req.raw.url, { headers }));
});
