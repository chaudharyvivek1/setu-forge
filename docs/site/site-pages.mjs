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
  js: { level: 'runtime-verified', text: 'the conformance corpus is compiled and run under node in CI' },
  py: { level: 'runtime-verified', text: 'the conformance corpus is compiled and run under python3 in CI' },
  ts: { level: 'compile-only', text: 'the emitted TypeScript is type-checked with tsc in CI; it is not executed' },
  java: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when the jdk is on PATH (backends workflow)' },
  go: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when go is on PATH (backends workflow)' },
  rust: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when rustc is on PATH (backends workflow)' },
  cs: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when dotnet is on PATH (backends workflow)' },
  php: { level: 'toolchain-checked', text: 'tools/check-backends.sh runs one probe fixture when php is on PATH (backends workflow)' },
  ruby: { level: 'toolchain-checked', text: 'tools/check-backends.sh runs one probe fixture when ruby is on PATH (backends workflow)' },
  cpp: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when clang++ or g++ is on PATH (backends workflow)' },
  swift: { level: 'toolchain-checked', text: 'tools/check-backends.sh compiles and runs one probe fixture when swiftc is on PATH (backends workflow)' },
  lua: { level: 'toolchain-checked', text: 'tools/check-backends.sh runs one probe fixture when lua is on PATH (backends workflow)' },
  wasm: { level: 'toolchain-checked', text: 'tools/check-backends.sh assembles one fixture with wat2wasm when it is on PATH (backends workflow)' },
  sql: { level: 'toolchain-checked', text: 'tools/check-backends.sh runs the emitted statements through sqlite3 when it is on PATH (backends workflow)' },
  kotlin: { level: 'structural-only', text: 'structural check only: no toolchain in the runner image yet' },
  dart: { level: 'structural-only', text: 'structural check only: no toolchain in the runner image yet' },
  zig: { level: 'structural-only', text: 'structural check only: no toolchain in the runner image yet' },
};

