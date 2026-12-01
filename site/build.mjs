// Builds the static site into site/dist: wraps each page in site/pages with the shared layout and copies
// the assets. No dependencies; run with `node site/build.mjs`.

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, "dist");
const REPO = "https://codeberg.org/pattik/praxis";
const VERSION = JSON.parse(readFileSync(join(root, "..", "package.json"), "utf8")).version;

const DOCS = [
  [
    "Start",
    [
      ["docs/index.html", "Get started"],
      ["docs/standard.html", "The standard"],
    ],
  ],
  [
    "Guides",
    [
      ["docs/hooks.html", "Guard and stop gate"],
      ["docs/kits.html", "Kits"],
      ["docs/sandbox.html", "Run in a sandbox"],
      ["docs/git.html", "Git and forge settings"],
    ],
  ],
  [
    "Reference",
    [
      ["docs/rules.html", "Rules"],
      ["docs/cli.html", "Command line"],
      ["docs/security.html", "Security and privacy"],
      ["docs/evals.html", "Evaluations"],
      ["docs/about.html", "About"],
    ],
  ],
];
const ORDER = DOCS.flatMap(([, pages]) => pages);

const hash = (file) =>
  createHash("sha256")
    .update(readFileSync(join(root, "assets", file)))
    .digest("hex")
    .slice(0, 10);
const ASSET_VERSION = { css: hash("site.css"), js: hash("site.js") };

// Maintainer and sponsor details live in site.json. Sections stay out of the site until they are filled in.
const CONFIG = JSON.parse(readFileSync(join(root, "site.json"), "utf8"));
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// A link is either a URL string or { "label", "url" }. A bare URL is labelled with its site, such as "x.com/name".
const KNOWN_SITES = { "x.com": "X", "twitter.com": "X", "github.com": "GitHub", "codeberg.org": "Codeberg" };
function toLink(item) {
  const url = typeof item === "string" ? item : item?.url;
  if (typeof url !== "string" || !/^https:\/\/[^\s"'<>]+$/.test(url)) {
    console.log(`warning: site.json link ${JSON.stringify(item)} skipped; links must be https URLs`);
    return undefined;
  }
  if (typeof item === "object" && typeof item.label === "string" && item.label.trim() !== "") {
    return { url, label: item.label.trim() };
  }
  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^www\./, "");
  const handle = pathname.replace(/^\/+|\/+$/g, "");
  return { url, label: KNOWN_SITES[host] && handle ? `${KNOWN_SITES[host]} @${handle}` : `${host}/${handle}` };
}
const links = (items, rel = "noopener noreferrer") =>
  (Array.isArray(items) ? items : [])
    .map(toLink)
    .filter((link) => link !== undefined)
    .map((link) => `<li><a href="${escapeHtml(link.url)}" rel="${rel}">${escapeHtml(link.label)}</a></li>`)
    .join("");
const SECTIONS = {
  maintainer:
    typeof CONFIG.maintainer?.name === "string" && CONFIG.maintainer.name.trim() !== ""
      ? `<h2 id="maintainer">Maintainer</h2><p>praxis is maintained by ${escapeHtml(CONFIG.maintainer.name.trim())}.</p>` +
        (links(CONFIG.maintainer.links) === ""
          ? ""
          : `<ul>${links(CONFIG.maintainer.links, "me noopener noreferrer")}</ul>`)
      : "",
  sponsors:
    links(CONFIG.sponsors) === ""
      ? ""
      : `<h2 id="support">Support the work</h2><p>praxis is free and stays free. Sponsorship pays for evaluation runs, reviews and maintenance.</p><ul>${links(CONFIG.sponsors)}</ul>`,
};
for (const [name, html] of Object.entries(SECTIONS)) {
  if (html === "") {
    console.log(`note: site.json has no ${name} details, so that section is left out`);
  }
}

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; " +
  "base-uri 'none'; form-action 'none'";

const MARK =
  '<svg class="brand-mark" viewBox="0 0 18 18" fill="none" aria-hidden="true">' +
  '<rect x="1" y="1" width="16" height="16" rx="4.5" stroke="currentColor" stroke-width="1.5"/>' +
  '<path d="M6.25 5v8M11.75 5v8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

function meta(source) {
  const match = /^<!--([\s\S]*?)-->\n/.exec(source);
  if (!match) {
    throw new Error("page is missing its metadata comment");
  }
  const fields = Object.fromEntries(
    match[1]
      .trim()
      .split("\n")
      .map((line) => line.split(/:\s*(.*)/s).map((part) => part.trim())),
  );
  return { fields, body: source.slice(match[0].length) };
}

