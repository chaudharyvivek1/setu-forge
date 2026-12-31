/** Setu compiler — the token benchmark report v1 (WP-043).
 *
 * Plan: OVR-009 / token-economy.md (the module summary is "measured separately in the token
 * benchmark": "A 40-line JSON description replaces a 600-line file"), SUCCESS-METRICS ("Token
 * saving on a 40-turn task: 55% fewer tokens than writing 3 targets by hand — token counter on
 * the benchmark task set"). Work package: WP-043.
 *
 * WP-042 (`process/benchmark/run.ts`) measures one task: the tokens of the task's input files as an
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
 *   - `measurePackHashCache(directory)` — measurement (d): the context pack of each of the 40
 *     model calls of the agent task, its hash, and the tokens a repeated hash saves;
 *   - `measureCompactGrammar(grammarFile, planPagesDirectory)` — measurement (e): the tokens of
 *     `grammar/setu.ebnf` against a compact grammar summary derived from it;
 *   - `buildTokenBenchmarkV2(moduleSummaryReport, agentTaskReport, diagnostics, packCache,
 *     grammar, options?)` — report v2;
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
 *
 * ## Measurement (d) — the pack hash cache
 *
 * The plan's rule for the mechanism is "a context pack with the same hash reuses the previous
 * answer" (OVR-009). Every turn of the 40-turn agent task is one model call, so the measurement
 * builds the context pack each of the 40 calls would send — with the compiler's own pack
 * builder, `createContextPack` from `process/contextpack/pack.ts`, whose `packHash` and
 * `estimateTokens` are the ones the runtime uses — and counts the hashes.
 *
 * A pack's items are the content the turn is charged for in `agent-task.ts`: a `read` turn's
 * pack holds one `source` item per file it reads, the text as the workspace holds it at that
 * turn; an `edit` turn's pack holds the text it writes (the `find` text and the `replace` text,
 * or the rewritten file when the turn rewrites the whole file); a `check` turn's pack holds the
 * check's output as one `tool-result` item; an `ask` turn's pack holds the question and the
 * answer as two `note` items. The packs therefore total exactly the tokens the run is charged,
 * and the report checks that they do.
 *
 * A hash seen before is a cache hit and is counted at 0 tokens; a new hash costs its pack's
 * tokens. That the reused answer would be the right one is an assumption of the measurement,
 * stated in the report rather than measured. The measurement builds the packs itself —
 * `agent-task.ts` builds none — so what it measures is the repeat rate of the packs the task's
 * own content produces, not a cache the runtime kept.
 *
 * ## Measurement (e) — the compact grammar
 *
 * The full reference is `grammar/setu.ebnf` (the single source the parser tables, the formatter
 * and syntax highlighting are generated from), and the compact grammar is derived from it by the
 * same run: one line per production, with the comments, the page labels, the verbatim notes and
 * the precedence table dropped. Both sides are counted with `estimateTokens`. The plan's own row
 * for the mechanism states a different claim ("25% fewer source tokens for the same logic");
 * what is measured here is the compact-grammar-instead-of-the-full-reference reading of it, and
 * the report says so.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { run, type CliIo } from "../../src/cli.js";
import { CONTEXT_HASH_PREFIX, createContextPack, type ContextItemInput } from "../contextpack/pack.js";
import { parseDiagnosticJson } from "../../src/diagnostics/json.js";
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
  orderWorkspace,
  runAgentCheck,
  runAgentTask,
  type AgentTask,
  type AgentTaskReport,
  type AgentTokenTotals,
  type AgentTurn,
  type AgentTurnKind,
  type AgentTurnRecord,
  type ScriptedAgent,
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
    "<!-- Generated by tools/gen-benchmark-report.mjs from process/benchmark/report.ts (WP-043). Do not edit by hand:",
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
    `- **Estimator.** \`${method.estimator.name}\` from \`process/benchmark/taskset.ts\`: \`${method.estimator.formula}\` over Unicode code points, ${method.estimator.charsPerToken} characters per token — the deterministic approximation the benchmark counts in. One estimate per file, summed over a task's files.`,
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
  "The claim is about a whole 40-turn task that writes three targets by hand and uses all five token-economy mechanisms. Each of the five is now measured separately, on its own counter, and none of the five measurements is the claim's measurement. The v1 measurement covers the module summary on three one-shot tasks. The 40-turn agent task is one scripted task in one workspace: its baseline rewrites whole files in the same single language rather than writing three targets, and the run itself uses neither the module summary, the pack hash cache, the structured diagnostics nor the compact grammar — the pack-cache measurement builds the packs of that run's 40 calls beside it, from the same script, and counts the hashes. The diagnostics measurement counts the tokens of one `setuc check` on a failing program, not the turns a repair takes, and on the corpus it measures the JSON document to be larger than the text render rather than smaller. The compact-grammar measurement counts the grammar reference against a compact summary of it, not the source of a program against the source of its three targets. None of the five numbers is the claim's measurement, and none is reported as meeting it.";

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
    coverage: "measured",
    measuredBy: ["pack-cache"],
    note: "Measured by the v2 pack-cache measurement (section (d)): the context pack of each of the 40 model calls of the 40-turn agent task is built with `createContextPack`, its hash counted, and a repeated hash counted at 0 tokens against a new hash at the pack's own tokens. The packs are built by the measurement from the content each turn is charged for — the agent task builds none itself — and the plan's rule that a repeated hash reuses the previous answer is the measurement's assumption: that the reused answer would be correct is not measured, and no cache is kept.",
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
    coverage: "measured",
    measuredBy: ["grammar"],
    note: "Measured by the v2 grammar measurement (section (e)): the tokens of the grammar reference `grammar/setu.ebnf` against a compact grammar summary derived from it — one line per production, no comments, page labels, verbatim notes or precedence table — both counted with `estimateTokens`. That is the compact-grammar-instead-of-the-full-reference reading of the mechanism. The plan's own estimate for this row (\"A 40-line Setu function compiles to about 60 lines of Java\", \"25% fewer source tokens for the same logic\") is about compiled source size, which no measurement in this repository tests; the 40-turn agent task's baseline writes one target, not three.",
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
  /** Measurement (d): the share of the 40-turn task's model calls whose context pack hash has
   *  been seen before — the plan's own unit for the mechanism ("30% of model calls"). */
  readonly packCacheRepeatPercent: number;
  /** Measurement (d): the tokens the repeated hashes save, as a percentage of the packs' tokens. */
  readonly packCacheSavedPercent: number;
  /** Measurement (e): the tokens of the compact grammar summary saved against the full grammar
   *  reference, as a percentage of the full reference. */
  readonly compactGrammarPercent: number;
  /** The mechanisms no measurement covers, by name. */
  readonly unmeasured: readonly string[];
  /** The mechanisms a measurement covers in part, by name. */
  readonly partlyMeasured: readonly string[];
  readonly statement: string;
  readonly scopeNote: string;
}

