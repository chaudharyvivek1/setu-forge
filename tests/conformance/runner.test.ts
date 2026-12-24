/** WP-030 acceptance test — the conformance corpus format and the runner.
 *
 * The corpus under `tests/fixtures/conformance/cases/` is seven cases in the format
 * `src/conformance/corpus.ts` defines: one `<id>.setu` and one `<id>.expected.json` per case.
 * The test loads it, runs it through the whole pipeline the compiler has (lex, parse, lower to
 * an AST, resolve names, type check, lower to HIR, emit JavaScript) and executes the emitted
 * JavaScript under node.
 *
 * A `run` case is judged on the module the backend emitted, so an analysis diagnostic (E30xx
 * from name resolution, E40xx from the type checker) is reported but never fails a run case; a
 * `reject` case is judged on the diagnostics of every pass, which is what lets it pin an E30xx
 * or E40xx code as its primary diagnostic.
 *
 * Sections of the test:
 *   1. the fixture inventory and the loader: the cases load in id order with no issue;
 *   2. the acceptance run, "conformance: runner and corpus format": every case passes, the
 *      counts are the expected ones, a case whose stdout differs fails, a case that fails to
 *      compile reports its diagnostic code, an unsupported target fails rather than passing, a
 *      divergence between two targets is reported, and two runs give the same report;
 *   3. the loader's own checks: a missing expectation, an orphan expectation, an unknown field
 *      and an id that disagrees with its file name are all issues, not silent skips;
 *   4. the compile step and the command line.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CONFORMANCE_USAGE, runConformanceCli } from "../../src/conformance/cli.js";
import {
  CASE_SUFFIX,
  EXPECTATION_SUFFIX,
  loadCorpus,
  parseExpectation,
  type ConformanceCase,
} from "../../src/conformance/corpus.js";
import {
  compileToJs,
  detectDivergence,
  formatReport,
  runCorpus,
  runCorpusDirectory,
  SUPPORTED_TARGETS,
  type TargetResult,
} from "../../src/conformance/runner.js";

/** The compiled test runs from dist/tests/conformance, so the corpus is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(here, "..", "..", "..", "tests", "fixtures", "conformance", "cases");

/** Every case id of the fixture corpus, in the order the loader returns them. */
const CASE_IDS = [
  "01-arithmetic",
  "02-option-result",
  "03-strings",
  "04-uncaught-throw",
  "05-reject-unsupported",
  "06-reject-syntax",
  "07-target-specific",
];

/** The ids the fixture corpus expects to be `reject` cases. */
const REJECT_IDS = ["05-reject-unsupported", "06-reject-syntax"];

/** A fresh temporary directory, for the corpora the test builds itself. */
function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "setu-conformance-test-"));
}

/** Write a one-case corpus into a fresh temporary directory and return its path. */
function oneCaseCorpus(id: string, source: string, expectation: unknown): string {
  const directory = tempDirectory();
  writeFileSync(join(directory, `${id}${CASE_SUFFIX}`), source, "utf8");
  writeFileSync(
    join(directory, `${id}${EXPECTATION_SUFFIX}`),
    typeof expectation === "string" ? expectation : JSON.stringify(expectation, null, 2),
    "utf8",
  );
  return directory;
}

/** The source of a fixture case, read through the loader. */
function fixtureCase(id: string): ConformanceCase {
  const loaded = loadCorpus(CORPUS);
  const found = loaded.cases.find((entry) => entry.id === id);
  assert.ok(found !== undefined, `the corpus must hold the case ${id}`);
  return found;
}

/** A synthetic target result, for the divergence check. */
function targetResult(overrides: Partial<TargetResult> & { target: string }): TargetResult {
  return {
    outcome: "ran",
    status: "pass",
    failures: [],
    stdout: "",
    exitCode: 0,
    diagnosticCodes: [],
    emissionDiagnosticCodes: [],
    ...overrides,
  };
}

// ---- 1. the fixture inventory and the loader ------------------------------------------------

