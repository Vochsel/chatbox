import { ReportInput } from "@chatbox/protocol";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { ctxOf, principalOf } from "../lib/context";
import { parseBody } from "../lib/http";
import { assertUserPrincipal } from "../services/messages";
import { createReport } from "../services/safety";

export const reports = new Hono<AppEnv>();

/** Report a message or a member of a conversation you're in, and optionally block them. */
reports.post("/", async (c) => {
  const principal = principalOf(c);
  assertUserPrincipal(principal);
  const input = await parseBody(c.req.raw, ReportInput);
  return c.json(await createReport(ctxOf(c), principal.id, input), 201);
});
