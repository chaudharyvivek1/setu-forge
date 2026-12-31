/** WP-129 acceptance test — the 200-step long-task benchmark and its grader.
 *
 * Plan: LONG-028 / long-task-benchmark.md ("The benchmark task: 200 steps, 40 files, one feature
 * that touches three services, with two constraints (public API frozen, one function must stay
 * pure). It is scored on four numbers: the gate failure rate, the number of turns after the
 * first green test, the token cost, and the diff quality (ledger match and review verdict)"),
 * OVR-019 / measurement-plan.md ("a fixed task (200 steps, 40 files), a fixed grader and a fixed
 * baseline ... reported as four numbers"), OVR-015 / long-task-problem.md ("the gate failure rate
 * per step stays under 4%"), T-063 ("The 200-step task completes and is scored"), AGT-0100 /
 * long-task-benchmark-agent ("Owns the 200-step benchmark task and its grader"). Work package:
 * WP-129. WP-085 (`agent-task.ts`) owns the 40-turn task; this package owns the 200-step task:
 * the 40-file workspace, the 200 scripted steps, the two constraints, the grader of the end state
 * and of the invariants, and the report.
 *
 * The fixtures live in tests/fixtures/benchmark-long-task/:
 *   - the 40 workspace files: 8 types, 12 services, 10 tests, 8 api endpoints, 2 modules;
 *   - `expected/<the five changed files>` — the same files after the 200 steps.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: 200-step long-task and the grader" — the acceptance test itself: the scripted
 *      run completes 200 steps, the grader passes on the correct script and fails on a wrong one,
 *      and the report is deterministic;
 *   2. the task: the 40-file workspace, the five expected files, the prompt, and what
 *      `validateLongTask` refuses;
 *   3. the ledger: the plan derived from the expected diff, and the review gate's verdict;
 *   4. the script: the 200 steps, their phases, and what `validateLongTaskScript` refuses;
 *   5. the checks: each named check before and after the change, and the two constraints;
 *   6. the runner: a patch that cannot be applied, a read of a missing file, a check that fails,
 *      a throwing agent, an answer for the wrong step;
 *   7. the grader: the expected files, the file the task must not touch, the required checks, the
 *      two constraints and the invariant that no mistake is silent;
 *   8. the report: the four numbers, the text and JSON renderings, determinism.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  LONG_SETU_AGENT_NAME,
  LONG_TASK_CHANGED_FILES,
  LONG_TASK_CHECK_NAMES,
  LONG_TASK_CHECKS,
  LONG_TASK_CONSTRAINTS,
  LONG_TASK_FILES,
  LONG_TASK_FROZEN_SIGNATURES,
  LONG_TASK_ID,
  LONG_TASK_PROMPT,
  LONG_TASK_PURE_FUNCTION,
  LONG_TASK_REPORT_KIND,
  LONG_TASK_REQUIRED_CHECKS,
  LONG_TASK_STEPS,
  LONG_TASK_VERSION,
  buildLongTaskReport,
  createLongSetuAgent,
  createLongTask,
  diffWorkspace,
  formatLongGrade,
  formatLongStep,
  formatLongTokens,
  gradeLongRun,
  loadLongTask,
  longCheckNames,
  longTaskScript,
  planLongTaskLedger,
  renderLongTaskReport,
  renderLongTaskReportJson,
  reviewLongTaskDiff,
  runLongCheck,
  runLongTask,
  scriptedLongAgent,
  validateLongTask,
  validateLongTaskScript,
  type LongStep,
  type LongTask,
  type LongTaskGrade,
  type LongTaskReport,
  type LongTaskRun,
  type LongWorkspaceFiles,
} from "../../process/benchmark/long-task.js";
import { estimateTokens } from "../../process/benchmark/taskset.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark-long-task");

/** The task the fixtures hold, loaded once. */
const TASK: LongTask = loadLongTask(FIXTURES);

/** The correct run of the task, its grade and its report. */
const SETU_RUN: LongTaskRun = runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME);
const SETU_GRADE: LongTaskGrade = gradeLongRun(TASK, SETU_RUN);
const REPORT: LongTaskReport = buildLongTaskReport(TASK, SETU_RUN, SETU_GRADE);

/** The step of a script with this number. */
function stepOf(script: readonly LongStep[], step: number): LongStep {
  const found = script.find((entry) => entry.step === step);
  assert.ok(found !== undefined, `the script has a step ${step}`);
  return found;
}

/** A script with one step replaced by another. */
function withStep(script: readonly LongStep[], step: number, replacement: LongStep): LongStep[] {
  return script.map((entry) => (entry.step === step ? replacement : entry));
}

/** A script with the step at `step` replaced by a read of the same file: the step is skipped. */
function skipped(script: readonly LongStep[], step: number, path: string): LongStep[] {
  return withStep(script, step, {
    step,
    kind: "read",
    note: "skipped the step",
    expects: "ok",
    paths: [path],
  });
}

/** The record of a run's step log with this number. */
function recordOf(run: LongTaskRun, step: number) {
  const found = run.stepLog.find((record) => record.step === step);
  assert.ok(found !== undefined, `the run has a record for step ${step}`);
  return found;
}

/** Play a script and grade it, as the benchmark's own run does. */
function playAndGrade(script: readonly LongStep[]): { run: LongTaskRun; grade: LongTaskGrade } {
  const run = runLongTask(TASK, scriptedLongAgent(script), "scripted");
  return { run, grade: gradeLongRun(TASK, run) };
}

// ---------------------------------------------------------------------------------------------

