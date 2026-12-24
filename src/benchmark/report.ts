/** Setu compiler — the token benchmark report v1 (WP-043).
 *
 * Plan: OVR-009 / token-economy.md (the module summary is "measured separately in the token
 * benchmark": "A 40-line JSON description replaces a 600-line file"), SUCCESS-METRICS ("Token
 * saving on a 40-turn task: 55% fewer tokens than writing 3 targets by hand — token counter on
 * the benchmark task set"). Work package: WP-043.
 *
 * WP-042 (`src/benchmark/run.ts`) measures one task: the tokens of the task's input files as an
 * agent reads them by hand against the tokens of the module summary the compiler emits for the
 * same module. This module turns those measurements into the report: one row per task (source
 * tokens, summary tokens, the saving), the aggregate of the set, the method that produced the
 * numbers, and a verdict against the plan's claim.
 *
 * **The verdict is stated honestly.** The plan claims 55% fewer tokens on a 40-turn task that
 * uses all five mechanisms of OVR-009. Report v1 measures one mechanism — the module summary —
 * on the three fixture tasks, one summary read per task. The verdict therefore reports the
 * measured number as it is, says whether it reaches the claim, and says in the same breath that
 * the two figures do not cover the same thing. It does not round 43.6% up to 55%, and it does not
 * call the claim met when it is not.
 *
 * The report carries no timestamp, no absolute path and no iteration over an unordered map, so
 * the same task set renders to the same bytes on every run; `docs/benchmark/token-benchmark-v1.md`
 * and `docs/benchmark/token-benchmark-v1.json` are generated from it by
 * `tools/gen-benchmark-report.mjs`.
 *
 * API:
 *   - `buildBenchmarkReport(taskSet, options?)` — measure the task set and build the report;
 *   - `renderBenchmarkReportMarkdown(report)` — the report as the markdown page;
 *   - `renderBenchmarkReportJson(report)` — the report as JSON (two-space indent, newline);
 *   - `aggregateRows(rows)` — the totals of a list of rows;
 *   - `verdictFor(measuredPercent, claimPercent, ...)` — the claim check on its own;
 *   - `formatReportRow(row)` / `formatAggregate(aggregate)` — one-line renderings.
 */

import { measureTaskSet, type TaskMeasurement } from "./run.js";
import {
  CHARS_PER_TOKEN,
  type BenchmarkTaskSet,
  type BenchmarkTaskKind,
} from "./taskset.js";

/** The report schema version. A change to the shape of `BenchmarkReport` bumps this. */
export const BENCHMARK_REPORT_VERSION = 1;

/** The `kind` field the JSON report carries, so a consumer can tell a report from another file. */
export const BENCHMARK_REPORT_KIND = "setu-token-benchmark-report";

/** The plan's claim this report is judged against: "Token saving on a 40-turn task: 55% fewer
 *  tokens than writing 3 targets by hand" (docs/setu-plan/00-overview/success-metrics.md). */
export const BENCHMARK_REPORT_CLAIM_PERCENT = 55;

/** The plan page the claim is quoted from. Read, never written. */
export const BENCHMARK_REPORT_CLAIM_SOURCE = "docs/setu-plan/00-overview/success-metrics.md";

/** The claim, quoted. */
export const BENCHMARK_REPORT_CLAIM_TEXT =
  "Token saving on a 40-turn task: 55% fewer tokens than writing 3 targets by hand";

/** What the claim is about, so the verdict can say what the measured figure does and does not
 *  cover. Static text: it describes the plan, not the numbers. */
export const BENCHMARK_REPORT_CLAIM_SCOPE =
  "The claim is about a whole 40-turn task (OVR-009: add a field to a type, update three services, add a test) that uses all five token-economy mechanisms. Report v1 measures one of them — the module summary — on the fixture task set, one summary read per task, so the two figures are not like for like.";

/** The name the estimator is known by, and the formula it applies. */
export const BENCHMARK_ESTIMATOR_NAME = "estimateTokens";
export const BENCHMARK_ESTIMATOR_FORMULA = "ceil(codePoints / 4)";

/** The directory the fixture task set lives in, relative to the repository root. */
export const BENCHMARK_FIXTURE_DIRECTORY = "tests/fixtures/benchmark";

/** One task's row: the source on one side, the summary on the other, the saving between them. */
export interface BenchmarkReportRow {
  readonly taskId: string;
  readonly kind: BenchmarkTaskKind;
  readonly title: string;
  readonly modulePath: string;
  readonly files: number;
  readonly fullSourceTokens: number;
  readonly fullSourceLines: number;
  readonly fullSourceBytes: number;
  readonly summaryTokens: number;
  readonly summaryLines: number;
  readonly savedTokens: number;
  /** The saving as a percentage of the full source, rounded to one decimal place. */
  readonly savedPercent: number;
  readonly savingPositive: boolean;
}

