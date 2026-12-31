/** WP-116 acceptance test — the assumption log: record, expiry and re-check.
 *
 * Plan: LONG-017 / 11-long-tasks/assumption-log.md — "One record per assumption: the statement,
 * where it came from, the step that created it, the changes that would invalidate it, and the
 * check that confirms it. An entry is re-checked when its expiry triggers, and it is deleted when
 * the task ends: an assumption that outlives its task is a fact, and facts belong in the project
 * memory store, not in a task log." LONG-004 / 11-long-tasks/stale-assumptions.md — "When a file
 * in the expiry set changes, the entry is marked stale and the agent must re-check it before
 * relying on it again." LONG-018 / 11-long-tasks/invariant-recheck.md — the cheap re-check at a
 * step boundary.
 * Work package: WP-116 (Assumption log: record, expiry and re-check).
 *
 * The acceptance test `assumptions: record, expiry and re-check` drives the module over the
 * fixture in `tests/fixtures/assumptions/`: an assumption is recorded and is `open`; at its expiry
 * step it is due, `expireAssumptions` moves it to `expired`, and a re-check marks it `held` or
 * `refuted`; a file in the entry's invalidator set changing expires it as well.
 *
 * Sections of the test:
 *   1. "assumptions: record, expiry and re-check" — the acceptance test;
 *   2. the fixture: a real log reads, validates clean and re-renders to its own bytes;
 *   3. recording: the entry a record makes, and every input it refuses;
 *   4. expiry and what is due at a step;
 *   5. invalidation by a changed file;
 *   6. the re-check: held, refuted, early, terminal, and the errors;
 *   7. running the check: `runRecheck` and `recheckDue`;
 *   8. relying on an assumption, and the entries that outlive the task;
 *   9. validate: every problem it reports;
 *  10. the JSON form: round trip, determinism, and the values it refuses;
 *  11. purity: no input is modified and every call is deterministic.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ASSUMPTIONS_FORMAT_NAME,
  ASSUMPTIONS_FORMAT_VERSION,
  ASSUMPTION_STATUSES,
  AssumptionError,
  assumptionsDue,
  assumptionsFromJson,
  assumptionsOutlivingTask,
  assumptionsToJson,
  canRelyOn,
  emptyAssumptionLog,
  expireAssumptions,
  findAssumption,
  invalidateAssumptions,
  isAssumptionDue,
  isAssumptionStatus,
  isLiveStatus,
  isValidAssumptionId,
  normalizeAssumptionPath,
  parseAssumptions,
  recheckAssumption,
  recheckDue,
  recordAssumption,
  renderAssumptions,
  runRecheck,
  validateAssumptions,
  type AssumptionEntry,
  type AssumptionLog,
  type NewAssumption,
} from "../../process/assumptions/log.js";

/** The compiled test runs from dist/tests/assumptions, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "assumptions");

/** Read one fixture of `tests/fixtures/assumptions/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const LOG_TEXT = fixture("wp-116.assumptions.json");
const DUPLICATE_TEXT = fixture("wp-116.duplicate.assumptions.json");

/** The overrides of a test input: a key given as `undefined` means the field is left out, which
 *  under `exactOptionalPropertyTypes` a plain `Partial<NewAssumption>` cannot say. */
type InputOverrides = { [K in keyof NewAssumption]?: NewAssumption[K] | undefined };

/** The input of a recorded assumption: `A1` on `src/a.ts` line 12, recorded at step 1, due at 4. */
function input(overrides: InputOverrides = {}): NewAssumption {
  const base: NewAssumption = {
    id: "A1",
    statement: "the field is nullable",
    evidence: { kind: "file", file: "src/a.ts", line: 12 },
    recordedAtStep: 1,
    expiresIn: 3,
  };
  return { ...base, ...overrides } as NewAssumption;
}

/** A log with one recorded assumption. */
function oneLog(overrides: InputOverrides = {}): AssumptionLog {
  return recordAssumption(emptyAssumptionLog(), input(overrides));
}

/** A copy of `value` without the named keys. */
function without<T extends object>(value: T, ...keys: readonly string[]): T {
  const copy: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of keys) delete copy[key];
  return copy as T;
}

/** The entry with this id, asserting the log has one. */
function entryOf(log: AssumptionLog, id: string): AssumptionEntry {
  const entry = findAssumption(log, id);
  assert.notEqual(entry, undefined, `the log has no entry ${id}`);
  return entry as AssumptionEntry;
}

/** The ids of the entries a call returned, in order. */
function ids(entries: readonly AssumptionEntry[]): string[] {
  return entries.map((entry) => entry.id);
}

/** Assert that `fn` throws an `AssumptionError` with this code, and return it. */
function assertThrowsCode(fn: () => unknown, code: string): AssumptionError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof AssumptionError, `expected an AssumptionError with ${code}, got ${String(caught)}`);
  const error = caught as AssumptionError;
  assert.equal(error.code, code);
  assert.ok(error.message.includes(code), `the message names the code: ${error.message}`);
  assert.ok(error.message.includes("fix:"), `the message carries the fix: ${error.message}`);
  return error;
}

