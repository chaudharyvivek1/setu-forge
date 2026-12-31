/** Setu compiler — the long-task metrics dashboard computed from a trace (WP-149).
 *
 * Plan: WP-149 (`07-engineering/workpackages/WP-149.md` — "Long-task metrics dashboard from
 * traces"), AGT-0111 / `05-agents/long-task-metrics-agent.md` ("Builds the long-task dashboard
 * from traces"; tools `read_trace`, `run_bench`, `write_report`), LANG-122 /
 * `01-language/reference/telemetry.md` ("every model call, tool call and handoff inside it is
 * recorded with its cost"; "The trace id is the join key for replay and for the token report"),
 * ADR-029 ("Every model call and tool call is recorded in a span", so that "cost per task is
 * attributable"), OVR-019 / `measurement-plan.md` (the long task "is scored on four numbers: the
 * gate failure rate, the number of turns after the first green test, the token cost, and the diff
 * quality"), LONG-028 / `long-task-benchmark.md`.
 * Work package: WP-149 (Long-task metrics dashboard from traces).
 *
 * What this module is
 * -------------------
 * WP-080 (`src/runtime/trace.ts`) records what a run did as spans: a `Span` is one named piece
 * of work of one kind (`agent-step`, `tool-call`, `llm-call`, `handoff`) over a range of steps,
 * with a status and a flat record of attributes. WP-129 (`process/benchmark/long-task.ts`) reports
 * the benchmark's own four numbers from the run object it holds. This module is the third reader
 * of the same evidence: it takes **the trace and nothing else** — no run object, no clock, no
 * file — and computes the dashboard a long task is judged by.
 *
 * The model
 * ---------
 * `computeRunMetrics(sink, runId)` reads the spans of one run and returns one `RunMetrics`:
 *
 *     { runId, spans, steps, toolCalls, llmCalls, handoffs, gateRuns, gateFailures, retries,
 *       tokens: { total, input, output }, firstGreenStep, firstGreenGate, errorSpans, errorRate,
 *       meanSpanLength }
 *
 *   - `spans`        every span in the sink.
 *   - `steps`        the `agent-step` spans — one span per step of the agent.
 *   - `toolCalls`, `llmCalls`, `handoffs`  the spans of the other three kinds.
 *   - `gateRuns`     the spans that name a gate (see the attribute vocabulary below).
 *   - `gateFailures` the gate runs that did not pass: a span whose status is `error`, or whose
 *                    `passed` attribute is `false`. A gate that is still `open` has not passed.
 *   - `retries`      the spans that are a second attempt at something (see below).
 *   - `tokens`       the token cost, read from the spans' own attributes.
 *   - `firstGreenStep`  the `startStep` of the earliest gate run that passed — the step the gate
 *                    that first went green ran on — or `null` when no gate run passed.
 *   - `firstGreenGate`  the name of that gate, or `null`.
 *   - `errorSpans`   the spans whose status is `error`.
 *   - `errorRate`    `errorSpans / spans`, as a percentage, one decimal place (0 for an empty
 *                    trace). Open spans are in the denominator: a span that never closed is part
 *                    of the run's cost.
 *   - `meanSpanLength`  the mean of `endStep - startStep` over the spans that closed (`ok` or
 *                    `error`), one decimal place; 0 when no span closed. An open span has no
 *                    length yet, so it is left out of the mean and counted in nothing else.
 *
 * The attribute vocabulary
 * ------------------------
 * A trace has no fields of its own for cost or gates: everything a metric needs is an attribute
 * the runtime put on a span. The names this module reads are fixed in `METRIC_ATTRIBUTE`:
 *
 *     tokens         number   the total tokens of the span's work
 *     inputTokens    number   the prompt tokens of a model call
 *     outputTokens   number   the completion tokens of a model call
 *     gate           string   the name of the gate the span ran; a span with this is a gate run
 *     passed         boolean  whether that gate run passed; `false` is a failure
 *     retry          boolean  `true` when the span is a retry of earlier work
 *     attempt        number   the attempt number; anything above 1 is a retry
 *
 * The rules are deliberately additive and never guess:
 *
 *   - **A gate run** is a span of any kind whose `gate` attribute is a non-empty string. Nothing
 *     is inferred from a span's name or kind: a span called "tests-pass" with no `gate`
 *     attribute is not a gate run, and a `tool-call` span with `gate: "lint"` is one.
 *   - **A retry** is a span with `retry: true`, or an `attempt` number above 1. Both are counted
 *     once per span, never twice.
 *   - **The tokens of a span** are its `tokens` number when it has one, otherwise its
 *     `inputTokens` plus its `outputTokens`. The run's `total` is the sum of that over every
 *     span; `input` and `output` are the sums of the two attributes on their own, so a span that
 *     carries only `tokens` still contributes to the total and to neither part. A value that is
 *     not a finite number is ignored — the trace's own validation (`trace/bad-attribute`) keeps
 *     an attribute a string, a finite number or a boolean, and this module never coerces one.
 *
 * **The dashboard.** `buildMetricsDashboard(runs)` takes a list of `{ runId, sink }` and returns
 * one `MetricsDashboard` — `{ kind, version, runs }` — with a `RunMetrics` per run in the order
 * they were given. It refuses an empty list (`dashboard/no-runs`), a run id that is not a
 * non-empty string (`dashboard/bad-run-id`) and two runs of the same id
 * (`dashboard/duplicate-run-id`), because a dashboard is a table keyed by the run id.
 *
 * **The comparison.** `compareRunMetrics(baseline, candidate)` takes two `RunMetrics` and
 * returns a `MetricsDelta`: the candidate's value minus the baseline's for every count, for the
 * token total, for the error rate, for the mean span length and for the first green step. The
 * first green step delta is `null` when either run has no green gate: a run that never went
 * green cannot be said to be earlier or later. The verdict scores a fixed list of metrics that
 * are better when they are lower — gate failures, retries, tokens, error rate, mean span length
 * and the first green step (the last only when both runs have one). Each of them that fell is an
 * improvement and each that rose is a regression; `verdict` is `better` when the improvements
 * outnumber the regressions, `worse` when they are fewer and `same` otherwise. Steps, tool calls,
 * model calls, handoffs and gate runs are work done, not quality, so they are reported as deltas
 * and left out of the verdict.
 *
 * **The renderings.** `renderMetricsDashboard` renders the dashboard as Markdown: a heading, a
 * table of the runs (one row per run, the metrics as columns) and a second table of the token
 * cost split into total, input and output. `renderMetricsComparison` renders two runs the same
 * way: the two run ids, the verdict, and a table of metric, baseline, candidate and delta.
 * `renderMetricsDashboardJson` is the JSON form of the dashboard — two-space indent, one
 * trailing newline.
 *
 * Determinism and purity
 * -----------------------
 * No clock, no randomness, no I/O, no global state, and no iteration over a map: the rows are in
 * the order the runs were given, the columns in a fixed order, and the numbers are rounded to a
 * fixed place, so the same sinks render byte for byte. Nothing the caller passes in is modified
 * — a frozen sink or span is read without a throw — and `JSON.parse(renderMetricsDashboardJson(d))`
 * is deep-equal to `d`.
 *
 * What this package does not do
 * -----------------------------
 * It does not compute the benchmark's fourth number, the diff quality (that is WP-129's review
 * gate), it does not grade a run, and it does not read a baseline from disk: `compareRunMetrics`
 * compares two metrics values it is handed. It reads no trace file itself — `parseTrace` reads
 * the text and this module reads the sink.
 *
 * API:
 *   - `METRIC_ATTRIBUTE` — the attribute names the metrics are read from;
 *   - `computeRunMetrics(sink, runId)` — the metrics of one run;
 *   - `buildMetricsDashboard(runs)` — the dashboard of several runs;
 *   - `compareRunMetrics(baseline, candidate)` — the delta of two runs;
 *   - `renderMetricsDashboard(dashboard)` / `renderMetricsDashboardJson(dashboard)` — the
 *     Markdown and JSON forms of the dashboard;
 *   - `renderMetricsComparison(baseline, candidate)` — the Markdown form of a comparison.
 */

