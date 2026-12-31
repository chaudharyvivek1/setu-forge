/** Setu compiler — the mistake budget: counter and stop rule (WP-123).
 *
 * Plan: LONG-024 / `11-long-tasks/mistake-budget.md` — "A mistake budget is the number of failed
 * gates a task may spend before it stops and asks for help: three is the default. It is not a
 * target; it is a stop rule." and "When the budget is spent, the task stops with a report: the
 * failed gates, the diff so far, the ledger state and the assumption log." LONG-030 /
 * `11-long-tasks/recovery-playbook.md` — "If the same gate fails twice on the same cause, spend a
 * mistake-budget unit and escalate."
 * Work package: WP-123 (Mistake budget: counter and stop rule).
 *
 * ## The model
 *
 * A budget, `MistakeBudget`, is one small immutable record:
 *
 *     { limit, escalateAfterRepeats, spent, streak, attempts, failures }
 *
 *   - `limit`                — the number of failed attempts a task may spend before it stops;
 *                              3 by default (LONG-024), a positive integer.
 *   - `escalateAfterRepeats` — how many times the *same gate* may fail on the *same cause* in one
 *                              streak before the task escalates; 2 by default (LONG-030), 0 turns
 *                              the rule off.
 *   - `spent`                — every failure ever recorded against this budget. It is a lifetime
 *                              count for the report and is never reset: the budget is what the
 *                              task has spent, not what it has spent lately.
 *   - `streak`               — the *counter*: consecutive failures since the last success. This is
 *                              the number the stop rule reads, and `recordSuccess` resets it.
 *   - `attempts`             — the per-step attempt counter: the number of failures recorded at
 *                              each step since the last success. It numbers the attempts
 *                              (`attempt: 1, 2, 3`) and is reset by `recordSuccess` as well.
 *   - `failures`             — the record of the failures, oldest first: what failed, at which
 *                              step, on which attempt. It is kept across a success because the
 *                              handoff report (LONG-024) is written from it.
 *
 * ## The stop rule
 *
 * `canContinue(budget)` is the stop rule and answers `{ ok, code, reason }`. It stops in two
 * cases, checked in this order:
 *
 *   1. `limit-reached` — the streak has reached the limit: `streak >= limit`. Stop and hand off.
 *   2. `repeated-failure` — the last `escalateAfterRepeats` failures in the streak are the same
 *      gate on the same cause. Escalate now rather than spend the rest of the budget on a loop
 *      (LONG-030 step 5). A failure with no gate or no cause never triggers this rule: only a
 *      named gate on a named cause is a repeat.
 *
 * Otherwise the answer is `ok: true` with a reason that says how much of the budget is left.
 *
 * The stop rule does not latch. A budget that is over the limit becomes continue-able again only
 * through `recordSuccess`, which is what "a success resets the count" means: the counter is the
 * streak, and the success is the evidence that the task is moving again. Stopping the task is the
 * caller's action; this module answers the question, it does not halt anything.
 *
 * ## Purity
 *
 * Every function is pure and deterministic. Nothing here reads a clock, a file or a random
 * source, no function mutates its argument — `recordFailure` and `recordSuccess` return a new
 * budget and leave the old one alone — and the same budget and the same input always give the
 * same answer. That is what lets a budget be written into a checkpoint and read back at a step
 * boundary without the answer changing.
 *
 *     let budget = createMistakeBudget({ limit: 3 });
 *     budget = recordFailure(budget, { step: "verify", reason: "the ledger check failed",
 *                                      gate: "ledger", cause: "L2 applied" });
 *     const verdict = canContinue(budget);       // { ok: true, ... }
 *     if (!verdict.ok) stopTask(verdict.reason); // the stop rule
 *     budget = recordSuccess(budget);            // the counter goes back to 0
 *
 * ## The JSON form
 *
 * The budget as one object, so a checkpoint can hold it:
 *
 *     {
 *       "format": "setu-mistake-budget",
 *       "version": 1,
 *       "limit": 3,
 *       "escalateAfterRepeats": 2,
 *       "spent": 1,
 *       "streak": 1,
 *       "attempts": [{ "step": "verify", "attempts": 1 }],
 *       "failures": [
 *         { "step": "verify", "reason": "the ledger check failed", "gate": "ledger",
 *           "cause": "L2 applied", "attempt": 1, "spent": 1 }
 *       ]
 *     }
 *
 * `attempts` is an array sorted by step name so the JSON bytes are deterministic whatever order
 * the steps were first seen in. An absent gate or cause is `null`, not a missing key, so every
 * record in the JSON has the same six keys.
 */

