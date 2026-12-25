#!/usr/bin/env node
/** The documentation site generator and link check (WP-106).
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-106.md` — "Docs site generator and link
 * check in CI". The plan page says what the package is; this tool says what it does:
 *
 *   1. walk the documentation folders beside the plan — `docs/guides`, `docs/diagnostics`,
 *      `docs/backends`, `docs/benchmark`, `docs/fleet` — plus the hand-written index
 *      `docs/README.md`, and build a static HTML site from them into `dist-site/`
 *      (the folder is generated output; it is not committed and `.gitignore` covers it);
 *   2. one HTML page per Markdown file, under the same folder and with the same name
 *      (`docs/guides/pitfalls.md` → `guides/pitfalls.html`), plus one `index.html` that carries
 *      the folder table — folder, page count, start page — and the list of every page;
 *   3. every page carries a nav back to the index, the documentation index and each folder;
 *   4. every link is rewritten so that it works in the built site (see "Links" below);
 *   5. `--check` verifies every link of the site it would generate and writes nothing, so the
 *      gate (`tools/verify.sh`) can run it without leaving output behind. It is the same link
 *      check the writing form runs after it writes, so a build cannot pass with a broken link.
 *
 * `docs/setu-plan` is **not** part of the site: it is the specification set (2,210 pages, never
 * edited), and the site links to it on GitHub instead of rendering it.
 *
 * Markdown
 * --------
 * The conversion is a small, dependency-free subset — the constructs the documentation uses:
 * ATX headings (each gets a GitHub-style anchor id), paragraphs, fenced code blocks, pipe
 * tables, bullet and numbered lists (one level, lazy continuation lines), blockquotes, thematic
 * breaks, inline code, `**strong**`, `*emphasis*`, links and images. HTML comments are dropped.
 * Setext headings, indented code blocks, reference-style links, raw HTML and nested lists are
 * not converted; the pages in these folders use none of them (a nested marker is folded into
 * the text of its item).
 *
 * Links
 * -----
 * A Markdown link target is resolved against the repository, from the page it is written in:
 *
 *   - another page of the site → a relative link between the built pages, e.g. from
 *     `guides/pitfalls.html` to `../diagnostics/messages.html`;
 *   - `#fragment` → kept as is, and the fragment is checked against the ids of the page;
 *   - `http:`, `https:`, `mailto:`, `tel:` → kept as is, not checked (there is no network here);
 *   - a file or directory of the repository that is **not** a built page — the plan pages
 *     (`../setu-plan/…`), `ops/owner.json`, `src/…`, a fixture folder — → the GitHub URL of that
 *     path on the default branch, marked `data-repo-path="<repo path>"` so the link check can
 *     confirm the path still exists in the repository;
 *   - a path that does not exist → the link is emitted as written (relative to the built page)
 *     and the link check reports it as broken. That is the failure the gate is there to catch.
 *
 * What `--check` verifies, for every generated page
 * --------------------------------------------------
 *   - every `href`/`src` that is not an external URL resolves, relative to the page, to a page
 *     of the site (not outside the site root), and the page exists;
 *   - a fragment on such a link names an `id` in the target page;
 *   - a fragment-only link names an `id` in the page it is on;
 *   - every `data-repo-path` names a path that exists in the repository.
 *
 * Usage
 * -----
 *   node tools/gen-docs-site.mjs                        # write dist-site/
 *   node tools/gen-docs-site.mjs --check                # verify the links; write nothing
 *   node tools/gen-docs-site.mjs --root <dir> --out <dir>
 *
 * `--root` is the repository root to read `docs/` from (default: this repository).
 * `--out` is the site directory, relative to the root or absolute (default: `dist-site`).
 * Exit status: 0 ok, 1 a broken link, 2 bad usage or an input the generator refuses.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root: this file lives in `tools/`. */
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

/** The folders under `docs/` the site covers, in the order the index lists them.
 *  `docs/setu-plan` is deliberately absent: it is the read-only specification set. */
const SITE_FOLDERS = ["guides", "diagnostics", "backends", "benchmark", "fleet"];

/** The hand-written index of everything under `docs/`, built as the page `README.html`. */
const DOCS_INDEX = "docs/README.md";

/** Where the site is written by default, relative to the root. Generated output, never committed. */
const DEFAULT_OUT = "dist-site";

/** The default branch the repository links point at. */
const DEFAULT_BRANCH = "main";