test("conformance: the fixture corpus is one source and one expectation per case", () => {
  const names = readdirSync(CORPUS).sort();
  const sources = names.filter((name) => name.endsWith(CASE_SUFFIX));
  const expectations = names.filter((name) => name.endsWith(EXPECTATION_SUFFIX));

  assert.deepEqual(
    sources.map((name) => name.slice(0, -CASE_SUFFIX.length)),
    CASE_IDS,
    "every case has a source file named after its id",
  );
  assert.deepEqual(
    expectations.map((name) => name.slice(0, -EXPECTATION_SUFFIX.length)),
    CASE_IDS,
    "every case has an expectation file named after its id",
  );
  assert.ok(CASE_IDS.length >= 5 && CASE_IDS.length <= 8, "the corpus holds five to eight cases");

  const loaded = loadCorpus(CORPUS);
  assert.deepEqual(loaded.issues, [], "the fixture corpus must load with no issue");
  assert.deepEqual(
    loaded.cases.map((entry) => entry.id),
    CASE_IDS,
    "the loader returns the cases in ascending id order",
  );
  for (const entry of loaded.cases) {
    assert.ok(entry.source.length > 0, `${entry.id} must have source text`);
    assert.ok(entry.targets.length > 0, `${entry.id} must name at least one target`);
    assert.equal(entry.kind, REJECT_IDS.includes(entry.id) ? "reject" : "run", `${entry.id} kind`);
  }
  assert.deepEqual(
    fixtureCase("07-target-specific").targets,
    ["js"],
    "the target-specific flag is the case's targets list",
  );
});

// ---- 2. the acceptance run -------------------------------------------------------------------