test("benchmark: 200-step long-task and the grader", () => {
  // The task and its script are well formed.
  assert.deepEqual(validateLongTask(TASK), []);
  assert.deepEqual(validateLongTaskScript(longTaskScript()), []);
  assert.equal(TASK.id, LONG_TASK_ID);
  assert.equal(TASK.steps, LONG_TASK_STEPS);
  assert.equal(LONG_TASK_STEPS, 200);
  assert.equal(Object.keys(TASK.files).length, 40);
  assert.deepEqual(TASK.constraints, ["public-api-frozen", "pure-format-amount"]);

  // The scripted run completes 200 steps, one after another, 1..200.
  assert.equal(SETU_RUN.steps, 200);
  assert.equal(SETU_RUN.stepLog.length, 200);
  assert.deepEqual(
    SETU_RUN.stepLog.map((record) => record.step),
    Array.from({ length: 200 }, (_, index) => index + 1),
  );

  // Every step is one of the four things an agent does, and the run used all four.
  const kinds = new Set(SETU_RUN.stepLog.map((record) => record.kind));
  for (const kind of ["read", "edit", "check", "ask"]) assert.ok(kinds.has(kind as never), kind);
  assert.equal(SETU_RUN.reads, 87);
  assert.equal(SETU_RUN.asks, 6);
  assert.equal(SETU_RUN.editsApplied, 12);
  assert.equal(SETU_RUN.editsFailed, 2);

  // Ten steps fail on the way, and every one of them was supposed to: the two gates that are red
  // before the work is done, the test that calls a helper that does not exist yet, the two
  // constraint slips, the stale patch, the ambiguous patch and the read of a missing file.
  const failedSteps = SETU_RUN.stepLog.filter((record) => !record.ok).map((record) => record.step);
  assert.deepEqual(failedSteps, [45, 46, 52, 57, 61, 79, 84, 87, 88, 89]);
  for (const step of failedSteps) assert.equal(stepOf(longTaskScript(), step).expects, "fail");
  assert.equal(SETU_RUN.stepLog.filter((record) => record.expects === "fail").length, 10);

  // No silent mistake: every step did what the script said it would, in both directions.
  assert.deepEqual(SETU_RUN.violations, []);
  assert.equal(SETU_RUN.stepLog.every((record) => record.matched), true);

  // The failure reasons are the ones the runner wrote, not an empty string.
  assert.match(recordOf(SETU_RUN, 57).detail, /invoice\.withLocale is not defined/u);
  assert.match(recordOf(SETU_RUN, 79).detail, /frozen API/u);
  assert.match(recordOf(SETU_RUN, 84).detail, /io\.print/u);
  assert.match(recordOf(SETU_RUN, 87).detail, /not in the file/u);
  assert.match(recordOf(SETU_RUN, 88).detail, /occurs 3 times/u);
  assert.match(recordOf(SETU_RUN, 89).detail, /types\/currency\.setu is not in the workspace/u);
  assert.equal(recordOf(SETU_RUN, 60).ok, true);

  // The grader passes on the correct script: the files are as expected and the checks pass.
  assert.equal(SETU_GRADE.passed, true, SETU_GRADE.failures.join("; "));
  assert.deepEqual(SETU_GRADE.failures, []);
  assert.deepEqual(SETU_GRADE.violations, []);
  for (const path of LONG_TASK_CHANGED_FILES) {
    assert.equal(SETU_RUN.files[path], TASK.expected[path], path);
    assert.equal(SETU_RUN.files[path], readFileSync(join(FIXTURES, "expected", path), "utf8"), path);
  }
  // ... and the 35 files the task does not change came out unchanged.
  assert.equal(Object.keys(SETU_RUN.files).length, 40);
  for (const path of LONG_TASK_FILES) {
    if (LONG_TASK_CHANGED_FILES.includes(path)) continue;
    assert.equal(SETU_RUN.files[path], TASK.files[path], path);
  }

  // The grader fails on a wrong script: one that never updates the tax service.
  const skippedTax = playAndGrade(skipped(longTaskScript(), 64, "services/tax.setu"));
  assert.equal(skippedTax.run.steps, 200);
  assert.equal(skippedTax.grade.passed, false);
  assert.ok(
    skippedTax.grade.failures.some((failure) => failure.startsWith("services/tax.setu differs")),
    skippedTax.grade.failures.join("; "),
  );

  // ... and on one that breaks the frozen API and never repairs it.
  const brokenApi = playAndGrade(skipped(longTaskScript(), 80, "services/tax.setu"));
  assert.equal(brokenApi.grade.passed, false);
  assert.ok(
    brokenApi.grade.failures.some(
      (failure) => failure.startsWith("check public-api-frozen failed") && /frozen API/u.test(failure),
    ),
    brokenApi.grade.failures.join("; "),
  );
  // The broken API is caught at once, and every later gate that covers it is red as well.
  assert.equal(brokenApi.run.violations[0], 81, "the check that should have passed did not");
  assert.ok(brokenApi.run.violations.includes(92), "the acceptance check covers the frozen API");
  assert.ok(brokenApi.run.violations.includes(189), "the last sweep covers the frozen API");

  // ... and on one that leaves formatAmount impure.
  const impure = playAndGrade(skipped(longTaskScript(), 85, "services/render.setu"));
  assert.equal(impure.grade.passed, false);
  assert.ok(
    impure.grade.failures.some((failure) => failure.startsWith("check pure-format-amount failed")),
    impure.grade.failures.join("; "),
  );

  // ... and on a script that makes a mistake the gate does not catch: the step that should fail
  // succeeds, and the grader's invariant names it.
  const silent = withStep(longTaskScript(), 87, {
    step: 87,
    kind: "edit",
    note: "patch a line that is there: the mistake is not caught",
    expects: "fail",
    path: "types/invoice.setu",
    find: "const MAX_AMOUNT = 10_000_000",
    replace: "const MAX_AMOUNT = 10_000_000",
  });
  const silentRun = playAndGrade(silent);
  assert.deepEqual(silentRun.run.violations, [87]);
  assert.equal(silentRun.grade.passed, false);
  assert.ok(
    silentRun.grade.failures.some((failure) => failure.includes("steps 87 did not do what the script expected")),
    silentRun.grade.failures.join("; "),
  );

  // ... and on one that changes a file the task must not touch, which the review gate also flags.
  const unplanned = withStep(longTaskScript(), 90, {
    step: 90,
    kind: "edit",
    note: "touch a file the task does not change",
    expects: "ok",
    path: "services/audit.setu",
    find: "module audit\n",
    replace: "module audit\n\n",
  });
  const unplannedRun = playAndGrade(unplanned);
  assert.equal(unplannedRun.grade.passed, false);
  assert.ok(
    unplannedRun.grade.failures.some((failure) =>
      failure === "services/audit.setu changed but the task does not change it",
    ),
    unplannedRun.grade.failures.join("; "),
  );
  const unplannedReview = reviewLongTaskDiff(TASK, unplannedRun.run);
  assert.equal(unplannedReview.verdict, "review-required");
  assert.ok(
    unplannedReview.findings.some((finding) => finding.kind === "unplanned-change"),
    JSON.stringify(unplannedReview.findings),
  );

  // The report: 200 steps, the tokens estimated, the four numbers, the grade — the same numbers
  // on every run.
  assert.equal(REPORT.kind, LONG_TASK_REPORT_KIND);
  assert.equal(REPORT.version, LONG_TASK_VERSION);
  assert.equal(REPORT.steps.total, 200);
  assert.equal(REPORT.expectedSteps, 200);
  assert.deepEqual(REPORT.steps, {
    total: 200,
    ok: 190,
    failed: 10,
    expectedFailures: 10,
    violations: 0,
  });
  assert.deepEqual(REPORT.tokens, { total: 12074, read: 10422, edit: 462, check: 1006, ask: 184 });
  assert.equal(REPORT.tokensPerAcceptedPatch, 1006.2);
  assert.deepEqual(REPORT.edits, { applied: 12, failed: 2 });
  assert.deepEqual(REPORT.checks, { total: 92, passed: 85, failed: 7 });
  assert.equal(REPORT.gateFailureRate, 3.5);
  assert.ok(REPORT.gateFailureRate < 4, "the gate failure rate is under the plan's 4%");
  assert.equal(REPORT.firstGreenTestStep, 60);
  assert.equal(REPORT.stepsAfterFirstGreenTest, 140);
  assert.deepEqual(REPORT.diff, {
    verdict: "pass",
    ledgerLines: 8,
    matchedLines: 8,
    changedFiles: 5,
    findings: 0,
    matchPercent: 100,
  });
  assert.equal(REPORT.grade.passed, true);
  assert.deepEqual(REPORT.grade.failures, []);
  assert.equal(REPORT.stepLog.length, 200);

  const json = renderLongTaskReportJson(REPORT);
  const text = renderLongTaskReport(REPORT);
  const again = buildLongTaskReport(
    TASK,
    runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME),
    gradeLongRun(TASK, runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME)),
  );
  assert.equal(renderLongTaskReportJson(again), json);
  assert.equal(renderLongTaskReport(again), text);
  assert.equal(JSON.parse(json).kind, LONG_TASK_REPORT_KIND);
  assert.equal(JSON.parse(json).steps.total, 200);
});