// Label each table cell with its column heading, so phones can show rows as stacked cards.
function labelCells(html) {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (table, inner) => {
    const headings = [...inner.matchAll(/<th>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
    const body = inner.replace(/<tr>([\s\S]*?)<\/tr>/g, (row, cells) => {
      let index = 0;
      return `<tr>${cells.replace(/<td>/g, () => `<td data-label="${escapeHtml(headings[index++] ?? "")}">`)}</tr>`;
    });
    return `<table>${body}</table>`;
  });
}

function docsNav(path, base) {
  return DOCS.map(
    ([group, pages]) =>
      `<p>${group}</p><ul>` +
      pages
        .map(
          ([href, label]) =>
            `<li><a href="${base}${href}"${href === path ? ' aria-current="page"' : ""}>${label}</a></li>`,
        )
        .join("") +
      "</ul>",
  ).join("");
}

function pager(path, base) {
  const index = ORDER.findIndex(([href]) => href === path);
  const previous = ORDER[index - 1];
  const next = ORDER[index + 1];
  return (
    '<nav class="pager" aria-label="Pages">' +
    (previous ? `<a href="${base}${previous[0]}"><span>Previous</span>${previous[1]}</a>` : "") +
    (next ? `<a class="next" href="${base}${next[0]}"><span>Next</span>${next[1]}</a>` : "") +
    "</nav>"
  );
}

function layout(path, { fields, body }) {
  const base = relative(dirname(join(out, path)), out).replaceAll("\\", "/");
  const prefix = base === "" ? "" : `${base}/`;
  const isDocs = path.startsWith("docs/");
  const section = isDocs ? "docs" : "home";
  const nav = [
    ["docs/index.html", "Docs", "docs", "nav-keep"],
    ["docs/hooks.html", "Hooks", "hooks", ""],
    ["docs/security.html", "Security", "security", ""],
    ["docs/evals.html", "Evals", "evals", ""],
  ]
    .map(
      ([href, label, key, cls]) =>
        `<a ${cls ? `class="${cls}" ` : ""}href="${prefix}${href}"${
          (key === "docs" && isDocs && !["hooks", "security", "evals"].some((k) => path.includes(k))) ||
          path.includes(`/${key}.html`)
            ? ' aria-current="page"'
            : ""
        }>${label}</a>`,
    )
    .join("");
  const main = isDocs
    ? `<div class="wrap docs"><nav class="docs-nav" aria-label="Documentation">${docsNav(path, prefix)}</nav>` +
      `<article class="prose">${body}${pager(path, prefix)}</article></div>`
    : body;
  const title =
    fields.title === "praxis" ? "praxis · a standard of practice for AI coding agents" : `${fields.title} · praxis`;
  return `<!doctype html>
<html lang="en" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#07080a">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(fields.description)}">
<link rel="icon" href="${prefix}assets/icon.svg" type="image/svg+xml">
<link rel="preload" href="${prefix}assets/fonts/schibsted-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${prefix}assets/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${prefix}assets/site.css?v=${ASSET_VERSION.css}">
<script src="${prefix}assets/site.js?v=${ASSET_VERSION.js}" defer></script>
</head>
<body data-section="${section}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header${isDocs ? " is-docs" : ""}">
<div class="wrap">
<a class="brand" href="${prefix}index.html">${MARK}praxis</a>
<nav class="nav" aria-label="Main">${nav}<a class="nav-repo" href="${REPO}">Source</a></nav>
</div>
</header>
<main id="main">
${main}
</main>
<footer class="site-footer">
<div class="wrap">
<span>praxis ${VERSION} · Apache-2.0</span>
<span>No telemetry. This site sets no cookies and loads nothing from third parties.</span>
<span class="spacer"></span>
<a href="${REPO}">Source</a>
<a href="${prefix}docs/about.html">About</a>
<a href="${REPO}/src/branch/main/SECURITY.md">Report a vulnerability</a>
</div>
</footer>
</body>
</html>
`
    .replaceAll("{{version}}", VERSION)
    .replaceAll("{{maintainer}}", () => SECTIONS.maintainer)
    .replaceAll("{{sponsors}}", () => SECTIONS.sponsors);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "docs"), { recursive: true });
cpSync(join(root, "assets"), join(out, "assets"), { recursive: true });

// The Rules page is generated from standard/core.md, so the published rules always match what is installed.
const SECTION_TITLES = {
  approach: "Approach",
  engineering: "Engineering",
  security: "Security",
  verification: "Verification",
  review: "Review",
  writing: "Writing",
  conduct: "Conduct",
};

function rulesPage() {
  const core = readFileSync(join(root, "..", "standard", "core.md"), "utf8").replaceAll("\r\n", "\n");
  const standardVersion = JSON.parse(readFileSync(join(root, "..", "standard", "standard.json"), "utf8")).version;
  const inline = (text) => escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
  const sections = [];
  for (const match of core.matchAll(/<([a-z]+)>\n([\s\S]*?)\n<\/\1>/g)) {
    const rules = [];
    for (const item of match[2].split(/\n(?=- \[)/)) {
      const rule = /^- \[([A-Z]+-\d+)\] ([\s\S]*)$/.exec(item.trim());
      if (rule) {
        rules.push([rule[1], rule[2].replace(/\s*\n\s*/g, " ")]);
      }
    }
    sections.push([match[1], rules]);
  }
  const body = [
    `<p class="eyebrow">Reference</p>`,
    `<h1>Rules</h1>`,
    `<p class="lede">Standard ${escapeHtml(standardVersion)}. Every rule in the always-loaded core, with the ID to cite ` +
      `it by. IDs never change meaning: a rule that is withdrawn keeps its ID retired.</p>`,
    ...sections.map(
      ([name, rules]) =>
        `<h2 id="${name}">${SECTION_TITLES[name] ?? name}</h2>` +
        `<div class="table"><table><thead><tr><th>ID</th><th>Rule</th></tr></thead><tbody>` +
        rules
          .map(([id, text]) => `<tr id="${id.toLowerCase()}"><td><code>${id}</code></td><td>${inline(text)}</td></tr>`)
          .join("") +
        `</tbody></table></div>`,
    ),
  ].join("\n");
  return {
    fields: {
      title: "Rules",
      description: `Every rule in the praxis standard ${standardVersion}, with stable IDs to cite.`,
    },
    body,
  };
}

const pages = join(root, "pages");
for (const entry of readdirSync(pages, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".html")) {
    continue;
  }
  const source = join(entry.parentPath, entry.name);
  const path = relative(pages, source).replaceAll("\\", "/");
  writeFileSync(join(out, path), labelCells(layout(path, meta(readFileSync(source, "utf8").replaceAll("\r\n", "\n")))));
}
writeFileSync(join(out, "docs", "rules.html"), labelCells(layout("docs/rules.html", rulesPage())));
console.log(`built ${relative(process.cwd(), out)}`);