test("conformance: runner and corpus format", async (t) => {
  const report = runCorpusDirectory(CORPUS);

  await t.test("the whole corpus passes and the counts are the expected ones", () => {
    assert.deepEqual(report.issues, []);
    assert.equal(report.directory, CORPUS);
    assert.equal(report.total, CASE_IDS.length);
    assert.equal(report.passed, CASE_IDS.length);
    assert.equal(report.failed, 0);
    assert.deepEqual(report.divergences, []);
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.results.map((result) => result.id),
      CASE_IDS,
    );
    for (const result of report.results) {
      assert.equal(result.status, "pass", `${result.id} must pass: ${result.failures.join("; ")}`);
      assert.deepEqual(result.failures, []);
      assert.deepEqual(
        result.targets.map((target) => target.target),
        ["js"],
        `${result.id} runs on the JavaScript target`,
      );
    }
  });

  await t.test("a run case reports the stdout and the exit code it observed", () => {
    const arithmetic = report.results.find((result) => result.id === "01-arithmetic");
    assert.ok(arithmetic !== undefined);
    const target = arithmetic.targets[0];
    assert.ok(target !== undefined);
    assert.equal(target.outcome, "ran");
    assert.equal(target.stdout, "45\nnegative\nzero\npositive");
    assert.equal(target.exitCode, 0);
    assert.deepEqual(target.emissionDiagnosticCodes, [], "no pass that gates emission reported");
    // The analysis passes do run on a run case and their codes are reported here; this fixture
    // predates them, so the codes are pinned only as "analysis only, never a failure".
    assert.deepEqual(
      target.diagnosticCodes.filter((code) => !/^E[34]/.test(code)),
      [],
      "only the analysis passes report on the run fixture",
    );

    const thrown = report.results.find((result) => result.id === "04-uncaught-throw");
    assert.ok(thrown !== undefined);
    assert.equal(thrown.status, "pass", "an expected non-zero exit code is a pass");
    assert.equal(thrown.targets[0]?.exitCode, 1);
    assert.equal(thrown.targets[0]?.stdout, "before");
  });

  await t.test("a corpus case that fails to compile reports its diagnostic code", () => {
    const unsupported = report.results.find((result) => result.id === "05-reject-unsupported");
    assert.ok(unsupported !== undefined);
    assert.equal(unsupported.kind, "reject");
    assert.equal(unsupported.status, "pass");
    assert.ok(
      unsupported.diagnosticCodes.includes("E8902"),
      `the case must report E8902, reported [${unsupported.diagnosticCodes.join(", ")}]`,
    );
    assert.equal(unsupported.targets[0]?.outcome, "compile-error");
    assert.equal(unsupported.targets[0]?.stdout, "", "a rejected case is never executed");
    assert.equal(unsupported.targets[0]?.exitCode, null);

    const syntax = report.results.find((result) => result.id === "06-reject-syntax");
    assert.ok(syntax !== undefined);
    assert.equal(syntax.status, "pass");
    assert.equal(
      syntax.diagnosticCodes[0],
      "E2002",
      "the primary diagnostic of the syntax case is named first",
    );
    assert.ok(syntax.diagnosticCodes.length > 1, "the parser cascade behind it is reported too");
  });

  await t.test("a case whose stdout differs is reported as a failure", () => {
    const arithmetic = fixtureCase("01-arithmetic");
    const directory = oneCaseCorpus("01-arithmetic", arithmetic.source, {
      id: "01-arithmetic",
      kind: "run",
      expectStdout: "45\nnegative\nzero\npositive\nbut one line more",
      expectExitCode: 0,
    });
    const failing = runCorpusDirectory(directory);

    assert.equal(failing.total, 1);
    assert.equal(failing.passed, 0);
    assert.equal(failing.failed, 1);
    assert.equal(failing.ok, false);
    const result = failing.results[0];
    assert.ok(result !== undefined);
    assert.equal(result.status, "fail");
    assert.equal(result.failures.length, 1, `one failure: ${result.failures.join("; ")}`);
    assert.match(result.failures[0] ?? "", /stdout differs/);
    assert.match(result.failures[0] ?? "", /expected "45\\nnegative\\nzero\\npositive\\nbut one line more"/);
    assert.match(formatReport(failing), /^FAIL 01-arithmetic: /m);
  });

  await t.test("a case whose exit code differs is reported as a failure", () => {
    const thrown = fixtureCase("04-uncaught-throw");
    const directory = oneCaseCorpus("04-uncaught-throw", thrown.source, {
      id: "04-uncaught-throw",
      kind: "run",
      expectStdout: "before",
      expectExitCode: 0,
    });
    const failing = runCorpusDirectory(directory);
    assert.equal(failing.failed, 1);
    assert.match(failing.results[0]?.failures[0] ?? "", /exit code differs: expected 0, got 1/);
  });

  await t.test("a reject case whose expectation names the wrong code fails", () => {
    const unsupported = fixtureCase("05-reject-unsupported");
    const directory = oneCaseCorpus("05-reject-unsupported", unsupported.source, {
      id: "05-reject-unsupported",
      kind: "reject",
      expectDiagnostics: ["E9999"],
    });
    const failing = runCorpusDirectory(directory);
    assert.equal(failing.failed, 1);
    const failures = failing.results[0]?.failures.join("; ") ?? "";
    assert.match(failures, /expected diagnostic E9999 was not reported/);
    assert.match(failures, /E8902/);
  });

  await t.test("a case that names a target with no backend fails instead of passing", () => {
    const arithmetic = fixtureCase("01-arithmetic");
    const directory = oneCaseCorpus("01-arithmetic", arithmetic.source, {
      id: "01-arithmetic",
      kind: "run",
      targets: ["js", "py"],
      expectStdout: "45\nnegative\nzero\npositive",
      expectExitCode: 0,
    });
    const failing = runCorpusDirectory(directory);
    assert.equal(failing.failed, 1);
    const result = failing.results[0];
    assert.ok(result !== undefined);
    assert.equal(result.status, "fail");
    assert.deepEqual(
      result.targets.map((target) => target.target),
      ["js", "py"],
    );
    assert.equal(result.targets[0]?.status, "pass");
    assert.equal(result.targets[1]?.outcome, "unsupported-target");
    assert.equal(result.targets[1]?.status, "fail");
    assert.match(result.failures.join("; "), /target 'py' has no backend/);
    assert.ok(SUPPORTED_TARGETS.includes("js"), "the JavaScript target has a backend");
    assert.ok(!SUPPORTED_TARGETS.includes("py"), "no Python backend exists in this build");
  });

  await t.test("a divergence between two targets is reported", () => {
    const agreeing = detectDivergence("case", [
      targetResult({ target: "js", stdout: "1\n" }),
      targetResult({ target: "py", stdout: "1" }),
    ]);
    assert.equal(agreeing, null, "the same stdout on two targets is no divergence");

    const single = detectDivergence("case", [targetResult({ target: "js", stdout: "1" })]);
    assert.equal(single, null, "one target cannot diverge from itself");

    const differing = detectDivergence("case", [
      targetResult({ target: "js", stdout: "1\n" }),
      targetResult({ target: "py", stdout: "2\n" }),
    ]);
    assert.ok(differing !== null, "different stdout on two targets is a divergence");
    assert.equal(differing.id, "case");
    assert.deepEqual(differing.targets, ["js", "py"]);
    assert.match(differing.detail, /js gives stdout "1" and exit code 0 but py gives stdout "2"/);

    const exitCode = detectDivergence("case", [
      targetResult({ target: "js", exitCode: 0 }),
      targetResult({ target: "py", exitCode: 1 }),
    ]);
    assert.ok(exitCode !== null, "different exit codes on two targets is a divergence");

    const diagnostics = detectDivergence("case", [
      targetResult({ target: "js", outcome: "compile-error", exitCode: null, diagnosticCodes: ["E8902"] }),
      targetResult({ target: "py", outcome: "compile-error", exitCode: null, diagnosticCodes: ["E2001"] }),
    ]);
    assert.ok(diagnostics !== null, "different diagnostic codes on two targets is a divergence");
  });

  await t.test("the report is the same for two runs over the same corpus", () => {
    const first = runCorpusDirectory(CORPUS);
    const second = runCorpusDirectory(CORPUS);
    assert.deepEqual(second, first);
    assert.equal(formatReport(second), formatReport(first));
  });
});

