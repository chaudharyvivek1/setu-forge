/** WP-149 acceptance test — the long-task metrics dashboard from traces
 *  (`process/dashboard/long-task-metrics.ts`).
 *
 * Plan: WP-149 (`07-engineering/workpackages/WP-149.md` — "Long-task metrics dashboard from
 * traces"), AGT-0111 / `05-agents/long-task-metrics-agent.md` ("Builds the long-task dashboard
 * from traces"; tools `read_trace`, `run_bench`, `write_report`), LANG-122 /
 * `01-language/reference/telemetry.md` ("every model call, tool call and handoff inside it is
 * recorded with its cost"; "The trace id is the join key for replay and for the token report"),
 * ADR-029 ("Every model call and tool call is recorded in a span"), OVR-019 / `measurement-plan.md`
 * (the four numbers a long task is scored on).
 * Work package: WP-149.
 *
 * The fixtures live in tests/fixtures/dashboard-traces/ and are the real `renderTrace` output
 * (schemaVersion 1) of the two scripts below, so the fixture and the script cannot drift:
 *
 *   - `wp-149.baseline.json`   — a run with a failed gate, a retry and two green gates;
 *   - `wp-149.candidate.json`  — the same task run again: no failure, no retry, fewer tokens.
 *
 * Sections of the test:
 *   1. "dashboard: long-task metrics from traces" — the acceptance test: the dashboard computes
 *      the counts from the fixture trace, the render is deterministic, and the comparison shows
 *      the delta;
 *   2. the attribute vocabulary: what makes a gate run, a gate failure and a retry, and where the
 *      tokens are read from;
 *   3. an empty trace, an open span and a span of zero length;
 *   4. what the dashboard refuses: no run, a bad run id, a duplicate run id;
 *   5. the comparison: the deltas, the verdict, and the first green step that is missing;
 *   6. the renderings: the Markdown tables, the JSON form and the determinism of both;
 *   7. purity: a frozen sink, a frozen metrics object and the same answer twice.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DASHBOARD_ISSUE,
  DASHBOARD_KIND,
  DASHBOARD_VERSION,
  DashboardError,
  METRIC_ATTRIBUTE,
  buildMetricsDashboard,
  compareRunMetrics,
  computeRunMetrics,
  renderMetricsComparison,
  renderMetricsDashboard,
  renderMetricsDashboardJson,
  type DashboardRun,
  type MetricsDashboard,
  type MetricsDelta,
  type RunMetrics,
} from "../../process/dashboard/long-task-metrics.js";
import {
  TRACE_SCHEMA_VERSION,
  closeSpan,
  createTraceSink,
  openSpan,
  parseTrace,
  renderTrace,
  type SpanCloseSpec,
  type SpanSpec,
  type TraceSink,
} from "../../src/runtime/trace.js";

/** The compiled test runs from dist/tests/dashboard, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "dashboard-traces");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The two helpers the trace scripts below read as: open a span (recording it in the sink) and
 *  close one. */
function script(sink: TraceSink): {
  open: (spec: SpanSpec) => string;
  close: (id: string, spec: SpanCloseSpec) => void;
  sink: () => TraceSink;
} {
  let current = sink;
  return {
    open(spec: SpanSpec): string {
      const result = openSpan(current, spec);
      current = result.sink;
      return result.span.id;
    },
    close(id: string, spec: SpanCloseSpec): void {
      current = closeSpan(current, id, spec).sink;
    },
    sink: () => current,
  };
}

/** The baseline run: 12 spans over steps 0..10 — a failed `tests-pass` gate, a retried gate, a
 *  retried model call, two green gates, one handoff and 1370 tokens. */
