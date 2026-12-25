/** GAP-4 acceptance test — the multi-target conformance runner.
 *
 * The fixture corpus under `tests/fixtures/conformance-multi/cases/` is ten cases in the WP-030
 * format: nine `run` cases taken from the core corpus (arithmetic, comparison, a function, an
 * `if`, a mutable binding, a `while` loop, `Option`, strings) and one `reject` case (an
 * unterminated string, E1001). Every one of them is a case the JavaScript backend and the Python
 * backend both compile and, for the run cases, both print what the expectation says — so the
 * fixture says something about two targets at once.
 *
 * Ten cases, not two hundred: the point of this test is the runner, and the whole corpus takes
 * about fifteen seconds to run on both targets. The test stays under a second.
 *
 * Sections of the test:
 *   1. the fixture inventory and the loader: the ten cases load in id order with no issue;
 *   2. the acceptance run, "conformance: multi-target runner": js and py run every case and pass,
 *      ts is reported compile-only with its reason and is never counted as a pass, the report is
 *      deterministic, and the reject case passes on both running targets;
 *   3. honesty about what was not run: a target with no backend is skipped with the reason, a
 *      missing python3 skips every py case with the reason, a case whose stdout differs fails on
 *      both targets, and a case the Python backend cannot emit is a py failure (E8971), not a
 *      skip and not a pass;
 *   4. the two renderers: the text report names every target and the failures, the markdown
 *      report has a table row per target, and both are stable across two runs.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadCorpus } from "../../src/conformance/corpus.js";
import {
  MULTI_TARGETS,
  MULTI_TARGET_BACKENDS,
  formatMultiTargetMarkdown,
  formatMultiTargetReport,
  probePython,
  runMultiTargetCases,
  runMultiTargetDirectory,
  type MultiTargetCaseResult,
  type MultiTargetReport,
  type TargetSummary,
} from "../../src/conformance/multi-target.js";

/** The compiled test runs from dist/tests/conformance, so the fixture is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "..", "..", "tests", "fixtures", "conformance-multi", "cases");

/** Every case id of the fixture corpus, in the order the loader returns them. */
const CASE_IDS = [
  "ari01-add",
  "ari06-prec-mul",
  "cmp01-lt",
  "e1001-unterminated-string-in-print",
  "fn03-two-args",
  "if01-true-branch",
  "let02-mut-assign",
  "loop01-while-count",
  "opt01-some-unwrap",
  "str01-concat",
];

/** The one reject case of the fixture. */
const REJECT_ID = "e1001-unterminated-string-in-print";

/** The summary of one target from a report. */
function summaryOf(report: MultiTargetReport, target: string): TargetSummary {
  const summary = report.targets.find((entry) => entry.target === target);
  assert.ok(summary !== undefined, `the report has no summary for target '${target}'`);
  return summary;
}

/** The result of one case on one target. */
function resultOf(
  report: MultiTargetReport,
  id: string,
  target: string,
): MultiTargetCaseResult {
  const result = report.results.find((entry) => entry.id === id && entry.target === target);
  assert.ok(result !== undefined, `the report has no result for '${id}' on '${target}'`);
  return result;
}

/** Write one case into a directory. */
function writeCase(directory: string, id: string, source: string, expectation: object): void {
  writeFileSync(join(directory, `${id}.setu`), source, "utf8");
  writeFileSync(join(directory, `${id}.expected.json`), JSON.stringify(expectation), "utf8");
}

