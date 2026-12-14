import type { Context } from "hono";
import type { AppEnv, Principal } from "../env";
import type { Ctx } from "../services/media";

export function ctxOf(c: Context<AppEnv>): Ctx {
  return {
    env: c.env,
    origin: new URL(c.req.url).origin,
    waitUntil: (promise) =>
      c.executionCtx.waitUntil(
        promise.catch((error: unknown) => console.error("background task failed", error)),
      ),
  };
}

export function principalOf(c: Context<AppEnv>): Principal {
  return c.get("principal");
}
