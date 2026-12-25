/** Setu Forge — the affected-test gate (WP-119, "Gate runner: affected-test gate").
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one." `docs/setu-plan/11-long-tasks/self-check.md` asks the same question in
 * one line: "do the affected tests pass".
 *
 * What the gate decides
 * ---------------------
 * A change to `src/gates/runner.ts` cannot break a test that never imports it. The gate
 * therefore narrows the test suite to the tests a change can reach and asks only those to pass:
 *
 *   changed files  ->  tests that cover them  ->  run those tests  ->  pass iff all of them pass
 *
 * "Cover" is static and direct: a test covers the source files its own static imports name
 * (`import ... from "../../src/gates/runner.js"`, `import "../../src/x.js"`,
 * `export ... from "../../src/x.js"`, `await import("../../src/x.js")`), or whatever an explicit
 * coverage map says. A changed test file always affects itself. Imports are resolved relative to
 * the test file's own path, so the same test source gives the same coverage wherever the repo is
 * checked out. Nothing here reads a file: the caller hands in the test texts (or the coverage
 * map) and the gate is a pure function of what it was built over, like the compile gate.
 *
 * The coverage of one test file is the explicit entry for it in `coverage` when there is one;
 * otherwise it is the scan of its text in `testSources`; otherwise the test covers nothing but
 * itself. `testFiles` is the universe: a coverage entry for a test file not listed there is
 * ignored, and a test that was never listed is never selected.
 *
 * The answer
 * ----------
 * `runTest(testFile)` is the caller's runner — it may spawn `node --test`, or be a stub in a
 * test — and answers `{ ok, evidence }` for one test file, synchronously, the same shape a gate
 * answers. The gate calls it once for each affected test and passes when every one of them
 * passed. Every affected test is run, not only the ones up to the first failure, so the evidence
 * of a failing gate names every test that failed in that run; the task still stops at the gate.
 * A runner that throws is a failed test, not a crashed gate: the throw is caught and reported as
 * `fail <testFile>: threw: <message>`, because a test that cannot answer has not passed.
 *
 * Evidence is one short line per affected test:
 *
 *   no affected tests                                 — the change reaches no test
 *   pass tests/gates/affected-tests.test.ts           — the test passed with no evidence of its own
 *   pass tests/gates/affected-tests.test.ts: 3 cases  — passed, with the runner's evidence
 *   fail tests/gates/affected-tests.test.ts: E4004    — one line per evidence entry of a failure
 *   fail tests/gates/affected-tests.test.ts           — failed, the runner gave no evidence
 *
 * "No affected tests" is a pass with evidence rather than a silent pass: a gate that ran nothing
 * says so, so a reader of the report can tell "nothing to run" from "ran and passed".
 *
 *     const gate = createAffectedTestsGate({
 *       changedFiles: ["src/gates/runner.ts"],
 *       testFiles: ["tests/gates/runner.test.ts", "tests/frontend/lexer.test.ts"],
 *       testSources: { "tests/gates/runner.test.ts": readFileSync(...), ... },
 *       runTest: (testFile) => runOneTestFile(testFile),
 *     });                                   // { name: "affected-tests", run }
 *     const report = runGates([compileGate, gate]);
 *
 * Known limits (recorded in the work package summary, not hidden here): the scan is a static
 * text scan, not a module resolver — an import built from a variable, a specifier that is not
 * relative (`"setuc"`, `"node:test"`), and a re-export reached through a barrel are not
 * followed, and coverage is not transitive (a test that imports `src/a.ts`, which imports
 * `src/b.ts`, does not cover `src/b.ts`). Pass an explicit `coverage` map for those cases.
 */

import { posix } from "node:path";

import type { Gate, GateEvidence, GateOutcome } from "./runner.js";

/** The name of the affected-test gate in a report. */
export const AFFECTED_TESTS_GATE_NAME = "affected-tests";

/** The evidence of a gate that found nothing to run. */
export const NO_AFFECTED_TESTS_EVIDENCE = "no affected tests";

/** A coverage map: a test file (repo-relative path) to the source files it covers
 *  (repo-relative paths). A test file absent from the map falls back to its scanned imports. */