function baselineTrace(): TraceSink {
  const s = script(createTraceSink());
  const root = s.open({
    name: "long-task",
    kind: "agent-step",
    startStep: 0,
    attributes: { agent: "long-task" },
  });
  const read = s.open({ name: "read", kind: "agent-step", startStep: 0, parentId: root });
  const plan = s.open({
    name: "plan",
    kind: "llm-call",
    startStep: 1,
    parentId: root,
    attributes: { tokens: 400, inputTokens: 300, outputTokens: 100 },
  });
  const readFile = s.open({
    name: "read-file",
    kind: "tool-call",
    startStep: 2,
    parentId: root,
    attributes: { tool: "read-file" },
  });
  const edit = s.open({ name: "edit", kind: "agent-step", startStep: 3, parentId: root });
  const patch = s.open({
    name: "patch",
    kind: "llm-call",
    startStep: 3,
    parentId: edit,
    attributes: { tokens: 600, inputTokens: 450, outputTokens: 150 },
  });
  const applyEdit = s.open({
    name: "apply-edit",
    kind: "tool-call",
    startStep: 4,
    parentId: edit,
    attributes: { tool: "apply-edit" },
  });
  const failedGate = s.open({
    name: "tests-pass",
    kind: "agent-step",
    startStep: 5,
    parentId: edit,
    attributes: { gate: "tests-pass", passed: false },
  });
  const greenGate = s.open({
    name: "tests-pass",
    kind: "agent-step",
    startStep: 6,
    parentId: root,
    attributes: { gate: "tests-pass", attempt: 2, passed: true },
  });
  const repair = s.open({
    name: "repair",
    kind: "llm-call",
    startStep: 6,
    parentId: root,
    attributes: { tokens: 250, retry: true },
  });
  const review = s.open({
    name: "review",
    kind: "handoff",
    startStep: 8,
    parentId: root,
    attributes: { to: "reviewer", tokens: 120 },
  });
  const acceptance = s.open({
    name: "acceptance",
    kind: "agent-step",
    startStep: 9,
    parentId: root,
    attributes: { gate: "acceptance", passed: true },
  });

  s.close(read, { endStep: 1 });
  s.close(plan, { endStep: 2 });
  s.close(readFile, { endStep: 3 });
  s.close(patch, { endStep: 4 });
  s.close(applyEdit, { endStep: 5 });
  s.close(failedGate, { endStep: 6, status: "error" });
  s.close(edit, { endStep: 6 });
  s.close(greenGate, { endStep: 7 });
  s.close(repair, { endStep: 7 });
  s.close(review, { endStep: 9 });
  s.close(acceptance, { endStep: 10 });
  s.close(root, { endStep: 10 });
  return s.sink();
}

/** The candidate run: the same task done in 10 spans over steps 0..8 — no gate failure, no
 *  retry, 920 tokens and the first green gate one step earlier. */
function candidateTrace(): TraceSink {
  const s = script(createTraceSink());
  const root = s.open({
    name: "long-task",
    kind: "agent-step",
    startStep: 0,
    attributes: { agent: "long-task" },
  });
  const read = s.open({ name: "read", kind: "agent-step", startStep: 0, parentId: root });
  const plan = s.open({
    name: "plan",
    kind: "llm-call",
    startStep: 1,
    parentId: root,
    attributes: { tokens: 320, inputTokens: 240, outputTokens: 80 },
  });
  const readFile = s.open({
    name: "read-file",
    kind: "tool-call",
    startStep: 2,
    parentId: root,
    attributes: { tool: "read-file" },
  });
  const edit = s.open({ name: "edit", kind: "agent-step", startStep: 3, parentId: root });
  const patch = s.open({
    name: "patch",
    kind: "llm-call",
    startStep: 3,
    parentId: edit,
    attributes: { tokens: 500, inputTokens: 380, outputTokens: 120 },
  });
  const applyEdit = s.open({
    name: "apply-edit",
    kind: "tool-call",
    startStep: 4,
    parentId: edit,
    attributes: { tool: "apply-edit" },
  });
  const greenGate = s.open({
    name: "tests-pass",
    kind: "agent-step",
    startStep: 5,
    parentId: root,
    attributes: { gate: "tests-pass", passed: true },
  });
  const review = s.open({
    name: "review",
    kind: "handoff",
    startStep: 6,
    parentId: root,
    attributes: { to: "reviewer", tokens: 100 },
  });
  const acceptance = s.open({
    name: "acceptance",
    kind: "agent-step",
    startStep: 7,
    parentId: root,
    attributes: { gate: "acceptance", passed: true },
  });

  s.close(read, { endStep: 1 });
  s.close(plan, { endStep: 2 });
  s.close(readFile, { endStep: 3 });
  s.close(patch, { endStep: 4 });
  s.close(applyEdit, { endStep: 5 });
  s.close(edit, { endStep: 5 });
  s.close(greenGate, { endStep: 6 });
  s.close(review, { endStep: 7 });
  s.close(acceptance, { endStep: 8 });
  s.close(root, { endStep: 8 });
  return s.sink();
}

