/** Setu Forge — the gate runner (WP-118, "Gate runner: compile gate").
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one."
 *
 * This module is the model and the runner; it knows nothing about what a gate checks. A gate is
 * a name and a `run` function. The run function is synchronous and pure from the runner's point
 * of view: it looks at whatever it was built over and answers `{ ok, evidence }`, where `ok` is
 * pass or fail and `evidence` is the list of short strings that justify the answer — for the
 * compile gate of `process/gates/compile-gate.ts`, the diagnostic codes.
 *
 * The runner runs the gates in the order it is given, stops at the first failure, and reports
 * every gate: the ones it ran with their status and duration, and the ones after the failure as
 * `"not-run"`, so the report always has one entry per gate and the stop is visible in the data
 * rather than only in the control flow.
 *
 * A gate that throws is a failed gate, not a crashed runner: the throw is caught and reported as
 * a failure whose evidence names the error, because a gate that cannot answer has not passed.
 *
 *     const report = runGates([compileGate, ledgerGate, testsGate]);
 *     if (!report.ok) stopTask(report.failedGate, report.entries);
 *
 * The runner never mutates a gate, a source or the report once built: the report is plain data,
 * so a caller can serialise it into a run record.
 */

/** The status of one gate in a report. A gate is `"pass"`, `"fail"`, or `"not-run"` because an
 *  earlier gate failed and the task stopped. */
export type GateStatus = "pass" | "fail" | "not-run";

/** What a gate answers: pass or fail, and the evidence for the answer.
 *
 *  Evidence is a list of short, human-readable strings — a diagnostic code (`"E4001"`), a file
 *  and its mismatch, a count. The runner treats it as opaque data and copies it into the report
 *  as given. */
export type GateEvidence = readonly string[];

/** The answer of one gate run. */
export interface GateOutcome {
  /** True when the check passed. */
  readonly ok: boolean;
  /** The evidence for the answer. Empty when a passing gate has nothing to say. */
  readonly evidence: GateEvidence;
}

/** One gate: a name and the check that decides it. */
export interface Gate {
  /** The gate's name, unique within one run and stable across runs. The compile gate is
   *  `"compile"`. */
  readonly name: string;
  /** Run the check and answer pass or fail with the evidence. Must be synchronous. */
  readonly run: () => GateOutcome;
}

/** One gate in a report: its name, what happened to it, the evidence and how long it took. */
export interface GateReportEntry {
  readonly name: string;
  readonly status: GateStatus;
  /** The evidence of a gate that ran. Empty for a `"not-run"` gate. */
  readonly evidence: GateEvidence;
  /** Wall-clock milliseconds the gate took. 0 for a gate that was not run. */
  readonly durationMs: number;
}

/** The report of one `runGates` call: one entry per gate, in the order the gates were given. */
export interface GateReport {
  /** Every gate, in order: the gates that ran, then the gates skipped after the first failure. */
  readonly entries: readonly GateReportEntry[];
  /** True when every gate passed. */
  readonly ok: boolean;
  /** The name of the first gate that failed, or `null` when none did. */
  readonly failedGate: string | null;
}

/** How `runGates` measures time. Tests pass a fake clock to make the durations deterministic. */
export interface GateRunnerOptions {
  /** Returns a monotonically non-decreasing millisecond timestamp. Defaults to
   *  `performance.now()`. */
  readonly now?: () => number;
}

/** The default clock: the high-resolution monotonic timer of the runtime. */
function defaultNow(): number {
  return performance.now();
}

/** The message of whatever a gate threw. A thrown non-Error is rendered with `String`. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Run the gates in order and return the report.
 *
 *  The runner stops at the first failure: the gate that failed is reported `"fail"` with its
 *  evidence, every gate after it is reported `"not-run"` with no evidence and a zero duration,
 *  and `report.ok` is false with `report.failedGate` naming the gate. When every gate passes,
 *  `report.ok` is true and `failedGate` is `null`.
 *
 *  A gate whose `run` throws is caught: it is reported `"fail"` with the evidence
 *  `["gate threw: <message>"]`, and the task stops there like any other failure. */
export function runGates(gates: readonly Gate[], options: GateRunnerOptions = {}): GateReport {
  const now = options.now ?? defaultNow;
  const entries: GateReportEntry[] = [];
  let failedGate: string | null = null;

  for (const gate of gates) {
    if (failedGate !== null) {
      entries.push({ name: gate.name, status: "not-run", evidence: [], durationMs: 0 });
      continue;
    }

    const startedAt = now();
    let outcome: GateOutcome;
    try {
      outcome = gate.run();
    } catch (error) {
      outcome = { ok: false, evidence: [`gate threw: ${messageOf(error)}`] };
    }
    const durationMs = now() - startedAt;
    const status: GateStatus = outcome.ok ? "pass" : "fail";
    entries.push({ name: gate.name, status, evidence: outcome.evidence, durationMs });
    if (!outcome.ok) failedGate = gate.name;
  }

  return { entries, ok: failedGate === null, failedGate };
}

/** Render a report as one line per gate, for a log or a run record:
 *
 *      compile: pass (0.42 ms) [no evidence]
 *      affected-tests: fail (12.30 ms) [E4001, E4004]
 *      review: not-run
 */
export function formatGateReport(report: GateReport): string {
  return report.entries
    .map((entry) => {
      if (entry.status === "not-run") return `${entry.name}: not-run`;
      const evidence = entry.evidence.length === 0 ? "no evidence" : entry.evidence.join(", ");
      return `${entry.name}: ${entry.status} (${entry.durationMs.toFixed(2)} ms) [${evidence}]`;
    })
    .join("\n");
}
