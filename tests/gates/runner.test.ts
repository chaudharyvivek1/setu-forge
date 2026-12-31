/** WP-118 acceptance test — the gate runner and the compile gate.
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one."
 *
 * Sections:
 *   1. "gates: runner and compile gate" — the acceptance test: a clean source passes the compile
 *      gate, a source with a type error fails it with the code as the evidence, and the runner
 *      stops at the first failure and reports every gate after it as not-run;
 *   2. the gate runner: order, evidence, status, duration through an injected clock, the
 *      stop at the first failure, a gate that throws, and the empty gate list;
 *   3. the compile gate: the pipeline's evidence over the fixtures, a syntax error, the
 *      diagnostic list it exposes, purity and determinism;
 *   4. the report text.
 *
 * The fixtures live in tests/fixtures/gates/: `clean.setu` is accepted by the whole pipeline,
 * `type-error.setu` reports E4004 and `syntax-error.setu` reports a parse error (E2002).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMPILE_GATE_NAME,
  compileGateResult,
  createCompileGate,
} from "../../process/gates/compile-gate.js";
import {
  formatGateReport,
  runGates,
  type Gate,
  type GateOutcome,
} from "../../process/gates/runner.js";

/** The compiled test runs from dist/tests/gates, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "gates");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A gate that answers a fixed outcome and records that it ran. */
function stubGate(name: string, outcome: GateOutcome, ran: string[]): Gate {
  return {
    name,
    run: () => {
      ran.push(name);
      return outcome;
    },
  };
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("gates: runner and compile gate", () => {
  // A clean source passes the compile gate: the whole pipeline, no error diagnostic, no evidence.
  const cleanGate = createCompileGate(fixture("clean.setu"));
  assert.equal(cleanGate.name, COMPILE_GATE_NAME);
  const clean = cleanGate.run();
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.evidence, []);

  // A source with a type error fails it, and the code is the evidence.
  const typeErrorGate = createCompileGate(fixture("type-error.setu"));
  const typeError = typeErrorGate.run();
  assert.equal(typeError.ok, false);
  assert.deepEqual(typeError.evidence, ["E4004"]);

  // The runner stops at the first failure and reports the rest as not-run.
  const ran: string[] = [];
  const report = runGates([
    stubGate("compile", { ok: true, evidence: [] }, ran),
    stubGate("ledger-match", { ok: false, evidence: ["ledger: WP-118 pending"] }, ran),
    stubGate("affected-tests", { ok: true, evidence: [] }, ran),
    stubGate("review", { ok: true, evidence: [] }, ran),
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.failedGate, "ledger-match");
  assert.deepEqual(ran, ["compile", "ledger-match"]);
  assert.deepEqual(
    report.entries.map((entry) => [entry.name, entry.status]),
    [
      ["compile", "pass"],
      ["ledger-match", "fail"],
      ["affected-tests", "not-run"],
      ["review", "not-run"],
    ],
  );
  assert.deepEqual(report.entries[1]?.evidence, ["ledger: WP-118 pending"]);
  assert.deepEqual(report.entries[2]?.evidence, []);
  assert.equal(report.entries[2]?.durationMs, 0);
});

// ---- 2. the gate runner -----------------------------------------------------------------------

test("gates: the runner runs every gate in order and passes when all pass", () => {
  const ran: string[] = [];
  const report = runGates([
    stubGate("compile", { ok: true, evidence: [] }, ran),
    stubGate("ledger-match", { ok: true, evidence: ["ledger: WP-118 in review"] }, ran),
    stubGate("affected-tests", { ok: true, evidence: ["42 tests"] }, ran),
  ]);
  assert.equal(report.ok, true);
  assert.equal(report.failedGate, null);
  assert.deepEqual(ran, ["compile", "ledger-match", "affected-tests"]);
  assert.deepEqual(
    report.entries.map((entry) => entry.status),
    ["pass", "pass", "pass"],
  );
  assert.deepEqual(report.entries[1]?.evidence, ["ledger: WP-118 in review"]);
  assert.deepEqual(report.entries[2]?.evidence, ["42 tests"]);
});

test("gates: the runner measures each gate with the clock it is given", () => {
  // The fake clock advances 5 ms per reading: one reading before and one after each gate.
  let tick = 1000;
  const now = (): number => {
    tick += 5;
    return tick;
  };
  const report = runGates(
    [
      stubGate("compile", { ok: true, evidence: [] }, []),
      stubGate("ledger-match", { ok: false, evidence: ["mismatch"] }, []),
      stubGate("affected-tests", { ok: true, evidence: [] }, []),
    ],
    { now },
  );
  assert.deepEqual(
    report.entries.map((entry) => entry.durationMs),
    [5, 5, 0],
  );
  // A gate that did not run is not timed, so it never disturbs the clock.
  assert.equal(report.entries[2]?.status, "not-run");
});

test("gates: a gate that throws is a failed gate and stops the task", () => {
  const ran: string[] = [];
  const report = runGates([
    stubGate("compile", { ok: true, evidence: [] }, ran),
    {
      name: "ledger-match",
      run: () => {
        ran.push("ledger-match");
        throw new Error("ledger.json is unreadable");
      },
    },
    stubGate("affected-tests", { ok: true, evidence: [] }, ran),
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.failedGate, "ledger-match");
  assert.deepEqual(ran, ["compile", "ledger-match"]);
  assert.equal(report.entries[1]?.status, "fail");
  assert.deepEqual(report.entries[1]?.evidence, ["gate threw: ledger.json is unreadable"]);
  assert.equal(report.entries[2]?.status, "not-run");
});

test("gates: an empty gate list passes with an empty report", () => {
  const report = runGates([]);
  assert.equal(report.ok, true);
  assert.equal(report.failedGate, null);
  assert.deepEqual(report.entries, []);
});

test("gates: the first failure is the one reported, and the report has one entry per gate", () => {
  const report = runGates([
    { name: "compile", run: () => ({ ok: false, evidence: ["E4004"] }) },
    { name: "ledger-match", run: () => ({ ok: false, evidence: ["mismatch"] }) },
    { name: "affected-tests", run: () => ({ ok: false, evidence: ["3 failed"] }) },
  ]);
  assert.equal(report.failedGate, "compile");
  assert.equal(report.entries.length, 3);
  assert.deepEqual(
    report.entries.map((entry) => entry.status),
    ["fail", "not-run", "not-run"],
  );
  // The evidence of the gates that did not run is empty: they made no claim.
  assert.deepEqual(report.entries[1]?.evidence, []);
  assert.deepEqual(report.entries[2]?.evidence, []);
});

// ---- 3. the compile gate ----------------------------------------------------------------------

test("gates: the compile gate passes the clean fixture and exposes no diagnostic", () => {
  const result = compileGateResult(fixture("clean.setu"));
  assert.equal(result.ok, true);
  assert.deepEqual(result.evidence, []);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.errors, []);
});

test("gates: the compile gate fails the type-error fixture with E4004", () => {
  const result = compileGateResult(fixture("type-error.setu"));
  assert.equal(result.ok, false);
  assert.deepEqual(result.evidence, ["E4004"]);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0]?.code, "E4004");
  assert.equal(result.errors[0]?.severity, "error");
});