/** The baseline and candidate metrics, computed once from the fixtures. */
const BASELINE_TEXT = fixture("wp-149.baseline.json");
const CANDIDATE_TEXT = fixture("wp-149.candidate.json");
const BASELINE: RunMetrics = computeRunMetrics(parseTrace(BASELINE_TEXT), "wp-149-baseline");
const CANDIDATE: RunMetrics = computeRunMetrics(parseTrace(CANDIDATE_TEXT), "wp-149-candidate");

/** A one-span sink holding the span given, closed with the close spec given. */
function oneSpan(spec: SpanSpec, close: SpanCloseSpec): TraceSink {
  const s = script(createTraceSink());
  const id = s.open(spec);
  s.close(id, close);
  return s.sink();
}

// ---------------------------------------------------------------------------------------------

test("dashboard: long-task metrics from traces", () => {
  // The fixtures are real trace text: schemaVersion 1, and the renderTrace of the scripts above.
  const baselineWire = JSON.parse(BASELINE_TEXT) as { schemaVersion: number; spans: unknown[] };
  const candidateWire = JSON.parse(CANDIDATE_TEXT) as { schemaVersion: number; spans: unknown[] };
  assert.equal(baselineWire.schemaVersion, TRACE_SCHEMA_VERSION);
  assert.equal(candidateWire.schemaVersion, TRACE_SCHEMA_VERSION);
  assert.equal(baselineWire.spans.length, 12);
  assert.equal(candidateWire.spans.length, 10);
  assert.equal(renderTrace(baselineTrace()), BASELINE_TEXT);
  assert.equal(renderTrace(candidateTrace()), CANDIDATE_TEXT);
  assert.equal(renderTrace(parseTrace(BASELINE_TEXT)), BASELINE_TEXT);
  assert.equal(renderTrace(parseTrace(CANDIDATE_TEXT)), CANDIDATE_TEXT);

  // The counts the dashboard computes from the baseline trace.
  assert.deepEqual(BASELINE, {
    runId: "wp-149-baseline",
    spans: 12,
    steps: 6,
    toolCalls: 2,
    llmCalls: 3,
    handoffs: 1,
    gateRuns: 3,
    gateFailures: 1,
    retries: 2,
    tokens: { total: 1370, input: 750, output: 250 },
    firstGreenStep: 6,
    firstGreenGate: "tests-pass",
    errorSpans: 1,
    errorRate: 8.3,
    meanSpanLength: 1.9,
  });
  assert.deepEqual(CANDIDATE, {
    runId: "wp-149-candidate",
    spans: 10,
    steps: 5,
    toolCalls: 2,
    llmCalls: 2,
    handoffs: 1,
    gateRuns: 2,
    gateFailures: 0,
    retries: 0,
    tokens: { total: 920, input: 620, output: 200 },
    firstGreenStep: 5,
    firstGreenGate: "tests-pass",
    errorSpans: 0,
    errorRate: 0,
    meanSpanLength: 1.8,
  });

  // The dashboard of the two runs.
  const runs: readonly DashboardRun[] = [
    { runId: "wp-149-baseline", sink: parseTrace(BASELINE_TEXT) },
    { runId: "wp-149-candidate", sink: parseTrace(CANDIDATE_TEXT) },
  ];
  const dashboard: MetricsDashboard = buildMetricsDashboard(runs);
  assert.equal(dashboard.kind, DASHBOARD_KIND);
  assert.equal(dashboard.version, DASHBOARD_VERSION);
  assert.deepEqual(dashboard.runs, [BASELINE, CANDIDATE]);

  // The render is deterministic: the same dashboard renders the same bytes, and so does a
  // dashboard built again from the same traces.
  const markdown = renderMetricsDashboard(dashboard);
  assert.equal(renderMetricsDashboard(buildMetricsDashboard(runs)), markdown);
  assert.equal(renderMetricsDashboard(dashboard), markdown);
  const json = renderMetricsDashboardJson(dashboard);
  assert.equal(renderMetricsDashboardJson(dashboard), json);
  assert.deepEqual(JSON.parse(json), dashboard);
  assert.ok(markdown.includes("| Run | Spans | Steps | Tool calls | LLM calls |"));
  assert.ok(
    markdown.includes(
      "| wp-149-baseline | 12 | 6 | 2 | 3 | 1 | 3 | 1 | 2 | 1370 | 6 (tests-pass) | 8.3% | 1.9 |",
    ),
  );
  assert.ok(
    markdown.includes(
      "| wp-149-candidate | 10 | 5 | 2 | 2 | 1 | 2 | 0 | 0 | 920 | 5 (tests-pass) | 0.0% | 1.8 |",
    ),
  );
  assert.ok(markdown.includes("| wp-149-baseline | 1370 | 750 | 250 |"));
  assert.ok(markdown.includes("| wp-149-candidate | 920 | 620 | 200 |"));

  // The comparison shows the delta: the candidate run is better on every scored metric.
  const delta: MetricsDelta = compareRunMetrics(BASELINE, CANDIDATE);
  assert.deepEqual(delta, {
    baselineRunId: "wp-149-baseline",
    candidateRunId: "wp-149-candidate",
    steps: -1,
    toolCalls: 0,
    llmCalls: -1,
    handoffs: 0,
    gateRuns: -1,
    gateFailures: -1,
    retries: -2,
    tokens: -450,
    errorRate: -8.3,
    meanSpanLength: -0.1,
    firstGreenStep: -1,
    improvements: 6,
    regressions: 0,
    verdict: "better",
  });
  const comparison = renderMetricsComparison(BASELINE, CANDIDATE);
  assert.equal(renderMetricsComparison(BASELINE, CANDIDATE), comparison);
  assert.ok(comparison.includes("baseline: wp-149-baseline"));
  assert.ok(comparison.includes("candidate: wp-149-candidate"));
  assert.ok(comparison.includes("verdict: better (6 improvements, 0 regressions)"));
  assert.ok(comparison.includes("| Gate failures | 1 | 0 | -1 |"));
  assert.ok(comparison.includes("| Retries | 2 | 0 | -2 |"));
  assert.ok(comparison.includes("| Tokens | 1370 | 920 | -450 |"));
  assert.ok(comparison.includes("| Error rate | 8.3% | 0.0% | -8.3% |"));
  assert.ok(comparison.includes("| Mean span length | 1.9 | 1.8 | -0.1 |"));
  assert.ok(comparison.includes("| First green step | 6 | 5 | -1 |"));

  // The delta the other way round is the same numbers negated, and the verdict is the opposite.
  const reversed = compareRunMetrics(CANDIDATE, BASELINE);
  assert.equal(reversed.tokens, 450);
  assert.equal(reversed.gateFailures, 1);
  assert.equal(reversed.firstGreenStep, 1);
  assert.equal(reversed.improvements, 0);
  assert.equal(reversed.regressions, 6);
  assert.equal(reversed.verdict, "worse");
});

