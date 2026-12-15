import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "./env";
import { requireAuth } from "./lib/auth";
import { HttpError } from "./lib/http";
import { agentSelf, directory } from "./routes/agents";
import { auth } from "./routes/auth";
import { conversations } from "./routes/conversations";
import { contacts, me } from "./routes/me";
import { media, mediaRaw } from "./routes/media";
import { messages } from "./routes/messages";
import { realtime } from "./routes/realtime";
import { reports } from "./routes/reports";
import { unfurl } from "./routes/unfurl";

export { AgentOutbox } from "./do/agent-outbox";
export { UserHub } from "./do/user-hub";

const app = new Hono<AppEnv>();

app.use("*", cors({ origin: "*", allowHeaders: ["*"], exposeHeaders: ["*"], maxAge: 86400 }));

// The website (apps/site) is served from static assets before the Worker runs.
app.get("/v1/health", (c) => c.json({ ok: true }));

// Unauthenticated: sign-in, signed media downloads, and the socket (token in the query).
app.route("/v1/auth", auth);
app.route("/v1/media", mediaRaw);
app.route("/v1/ws", realtime);

app.use("/v1/*", requireAuth);
app.route("/v1/me", me);
app.route("/v1/contacts", contacts);
app.route("/v1/agent", agentSelf);
app.route("/v1/agents", directory);
app.route("/v1/conversations", conversations);
app.route("/v1/messages", messages);
app.route("/v1/media", media);
app.route("/v1/unfurl", unfurl);
app.route("/v1/reports", reports);

app.notFound(async (c) => {
  // Someone following an old link gets a page; API callers get JSON.
  if (!c.req.path.startsWith("/v1/") && c.req.header("accept")?.includes("text/html")) {
    const page = await c.env.ASSETS.fetch(new URL("/404", c.req.url));
    return new Response(page.body, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  return c.json({ error: { code: "not_found", message: "No such endpoint." } }, 404);
});

app.onError((error, c) => {
  if (error instanceof HttpError) {
    return c.json(
      { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } },
      error.status as 400,
    );
  }
  console.error(error);
  return c.json({ error: { code: "internal", message: "Something went wrong." } }, 500);
});

export default app;
