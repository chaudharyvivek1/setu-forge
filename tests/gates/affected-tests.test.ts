/** WP-119 acceptance test — the affected-test gate.
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one."
 *
 * Sections:
 *   1. "gates: affected-test gate" — the acceptance test: a change to a source file selects the
 *      tests that import it, the gate fails when one of them fails, an unrelated change selects
 *      nothing and passes, and an explicit coverage map selects a test the scan cannot see;
 *   2. the import scan: the four import forms, comments, deduplication, resolution and the
 *      `.js` -> `.ts` convention of the repo;
 *   3. selection: a changed test file affects itself, paths are normalized, the explicit map wins
 *      over the scan, `testFiles` is the universe, the order is the order given;
 *   4. the gate's answer: evidence per test, a runner that throws, every affected test run, the
 *      gate run twice, and the gate inside `runGates`;
 *   5. the report text.
 *
 * The fixtures live in tests/fixtures/gates-affected/: three test sources as text
 * (`alpha.test.ts.txt` imports `../../src/alpha.js`, `beta.test.ts.txt` imports
 * `../../src/beta.js`, `shared.test.ts.txt` covers five modules through five import forms and
 * mentions two more only inside comments) and `coverage.json`, an explicit map for a fourth test.
 * The paths the tests use for them are `tests/gates/*.test.ts`, so `../../src/...` resolves the
 * way a real test's import does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AFFECTED_TESTS_GATE_NAME,
  NO_AFFECTED_TESTS_EVIDENCE,
  affectedTestsGateResult,
  coverageFromTestSources,
  createAffectedTestsGate,
  resolveTestImport,
  scanTestCoverage,
  selectAffectedTests,
  testImportSpecifiers,
  type CoverageMap,
  type TestRunner,
} from "../../process/gates/affected-tests.js";
import { formatGateReport, runGates, type Gate, type GateOutcome } from "../../process/gates/runner.js";

/** The compiled test runs from dist/tests/gates, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "gates-affected");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The three test sources as text, keyed by the repo-relative path a test would have. */
const TEST_SOURCES: Readonly<Record<string, string>> = {
  "tests/gates/alpha.test.ts": fixture("alpha.test.ts.txt"),
  "tests/gates/beta.test.ts": fixture("beta.test.ts.txt"),
  "tests/gates/shared.test.ts": fixture("shared.test.ts.txt"),
};

/** The explicit coverage map of the fixture: `tests/gates/gamma.test.ts` covers `src/gamma.ts`
 *  by declaration, not by an import its text shows. */
const EXPLICIT_COVERAGE: CoverageMap = JSON.parse(fixture("coverage.json")) as CoverageMap;

/** The four tests the acceptance test considers, in the order they would run. */
const TEST_FILES: readonly string[] = [
  "tests/gates/alpha.test.ts",
  "tests/gates/beta.test.ts",
  "tests/gates/shared.test.ts",
  "tests/gates/gamma.test.ts",
];

/** A runner that answers per test file from a table, records every call, and answers pass for a
 *  test the table does not name. */
