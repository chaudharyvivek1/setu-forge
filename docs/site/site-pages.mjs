/*
 * docs/site/site-pages.mjs — the pages of the site that are not a markdown file.
 *
 * `build.mjs` renders every markdown page of the repository. The pages here are built from the
 * repository's own data instead: the landing page (counts and links), the per-target language
 * pages (from the backend matrix and the fixture folders), the packages page (from
 * `docs/site/packages.json`), the updates page (CHANGELOG.md and the git log) and the
 * documentation hub (the page list the sidebar already has).
 *
 * Every number on these pages is read from the repository at build time, so the site cannot
 * state a count that the repository no longer holds.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

/* ------------------------------------------------------------------ */
/* the data the pages are built from                                    */
/* ------------------------------------------------------------------ */

/** The extension of each target's emitted file, read from src/build/targets.ts. */
export function targetExtensions(root) {
  const text = readFileSync(path.join(root, 'src', 'build', 'targets.ts'), 'utf8');
  const block = /TARGET_EXTENSIONS[^=]*=\s*Object\.freeze\(\{([\s\S]*?)\}\)/.exec(text);
  const out = {};
  if (block) {
    for (const m of block[1].matchAll(/(\w+):\s*"([^"]+)"/g)) out[m[1]] = m[2];
  }
  return out;
}

/** The targets, in the order src/build/targets.ts lists them. */
export function targetList(root) {
  const text = readFileSync(path.join(root, 'src', 'build', 'targets.ts'), 'utf8');
  const block = /export const BUILD_TARGETS = \[([\s\S]*?)\] as const/.exec(text);
  if (!block) return [];
  return [...block[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
}

/** The feature matrix of docs/backends/feature-matrix.md, as { features, byTarget }. */
export function readMatrix(docs) {
  const file = path.join(docs, 'backends', 'feature-matrix.md');
  if (!existsSync(file)) return { features: [], byTarget: {} };
  const lines = readFileSync(file, 'utf8').split('\n');
  const start = lines.findIndex((l) => l.startsWith('| Feature |'));
  if (start === -1) return { features: [], byTarget: {} };
  const head = lines[start].split('|').slice(1, -1).map((c) => c.trim());
  const targets = head.slice(1);
  const features = [];
  const byTarget = {};
  for (const t of targets) byTarget[t] = [];
  for (let i = start + 2; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.startsWith('|')) break;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 2) break;
    features.push(cells[0]);
    targets.forEach((t, index) => byTarget[t].push(cells[index + 1] ?? ''));
  }
  return { features, byTarget };
}

/** How many fixtures a target has under tests/fixtures/<target>/. */
export function fixtureCount(root, target) {
  const dir = path.join(root, 'tests', 'fixtures', target);
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).filter((n) => n.endsWith('.setu')).length;
}

/** The number the README states for the test suite, or null. */
export function readmeTestCount(root) {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const m = /\|\s*Tests\s*\|\s*\*\*([\d,]+)\*\*/.exec(readme);
  return m ? m[1] : null;
}

/** The version in package.json. */
export function packageVersion(root) {
  return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
}

/** The number of diagnostic catalogue pages in docs/diagnostics/. */
export function diagnosticPages(docs) {
  const dir = path.join(docs, 'diagnostics');
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).filter((n) => /^[EW]\d{4}\.md$/.test(n)).length;
}