import type { Span, TraceSink } from "../../src/runtime/trace.js";

/** The `kind` of every dashboard this module builds. */
export const DASHBOARD_KIND = "setu-long-task-metrics-dashboard";

/** The version of the dashboard model and of its JSON form. */
export const DASHBOARD_VERSION = 1;

/** The span attributes a metric is read from. A trace carries no fields of its own for cost or
 *  gates, so these names are the whole contract between the runtime that wrote the span and the
 *  dashboard that reads it. */
export const METRIC_ATTRIBUTE = {
  /** The total tokens of the span's work, a number. */
  tokens: "tokens",
  /** The prompt tokens of a model call, a number. */
  inputTokens: "inputTokens",
  /** The completion tokens of a model call, a number. */
  outputTokens: "outputTokens",
  /** The name of the gate the span ran; a span with this is a gate run. */
  gate: "gate",
  /** Whether that gate run passed; `false` is a failure. */
  passed: "passed",
  /** `true` when the span is a retry of earlier work. */
  retry: "retry",
  /** The attempt number; anything above 1 is a retry. */
  attempt: "attempt",
} as const;

/** The codes a `DashboardError` carries. A code is stable; the message says what. */
export const DASHBOARD_ISSUE = {
  /** A run id is not a non-empty string. */
  badRunId: "dashboard/bad-run-id",
  /** Two runs of the dashboard share an id. */
  duplicateRunId: "dashboard/duplicate-run-id",
  /** The dashboard was given no run. */
  noRuns: "dashboard/no-runs",
} as const;