// ---- 3. the loader's own checks ---------------------------------------------------------------

test("conformance: the loader reports a malformed corpus instead of skipping it", () => {
  const source = "print(1)\n";

  const missing = tempDirectory();
  writeFileSync(join(missing, `lonely${CASE_SUFFIX}`), source, "utf8");
  const missingLoaded = loadCorpus(missing);
  assert.deepEqual(missingLoaded.cases, []);
  assert.equal(missingLoaded.issues.length, 1);
  assert.equal(missingLoaded.issues[0]?.file, `lonely${CASE_SUFFIX}`);
  assert.match(missingLoaded.issues[0]?.message ?? "", /no expectation file/);

  const orphan = tempDirectory();
  writeFileSync(join(orphan, `ghost${EXPECTATION_SUFFIX}`), JSON.stringify({ id: "ghost", kind: "run" }), "utf8");
  const orphanLoaded = loadCorpus(orphan);
  assert.deepEqual(orphanLoaded.cases, []);
  assert.match(orphanLoaded.issues[0]?.message ?? "", /no case file/);

  const typo = oneCaseCorpus("01-arithmetic", source, {
    id: "01-arithmetic",
    kind: "run",
    expectStdOut: "1",
  });
  const typoLoaded = loadCorpus(typo);
  assert.deepEqual(typoLoaded.cases, []);
  assert.match(typoLoaded.issues.map((issue) => issue.message).join("; "), /unknown field 'expectStdOut'/);

  const renamed = oneCaseCorpus("01-arithmetic", source, { id: "02-arithmetic", kind: "run" });
  const renamedLoaded = loadCorpus(renamed);
  assert.deepEqual(renamedLoaded.cases, []);
  assert.match(
    renamedLoaded.issues.map((issue) => issue.message).join("; "),
    /'id' is '02-arithmetic' but the case file is '01-arithmetic\.setu'/,
  );

  const notJson = oneCaseCorpus("01-arithmetic", source, "{ this is not json");
  const notJsonLoaded = loadCorpus(notJson);
  assert.deepEqual(notJsonLoaded.cases, []);
  assert.match(notJsonLoaded.issues[0]?.message ?? "", /not valid JSON/);

  const unreadable = loadCorpus(join(tempDirectory(), "no-such-directory"));
  assert.deepEqual(unreadable.cases, []);
  assert.match(unreadable.issues[0]?.message ?? "", /cannot read the corpus directory/);

  // The runner counts a corpus issue as a failure: the report is not ok with nothing run.
  const report = runCorpusDirectory(missing);
  assert.equal(report.total, 0);
  assert.equal(report.ok, false);
  assert.match(formatReport(report), /^ISSUE lonely\.setu: /m);
});

test("conformance: the expectation defaults and the kind rules", () => {
  const defaults = parseExpectation(JSON.stringify({ id: "c", kind: "run" }), "c");
  assert.deepEqual(defaults.issues, []);
  assert.deepEqual(defaults.expectation, {
    id: "c",
    kind: "run",
    targets: ["js"],
    expectStdout: "",
    expectExitCode: 0,
    expectDiagnostics: [],
  });

  const rejectWithStdout = parseExpectation(
    JSON.stringify({ id: "c", kind: "reject", expectStdout: "1", expectExitCode: 2 }),
    "c",
  );
  assert.equal(rejectWithStdout.expectation, null);
  assert.equal(rejectWithStdout.issues.length, 2);

  const runWithDiagnostics = parseExpectation(
    JSON.stringify({ id: "c", kind: "run", expectDiagnostics: ["E8902"] }),
    "c",
  );
  assert.equal(runWithDiagnostics.expectation, null);
  assert.match(runWithDiagnostics.issues[0] ?? "", /'expectDiagnostics' must be empty/);

  const badKind = parseExpectation(JSON.stringify({ id: "c", kind: "maybe" }), "c");
  assert.equal(badKind.expectation, null);
  assert.match(badKind.issues[0] ?? "", /'kind' is required/);

  const badExit = parseExpectation(
    JSON.stringify({ id: "c", kind: "run", expectExitCode: -1 }),
    "c",
  );
  assert.equal(badExit.expectation, null);
  assert.match(badExit.issues[0] ?? "", /'expectExitCode' must be a non-negative integer/);

  const noTargets = parseExpectation(
    JSON.stringify({ id: "c", kind: "run", targets: [] }),
    "c",
  );
  assert.equal(noTargets.expectation, null);
  assert.match(noTargets.issues[0] ?? "", /'targets' must name at least one target/);
});