/** The value of the JSON `format` key: what makes a JSON object a mistake budget. */
export const MISTAKE_BUDGET_FORMAT_NAME = "setu-mistake-budget";

/** The version of the JSON form. Bumped only for a breaking change to the shape. */
export const MISTAKE_BUDGET_FORMAT_VERSION = 1;

/** The default limit: "three is the default" (LONG-024). */
export const DEFAULT_MISTAKE_BUDGET_LIMIT = 3;

/** The default repeat threshold: "the same gate fails twice on the same cause" (LONG-030). */
export const DEFAULT_ESCALATE_AFTER_REPEATS = 2;

/** Why the stop rule stopped, or `"within-budget"` when it did not. */
export type StopCode = "limit-reached" | "repeated-failure" | "within-budget";

/** A failure to build, record into or read a mistake budget, carrying a stable code and the fix. */
export class MistakeBudgetError extends Error {
  /** The stable code: `BUDGET-BAD-LIMIT`, `BUDGET-BAD-STEP`, `BUDGET-BAD-REASON`,
   *  `BUDGET-BAD-GATE`, `BUDGET-BAD-CAUSE`, `BUDGET-BAD-JSON`. */
  readonly code: string;
  /** The fix: what to pass instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string) {
    super(`${code}: ${message} (fix: ${fix})`);
    this.name = "MistakeBudgetError";
    this.code = code;
    this.fix = fix;
  }
}

/** One recorded failure: what failed, at which step, on which attempt.
 *
 *  `attempt` is the number of failures at that step since the last success — the first failure at
 *  a step is attempt 1 — and `spent` is the total the budget had spent after this failure, so the
 *  record says both "third try at this step" and "fourth unit of the budget". */
export interface FailureRecord {
  /** The step the failure happened at, e.g. `"verify"` or `"3"`. */
  readonly step: string;
  /** Why it failed, in a sentence a human can read in the handoff report. */
  readonly reason: string;
  /** The gate that failed (`"compile"`, `"ledger"`, ...), or `null` when the failure names none. */
  readonly gate: string | null;
  /** The cause the failure is attributed to, or `null`. Two failures are a repeat only when both
   *  the gate and the cause are named and equal. */
  readonly cause: string | null;
  /** The 1-based attempt number at this step since the last success. */
  readonly attempt: number;
  /** The units the budget had spent after this failure: 1 for the first failure recorded. */
  readonly spent: number;
}

/** What a caller hands `recordFailure`: the step, the reason, and optionally the gate and cause. */
export interface FailureInput {
  /** The step the failure happened at. Non-empty. */
  readonly step: string;
  /** Why it failed. Non-empty. */
  readonly reason: string;
  /** The gate that failed, when the failure is a gate's. Non-empty when given. */
  readonly gate?: string;
  /** The cause the failure is attributed to, when known. Non-empty when given. */
  readonly cause?: string;
}

/** The mistake budget: the counter, the limit and the record of the failures. */
export interface MistakeBudget {
  /** The number of failed attempts a task may spend before it stops. At least 1. */
  readonly limit: number;
  /** How many failures of the same gate on the same cause in one streak escalate; 0 turns the
   *  rule off. */
  readonly escalateAfterRepeats: number;
  /** Every failure ever recorded against this budget. Never reset. */
  readonly spent: number;
  /** Consecutive failures since the last success: the counter the stop rule reads. */
  readonly streak: number;
  /** Failures recorded at each step since the last success, keyed by step name. A step with no
   *  failures in the current streak is absent. */
  readonly attempts: Readonly<Record<string, number>>;
  /** Every recorded failure, oldest first. Kept across a success for the handoff report. */
  readonly failures: readonly FailureRecord[];
}

/** The options of `createMistakeBudget`. Every field has a default, so `{}` is a valid budget. */
export interface MistakeBudgetOptions {
  /** The limit: a positive integer. Defaults to 3 (LONG-024). */
  readonly limit?: number;
  /** The repeat threshold: an integer of 0 or more; 0 turns the rule off. Defaults to 2. */
  readonly escalateAfterRepeats?: number;
}

/** The answer of the stop rule: whether the task may continue, why, and which rule decided it. */
export interface ContinueDecision {
  /** True when the task may continue. */
  readonly ok: boolean;
  /** The rule that decided: `"within-budget"`, `"limit-reached"` or `"repeated-failure"`. */
  readonly code: StopCode;
  /** One sentence for a human: how much of the budget is left, or what to stop and do. */
  readonly reason: string;
}

/** One failure as the JSON form holds it: the same six keys, an absent gate or cause as `null`. */
export interface FailureRecordJson {
  readonly step: string;
  readonly reason: string;
  readonly gate: string | null;
  readonly cause: string | null;
  readonly attempt: number;
  readonly spent: number;
}

/** One step's attempt count as the JSON form holds it. */
export interface AttemptCountJson {
  readonly step: string;
  readonly attempts: number;
}

/** The budget as the JSON form holds it. */
export interface MistakeBudgetJson {
  readonly format: string;
  readonly version: number;
  readonly limit: number;
  readonly escalateAfterRepeats: number;
  readonly spent: number;
  readonly streak: number;
  readonly attempts: readonly AttemptCountJson[];
  readonly failures: readonly FailureRecordJson[];
}

/** A positive integer, or `BUDGET-BAD-LIMIT`. */
function requireLimit(value: number, code: string, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new MistakeBudgetError(
      code,
      `${what} must be a positive integer, got ${String(value)}`,
      "pass an integer of at least 1",
    );
  }
  return value;
}