/** One issue code of `DASHBOARD_ISSUE`. */
export type DashboardIssueCode = (typeof DASHBOARD_ISSUE)[keyof typeof DASHBOARD_ISSUE];

/** The error a rejected dashboard call throws: the stable `code` above and the message. */
export class DashboardError extends Error {
  readonly code: DashboardIssueCode;

  constructor(code: DashboardIssueCode, message: string) {
    super(message);
    this.name = "DashboardError";
    this.code = code;
  }
}

/** The token cost of one run: the total, and the prompt and completion parts when the spans
 *  carry them. */
export interface TokenTotals {
  /** The tokens of every span: its `tokens` attribute, or its `inputTokens` plus
   *  `outputTokens` when it has no `tokens`. */
  readonly total: number;
  /** The sum of `inputTokens` over the spans that carry it. */
  readonly input: number;
  /** The sum of `outputTokens` over the spans that carry it. */
  readonly output: number;
}

/** The metrics of one run, computed from its trace and nothing else. */
export interface RunMetrics {
  /** The run's id: the key of its row in the dashboard. */
  readonly runId: string;
  /** Every span the run's sink holds. */
  readonly spans: number;
  /** The `agent-step` spans: one per step of the agent. */
  readonly steps: number;
  /** The `tool-call` spans. */
  readonly toolCalls: number;
  /** The `llm-call` spans. */
  readonly llmCalls: number;
  /** The `handoff` spans. */
  readonly handoffs: number;
  /** The spans that name a gate (`gate` attribute). */
  readonly gateRuns: number;
  /** The gate runs that did not pass: status `error`, or `passed` is `false`. */
  readonly gateFailures: number;
  /** The spans that are a retry: `retry: true`, or an `attempt` above 1. */
  readonly retries: number;
  /** The token cost of the run, read from the spans' attributes. */
  readonly tokens: TokenTotals;
  /** The `startStep` of the earliest gate run that passed, or `null` when none did. */
  readonly firstGreenStep: number | null;
  /** The name of that gate, or `null` when no gate run passed. */
  readonly firstGreenGate: string | null;
  /** The spans whose status is `error`. */
  readonly errorSpans: number;
  /** `errorSpans / spans` as a percentage, one decimal place; 0 for an empty trace. */
  readonly errorRate: number;
  /** The mean of `endStep - startStep` over the closed spans, one decimal place; 0 when no
   *  span closed. */
  readonly meanSpanLength: number;
}

/** One run of a dashboard: its id and the trace it was recorded in. */
export interface DashboardRun {
  readonly runId: string;
  readonly sink: TraceSink;
}

/** The dashboard: the metrics of every run, in the order the runs were given. */
export interface MetricsDashboard {
  readonly kind: string;
  readonly version: number;
  readonly runs: readonly RunMetrics[];
}