export type CoverageMap = Readonly<Record<string, readonly string[]>>;

/** What the caller's test runner answers for one test file: pass or fail, and its evidence. */
export type TestOutcome = GateOutcome;

/** Run one test file and answer pass or fail with evidence. Synchronous, like a gate's run. */
export type TestRunner = (testFile: string) => TestOutcome;

/** What the gate is built over, without the runner: enough to select the affected tests. */
export interface AffectedTestsQuery {
  /** The files the change touched, repo-relative. Any path is accepted — a source file, a test
   *  file, a doc — and a path no test covers selects nothing. */
  readonly changedFiles: readonly string[];
  /** Every test file the gate may select, repo-relative. The universe of tests: a test file not
   *  listed here is never selected, whatever the coverage says. */
  readonly testFiles: readonly string[];
  /** Explicit coverage: test file -> the source files it covers. Wins over the scan for the test
   *  files it names. */
  readonly coverage?: CoverageMap;
  /** Test file -> its text, scanned for static imports when the test has no explicit coverage
   *  entry. */
  readonly testSources?: Readonly<Record<string, string>>;
}

/** The gate's options: the query plus the runner it calls for each affected test. */
export interface AffectedTestsGateOptions extends AffectedTestsQuery {
  /** Run one test file. Called once per affected test, in `testFiles` order, on every run of the
   *  gate. */
  readonly runTest: TestRunner;
}

/** The outcome of one affected test in one run of the gate. */
export interface AffectedTestResult {
  /** The test file, normalized repo-relative. */
  readonly testFile: string;
  /** True when the runner answered `ok`. */
  readonly ok: boolean;
  /** The runner's evidence, or the throw it raised, as the gate recorded it. */
  readonly evidence: GateEvidence;
}

/** The answer of the affected-test gate: the pass/fail and evidence of a `GateOutcome`, plus the
 *  tests it selected and what each of them answered. */
export interface AffectedTestsGateResult extends GateOutcome {
  /** The affected test files, in the order `testFiles` gave them. Empty when the change reaches
   *  no test. */
  readonly affected: readonly string[];
  /** One result per affected test, in the same order. Empty when nothing was affected. */
  readonly results: readonly AffectedTestResult[];
}

/** The gate itself: a `Gate` whose run answers the fuller `AffectedTestsGateResult`, so a
 *  caller that holds the gate can read which tests it selected without calling the selector
 *  again. It is still a plain `Gate` for `runGates`. */
export interface AffectedTestsGate extends Gate {
  readonly run: () => AffectedTestsGateResult;
}

/** Normalize a repo-relative path: forward slashes, no `.` segments, no duplicate slashes. */
function normalizeRepoPath(path: string): string {
  return posix.normalize(path.replace(/\\/g, "/"));
}