// ---- 4. the compile step and the command line -------------------------------------------------

test("conformance: the compile step is the pipeline the compiler has today", () => {
  const clean = compileToJs("print(1 + 2)\n");
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.diagnosticCodes, []);
  assert.deepEqual(clean.diagnostics, []);
  assert.ok(clean.code.includes("print(1 + 2);"), "the emitted JavaScript is the module's text");

  const unsupported = compileToJs(fixtureCase("05-reject-unsupported").source);
  assert.equal(unsupported.ok, false);
  assert.deepEqual(unsupported.diagnosticCodes, ["E8902"]);
  assert.equal(unsupported.diagnostics[0]?.severity, "error");

  const syntax = compileToJs(fixtureCase("06-reject-syntax").source);
  assert.equal(syntax.ok, false);
  assert.equal(syntax.diagnosticCodes[0], "E2002");

  // The analysis passes run between the CST lowering and the HIR lowering: a source the lexer,
  // the parser and the lowering accept reports the name-resolution or type-checker code as its
  // primary diagnostic, and the backend still emits a module (the analysis does not gate
  // emission — see the module comment in `src/conformance/runner.ts`).
  const unresolved = compileToJs("let total = missing\nprint(total)\n");
  assert.equal(unresolved.ok, false);
  assert.deepEqual(unresolved.diagnosticCodes, ["E3001"]);
  assert.deepEqual(unresolved.emissionDiagnosticCodes, [], "nothing gated emission");
  assert.equal(unresolved.emitted, true, "the backend still emitted a module");

  const mistyped = compileToJs('fn main() -> int {\n  let count: int = "three"\n  count\n}\n');
  assert.equal(mistyped.ok, false);
  assert.deepEqual(mistyped.diagnosticCodes, ["E4001"]);
  assert.deepEqual(mistyped.analysisDiagnosticCodes, ["E4001"]);
  assert.deepEqual(mistyped.emissionDiagnosticCodes, []);
  assert.equal(mistyped.emitted, true);

  const twice = compileToJs("print(1 + 2)\n");
  assert.deepEqual(twice, clean, "the compile is a pure function of the source");
});

test("conformance: the runner is usable from code and from the command line", () => {
  const cases = loadCorpus(CORPUS).cases;
  const fromCases = runCorpus(cases);
  assert.equal(fromCases.directory, null);
  assert.equal(fromCases.total, CASE_IDS.length);
  assert.equal(fromCases.passed, CASE_IDS.length);
  assert.equal(fromCases.ok, true);
  assert.equal(formatReport(fromCases), formatReport(runCorpusDirectory(CORPUS)));

  const text = runConformanceCli([CORPUS]);
  assert.equal(text.code, 0);
  assert.equal(text.stderr, "");
  assert.equal(text.stdout, formatReport(fromCases));
  assert.match(text.stdout, /^ok {3}01-arithmetic$/m);
  assert.match(
    text.stdout,
    /^conformance: 7 cases, 7 passed, 0 failed, 0 divergent, 0 corpus issues$/m,
  );

  const json = runConformanceCli([CORPUS, "--json"]);
  assert.equal(json.code, 0);
  const parsed = JSON.parse(json.stdout) as { ok: boolean; total: number };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.total, CASE_IDS.length);

  const usage = runConformanceCli([]);
  assert.equal(usage.code, 2);
  assert.equal(usage.stdout, CONFORMANCE_USAGE);

  const unknown = runConformanceCli([CORPUS, "--frobnicate"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /unknown option '--frobnicate'/);

  const failing = oneCaseCorpus("01-arithmetic", "print(1)\n", {
    id: "01-arithmetic",
    kind: "run",
    expectStdout: "2",
  });
  const failed = runConformanceCli([failing]);
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /^FAIL 01-arithmetic: js: stdout differs/m);
});