/** Report v2: the v1 module-summary measurement, the 40-turn agent task, the structured
 *  diagnostics document, the pack hash cache of the task's 40 model calls and the compact
 *  grammar beside them, the coverage of the plan's five mechanisms, and a verdict that says what
 *  none of the five numbers settles. */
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
  /** Measurement (d): the context packs of the 40-turn task's 40 model calls and their hashes. */
  readonly packCache: TokenBenchmarkV2PackCache;
  /** Measurement (e): the grammar reference against a compact grammar summary of it. */
  readonly compactGrammar: TokenBenchmarkV2Grammar;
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

// ---- measurement (d): the pack hash cache ----------------------------------------------------

/** The model id the pack hash covers in measurement (d). One id for every call of the run, as it
 *  would be for one model serving the whole task; the model id is part of the hash
 *  (LANG-116), so a different model is a different call. */
export const TOKEN_BENCHMARK_V2_PACK_CACHE_MODEL = "setu-benchmark-model";

/** The assumption the pack-cache measurement rests on, in words. The plan's rule is that a
 *  repeated hash reuses the previous answer; what the measurement cannot check is that the
 *  reused answer would have been the right one. */
export const TOKEN_BENCHMARK_V2_PACK_CACHE_ASSUMPTION =
  "The plan's rule (OVR-009) is that a context pack with the same hash reuses the previous answer. A repeated hash is therefore counted at 0 tokens — the model call is not made — and a hash seen for the first time costs the pack's own token count. Two things are assumed rather than measured: that the reused answer would have been the correct one, and that the pack of a turn is the pack the runtime would have built for it. The measurement builds the packs itself from the content each turn of the scripted run is charged for (`agent-task.ts` builds none), with `createContextPack` from `process/contextpack/pack.ts` and the benchmark's own `estimateTokens`, so the repeat rate is the repeat rate of those packs.";

