import type { ActorRef, Profile, Report, ReportInput } from "@chatbox/protocol";
import type { Env } from "../env";
import { badRequest, forbidden, notFound } from "../lib/http";
import { newId, now } from "../lib/ids";
import { accessConversation } from "./conversations";
import type { Ctx } from "./media";
import { blockedRefs } from "./blocks";
import { first, run, type MessageRow, type ParticipantRow } from "./rows";
import { Loader } from "./serialize";

async function assertExists(env: Env, ref: ActorRef) {
  const table = ref.kind === "user" ? "users" : "agents";
  const row = await first<{ id: string }>(env.DB, `SELECT id FROM ${table} WHERE id = ?`, ref.id);
  if (!row) throw notFound(ref.kind === "user" ? "That person" : "That agent");
}

export async function block(env: Env, userId: string, ref: ActorRef) {
  if (ref.kind === "user" && ref.id === userId) throw badRequest("You can't block yourself.");
  await assertExists(env, ref);
  await run(
    env.DB,
    "INSERT INTO blocks (user_id, blocked_kind, blocked_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
    userId,
    ref.kind,
    ref.id,
    now(),
  );
}

export async function unblock(env: Env, userId: string, ref: ActorRef) {
  await run(
    env.DB,
    "DELETE FROM blocks WHERE user_id = ? AND blocked_kind = ? AND blocked_id = ?",
    userId,
    ref.kind,
    ref.id,
  );
}

export async function blockedProfiles(ctx: Ctx, userId: string): Promise<Profile[]> {
  const refs = await blockedRefs(ctx.env, userId);
  const profiles = await new Loader(ctx, { kind: "user", id: userId }).profiles(refs);
  return refs.map((r) => profiles.get(`${r.kind}:${r.id}`)).filter((p): p is Profile => !!p);
}

/**
 * Record a report against a message or a member of a conversation the
 * reporter is in, optionally blocking them too.
 */
export async function createReport(ctx: Ctx, userId: string, input: ReportInput): Promise<Report> {
  const env = ctx.env;
  const { conversation } = await accessConversation(env, { kind: "user", id: userId }, input.conversation_id);

  let message: MessageRow | null = null;
  if (input.message_id) {
    message = await first<MessageRow>(
      env.DB,
      "SELECT * FROM messages WHERE id = ? AND conversation_id = ?",
      input.message_id,
      conversation.id,
    );
    if (!message) throw notFound("That message");
  }

  let subject: ActorRef | null = input.subject ?? (message ? { kind: message.sender_kind, id: message.sender_id } : null);
  if (!subject && conversation.type === "direct") {
    const other = await first<ParticipantRow>(
      env.DB,
      "SELECT * FROM participants WHERE conversation_id = ? AND NOT (kind = 'user' AND participant_id = ?)",
      conversation.id,
      userId,
    );
    if (other) subject = { kind: other.kind, id: other.participant_id };
  }
  if (!subject) throw badRequest("Say who you're reporting: give a message_id or a subject.");
  if (subject.kind === "user" && subject.id === userId) throw forbidden("You can't report yourself.");
  const member = await first<{ n: number }>(
    env.DB,
    "SELECT 1 AS n FROM participants WHERE conversation_id = ? AND kind = ? AND participant_id = ?",
    conversation.id,
    subject.kind,
    subject.id,
  );
  if (!member) throw notFound("That member");

  // Keep what the message said now, in case it is edited or unsent later.
  const snapshot = message
    ? JSON.stringify({
        sender: { kind: message.sender_kind, id: message.sender_id },
        text: message.text,
        attachments: JSON.parse(message.attachments),
        created_at: message.created_at,
        edited_at: message.edited_at,
        unsent_at: message.unsent_at,
      })
    : null;

  const report: Report = {
    id: newId("report"),
    conversation_id: conversation.id,
    message_id: message?.id ?? null,
    subject,
    reason: input.reason,
    blocked: !!input.block,
    created_at: now(),
  };
  await run(
    env.DB,
    `INSERT INTO reports (id, reporter_id, conversation_id, message_id, subject_kind, subject_id, reason, note, snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    report.id,
    userId,
    report.conversation_id,
    report.message_id,
    subject.kind,
    subject.id,
    report.reason,
    input.note ?? null,
    snapshot,
    report.created_at,
  );
  if (input.block) await block(env, userId, subject);

  if (env.REPORTS_WEBHOOK_URL) {
    const url = env.REPORTS_WEBHOOK_URL;
    const text = `New report ${report.id}: ${report.reason} against ${subject.kind} ${subject.id} in ${conversation.id}`;
    ctx.waitUntil(
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // `text` and `content` make Slack and Discord incoming webhooks show something useful.
        body: JSON.stringify({ type: "report.created", text, content: text, report, note: input.note ?? null }),
      }).then((res) => {
        if (!res.ok) console.warn("reports webhook answered", res.status);
      }),
    );
  }
  return report;
}
