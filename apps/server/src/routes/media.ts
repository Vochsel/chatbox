import { Hono } from "hono";
import type { AppEnv } from "../env";
import { ctxOf, principalOf } from "../lib/context";
import { badRequest, HttpError, notFound } from "../lib/http";
import { canSeeMedia, decodeHeader, MAX_UPLOAD_BYTES, storeMedia, toMedia, verifyMediaSignature } from "../services/media";
import { first, type MediaRow } from "../services/rows";

export const media = new Hono<AppEnv>();

/** Upload raw bytes. Describe them with headers (see docs/API.md). */
media.post("/", async (c) => {
  const contentType = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
  if (!contentType || contentType === "application/json") {
    throw badRequest("Send the file's bytes with its content-type, e.g. image/jpeg.");
  }
  const length = Number(c.req.header("content-length") ?? "0");
  if (length > MAX_UPLOAD_BYTES) throw new HttpError(413, "too_large", "Files can be up to 100 MB.");
  const body = c.req.raw.body;
  if (!body) throw badRequest("The upload is empty.");
  const number = (name: string) => {
    const value = c.req.header(name);
    return value && /^\d+$/.test(value) ? Number(value) : null;
  };
  const waveform = c.req.header("x-waveform");
  const filename = c.req.header("x-filename");
  const row = await storeMedia(c.env, principalOf(c), length > 0 ? body : await c.req.arrayBuffer(), {
    contentType,
    filename: filename ? decodeHeader(filename) : null,
    width: number("x-width"),
    height: number("x-height"),
    durationMs: number("x-duration-ms"),
    waveform: waveform
      ? waveform
          .split(",")
          .map(Number)
          .filter((n) => Number.isFinite(n))
          .slice(0, 200)
          .map((n) => Math.min(Math.max(n, 0), 1))
      : null,
    voiceNote: c.req.header("x-voice-note") === "1" || c.req.header("x-voice-note") === "true",
  });
  return c.json(await toMedia(ctxOf(c), row), 201);
});

media.get("/:id", async (c) => {
  const row = await first<MediaRow>(c.env.DB, "SELECT * FROM media WHERE id = ?", c.req.param("id"));
  if (!row || !(await canSeeMedia(c.env, principalOf(c), row))) throw notFound("That file");
  return c.json(await toMedia(ctxOf(c), row));
});

/** Signed download, no auth header needed (image and video players can't send one). Supports Range. */
export const mediaRaw = new Hono<AppEnv>();

mediaRaw.get("/:id/raw", async (c) => {
  const id = c.req.param("id");
  const ok = await verifyMediaSignature(c.env, id, c.req.query("exp") ?? "", c.req.query("sig") ?? "");
  if (!ok) throw new HttpError(403, "bad_signature", "This link expired. Reload to get a new one.");
  const row = await first<MediaRow>(c.env.DB, "SELECT * FROM media WHERE id = ?", id);
  if (!row) throw notFound("That file");

  const object = await c.env.MEDIA.get(row.r2_key, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
  if (!object) throw notFound("That file");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, max-age=604800, immutable");
  if (!("body" in object)) return new Response(null, { status: 304, headers });

  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && c.req.header("range")) {
    // "bytes=-N" comes back as { suffix: N }: the last N bytes.
    const suffix = range.suffix !== undefined ? Math.min(range.suffix, object.size) : undefined;
    const offset = suffix !== undefined ? object.size - suffix : (range.offset ?? 0);
    const length = suffix ?? range.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
});
