/** WP-123 acceptance test — the mistake budget: counter and stop rule.
 *
 * Plan: LONG-024 / `11-long-tasks/mistake-budget.md` — "A mistake budget is the number of failed
 * gates a task may spend before it stops and asks for help: three is the default. It is not a
 * target; it is a stop rule." and "When the budget is spent, the task stops with a report: the
 * failed gates, the diff so far, the ledger state and the assumption log." LONG-030 /
 * `11-long-tasks/recovery-playbook.md` — "If the same gate fails twice on the same cause, spend a
 * mistake-budget unit and escalate."
 * Work package: WP-123 (Mistake budget: counter and stop rule).
 *
 * The acceptance test `mistake budget: counter and stop rule` walks the whole rule on a budget of
 * limit 3: the counter goes up with every failure and each failure is recorded with its reason,
 * its step and its attempt number; at the limit `canContinue` is false with a reason and
 * `remaining` is 0; a success resets the count and the budget can continue again.
 *
 * Sections of the test:
 *   1. "mistake budget: counter and stop rule" — the acceptance test;
 *   2. creating a budget: the defaults, the limit, the options it refuses;
 *   3. recording a failure: the counter, the per-step attempt numbers, the record, purity;
 *   4. the stop rule: within budget, at the limit, past the limit, and the repeated failure;
 *   5. recording a success: the counter resets, the record stays;
 *   6. the questions a handoff report asks: failures at a step, the last failure, the failed
 *      gates;
 *   7. the fixtures in `tests/fixtures/budget/`: each reads, validates, answers its rule and
 *      re-renders to its own bytes;
 *   8. the JSON form: round trip, determinism, and the values it refuses;
 *   9. purity: no input is modified and every call is deterministic.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_ESCALATE_AFTER_REPEATS,
  DEFAULT_MISTAKE_BUDGET_LIMIT,
  MISTAKE_BUDGET_FORMAT_NAME,
  MISTAKE_BUDGET_FORMAT_VERSION,
  MistakeBudgetError,
  attemptsAt,
  budgetFromJson,
  budgetToJson,
  canContinue,
  createMistakeBudget,
  failedGates,
  failuresAtStep,
  lastFailure,
  parseMistakeBudget,
  recordFailure,
  recordSuccess,
  remaining,
  renderMistakeBudget,
  type FailureRecord,
  type MistakeBudget,
  type MistakeBudgetJson,
} from "../../process/budget/mistake-budget.js";

/** The compiled test runs from dist/tests/budget, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "budget");

/** Read one fixture of `tests/fixtures/budget/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The fixture `wp-123.within-budget.budget.json` as a budget. */
function withinBudget(): MistakeBudget {
  return parseMistakeBudget(fixture("wp-123.within-budget.budget.json"));
}

/** Assert that `fn` throws a `MistakeBudgetError` with the given code. */
function throwsCode(fn: () => unknown, code: string): MistakeBudgetError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof MistakeBudgetError, `expected a MistakeBudgetError, got ${String(caught)}`);
  assert.equal(caught.code, code);
  return caught;
}