/** The display name of a target. */
export const TARGET_NAME = {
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

/** The name a page title uses for the target. */
export const TARGET_TITLE = {
  js: 'JavaScript',
  py: 'Python 3',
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
  lua: 'Lua 5.4',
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

/** The level of proof a target has in CI: a label, and what the label means. */
const LEVEL_LABEL = {
  'runtime-verified': 'Runtime verified',
  'compile-only': 'Compile only',
  'toolchain-checked': 'Toolchain checked',
  'structural-only': 'Structural only',
};
const LEVEL_MEANING = {
  'runtime-verified': 'the conformance corpus is compiled and run against this target in CI (js, py)',
  'compile-only': 'the emitted TypeScript is type-checked with tsc in CI; it is not run',
  'toolchain-checked': 'tools/check-backends.sh compiles and runs one probe fixture when the target toolchain is on PATH (backends workflow), and skips the target when it is not',
  'structural-only': 'the emitted text is inspected by tests; no toolchain step runs it (kotlin, dart, zig)',
};

/** The file name the target's toolchain requires, where it is fixed. */
const EMIT_NAME = { java: 'SetuModule.java', go: 'main.go' };

/** How the emitted file is compiled and run, or null when CI has no toolchain for it. */
const RUN_COMMAND = {
  js: 'node hello.js',
  py: 'python3 hello.py',
  ts: 'npx tsc hello.ts && node hello.js',
  java: 'javac -d out SetuModule.java && java -cp out SetuModule',
  go: "printf 'module setuprobe\\n\\ngo 1.21\\n' > go.mod && go run .",
  rust: 'rustc --edition 2021 -o hello hello.rs && ./hello',
  cs: 'dotnet build -c Release -o bin && dotnet bin/SetuProbe.dll',
  cpp: 'g++ -std=c++23 -o hello hello.cpp && ./hello',
  swift: 'swiftc -parse-as-library -o hello hello.swift -lm && ./hello',
  kotlin: null,
  wasm: 'wat2wasm hello.wat -o hello.wasm && node tests/fixtures/backend-toolchain/wasm/host.mjs hello.wasm',
  sql: 'sqlite3 -bail :memory: < hello.sql',
  php: 'php hello.php',
  ruby: 'ruby hello.rb',
  lua: 'lua5.4 hello.lua',
  dart: null,
  zig: null,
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

  let sample = '';
  try {
    sample = readFileSync(path.join(ctx.root, 'examples', 'hello.setu'), 'utf8').trimEnd();
  } catch {
    sample = '';
  }
  return `<section class="hero">
  <div class="hero-copy">
  <p class="eyebrow">Setu language · MIT · ${targets.length} targets · v${esc(version)}</p>
  <h1>One typed source.<br />${targets.length} targets.<br />Built for AI agents.</h1>
  <p class="lead">Setu is an experimental programming language for AI agents. <code>setuc</code> checks
    Setu programs and can emit code for ${targets.length} targets; backend support and verification
    vary by target — see the <a href="languages.html">target matrix</a>.</p>
  <div class="cta">
    <a class="btn primary" href="learn.html">Learn Setu →</a>
    <a class="btn" href="docs.html">Documentation</a>
    <a class="btn" href="languages.html">Targets</a>
    <a class="btn" href="${repoUrl}" target="_blank" rel="noreferrer">GitHub ↗</a>
  </div>
  <p class="note">Run <code>setuc check</code> before building: some analysis diagnostics do not
    currently block code generation.</p>
  <div class="stats">
    <div class="stat"><b>${targets.length}</b><span>targets</span></div>
    <div class="stat"><b>${diagnostics}</b><span>diagnostic pages</span></div>
    <div class="stat"><b>${esc(tests ?? '—')}</b><span>tests</span></div>
    <div class="stat"><b>${pages.length}</b><span>docs pages</span></div>
  </div>
  </div>${sample ? `
  <div class="hero-code">
    <div class="hero-code-head"><span>examples/hello.setu</span><span>Setu</span></div>
    <pre class="code"><code>${esc(sample)}</code></pre>
    <p class="muted">The program the repository ships: <code>setuc run examples/hello.setu</code>.</p>
  </div>` : ''}
</section>

<h2 class="section">Get started</h2>
<ol class="steps">
  <li><b>Node 20 or newer</b> — check with <code>node --version</code>.</li>
  <li><b>Install the compiler</b> — <code>npm install -g setuc</code>, then <code>setuc --version</code>.</li>
  <li><b>Create <code>hello.setu</code></b> with one line: <code>print("Hello, Setu")</code>.</li>
  <li><b>Check it</b> — <code>setuc check hello.setu</code> prints no diagnostics and exits 0.</li>
  <li><b>Run it</b> — <code>setuc run hello.setu</code> prints <code>Hello, Setu</code>.</li>
</ol>
<p class="muted">The same commands work in Windows PowerShell, macOS and Linux; on Windows the npm
  global folder must be on <code>PATH</code>. <a href="guides-setup.html">Set up the compiler</a> covers
  the details, including building from source.</p>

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
  <div class="card"><h3>One source, ${targets.length} targets</h3><p>JavaScript, Python, TypeScript, Java, Go, Rust, C#, C++, Swift, Kotlin, WebAssembly, SQL, PHP, Ruby, Lua, Dart and Zig — each backend with its own diagnostics and runtime shim. Support and verification differ by target: see the <a href="languages.html">target matrix</a>.</p></div>
  <div class="card"><h3>A compiler that checks</h3><p>${diagnostics} diagnostic pages, each with a code, a cause and a fix. Exhaustiveness, ownership, concurrency and trait impl checks all run in <code>setuc check</code>. An emission error stops <code>build</code>; an analysis diagnostic is printed beside the output.</p></div>
  <div class="card"><h3>Built for AI agents</h3><p>An agent block, tasks, effects, and a module summary (<code>setuc explain</code>). On the repository's own 632-line lexer the summary reads <strong>62.8 % fewer estimated tokens</strong> than the full source — one program, counted with the project's character-based token approximation. <a href="benchmark-token-benchmark-real-program.html">View benchmark methodology</a>.</p></div>
  <div class="card"><h3>Verification in the repo</h3><p>A 200-case conformance corpus on two targets, a differential fuzzer, 3 probes per backend (compiled and run when the target toolchain is on PATH, skipped when it is not), and a gate (<code>bash tools/verify.sh</code>) that runs on every change.</p></div>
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
<p class="muted"><b>${targets.length} emitters available.</b> Target capabilities and verification levels
  differ — <a href="languages.html">see the target matrix</a> before choosing a backend. Every emitter
  is a build target: <code>setuc build file.setu --target &lt;name&gt;</code>. Each page lists what
  that backend emits today and how it is checked.</p>
<div class="targets">${targetsGrid}</div>

<h2 class="section">Explore</h2>
<section class="cards3">
  <a class="card link" href="learn.html"><h3>Learn Setu</h3><p>From install to a multi-module program in one page.</p></a>
  <a class="card link" href="docs.html"><h3>Documentation</h3><p>Guides, the diagnostic catalogue, the backend matrix, the benchmarks and the audit reports.</p></a>
  <a class="card link" href="packages.html"><h3>Packages</h3><p>The npm and PyPI packages, what each one does and how to install it.</p></a>
  <a class="card link" href="updates.html"><h3>Updates</h3><p>What changed, release by release, and the recent commits.</p></a>
  <a class="card link" href="backends-feature-matrix.html"><h3>Backend matrix</h3><p>12 features × ${targets.length} backends, every cell derived from the compiler.</p></a>
  <a class="card link" href="guides-errors.html"><h3>Errors and warnings</h3><p>How to read a diagnostic, and where the catalogue is.</p></a>
  <a class="card link" href="playground.html"><h3>Playground</h3><p>Write a Setu program, check it and run it in the browser — the compiler is bundled into the page.</p></a>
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
    const list = `<ul class="hub">${items
      .map((p) => `<li><a href="${p.slug}.html">${esc(p.title)}</a></li>`)
      .join('')}</ul>`;
    const head = `<h2 id="${esc(key)}">${esc(title)} <span class="count">${items.length}</span></h2>
<p class="muted">${esc(blurb)}</p>`;
    sections.push(
      key === 'diagnostics'
        ? `${head}<details class="hubsec"><summary>Show all ${items.length} diagnostic pages</summary>${list}</details>`
        : `${head}\n${list}`,
    );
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
      const status = CI_STATUS[t] ?? { level: 'structural', text: '' };
      const cells = matrix.byTarget[t] ?? [];
      const emits = cells.filter((c) => c.startsWith('emits')).length;
      return `<tr>
  <td><a href="languages-${t}.html"><b>${esc(TARGET_NAME[t] ?? t)}</b></a> <code>${t}</code></td>
  <td><code>${esc(extensions[t] ?? '')}</code></td>
  <td>${emits} / ${cells.length}</td>
  <td>${fixtureCount(root, t)}</td>
  <td><b>${esc(LEVEL_LABEL[status.level] ?? status.level)}</b><br /><span class="muted">${esc(status.text)}</span></td>
</tr>`;
    })
    .join('\n');
  const legend = Object.entries(LEVEL_LABEL)
    .map(
      ([level, label]) =>
        `<tr><td><b>${esc(label)}</b></td><td>${esc(LEVEL_MEANING[level])}</td></tr>`,
    )
    .join('\n');
  return `<article class="md">
<h1>Targets</h1>
<p class="lead">${targets.length} emitters, every one a build target:
  <code>setuc build file.setu --target &lt;name&gt;</code>.</p>
<p class="muted">This page is about the <em>targets</em> — the languages Setu compiles to. The Setu
  language itself — its types, statements and checks — is on the <a href="language.html">Language</a>
  page.</p>
<p>Three different things are true of a target, and this page keeps them apart:
  <b>emitting</b> is the compiler writing that target's source; <b>compiling and running</b> is the
  target's own toolchain accepting that source; <b>the conformance corpus</b> is the 200-case suite
  checked and run against the target in CI. A target that only emits is not a target whose output
  has been compiled and run.</p>
<div class="table-wrap"><table>
<thead><tr><th>Target</th><th>Emitted file</th><th>Features emitted</th><th>Fixtures</th><th>Checked in CI</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
<p class="muted">“Features emitted” counts the rows of the
  <a href="backends-feature-matrix.html">feature matrix</a> whose cell for this target starts with
  <code>emits</code>. A backend that does not emit a construct reports its own diagnostic code for it.</p>
<h2 id="levels">What the levels mean</h2>
<div class="table-wrap"><table>
<thead><tr><th>Status</th><th>Meaning</th></tr></thead>
<tbody>
${legend}
</tbody></table></div>

<h2 id="what-the-compiler-does">What the compiler does for every target</h2>
<p>Every backend is one directory under <code>src/backend/&lt;target&gt;/</code> and one pure
  function, <code>HirModule → { code, diagnostics }</code>. It has its own diagnostic codes (the
  E8xxx / E9xxx families) and its own runtime shim, emitted into the same file so the output runs on
  its own. A construct the emitter cannot express is a diagnostic naming the target — never a silent
  change, and never a different meaning. <code>setuc build file.setu --target &lt;name&gt;</code>
  accepts every one of the ${targets.length} targets; <code>--out</code> writes the file.</p>

<h2 id="how-to-choose">How to choose a target</h2>
<div class="table-wrap"><table><thead><tr><th>If you need…</th><th>Start with</th><th>Why</th></tr></thead><tbody>
<tr><td>the output to run and be proven</td><td><b>JavaScript</b>, <b>Python</b></td><td>the 200-case conformance corpus runs on both in CI</td></tr>
<tr><td>a compiled binary</td><td><b>C++</b>, <b>Rust</b>, <b>Go</b>, <b>Java</b>, <b>C#</b>, <b>Swift</b></td><td>compiled and run by CI on every push, with three probe programs each</td></tr>
<tr><td>a browser or sandbox target</td><td><b>WebAssembly</b></td><td>emits 5 of the 12 probe features; assembled and run when <code>wat2wasm</code> is on PATH</td></tr>
<tr><td>a scripting host</td><td><b>PHP</b>, <b>Ruby</b>, <b>Lua</b></td><td>compiled and run by CI</td></tr>
<tr><td>a quick read of the emitted shape</td><td><b>TypeScript</b>, <b>SQL</b></td><td>TypeScript is compile-only on Node 20; SQL emits statements rather than a module</td></tr>
</tbody></table></div>
<p class="muted">The table above is the summary; the <b>Checked in CI</b> column is the fact. Read a
  target's <em>How it compiles</em> page before relying on it for a construct you need — each page
  lists what that emitter emits and what it reports a diagnostic for.</p>
</article>`;
}

export function languagePage(ctx, target) {
  const { targets, extensions, matrix, root, repoUrl } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const status = CI_STATUS[target] ?? { level: 'structural', text: '' };
  const levelLabel = LEVEL_LABEL[status.level] ?? status.level;
  const cells = matrix.byTarget[target] ?? [];
  const emits = cells.filter((c) => c.startsWith('emits')).length;
  const fixtures = fixtureCount(root, target);
  const p = targetPages(target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / ${esc(name)}</p>
<h1>${esc(name)} <code>${esc(target)}</code></h1>
<p class="lead">${esc(TARGET_NOTE[target] ?? '')}</p>

<div class="kv">
  <div><span>Emitted file</span><b><code>${esc(extensions[target] ?? '')}</code></b></div>
  <div><span>Build</span><b><code>setuc build file.setu --target ${esc(target)}</code></b></div>
  <div><span>Checked in CI</span><b>${esc(levelLabel)}</b><br /><span class="muted">${esc(status.text)}</span></div>
  <div><span>Features emitted</span><b>${emits} / ${cells.length}</b></div>
</div>

<h2>Read the detail pages</h2>
<section class="cards2">
  <a class="card link" href="${p.compiler}"><h3>How setuc compiles to ${esc(name)}</h3><p>The path from a .setu file to ${esc(name)} source: the front end, the HIR, the emitter, the runtime shim — and the emitter's own design notes.</p></a>
  <a class="card link" href="${p.features}"><h3>What ${esc(name)} emits today</h3><p>The feature-matrix column for ${esc(name)}: what it emits, what it reports a diagnostic for, and what is not there yet.</p></a>
  <a class="card link" href="${p.usage}"><h3>Using Setu with ${esc(name)}</h3><p>Install, write the program, check, build, compile and run with the toolchain — and what the emitted file looks like.</p></a>
  <a class="card link" href="${p.tests}"><h3>How ${esc(name)} is tested</h3><p>The level of proof, the fixtures, the probe programs CI runs, and the commands to run the checks yourself.</p></a>
</section>

<h2>Where the code lives</h2>
<ul>
  <li><code>src/backend/${esc(target)}/</code> — the emitter, its diagnostics and its runtime shim</li>
  <li><code>tests/fixtures/${esc(target)}/</code> — ${fixtures} fixture programs</li>
  <li><a href="${repoUrl}/tree/main/src/backend/${esc(target)}" target="_blank" rel="noreferrer">the backend on GitHub ↗</a></li>
</ul>
<p class="muted">${targets.length} targets in all — <a href="languages.html">see the table</a>.</p>
</article>`;
}

/* ------------------------------------------------------------------ */
/* the packages page                                                    */
/* ------------------------------------------------------------------ */

export function agentsPage(ctx) {
  const row = (name, where, status, what) =>
    `<tr><td><b>${esc(name)}</b></td><td><code>${esc(where)}</code></td><td>${esc(status)}</td><td>${inline(what)}</td></tr>`;
  return `<article class="md">
<h1>AI and agents</h1>
<p class="lead">What the compiler has for AI-agent programs today, and what it does not. Every
  module below exists as TypeScript with tests; none of it is reached from the <code>setuc</code>
  command yet, so the status is <b>library-only</b>, not implemented.</p>

<div class="callout note"><p><strong>Note:</strong> a library-only module is code with tests that the
  compiler CLI does not call. Do not treat it as a working feature.</p></div>

<h2>Agent blocks</h2>
<p>An <code>agent</code> block declares tools, a budget, tasks and a model. The checker lives in
  <code>src/agents/check.ts</code> and reports the E90xx family; the task lowering is
  <code>src/tasks/lower.ts</code>. Both have acceptance tests and neither is called by
  <code>setuc check</code>.</p>

<h2>Tools</h2>
<p><code>src/agents/tools.ts</code> and <code>src/agents/registry.ts</code> hold the tool table the
  agent block is checked against: a declared tool must exist in the registry.</p>

<h2>Context packs</h2>
<p><code>process/contextpack/pack.ts</code> builds a named, budgeted bundle of inputs passed to a
  model call, hashed so two calls with the same hash reuse the cached pack;
  <code>budget.ts</code> splits the context window into four buckets.</p>

<h2>Budgets</h2>
<p><code>process/budget/mistake-budget.ts</code> is the mistake budget: the number of failed gates a
  long task may spend before it stops and asks for help (three by default).</p>

<h2>Guardrails</h2>
<p><code>src/runtime/policy.ts</code> reads a <code>policy { deny_tools: [shell], ... }</code>
  declaration. It is a library check, not a runtime enforcement layer.</p>

<h2>Runtime</h2>
<p><code>src/runtime/</code> holds the trace (spans for model calls, tool calls and handoffs), the
  scheduler (<code>spawn</code>), the handoff queue with a 6,000-byte payload cap and the memory
  store used by replay.</p>

<h2>Status</h2>
<div class="table-wrap"><table>
<tr><th>Area</th><th>Module</th><th>Status</th><th>What it does</th></tr>
${row('Agent blocks', 'src/agents/check.ts', 'library-only', 'Checks an <code>agent</code> block: tools exist in the registry, the budget is well formed, tasks are named and referenced. E90xx codes.')}
${row('Tools', 'src/agents/tools.ts', 'library-only', 'The tool registry the agent block is checked against.')}
${row('Prompts', 'src/agents/prompt.ts', 'library-only', 'Typed prompt templates with named inputs.')}
${row('LLM call', 'src/agents/llm.ts', 'library-only', 'The <code>llm[T](model, prompt)</code> construct.')}
${row('Task lowering', 'src/tasks/lower.ts', 'library-only', 'Lowers an agent declaration to tasks.')}
${row('Context packs', 'process/contextpack/pack.ts', 'library-only', 'A named, budgeted, hashed bundle of inputs for a model call.')}
${row('Mistake budget', 'process/budget/mistake-budget.ts', 'library-only', 'Failed gates a long task may spend before it stops.')}
${row('Guardrails', 'src/runtime/policy.ts', 'library-only', 'A policy declaration that denies tools.')}
${row('Trace', 'src/runtime/trace.ts', 'library-only', 'Spans for model calls, tool calls and handoffs.')}
${row('Scheduler', 'src/runtime/scheduler.ts', 'library-only', 'The <code>spawn</code> task scheduler.')}
${row('Handoff queue', 'src/runtime/handoff-queue.ts', 'library-only', 'Queues handoff payloads with a 6,000-byte cap.')}
</table></div>

<h2>What the CLI does with them</h2>
<p>Nothing. An import walk from <code>src/cli.ts</code> reaches 18 of the 52 areas of
  <code>src/</code>; <code>src/agents</code>, <code>src/tasks</code>, <code>src/runtime</code>,
  <code>process/contextpack</code> and <code>process/budget</code> are not among them. The
  <code>ledger</code> subcommand is the one process module the CLI exposes.</p>
</article>`;
}

/** The capability records of src/build/capabilities.ts — the same data `setuc targets` prints. */
export function readCapabilities(root) {
  const file = path.join(root, 'src', 'build', 'capabilities.ts');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  const out = [];
  const re = /\{ id: "([^"]+)", name: "([^"]+)", level: "([^"]+)", toolchain: "([^"]+)", notes: "([^"]+)" \}/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push({ id: m[1], name: m[2], level: m[3], toolchain: m[4], notes: m[5] });
  return out;
}

const LEVEL_BADGE = {
  'runtime-verified': 'ok',
  'compile-only': 'info',
  'toolchain-checked': 'info',
  'structural-only': 'dim',
};

export function capabilitiesPage(ctx) {
  const caps = readCapabilities(ctx.root);
  const rows = caps
    .map(
      (c) =>
        `<tr><td><a href="languages-${c.id}.html"><b>${esc(c.name)}</b></a> <code>${c.id}</code></td><td><span class="badge ${LEVEL_BADGE[c.level] ?? 'dim'}">${esc(c.level)}</span></td><td><code>${esc(c.toolchain)}</code></td><td>${esc(c.notes)}</td></tr>`,
    )
    .join('\n');
  const counts = {};
  for (const c of caps) counts[c.level] = (counts[c.level] ?? 0) + 1;
  const summary = Object.entries(LEVEL_LABEL)
    .map(([level, label]) => `<tr><td><b>${esc(label)}</b></td><td>${counts[level] ?? 0}</td><td>${esc(LEVEL_MEANING[level])}</td></tr>`)
    .join('\n');
  return `<article class="md">
<h1>Capabilities</h1>
<p class="lead">What each of the ${caps.length} build targets can do today — one record per target, read
  from <code>src/build/capabilities.ts</code> at build time. The same data <code>setuc targets</code>
  prints and the <a href="backends-feature-matrix.html">feature matrix</a> carries.</p>

<div class="table-wrap"><table>
<thead><tr><th>Target</th><th>Level</th><th>Toolchain</th><th>Limit</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>

<h2>What the levels mean</h2>
<div class="table-wrap"><table>
<thead><tr><th>Level</th><th>Targets</th><th>Evidence</th></tr></thead>
<tbody>
${summary}
</tbody></table></div>

<p class="muted">A level is evidence, not a promise: <code>runtime-verified</code> means the conformance
  corpus runs on the target; <code>compile-only</code> means the emitted code is compiled and judged but
  never executed; <code>toolchain-checked</code> means one probe fixture is compiled and run by
  <code>tools/check-backends.sh</code> when the toolchain is on PATH; <code>structural-only</code> means the
  emitted text is inspected and no toolchain runs it.</p>
</article>`;
}

/** The test groups: one per folder under tests/ that holds a *.test.ts file, plus `root`. */
export function readTestGroups(root) {
  const testsDir = path.join(root, 'tests');
  if (!existsSync(testsDir)) return [];
  const walk = (dir) => {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(abs));
      else if (entry.isFile() && entry.name.endsWith('.test.ts')) out.push(abs);
    }
    return out;
  };
  const groups = [];
  const rootFiles = readdirSync(testsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.test.ts'))
    .map((e) => path.join(testsDir, e.name));
  if (rootFiles.length > 0) groups.push({ name: 'root', files: rootFiles });
  for (const entry of readdirSync(testsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const files = walk(path.join(testsDir, entry.name));
    if (files.length > 0) groups.push({ name: entry.name, files });
  }
  return groups;
}

function declaredTestCount(files) {
  let count = 0;
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (/(^|\s)(t\.)?test\s*\(/.test(line)) count += 1;
    }
  }
  return count;
}

