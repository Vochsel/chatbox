import { describe, expect, inject, it } from "vitest";

const base = inject("baseUrl");
const asBrowser = { headers: { accept: "text/html,application/xhtml+xml" } };

describe("the website", () => {
  it("serves the landing page and every docs page it links to", async () => {
    const home = await fetch(`${base}/`, asBrowser);
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");

    const seen = new Set<string>();
    const queue = ["/", "/docs/"];
    while (queue.length) {
      const path = queue.pop()!;
      if (seen.has(path)) continue;
      seen.add(path);
      const response = await fetch(`${base}${path}`, asBrowser);
      expect(response.status, path).toBe(200);
      if (!response.headers.get("content-type")?.includes("text/html")) {
        await response.arrayBuffer();
        continue;
      }
      const html = await response.text();
      for (const [, url] of html.matchAll(/(?:href|src|srcset)="(\/[^"#]*)/g)) queue.push(url!);
    }
    expect(seen).toContain("/docs/eve");
    expect(seen).toContain("/docs/pi-durable");
  });

  it("links only to headings that exist", async () => {
    for (const path of ["/docs/", "/docs/eve", "/docs/pi-durable", "/docs/api", "/docs/webhook"]) {
      const html = await (await fetch(`${base}${path}`, asBrowser)).text();
      for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html, `${path}#${id}`).toContain(`id="${id}"`);
    }
  });

  it("answers a wrong address with a page for people and JSON for code", async () => {
    const page = await fetch(`${base}/docs/nope`, asBrowser);
    expect(page.status).toBe(404);
    expect(await page.text()).toContain("There's no page here");

    const json = await fetch(`${base}/nope`);
    expect(json.status).toBe(404);
    expect(((await json.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });
});
