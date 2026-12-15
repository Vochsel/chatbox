// Builds the website into dist/: the landing page, the docs (rendered from the
// Markdown in this repo) and, with --packages, the installable adapter tarballs.
// The server's Worker serves dist/ next to the API.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { createHighlighter } from "shiki";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const dist = join(here, "dist");
const GITHUB = "https://github.com/vochsel/chatbox";

/** Every docs page, in reading order. `file` is the Markdown it's made from. */
const PAGES = [
  { group: "Start", path: "/docs/", file: "docs/getting-started.md", nav: "Put your agent in Chatbox" },
  { group: "Start", path: "/docs/sharing", file: "docs/sharing.md", nav: "Who can reach your agent" },
  { group: "Start", path: "/docs/groups", file: "docs/groups.md", nav: "Group chats" },
  { group: "Connect", path: "/docs/eve", file: "packages/eve/README.md", nav: "eve" },
  { group: "Connect", path: "/docs/pi-durable", file: "packages/pi-durable/README.md", nav: "Pi Durable" },
  { group: "Connect", path: "/docs/webhook", file: "docs/webhook.md", nav: "Any other agent" },
  { group: "Reference", path: "/docs/sdk", file: "packages/sdk/README.md", nav: "TypeScript SDK" },
  { group: "Reference", path: "/docs/api", file: "docs/API.md", nav: "HTTP API" },
  { group: "Reference", path: "/docs/self-hosting", file: "docs/self-hosting.md", nav: "Run your own server" },
];

const LANGS = ["ts", "bash", "json", "jsonc", "python"];
const ALIASES = { sh: "bash", typescript: "ts", js: "ts" };

const highlighter = await createHighlighter({ themes: ["github-light-default", "github-dark-default"], langs: LANGS });
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function code(source, info = "") {
  const [name = "", ...rest] = info.trim().split(/\s+/);
  const lang = ALIASES[name] ?? name;
  const title = /title="([^"]+)"/.exec(rest.join(" "))?.[1];
  const html = LANGS.includes(lang)
    ? highlighter.codeToHtml(source, {
        lang,
        themes: { light: "github-light-default", dark: "github-dark-default" },
        defaultColor: false,
      })
    : `<pre class="shiki" tabindex="0"><code>${escape(source)}</code></pre>`;
  return `<figure class="code">${title ? `<figcaption>${escape(title)}</figcaption>` : ""}${html}</figure>\n`;
}

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>|`/g, "")
    .replace(/&[a-z0-9#]+;/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");

/** Links between Markdown files become links between pages; the rest go to GitHub. */
function link(href, file) {
  if (/^([a-z]+:|#|\/)/i.test(href)) return href;
  const [path, hash] = href.split("#");
  const target = posix.normalize(posix.join(posix.dirname(file), path));
  const page = PAGES.find((p) => p.file === target || dirname(p.file) === target);
  const at = hash ? `#${hash}` : "";
  if (page) return page.path + at;
  if (!existsSync(join(repo, target))) throw new Error(`${file} links to ${href}, which doesn't exist`);
  return `${GITHUB}/blob/HEAD/${target}${at}`;
}

function render(file) {
  const headings = [];
  let title = "";
  const marked = new Marked({
    renderer: {
      code: ({ text, lang }) => code(text, lang),
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        if (depth === 1) {
          title = text.replace(/`/g, "");
          return `<h1>${inner}</h1>\n`;
        }
        const id = slug(inner);
        if (depth === 2) headings.push({ id, html: inner.replace(/<\/?a[^>]*>/g, "") });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${depth}>\n`;
      },
      link({ href, tokens }) {
        return `<a href="${escape(link(href, file))}">${this.parser.parseInline(tokens)}</a>`;
      },
      table(token) {
        const row = (cells, tag) =>
          `<tr>${cells.map((cell) => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join("")}</tr>`;
        return `<div class="table" tabindex="0"><table><thead>${row(token.header, "th")}</thead><tbody>${token.rows
          .map((cells) => row(cells, "td"))
          .join("")}</tbody></table></div>\n`;
      },
    },
  });
  const source = readFileSync(join(repo, file), "utf8");
  const html = marked.parse(source);
  const intro = marked.lexer(source).find((t) => t.type === "paragraph")?.text ?? "";
  const description = intro.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "").replace(/\s+/g, " ");
  return { html, headings, title, description };
}