/** A budget with three plain failures, no gate and no cause: the limit is reached, not escalated. */
function spentBudget(): MistakeBudget {
  let budget = createMistakeBudget({ limit: 3 });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 1 error" });
  budget = recordFailure(budget, { step: "verify", reason: "3 affected tests are red" });
  return budget;
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("mistake budget: counter and stop rule", () => {
  let budget = createMistakeBudget({ limit: 3 });

  // An empty budget is within budget: nothing spent, three units left.
  assert.deepEqual(canContinue(budget), {
    ok: true,
    code: "within-budget",
    reason: "0 of 3 failed attempts spent, 3 remaining",
  });
  assert.equal(remaining(budget), 3);
  assert.equal(budget.streak, 0);

  // Failures count up, and each one is recorded: the reason, the step, the attempt number.
  budget = recordFailure(budget, {
    step: "verify",
    reason: "the ledger check failed: L2 is still applied",
    gate: "ledger",
    cause: "L2 applied",
  });
  assert.equal(budget.streak, 1);
  assert.equal(remaining(budget), 2);
  assert.equal(canContinue(budget).ok, true);

  budget = recordFailure(budget, { step: "verify", reason: "tsc reported 2 errors" });
  assert.equal(budget.streak, 2);
  assert.equal(remaining(budget), 1);
  assert.equal(canContinue(budget).ok, true);

  // At the limit the stop rule says stop, with a reason a human can read.
  budget = recordFailure(budget, { step: "verify", reason: "3 affected tests are red" });
  assert.equal(budget.streak, 3);
  assert.equal(remaining(budget), 0);
  const verdict = canContinue(budget);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "limit-reached");
  assert.match(verdict.reason, /mistake budget spent: 3 failed attempts at limit 3/);
  assert.match(verdict.reason, /stop and hand off/);
  assert.match(verdict.reason, /3 affected tests are red/);

  // The record of the failures: reason, step, attempt number, and what the budget had spent.
  assert.equal(budget.failures.length, 3);
  assert.equal(budget.spent, 3);
  const attempts = budget.failures.map((failure) => failure.attempt);
  assert.deepEqual(attempts, [1, 2, 3]);
  const third = budget.failures[2];
  assert.ok(third !== undefined);
  assert.equal(third.reason, "3 affected tests are red");
  assert.equal(third.step, "verify");
  assert.equal(third.spent, 3);
  assert.equal(budget.failures[0]?.gate, "ledger");

  // A success resets the count: the counter is back to 0 and the budget can continue again.
  budget = recordSuccess(budget);
  assert.equal(budget.streak, 0);
  assert.equal(remaining(budget), 3);
  assert.deepEqual(budget.attempts, {});
  assert.equal(canContinue(budget).ok, true);
  assert.equal(canContinue(budget).reason, "0 of 3 failed attempts spent, 3 remaining");

  // The success does not unhappen what was spent: the record stays for the handoff report.
  assert.equal(budget.spent, 3);
  assert.equal(budget.failures.length, 3);
  assert.deepEqual(failedGates(budget), ["ledger"]);

  // The next failure at the same step starts again at attempt 1.
  budget = recordFailure(budget, { step: "verify", reason: "still red" });
  assert.equal(budget.streak, 1);
  assert.equal(budget.spent, 4);
  assert.equal(budget.failures[3]?.attempt, 1);
});

// ---------------------------------------------------------------------------------------------
// 2. Creating a budget
// ---------------------------------------------------------------------------------------------

test("budget: the defaults are the plan's numbers", () => {
  assert.equal(DEFAULT_MISTAKE_BUDGET_LIMIT, 3);
  assert.equal(DEFAULT_ESCALATE_AFTER_REPEATS, 2);

  const budget = createMistakeBudget();
  assert.equal(budget.limit, 3);
  assert.equal(budget.escalateAfterRepeats, 2);
  assert.equal(budget.spent, 0);
  assert.equal(budget.streak, 0);
  assert.deepEqual(budget.attempts, {});
  assert.deepEqual(budget.failures, []);

  assert.deepEqual(createMistakeBudget({}), budget);
  assert.deepEqual(createMistakeBudget({ limit: 3, escalateAfterRepeats: 2 }), budget);
});

test("budget: the limit and the repeat threshold are kept", () => {
  const one = createMistakeBudget({ limit: 1 });
  assert.equal(one.limit, 1);
  assert.equal(one.escalateAfterRepeats, 2);
  assert.equal(remaining(one), 1);

  const off = createMistakeBudget({ limit: 5, escalateAfterRepeats: 0 });
  assert.equal(off.limit, 5);
  assert.equal(off.escalateAfterRepeats, 0);
  assert.equal(remaining(off), 5);
});

test("budget: a limit that is not a positive integer is refused", () => {
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const error = throwsCode(() => createMistakeBudget({ limit }), "BUDGET-BAD-LIMIT");
    assert.equal(error.name, "MistakeBudgetError");
    assert.match(error.message, /^BUDGET-BAD-LIMIT: /);
    assert.match(error.message, /\(fix: /);
    assert.match(error.fix, /integer of at least 1/);
  }
});

