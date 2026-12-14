import { mediaKindFor, type Media } from "@chatbox/protocol";
import type { Env, Principal } from "../env";
import { hmacHex, timingSafeEqual } from "../lib/crypto";
import { badRequest, forbidden, HttpError, notFound } from "../lib/http";
import { newId, now } from "../lib/ids";
import { first, run, type MediaRow } from "./rows";

export type Ctx = {
  env: Env;
  /** Public origin of this Worker, for signed media URLs. */
  origin: string;
  waitUntil: (promise: Promise<unknown>) => void;
};

const DAY = 86_400;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const MAX_URL_FETCH_BYTES = 25 * 1024 * 1024;

/**
 * Signed media URLs expire 7–8 days out, rounded to a day so a URL stays the
 * same all day and image caches keep working.
 */
export async function signedMediaUrl(ctx: Ctx, mediaId: string): Promise<string> {
  const exp = (Math.ceil(Date.now() / 1000 / DAY) + 7) * DAY;
  const sig = await hmacHex(ctx.env.JWT_SECRET, `media:${mediaId}:${exp}`);
  return `${ctx.origin}/v1/media/${mediaId}/raw?exp=${exp}&sig=${sig}`;
}

export async function verifyMediaSignature(env: Env, mediaId: string, exp: string, sig: string): Promise<boolean> {
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  const expected = await hmacHex(env.JWT_SECRET, `media:${mediaId}:${exp}`);
  return timingSafeEqual(expected, sig);
}

export async function toMedia(ctx: Ctx, row: MediaRow): Promise<Media> {
  return {
    id: row.id,
    kind: mediaKindFor(row.content_type),
    content_type: row.content_type,
    size: row.size,
    filename: row.filename,
    width: row.width,
    height: row.height,
    duration_ms: row.duration_ms,
    waveform: row.waveform ? (JSON.parse(row.waveform) as number[]) : null,
    voice_note: row.voice_note === 1,
    url: await signedMediaUrl(ctx, row.id),
    created_at: row.created_at,
  };
}

export type MediaMeta = {
  contentType: string;
  filename?: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  waveform?: number[] | null;
  voiceNote?: boolean;
};

export async function storeMedia(
  env: Env,
  owner: Principal,
  body: ReadableStream | ArrayBuffer,
  meta: MediaMeta,
): Promise<MediaRow> {
  const id = newId("media");
  const key = `media/${id}`;
  const object = await env.MEDIA.put(key, body, {
    httpMetadata: {
      contentType: meta.contentType,
      ...(meta.filename ? { contentDisposition: `inline; filename="${meta.filename.replace(/"/g, "")}"` } : {}),
    },
  });
  if (!object) throw new HttpError(500, "storage_failed", "The upload couldn't be stored.");
  if (object.size > MAX_UPLOAD_BYTES) {
    await env.MEDIA.delete(key);
    throw new HttpError(413, "too_large", "Files can be up to 100 MB.");
  }
  const row: MediaRow = {
    id,
    owner_kind: owner.kind,
    owner_id: owner.id,
    r2_key: key,
    content_type: meta.contentType,
    size: object.size,
    filename: meta.filename ?? null,
    width: meta.width ?? null,
    height: meta.height ?? null,
    duration_ms: meta.durationMs ?? null,
    waveform: meta.waveform?.length ? JSON.stringify(meta.waveform.map((v) => Math.round(v * 1000) / 1000)) : null,
    voice_note: meta.voiceNote ? 1 : 0,
    created_at: now(),
  };
  await run(
    env.DB,
    `INSERT INTO media (id, owner_kind, owner_id, r2_key, content_type, size, filename, width, height, duration_ms, waveform, voice_note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.owner_kind,
    row.owner_id,
    row.r2_key,
    row.content_type,
    row.size,
    row.filename,
    row.width,
    row.height,
    row.duration_ms,
    row.waveform,
    row.voice_note,
    row.created_at,
  );
  return row;
}

/** Download a public URL into R2, so the attachment outlives the link. */
export async function storeMediaFromUrl(
  env: Env,
  owner: Principal,
  url: string,
  opts: { filename?: string | undefined; voiceNote?: boolean | undefined },
): Promise<MediaRow> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw badRequest("Attachment URLs must be http(s).");
  let response: Response;
  try {
    response = await fetch(parsed, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  } catch {
    throw badRequest(`Couldn't download ${url}.`);
  }
  if (!response.ok || !response.body) throw badRequest(`Downloading ${url} returned ${response.status}.`);
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_URL_FETCH_BYTES) throw badRequest("Attachments fetched by URL can be up to 25 MB.");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_URL_FETCH_BYTES) throw badRequest("Attachments fetched by URL can be up to 25 MB.");
  const contentType = (response.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
  const filename = opts.filename ?? decodeHeader(parsed.pathname.split("/").pop() || "");
  return storeMedia(env, owner, bytes, { contentType, filename: filename || null, voiceNote: opts.voiceNote ?? false });
}

