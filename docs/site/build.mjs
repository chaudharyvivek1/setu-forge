#!/usr/bin/env node
/*
 * docs/site/build.mjs — turns a repository's markdown into a static docs site.
 *
 *   node docs/site/build.mjs
 *
 * Reads README.md and docs/**\/*.md, renders them with the vendored marked
 * (no npm install needed), and writes:
 *
 *   docs/index.html          the README as the home page
 *   docs/<slug>.html         one page per markdown file
 *   docs/site/site.css|js    the shell's styles and behaviour
 *
 * Nothing is copied by hand: run it again after editing a .md file and the
 * site follows. Relative .md links are rewritten to the matching page, and
 * links to files that are not part of the site go to GitHub.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from './vendor/marked.esm.js';
import {
  landingPage,
  docsHubPage,
  languagesIndexPage,
  languagePage,
  languageCompilerPage,
  languageFeaturesPage,
  languageUsagePage,
  languageTestsPage,
  theLanguagePage,
  compilerPage,
  goalsPage,
  playgroundPage,
  packagesPage,
  cliPage,
  capabilitiesPage,
  testsPage,
  agentsPage,
  updatesPage,
  targetList,
  targetExtensions,
  TARGET_TITLE,
  TARGET_NAME,
  readMatrix,
  readmeTestCount,
  packageVersion,
  diagnosticPages,
  gitLog,
} from './site-pages.mjs';

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url)); // docs/site
const DOCS = path.resolve(SITE_DIR, '..'); // docs
const ROOT = path.resolve(DOCS, '..'); // repository root
const cfg = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'config.json'), 'utf8'));

const repoUrl = `https://github.com/${cfg.repo}`;
const rawUrl = `https://raw.githubusercontent.com/${cfg.repo}/main/`;
const MAX_DEPTH = cfg.maxDepth ?? 2;
const MAX_PAGES = cfg.maxPages ?? 220;
const SKIP_DIRS = new Set(['node_modules', '.git', 'site', 'p', 'screenshots']);

const slugify = (rel) =>
  rel
    .replace(/^docs\//, '')
    .replace(/\.md$/i, '')
    .replace(/\/README$/i, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

const titleOf = (md, fallback) => {
  const m = md.match(/^\s*#\s+(.+)$/m);
  return m ? m[1].replace(/[`*_]/g, '').trim() : fallback;
};

/* ------------------------------------------------------------------ */
/* collect the pages                                                    */
/* ------------------------------------------------------------------ */
const pages = [];
const seenSlugs = new Set();

function addPage(abs, rel) {
  if (!fs.existsSync(abs)) return;
  const md = fs.readFileSync(abs, 'utf8');
  let slug = rel === 'README.md' ? 'readme' : slugify(rel);
  if (seenSlugs.has(slug)) slug = `${slug}-2`;
  seenSlugs.add(slug);
  pages.push({
    abs,
    rel,
    slug,
    group:
      rel === 'README.md'
        ? 'readme'
        : rel.replace(/^docs\//, '').includes('/')
          ? rel.replace(/^docs\//, '').split('/')[0]
          : 'docs',
    title: titleOf(md, path.basename(rel, '.md')),
    md,
  });
}

addPage(path.join(ROOT, 'README.md'), 'README.md');

function walk(dir, depth) {
  if (depth > MAX_DEPTH) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      if ((cfg.exclude ?? []).some((pat) => abs.includes(pat))) continue;
      walk(abs, depth + 1);
    } else if (/\.md$/i.test(entry.name)) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      if (rel === 'README.md') continue;
      if (pages.length >= MAX_PAGES) return;
      addPage(abs, rel);
    }
  }
}
walk(DOCS, 1);

/* ------------------------------------------------------------------ */
/* render + rewrite links                                               */
/* ------------------------------------------------------------------ */
const byAbs = new Map(pages.map((p) => [p.abs, p]));

function rewrite(html, page) {
  return html
    .replace(/(href|src)="([^"]+)"/g, (m, attr, href) => {
      if (/^(https?:|mailto:|#|data:)/.test(href)) return m;
      const [rawPath, hash = ''] = href.split('#');
      if (!rawPath) return m;
      const target = path.resolve(path.dirname(page.abs), decodeURIComponent(rawPath));
      const hit = byAbs.get(target);
      if (hit) return `${attr}="${hit.slug}.html${hash ? '#' + hash : ''}"`;
      const rel = path.relative(ROOT, target).split(path.sep).join('/');
      if (attr === 'src') return `src="${rawUrl}${rel}"`;
      return `${attr}="${repoUrl}/blob/main/${rel}${hash ? '#' + hash : ''}"`;
    })
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>')
    .replace(/<pre><code class="language-([\w-]+)">/g, (m, lang) =>
      `<div class="codeblock"><div class="code-head"><span>${lang}</span><button type="button" class="code-copy" aria-label="Copy code">Copy</button></div><pre><code class="language-${lang}">`)
    .replace(/<pre><code>/g, '<div class="codeblock"><div class="code-head"><span>text</span><button type="button" class="code-copy" aria-label="Copy code">Copy</button></div><pre><code>')
    .replace(/<\/code><\/pre>/g, '</code></pre></div>')
    .replace(/<blockquote>\s*<p><strong>(Note|Experimental|Not implemented):<\/strong>/g, (m, kind) => {
      const cls = kind === 'Note' ? 'note' : kind === 'Experimental' ? 'warn' : 'danger';
      return `<blockquote class="callout ${cls}"><p><strong>${kind}:</strong>`;
    });
}

marked.setOptions({ gfm: true, breaks: false });
for (const page of pages) {
  page.html = rewrite(marked.parse(page.md), page);
}

/* ------------------------------------------------------------------ */
/* the shell                                                            */
/* ------------------------------------------------------------------ */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const targets = targetList(ROOT);
const extensions = targetExtensions(ROOT);
const matrix = readMatrix(DOCS);

const groups = [];
for (const p of pages) {
  let g = groups.find((x) => x.name === p.group);
  if (!g) groups.push((g = { name: p.group, items: [] }));
  g.items.push(p);
}
const ORDER = ['Home', 'guides', 'diagnostics', 'guides', 'architecture', 'guides'];
const RANK = (n) => (n === 'readme' ? 0 : n === 'docs' ? 1 : 2);
groups.sort((a, b) => RANK(a.name) - RANK(b.name) || a.name.localeCompare(b.name));

const GROUP_LABEL = (name) =>
  name === 'readme' ? 'Overview' : name === 'docs' ? 'Docs' : name.replace(/[-_]/g, ' ');

const navItem = (p) =>
  `<li><a href="${p.slug}.html" data-slug="${p.slug}">${esc(p.title)}</a></li>`;

/** The diagnostic catalogue is split into collapsible families (E10xx, E40xx, W10xx …). */
function familyOf(p) {
  const m = /^([EW]\d{2})\d/.exec(p.title ?? '');
  return m ? `${m[1]}xx` : 'other';
}

