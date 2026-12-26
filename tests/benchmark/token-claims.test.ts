/** Acceptance test — the token claims are measured (audit finding P2, prompt 07).
 *
 * Plan: OVR-009 / token-economy.md ("Five mechanisms, each measured separately in the token
 * benchmark"), SUCCESS-METRICS ("Token saving on a 40-turn task: 55% fewer tokens than writing 3
 * targets by hand — token counter on the benchmark task set").
 *
 * The audit (docs/audit/REPOSITORY_AUDIT.md, finding P2 "the token benchmark measures one
 * mechanism of five") found the repository quoting 43.6% — the module summary on three one-shot
 * tasks — against a 55% claim about a whole 40-turn task. Report v2 (src/benchmark/report.ts)
 * puts the 40-turn agent task (src/benchmark/agent-task.ts, WP-085) beside that number and says
 * which of the five mechanisms each measurement covers and what is still unmeasured.
 *
 * This test is what makes the two numbers a measurement rather than a sentence:
 *
 *   1. "benchmark: the token claims are measured" — the acceptance test: the numbers the
 *      committed page states are the numbers the benchmarks compute, in both directions (a
 *      number typed by hand, or a benchmark that moved, fails it), and the page states what is
 *      not measured;
 *   2. the two measurements: (a) the module-summary saving on the three v1 tasks, (b) the
 *      40-turn agent-task saving, each equal to what the benchmark it comes from computes;
 *   3. the mechanism account: the plan's five mechanisms, which measurement covers each, and the
 *      ones no measurement covers;
 *   4. the verdict: the two measured numbers against the one claim, neither reported as meeting it;
 *   5. determinism: the same two measurements render the same bytes, with no timestamp and no
 *      absolute path;
 *   6. the prose that quotes the benchmark: the token-benchmark sentences of
 *      docs/guides/overview.md and README.md state the measured numbers, so neither can go stale
 *      behind the report.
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
  AGENT_BASELINE_AGENT_NAME,
  AGENT_SETU_AGENT_NAME,
  buildAgentTaskReport,
  createBaselineAgent,
  createSetuAgent,
  gradeAgentRun,
  loadAgentTask,
  runAgentTask,
  type AgentTaskReport,
} from "../../src/benchmark/agent-task.js";
import {
  agentTaskMeasurement,
  buildBenchmarkReport,
  buildTokenBenchmarkV2,
  formatPercent,
  renderTokenBenchmarkV2Json,
  renderTokenBenchmarkV2Markdown,
  TOKEN_BENCHMARK_V2_AGENT_FIXTURE_DIRECTORY,
  TOKEN_BENCHMARK_V2_KIND,
  TOKEN_BENCHMARK_V2_MECHANISMS,
  TOKEN_BENCHMARK_V2_VERSION,
  type TokenBenchmarkV2,
  type TokenBenchmarkV2Mechanism,
} from "../../src/benchmark/report.js";
import { loadTaskSet } from "../../src/benchmark/taskset.js";

/** The compiled test runs from dist/tests/benchmark, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "benchmark");
const AGENT_FIXTURES = join(ROOT, "tests", "fixtures", "benchmark-agent-task");

/** The committed v1 report and the committed v2 report, and the v1 JSON beside it. */
const DOC_V1_MD = join(ROOT, "docs", "benchmark", "token-benchmark-v1.md");
const DOC_V1_JSON = join(ROOT, "docs", "benchmark", "token-benchmark-v1.json");
const DOC_V2_MD = join(ROOT, "docs", "benchmark", "token-benchmark-v2.md");
const DOC_V2_JSON = join(ROOT, "docs", "benchmark", "token-benchmark-v2.json");

/** (a) The v1 measurement: the module summary on the fixture task set, measured once. */
const v1Report = buildBenchmarkReport(loadTaskSet(FIXTURES));

/** (b) The 40-turn agent task, run here the way the generator runs it. */
const agentTaskReport: AgentTaskReport = measureAgentTask();

/** Report v2 over the two measurements. */
const v2: TokenBenchmarkV2 = buildTokenBenchmarkV2(v1Report, agentTaskReport);

/** The 40-turn agent task, run here from the fixture directory — the same run the generator
 *  makes, through `src/benchmark/agent-task.ts`'s own API. */