/** A non-negative integer, or the given code. */
function requireNonNegativeInteger(value: number, code: string, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new MistakeBudgetError(
      code,
      `${what} must be a non-negative integer, got ${String(value)}`,
      "pass an integer of 0 or more",
    );
  }
  return value;
}

/** A non-empty string, or the given code. The text is kept verbatim: nothing is trimmed, because
 *  the record is what the caller said. */
function requireText(value: unknown, code: string, what: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new MistakeBudgetError(
      code,
      `${what} must be a non-empty string, got ${JSON.stringify(value)}`,
      `pass a non-empty string for ${what}`,
    );
  }
  return value;
}

/** The attempt count recorded at one step of a budget, 0 when the step has none in this streak. */
export function attemptsAt(budget: MistakeBudget, step: string): number {
  return Object.hasOwn(budget.attempts, step) ? (budget.attempts[step] ?? 0) : 0;
}

/** Create an empty budget: nothing spent, no streak, no failures.
 *
 *  The limit defaults to 3 (LONG-024) and the repeat threshold to 2 (LONG-030). A limit that is
 *  not a positive integer, or a threshold that is not a non-negative integer, is a
 *  `MistakeBudgetError`. */
export function createMistakeBudget(options: MistakeBudgetOptions = {}): MistakeBudget {
  const limit =
    options.limit === undefined
      ? DEFAULT_MISTAKE_BUDGET_LIMIT
      : requireLimit(options.limit, "BUDGET-BAD-LIMIT", "the mistake budget limit");
  const escalateAfterRepeats =
    options.escalateAfterRepeats === undefined
      ? DEFAULT_ESCALATE_AFTER_REPEATS
      : requireNonNegativeInteger(
          options.escalateAfterRepeats,
          "BUDGET-BAD-REPEAT",
          "the repeat threshold",
        );
  return {
    limit,
    escalateAfterRepeats,
    spent: 0,
    streak: 0,
    attempts: {},
    failures: [],
  };
}