function groupHtml(g) {
  if (g.name === 'diagnostics') {
    const fams = new Map();
    for (const p of g.items) {
      const f = familyOf(p);
      if (!fams.has(f)) fams.set(f, []);
      fams.get(f).push(p);
    }
    const blocks = [...fams.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(
        ([f, items]) =>
          `<details class="fam"><summary>${esc(f)} <span class="count">${items.length}</span></summary><ul>${items.map(navItem).join('')}</ul></details>`,
      )
      .join('\n  ');
    return `<div class="group" data-group="${esc(g.name)}">
  <p class="group-title">${esc(GROUP_LABEL(g.name))} <span class="count">${g.items.length}</span></p>
  ${blocks}
</div>`;
  }
  return `<div class="group" data-group="${esc(g.name)}">
  <p class="group-title">${esc(GROUP_LABEL(g.name))}</p>
  <ul>${g.items.map(navItem).join('')}</ul>
</div>`;
}

/** The site's own pages: the top nav and the first block of the sidebar. */
const siteNavHtml = (page) => {
  const items = PRIMARY_NAV.map((n) => {
    const on =
      page.slug === n.key ||
      (n.key === 'languages' && /^languages-/.test(page.slug)) ||
      (n.key === 'index' && page.slug === 'index');
    return `<li><a href="${n.href}" data-slug="${n.key}"${on ? ' class="on"' : ''}>${esc(n.label)}</a></li>`;
  }).join('');
  return `<div class="group" data-group="site">
  <p class="group-title">Site</p>
  <ul>${items}</ul>
</div>`;
};

/** `languages-lua-compiler` → { target: 'lua', kind: 'compiler' }; `languages-lua` → overview. */
function targetOfSlug(slug) {
  const m = /^languages-([a-z]+)(?:-(compiler|features|usage|tests))?$/.exec(slug);
  if (!m) return null;
  return targets.includes(m[1]) ? { target: m[1], kind: m[2] ?? 'overview' } : null;
}

/** On a target page: the five pages of that target, the current one marked. */
function targetNav(page) {
  const t = targetOfSlug(page.slug);
  if (!t) return '';
  const name = TARGET_TITLE[t.target] ?? t.target;
  const items = [
    ['overview', `languages-${t.target}.html`, 'Overview'],
    ['compiler', `languages-${t.target}-compiler.html`, 'How it compiles'],
    ['features', `languages-${t.target}-features.html`, 'What it emits'],
    ['usage', `languages-${t.target}-usage.html`, 'Usage'],
    ['tests', `languages-${t.target}-tests.html`, 'Tests'],
  ]
    .map(
      ([kind, href, label]) =>
        `<li><a href="${href}" data-slug="${href.replace(/\.html$/, '')}"${kind === t.kind ? ' class="on"' : ''}>${esc(label)}</a></li>`,
    )
    .join('');
  return `<div class="group" data-group="target">
  <p class="group-title">${esc(name)}</p>
  <ul>${items}</ul>
</div>`;
}

/** The 17 targets, collapsible; open when the page is a target page. */
function targetsNav(page) {
  const on = targetOfSlug(page.slug);
  const items = targets
    .map(
      (t) =>
        `<li><a href="languages-${t}.html" data-slug="languages-${t}"${on && on.target === t ? ' class="on"' : ''}>${esc(TARGET_NAME[t] ?? t)} <span class="count">${esc(t)}</span></a></li>`,
    )
    .join('');
  return `<details class="fam"${on ? ' open' : ''}><summary>Targets <span class="count">${targets.length}</span></summary><ul>${items}</ul></details>`;
}

/* ---- the sidebar: nine groups, a collapse for the long ones, a prev/next pager ---- */

const SITE_TITLES = {
  index: 'Home',
  learn: 'Learn Setu',
  language: 'The Setu language',
  compiler: 'How the compiler works',
  languages: 'Targets',
  goals: 'Goals',
  playground: 'Playground',
  cli: 'Command-line reference',
  capabilities: 'Capabilities',
  tests: 'Tests',
  agents: 'AI and agents',
  packages: 'Packages',
  updates: 'Updates',
  docs: 'Documentation',
  'docs-index': 'All pages',
};

const SIDEBAR_GROUPS = [
  { title: 'Start', slugs: ['index', 'guides-setup', 'learn', 'guides-overview'] },
  { title: 'Language', slugs: ['language', 'guides-errors', 'guides-pitfalls'] },
  { title: 'Compare', slugs: ['compare-index', 'compare-bash', 'compare-c', 'compare-clojure', 'compare-compiler-backends', 'compare-compiler-choosing-a-target', 'compare-compiler-concurrency', 'compare-compiler-contracts', 'compare-compiler-effects', 'compare-compiler-ownership', 'compare-compiler-passes', 'compare-compiler-pipeline', 'compare-compiler-sir', 'compare-compiler-types', 'compare-cpp', 'compare-csharp', 'compare-dart', 'compare-domain-ai-agents', 'compare-domain-backend-apis', 'compare-domain-browser-wasm', 'compare-domain-data-analytics', 'compare-domain-databases', 'compare-domain-deployment', 'compare-domain-frontend', 'compare-domain-security', 'compare-domain-server-management', 'compare-domain-systems-embedded', 'compare-elixir', 'compare-erlang', 'compare-fortran', 'compare-go', 'compare-haskell', 'compare-integration-calling-setu', 'compare-integration-emit', 'compare-integration-ffi', 'compare-integration-import', 'compare-integration-mixing', 'compare-java', 'compare-javascript', 'compare-julia', 'compare-kotlin', 'compare-lua', 'compare-nim', 'compare-ocaml', 'compare-perl', 'compare-php', 'compare-powershell', 'compare-python', 'compare-r', 'compare-ruby', 'compare-rust', 'compare-scala', 'compare-solidity', 'compare-sql', 'compare-swift', 'compare-typescript', 'compare-wasm', 'compare-zig'] },
  { title: 'Compiler', slugs: ['compiler', 'guides-structure', 'guides-stdlib-effects'] },
  { title: 'Backends', slugs: ['languages', 'backends', 'backends-feature-matrix', 'capabilities'], targets: true },
  { title: 'Tools', slugs: ['cli', 'tests', 'playground', 'packages', 'guides-build-apps', 'guides-convert-code', 'guides-migration', 'guides-recovery-runbook', 'guides'] },
  { title: 'AI and agents', slugs: ['agents'] },
  { title: 'Diagnostics', slugs: ['diagnostics'], diagnostics: true },
  { title: 'Examples', slugs: ['teaching'] },
  { title: 'Project', slugs: ['goals', 'updates', 'benchmark', 'benchmark-token-benchmark-v1', 'benchmark-token-benchmark-v2', 'benchmark-token-benchmark-real-program', 'fleet', 'fleet-metrics', 'audit-repository-audit', 'setu-plan', 'setu-plan-index', 'docs-index', 'readme-2', 'readme'] },
];

const pageBySlug = new Map(pages.map((p) => [p.slug, p]));
const titleOfSlug = (slug) => pageBySlug.get(slug)?.title ?? SITE_TITLES[slug] ?? slug;
const existsSlug = (slug) => pageBySlug.has(slug) || slug in SITE_TITLES;
const groupOfSlug = (slug) => SIDEBAR_GROUPS.find((g) => g.slugs.includes(slug))?.title ?? 'Docs';

/** Every slug in sidebar order, for the prev/next pager. */
const FLAT_SLUGS = SIDEBAR_GROUPS.flatMap((g) => g.slugs.filter(existsSlug));

function diagnosticsFamilies() {
  const diag = groups.find((g) => g.name === 'diagnostics');
  if (!diag) return '';
  const fams = new Map();
  for (const p of diag.items) {
    const f = familyOf(p);
    if (!fams.has(f)) fams.set(f, []);
    fams.get(f).push(p);
  }
  return [...fams.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(
      ([f, items]) =>
        `<details class="fam"><summary>${esc(f)} <span class="count">${items.length}</span></summary><ul>${items.map(navItem).join('')}</ul></details>`,
    )
    .join('\n  ');
}

function sidebarNav(page) {
  const listed = new Set(SIDEBAR_GROUPS.flatMap((g) => g.slugs));
  for (const p of pages) if (p.group === 'diagnostics') listed.add(p.slug);
  const parts = SIDEBAR_GROUPS.map((g) => {
    const items = g.slugs.filter(existsSlug).map((slug) => navItem({ slug, title: titleOfSlug(slug) }));
    const extra = g.diagnostics ? diagnosticsFamilies() : g.targets ? targetsNav(page) : '';
    const count = g.diagnostics ? (groups.find((x) => x.name === 'diagnostics')?.items.length ?? 0) : g.slugs.length;
    if (g.diagnostics) {
      return `<div class="group" data-group="${esc(g.title)}">
  <details class="fam"><summary>${esc(g.title)} <span class="count">${count}</span></summary>
  <ul>${items.join('')}</ul>
  ${extra}
  </details>
</div>`;
    }
    return `<div class="group" data-group="${esc(g.title)}">
  <p class="group-title">${esc(g.title)}</p>
  <ul>${items.join('')}</ul>
  ${extra}
</div>`;
  });
  const extraPages = pages.filter((p) => !listed.has(p.slug)).map(navItem);
  if (extraPages.length) {
    parts.push(`<div class="group" data-group="More">
  <p class="group-title">More</p>
  <ul>${extraPages.join('')}</ul>
</div>`);
  }
  return parts.join('\n');
}

const nav = (page) => sidebarNav(page);

/** Previous / next in sidebar order. */
function pager(page) {
  const i = FLAT_SLUGS.indexOf(page.slug);
  if (i < 0) return '';
  const prev = FLAT_SLUGS[i - 1];
  const next = FLAT_SLUGS[i + 1];
  if (!prev && !next) return '';
  const link = (slug, label) =>
    `<a class="${label === 'Previous' ? 'prev' : 'next'}" href="${slug}.html"><span>${label}</span><b>${esc(titleOfSlug(slug))}</b></a>`;
  return `<nav class="pager" aria-label="Previous and next">${prev ? link(prev, 'Previous') : '<span></span>'}${next ? link(next, 'Next') : ''}</nav>`;
}

const PRIMARY_NAV = [
  { key: 'index', label: 'Home', href: 'index.html' },
  { key: 'learn', label: 'Learn', href: 'learn.html' },
  { key: 'language', label: 'Language', href: 'language.html' },
  { key: 'compiler', label: 'Compiler', href: 'compiler.html' },
  { key: 'languages', label: 'Languages', href: 'languages.html' },
  { key: 'goals', label: 'Goals', href: 'goals.html' },
  { key: 'playground', label: 'Playground', href: 'playground.html' },
  { key: 'packages', label: 'Packages', href: 'packages.html' },
  { key: 'updates', label: 'Updates', href: 'updates.html' },
];

const SITE_URL = cfg.siteUrl ?? `https://chaudharyvivek1.github.io/setu-forge/`;

/** The page's own description: the first paragraph of the body, trimmed to 158 characters. */
function describePage(page, body) {
  if (page.description) return page.description;
  const text = String(body)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length === 0) return cfg.description;
  return text.length > 158 ? `${text.slice(0, 155).trimEnd()}…` : text;
}

/** Give every h2/h3 an id and collect the table of contents for the page. */
function withToc(html) {
  const items = [];
  const used = new Map();
  const out = html.replace(/<h([23])>(.*?)<\/h\1>/g, (m, level, inner) => {
    const text = inner.replace(/<[^>]+>/g, '').trim();
    const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    const id = n === 0 ? base : `${base}-${n + 1}`;
    items.push({ level: Number(level), id, text });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
  return { html: out, toc: items };
}

const tocList = (items) =>
  '<ul>' + items.map((i) => `<li class="l${i.level}"><a href="#${i.id}">${esc(i.text)}</a></li>`).join('') + '</ul>';

function shell(page, body) {
  const { html: bodyHtml, toc } = withToc(body);
  body = bodyHtml;
  const badge = /^diagnostics-/.test(page.slug) && /Not implemented/i.test(body)
    ? '<span class="badge plan">Planned</span>'
    : /Generated by/.test(body)
      ? '<span class="badge gen">Generated</span>'
      : '';
  if (badge) body = body.replace(/<\/h1>/, `</h1>${badge}`);
  const tocItems = toc.filter((i) => i.level === 2).length >= 3 ? toc : [];
  const title = page.slug === 'index' ? `${cfg.name} — ${cfg.tagline}` : `${page.title} · ${cfg.name}`;
  const description = describePage(page, body);
  const canonical = `${SITE_URL}${page.slug}.html`;
  const type = page.slug === 'index' ? 'website' : 'article';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}#website`,
        url: SITE_URL,
        name: cfg.name,
        description: cfg.description,
        inLanguage: 'en',
        publisher: { '@type': 'Person', name: 'Vivek Chaudhary', url: 'https://github.com/chaudharyvivek1' },
      },
      page.slug === 'index'
        ? {
            '@type': 'SoftwareApplication',
            name: 'setuc',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Node 20+, Linux, macOS, Windows',
            softwareVersion: packageVersion(ROOT),
            url: SITE_URL,
            codeRepository: repoUrl,
            license: 'https://opensource.org/licenses/MIT',
            description: cfg.description,
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          }
        : {
            '@type': 'TechArticle',
            headline: page.title,
            description,
            url: canonical,
            inLanguage: 'en',
            isPartOf: { '@id': `${SITE_URL}#website` },
            author: { '@type': 'Person', name: 'Vivek Chaudhary' },
          },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: cfg.name, item: `${SITE_URL}index.html` },
          ...(page.slug === 'index' ? [] : [{ '@type': 'ListItem', position: 2, name: page.title, item: canonical }]),
        ],
      },
    ],
  };
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(canonical)}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta name="theme-color" content="${esc(cfg.accent ?? '#22d3ee')}" />
<meta name="author" content="Vivek Chaudhary" />
<meta name="keywords" content="Setu, Setu Forge, setuc, compiler, programming language, ${esc(cfg.language ?? 'TypeScript')}, multi-target compiler, JavaScript, Python, Rust, Go, Java, AI agents" />
<meta property="og:type" content="${type}" />
<meta property="og:site_name" content="${esc(cfg.name)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(canonical)}" />
<meta property="og:locale" content="en_IN" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta property="og:image" content="${SITE_URL}site/og.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="Setu Forge — an experimental programming language for AI agents" />
<meta name="twitter:image" content="${SITE_URL}site/og.png" />
<meta name="twitter:image:alt" content="Setu Forge — an experimental programming language for AI agents" />
<link rel="stylesheet" href="site/site.css" />
<link rel="icon" href="site/favicon.svg" type="image/svg+xml" />
<link rel="sitemap" type="application/xml" href="sitemap.xml" />
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
<script>try{var t=localStorage.getItem('docs-theme');document.documentElement.dataset.theme=(t==='light'||(!t&&matchMedia('(prefers-color-scheme: light)').matches))?'light':'dark';}catch(e){}</script>
</head>
<body data-page="${page.slug}">
<a class="skip" href="#main">Skip to main content</a>
<header class="top">
  <a class="brand" href="index.html"><span class="dot"></span>${esc(cfg.name)}</a>
  <span class="tagline">${esc(cfg.tagline)}</span>
  <button id="menu" type="button" aria-label="Show documentation menu" aria-expanded="false" aria-controls="side">☰ Docs</button>
  <button id="search-open" class="search-btn" type="button" aria-label="Search the documentation (Ctrl+K)"><span>Search</span><kbd>Ctrl K</kbd></button>
  <a class="gh" href="${repoUrl}" target="_blank" rel="noreferrer">GitHub ↗</a>
  <button id="theme" type="button" aria-label="Toggle light and dark theme">◐</button>
