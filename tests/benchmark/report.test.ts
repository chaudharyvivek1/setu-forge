/** WP-043 acceptance test — the token benchmark report v1.
 *
 * Plan: OVR-009 / token-economy.md (the module summary is "measured separately in the token
 * benchmark"), SUCCESS-METRICS ("Token saving on a 40-turn task: 55% fewer tokens than writing 3
 * targets by hand — token counter on the benchmark task set"). Work package: WP-043.
 *
 * The report is built from the fixture task set (tests/fixtures/benchmark, WP-042) by
 * `process/benchmark/report.ts`, rendered to markdown and JSON, and committed as
 * docs/benchmark/token-benchmark-v1.{md,json} by tools/gen-benchmark-report.mjs.
 *
 * Sections:
 *   1. "benchmark: token benchmark report v1" — the acceptance test itself: the report builds
 *      from the task set, renders to the same bytes twice, carries the aggregate saving and the
 *      verdict, and the committed docs page is byte-for-byte the generated one;
 *   2. the rows: one per task, agreeing with the WP-042 measurement, source -> summary -> saving;
 *   3. the aggregate: both sides summed, the saving a percentage of the whole full source, the
 *      lowest and highest task saving, and the empty set;
 *   4. the verdict: below, meeting and above the claim, and a caller's own claim;
 *   5. the renderings: the markdown page (method, per-task table, aggregate, verdict), the JSON
 *      round trip, the one-line formatters;
 *   6. determinism: the same task set reports the same bytes on every run, and nothing in the
 *      report is a timestamp or an absolute path.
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
  aggregateRows,
  BENCHMARK_ESTIMATOR_FORMULA,
  BENCHMARK_ESTIMATOR_NAME,
  BENCHMARK_FIXTURE_DIRECTORY,
  BENCHMARK_REPORT_CLAIM_PERCENT,
  BENCHMARK_REPORT_CLAIM_SOURCE,
  BENCHMARK_REPORT_CLAIM_TEXT,
  BENCHMARK_REPORT_KIND,
  BENCHMARK_REPORT_VERSION,
  buildBenchmarkReport,
  formatAggregate,
  formatPercent,
  formatReportRow,
  renderBenchmarkReportJson,
  renderBenchmarkReportMarkdown,
  roundToTenth,
  verdictFor,
  type BenchmarkReport,
  type BenchmarkReportRow,
} from "../../process/benchmark/report.js";
import { measureTaskSet } from "../../process/benchmark/run.js";
import {
  CHARS_PER_TOKEN,
  loadTaskSet,
  type BenchmarkTaskSet,
} from "../../process/benchmark/taskset.js";

/** The compiled test runs from dist/tests/benchmark, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "benchmark");

/** The committed report, and the page the generator writes. */
const DOC_MD = join(ROOT, "docs", "benchmark", "token-benchmark-v1.md");
const DOC_JSON = join(ROOT, "docs", "benchmark", "token-benchmark-v1.json");

/** The task set the fixtures hold, loaded once. */
const taskSet: BenchmarkTaskSet = loadTaskSet(FIXTURES);

/** The report of the fixture task set, built once. */
const report: BenchmarkReport = buildBenchmarkReport(taskSet);

