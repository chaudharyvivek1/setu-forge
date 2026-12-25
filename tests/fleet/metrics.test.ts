/** WP-139 acceptance test — `fleet: agent metrics page from traces`.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-139.md` — "Fleet: agent metrics page
 * generated from traces", with the acceptance rule that the change has a test that fails before
 * it and passes after it.
 *
 * What this test holds, and what it does not:
 *
 *   1. **the acceptance test** (`fleet: agent metrics page from traces`) — `docs/fleet/metrics.md`
 *      exists, it names every agent the trace names, it is marked generated and (because its
 *      input is a fixture) marked sample data, and it is byte-for-byte what
 *      `tools/gen-fleet-metrics.mjs` writes: the generator's `--check` form exits 0 and a fresh
 *      write to a scratch path equals the committed page;
 *   2. **the numbers are the trace's** — the test counts the fixture trace itself, per agent, and
 *      compares each cell of the page's per-agent table with its own count. The generator's
 *      arithmetic is checked, not trusted;
 *   3. **`--check` is a gate** — a page that has drifted from the generator exits 1, and a page
 *      that is missing exits 1;
 *   4. **a trace that is not a WP-080 trace is refused** — the generator exits 2 and writes
 *      nothing, rather than counting a shape it does not understand;
 *   5. **the edge trace** — `tests/fixtures/fleet-metrics/edge-trace.json` (unattributed spans,
 *      an agent id the registry does not have, open spans, an agent with no closed span) renders
 *      with those facts named in the page's Gaps section rather than dropped or guessed.
 *
 * The fixture is read through the compiler's own `parseTrace` (WP-080), so the trace the test
 * counts is the trace the generator counts. The compiled test runs from `dist/tests/fleet`, so
 * the repository root is three levels up.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseTrace, type Span, type TraceSink } from "../../src/runtime/trace.js";

/** The compiled test runs from `dist/tests/fleet`, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..", "..", "..");

const GENERATOR = join(ROOT, "tools", "gen-fleet-metrics.mjs");
const PAGE = join(ROOT, "docs", "fleet", "metrics.md");
const FIXTURES = join(ROOT, "tests", "fixtures", "fleet-metrics");
const SAMPLE_TRACE = join(FIXTURES, "sample-trace.json");
const EDGE_TRACE = join(FIXTURES, "edge-trace.json");

/** The result of one run of the generator. */
interface Run {
  readonly status: number;
  readonly out: string;
}