/* ---------------------------------------------------------------------------------------------
 * 1. The acceptance test.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: record, expiry and re-check", () => {
  // Recording an assumption makes it open, with the expiry its lifetime names.
  const recorded = recordAssumption(emptyAssumptionLog(), input({ id: "A1", expiresIn: 3 }));
  const a1 = entryOf(recorded, "A1");
  assert.equal(a1.status, "open");
  assert.equal(a1.recordedAtStep, 1);
  assert.equal(a1.expiresAtStep, 4, "three steps after the step it was recorded at");
  assert.deepEqual(a1.evidence, { kind: "file", file: "src/a.ts", line: 12 });

  // Before the expiry step nothing is due and the task may rely on the assumption.
  assert.deepEqual(ids(assumptionsDue(recorded, 3)), []);
  assert.equal(canRelyOn(recorded, "A1", 3), true);

  // At the expiry step it is due, and expiring it moves it to expired.
  assert.deepEqual(ids(assumptionsDue(recorded, 4)), ["A1"]);
  const expired = expireAssumptions(recorded, 4);
  const expiredA1 = entryOf(expired, "A1");
  assert.equal(expiredA1.status, "expired");
  assert.equal(expiredA1.expiredAtStep, 4);
  assert.deepEqual(ids(assumptionsDue(expired, 4)), ["A1"], "an expired entry stays due until it is re-checked");
  assert.equal(canRelyOn(expired, "A1", 4), false, "an expired entry is not reliable");

  // A re-check marks it held: the expiry is re-armed to the same lifetime from the re-check step.
  const held = recheckAssumption(expired, "A1", 4, { status: "held", note: "still nullable" });
  const heldA1 = entryOf(held, "A1");
  assert.equal(heldA1.status, "held");
  assert.equal(heldA1.recheckedAtStep, 4);
  assert.equal(heldA1.expiresAtStep, 7, "the lifetime is three steps, measured from the re-check");
  assert.equal(heldA1.note, "still nullable");
  assert.equal(heldA1.expiredAtStep, undefined, "a held entry is no longer expired");
  assert.deepEqual(ids(assumptionsDue(held, 4)), [], "held at its own step: not due");
  assert.deepEqual(ids(assumptionsDue(held, 7)), ["A1"], "due again at the re-armed expiry");
  assert.equal(canRelyOn(held, "A1", 6), true);

  // A re-check marks it refuted: terminal, never due again.
  const refuted = recheckAssumption(expired, "A1", 4, { status: "refuted" });
  const refutedA1 = entryOf(refuted, "A1");
  assert.equal(refutedA1.status, "refuted");
  assert.equal(refutedA1.recheckedAtStep, 4);
  assert.deepEqual(ids(assumptionsDue(refuted, 4)), []);
  assert.deepEqual(ids(assumptionsDue(refuted, 1000)), [], "a refuted entry is never due");
  assert.equal(canRelyOn(refuted, "A1", 4), false);
  assertThrowsCode(() => recheckAssumption(refuted, "A1", 5, { status: "held" }), "ASSUMPTION-REFUTED");

  // A re-check by running the check: true holds it, false refutes it.
  const ranHeld = runRecheck(expired, "A1", 4, (entry) => entry.id === "A1");
  assert.equal(entryOf(ranHeld, "A1").status, "held");
  const ranRefuted = runRecheck(expired, "A1", 4, () => false);
  assert.equal(entryOf(ranRefuted, "A1").status, "refuted");

  // A file in the invalidator set changing expires the entry before its expiry step.
  const watched = recordAssumption(emptyAssumptionLog(), input({ id: "A2", expiresIn: 10, invalidatedBy: ["src/a.ts"] }));
  assert.deepEqual(ids(assumptionsDue(watched, 2)), [], "not due before the change");
  const invalidated = invalidateAssumptions(watched, ["src/a.ts"], 2);
  assert.equal(entryOf(invalidated, "A2").status, "expired");
  assert.equal(entryOf(invalidated, "A2").expiredAtStep, 2);
  assert.deepEqual(ids(assumptionsDue(invalidated, 2)), ["A2"]);
});

/* ---------------------------------------------------------------------------------------------
 * 2. The fixture.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: the fixture log reads, validates clean and re-renders to its own bytes", () => {
  const log = parseAssumptions(LOG_TEXT);
  assert.deepEqual(validateAssumptions(log), [], "the fixture log is well formed");
  assert.equal(renderAssumptions(log), LOG_TEXT, "the text form round-trips byte for byte");
  assert.deepEqual(ids(log.entries), ["A1", "A2", "A3", "A4"], "the entries are in recording order");
  assert.deepEqual(
    log.entries.map((entry) => entry.status),
    ["held", "expired", "expired", "refuted"],
    "the fixture covers every status but open",
  );

  const a1 = entryOf(log, "A1");
  assert.equal(a1.recordedAtStep, 1);
  assert.equal(a1.expiresAtStep, 7, "re-checked held at step 4, so the expiry re-armed to 7");
  assert.equal(a1.recheckedAtStep, 4);
  assert.equal(a1.expiredAtStep, undefined);

  const a2 = entryOf(log, "A2");
  assert.deepEqual(a2.evidence, { kind: "check", check: "npm test" });
  assert.deepEqual(a2.invalidatedBy, ["process/ledger/writer.ts"]);
  assert.equal(a2.expiredAtStep, 5, "expired by the change at step 5, before its expiry step 7");
  assert.equal(a2.note, "887 tests at commit 1903d03");

  const a3 = entryOf(log, "A3");
  assert.equal(a3.status, "expired");
  assert.equal(a3.expiredAtStep, 4, "expired by its own expiry step");

  const a4 = entryOf(log, "A4");
  assert.equal(a4.status, "refuted");
  assert.equal(a4.recheckedAtStep, 3);

  // What the fixture has due at step 5: the two expired entries, and nothing else.
  assert.deepEqual(ids(assumptionsDue(log, 5)), ["A2", "A3"]);
  // What outlives the task: the entry a re-check held.
  assert.deepEqual(ids(assumptionsOutlivingTask(log)), ["A1"]);
  // A2 is expired although its expiry step is 7, so the step alone does not make it reliable.
  assert.equal(canRelyOn(log, "A2", 6), false);
  assert.equal(canRelyOn(log, "A3", 4), false);
  assert.equal(canRelyOn(log, "A4", 3), false);
  assert.equal(canRelyOn(log, "A1", 6), true);
});

/* ---------------------------------------------------------------------------------------------
 * 3. Recording.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: recording makes an entry with the evidence, step and expiry it was given", () => {
  const log = oneLog();
  const entry = entryOf(log, "A1");
  assert.deepEqual(entry, {
    id: "A1",
    statement: "the field is nullable",
    evidence: { kind: "file", file: "src/a.ts", line: 12 },
    recordedAtStep: 1,
    expiresAtStep: 4,
    status: "open",
  });
  assert.equal(log.entries.length, 1);
});

test("assumptions: recording keeps the order, the statement trimmed and the optional fields only when given", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", statement: "  padded  ", expiresIn: undefined, expiresAtStep: undefined }));
  log = recordAssumption(log, input({ id: "A2", evidence: { kind: "check", check: "npm run typecheck" }, expiresIn: undefined, expiresAtStep: 9, note: "  a remark  " }));
  assert.deepEqual(ids(log.entries), ["A1", "A2"]);
  const a1 = entryOf(log, "A1");
  assert.equal(a1.statement, "padded");
  assert.equal(a1.expiresAtStep, undefined, "no expiry given, no expiry recorded");
  assert.equal("expiresAtStep" in a1, false, "an absent field is absent, not undefined");
  assert.equal("note" in a1, false);
  assert.equal("invalidatedBy" in a1, false);
  assert.equal("recheckedAtStep" in a1, false);
  assert.equal("expiredAtStep" in a1, false);
  const a2 = entryOf(log, "A2");
  assert.equal(a2.expiresAtStep, 9, "an absolute expiry step is kept as given");
  assert.equal(a2.note, "a remark");
  assert.deepEqual(a2.evidence, { kind: "check", check: "npm run typecheck" });
});

test("assumptions: a file evidence normalises a missing line to null, and the invalidators are normalised and de-duplicated", () => {
  const log = recordAssumption(emptyAssumptionLog(), {
    id: "A1",
    statement: "the writer does no I/O",
    evidence: { kind: "file", file: "src/a.ts" } as unknown as NewAssumption["evidence"],
    recordedAtStep: 0,
    invalidatedBy: ["./src/a.ts", "src\\a.ts", "src//b.ts", "src/a.ts"],
  });
  const entry = entryOf(log, "A1");
  assert.deepEqual(entry.evidence, { kind: "file", file: "src/a.ts", line: null });
  assert.deepEqual(entry.invalidatedBy, ["src/a.ts", "src/b.ts"], "normalised, first occurrence kept");
  assert.equal(normalizeAssumptionPath("./process\\ledger//writer.ts/"), "process/ledger/writer.ts");
});

test("assumptions: recording refuses an id, a statement, a step, an expiry or an evidence it cannot use", () => {
  const log = oneLog();
  const bad = (overrides: InputOverrides): AssumptionError => assertThrowsCode(() => recordAssumption(log, input(overrides)), "ASSUMPTION-BAD-ID");
  bad({ id: "" });
  bad({ id: "-A1" });
  bad({ id: "A 1" });
  bad({ id: "A1".repeat(40) + "/" });
  assertThrowsCode(() => recordAssumption(log, input({ id: "A1" })), "ASSUMPTION-DUPLICATE-ID");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", statement: "   " })), "ASSUMPTION-EMPTY-STATEMENT");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", recordedAtStep: -1, expiresIn: undefined })), "ASSUMPTION-BAD-STEP");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", recordedAtStep: 1.5, expiresIn: undefined })), "ASSUMPTION-BAD-STEP");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresIn: 0 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresIn: -3 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresIn: 1.5 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresAtStep: 1 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresAtStep: 0 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", expiresAtStep: 5, expiresIn: 3 })), "ASSUMPTION-BAD-EXPIRY");
  assertThrowsCode(
    () => recordAssumption(log, input({ id: "A2", evidence: { kind: "file", file: "  ", line: 1 } })),
    "ASSUMPTION-BAD-EVIDENCE",
  );
  assertThrowsCode(
    () => recordAssumption(log, input({ id: "A2", evidence: { kind: "file", file: "src/a.ts", line: 0 } })),
    "ASSUMPTION-BAD-EVIDENCE",
  );
  assertThrowsCode(
    () => recordAssumption(log, input({ id: "A2", evidence: { kind: "check", check: "" } })),
    "ASSUMPTION-BAD-EVIDENCE",
  );
  assertThrowsCode(
    () => recordAssumption(log, input({ id: "A2", evidence: { kind: "grep", pattern: "x" } as unknown as NewAssumption["evidence"] })),
    "ASSUMPTION-BAD-EVIDENCE",
  );
  assertThrowsCode(() => recordAssumption(log, input({ id: "A2", invalidatedBy: ["  "] })), "ASSUMPTION-BAD-INVALIDATOR");

  // The refused records left the log alone.
  assert.deepEqual(ids(log.entries), ["A1"]);
  // The error names the entry it is about.
  const duplicate = assertThrowsCode(() => recordAssumption(log, input({ id: "A1" })), "ASSUMPTION-DUPLICATE-ID");
  assert.equal(duplicate.id, "A1");
  assert.equal(duplicate.name, "AssumptionError");
});

test("assumptions: the id grammar, the statuses and the live statuses", () => {
  assert.equal(isValidAssumptionId("A1"), true);
  assert.equal(isValidAssumptionId("assumption:1"), true);
  assert.equal(isValidAssumptionId(""), false);
  assert.equal(isValidAssumptionId(".A1"), false);
  assert.deepEqual([...ASSUMPTION_STATUSES], ["open", "held", "expired", "refuted"]);
  assert.equal(isAssumptionStatus("held"), true);
  assert.equal(isAssumptionStatus("stale"), false);
  assert.deepEqual(ASSUMPTION_STATUSES.filter(isLiveStatus), ["open", "held"]);
  assert.equal(emptyAssumptionLog().entries.length, 0);
});

/* ---------------------------------------------------------------------------------------------
 * 4. Expiry and what is due at a step.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: an entry is due from its expiry step on, and expiring is idempotent", () => {
  const log = oneLog({ id: "A1", expiresIn: 3 });
  assert.equal(isAssumptionDue(entryOf(log, "A1"), 3), false);
  assert.equal(isAssumptionDue(entryOf(log, "A1"), 4), true);
  assert.deepEqual(ids(assumptionsDue(log, 4)), ["A1"]);
  assert.deepEqual(ids(assumptionsDue(log, 400)), ["A1"], "still due long after the expiry step");

  const once = expireAssumptions(log, 4);
  const twice = expireAssumptions(once, 9);
  assert.deepEqual(twice, once, "expiring an already expired entry keeps the step it expired at");
  assert.equal(entryOf(twice, "A1").expiredAtStep, 4);
  assert.deepEqual(expireAssumptions(log, 3), log, "before the expiry step nothing moves");
});

test("assumptions: an entry without an expiry is never due by step, and several entries are due in recording order", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: undefined, expiresAtStep: undefined }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 2 }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: 5 }));
  log = recordAssumption(log, input({ id: "A4", expiresIn: 2 }));
  assert.deepEqual(ids(assumptionsDue(log, 3)), ["A2", "A4"]);
  assert.deepEqual(ids(assumptionsDue(log, 6)), ["A2", "A3", "A4"]);
  assert.deepEqual(ids(assumptionsDue(log, 1000)), ["A2", "A3", "A4"], "A1 has no expiry so it is never due");
  const expired = expireAssumptions(log, 3);
  assert.equal(entryOf(expired, "A1").status, "open");
  assert.equal(entryOf(expired, "A2").status, "expired");
  assert.equal(entryOf(expired, "A3").status, "open");
});

test("assumptions: assumptionsDue does not move a status, expireAssumptions does", () => {
  const log = oneLog({ expiresIn: 2 });
  assert.deepEqual(ids(assumptionsDue(log, 3)), ["A1"]);
  assert.equal(entryOf(log, "A1").status, "open", "asking what is due changes nothing");
  assert.equal(entryOf(expireAssumptions(log, 3), "A1").status, "expired");
});

/* ---------------------------------------------------------------------------------------------
 * 5. Invalidation by a changed file.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: a change to a file in the invalidator set expires the entry at that step", () => {
  const log = recordAssumption(emptyAssumptionLog(), input({ id: "A1", expiresIn: 10, invalidatedBy: ["src/a.ts", "src/b.ts"] }));
  const unrelated = invalidateAssumptions(log, ["src/other.ts"], 2);
  assert.deepEqual(unrelated, log, "a change to an unrelated file leaves the log alone");
  const same = invalidateAssumptions(log, ["src/b.ts"], 2);
  assert.equal(entryOf(same, "A1").status, "expired");
  assert.equal(entryOf(same, "A1").expiredAtStep, 2);
  assert.deepEqual(ids(assumptionsDue(same, 2)), ["A1"], "due at the step of the change, before its expiry step 11");
  assert.equal(invalidateAssumptions(log, [], 2), log, "no changed paths, no change");
  assert.equal(invalidateAssumptions(log, ["./src/a.ts"], 2).entries.length, 1);
  assert.equal(entryOf(invalidateAssumptions(log, ["./src/a.ts"], 2), "A1").status, "expired", "paths are compared normalised");
});

test("assumptions: invalidation leaves an entry without invalidators, a refuted entry and an already expired entry alone", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 50 }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 50, invalidatedBy: ["src/a.ts"] }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: 5, invalidatedBy: ["src/a.ts"] }));
  log = recordAssumption(log, input({ id: "A4", expiresIn: 5, invalidatedBy: ["src/a.ts"] }));
  log = recheckAssumption(log, "A3", 2, { status: "refuted" });
  log = expireAssumptions(log, 6);
  const after = invalidateAssumptions(log, ["src/a.ts"], 7);
  assert.equal(entryOf(after, "A1").status, "open");
  assert.equal(entryOf(after, "A2").status, "expired");
  assert.equal(entryOf(after, "A2").expiredAtStep, 7, "the live entry is expired by the change");
  assert.equal(entryOf(after, "A3").status, "refuted");
  assert.equal(entryOf(after, "A4").status, "expired");
  assert.equal(entryOf(after, "A4").expiredAtStep, 6, "an entry already expired keeps the step it expired at");
});

/* ---------------------------------------------------------------------------------------------
 * 6. The re-check.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: a held re-check re-arms the expiry to the same lifetime, and an entry without an expiry keeps none", () => {
  const expiring = oneLog({ id: "A1", expiresIn: 3 });
  const held = recheckAssumption(expiring, "A1", 4, { status: "held" });
  assert.equal(entryOf(held, "A1").expiresAtStep, 7);
  assert.equal(entryOf(held, "A1").status, "held");
  assert.equal(entryOf(held, "A1").recheckedAtStep, 4);
  assert.equal("expiredAtStep" in entryOf(held, "A1"), false);

  // Re-checked again and held again: the lifetime stays three steps.
  const again = recheckAssumption(held, "A1", 7, { status: "held" });
  assert.equal(entryOf(again, "A1").expiresAtStep, 10);

  // An entry recorded with no expiry has no expiry after a held re-check either.
  const open = oneLog({ id: "A1", expiresIn: undefined, expiresAtStep: undefined });
  const heldOpen = recheckAssumption(open, "A1", 2, { status: "held" });
  assert.equal(entryOf(heldOpen, "A1").status, "held");
  assert.equal("expiresAtStep" in entryOf(heldOpen, "A1"), false);
  assert.deepEqual(ids(assumptionsDue(heldOpen, 1000)), [], "no expiry, never due by step");
});

test("assumptions: a re-check may be early, and it may replace the evidence and the note", () => {
  const log = oneLog({ expiresIn: 5, note: "recorded from the read" });
  const early = recheckAssumption(log, "A1", 2, { status: "held", evidence: { kind: "check", check: "npm test" }, note: "  the test proves it  " });
  const entry = entryOf(early, "A1");
  assert.equal(entry.status, "held");
  assert.equal(entry.recheckedAtStep, 2);
  assert.deepEqual(entry.evidence, { kind: "check", check: "npm test" });
  assert.equal(entry.note, "the test proves it");
  assert.equal(entry.expiresAtStep, 7, "the lifetime of five steps, from the re-check step 2");

  // An outcome with no evidence and no note keeps what the entry had.
  const kept = recheckAssumption(log, "A1", 2, { status: "held" });
  assert.deepEqual(entryOf(kept, "A1").evidence, { kind: "file", file: "src/a.ts", line: 12 });
  assert.equal(entryOf(kept, "A1").note, "recorded from the read");
});

test("assumptions: a refuted re-check is terminal and keeps the fields the entry had", () => {
  const log = oneLog({ expiresIn: 3 });
  const refuted = recheckAssumption(expireAssumptions(log, 4), "A1", 4, { status: "refuted", note: "the field is not nullable" });
  const entry = entryOf(refuted, "A1");
  assert.equal(entry.status, "refuted");
  assert.equal(entry.recheckedAtStep, 4);
  assert.equal(entry.note, "the field is not nullable");
  assert.equal(entry.expiresAtStep, 4, "a refuted entry keeps the expiry it had");
  assert.equal(entry.expiredAtStep, 4, "and the step it expired at");
  assert.equal(isAssumptionDue(entry, 4), false);
  assert.equal(isAssumptionDue(entry, 1000), false);
  assert.equal(canRelyOn(refuted, "A1", 1000), false);
  assert.deepEqual(assumptionsOutlivingTask(refuted), [], "a refuted assumption does not become a fact");
});

test("assumptions: a re-check refuses an unknown id, a refuted entry and a step before the entry was recorded", () => {
  const log = oneLog({ recordedAtStep: 3, expiresIn: 2 });
  const unknown = assertThrowsCode(() => recheckAssumption(log, "A9", 4, { status: "held" }), "ASSUMPTION-UNKNOWN-ID");
  assert.equal(unknown.id, "A9");
  assertThrowsCode(() => recheckAssumption(log, "A1", 2, { status: "held" }), "ASSUMPTION-BAD-STEP");
  assertThrowsCode(() => recheckAssumption(log, "A1", -1, { status: "held" }), "ASSUMPTION-BAD-STEP");
  assertThrowsCode(
    () => recheckAssumption(log, "A1", 5, { status: "open" as unknown as "held" }),
    "ASSUMPTION-BAD-OUTCOME",
  );
  assertThrowsCode(
    () => recheckAssumption(log, "A1", 5, { status: "held", evidence: { kind: "check", check: "" } }),
    "ASSUMPTION-BAD-EVIDENCE",
  );
  const refuted = recheckAssumption(log, "A1", 5, { status: "refuted" });
  assertThrowsCode(() => recheckAssumption(refuted, "A1", 6, { status: "held" }), "ASSUMPTION-REFUTED");
  assert.equal(entryOf(log, "A1").status, "open", "the refused re-checks left the log alone");
});

/* ---------------------------------------------------------------------------------------------
 * 7. Running the check.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: runRecheck answers held or refuted from the check, and a check that throws leaves the log alone", () => {
  const log = oneLog({ expiresIn: 2 });
  assert.equal(entryOf(runRecheck(log, "A1", 3, () => true), "A1").status, "held");
  assert.equal(entryOf(runRecheck(log, "A1", 3, () => false), "A1").status, "refuted");
  const seen: string[] = [];
  runRecheck(log, "A1", 3, (entry) => {
    seen.push(`${entry.id}@${entry.recordedAtStep}`);
    return true;
  });
  assert.deepEqual(seen, ["A1@1"], "the check is handed the entry");
  assert.throws(() => runRecheck(log, "A1", 3, () => {
    throw new Error("the check could not run");
  }), /the check could not run/);
  assert.equal(entryOf(log, "A1").status, "open");
  assertThrowsCode(() => runRecheck(log, "A9", 3, () => true), "ASSUMPTION-UNKNOWN-ID");
});

test("assumptions: recheckDue re-checks every entry due at the step and nothing else", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 2 }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 5 }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: 2 }));
  const checked: string[] = [];
  const after = recheckDue(log, 3, (entry) => {
    checked.push(entry.id);
    return entry.id !== "A3";
  });
  assert.deepEqual(checked, ["A1", "A3"], "the due entries, in recording order");
  assert.equal(entryOf(after, "A1").status, "held");
  assert.equal(entryOf(after, "A1").recheckedAtStep, 3);
  assert.equal(entryOf(after, "A3").status, "refuted");
  assert.equal(entryOf(after, "A2").status, "open", "the entry that is not due is left alone");
  assert.deepEqual(ids(assumptionsDue(after, 3)), [], "nothing is due after the re-check");
  assert.deepEqual(checked, ["A1", "A3"], "each due entry is checked once");
  assert.deepEqual(recheckDue(log, 2, () => true), log, "nothing due, nothing checked");
});

/* ---------------------------------------------------------------------------------------------
 * 8. Relying on an assumption, and what outlives the task.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: canRelyOn is false for an unknown, expired or refuted entry and for a live entry whose expiry arrived", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 3 }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: undefined, expiresAtStep: undefined }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: 1 }));
  log = recordAssumption(log, input({ id: "A4", expiresIn: 1 }));
  log = recheckAssumption(log, "A4", 2, { status: "refuted" });
  assert.equal(canRelyOn(log, "A1", 3), true);
  assert.equal(canRelyOn(log, "A1", 4), false, "due, so not reliable");
  assert.equal(canRelyOn(log, "A2", 1000), true, "no expiry, reliable");
  assert.equal(canRelyOn(log, "A3", 2), false);
  assert.equal(canRelyOn(log, "A4", 2), false);
  assert.equal(canRelyOn(log, "A9", 0), false, "an unknown id is not an assumption the task may rely on");
  assert.equal(canRelyOn(expireAssumptions(log, 2), "A2", 1000), true);
  assert.equal(canRelyOn(expireAssumptions(log, 2), "A1", 3), true);
  assert.equal(canRelyOn(expireAssumptions(log, 4), "A1", 4), false);
});

test("assumptions: the entries that outlive the task are the ones a re-check held", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 1 }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 1 }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: 1 }));
  log = recheckAssumption(log, "A1", 2, { status: "held" });
  log = recheckAssumption(log, "A2", 2, { status: "refuted" });
  assert.deepEqual(ids(assumptionsOutlivingTask(log)), ["A1"], "A3 is still open and A2 was refuted");
  assert.deepEqual(assumptionsOutlivingTask(emptyAssumptionLog()), []);
});

/* ---------------------------------------------------------------------------------------------
 * 9. Validate.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: validate reports every problem with its code and its entry", () => {
  const codes = (log: AssumptionLog): string[] => validateAssumptions(log).map((issue) => issue.code);
  const good = oneLog();

  // A well-formed log, an empty log.
  assert.deepEqual(validateAssumptions(good), []);
  assert.deepEqual(validateAssumptions(emptyAssumptionLog()), []);

  // A duplicate id.
  const duplicate = { entries: [...good.entries, ...good.entries] };
  assert.deepEqual(codes(duplicate), ["ASSUMPTION-DUPLICATE-ID"]);
  assert.equal(validateAssumptions(duplicate)[0]?.id, "A1");

  // A bad id, an empty statement and a bad step.
  const broken: AssumptionLog = {
    entries: [{ ...entryOf(good, "A1"), id: "-x", statement: "  ", recordedAtStep: -1 }],
  };
  assert.deepEqual(codes(broken), ["ASSUMPTION-BAD-ID", "ASSUMPTION-EMPTY-STATEMENT", "ASSUMPTION-BAD-STEP"]);

  // An expiry not after the step it was recorded at, and a bad evidence.
  const badExpiry: AssumptionLog = {
    entries: [{ ...entryOf(good, "A1"), expiresAtStep: 1, evidence: { kind: "file", file: "", line: 0 } }],
  };
  assert.deepEqual(codes(badExpiry), ["ASSUMPTION-BAD-EXPIRY", "ASSUMPTION-BAD-EVIDENCE"]);

  // A status that is not one of the four, and an empty invalidator list.
  const badStatus: AssumptionLog = {
    entries: [{ ...entryOf(good, "A1"), status: "stale" as unknown as AssumptionEntry["status"], invalidatedBy: [] }],
  };
  assert.deepEqual(codes(badStatus), ["ASSUMPTION-BAD-STATUS", "ASSUMPTION-BAD-INVALIDATOR"]);

  // An expired entry nothing can expire, and an empty path in the invalidators.
  const noReason: AssumptionLog = {
    entries: [{ ...without(entryOf(good, "A1"), "expiresAtStep"), status: "expired" }],
  };
  assert.deepEqual(codes(noReason), ["ASSUMPTION-EXPIRED-NO-REASON"]);
  const emptyPath: AssumptionLog = { entries: [{ ...entryOf(good, "A1"), invalidatedBy: ["src/a.ts", " "] }] };
  assert.deepEqual(codes(emptyPath), ["ASSUMPTION-BAD-INVALIDATOR"]);

  // A held or refuted entry with no re-check step, and a re-check or an expiry before the entry was
  // recorded.
  const heldNoRecheck: AssumptionLog = { entries: [{ ...entryOf(good, "A1"), status: "held" }] };
  assert.deepEqual(codes(heldNoRecheck), ["ASSUMPTION-HELD-NO-RECHECK"]);
  const refutedNoRecheck: AssumptionLog = { entries: [{ ...entryOf(good, "A1"), status: "refuted" }] };
  assert.deepEqual(codes(refutedNoRecheck), ["ASSUMPTION-REFUTED-NO-RECHECK"]);
  const beforeRecord: AssumptionLog = {
    entries: [{ ...entryOf(good, "A1"), status: "held", recheckedAtStep: 0, expiredAtStep: 0 }],
  };
  assert.deepEqual(codes(beforeRecord), ["ASSUMPTION-BAD-STEP", "ASSUMPTION-BAD-STEP"]);

  // Every issue carries a message and a fix.
  for (const issue of validateAssumptions(broken)) {
    assert.ok(issue.message.length > 0, "an issue has a message");
    assert.ok(issue.fix.length > 0, "an issue has a fix");
  }
});

test("assumptions: a log built only through the API validates clean, at every step of the lifecycle", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 2 }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 4, invalidatedBy: ["src/b.ts"] }));
  log = recordAssumption(log, input({ id: "A3", expiresIn: undefined, expiresAtStep: undefined }));
  assert.deepEqual(validateAssumptions(log), []);
  log = expireAssumptions(log, 3);
  assert.deepEqual(validateAssumptions(log), []);
  log = recheckAssumption(log, "A1", 3, { status: "held" });
  assert.deepEqual(validateAssumptions(log), []);
  log = recheckAssumption(log, "A2", 3, { status: "refuted", note: "wrong" });
  assert.deepEqual(validateAssumptions(log), []);
  log = invalidateAssumptions(log, ["src/b.ts"], 4);
  assert.deepEqual(validateAssumptions(log), []);
  log = recheckAssumption(log, "A1", 5, { status: "held" });
  assert.deepEqual(validateAssumptions(log), []);
  assert.deepEqual(ids(assumptionsOutlivingTask(log)), ["A1"]);
});

/* ---------------------------------------------------------------------------------------------
 * 10. The JSON form.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: the JSON form round-trips, and rendering is deterministic", () => {
  const log = parseAssumptions(LOG_TEXT);
  const json = assumptionsToJson(log);
  assert.equal(json.format, ASSUMPTIONS_FORMAT_NAME);
  assert.equal(json.version, ASSUMPTIONS_FORMAT_VERSION);
  assert.deepEqual(json.entries, log.entries);
  assert.deepEqual(assumptionsFromJson(JSON.parse(JSON.stringify(json)) as unknown), log);
  assert.equal(renderAssumptions(log), renderAssumptions(parseAssumptions(renderAssumptions(log))));
  assert.equal(renderAssumptions(emptyAssumptionLog()), `{\n  "format": "${ASSUMPTIONS_FORMAT_NAME}",\n  "version": ${ASSUMPTIONS_FORMAT_VERSION},\n  "entries": []\n}\n`);
  assert.ok(renderAssumptions(log).endsWith("\n"), "the text ends with one newline");
  assert.equal(renderAssumptions(log).endsWith("\n\n"), false);
  // An entry built through the API renders with the fields in their canonical order.
  const rendered = renderAssumptions(oneLog());
  const order = ["id", "statement", "evidence", "recordedAtStep", "expiresAtStep", "status"].map((key) => rendered.indexOf(`"${key}"`));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "the fields are in the canonical order");
});

test("assumptions: reading the JSON form refuses a value that is not an assumption log", () => {
  const bad = (value: unknown, pattern?: RegExp): AssumptionError => {
    let caught: unknown;
    try {
      assumptionsFromJson(value);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof AssumptionError, `expected an AssumptionError, got ${String(caught)}`);
    const error = caught as AssumptionError;
    assert.equal(error.code, "ASSUMPTION-BAD-JSON");
    if (pattern !== undefined) assert.match(error.message, pattern);
    return error;
  };
  const good = assumptionsToJson(parseAssumptions(LOG_TEXT));
  const firstEntry = good.entries[0] as AssumptionEntry;
  const wrap = (entry: unknown): unknown => ({ format: ASSUMPTIONS_FORMAT_NAME, version: ASSUMPTIONS_FORMAT_VERSION, entries: [entry] });

  bad(null);
  bad([]);
  bad("setu-assumptions");
  bad({ ...good, format: "setu-ledger" });
  bad({ ...good, version: 2 });
  bad({ ...good, extra: true });
  bad({ format: ASSUMPTIONS_FORMAT_NAME, version: ASSUMPTIONS_FORMAT_VERSION });
  bad({ ...good, entries: "none" });
  bad(wrap("A1"), /entries\[0\]/);
  bad(wrap({ ...firstEntry, unknownKey: 1 }));
  bad(wrap({ ...firstEntry, id: 7 }));
  bad(wrap({ ...firstEntry, statement: null }));
  bad(wrap({ ...firstEntry, status: "stale" }));
  bad(wrap({ ...firstEntry, recordedAtStep: -1 }));
  bad(wrap({ ...firstEntry, expiresAtStep: 1.5 }));
  bad(wrap({ ...firstEntry, recheckedAtStep: "2" }));
  bad(wrap({ ...firstEntry, invalidatedBy: "src/a.ts" }));
  bad(wrap({ ...firstEntry, invalidatedBy: [1] }));
  bad(wrap({ ...firstEntry, note: 5 }));
  bad(wrap({ ...firstEntry, evidence: { kind: "file", file: "", line: 1 } }));
  bad(wrap({ ...firstEntry, evidence: { kind: "grep", pattern: "x" } }));
  bad(wrap({ ...firstEntry, evidence: { kind: "file", file: "src/a.ts", line: 1, extra: true } }));

  // A log that reads but does not validate is refused with the validate code.
  let caught: unknown;
  try {
    parseAssumptions(DUPLICATE_TEXT);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof AssumptionError);
  assert.equal((caught as AssumptionError).code, "ASSUMPTION-DUPLICATE-ID");
  assert.equal((caught as AssumptionError).id, "A1");

  // A text that is not JSON at all.
  let notJson: unknown;
  try {
    parseAssumptions("not json");
  } catch (error) {
    notJson = error;
  }
  assert.ok(notJson instanceof AssumptionError);
  assert.equal((notJson as AssumptionError).code, "ASSUMPTION-BAD-JSON");
});

test("assumptions: the JSON form keeps the fields that are absent absent", () => {
  const text = renderAssumptions(oneLog({ expiresIn: undefined, expiresAtStep: undefined }));
  assert.equal(text.includes("expiresAtStep"), false, "an entry with no expiry writes no expiresAtStep");
  assert.equal(text.includes("invalidatedBy"), false);
  assert.equal(text.includes("recheckedAtStep"), false);
  const parsed = parseAssumptions(text);
  assert.deepEqual(parsed, oneLog({ expiresIn: undefined, expiresAtStep: undefined }));
});

/* ---------------------------------------------------------------------------------------------
 * 11. Purity.
 * ------------------------------------------------------------------------------------------- */