/** The distinct strings of a list, in first-seen order. */
function unique(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** The message of whatever a test runner threw. A thrown non-Error is rendered with `String`. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The masked text of a source: its comments removed, and the content of every string literal
 *  replaced by a placeholder that names the string in `strings`. */
interface MaskedSource {
  readonly text: string;
  readonly strings: readonly string[];
}

/** The placeholder that stands for the content of string `index` in masked text. NUL cannot
 *  occur in a TypeScript source, so a placeholder is never mistaken for code. */
function placeholderOf(index: number): string {
  return `\u0000${index}\u0000`;
}

/** Mask a TypeScript source for the import scan: drop the comments and replace the content of
 *  every string literal with a placeholder, keeping the quotes and the line structure.
 *
 *  The scan needs both halves. A commented-out import must not count as coverage — a test that
 *  says `// import { x } from "../../src/x.js"` does not cover `src/x.ts` — and a `//` inside a
 *  string is not a comment. And the text inside a string is text, not code: a test that holds
 *  the source of another test in a template literal, or a string that spells an import, must not
 *  be read as an import of the test itself. Masking gives the patterns code to match and nothing
 *  else, and the placeholders carry the specifiers back out. A template literal is masked whole,
 *  `${...}` included: an import inside an interpolation is not coverage either. */
function maskSource(source: string): MaskedSource {
  const strings: string[] = [];
  let text = "";
  let i = 0;

  while (i < source.length) {
    const char = source[i] ?? "";
    const next = source[i + 1] ?? "";

    if (char === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") text += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      const quote = char;
      let content = "";
      i += 1;
      while (i < source.length) {
        const inner = source[i] ?? "";
        i += 1;
        if (inner === "\\") {
          const escaped = source[i] ?? "";
          content += inner + escaped;
          i += 1;
          continue;
        }
        if (inner === quote) break;
        content += inner;
      }
      strings.push(content);
      text += `${quote}${placeholderOf(strings.length - 1)}${quote}`;
      continue;
    }
    text += char;
    i += 1;
  }

  return { text, strings };
}

/** The specifiers a test source imports, in source order, deduplicated.
 *
 *  Four forms are read, all of them static and all of them on one statement:
 *
 *    - `import ... from "x"` and `export ... from "x"`, including `import type` and a
 *      multi-line `{ ... }` clause;
 *    - `import "x"` — the side-effect import;
 *    - `await import("x")` — a literal dynamic import.
 *
 *  The patterns run over the masked source, so a keyword in a comment or in a string is not an
 *  import. The text between the keyword and `from` may not contain a `;` or a quote, which is
 *  what stops one statement's keyword being paired with a later statement's specifier. Anything
 *  that is not a string literal (a computed specifier, `import.meta`) yields no specifier. */
export function testImportSpecifiers(source: string): readonly string[] {
  const masked = maskSource(source);
  const found: { readonly at: number; readonly specifier: string }[] = [];

  const fromClause = /\b(?:import|export)\s+(?:type\s+)?[^;'"]*?\bfrom\s*["']([^"']+)["']/g;
  const sideEffect = /\bimport\s*["']([^"']+)["']/g;
  const dynamic = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  const placeholder = /^\u0000(\d+)\u0000$/;

  for (const pattern of [fromClause, sideEffect, dynamic]) {
    for (const match of masked.text.matchAll(pattern)) {
      const captured = match[1];
      if (captured === undefined) continue;
      const at = placeholder.exec(captured);
      if (at === null) continue;
      const specifier = masked.strings[Number(at[1])];
      if (specifier === undefined) continue;
      found.push({ at: match.index, specifier });
    }
  }

  found.sort((left, right) => left.at - right.at);
  return unique(found.map((entry) => entry.specifier));
}

/** Resolve one import specifier of a test file to a repo-relative source path, or `null` when
 *  the specifier cannot name a repo file.
 *
 *  Only a relative specifier (`./`, `../`) is followed: `node:test`, `node:assert/strict` and a
 *  package name are outside the repo. The path is resolved against the test file's own
 *  directory, and a specifier that climbs out of the repo is `null` rather than a path that
 *  could match something outside. The repo's ESM convention is kept: an import ends in `.js` and
 *  the file on disk is the `.ts` beside it, so `.js` becomes `.ts`; `.mjs` becomes `.mts`. */
export function resolveTestImport(testFile: string, specifier: string): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const resolved = normalizeRepoPath(posix.join(posix.dirname(normalizeRepoPath(testFile)), specifier));
  if (resolved.startsWith("../") || resolved === "..") return null;
  if (resolved.endsWith(".js")) return `${resolved.slice(0, -3)}.ts`;
  if (resolved.endsWith(".mjs")) return `${resolved.slice(0, -4)}.mts`;
  return resolved;
}

/** The source files a test file covers by its own imports: the repo-relative paths its relative
 *  specifiers resolve to, in source order, deduplicated. */
export function scanTestCoverage(testFile: string, source: string): readonly string[] {
  const resolved: string[] = [];
  for (const specifier of testImportSpecifiers(source)) {
    const target = resolveTestImport(testFile, specifier);
    if (target !== null) resolved.push(target);
  }
  return unique(resolved);
}

/** Scan every test source into a coverage map: test file -> the source files it covers. A test
 *  with no relative import maps to an empty list, so its key is present and says "covers
 *  nothing". */
export function coverageFromTestSources(
  testSources: Readonly<Record<string, string>>,
): CoverageMap {
  const coverage: Record<string, readonly string[]> = {};
  for (const [testFile, source] of Object.entries(testSources)) {
    coverage[normalizeRepoPath(testFile)] = scanTestCoverage(testFile, source);
  }
  return coverage;
}

/** The coverage the gate uses, per listed test file: the explicit entry when there is one,
 *  otherwise the scan of the test's text, otherwise nothing. */
function effectiveCoverage(query: AffectedTestsQuery): ReadonlyMap<string, readonly string[]> {
  const explicit = new Map<string, readonly string[]>();
  for (const [testFile, sources] of Object.entries(query.coverage ?? {})) {
    explicit.set(normalizeRepoPath(testFile), sources.map(normalizeRepoPath));
  }
  const scanned = new Map<string, readonly string[]>();
  for (const [testFile, source] of Object.entries(query.testSources ?? {})) {
    scanned.set(normalizeRepoPath(testFile), scanTestCoverage(testFile, source));
  }

  const coverage = new Map<string, readonly string[]>();
  for (const testFile of query.testFiles.map(normalizeRepoPath)) {
    const explicitEntry = explicit.get(testFile);
    if (explicitEntry !== undefined) {
      coverage.set(testFile, explicitEntry);
      continue;
    }
    coverage.set(testFile, scanned.get(testFile) ?? []);
  }
  return coverage;
}

/** Select the tests a change affects: the listed test files that cover at least one changed file,
 *  or that are themselves changed.
 *
 *  The answer keeps the order of `testFiles` — the caller's order is the run order — and each
 *  listed test file appears at most once. A change to a path no test covers, or to a path that is
 *  not in the repo at all, selects nothing. */
export function selectAffectedTests(query: AffectedTestsQuery): readonly string[] {
  const changed = new Set(query.changedFiles.map(normalizeRepoPath));
  const coverage = effectiveCoverage(query);
  const tests = unique(query.testFiles.map(normalizeRepoPath));
  return tests.filter((testFile) => {
    if (changed.has(testFile)) return true;
    const sources = coverage.get(testFile) ?? [];
    return sources.some((source) => changed.has(source));
  });
}

/** Run the affected-test gate and answer pass or fail with the evidence.
 *
 *  The affected tests are selected, then `runTest` is called once for each of them, in order.
 *  The gate passes when every affected test passed — including the case where there were none,
 *  which answers `ok: true` with the evidence `["no affected tests"]`. A runner that throws is
 *  recorded as a failed test with the throw as its evidence. */
export function affectedTestsGateResult(
  options: AffectedTestsGateOptions,
): AffectedTestsGateResult {
  const affected = selectAffectedTests(options);

  if (affected.length === 0) {
    return { ok: true, evidence: [NO_AFFECTED_TESTS_EVIDENCE], affected: [], results: [] };
  }

  const results: AffectedTestResult[] = [];
  const evidence: string[] = [];
  let ok = true;

  for (const testFile of affected) {
    let outcome: TestOutcome;
    try {
      outcome = options.runTest(testFile);
    } catch (error) {
      outcome = { ok: false, evidence: [`threw: ${messageOf(error)}`] };
    }

    results.push({ testFile, ok: outcome.ok, evidence: outcome.evidence });
    if (outcome.ok) {
      const detail = outcome.evidence.length === 0 ? "" : `: ${outcome.evidence.join("; ")}`;
      evidence.push(`pass ${testFile}${detail}`);
      continue;
    }

    ok = false;
    if (outcome.evidence.length === 0) {
      evidence.push(`fail ${testFile}`);
    } else {
      for (const entry of outcome.evidence) evidence.push(`fail ${testFile}: ${entry}`);
    }
  }

  return { ok, evidence, affected, results };
}

/** Build the affected-test gate: a gate named `"affected-tests"` whose run answers
 *  `affectedTestsGateResult(options)`.
 *
 *  The gate is a pure function of the options it was built over except for the runner: each run
 *  selects the same tests and calls `runTest` for them again, so a gate run twice asks the same
 *  questions twice and sees whatever the runner answers the second time. */
export function createAffectedTestsGate(options: AffectedTestsGateOptions): AffectedTestsGate {
  return {
    name: AFFECTED_TESTS_GATE_NAME,
    run: (): AffectedTestsGateResult => affectedTestsGateResult(options),
  };
}