</header>
<div id="palette" class="palette" hidden>
  <div class="palette-box" role="dialog" aria-modal="true" aria-label="Search the documentation">
    <input id="q" type="search" placeholder="Search pages, error codes, commands, targets…" aria-label="Search the documentation" autocomplete="off" />
    <div id="results" class="results" role="listbox" aria-label="Search results"></div>
  </div>
</div>
<nav class="mainnav" aria-label="Site">
  ${PRIMARY_NAV.map((n) => `<a href="${n.href}"${page.slug === n.key ? ' class="on"' : ''}>${esc(n.label)}</a>`).join('\n  ')}
</nav>
<div class="layout${tocItems.length ? ' has-toc' : ''}">
  <nav class="side" id="side">${nav(page)}</nav>
  <main class="content" id="main">
    ${tocItems.length ? `<details class="toc-inline"><summary>On this page</summary>${tocList(tocItems)}</details>` : ''}
    ${body}
    ${pager(page)}
    <footer class="foot">
      <a href="${repoUrl}/blob/main/${page.rel}">Edit ${esc(page.rel)} on GitHub</a>
      <span>·</span>
      <a href="${repoUrl}/tree/main/docs">All docs in the repository</a>
    </footer>
  </main>
  ${tocItems.length ? `<aside class="toc" aria-label="On this page"><p class="toc-title">On this page</p>${tocList(tocItems)}</aside>` : ''}