function recordingRunner(
  answers: Readonly<Record<string, GateOutcome>> = {},
): { readonly runTest: TestRunner; readonly calls: string[] } {
  const calls: string[] = [];
  const runTest: TestRunner = (testFile) => {
    calls.push(testFile);
    return answers[testFile] ?? { ok: true, evidence: [] };
  };
  return { runTest, calls };
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("gates: affected-test gate", () => {
  const base = {
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
  };

  // A change to src/alpha.ts selects the test that imports it: alpha.test.ts, and no other.
  const alphaRunner = recordingRunner();
  const alphaGate = createAffectedTestsGate({
    ...base,
    changedFiles: ["src/alpha.ts"],
    runTest: alphaRunner.runTest,
  });
  assert.equal(alphaGate.name, AFFECTED_TESTS_GATE_NAME);
  const alphaResult = alphaGate.run();
  assert.deepEqual(alphaResult.affected, ["tests/gates/alpha.test.ts"]);
  assert.equal(alphaResult.ok, true);
  assert.deepEqual(alphaResult.evidence, ["pass tests/gates/alpha.test.ts"]);
  assert.deepEqual(alphaResult.results, [
    { testFile: "tests/gates/alpha.test.ts", ok: true, evidence: [] },
  ]);
  assert.deepEqual(alphaRunner.calls, ["tests/gates/alpha.test.ts"]);

  // A change to src/index.ts reaches the test that imports the barrel through a multi-line
  // import clause — shared.test.ts — and not beta.test.ts, which imports src/beta.ts alone.
  const barrelRunner = recordingRunner();
  const barrelResult = affectedTestsGateResult({
    ...base,
    changedFiles: ["src/index.ts"],
    runTest: barrelRunner.runTest,
  });
  assert.deepEqual(barrelResult.affected, ["tests/gates/shared.test.ts"]);
  assert.equal(barrelResult.ok, true);
  assert.deepEqual(barrelRunner.calls, ["tests/gates/shared.test.ts"]);

  // The gate fails when one of the selected tests fails, and the evidence names it and says why.
  const failing = recordingRunner({
    "tests/gates/shared.test.ts": { ok: false, evidence: ["2 cases failed"] },
  });
  const betaResult = createAffectedTestsGate({
    ...base,
    changedFiles: ["src/beta.ts", "src/index.ts"],
    runTest: failing.runTest,
  }).run();
  assert.equal(betaResult.ok, false);
  assert.deepEqual(failing.calls, ["tests/gates/beta.test.ts", "tests/gates/shared.test.ts"]);
  assert.deepEqual(betaResult.affected, ["tests/gates/beta.test.ts", "tests/gates/shared.test.ts"]);
  assert.deepEqual(betaResult.evidence, [
    "pass tests/gates/beta.test.ts",
    "fail tests/gates/shared.test.ts: 2 cases failed",
  ]);

  // An unrelated change — a plan page — selects nothing, runs nothing, and passes with evidence.
  const untouched = recordingRunner();
  const docResult = createAffectedTestsGate({
    ...base,
    changedFiles: ["docs/setu-plan/11-long-tasks/verification-gates.md"],
    runTest: untouched.runTest,
  }).run();
  assert.equal(docResult.ok, true);
  assert.deepEqual(docResult.affected, []);
  assert.deepEqual(docResult.evidence, [NO_AFFECTED_TESTS_EVIDENCE]);
  assert.deepEqual(docResult.evidence, ["no affected tests"]);
  assert.deepEqual(docResult.results, []);
  assert.deepEqual(untouched.calls, []);

  // The explicit coverage map selects the test the scan cannot see: gamma.test.ts imports
  // nothing, so only the map can say it covers src/gamma.ts.
  const gammaRunner = recordingRunner({
    "tests/gates/gamma.test.ts": { ok: false, evidence: ["threw: ENOENT"] },
  });
  const gammaResult = createAffectedTestsGate({
    ...base,
    changedFiles: ["src/gamma.ts"],
    runTest: gammaRunner.runTest,
  }).run();
  assert.equal(gammaResult.ok, false);
  assert.deepEqual(gammaRunner.calls, ["tests/gates/gamma.test.ts"]);
  assert.deepEqual(gammaResult.evidence, ["fail tests/gates/gamma.test.ts: threw: ENOENT"]);
});

// ---- 2. the import scan ------------------------------------------------------------------------

test("gates: the affected-test scan reads the static imports of a test source", () => {
  assert.deepEqual(
    testImportSpecifiers(
      [
        'import assert from "node:assert/strict";',
        'import { a } from "../../src/a.js";',
        'import {',
        "  b,",
        "  c,",
        '} from "../../src/b.js";',
        'import type { T } from "../../src/t.js";',
        'import "../../src/side-effect.js";',
        'export { d } from "../../src/d.js";',
        'export * from "../../src/e.js";',
        'const late = await import("../../src/late.js");',
        'import { a2 } from "../../src/a.js";',
        "const text = 'import { x } from \"../../src/not-an-import.js\"';",
      ].join("\n"),
    ),
    [
      "node:assert/strict",
      "../../src/a.js",
      "../../src/b.js",
      "../../src/t.js",
      "../../src/side-effect.js",
      "../../src/d.js",
      "../../src/e.js",
      "../../src/late.js",
    ],
  );
});

test("gates: the affected-test scan ignores comments and does not read a specifier out of one", () => {
  assert.deepEqual(
    testImportSpecifiers(
      [
        'import { a } from "../../src/a.js";',
        '// import { gamma } from "../../src/gamma.js";',
        '/* import { delta } from "../../src/delta.js"; */',
        "/*",
        'import { epsilon } from "../../src/epsilon.js";',
        "*/",
        'const url = "https://example.invalid/import-from-nothing";',
        'import { z } from "../../src/z.js";',
      ].join("\n"),
    ),
    ["../../src/a.js", "../../src/z.js"],
  );
  // A `//` inside a string is not a comment: the import after it on the next line is still read.
  assert.deepEqual(
    testImportSpecifiers('const u = "a//b";\nimport { a } from "../../src/a.js";'),
    ["../../src/a.js"],
  );
  // Text inside a string or a template literal is text, not code: an import spelled there is
  // not an import of the test, and the import beside it still is.
  assert.deepEqual(
    scanTestCoverage(
      "tests/gates/x.test.ts",
      [
        'const held = \'import { a } from "../../src/held.js";\';',
        "const template = `import { b } from \"../../src/template.js\";`;",
        'import { c } from "../../src/real.js";',
      ].join("\n"),
    ),
    ["src/real.ts"],
  );
});

test("gates: the affected-test scan covers the gate tests of this repository", () => {
  // The scan over the repo's own gate tests, not a fixture: runner.test.ts imports the runner
  // and the compile gate; affected-tests.test.ts imports the affected-test gate and the runner.
  const REPO = join(here, "..", "..", "..");
  const gateTests = ["tests/gates/runner.test.ts", "tests/gates/affected-tests.test.ts"];
  const testSources: Record<string, string> = {};
  for (const testFile of gateTests) {
    testSources[testFile] = readFileSync(join(REPO, testFile), "utf8");
  }
  const query = { testFiles: gateTests, testSources };

  assert.deepEqual(scanTestCoverage("tests/gates/runner.test.ts", testSources["tests/gates/runner.test.ts"] ?? ""), [
    "process/gates/compile-gate.ts",
    "process/gates/runner.ts",
  ]);
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["process/gates/runner.ts"] }), gateTests);
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["process/gates/compile-gate.ts"] }), [
    "tests/gates/runner.test.ts",
  ]);
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["process/gates/affected-tests.ts"] }), [
    "tests/gates/affected-tests.test.ts",
  ]);
  // A change to the lexer reaches neither of them.
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["src/frontend/lexer.ts"] }), []);
});