/** Used when the root has no readable `package.json` (a scratch tree in a test, say). */
const REPO_FALLBACK = { url: "https://github.com/chaudharyvivek1/setu-forge", branch: DEFAULT_BRANCH };

/** The top-level directories the generator refuses to write the site into. */
const PROTECTED = ["docs", "src", "tools", "tests", "ops", "agents", "editors", "grammar", "node_modules", ".git"];

const USAGE = `usage: node tools/gen-docs-site.mjs [--check] [--root <dir>] [--out <dir>]

  --check        verify that every link of the site resolves; write nothing
  --root <dir>   the repository root to read docs/ from (default: this repository)
  --out <dir>    the site directory, relative to the root or absolute (default: ${DEFAULT_OUT})

Exit status: 0 ok, 1 a broken link, 2 bad usage or an input the generator refuses.`;

/** An error that ends the run with a message and an exit status rather than a stack trace. */
class CliError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "CliError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------

/** Escape the characters that are markup in HTML text and in a double-quoted attribute value. */
function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Undo `escapeHtml` for the handful of entities it writes. */
function decodeHtml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The GitHub anchor of a heading: lower-case, punctuation dropped, each space to a hyphen.
 *  Dropped punctuation leaves its spaces behind, so "E10xx — Lexical errors" becomes
 *  `e10xx--lexical-errors` — the anchor the pages in these folders already link to. */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/** The text of an inline Markdown fragment, for a heading anchor and a page title. */
function plainText(text) {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*?([^*]+)\*\*?/g, "$1")
    .trim();
}

/** The first `# ` heading of a page, or `fallback` when it has none. */
function titleOf(markdown, fallback) {
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const match = /^#\s+(.*?)\s*#*\s*$/.exec(line);
    if (match !== null && match[1] !== undefined) return plainText(match[1]);
  }
  return fallback;
}

/** A link between two pages of the site, relative to the page it is written on. */
function relativeHref(fromSite, toSite) {
  return posix.relative(posix.dirname(fromSite), toSite);
}

// ---------------------------------------------------------------------------------------------
// The pages to build
// ---------------------------------------------------------------------------------------------

/** One Markdown page of the site. */
/** @typedef {{ source: string, site: string, folder: string, name: string, markdown: string, title: string }} DocPage */

/** Read the pages of the site: `docs/README.md` and the Markdown files of the five folders.
 *  Only the top level of each folder is walked — the folders are flat, and a subdirectory is
 *  not a page. */
function collectPages(root) {
  const docsDir = join(root, "docs");
  if (!existsSync(docsDir) || !statSync(docsDir).isDirectory()) {
    throw new CliError(`no docs directory at ${docsDir}`, 2);
  }
  /** @type {DocPage[]} */
  const pages = [];
  if (existsSync(join(root, ...DOCS_INDEX.split("/")))) {
    const markdown = readFileSync(join(root, ...DOCS_INDEX.split("/")), "utf8");
    pages.push({
      source: DOCS_INDEX,
      site: "README.html",
      folder: "",
      name: "README.md",
      markdown,
      title: titleOf(markdown, "Documentation index"),
    });
  }
  for (const folder of SITE_FOLDERS) {
    const dir = join(docsDir, folder);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".md")) continue;
      if (!statSync(join(dir, name)).isFile()) continue;
      const markdown = readFileSync(join(dir, name), "utf8");
      pages.push({
        source: `docs/${folder}/${name}`,
        site: `${folder}/${name.slice(0, -3)}.html`,
        folder,
        name,
        markdown,
        title: titleOf(markdown, name.replace(/\.md$/, "")),
      });
    }
  }
  return pages;
}

/** The site path a repository path would have if it were a built page, or `undefined`. */
function sitePathFor(repoPath) {
  const parts = repoPath.split("/");
  if (parts[0] !== "docs") return undefined;
  if (parts.length === 2 && parts[1] === "README.md") return "README.html";
  if (parts.length === 3) {
    const folder = parts[1];
    const name = parts[2];
    if (folder === undefined || name === undefined) return undefined;
    if (!SITE_FOLDERS.includes(folder) || !name.endsWith(".md")) return undefined;
    return `${folder}/${name.slice(0, -3)}.html`;
  }
  return undefined;
}

