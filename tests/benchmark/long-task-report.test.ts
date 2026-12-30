/** WP-130 acceptance test — the long-task benchmark baseline run and its report.
 *
 * Plan: LONG-028 / 11-long-tasks/long-task-benchmark.md ("The baseline is a strong agent with a
 * plain repository and no ledger. The Setu run has the ledger, the gates, the summaries and the
 * checkpoints. The claim the benchmark exists to test is that the mistake classes in the taxonomy
 * fall and the token cost falls with them"), OVR-019 / 00-overview/measurement-plan.md ("a fixed
 * task (200 steps, 40 files), a fixed grader and a fixed baseline ... reported as four numbers"),
 * OVR-015 / 00-overview/long-task-problem.md ("on the 200-step benchmark, the gate failure rate
 * per step stays under 4%, and the token cost per accepted patch is 55% below the baseline").
 * Work package: WP-130. WP-129 (`long-task.ts`) owns the task, the script and the grader; this
 * package owns the baseline arm, the comparison and the Markdown report.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: long-task baseline run and report" — the acceptance test itself: the naive
 *      baseline runs the 200 steps and fails the grader on the checks it never ran, the comparison
 *      carries both sides, and the report renders the same bytes twice and matches the fixture;
 *   2. the baseline agent: the plan, the whole-workspace reads, the whole-file rewrites, and the
 *      three things it does not do (no check, no question, no ledger);
 *   3. the two sides and the comparison: the four numbers, the deltas, and the numbers the
 *      baseline does not define;
 *   4. the plan's claims and the verdict: the two numbers the plan states are compared against
 *      what the run measured, and a claim that is not met gets the number and no verdict;
 *   5. the renderings: the Markdown table, the golden fixture, the JSON and determinism.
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
  LONG_TASK_FILES,
  createLongSetuAgent,
  gradeLongRun,
  loadLongTask,
  runLongTask,
  type LongTask,
  type LongTaskGrade,
  type LongTaskRun,
} from "../../process/benchmark/long-task.js";
import {
  LONG_BASELINE_AGENT_NAME,
  LONG_BASELINE_READ_STEPS_BEFORE_EDITS,
  LONG_BASELINE_REPORT_FIXTURE_DIRECTORY,
  LONG_BASELINE_REPORT_KIND,
  LONG_BASELINE_REPORT_VERSION,
  LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT,
  LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT,
  buildLongBaselineReport,
  compareLongBenchmark,
  createLongBaselineAgent,
  longBenchmarkSide,
  longClaimVerdicts,
  longTaskChangedFiles,
  planLongBaseline,
  renderLongBaselineReport,
  renderLongBaselineReportJson,
  runLongBaselineReport,
  type LongBaselineReport,
  type LongBenchmarkSide,
} from "../../process/benchmark/long-task-report.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark-long-task");
const REPORT_FIXTURES = join(
  here,
  "..",
  "..",
  "..",
  LONG_BASELINE_REPORT_FIXTURE_DIRECTORY,
);

/** The WP-129 task the fixtures hold, loaded once. */
const TASK: LongTask = loadLongTask(FIXTURES);

/** The two arms of the comparison: the naive baseline and the setu scripted agent. */
const BASELINE_RUN: LongTaskRun = runLongTask(
  TASK,
  createLongBaselineAgent(TASK),
  LONG_BASELINE_AGENT_NAME,
);
const BASELINE_GRADE: LongTaskGrade = gradeLongRun(TASK, BASELINE_RUN);
const SETU_RUN: LongTaskRun = runLongTask(TASK, createLongSetuAgent(), LONG_SETU_AGENT_NAME);
const SETU_GRADE: LongTaskGrade = gradeLongRun(TASK, SETU_RUN);

/** The report of the two arms, built once and read by every section. */
const REPORT: LongBaselineReport = buildLongBaselineReport(
  TASK,
  BASELINE_RUN,
  BASELINE_GRADE,
  SETU_RUN,
  SETU_GRADE,
);

