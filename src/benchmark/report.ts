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
 * ## Report v2 — the 40-turn agent task beside the module-summary number
 *
 * v1 measures one mechanism on three one-shot tasks. The audit (docs/audit/REPOSITORY_AUDIT.md,
 * finding P2 "the token benchmark measures one mechanism of five") asked for the 40-turn agent
 * task to be reported beside it. v2 does that and nothing more: it carries the v1 report, the
 * report `agent-task.ts` (WP-085) builds from the scripted 40-turn run and its baseline, the
 * coverage of the plan's five mechanisms, and a verdict that says in words what neither number
 * settles. The second number is read out of the agent-task report — `measureAgentTaskBenchmark`
 * makes the same run `tests/benchmark/agent-task.test.ts` makes — so it is a measurement, not a
 * constant. `docs/benchmark/token-benchmark-v2.{md,json}` are generated from it by the same tool.
 * v1's output is unchanged: v2 is an addition, not a rewrite.
 *
 * API:
 *   - `buildBenchmarkReport(taskSet, options?)` — measure the task set and build the report;
 *   - `renderBenchmarkReportMarkdown(report)` — the report as the markdown page;
 *   - `renderBenchmarkReportJson(report)` — the report as JSON (two-space indent, newline);
 *   - `aggregateRows(rows)` — the totals of a list of rows;
 *   - `verdictFor(measuredPercent, claimPercent, ...)` — the claim check on its own;
 *   - `formatReportRow(row)` / `formatAggregate(aggregate)` — one-line renderings;
 *   - `measureAgentTaskBenchmark(directory)` — run the 40-turn agent task and its baseline;
 *   - `agentTaskMeasurement(agentTaskReport)` — the agent-task numbers v2 carries;
 *   - `measureStructuredDiagnostics(directory)` — measurement (c): the tokens `setuc check`
 *     prints as text against the tokens `setuc check --format json` prints, over the corpus of
 *     failing programs;
 *   - `buildTokenBenchmarkV2(moduleSummaryReport, agentTaskReport, diagnostics, options?)` —
 *     report v2;
 *   - `renderTokenBenchmarkV2Markdown(report)` / `renderTokenBenchmarkV2Json(report)`.
 *
 * ## Measurement (c) — structured diagnostics
 *
 * The third measurement covers a third mechanism of the plan's five. For every failing program
 * in the error corpus (`tests/fixtures/corpus/errors`), the two documents an agent could read
 * are rendered by the CLI itself — `run(["check", file], io)` and
 * `run(["check", file, "--format", "json"], io)` — and counted with the same estimator. The
 * measurement is reported as it comes out. On this corpus the JSON document is *larger* than
 * the text render, and the report says so rather than quietly dropping the mechanism.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { run, type CliIo } from "../cli.js";