function measureAgentTask(): AgentTaskReport {
  const task = loadAgentTask(AGENT_FIXTURES);
  const run = runAgentTask(task, createSetuAgent(), AGENT_SETU_AGENT_NAME);
  const grade = gradeAgentRun(task, run);
  const baselineRun = runAgentTask(task, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME);
  const baselineGrade = gradeAgentRun(task, baselineRun);
  return buildAgentTaskReport(task, run, grade, { run: baselineRun, grade: baselineGrade });
}

/** The markdown page the generator would write. */
const v2Markdown = renderTokenBenchmarkV2Markdown(v2);

/** The JSON the generator would write. */
const v2Json = renderTokenBenchmarkV2Json(v2);

/** A mechanism of the report by id, or a failed assertion naming it. */
function mechanismOf(id: string): TokenBenchmarkV2Mechanism {
  const mechanism = v2.mechanisms.find((candidate) => candidate.id === id);
  assert.ok(mechanism !== undefined, `the report accounts for the mechanism ${id}`);
  return mechanism;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("benchmark: the token claims are measured", () => {
  // The report is the v2 report, built from the two measurements.
  assert.equal(v2.schemaVersion, TOKEN_BENCHMARK_V2_VERSION);
  assert.equal(v2.kind, TOKEN_BENCHMARK_V2_KIND);
  assert.equal(v2.moduleSummary, v1Report, "v2 carries the v1 report as measured");

  // (a) The module-summary number is the v1 number: 43.6% on the three fixture tasks.
  assert.equal(v2.moduleSummary.aggregate.tasks, 3, "the v1 task set is three tasks");
  assert.equal(v2.moduleSummary.aggregate.fullSourceTokens, 4442);
  assert.equal(v2.moduleSummary.aggregate.summaryTokens, 2506);
  assert.equal(v2.moduleSummary.aggregate.savedPercent, 43.6);
  assert.equal(v2.verdict.moduleSummaryPercent, 43.6);
  assert.equal(v2.verdict.moduleSummaryStatus, "below-claim");

  // (b) The 40-turn agent-task number is the one agent-task.ts computes: 3,719 against 17,382.
  assert.equal(v2.agentTask.taskId, "add-currency-field");
  assert.equal(v2.agentTask.turns, 40, "the task is the 40-turn task");
  assert.equal(v2.agentTask.expectedTurns, 40);
  assert.equal(v2.agentTask.setuTokens, 3719);
  assert.equal(v2.agentTask.baselineTokens, 17382);
  assert.equal(v2.agentTask.savedTokens, 17382 - 3719);
  assert.equal(v2.agentTask.savedPercent, 78.6);
  assert.equal(v2.verdict.agentTaskPercent, 78.6);
  assert.equal(v2.verdict.agentTaskStatus, "above-claim");
  assert.equal(v2.agentTask.setu.tokens.total, v2.agentTask.setuTokens);
  assert.equal(v2.agentTask.baseline.tokens.total, v2.agentTask.baselineTokens);
  assert.ok(v2.agentTask.setu.gradePassed, "the Setu run is graded on the final state");
  assert.ok(v2.agentTask.baseline.gradePassed, "the baseline is graded by the same grader");

  // The two numbers are two numbers: neither is the other one restated.
  assert.notEqual(v2.verdict.moduleSummaryPercent, v2.verdict.agentTaskPercent);

  // The committed page states exactly the numbers the benchmarks compute — a hand edit to the
  // page, or a benchmark that moved, fails here.
  assert.equal(readFileSync(DOC_V2_MD, "utf8"), v2Markdown, "docs/benchmark/token-benchmark-v2.md is generated");
  assert.equal(readFileSync(DOC_V2_JSON, "utf8"), v2Json, "docs/benchmark/token-benchmark-v2.json is generated");
  assert.ok(v2Markdown.includes(formatPercent(43.6)), "the page states the module-summary saving");
  assert.ok(v2Markdown.includes(formatPercent(78.6)), "the page states the agent-task saving");
  assert.ok(v2Markdown.includes("3719"), "the page states the Setu run's tokens");
  assert.ok(v2Markdown.includes("17382"), "the page states the baseline's tokens");
  const committed = JSON.parse(readFileSync(DOC_V2_JSON, "utf8")) as TokenBenchmarkV2;
  assert.equal(committed.verdict.moduleSummaryPercent, v1Report.aggregate.savedPercent);
  assert.equal(committed.agentTask.savedPercent, agentTaskReport.baseline?.savedPercent);

  // The page states what is unmeasured, in the page and in the JSON.
  assert.equal(v2.mechanisms.length, 5, "the plan has five token-economy mechanisms");
  assert.deepEqual(
    v2.verdict.unmeasured,
    ["Pack hash cache", "Structured diagnostics", "Compact grammar"],
    "the report names the mechanisms no measurement covers",
  );
  assert.deepEqual(v2.verdict.partlyMeasured, ["Deterministic diff"]);
  assert.ok(
    v2Markdown.includes("Not measured at all (3 of 5):"),
    "the page carries the list of what is not measured",
  );
  for (const name of v2.verdict.unmeasured) {
    assert.ok(v2Markdown.includes(name), `the page names the unmeasured mechanism ${name}`);
  }
  assert.ok(
    v2Markdown.includes("## (c) The plan's five mechanisms: what is measured and what is not"),
    "the page has the mechanism-coverage section",
  );
  assert.ok(
    v2Markdown.includes("Neither figure settles the claim"),
    "the page says the claim is not settled by either number",
  );
});

// ---------------------------------------------------------------------------------------------
// 2. The two measurements
// ---------------------------------------------------------------------------------------------

test("benchmark: v2's module-summary numbers are the v1 measurement", () => {
  const rows = v2.moduleSummary.tasks;
  assert.equal(rows.length, 3, "one row per v1 task");
  let fullSource = 0;
  let summary = 0;
  for (const row of rows) {
    assert.equal(row.savedTokens, row.fullSourceTokens - row.summaryTokens);
    fullSource += row.fullSourceTokens;
    summary += row.summaryTokens;
  }
  assert.equal(v2.moduleSummary.aggregate.fullSourceTokens, fullSource);
  assert.equal(v2.moduleSummary.aggregate.summaryTokens, summary);
  assert.equal(
    v2.moduleSummary.aggregate.savedPercent,
    v2.moduleSummary.verdict.measuredPercent,
    "the v1 verdict is the v1 aggregate",
  );
});

test("benchmark: v2's agent-task numbers are the run agent-task.ts makes", () => {
  const report = agentTaskReport;
  const baseline = report.baseline;
  assert.ok(baseline !== null, "the agent-task report carries its baseline");
  assert.equal(report.turns, 40);
  assert.equal(baseline.turns, 40);
  assert.equal(v2.agentTask.setuTokens, report.tokens.total);
  assert.equal(v2.agentTask.baselineTokens, baseline.tokens.total);
  assert.equal(v2.agentTask.savedTokens, baseline.savedTokens);
  assert.equal(v2.agentTask.savedPercent, baseline.savedPercent);
  assert.equal(v2.agentTask.setu.tokens.read, report.tokens.read);
  assert.equal(v2.agentTask.setu.tokens.edit, report.tokens.edit);
  assert.equal(v2.agentTask.setu.tokens.check, report.tokens.check);
  assert.equal(v2.agentTask.setu.tokens.ask, report.tokens.ask);
  assert.equal(v2.agentTask.baseline.tokens.read, baseline.tokens.read);
  assert.equal(v2.agentTask.baseline.tokens.edit, baseline.tokens.edit);
  assert.equal(v2.agentTask.setu.checks.total, report.checks.total);
  assert.equal(v2.agentTask.baseline.checks.passed, baseline.checks.passed);
  assert.equal(v2.agentTask.fixtureDirectory, TOKEN_BENCHMARK_V2_AGENT_FIXTURE_DIRECTORY);

  // The measurement is a run, not a constant: two runs of the same task and the same agents
  // give the same numbers, and the helper reads the same numbers out of the report.
  const again = measureAgentTask();
  assert.deepEqual(agentTaskMeasurement(again), v2.agentTask, "the same task measures the same");
  assert.ok(v2.agentTask.savedTokens > 0, "the Setu run spends fewer tokens than the baseline");
  assert.ok(v2.agentTask.setuTokens < v2.agentTask.baselineTokens);

  // A report without a baseline has no saving to state: the measurement refuses rather than
  // inventing one.
  const task = loadAgentTask(AGENT_FIXTURES);
  const soloRun = runAgentTask(task, createSetuAgent(), AGENT_SETU_AGENT_NAME);
  const solo = buildAgentTaskReport(task, soloRun, gradeAgentRun(task, soloRun));
  assert.equal(solo.baseline, null);
  assert.throws(() => agentTaskMeasurement(solo), /no baseline/);
});

// ---------------------------------------------------------------------------------------------
// 3. The mechanism account
// ---------------------------------------------------------------------------------------------

test("benchmark: the report says which of the five mechanisms each measurement covers", () => {
  assert.deepEqual(
    v2.mechanisms.map((mechanism) => mechanism.id),
    ["module-summary", "pack-hash-cache", "structured-diagnostics", "deterministic-diff", "compact-grammar"],
    "the five mechanisms of OVR-009, in the plan's order",
  );
  assert.equal(v2.mechanisms, TOKEN_BENCHMARK_V2_MECHANISMS, "the account is the module's table");

  const summary = mechanismOf("module-summary");
  assert.equal(summary.coverage, "measured");
  assert.deepEqual(summary.measuredBy, ["v1"]);

  const diff = mechanismOf("deterministic-diff");
  assert.equal(diff.coverage, "partly-measured");
  assert.deepEqual(diff.measuredBy, ["agent-task"]);

  for (const id of ["pack-hash-cache", "structured-diagnostics", "compact-grammar"]) {
    const mechanism = mechanismOf(id);
    assert.equal(mechanism.coverage, "not-measured", `${id} is not measured`);
    assert.deepEqual(mechanism.measuredBy, [], `${id} names no measurement`);
    assert.ok(mechanism.note.length > 0, `${id} says so in words`);
  }

  // Every mechanism is either measured by one of the two measurements or reported unmeasured:
  // the account has no third state and nothing is silently dropped.
  for (const mechanism of v2.mechanisms) {
    if (mechanism.coverage === "not-measured") {
      assert.ok(v2.verdict.unmeasured.includes(mechanism.name), `${mechanism.name} is listed unmeasured`);
      assert.equal(mechanism.measuredBy.length, 0);
    } else {
      assert.ok(mechanism.measuredBy.length > 0, `${mechanism.name} names its measurement`);
    }
  }
  assert.equal(v2.verdict.unmeasured.length, 3, "three of the five mechanisms are not measured");
  assert.equal(v2.verdict.partlyMeasured.length, 1, "one is measured in part");
  assert.equal(
    v2.verdict.unmeasured.length + v2.verdict.partlyMeasured.length,
    4,
    "the module summary is the one mechanism measured outright",
  );

  // The page carries the table and the notes, not only the JSON.
  assert.ok(v2Markdown.includes("| Mechanism | Plan's estimate | Measured by | Coverage |"));
  assert.ok(v2Markdown.includes("| Deterministic diff | 60% on review turns | agent-task | partly-measured |"));
  assert.ok(v2Markdown.includes("| Compact grammar |"));
  assert.ok(v2Markdown.includes("**Partly measured:** Deterministic diff."));
});

// ---------------------------------------------------------------------------------------------
// 4. The verdict
// ---------------------------------------------------------------------------------------------

test("benchmark: neither measured number is reported as meeting the claim", () => {
  const verdict = v2.verdict;
  assert.equal(verdict.claimPercent, 55, "the claim is the plan's 55%");
  assert.equal(verdict.claimSource, "docs/setu-plan/00-overview/success-metrics.md");
  assert.ok(verdict.claimText.includes("40-turn task"));
  assert.equal(verdict.moduleSummaryStatus, "below-claim");
  assert.equal(verdict.agentTaskStatus, "above-claim");

  // The statement carries both numbers and the unmeasured count, all from the measurements.
  assert.ok(verdict.statement.includes(formatPercent(verdict.moduleSummaryPercent)));
  assert.ok(verdict.statement.includes(formatPercent(verdict.agentTaskPercent)));
  assert.ok(verdict.statement.includes(`${verdict.unmeasured.length} of the ${v2.mechanisms.length} mechanisms`));
  assert.ok(verdict.statement.includes("Neither figure settles the claim"));

  // The scope note says what the claim is about that neither measurement reproduces.
  assert.ok(verdict.scopeNote.includes("five token-economy mechanisms"));
  assert.ok(verdict.scopeNote.includes("three targets"));
  assert.ok(v2Markdown.includes(verdict.scopeNote));

  // The claim is not marked met anywhere in the page.
  assert.ok(!v2Markdown.includes("meets-claim"));
  assert.ok(v2Markdown.includes("The claim is not marked met on the strength of either"));
});

// ---------------------------------------------------------------------------------------------
// 5. Determinism
// ---------------------------------------------------------------------------------------------

test("benchmark: the v2 report renders the same bytes and carries no clock or path", () => {
  const second = buildTokenBenchmarkV2(buildBenchmarkReport(loadTaskSet(FIXTURES)), measureAgentTask());
  assert.equal(renderTokenBenchmarkV2Markdown(second), v2Markdown, "the markdown is deterministic");
  assert.equal(renderTokenBenchmarkV2Json(second), v2Json, "the JSON is deterministic");

  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v2Json), "the JSON carries no timestamp");
  assert.ok(!v2Json.includes(ROOT), "the JSON carries no absolute path");
  assert.ok(!v2Markdown.includes(ROOT), "the markdown carries no absolute path");
  assert.ok(!v2Json.includes(here), "the JSON carries no path of the test's own");

  // The JSON round-trips to the report the page was rendered from.
  const parsed = JSON.parse(v2Json) as TokenBenchmarkV2;
  assert.deepEqual(parsed.agentTask, v2.agentTask);
  assert.deepEqual(parsed.verdict, v2.verdict);
  assert.deepEqual(parsed.mechanisms, v2.mechanisms);

  // The v1 page is still the v1 report: v2 was an addition, not a rewrite.
  assert.ok(readFileSync(DOC_V1_MD, "utf8").startsWith("# Token benchmark report v1"));
  const v1Json = JSON.parse(readFileSync(DOC_V1_JSON, "utf8")) as { aggregate: { savedPercent: number } };
  assert.equal(v1Json.aggregate.savedPercent, v1Report.aggregate.savedPercent);
});