/** How a candidate run compares with a baseline run on the metrics that are better when they are
 *  lower. */
export type MetricVerdict = "better" | "worse" | "same";

/** The delta of two runs: the candidate's value minus the baseline's, for every metric. */
export interface MetricsDelta {
  /** The baseline run's id. */
  readonly baselineRunId: string;
  /** The candidate run's id. */
  readonly candidateRunId: string;
  readonly steps: number;
  readonly toolCalls: number;
  readonly llmCalls: number;
  readonly handoffs: number;
  readonly gateRuns: number;
  readonly gateFailures: number;
  readonly retries: number;
  /** The delta of the token total. */
  readonly tokens: number;
  /** The delta of the error rate, in percentage points, one decimal place. */
  readonly errorRate: number;
  /** The delta of the mean span length, one decimal place. */
  readonly meanSpanLength: number;
  /** The delta of the first green step: negative is earlier. `null` when either run has no
   *  green gate. */
  readonly firstGreenStep: number | null;
  /** How many of the scored metrics fell. */
  readonly improvements: number;
  /** How many of the scored metrics rose. */
  readonly regressions: number;
  /** `better` when the improvements outnumber the regressions, `worse` when they are fewer,
   *  `same` otherwise. */
  readonly verdict: MetricVerdict;
}

// ---------------------------------------------------------------------------------------------
// The metric arithmetic

/** A number rounded to one decimal place, so that a rendered metric does not depend on the
 *  binary representation of a division. */
function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The finite number a span's attribute holds, or `undefined` when the span has no such attribute
 *  or its value is not a finite number. */