/** One model call of the 40-turn task and the context pack it would send. */
export interface TokenBenchmarkV2PackCall {
  /** The turn of the agent task: one turn is one model call. */
  readonly turn: number;
  readonly kind: AgentTurnKind;
  /** The pack hash (`packHash` of `process/contextpack/pack.ts`): `sha256:` plus 64 hex digits. */
  readonly packHash: string;
  /** How many items the pack holds. */
  readonly items: number;
  /** `pack.tokens`: the sum of the item estimates, which is the turn's own charge. */
  readonly tokens: number;
  /** The earlier turn whose pack has this hash, or null when the hash has not been seen. */
  readonly repeatOf: number | null;
  /** `tokens` when the hash is a repeat (the call costs nothing), else 0. */
  readonly savedTokens: number;
}

/** The totals of one run's packs: how many, how many distinct, and what the repeats save. */
export interface TokenBenchmarkV2PackCacheTotals {
  /** The model calls counted: one per turn of the run. */
  readonly packs: number;
  readonly distinctHashes: number;
  readonly repeatedPacks: number;
  /** The repeats as a percentage of the packs, one decimal place — the plan's "30% of model
   *  calls in a 40-turn task" is a rate of this kind. */
  readonly repeatPercent: number;
  /** The tokens of every pack, paid for again or not. */
  readonly tokens: number;
  readonly savedTokens: number;
  /** `savedTokens` as a percentage of the packs' tokens, one decimal place. */
  readonly savedPercent: number;
}

/** Measurement (d): the context packs of the 40-turn task's 40 model calls, their hashes, and the
 *  tokens a repeated hash saves. Every field is computed from the run; nothing is typed in. */
export interface TokenBenchmarkV2PackCache extends TokenBenchmarkV2PackCacheTotals {
  readonly taskId: string;
  readonly agent: string;
  readonly fixtureDirectory: string;
  readonly model: string;
  readonly turns: number;
  readonly rows: readonly TokenBenchmarkV2PackCall[];
  /** The same measurement over the baseline agent's 40 calls: the comparison the report prints
   *  beside the Setu run's. */
  readonly baseline: TokenBenchmarkV2PackCacheTotals;
  readonly assumption: string;
}

/** How many times `needle` occurs in `text`, non-overlapping: the runner's own test of a patch. */
function occurrences(text: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    count += 1;
    from = at + needle.length;
  }
  return count;
}

/** The items the pack of one turn holds: the content the turn is charged for in `agent-task.ts`.
 *  A read turn reads its files as the workspace holds them; an edit turn writes its patch (or the
 *  whole file it rewrites); a check turn carries the check's output; an ask turn carries the
 *  question and the answer. Applying the turn to the workspace is the caller's job. */
function packItemsForTurn(played: AgentTurn, files: Readonly<Record<string, string>>): ContextItemInput[] {
  const items: ContextItemInput[] = [];
  switch (played.kind) {
    case "read": {
      for (const path of played.paths) {
        const text = files[path];
        if (text === undefined) continue;
        items.push({ id: path, kind: "source", label: path, text });
      }
      return items;
    }
    case "edit": {
      if (played.wholeFile === true) {
        const after = files[played.path];
        if (after !== undefined) {
          items.push({ id: `rewrite:${played.path}`, kind: "source", label: played.path, text: after });
        }
        return items;
      }
      items.push({ id: `patch:${played.path}:find`, kind: "source", label: played.path, text: played.find });
      items.push({
        id: `patch:${played.path}:replace`,
        kind: "source",
        label: played.path,
        text: played.replace,
      });
      return items;
    }
    case "check": {
      const outcome = runAgentCheck(played.check, orderWorkspace(files));
      items.push({ id: `check:${played.check}`, kind: "tool-result", label: played.check, text: outcome.output });
      return items;
    }
    case "ask": {
      items.push({ id: "question", kind: "note", text: played.question });
      items.push({ id: "answer", kind: "note", text: played.answer });
      return items;
    }
  }
}

/** Play the turns of the task with one agent and build the context pack of each turn's model
 *  call, with `createContextPack`. The workspace is carried forward exactly as `runAgentTask`
 *  carries it, so a read turn sees the text the run would have read; a turn that cannot be
 *  applied leaves its pack empty, as the run leaves the workspace unchanged. */