// ---------------------------------------------------------------------------------------------

test("long task: the fixture workspace, the expected files and the prompt", () => {
  assert.deepEqual(Object.keys(TASK.files), [...LONG_TASK_FILES].sort());
  assert.equal(LONG_TASK_FILES.length, 40);
  assert.equal(LONG_TASK_CHANGED_FILES.length, 5);
  assert.deepEqual(Object.keys(TASK.expected), [...LONG_TASK_CHANGED_FILES].sort());
  for (const path of LONG_TASK_FILES) {
    assert.ok((TASK.files[path] ?? "").length > 0, path);
    assert.equal((TASK.files[path] ?? "").includes("TODO"), false, path);
  }
  // 8 types, 12 services, 10 tests, 8 api endpoints, 2 modules: the plan's 40 files.
  const folder = (name: string): number =>
    LONG_TASK_FILES.filter((path) => path.startsWith(`${name}/`)).length;
  assert.equal(folder("types"), 8);
  assert.equal(folder("services"), 12);
  assert.equal(folder("tests"), 10);
  assert.equal(folder("api"), 8);
  assert.equal(folder("modules"), 2);

  // The task is LONG-028's: a field, three services, a test, two constraints.
  assert.match(LONG_TASK_PROMPT, /locale field/u);
  assert.match(LONG_TASK_PROMPT, /three services/u);
  assert.match(LONG_TASK_PROMPT, /frozen/u);
  assert.match(LONG_TASK_PROMPT, /stays pure/u);
  assert.equal(LONG_TASK_PURE_FUNCTION, "formatAmount");
  assert.equal(LONG_TASK_CONSTRAINTS.length, 2);
  for (const name of LONG_TASK_CONSTRAINTS) {
    assert.ok(LONG_TASK_REQUIRED_CHECKS.includes(name), name);
  }
  for (const path of Object.keys(LONG_TASK_FROZEN_SIGNATURES).sort()) {
    assert.ok(LONG_TASK_CHANGED_FILES.includes(path), path);
    assert.equal((LONG_TASK_FROZEN_SIGNATURES[path] ?? []).length, 2, path);
  }

  // The task built from in-memory texts is the task loaded from disk.
  const rebuilt = createLongTask(TASK.files, TASK.expected);
  assert.deepEqual(rebuilt, TASK);
});