/** The repository URL and default branch the out-of-site links point at. */
function repoInfo(root) {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const raw = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    if (typeof raw === "string") {
      const url = raw
        .replace(/^git\+/, "")
        .replace(/\.git$/, "")
        .replace(/\/$/, "");
      if (/^https?:\/\//.test(url)) return { url, branch: DEFAULT_BRANCH };
    }
  } catch {
    // No package.json, or not JSON: fall back to the repository this file ships in.
  }
  return REPO_FALLBACK;
}

// ---------------------------------------------------------------------------------------------
// Link resolution
// ---------------------------------------------------------------------------------------------

/** What the renderer and the link check share. */
/** @typedef {{ root: string, repo: { url: string, branch: string }, siteBySource: Map<string, string>, folderPages: Map<string, DocPage[]> }} SiteContext */

/** Resolve one Markdown link target written on `page`.
 *  Returns the `href` to emit and the extra attributes (`data-repo-path` for a repository link),
 *  and whether the link leaves the site (an external URL or a repository link). */
function resolveLink(target, page, ctx) {
  if (/^(https?:|mailto:|tel:)/i.test(target)) return { href: target, attrs: "", external: true };
  if (target.startsWith("#")) return { href: target, attrs: "", external: false };

  const hashAt = target.indexOf("#");
  const pathPart = hashAt >= 0 ? target.slice(0, hashAt) : target;
  const fragment = hashAt >= 0 ? target.slice(hashAt) : "";
  if (pathPart === "") return { href: target, attrs: "", external: false };

  const repoPath = posix.normalize(posix.join(posix.dirname(page.source), pathPart));

  // A page of the site: the built pages first, then the page the path would be if it existed
  // (a link to a page that is not there stays an internal link, so the check reports it).
  const built = ctx.siteBySource.get(repoPath);
  if (built !== undefined) {
    return { href: relativeHref(page.site, built) + fragment, attrs: "", external: false };
  }

  const absolute = join(ctx.root, ...repoPath.split("/"));
  if (existsSync(absolute)) {
    const isDir = statSync(absolute).isDirectory();
    const kind = isDir ? "tree" : "blob";
    const url = `${ctx.repo.url}/${kind}/${ctx.repo.branch}/${repoPath}${fragment}`;
    return {
      href: url,
      attrs: ` class="repo-link" data-repo-path="${escapeHtml(repoPath)}"`,
      external: true,
    };
  }

  const wouldBe = sitePathFor(repoPath);
  if (wouldBe !== undefined) {
    return { href: relativeHref(page.site, wouldBe) + fragment, attrs: "", external: false };
  }
  // Missing and not a page: emitted as written; the check reports it as broken.
  return { href: target, attrs: "", external: false };
}

// ---------------------------------------------------------------------------------------------
// Markdown → HTML
// ---------------------------------------------------------------------------------------------

/** The state of one page's conversion: the page, the site context, and the anchors it has so
 *  far (so that two headings with the same text get distinct ids, as on GitHub). */
/** @typedef {{ page: DocPage, ctx: SiteContext, anchors: Map<string, number> }} RenderState */

/** Replace every code span of `text` with what `render` returns for its content.
 *  A span is opened by a run of N backticks and closed by the next run of exactly N — so a
 *  single-backtick span can hold a double-backtick one, and `` `x` `` is a span holding `x`.
 *  A run with no closing run is left as written. A span may cross a line break; the break is a
 *  space in the output, and one leading and trailing space are dropped when both are there. */
function replaceCodeSpans(text, render) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const open = /^`+/.exec(text.slice(i));
    if (open === null) {
      out += text[i];
      i += 1;
      continue;
    }
    const ticks = open[0];
    let closeAt = -1;
    let scan = i + ticks.length;
    while (scan < text.length) {
      const next = text.indexOf("`", scan);
      if (next < 0) break;
      let end = next;
      while (end < text.length && text[end] === "`") end += 1;
      if (end - next === ticks.length) {
        closeAt = next;
        break;
      }
      scan = end;
    }
    if (closeAt < 0) {
      out += ticks;
      i += ticks.length;
      continue;
    }
    let content = text.slice(i + ticks.length, closeAt);
    if (content.length > 2 && content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "") {
      content = content.slice(1, -1);
    }
    out += render(content.replace(/\n/g, " "));
    i = closeAt + ticks.length;
  }
  return out;
}