function packCalls(task: AgentTask, agent: ScriptedAgent): TokenBenchmarkV2PackCall[] {
  const files: Record<string, string> = {};
  for (const path of Object.keys(task.files).sort()) {
    const text = task.files[path];
    if (text !== undefined) files[path] = text;
  }
  const previous: AgentTurnRecord[] = [];
  const calls: TokenBenchmarkV2PackCall[] = [];
  const firstSeen = new Map<string, number>();
  for (let turn = 1; turn <= task.turns; turn += 1) {
    const played = agent({ turn, totalTurns: task.turns, files: orderWorkspace(files), previous });
    let ok = true;
    if (played.kind === "edit") {
      const before = files[played.path];
      if (before === undefined || occurrences(before, played.find) !== 1) {
        ok = false;
      } else {
        files[played.path] = before.replace(played.find, () => played.replace);
      }
    }
    const items = packItemsForTurn(played, files);
    if (played.kind === "read" && items.length !== played.paths.length) ok = false;
    const pack = createContextPack({
      name: `turn-${turn}`,
      model: TOKEN_BENCHMARK_V2_PACK_CACHE_MODEL,
      items,
    });
    const seenAt = firstSeen.get(pack.hash);
    const repeatOf = seenAt === undefined ? null : seenAt;
    if (seenAt === undefined) firstSeen.set(pack.hash, turn);
    calls.push({
      turn,
      kind: played.kind,
      packHash: pack.hash,
      items: pack.items.length,
      tokens: pack.tokens,
      repeatOf,
      savedTokens: repeatOf === null ? 0 : pack.tokens,
    });
    previous.push({
      turn,
      kind: played.kind,
      note: played.note,
      tokens: pack.tokens,
      ok,
      detail: "",
    });
  }
  return calls;
}

/** The totals of a run's packs, computed from the calls: the repeats are the calls whose hash has
 *  been seen before, and a repeat's saving is its pack's tokens. */
export function packCacheTotals(calls: readonly TokenBenchmarkV2PackCall[]): TokenBenchmarkV2PackCacheTotals {
  let tokens = 0;
  let savedTokens = 0;
  let repeatedPacks = 0;
  const hashes = new Set<string>();
  for (const call of calls) {
    tokens += call.tokens;
    hashes.add(call.packHash);
    if (call.repeatOf !== null) {
      repeatedPacks += 1;
      savedTokens += call.savedTokens;
    }
  }
  const packs = calls.length;
  return {
    packs,
    distinctHashes: hashes.size,
    repeatedPacks,
    repeatPercent: packs === 0 ? 0 : roundToTenth((repeatedPacks / packs) * 100),
    tokens,
    savedTokens,
    savedPercent: tokens === 0 ? 0 : roundToTenth((savedTokens / tokens) * 100),
  };
}

/** Measure the pack hash cache over the 40-turn agent task in `directory`: for every one of the
 *  task's 40 turns build the context pack its model call would send (`createContextPack`), count
 *  the hashes, and count a repeated hash at 0 tokens against a new hash at the pack's own tokens.
 *  The same run is repeated for the baseline agent and reported beside it. The directory is read
 *  for the task's workspace and its script only; the result carries no absolute path. */
export function measurePackHashCache(directory: string): TokenBenchmarkV2PackCache {
  const task = loadAgentTask(directory);
  const rows = packCalls(task, createSetuAgent());
  const totals = packCacheTotals(rows);
  const baseline = packCacheTotals(packCalls(task, createBaselineAgent()));
  return {
    ...totals,
    taskId: task.id,
    agent: AGENT_SETU_AGENT_NAME,
    fixtureDirectory: TOKEN_BENCHMARK_V2_AGENT_FIXTURE_DIRECTORY,
    model: TOKEN_BENCHMARK_V2_PACK_CACHE_MODEL,
    turns: task.turns,
    rows,
    baseline,
    assumption: TOKEN_BENCHMARK_V2_PACK_CACHE_ASSUMPTION,
  };
}

/** The direction of the pack-cache measurement in words: how many of the model calls repeat. */
export function packCacheDirection(measured: TokenBenchmarkV2PackCacheTotals): string {
  if (measured.repeatedPacks === 0) return "no model call repeats a pack hash";
  return `${measured.repeatedPacks} of the ${measured.packs} model calls repeat a pack hash`;
}

/** A pack hash shortened for the page's table: the prefix and the first 12 hex digits. The full
 *  64-digit hash is in the JSON; the page prints a prefix long enough to compare two rows. */