/** The report built from a setu run whose tokens are inflated, so the token claim is not met. */
function reportWithSetuTokens(total: number): LongBaselineReport {
  const expensive: LongTaskRun = {
    ...SETU_RUN,
    tokens: { ...SETU_RUN.tokens, total },
  };
  return buildLongBaselineReport(TASK, BASELINE_RUN, BASELINE_GRADE, expensive, SETU_GRADE);
}

/** The claim with this id, from a report. */
function claimOf(report: LongBaselineReport, id: string): LongBaselineReport["claims"][number] {
  const found = report.claims.find((claim) => claim.id === id);
  assert.ok(found !== undefined, `the report has the claim ${id}`);
  return found;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("benchmark: long-task baseline run and report", () => {
  // The baseline runs: 200 steps, one after another, and it leaves the expected content behind.
  assert.equal(BASELINE_RUN.agent, LONG_BASELINE_AGENT_NAME);
  assert.equal(BASELINE_RUN.steps, 200);
  assert.deepEqual(
    BASELINE_RUN.stepLog.map((record) => record.step),
    Array.from({ length: 200 }, (_, index) => index + 1),
  );
  for (const path of LONG_TASK_CHANGED_FILES) {
    assert.equal(BASELINE_RUN.files[path], TASK.expected[path], path);
  }
  // The baseline runs no gate at all, so the grader fails it: the required checks never ran.
  assert.equal(BASELINE_RUN.checks.length, 0);
  assert.equal(BASELINE_GRADE.passed, false);
  assert.ok(
    BASELINE_GRADE.failures.every((failure) => / never ran$/u.test(failure)),
    BASELINE_GRADE.failures.join("; "),
  );
  assert.equal(BASELINE_GRADE.failures.length, TASK.requiredChecks.length);

  // The comparison has both sides, and they are the two agents that played the task.
  assert.equal(REPORT.kind, LONG_BASELINE_REPORT_KIND);
  assert.equal(REPORT.version, LONG_BASELINE_REPORT_VERSION);
  assert.equal(REPORT.taskId, TASK.id);
  assert.equal(REPORT.steps, 200);
  assert.equal(REPORT.baseline.agent, LONG_BASELINE_AGENT_NAME);
  assert.equal(REPORT.setu.agent, LONG_SETU_AGENT_NAME);
  assert.equal(REPORT.baseline.steps, 200);
  assert.equal(REPORT.setu.steps, 200);
  assert.ok(REPORT.baseline.tokens.total > 0, "the baseline spent tokens");
  assert.ok(REPORT.setu.tokens.total > 0, "the setu run spent tokens");
  assert.ok(
    REPORT.setu.tokens.total < REPORT.baseline.tokens.total,
    "the setu run costs fewer tokens than the baseline",
  );

  // The report renders deterministically: the same bytes twice, and the bytes the fixture holds.
  const first = renderLongBaselineReport(REPORT);
  const second = renderLongBaselineReport(buildLongBaselineReport(TASK, BASELINE_RUN, BASELINE_GRADE, SETU_RUN, SETU_GRADE));
  assert.equal(first, second);
  assert.equal(first, renderLongBaselineReport(REPORT));
  assert.equal(first, readFileSync(join(REPORT_FIXTURES, "expected", "report.md"), "utf8"));
  assert.equal(
    renderLongBaselineReportJson(REPORT),
    renderLongBaselineReportJson(buildLongBaselineReport(TASK, BASELINE_RUN, BASELINE_GRADE, SETU_RUN, SETU_GRADE)),
  );

  // The report carries no date, no clock time and no path, so nothing in it varies between runs.
  assert.doesNotMatch(first, /\b20\d\d-\d\d-\d\d\b/u);
  assert.doesNotMatch(first, /\b\d\d:\d\d:\d\d\b/u);
  assert.doesNotMatch(first, /\/scratch\/|\/tmp\/|dist\/tests/u);
  assert.doesNotMatch(first, /[ \t]+$/mu, "no line ends in trailing whitespace");
});

// ---------------------------------------------------------------------------------------------
// 2. The baseline agent
// ---------------------------------------------------------------------------------------------

test("long-task baseline: the plan, the whole-workspace reads and the whole-file rewrites", () => {
  const plan = planLongBaseline(TASK);
  assert.equal(plan.agent, LONG_BASELINE_AGENT_NAME);
  assert.equal(plan.steps, 200);
  assert.equal(plan.files.length, 40);
  assert.deepEqual(plan.files, [...LONG_TASK_FILES].sort());
  assert.deepEqual(plan.changedFiles, [...LONG_TASK_CHANGED_FILES].sort());
  assert.equal(plan.changedFiles.length, 5);
  assert.deepEqual(plan.changedFiles, longTaskChangedFiles(TASK));
  assert.equal(plan.readBeforeEdits, LONG_BASELINE_READ_STEPS_BEFORE_EDITS);
  assert.equal(plan.editSteps, 5);
  assert.equal(plan.readSteps, 195);
  assert.equal(plan.readSteps + plan.editSteps, plan.steps);

  // What the baseline is: it re-reads everything, runs no check and keeps no ledger.
  assert.equal(plan.rereadsWholeWorkspace, true);
  assert.equal(plan.runsChecks, false);
  assert.equal(plan.keepsLedger, false);

  // The run's steps are exactly that plan: 195 reads of all 40 files, 5 whole-file rewrites.
  const reads = BASELINE_RUN.stepLog.filter((record) => record.kind === "read");
  const edits = BASELINE_RUN.stepLog.filter((record) => record.kind === "edit");
  assert.equal(reads.length, 195);
  assert.equal(edits.length, 5);
  assert.equal(BASELINE_RUN.reads, 195);
  assert.equal(BASELINE_RUN.editsApplied, 5);
  assert.equal(BASELINE_RUN.editsFailed, 0);
  assert.equal(BASELINE_RUN.asks, 0);

  // No step is a check and no step is a question.
  assert.equal(BASELINE_RUN.stepLog.some((record) => record.kind === "check"), false);
  assert.equal(BASELINE_RUN.stepLog.some((record) => record.kind === "ask"), false);
  assert.equal(BASELINE_RUN.checks.length, 0);
  assert.equal(BASELINE_RUN.tokens.check, 0);
  assert.equal(BASELINE_RUN.tokens.ask, 0);

  // Every read step pulls in the whole workspace: that is what makes the baseline naive.
  for (const record of reads) {
    const step = BASELINE_RUN.stepLog.find((entry) => entry.step === record.step);
    assert.ok(step !== undefined);
    assert.match(record.detail, /^read .*\(/u);
  }
  const wholeWorkspaceTokens = BASELINE_RUN.tokens.read / 195;
  assert.ok(wholeWorkspaceTokens > 1000, `one whole-workspace read is ${wholeWorkspaceTokens} tokens`);
  assert.equal(BASELINE_RUN.tokens.read, Math.round(wholeWorkspaceTokens * 195));

  // The first 40 steps read, steps 41-45 rewrite the five changed files, the rest read again.
  const byStep = (step: number) => BASELINE_RUN.stepLog.find((record) => record.step === step);
  assert.equal(byStep(1)?.kind, "read");
  assert.equal(byStep(40)?.kind, "read");
  for (const [index, path] of [...LONG_TASK_CHANGED_FILES].sort().entries()) {
    const record = byStep(41 + index);
    assert.equal(record?.kind, "edit", path);
    assert.match(record?.detail ?? "", new RegExp(`^patched ${path.replace(".", "\\.")} \\(`, "u"));
  }
  assert.equal(byStep(46)?.kind, "read");
  assert.equal(byStep(200)?.kind, "read");

  // The baseline makes no mistake the script would call one, and none is caught either.
  assert.deepEqual(BASELINE_RUN.violations, []);
  assert.equal(BASELINE_RUN.stepLog.every((record) => record.expects === "ok"), true);
  assert.equal(BASELINE_RUN.stepLog.every((record) => record.ok), true);

  // A task with no change to make leaves the baseline reading and nothing else.
  const unchanged: LongTask = { ...TASK, expected: TASK.files };
  const emptyPlan = planLongBaseline(unchanged);
  assert.equal(emptyPlan.editSteps, 0);
  assert.equal(emptyPlan.readSteps, 200);
  const emptyRun = runLongTask(unchanged, createLongBaselineAgent(unchanged), LONG_BASELINE_AGENT_NAME);
  assert.equal(emptyRun.steps, 200);
  assert.equal(emptyRun.editsApplied, 0);
  assert.equal(emptyRun.stepLog.every((record) => record.kind === "read"), true);
});

// ---------------------------------------------------------------------------------------------
// 3. The two sides and the comparison
// ---------------------------------------------------------------------------------------------

test("long-task baseline: the four numbers on both sides and the deltas between them", () => {
  const baseline = REPORT.baseline;
  const setu = REPORT.setu;

  // The baseline: no gate was run, so it has no gate failure rate and no green test.
  assert.equal(baseline.checksRun, 0);
  assert.equal(baseline.checksFailed, 0);
  assert.equal(baseline.gateFailureRate, null);
  assert.equal(baseline.firstGreenTestStep, null);
  assert.equal(baseline.stepsAfterFirstGreenTest, null);
  assert.equal(baseline.gradePassed, false);
  assert.equal(baseline.tokensPerAcceptedPatch, Math.round((baseline.tokens.total / 5) * 10) / 10);

  // The setu arm: the numbers WP-129 measures for the correct script, unchanged by this package.
  assert.equal(setu.checksRun, 92);
  assert.equal(setu.checksFailed, 7);
  assert.equal(setu.gateFailureRate, 3.5);
  assert.equal(setu.firstGreenTestStep, 60);
  assert.equal(setu.stepsAfterFirstGreenTest, 140);
  assert.equal(setu.gradePassed, true);
  assert.deepEqual(setu.gradeFailures, []);
  assert.equal(setu.tokens.total, 12074);
  assert.equal(setu.tokensPerAcceptedPatch, 1006.2);

  // The comparison is the arithmetic between them, and nothing else.
  const c = REPORT.comparison;
  assert.equal(c.tokensSaved, baseline.tokens.total - setu.tokens.total);
  assert.equal(c.tokensSaved, 873954);
  assert.equal(c.tokensReducedPercent, 98.6);
  assert.equal(c.tokensPerPatchReducedPercent, 99.4);
  assert.equal(c.checksRunDelta, 92);
  assert.equal(c.checksFailedDelta, 7);
  assert.equal(c.editsAppliedDelta, 7);
  assert.equal(c.stepsDelta, 0);

  // The numbers the baseline does not define are `null`, not zero: it never ran the gate.
  assert.equal(c.gateFailureRateDelta, null);
  assert.equal(c.firstGreenTestStepGain, null);

  // The sides can be taken from a run and its grade directly, and agree with the report.
  assert.deepEqual(longBenchmarkSide(BASELINE_RUN, BASELINE_GRADE), REPORT.baseline);
  assert.deepEqual(longBenchmarkSide(SETU_RUN, SETU_GRADE), REPORT.setu);

  // A run that ran no check has no gate failure rate — the honest answer for a gate never run.
  const noChecks: LongBenchmarkSide = {
    ...setu,
    checksRun: 0,
    checksFailed: 0,
    gateFailureRate: null,
  };
  assert.equal(compareLongBenchmark(baseline, noChecks).gateFailureRateDelta, null);

  // A run with no accepted patch divides by nothing: the cost per patch is 0, not NaN.
  const noEdits: LongBenchmarkSide = { ...setu, editsApplied: 0, tokensPerAcceptedPatch: 0 };
  assert.equal(compareLongBenchmark(noEdits, noEdits).tokensPerPatchReducedPercent, 0);
});

// ---------------------------------------------------------------------------------------------
// 4. The plan's claims and the verdict
// ---------------------------------------------------------------------------------------------

test("long-task baseline: the plan's claims are measured against the stated numbers", () => {
  // The two numbers the plan states are the two this package compares against.
  assert.equal(LONG_TASK_CLAIM_TOKEN_REDUCTION_PERCENT, 55);
  assert.equal(LONG_TASK_CLAIM_GATE_FAILURE_RATE_PERCENT, 4);

  const token = claimOf(REPORT, "token-cost-per-accepted-patch");
  assert.equal(token.met, true);
  assert.equal(token.source, "OVR-015 / 00-overview/long-task-problem.md");
  assert.ok(token.claim.includes("55% below the baseline"), token.claim);
  assert.ok(token.measured.includes("99.4% below the baseline"), token.measured);
  assert.ok(token.measured.includes("1,006.2"), token.measured);
  assert.ok(token.measured.includes("177,205.6"), token.measured);

  const gate = claimOf(REPORT, "gate-failure-rate-per-step");
  assert.equal(gate.met, true);
  assert.ok(gate.claim.includes("under 4%"), gate.claim);
  assert.ok(gate.measured.includes("3.5% of steps"), gate.measured);
  assert.ok(gate.measured.includes("7 failed of 92 check steps"), gate.measured);

  // The two numbers the plan states no target for are reported and claimed about not at all.
  for (const id of ["turns-after-first-green-test", "mistake-classes-fall"]) {
    const claim = claimOf(REPORT, id);
    assert.equal(claim.met, null, id);
    assert.equal(claim.target, "no number stated in the plan", id);
    assert.ok(claim.measured.length > 0, id);
  }
  assert.ok(claimOf(REPORT, "turns-after-first-green-test").measured.includes("140 steps after the first green test at step 60"));
  assert.ok(claimOf(REPORT, "turns-after-first-green-test").measured.includes("never green"));
  assert.ok(claimOf(REPORT, "mistake-classes-fall").measured.includes("not measured by this run"));

  // Every claim carries the plan page it comes from.
  assert.equal(REPORT.claims.length, 4);
  for (const claim of REPORT.claims) assert.match(claim.source, /^(OVR|LONG)-\d+ \/ /u);
  assert.deepEqual(
    longClaimVerdicts(REPORT.baseline, REPORT.setu, REPORT.comparison),
    REPORT.claims,
  );

  // Both stated numbers are met on this run, so the report makes the verdict it claims.
  assert.equal(REPORT.claimsMet, true);
  assert.match(REPORT.verdict, /^Verdict: the two numbers the plan states are met on this run\./u);
  assert.ok(REPORT.verdict.includes("99.4% below the baseline"), REPORT.verdict);
  assert.ok(REPORT.verdict.includes("3.5% of steps"), REPORT.verdict);
  // The caveat is in the verdict itself, not only in the doc comment.
  assert.ok(REPORT.verdict.includes("naive baseline"), REPORT.verdict);
  assert.ok(REPORT.verdict.includes("upper bound"), REPORT.verdict);

  // A claim that is not met gets the number, and no verdict.
  const expensive = reportWithSetuTokens(10_000_000);
  assert.equal(expensive.comparison.tokensPerPatchReducedPercent < 0, true);
  const missedToken = claimOf(expensive, "token-cost-per-accepted-patch");
  assert.equal(missedToken.met, false);
  assert.equal(expensive.claimsMet, false);
  assert.match(expensive.verdict, /^Verdict: no verdict\./u);
  assert.ok(expensive.verdict.includes("not met on this run"), expensive.verdict);
  assert.ok(expensive.verdict.includes("target at least 55% below the baseline"), expensive.verdict);
  assert.ok(expensive.verdict.includes("no claim is made"), expensive.verdict);
  // The claim that is still met is reported as met, and the renderer says which is which.
  assert.equal(claimOf(expensive, "gate-failure-rate-per-step").met, true);
  const expensiveMarkdown = renderLongBaselineReport(expensive);
  assert.ok(expensiveMarkdown.includes("| not met |"), "the table marks the unmet claim");
  assert.ok(expensiveMarkdown.includes("| met |"), "the table marks the met claim");
  // The numbers of the two arms are still reported honestly, whatever the verdict.
  assert.equal(expensive.setu.tokens.total, 10_000_000);
  assert.ok(expensiveMarkdown.includes("10,000,000"), "the measured number is printed");

  // A run that ran no check cannot meet the gate claim: there is no rate to be under 4%.
  const noGate: LongTaskRun = { ...SETU_RUN, checks: [], steps: 200 };
  const noGateReport = buildLongBaselineReport(
    TASK,
    BASELINE_RUN,
    BASELINE_GRADE,
    noGate,
    gradeLongRun(TASK, noGate),
  );
  assert.equal(noGateReport.setu.gateFailureRate, null);
  const noGateClaim = claimOf(noGateReport, "gate-failure-rate-per-step");
  assert.equal(noGateClaim.met, false);
  assert.equal(noGateClaim.measured, "not measured: the setu run ran no gate check");
  assert.equal(noGateReport.claimsMet, false);
  assert.match(noGateReport.verdict, /^Verdict: no verdict\./u);
});

// ---------------------------------------------------------------------------------------------
// 5. The renderings
// ---------------------------------------------------------------------------------------------

test("long-task baseline: the Markdown table, the JSON and the fixture", () => {
  const markdown = renderLongBaselineReport(REPORT);

  // The page has a title, the task, the table, the claims and the verdict, in that order.
  assert.ok(markdown.startsWith("# Long-task benchmark: baseline and Setu\n"));
  assert.ok(markdown.endsWith("\n"));
  assert.ok(markdown.includes(`Task \`${TASK.id}\`: ${TASK.title}`));
  const numbers = markdown.indexOf("## The numbers");
  const claims = markdown.indexOf("## The plan's claims");
  const verdict = markdown.indexOf("## Verdict");
  assert.ok(numbers > 0 && claims > numbers && verdict > claims, "the sections are in order");

  // The table has both arms on every row, and every row has the same number of cells.
  assert.ok(
    markdown.includes(
      `| Number | Baseline (\`${LONG_BASELINE_AGENT_NAME}\`) | Setu (\`${LONG_SETU_AGENT_NAME}\`) | Difference |`,
    ),
  );
  assert.ok(markdown.includes("| Steps played | 200 | 200 | 0 |"));
  assert.ok(markdown.includes("| Tokens, total | 886,028 | 12,074 | -98.6% |"));
  assert.ok(markdown.includes("| Tokens per accepted patch | 177,205.6 | 1,006.2 | -99.4% |"));
  assert.ok(markdown.includes("| Gate checks run | 0 | 92 | +92 |"));
  assert.ok(markdown.includes("| Gate failure rate (% of steps) | n/a - no gate was run | 3.5% | n/a |"));
  assert.ok(markdown.includes("| First green test | none | step 60 | n/a |"));
  assert.ok(markdown.includes("| Steps after the first green test | n/a | 140 | n/a |"));
  assert.ok(markdown.includes("| Grader | failed (11 failures) | passed | - |"));
  const tableRows = markdown.split("\n").filter((line) => line.startsWith("| "));
  for (const line of tableRows) {
    const cells = line.split("|").length - 2;
    assert.ok(cells === 3 || cells === 4 || cells === 5, `a table row has 3, 4 or 5 cells: ${line}`);
  }

  // The tokens by kind: the baseline spends its tokens on reads and none on the gate.
  assert.ok(markdown.includes("| read | 884,125 | 10,422 |"));
  assert.ok(markdown.includes("| check | 0 | 1,006 |"));
  assert.ok(markdown.includes("| ask | 0 | 184 |"));

  // The claims table says which claim is met and which has no target stated.
  assert.ok(markdown.includes("| met |"));
  assert.ok(markdown.includes("| no target stated |"));
  assert.equal(markdown.split("| no target stated |").length - 1, 2);

  // The verdict is the report's verdict, and the baseline's grader failures are explained.
  assert.ok(markdown.includes(REPORT.verdict));
  assert.ok(markdown.includes("### Why the baseline fails the grader"));
  for (const failure of BASELINE_GRADE.failures) {
    assert.ok(markdown.includes(`- ${failure}`), failure);
  }

  // The fixture is the rendering, byte for byte.
  const golden = readFileSync(join(REPORT_FIXTURES, "expected", "report.md"), "utf8");
  assert.equal(markdown, golden);

  // The JSON is the report, and it parses back to the same object.
  const json = renderLongBaselineReportJson(REPORT);
  assert.ok(json.endsWith("\n"));
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(REPORT)));
  assert.equal(json, renderLongBaselineReportJson(REPORT));

  // The one-shot runner builds the same report as the two runs and the builder.
  assert.deepEqual(runLongBaselineReport(TASK), REPORT);
  assert.equal(renderLongBaselineReport(runLongBaselineReport(TASK)), markdown);
});