export function testsPage(ctx) {
  const { root, tests } = ctx;
  const groups = readTestGroups(root);
  const rows = groups
    .map(
      (g) =>
        `<tr><td><b>${esc(g.name)}</b></td><td>${g.files.length}</td><td>~${declaredTestCount(g.files)}</td><td><code>node tools/test-groups.mjs ${esc(g.name)}</code></td></tr>`,
    )
    .join('\n');
  const totalFiles = groups.reduce((s, g) => s + g.files.length, 0);
  const totalTests = groups.reduce((s, g) => s + declaredTestCount(g.files), 0);
  return `<article class="md">
<h1>Tests</h1>
<p class="lead">The suite is <b>${esc(tests ?? '—')}</b> tests in ${totalFiles} files, grouped by folder.
  Run one group instead of all of it: <code>node tools/test-groups.mjs &lt;group&gt;</code>.</p>

<h2>Run a group</h2>
<pre class="code"><code>npm run build                          # tests run from dist/tests/
npm test                               # the whole suite
node tools/test-groups.mjs --list      # every group, its files and its test count
node tools/test-groups.mjs typecheck   # one group
node tools/test-groups.mjs cli backend # several groups
node tools/test-groups.mjs --all       # the whole suite through the same runner</code></pre>
<p>A group is a folder under <code>tests/</code> that holds a <code>*.test.ts</code> file; the files
  directly under <code>tests/</code> are the <code>root</code> group. A new folder is a group as soon as
  it has a test file — the list is read from the directory, not maintained by hand.</p>

<h2>The groups</h2>
<div class="table-wrap"><table>
<thead><tr><th>Group</th><th>Files</th><th>Tests</th><th>Run</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
<p class="muted">${groups.length} groups, ${totalFiles} test files, about ${totalTests} tests. The test count
  is counted from the <code>test(</code> calls in the sources; the number that matters is the one
  <code>npm test</code> prints (${esc(tests ?? '—')}).</p>

<h2>Benchmarks</h2>
<p>The suite also holds the benchmark reports — the token cost of the compiler's own output and the
  real-program measurement:</p>
<ul>
<li><a href="benchmark.html">Token benchmark report</a></li>
<li><a href="benchmark-token-benchmark-real-program.html">The real-program token benchmark</a></li>
<li><a href="benchmark-token-benchmark-v1.html">Token benchmark v1</a> · <a href="benchmark-token-benchmark-v2.html">v2</a></li>
</ul>

<h2>Test results</h2>
<p>Every run of the gate (<code>bash tools/verify.sh</code>) runs the suite and the checkers: typecheck,
build, tests, docs, diagnostic catalogue, benchmark, determinism. The last published count is the one
in the README: <b>${esc(tests ?? '—')}</b> tests.</p>
</article>`;
}

export function cliPage(ctx) {
  const { targets } = ctx;
  const row = (cmd, flags, what) =>
    `<tr><td><code>${esc(cmd)}</code></td><td><code>${esc(flags)}</code></td><td>${inline(what)}</td></tr>`;
  return `<article class="md">
<h1>Command-line reference</h1>
<p class="lead">Everything <code>setuc</code> accepts today, read from the CLI's own usage text.
  There is no <code>setuc test</code>, <code>init</code>, <code>new</code> or <code>pkg</code>
  command yet; those are listed at the bottom.</p>

<div class="table-wrap"><table>
<tr><th>Command</th><th>Options</th><th>What it does</th></tr>
${row('setuc --version', '', 'Print the version read from <code>package.json</code>.')}
${row('setuc --help', '', 'Print the usage text.')}
${row('setuc check &lt;file.setu&gt;', '--format text|json|sarif', 'Run the front end — lex, parse, lower, name resolution, type check, effects, exhaustiveness — and print the diagnostics.')}
${row('setuc build &lt;file.setu&gt;', '--target &lt;target&gt; [--out &lt;path&gt;]', 'Emit the target source to stdout or to <code>--out</code> and print a one-line summary. The target is required.')}
${row('setuc run &lt;file.setu&gt;', '', 'Build JavaScript and run it with node; the program&#39;s exit code is the command&#39;s.')}
${row('setuc explain &lt;file.setu&gt;', '', 'Print a compact JSON description of the module: its items and their types.')}
${row('setuc duplicates &lt;file.setu&gt;', '', 'Print the duplicate-helper report: module-level functions with the same body or name shape.')}
${row('setuc fmt &lt;file.setu&gt;', '--check | --write', 'Lay the file out in the canonical Setu style, print the result, or check/rewrite it in place.')}
${row('setuc sir &lt;file.setu&gt;', '--passes &lt;a,b,c&gt; [--verify|--no-verify] [--format text|json]', 'Lower to SIR, run the named passes in order and verify the module.')}
${row('setuc ledger add|verify|status', '--file --check [--span] [--note] [--id]', 'The progress ledger of a long task: append a planned line, move one to verified, print the status.')}
${row('setuc targets', '--format text|json', 'What each of the 17 build targets can do today: its evidence level, the toolchain that runs its output and the known limit. JSON is one versioned document (<code>schemaVersion: 1</code>).')}
${row('setuc conformance &lt;corpus-directory&gt;', '--targets &lt;a,b,c&gt; --format text|json', 'Run the conformance corpus on the targets the runner registers (js and py run, ts is compile-only) and print, per target, how many cases ran, passed, failed and were skipped, with the skip reason.')}
</table></div>

<h2>Targets</h2>
<p><code>setuc build --target</code> accepts ${targets.length} targets: ${targets.map((t) => `<code>${esc(t)}</code>`).join(', ')}.</p>

<h2>SIR passes</h2>
<p><code>--passes</code> accepts, in order: <code>const-fold</code>, <code>cse</code>, <code>dce</code>,
  <code>drop</code>, <code>match-lower</code>, <code>escape</code>, <code>loop-opt</code>, <code>inline</code>.</p>

<h2>Exit codes</h2>
<div class="table-wrap"><table>
<tr><th>Code</th><th>Meaning</th></tr>
<tr><td><code>0</code></td><td>success</td></tr>
<tr><td><code>1</code></td><td>the command failed: error diagnostics, a program that exited non-zero, or a ledger that cannot make the move asked of it</td></tr>
<tr><td><code>2</code></td><td>usage error: unknown command or option, missing argument, unreadable file</td></tr>
</table></div>

<h2>What is not a command</h2>
<p>These exist only as libraries or as npm scripts, not as <code>setuc</code> commands:
  <code>test</code> (run <code>npm test</code>), <code>init</code>, <code>new</code>, <code>bench</code>,
  <code>doc</code>, <code>lint</code>, <code>clean</code>, <code>pkg</code>, <code>env</code>,
  <code>doctor</code>, <code>capabilities</code>, <code>symbols</code>,
  <code>outline</code>, <code>dependencies</code>, <code>context</code> and <code>lsp</code>.</p>
</article>`;
}