/** Run the generator from the repository root, the way a person would. */
function run(...args: readonly string[]): Run {
  const r = spawnSync(process.execPath, [GENERATOR, ...args], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.error, undefined, `node could not start the generator: ${String(r.error)}`);
  return { status: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** A scratch directory, removed by `cleanup`. */
function scratch(prefix: string): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The agent a span belongs to: its own `attributes.agent`, else the nearest ancestor's. This
 *  is the test's own reading of the rule the page states, not a copy of the generator's code. */
function agentOf(span: Span, byId: Map<string, Span>): string | undefined {
  let current: Span | undefined = span;
  for (let depth = 0; depth < 1000 && current !== undefined; depth += 1) {
    const value = current.attributes["agent"];
    if (typeof value === "string" && value !== "") return value;
    current = current.parentId === undefined ? undefined : byId.get(current.parentId);
  }
  return undefined;
}

/** The counts the test reads off the trace for one agent. */
interface Counts {
  spans: number;
  steps: number;
  toolCalls: number;
  llmCalls: number;
  handoffs: number;
  closed: number;
  errors: number;
  lengthSum: number;
}

function emptyCounts(): Counts {
  return { spans: 0, steps: 0, toolCalls: 0, llmCalls: 0, handoffs: 0, closed: 0, errors: 0, lengthSum: 0 };
}

function add(counts: Counts, span: Span): void {
  counts.spans += 1;
  if (span.kind === "agent-step") counts.steps += 1;
  if (span.kind === "tool-call") counts.toolCalls += 1;
  if (span.kind === "llm-call") counts.llmCalls += 1;
  if (span.kind === "handoff") counts.handoffs += 1;
  if (span.status === "open" || span.endStep === undefined) return;
  counts.closed += 1;
  if (span.status === "error") counts.errors += 1;
  counts.lengthSum += span.endStep - span.startStep;
}

/** Count a trace per agent, and say how many spans were unattributed. */
function countTrace(sink: TraceSink): { perAgent: Map<string, Counts>; unattributed: number } {
  const byId = new Map<string, Span>();
  for (const span of sink.spans) byId.set(span.id, span);
  const perAgent = new Map<string, Counts>();
  let unattributed = 0;
  for (const span of sink.spans) {
    const agentId = agentOf(span, byId);
    if (agentId === undefined) {
      unattributed += 1;
      continue;
    }
    let counts = perAgent.get(agentId);
    if (counts === undefined) {
      counts = emptyCounts();
      perAgent.set(agentId, counts);
    }
    add(counts, span);
  }
  return { perAgent, unattributed };
}

/** The cells of the per-agent table row for `agentId`, or `undefined` when there is no row. */
function rowOf(page: string, agentId: string): readonly string[] | undefined {
  for (const line of page.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells[1] === agentId) return cells;
  }
  return undefined;
}

/** One cell of a row, failing the test when the row is shorter than the table promises. */
function cellOf(cells: readonly string[], index: number, what: string): string {
  const value = cells[index];
  assert.notEqual(value, undefined, `the row has no ${what} cell: ${cells.join(" | ")}`);
  return value ?? "";
}

test("fleet: agent metrics page from traces", () => {
  assert.ok(existsSync(PAGE), "docs/fleet/metrics.md is missing");
  const page = readFileSync(PAGE, "utf8");

  // the page says what it is: generated, and built from a fixture (so, sample data)
  assert.match(page, /^<!-- Generated by tools\/gen-fleet-metrics\.mjs — do not edit by hand\. -->/);
  assert.match(page, /\*\*Sample data\.\*\*/, "a page built from a fixture must be labelled sample data");
  assert.match(page, /tests\/fixtures\/fleet-metrics\/sample-trace\.json/);

  // the page lists every agent the trace names
  const sink = parseTrace(readFileSync(SAMPLE_TRACE, "utf8"));
  const { perAgent, unattributed } = countTrace(sink);
  assert.ok(perAgent.size > 0, "the fixture trace names no agent");
  for (const agentId of perAgent.keys()) {
    assert.match(page, new RegExp(`^\\| ${agentId} \\|`, "m"), `the page does not list ${agentId}`);
  }

  // every cell of the per-agent table is the trace's own count
  for (const [agentId, counts] of perAgent) {
    const row = rowOf(page, agentId);
    assert.notEqual(row, undefined, `no table row for ${agentId}`);
    const cells = row ?? [];
    assert.equal(cellOf(cells, 5, "spans"), String(counts.spans), `${agentId} spans`);
    assert.equal(cellOf(cells, 6, "steps"), String(counts.steps), `${agentId} steps`);
    assert.equal(cellOf(cells, 7, "tool calls"), String(counts.toolCalls), `${agentId} tool calls`);
    assert.equal(cellOf(cells, 8, "llm calls"), String(counts.llmCalls), `${agentId} llm calls`);
    assert.equal(cellOf(cells, 9, "handoffs"), String(counts.handoffs), `${agentId} handoffs`);
    const errorRate =
      counts.closed === 0 ? "n/a" : `${((counts.errors / counts.closed) * 100).toFixed(1)}%`;
    const meanLength =
      counts.closed === 0 ? "n/a" : (counts.lengthSum / counts.closed).toFixed(1);
    assert.equal(cellOf(cells, 10, "error rate"), errorRate, `${agentId} error rate`);
    assert.equal(cellOf(cells, 11, "mean span length"), meanLength, `${agentId} mean span length`);
  }
  assert.match(page, new RegExp(`\\| Unattributed spans \\| ${unattributed} \\|`));
  assert.match(page, new RegExp(`\\| Spans in the trace \\| ${sink.spans.length} \\|`));

  // the page matches the generator: --check passes and a fresh write is the same bytes
  const check = run("--check");
  assert.equal(check.status, 0, `--check failed:\n${check.out}`);
  const scratchDir = scratch("fleet-metrics-");
  try {
    const out = join(scratchDir.dir, "metrics.md");
    const write = run("--out", out);
    assert.equal(write.status, 0, `the generator failed:\n${write.out}`);
    assert.equal(readFileSync(out, "utf8"), page, "docs/fleet/metrics.md is not what the generator writes");
  } finally {
    scratchDir.cleanup();
  }
});

test("fleet: agent metrics — --check fails on a stale or missing page", () => {
  const scratchDir = scratch("fleet-metrics-stale-");
  try {
    const stale = join(scratchDir.dir, "metrics.md");
    writeFileSync(stale, `${readFileSync(PAGE, "utf8")}\nA hand edit the generator did not make.\n`);
    const staleRun = run("--check", "--out", stale);
    assert.equal(staleRun.status, 1, `a stale page must fail --check:\n${staleRun.out}`);
    assert.match(staleRun.out, /out of date/);

    const missing = join(scratchDir.dir, "absent.md");
    const missingRun = run("--check", "--out", missing);
    assert.equal(missingRun.status, 1, `a missing page must fail --check:\n${missingRun.out}`);
    assert.match(missingRun.out, /is missing/);
  } finally {
    scratchDir.cleanup();
  }
});

test("fleet: agent metrics — a trace that is not a WP-080 trace is refused", () => {
  const scratchDir = scratch("fleet-metrics-bad-");
  try {
    const bad = join(scratchDir.dir, "bad-trace.json");
    const out = join(scratchDir.dir, "metrics.md");
    writeFileSync(bad, JSON.stringify({ schemaVersion: 1, spans: [{ id: "span-1", name: "x" }] }));
    const refused = run("--trace", bad, "--out", out);
    assert.equal(refused.status, 2, `a malformed trace must be refused:\n${refused.out}`);
    assert.match(refused.out, /is not a WP-080 trace/);
    assert.equal(existsSync(out), false, "the generator wrote a page from a malformed trace");

    writeFileSync(bad, "not json at all");
    const notJson = run("--trace", bad, "--out", out);
    assert.equal(notJson.status, 2, `a non-JSON trace must be refused:\n${notJson.out}`);
    assert.equal(existsSync(out), false);
  } finally {
    scratchDir.cleanup();
  }
});

test("fleet: agent metrics — the edge trace reports what it cannot place", () => {
  const scratchDir = scratch("fleet-metrics-edge-");
  try {
    const out = join(scratchDir.dir, "edge.md");
    const write = run("--trace", EDGE_TRACE, "--out", out);
    assert.equal(write.status, 0, `the generator failed on the edge trace:\n${write.out}`);
    const page = readFileSync(out, "utf8");

    // the fixture is a WP-080 trace and holds the cases the page must report
    const sink = parseTrace(readFileSync(EDGE_TRACE, "utf8"));
    const { perAgent, unattributed } = countTrace(sink);
    assert.ok(unattributed > 0, "the edge trace is meant to have unattributed spans");

    assert.match(page, new RegExp(`\\| Unattributed spans \\| ${unattributed} \\|`));
    assert.match(page, /\*\*Unattributed spans:\*\* \d+\. These spans carry no `agent` attribute/);
    assert.match(page, /\*\*Agents not in the registry:\*\* 1 — `AGT-9999`/);
    assert.match(page, /\*\*Open spans:\*\* \d+\./);

    // an agent the registry does not have is kept and marked, not dropped
    const unknownRow = rowOf(page, "AGT-9999");
    assert.notEqual(unknownRow, undefined, "AGT-9999 has no row");
    assert.equal(cellOf(unknownRow ?? [], 2, "name"), "not in registry");
    assert.equal(cellOf(unknownRow ?? [], 5, "spans"), String(perAgent.get("AGT-9999")?.spans ?? -1));

    // an agent with only an open span has no error rate and no mean length to report
    const openOnly = rowOf(page, "AGT-1006");
    assert.notEqual(openOnly, undefined, "AGT-1006 has no row");
    assert.equal(cellOf(openOnly ?? [], 10, "error rate"), "n/a");
    assert.equal(cellOf(openOnly ?? [], 11, "mean span length"), "n/a");
  } finally {
    scratchDir.cleanup();
  }
});