test("budget: a repeat threshold that is not a non-negative integer is refused", () => {
  for (const escalateAfterRepeats of [-1, 1.5, Number.NaN]) {
    const error = throwsCode(
      () => createMistakeBudget({ escalateAfterRepeats }),
      "BUDGET-BAD-REPEAT",
    );
    assert.match(error.message, /^BUDGET-BAD-REPEAT: /);
  }
  // 0 is allowed: it turns the repeated-failure rule off.
  assert.equal(createMistakeBudget({ escalateAfterRepeats: 0 }).escalateAfterRepeats, 0);
});

// ---------------------------------------------------------------------------------------------
// 3. Recording a failure
// ---------------------------------------------------------------------------------------------

test("failure: the counter goes up by one and the failure is recorded", () => {
  const empty = createMistakeBudget({ limit: 3 });
  const budget = recordFailure(empty, {
    step: "verify",
    reason: "the compile gate failed: E4004 at 12:5",
    gate: "compile",
    cause: "E4004",
  });

  assert.equal(budget.streak, 1);
  assert.equal(budget.spent, 1);
  assert.equal(remaining(budget), 2);
  assert.deepEqual(budget.failures, [
    {
      step: "verify",
      reason: "the compile gate failed: E4004 at 12:5",
      gate: "compile",
      cause: "E4004",
      attempt: 1,
      spent: 1,
    },
  ]);
  assert.deepEqual(budget.attempts, { verify: 1 });
  // The empty budget is untouched.
  assert.equal(empty.streak, 0);
  assert.deepEqual(empty.failures, []);
});

test("failure: the attempt number counts the failures at that step", () => {
  let budget = createMistakeBudget({ limit: 5 });
  budget = recordFailure(budget, { step: "build", reason: "first" });
  budget = recordFailure(budget, { step: "verify", reason: "second" });
  budget = recordFailure(budget, { step: "build", reason: "third" });
  budget = recordFailure(budget, { step: "build", reason: "fourth" });

  assert.deepEqual(
    budget.failures.map((failure) => [failure.step, failure.attempt, failure.spent]),
    [
      ["build", 1, 1],
      ["verify", 1, 2],
      ["build", 2, 3],
      ["build", 3, 4],
    ],
  );
  assert.equal(attemptsAt(budget, "build"), 3);
  assert.equal(attemptsAt(budget, "verify"), 1);
  assert.equal(attemptsAt(budget, "absent"), 0);
  assert.deepEqual(budget.attempts, { build: 3, verify: 1 });
});

test("failure: a gate or a cause that is not given is null in the record", () => {
  const budget = recordFailure(createMistakeBudget(), { step: "build", reason: "tsc reported 2 errors" });
  const record = budget.failures[0];
  assert.ok(record !== undefined);
  assert.equal(record.gate, null);
  assert.equal(record.cause, null);

  const gated = recordFailure(createMistakeBudget(), {
    step: "verify",
    reason: "the compile gate failed",
    gate: "compile",
  });
  assert.equal(gated.failures[0]?.gate, "compile");
  assert.equal(gated.failures[0]?.cause, null);
});

test("failure: an empty step, reason, gate or cause is refused and nothing is recorded", () => {
  const budget = createMistakeBudget({ limit: 3 });

  for (const step of ["", "   ", "\t\n"]) {
    const error = throwsCode(
      () => recordFailure(budget, { step, reason: "a reason" }),
      "BUDGET-BAD-STEP",
    );
    assert.match(error.fix, /non-empty string for the step/);
  }
  for (const reason of ["", "  "]) {
    throwsCode(() => recordFailure(budget, { step: "verify", reason }), "BUDGET-BAD-REASON");
  }
  throwsCode(
    () => recordFailure(budget, { step: "verify", reason: "a reason", gate: "" }),
    "BUDGET-BAD-GATE",
  );
  throwsCode(
    () => recordFailure(budget, { step: "verify", reason: "a reason", cause: "  " }),
    "BUDGET-BAD-CAUSE",
  );

  // The budget given to every refused call is unchanged.
  assert.equal(budget.streak, 0);
  assert.equal(budget.spent, 0);
  assert.deepEqual(budget.failures, []);
});