export function shortPackHash(hash: string): string {
  if (hash.startsWith(CONTEXT_HASH_PREFIX)) {
    return `${CONTEXT_HASH_PREFIX}${hash.slice(CONTEXT_HASH_PREFIX.length, CONTEXT_HASH_PREFIX.length + 12)}…`;
  }
  return `${hash.slice(0, 12)}…`;
}

// ---- measurement (e): the compact grammar ----------------------------------------------------

/** The grammar reference the compact grammar is derived from, relative to the repository root. */
export const TOKEN_BENCHMARK_V2_GRAMMAR_FILE = "grammar/setu.ebnf";

/** The plan's 19 grammar pages, the other full reference an agent could read. Counted beside the
 *  grammar file, read-only: docs/setu-plan/** is never written. */
export const TOKEN_BENCHMARK_V2_GRAMMAR_PAGES_DIRECTORY = "docs/setu-plan/01-language/grammar";

/** One production of the grammar: its name and its right-hand side, on one line. */
export interface TokenBenchmarkV2GrammarProduction {
  readonly name: string;
  readonly rule: string;
}

/** The plan's grammar pages as the measurement counts them: a second full reference beside the
 *  grammar file, for scale. */
export interface TokenBenchmarkV2GrammarPages {
  readonly directory: string;
  readonly files: number;
  readonly tokens: number;
  /** `tokens - compactTokens`. */
  readonly savedTokens: number;
  readonly savedPercent: number;
}

/** Measurement (e): the grammar reference against a compact grammar summary derived from it, both
 *  counted with `estimateTokens`. Every field is computed from the two texts; nothing is typed. */
export interface TokenBenchmarkV2Grammar {
  readonly grammarFile: string;
  /** The full reference: `estimateTokens` of `grammar/setu.ebnf` as it stands. */
  readonly fullTokens: number;
  readonly fullLines: number;
  /** The compact summary: one line per production, no comments. */
  readonly compactTokens: number;
  readonly compactLines: number;
  readonly compactText: string;
  readonly productions: number;
  readonly savedTokens: number;
  readonly savedPercent: number;
  readonly rows: readonly TokenBenchmarkV2GrammarProduction[];
  readonly planPages: TokenBenchmarkV2GrammarPages;
}

/** The productions of an EBNF grammar, in the order the file writes them: comments dropped, a
 *  rule's continuation lines (the ones that open with `|`) joined onto it, and everything that is
 *  not a production (`lhs = rhs`) left out — the precedence table, the verbatim notes, the page
 *  labels. Returns the name and the right-hand side of each production, whitespace collapsed. */
export function compactGrammarProductions(ebnf: string): TokenBenchmarkV2GrammarProduction[] {
  const stripped = ebnf.replace(/\(\*[\s\S]*?\*\)/g, "");
  const rows: TokenBenchmarkV2GrammarProduction[] = [];
  let name: string | null = null;
  let parts: string[] = [];
  const flush = (): void => {
    if (name === null) return;
    rows.push({ name, rule: parts.join(" ").replace(/\s+/g, " ").trim() });
    name = null;
    parts = [];
  };
  for (const raw of stripped.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") {
      flush();
      continue;
    }
    const match = /^([a-z][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match !== null) {
      flush();
      name = match[1] ?? null;
      parts = [match[2] ?? ""];
      continue;
    }
    if (name !== null && line.startsWith("|")) {
      parts.push(line);
      continue;
    }
    flush();
  }
  flush();
  return rows;
}

/** A compact grammar summary of an EBNF grammar: one line per production, `name = rule`, in the
 *  file's order, with no comment, no page label, no verbatim note and no precedence table. */
export function renderCompactGrammar(rows: readonly TokenBenchmarkV2GrammarProduction[]): string {
  return `${rows.map((row) => `${row.name} = ${row.rule}`).join("\n")}\n`;
}

/** Measure the compact grammar: the tokens of the grammar reference `grammarPath` against the
 *  compact summary derived from it in the same run, and, beside it, the tokens of the plan's
 *  grammar pages in `planPagesDirectory` (read-only) for scale. */
