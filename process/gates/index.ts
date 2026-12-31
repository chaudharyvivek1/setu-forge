/** Setu Forge — the verification gates (WP-118).
 *
 * `process/gates/runner.ts` is the gate runner: a gate is a named check returning pass or fail with
 * evidence, the runner runs the gates in order, stops at the first failure and returns the
 * report. `process/gates/compile-gate.ts` is the compile gate: the compiler pipeline over a source
 * text, passing only when there are no error diagnostics, with the diagnostic codes as evidence.
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md`.
 */

export {
  formatGateReport,
  runGates,
  type Gate,
  type GateEvidence,
  type GateOutcome,
  type GateReport,
  type GateReportEntry,
  type GateRunnerOptions,
  type GateStatus,
} from "./runner.js";
export {
  COMPILE_GATE_NAME,
  compileGateResult,
  createCompileGate,
  type CompileGateResult,
} from "./compile-gate.js";