test("failure: a step name that is an object key is stored as a plain key", () => {
  // A step named like a prototype key must count from 0 and not read Object.prototype.
  let budget = createMistakeBudget({ limit: 4 });
  budget = recordFailure(budget, { step: "constructor", reason: "first" });
  budget = recordFailure(budget, { step: "constructor", reason: "second" });
  assert.equal(attemptsAt(budget, "constructor"), 2);
  assert.equal(attemptsAt(budget, "toString"), 0);
  assert.equal(budget.failures[1]?.attempt, 2);
  assert.equal(attemptsAt(recordSuccess(budget), "constructor"), 0);
});

// ---------------------------------------------------------------------------------------------
// 4. The stop rule
// ---------------------------------------------------------------------------------------------

test("stop rule: within budget the task continues and the reason says what is left", () => {
  let budget = createMistakeBudget({ limit: 3 });
  assert.deepEqual(canContinue(budget), {
    ok: true,
    code: "within-budget",
    reason: "0 of 3 failed attempts spent, 3 remaining",
  });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  assert.deepEqual(canContinue(budget), {
    ok: true,
    code: "within-budget",
    reason: "1 of 3 failed attempts spent, 2 remaining",
  });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 1 error" });
  assert.deepEqual(canContinue(budget), {
    ok: true,
    code: "within-budget",
    reason: "2 of 3 failed attempts spent, 1 remaining",
  });
  assert.equal(remaining(budget), 1);
});

test("stop rule: at the limit the task stops with a reason naming the last failure", () => {
  const budget = spentBudget();
  const verdict = canContinue(budget);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "limit-reached");
  assert.equal(
    verdict.reason,
    'mistake budget spent: 3 failed attempts at limit 3, last at step "verify": 3 affected tests are red; stop and hand off',
  );
  assert.equal(remaining(budget), 0);
});

test("stop rule: past the limit the task still stops and remaining stays at 0", () => {
  let budget = spentBudget();
  budget = recordFailure(budget, { step: "verify", reason: "4 affected tests are red" });
  assert.equal(budget.streak, 4);
  assert.equal(remaining(budget), 0);
  const verdict = canContinue(budget);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "limit-reached");
  assert.match(verdict.reason, /4 failed attempts at limit 3/);
});

test("stop rule: a limit of 1 stops on the first failure", () => {
  let budget = createMistakeBudget({ limit: 1 });
  assert.equal(canContinue(budget).ok, true);
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  assert.equal(canContinue(budget).ok, false);
  assert.equal(canContinue(budget).code, "limit-reached");
  assert.equal(remaining(budget), 0);
});

test("stop rule: the same gate twice on the same cause escalates before the limit", () => {
  let budget = createMistakeBudget({ limit: 3 });
  budget = recordFailure(budget, {
    step: "verify",
    reason: "the compile gate failed: E4004 at 12:5",
    gate: "compile",
    cause: "E4004",
  });
  // One failure is not a repeat: the budget is not spent.
  assert.equal(canContinue(budget).ok, true);

  budget = recordFailure(budget, {
    step: "verify",
    reason: "the compile gate failed: E4004 at 12:5",
    gate: "compile",
    cause: "E4004",
  });
  assert.equal(budget.streak, 2);
  assert.equal(remaining(budget), 1);
  const verdict = canContinue(budget);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "repeated-failure");
  assert.equal(
    verdict.reason,
    'repeated failure: the gate "compile" failed 2 times on the same cause "E4004", at step "verify"; escalate',
  );
});

test("stop rule: a different cause, a different gate, or an unnamed one is not a repeat", () => {
  const base = createMistakeBudget({ limit: 5 });

  const differentCause = recordFailure(
    recordFailure(base, { step: "verify", reason: "one", gate: "compile", cause: "E4004" }),
    { step: "verify", reason: "two", gate: "compile", cause: "E2002" },
  );
  assert.equal(canContinue(differentCause).ok, true);

  const differentGate = recordFailure(
    recordFailure(base, { step: "verify", reason: "one", gate: "compile", cause: "E4004" }),
    { step: "verify", reason: "two", gate: "ledger", cause: "E4004" },
  );
  assert.equal(canContinue(differentGate).ok, true);

  const noGate = recordFailure(
    recordFailure(base, { step: "verify", reason: "one", cause: "E4004" }),
    { step: "verify", reason: "two", cause: "E4004" },
  );
  assert.equal(canContinue(noGate).ok, true);

  const noCause = recordFailure(
    recordFailure(base, { step: "verify", reason: "one", gate: "compile" }),
    { step: "verify", reason: "two", gate: "compile" },
  );
  assert.equal(canContinue(noCause).ok, true);
});