export function measureCompactGrammar(grammarPath: string, planPagesDirectory: string): TokenBenchmarkV2Grammar {
  const full = readFileSync(grammarPath, "utf8");
  const rows = compactGrammarProductions(full);
  const compactText = renderCompactGrammar(rows);
  const fullTokens = estimateTokens(full);
  const compactTokens = estimateTokens(compactText);
  const savedTokens = fullTokens - compactTokens;
  const pageNames = readdirSync(planPagesDirectory)
    .filter((name) => name.endsWith(".md"))
    .sort();
  let pageTokens = 0;
  for (const name of pageNames) pageTokens += estimateTokens(readFileSync(join(planPagesDirectory, name), "utf8"));
  return {
    grammarFile: TOKEN_BENCHMARK_V2_GRAMMAR_FILE,
    fullTokens,
    fullLines: full.split(/\r?\n/).length - (full.endsWith("\n") ? 1 : 0),
    compactTokens,
    compactLines: compactText.split("\n").length - 1,
    compactText,
    productions: rows.length,
    savedTokens,
    savedPercent: fullTokens === 0 ? 0 : roundToTenth((savedTokens / fullTokens) * 100),
    rows,
    planPages: {
      directory: TOKEN_BENCHMARK_V2_GRAMMAR_PAGES_DIRECTORY,
      files: pageNames.length,
      tokens: pageTokens,
      savedTokens: pageTokens - compactTokens,
      savedPercent: pageTokens === 0 ? 0 : roundToTenth(((pageTokens - compactTokens) / pageTokens) * 100),
    },
  };
}

/** Build report v2 from the three measurements: the v1 report (module summary on the fixture
 *  task set), the 40-turn agent task's report, and the structured-diagnostics measurement over
 *  the error corpus. Pure: every number comes from the three arguments. */