import { parseDiagnosticJson } from "../diagnostics/json.js";
import { measureTaskSet, type TaskMeasurement } from "./run.js";
import {
  AGENT_BASELINE_AGENT_NAME,
  AGENT_SETU_AGENT_NAME,
  AGENT_TASK_FIXTURE_DIRECTORY,
  buildAgentTaskReport,
  createBaselineAgent,
  createSetuAgent,
  gradeAgentRun,
  loadAgentTask,
  runAgentTask,
  type AgentTaskReport,
  type AgentTokenTotals,
} from "./agent-task.js";
import {
  CHARS_PER_TOKEN,
  estimateTokens,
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

// ---------------------------------------------------------------------------------------------
// Report v2 — the 40-turn agent task beside the module-summary number (audit finding P2)

/** The v2 report's schema version. A change to the shape of `TokenBenchmarkV2` bumps this. */
export const TOKEN_BENCHMARK_V2_VERSION = 2;

/** The `kind` field the v2 JSON carries. */
export const TOKEN_BENCHMARK_V2_KIND = "setu-token-benchmark-report-v2";

/** Where the 40-turn agent task's fixture workspace lives, relative to the repository root. */
export const TOKEN_BENCHMARK_V2_AGENT_FIXTURE_DIRECTORY = AGENT_TASK_FIXTURE_DIRECTORY;

/** What the claim is about that neither measurement reproduces. Static text: it describes the
 *  plan and the two benchmarks, not the numbers. */
export const TOKEN_BENCHMARK_V2_SCOPE_NOTE =
  "The claim is about a whole 40-turn task that writes three targets by hand and uses all five token-economy mechanisms. The v1 measurement covers one mechanism — the module summary — on three one-shot tasks. The 40-turn agent task is one scripted task in one workspace: its baseline rewrites whole files in the same single language rather than writing three targets, and the run does not use the module summary, the pack hash cache, the structured diagnostics or the compact grammar. The third measurement covers the structured diagnostics: it counts the tokens of one `setuc check` on a failing program, not the turns a repair takes, and on the corpus it measures the JSON document to be larger than the text render rather than smaller. None of the three numbers is the claim's measurement, and none is reported as meeting it.";

/** How much of the plan's token-economy mechanism a measurement covers. */
export type MechanismCoverage = "measured" | "partly-measured" | "not-measured";

/** One of the plan's five token-economy mechanisms and how far the benchmark covers it. */
export interface TokenBenchmarkV2Mechanism {
  readonly id: string;
  readonly name: string;
  /** The plan's own estimate for the mechanism, quoted from `token-economy.md`. */
  readonly planSaving: string;
  readonly coverage: MechanismCoverage;
  /** Which measurement covers it: `v1` (the module summary on the fixture tasks), `agent-task`
   *  (the 40-turn task), or neither. */
  readonly measuredBy: readonly string[];
  /** What is covered and what is not, in plain words. */
  readonly note: string;
}

/** The five mechanisms of OVR-009 / token-economy.md, in the order the plan lists them, with the
 *  coverage the two measurements give them. The `planSaving` strings are the plan's own
 *  estimates; the coverage is this report's reading of what the two benchmarks actually do. */
export const TOKEN_BENCHMARK_V2_MECHANISMS: readonly TokenBenchmarkV2Mechanism[] = [
  {
    id: "module-summary",
    name: "Module summary",
    planSaving: "70-85% per read",
    coverage: "measured",
    measuredBy: ["v1"],
    note: "Measured by v1 only: the task's full source tokens against the module summary the compiler emits from the typed AST, one summary read per task. The 40-turn agent task does not use the summary — its Setu agent reads the source files themselves.",
  },
  {
    id: "pack-hash-cache",
    name: "Pack hash cache",
    planSaving: "30% of model calls in a 40-turn task",
    coverage: "not-measured",
    measuredBy: [],
    note: "Not measured: nothing in the repository counts a context pack reused from the cache against one paid for again.",
  },
  {
    id: "structured-diagnostics",
    name: "Structured diagnostics",
    planSaving: "45% fewer repair turns",
    coverage: "measured",
    measuredBy: ["diagnostics"],
    note: "Measured by the v2 diagnostics measurement: for each failing program of the error corpus, the tokens `setuc check` prints as text (message, source line, caret, cause and fix) against the tokens `setuc check --format json` prints for the same file. The measurement finds the JSON document to be larger than the text render, not smaller — the figures are in section (c). The plan's 45% is about the number of repair turns, which no measurement in this repository counts; the 40-turn agent task's checks are text-level predicates that both of its runs are charged the same tokens for.",
  },
  {
    id: "deterministic-diff",
    name: "Deterministic diff",
    planSaving: "60% on review turns",
    coverage: "partly-measured",
    measuredBy: ["agent-task"],
    note: "The agent task's edit turns write a find/replace patch where the baseline rewrites the whole file — the shape of the mechanism, but not the compiler's AST diff, and the saving is not separated from the read turns. Its read turns also save by reading the file in hand instead of the whole workspace, which is not one of the five mechanisms.",
  },
  {
    id: "compact-grammar",
    name: "Compact grammar",
    planSaving: "25% fewer source tokens for the same logic",
    coverage: "not-measured",
    measuredBy: [],
    note: "Not measured: both runs of the 40-turn agent task work on the same Setu source, so the claim's \"writing 3 targets by hand\" (JavaScript, Python, Java) is modelled by neither measurement.",
  },
];

/** One run of the 40-turn task, as the v2 report carries it. */
export interface TokenBenchmarkV2Run {
  readonly agent: string;
  readonly turns: number;
  readonly tokens: AgentTokenTotals;
  readonly gradePassed: boolean;
  readonly checks: { readonly total: number; readonly passed: number; readonly failed: number };
}

/** The 40-turn agent task (WP-085) as the v2 report carries it: both runs, and the saving. */
export interface TokenBenchmarkV2AgentTask {
  readonly taskId: string;
  readonly title: string;
  readonly prompt: string;
  readonly turns: number;
  readonly expectedTurns: number;
  readonly fixtureDirectory: string;
  readonly setu: TokenBenchmarkV2Run;
  readonly baseline: TokenBenchmarkV2Run;
  readonly setuTokens: number;
  readonly baselineTokens: number;
  /** `baselineTokens - setuTokens`, the figure `agent-task.ts` reports. */
  readonly savedTokens: number;
  /** The saving as a percentage of the baseline's tokens, one decimal place. */
  readonly savedPercent: number;
}

/** The v2 verdict: two measured numbers against one claim, neither of them the claim's own. */
export interface TokenBenchmarkV2Verdict {
  readonly claimPercent: number;
  readonly claimText: string;
  readonly claimSource: string;
  readonly moduleSummaryPercent: number;
  readonly moduleSummaryStatus: ClaimStatus;
  readonly agentTaskPercent: number;
  readonly agentTaskStatus: ClaimStatus;
  /** Measurement (c): the aggregate saving of the structured diagnostics document over the text
   *  render, as a percentage of the text render. Negative when the document costs more. */
  readonly structuredDiagnosticsPercent: number;
  /** True when the structured document is the smaller of the two in aggregate. */
  readonly structuredDiagnosticsSaves: boolean;
  /** The mechanisms no measurement covers, by name. */
  readonly unmeasured: readonly string[];
  /** The mechanisms a measurement covers in part, by name. */
  readonly partlyMeasured: readonly string[];
  readonly statement: string;
  readonly scopeNote: string;
}

/** Report v2: the v1 module-summary measurement, the 40-turn agent task and the structured
 *  diagnostics document side by side, the coverage of the plan's five mechanisms, and a verdict
 *  that says what none of the three numbers settles. */
export interface TokenBenchmarkV2 {
  readonly schemaVersion: number;
  readonly kind: string;
  readonly claim: {
    readonly percent: number;
    readonly text: string;
    readonly source: string;
  };
  /** The v1 report, exactly as `buildBenchmarkReport` builds it. */
  readonly moduleSummary: BenchmarkReport;
  readonly agentTask: TokenBenchmarkV2AgentTask;
  /** Measurement (c): `setuc check` text against `setuc check --format json` on the error corpus. */
  readonly structuredDiagnostics: TokenBenchmarkV2Diagnostics;
  readonly mechanisms: readonly TokenBenchmarkV2Mechanism[];
  readonly verdict: TokenBenchmarkV2Verdict;
}

/** One run of an `AgentTaskReport` as the v2 report carries it. */
function v2Run(
  agent: string,
  turns: number,
  tokens: AgentTokenTotals,
  gradePassed: boolean,
  checks: { readonly total: number; readonly passed: number; readonly failed: number },
): TokenBenchmarkV2Run {
  return { agent, turns, tokens, gradePassed, checks };
}

/** The 40-turn agent task's measurement, read out of the report `agent-task.ts` builds. Throws
 *  when the report carries no baseline: the saving is the baseline's, and without one there is
 *  no second number to report. */
export function agentTaskMeasurement(report: AgentTaskReport): TokenBenchmarkV2AgentTask {
  const baseline = report.baseline;
  if (baseline === null) {
    throw new Error("the agent task report carries no baseline, so there is no saving to report");
  }
  return {
    taskId: report.taskId,
    title: report.title,
    prompt: report.prompt,
    turns: report.turns,
    expectedTurns: report.expectedTurns,
    fixtureDirectory: TOKEN_BENCHMARK_V2_AGENT_FIXTURE_DIRECTORY,
    setu: v2Run(
      AGENT_SETU_AGENT_NAME,
      report.turns,
      report.tokens,
      report.grade.passed,
      report.checks,
    ),
    baseline: v2Run(
      baseline.agent === "" ? AGENT_BASELINE_AGENT_NAME : baseline.agent,
      baseline.turns,
      baseline.tokens,
      baseline.grade.passed,
      baseline.checks,
    ),
    setuTokens: report.tokens.total,
    baselineTokens: baseline.tokens.total,
    savedTokens: baseline.savedTokens,
    savedPercent: baseline.savedPercent,
  };
}

/** Run the 40-turn agent task from its fixture directory: the Setu agent, the baseline agent,
 *  both graded by the same grader, and the report `buildAgentTaskReport` builds from the two
 *  runs. This is the measurement the v2 report's second number comes from — the same run
 *  `tests/benchmark/agent-task.test.ts` makes. */
export function measureAgentTaskBenchmark(directory: string): AgentTaskReport {
  const task = loadAgentTask(directory);
  const run = runAgentTask(task, createSetuAgent(), AGENT_SETU_AGENT_NAME);
  const grade = gradeAgentRun(task, run);
  const baselineRun = runAgentTask(task, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME);
  const baselineGrade = gradeAgentRun(task, baselineRun);
  return buildAgentTaskReport(task, run, grade, { run: baselineRun, grade: baselineGrade });
}

// ---- measurement (c): structured diagnostics -----------------------------------------------

/** The directory the structured-diagnostics measurement reads, relative to the repository root.
 *  The error corpus of the conformance set: failing programs, each one a reject case. */
export const TOKEN_BENCHMARK_V2_DIAGNOSTICS_DIRECTORY = "tests/fixtures/corpus/errors";

/** One failing program's row: the text render on one side, the JSON document on the other. */
export interface TokenBenchmarkV2DiagnosticsRow {
  /** The corpus file, relative to the repository root. */
  readonly file: string;
  /** How many diagnostics `setuc check` reported for it. */
  readonly diagnostics: number;
  /** The tokens of `setuc check <file>` (the text render: message, source line, caret, cause, fix). */
  readonly textTokens: number;
  /** The tokens of `setuc check <file> --format json` (the structured document). */
  readonly jsonTokens: number;
  /** `textTokens - jsonTokens`; negative when the structured document is the larger one. */
  readonly savedTokens: number;
  /** The saving as a percentage of the text render, rounded to one decimal place. */
  readonly savedPercent: number;
}

/** Measurement (c): the structured diagnostics document against the text render, over the error
 *  corpus. Every field is computed from the rows; nothing is typed in by hand. */
export interface TokenBenchmarkV2Diagnostics {
  readonly fixtureDirectory: string;
  /** `.setu` files in the corpus directory. */
  readonly files: number;
  /** Files for which `setuc check` reported at least one diagnostic — the rows below. */
  readonly filesWithDiagnostics: number;
  /** Files that `check` accepts with no diagnostic, so there is nothing to compare. */
  readonly filesWithoutDiagnostics: number;
  readonly diagnostics: number;
  readonly textTokens: number;
  readonly jsonTokens: number;
  /** `textTokens - jsonTokens`; negative when the structured document costs more. */
  readonly savedTokens: number;
  /** The aggregate saving as a percentage of the aggregate text render, one decimal place. */
  readonly savedPercent: number;
  /** True when the structured document is the smaller of the two in aggregate. */
  readonly savesTokens: boolean;
  readonly filesSavingTokens: number;
  readonly lowestSavedPercent: number;
  readonly highestSavedPercent: number;
  readonly rows: readonly TokenBenchmarkV2DiagnosticsRow[];
}

/** The I/O the CLI needs to run `check` over a source held in memory: no disk, no process. */
function inMemoryIo(source: string): CliIo {
  return {
    readFile: () => source,
    writeFile: () => {},
    makeTempDir: () => "",
    removeDir: () => {},
    runNode: () => ({ stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null }),
  };
}

/** Measure the structured-diagnostics mechanism over the error corpus in `directory`: for every
 *  failing program, the tokens `setuc check` prints as text against the tokens
 *  `setuc check --format json` prints for the same file, counted with the benchmark's own
 *  estimator. Both documents are rendered by the CLI itself (`run`), so the measurement reads
 *  exactly what an agent would be given. Files `check` accepts with no diagnostic are counted
 *  and excluded — there is no diagnostic to read. The directory is read in sorted order, and the
 *  file name that appears in the documents is the repository-relative one, so the result carries
 *  no absolute path. */
export function measureStructuredDiagnostics(directory: string): TokenBenchmarkV2Diagnostics {
  const names = readdirSync(directory)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const rows: TokenBenchmarkV2DiagnosticsRow[] = [];
  let filesWithoutDiagnostics = 0;
  let diagnostics = 0;
  let textTokens = 0;
  let jsonTokens = 0;
  let filesSavingTokens = 0;
  let lowest: number | null = null;
  let highest: number | null = null;
  for (const name of names) {
    const source = readFileSync(join(directory, name), "utf8");
    const file = `${TOKEN_BENCHMARK_V2_DIAGNOSTICS_DIRECTORY}/${name}`;
    const io = inMemoryIo(source);
    const text = run(["check", file], io).stdout;
    const json = run(["check", file, "--format", "json"], io).stdout;
    const document = parseDiagnosticJson(json);
    if (document.summary.total === 0) {
      filesWithoutDiagnostics += 1;
      continue;
    }
    const textCount = estimateTokens(text);
    const jsonCount = estimateTokens(json);
    const saved = textCount - jsonCount;
    const savedPercent = textCount === 0 ? 0 : roundToTenth((saved / textCount) * 100);
    rows.push({
      file: name,
      diagnostics: document.summary.total,
      textTokens: textCount,
      jsonTokens: jsonCount,
      savedTokens: saved,
      savedPercent,
    });
    diagnostics += document.summary.total;
    textTokens += textCount;
    jsonTokens += jsonCount;
    if (saved > 0) filesSavingTokens += 1;
    lowest = lowest === null ? savedPercent : Math.min(lowest, savedPercent);
    highest = highest === null ? savedPercent : Math.max(highest, savedPercent);
  }
  const savedTokens = textTokens - jsonTokens;
  const savedPercent = textTokens === 0 ? 0 : roundToTenth((savedTokens / textTokens) * 100);
  return {
    fixtureDirectory: TOKEN_BENCHMARK_V2_DIAGNOSTICS_DIRECTORY,
    files: names.length,
    filesWithDiagnostics: rows.length,
    filesWithoutDiagnostics,
    diagnostics,
    textTokens,
    jsonTokens,
    savedTokens,
    savedPercent,
    savesTokens: savedTokens > 0,
    filesSavingTokens,
    lowestSavedPercent: lowest === null ? 0 : lowest,
    highestSavedPercent: highest === null ? 0 : highest,
    rows,
  };
}

/** The direction of the diagnostics measurement in words: which document is the smaller one. */
export function diagnosticsDirection(measured: TokenBenchmarkV2Diagnostics): string {
  if (measured.savedTokens > 0) {
    return `${formatPercent(measured.savedPercent)} fewer tokens than the text render`;
  }
  if (measured.savedTokens < 0) {
    return `${formatPercent(Math.abs(measured.savedPercent))} more tokens than the text render`;
  }
  return "the same tokens as the text render";
}

/** A measured percentage described against the claim, in words. */
function claimPhrase(status: ClaimStatus): string {
  if (status === "above-claim") return "above the claim";
  if (status === "meets-claim") return "meets the claim";
  return "below the claim";
}

/** Build report v2 from the three measurements: the v1 report (module summary on the fixture
 *  task set), the 40-turn agent task's report, and the structured-diagnostics measurement over
 *  the error corpus. Pure: every number comes from the three arguments. */
export function buildTokenBenchmarkV2(
  moduleSummary: BenchmarkReport,
  agentTask: AgentTaskReport,
  diagnostics: TokenBenchmarkV2Diagnostics,
  options: BenchmarkReportOptions = {},
): TokenBenchmarkV2 {
  const claimPercent = roundToTenth(options.claimPercent ?? BENCHMARK_REPORT_CLAIM_PERCENT);
  const claimText = options.claimText ?? BENCHMARK_REPORT_CLAIM_TEXT;
  const claimSource = options.claimSource ?? BENCHMARK_REPORT_CLAIM_SOURCE;

  const measured = agentTaskMeasurement(agentTask);
  const modulePercent = roundToTenth(moduleSummary.aggregate.savedPercent);
  const agentPercent = roundToTenth(measured.savedPercent);
  const moduleStatus = moduleSummary.verdict.status;
  const agentStatus = verdictFor(agentPercent, claimPercent, claimText, claimSource).status;
  const diagnosticsPercent = roundToTenth(diagnostics.savedPercent);

  const mechanisms = TOKEN_BENCHMARK_V2_MECHANISMS;
  const unmeasured: string[] = [];
  const partlyMeasured: string[] = [];
  for (const mechanism of mechanisms) {
    if (mechanism.coverage === "not-measured") unmeasured.push(mechanism.name);
    else if (mechanism.coverage === "partly-measured") partlyMeasured.push(mechanism.name);
  }

  const statement =
    `Module summary on the ${moduleSummary.aggregate.tasks} one-shot tasks: ${formatPercent(modulePercent)} fewer tokens, ${claimPhrase(moduleStatus)} of ${claimPercent}%. ` +
    `The 40-turn agent task: ${formatPercent(agentPercent)} fewer tokens than its baseline (${measured.baselineTokens} -> ${measured.setuTokens}), ${claimPhrase(agentStatus)} of ${claimPercent}% — but on a baseline that rewrites whole files and writes one target, not three. ` +
    `Structured diagnostics on the ${diagnostics.filesWithDiagnostics} failing programs that report a diagnostic: the JSON document is ${diagnosticsDirection(diagnostics)} (${diagnostics.textTokens} -> ${diagnostics.jsonTokens} tokens), so on this corpus the mechanism does not save tokens per check. ` +
    `${unmeasured.length} of the ${mechanisms.length} mechanisms are not measured at all. None of the three figures settles the claim.`;

  return {
    schemaVersion: TOKEN_BENCHMARK_V2_VERSION,
    kind: TOKEN_BENCHMARK_V2_KIND,
    claim: { percent: claimPercent, text: claimText, source: claimSource },
    moduleSummary,
    agentTask: measured,
    structuredDiagnostics: diagnostics,
    mechanisms,
    verdict: {
      claimPercent,
      claimText,
      claimSource,
      moduleSummaryPercent: modulePercent,
      moduleSummaryStatus: moduleStatus,
      agentTaskPercent: agentPercent,
      agentTaskStatus: agentStatus,
      structuredDiagnosticsPercent: diagnosticsPercent,
      structuredDiagnosticsSaves: diagnostics.savesTokens,
      unmeasured,
      partlyMeasured,
      statement,
      scopeNote: TOKEN_BENCHMARK_V2_SCOPE_NOTE,
    },
  };
}

/** Report v2 as JSON: two-space indent, a trailing newline, no timestamp, no absolute path. */
export function renderTokenBenchmarkV2Json(report: TokenBenchmarkV2): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** One mechanism's row of the coverage table. */
export function formatMechanismRow(mechanism: TokenBenchmarkV2Mechanism): string {
  const by = mechanism.measuredBy.length === 0 ? "—" : mechanism.measuredBy.join(", ");
  return `${mechanism.name}: ${mechanism.coverage} (${by})`;
}

/** Report v2 as the markdown page `docs/benchmark/token-benchmark-v2.md`. Deterministic: the
 *  same report renders to the same text on every run. */
export function renderTokenBenchmarkV2Markdown(report: TokenBenchmarkV2): string {
  const lines: string[] = [];
  const summary = report.moduleSummary;
  const aggregate = summary.aggregate;
  const agent = report.agentTask;
  const diagnostics = report.structuredDiagnostics;
  const verdict = report.verdict;

  lines.push("# Token benchmark report v2");
  lines.push("");
  lines.push(
    "<!-- Generated by tools/gen-benchmark-report.mjs from src/benchmark/report.ts (WP-043, audit finding P2). Do not edit by hand:",
  );
  lines.push("     run `npm run build && node tools/gen-benchmark-report.mjs` to regenerate. -->");
  lines.push("");
  lines.push(
    "Three measurements of the same plan claim, side by side, and an account of what each of them covers. The claim:",
  );
  lines.push("");
  lines.push(`> "${verdict.claimText}" — \`${verdict.claimSource}\`.`);
  lines.push("");
  lines.push(
    "| Measurement | What it compares | Measured saving |",
  );
  lines.push("|---|---|---:|");
  lines.push(
    `| (a) Module summary, v1 task set | full source tokens against the module summary the compiler emits, ${aggregate.tasks} one-shot tasks | ${formatPercent(verdict.moduleSummaryPercent)} |`,
  );
  lines.push(
    `| (b) 40-turn agent task | the scripted Setu agent's ${agent.turns} turns against the baseline agent's ${agent.baseline.turns} turns on the same task | ${formatPercent(verdict.agentTaskPercent)} |`,
  );
  lines.push(
    `| (c) Structured diagnostics | the tokens \`setuc check\` prints as text against the tokens \`setuc check --format json\` prints for the same file, ${diagnostics.filesWithDiagnostics} failing programs | ${formatPercent(verdict.structuredDiagnosticsPercent)} |`,
  );
  lines.push("");
  lines.push(
    "All three numbers are measured on the benchmark's own counter, `estimateTokens` (`ceil(codePoints / 4)`), by the code that renders this page. None is typed by hand and none is another one restated.",
  );
  lines.push("");

  lines.push("## (a) Module summary on the v1 task set");
  lines.push("");
  lines.push(
    `The v1 report — [token-benchmark-v1.md](token-benchmark-v1.md), generated from the same run — measures the module-summary mechanism on the ${aggregate.tasks} fixture tasks in \`${summary.method.fixtureDirectory}\`.`,
  );
  lines.push("");
  lines.push("| Task | Kind | Full source tokens | Summary tokens | Saved tokens | Saved % |");
  lines.push("|---|---|---:|---:|---:|---:|");
  for (const row of summary.tasks) {
    lines.push(
      `| \`${row.taskId}\` | ${row.kind} | ${row.fullSourceTokens} | ${row.summaryTokens} | ${row.savedTokens} | ${formatPercent(row.savedPercent)} |`,
    );
  }
  lines.push("");
  lines.push(
    `**Aggregate: ${formatPercent(aggregate.savedPercent)}** — ${aggregate.fullSourceTokens} tokens full source -> ${aggregate.summaryTokens} tokens summary, ${aggregate.savedTokens} tokens saved over ${aggregate.tasks} tasks.`,
  );
  lines.push("");

  lines.push("## (b) The 40-turn agent task");
  lines.push("");
  lines.push(
    `Task \`${agent.taskId}\` — ${agent.title}. Workspace: \`${agent.fixtureDirectory}\`. Both runs play the same ${agent.turns} turns of the same task and are graded by the same grader on the final state.`,
  );
  lines.push("");
  lines.push("| Metric | Setu agent | Baseline agent |");
  lines.push("|---|---:|---:|");
  lines.push(`| Agent | ${agent.setu.agent} | ${agent.baseline.agent} |`);
  lines.push(`| Turns | ${agent.setu.turns} | ${agent.baseline.turns} |`);
  lines.push(`| Read tokens | ${agent.setu.tokens.read} | ${agent.baseline.tokens.read} |`);
  lines.push(`| Edit tokens | ${agent.setu.tokens.edit} | ${agent.baseline.tokens.edit} |`);
  lines.push(`| Check tokens | ${agent.setu.tokens.check} | ${agent.baseline.tokens.check} |`);
  lines.push(`| Ask tokens | ${agent.setu.tokens.ask} | ${agent.baseline.tokens.ask} |`);
  lines.push(`| Total tokens | ${agent.setuTokens} | ${agent.baselineTokens} |`);
  lines.push(
    `| Checks passed | ${agent.setu.checks.passed} of ${agent.setu.checks.total} | ${agent.baseline.checks.passed} of ${agent.baseline.checks.total} |`,
  );
  lines.push(
    `| Grade | ${agent.setu.gradePassed ? "passed" : "failed"} | ${agent.baseline.gradePassed ? "passed" : "failed"} |`,
  );
  lines.push("");
  lines.push(
    `**Saving: ${formatPercent(agent.savedPercent)}** — ${agent.baselineTokens} tokens baseline -> ${agent.setuTokens} tokens Setu, ${agent.savedTokens} tokens saved. The baseline plays the same ${agent.baseline.turns} turns the same way but re-reads every file of the workspace on each read turn and rewrites the whole file on each edit turn.`,
  );
  lines.push("");
  lines.push(
    "This is the figure `src/benchmark/agent-task.ts` (WP-085) computes; it is read out of that report, not recomputed here.",
  );
  lines.push("");

  lines.push("## (c) Structured diagnostics: `setuc check` text against `setuc check --format json`");
  lines.push("");
  lines.push(
    `For every failing program in the error corpus \`${diagnostics.fixtureDirectory}\` the two documents an agent could read are rendered by the CLI itself — \`setuc check <file>\` (the text render: the message with its source line, caret, cause and fix) and \`setuc check <file> --format json\` (the structured document: \`schemaVersion\`, \`diagnostics[]\`, \`summary\`) — and counted with the same estimator.`,
  );
  lines.push("");
  lines.push(
    `Corpus: ${diagnostics.files} \`.setu\` files, ${diagnostics.filesWithDiagnostics} of which report at least one diagnostic (${diagnostics.diagnostics} diagnostics in all). The other ${diagnostics.filesWithoutDiagnostics} are accepted by \`check\` with no diagnostic and have nothing to compare, so they are counted here and excluded from the table.`,
  );
  lines.push("");
  lines.push("| File | Diagnostics | Text tokens | JSON tokens | Saved tokens | Saved % |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const row of diagnostics.rows) {
    lines.push(
      `| \`${row.file}\` | ${row.diagnostics} | ${row.textTokens} | ${row.jsonTokens} | ${row.savedTokens} | ${formatPercent(row.savedPercent)} |`,
    );
  }
  lines.push("");
  lines.push(
    `**Aggregate: ${formatPercent(diagnostics.savedPercent)}** — ${diagnostics.textTokens} tokens of text render -> ${diagnostics.jsonTokens} tokens of JSON document, ${diagnostics.savedTokens} tokens saved over ${diagnostics.filesWithDiagnostics} files. The structured document is ${diagnosticsDirection(diagnostics)}: it is ${diagnostics.savesTokens ? "the smaller of the two" : "the larger of the two"}, and ${diagnostics.filesSavingTokens} of the ${diagnostics.filesWithDiagnostics} files save tokens.`,
  );
  lines.push("");
  lines.push(
    `**This is a negative result, and the report states it as one.** On this corpus the structured diagnostics mechanism does not save tokens per check: the JSON document repeats the field names, the file path and the span offsets on every diagnostic, while the text render writes each diagnostic as prose. What the plan claims for the mechanism is 45% fewer *repair turns*, not a smaller check — the number of turns an agent needs to fix a program is not measured here, and no measurement in this repository counts it.`,
  );
  lines.push("");

  lines.push("## (d) The plan's five mechanisms: what is measured and what is not");
  lines.push("");
  lines.push("| Mechanism | Plan's estimate | Measured by | Coverage |");
  lines.push("|---|---|---|---|");
  for (const mechanism of report.mechanisms) {
    const by = mechanism.measuredBy.length === 0 ? "—" : mechanism.measuredBy.join(", ");
    lines.push(
      `| ${mechanism.name} | ${mechanism.planSaving} | ${by} | ${mechanism.coverage} |`,
    );
  }
  lines.push("");
  for (const mechanism of report.mechanisms) {
    lines.push(`- **${mechanism.name}** — ${mechanism.note}`);
  }
  lines.push("");
  lines.push(
    `**Not measured at all (${verdict.unmeasured.length} of ${report.mechanisms.length}):** ${verdict.unmeasured.length === 0 ? "none" : verdict.unmeasured.join(", ")}.`,
  );
  lines.push("");
  lines.push(
    `**Partly measured:** ${verdict.partlyMeasured.length === 0 ? "none" : verdict.partlyMeasured.join(", ")}.`,
  );
  lines.push("");

  lines.push("## Verdict against the plan's claim");
  lines.push("");
  lines.push(`**Claim.** "${verdict.claimText}" — \`${verdict.claimSource}\`.`);
  lines.push("");
  lines.push(
    `**Measured, module summary (v1):** ${formatPercent(verdict.moduleSummaryPercent)} — ${verdict.moduleSummaryStatus}.`,
  );
  lines.push("");
  lines.push(
    `**Measured, 40-turn agent task:** ${formatPercent(verdict.agentTaskPercent)} — ${verdict.agentTaskStatus}, on a baseline that rewrites whole files in one language rather than writing three targets by hand.`,
  );
  lines.push("");
  lines.push(
    `**Measured, structured diagnostics:** ${formatPercent(verdict.structuredDiagnosticsPercent)} — the JSON document against the text render over ${diagnostics.filesWithDiagnostics} failing programs; ${verdict.structuredDiagnosticsSaves ? "the document is the smaller one" : "the document is the larger one, so the mechanism costs tokens per check here"}.`,
  );
  lines.push("");
  lines.push(verdict.statement);
  lines.push("");
  lines.push(verdict.scopeNote);
  lines.push("");
  lines.push(
    "This report states all three measured numbers as they are, including the one that is not a saving. The claim is not marked met on the strength of any of them, and no figure is rounded towards it.",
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
    "`node tools/gen-benchmark-report.mjs --check` exits non-zero when this page or the JSON beside it is out of date. `docs/benchmark/token-benchmark-v2.json` is the same report as JSON. See `docs/benchmark/README.md`.",
  );
  lines.push("");
  return lines.join("\n");
}