test("stop rule: the repeat must be in the current streak", () => {
  let budget = createMistakeBudget({ limit: 3 });
  budget = recordFailure(budget, { step: "verify", reason: "one", gate: "compile", cause: "E4004" });
  budget = recordSuccess(budget);
  budget = recordFailure(budget, { step: "verify", reason: "two", gate: "compile", cause: "E4004" });
  // Two failures on the same gate and cause, but a success between them: not a repeat.
  assert.equal(canContinue(budget).ok, true);
  assert.equal(budget.streak, 1);
});

test("stop rule: the repeat threshold can be turned off or raised", () => {
  const record = (budget: MistakeBudget): MistakeBudget =>
    recordFailure(budget, { step: "verify", reason: "same", gate: "compile", cause: "E4004" });

  // Off: three identical failures reach the limit and stop as limit-reached.
  let off = createMistakeBudget({ limit: 3, escalateAfterRepeats: 0 });
  off = record(record(off));
  assert.equal(canContinue(off).ok, true);
  off = record(off);
  assert.equal(canContinue(off).code, "limit-reached");

  // Raised to 3 with a limit of 5: two identical failures are still within budget.
  let raised = createMistakeBudget({ limit: 5, escalateAfterRepeats: 3 });
  raised = record(record(raised));
  assert.equal(canContinue(raised).ok, true);
  raised = record(raised);
  assert.equal(canContinue(raised).code, "repeated-failure");
});

test("stop rule: the limit is checked before the repeat rule", () => {
  let budget = createMistakeBudget({ limit: 2, escalateAfterRepeats: 2 });
  budget = recordFailure(budget, { step: "verify", reason: "one", gate: "compile", cause: "E4004" });
  budget = recordFailure(budget, { step: "verify", reason: "two", gate: "compile", cause: "E4004" });
  assert.equal(canContinue(budget).code, "limit-reached");
});

test("stop rule: the decision is a fresh object each call and nothing latches", () => {
  const budget = spentBudget();
  const first = canContinue(budget);
  const second = canContinue(budget);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);

  // A success after the limit makes the budget continue-able again: the rule does not latch.
  const reset = recordSuccess(budget);
  assert.equal(canContinue(reset).ok, true);
  // And the budget that stopped still answers stop.
  assert.equal(canContinue(budget).ok, false);
});

// ---------------------------------------------------------------------------------------------
// 5. Recording a success
// ---------------------------------------------------------------------------------------------

test("success: the streak and the per-step attempts reset, the record stays", () => {
  const spent = spentBudget();
  const reset = recordSuccess(spent);

  assert.equal(reset.streak, 0);
  assert.deepEqual(reset.attempts, {});
  assert.equal(remaining(reset), 3);
  assert.equal(canContinue(reset).ok, true);

  assert.equal(reset.spent, 3);
  assert.deepEqual(reset.failures, spent.failures);
  assert.equal(reset.limit, spent.limit);
  assert.equal(reset.escalateAfterRepeats, spent.escalateAfterRepeats);

  // The budget that was spent is untouched.
  assert.equal(spent.streak, 3);
  assert.deepEqual(spent.attempts, { build: 2, verify: 1 });
});

test("success: on an empty budget it is the empty budget again", () => {
  const empty = createMistakeBudget();
  const after = recordSuccess(empty);
  assert.deepEqual(after, empty);
  assert.notEqual(after, empty);
});

test("success: the count restarts, so the limit is measured from the success", () => {
  let budget = spentBudget();
  budget = recordSuccess(budget);
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 1 error" });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  assert.equal(budget.streak, 2);
  assert.equal(canContinue(budget).ok, true);
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 3 errors" });
  assert.equal(canContinue(budget).ok, false);
  assert.equal(budget.spent, 6);
});

// ---------------------------------------------------------------------------------------------
// 6. The questions a handoff report asks
// ---------------------------------------------------------------------------------------------