/**
 * Whether someone may look a file up by id: their own upload, anyone's
 * profile photo, or a photo or attachment in a conversation they're in now
 * (not from a message that was unsent).
 */
export async function canSeeMedia(env: Env, viewer: Principal, row: MediaRow): Promise<boolean> {
  if (row.owner_kind === viewer.kind && row.owner_id === viewer.id) return true;
  const visible = await first<{ ok: number }>(
    env.DB,
    `SELECT 1 AS ok WHERE
        EXISTS (SELECT 1 FROM users WHERE avatar_media_id = ?1)
     OR EXISTS (SELECT 1 FROM agents WHERE avatar_media_id = ?1)
     OR EXISTS (
          SELECT 1 FROM participants p
            JOIN conversations c ON c.id = p.conversation_id
           WHERE p.kind = ?2 AND p.participant_id = ?3 AND p.left_at IS NULL AND c.photo_media_id = ?1)
     OR EXISTS (
          SELECT 1 FROM participants p
            JOIN messages m ON m.conversation_id = p.conversation_id
           WHERE p.kind = ?2 AND p.participant_id = ?3 AND p.left_at IS NULL
             AND m.unsent_at IS NULL AND m.attachments LIKE '%' || ?1 || '%'
             AND EXISTS (SELECT 1 FROM json_each(m.attachments) WHERE value = ?1))`,
    row.id,
    viewer.kind,
    viewer.id,
  );
  return !!visible;
}

/** Header values are percent-encoded so any filename fits; a bad escape falls back to the raw text. */
export function decodeHeader(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function mediaOwnedBy(env: Env, mediaId: string, owner: Principal): Promise<MediaRow> {
  const row = await first<MediaRow>(env.DB, "SELECT * FROM media WHERE id = ?", mediaId);
  if (!row) throw notFound("That attachment");
  if (row.owner_kind !== owner.kind || row.owner_id !== owner.id) throw forbidden("You can only attach your own uploads.");
  return row;
}

/** A file to attach: your own upload, or one you can already see (forwarding it). */
export async function mediaToAttach(env: Env, mediaId: string, sender: Principal): Promise<MediaRow> {
  const row = await first<MediaRow>(env.DB, "SELECT * FROM media WHERE id = ?", mediaId);
  if (!row) throw notFound("That attachment");
  if (!(await canSeeMedia(env, sender, row))) throw forbidden("You can only attach files you uploaded or can see.");
  return row;
}

export function attachmentPreview(rows: Pick<MediaRow, "content_type" | "voice_note" | "filename">[]): string {
  const row = rows[0];
  if (!row) return "";
  const count = rows.length;
  const kind = mediaKindFor(row.content_type);
  if (row.voice_note) return "🎤 Audio Message";
  if (kind === "image") return count > 1 ? `📷 ${count} Photos` : "📷 Photo";
  if (kind === "video") return count > 1 ? `🎥 ${count} Videos` : "🎥 Video";
  if (kind === "audio") return "🎵 Audio";
  return `📎 ${row.filename ?? "Attachment"}`;
}