/** A row of the report by task id, or a failed assertion naming the id. */
function rowOf(id: string): BenchmarkReportRow {
  const row = report.tasks.find((candidate) => candidate.taskId === id);
  assert.ok(row !== undefined, `the report has a row for ${id}`);
  return row;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("benchmark: token benchmark report v1", () => {
  // The report describes the fixture task set on the counter the benchmark uses.
  assert.equal(report.schemaVersion, BENCHMARK_REPORT_VERSION);
  assert.equal(report.kind, BENCHMARK_REPORT_KIND);
  assert.equal(report.taskSet.name, taskSet.name);
  assert.equal(report.taskSet.schemaVersion, taskSet.schemaVersion);
  assert.equal(report.tasks.length, taskSet.tasks.length, "one row per task");

  // The method names the estimator and the fixture set the numbers come from.
  assert.equal(report.method.estimator.name, BENCHMARK_ESTIMATOR_NAME);
  assert.equal(report.method.estimator.formula, BENCHMARK_ESTIMATOR_FORMULA);
  assert.equal(report.method.estimator.charsPerToken, CHARS_PER_TOKEN);
  assert.equal(report.method.fixtureDirectory, BENCHMARK_FIXTURE_DIRECTORY);
  assert.equal(report.method.taskSet.name, taskSet.name);
  assert.equal(report.method.taskSet.tasks, taskSet.tasks.length);

  // Every task of the set measured a saving on both sides, and the summary is the smaller side.
  for (const row of report.tasks) {
    assert.ok(row.fullSourceTokens > 0, `${row.taskId} measured a full source`);
    assert.ok(row.summaryTokens > 0, `${row.taskId} measured a summary`);
    assert.ok(row.savedTokens > 0, `${row.taskId} saves tokens`);
    assert.ok(row.savingPositive, `${row.taskId} reports a positive saving`);
    assert.equal(row.savedTokens, row.fullSourceTokens - row.summaryTokens);
    assert.ok(row.summaryTokens < row.fullSourceTokens, `${row.taskId}: summary is smaller`);
  }

  // The aggregate saving is the one the measurements add up to, and it is on the page.
  const aggregate = report.aggregate;
  assert.equal(aggregate.tasks, taskSet.tasks.length);
  assert.equal(aggregate.savedTokens, aggregate.fullSourceTokens - aggregate.summaryTokens);
  assert.ok(aggregate.savedTokens > 0, "the set saves tokens in aggregate");
  assert.equal(aggregate.tasksSavingTokens, aggregate.tasks);
  const aggregateText = formatAggregate(aggregate);
  assert.ok(
    aggregateText.includes(`${aggregate.savedTokens} tokens saved`),
    `the aggregate line names the saved tokens: ${aggregateText}`,
  );

  // The report renders deterministically: the same task set gives the same bytes every time.
  const markdown = renderBenchmarkReportMarkdown(report);
  const json = renderBenchmarkReportJson(report);
  const again = buildBenchmarkReport(loadTaskSet(FIXTURES));
  assert.equal(renderBenchmarkReportMarkdown(again), markdown, "markdown is deterministic");
  assert.equal(renderBenchmarkReportJson(again), json, "json is deterministic");
  assert.deepEqual(again, report, "two builds of the same task set are equal");

  // The page carries the aggregate saving, the per-task rows, the method and the verdict.
  assert.ok(markdown.includes(formatPercent(aggregate.savedPercent)), "the page shows the aggregate %");
  assert.ok(
    markdown.includes(`**Aggregate saving: ${formatPercent(aggregate.savedPercent)}.**`),
    "the page states the aggregate saving",
  );
  for (const row of report.tasks) {
    assert.ok(markdown.includes(`\`${row.taskId}\``), `the page lists ${row.taskId}`);
    assert.ok(
      markdown.includes(`${row.fullSourceTokens} | ${row.summaryTokens} | ${row.savedTokens}`),
      `the page shows the tokens of ${row.taskId}`,
    );
  }
  assert.ok(markdown.includes("## Method"), "the page has the method section");
  assert.ok(markdown.includes(BENCHMARK_ESTIMATOR_FORMULA), "the page names the estimator formula");
  assert.ok(markdown.includes(BENCHMARK_FIXTURE_DIRECTORY), "the page names the fixture set");
  assert.ok(markdown.includes("## Verdict against the plan's claim"), "the page has the verdict");
  assert.ok(markdown.includes(BENCHMARK_REPORT_CLAIM_TEXT), "the page quotes the claim");
  assert.ok(markdown.includes(report.verdict.statement), "the page states the verdict");

  // The verdict is honest: it says what was measured and does not call the claim met when the
  // measured saving is short of it.
  assert.equal(report.verdict.claimPercent, BENCHMARK_REPORT_CLAIM_PERCENT);
  assert.equal(report.verdict.claimSource, BENCHMARK_REPORT_CLAIM_SOURCE);
  assert.equal(report.verdict.measuredPercent, aggregate.savedPercent);
  assert.equal(report.verdict.meetsClaim, aggregate.savedPercent >= BENCHMARK_REPORT_CLAIM_PERCENT);
  if (aggregate.savedPercent < BENCHMARK_REPORT_CLAIM_PERCENT) {
    assert.equal(report.verdict.status, "below-claim");
    assert.ok(report.verdict.statement.includes("below the claim"), report.verdict.statement);
  }

  // The committed page is the generated one, byte for byte, and so is the JSON beside it.
  assert.equal(readFileSync(DOC_MD, "utf8"), markdown, "docs/benchmark/token-benchmark-v1.md is generated");
  assert.equal(
    readFileSync(DOC_JSON, "utf8"),
    json,
    "docs/benchmark/token-benchmark-v1.json is generated",
  );
});

// ---------------------------------------------------------------------------------------------
// 2. The rows
// ---------------------------------------------------------------------------------------------

test("benchmark report: one row per task, agreeing with the measurement", () => {
  const measurements = measureTaskSet(taskSet);
  assert.equal(report.tasks.length, measurements.length);

  for (const [index, measurement] of measurements.entries()) {
    const task = taskSet.tasks[index];
    assert.ok(task !== undefined);
    const row = report.tasks[index];
    assert.ok(row !== undefined);
    assert.equal(row.taskId, measurement.taskId);
    assert.equal(row.taskId, task.id);
    assert.equal(row.kind, measurement.kind);
    assert.equal(row.title, task.title);
    assert.equal(row.modulePath, measurement.modulePath);
    assert.equal(row.files, measurement.files.length);
    assert.equal(row.fullSourceTokens, measurement.fullSourceTokens);
    assert.equal(row.fullSourceLines, measurement.fullSourceLines);
    assert.equal(row.fullSourceBytes, measurement.fullSourceBytes);
    assert.equal(row.summaryTokens, measurement.summaryTokens);
    assert.equal(row.summaryLines, measurement.summaryLines);
    assert.equal(row.savedTokens, measurement.savedTokens);
    assert.equal(row.savedPercent, measurement.savedPercent);
    assert.equal(row.savingPositive, measurement.savingPositive);
  }

  // The rows keep the order the task set lists them in.
  assert.deepEqual(
    report.tasks.map((row) => row.taskId),
    taskSet.tasks.map((task) => task.id),
  );

  // The three shapes of edit the plan names each have a row with a saving.
  for (const kind of ["add-function", "fix-bug", "rename-item"] as const) {
    const rows = report.tasks.filter((row) => row.kind === kind);
    assert.ok(rows.length > 0, `the report has a ${kind} row`);
    for (const row of rows) assert.ok(row.savedPercent > 0, `${row.taskId} saves a percentage`);
  }
});

// ---------------------------------------------------------------------------------------------
// 3. The aggregate
// ---------------------------------------------------------------------------------------------

test("benchmark report: the aggregate sums both sides and the saving", () => {
  const aggregate = report.aggregate;
  let fullSourceTokens = 0;
  let summaryTokens = 0;
  let fullSourceLines = 0;
  let summaryLines = 0;
  let fullSourceBytes = 0;
  for (const row of report.tasks) {
    fullSourceTokens += row.fullSourceTokens;
    summaryTokens += row.summaryTokens;
    fullSourceLines += row.fullSourceLines;
    summaryLines += row.summaryLines;
    fullSourceBytes += row.fullSourceBytes;
  }
  assert.equal(aggregate.fullSourceTokens, fullSourceTokens);
  assert.equal(aggregate.summaryTokens, summaryTokens);
  assert.equal(aggregate.fullSourceLines, fullSourceLines);
  assert.equal(aggregate.summaryLines, summaryLines);
  assert.equal(aggregate.fullSourceBytes, fullSourceBytes);
  assert.equal(aggregate.savedTokens, fullSourceTokens - summaryTokens);
  assert.equal(
    aggregate.savedPercent,
    roundToTenth(((fullSourceTokens - summaryTokens) / fullSourceTokens) * 100),
  );

  // The saving is a percentage of the whole full source, not an average of the percentages.
  const percents = report.tasks.map((row) => row.savedPercent);
  const mean = percents.reduce((total, value) => total + value, 0) / percents.length;
  assert.ok(Math.abs(aggregate.savedPercent - mean) < 1.0, "the aggregate is a token-weighted %");

  assert.equal(aggregate.lowestSavedPercent, Math.min(...percents));
  assert.equal(aggregate.highestSavedPercent, Math.max(...percents));
  assert.ok(aggregate.lowestSavedPercent <= aggregate.savedPercent);
  assert.ok(aggregate.savedPercent <= aggregate.highestSavedPercent);

  // An empty set totals to zeros rather than to NaN.
  assert.deepEqual(aggregateRows([]), {
    tasks: 0,
    fullSourceTokens: 0,
    fullSourceLines: 0,
    fullSourceBytes: 0,
    summaryTokens: 0,
    summaryLines: 0,
    savedTokens: 0,
    savedPercent: 0,
    lowestSavedPercent: 0,
    highestSavedPercent: 0,
    tasksSavingTokens: 0,
  });

  // A set with no tasks builds a report that still renders and still carries a verdict.
  const empty: BenchmarkTaskSet = {
    schemaVersion: 1,
    name: "empty",
    description: "no tasks",
    tasks: [],
  };
  const emptyReport = buildBenchmarkReport(empty);
  assert.equal(emptyReport.tasks.length, 0);
  assert.equal(emptyReport.aggregate.tasks, 0);
  assert.equal(emptyReport.aggregate.savedPercent, 0);
  assert.equal(emptyReport.verdict.status, "below-claim");
  assert.ok(renderBenchmarkReportMarkdown(emptyReport).includes("## Aggregate"));
  assert.equal(JSON.parse(renderBenchmarkReportJson(emptyReport)).aggregate.tasks, 0);
});

// ---------------------------------------------------------------------------------------------
// 4. The verdict
// ---------------------------------------------------------------------------------------------

test("benchmark report: the verdict on a claim is stated as measured", () => {
  const below = verdictFor(43.6, 55);
  assert.equal(below.status, "below-claim");
  assert.equal(below.meetsClaim, false);
  assert.equal(below.claimPercent, 55);
  assert.equal(below.measuredPercent, 43.6);
  assert.ok(below.statement.includes("43.6%"), below.statement);
  assert.ok(below.statement.includes("55%"), below.statement);
  assert.ok(below.statement.includes("11.4 percentage points below"), below.statement);
  assert.ok(below.scopeNote.length > 0, "the verdict says what the claim covers");

  const meets = verdictFor(55, 55);
  assert.equal(meets.status, "meets-claim");
  assert.equal(meets.meetsClaim, true);
  assert.ok(meets.statement.includes("meets the claim"), meets.statement);

  const above = verdictFor(61.2, 55);
  assert.equal(above.status, "above-claim");
  assert.equal(above.meetsClaim, true);
  assert.ok(above.statement.includes("6.2 percentage points above"), above.statement);

  // The comparison is made on the figure the report prints, rounded to one decimal place.
  assert.equal(verdictFor(54.94, 55).status, "below-claim");
  assert.equal(verdictFor(54.94, 55).measuredPercent, 54.9);
  assert.equal(verdictFor(54.96, 55).measuredPercent, 55);
  assert.equal(verdictFor(54.96, 55).status, "meets-claim");
  assert.equal(verdictFor(0, 0).status, "meets-claim");

  // A caller may judge some other claim; the plan's claim is the default.
  const custom = verdictFor(70, 60, "a claim", "docs/somewhere.md");
  assert.equal(custom.claimText, "a claim");
  assert.equal(custom.claimSource, "docs/somewhere.md");
  assert.equal(custom.claimPercent, 60);
  assert.equal(custom.status, "above-claim");

  const report2 = buildBenchmarkReport(taskSet, { claimPercent: 40 });
  assert.equal(report2.verdict.claimPercent, 40);
  assert.equal(report2.verdict.status, "above-claim");
  assert.equal(report2.aggregate.savedPercent, report.aggregate.savedPercent);
});

// ---------------------------------------------------------------------------------------------
// 5. The renderings
// ---------------------------------------------------------------------------------------------

test("benchmark report: markdown and json renderings", () => {
  const markdown = renderBenchmarkReportMarkdown(report);
  assert.ok(markdown.startsWith("# Token benchmark report v1\n"), "the page has its title");
  assert.ok(markdown.endsWith("\n"), "the page ends with a newline");
  assert.ok(markdown.includes("| Task | Kind | Full source tokens | Summary tokens | Saved tokens | Saved % |"));
  assert.ok(markdown.includes("| Metric | Value |"));
  assert.ok(markdown.includes("| Lowest task saving |"));
  assert.ok(markdown.includes("| Highest task saving |"));
  assert.ok(markdown.includes("node tools/gen-benchmark-report.mjs"), "the page says how to regenerate");
  assert.ok(markdown.includes("docs/benchmark/README.md"), "the page points at the README");
  assert.ok(markdown.includes(BENCHMARK_REPORT_CLAIM_SOURCE), "the page names the claim's source");
  for (const row of report.tasks) {
    assert.ok(
      markdown.includes(
        `| \`${row.taskId}\` | ${row.kind} | ${row.fullSourceTokens} | ${row.summaryTokens} | ${row.savedTokens} | ${formatPercent(row.savedPercent)} |`,
      ),
      `the page has the table row of ${row.taskId}`,
    );
  }

  // The JSON is the report: it parses back to the same object.
  const json = renderBenchmarkReportJson(report);
  assert.ok(json.endsWith("\n"));
  assert.equal(json, `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(JSON.parse(json), report);
  const parsed = JSON.parse(json) as BenchmarkReport;
  assert.equal(parsed.aggregate.savedPercent, report.aggregate.savedPercent);
  assert.equal(parsed.verdict.status, report.verdict.status);

  // The one-line formatters.
  assert.equal(formatPercent(43.64), "43.6%");
  assert.equal(formatPercent(0), "0.0%");
  assert.equal(roundToTenth(43.64), 43.6);
  assert.equal(roundToTenth(43.65), 43.7);
  const row = rowOf("add-line-total");
  assert.equal(
    formatReportRow(row),
    `${row.taskId} [${row.kind}]: ${row.fullSourceTokens} tokens full source -> ${row.summaryTokens} tokens summary, ${row.savedTokens} tokens saved (${formatPercent(row.savedPercent)})`,
  );
  assert.ok(formatAggregate(report.aggregate).startsWith(`${report.aggregate.tasks} tasks: `));
});

// ---------------------------------------------------------------------------------------------
// 6. Determinism
// ---------------------------------------------------------------------------------------------

test("benchmark report: the report carries nothing that varies between runs", () => {
  const json = renderBenchmarkReportJson(report);
  // No timestamp, no absolute path, no clock reading.
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(json), false, "no ISO timestamp in the report");
  assert.equal(json.includes(ROOT), false, "no absolute path in the report");
  assert.equal("generatedAt" in report, false, "no generation time on the report");
  assert.equal(json.includes("dist/"), false, "no build output path in the report");

  // Ten builds of the same set give one page and one document.
  const markdown = renderBenchmarkReportMarkdown(report);
  for (let run = 0; run < 10; run += 1) {
    const built = buildBenchmarkReport(taskSet);
    assert.equal(renderBenchmarkReportMarkdown(built), markdown);
    assert.equal(renderBenchmarkReportJson(built), json);
  }

  // The markdown of the committed page is the markdown of the report, not a hand edit.
  assert.equal(readFileSync(DOC_MD, "utf8"), markdown);
});