test("report: failures at a step, the last failure, the failed gates", () => {
  let budget = createMistakeBudget({ limit: 4 });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors", gate: "compile" });
  budget = recordFailure(budget, { step: "verify", reason: "3 affected tests are red", gate: "tests" });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 1 error", gate: "compile" });

  const atBuild = failuresAtStep(budget, "build");
  assert.deepEqual(
    atBuild.map((failure) => [failure.reason, failure.attempt]),
    [
      ["tsc reported 2 errors", 1],
      ["tsc reported 1 error", 2],
    ],
  );
  assert.deepEqual(failuresAtStep(budget, "absent"), []);
  assert.equal(lastFailure(budget)?.reason, "tsc reported 1 error");
  assert.deepEqual(failedGates(budget), ["compile", "tests"]);
});

test("report: an empty budget has no last failure and no failed gates", () => {
  const empty = createMistakeBudget();
  assert.equal(lastFailure(empty), null);
  assert.deepEqual(failedGates(empty), []);
  assert.deepEqual(failuresAtStep(empty, "build"), []);
});

test("report: a failure without a gate is not a failed gate", () => {
  let budget = createMistakeBudget({ limit: 3 });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  budget = recordFailure(budget, { step: "verify", reason: "3 affected tests are red", gate: "tests" });
  assert.deepEqual(failedGates(budget), ["tests"]);
});

test("report: a failure record is plain data a caller can read but not change", () => {
  const budget = spentBudget();
  const record: FailureRecord | undefined = budget.failures[0];
  assert.ok(record !== undefined);
  assert.deepEqual(Object.keys(record), ["step", "reason", "gate", "cause", "attempt", "spent"]);
});

// ---------------------------------------------------------------------------------------------
// 7. The fixtures
// ---------------------------------------------------------------------------------------------

test("fixtures: each one reads, answers its rule and re-renders to its own bytes", () => {
  const within = fixture("wp-123.within-budget.budget.json");
  const spent = fixture("wp-123.spent.budget.json");
  const repeated = fixture("wp-123.repeated.budget.json");

  for (const text of [within, spent, repeated]) {
    const budget = parseMistakeBudget(text);
    assert.equal(renderMistakeBudget(budget), text);
    assert.equal(budget.limit, 3);
    assert.equal(budget.escalateAfterRepeats, 2);
  }

  const withinBudgetRead = parseMistakeBudget(within);
  assert.equal(withinBudgetRead.streak, 1);
  assert.equal(withinBudgetRead.spent, 1);
  assert.equal(canContinue(withinBudgetRead).ok, true);
  assert.equal(remaining(withinBudgetRead), 2);
  assert.deepEqual(withinBudgetRead.attempts, { verify: 1 });
  assert.deepEqual(withinBudgetRead.failures, [
    {
      step: "verify",
      reason: "the ledger check failed: L2 is still applied",
      gate: "ledger",
      cause: "L2 applied",
      attempt: 1,
      spent: 1,
    },
  ]);

  const spentRead = parseMistakeBudget(spent);
  assert.equal(spentRead.streak, 3);
  assert.equal(spentRead.spent, 3);
  assert.equal(remaining(spentRead), 0);
  assert.equal(canContinue(spentRead).code, "limit-reached");
  assert.deepEqual(
    spentRead.failures.map((failure) => [failure.step, failure.attempt, failure.spent]),
    [
      ["build", 1, 1],
      ["build", 2, 2],
      ["verify", 1, 3],
    ],
  );

  const repeatedRead = parseMistakeBudget(repeated);
  assert.equal(repeatedRead.streak, 2);
  assert.equal(remaining(repeatedRead), 1);
  assert.equal(canContinue(repeatedRead).code, "repeated-failure");
  assert.deepEqual(failedGates(repeatedRead), ["compile"]);
  assert.equal(lastFailure(repeatedRead)?.attempt, 2);
});

