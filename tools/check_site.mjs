#!/usr/bin/env node
/*
 * tools/check_site.mjs — checks the site `node docs/site/build.mjs` writes into docs/.
 *
 * The site is committed HTML, so a broken link or a stale page is only found when someone
 * opens it. This tool is the gate's look at the same files:
 *
 *   1. every page the site promises exists (index, learn, docs, languages, packages, updates
 *      and one page per target);
 *   2. every internal link of every docs/*.html page resolves to a file in docs/, and a
 *      fragment resolves to an id= on the target page;
 *   3. every page carries a <title>, a meta description, a canonical URL and the share image;
 *   4. docs/site/search.json parses and has one row per page;
 *   5. docs/sitemap.xml lists every page;
 *   6. the packages page's setuc version matches package.json (the release bump keeps them
 *      in sync) and the page says when the registry was checked.
 *
 *   node tools/check_site.mjs            # exit 0 when the site is consistent
 *
 * The tool reads the built HTML; it does not rebuild it.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const problems = [];
const fail = (msg) => problems.push(msg);

const htmlFiles = readdirSync(DOCS).filter((n) => n.endsWith('.html'));
const slugs = new Set(htmlFiles.map((n) => n.replace(/\.html$/, '')));

/* 1 — the pages the site promises */
const required = ['index', 'learn', 'language', 'compiler', 'languages', 'goals', 'playground', 'docs', 'packages', 'updates'];
for (const slug of required) {
  if (!slugs.has(slug)) fail(`missing page: docs/${slug}.html`);
}
const targetsFile = path.join(ROOT, 'src', 'build', 'targets.ts');
const targets = [.../export const BUILD_TARGETS = \[([\s\S]*?)\] as const/.exec(readFileSync(targetsFile, 'utf8'))[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
for (const t of targets) {
  if (!slugs.has(`languages-${t}`)) fail(`missing target page: docs/languages-${t}.html`);
  for (const kind of ['compiler', 'features', 'usage', 'tests']) {
    if (!slugs.has(`languages-${t}-${kind}`)) fail(`missing target page: docs/languages-${t}-${kind}.html`);
  }
}

/* 2 + 3 — links and head of every page */
const ids = new Map();
for (const file of htmlFiles) {
  const html = readFileSync(path.join(DOCS, file), 'utf8');
  ids.set(file, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
}
let linkCount = 0;
for (const file of htmlFiles) {
  const html = readFileSync(path.join(DOCS, file), 'utf8');
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1];
    if (/^(https?:|mailto:|#|data:)/.test(href)) continue;
    linkCount += 1;
    const [rawPath, frag] = href.split('#');
    const target = path.resolve(DOCS, decodeURIComponent(rawPath));
    if (!existsSync(target)) {
      fail(`${file}: link to a missing file: ${href}`);
      continue;
    }
    if (frag && target.endsWith('.html')) {
      const targetFile = path.basename(target);
      const set = ids.get(targetFile);
      if (set && !set.has(frag)) fail(`${file}: link fragment not found: ${href}`);
    }
  }
  for (const [what, re] of [
    ['<title>', /<title>[^<]+<\/title>/],
    ['meta description', /<meta name="description" content="[^"]+"/],
    ['canonical', /<link rel="canonical" href="[^"]+"/],
    ['og:image', /<meta property="og:image" content="[^"]+"/],
    ['twitter:image', /<meta name="twitter:image" content="[^"]+"/],
  ]) {
    if (!re.test(html)) fail(`${file}: missing ${what}`);
  }
}

/* 4 — the search index */
const searchFile = path.join(DOCS, 'site', 'search.json');
if (!existsSync(searchFile)) {
  fail('missing docs/site/search.json');
} else {
  try {
    const rows = JSON.parse(readFileSync(searchFile, 'utf8'));
    if (!Array.isArray(rows) || rows.length === 0) fail('docs/site/search.json is empty');
    else if (rows.length < htmlFiles.length) {
      fail(`docs/site/search.json has ${rows.length} rows for ${htmlFiles.length} pages`);
    }
  } catch (e) {
    fail(`docs/site/search.json does not parse: ${e.message}`);
  }
}

/* 5 — the sitemap */
const sitemapFile = path.join(DOCS, 'sitemap.xml');
if (!existsSync(sitemapFile)) fail('missing docs/sitemap.xml');
else {
  const sitemap = readFileSync(sitemapFile, 'utf8');
  for (const file of htmlFiles) {
    if (!sitemap.includes(`/${file}<`)) fail(`docs/sitemap.xml does not list ${file}`);
  }
}

/* 6 — the packages page matches the repository */
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const sitePkgs = JSON.parse(readFileSync(path.join(DOCS, 'site', 'packages.json'), 'utf8'));
const setuc = sitePkgs.packages.find((p) => p.name === 'setuc');
if (!setuc) fail('docs/site/packages.json has no setuc entry');
else if (setuc.version !== pkg.version) {
  fail(`docs/site/packages.json says setuc@${setuc.version} but package.json is ${pkg.version}`);
}
if (!sitePkgs.checked) fail('docs/site/packages.json has no checked date');
const packagesHtml = readFileSync(path.join(DOCS, 'packages.html'), 'utf8');
if (!packagesHtml.includes(`setuc@${pkg.version}`)) {
  fail(`docs/packages.html does not show setuc@${pkg.version}`);
}
if (!packagesHtml.includes(sitePkgs.checked ?? '\u0000')) {
  fail('docs/packages.html does not show the date the registry was checked');
}
if (!existsSync(path.join(DOCS, 'site', 'og.png'))) fail('missing docs/site/og.png (the share image)');
for (const f of ['playground.js', 'playground-ui.js']) {
  if (!existsSync(path.join(DOCS, 'site', f))) fail(`missing docs/site/${f} (the playground)`);
}

if (problems.length > 0) {
  console.error(`site check: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 60)) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`site check: ${htmlFiles.length} pages, ${linkCount} internal links, search index, sitemap and package versions ok`);