test("gates: the compile gate fails a syntax error in the parser's own pass", () => {
  const result = compileGateResult(fixture("syntax-error.setu"));
  assert.equal(result.ok, false);
  // The first code is the parser's, and the cascade the later passes report on the recovered
  // tree is in the evidence too: the gate reports what the pipeline found, not only the first.
  assert.equal(result.evidence[0], "E2002");
  assert.ok(result.evidence.length > 1);
  // Evidence is a set of codes: a code the pipeline reports twice appears once.
  assert.equal(new Set(result.evidence).size, result.evidence.length);
  assert.ok(result.evidence.every((code) => /^[EW]\d{4}$/.test(code)));
});

test("gates: the compile gate is a pure function of its source", () => {
  const source = fixture("type-error.setu");
  const first = compileGateResult(source);
  const second = compileGateResult(source);
  assert.deepEqual(second.evidence, first.evidence);
  assert.deepEqual(
    second.diagnostics.map((diagnostic) => diagnostic.code),
    first.diagnostics.map((diagnostic) => diagnostic.code),
  );
  const gate = createCompileGate(source);
  assert.deepEqual(gate.run().evidence, first.evidence);
  // Two gates over the same text are independent: one running does not change the other.
  assert.deepEqual(createCompileGate(source).run().evidence, gate.run().evidence);
});

test("gates: the compile gate in a runner stops the later gates", () => {
  const ran: string[] = [];
  const report = runGates([
    createCompileGate(fixture("clean.setu")),
    createCompileGate(fixture("type-error.setu")),
    stubGate("affected-tests", { ok: true, evidence: [] }, ran),
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.failedGate, "compile");
  assert.deepEqual(
    report.entries.map((entry) => entry.status),
    ["pass", "fail", "not-run"],
  );
  assert.deepEqual(report.entries[1]?.evidence, ["E4004"]);
  assert.deepEqual(ran, []);
});

// ---- 4. the report text -----------------------------------------------------------------------

test("gates: the report text shows the status, the duration and the evidence", () => {
  let tick = 0;
  const now = (): number => {
    tick += 1.25;
    return tick;
  };
  const report = runGates(
    [
      stubGate("compile", { ok: true, evidence: [] }, []),
      stubGate("affected-tests", { ok: false, evidence: ["E4004", "E4007"] }, []),
      stubGate("review", { ok: true, evidence: [] }, []),
    ],
    { now },
  );
  assert.equal(
    formatGateReport(report),
    ["compile: pass (1.25 ms) [no evidence]", "affected-tests: fail (1.25 ms) [E4004, E4007]", "review: not-run"].join("\n"),
  );
});
