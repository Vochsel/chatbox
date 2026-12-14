import { Hono } from "hono";
import type { AppEnv } from "../env";
import { badRequest } from "../lib/http";

export type LinkPreview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  site_name: string | null;
  icon: string | null;
};

const MAX_HTML = 512 * 1024;

function meta(html: string, names: string[]): string | null {
  for (const name of names) {
    const pattern = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`,
      "i",
    );
    const match = html.match(pattern);
    const value = match?.[1] ?? match?.[2];
    if (value) return decodeEntities(value.trim());
  }
  return null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}

function absolute(value: string | null, base: URL): string | null {
  if (!value) return null;
  try {
    return new URL(value, base).toString();
  } catch {
    return null;
  }
}

/** Rich link previews, like the cards Messages shows for a pasted link. Cached for a day. */
export const unfurl = new Hono<AppEnv>();

unfurl.get("/", async (c) => {
  const raw = c.req.query("url");
  let url: URL;
  try {
    url = new URL(raw ?? "");
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
  } catch {
    throw badRequest("Pass a http(s) url.");
  }
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(`https://unfurl.chatbox.internal/?url=${encodeURIComponent(url.toString())}`);
  const cached = await cache.match(key);
  if (cached) return new Response(cached.body, cached);

  let preview: LinkPreview = { url: url.toString(), title: null, description: null, image: null, site_name: null, icon: null };
  try {
    const response = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; ChatboxBot/1.0; +link-preview)", accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    const type = response.headers.get("content-type") ?? "";
    if (response.ok && type.startsWith("image/")) {
      preview.image = response.url;
    } else if (response.ok && type.includes("html") && response.body) {
      const reader = response.body.getReader();
      let html = "";
      const decoder = new TextDecoder();
      while (html.length < MAX_HTML) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      await reader.cancel();
      const finalUrl = new URL(response.url || url.toString());
      const title = meta(html, ["og:title", "twitter:title"]) ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? null;
      const icon = html.match(/<link[^>]+rel=["'](?:shortcut )?(?:apple-touch-)?icon["'][^>]*href=["']([^"']+)["']/i)?.[1] ?? "/favicon.ico";
      preview = {
        url: finalUrl.toString(),
        title: title ? decodeEntities(title) : null,
        description: meta(html, ["og:description", "twitter:description", "description"]),
        image: absolute(meta(html, ["og:image", "og:image:url", "twitter:image"]), finalUrl),
        site_name: meta(html, ["og:site_name"]) ?? finalUrl.hostname.replace(/^www\./, ""),
        icon: absolute(icon, finalUrl),
      };
    }
  } catch {
    // Unreachable sites still get a plain preview with the hostname.
  }
  preview.site_name ??= url.hostname.replace(/^www\./, "");
  const response = Response.json(preview, { headers: { "cache-control": "public, max-age=86400" } });
  c.executionCtx.waitUntil(cache.put(key, response.clone()));
  return response;
});