/** Run `body` with a fresh temporary corpus directory, removed afterwards. */
function withTempCorpus(body: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "setu-multi-fixture-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** A struct program: the JavaScript backend emits it, the Python backend reports E8971. */
const STRUCT_SOURCE = `struct Point {
  x: int,
  y: int
}
let p = Point(1, 2)
print(p)
`;

test("conformance: multi-target runner", async (t) => {
  await t.test("the fixture loads: ten cases, nine run and one reject, in id order", () => {
    const corpus = loadCorpus(FIXTURE);
    assert.deepEqual(corpus.issues, []);
    assert.deepEqual(
      corpus.cases.map((entry) => entry.id),
      CASE_IDS,
    );
    assert.equal(corpus.cases.length, 10);
    assert.equal(corpus.cases.filter((entry) => entry.kind === "run").length, 9);
    const reject = corpus.cases.find((entry) => entry.id === REJECT_ID);
    assert.ok(reject !== undefined);
    assert.equal(reject.kind, "reject");
    assert.deepEqual(reject.expectDiagnostics, ["E1001"]);
    // The fixture is taken from a corpus written when js was the only target.
    for (const entry of corpus.cases) assert.deepEqual(entry.targets, ["js"]);
  });

  await t.test("the three registered targets: js and py run, ts is compile-only", () => {
    assert.deepEqual(MULTI_TARGETS, ["js", "py", "ts"]);
    assert.equal(MULTI_TARGET_BACKENDS["js"]?.mode, "run");
    assert.equal(MULTI_TARGET_BACKENDS["py"]?.mode, "run");
    assert.equal(MULTI_TARGET_BACKENDS["ts"]?.mode, "compile-only");
    assert.equal(MULTI_TARGET_BACKENDS["ts"]?.interpreter, null);
    assert.ok((MULTI_TARGET_BACKENDS["ts"]?.modeReason ?? "").includes("compile-only"));
  });

  await t.test("the acceptance run: js and py pass every case, ts is skipped with its reason", () => {
    const report = runMultiTargetDirectory(FIXTURE);
    const python = probePython();

    assert.deepEqual(report.issues, []);
    assert.equal(report.total, 10);
    assert.equal(report.results.length, 30, "one result per case and target");
    assert.deepEqual(
      report.targets.map((summary) => summary.target),
      ["js", "py", "ts"],
    );

    // js: the one target the single-target runner has, so it must be the same answer.
    const js = summaryOf(report, "js");
    assert.equal(js.mode, "run");
    assert.equal(js.cases, 10);
    assert.equal(js.ran, 10);
    assert.equal(js.passed, 10);
    assert.equal(js.failed, 0);
    assert.equal(js.skipped, 0);
    assert.equal(js.modeReason, null);
    assert.equal(js.ok, true);

    // py: runs when python3 exists, and every fixture case passes on it.
    const py = summaryOf(report, "py");
    assert.equal(py.mode, "run");
    assert.equal(py.cases, 10);
    if (python.available) {
      assert.equal(py.ran, 10);
      assert.equal(py.passed, 10);
      assert.equal(py.failed, 0);
      assert.equal(py.skipped, 0);
      assert.equal(py.modeReason, null);
      assert.equal(py.ok, true);
    } else {
      assert.equal(py.ran, 0);
      assert.equal(py.passed, 0, "a target that did not run has no passes");
      assert.equal(py.skipped, 10);
      assert.ok(py.modeReason !== null && py.modeReason.includes("python3"));
    }

    // ts: compile-only. The compile is judged, the run is not, and nothing is a pass.
    const ts = summaryOf(report, "ts");
    assert.equal(ts.mode, "compile-only");
    assert.equal(ts.cases, 10);
    assert.equal(ts.ran, 0);
    assert.equal(ts.passed, 0, "a compile-only target never reports a pass");
    assert.equal(ts.failed, 0);
    assert.equal(ts.skipped, 10);
    assert.ok(ts.modeReason !== null && ts.modeReason.includes("compile-only"));
    assert.equal(ts.skipReasons.length, 1);
    assert.equal(ts.skipReasons[0]?.cases, 10);
    assert.equal(ts.skipReasons[0]?.reason, ts.modeReason);

    for (const result of report.results.filter((entry) => entry.target === "ts")) {
      assert.equal(result.status, "skipped");
      assert.equal(result.outcome, "compile-only");
      assert.equal(result.reason, ts.modeReason);
      assert.deepEqual(result.failures, []);
      assert.equal(result.exitCode, null);
    }

    // No target failed, so the report is ok even though ts was skipped: a skip is not a failure
    // and it is not a pass either.
    assert.equal(report.ok, true);

    // The reject case is judged on the compile alone, so it passes on both running targets.
    for (const target of ["js", "py"]) {
      const result = resultOf(report, REJECT_ID, target);
      assert.equal(result.kind, "reject");
      if (target === "py" && !python.available) continue;
      assert.equal(result.outcome, "compile-error");
      assert.equal(result.status, "pass");
      assert.ok(result.diagnosticCodes.includes("E1001"));
      assert.equal(result.exitCode, null);
    }

    // A run case records what it printed, on both targets.
    const addJs = resultOf(report, "ari01-add", "js");
    assert.equal(addJs.outcome, "ran");
    assert.equal(addJs.status, "pass");
    assert.equal(addJs.stdout, "3");
    assert.equal(addJs.exitCode, 0);
    assert.deepEqual(addJs.declaredTargets, ["js"], "the case says js, and it still ran on py");
    if (python.available) {
      const addPy = resultOf(report, "ari01-add", "py");
      assert.equal(addPy.outcome, "ran");
      assert.equal(addPy.stdout, "3");
      assert.equal(addPy.exitCode, 0);
    }
  });

  await t.test("determinism: two runs over the same corpus give the same report", () => {
    const first = runMultiTargetDirectory(FIXTURE);
    const second = runMultiTargetDirectory(FIXTURE);
    assert.deepEqual(second, first);
    assert.equal(JSON.stringify(second), JSON.stringify(first));
    assert.equal(formatMultiTargetReport(second), formatMultiTargetReport(first));
    assert.equal(formatMultiTargetMarkdown(second), formatMultiTargetMarkdown(first));
    // No timestamps, no durations: nothing in the rendered report is a clock reading.
    assert.ok(!/\b\d{4}-\d{2}-\d{2}T\d{2}:/.test(formatMultiTargetReport(first)));
  });

  await t.test("a target with no backend is skipped with its reason, never counted as a pass", () => {
    const report = runMultiTargetDirectory(FIXTURE, { targets: ["js", "rust", "cobol"] });
    const rust = summaryOf(report, "rust");
    assert.equal(rust.mode, "unsupported");
    assert.equal(rust.cases, 10);
    assert.equal(rust.ran, 0);
    assert.equal(rust.passed, 0);
    assert.equal(rust.failed, 0);
    assert.equal(rust.skipped, 10);
    assert.equal(rust.skipReasons.length, 1);
    assert.ok(rust.skipReasons[0]?.reason.includes("no backend for target 'rust'"));
    for (const result of report.results.filter((entry) => entry.target === "rust")) {
      assert.equal(result.status, "skipped");
      assert.equal(result.outcome, "unsupported-target");
      assert.ok((result.reason ?? "").includes("no backend"));
    }
    const cobol = summaryOf(report, "cobol");
    assert.equal(cobol.mode, "unsupported");
    assert.equal(cobol.skipped, 10);
    // An unknown target is not a failure of the corpus: js still passes every case.
    assert.equal(summaryOf(report, "js").passed, 10);
    assert.equal(report.ok, true);
  });

  await t.test("a missing python3 skips every py case with the reason, and passes nothing", () => {
    // A python3 binary that cannot exist, so the probe fails the same way on every machine.
    const report = runMultiTargetDirectory(FIXTURE, {
      targets: ["js", "py"],
      pythonPath: "setu-no-such-python3",
    });
    const py = summaryOf(report, "py");
    assert.equal(py.mode, "run");
    assert.equal(py.cases, 10);
    assert.equal(py.ran, 0);
    assert.equal(py.passed, 0);
    assert.equal(py.failed, 0);
    assert.equal(py.skipped, 10);
    assert.ok(py.modeReason !== null && py.modeReason.includes("python3"));
    for (const result of report.results.filter((entry) => entry.target === "py")) {
      assert.equal(result.status, "skipped");
      assert.equal(result.outcome, "unavailable", "a run target with no interpreter is not compile-only");
      assert.equal(result.reason, py.modeReason);
      assert.ok((result.reason ?? "").includes("python3"));
    }
    // The js column is unaffected by the py skip.
    assert.equal(summaryOf(report, "js").passed, 10);
  });

  await t.test("a case that prints something else fails on both targets", () => {
    withTempCorpus((directory) => {
      writeCase(directory, "wrong-stdout", "print(1 + 2)\n", {
        id: "wrong-stdout",
        kind: "run",
        targets: ["js"],
        expectStdout: "4",
        expectExitCode: 0,
        expectDiagnostics: [],
      });
      const report = runMultiTargetDirectory(directory);
      const python = probePython();

      const js = summaryOf(report, "js");
      assert.equal(js.failed, 1);
      assert.equal(js.passed, 0);
      assert.equal(js.ok, false);
      assert.equal(report.ok, false);

      const jsResult = resultOf(report, "wrong-stdout", "js");
      assert.equal(jsResult.status, "fail");
      assert.equal(jsResult.outcome, "ran");
      assert.equal(jsResult.stdout, "3", "the run happened and its output is recorded");
      assert.ok(jsResult.failures.some((failure) => failure.includes("stdout differs")));
      assert.ok(jsResult.failures.some((failure) => failure.includes('expected "4"')));
      assert.equal(jsResult.reason, null);

      if (python.available) {
        const pyResult = resultOf(report, "wrong-stdout", "py");
        assert.equal(pyResult.status, "fail");
        assert.ok(pyResult.failures.some((failure) => failure.includes("stdout differs")));
        assert.equal(summaryOf(report, "py").failed, 1);
      }

      // ts is compile-only: the wrong expectation is not even reached, so it is a skip, not a pass.
      const ts = summaryOf(report, "ts");
      assert.equal(ts.passed, 0);
      assert.equal(ts.failed, 0);
      assert.equal(ts.skipped, 1);
    });
  });

  await t.test("a case the Python backend cannot emit is a py failure, not a skip", () => {
    withTempCorpus((directory) => {
      writeCase(directory, "struct-print", STRUCT_SOURCE, {
        id: "struct-print",
        kind: "run",
        targets: ["js"],
        expectStdout: "Point { x: 1, y: 2 }",
        expectExitCode: 0,
        expectDiagnostics: [],
      });
      const report = runMultiTargetDirectory(directory);
      const python = probePython();

      const js = summaryOf(report, "js");
      assert.equal(js.passed, 1, "the JavaScript backend emits the struct case");
      assert.equal(js.failed, 0);

      const ts = summaryOf(report, "ts");
      assert.equal(ts.skipped, 1);
      assert.equal(ts.passed, 0);

      if (python.available) {
        const py = summaryOf(report, "py");
        assert.equal(py.passed, 0);
        assert.equal(py.failed, 1, "the Python backend reports E8971: a failure, not a skip");
        assert.equal(py.skipped, 0);
        assert.deepEqual(py.diagnostics, ["E8971"]);
        const pyResult = resultOf(report, "struct-print", "py");
        assert.equal(pyResult.outcome, "compile-error");
        assert.equal(pyResult.status, "fail");
        assert.ok(pyResult.emissionDiagnosticCodes.includes("E8971"));
        assert.equal(pyResult.exitCode, null);
        assert.equal(report.ok, false);
      }
    });
  });

  await t.test("the renderers: a line per target, a table row per target, the failures named", () => {
    withTempCorpus((directory) => {
      writeCase(directory, "wrong-stdout", "print(1 + 2)\n", {
        id: "wrong-stdout",
        kind: "run",
        targets: ["js"],
        expectStdout: "4",
        expectExitCode: 0,
        expectDiagnostics: [],
      });
      const report = runMultiTargetDirectory(directory, { targets: ["js", "ts", "rust"] });
      const text = formatMultiTargetReport(report);
      const markdown = formatMultiTargetMarkdown(report);

      assert.ok(text.includes("target js"));
      assert.ok(text.includes("target ts"));
      assert.ok(text.includes("target rust"));
      assert.ok(text.includes("FAIL wrong-stdout [js]"));
      assert.ok(text.includes("skip ts: 1 case(s):"));
      assert.ok(text.includes("multi-target conformance: 1 case, 3 targets"));
      assert.ok(text.endsWith("\n"));

      const rows = markdown.split("\n").filter((line) => line.startsWith("| "));
      assert.equal(rows.length, 5, "a header, a separator, and one row per target");
      assert.ok(rows[0]?.includes("| target | mode | cases | ran | passed | failed | skipped |"));
      assert.ok(rows[2]?.startsWith("| js | run |"));
      assert.ok(rows[3]?.startsWith("| ts | compile-only |"));
      assert.ok(rows[4]?.startsWith("| rust | unsupported |"));
      assert.ok(markdown.includes("## Failures (1)"));
      assert.ok(markdown.includes("Result: not ok"));
    });
  });

  await t.test("runMultiTargetCases takes cases directly, without a directory", () => {
    const corpus = loadCorpus(FIXTURE);
    const report = runMultiTargetCases(corpus.cases, { targets: ["js"] });
    assert.equal(report.directory, null);
    assert.equal(report.total, 10);
    assert.deepEqual(report.issues, []);
    assert.equal(summaryOf(report, "js").passed, 10);
    assert.equal(report.results.length, 10);
  });
});