const template = (name) => readFileSync(join(here, "src", name), "utf8");
function fill(html, values) {
  const out = html.replace(/\{\{([\w-]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`Nothing to put in {{${key}}}`);
    return values[key];
  });
  return out;
}
function write(path, contents) {
  const file = join(dist, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

// Pages are rebuilt from scratch; tarballs from an earlier --packages run stay.
mkdirSync(dist, { recursive: true });
for (const entry of readdirSync(dist)) if (entry !== "packages") rmSync(join(dist, entry), { recursive: true });

const header = template("header.html");
const footer = template("footer.html");
const shared = { github: GITHUB, header: fill(header, { github: GITHUB }), footer: fill(footer, { github: GITHUB }) };

const snippets = Object.fromEntries(
  [...template("snippets.md").matchAll(/^## (\S+)\n+```([^\n]*)\n([\s\S]*?)\n```/gm)].map(([, name, info, source]) => [
    `code-${name}`,
    code(source, info),
  ]),
);
write("index.html", fill(template("landing.html"), { ...shared, ...snippets }));
write("404.html", fill(template("404.html"), shared));

const docs = template("docs.html");
for (const [index, page] of PAGES.entries()) {
  const { html, headings, title, description } = render(page.file);
  const nav = [...new Set(PAGES.map((p) => p.group))]
    .map(
      (group) =>
        `<h2>${group}</h2><ul>${PAGES.filter((p) => p.group === group)
          .map((p) => `<li><a href="${p.path}"${p === page ? ' aria-current="page"' : ""}>${p.nav}</a></li>`)
          .join("")}</ul>`,
    )
    .join("");
  const next = PAGES[index + 1];
  write(
    page.path.endsWith("/") ? `${page.path}index.html` : `${page.path}.html`,
    fill(docs, {
      ...shared,
      title: escape(title),
      description: escape(description),
      nav,
      current: page.nav,
      body: html,
      toc: headings.length > 1 ? headings.map((h) => `<li><a href="#${h.id}">${h.html}</a></li>`).join("") : "",
      next: next ? `<a class="next" href="${next.path}">Next: ${next.nav}</a>` : "",
      source: `${GITHUB}/blob/HEAD/${page.file}`,
    }),
  );
}

for (const name of ["styles.css", "site.js", "_headers"]) cpSync(join(here, "src", name), join(dist, name));
const assets = join(repo, "apps/mobile/assets/images");
cpSync(join(assets, "icon.png"), join(dist, "icon.png"));
cpSync(join(assets, "favicon.png"), join(dist, "favicon.png"));
for (const shot of ["group-chat.png", "group-chat-dark.png"]) {
  mkdirSync(join(dist, "images"), { recursive: true });
  cpSync(join(repo, "docs/screenshots", shot), join(dist, "images", shot));
}
const require = createRequire(import.meta.url);
for (const font of ["gabarito", "figtree", "jetbrains-mono"]) {
  const css = require.resolve(`@fontsource-variable/${font}/package.json`);
  mkdirSync(join(dist, "fonts"), { recursive: true });
  cpSync(join(dirname(css), `files/${font}-latin-wght-normal.woff2`), join(dist, `fonts/${font}.woff2`));
}

// `npm install https://<server>/packages/chatbox-eve.tgz`: a server hands out
// the adapters that match it, with nothing to publish.
if (process.argv.includes("--packages")) {
  const out = join(dist, "packages");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const name of ["sdk", "eve", "pi-durable"]) {
    const cwd = join(repo, "packages", name);
    execFileSync("pnpm", ["build"], { cwd, stdio: ["ignore", "ignore", "inherit"] });
    execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd, stdio: ["ignore", "ignore", "inherit"] });
    const { version } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    renameSync(join(out, `chatbox-${name}-${version}.tgz`), join(out, `chatbox-${name}.tgz`));
  }
}
console.log(`Built ${PAGES.length + 2} pages in ${relative(process.cwd(), dist) || "."}`);