test("fixtures: the within-budget fixture continues with a failure and resets with a success", () => {
  const budget = withinBudget();
  const failed = recordFailure(budget, { step: "verify", reason: "the ledger check failed: L1 applied" });
  assert.equal(failed.streak, 2);
  assert.equal(failed.spent, 2);
  assert.equal(failed.failures[1]?.attempt, 2);
  assert.equal(canContinue(failed).ok, true);

  const reset = recordSuccess(budget);
  assert.equal(reset.streak, 0);
  assert.equal(remaining(reset), 3);
  assert.equal(canContinue(reset).ok, true);
});

// ---------------------------------------------------------------------------------------------
// 8. The JSON form
// ---------------------------------------------------------------------------------------------

test("json: the empty budget is the format name, version 1 and zeros", () => {
  assert.deepEqual(budgetToJson(createMistakeBudget()), {
    format: MISTAKE_BUDGET_FORMAT_NAME,
    version: MISTAKE_BUDGET_FORMAT_VERSION,
    limit: 3,
    escalateAfterRepeats: 2,
    spent: 0,
    streak: 0,
    attempts: [],
    failures: [],
  });
  assert.equal(MISTAKE_BUDGET_FORMAT_NAME, "setu-mistake-budget");
  assert.equal(MISTAKE_BUDGET_FORMAT_VERSION, 1);
});

test("json: a budget round-trips through the JSON form", () => {
  let budget = createMistakeBudget({ limit: 4, escalateAfterRepeats: 3 });
  budget = recordFailure(budget, {
    step: "verify",
    reason: "the compile gate failed: E4004 at 12:5",
    gate: "compile",
    cause: "E4004",
  });
  budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
  budget = recordFailure(budget, { step: "verify", reason: "tsc reported 1 error" });

  const json = budgetToJson(budget);
  assert.deepEqual(budgetFromJson(json), budget);
  assert.deepEqual(parseMistakeBudget(renderMistakeBudget(budget)), budget);

  // The JSON carries the attempt counts as an array sorted by step.
  assert.deepEqual(json.attempts, [
    { step: "build", attempts: 1 },
    { step: "verify", attempts: 2 },
  ]);
  // An absent gate or cause is null, so every record has the same six keys.
  assert.deepEqual(json.failures[1], {
    step: "build",
    reason: "tsc reported 2 errors",
    gate: null,
    cause: null,
    attempt: 1,
    spent: 2,
  });
});

test("json: the rendering is deterministic and ends in a newline", () => {
  const budget = spentBudget();
  const first = renderMistakeBudget(budget);
  assert.equal(renderMistakeBudget(budget), first);
  assert.equal(renderMistakeBudget(recordSuccess(budget)), renderMistakeBudget(recordSuccess(budget)));
  assert.ok(first.endsWith("}\n"));
  assert.equal(JSON.parse(first).format, MISTAKE_BUDGET_FORMAT_NAME);

  // The attempt counts are sorted by step name whatever order the steps were first seen in.
  const one = recordFailure(createMistakeBudget(), { step: "zebra", reason: "one" });
  const two = recordFailure(createMistakeBudget(), { step: "alpha", reason: "two" });
  const both = recordFailure(one, { step: "alpha", reason: "two" });
  assert.deepEqual(budgetToJson(both).attempts.map((entry) => entry.step), ["alpha", "zebra"]);
  assert.deepEqual(budgetToJson(two).attempts.map((entry) => entry.step), ["alpha"]);
});

test("json: a value that is not the JSON form is refused", () => {
  const good = budgetToJson(spentBudget());
  const patch = (changes: Record<string, unknown>): MistakeBudgetJson =>
    ({ ...good, ...changes }) as MistakeBudgetJson;

  throwsCode(() => budgetFromJson(null), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson([]), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson("a budget"), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson({}), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ format: "setu-ledger" })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ version: 2 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ limit: 0 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ limit: 2.5 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ escalateAfterRepeats: -1 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ spent: 2 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ streak: 4 })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ attempts: "verify" })), "BUDGET-BAD-JSON");
  throwsCode(() => budgetFromJson(patch({ failures: {} })), "BUDGET-BAD-JSON");
});