/** The totals of the task set, computed from the rows the same way the runner totals a run. */
export interface BenchmarkReportAggregate {
  readonly tasks: number;
  readonly fullSourceTokens: number;
  readonly fullSourceLines: number;
  readonly fullSourceBytes: number;
  readonly summaryTokens: number;
  readonly summaryLines: number;
  readonly savedTokens: number;
  /** The aggregate saving as a percentage of the aggregate full source, one decimal place. */
  readonly savedPercent: number;
  readonly lowestSavedPercent: number;
  readonly highestSavedPercent: number;
  readonly tasksSavingTokens: number;
}

/** What produced the numbers: the estimator, the two sides compared, and the fixture set. */
export interface BenchmarkReportMethod {
  readonly estimator: {
    readonly name: string;
    readonly formula: string;
    readonly charsPerToken: number;
  };
  readonly baseline: string;
  readonly candidate: string;
  readonly fixtureDirectory: string;
  readonly taskSet: {
    readonly name: string;
    readonly description: string;
    readonly schemaVersion: number;
    readonly tasks: number;
  };
}

/** How the measured saving stands against the plan's claim. */
export type ClaimStatus = "below-claim" | "meets-claim" | "above-claim";

/** The verdict: the claim, the measured number, and the honest comparison of the two. */
export interface BenchmarkReportVerdict {
  readonly claimPercent: number;
  readonly claimText: string;
  readonly claimSource: string;
  readonly measuredPercent: number;
  readonly status: ClaimStatus;
  readonly meetsClaim: boolean;
  /** The comparison as one sentence, in plain words. */
  readonly statement: string;
  /** What the claim covers and what this report measured, so the gap is not hidden. */
  readonly scopeNote: string;
}

/** The report: per task, the aggregate, the method and the verdict. */
export interface BenchmarkReport {
  readonly schemaVersion: number;
  readonly kind: string;
  readonly taskSet: {
    readonly name: string;
    readonly description: string;
    readonly schemaVersion: number;
  };
  readonly method: BenchmarkReportMethod;
  readonly tasks: readonly BenchmarkReportRow[];
  readonly aggregate: BenchmarkReportAggregate;
  readonly verdict: BenchmarkReportVerdict;
}

/** Options for `buildBenchmarkReport`: the claim to judge against, when a caller measures some
 *  other claim. They default to the plan's 55% claim. */
export interface BenchmarkReportOptions {
  readonly claimPercent?: number;
  readonly claimText?: string;
  readonly claimSource?: string;
}

/** Round to one decimal place, the precision every percentage in the report uses. */
export function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** A percentage as the report prints it: one decimal place, always. */
export function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}

/** The row of one measurement. */
export function reportRow(task: { readonly title: string }, measurement: TaskMeasurement): BenchmarkReportRow {
  return {
    taskId: measurement.taskId,
    kind: measurement.kind,
    title: task.title,
    modulePath: measurement.modulePath,
    files: measurement.files.length,
    fullSourceTokens: measurement.fullSourceTokens,
    fullSourceLines: measurement.fullSourceLines,
    fullSourceBytes: measurement.fullSourceBytes,
    summaryTokens: measurement.summaryTokens,
    summaryLines: measurement.summaryLines,
    savedTokens: measurement.savedTokens,
    savedPercent: measurement.savedPercent,
    savingPositive: measurement.savingPositive,
  };
}

/** The totals of a list of rows: both sides summed, the saving as a percentage of the whole
 *  full source, and the lowest and highest task saving. An empty list totals to zeros. */
export function aggregateRows(rows: readonly BenchmarkReportRow[]): BenchmarkReportAggregate {
  let fullSourceTokens = 0;
  let fullSourceLines = 0;
  let fullSourceBytes = 0;
  let summaryTokens = 0;
  let summaryLines = 0;
  let tasksSavingTokens = 0;
  let lowest: number | null = null;
  let highest: number | null = null;
  for (const row of rows) {
    fullSourceTokens += row.fullSourceTokens;
    fullSourceLines += row.fullSourceLines;
    fullSourceBytes += row.fullSourceBytes;
    summaryTokens += row.summaryTokens;
    summaryLines += row.summaryLines;
    if (row.savingPositive) tasksSavingTokens += 1;
    lowest = lowest === null ? row.savedPercent : Math.min(lowest, row.savedPercent);
    highest = highest === null ? row.savedPercent : Math.max(highest, row.savedPercent);
  }
  const savedTokens = fullSourceTokens - summaryTokens;
  const savedPercent =
    fullSourceTokens === 0 ? 0 : roundToTenth((savedTokens / fullSourceTokens) * 100);
  return {
    tasks: rows.length,
    fullSourceTokens,
    fullSourceLines,
    fullSourceBytes,
    summaryTokens,
    summaryLines,
    savedTokens,
    savedPercent,
    lowestSavedPercent: lowest === null ? 0 : lowest,
    highestSavedPercent: highest === null ? 0 : highest,
    tasksSavingTokens,
  };
}