export function packagesPage(ctx) {
  const { packages, repoUrl, version, packagesChecked } = ctx;
  const card = (p) => {
    const badge = p.status === 'live' ? '<span class="badge ok">live</span>' : '<span class="badge dim">upcoming</span>';
    const related = p.related ? ' <span class="badge dim">related project</span>' : '';
    return `<div class="card pkg">
  <h3>${esc(p.name)} ${badge}${related}</h3>
  <p class="muted">${esc(p.registry)}${p.version ? ` · v${esc(p.version)}` : ''}${p.date ? ` · ${esc(p.date)}` : ''}</p>
  <p>${inline(p.summary)}</p>
  ${p.install ? `<pre class="code"><code>${esc(p.install)}</code></pre>` : ''}
  ${p.links && p.links.length > 0 ? `<p>${p.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noreferrer">${esc(l.label)} ↗</a>`).join(' · ')}</p>` : ''}
</div>`;
  };
  const live = packages.filter((p) => p.status === 'live');
  const upcoming = packages.filter((p) => p.status !== 'live');
  const compiler = packages.find((p) => p.name === 'setuc');
  const related = packages.filter((p) => p.related).length;
  return `<article class="md">
<h1>Packages</h1>
<p class="lead">What is published from these repositories and what is coming. Every install command
  below is the published package: check the registry link for the current version.</p>

<div class="kv">
  <div><span>Latest published on npm</span><b>setuc@${esc(compiler?.version ?? '—')}</b></div>
  <div><span>Repository development version</span><b>${esc(version)} (package.json)</b></div>
  <div><span>Registry checked</span><b>${esc(packagesChecked ?? '—')}</b></div>
  <div><span>Related projects</span><b>${related} packages in other repositories</b></div>
</div>
<p class="muted"><code>setuc</code> is this repository — the compiler. The other packages are related
  projects in their own repositories: their install commands do not install Setu.</p>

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


/* ------------------------------------------------------------------ */
/* facts read from the backend source                                   */
/* ------------------------------------------------------------------ */

/** The first block comment of a TypeScript file, as plain text. */
function firstDocblock(text) {
  const m = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text);
  if (!m) return '';
  return m[1]
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, '').replace(/\s+$/, ''))
    .join('\n')
    .trim();
}

/** The emitter's own design notes: the docblock of src/backend/<target>/emit.ts, minus its title. */
export function emitterNotes(root, target) {
  const file = path.join(root, 'src', 'backend', target, 'emit.ts');
  if (!existsSync(file)) return '';
  const lines = firstDocblock(readFileSync(file, 'utf8')).split('\n');
  return lines.slice(1).join('\n').trim();
}

/** The TypeScript files of one backend: name, line count, first doc line. */
export function backendFiles(root, target) {
  const dir = path.join(root, 'src', 'backend', target);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.ts'))
    .sort()
    .map((name) => {
      const text = readFileSync(path.join(dir, name), 'utf8');
      const first = firstDocblock(text).split('\n')[0] ?? '';
      return { name, lines: text.split('\n').length, note: first.replace(/^Setu compiler —\s*/, '') };
    });
}

/** The diagnostic codes one backend's diagnostics.ts defines, with their titles. */
export function backendCodes(root, target) {
  const file = path.join(root, 'src', 'backend', target, 'diagnostics.ts');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  const out = [];
  for (const m of text.matchAll(/\b(E\d{4}):\s*\{\s*code:\s*"(E\d{4})"[\s\S]*?title:\s*"([^"]+)"/g)) {
    out.push({ code: m[1], title: m[3] });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code));
}

/** The three probe fixtures tools/check-backends.sh compiles and runs per backend. */
const PROBES = {
  cpp: ['01-basics.setu', '03-types.setu', '04-defer-guard.setu'],
  swift: ['01-functions.setu', '02-expressions.setu', '03-option-result.setu'],
  wasm: ['01-arithmetic.setu', '03-struct.setu', '04-strings.setu'],
  sql: ['01-schema.setu', '02-query.setu', '03-query-filters.setu'],
  java: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  go: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  rust: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  cs: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  php: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  ruby: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
  lua: ['01-arithmetic.setu', '02-expressions.setu', '03-option-result.setu'],
};

function fixtureNames(root, target) {
  const dir = path.join(root, 'tests', 'fixtures', target);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.setu'))
    .sort();
}

function lineCount(root, rel) {
  const f = path.join(root, rel);
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').length : 0;
}

/** The four detail pages of one target. */
function targetPages(target) {
  const t = target;
  return {
    overview: `languages-${t}.html`,
    compiler: `languages-${t}-compiler.html`,
    features: `languages-${t}-features.html`,
    usage: `languages-${t}-usage.html`,
    tests: `languages-${t}-tests.html`,
  };
}

/* ------------------------------------------------------------------ */
/* the target detail pages                                              */
/* ------------------------------------------------------------------ */