test("assumptions: no call changes the log it was given, and every call answers the same twice", () => {
  let log = emptyAssumptionLog();
  log = recordAssumption(log, input({ id: "A1", expiresIn: 2, invalidatedBy: ["src/b.ts"] }));
  log = recordAssumption(log, input({ id: "A2", expiresIn: 2 }));
  const snapshot = JSON.stringify(log);
  const entries = log.entries;
  const entry = entryOf(log, "A1");
  const snapshotEntry = JSON.stringify(entry);

  expireAssumptions(log, 5);
  invalidateAssumptions(log, ["src/b.ts"], 5);
  recheckAssumption(log, "A1", 3, { status: "held" });
  runRecheck(log, "A2", 3, () => false);
  recheckDue(log, 3, () => true);
  assumptionsDue(log, 3);
  canRelyOn(log, "A1", 3);
  assumptionsOutlivingTask(log);
  validateAssumptions(log);
  assumptionsToJson(log);
  renderAssumptions(log);

  assert.equal(JSON.stringify(log), snapshot, "the log is unchanged");
  assert.equal(log.entries, entries, "the entry list is the same array");
  assert.equal(JSON.stringify(entryOf(log, "A1")), snapshotEntry, "the entry is unchanged");

  const twice = expireAssumptions(log, 5);
  assert.deepEqual(twice, expireAssumptions(log, 5), "the same call answers the same log twice");
  assert.equal(JSON.stringify(twice), JSON.stringify(expireAssumptions(log, 5)));
  assert.notEqual(twice.entries, log.entries, "the new log has its own entry list");
  assert.equal(JSON.stringify(log), snapshot);
});