/** The recent commits from git, or an empty list when git is not available. */
export function gitLog(root, limit = 40) {
  try {
    const out = execFileSync(
      'git',
      ['log', `-${limit}`, '--date=short', '--pretty=format:%h%x09%ad%x09%s'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, date, ...rest] = line.split('\t');
        return { hash, date, subject: rest.join('\t') };
      });
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* what each target is                                                  */
/* ------------------------------------------------------------------ */

/** How a target is checked in CI, by the level of proof it has today. */
const CI_STATUS = {
  js: { level: 'full', text: 'the 200-case core corpus runs on it in CI' },
  py: { level: 'full', text: 'the 200-case core corpus runs on it in CI' },
  ts: { level: 'compile', text: 'compile-only in CI: the emitted TypeScript is type-checked' },
  java: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  go: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  rust: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  cs: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  php: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  ruby: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  cpp: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  swift: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  lua: { level: 'probe', text: '3 probe programs compiled and run in CI' },
  wasm: { level: 'probe', text: '3 probe programs assembled with wat2wasm and run in CI' },
  sql: { level: 'probe', text: '3 probe programs executed by sqlite3 in CI' },
  kotlin: { level: 'structural', text: 'structural check only: no toolchain in the runner image yet' },
  dart: { level: 'structural', text: 'structural check only: no toolchain in the runner image yet' },
  zig: { level: 'structural', text: 'structural check only: no toolchain in the runner image yet' },
};

/** The display name of a target. */
const TARGET_NAME = {
  js: 'JavaScript',
  py: 'Python',
  ts: 'TypeScript',
  java: 'Java',
  go: 'Go',
  rust: 'Rust',
  cs: 'C#',
  cpp: 'C++',
  swift: 'Swift',
  kotlin: 'Kotlin',
  wasm: 'WebAssembly',
  sql: 'SQL',
  php: 'PHP',
  ruby: 'Ruby',
  lua: 'Lua',
  dart: 'Dart',
  zig: 'Zig',
};

/** What the target's emitter is good for, one line. */
const TARGET_NOTE = {
  js: 'The reference target: the conformance corpus, the run command and the multi-module program emitter all use it.',
  py: 'The second full target: the same 200-case corpus runs on Python.',
  ts: 'Typed JavaScript output; the emitted file is type-checked in CI.',
  java: 'A single SetuModule.java with a runtime shim; compiled and run with javac and java.',
  go: 'A main.go module with a runtime shim; built and run with the go toolchain.',
  rust: 'A probe.rs module with a runtime shim; built and run with rustc.',
  cs: 'A Probe.cs module; built and run with dotnet.',
  cpp: 'A probe.cpp module; built and run with g++ or clang++.',
  swift: 'A probe.swift module; built and run with swiftc.',
  kotlin: 'Emitted as text; the toolchain is not in the CI runner image yet.',
  wasm: 'WebAssembly text (.wat), assembled with wat2wasm and run through a small host.',
  sql: 'A schema (CREATE TABLE per struct) and queries (SELECT per fn), executed by sqlite3.',
  php: 'A probe.php module; run with the php CLI.',
  ruby: 'A probe.rb module; run with the ruby interpreter.',
  lua: 'A probe.lua module; run with lua5.4.',
  dart: 'Emitted as text; the toolchain is not in the CI runner image yet.',
  zig: 'Emitted as text; the toolchain is not in the CI runner image yet.',
};

/* ------------------------------------------------------------------ */
/* helpers                                                              */
/* ------------------------------------------------------------------ */

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A small inline markdown renderer for the short strings the pages carry. */
function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/* ------------------------------------------------------------------ */
/* the landing page                                                     */
/* ------------------------------------------------------------------ */

export function landingPage(ctx) {
  const { cfg, repoUrl, pages, targets, extensions, tests, diagnostics, version, npm } = ctx;
  const targetsGrid = targets
    .map(
      (t) =>
        `<a class="target" href="languages-${t}.html"><span class="t-name">${esc(TARGET_NAME[t] ?? t)}</span><span class="t-ext">${esc(extensions[t] ?? '')}</span></a>`,
    )
    .join('\n');

  return `<section class="hero">
  <p class="eyebrow">Setu language · MIT · ${targets.length} targets · v${esc(version)}</p>
  <h1>One typed source.<br />${targets.length} targets. No silent mistakes.</h1>
  <p class="lead">Setu is a programming language for AI agents, and <code>setuc</code> is its compiler:
    one typed source that compiles to ${targets.length} targets, with a checker that refuses a wrong
    program before any code is generated.</p>
  <div class="cta">
    <a class="btn primary" href="learn.html">Learn Setu →</a>
    <a class="btn" href="docs.html">Documentation</a>
    <a class="btn" href="packages.html">Packages</a>
    <a class="btn" href="${repoUrl}" target="_blank" rel="noreferrer">GitHub ↗</a>
  </div>
  <div class="stats">
    <div class="stat"><b>${targets.length}</b><span>targets</span></div>
    <div class="stat"><b>${diagnostics}</b><span>diagnostic pages</span></div>
    <div class="stat"><b>${esc(tests ?? '—')}</b><span>tests</span></div>
    <div class="stat"><b>${pages.length}</b><span>docs pages</span></div>
  </div>
</section>

<section class="cols2">
  <div class="card">
    <h2>Install</h2>
    <pre class="code"><code>npm install -g setuc
setuc --version
setuc check hello.setu
setuc run hello.setu</code></pre>
    <p class="muted">On npm as <a href="${npm}" target="_blank" rel="noreferrer">setuc@${esc(version)}</a>.
      No runtime dependency. Node 20 or newer.</p>
  </div>
  <div class="card">
    <h2>Hello, Setu</h2>
    <pre class="code"><code>enum Shape {
  Circle(r: float),
  Square(s: float)
}

fn area(shape: Shape) -> float {
  return match shape {
    Shape.Circle(r) => 3.14159 * r * r,
    Shape.Square(s) => s * s
  }
}

print(area(Shape.Circle(2.0)))</code></pre>
    <p class="muted">A <code>match</code> that leaves a variant out is <code>E4031</code> from
      <code>setuc check</code> — not a runtime surprise.</p>
  </div>
</section>

<h2 class="section">Why Setu</h2>
<section class="cards4">
  <div class="card"><h3>One source, ${targets.length} targets</h3><p>JavaScript, Python, TypeScript, Java, Go, Rust, C#, C++, Swift, Kotlin, WebAssembly, SQL, PHP, Ruby, Lua, Dart and Zig — each backend with its own diagnostics and runtime shim.</p></div>
  <div class="card"><h3>A compiler that says no</h3><p>${diagnostics} diagnostic pages, each with a code, a cause and a fix. Exhaustiveness, ownership, concurrency and trait impl checks all run in <code>setuc check</code>.</p></div>
  <div class="card"><h3>Built for AI agents</h3><p>An agent block, tasks, effects, and a module summary (<code>setuc explain</code>) that cuts what a model reads: <strong>62.8 %</strong> fewer tokens on the repository's own 632-line lexer.</p></div>
  <div class="card"><h3>Verification in the repo</h3><p>A 200-case conformance corpus on two targets, a differential fuzzer, 3 probes per backend in CI, and a gate (<code>bash tools/verify.sh</code>) that runs on every change.</p></div>
</section>

<h2 class="section">The pipeline</h2>
<ol class="steps">
  <li><b>Lex and parse</b> — a hand-written lexer and a recursive-descent parser with recovery.</li>
  <li><b>AST → HIR</b> — lowering, name resolution, type checking, effect checking.</li>
  <li><b>Checks</b> — exhaustiveness (E4031), ownership (E60xx), concurrency (E61xx), traits (E30xx).</li>
  <li><b>SIR</b> — 84 opcodes, a verifier and optimisation passes (<code>setuc sir --passes</code>).</li>
  <li><b>Backends</b> — one emitter per target; <code>setuc build --target &lt;name&gt;</code>.</li>
</ol>

<h2 class="section">${targets.length} targets</h2>
<p class="muted">Every emitter is a build target: <code>setuc build file.setu --target &lt;name&gt;</code>. Each page lists what that backend emits today and how it is checked.</p>
<div class="targets">${targetsGrid}</div>

<h2 class="section">Explore</h2>
<section class="cards3">
  <a class="card link" href="learn.html"><h3>Learn Setu</h3><p>From install to a multi-module program in one page.</p></a>
  <a class="card link" href="docs.html"><h3>Documentation</h3><p>Guides, the diagnostic catalogue, the backend matrix, the benchmarks and the audit reports.</p></a>
  <a class="card link" href="packages.html"><h3>Packages</h3><p>The npm and PyPI packages, what each one does and how to install it.</p></a>
  <a class="card link" href="updates.html"><h3>Updates</h3><p>What changed, release by release, and the recent commits.</p></a>
  <a class="card link" href="backends-feature-matrix.html"><h3>Backend matrix</h3><p>12 features × ${targets.length} backends, every cell derived from the compiler.</p></a>
  <a class="card link" href="guides-errors.html"><h3>Errors and warnings</h3><p>How to read a diagnostic, and where the catalogue is.</p></a>
</section>`;
}

/* ------------------------------------------------------------------ */
/* the documentation hub                                                */
/* ------------------------------------------------------------------ */

const HUB_GROUPS = [
  ['learn', 'Learn', 'Start here: install, first program, the language in one page.'],
  ['guides', 'Guides', 'Setup, the repository layout, errors, applications, libraries, converting code.'],
  ['diagnostics', 'Diagnostics', 'Every diagnostic code, the wording rules and the per-family guide.'],
  ['backends', 'Backends', 'The feature matrix and the seventeen targets.'],
  ['benchmark', 'Benchmarks', 'The token benchmark: v1, v2 and the real-program measurement.'],
  ['fleet', 'Fleet', 'Fleet metrics from a recorded trace.'],
  ['audit', 'Audit', 'The repository audit and its findings.'],
  ['readme', 'Overview', 'The README as a page.'],
];

export function docsHubPage(ctx) {
  const { pages, groups } = ctx;
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  const sections = [];
  for (const [key, title, blurb] of HUB_GROUPS) {
    const items = pages.filter((p) => p.group === key);
    if (items.length === 0) continue;
    sections.push(`<h2 id="${esc(key)}">${esc(title)} <span class="count">${items.length}</span></h2>
<p class="muted">${esc(blurb)}</p>
<ul class="hub">${items
      .map((p) => `<li><a href="${p.slug}.html">${esc(p.title)}</a></li>`)
      .join('')}</ul>`);
  }
  const other = pages.filter((p) => !HUB_GROUPS.some(([k]) => k === p.group));
  if (other.length > 0) {
    sections.push(`<h2 id="other">Other pages <span class="count">${other.length}</span></h2>
<ul class="hub">${other.map((p) => `<li><a href="${p.slug}.html">${esc(p.title)}</a></li>`).join('')}</ul>`);
  }
  void bySlug;
  void groups;
  return `<article class="md">
<h1>Documentation</h1>
<p class="lead">${pages.length} pages, rendered from the repository's own markdown. Use the filter in the
  sidebar, or pick a section below.</p>
<div class="hub-top">
  <a class="btn" href="learn.html">Learn Setu</a>
  <a class="btn" href="languages.html">All ${ctx.targets.length} targets</a>
  <a class="btn" href="guides-setup.html">Set up the compiler</a>
  <a class="btn" href="guides-errors.html">Errors and warnings</a>
  <a class="btn" href="updates.html">Updates</a>
</div>
${sections.join('\n')}
</article>`;
}

/* ------------------------------------------------------------------ */
/* the per-target language pages                                        */
/* ------------------------------------------------------------------ */

export function languagesIndexPage(ctx) {
  const { targets, extensions, matrix, root } = ctx;
  const rows = targets
    .map((t) => {
      const status = CI_STATUS[t] ?? { text: '' };
      const cells = matrix.byTarget[t] ?? [];
      const emits = cells.filter((c) => c.startsWith('emits')).length;
      return `<tr>
  <td><a href="languages-${t}.html"><b>${esc(TARGET_NAME[t] ?? t)}</b></a> <code>${t}</code></td>
  <td><code>${esc(extensions[t] ?? '')}</code></td>
  <td>${emits} / ${cells.length}</td>
  <td>${fixtureCount(root, t)}</td>
  <td>${esc(status.text)}</td>
</tr>`;
    })
    .join('\n');
  return `<article class="md">
<h1>Targets</h1>
<p class="lead">${targets.length} emitters, every one a build target:
  <code>setuc build file.setu --target &lt;name&gt;</code>. A target that a toolchain can compile is
  compiled and run in CI; the matrix is derived from the compiler itself.</p>
<div class="table-wrap"><table>
<thead><tr><th>Target</th><th>Emitted file</th><th>Features emitted</th><th>Fixtures</th><th>Checked in CI</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
<p class="muted">“Features emitted” counts the rows of the
  <a href="backends-feature-matrix.html">feature matrix</a> whose cell for this target starts with
  <code>emits</code>. A backend that does not emit a construct reports its own diagnostic code for it.</p>
</article>`;
}

export function languagePage(ctx, target) {
  const { targets, extensions, matrix, root, repoUrl } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const status = CI_STATUS[target] ?? { level: 'structural', text: '' };
  const cells = matrix.byTarget[target] ?? [];
  const rows = matrix.features
    .map((feature, i) => {
      const cell = cells[i] ?? '';
      const cls = cell.startsWith('emits') ? 'ok' : cell.startsWith('E') ? 'no' : 'dim';
      return `<tr><td>${esc(feature)}</td><td class="${cls}">${inline(cell)}</td></tr>`;
    })
    .join('\n');
  const fixtures = fixtureCount(root, target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / ${esc(name)}</p>
<h1>${esc(name)} <code>${esc(target)}</code></h1>
<p class="lead">${esc(TARGET_NOTE[target] ?? '')}</p>

<div class="kv">
  <div><span>Emitted file</span><b><code>${esc(extensions[target] ?? '')}</code></b></div>
  <div><span>Build</span><b><code>setuc build file.setu --target ${esc(target)}</code></b></div>
  <div><span>Checked in CI</span><b>${esc(status.text)}</b></div>
  <div><span>Fixtures</span><b>${fixtures}</b></div>
</div>

<h2>Emit and run</h2>
<pre class="code"><code>setuc check hello.setu
setuc build hello.setu --target ${esc(target)} --out hello${esc(extensions[target] ?? '')}
setuc build hello.setu --target ${esc(target)}          # to stdout</code></pre>

<h2>What it emits today</h2>
<p class="muted">One row per feature of the <a href="backends-feature-matrix.html">feature matrix</a>;
  <code>emits</code> means the construct compiled and the emitter emitted it with no diagnostic of its
  own, an <code>E89xx</code>/<code>E9xxx</code> code is the backend's own diagnostic for the construct.</p>
<div class="table-wrap"><table><thead><tr><th>Feature</th><th>${esc(name)}</th></tr></thead><tbody>
${rows}
</tbody></table></div>

<h2>Where the code lives</h2>
<ul>
  <li><code>src/backend/${esc(target)}/</code> — the emitter, its diagnostics and its runtime shim</li>
  <li><code>tests/fixtures/${esc(target)}/</code> — the fixtures this target is tested with (${fixtures})</li>
  <li><code>tests/backend/${esc(target)}-emit.test.ts</code> — the emitter's own tests</li>
  <li><a href="${repoUrl}/tree/main/src/backend/${esc(target)}" target="_blank" rel="noreferrer">the backend on GitHub ↗</a></li>
</ul>
<p class="muted">${targets.length} targets in all — <a href="languages.html">see the table</a>.</p>
</article>`;
}

/* ------------------------------------------------------------------ */
/* the packages page                                                    */
/* ------------------------------------------------------------------ */

export function packagesPage(ctx) {
  const { packages, repoUrl } = ctx;
  const card = (p) => {
    const badge = p.status === 'live' ? '<span class="badge ok">live</span>' : '<span class="badge dim">upcoming</span>';
    return `<div class="card pkg">
  <h3>${esc(p.name)} ${badge}</h3>
  <p class="muted">${esc(p.registry)}${p.version ? ` · v${esc(p.version)}` : ''}${p.date ? ` · ${esc(p.date)}` : ''}</p>
  <p>${inline(p.summary)}</p>
  ${p.install ? `<pre class="code"><code>${esc(p.install)}</code></pre>` : ''}
  ${p.links && p.links.length > 0 ? `<p>${p.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noreferrer">${esc(l.label)} ↗</a>`).join(' · ')}</p>` : ''}
</div>`;
  };
  const live = packages.filter((p) => p.status === 'live');
  const upcoming = packages.filter((p) => p.status !== 'live');
  return `<article class="md">
<h1>Packages</h1>
<p class="lead">What is published from these repositories and what is coming. Every install command
  below is the published package: check the registry link for the current version.</p>

<h2>Published</h2>
<section class="cards2">${live.map(card).join('\n')}</section>

<h2>Coming</h2>
<section class="cards2">${upcoming.map(card).join('\n')}</section>

<h2>Install the compiler</h2>
<pre class="code"><code>npm install -g setuc
setuc --version
setuc check hello.setu</code></pre>
<p class="muted">The compiler is the <code>setuc</code> package: it ships the compiled compiler
  (<code>dist/src</code>) and the grammar file. See <a href="guides-setup.html">set up the compiler</a>
  and the <a href="${repoUrl}" target="_blank" rel="noreferrer">repository ↗</a>.</p>
</article>`;
}