</div>
<script src="site/site.js" defer></script>
</body>
</html>`;
}

const CSS = `:root{color-scheme:dark;--bg:#0b0f16;--panel:#0f141d;--card:#121a26;--line:#1e2836;--text:#e6edf5;--muted:#93a3b6;--dim:#7d8b9c;--accent:${cfg.accent ?? '#4f8cff'};--ok:#3ecf8e}
[data-theme="light"]{color-scheme:light;--bg:#ffffff;--panel:#f7f9fc;--card:#f2f5fa;--line:#dbe3ec;--text:#0f172a;--muted:#516173;--dim:#7a8796}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--text);font:16px/1.7 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.top{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:12px;padding:10px 18px;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:8px;font-weight:700;color:var(--text);font-size:15px}
.brand .dot{width:10px;height:10px;border-radius:3px;background:var(--accent)}
.tagline{color:var(--muted);font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#menu{display:none;cursor:pointer;padding:6px 10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:13px;white-space:nowrap}.kv span.muted{text-transform:none;letter-spacing:0;font-size:12px}
.note{margin:12px 0 0;font-size:13px;color:var(--muted)}
.fam{margin:2px 0}
.fam summary{cursor:pointer;font-size:12px;color:var(--muted);padding:4px 6px;border-radius:6px;list-style:none}
.fam summary::-webkit-details-marker{display:none}
.fam summary::before{content:"▸ ";color:var(--dim)}
.fam[open] summary::before{content:"▾ "}
.fam ul{max-height:none}
.quick{margin-bottom:14px}
.results{position:fixed;top:53px;left:50%;transform:translateX(-50%);width:min(680px,92vw);max-height:70vh;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.35);padding:6px;z-index:20}
.results a{display:block;padding:8px 10px;border-radius:8px;color:var(--text);text-decoration:none}
.results a:hover,.results a.active{background:var(--card)}
.results a b{display:block;font-size:13.5px}
.results a span{display:block;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.results .empty{margin:0;padding:10px;font-size:13px;color:var(--muted)}
.results .res-kind{margin:8px 10px 2px;font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--dim)}
.results mark{background:color-mix(in srgb,var(--accent) 28%,transparent);color:var(--text);border-radius:3px}
.skip{position:absolute;left:-9999px;top:0;background:var(--card);padding:8px 12px;z-index:30}
.skip:focus{left:8px;top:8px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.search-btn{display:flex;align-items:center;gap:8px;cursor:pointer;padding:7px 10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--muted);font-size:13px}
.search-btn:hover{border-color:var(--accent);color:var(--text)}
.search-btn kbd{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;border:1px solid var(--line);border-radius:5px;padding:1px 5px;color:var(--dim)}
.palette{position:fixed;inset:0;z-index:40;background:rgba(3,6,12,.62);display:flex;justify-content:center;align-items:flex-start;padding:8vh 16px 16px}
.palette[hidden]{display:none}
.palette-box{width:min(680px,100%);max-height:80vh;display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden}
#q{width:100%;padding:14px 16px;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;color:var(--text);font-size:15px;outline:none}
#q:focus{border-color:var(--line)}
.palette .results{position:static;transform:none;width:auto;max-height:60vh;overflow:auto;border:0;box-shadow:none;border-radius:0;padding:6px 6px 10px}
body.palette-open{overflow:hidden}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
.gh{font-size:13px;color:var(--muted)}.gh:hover{color:var(--text)}
#theme{cursor:pointer;width:32px;height:32px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:13px}
.layout{display:grid;grid-template-columns:260px minmax(0,1fr);gap:0 32px;max-width:1360px;margin:0 auto}
.layout.has-toc{grid-template-columns:260px minmax(0,1fr) 200px}
.side{position:sticky;top:53px;align-self:start;max-height:calc(100vh - 53px);overflow:auto;padding:18px 14px 40px;border-right:1px solid var(--line)}
.group{margin-bottom:18px}
.group-title{margin:0 0 6px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim)}
.side ul{list-style:none;margin:0;padding:0;max-height:none;overflow:visible}
.side li a{display:block;padding:5px 8px;border-radius:7px;font-size:13px;color:var(--muted)}
.side li a:hover{background:var(--card);color:var(--text);text-decoration:none}
.side li a.on{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--text)}
.side li a .count{font-size:10px;color:var(--dim);margin-left:4px}
.side li.hide{display:none}
.content{padding:28px 34px 80px;min-width:0}
.toc{position:sticky;top:97px;align-self:start;max-height:calc(100vh - 97px);overflow:auto;padding:28px 0 40px;font-size:12.5px}
.toc-title{margin:0 0 8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim)}
.toc ul{list-style:none;margin:0;padding:0}
.toc li{margin:2px 0}
.toc li.l3{padding-left:12px}
.toc a{display:block;padding:3px 0;color:var(--muted)}
.toc a:hover{color:var(--text);text-decoration:none}
.toc-inline{display:none}
.pager{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:34px 0 0}
.pager a{display:block;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--text)}
.pager a:hover{border-color:var(--accent);text-decoration:none}
.pager a span{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim)}
.pager a b{font-size:13.5px;font-weight:600}
.pager a.next{text-align:right}
.codeblock{margin:1em 0;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--card)}
.code-head{display:flex;align-items:center;justify-content:space-between;padding:4px 8px 4px 14px;border-bottom:1px solid var(--line);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--dim)}
.code-copy{cursor:pointer;padding:3px 9px;border-radius:7px;border:1px solid var(--line);background:var(--bg);color:var(--muted);font-size:11px}
.code-copy:hover{color:var(--text);border-color:var(--accent)}
.codeblock pre{margin:0;border:0;border-radius:0}
.hero{border:1px solid var(--line);border-radius:16px;padding:26px 28px;background:var(--panel);margin-bottom:26px;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:28px;align-items:start}
.hero-code{border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.hero-code-head{display:flex;justify-content:space-between;padding:6px 12px;border-bottom:1px solid var(--line);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
.hero-code pre{margin:0;border:0;border-radius:0;padding:12px 14px;overflow:auto;font-size:12px;line-height:1.55}
.hero-code p{margin:0;padding:8px 12px;border-top:1px solid var(--line);font-size:12px}
@media (max-width:1024px){.hero{grid-template-columns:1fr}}
.eyebrow{margin:0 0 8px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent)}
.hero h1{margin:0 0 8px;font-size:34px;letter-spacing:-.02em}
.lead{margin:0 0 18px;color:var(--muted);font-size:16px;max-width:62ch}
.cta{display:flex;gap:10px;flex-wrap:wrap}
.btn{display:inline-block;padding:9px 14px;border-radius:9px;border:1px solid var(--line);color:var(--text);font-size:13px;font-weight:600}
.btn:hover{text-decoration:none;border-color:var(--accent)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.crumbs{margin:0 0 14px;font-size:12px;color:var(--dim)}
.md{max-width:86ch}
.md h1,.md h2,.md h3,.md h4{line-height:1.25;letter-spacing:-.02em;margin:1.6em 0 .55em}
.md h1{font-size:30px;margin-top:.2em}.md h2{font-size:21px;padding-bottom:.3em;border-bottom:1px solid var(--line)}.md h3{font-size:17px}.md h4{font-size:15px}
.md p{margin:.8em 0}
.md ul,.md ol{padding-left:1.35em;margin:.8em 0}
.md li{margin:.25em 0}
.md code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86em;background:var(--card);border:1px solid var(--line);border-radius:5px;padding:.1em .38em}
.md pre{margin:1em 0;padding:14px 16px;overflow:auto;border-radius:12px;border:1px solid var(--line);background:var(--card);font-size:12.5px;line-height:1.6}
.md pre code{background:none;border:0;padding:0;font-size:inherit}
.md blockquote{margin:1em 0;padding:.5em 1em;border-left:3px solid var(--accent);background:color-mix(in srgb,var(--accent) 8%,transparent);border-radius:0 10px 10px 0;color:var(--muted)}
.md img{max-width:100%;border-radius:10px}
.md hr{border:0;border-top:1px solid var(--line);margin:2em 0}
.table-wrap{overflow-x:auto;margin:1em 0;border:1px solid var(--line);border-radius:12px}
.md table{border-collapse:collapse;width:100%;font-size:13.5px}
.md th,.md td{border-bottom:1px solid var(--line);padding:8px 12px;text-align:left;vertical-align:top}
.md th{background:var(--card);font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.md tr:last-child td{border-bottom:0}
.foot{margin-top:44px;padding-top:18px;border-top:1px solid var(--line);font-size:12px;color:var(--dim);display:flex;gap:8px;flex-wrap:wrap}
.mainnav{display:flex;gap:4px;flex-wrap:wrap;padding:0 18px;border-bottom:1px solid var(--line);background:var(--panel);position:sticky;top:53px;z-index:9}
.mainnav a{padding:9px 12px;font-size:13px;color:var(--muted);border-bottom:2px solid transparent}
.mainnav a:hover{color:var(--text);text-decoration:none}
.mainnav a.on{color:var(--text);border-bottom-color:var(--accent)}
.side{top:97px;max-height:calc(100vh - 97px)}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:20px}
.stat{border:1px solid var(--line);border-radius:12px;padding:10px 14px;background:var(--card)}
.stat b{display:block;font-size:22px;letter-spacing:-.02em}
.stat span{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.cols2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:22px 0}
.cards2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:14px 0}
.cards3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:14px 0}
.cards4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:14px 0}
.card{border:1px solid var(--line);border-radius:14px;padding:16px 18px;background:var(--card)}
.card h2{margin:0 0 10px;font-size:16px}
.card h3{margin:0 0 8px;font-size:15px}
.card p{margin:0 0 8px;font-size:13.5px;color:var(--muted)}
.card.link{display:block;color:inherit}
.card.link:hover{border-color:var(--accent);text-decoration:none}
.code{margin:10px 0;padding:12px 14px;border-radius:10px;border:1px solid var(--line);background:var(--bg);font-size:12.5px;line-height:1.6;overflow:auto}
.code code{background:none;border:0;padding:0}
.muted{color:var(--muted);font-size:13px}
.section{margin-top:38px;font-size:22px;letter-spacing:-.02em}
.targets{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin:14px 0}
.target{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--text)}
.target:hover{border-color:var(--accent);text-decoration:none}
.t-name{font-weight:600;font-size:13px}
.t-ext{font-size:11px;color:var(--dim);font-family:ui-monospace,monospace}
.steps{padding-left:1.3em}
.steps li{margin:.35em 0}
.kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:14px 0}
.kv>div{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--card)}
.kv span{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.kv b{font-size:13px}
.badge{display:inline-block;margin-left:6px;padding:2px 7px;border-radius:999px;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid var(--line)}
.badge.ok{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 45%,var(--line))}
.badge.dim{color:var(--dim)}
.badge.gen{color:var(--muted);border-style:dashed}
.badge.plan{color:#f5a524;border-color:color-mix(in srgb,#f5a524 45%,var(--line))}
.callout.note{border-left-color:var(--accent)}
.callout.warn{border-left-color:#f5a524;background:color-mix(in srgb,#f5a524 8%,transparent)}
.callout.danger{border-left-color:#ef4444;background:color-mix(in srgb,#ef4444 8%,transparent)}
.hub{columns:2;column-gap:26px;padding-left:1.2em}
.hub li{break-inside:avoid;margin:.2em 0;font-size:13.5px}
.hub-top{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 22px}
.count{font-size:12px;color:var(--dim);font-weight:400;margin-left:6px}
.pkg h3{display:flex;align-items:center;gap:4px}
.md td.ok{color:var(--ok)}.md td.no{color:#f59e0b}.md td.dim{color:var(--dim)}
@media (max-width:1100px){.cards4{grid-template-columns:repeat(2,minmax(0,1fr))}.targets{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:860px){.cards2,.cards3,.cards4,.cols2,.kv,.stats{grid-template-columns:1fr}.targets{grid-template-columns:repeat(2,minmax(0,1fr))}.hub{columns:1}.mainnav{top:53px;overflow:auto}}
@media (max-width:1279px){.layout.has-toc{grid-template-columns:260px minmax(0,1fr)}.toc{display:none}.toc-inline{display:block;margin:0 0 18px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}.toc-inline summary{cursor:pointer;font-size:12px;color:var(--muted)}.toc-inline ul{list-style:none;margin:8px 0 0;padding:0;font-size:13px}.toc-inline li{margin:3px 0}}
@media (max-width:860px){.layout,.layout.has-toc{grid-template-columns:1fr}.side{display:none;position:static;max-height:none;border-right:0;border-bottom:1px solid var(--line)}body.menu-open .side{display:block}.content{padding:20px 18px 60px}.tagline{display:none}#menu{display:inline-block}}
.bars{display:grid;gap:6px;margin:14px 0}
.bar-row{display:grid;grid-template-columns:110px 1fr 60px;gap:10px;align-items:center;font-size:12.5px}
.bar-label{color:var(--muted)}
.bar{display:block;height:12px;border-radius:6px;background:var(--card);border:1px solid var(--line);overflow:hidden}
.bar-fill{display:block;height:100%;background:var(--accent)}
.bar-num{color:var(--dim);text-align:right;font-variant-numeric:tabular-nums}
.fig{margin:18px 0;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card);overflow-x:auto}
.fig svg{width:100%;min-width:720px;height:auto;display:block}
.pbox{fill:var(--bg);stroke:var(--line)}
.ptitle{fill:var(--text);font-size:12.5px;font-weight:600}
.psub{fill:var(--muted);font-size:10px}
.parrow{stroke:var(--muted);stroke-width:1.5;fill:none}
.parrow-head{fill:var(--muted)}

.pg{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:14px 0}
.pg textarea{width:100%;min-height:260px;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--text);font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;resize:vertical;tab-size:2}
.pg textarea:focus{border-color:var(--accent);outline:none}
.pg-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pg-bar select{padding:6px 10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:13px}
.pg-spacer{flex:1}
.pg-out-head{display:flex;align-items:center;justify-content:space-between;margin-top:6px}
.pg-out{min-height:60px;white-space:pre-wrap}
button.btn{cursor:pointer;background:var(--card)}
button.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}`;

const JS = `(function(){
  var side=document.getElementById('side'),q=document.getElementById('q'),box=document.getElementById('results');
  var current=document.body.dataset.page;
  if(side&&current){var a=side.querySelector('a[data-slug="'+current+'"]');if(a){a.classList.add('on');a.scrollIntoView({block:'center'});}}
  var index=[],indexLoading=false,indexDone=false;
  function ensureIndex(){
    if(indexDone||indexLoading)return;
    indexLoading=true;
    fetch('site/search.json').then(function(r){return r.json();}).then(function(rows){index=rows;indexDone=true;indexLoading=false;if(q&&q.value.trim())q.dispatchEvent(new Event('input'));}).catch(function(){indexLoading=false;});
  }
  if(q)q.addEventListener('focus',ensureIndex);
  function esc(t){return String(t).replace(/[&<>]/g,function(c){return c==='&'?'&amp;':c==='<'?'&lt;':'&gt;';});}
  var KINDS=[['code','Error codes'],['command','CLI commands'],['target','Targets'],['page','Pages']];
  function hl(text,v){
    var t=String(text||''),i=t.toLowerCase().indexOf(v);
    if(i<0)return esc(t.slice(0,160));
    var s=Math.max(0,i-40),e=Math.min(t.length,i+120);
    return (s>0?'…':'')+esc(t.slice(s,i))+'<mark>'+esc(t.slice(i,i+v.length))+'</mark>'+esc(t.slice(i+v.length,e))+(e<t.length?'…':'');
  }
  function render(v){
    if(!box)return;
    if(!v){box.hidden=true;box.innerHTML='';return;}
    var scored=[];
    for(var i=0;i<index.length;i++){
      var row=index[i];
      var title=(row.t||'').toLowerCase(),kw=(row.k||'').toLowerCase(),desc=(row.d||'').toLowerCase();
      var sc=0;
      if(title.indexOf(v)>=0)sc+=3;
      if(kw.indexOf(v)>=0)sc+=2;
      if(desc.indexOf(v)>=0)sc+=1;
      if(sc>0)scored.push({row:row,sc:sc});
    }
    scored.sort(function(a,b){return b.sc-a.sc;});
    scored=scored.slice(0,30);
    if(scored.length===0){box.innerHTML='<p class="empty">No results for "'+esc(v)+'"</p>';}
    else{
      var byKind={};
      scored.forEach(function(x){(byKind[x.row.kind||'page']=byKind[x.row.kind||'page']||[]).push(x.row);});
      var html='';
      KINDS.forEach(function(k){
        var rows=byKind[k[0]];if(!rows||!rows.length)return;
        html+='<p class="res-kind">'+esc(k[1])+'</p>';
        html+=rows.map(function(r){
          return '<a href="'+r.s+'.html" role="option"><b>'+hl(r.t,v)+'</b><span>'+hl(r.d||r.k||'',v)+'</span></a>';
        }).join('');
      });
      box.innerHTML=html;
    }
    box.hidden=false;
  }
  var pal=document.getElementById('palette'),openBtn=document.getElementById('search-open');
  function openPalette(){if(!pal)return;pal.hidden=false;document.body.classList.add('palette-open');if(q){q.focus();q.select();}ensureIndex();}
  function closePalette(){if(!pal)return;pal.hidden=true;document.body.classList.remove('palette-open');if(q&&q.value){q.value='';q.dispatchEvent(new Event('input'));}}
  if(openBtn)openBtn.addEventListener('click',openPalette);
  if(pal)pal.addEventListener('mousedown',function(e){if(e.target===pal)closePalette();});
  if(q&&side){
    q.addEventListener('input',function(){
      ensureIndex();
      var v=q.value.trim().toLowerCase();
      side.querySelectorAll('.group').forEach(function(g){
        var any=false;
        g.querySelectorAll('li').forEach(function(li){
          var slug=li.querySelector('a')?li.querySelector('a').dataset.slug:'';
          var text=li.textContent.toLowerCase();
          var hit=!v||text.indexOf(v)>=0;
          if(!hit){
            var row=index.find(function(x){return x.s===slug;});
            if(row&&row.d&&row.d.toLowerCase().indexOf(v)>=0)hit=true;
          }
          li.classList.toggle('hide',!hit); if(hit)any=true;
        });
        g.classList.toggle('hide',!any);
        g.querySelectorAll('details').forEach(function(d){ if(v) d.open=true; });
      });
      render(v);
    });
    document.addEventListener('keydown',function(e){
      if((e.key==='/'&&document.activeElement!==q)||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')){e.preventDefault();openPalette();}
      if(e.key==='Escape'){ if(pal&&!pal.hidden){e.preventDefault();closePalette();} }
      if(box&&!box.hidden&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
        var items=[].slice.call(box.querySelectorAll('a'));
        if(!items.length)return;
        e.preventDefault();
        var i=-1;items.forEach(function(x,ix){if(x.classList.contains('active'))i=ix;});
        i=e.key==='ArrowDown'?(i+1)%items.length:(i-1+items.length)%items.length;
        items.forEach(function(x){x.classList.remove('active');});
        items[i].classList.add('active');items[i].scrollIntoView({block:'nearest'});
      }
      if(e.key==='Enter'&&box&&!box.hidden){
        var act=box.querySelector('a.active')||box.querySelector('a');
        if(act){e.preventDefault();location.href=act.getAttribute('href');}
      }
    });
  }
  var menu=document.getElementById('menu');
  if(menu)menu.addEventListener('click',function(){
    var open=document.body.classList.toggle('menu-open');
    menu.setAttribute('aria-expanded',open?'true':'false');
  });
  var btn=document.getElementById('theme');
  if(btn)btn.addEventListener('click',function(){
    var next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    document.documentElement.dataset.theme=next;
    try{localStorage.setItem('docs-theme',next);}catch(e){}
  });
  document.addEventListener('click',function(e){
    var b=e.target&&e.target.closest?e.target.closest('.code-copy'):null;
    if(!b)return;
    var block=b.closest('.codeblock'),pre=block?block.querySelector('pre'):null;
    if(!pre)return;
    var text=pre.innerText||pre.textContent||'';
    function done(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy';},1500);}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback(text);done();});}
    else{fallback(text);done();}
    function fallback(t){var ta=document.createElement('textarea');ta.value=t;ta.setAttribute('readonly','');ta.style.position='absolute';ta.style.left='-9999px';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(err){}document.body.removeChild(ta);}
  });
})();`;

/* ------------------------------------------------------------------ */
/* write                                                                */
/* ------------------------------------------------------------------ */

// an index of everything, generated from the same list the sidebar uses
const indexBody = `<article class="md"><h1>All pages</h1>
<p class="lead">${pages.length} pages, straight from the repository's markdown.</p>
${groups
  .map(
    (g) =>
      `<h2>${esc(g.name === 'readme' ? 'Overview' : g.name === 'docs' ? 'Docs' : g.name.replace(/[-_]/g, ' '))}</h2><ul>${g.items
        .map((p) => `<li><a href="${p.slug}.html">${esc(p.title)}</a> — <code>${esc(p.rel)}</code></li>`)
        .join('')}</ul>`,
  )
  .join('')}</article>`;
const indexPage = { slug: 'docs-index', title: 'All pages', rel: 'docs', group: 'readme' };
groups.find((g) => g.name === 'readme')?.items.unshift({ slug: 'docs-index', title: 'All pages' });

for (const page of pages) {
  const body = `<p class="crumbs"><a href="index.html">${esc(cfg.name)}</a> / ${esc(groupOfSlug(page.slug))} / ${esc(page.title)}</p>
<article class="md">${page.html}</article>`;
  fs.writeFileSync(path.join(DOCS, `${page.slug}.html`), shell(page, body));
}
fs.writeFileSync(path.join(DOCS, 'docs-index.html'), shell(indexPage, indexBody));

/* ------------------------------------------------------------------ */
/* the pages built from the repository's data                          */
/* ------------------------------------------------------------------ */

const samples = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'samples.json'), 'utf8'));
const packagesFile = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'packages.json'), 'utf8'));
const packages = packagesFile.packages;
const packagesChecked = packagesFile.checked ?? null;

/** The changelog as HTML: the part of CHANGELOG.md under `## Unreleased` and the releases. */
function changelogHtml() {
  const file = path.join(ROOT, 'CHANGELOG.md');
  if (!fs.existsSync(file)) return '';
  const md = fs.readFileSync(file, 'utf8');
  return rewrite(marked.parse(md), { abs: file }).replace(/<h1>/g, '<h2>').replace(/<\/h1>/g, '</h2>');
}

const siteCtx = {
  cfg,
  repoUrl,
  pages,
  groups,
  targets,
  extensions,
  matrix,
  root: ROOT,
  packages,
  packagesChecked,
  samples,
  renderMd: (text) =>
    marked.parse(text).replace(/<a href="(?!https?:|mailto:|#)[^"]*">([^<]*)<\/a>/g, '$1'),
  tests: readmeTestCount(ROOT),
  diagnostics: diagnosticPages(DOCS),
  version: packageVersion(ROOT),
  npm: 'https://www.npmjs.com/package/setuc',
  changelogHtml: changelogHtml(),
  commits: gitLog(ROOT, 40),
};

const generated = [
  {
    slug: 'index',
    title: `${cfg.name} — ${cfg.tagline}`,
    description: cfg.description,
    body: landingPage(siteCtx),
  },
  {
    slug: 'docs',
    title: 'Documentation',
    description: 'Every page of the Setu Forge documentation: the guides, the diagnostic catalogue, the backends, the benchmarks and the audit.',
    body: docsHubPage(siteCtx),
  },
  {
    slug: 'languages',
    title: 'Targets',
    description: `The ${targets.length} targets of the Setu compiler — JavaScript, Python, TypeScript, Java, Go, Rust, C#, C++, Swift, Kotlin, WebAssembly, SQL, PHP, Ruby, Lua, Dart and Zig — what each emits and how it is checked.`,
    body: languagesIndexPage(siteCtx),
  },
  {
    slug: 'packages',
    title: 'Packages',
    description: 'The npm and PyPI packages published from these repositories: the setuc compiler, RagForge, forge3d-mcp, dubforge and folderhost, with install commands.',
    body: packagesPage(siteCtx),
  },
  {
    slug: 'updates',
    title: 'Updates',
    description: 'What changed in Setu Forge: the changelog, release by release, and the recent commits.',
    body: updatesPage(siteCtx),
  },
  ...targets.flatMap((t) => [
    {
      slug: `languages-${t}`,
      title: `Setu to ${TARGET_TITLE[t] ?? t} — backend support and examples`,
      description: `The ${t} backend of the Setu compiler: what it emits today, how to build for it, and how it is checked in CI.`,
      body: languagePage(siteCtx, t),
    },
    {
      slug: `languages-${t}-compiler`,
      title: `How setuc compiles to ${TARGET_TITLE[t] ?? t}`,
      description: `The path from a .setu file to ${t} source: the front end, the HIR, the emitter, the runtime shim and the emitter's own design notes.`,
      body: languageCompilerPage(siteCtx, t),
    },
    {
      slug: `languages-${t}-features`,
      title: `What the ${TARGET_TITLE[t] ?? t} backend emits today`,
      description: `The feature-matrix column for the ${t} backend: what it emits, what it reports a diagnostic for, and what is not there yet.`,
      body: languageFeaturesPage(siteCtx, t),
    },
    {
      slug: `languages-${t}-usage`,
      title: `Using Setu with ${TARGET_TITLE[t] ?? t}`,
      description: `Install the compiler, write a program, check it, build it for ${t}, and compile and run it with the toolchain.`,
      body: languageUsagePage(siteCtx, t),
    },
    {
      slug: `languages-${t}-tests`,
      title: `How the ${TARGET_TITLE[t] ?? t} backend is tested`,
      description: `The level of proof of the ${t} backend, its fixtures, the probe programs CI runs, and the commands to run the checks yourself.`,
      body: languageTestsPage(siteCtx, t),
    },
  ]),
  {
    slug: 'language',
    title: 'The Setu language',
    description: 'What the Setu language gives you, how it works, what it does not have yet, and how to use it.',
    body: theLanguagePage(siteCtx),
  },
  {
    slug: 'compiler',
    title: 'How the compiler works',
    description: 'The setuc pipeline, emission errors and analysis diagnostics, the commands, the 17 backends and how the compiler is checked.',
    body: compilerPage(siteCtx),
  },
  {
    slug: 'goals',
    title: 'Why Setu, what it has reached, and what is next',
    description: 'The problem Setu solves, what the language delivers, what it has reached, the plan metrics and the future scope.',
    body: goalsPage(siteCtx),
  },
  {
    slug: 'playground',
    title: 'Playground',
    description: 'Write a Setu program, check it and run it in the browser: the compiler is bundled into the page.',
    body: playgroundPage(siteCtx),
  },
  {
    slug: 'agents',
    title: 'AI and agents',
    description: 'What the compiler has for AI-agent programs today: agent blocks, tools, context packs, budgets, guardrails and the runtime — all library-only.',
    body: agentsPage(siteCtx),
  },
  {
    slug: 'tests',
    title: 'Tests',
    description: 'The test suite grouped by folder: how to run one group, the group list, and the benchmark reports.',
    body: testsPage(siteCtx),
  },
  {
    slug: 'capabilities',
    title: 'Capabilities',
    description: 'What each of the 17 build targets can do today: its evidence level, the toolchain that runs its output and the known limit.',
    body: capabilitiesPage(siteCtx),
  },
  {
    slug: 'cli',
    title: 'Command-line reference',
    description: 'Every setuc command, its options, the 17 targets, the SIR passes and the exit codes.',
    body: cliPage(siteCtx),
  },
  {
    slug: '404',
    title: 'Page not found',
    description: 'The page you asked for is not in the Setu Forge documentation.',
    body: `<article class="md"><h1>Page not found</h1><p>This address is not part of the documentation. Try <a href="index.html">the home page</a>, <a href="docs.html">the documentation hub</a> or <a href="docs-index.html">the list of every page</a>.</p><p>Search from the box at the top of the page, or press <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd>.</p></article>`,
  },
];

for (const page of generated) {
  fs.writeFileSync(
    path.join(DOCS, `${page.slug}.html`),
    shell(
      { slug: page.slug, title: page.title, description: page.description, rel: 'docs', group: 'generated' },
      page.body,
    ),
  );
}

/* ------------------------------------------------------------------ */
/* SEO: robots, sitemap, the search index and the favicon               */
/* ------------------------------------------------------------------ */

const allSlugs = [
  ...pages.map((p) => ({ slug: p.slug, title: p.title, group: p.group })),
  ...generated.map((g) => ({ slug: g.slug, title: g.title, group: 'site' })),
  { slug: 'docs-index', title: 'All pages', group: 'site' },
];

const today = new Date().toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allSlugs
  .map((p) => {
    const priority = p.slug === 'index' ? '1.0' : p.group === 'site' || p.slug === 'learn' ? '0.8' : '0.5';
    return `  <url><loc>${SITE_URL}${p.slug}.html</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>${priority}</priority></url>`;
  })
  .join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(DOCS, 'sitemap.xml'), sitemap);
fs.writeFileSync(
  path.join(DOCS, 'robots.txt'),
  `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`,
);

/** The search index: one row per page, the title and the first words of the body. */
const CLI_COMMANDS = ['setuc check', 'setuc build', 'setuc run', 'setuc explain', 'setuc duplicates', 'setuc fmt', 'setuc sir', 'setuc ledger'];

const searchIndex = allSlugs.map((p) => {
  const md = pages.find((x) => x.slug === p.slug);
  const gen = generated.find((g) => g.slug === p.slug);
  const text = md
    ? md.md
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/[#>*`|_\[\]()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2000)
    : (gen?.description ?? '').slice(0, 2000);
  const headings = md
    ? md.md
        .split('\n')
        .filter((l) => /^#{1,4} /.test(l))
        .map((l) => l.replace(/^#+ /, '').trim())
        .join(' ')
        .slice(0, 400)
    : '';
  const codeMatch = /^diagnostics-([ew]\d+)$/i.exec(p.slug);
  const kind = codeMatch ? 'code' : /^languages-/.test(p.slug) ? 'target' : 'page';
  const keywords = codeMatch ? `${codeMatch[1].toUpperCase()} ${headings}`.trim() : headings;
  return { s: p.slug, t: p.title, g: p.group, d: text, k: keywords, kind };
});
for (const cmd of CLI_COMMANDS) {
  searchIndex.push({ s: 'compiler', t: cmd, g: 'docs', d: `${cmd} — CLI command`, k: cmd, kind: 'command' });
}
fs.writeFileSync(path.join(DOCS, 'site', 'search.json'), JSON.stringify(searchIndex));

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b0f16"/><rect x="14" y="14" width="36" height="36" rx="9" fill="${cfg.accent ?? '#22d3ee'}"/><text x="32" y="43" font-family="ui-sans-serif,system-ui,sans-serif" font-size="26" font-weight="700" text-anchor="middle" fill="#0b0f16">S</text></svg>
`;
fs.writeFileSync(path.join(DOCS, 'site', 'favicon.svg'), favicon);

fs.writeFileSync(path.join(DOCS, 'site', 'site.css'), CSS);
fs.writeFileSync(path.join(DOCS, 'site', 'site.js'), JS);

console.log(`${cfg.name}: ${pages.length} markdown pages + ${generated.length} built pages → docs/index.html + docs/<slug>.html`);
console.log(`  groups: ${groups.map((g) => `${g.name}(${g.items.length})`).join(' ')}`);
console.log(`  targets: ${targets.length} · packages: ${packages.length} · commits: ${siteCtx.commits.length}`);

/* ------------------------------------------------------------------ */
/* the shell's styles and behaviour (written next to this file)         */
/* ------------------------------------------------------------------ */