function attributeNumber(span: Span, key: string): number | undefined {
  const value = span.attributes[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** The name of the gate the span ran, or `undefined` when the span is not a gate run. A gate is
 *  the `gate` attribute being a non-empty string, whatever the span's kind or name. */
function gateName(span: Span): string | undefined {
  const value = span.attributes[METRIC_ATTRIBUTE.gate];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Whether a gate run passed: its status is `ok` and its `passed` attribute is not `false`. A
 *  gate that is still open, or that closed in error, has not passed. */
function gatePassed(span: Span): boolean {
  return span.status === "ok" && span.attributes[METRIC_ATTRIBUTE.passed] !== false;
}

/** Whether the span is a retry: `retry: true`, or an `attempt` above 1. A span is counted once
 *  however many of the two it carries. */
function isRetry(span: Span): boolean {
  if (span.attributes[METRIC_ATTRIBUTE.retry] === true) return true;
  const attempt = attributeNumber(span, METRIC_ATTRIBUTE.attempt);
  return attempt !== undefined && attempt > 1;
}

/** The tokens of one span: its `tokens` attribute when it has one, otherwise its `inputTokens`
 *  plus its `outputTokens`. */
function spanTokens(span: Span): number {
  const total = attributeNumber(span, METRIC_ATTRIBUTE.tokens);
  if (total !== undefined) return total;
  return (
    (attributeNumber(span, METRIC_ATTRIBUTE.inputTokens) ?? 0) +
    (attributeNumber(span, METRIC_ATTRIBUTE.outputTokens) ?? 0)
  );
}

/** The run id a metrics call is given: a non-empty string, or `DashboardError`
 *  (`dashboard/bad-run-id`). */
function checkedRunId(runId: string): string {
  if (typeof runId !== "string" || runId.trim() === "") {
    throw new DashboardError(DASHBOARD_ISSUE.badRunId, "run id must be a non-empty string");
  }
  return runId;
}

// ---------------------------------------------------------------------------------------------
// The metrics of one run

/** The metrics of one run, computed from its trace sink: the counts of the four kinds of span,
 *  the gate runs and their failures, the retries, the tokens the spans' attributes carry, the
 *  first green step, the error rate and the mean span length.
 *
 * Throws `DashboardError` (`dashboard/bad-run-id`) when the run id is not a non-empty string.
 * Reads the sink and changes nothing. */
export function computeRunMetrics(sink: TraceSink, runId: string): RunMetrics {
  const id = checkedRunId(runId);

  let steps = 0;
  let toolCalls = 0;
  let llmCalls = 0;
  let handoffs = 0;
  let gateRuns = 0;
  let gateFailures = 0;
  let retries = 0;
  let errorSpans = 0;
  let closedSpans = 0;
  let lengthSum = 0;
  let tokenTotal = 0;
  let tokenInput = 0;
  let tokenOutput = 0;
  let firstGreenStep: number | null = null;
  let firstGreenGate: string | null = null;

  for (const span of sink.spans) {
    switch (span.kind) {
      case "agent-step":
        steps += 1;
        break;
      case "tool-call":
        toolCalls += 1;
        break;
      case "llm-call":
        llmCalls += 1;
        break;
      case "handoff":
        handoffs += 1;
        break;
    }

    const gate = gateName(span);
    if (gate !== undefined) {
      gateRuns += 1;
      if (gatePassed(span)) {
        if (firstGreenStep === null || span.startStep < firstGreenStep) {
          firstGreenStep = span.startStep;
          firstGreenGate = gate;
        }
      } else {
        gateFailures += 1;
      }
    }

    if (isRetry(span)) retries += 1;

    tokenTotal += spanTokens(span);
    tokenInput += attributeNumber(span, METRIC_ATTRIBUTE.inputTokens) ?? 0;
    tokenOutput += attributeNumber(span, METRIC_ATTRIBUTE.outputTokens) ?? 0;

    if (span.status === "error") errorSpans += 1;
    if (span.endStep !== undefined) {
      closedSpans += 1;
      lengthSum += span.endStep - span.startStep;
    }
  }

  const spans = sink.spans.length;
  return {
    runId: id,
    spans,
    steps,
    toolCalls,
    llmCalls,
    handoffs,
    gateRuns,
    gateFailures,
    retries,
    tokens: { total: tokenTotal, input: tokenInput, output: tokenOutput },
    firstGreenStep,
    firstGreenGate,
    errorSpans,
    errorRate: spans === 0 ? 0 : roundToTenth((errorSpans / spans) * 100),
    meanSpanLength: closedSpans === 0 ? 0 : roundToTenth(lengthSum / closedSpans),
  };
}

// ---------------------------------------------------------------------------------------------
// The dashboard

/** The dashboard of several runs: one `RunMetrics` per run, in the order the runs were given.
 *
 * Throws `DashboardError` when the list is empty (`dashboard/no-runs`), when a run id is not a
 * non-empty string (`dashboard/bad-run-id`), or when two runs share an id
 * (`dashboard/duplicate-run-id`). */
export function buildMetricsDashboard(runs: readonly DashboardRun[]): MetricsDashboard {
  if (runs.length === 0) {
    throw new DashboardError(DASHBOARD_ISSUE.noRuns, "a dashboard needs at least one run");
  }
  const seen = new Set<string>();
  const metrics: RunMetrics[] = [];
  for (const run of runs) {
    const id = checkedRunId(run.runId);
    if (seen.has(id)) {
      throw new DashboardError(
        DASHBOARD_ISSUE.duplicateRunId,
        `${id} is already the id of another run of the dashboard`,
      );
    }
    seen.add(id);
    metrics.push(computeRunMetrics(run.sink, id));
  }
  return { kind: DASHBOARD_KIND, version: DASHBOARD_VERSION, runs: metrics };
}

// ---------------------------------------------------------------------------------------------
// The comparison

/** The delta of two runs: the candidate's value minus the baseline's for every metric, and the
 *  verdict on the metrics that are better when they are lower.
 *
 * The scored metrics are gate failures, retries, the token total, the error rate, the mean span
 * length and the first green step (the last only when both runs have a green gate). Steps, tool
 * calls, model calls, handoffs and gate runs are work done, so they carry a delta and no
 * verdict. */
export function compareRunMetrics(baseline: RunMetrics, candidate: RunMetrics): MetricsDelta {
  const firstGreenStep =
    baseline.firstGreenStep === null || candidate.firstGreenStep === null
      ? null
      : candidate.firstGreenStep - baseline.firstGreenStep;
  const errorRate = roundToTenth(candidate.errorRate - baseline.errorRate);
  const meanSpanLength = roundToTenth(candidate.meanSpanLength - baseline.meanSpanLength);
  const gateFailures = candidate.gateFailures - baseline.gateFailures;
  const retries = candidate.retries - baseline.retries;
  const tokens = candidate.tokens.total - baseline.tokens.total;

  const scored: readonly (number | null)[] = [
    gateFailures,
    retries,
    tokens,
    errorRate,
    meanSpanLength,
    firstGreenStep,
  ];
  let improvements = 0;
  let regressions = 0;
  for (const delta of scored) {
    if (delta === null || delta === 0) continue;
    if (delta < 0) improvements += 1;
    else regressions += 1;
  }
  const verdict: MetricVerdict =
    improvements > regressions ? "better" : regressions > improvements ? "worse" : "same";

  return {
    baselineRunId: baseline.runId,
    candidateRunId: candidate.runId,
    steps: candidate.steps - baseline.steps,
    toolCalls: candidate.toolCalls - baseline.toolCalls,
    llmCalls: candidate.llmCalls - baseline.llmCalls,
    handoffs: candidate.handoffs - baseline.handoffs,
    gateRuns: candidate.gateRuns - baseline.gateRuns,
    gateFailures,
    retries,
    tokens,
    errorRate,
    meanSpanLength,
    firstGreenStep,
    improvements,
    regressions,
    verdict,
  };
}

// ---------------------------------------------------------------------------------------------
// The renderings

/** How a table column is aligned in the Markdown renderings. */
type ColumnAlign = "left" | "right";

/** One column of a Markdown table: its heading and its alignment. */
interface Column {
  readonly heading: string;
  readonly align: ColumnAlign;
}

/** A Markdown table: the header row, the separator row and the body rows, each cell padded so
 *  the text reads as a table and diffs by line. A row shorter than the header is padded with
 *  empty cells and a longer one is cut, so a table is always rectangular. */
function markdownTable(columns: readonly Column[], rows: readonly (readonly string[])[]): string[] {
  const width = columns.length;
  const cell = (row: readonly string[], index: number): string => row[index] ?? "";
  const lines: string[] = [];
  lines.push(`| ${columns.map((column) => column.heading).join(" | ")} |`);
  lines.push(`| ${columns.map((column) => (column.align === "right" ? "---:" : "---")).join(" | ")} |`);
  for (const row of rows) {
    const cells: string[] = [];
    for (let index = 0; index < width; index += 1) cells.push(cell(row, index));
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines;
}

/** A number as a signed delta: `+3`, `-2`, `0`. */
function signed(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${String(value)}` : String(value);
}

/** The first green step of a run as a table cell: `6 (tests-pass)`, or `none`. */
function firstGreenCell(metrics: RunMetrics): string {
  if (metrics.firstGreenStep === null) return "none";
  return `${String(metrics.firstGreenStep)} (${metrics.firstGreenGate ?? "gate"})`;
}

/** The dashboard as Markdown: a heading, a table with a row per run and the metrics as columns,
 *  and a second table of the token cost split into total, input and output. Deterministic: the
 *  same dashboard renders byte for byte. */
export function renderMetricsDashboard(dashboard: MetricsDashboard): string {
  const lines: string[] = [];
  lines.push(`# setu long-task metrics dashboard v${String(dashboard.version)}`);
  lines.push("");
  lines.push(`kind: ${dashboard.kind}`);
  lines.push(`runs: ${String(dashboard.runs.length)}`);
  lines.push("");
  lines.push("## Runs");
  lines.push("");
  lines.push(
    ...markdownTable(
      [
        { heading: "Run", align: "left" },
        { heading: "Spans", align: "right" },
        { heading: "Steps", align: "right" },
        { heading: "Tool calls", align: "right" },
        { heading: "LLM calls", align: "right" },
        { heading: "Handoffs", align: "right" },
        { heading: "Gate runs", align: "right" },
        { heading: "Gate failures", align: "right" },
        { heading: "Retries", align: "right" },
        { heading: "Tokens", align: "right" },
        { heading: "First green", align: "right" },
        { heading: "Error rate", align: "right" },
        { heading: "Mean span length", align: "right" },
      ],
      dashboard.runs.map((metrics) => [
        metrics.runId,
        String(metrics.spans),
        String(metrics.steps),
        String(metrics.toolCalls),
        String(metrics.llmCalls),
        String(metrics.handoffs),
        String(metrics.gateRuns),
        String(metrics.gateFailures),
        String(metrics.retries),
        String(metrics.tokens.total),
        firstGreenCell(metrics),
        `${metrics.errorRate.toFixed(1)}%`,
        metrics.meanSpanLength.toFixed(1),
      ]),
    ),
  );
  lines.push("");
  lines.push("## Tokens by run");
  lines.push("");
  lines.push(
    ...markdownTable(
      [
        { heading: "Run", align: "left" },
        { heading: "Total", align: "right" },
        { heading: "Input", align: "right" },
        { heading: "Output", align: "right" },
      ],
      dashboard.runs.map((metrics) => [
        metrics.runId,
        String(metrics.tokens.total),
        String(metrics.tokens.input),
        String(metrics.tokens.output),
      ]),
    ),
  );
  return `${lines.join("\n")}\n`;
}

/** The dashboard as JSON: two-space indent, one trailing newline. `JSON.parse` of the text is
 *  deep-equal to the dashboard. */
export function renderMetricsDashboardJson(dashboard: MetricsDashboard): string {
  return `${JSON.stringify(dashboard, null, 2)}\n`;
}

/** A comparison as Markdown: the two run ids, the verdict, and a table of metric, baseline,
 *  candidate and delta. The delta is `compareRunMetrics(baseline, candidate)`, so the table and
 *  the delta value always agree; the delta of the first green step is `n/a` when either run has
 *  no green gate. Deterministic: the same two runs render byte for byte. */
export function renderMetricsComparison(baseline: RunMetrics, candidate: RunMetrics): string {
  const delta = compareRunMetrics(baseline, candidate);
  const lines: string[] = [];
  lines.push("# setu long-task metrics comparison");
  lines.push("");
  lines.push(`baseline: ${delta.baselineRunId}`);
  lines.push(`candidate: ${delta.candidateRunId}`);
  lines.push(
    `verdict: ${delta.verdict} (${String(delta.improvements)} improvements, ${String(delta.regressions)} regressions)`,
  );
  lines.push("");
  lines.push(
    ...markdownTable(
      [
        { heading: "Metric", align: "left" },
        { heading: "Baseline", align: "right" },
        { heading: "Candidate", align: "right" },
        { heading: "Delta", align: "right" },
      ],
      [
        ["Steps", String(baseline.steps), String(candidate.steps), signed(delta.steps)],
        [
          "Tool calls",
          String(baseline.toolCalls),
          String(candidate.toolCalls),
          signed(delta.toolCalls),
        ],
        ["LLM calls", String(baseline.llmCalls), String(candidate.llmCalls), signed(delta.llmCalls)],
        ["Handoffs", String(baseline.handoffs), String(candidate.handoffs), signed(delta.handoffs)],
        ["Gate runs", String(baseline.gateRuns), String(candidate.gateRuns), signed(delta.gateRuns)],
        [
          "Gate failures",
          String(baseline.gateFailures),
          String(candidate.gateFailures),
          signed(delta.gateFailures),
        ],
        ["Retries", String(baseline.retries), String(candidate.retries), signed(delta.retries)],
        [
          "Tokens",
          String(baseline.tokens.total),
          String(candidate.tokens.total),
          signed(delta.tokens),
        ],
        [
          "Error rate",
          `${baseline.errorRate.toFixed(1)}%`,
          `${candidate.errorRate.toFixed(1)}%`,
          `${signed(delta.errorRate)}%`,
        ],
        [
          "Mean span length",
          baseline.meanSpanLength.toFixed(1),
          candidate.meanSpanLength.toFixed(1),
          signed(delta.meanSpanLength),
        ],
        [
          "First green step",
          baseline.firstGreenStep === null ? "none" : String(baseline.firstGreenStep),
          candidate.firstGreenStep === null ? "none" : String(candidate.firstGreenStep),
          delta.firstGreenStep === null ? "n/a" : signed(delta.firstGreenStep),
        ],
      ],
    ),
  );
  return `${lines.join("\n")}\n`;
}