test("gates: the affected-test scan resolves a relative specifier against the test file", () => {
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "../../process/gates/runner.js"), "process/gates/runner.ts");
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "../../process/gates/runner.ts"), "process/gates/runner.ts");
  assert.equal(resolveTestImport("tests/a/b/c.test.ts", "../../../src/x.js"), "src/x.ts");
  assert.equal(resolveTestImport("tests/a/b/c.test.ts", "../helper.js"), "tests/a/helper.ts");
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "../../src/x.mjs"), "src/x.mts");
  // Not repo files: a built-in, a package, an absolute path.
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "node:test"), null);
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "node:assert/strict"), null);
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "setuc"), null);
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "/src/x.js"), null);
  // A specifier that climbs out of the repo names no repo file.
  assert.equal(resolveTestImport("tests/gates/runner.test.ts", "../../../../src/x.js"), null);
});

test("gates: the affected-test scan turns test sources into a coverage map", () => {
  // shared.test.ts covers five modules by import; src/gamma.ts and src/delta.ts appear only in
  // comments and are not coverage.
  assert.deepEqual(scanTestCoverage("tests/gates/shared.test.ts", TEST_SOURCES["tests/gates/shared.test.ts"] ?? ""), [
    "src/index.ts",
    "src/options.ts",
    "src/register.ts",
    "src/reexport.ts",
    "src/dynamic.ts",
  ]);
  assert.deepEqual(
    scanTestCoverage("tests/gates/alpha.test.ts", TEST_SOURCES["tests/gates/alpha.test.ts"] ?? ""),
    ["src/alpha.ts"],
  );
  assert.deepEqual(scanTestCoverage("tests/gates/empty.test.ts", 'import "node:test";'), []);

  const coverage = coverageFromTestSources(TEST_SOURCES);
  assert.deepEqual(Object.keys(coverage), [
    "tests/gates/alpha.test.ts",
    "tests/gates/beta.test.ts",
    "tests/gates/shared.test.ts",
  ]);
  assert.deepEqual(coverage["tests/gates/alpha.test.ts"], ["src/alpha.ts"]);
});

// ---- 3. selection ------------------------------------------------------------------------------