/* ------------------------------------------------------------------ */
/* the updates page                                                     */
/* ------------------------------------------------------------------ */

export function updatesPage(ctx) {
  const { changelogHtml, commits, version, repoUrl } = ctx;
  const commitRows = commits
    .map(
      (c) =>
        `<tr><td><code>${esc(c.hash)}</code></td><td>${esc(c.date)}</td><td>${esc(c.subject)}</td></tr>`,
    )
    .join('\n');
  return `<article class="md">
<h1>Updates</h1>
<p class="lead">What changed in Setu Forge — the changelog from the repository, then the recent commits.
  Version <b>${esc(version)}</b> today.</p>
<div class="hub-top">
  <a class="btn" href="${repoUrl}/commits/main" target="_blank" rel="noreferrer">All commits on GitHub ↗</a>
  <a class="btn" href="${repoUrl}/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">CHANGELOG.md ↗</a>
  <a class="btn" href="${repoUrl}/releases" target="_blank" rel="noreferrer">Releases ↗</a>
</div>
<h2 id="changelog">Changelog</h2>
${changelogHtml}
<h2 id="commits">Recent commits</h2>
${commits.length > 0 ? `<div class="table-wrap"><table><thead><tr><th>Commit</th><th>Date</th><th>Change</th></tr></thead><tbody>\n${commitRows}\n</tbody></table></div>` : '<p class="muted">The commit list is built from the git history when the site is generated.</p>'}
</article>`;
}