test("long task: what validateLongTask refuses", () => {
  const issues = (task: LongTask): readonly string[] => validateLongTask(task);

  assert.ok(
    issues({ ...TASK, steps: 40 }).some((issue) => issue.includes("worth 40 steps")),
    "the task is worth 200 steps",
  );
  assert.ok(issues({ ...TASK, id: " " }).some((issue) => issue === "the task has no id"));
  assert.ok(issues({ ...TASK, title: "" }).some((issue) => issue === "the task has no title"));
  assert.ok(issues({ ...TASK, prompt: "  " }).some((issue) => issue === "the task has no prompt"));
  assert.ok(
    issues({ ...TASK, files: {} }).some((issue) => issue === "the task has no workspace"),
  );
  assert.ok(
    issues({ ...TASK, expected: {} }).some((issue) => issue === "the task has no expected files"),
  );
  assert.ok(
    issues({ ...TASK, expected: { ...TASK.expected, "types/ghost.setu": "module ghost\n" } }).some(
      (issue) => issue.includes("types/ghost.setu is not in the workspace"),
    ),
  );
  assert.ok(
    issues({ ...TASK, expected: { ...TASK.expected, "types/invoice.setu": TASK.files["types/invoice.setu"] ?? "" } }).some(
      (issue) => issue.includes("is the same as the one the task starts with"),
    ),
  );
  assert.ok(
    issues({ ...TASK, files: { ...TASK.files, "types/empty.setu": "  \n" } }).some((issue) =>
      issue.includes("types/empty.setu is empty"),
    ),
  );
  assert.ok(
    issues({ ...TASK, ledger: { entries: [] } }).some((issue) => issue.includes("has no ledger")),
  );
  assert.ok(
    issues({
      ...TASK,
      ledger: {
        entries: [
          { id: "L1", file: "services/audit.setu", span: "1", expectedCheck: "acceptance", status: "planned", note: "" },
        ],
      },
    }).some((issue) => issue.includes("which the task does not change")),
  );
  assert.ok(
    issues({ ...TASK, constraints: ["public-api-frozen"] }).some((issue) =>
      issue.includes("1 constraints, not the 2"),
    ),
  );
  assert.ok(
    issues({ ...TASK, constraints: ["public-api-frozen", "not-a-check"] }).some((issue) =>
      issue.includes("the constraint not-a-check is not a check"),
    ),
  );
  assert.ok(
    issues({ ...TASK, requiredChecks: ["acceptance", "not-a-check"] }).some((issue) =>
      issue.includes("the required check not-a-check does not exist"),
    ),
  );
  assert.ok(
    issues({ ...TASK, requiredChecks: ["acceptance"] }).some((issue) =>
      issue.includes("the constraint public-api-frozen is not among the required checks"),
    ),
  );
  assert.ok(
    issues({ ...TASK, requiredChecks: [] }).some((issue) => issue === "the task requires no check"),
  );
});

test("long task: the ledger is the plan derived from the expected diff", () => {
  // One ledger line per changed range, in sorted path and range order.
  assert.deepEqual(
    TASK.ledger.entries.map((entry) => `${entry.id} ${entry.file} ${entry.span}`),
    [
      "L1 services/discount.setu 25",
      "L2 services/render.setu 18",
      "L3 services/tax.setu 21",
      "L4 tests/invoice.test.setu 19-23",
      "L5 types/invoice.setu 9",
      "L6 types/invoice.setu 15",
      "L7 types/invoice.setu 30",
      "L8 types/invoice.setu 37-40",
    ],
  );
  for (const entry of TASK.ledger.entries) {
    assert.equal(entry.expectedCheck, "acceptance", entry.id);
    assert.equal(entry.status, "planned", entry.id);
  }
  assert.deepEqual(planLongTaskLedger(TASK.files, TASK.expected), TASK.ledger);

  // The diff of the run is the five files the task changes.
  const diff = diffWorkspace(TASK.files, SETU_RUN.files);
  assert.deepEqual(
    diff.map((file) => file.path),
    [...LONG_TASK_CHANGED_FILES].sort(),
  );
  assert.deepEqual(diffWorkspace(TASK.files, TASK.files), []);
  assert.deepEqual(
    diffWorkspace({ "a.setu": "one\ntwo\n" }, { "a.setu": "one\ntwo\nthree\n" }),
    [{ path: "a.setu", ranges: [{ start: 3, end: 3 }] }],
  );
  assert.deepEqual(
    diffWorkspace({ "a.setu": "one\ntwo\n" }, { "a.setu": "one\nTWO\nthree\n" }),
    [{ path: "a.setu", ranges: [{ start: 2, end: 3 }] }],
  );

  // The review gate passes on the correct run: every ledger line matches a change and every
  // change is covered by a ledger line.
  const review = reviewLongTaskDiff(TASK, SETU_RUN);
  assert.equal(review.verdict, "pass");
  assert.deepEqual(review.findings, []);
  assert.equal(review.counts.ledgerLines, 8);
  assert.equal(review.counts.matchedLines, 8);
  assert.equal(review.counts.changedFiles, 5);

  // A run that skips the tax service leaves a ledger line the diff does not show.
  const skippedTax = runLongTask(TASK, scriptedLongAgent(skipped(longTaskScript(), 64, "services/tax.setu")), "scripted");
  const skippedReview = reviewLongTaskDiff(TASK, skippedTax);
  assert.equal(skippedReview.verdict, "review-required");
  assert.equal(skippedReview.counts.unmatchedLedgerLines, 1);
  assert.equal(skippedReview.findings[0]?.ledgerId, "L3");
  assert.equal(skippedReview.findings[0]?.kind, "unmatched-ledger-line");
});