test("gates: affected-test selection follows the coverage, the change and the test list", () => {
  const query = {
    changedFiles: ["src/alpha.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
  } as const;

  // A changed test file affects itself, even with no coverage of its own.
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["tests/gates/gamma.test.ts"] }), [
    "tests/gates/gamma.test.ts",
  ]);

  // Paths are normalized before they are compared: `./`, a backslash, a duplicate slash.
  for (const variant of ["./src/alpha.ts", "src\\alpha.ts", "src//alpha.ts", "src/./alpha.ts"]) {
    assert.deepEqual(selectAffectedTests({ ...query, changedFiles: [variant] }), [
      "tests/gates/alpha.test.ts",
    ]);
  }
  assert.deepEqual(
    selectAffectedTests({ ...query, changedFiles: ["./tests/gates/alpha.test.ts"] }),
    ["tests/gates/alpha.test.ts"],
  );

  // Several changed files select the union, in `testFiles` order, each test once.
  assert.deepEqual(
    selectAffectedTests({
      ...query,
      changedFiles: ["src/gamma.ts", "src/alpha.ts", "src/alpha.ts", "src/beta.ts"],
    }),
    [
      "tests/gates/alpha.test.ts",
      "tests/gates/beta.test.ts",
      "tests/gates/gamma.test.ts",
    ],
  );

  // A path nothing covers selects nothing; so does a path that is not in the repo.
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["src/unknown.ts"] }), []);
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: ["../outside/src/alpha.ts"] }), []);
  assert.deepEqual(selectAffectedTests({ ...query, changedFiles: [] }), []);

  // The order of the answer is the order of `testFiles`, not sorted and not the change order.
  assert.deepEqual(
    selectAffectedTests({
      ...query,
      changedFiles: ["src/alpha.ts", "src/beta.ts", "src/index.ts"],
      testFiles: ["tests/gates/shared.test.ts", "tests/gates/beta.test.ts", "tests/gates/alpha.test.ts"],
    }),
    [
      "tests/gates/shared.test.ts",
      "tests/gates/beta.test.ts",
      "tests/gates/alpha.test.ts",
    ],
  );
  // A test file listed twice is selected once.
  assert.deepEqual(
    selectAffectedTests({
      ...query,
      testFiles: ["tests/gates/alpha.test.ts", "tests/gates/alpha.test.ts"],
    }),
    ["tests/gates/alpha.test.ts"],
  );

  // `testFiles` is the universe: coverage for a test that is not listed selects nothing.
  assert.deepEqual(
    selectAffectedTests({
      ...query,
      changedFiles: ["src/gamma.ts"],
      testFiles: ["tests/gates/alpha.test.ts"],
    }),
    [],
  );
  assert.deepEqual(selectAffectedTests({ ...query, testFiles: [] }), []);

  // The explicit map wins over the scan: a test whose text imports src/alpha.ts but whose
  // explicit coverage says src/other.ts is not selected by a change to src/alpha.ts.
  assert.deepEqual(
    selectAffectedTests({
      changedFiles: ["src/alpha.ts"],
      testFiles: ["tests/gates/alpha.test.ts"],
      testSources: TEST_SOURCES,
      coverage: { "tests/gates/alpha.test.ts": ["src/other.ts"] },
    }),
    [],
  );
  // A test with neither an explicit entry nor a source covers only itself.
  assert.deepEqual(
    selectAffectedTests({
      changedFiles: ["src/alpha.ts"],
      testFiles: ["tests/gates/unscanned.test.ts"],
    }),
    [],
  );
  assert.deepEqual(
    selectAffectedTests({
      changedFiles: ["tests/gates/unscanned.test.ts"],
      testFiles: ["tests/gates/unscanned.test.ts"],
    }),
    ["tests/gates/unscanned.test.ts"],
  );
});

// ---- 4. the gate's answer ----------------------------------------------------------------------