/** Record one failed attempt and answer the new budget.
 *
 *  The streak goes up by one, the total spent goes up by one, and the step's attempt number is
 *  the count of failures at that step since the last success plus one. The failure is appended to
 *  `failures` with its reason, its step, its attempt number and the total spent. The budget given
 *  is not modified.
 *
 *  A failure with an empty step or reason, or an empty gate or cause when one is given, is a
 *  `MistakeBudgetError`; nothing is recorded. */
export function recordFailure(budget: MistakeBudget, failure: FailureInput): MistakeBudget {
  const step = requireText(failure.step, "BUDGET-BAD-STEP", "the step");
  const reason = requireText(failure.reason, "BUDGET-BAD-REASON", "the reason");
  const gate =
    failure.gate === undefined ? null : requireText(failure.gate, "BUDGET-BAD-GATE", "the gate");
  const cause =
    failure.cause === undefined
      ? null
      : requireText(failure.cause, "BUDGET-BAD-CAUSE", "the cause");

  const attempt = attemptsAt(budget, step) + 1;
  const spent = budget.spent + 1;
  const record: FailureRecord = { step, reason, gate, cause, attempt, spent };

  return {
    limit: budget.limit,
    escalateAfterRepeats: budget.escalateAfterRepeats,
    spent,
    streak: budget.streak + 1,
    attempts: { ...budget.attempts, [step]: attempt },
    failures: [...budget.failures, record],
  };
}

/** Record a success and answer the new budget: the counter goes back to 0.
 *
 *  The streak and every step's attempt count are reset, because a success is the evidence that
 *  the task is moving again. The total spent and the record of the failures are kept: what the
 *  task has spent and what failed do not unhappen, and the handoff report is written from them.
 *  The budget given is not modified. */
export function recordSuccess(budget: MistakeBudget): MistakeBudget {
  return {
    limit: budget.limit,
    escalateAfterRepeats: budget.escalateAfterRepeats,
    spent: budget.spent,
    streak: 0,
    attempts: {},
    failures: budget.failures,
  };
}

/** The trailing run of failures on one gate and one cause, within the current streak.
 *  `null` when the streak is empty, or when its last failure names no gate or no cause. */
function trailingRepeat(
  budget: MistakeBudget,
): { readonly gate: string; readonly cause: string; readonly count: number } | null {
  if (budget.streak === 0 || budget.failures.length === 0) return null;
  const tail = budget.failures.slice(-budget.streak);
  const last = tail[tail.length - 1];
  if (last === undefined || last.gate === null || last.cause === null) return null;
  let count = 0;
  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const failure = tail[i];
    if (failure === undefined) break;
    if (failure.gate !== last.gate || failure.cause !== last.cause) break;
    count += 1;
  }
  return { gate: last.gate, cause: last.cause, count };
}

/** The units of the budget left before the limit is reached: `limit - streak`, never below 0.
 *  A success resets it to the full limit. */
export function remaining(budget: MistakeBudget): number {
  return Math.max(0, budget.limit - budget.streak);
}

/** The stop rule: may the task continue, and if not, why not.
 *
 *  Stops when the streak has reached the limit (`limit-reached`: stop and hand off), or when the
 *  same gate has failed on the same cause `escalateAfterRepeats` times in a row within the streak
 *  (`repeated-failure`: escalate). Otherwise `ok: true` with the units left. */