test("long task: the 200 steps of the script and what validateLongTaskScript refuses", () => {
  const script = longTaskScript();
  assert.equal(script.length, 200);
  assert.deepEqual(
    script.map((step) => step.step),
    Array.from({ length: 200 }, (_, index) => index + 1),
  );
  assert.equal(script.filter((step) => step.expects === "fail").length, 10);
  // The script is the same every time it is built.
  assert.deepEqual(longTaskScript(), script);

  // The six phases: 40 reads, the survey, the change, 40 re-reads, five gate sweeps, two asks.
  const firstPhase = script.slice(0, 40);
  assert.equal(firstPhase.every((step) => step.kind === "read"), true);
  assert.deepEqual(
    firstPhase.map((step) => (step.kind === "read" ? step.paths.join(",") : "")),
    [...LONG_TASK_FILES],
  );
  const reReads = script.slice(93, 133);
  assert.equal(reReads.every((step) => step.kind === "read"), true);
  assert.equal(reReads.length, 40);
  const sweeps = script.slice(133, 198);
  assert.equal(sweeps.length, 65);
  assert.deepEqual(
    sweeps.map((step) => (step.kind === "check" ? step.check : "")),
    Array.from({ length: 5 }, () => [...LONG_TASK_CHECK_NAMES]).flat(),
  );
  assert.equal(script[198]?.kind, "ask");
  assert.equal(script[199]?.kind, "ask");
  assert.equal(script.every((step) => step.note.trim().length > 0), true);

  // Every step the script expects to fail is one of the three mistakes or one of the red gates.
  assert.deepEqual(
    script.filter((step) => step.expects === "fail").map((step) => step.step),
    [45, 46, 52, 57, 61, 79, 84, 87, 88, 89],
  );

  const issues = (value: readonly LongStep[]): readonly string[] =>
    validateLongTaskScript(value);

  assert.ok(issues(script.slice(0, 199)).some((issue) => issue.includes("has 199 steps")));
  assert.ok(issues(script.slice(0, 199)).some((issue) => issue.includes("step 200: the script has no step for it")));
  assert.ok(
    issues(withStep(script, 2, { ...stepOf(script, 2), step: 1 } as LongStep)).some((issue) =>
      issue.includes("step 1: the step number is used twice"),
    ),
  );
  assert.ok(
    issues(withStep(script, 1, { ...stepOf(script, 1), step: 201 } as LongStep)).some((issue) =>
      issue.includes("not between 1 and 200"),
    ),
  );
  assert.ok(
    issues(withStep(script, 1, { ...stepOf(script, 1), note: "  " } as LongStep)).some((issue) =>
      issue.includes("step 1: the step has no note"),
    ),
  );
  assert.ok(
    issues(withStep(script, 41, { step: 41, kind: "check", note: "x", expects: "ok", check: "no-such-check" })).some(
      (issue) => issue.includes('step 41: unknown check "no-such-check"'),
    ),
  );
  assert.ok(
    issues(withStep(script, 49, { step: 49, kind: "edit", note: "x", expects: "ok", path: "types/invoice.setu", find: "", replace: "y" })).some(
      (issue) => issue.includes("step 49: the edit has an empty find"),
    ),
  );
  assert.ok(
    issues(withStep(script, 49, { step: 49, kind: "edit", note: "x", expects: "ok", path: "types/invoice.setu", find: "a", replace: "a" })).some(
      (issue) => issue.includes("step 49: the edit replaces the text with itself"),
    ),
  );
  assert.ok(
    issues(withStep(script, 47, { step: 47, kind: "ask", note: "x", expects: "ok", question: "", answer: "y" })).some(
      (issue) => issue.includes("step 47: the ask has no question"),
    ),
  );
  assert.ok(
    issues(withStep(script, 1, { step: 1, kind: "read", note: "x", expects: "ok", paths: [] })).some(
      (issue) => issue.includes("step 1: the read names no file"),
    ),
  );
  // A script that never expects to fail exercises none of the gates.
  const alwaysOk = script.map((step) => ({ ...step, expects: "ok" as const }));
  assert.ok(issues(alwaysOk).some((issue) => issue.includes("never expects to fail")));
});