test("gates: the affected-test gate runs each affected test once and reports each of them", () => {
  const runner = recordingRunner({
    "tests/gates/beta.test.ts": { ok: true, evidence: ["3 cases"] },
    "tests/gates/shared.test.ts": { ok: false, evidence: ["1 case failed", "E4004"] },
  });
  const gate = createAffectedTestsGate({
    changedFiles: ["src/beta.ts", "src/index.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
    runTest: runner.runTest,
  });

  const result = gate.run();
  assert.equal(result.ok, false);
  assert.deepEqual(runner.calls, ["tests/gates/beta.test.ts", "tests/gates/shared.test.ts"]);
  assert.deepEqual(result.affected, ["tests/gates/beta.test.ts", "tests/gates/shared.test.ts"]);
  // Every affected test ran, not only the ones before the first failure, and a failure has one
  // evidence line per entry the runner gave.
  assert.deepEqual(result.evidence, [
    "pass tests/gates/beta.test.ts: 3 cases",
    "fail tests/gates/shared.test.ts: 1 case failed",
    "fail tests/gates/shared.test.ts: E4004",
  ]);
  assert.deepEqual(result.results, [
    { testFile: "tests/gates/beta.test.ts", ok: true, evidence: ["3 cases"] },
    { testFile: "tests/gates/shared.test.ts", ok: false, evidence: ["1 case failed", "E4004"] },
  ]);

  // A run of the gate asks the runner again: the gate is not a cache of the first answer.
  runner.calls.length = 0;
  gate.run();
  assert.deepEqual(runner.calls, ["tests/gates/beta.test.ts", "tests/gates/shared.test.ts"]);
});

test("gates: a test runner that throws fails the affected-test gate", () => {
  const gate = createAffectedTestsGate({
    changedFiles: ["src/alpha.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
    runTest: () => {
      throw new Error("runner unavailable");
    },
  });
  const result = gate.run();
  assert.equal(result.ok, false);
  assert.deepEqual(result.evidence, ["fail tests/gates/alpha.test.ts: threw: runner unavailable"]);
  assert.deepEqual(result.results, [
    { testFile: "tests/gates/alpha.test.ts", ok: false, evidence: ["threw: runner unavailable"] },
  ]);

  // A thrown non-Error is rendered with String.
  const stringThrow = createAffectedTestsGate({
    changedFiles: ["src/alpha.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    runTest: () => {
      throw "boom";
    },
  }).run();
  assert.deepEqual(stringThrow.evidence, ["fail tests/gates/alpha.test.ts: threw: boom"]);
});

test("gates: a failing test with no evidence still names the test", () => {
  const result = createAffectedTestsGate({
    changedFiles: ["src/alpha.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    runTest: () => ({ ok: false, evidence: [] }),
  }).run();
  assert.equal(result.ok, false);
  assert.deepEqual(result.evidence, ["fail tests/gates/alpha.test.ts"]);
});

test("gates: the affected-test gate is a gate the runner can stop on", () => {
  const ran: string[] = [];
  const stub = (name: string, outcome: GateOutcome): Gate => ({
    name,
    run: () => {
      ran.push(name);
      return outcome;
    },
  });
  const failing = createAffectedTestsGate({
    changedFiles: ["src/beta.ts"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
    runTest: () => ({ ok: false, evidence: ["1 case failed"] }),
  });

  const report = runGates([stub("compile", { ok: true, evidence: [] }), failing, stub("review", { ok: true, evidence: [] })]);
  assert.equal(report.ok, false);
  assert.equal(report.failedGate, AFFECTED_TESTS_GATE_NAME);
  assert.deepEqual(ran, ["compile"]);
  assert.deepEqual(
    report.entries.map((entry) => [entry.name, entry.status]),
    [
      ["compile", "pass"],
      [AFFECTED_TESTS_GATE_NAME, "fail"],
      ["review", "not-run"],
    ],
  );
  assert.deepEqual(report.entries[1]?.evidence, [
    "fail tests/gates/beta.test.ts: 1 case failed",
  ]);

  // A gate with nothing affected passes the runner.
  const quiet = createAffectedTestsGate({
    changedFiles: ["docs/README.md"],
    testFiles: TEST_FILES,
    testSources: TEST_SOURCES,
    coverage: EXPLICIT_COVERAGE,
    runTest: () => ({ ok: true, evidence: [] }),
  });
  const green = runGates([quiet]);
  assert.equal(green.ok, true);
  assert.equal(green.failedGate, null);
  assert.deepEqual(green.entries[0]?.evidence, [NO_AFFECTED_TESTS_EVIDENCE]);
});

// ---- 5. the report text ------------------------------------------------------------------------

test("gates: the affected-test gate's evidence reads as a report line", () => {
  const report = runGates(
    [
      createAffectedTestsGate({
        changedFiles: ["src/beta.ts"],
        testFiles: TEST_FILES,
        testSources: TEST_SOURCES,
        coverage: EXPLICIT_COVERAGE,
        runTest: () => ({ ok: false, evidence: ["1 case failed"] }),
      }),
    ],
    { now: () => 0 },
  );
  assert.equal(
    formatGateReport(report),
    "affected-tests: fail (0.00 ms) [fail tests/gates/beta.test.ts: 1 case failed]",
  );
});