/** The verdict on a measured saving against a claim. `meetsClaim` is true when the measured
 *  figure reaches the claim; `status` says which side of it the figure is on. */
export function verdictFor(
  measuredPercent: number,
  claimPercent: number,
  claimText: string = BENCHMARK_REPORT_CLAIM_TEXT,
  claimSource: string = BENCHMARK_REPORT_CLAIM_SOURCE,
): BenchmarkReportVerdict {
  const measured = roundToTenth(measuredPercent);
  const claim = roundToTenth(claimPercent);
  const gap = roundToTenth(Math.abs(claim - measured));
  const meetsClaim = measured >= claim;
  let status: ClaimStatus;
  let statement: string;
  if (measured > claim) {
    status = "above-claim";
    statement = `Measured ${formatPercent(measured)} fewer tokens; the plan claims ${claim}%. The measured saving is ${gap.toFixed(1)} percentage points above the claim.`;
  } else if (measured === claim) {
    status = "meets-claim";
    statement = `Measured ${formatPercent(measured)} fewer tokens; the plan claims ${claim}%. The measured saving meets the claim.`;
  } else {
    status = "below-claim";
    statement = `Measured ${formatPercent(measured)} fewer tokens; the plan claims ${claim}%. The measured saving is ${gap.toFixed(1)} percentage points below the claim.`;
  }
  return {
    claimPercent: claim,
    claimText,
    claimSource,
    measuredPercent: measured,
    status,
    meetsClaim,
    statement,
    scopeNote: BENCHMARK_REPORT_CLAIM_SCOPE,
  };
}

/** Measure a task set (WP-042) and build the report: rows, aggregate, method, verdict. */
export function buildBenchmarkReport(
  taskSet: BenchmarkTaskSet,
  options: BenchmarkReportOptions = {},
): BenchmarkReport {
  const measurements = measureTaskSet(taskSet);
  const rows: BenchmarkReportRow[] = [];
  for (const [index, measurement] of measurements.entries()) {
    const task = taskSet.tasks[index];
    if (task === undefined) continue;
    rows.push(reportRow(task, measurement));
  }
  const aggregate = aggregateRows(rows);
  return {
    schemaVersion: BENCHMARK_REPORT_VERSION,
    kind: BENCHMARK_REPORT_KIND,
    taskSet: {
      name: taskSet.name,
      description: taskSet.description,
      schemaVersion: taskSet.schemaVersion,
    },
    method: {
      estimator: {
        name: BENCHMARK_ESTIMATOR_NAME,
        formula: BENCHMARK_ESTIMATOR_FORMULA,
        charsPerToken: CHARS_PER_TOKEN,
      },
      baseline:
        "The task's input files as an agent reads them by hand, one estimate per file, summed",
      candidate:
        "The module summary the compiler emits from the typed AST (src/summary), rendered with renderSummary",
      fixtureDirectory: BENCHMARK_FIXTURE_DIRECTORY,
      taskSet: {
        name: taskSet.name,
        description: taskSet.description,
        schemaVersion: taskSet.schemaVersion,
        tasks: taskSet.tasks.length,
      },
    },
    tasks: rows,
    aggregate,
    verdict: verdictFor(
      aggregate.savedPercent,
      options.claimPercent ?? BENCHMARK_REPORT_CLAIM_PERCENT,
      options.claimText ?? BENCHMARK_REPORT_CLAIM_TEXT,
      options.claimSource ?? BENCHMARK_REPORT_CLAIM_SOURCE,
    ),
  };
}

/** One row as a report line: the two token counts and the saving between them. */
export function formatReportRow(row: BenchmarkReportRow): string {
  return `${row.taskId} [${row.kind}]: ${row.fullSourceTokens} tokens full source -> ${row.summaryTokens} tokens summary, ${row.savedTokens} tokens saved (${formatPercent(row.savedPercent)})`;
}

/** The aggregate as one report line. */
export function formatAggregate(aggregate: BenchmarkReportAggregate): string {
  return `${aggregate.tasks} tasks: ${aggregate.fullSourceTokens} tokens full source -> ${aggregate.summaryTokens} tokens summary, ${aggregate.savedTokens} tokens saved (${formatPercent(aggregate.savedPercent)})`;
}