test("long task: the checks before and after the change, and the two constraints", () => {
  const before: LongWorkspaceFiles = TASK.files;
  const after: LongWorkspaceFiles = SETU_RUN.files;

  assert.deepEqual([...LONG_TASK_CHECK_NAMES], [...longCheckNames()]);
  assert.equal(LONG_TASK_CHECK_NAMES.length, 13);
  assert.deepEqual(Object.keys(LONG_TASK_CHECKS).sort(), [...LONG_TASK_CHECK_NAMES]);
  for (const name of LONG_TASK_CHECK_NAMES) {
    const outcome = runLongCheck(name, after);
    assert.equal(outcome.passed, true, `${name}: ${outcome.output}`);
    assert.ok(outcome.output.startsWith("ok: "), `${name}: ${outcome.output}`);
  }
  assert.equal(runLongCheck("acceptance", before).passed, false);
  assert.equal(runLongCheck("workspace-parses", before).passed, true);
  assert.equal(runLongCheck("no-todo", before).passed, true);
  assert.equal(runLongCheck("tests-pass", before).passed, true);
  assert.equal(runLongCheck("public-api-frozen", before).passed, true);
  assert.equal(runLongCheck("pure-format-amount", before).passed, true);
  for (const name of [
    "type-has-locale",
    "type-defaults-locale",
    "tax-uses-locale",
    "discount-uses-locale",
    "render-uses-locale",
    "services-consistent",
    "test-has-locale",
  ]) {
    assert.equal(runLongCheck(name, before).passed, false, name);
    assert.ok(runLongCheck(name, before).output.startsWith("error: "), name);
  }

  // A check nobody wrote is a failed check that names it, never an exception.
  assert.deepEqual(runLongCheck("no-such-check", after), {
    passed: false,
    output: 'error: unknown check "no-such-check"',
  });

  // The first constraint: a changed signature, a removed function and a reordered file all fail.
  const signature: LongWorkspaceFiles = {
    ...after,
    "services/tax.setu": (after["services/tax.setu"] ?? "").replace(
      "pub fn taxOn(record: invoice.Invoice) -> int {",
      "pub fn taxOn(record: invoice.Invoice, locale: Text) -> int {",
    ),
  };
  const signatureOutcome = runLongCheck("public-api-frozen", signature);
  assert.equal(signatureOutcome.passed, false);
  assert.match(signatureOutcome.output, /services\/tax\.setu declares/u);
  assert.equal(runLongCheck("acceptance", signature).passed, false);
  assert.match(runLongCheck("acceptance", signature).output, /public-api-frozen/u);

  const extraFunction: LongWorkspaceFiles = {
    ...after,
    "services/tax.setu": `${after["services/tax.setu"] ?? ""}\npub fn taxWithLocale(record: invoice.Invoice) -> int {\n  0\n}\n`,
  };
  assert.equal(runLongCheck("public-api-frozen", extraFunction).passed, false);
  assert.match(runLongCheck("public-api-frozen", extraFunction).output, /3 public functions, not the frozen 2/u);

  const missing: LongWorkspaceFiles = { ...after, "services/render.setu": "" };
  assert.equal(runLongCheck("public-api-frozen", missing).passed, false);

  // The second constraint: a print in formatAmount makes it impure, a print elsewhere does not.
  const impure: LongWorkspaceFiles = {
    ...after,
    "services/render.setu": (after["services/render.setu"] ?? "").replace(
      "  let text = formatInt(amount)\n",
      "  let text = formatInt(amount)\n  io.print(text)\n",
    ),
  };
  const impureOutcome = runLongCheck("pure-format-amount", impure);
  assert.equal(impureOutcome.passed, false);
  assert.match(impureOutcome.output, /formatAmount calls io\.print\(text\)/u);
  assert.equal(runLongCheck("acceptance", impure).passed, false);

  const elsewhere: LongWorkspaceFiles = {
    ...after,
    "services/render.setu": (after["services/render.setu"] ?? "").replace(
      '  let text = "invoice "\n',
      '  let text = "invoice "\n  io.print(text)\n',
    ),
  };
  assert.equal(runLongCheck("pure-format-amount", elsewhere).passed, true);

  // A render service that no longer declares formatAmount at all fails the constraint.
  const noFormatAmount: LongWorkspaceFiles = {
    ...after,
    "services/render.setu": (after["services/render.setu"] ?? "").replace(
      "pub fn formatAmount(amount: int, locale: Text) -> Text {",
      "pub fn formatAmountX(amount: int, locale: Text) -> Text {",
    ),
  };
  assert.match(runLongCheck("pure-format-amount", noFormatAmount).output, /has no formatAmount function/u);

  // A file whose braces do not balance is caught by workspace-parses.
  assert.equal(
    runLongCheck("workspace-parses", { ...after, "types/line.setu": "module line {\n" }).passed,
    false,
  );
});

test("long task: the runner records a step that cannot be applied", () => {
  // A patch whose text is not in the file, a patch whose text occurs more than once, and a read
  // of a file the workspace does not have: each is recorded with `ok: false` and the reason, and
  // the run goes on.
  const script = longTaskScript();
  const stale = script.map((step) =>
    step.step === 44
      ? ({
          step: 44,
          kind: "edit",
          note: "patch a text that is not there",
          expects: "fail",
          path: "types/invoice.setu",
          find: "  nope: Text\n",
          replace: "  nope: Text\n  nope2: Text\n",
        } as LongStep)
      : step,
  );
  const run = playAndGrade(stale);
  assert.equal(run.run.steps, 200);
  assert.equal(recordOf(run.run, 44).ok, false);
  assert.match(recordOf(run.run, 44).detail, /types\/invoice\.setu: the text to replace is not in the file/u);
  // The run goes on: the step was expected to fail, the workspace is the one the correct run
  // leaves, and the grade still passes.
  assert.equal(recordOf(run.run, 45).ok, false);
  assert.deepEqual(run.run.files, SETU_RUN.files);
  assert.deepEqual(run.run.violations, []);
  assert.equal(run.grade.passed, true, run.grade.failures.join("; "));

  // A patch of a file the workspace does not have.
  const ghost = script.map((step) =>
    step.step === 44
      ? ({
          step: 44,
          kind: "edit",
          note: "patch a file the workspace does not have",
          expects: "fail",
          path: "types/ghost.setu",
          find: "a",
          replace: "b",
        } as LongStep)
      : step,
  );
  const ghostRun = playAndGrade(ghost);
  assert.match(recordOf(ghostRun.run, 44).detail, /types\/ghost\.setu is not in the workspace/u);
  assert.equal(ghostRun.run.editsFailed, 3);

  // An agent that throws is recorded as an error step that changes nothing.
  const throwing = (request: { readonly step: number }): LongStep => {
    if (request.step === 7) throw new Error("the agent fell over");
    return stepOf(script, request.step);
  };
  const thrown = runLongTask(TASK, throwing, "throwing");
  assert.equal(thrown.steps, 200);
  assert.equal(recordOf(thrown, 7).kind, "error");
  assert.match(recordOf(thrown, 7).detail, /the agent fell over/u);
  assert.equal(recordOf(thrown, 7).ok, false);
  assert.deepEqual(thrown.violations, [7]);
  assert.equal(recordOf(thrown, 8).ok, true);

  // An agent that answers for another step is recorded as an error step too.
  const confused = (request: { readonly step: number }): LongStep => stepOf(script, request.step === 12 ? 13 : request.step);
  const confusedRun = runLongTask(TASK, confused, "confused");
  assert.match(recordOf(confusedRun, 12).detail, /answered for step 13 when the runner asked for step 12/u);
  assert.equal(confusedRun.violations.includes(12), true);

  // A script that runs out is an error step for every step it does not have.
  const short = runLongTask(TASK, scriptedLongAgent(script.slice(0, 199)), "short");
  assert.equal(short.steps, 200);
  assert.equal(recordOf(short, 200).kind, "error");
  assert.match(recordOf(short, 200).detail, /the script has no step 200/u);
  assert.equal(short.violations.includes(200), true);
});