/** An anchor id for a heading, made unique within the page. */
function uniqueSlug(raw, state) {
  const base = slugify(plainText(raw));
  const seen = state.anchors.get(base) ?? 0;
  state.anchors.set(base, seen + 1);
  return seen === 0 ? base : `${base}-${seen}`;
}

/** Convert the inline part of a line: code spans, links and images, strong and emphasis. */
function renderInline(text, state) {
  /** @type {string[]} */
  const slots = [];
  /** Hold a piece of finished HTML aside so the later passes cannot see it. */
  const stash = (html) => {
    slots.push(html);
    return `\u0000${slots.length - 1}\u0000`;
  };

  let out = text;

  // Code spans first: nothing inside one is Markdown.
  out = replaceCodeSpans(out, (code) => stash(`<code>${escapeHtml(code)}</code>`));

  // Links and images. The target stops at whitespace or a closing parenthesis; an optional
  // `"title"` follows it.
  out = out.replace(
    /(!?)\[([^\]]*)\]\(\s*<?([^\s<>()]+)>?(?:\s+"([^"]*)")?\s*\)/g,
    (_match, bang, label, target, title) => {
      const link = resolveLink(target, state.page, state.ctx);
      const titleAttr = title === undefined ? "" : ` title="${escapeHtml(title)}"`;
      if (bang === "!") {
        return stash(`<img src="${escapeHtml(link.href)}" alt="${escapeHtml(label)}"${titleAttr}>`);
      }
      return stash(
        `<a href="${escapeHtml(link.href)}"${link.attrs}${titleAttr}>${renderInline(label, state)}</a>`,
      );
    },
  );

  // Everything left is text.
  out = escapeHtml(out);

  // Strong before emphasis, so that `**x**` is not read as two single stars.
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  // Put the held-aside HTML back. A slot can hold another slot (a link whose label has code in
  // it), so this repeats until nothing is left to restore.
  let previous;
  do {
    previous = out;
    out = out.replace(/\u0000(\d+)\u0000/g, (match, index) => slots[Number(index)] ?? match);
  } while (out !== previous);
  return out;
}

/** Split a pipe-table row into its cells. `\|` is a literal bar. */
function splitRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

/** The alignment of each column from a pipe-table separator row (`:--`, `--:`, `:-:`). */
function parseAligns(line) {
  return splitRow(line).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return "";
  });
}

/** Whether `lines[i]` opens a pipe table: a row of bars followed by a separator row. */
function isTableStart(lines, i) {
  const head = lines[i] ?? "";
  const separator = lines[i + 1] ?? "";
  if (!head.trimStart().startsWith("|")) return false;
  if (!/^\s*\|?(\s*:?-{1,}:?\s*\|)+\s*$/.test(separator)) return false;
  return true;
}

/** Whether `line` opens a list item, and of which kind. */
function listMarker(line) {
  const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
  if (match === null) return undefined;
  const indent = (match[1] ?? "").length;
  const marker = match[2] ?? "-";
  return { indent, ordered: /\d/.test(marker), number: Number.parseInt(marker, 10), text: match[3] ?? "" };
}