// ---------------------------------------------------------------------------------------------

test("dashboard: the attribute vocabulary of a trace", () => {
  // A gate run is the `gate` attribute, whatever the span's kind or name.
  const namedOnly = oneSpan(
    { name: "tests-pass", kind: "agent-step", startStep: 0 },
    { endStep: 1 },
  );
  const namedOnlyMetrics = computeRunMetrics(namedOnly, "named-only");
  assert.equal(namedOnlyMetrics.gateRuns, 0);
  assert.equal(namedOnlyMetrics.gateFailures, 0);
  assert.equal(namedOnlyMetrics.firstGreenStep, null);
  assert.equal(namedOnlyMetrics.firstGreenGate, null);

  const toolGate = oneSpan(
    { name: "lint", kind: "tool-call", startStep: 2, attributes: { gate: "lint" } },
    { endStep: 3 },
  );
  const toolGateMetrics = computeRunMetrics(toolGate, "tool-gate");
  assert.equal(toolGateMetrics.gateRuns, 1);
  assert.equal(toolGateMetrics.gateFailures, 0);
  assert.equal(toolGateMetrics.toolCalls, 1);
  assert.equal(toolGateMetrics.firstGreenStep, 2);
  assert.equal(toolGateMetrics.firstGreenGate, "lint");

  // An empty `gate` attribute names no gate.
  const emptyGate = oneSpan(
    { name: "lint", kind: "agent-step", startStep: 0, attributes: { gate: "" } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(emptyGate, "empty-gate").gateRuns, 0);

  // A gate fails when `passed` is false, or when the span closed in error — even with `passed`.
  const passedFalse = oneSpan(
    { name: "lint", kind: "agent-step", startStep: 0, attributes: { gate: "lint", passed: false } },
    { endStep: 1 },
  );
  const passedFalseMetrics = computeRunMetrics(passedFalse, "passed-false");
  assert.equal(passedFalseMetrics.gateRuns, 1);
  assert.equal(passedFalseMetrics.gateFailures, 1);
  assert.equal(passedFalseMetrics.firstGreenStep, null);
  assert.equal(passedFalseMetrics.errorSpans, 0);
  assert.equal(passedFalseMetrics.errorRate, 0);

  const errorWithPassed = oneSpan(
    { name: "lint", kind: "agent-step", startStep: 0, attributes: { gate: "lint", passed: true } },
    { endStep: 1, status: "error" },
  );
  const errorWithPassedMetrics = computeRunMetrics(errorWithPassed, "error-passed");
  assert.equal(errorWithPassedMetrics.gateFailures, 1);
  assert.equal(errorWithPassedMetrics.firstGreenStep, null);
  assert.equal(errorWithPassedMetrics.errorSpans, 1);
  assert.equal(errorWithPassedMetrics.errorRate, 100);

  // A gate that is still open has not passed.
  const s = script(createTraceSink());
  s.open({ name: "lint", kind: "agent-step", startStep: 0, attributes: { gate: "lint" } });
  const openGateMetrics = computeRunMetrics(s.sink(), "open-gate");
  assert.equal(openGateMetrics.gateRuns, 1);
  assert.equal(openGateMetrics.gateFailures, 1);
  assert.equal(openGateMetrics.firstGreenStep, null);

  // The first green step is the earliest passing gate by step, not the first in span order.
  const unordered = script(createTraceSink());
  const late = unordered.open({
    name: "acceptance",
    kind: "agent-step",
    startStep: 9,
    attributes: { gate: "acceptance", passed: true },
  });
  const early = unordered.open({
    name: "tests-pass",
    kind: "agent-step",
    startStep: 4,
    attributes: { gate: "tests-pass", passed: true },
  });
  unordered.close(late, { endStep: 10 });
  unordered.close(early, { endStep: 5 });
  const unorderedMetrics = computeRunMetrics(unordered.sink(), "unordered");
  assert.equal(unorderedMetrics.gateRuns, 2);
  assert.equal(unorderedMetrics.firstGreenStep, 4);
  assert.equal(unorderedMetrics.firstGreenGate, "tests-pass");

  // A retry is `retry: true` or an attempt above 1, counted once per span.
  const retryTrue = oneSpan(
    { name: "patch", kind: "llm-call", startStep: 0, attributes: { retry: true } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(retryTrue, "retry-true").retries, 1);

  const attemptTwo = oneSpan(
    { name: "patch", kind: "llm-call", startStep: 0, attributes: { attempt: 2 } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(attemptTwo, "attempt-two").retries, 1);

  const attemptOne = oneSpan(
    { name: "patch", kind: "llm-call", startStep: 0, attributes: { attempt: 1 } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(attemptOne, "attempt-one").retries, 0);

  const retryAndAttempt = oneSpan(
    { name: "patch", kind: "llm-call", startStep: 0, attributes: { retry: true, attempt: 3 } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(retryAndAttempt, "retry-and-attempt").retries, 1);

  const retryFalse = oneSpan(
    { name: "patch", kind: "llm-call", startStep: 0, attributes: { retry: false } },
    { endStep: 1 },
  );
  assert.equal(computeRunMetrics(retryFalse, "retry-false").retries, 0);

  // The tokens: `tokens` when the span has one, otherwise `inputTokens` plus `outputTokens`.
  const tokensOnly = oneSpan(
    { name: "plan", kind: "llm-call", startStep: 0, attributes: { tokens: 100 } },
    { endStep: 1 },
  );
  assert.deepEqual(computeRunMetrics(tokensOnly, "tokens-only").tokens, {
    total: 100,
    input: 0,
    output: 0,
  });

  const partsOnly = oneSpan(
    {
      name: "plan",
      kind: "llm-call",
      startStep: 0,
      attributes: { inputTokens: 30, outputTokens: 20 },
    },
    { endStep: 1 },
  );
  assert.deepEqual(computeRunMetrics(partsOnly, "parts-only").tokens, {
    total: 50,
    input: 30,
    output: 20,
  });

  // A span with both counts by its `tokens`, and its parts by their own attributes.
  const both = oneSpan(
    {
      name: "plan",
      kind: "llm-call",
      startStep: 0,
      attributes: { tokens: 100, inputTokens: 30, outputTokens: 20 },
    },
    { endStep: 1 },
  );
  assert.deepEqual(computeRunMetrics(both, "both").tokens, { total: 100, input: 30, output: 20 });

  // An attribute that is not a number is ignored, and a span of any kind carries tokens.
  const nonNumeric = oneSpan(
    {
      name: "plan",
      kind: "tool-call",
      startStep: 0,
      attributes: { tokens: "100", inputTokens: 7 },
    },
    { endStep: 1 },
  );
  assert.deepEqual(computeRunMetrics(nonNumeric, "non-numeric").tokens, {
    total: 7,
    input: 7,
    output: 0,
  });

  // The names the module reads are the ones the plan's span attributes carry.
  assert.equal(METRIC_ATTRIBUTE.tokens, "tokens");
  assert.equal(METRIC_ATTRIBUTE.inputTokens, "inputTokens");
  assert.equal(METRIC_ATTRIBUTE.outputTokens, "outputTokens");
  assert.equal(METRIC_ATTRIBUTE.gate, "gate");
  assert.equal(METRIC_ATTRIBUTE.passed, "passed");
  assert.equal(METRIC_ATTRIBUTE.retry, "retry");
  assert.equal(METRIC_ATTRIBUTE.attempt, "attempt");
});

test("dashboard: an empty trace, an open span and a span of zero length", () => {
  // An empty trace is all zeros, and no green step.
  assert.deepEqual(computeRunMetrics(createTraceSink(), "empty"), {
    runId: "empty",
    spans: 0,
    steps: 0,
    toolCalls: 0,
    llmCalls: 0,
    handoffs: 0,
    gateRuns: 0,
    gateFailures: 0,
    retries: 0,
    tokens: { total: 0, input: 0, output: 0 },
    firstGreenStep: null,
    firstGreenGate: null,
    errorSpans: 0,
    errorRate: 0,
    meanSpanLength: 0,
  });

  // An open span is in the counts and in the error rate's denominator, but has no length yet.
  const s = script(createTraceSink());
  const root = s.open({ name: "long-task", kind: "agent-step", startStep: 0 });
  const child = s.open({ name: "read", kind: "tool-call", startStep: 0, parentId: root });
  s.close(child, { endStep: 0 });
  const openMetrics = computeRunMetrics(s.sink(), "open");
  assert.equal(openMetrics.spans, 2);
  assert.equal(openMetrics.steps, 1);
  assert.equal(openMetrics.toolCalls, 1);
  assert.equal(openMetrics.errorSpans, 0);
  assert.equal(openMetrics.errorRate, 0);
  assert.equal(openMetrics.meanSpanLength, 0);
});

test("dashboard: what the dashboard refuses", () => {
  const sink = createTraceSink();
  assert.throws(
    () => buildMetricsDashboard([]),
    (error: unknown) => {
      assert.ok(error instanceof DashboardError);
      assert.equal(error.code, DASHBOARD_ISSUE.noRuns);
      assert.equal(error.name, "DashboardError");
      return true;
    },
  );
  for (const runId of ["", "   ", undefined as unknown as string, 7 as unknown as string]) {
    assert.throws(
      () => computeRunMetrics(sink, runId),
      (error: unknown) => {
        assert.ok(error instanceof DashboardError);
        assert.equal(error.code, DASHBOARD_ISSUE.badRunId);
        return true;
      },
    );
  }
  assert.throws(
    () =>
      buildMetricsDashboard([
        { runId: "run", sink },
        { runId: "run", sink },
      ]),
    (error: unknown) => {
      assert.ok(error instanceof DashboardError);
      assert.equal(error.code, DASHBOARD_ISSUE.duplicateRunId);
      assert.match(error.message, /already the id of another run/);
      return true;
    },
  );
  // The run ids are trimmed of nothing: a run id with a space is a run id.
  const named = buildMetricsDashboard([{ runId: " run ", sink }]);
  assert.equal(named.runs[0]?.runId, " run ");
});

test("dashboard: the comparison and its verdict", () => {
  // A run against itself changes nothing and is `same`.
  const self = compareRunMetrics(BASELINE, BASELINE);
  assert.equal(self.steps, 0);
  assert.equal(self.tokens, 0);
  assert.equal(self.firstGreenStep, 0);
  assert.equal(self.improvements, 0);
  assert.equal(self.regressions, 0);
  assert.equal(self.verdict, "same");
  assert.ok(renderMetricsComparison(BASELINE, BASELINE).includes("verdict: same (0 improvements, 0 regressions)"));

  // A run that is better on one scored metric and worse on another is `same`: the candidate
  // saves 200 tokens but loses its gate.
  const gateGreen = computeRunMetrics(
    oneSpan(
      {
        name: "gate",
        kind: "agent-step",
        startStep: 0,
        attributes: { gate: "lint", passed: true, tokens: 400 },
      },
      { endStep: 1 },
    ),
    "gate-green",
  );
  const gateRed = computeRunMetrics(
    oneSpan(
      {
        name: "gate",
        kind: "agent-step",
        startStep: 0,
        attributes: { gate: "lint", passed: false, tokens: 200 },
      },
      { endStep: 1 },
    ),
    "gate-red",
  );
  const mixed = compareRunMetrics(gateGreen, gateRed);
  assert.equal(mixed.gateFailures, 1);
  assert.equal(mixed.tokens, -200);
  assert.equal(mixed.errorRate, 0);
  assert.equal(mixed.meanSpanLength, 0);
  assert.equal(mixed.firstGreenStep, null);
  assert.equal(mixed.improvements, 1);
  assert.equal(mixed.regressions, 1);
  assert.equal(mixed.verdict, "same");
  assert.ok(renderMetricsComparison(gateGreen, gateRed).includes("verdict: same (1 improvements, 1 regressions)"));

  // A run with no green gate has no first green step, so that metric is not scored and its delta
  // is null.
  const noGreen = oneSpan(
    { name: "gate", kind: "agent-step", startStep: 0, attributes: { gate: "lint", passed: false } },
    { endStep: 1 },
  );
  const noGreenMetrics = computeRunMetrics(noGreen, "no-green");
  const noGreenDelta = compareRunMetrics(BASELINE, noGreenMetrics);
  assert.equal(noGreenDelta.firstGreenStep, null);
  assert.equal(noGreenDelta.gateFailures, 0);
  assert.equal(noGreenDelta.retries, -2);
  assert.equal(noGreenDelta.tokens, -1370);
  assert.equal(noGreenDelta.errorRate, -8.3);
  assert.equal(noGreenDelta.verdict, "better");
  assert.ok(renderMetricsComparison(BASELINE, noGreenMetrics).includes("| First green step | 6 | none | n/a |"));

  // The candidate of the fixture is earlier on every scored metric: six improvements, no
  // regression.
  const delta = compareRunMetrics(BASELINE, CANDIDATE);
  assert.equal(delta.improvements + delta.regressions, 6);
});

test("dashboard: the renderings are tables and deterministic", () => {
  const dashboard = buildMetricsDashboard([
    { runId: "wp-149-baseline", sink: parseTrace(BASELINE_TEXT) },
    { runId: "wp-149-candidate", sink: parseTrace(CANDIDATE_TEXT) },
  ]);
  const markdown = renderMetricsDashboard(dashboard);
  const lines = markdown.split("\n");
  assert.equal(lines.at(-1), "");
  assert.equal(lines[0], `# setu long-task metrics dashboard v${String(DASHBOARD_VERSION)}`);
  assert.ok(markdown.includes(`kind: ${DASHBOARD_KIND}`));
  assert.ok(markdown.includes("runs: 2"));

  // Every table row has the same number of cells as its header, and the separators are right
  // aligned where the numbers are.
  const tableLines = lines.filter((line) => line.startsWith("| "));
  assert.equal(tableLines.length, 8);
  for (const line of tableLines.slice(0, 4)) {
    assert.equal(line.split("|").length, 15);
  }
  for (const line of tableLines.slice(4)) {
    assert.equal(line.split("|").length, 6);
  }
  assert.equal(tableLines[0], "| Run | Spans | Steps | Tool calls | LLM calls | Handoffs | Gate runs | Gate failures | Retries | Tokens | First green | Error rate | Mean span length |");
  assert.equal(tableLines[1], "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  assert.equal(tableLines[2], "| wp-149-baseline | 12 | 6 | 2 | 3 | 1 | 3 | 1 | 2 | 1370 | 6 (tests-pass) | 8.3% | 1.9 |");
  assert.equal(tableLines[3], "| wp-149-candidate | 10 | 5 | 2 | 2 | 1 | 2 | 0 | 0 | 920 | 5 (tests-pass) | 0.0% | 1.8 |");
  assert.equal(tableLines[4], "| Run | Total | Input | Output |");
  assert.equal(tableLines[5], "| --- | ---: | ---: | ---: |");
  assert.equal(tableLines[6], "| wp-149-baseline | 1370 | 750 | 250 |");
  assert.equal(tableLines[7], "| wp-149-candidate | 920 | 620 | 200 |");

  // A run with no green gate renders `none` in that column, and one run is a table of one row.
  const single = renderMetricsDashboard(
    buildMetricsDashboard([{ runId: "empty", sink: createTraceSink() }]),
  );
  assert.ok(single.includes("runs: 1"));
  assert.ok(single.includes("| empty | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | none | 0.0% | 0.0 |"));
  assert.equal(renderMetricsDashboard(buildMetricsDashboard([{ runId: "empty", sink: createTraceSink() }])), single);

  // The JSON form is two-space indented, ends in one newline and parses back to the dashboard.
  const json = renderMetricsDashboardJson(dashboard);
  assert.ok(json.endsWith("}\n"));
  assert.equal(json.endsWith("}\n\n"), false);
  assert.ok(json.includes('  "kind": "setu-long-task-metrics-dashboard"'));
  assert.deepEqual(JSON.parse(json), dashboard);
  assert.equal(renderMetricsDashboardJson(dashboard), json);

  // The comparison renders the delta of every metric, signed.
  const comparison = renderMetricsComparison(BASELINE, CANDIDATE);
  const comparisonLines = comparison.split("\n").filter((line) => line.startsWith("| "));
  assert.equal(comparisonLines.length, 13);
  assert.equal(comparisonLines[0], "| Metric | Baseline | Candidate | Delta |");
  assert.equal(comparisonLines[1], "| --- | ---: | ---: | ---: |");
  assert.equal(comparisonLines[2], "| Steps | 6 | 5 | -1 |");
  assert.equal(comparisonLines[3], "| Tool calls | 2 | 2 | 0 |");
  assert.equal(comparisonLines[12], "| First green step | 6 | 5 | -1 |");
  assert.equal(renderMetricsComparison(BASELINE, CANDIDATE), comparison);
  // The reverse comparison has the opposite signs and no unsigned delta.
  const reversed = renderMetricsComparison(CANDIDATE, BASELINE);
  assert.ok(reversed.includes("| Tokens | 920 | 1370 | +450 |"));
  assert.ok(reversed.includes("verdict: worse (0 improvements, 6 regressions)"));
});

test("dashboard: the metrics are pure", () => {
  // A frozen sink is read without a throw, and the same sink gives the same metrics twice.
  const frozen: TraceSink = Object.freeze({
    spans: Object.freeze(baselineTrace().spans.map((span) => Object.freeze(span))),
  });
  const first = computeRunMetrics(frozen, "wp-149-baseline");
  assert.deepEqual(first, BASELINE);
  assert.deepEqual(computeRunMetrics(frozen, "wp-149-baseline"), first);

  // A frozen metrics object compares and renders without a throw.
  const frozenBaseline: RunMetrics = Object.freeze(BASELINE);
  const frozenCandidate: RunMetrics = Object.freeze(CANDIDATE);
  assert.equal(compareRunMetrics(frozenBaseline, frozenCandidate).verdict, "better");
  assert.equal(
    renderMetricsComparison(frozenBaseline, frozenCandidate),
    renderMetricsComparison(BASELINE, CANDIDATE),
  );

  // The sink given in is not modified.
  const sink = baselineTrace();
  const before = renderTrace(sink);
  computeRunMetrics(sink, "wp-149-baseline");
  buildMetricsDashboard([{ runId: "wp-149-baseline", sink }]);
  assert.equal(renderTrace(sink), before);
});