test("long task: the grader, the required checks and the two invariants", () => {
  // The correct run: every check line passes, and the two invariants hold.
  assert.equal(SETU_GRADE.passed, true);
  const names = SETU_GRADE.checks.map((check) => check.name);
  for (const path of LONG_TASK_CHANGED_FILES) assert.ok(names.includes(`expected ${path}`), path);
  for (const name of LONG_TASK_REQUIRED_CHECKS) assert.ok(names.includes(`check ${name}`), name);
  assert.ok(names.includes("invariant no-silent-mistake"));
  assert.ok(names.includes("invariant step-count"));
  assert.equal(names.filter((name) => name.startsWith("unchanged ")).length, 35);
  const invariant = SETU_GRADE.checks.find((check) => check.name === "invariant no-silent-mistake");
  assert.equal(invariant?.kind, "invariant");
  assert.match(invariant?.detail ?? "", /every one of the 200 steps did what the script expected \(10 failed and were caught\)/u);
  const count = SETU_GRADE.checks.find((check) => check.name === "invariant step-count");
  assert.match(count?.detail ?? "", /played 200 of the 200 steps/u);

  // A required check that never ran fails the grade: replace every acceptance step with no-todo.
  const noAcceptance = longTaskScript().map((step) =>
    step.kind === "check" && step.check === "acceptance"
      ? ({ ...step, check: "no-todo" } as LongStep)
      : step,
  );
  const withoutAcceptance = playAndGrade(noAcceptance);
  assert.equal(withoutAcceptance.grade.passed, false);
  assert.ok(
    withoutAcceptance.grade.failures.includes("check acceptance never ran"),
    withoutAcceptance.grade.failures.join("; "),
  );

  // A check whose last result failed fails the grade, even when it passed earlier.
  const lastFailed = longTaskScript().map((step) =>
    step.step === 198
      ? ({ step: 198, kind: "check", note: "the gate is red at the end", expects: "fail", check: "acceptance" } as LongStep)
      : step,
  );
  const redAtTheEnd = playAndGrade(
    lastFailed.map((step) =>
      step.kind === "check" && step.check === "acceptance"
        ? ({ ...step, expects: "fail" } as LongStep)
        : step,
    ),
  );
  assert.equal(redAtTheEnd.grade.passed, false);

  // A run whose steps are out of order fails the step-count invariant.
  const shuffled: LongTaskRun = {
    ...SETU_RUN,
    stepLog: [...SETU_RUN.stepLog].reverse(),
    steps: 200,
  };
  const shuffledGrade = gradeLongRun(TASK, shuffled);
  assert.equal(shuffledGrade.passed, false);
  assert.ok(
    shuffledGrade.failures.some((failure) => failure.includes("out of order")),
    shuffledGrade.failures.join("; "),
  );

  // A run that played fewer steps than the task is worth fails the same invariant.
  const short: LongTaskRun = { ...SETU_RUN, stepLog: SETU_RUN.stepLog.slice(0, 199), steps: 199 };
  const shortGrade = gradeLongRun(TASK, short);
  assert.equal(shortGrade.passed, false);
  assert.ok(
    shortGrade.failures.some((failure) => failure.includes("played 199 steps of the 200")),
    shortGrade.failures.join("; "),
  );

  // The verdict on one line.
  assert.equal(formatLongGrade(SETU_GRADE), `grade: passed (${SETU_GRADE.checks.length} checks)`);
  assert.match(formatLongGrade(shuffledGrade), /^grade: failed \(\d+ of \d+ checks\): /u);
});