export function buildTokenBenchmarkV2(
  moduleSummary: BenchmarkReport,
  agentTask: AgentTaskReport,
  diagnostics: TokenBenchmarkV2Diagnostics,
  packCache: TokenBenchmarkV2PackCache,
  grammar: TokenBenchmarkV2Grammar,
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
  const packRepeatPercent = roundToTenth(packCache.repeatPercent);
  const packSavedPercent = roundToTenth(packCache.savedPercent);
  const grammarPercent = roundToTenth(grammar.savedPercent);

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
    `Pack hash cache on the ${packCache.packs} model calls of that task: ${packCacheDirection(packCache)} (${formatPercent(packRepeatPercent)}), and the repeated hashes save ${packCache.savedTokens} of the ${packCache.tokens} pack tokens (${formatPercent(packSavedPercent)}) under the plan's rule that a repeated hash costs nothing. ` +
    `Compact grammar: ${grammar.fullTokens} tokens of \`${grammar.grammarFile}\` against ${grammar.compactTokens} tokens of the compact summary derived from it, ${formatPercent(grammarPercent)} fewer. ` +
    `${unmeasured.length} of the ${mechanisms.length} mechanisms are not measured at all. None of the five figures settles the claim.`;

  return {
    schemaVersion: TOKEN_BENCHMARK_V2_VERSION,
    kind: TOKEN_BENCHMARK_V2_KIND,
    claim: { percent: claimPercent, text: claimText, source: claimSource },
    moduleSummary,
    agentTask: measured,
    structuredDiagnostics: diagnostics,
    packCache,
    compactGrammar: grammar,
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
      packCacheRepeatPercent: packRepeatPercent,
      packCacheSavedPercent: packSavedPercent,
      compactGrammarPercent: grammarPercent,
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

/** The plan's own estimate for one mechanism, quoted from the coverage table, by id. */
function planSavingOf(report: TokenBenchmarkV2, id: string): string {
  const mechanism = report.mechanisms.find((candidate) => candidate.id === id);
  return mechanism === undefined ? "—" : mechanism.planSaving;
}

/** Report v2 as the markdown page `docs/benchmark/token-benchmark-v2.md`. Deterministic: the
 *  same report renders to the same text on every run. */
export function renderTokenBenchmarkV2Markdown(report: TokenBenchmarkV2): string {
  const lines: string[] = [];
  const summary = report.moduleSummary;
  const aggregate = summary.aggregate;
  const agent = report.agentTask;
  const diagnostics = report.structuredDiagnostics;
  const packCache = report.packCache;
  const grammar = report.compactGrammar;
  const verdict = report.verdict;

  lines.push("# Token benchmark report v2");
  lines.push("");
  lines.push(
    "<!-- Generated by tools/gen-benchmark-report.mjs from process/benchmark/report.ts (WP-043, audit finding P2). Do not edit by hand:",
  );
  lines.push("     run `npm run build && node tools/gen-benchmark-report.mjs` to regenerate. -->");
  lines.push("");
  lines.push(
    "Five measurements of the same plan claim, side by side, and an account of what each of them covers. The claim:",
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
  lines.push(
    `| (d) Pack hash cache | the context pack of each of the ${packCache.packs} model calls of the 40-turn task, and the calls whose pack hash has been seen before | ${formatPercent(verdict.packCacheSavedPercent)} of the pack tokens |`,
  );
  lines.push(
    `| (e) Compact grammar | the tokens of \`${grammar.grammarFile}\` against a compact grammar summary derived from it, ${grammar.productions} productions one line each | ${formatPercent(verdict.compactGrammarPercent)} |`,
  );
  lines.push("");
  lines.push(
    "All five numbers are measured on the benchmark's own counter, `estimateTokens` (`ceil(codePoints / 4)`), by the code that renders this page. None is typed by hand and none is another one restated.",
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
    "This is the figure `process/benchmark/agent-task.ts` (WP-085) computes; it is read out of that report, not recomputed here.",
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

  lines.push("## (d) Pack hash cache: the context packs of the 40-turn task's model calls");
  lines.push("");
  lines.push(
    `The plan's rule for the mechanism (OVR-009): a context pack with the same hash reuses the previous answer. Every turn of the 40-turn agent task \`${packCache.taskId}\` is one model call, so the measurement builds the context pack each of the ${packCache.packs} calls would send with the compiler's own pack builder — \`createContextPack\` from \`process/contextpack/pack.ts\`, whose \`packHash\` is sha256 over the canonical pack text and whose token estimate is the benchmark's \`estimateTokens\` — and counts the hashes.`,
  );
  lines.push("");
  lines.push("A pack's items are the content the turn is charged for in `agent-task.ts`:");
  lines.push("");
  lines.push("- **read** — one `source` item per file the turn reads, the text as the workspace holds it at that turn;");
  lines.push("- **edit** — the text the turn writes: the `find` text and the `replace` text, one `source` item each, or the rewritten file when the turn rewrites the whole file;");
  lines.push("- **check** — the check's output, one `tool-result` item;");
  lines.push("- **ask** — the question and the answer, one `note` item each.");
  lines.push("");
  lines.push(
    `Every pack is for the model id \`${packCache.model}\` (the model id is part of the hash), and the packs' token counts are the turns' own charges: the ${packCache.packs} packs hold ${packCache.tokens} tokens, which is exactly what \`agent-task.ts\` charges the Setu run. The packs are built by this measurement — \`agent-task.ts\` builds none — from the same script, the same workspace and the same estimator. A hash seen before is a cache hit and costs nothing; a new hash costs its pack's tokens.`,
  );
  lines.push("");
  lines.push("| Turn | Kind | Pack hash | Items | Pack tokens | Repeat of | Tokens saved |");
  lines.push("|---|---|---|---:|---:|---:|---:|");
  for (const row of packCache.rows) {
    lines.push(
      `| ${row.turn} | ${row.kind} | \`${shortPackHash(row.packHash)}\` | ${row.items} | ${row.tokens} | ${row.repeatOf === null ? "—" : String(row.repeatOf)} | ${row.savedTokens} |`,
    );
  }
  lines.push("");
  lines.push(
    `**Aggregate: ${formatPercent(packCache.repeatPercent)} of the model calls repeat a pack hash** — ${packCache.packs} packs built, ${packCache.distinctHashes} distinct hashes, ${packCache.repeatedPacks} repeated calls; ${packCache.tokens} tokens of packs, ${packCache.savedTokens} saved (${formatPercent(packCache.savedPercent)}).`,
  );
  lines.push("");
  lines.push(
    `**Against the plan's estimate.** The plan's row for the mechanism is "${planSavingOf(report, "pack-hash-cache")}": the measured repeat rate is ${formatPercent(packCache.repeatPercent)}, ${packCache.repeatPercent >= 30 ? "at or above" : "below"} the plan's 30%, and the tokens the repeats save are ${formatPercent(packCache.savedPercent)} of the packs' tokens. The measurement is reported as it comes out.`,
  );
  lines.push("");
  lines.push(`**The assumption.** ${packCache.assumption}`);
  lines.push("");
  lines.push(
    `**The baseline run, measured the same way:** ${packCache.baseline.packs} packs, ${packCache.baseline.distinctHashes} distinct hashes, ${packCache.baseline.repeatedPacks} repeated calls (${formatPercent(packCache.baseline.repeatPercent)}), ${packCache.baseline.tokens} pack tokens, ${packCache.baseline.savedTokens} saved (${formatPercent(packCache.baseline.savedPercent)}). The baseline re-reads the whole workspace on every read turn and rewrites whole files, so its packs are the bigger ones; the cache is a property of the runtime, not of the agent, so both runs are counted.`,
  );
  lines.push("");

  lines.push("## (e) Compact grammar: `grammar/setu.ebnf` against a compact grammar summary of it");
  lines.push("");
  lines.push(
    `The mechanism's reading measured here is a compact grammar instead of the full reference: the tokens of the grammar document a model would be given. The full reference is \`${grammar.grammarFile}\` — ${grammar.fullLines} lines, the single source the parser tables, the formatter and syntax highlighting are generated from — and the compact summary is derived from it by the same run: comments dropped, page labels dropped, the two verbatim notes dropped, the precedence table dropped (it is not a production), a rule's continuation lines joined onto it, and the rest written as one line per production, \`name = rule\`, in the file's order. Both sides are counted with \`estimateTokens\`.`,
  );
  lines.push("");
  lines.push("| Document | Lines | Tokens |");
  lines.push("|---|---:|---:|");
  lines.push(`| Full grammar reference (\`${grammar.grammarFile}\`) | ${grammar.fullLines} | ${grammar.fullTokens} |`);
  lines.push(
    `| Compact grammar summary (${grammar.productions} productions, one line each, no comments) | ${grammar.compactLines} | ${grammar.compactTokens} |`,
  );
  lines.push(
    `| Saved | ${grammar.fullLines - grammar.compactLines} | ${grammar.savedTokens} (${formatPercent(grammar.savedPercent)}) |`,
  );
  lines.push("");
  lines.push(
    `**Aggregate: ${formatPercent(grammar.savedPercent)}** — ${grammar.fullTokens} tokens of full grammar -> ${grammar.compactTokens} tokens of compact summary, ${grammar.savedTokens} tokens saved over ${grammar.productions} productions.`,
  );
  lines.push("");
  lines.push(
    `**Beside the plan's grammar pages.** The plan's grammar folder \`${grammar.planPages.directory}\` (${grammar.planPages.files} Markdown files — the plan's grammar pages and their index, read-only) is the other full reference an agent could read: ${grammar.planPages.tokens} tokens, against which the same compact summary is ${formatPercent(grammar.planPages.savedPercent)} fewer (${grammar.planPages.savedTokens} tokens saved).`,
  );
  lines.push("");
  lines.push("### The compact grammar summary this measured");
  lines.push("");
  lines.push("```ebnf");
  for (const row of grammar.rows) lines.push(`${row.name} = ${row.rule}`);
  lines.push("```");
  lines.push("");
  lines.push(
    `**What the plan's row claims.** The plan's own estimate for this mechanism is "${planSavingOf(report, "compact-grammar")}" — "A 40-line Setu function compiles to about 60 lines of Java" — a claim about compiled source size, which no measurement in this repository tests. What is measured here is the compact-grammar-instead-of-the-full-reference reading: the reference document against a compact summary of it, on the benchmark's counter.`,
  );
  lines.push("");

  lines.push("## (f) The plan's five mechanisms: what is measured and what is not");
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
  lines.push(
    `**Measured, pack hash cache:** ${formatPercent(verdict.packCacheRepeatPercent)} of the ${packCache.packs} model calls repeat a pack hash — ${packCache.repeatedPacks} of them, saving ${packCache.savedTokens} of the ${packCache.tokens} pack tokens (${formatPercent(verdict.packCacheSavedPercent)}); the plan's estimate is ${planSavingOf(report, "pack-hash-cache")}, and the repeat rate is measured below it. The reuse of the previous answer is the plan's rule and the measurement's assumption.`,
  );
  lines.push("");
  lines.push(
    `**Measured, compact grammar:** ${formatPercent(verdict.compactGrammarPercent)} fewer tokens — ${grammar.fullTokens} tokens of \`${grammar.grammarFile}\` against ${grammar.compactTokens} tokens of the compact summary derived from it.`,
  );
  lines.push("");
  lines.push(verdict.statement);
  lines.push("");
  lines.push(verdict.scopeNote);
  lines.push("");
  lines.push(
    "This report states all five measured numbers as they are, including the one that is not a saving. The claim is not marked met on the strength of any of them, and no figure is rounded towards it.",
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