// ---------------------------------------------------------------------------------------------
// 6. The prose that quotes the benchmark
// ---------------------------------------------------------------------------------------------

test("benchmark: the docs quote the measured numbers, not a stale one", () => {
  const overview = readFileSync(join(ROOT, "docs", "guides", "overview.md"), "utf8");
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");

  /** A percentage as the page may write it: `43.6%` in overview.md, `43.6 %` in README.md. */
  const percentForms = (value: number): readonly string[] => [
    formatPercent(value),
    `${value.toFixed(1)} %`,
  ];
  /** The baseline's tokens as a page may write them: 17382 or 17,382. */
  const tokenForms = (value: number): readonly string[] => [
    String(value),
    value.toLocaleString("en-US"),
  ];

  for (const [name, text] of [
    ["docs/guides/overview.md", overview],
    ["README.md", readme],
  ] as const) {
    assert.ok(
      percentForms(v2.verdict.moduleSummaryPercent).some((form) => text.includes(form)),
      `${name} states the module-summary saving ${formatPercent(v2.verdict.moduleSummaryPercent)}`,
    );
    assert.ok(
      percentForms(v2.verdict.agentTaskPercent).some((form) => text.includes(form)),
      `${name} states the agent-task saving ${formatPercent(v2.verdict.agentTaskPercent)}`,
    );
    assert.ok(
      tokenForms(v2.agentTask.baselineTokens).some((form) => text.includes(form)),
      `${name} states the baseline's ${v2.agentTask.baselineTokens} tokens`,
    );
  }

  // overview.md points at both reports, so a reader of the summary reaches the measurement.
  assert.ok(overview.includes("benchmark/token-benchmark-v2.md"), "overview links the v2 report");
  assert.ok(overview.includes("benchmark/token-benchmark-v1.md"), "overview links the v1 report");
  // The README's known-gaps bullet names the mechanisms that are still unmeasured. The bullet is
  // wrapped across lines, so the text is compared with its runs of whitespace collapsed.
  const readmeFlat = readme.replace(/\s+/g, " ");
  for (const name of v2.verdict.unmeasured) {
    assert.ok(
      readmeFlat.includes(name.toLowerCase()),
      `README names the unmeasured mechanism ${name.toLowerCase()}`,
    );
  }
});