export function canContinue(budget: MistakeBudget): ContinueDecision {
  const last = budget.failures[budget.failures.length - 1];

  if (budget.streak >= budget.limit) {
    const where = last === undefined ? "" : `, last at step "${last.step}": ${last.reason}`;
    return {
      ok: false,
      code: "limit-reached",
      reason:
        `mistake budget spent: ${budget.streak} failed attempts at limit ${budget.limit}` +
        `${where}; stop and hand off`,
    };
  }

  if (budget.escalateAfterRepeats > 0) {
    const repeat = trailingRepeat(budget);
    if (repeat !== null && repeat.count >= budget.escalateAfterRepeats) {
      const where = last === undefined ? "" : `, at step "${last.step}"`;
      return {
        ok: false,
        code: "repeated-failure",
        reason:
          `repeated failure: the gate "${repeat.gate}" failed ${repeat.count} times on the same ` +
          `cause "${repeat.cause}"${where}; escalate`,
      };
    }
  }

  return {
    ok: true,
    code: "within-budget",
    reason:
      `${budget.streak} of ${budget.limit} failed attempts spent, ` +
      `${remaining(budget)} remaining`,
  };
}

/** The failures recorded at one step, oldest first. */
export function failuresAtStep(budget: MistakeBudget, step: string): readonly FailureRecord[] {
  return budget.failures.filter((failure) => failure.step === step);
}

/** The most recent failure, or `null` when none was recorded. */
export function lastFailure(budget: MistakeBudget): FailureRecord | null {
  const last = budget.failures[budget.failures.length - 1];
  return last === undefined ? null : last;
}

/** The distinct gates that failed, in the order they first failed: the "failed gates" list the
 *  handoff report of LONG-024 starts with. A failure that names no gate contributes nothing. */
export function failedGates(budget: MistakeBudget): readonly string[] {
  const seen = new Set<string>();
  const gates: string[] = [];
  for (const failure of budget.failures) {
    if (failure.gate === null || seen.has(failure.gate)) continue;
    seen.add(failure.gate);
    gates.push(failure.gate);
  }
  return gates;
}

/** The budget as the JSON form: the same data, the attempt counts as an array sorted by step. */
export function budgetToJson(budget: MistakeBudget): MistakeBudgetJson {
  const attempts: AttemptCountJson[] = Object.keys(budget.attempts)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((step) => ({ step, attempts: attemptsAt(budget, step) }));
  const failures: FailureRecordJson[] = budget.failures.map((failure) => ({
    step: failure.step,
    reason: failure.reason,
    gate: failure.gate,
    cause: failure.cause,
    attempt: failure.attempt,
    spent: failure.spent,
  }));
  return {
    format: MISTAKE_BUDGET_FORMAT_NAME,
    version: MISTAKE_BUDGET_FORMAT_VERSION,
    limit: budget.limit,
    escalateAfterRepeats: budget.escalateAfterRepeats,
    spent: budget.spent,
    streak: budget.streak,
    attempts,
    failures,
  };
}

/** The budget as JSON text: two-space indent and a trailing newline, so a file of it is stable. */
export function renderMistakeBudget(budget: MistakeBudget): string {
  return `${JSON.stringify(budgetToJson(budget), null, 2)}\n`;
}

/** A JSON value as an object, or `BUDGET-BAD-JSON`. */
function requireObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `${what} must be an object, got ${JSON.stringify(value)}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  return value as Record<string, unknown>;
}

/** A JSON value as an array, or `BUDGET-BAD-JSON`. */
function requireArray(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `${what} must be an array, got ${JSON.stringify(value)}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  return value as readonly unknown[];
}

/** A JSON value as an integer at least `min`, or `BUDGET-BAD-JSON`. */
function requireInteger(value: unknown, min: number, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `${what} must be an integer of at least ${min}, got ${JSON.stringify(value)}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  return value;
}

/** A JSON value as a string or `null`, or `BUDGET-BAD-JSON`. */
function requireNullableText(value: unknown, what: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `${what} must be a non-empty string or null, got ${JSON.stringify(value)}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  return value;
}

/** Read a budget from the JSON form, checking the shape and the invariants a budget must hold.
 *
 *  The invariants: the format name and version are the ones this module writes; `spent` is the
 *  number of failures and each failure's `spent` is its 1-based place in the list; `streak` is at
 *  most `spent`; every attempt number is at least 1 and at most `spent`; every step in `attempts`
 *  has a count of at least 1 and no step appears twice. Anything else is `BUDGET-BAD-JSON`. */