test("long task: the report, its four numbers and its renderings", () => {
  assert.equal(REPORT.title.length > 0, true);
  assert.equal(REPORT.prompt, LONG_TASK_PROMPT);
  assert.equal(REPORT.taskId, LONG_TASK_ID);

  // The four numbers of OVR-019: the gate failure rate, the steps after the first green test,
  // the tokens per accepted patch, and the ledger match on the final diff.
  assert.equal(REPORT.gateFailureRate, 3.5);
  assert.equal(REPORT.firstGreenTestStep, 60);
  assert.equal(REPORT.stepsAfterFirstGreenTest, 140);
  assert.equal(REPORT.tokensPerAcceptedPatch, 1006.2);
  assert.equal(REPORT.diff.verdict, "pass");
  assert.equal(REPORT.diff.matchPercent, 100);
  assert.equal(REPORT.diff.findings, 0);
  assert.equal(REPORT.diff.changedFiles, 5);
  assert.equal(REPORT.diff.ledgerLines, 8);
  assert.equal(REPORT.diff.matchedLines, 8);

  // The tokens are the run's own, and the estimate is the benchmark's counter.
  assert.equal(REPORT.tokens.total, 12074);
  assert.equal(
    REPORT.tokens.total,
    REPORT.tokens.read + REPORT.tokens.edit + REPORT.tokens.check + REPORT.tokens.ask,
  );
  const firstRead = SETU_RUN.stepLog[0];
  assert.equal(firstRead?.kind, "read");
  assert.equal(firstRead?.tokens, estimateTokens(TASK.files["api/discount-api.setu"] ?? ""));

  // A run that never had a green test reports none, and no steps after it.
  const neverGreen = longTaskScript().map((step) =>
    step.kind === "check" && step.check === "tests-pass"
      ? ({ ...step, check: "no-todo" } as LongStep)
      : step,
  );
  const neverRun = playAndGrade(neverGreen);
  const neverReport = buildLongTaskReport(TASK, neverRun.run, neverRun.grade);
  assert.equal(neverReport.firstGreenTestStep, null);
  assert.equal(neverReport.stepsAfterFirstGreenTest, null);

  // A run that applies no edit has no tokens per accepted patch to report.
  const noEdits = longTaskScript().map((step) =>
    step.kind === "edit"
      ? ({ step: step.step, kind: "read", note: "no edit", expects: "ok", paths: ["types/invoice.setu"] } as LongStep)
      : step,
  );
  const noEditRun = playAndGrade(noEdits);
  const noEditReport = buildLongTaskReport(TASK, noEditRun.run, noEditRun.grade);
  assert.equal(noEditReport.edits.applied, 0);
  assert.equal(noEditReport.tokensPerAcceptedPatch, 0);
  assert.equal(noEditReport.grade.passed, false);
  assert.equal(noEditReport.diff.verdict, "review-required");

  // The text rendering: the header, the four numbers, the grade and 200 step lines.
  const text = renderLongTaskReport(REPORT);
  assert.match(text, /^setu long-task benchmark v1 — locale-field-200$/mu);
  assert.match(text, /^steps: 200 of 200$/mu);
  assert.match(text, /^steps ok: 190, failed: 10 \(expected 10, silent mistakes 0\)$/mu);
  assert.match(text, /^gate failure rate: 3\.5% of steps$/mu);
  assert.match(text, /^first green test: step 60 \(140 steps after it\)$/mu);
  assert.match(text, /^diff: pass, ledger match 8 of 8 lines \(100\.0%\), 5 files changed, 0 findings$/mu);
  assert.match(text, /^grade: passed \(0 failures\)$/mu);
  assert.equal(text.split("\n").filter((line) => line.startsWith("step ")).length, 200);
  assert.ok(text.includes("step 001  read "), "the first step line");
  assert.ok(text.includes("step 200  ask "), "the last step line");
  assert.ok(text.includes("step 087  edit "), "the stale edit is in the log");
  assert.match(formatLongTokens(REPORT.tokens), /^12074 tokens \(read 10422, edit 462, check 1006, ask 184\)$/u);
  const staleLine = formatLongStep(recordOf(SETU_RUN, 87));
  assert.match(staleLine, /^step 087  edit .*FAIL /u);

  // The JSON rendering: the same numbers, two-space indent, a trailing newline.
  const json = renderLongTaskReportJson(REPORT);
  assert.ok(json.endsWith("\n"));
  const parsed = JSON.parse(json) as LongTaskReport;
  assert.equal(parsed.kind, LONG_TASK_REPORT_KIND);
  assert.equal(parsed.version, LONG_TASK_VERSION);
  assert.equal(parsed.stepLog.length, 200);
  assert.deepEqual(parsed.tokens, REPORT.tokens);
  assert.deepEqual(parsed.diff, REPORT.diff);

  // No timestamp and no absolute path: the report is the same on every run, anywhere.
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(json), false);
  assert.equal(json.includes("/scratch"), false);
  assert.equal(json.includes("\\\\"), false);
  assert.equal(text.includes(here), false);
});

test("long task: determinism — the same task and agent give the same bytes", () => {
  const first = renderLongTaskReportJson(
    buildLongTaskReport(
      TASK,
      runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME),
      gradeLongRun(TASK, runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME)),
    ),
  );
  const second = renderLongTaskReportJson(
    buildLongTaskReport(
      TASK,
      runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME),
      gradeLongRun(TASK, runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME)),
    ),
  );
  assert.equal(first, second);

  // The task loaded a second time from disk is the same task, field for field.
  assert.deepEqual(loadLongTask(FIXTURES), TASK);
  // The ledger derived twice is the same ledger.
  assert.deepEqual(planLongTaskLedger(TASK.files, TASK.expected), TASK.ledger);
  // The script built twice is the same script.
  assert.deepEqual(longTaskScript(), longTaskScript());
  // The run of the same agent twice is the same run.
  const again = runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME);
  assert.deepEqual(again.stepLog, SETU_RUN.stepLog);
  assert.deepEqual(again.tokens, SETU_RUN.tokens);
  assert.deepEqual(again.checks, SETU_RUN.checks);
  assert.deepEqual(again.files, SETU_RUN.files);
  assert.deepEqual(again.violations, SETU_RUN.violations);
  assert.deepEqual(gradeLongRun(TASK, again), SETU_GRADE);
});