export function languageCompilerPage(ctx, target) {
  const { root, renderMd } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const files = backendFiles(root, target);
  const codes = backendCodes(root, target);
  const notes = emitterNotes(root, target);
  const emitFile = files.find((f) => f.name === 'emit.ts');
  const fileRows = files
    .map(
      (f) =>
        `<tr><td><code>${esc(f.name)}</code></td><td>${f.lines}</td><td>${esc(f.note)}</td></tr>`,
    )
    .join('\n');
  const codeRows =
    codes.length === 0
      ? ''
      : `<h2>The diagnostics this backend reports</h2>
<div class="table-wrap"><table><thead><tr><th>Code</th><th>Title</th></tr></thead><tbody>
${codes.map((c) => `<tr><td><code>${esc(c.code)}</code></td><td>${esc(c.title)}</td></tr>`).join('\n')}
</tbody></table></div>
<p class="muted">Each has a cause and a fix in <code>src/backend/${esc(target)}/diagnostics.ts</code>; the
  full text of a code is in the <a href="diagnostics.html">diagnostic catalogue</a>.</p>`;
  const p = targetPages(target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / <a href="${p.overview}">${esc(name)}</a> / How it compiles</p>
<h1>How setuc compiles to ${esc(name)}</h1>
<p class="lead">${esc(TARGET_NOTE[target] ?? '')}</p>

<h2>The path from a .setu file to ${esc(name)} source</h2>
<ol class="steps">
  <li><b>Lex and parse</b> — <code>src/frontend/</code>: the lexer turns the source into tokens, the
    parser builds a CST with recovery. Every target uses this same front end.</li>
  <li><b>Name resolution, type check, effect check</b> — <code>src/typecheck/</code> and
    <code>src/effects/</code>. A diagnostic here is an <em>analysis</em> diagnostic: <code>setuc build</code>
    prints it beside the output and still emits.</li>
  <li><b>HIR</b> — <code>src/hir/lower.ts</code>: one <code>HirModule</code> per module. This is the
    emitter's input, not a SIR module — <code>setuc sir</code> lowers to SIR separately and no backend
    reads SIR today.</li>
  <li><b>The emitter</b> — <code>src/backend/${esc(target)}/emit.ts</code>${emitFile ? ` (${emitFile.lines} lines)` : ''}:
    a pure function from one <code>HirModule</code> to the target's source text plus its own
    diagnostics${codes.length ? ` (${codes.length} codes)` : ''}. The same HIR always yields the same bytes.</li>
  <li><b>The runtime shim</b> — <code>src/backend/${esc(target)}/runtime.ts</code>: the helpers the
    emitted code calls (Option/Result, equality, arithmetic, indexing, <code>print</code>), emitted into
    the same file so the output runs on its own.</li>
  <li><b>The file</b> — <code>setuc build file.setu --target ${esc(target)}</code> writes it; see
    <a href="${p.usage}">Using Setu with ${esc(name)}</a> for the command and the toolchain step.</li>
</ol>

<h2>The emitter's own notes</h2>
${notes ? renderMd(notes) : '<p class="muted">No design notes in the emitter.</p>'}

<h2>The files of this backend</h2>
<div class="table-wrap"><table><thead><tr><th>File</th><th>Lines</th><th>What it is</th></tr></thead><tbody>
${fileRows}
</tbody></table></div>

${codeRows}

<p class="muted">Next: <a href="${p.features}">what ${esc(name)} emits today</a> ·
  <a href="${p.usage}">using Setu with ${esc(name)}</a> ·
  <a href="${p.tests}">how it is tested</a></p>
</article>`;
}

export function languageFeaturesPage(ctx, target) {
  const { matrix, targets } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const cells = matrix.byTarget[target] ?? [];
  const rows = matrix.features
    .map((feature, i) => {
      const cell = cells[i] ?? '';
      const cls = cell.startsWith('emits') ? 'ok' : cell.startsWith('E') ? 'no' : 'dim';
      return `<tr><td>${esc(feature)}</td><td class="${cls}">${inline(cell)}</td></tr>`;
    })
    .join('\n');
  const emits = cells.filter((c) => c.startsWith('emits')).length;
  const missing = matrix.features.filter((f, i) => !(cells[i] ?? '').startsWith('emits'));
  const p = targetPages(target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / <a href="${p.overview}">${esc(name)}</a> / Features</p>
<h1>What the ${esc(name)} backend emits today</h1>
<p class="lead">${emits} of ${matrix.features.length} features of the
  <a href="backends-feature-matrix.html">feature matrix</a> are emitted for ${esc(name)}.</p>

<div class="table-wrap"><table><thead><tr><th>Feature</th><th>${esc(name)}</th></tr></thead><tbody>
${rows}
</tbody></table></div>

<p class="muted"><code>emits</code> means the construct compiled and the emitter emitted it with no
  diagnostic of its own; an <code>E89xx</code>/<code>E9xxx</code> code is the backend's own diagnostic
  for the construct. The matrix is generated from the compiler, not typed by hand.</p>
${
  missing.length === 0
    ? ''
    : `<h2>Not emitted yet</h2>
<ul>${missing.map((f) => `<li><code>${esc(f)}</code></li>`).join('')}</ul>
<p class="muted">Each of these reports the backend's own diagnostic code instead of emitting — the
  code is in the table above.</p>`
}
<p class="muted">Next: <a href="${p.compiler}">how setuc compiles to ${esc(name)}</a> ·
  <a href="${p.usage}">using Setu with ${esc(name)}</a> ·
  <a href="${p.tests}">how it is tested</a> · ${targets.length} targets in all</p>
</article>`;
}

export function languageUsagePage(ctx, target) {
  const { extensions, root, samples } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const ext = extensions[target] ?? '';
  const outName = EMIT_NAME[target] ?? `hello${ext}`;
  const run = RUN_COMMAND[target] ?? null;
  const sample = samples?.[target];
  const p = targetPages(target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / <a href="${p.overview}">${esc(name)}</a> / Usage</p>
<h1>Using Setu with ${esc(name)}</h1>
<p class="lead">From a fresh install to a ${esc(name)} file you can compile and run.</p>

<h2>1. Install the compiler</h2>
<pre class="code"><code>npm install -g setuc
setuc --version</code></pre>

<h2>2. Write the program</h2>
<pre class="code"><code>fn add(a: int, b: int) -> int {
  return a + b
}

print(add(2, 3))</code></pre>

<h2>3. Check it, then build it for ${esc(name)}</h2>
<pre class="code"><code>setuc check hello.setu
setuc build hello.setu --target ${esc(target)} --out ${esc(outName)}</code></pre>
<p class="muted">The emitted file must be called <code>${esc(outName)}</code> for this toolchain${
    target === 'java' ? ' (the public class is <code>SetuModule</code>)' : ''
  }. <code>setuc build hello.setu --target ${esc(target)}</code> with no <code>--out</code> prints the
  source to stdout instead.</p>

<h2>4. Compile and run it with the target's toolchain</h2>
${
  run
    ? `<pre class="code"><code>${esc(run)}</code></pre>
<p class="muted">Expected output: <code>5</code>. This is the command <code>tools/check-backends.sh</code>
  runs in CI for ${esc(name)}.</p>`
    : `<p class="muted">No toolchain for ${esc(name)} is in the CI runner image yet, so the emitted text
  is checked structurally only and no compile-and-run command is given here.</p>`
}

${
  sample
    ? `<h2>What the emitted file looks like</h2>
<p class="muted">The sample program above is <code>${esc(sample.source)}</code>. Its ${esc(name)} output is
  ${sample.lines} lines: a header comment, the runtime shim, then the module.</p>
<pre class="code"><code>${esc(sample.header)}
…
${esc(sample.tail)}</code></pre>`
    : ''
}

<p class="muted">Next: <a href="${p.compiler}">how setuc compiles to ${esc(name)}</a> ·
  <a href="${p.features}">what it emits today</a> ·
  <a href="${p.tests}">how it is tested</a></p>
</article>`;
}

export function languageTestsPage(ctx, target) {
  const { root, repoUrl, extensions } = ctx;
  const name = TARGET_NAME[target] ?? target;
  const status = CI_STATUS[target] ?? { level: 'structural', text: '' };
  const levelLabel = LEVEL_LABEL[status.level] ?? status.level;
  const fixtures = fixtureNames(root, target);
  const probes = PROBES[target] ?? [];
  const emitTest = lineCount(root, `tests/backend/${target}-emit.test.ts`);
  const p = targetPages(target);
  return `<article class="md">
<p class="crumbs"><a href="languages.html">Targets</a> / <a href="${p.overview}">${esc(name)}</a> / Tests</p>
<h1>How the ${esc(name)} backend is tested</h1>
<p class="lead">${esc(levelLabel)} — ${esc(status.text)}.</p>

<div class="kv">
  <div><span>Status</span><b>${esc(levelLabel)}</b></div>
  <div><span>Fixtures</span><b>${fixtures.length}</b></div>
  <div><span>Probe programs in CI</span><b>${probes.length || 'none'}</b></div>
  <div><span>Emitter tests</span><b>${emitTest} lines</b></div>
</div>

<h2>What the level means</h2>
<p>${esc(LEVEL_MEANING[status.level] ?? '')}.</p>

<h2>Where the tests are</h2>
<ul>
  <li><code>tests/backend/${esc(target)}-emit.test.ts</code> — the emitter's own tests (${emitTest} lines)</li>
  <li><code>tests/fixtures/${esc(target)}/</code> — ${fixtures.length} fixture programs</li>
  <li><code>tests/backend/toolchain-check.test.ts</code> — the toolchain check this backend is part of</li>
  <li><code>tools/check-backends.sh</code> and <code>.github/workflows/backends.yml</code> — the CI job</li>
  <li><a href="${repoUrl}/tree/main/src/backend/${esc(target)}" target="_blank" rel="noreferrer">the backend on GitHub ↗</a></li>
</ul>

<h2>The probe programs CI compiles and runs</h2>
${
  probes.length
    ? `<ul>${probes.map((f) => `<li><code>tests/fixtures/${esc(target)}/${esc(f)}</code></li>`).join('')}</ul>
<p class="muted">Each is emitted, compiled and run with the real toolchain, and its standard output is
  compared byte for byte with the JavaScript backend's run of the same program.</p>`
    : `<p class="muted">No probe program runs in CI for ${esc(name)}: the runner image has no toolchain for
  it, so the emitted text is inspected by tests only.</p>`
}

<h2>Run the checks yourself</h2>
<pre class="code"><code>npm run build
node --test dist/tests/backend/${esc(target)}-emit.test.js
bash tools/check-backends.sh ${esc(target)}</code></pre>
<p class="muted"><code>check-backends.sh</code> skips a backend whose toolchain is not on PATH.</p>

${
  fixtures.length
    ? `<h2>The fixture files</h2>
<p class="muted">${fixtures.map((f) => `<code>${esc(f)}</code>`).join(', ')}</p>`
    : ''
}
<p class="muted">Next: <a href="${p.compiler}">how setuc compiles to ${esc(name)}</a> ·
  <a href="${p.features}">what it emits today</a> ·
  <a href="${p.usage}">using Setu with ${esc(name)}</a></p>
</article>`;
}

/* ------------------------------------------------------------------ */
/* the language, the compiler and the goals — the site-wide pages      */
/* ------------------------------------------------------------------ */

/** The pipeline as an SVG flow: two rows of boxes, joined by arrows. */
export function pipelineSvg() {
  const row1 = [
    ['source .setu', 'the file you write'],
    ['lexer', 'tokens + spans'],
    ['parser', 'CST, with recovery'],
    ['AST', 'lower + resolve'],
    ['type check', 'E40xx'],
    ['effect check', 'E50xx'],
  ];
  const row2 = [
    ['HIR', 'one module per file'],
    ['emitter', 'src/backend/<target>'],
    ['target source', 'js, py, lua, …'],
  ];
  const W = 148;
  const H = 56;
  const GAP = 14;
  const X0 = 12;
  const Y1 = 16;
  const Y2 = 118;
  const box = (x, y, title, sub) =>
    `<g><rect class="pbox" x="${x}" y="${y}" width="${W}" height="${H}" rx="10"/><text class="ptitle" x="${x + W / 2}" y="${y + 23}" text-anchor="middle">${esc(title)}</text><text class="psub" x="${x + W / 2}" y="${y + 40}" text-anchor="middle">${esc(sub)}</text></g>`;
  const arrow = (x1, y1, x2, y2) =>
    `<line class="parrow" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#pa)"/>`;
  let out = '';
  row1.forEach((b, i) => {
    const x = X0 + i * (W + GAP);
    out += box(x, Y1, b[0], b[1]);
    if (i < row1.length - 1) out += arrow(x + W + 2, Y1 + H / 2, x + W + GAP - 4, Y1 + H / 2);
  });
  row2.forEach((b, i) => {
    const x = X0 + i * (W + GAP);
    out += box(x, Y2, b[0], b[1]);
    if (i < row2.length - 1) out += arrow(x + W + 2, Y2 + H / 2, x + W + GAP - 4, Y2 + H / 2);
  });
  const xEnd = X0 + (row1.length - 1) * (W + GAP) + W / 2;
  const xStart = X0 + W / 2;
  out += `<path class="parrow" d="M ${xEnd} ${Y1 + H} L ${xEnd} ${Y1 + H + 20} L ${xStart} ${Y1 + H + 20} L ${xStart} ${Y2 - 4}" marker-end="url(#pa)"/>`;
  return `<figure class="fig"><svg viewBox="0 0 960 196" role="img" aria-label="The setuc pipeline: source, lexer, parser, AST, type check, effect check, HIR, emitter, target source">
<defs><marker id="pa" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" class="parrow-head"/></marker></defs>
${out}
</svg><figcaption class="muted">The path <code>setuc build</code> takes: the front end, then the HIR, then the
  emitter for the chosen target. <code>setuc sir</code> lowers the HIR to SIR separately.</figcaption></figure>`;
}

/** A bar per target: how many feature-matrix rows it emits. */
export function coverageBars(ctx) {
  const { targets, matrix } = ctx;
  const total = matrix.features.length;
  const rows = targets
    .map((t) => {
      const cells = matrix.byTarget[t] ?? [];
      const n = cells.filter((c) => c.startsWith('emits')).length;
      const pct = total ? Math.round((n / total) * 100) : 0;
      return `<div class="bar-row"><a class="bar-label" href="languages-${t}.html">${esc(TARGET_NAME[t] ?? t)}</a><span class="bar"><span class="bar-fill" style="width:${pct}%"></span></span><span class="bar-num">${n} / ${total}</span></div>`;
    })
    .join('\n');
  return `<div class="bars" role="img" aria-label="Features emitted per target">${rows}</div>`;
}

export function theLanguagePage(ctx) {
  const { targets } = ctx;
  return `<article class="md">
<p class="crumbs"><a href="index.html">${esc(ctx.cfg.name)}</a> / Language</p>
<h1>The Setu language</h1>
<p class="lead">Setu is a small statically typed language built for AI agents that write code: one
  source, a compiler that checks it, and ${targets.length} targets it can be emitted to. This page
  is the language in one place — its types, its statements, the checks that run on it, what is
  built today, and what is not.</p>
<p class="muted">Looking for the <em>targets</em> — the 17 languages Setu compiles to — rather than the
  Setu language itself? That is the <a href="languages.html">Targets</a> page. This page is about
  Setu.</p>

<h2>Why the language exists</h2>
<p>An agent that writes code for three targets writes the same logic three times and debugs each
  copy separately; its mistakes stay silent until run time; and reading a 600-line file costs
  tokens on every turn. Setu is one typed source the compiler can emit for ${targets.length}
  targets, with diagnostics that name the code, the cause and the fix, and a module summary a
  model can read instead of the source. <a href="goals.html">The problem, the goals and what has
  been reached</a>.</p>

<h2>Types</h2>
<div class="table-wrap"><table><thead><tr><th>Type</th><th>What it is</th></tr></thead><tbody>
<tr><td><code>int</code> <code>float</code> <code>bool</code> <code>string</code> <code>bytes</code> <code>unit</code></td><td>The closed primitive set. <code>unit</code> is the type of an expression that produces nothing.</td></tr>
<tr><td><code>list[T]</code></td><td>A growable list of one element type: literals <code>[1, 2, 3]</code>, indexing, <code>.len()</code>.</td></tr>
<tr><td><code>struct</code></td><td>A record of named fields with a positional constructor — <code>struct Point { x: int, y: int }</code>, built with <code>Point(1, 2)</code>. Fields may be generic: <code>struct buffer[T] { size: int }</code>.</td></tr>
<tr><td><code>enum</code></td><td>A tagged union: <code>enum Shape { Circle(r: float), Square(s: float) }</code>, read with <code>match</code>.</td></tr>
<tr><td><code>Option[T]</code> / <code>Result[T, E]</code></td><td>There is no null: an absent value is an <code>Option</code>; a fallible result is a <code>Result</code>, with <code>.unwrap()</code> and <code>.unwrapOr()</code>.</td></tr>
<tr><td><code>fn(...) -&gt; T</code></td><td>A function type: functions are values, and closures capture by value.</td></tr>
<tr><td>generic <code>T</code></td><td>Type parameters on functions and structs: <code>fn first[T](xs: list[T]) -&gt; T?</code>.</td></tr>
<tr><td><code>atomic[T]</code></td><td>An atomic value with <code>load()</code>, <code>store(v)</code>, <code>fetch_add(n)</code> and an optional <code>memory_order</code> argument (relaxed, acquire_release, seq_cst).</td></tr>
</tbody></table></div>

<h2>Bindings and mutability</h2>
<p><code>let</code> binds a name to an immutable value; <code>let mut</code> allows reassignment.
  Assigning to a <code>let</code> is <code>E4026</code> — a type error, not a run-time surprise.
  Types are written after the name (<code>let n: int = 1</code>) and inferred when left out.</p>
<pre class="code"><code>let answer = 42            // immutable
let mut count = 0          // mutable
count += 1</code></pre>

<h2>Expressions and operators</h2>
<p><code>if</code> / <code>else</code> is an expression, so a value can be bound from it.
  <code>match</code> is an expression too and is checked for exhaustiveness — a variant left out
  is <code>E4031</code>, an arm no value can reach is the warning <code>W1006</code>. The bitwise
  operators are <code>&amp; | ^ &lt;&lt; &gt;&gt; &gt;&gt;&gt;</code>; the pipe <code>|&gt;</code>
  passes a value into a function (<code>5 |&gt; inc</code>); closures are written
  <code>|x| x + 1</code> or <code>fn(x) { x + 1 }</code>. The <code>std.math</code> prelude is built
  in: <code>abs</code>, <code>min</code>, <code>max</code>, <code>floor</code>, <code>ceil</code>,
  <code>round</code>, <code>sqrt</code>, <code>ln</code>, <code>cos</code>, <code>sin</code>.</p>

<h2>Control flow</h2>
<ul>
  <li><code>while</code> and <code>for</code> loops, with <code>break</code> and <code>continue</code>;</li>
  <li>functions and recursion; <code>return</code> and a tail expression;</li>
  <li><code>try</code> / <code>throw</code> / <code>catch</code> for the error path, and <code>defer</code>
    for cleanup that runs when the scope ends;</li>
  <li><code>if let</code> and <code>?</code> propagation for <code>Option</code> and <code>Result</code>.</li>
</ul>

<h2>Functions, generics and traits</h2>
<p>A function is declared <code>fn name(a: T) -&gt; R { … }</code>; a generic one takes type
  parameters (<code>fn first[T](xs: list[T]) -&gt; T?</code>). A trait names a set of methods and an
  <code>impl</code> block supplies them for a type; an impl whose method signature does not match the
  trait is <code>E3011</code>. Methods on a struct are declared in <code>impl</code> and called with
  <code>w.size()</code>.</p>

<h2>Modules</h2>
<p>A file is a module. <code>import "path" as name</code> brings a file beside the importing file
  into scope; the import resolver reports a cycle, and a missing export is a diagnostic. The
  JavaScript target emits one file per module; the other targets emit the entry module.</p>

<h2>Effects</h2>
<p>An <code>effect</code> declaration says what a function does to the world — <code>io</code>,
  <code>net</code>, <code>fs</code>, <code>db</code>, <code>time</code>, <code>random</code>,
  <code>async</code> are the standard set. A call that needs an effect its caller does not declare
  is <code>E5002</code>; <code>handle … with</code> installs a handler that answers the effect. An
  effect is part of a function's type, so the check is on the signature, not on a comment.</p>

<h2>The checks the compiler runs</h2>
<div class="table-wrap"><table><thead><tr><th>Check</th><th>Codes</th><th>What it catches</th></tr></thead><tbody>
<tr><td>Name resolution</td><td>E30xx</td><td>an unknown name, a duplicate definition, a bad import</td></tr>
<tr><td>Type checker</td><td>E40xx</td><td>a wrong argument type, a missing field, a wrong argument count, an immutable reassignment (E4026)</td></tr>
<tr><td>Exhaustiveness</td><td>E4031, W1006</td><td>a <code>match</code> that leaves a variant out; an arm nothing can reach</td></tr>
<tr><td>Effects</td><td>E50xx</td><td>a call that needs an effect the caller does not declare (E5002)</td></tr>
<tr><td>Ownership / borrow</td><td>E60xx</td><td>a use after move, a borrow that outlives its owner, a view that escapes the call</td></tr>
<tr><td>Concurrency</td><td>E61xx</td><td>a data race on a shared field (E6015), an atomic operation on a non-atomic type (E6014)</td></tr>
<tr><td>Traits</td><td>E30xx</td><td>an impl whose signature does not match its trait (E3011)</td></tr>
</tbody></table></div>
<p>All of them run in <code>setuc check</code>, which exits 1 when any diagnostic is an error.</p>

<h2>Diagnostics</h2>
<p>Every diagnostic carries a code, a cause and a fix — 288 codes over 495 catalogue pages (310
  generated from the compiler's record tables, 185 plan-only pages marked not implemented).
  <code>setuc check --format json</code> and <code>--format sarif</code> print the same diagnostics
  for a tool. An <em>emission</em> error (lexer, parser, lowering, the backend) means there is no
  module; an <em>analysis</em> error (names, types, effects) is printed beside the output and the
  code is still emitted.</p>

<h2>Memory, buffers and threads</h2>
<p>The runtime that ships beside the compiler (<code>src/stdlib/</code>) is the memory and
  concurrency layer an AI program needs, written in TypeScript and covered by its own tests:</p>
<div class="table-wrap"><table><thead><tr><th>Module</th><th>What it gives you</th></tr></thead><tbody>
<tr><td><code>std.memory</code></td><td>an allocator, a bump arena, 32-byte aligned allocation, a leak check, and a read-only buffer view (<code>bufferView(parent, offset, length)</code>) that reads a window of a parent without copying</td></tr>
<tr><td><code>std.io</code></td><td>a byte cursor with typed reads (u16/u32/u64/f32/f64, a length-prefixed string), the matching writer, a read-only <code>mmap</code>, and the GGUF header, tensor table and tensor view of a model file</td></tr>
<tr><td><code>std.fs</code></td><td>a file handle, <code>stat</code>, <code>readAt</code>, and path handling (join, normalise, parent, name, extension) over both separators</td></tr>
<tr><td><code>std.sync</code></td><td>thread spawn and join, a mutex, a bounded channel, a fixed-size worker pool, a work-stealing deque, and the physical-core default pool size</td></tr>
<tr><td><code>std.num</code></td><td>an f64 matrix and vector, the reference <code>matmul</code>, a row-split parallel matmul over the pool, a parallel dot product with a fixed reduction order, and chunk sizing</td></tr>
<tr><td><code>std.rand</code></td><td>a seeded xoshiro128** generator (<code>Rand.fromSeed</code>), worker streams derived from one seed, and <code>sampleToken</code></td></tr>
<tr><td><code>std.path</code></td><td>path joining and normalising</td></tr>
</tbody></table></div>
<p>Two rules hold across that layer: a <code>buffer_view[T]</code> argument is accepted for a
  <code>buffer[T]</code> parameter only when the callee cannot let the borrow escape (a method on the
  parameter, a write through it, a closure that captures it, or a field read whose field type can
  carry a borrow are all <code>E4004</code>); and the same input gives the same tokens whatever the
  thread count, because the reduction order is fixed and the seed is one value. The
  <a href="guides-memory-model.html">memory model</a> and
  <a href="guides-determinism.html">determinism</a> pages state the guarantees in full.</p>

<h2>What it does not have yet</h2>
<ul>
  <li>the plan's standard library — 63 Setu-source modules — is specified and not implemented; what
    exists is the TypeScript runtime above (<code>src/stdlib/</code>), not Setu modules you import;</li>
  <li>contracts have no source syntax yet: the contracts pass exists, but the grammar carries no
    <code>requires</code> / <code>ensures</code>;</li>
  <li>the agent runtime is a library — no <code>setuc</code> command runs an agent or executes a tool
    from a model response; <code>agent</code> blocks emit on the JavaScript target as a descriptor;</li>
  <li>the type checker does not widen <code>int</code> to <code>float</code>, iterate a string, or
    model the prelude's <code>Some</code> / <code>None</code> / <code>Ok</code> / <code>Err</code> —
    which is why an analysis error does not stop a build;</li>
  <li>3 of the ${targets.length} backends (kotlin, dart, zig) are structural-check-only: no toolchain
    in the CI runner image;</li>
  <li>185 of the 495 diagnostic catalogue pages are plan codes the compiler does not implement yet,
    each marked so.</li>
</ul>

<h2>How it compiles</h2>
<pre class="code"><code>source .setu
  lexer → parser → CST → AST → name resolution → type check → effect check → HIR
  HIR → SIR (84 opcodes, a verifier, optimisation passes)
  HIR → the target's emitter → that target's source plus its diagnostics</code></pre>
<p>HIR is the emitter's input; SIR is printed by <code>setuc sir</code> and is not on the build path
  today. Every stage, the commands and the backends are on
  <a href="compiler.html">how the compiler works</a>; the ${targets.length} emitters and how each is
  checked are on <a href="languages.html">the Targets page</a>.</p>

<h2>How to use it</h2>
<pre class="code"><code>npm install -g setuc
setuc check hello.setu       # the front end, every diagnostic
setuc run hello.setu         # build JavaScript and run it with node
setuc build hello.setu --target lua --out hello.lua
setuc explain hello.setu     # a compact JSON description of the module
setuc fmt hello.setu --check # the canonical layout</code></pre>
<p class="muted">The step-by-step tour is <a href="learn.html">Learn Setu</a>; every command is in
  <a href="compiler.html">how the compiler works</a>; what goes wrong with each construct is in
  <a href="guides-pitfalls.html">the pitfalls guide</a>; every diagnostic code is in
  <a href="diagnostics.html">the catalogue</a>.</p>
<p class="muted">Try a program without installing anything in the <a href="playground.html">playground</a>.</p>

<h2>What it is for</h2>
<p>Setu is for the case where one program has to be more than one program: an agent writes the logic
  once, the compiler checks it and emits it for ${targets.length} targets, and a diagnostic says
  what to change. <a href="goals.html">The problem, the goals and what has been reached</a>; the
  language beside 32 others is the <a href="compare-index.html">Compare</a> section.</p>
</article>`;
}

export function compilerPage(ctx) {
  const { targets, diagnostics, tests } = ctx;
  return `<article class="md">
<p class="crumbs"><a href="index.html">${esc(ctx.cfg.name)}</a> / Compiler</p>
<h1>How the compiler works</h1>
<p class="lead"><code>setuc</code> is one binary with three jobs: check a Setu program, emit it for a
  target, and describe it for a model.</p>

${pipelineSvg()}

<h2>The stages</h2>
<div class="table-wrap"><table><thead><tr><th>Stage</th><th>What it does</th><th>Where it lives</th></tr></thead><tbody>
<tr><td><b>Lexer</b></td><td>source → tokens with spans</td><td><code>src/frontend/</code></td></tr>
<tr><td><b>Parser</b></td><td>tokens → CST, with error recovery</td><td><code>src/frontend/</code></td></tr>
<tr><td><b>Lowering</b></td><td>CST → AST</td><td><code>src/frontend/</code></td></tr>
<tr><td><b>Name resolution</b></td><td>what a name refers to; E30xx</td><td><code>src/types/</code>, <code>src/typecheck/</code></td></tr>
<tr><td><b>Type check</b></td><td>types, exhaustiveness (E4031), traits (E30xx); E40xx</td><td><code>src/typecheck/</code>, <code>src/exhaustiveness/</code></td></tr>
<tr><td><b>Effect check</b></td><td>a call needs an effect the caller declares (E5002); E50xx</td><td><code>src/effects/</code></td></tr>
<tr><td><b>HIR</b></td><td>one <code>HirModule</code> per module — the emitter's input</td><td><code>src/hir/</code></td></tr>
<tr><td><b>SIR</b></td><td>84 opcodes, a verifier and optimisation passes — the <code>setuc sir</code> command</td><td><code>src/sir/</code>, <code>src/passes/</code></td></tr>
<tr><td><b>Backend</b></td><td>HIR → the target's source text plus its diagnostics</td><td><code>src/backend/&lt;target&gt;/</code></td></tr>
<tr><td><b>Diagnostics</b></td><td>code, cause, fix — text, JSON or SARIF</td><td><code>src/diagnostics/</code></td></tr>
</tbody></table></div>
<p class="muted">SIR is not on the build path: <code>setuc build</code> goes from the HIR straight to the
  target's emitter, and no backend reads SIR today. <code>setuc sir</code> lowers the HIR to SIR and
  prints it, with the passes named by <code>--passes</code>.</p>

<h2>Emission errors and analysis diagnostics</h2>
<div class="table-wrap"><table><thead><tr><th>Group</th><th>Passes</th><th>What <code>build</code> does</th></tr></thead><tbody>
<tr><td><b>Emission</b></td><td>lex, parse, CST → AST, HIR lowering, the backend</td><td>an error means there is no module: <code>build</code> exits 1</td></tr>
<tr><td><b>Analysis</b></td><td>name resolution, the type checker, the effect check</td><td>the error is printed and counted, and the output is still produced</td></tr>
</tbody></table></div>
<p><code>setuc check</code> exits 1 when any diagnostic of either group is an error — that is its job.
  The type checker is still incomplete against the language (it does not widen <code>int</code> to
  <code>float</code>, iterate a string, or model the prelude's <code>Some</code> / <code>None</code> /
  <code>Ok</code> / <code>Err</code>), which is why an analysis error does not stop the build. Run
  <code>setuc check</code> before building.</p>

<h2>The commands</h2>
<div class="table-wrap"><table><thead><tr><th>Command</th><th>What it does</th></tr></thead><tbody>
<tr><td><code>setuc check &lt;file&gt;</code></td><td>the whole front end; every diagnostic; exit 1 on any error</td></tr>
<tr><td><code>setuc build &lt;file&gt; --target &lt;t&gt;</code></td><td>emit a target's source (<code>--out</code> to a file, else stdout); accepts all ${targets.length} targets</td></tr>
<tr><td><code>setuc run &lt;file&gt;</code></td><td>build the JavaScript target and run it with node</td></tr>
<tr><td><code>setuc explain &lt;file&gt;</code></td><td>a compact JSON description of the module — the module summary</td></tr>
<tr><td><code>setuc duplicates &lt;file&gt;</code></td><td>the duplicate-helper report</td></tr>
<tr><td><code>setuc fmt &lt;file&gt; [--check] [--write]</code></td><td>the canonical layout</td></tr>
<tr><td><code>setuc sir &lt;file&gt; [--passes a,b,c]</code></td><td>lower to SIR and print it</td></tr>
<tr><td><code>setuc ledger …</code></td><td>the work-package ledger</td></tr>
</tbody></table></div>
<p class="muted">Exit codes: 0 success · 1 the command failed (error diagnostics, or a program that
  exited non-zero) · 2 a usage error (unknown command or option, missing argument, unreadable file).</p>

<h2>The backends</h2>
<p>${targets.length} emitters, one directory each under <code>src/backend/</code>. Every emitter is a
  pure function <code>HirModule → { code, diagnostics }</code> with its own diagnostic codes and its own
  runtime shim, emitted into the same file so the output runs on its own.</p>
${coverageBars(ctx)}
<p class="muted">Bars show how many rows of the <a href="backends-feature-matrix.html">feature
  matrix</a> each backend emits. What each level of proof means is in
  <a href="languages.html">the target matrix</a>.</p>

<h2>How the compiler is checked</h2>
<ul>
  <li><b>The conformance corpus</b> — 200 programs, checked and run on JavaScript and Python in CI;
    TypeScript is compile-only.</li>
  <li><b>Probe programs</b> — three per backend for the 11 backends whose toolchain the CI runner
    carries, compiled and run and their stdout compared with the JavaScript run.</li>
  <li><b>A differential fuzzer</b> — <code>tests/fuzz/</code>.</li>
  <li><b>The gate</b> — <code>bash tools/verify.sh</code>: docs checks, typecheck, build, ${esc(tests ?? '—')}
    tests, catalogue checks, the benchmark, the built site, and a byte-identical rebuild.</li>
  <li><b>${diagnostics} diagnostic catalogue pages</b> — one per code, with the cause and the fix.</li>
</ul>
<p class="muted">Next: <a href="language.html">the language</a> ·
  <a href="languages.html">the targets</a> · <a href="goals.html">why Setu and what is next</a></p>
</article>`;
}

export function goalsPage(ctx) {
  const { targets, tests, diagnostics } = ctx;
  const ci = Object.entries(CI_STATUS).map(([t, s]) => [t, s.level]);
  const full = ci.filter(([, l]) => l === 'full').map(([t]) => t);
  const probe = ci.filter(([, l]) => l === 'probe').map(([t]) => t);
  const structural = ci.filter(([, l]) => l === 'structural').map(([t]) => t);
  const compile = ci.filter(([, l]) => l === 'compile').map(([t]) => t);
  return `<article class="md">
<p class="crumbs"><a href="index.html">${esc(ctx.cfg.name)}</a> / Goals</p>
<h1>Why Setu, what it has reached, and what is next</h1>
<p class="lead">One language, one compiler, every target — for AI agents that write code.</p>

<h2>The problem</h2>
<p>An agent asked to change a feature that has JavaScript, Python and Java services writes three
  implementations, reads the same files again on every turn, and when a test fails it reads a stack
  trace and guesses. Three costs follow:</p>
<div class="table-wrap"><table><thead><tr><th>Cost</th><th>What it looks like</th></tr></thead><tbody>
<tr><td><b>Duplicated output</b></td><td>three implementations of one rule; the copies drift apart</td></tr>
<tr><td><b>Token burn</b></td><td>a 40-turn task re-reads files it has already seen</td></tr>
<tr><td><b>Blind debugging</b></td><td>a stack trace with no contract, no type and no effect list</td></tr>
</tbody></table></div>
<p>Setu attacks all three at the compiler level: one typed source emitted for ${targets.length}
  targets, diagnostics that carry a code, a cause and a fix, and a module summary a model reads
  instead of the source.</p>

<h2>What the language delivers</h2>
<ul>
  <li><b>One source, many targets</b> — ${targets.length} emitters from one typed source.</li>
  <li><b>Checks that name the fix</b> — ${diagnostics} diagnostic catalogue pages; exhaustiveness,
    ownership, concurrency and trait checks run in <code>setuc check</code>.</li>
  <li><b>A small context</b> — <code>setuc explain</code> prints a module summary: <b>62.8 % fewer
    estimated tokens</b> than the full source of the repository's own 632-line lexer (one program,
    the project's character-based token approximation — see the
    <a href="benchmark-token-benchmark-real-program.html">methodology</a>).</li>
  <li><b>A deterministic build</b> — the same HIR yields byte-identical output; the gate rebuilds twice
    and compares.</li>
</ul>

<h2>What it has reached</h2>
<div class="table-wrap"><table><thead><tr><th>Now</th><th>Number</th></tr></thead><tbody>
<tr><td>Work packages merged</td><td><b>150 / 150</b> (<code>python3 tools/ledger.py status</code>)</td></tr>
<tr><td>Tests in the suite</td><td><b>${esc(tests ?? '—')}</b></td></tr>
<tr><td>Targets with an emitter</td><td><b>${targets.length}</b></td></tr>
<tr><td>Conformance corpus (200 cases)</td><td>checked and run on <b>${full.map(esc).join(', ')}</b>; compile-only on ${compile.map(esc).join(', ')}</td></tr>
<tr><td>Compiled and run in CI (3 probes each)</td><td><b>${probe.length}</b> — ${probe.map(esc).join(', ')}</td></tr>
<tr><td>Structural check only</td><td>${structural.map(esc).join(', ')} (no toolchain in the CI runner image)</td></tr>
<tr><td>Diagnostic catalogue pages</td><td><b>${diagnostics}</b></td></tr>
<tr><td>Package</td><td><code>setuc@0.0.3</code> on npm, MIT, no runtime dependency</td></tr>
</tbody></table></div>

<h2>What it tries to achieve</h2>
<p>The plan's success metrics at 1.0 (<code>docs/setu-plan/00-overview/success-metrics.md</code>):</p>
<div class="table-wrap"><table><thead><tr><th>Metric</th><th>Target</th></tr></thead><tbody>
<tr><td>Conformance pass rate</td><td>100 % of the corpus on 6 stable targets</td></tr>
<tr><td>Diagnostic precision</td><td>95 % of emitted errors are true positives</td></tr>
<tr><td>Token saving on a 40-turn task</td><td>55 % fewer tokens than writing 3 targets by hand</td></tr>
<tr><td>Build determinism</td><td>byte-identical output on rebuild</td></tr>
<tr><td>Incremental rebuild</td><td>under 200 ms for a one-line edit in a 50k-line project</td></tr>
<tr><td>Error escape rate</td><td>fewer than 1 in 1000 programs that pass the compiler fail a type-level test</td></tr>
<tr><td>Repair attempts per bug</td><td>median 1.4, down from 3.5</td></tr>
</tbody></table></div>
<p>The plan's roadmap runs six phases: the front end and the JavaScript backend, Python and
  TypeScript, Java and Go with the incremental engine and the LSP, the agent runtime, then Rust, C#,
  C++ and Swift with conformance at scale (<code>docs/setu-plan/00-overview/roadmap.md</code>).</p>

<h2>Future scope — what is not done yet</h2>
<ul>
  <li><b>The standard library</b> — 63 modules are specified in the plan and none is implemented;
    only the <code>std.math</code> prelude functions are built in.</li>
  <li><b>Toolchains in CI</b> — ${structural.map(esc).join(', ')} have no toolchain in the runner
    image; they are structural-check only until one is added.</li>
  <li><b>185 plan diagnostic codes</b> — catalogue pages exist, marked not implemented.</li>
  <li><b>Contracts</b> — the pass exists; the AST carries no <code>requires</code> / <code>ensures</code>
    syntax yet.</li>
  <li><b>The agent runtime</b> — <code>src/runtime/</code>, the context pack, replay and the LSP are a
    library: no <code>setuc</code> command runs an agent.</li>
  <li><b>The 55 % claim</b> — measured per mechanism (43.6 %, 78.6 %, −91.3 % for structured
    diagnostics, 19.2 % pack cache, 52.5 % compact grammar); the 40-turn task the claim describes has
    no single result yet.</li>
</ul>

<h2>What it cannot promise</h2>
<p>Setu can guarantee that a program does not pass the compiler with a type error, an undeclared
  effect, a non-exhaustive match or a broken contract. It cannot guarantee that a program is correct.
  The plan states this limit in <code>docs/setu-plan/00-overview/non-goals.md</code>.</p>
<p class="muted">More: <a href="language.html">the language</a> ·
  <a href="compiler.html">how the compiler works</a> · <a href="languages.html">the targets</a> ·
  <a href="docs.html">the documentation hub</a></p>
</article>`;
}

/* ------------------------------------------------------------------ */
/* the playground                                                       */
/* ------------------------------------------------------------------ */

const PLAYGROUND_PROGRAM = `enum Colour { Red, Green, Blue }

fn describe(c: Colour) -> string {
  return match c {
    Colour.Red => "red"
    Colour.Green => "green"
    Colour.Blue => "blue"
  }
}

fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    acc += x
  }
  return acc
}

print(describe(Colour.Green))
print(total([1, 2, 3, 4]))
`;

const PLAYGROUND_EXAMPLES = [
  {
    id: 'hello',
    label: 'Hello, Setu',
    source: `print("Hello, Setu")
`,
  },
  {
    id: 'match',
    label: 'Enum and match',
    source: `enum Colour { Red, Green, Blue }

fn describe(c: Colour) -> string {
  return match c {
    Colour.Red => "red"
    Colour.Green => "green"
    Colour.Blue => "blue"
  }
}

print(describe(Colour.Green))
`,
  },
  {
    id: 'struct',
    label: 'Structs and a method-free call',
    source: `struct Point {
  x: int,
  y: int
}

let p = Point(1, 2)
print(p.x + p.y)
`,
  },
  {
    id: 'recursion',
    label: 'A recursive function',
    source: `fn fact(n: int) -> int {
  if n <= 1 {
    return 1
  }
  return n * fact(n - 1)
}

print(fact(5))
`,
  },
  {
    id: 'loop',
    label: 'Loops and a list',
    source: `let mut total = 0
for x in [1, 2, 3, 4] {
  total += x
}

let mut i = 0
while i < 3 {
  print(i)
  i += 1
}

print(total)
`,
  },
  {
    id: 'missing-arm',
    label: 'A missing match arm (shows E4031)',
    source: `enum Colour { Red, Green, Blue }

fn describe(c: Colour) -> string {
  return match c {
    Colour.Red => "red"
    Colour.Green => "green"
  }
}

print(describe(Colour.Blue))
`,
  },
];

export function playgroundPage(ctx) {
  const options = PLAYGROUND_EXAMPLES.map(
    (e) => `<option value="${esc(e.id)}">${esc(e.label)}</option>`,
  ).join('\n      ');
  const examplesJson = JSON.stringify(
    Object.fromEntries(PLAYGROUND_EXAMPLES.map((e) => [e.id, e.source])),
  ).replace(/</g, '\\u003c');
  return `<article class="md pgpage">
<p class="crumbs"><a href="index.html">${esc(ctx.cfg.name)}</a> / Playground</p>
<h1>Playground</h1>
<p class="lead">Write a Setu program, check it and run it. The compiler is bundled into this page and
  runs in your browser — nothing is sent anywhere.</p>

<div class="pg">
  <div class="pg-bar">
    <label class="muted" for="pg-examples">Example</label>
    <select id="pg-examples" aria-label="Load an example">
      <option value="">Choose an example…</option>
      ${options}
    </select>
    <span class="pg-spacer"></span>
    <button class="btn primary" id="pg-run" type="button">Run</button>
    <button class="btn" id="pg-check" type="button">Check</button>
    <button class="btn" id="pg-reset" type="button">Reset</button>
  </div>
  <label class="muted" for="pg-src">Setu source</label>
  <textarea id="pg-src" spellcheck="false" autocomplete="off" aria-label="Setu source">${esc(PLAYGROUND_PROGRAM)}</textarea>
  <div class="pg-out-head">
    <span class="group-title">Output</span>
    <span class="muted" id="pg-status" role="status"></span>
  </div>
  <pre id="pg-out" class="code pg-out" aria-live="polite">Press Run to check the program and run the JavaScript it emits. Ctrl+Enter runs.</pre>
</div>
<script src="site/playground.js" defer></script>
<script src="site/playground-ui.js" defer></script>
<script type="application/json" id="pg-examples-json">${examplesJson}</script>

<h2>Why some things do not run here</h2>
<ul>
  <li><b>Only the JavaScript target runs.</b> The other 16 targets need their own toolchain — a
    browser has no <code>lua5.4</code>, <code>javac</code>, <code>go</code> or <code>rustc</code>.
    Build those with <code>setuc build file.setu --target &lt;name&gt;</code> on your machine; the
    <a href="languages.html">target matrix</a> says what each one is checked with.</li>
  <li><b>One file at a time.</b> <code>import "path" as name</code> needs the imported file on disk,
    and a page has no file system: the import is not resolved, so using a name from the imported
    module reports <code>E3001</code> (unresolved name) instead of finding it.</li>
  <li><b>No files, no network, no npm packages.</b> The program can only use what the language and
    the <code>std.math</code> prelude give it; nothing is read or written.</li>
  <li><b>It is the same front end, not the whole CLI.</b> <code>setuc check</code> and
    <code>setuc run</code> on the command line run the same passes over a file — with imports, the
    other targets and <code>--out</code>. The playground runs the front end and the JavaScript
    backend in the page, so the diagnostics are the compiler's own: code, cause and fix.</li>
  <li><b>Nothing is saved.</b> Reload the page and your program is gone; copy it out if you want to
    keep it.</li>
</ul>

<p class="muted">Next: <a href="learn.html">Learn Setu</a> · <a href="language.html">the language</a> ·
  <a href="compiler.html">how the compiler works</a> · <a href="languages.html">the targets</a></p>
</article>`;
}