export function budgetFromJson(value: unknown): MistakeBudget {
  const json = requireObject(value, "the mistake budget");

  if (json["format"] !== MISTAKE_BUDGET_FORMAT_NAME) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `the format must be "${MISTAKE_BUDGET_FORMAT_NAME}", got ${JSON.stringify(json["format"])}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  if (json["version"] !== MISTAKE_BUDGET_FORMAT_VERSION) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `the version must be ${MISTAKE_BUDGET_FORMAT_VERSION}, got ${JSON.stringify(json["version"])}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }

  const limit = requireInteger(json["limit"], 1, "limit");
  const escalateAfterRepeats = requireInteger(json["escalateAfterRepeats"], 0, "escalateAfterRepeats");
  const spent = requireInteger(json["spent"], 0, "spent");
  const streak = requireInteger(json["streak"], 0, "streak");

  const failures: FailureRecord[] = [];
  const rawFailures = requireArray(json["failures"], "failures");
  for (const [index, raw] of rawFailures.entries()) {
    const failure = requireObject(raw, `failure ${index + 1}`);
    const record: FailureRecord = {
      step: requireText(failure["step"], "BUDGET-BAD-JSON", `the step of failure ${index + 1}`),
      reason: requireText(failure["reason"], "BUDGET-BAD-JSON", `the reason of failure ${index + 1}`),
      gate: requireNullableText(failure["gate"], `the gate of failure ${index + 1}`),
      cause: requireNullableText(failure["cause"], `the cause of failure ${index + 1}`),
      attempt: requireInteger(failure["attempt"], 1, `the attempt of failure ${index + 1}`),
      spent: requireInteger(failure["spent"], 1, `the spent of failure ${index + 1}`),
    };
    if (record.spent !== index + 1) {
      throw new MistakeBudgetError(
        "BUDGET-BAD-JSON",
        `failure ${index + 1} says spent ${record.spent}, but it is failure ${index + 1}`,
        "renumber the failures so spent counts 1, 2, 3, ... in order",
      );
    }
    failures.push(record);
  }

  if (spent !== failures.length) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `spent is ${spent}, but there are ${failures.length} failures`,
      "set spent to the number of failures",
    );
  }
  if (streak > spent) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `streak is ${streak}, but only ${spent} failures were spent`,
      "set streak to at most the number of failures",
    );
  }
  for (const failure of failures) {
    if (failure.attempt > spent) {
      throw new MistakeBudgetError(
        "BUDGET-BAD-JSON",
        `failure at step "${failure.step}" is attempt ${failure.attempt}, above spent ${spent}`,
        "set attempt to the number of failures at that step since the last success",
      );
    }
  }

  const attempts: Record<string, number> = {};
  for (const raw of requireArray(json["attempts"], "attempts")) {
    const entry = requireObject(raw, "an attempt count");
    const step = requireText(entry["step"], "BUDGET-BAD-JSON", "the step of an attempt count");
    const count = requireInteger(entry["attempts"], 1, `the attempts of step "${step}"`);
    if (Object.hasOwn(attempts, step)) {
      throw new MistakeBudgetError(
        "BUDGET-BAD-JSON",
        `step "${step}" appears twice in attempts`,
        "list each step once",
      );
    }
    attempts[step] = count;
  }

  return { limit, escalateAfterRepeats, spent, streak, attempts, failures };
}

/** Read a budget from JSON text: `budgetFromJson(JSON.parse(text))`, with a `BUDGET-BAD-JSON`
 *  error for text that is not JSON at all. */
export function parseMistakeBudget(text: string): MistakeBudget {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    throw new MistakeBudgetError(
      "BUDGET-BAD-JSON",
      `the text is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      "read the budget from the JSON form written by renderMistakeBudget",
    );
  }
  return budgetFromJson(value);
}