test("json: a failure record that breaks an invariant is refused", () => {
  const good = budgetToJson(spentBudget());
  const withFailures = (failures: unknown): MistakeBudgetJson =>
    ({ ...good, failures }) as MistakeBudgetJson;
  const first = good.failures[0];
  assert.ok(first !== undefined);

  // spent must count 1, 2, 3 in order.
  throwsCode(
    () => budgetFromJson(withFailures([{ ...first, spent: 2 }, good.failures[1], good.failures[2]])),
    "BUDGET-BAD-JSON",
  );
  // an attempt number above the total spent is impossible.
  throwsCode(
    () => budgetFromJson(withFailures([{ ...first, attempt: 9 }, good.failures[1], good.failures[2]])),
    "BUDGET-BAD-JSON",
  );
  // an empty reason or step is refused.
  throwsCode(
    () => budgetFromJson(withFailures([{ ...first, reason: "  " }, good.failures[1], good.failures[2]])),
    "BUDGET-BAD-JSON",
  );
  throwsCode(
    () => budgetFromJson(withFailures([{ ...first, step: "" }, good.failures[1], good.failures[2]])),
    "BUDGET-BAD-JSON",
  );
  // the gate and the cause are a string or null, never a number or a missing key.
  throwsCode(
    () => budgetFromJson(withFailures([{ ...first, gate: 7 }, good.failures[1], good.failures[2]])),
    "BUDGET-BAD-JSON",
  );
  throwsCode(() => budgetFromJson(withFailures([{ ...first, cause: undefined }, good.failures[1], good.failures[2]])), "BUDGET-BAD-JSON");
  // an attempt count of 0 or a step listed twice is refused.
  throwsCode(() => budgetFromJson({ ...good, attempts: [{ step: "build", attempts: 0 }] }), "BUDGET-BAD-JSON");
  throwsCode(
    () =>
      budgetFromJson({
        ...good,
        attempts: [
          { step: "build", attempts: 2 },
          { step: "build", attempts: 1 },
        ],
      }),
    "BUDGET-BAD-JSON",
  );
});

test("json: text that is not JSON is a BUDGET-BAD-JSON error, not a crash", () => {
  const error = throwsCode(() => parseMistakeBudget("{ not json"), "BUDGET-BAD-JSON");
  assert.match(error.message, /^BUDGET-BAD-JSON: the text is not JSON/);
  throwsCode(() => parseMistakeBudget("null"), "BUDGET-BAD-JSON");
  throwsCode(() => parseMistakeBudget(""), "BUDGET-BAD-JSON");
});

// ---------------------------------------------------------------------------------------------
// 9. Purity
// ---------------------------------------------------------------------------------------------

test("purity: no call modifies the budget it was given", () => {
  const budget = createMistakeBudget({ limit: 3 });
  const snapshot = structuredClone(budget);

  const failed = recordFailure(budget, { step: "verify", reason: "one", gate: "compile", cause: "E4004" });
  const reset = recordSuccess(failed);

  assert.deepEqual(budget, snapshot);
  assert.deepEqual(failed.failures.length, 1);
  assert.deepEqual(reset.failures.length, 1);
  assert.deepEqual(structuredClone(reset), reset);

  // The two budgets share no array or record object: changing what a caller holds cannot reach
  // back into the budget it came from.
  assert.notEqual(failed.failures, budget.failures);
  assert.notEqual(failed.attempts, budget.attempts);
  // A success keeps the history it was given: the same frozen-in-practice array, not a copy.
  assert.equal(reset.failures, failed.failures);
});

test("purity: the same calls always give the same answer", () => {
  const run = (): { budget: MistakeBudget; verdict: ReturnType<typeof canContinue>; json: string } => {
    let budget = createMistakeBudget({ limit: 4 });
    budget = recordFailure(budget, { step: "build", reason: "tsc reported 2 errors" });
    budget = recordFailure(budget, {
      step: "verify",
      reason: "3 affected tests are red",
      gate: "tests",
      cause: "tests red",
    });
    budget = recordFailure(budget, {
      step: "verify",
      reason: "3 affected tests are red",
      gate: "tests",
      cause: "tests red",
    });
    return { budget, verdict: canContinue(budget), json: renderMistakeBudget(budget) };
  };
  const first = run();
  const second = run();
  assert.deepEqual(first, second);
  assert.equal(first.verdict.code, "repeated-failure");
  assert.equal(first.json, second.json);
});