/** The report as JSON: two-space indent, a trailing newline, no timestamp. */
export function renderBenchmarkReportJson(report: BenchmarkReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** The report as the markdown page `docs/benchmark/token-benchmark-v1.md`. Deterministic: the
 *  same report renders to the same text, and the page says so in its first comment. */
export function renderBenchmarkReportMarkdown(report: BenchmarkReport): string {
  const lines: string[] = [];
  const method = report.method;
  const aggregate = report.aggregate;
  const verdict = report.verdict;

  lines.push("# Token benchmark report v1");
  lines.push("");
  lines.push(
    "<!-- Generated by tools/gen-benchmark-report.mjs from src/benchmark/report.ts (WP-043). Do not edit by hand:",
  );
  lines.push("     run `npm run build && node tools/gen-benchmark-report.mjs` to regenerate. -->");
  lines.push("");
  lines.push(
    `Task set: **${report.taskSet.name}** (schema version ${report.taskSet.schemaVersion}) — ${report.taskSet.description}`,
  );
  lines.push("");

  lines.push("## Method");
  lines.push("");
  lines.push(
    `- **Estimator.** \`${method.estimator.name}\` from \`src/benchmark/taskset.ts\`: \`${method.estimator.formula}\` over Unicode code points, ${method.estimator.charsPerToken} characters per token — the deterministic approximation the benchmark counts in. One estimate per file, summed over a task's files.`,
  );
  lines.push(`- **Baseline (full source).** ${method.baseline}.`);
  lines.push(`- **Candidate (module summary).** ${method.candidate}.`);
  lines.push(
    "- **The saving.** `savedTokens = fullSourceTokens - summaryTokens`; `savedPercent` is that difference as a percentage of the full source, rounded to one decimal place.",
  );
  lines.push(
    `- **Fixture set.** \`${method.fixtureDirectory}\` — ${method.taskSet.tasks} tasks, one module each, covering the three task kinds of the benchmark (add-function, fix-bug, rename-item).`,
  );
  lines.push("");

  lines.push("## Per task");
  lines.push("");
  lines.push("| Task | Kind | Full source tokens | Summary tokens | Saved tokens | Saved % |");
  lines.push("|---|---|---:|---:|---:|---:|");
  for (const row of report.tasks) {
    lines.push(
      `| \`${row.taskId}\` | ${row.kind} | ${row.fullSourceTokens} | ${row.summaryTokens} | ${row.savedTokens} | ${formatPercent(row.savedPercent)} |`,
    );
  }
  lines.push("");

  lines.push("## Aggregate");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("|---|---:|");
  lines.push(`| Tasks | ${aggregate.tasks} |`);
  lines.push(`| Full source tokens | ${aggregate.fullSourceTokens} |`);
  lines.push(`| Summary tokens | ${aggregate.summaryTokens} |`);
  lines.push(`| Saved tokens | ${aggregate.savedTokens} |`);
  lines.push(`| Saved % | ${formatPercent(aggregate.savedPercent)} |`);
  lines.push(`| Lowest task saving | ${formatPercent(aggregate.lowestSavedPercent)} |`);
  lines.push(`| Highest task saving | ${formatPercent(aggregate.highestSavedPercent)} |`);
  lines.push(`| Tasks that save tokens | ${aggregate.tasksSavingTokens} of ${aggregate.tasks} |`);
  lines.push("");
  lines.push(`**Aggregate saving: ${formatPercent(aggregate.savedPercent)}.** ${formatAggregate(aggregate)}.`);
  lines.push("");

  lines.push("## Verdict against the plan's claim");
  lines.push("");
  lines.push(
    `**Claim.** "${verdict.claimText}" — \`${verdict.claimSource}\`.`,
  );
  lines.push("");
  lines.push(
    `**Measured.** ${formatPercent(verdict.measuredPercent)} fewer tokens on the module-summary mechanism over ${aggregate.tasks} benchmark tasks (${aggregate.fullSourceTokens} -> ${aggregate.summaryTokens} tokens).`,
  );
  lines.push("");
  lines.push(`**Status.** ${verdict.status} — ${verdict.meetsClaim ? "the measured saving reaches the claim" : "the measured saving does not reach the claim"}.`);
  lines.push("");
  lines.push(verdict.statement);
  lines.push("");
  lines.push(verdict.scopeNote);
  lines.push("");
  lines.push(
    "This report states the measured number as it is. The claim is not marked met on the strength of a different measurement, and the figure is not rounded up towards it.",
  );
  lines.push("");

  lines.push("## Regenerating this page");
  lines.push("");
  lines.push("```sh");
  lines.push("npm run build");
  lines.push("node tools/gen-benchmark-report.mjs");
  lines.push("```");
  lines.push("");
  lines.push(
    "`node tools/gen-benchmark-report.mjs --check` exits non-zero when this page or the JSON beside it is out of date. `docs/benchmark/token-benchmark-v1.json` is the same report as JSON. See `docs/benchmark/README.md`.",
  );
  lines.push("");
  return lines.join("\n");
}