/** Whether `line` opens a block of another kind (so it ends a paragraph or a list). */
function startsBlock(line) {
  return (
    /^\s*$/.test(line) ||
    /^```/.test(line) ||
    /^\s*<!--/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    /^>/.test(line) ||
    listMarker(line) !== undefined
  );
}

/** Convert the lines of a page (or of a blockquote) to HTML blocks. */
function renderBlocks(lines, state) {
  /** @type {string[]} */
  const html = [];
  /** @type {string[]} */
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    html.push(`<p>${renderInline(paragraph.join("\n"), state)}</p>`);
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";

    // Blank line: ends the paragraph.
    if (/^\s*$/.test(line)) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Fenced code block.
    const fence = /^```(.*)$/.exec(line);
    if (fence !== null) {
      flushParagraph();
      const info = (fence[1] ?? "").trim();
      const language = info.split(/\s+/)[0] ?? "";
      const body = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? "")) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1; // the closing fence, or past the end when the block is unterminated
      const cls = language === "" ? "" : ` class="language-${escapeHtml(language)}"`;
      html.push(`<pre><code${cls}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }

    // HTML comment (the generated-page marker of the diagnostic catalogue, for one).
    if (/^\s*<!--/.test(line)) {
      flushParagraph();
      while (i < lines.length && !(lines[i] ?? "").includes("-->")) i += 1;
      i += 1;
      continue;
    }

    // ATX heading.
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      const level = (heading[1] ?? "#").length;
      const raw = heading[2] ?? "";
      html.push(`<h${level} id="${escapeHtml(uniqueSlug(raw, state))}">${renderInline(raw, state)}</h${level}>`);
      i += 1;
      continue;
    }

    // Thematic break.
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      html.push("<hr>");
      i += 1;
      continue;
    }

    // Blockquote: the quoted lines are blocks of their own.
    if (/^>/.test(line)) {
      flushParagraph();
      const quoted = [];
      while (i < lines.length && /^>/.test(lines[i] ?? "")) {
        quoted.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      html.push(`<blockquote>\n${renderBlocks(quoted, state)}\n</blockquote>`);
      continue;
    }

    // Pipe table.
    if (isTableStart(lines, i)) {
      flushParagraph();
      const head = splitRow(lines[i] ?? "");
      const aligns = parseAligns(lines[i + 1] ?? "");
      const alignAttr = (column) => {
        const align = aligns[column] ?? "";
        return align === "" ? "" : ` style="text-align:${align}"`;
      };
      i += 2;
      const rows = [];
      while (i < lines.length && (lines[i] ?? "").trimStart().startsWith("|")) {
        rows.push(splitRow(lines[i] ?? ""));
        i += 1;
      }
      const headHtml = head
        .map((cell, column) => `<th${alignAttr(column)}>${renderInline(cell, state)}</th>`)
        .join("");
      const bodyHtml = rows
        .map((row) => {
          const cells = head.map((_head, column) => `<td${alignAttr(column)}>${renderInline(row[column] ?? "", state)}</td>`);
          return `<tr>${cells.join("")}</tr>`;
        })
        .join("\n");
      html.push(`<table>\n<thead>\n<tr>${headHtml}</tr>\n</thead>\n<tbody>\n${bodyHtml}\n</tbody>\n</table>`);
      continue;
    }

    // List (one level: an indented marker is folded into the item it sits in).
    const first = listMarker(line);
    if (first !== undefined && first.indent < 2) {
      flushParagraph();
      const ordered = first.ordered;
      const start = ordered && first.number !== 1 ? ` start="${first.number}"` : "";
      /** @type {string[][]} */
      const items = [];
      /** @type {string[] | undefined} */
      let current;
      while (i < lines.length) {
        const currentLine = lines[i] ?? "";
        if (/^\s*$/.test(currentLine)) {
          // A blank line continues the list only when the next line is an item of the same kind.
          let next = i + 1;
          while (next < lines.length && /^\s*$/.test(lines[next] ?? "")) next += 1;
          const marker = next < lines.length ? listMarker(lines[next] ?? "") : undefined;
          if (marker !== undefined && marker.indent < 2 && marker.ordered === ordered) {
            i = next;
            continue;
          }
          break;
        }
        const marker = listMarker(currentLine);
        if (marker !== undefined && marker.indent < 2 && marker.ordered === ordered) {
          current = [marker.text];
          items.push(current);
          i += 1;
          continue;
        }
        if (marker !== undefined) {
          // A nested marker: keep its text in the item it sits under.
          if (current !== undefined) current.push(marker.text);
          i += 1;
          continue;
        }
        if (!startsBlock(currentLine) && current !== undefined) {
          // A continuation line of the item above it.
          current.push(currentLine.trim());
          i += 1;
          continue;
        }
        break;
      }
      const tag = ordered ? "ol" : "ul";
      const itemsHtml = items.map((item) => `<li>${renderInline(item.join("\n"), state)}</li>`).join("\n");
      html.push(`<${tag}${start}>\n${itemsHtml}\n</${tag}>`);
      continue;
    }

    // A paragraph line.
    paragraph.push(line);
    i += 1;
  }
  flushParagraph();
  return html.join("\n");
}

/** Convert one page's Markdown to the HTML of its article body. */
function renderMarkdown(markdown, page, ctx) {
  /** @type {RenderState} */
  const state = { page, ctx, anchors: new Map() };
  return renderBlocks(markdown.replace(/\r\n?/g, "\n").split("\n"), state);
}

// ---------------------------------------------------------------------------------------------
// The site pages
// ---------------------------------------------------------------------------------------------

const CSS = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1b1b1f; background: #ffffff; }
a { color: #0b5cad; }
.site-header { padding: 0.9rem 1.5rem; border-bottom: 1px solid #d8d8de; background: #f5f6f8; }
.site-header .brand { font-weight: 600; font-size: 1.05rem; color: inherit; text-decoration: none; }
nav.site-nav { padding: 0.5rem 1.5rem; border-bottom: 1px solid #d8d8de; background: #fafafc; display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; font-size: 0.95rem; }
nav.site-nav a[aria-current="page"] { font-weight: 600; text-decoration: none; }
main { max-width: 62rem; margin: 0 auto; padding: 1rem 1.5rem 3rem; }
h1, h2, h3 { line-height: 1.25; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; background: #f2f2f6; padding: 0.1em 0.3em; border-radius: 3px; }
pre { background: #f6f6f9; border: 1px solid #e2e2e8; border-radius: 4px; padding: 0.75rem 1rem; overflow-x: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; font-size: 0.95rem; display: block; overflow-x: auto; }
th, td { border: 1px solid #d8d8de; padding: 0.35rem 0.6rem; text-align: left; vertical-align: top; }
th { background: #f2f2f6; }
blockquote { margin: 1rem 0; padding: 0.25rem 1rem; border-left: 4px solid #c8c8d2; color: #3a3a44; }
hr { border: 0; border-top: 1px solid #d8d8de; margin: 1.5rem 0; }
footer { max-width: 62rem; margin: 0 auto; padding: 1rem 1.5rem 2rem; border-top: 1px solid #d8d8de; color: #55555f; font-size: 0.9rem; }
@media (prefers-color-scheme: dark) {
  body { color: #e6e6ec; background: #15161a; }
  a { color: #8ab8ff; }
  .site-header, nav.site-nav, th { background: #1d1f24; }
  .site-header, nav.site-nav, th, td, pre, hr, footer { border-color: #33353d; }
  code, pre { background: #1f2127; }
  blockquote { color: #c3c3cc; }
}
`.trim();

/** The label a folder has in the nav and on the index. */
function folderLabel(folder) {
  return folder.charAt(0).toUpperCase() + folder.slice(1);
}

/** The first page of a folder: its `README.md` when it has one, else its first page. */
function startPageOf(pages) {
  return pages.find((page) => page.name === "README.md") ?? pages[0];
}

/** The nav: the index, the documentation index, and the start page of each folder. */
function navHtml(prefix, currentSite, ctx) {
  /** @type {{ label: string, site: string }[]} */
  const items = [{ label: "Site index", site: "index.html" }];
  if (ctx.siteBySource.has(DOCS_INDEX)) items.push({ label: "Documentation index", site: "README.html" });
  for (const folder of SITE_FOLDERS) {
    const pages = ctx.folderPages.get(folder) ?? [];
    const start = startPageOf(pages);
    if (start === undefined) continue;
    items.push({ label: folderLabel(folder), site: start.site });
  }
  const links = items
    .map((item) => {
      const current = item.site === currentSite ? ' aria-current="page"' : "";
      return `<a href="${escapeHtml(prefix + item.site)}"${current}>${escapeHtml(item.label)}</a>`;
    })
    .join("\n");
  return `<nav class="site-nav" aria-label="Site">\n${links}\n</nav>`;
}

/** Wrap a body in the page shell: head, header, nav, main, footer. */
function pageShell({ title, prefix, currentSite, body, footer, ctx }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${CSS}
</style>
</head>
<body>
<header class="site-header"><a class="brand" href="${escapeHtml(prefix)}index.html">Setu Forge documentation</a></header>
${navHtml(prefix, currentSite, ctx)}
<main>
${body}
</main>
<footer>${footer}</footer>
</body>
</html>
`;
}

/** The HTML of one Markdown page of the site. */
function renderDocPage(page, ctx) {
  const article = renderMarkdown(page.markdown, page, ctx);
  const depth = page.site.split("/").length - 1;
  const prefix = "../".repeat(depth);
  const footer = `Source: <code>${escapeHtml(page.source)}</code>. Generated by <code>tools/gen-docs-site.mjs</code> (WP-106).`;
  return pageShell({
    title: `${page.title} — Setu Forge documentation`,
    prefix,
    currentSite: page.site,
    body: `<article>\n${article}\n</article>`,
    footer,
    ctx,
  });
}

/** The HTML of `index.html`: the folder table, then every page grouped by folder. */
function renderIndexPage(ctx) {
  const folders = SITE_FOLDERS.map((folder) => ({ folder, pages: ctx.folderPages.get(folder) ?? [] })).filter(
    (entry) => entry.pages.length > 0,
  );
  const total = folders.reduce((sum, entry) => sum + entry.pages.length, 0);

  const rows = folders
    .map(({ folder, pages }) => {
      const start = startPageOf(pages);
      const startHtml = start === undefined ? "" : `<a href="${escapeHtml(relativeHref("index.html", start.site))}">${escapeHtml(start.title)}</a>`;
      return `<tr><td><code>docs/${escapeHtml(folder)}/</code></td><td>${pages.length}</td><td>${startHtml}</td></tr>`;
    })
    .join("\n");

  const table = `<table>
<thead>
<tr><th>Folder</th><th>Pages</th><th>Start with</th></tr>
</thead>
<tbody>
${rows}
</tbody>
</table>`;

  const lists = folders
    .map(({ folder, pages }) => {
      const items = pages
        .map((page) => {
          const href = relativeHref("index.html", page.site);
          return `<li><a href="${escapeHtml(href)}">${escapeHtml(page.title)}</a> <code>${escapeHtml(page.source)}</code></li>`;
        })
        .join("\n");
      return `<h3 id="pages-${escapeHtml(slugify(folder))}">${escapeHtml(folderLabel(folder))}</h3>\n<ul>\n${items}\n</ul>`;
    })
    .join("\n\n");

  const docsIndex = ctx.siteBySource.has(DOCS_INDEX)
    ? `\n<p>The hand-written index of everything under <code>docs/</code>, including the plan set, is the <a href="README.html">documentation index</a>.</p>\n`
    : "";

  const body = `<h1 id="setu-forge-documentation-site">Setu Forge documentation site</h1>
<p>Static HTML built from the Markdown pages under <code>docs/</code>: ${total} pages in ${folders.length} folders. The specification set <code>docs/setu-plan</code> is not part of this site; a link to it opens the page on GitHub.</p>
${docsIndex}
<h2 id="folders">Folders</h2>
${table}

<h2 id="all-pages">All pages</h2>
${lists}`;

  return pageShell({
    title: "Setu Forge documentation site",
    prefix: "",
    currentSite: "index.html",
    body: `<article>\n${body}\n</article>`,
    footer: "Generated by <code>tools/gen-docs-site.mjs</code> (WP-106). Do not edit; edit the Markdown under <code>docs/</code> and rebuild.",
    ctx,
  });
}

/** Build the whole site in memory: site path → HTML. */
function buildSite(root, pages) {
  /** @type {Map<string, string>} */
  const siteBySource = new Map();
  /** @type {Map<string, DocPage[]>} */
  const folderPages = new Map();
  for (const page of pages) {
    siteBySource.set(page.source, page.site);
    if (page.folder === "") continue;
    const list = folderPages.get(page.folder) ?? [];
    list.push(page);
    folderPages.set(page.folder, list);
  }
  /** @type {SiteContext} */
  const ctx = { root, repo: repoInfo(root), siteBySource, folderPages };

  /** @type {Map<string, string>} */
  const site = new Map();
  site.set("index.html", renderIndexPage(ctx));
  for (const page of pages) site.set(page.site, renderDocPage(page, ctx));
  return site;
}

// ---------------------------------------------------------------------------------------------
// The link check
// ---------------------------------------------------------------------------------------------

/** Whether the generated HTML of a page carries an element with the given id. */
function hasAnchor(html, fragment) {
  return html.includes(`id="${fragment}"`);
}

/** Check every link of the generated site. Returns the number of links seen and the broken ones.
 *  Code blocks are dropped first: a page may show the syntax of a link as an example. */
function checkLinks(site, root) {
  /** @type {{ page: string, href: string, reason: string }[]} */
  const broken = [];
  let links = 0;

  for (const [sitePath, html] of site) {
    const scan = html.replace(/<pre[\s\S]*?<\/pre>/g, "");

    for (const match of scan.matchAll(/\s(href|src)="([^"]*)"/g)) {
      const raw = decodeHtml(match[2] ?? "");
      links += 1;
      if (/^(https?:|mailto:|tel:|data:)/i.test(raw)) continue;

      if (raw.startsWith("#")) {
        const fragment = decodeURIComponent(raw.slice(1));
        if (fragment !== "" && !hasAnchor(html, fragment)) {
          broken.push({ page: sitePath, href: raw, reason: "no such anchor" });
        }
        continue;
      }

      const hashAt = raw.indexOf("#");
      const pathPart = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
      const fragment = hashAt >= 0 ? decodeURIComponent(raw.slice(hashAt + 1)) : "";
      if (pathPart === "") continue;

      const resolved = posix.normalize(posix.join(posix.dirname(sitePath), decodeURIComponent(pathPart)));
      if (resolved.startsWith("..") || resolved.startsWith("/")) {
        broken.push({ page: sitePath, href: raw, reason: "outside the site" });
        continue;
      }
      const target = site.get(resolved);
      if (target === undefined) {
        broken.push({ page: sitePath, href: raw, reason: "no such page" });
        continue;
      }
      if (fragment !== "" && !hasAnchor(target, fragment)) {
        broken.push({ page: sitePath, href: raw, reason: "no such anchor" });
      }
    }

    // Repository links: the path the link names must still exist in the repository.
    for (const match of scan.matchAll(/\sdata-repo-path="([^"]*)"/g)) {
      const repoPath = decodeHtml(match[1] ?? "");
      if (!existsSync(join(root, ...repoPath.split("/")))) {
        broken.push({ page: sitePath, href: repoPath, reason: "no such repository path" });
      }
    }
  }
  return { links, broken };
}

/** Print the broken links, one per line, to stderr. */
function reportBroken(broken) {
  for (const entry of broken) {
    console.error(`broken link: ${entry.page} -> ${entry.href} (${entry.reason})`);
  }
}

// ---------------------------------------------------------------------------------------------
// Writing the site
// ---------------------------------------------------------------------------------------------

/** Refuse to write the site over the repository's own directories. */
function guardOut(root, out) {
  const rel = relative(root, out);
  if (rel === "") throw new CliError(`refusing to write the site over the repository root: ${out}`, 2);
  if (rel.startsWith("..") || isAbsolute(rel)) return; // an explicit directory elsewhere is the caller's
  const top = rel.split(/[\\/]/)[0] ?? "";
  if (PROTECTED.includes(top)) {
    throw new CliError(`refusing to write the site into ${top}/: give it a directory of its own (default ${DEFAULT_OUT})`, 2);
  }
}

/** Write the site to `out`, replacing what was there. */
function writeSite(site, out) {
  rmSync(out, { recursive: true, force: true });
  for (const sitePath of [...site.keys()].sort()) {
    const html = site.get(sitePath) ?? "";
    const target = join(out, ...sitePath.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html);
  }
}

// ---------------------------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------------------------

/** Read the command line. */
function parseArgs(argv) {
  const args = { check: false, root: undefined, out: undefined, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--check") args.check = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--root" || arg === "--out") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new CliError(`${arg} needs a directory`, 2);
      if (arg === "--root") args.root = value;
      else args.out = value;
      i += 1;
    } else {
      throw new CliError(`unknown argument: ${arg}\n${USAGE}`, 2);
    }
  }
  return args;
}

/** Run the tool. Returns the exit status. */
function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const root = args.root === undefined ? ROOT : resolve(args.root);
  const out =
    args.out === undefined
      ? join(root, DEFAULT_OUT)
      : isAbsolute(args.out)
        ? args.out
        : join(root, args.out);

  const pages = collectPages(root);
  if (pages.length === 0) throw new CliError(`no Markdown pages found under ${join(root, "docs")}`, 2);

  const site = buildSite(root, pages);
  const { links, broken } = checkLinks(site, root);
  const summary = `${site.size} pages, ${links} links, ${broken.length} broken`;

  if (args.check) {
    if (broken.length > 0) {
      reportBroken(broken);
      console.error(`docs site check: ${summary}`);
      return 1;
    }
    console.log(`docs site check: ${summary}`);
    return 0;
  }

  guardOut(root, out);
  writeSite(site, out);
  const shown = relative(root, out) === "" ? out : relative(root, out);
  const where = shown.startsWith("..") || isAbsolute(shown) ? out : shown;
  if (broken.length > 0) {
    reportBroken(broken);
    console.error(`docs site: wrote ${site.size} pages to ${where} — ${summary}`);
    return 1;
  }
  console.log(`docs site: wrote ${site.size} pages to ${where} (${links} links, 0 broken)`);
  return 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof CliError) {
    console.error(`docs site: ${error.message}`);
    process.exit(error.code);
  }
  console.error(`docs site: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
