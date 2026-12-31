/** WP-117 acceptance test — constraint pins: record, enforcement link and change check.
 *
 * Plan: LONG-007 / 11-long-tasks/forgotten-constraints.md — "A constraint pin is a one-line record
 * attached to the task: the text, the scope it applies to, and the check that enforces it. Where a
 * check exists, the pin names it ... Where no check exists, the pin is a review item for the
 * reviewer agent." And: "A constraint without a check is a request, not a constraint." LONG-018 /
 * 11-long-tasks/invariant-recheck.md — the cheap re-check at a step boundary this feeds. LONG-008 /
 * 11-long-tasks/scope-creep.md — the other gate on the same diff.
 * Work package: WP-117 (Constraint pin: record and enforcement link).
 *
 * The acceptance test `constraints: pin record and enforcement link` drives the module over the
 * fixtures in `tests/fixtures/constraints/`: a recorded pin is linked to its enforcement and
 * `whatEnforces` answers "what enforces this constraint?"; a violated pin is reported by
 * `checkChangeAgainstPins`; a pin with no enforcement is reported as unenforced.
 *
 * Sections of the test:
 *   1. "constraints: pin record and enforcement link" — the acceptance test;
 *   2. the fixtures: a real pin log reads, validates clean and re-renders to its own bytes;
 *   3. recording: the pin a record makes, and every input it refuses;
 *   4. the statuses: violated, waived and repinned;
 *   5. the enforcement link: whatEnforces, enforcementOf, unenforcedPins, the index, the line;
 *   6. scope: what a pin applies to, and glob matching;
 *   7. checking a change: pass, fail, missing, not run, unenforced, violated, waived, out of scope;
 *   8. validate: every problem it reports;
 *   9. the JSON form: round trip, determinism, and the values it refuses;
 *  10. purity: no input is modified and every call is deterministic.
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
  CONSTRAINT_ID_PATTERN,
  CONSTRAINT_PINS_FORMAT_NAME,
  CONSTRAINT_PINS_FORMAT_VERSION,
  CONSTRAINT_STATUSES,
  ConstraintError,
  OBSERVATION_OUTCOMES,
  PIN_FINDING_CODES,
  checkChangeAgainstPins,
  emptyPinLog,
  enforcementIndex,
  enforcementLabel,
  enforcementOf,
  findPin,
  findingsWithCode,
  isConstraintStatus,
  isObservationOutcome,
  isValidConstraintId,
  markPinViolated,
  normalizePinPath,
  parsePins,
  pinAppliesToChange,
  pinLine,
  pinsByRule,
  pinsFromJson,
  pinsToJson,
  recordPin,
  renderPins,
  repinPin,
  scopeMatches,
  unenforcedPins,
  validatePins,
  waivePin,
  whatEnforces,
  type ChangeSet,
  type ConstraintPin,
  type ConstraintPinLog,
  type NewConstraintPin,
} from "../../src/constraints/pin.js";

/** The compiled test runs from dist/tests/constraints, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "constraints");

/** Read one fixture of `tests/fixtures/constraints/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const PINS_TEXT = fixture("wp-117.pins.json");
const DUPLICATE_TEXT = fixture("wp-117.duplicate.pins.json");
const CHANGE = JSON.parse(fixture("wp-117.change.json")) as ChangeSet;

/** The overrides of a test input: a key given as `undefined` means the field is left out, which
 *  under `exactOptionalPropertyTypes` a plain `Partial<NewConstraintPin>` cannot say. */
type InputOverrides = { [K in keyof NewConstraintPin]?: NewConstraintPin[K] | undefined };

/** The input of a recorded pin: `C1`, the public API frozen, enforced by the typecheck check. */
function input(overrides: InputOverrides = {}): NewConstraintPin {
  const base: NewConstraintPin = {
    id: "C1",
    statement: "do not change the public API",
    rule: "public-api-frozen",
    enforcement: { kind: "check", check: "npm run typecheck" },
    scope: ["src/api/**"],
  };
  return { ...base, ...overrides } as NewConstraintPin;
}

/** A log with one recorded pin. */
function oneLog(overrides: InputOverrides = {}): ConstraintPinLog {
  return recordPin(emptyPinLog(), input(overrides));
}

/** A log built from the fixture. */
function fixtureLog(): ConstraintPinLog {
  return parsePins(PINS_TEXT);
}

/** The pin with this id, asserting the log has one. */
function pinOf(log: ConstraintPinLog, id: string): ConstraintPin {
  const pin = findPin(log, id);
  assert.notEqual(pin, undefined, `the log has no pin ${id}`);
  return pin as ConstraintPin;
}

/** The ids of the pins a call returned, in order. */
function ids(pins: readonly ConstraintPin[]): string[] {
  return pins.map((pin) => pin.id);
}

/** The codes of a report's findings, in order. */
function codes(report: ReturnType<typeof checkChangeAgainstPins>): string[] {
  return report.findings.map((finding) => finding.code);
}

/** A change that touched nothing in scope and reported nothing: the empty baseline. */
function emptyChange(overrides: Partial<ChangeSet> = {}): ChangeSet {
  return { changedPaths: [], observations: [], ...overrides };
}

/** Assert that `fn` throws a `ConstraintError` with this code and id. */
function throwsPin(fn: () => unknown, code: string, id: string | null = null): ConstraintError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof ConstraintError, `expected a ConstraintError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.equal(error.id, id);
    return error;
  }
  assert.fail(`expected a ConstraintError with code ${code}, and nothing was thrown`);
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("constraints: pin record and enforcement link", () => {
  // Recording a pin links it to its enforcement: the lookup answers "what enforces this
  // constraint?" with the check the pin named.
  const log = recordPin(
    emptyPinLog(),
    input({
      id: "C1",
      statement: "do not change the public API",
      rule: "public-api-frozen",
      enforcement: { kind: "check", check: "npm run typecheck" },
      scope: ["src/api/**"],
    }),
  );
  assert.deepEqual(ids(log.pins), ["C1"]);
  assert.equal(pinOf(log, "C1").status, "pinned");
  const link = whatEnforces(log, "C1");
  assert.notEqual(link, undefined);
  assert.equal(link?.constraintId, "C1");
  assert.equal(link?.statement, "do not change the public API");
  assert.equal(link?.rule, "public-api-frozen");
  assert.equal(link?.enforced, true);
  assert.equal(link?.reviewItem, false);
  assert.equal(link?.label, "check npm run typecheck");
  assert.deepEqual(link?.enforcement, { kind: "check", check: "npm run typecheck" });
  assert.deepEqual(enforcementOf(log, "C1"), { kind: "check", check: "npm run typecheck" });

  // A violated pin is reported when the change is checked against the pins.
  const violated = markPinViolated(log, "C1", "the exported signature list changed");
  assert.equal(pinOf(violated, "C1").status, "violated");
  const violatedReport = checkChangeAgainstPins(violated, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "pass" }],
  });
  assert.equal(violatedReport.ok, false);
  assert.deepEqual(codes(violatedReport), ["CONSTRAINT-VIOLATED"]);
  assert.deepEqual(violatedReport.checked, ["C1"]);
  assert.deepEqual(violatedReport.failed, ["C1"]);
  assert.deepEqual(violatedReport.passed, []);
  assert.match(violatedReport.findings[0]?.message ?? "", /exported signature list changed/);

  // A pin with no enforcement is reported as unenforced: it is a request, not a constraint.
  const bare = recordPin(
    emptyPinLog(),
    input({ id: "C2", statement: "a generated file carries the generated header", rule: "generated-header", enforcement: undefined, scope: undefined }),
  );
  assert.deepEqual(ids(unenforcedPins(bare)), ["C2"]);
  const bareLink = whatEnforces(bare, "C2");
  assert.equal(bareLink?.enforced, false);
  assert.equal(bareLink?.reviewItem, true);
  assert.equal(bareLink?.enforcement, null);
  assert.equal(bareLink?.label, "none");
  const bareReport = checkChangeAgainstPins(bare, {
    changedPaths: ["src/gen/registry.ts"],
    observations: [],
  });
  assert.equal(bareReport.ok, false);
  assert.deepEqual(codes(bareReport), ["CONSTRAINT-UNENFORCED"]);
  assert.deepEqual(bareReport.unenforced, ["C2"]);
  assert.deepEqual(bareReport.failed, []);
  assert.deepEqual(bareReport.checked, ["C2"]);

  // A pin whose enforcement passed is not reported at all.
  const goodReport = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "pass" }],
  });
  assert.equal(goodReport.ok, true);
  assert.deepEqual(goodReport.findings, []);
  assert.deepEqual(goodReport.passed, ["C1"]);
});

// ---------------------------------------------------------------------------------------------
// 2. the fixtures
// ---------------------------------------------------------------------------------------------

test("fixtures: the pin log reads and validates clean", () => {
  const log = fixtureLog();
  assert.deepEqual(ids(log.pins), ["C1", "C2", "C3", "C4", "C5", "C6"]);
  assert.deepEqual(validatePins(log), []);
  assert.equal(log.pins.length, 6);
});

test("fixtures: the pin log re-renders to its own bytes", () => {
  assert.equal(renderPins(fixtureLog()), PINS_TEXT);
});

test("fixtures: the pin log carries all three statuses and all three enforcement kinds", () => {
  const log = fixtureLog();
  assert.deepEqual(
    log.pins.map((pin) => pin.status),
    ["pinned", "pinned", "pinned", "pinned", "waived", "violated"],
  );
  assert.deepEqual(
    log.pins.map((pin) => pin.enforcement?.kind ?? "none"),
    ["check", "test", "gate", "none", "test", "check"],
  );
  assert.deepEqual(pinOf(log, "C5").scope, ["process/checkpoint/**"]);
  assert.equal(pinOf(log, "C5").waivedReason, "the format bumps to version 2 in WP-118");
  assert.equal(pinOf(log, "C6").violation, "two diagnostics printed on one line in tests/cli.test.ts");
});

test("fixtures: the change fixture is a change the pins can be checked against", () => {
  assert.deepEqual(CHANGE.changedPaths, ["src/api/emit.ts", "process/ledger/writer.ts", "src/cli.ts"]);
  assert.deepEqual(CHANGE.presentPaths, ["src/api/emit.ts", "process/ledger/writer.ts", "src/cli.ts", "tests/ledger/writer.test.ts"]);
  assert.equal(CHANGE.observations.length, 4);
});

test("fixtures: the fixture log checked against the fixture change", () => {
  const report = checkChangeAgainstPins(fixtureLog(), CHANGE);
  assert.equal(report.ok, false);
  // C1 (typecheck) passed, C2 (the named test) passed, C3 (the gate) passed, C4 names no
  // enforcement, C5 is waived and out of scope, C6 is violated and out of scope.
  assert.deepEqual(report.passed, ["C1", "C2", "C3"]);
  assert.deepEqual(report.waived, ["C5"]);
  assert.deepEqual(codes(report), ["CONSTRAINT-UNENFORCED", "CONSTRAINT-VIOLATED"]);
  assert.deepEqual(report.findings.map((finding) => finding.constraintId), ["C4", "C6"]);
});

test("fixtures: a duplicate id fixture does not validate and does not read", () => {
  const value = JSON.parse(DUPLICATE_TEXT) as unknown;
  throwsPin(() => pinsFromJson(value), "CONSTRAINT-DUPLICATE-ID", "C1");
});

// ---------------------------------------------------------------------------------------------
// 3. recording
// ---------------------------------------------------------------------------------------------

test("record: a pin starts pinned with its statement, rule and enforcement", () => {
  const log = oneLog();
  const pin = pinOf(log, "C1");
  assert.equal(pin.status, "pinned");
  assert.equal(pin.statement, "do not change the public API");
  assert.equal(pin.rule, "public-api-frozen");
  assert.deepEqual(pin.enforcement, { kind: "check", check: "npm run typecheck" });
  assert.deepEqual(pin.scope, ["src/api/**"]);
  assert.equal(pin.violation, undefined);
  assert.equal(pin.waivedReason, undefined);
  assert.equal(pin.note, undefined);
});

test("record: the statement, the rule and the note are trimmed", () => {
  const log = oneLog({ statement: "  do not change the public API  ", rule: "  public-api-frozen ", note: "  the API is frozen for 1.0  " });
  const pin = pinOf(log, "C1");
  assert.equal(pin.statement, "do not change the public API");
  assert.equal(pin.rule, "public-api-frozen");
  assert.equal(pin.note, "the API is frozen for 1.0");
});

test("record: an empty note is left out", () => {
  assert.equal(pinOf(oneLog({ note: "   " }), "C1").note, undefined);
});

test("record: the scope is normalised and de-duplicated in the order given", () => {
  const log = oneLog({ scope: ["./src/api/", "src\\api", "src/api/emit.ts", "src/api"] });
  assert.deepEqual(pinOf(log, "C1").scope, ["src/api", "src/api/emit.ts"]);
});

test("record: an empty scope array leaves the pin without a scope", () => {
  assert.equal(pinOf(oneLog({ scope: [] }), "C1").scope, undefined);
});

test("record: a pin with no enforcement is allowed and is a review item", () => {
  const log = oneLog({ enforcement: undefined });
  assert.equal(pinOf(log, "C1").enforcement, undefined);
  assert.deepEqual(ids(unenforcedPins(log)), ["C1"]);
  assert.deepEqual(validatePins(log), []);
});

test("record: the three enforcement kinds record in their canonical form", () => {
  const log = recordPin(emptyPinLog(), input({ id: "C1", enforcement: { kind: "check", check: "  npm run typecheck  " } }));
  assert.deepEqual(pinOf(log, "C1").enforcement, { kind: "check", check: "npm run typecheck" });

  const gate = recordPin(log, input({ id: "C2", enforcement: { kind: "gate", gate: "compile-gate" } }));
  assert.deepEqual(pinOf(gate, "C2").enforcement, { kind: "gate", gate: "compile-gate" });

  const named = recordPin(gate, input({ id: "C3", enforcement: { kind: "test", file: "./tests/ledger/writer.test.ts", name: "  ledger writer does no I/O  " } }));
  assert.deepEqual(pinOf(named, "C3").enforcement, { kind: "test", file: "tests/ledger/writer.test.ts", name: "ledger writer does no I/O" });
});

test("record: a test enforcement without a name records the whole file, with name null", () => {
  const log = oneLog({ enforcement: { kind: "test", file: "tests/ledger/writer.test.ts", name: "" } });
  assert.deepEqual(pinOf(log, "C1").enforcement, { kind: "test", file: "tests/ledger/writer.test.ts", name: null });
});

test("record: a second pin is appended in order and the first is left alone", () => {
  const first = oneLog();
  const second = recordPin(first, input({ id: "C2", statement: "the ledger writer stays pure", rule: "ledger-writer-pure" }));
  assert.deepEqual(ids(second.pins), ["C1", "C2"]);
  assert.deepEqual(ids(first.pins), ["C1"]);
});

test("record: a bad id is refused", () => {
  for (const id of ["", " ", "C 1", "1 C", "-C1", "C1/x"]) {
    throwsPin(() => oneLog({ id }), "CONSTRAINT-BAD-ID", null);
  }
  assert.equal(isValidConstraintId("C1"), true);
  assert.equal(isValidConstraintId("constraint.api:1"), true);
  assert.equal(isValidConstraintId("-1"), false);
  assert.equal(CONSTRAINT_ID_PATTERN.test("C1"), true);
});

test("record: a duplicate id is refused", () => {
  const log = oneLog();
  throwsPin(() => recordPin(log, input()), "CONSTRAINT-DUPLICATE-ID", "C1");
});

test("record: an empty statement is refused", () => {
  for (const statement of ["", "   ", "\t"]) {
    throwsPin(() => oneLog({ statement }), "CONSTRAINT-EMPTY-STATEMENT", "C1");
  }
});

test("record: an empty rule is refused", () => {
  for (const rule of ["", "   "]) {
    throwsPin(() => oneLog({ rule }), "CONSTRAINT-EMPTY-RULE", "C1");
  }
});

test("record: a malformed enforcement is refused", () => {
  throwsPin(() => oneLog({ enforcement: { kind: "check", check: "  " } }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: { kind: "gate", gate: "" } }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: { kind: "test", file: "", name: null } }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: { kind: "rule", rule: "x" } as unknown as NewConstraintPin["enforcement"] }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: { kind: "check", check: "npm test", extra: 1 } as unknown as NewConstraintPin["enforcement"] }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: "npm test" as unknown as NewConstraintPin["enforcement"] }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
  throwsPin(() => oneLog({ enforcement: { kind: "test", file: "tests/a.test.ts", name: 7 } as unknown as NewConstraintPin["enforcement"] }), "CONSTRAINT-BAD-ENFORCEMENT", "C1");
});

test("record: an empty scope entry is refused", () => {
  throwsPin(() => oneLog({ scope: ["src/api/**", "  "] }), "CONSTRAINT-BAD-SCOPE", "C1");
});

test("record: findPin answers for a pin the log has and for one it does not", () => {
  const log = oneLog();
  assert.equal(findPin(log, "C1")?.id, "C1");
  assert.equal(findPin(log, "C9"), undefined);
});

// ---------------------------------------------------------------------------------------------
// 4. the statuses
// ---------------------------------------------------------------------------------------------

test("violated: a pin marked violated carries the text and the status", () => {
  const log = markPinViolated(oneLog(), "C1", "  the exported signature list changed  ");
  const pin = pinOf(log, "C1");
  assert.equal(pin.status, "violated");
  assert.equal(pin.violation, "the exported signature list changed");
  assert.equal(pin.waivedReason, undefined);
  assert.deepEqual(validatePins(log), []);
});

test("violated: an empty violation text is refused", () => {
  throwsPin(() => markPinViolated(oneLog(), "C1", "   "), "CONSTRAINT-EMPTY-VIOLATION", "C1");
});

test("violated: an unknown id is refused", () => {
  throwsPin(() => markPinViolated(oneLog(), "C9", "it broke"), "CONSTRAINT-UNKNOWN-ID", "C9");
});

test("violated: a waived pin can be marked violated and loses the waiver reason", () => {
  const waived = waivePin(oneLog(), "C1", "the field goes away in 2.0");
  const violated = markPinViolated(waived, "C1", "it broke anyway");
  assert.equal(pinOf(violated, "C1").status, "violated");
  assert.equal(pinOf(violated, "C1").waivedReason, undefined);
  assert.deepEqual(validatePins(violated), []);
});

test("waived: a waived pin carries the reason and the status", () => {
  const log = waivePin(oneLog(), "C1", "  the field goes away in 2.0  ");
  const pin = pinOf(log, "C1");
  assert.equal(pin.status, "waived");
  assert.equal(pin.waivedReason, "the field goes away in 2.0");
  assert.equal(pin.violation, undefined);
  assert.deepEqual(validatePins(log), []);
});

test("waived: an empty reason is refused — a waiver without a reason is a forgotten constraint", () => {
  throwsPin(() => waivePin(oneLog(), "C1", "  "), "CONSTRAINT-EMPTY-REASON", "C1");
  throwsPin(() => waivePin(oneLog(), "C9", "because"), "CONSTRAINT-UNKNOWN-ID", "C9");
});

test("repin: a violated pin goes back to pinned and drops the violation text", () => {
  const violated = markPinViolated(oneLog(), "C1", "it broke");
  const repinned = repinPin(violated, "C1");
  assert.equal(pinOf(repinned, "C1").status, "pinned");
  assert.equal(pinOf(repinned, "C1").violation, undefined);
  assert.deepEqual(validatePins(repinned), []);
});

test("repin: a waived pin goes back to pinned and drops the waiver reason", () => {
  const waived = waivePin(oneLog(), "C1", "not now");
  const repinned = repinPin(waived, "C1");
  assert.equal(pinOf(repinned, "C1").status, "pinned");
  assert.equal(pinOf(repinned, "C1").waivedReason, undefined);
});

test("repin: an unknown id is refused, and a pinned pin is left as it is", () => {
  const log = oneLog();
  throwsPin(() => repinPin(log, "C9"), "CONSTRAINT-UNKNOWN-ID", "C9");
  assert.deepEqual(repinPin(log, "C1"), log);
});

test("the statuses: the three of them, and the guard", () => {
  assert.deepEqual([...CONSTRAINT_STATUSES], ["pinned", "violated", "waived"]);
  assert.equal(isConstraintStatus("pinned"), true);
  assert.equal(isConstraintStatus("waived"), true);
  assert.equal(isConstraintStatus("open"), false);
  assert.equal(isConstraintStatus(undefined), false);
});

// ---------------------------------------------------------------------------------------------
// 5. the enforcement link
// ---------------------------------------------------------------------------------------------

test("link: whatEnforces answers for a check, a gate and a test", () => {
  const log = fixtureLog();
  assert.equal(whatEnforces(log, "C1")?.label, "check npm run typecheck");
  assert.equal(whatEnforces(log, "C3")?.label, "gate compile-gate");
  assert.equal(whatEnforces(log, "C2")?.label, "test tests/ledger/writer.test.ts > ledger writer does no I/O");
  assert.equal(whatEnforces(log, "C5")?.label, "test tests/checkpoint/writer.test.ts");
  assert.equal(whatEnforces(log, "C1")?.status, "pinned");
  assert.equal(whatEnforces(log, "C6")?.status, "violated");
});

test("link: whatEnforces answers for a pin with no enforcement, as a review item", () => {
  const link = whatEnforces(fixtureLog(), "C4");
  assert.equal(link?.enforced, false);
  assert.equal(link?.reviewItem, true);
  assert.equal(link?.enforcement, null);
  assert.equal(link?.label, "none");
  assert.equal(link?.rule, "generated-header");
});

test("link: whatEnforces and enforcementOf answer undefined for an unknown pin", () => {
  const log = fixtureLog();
  assert.equal(whatEnforces(log, "C9"), undefined);
  assert.equal(enforcementOf(log, "C9"), undefined);
});

test("link: enforcementOf gives the enforcement itself", () => {
  const log = fixtureLog();
  assert.deepEqual(enforcementOf(log, "C3"), { kind: "gate", gate: "compile-gate" });
  assert.equal(enforcementOf(log, "C4"), undefined);
});

test("link: unenforcedPins lists the pins nothing enforces, and leaves the waived out", () => {
  const log = fixtureLog();
  assert.deepEqual(ids(unenforcedPins(log)), ["C4"]);
  const waivedBare = waivePin(recordPin(log, input({ id: "C7", statement: "no check exists", rule: "generated-header", enforcement: undefined })), "C7", "reviewed by hand");
  assert.deepEqual(ids(unenforcedPins(waivedBare)), ["C4"]);
});

test("link: enforcementIndex answers the other way round — which constraints a check holds", () => {
  const log = fixtureLog();
  const index = enforcementIndex(log);
  assert.deepEqual(index.get("check npm run typecheck"), ["C1"]);
  assert.deepEqual(index.get("gate compile-gate"), ["C3"]);
  assert.deepEqual(index.get("check npm test"), ["C6"]);
  assert.deepEqual([...index.keys()], [
    "check npm run typecheck",
    "test tests/ledger/writer.test.ts > ledger writer does no I/O",
    "gate compile-gate",
    "test tests/checkpoint/writer.test.ts",
    "check npm test",
  ]);
  assert.equal(index.get("none"), undefined);
});

test("link: enforcementIndex groups two pins that share one enforcement", () => {
  const log = recordPin(fixtureLog(), input({ id: "C7", statement: "the CLI stays one file", rule: "cli-single-file", enforcement: { kind: "check", check: "npm test" }, scope: undefined }));
  assert.deepEqual(enforcementIndex(log).get("check npm test"), ["C6", "C7"]);
});

test("link: pinsByRule finds the pins that encode one rule", () => {
  const log = recordPin(fixtureLog(), input({ id: "C7", statement: "the public API stays frozen", rule: "public-api-frozen", scope: ["src/api/**"] }));
  assert.deepEqual(ids(pinsByRule(log, "public-api-frozen")), ["C1", "C7"]);
  assert.deepEqual(ids(pinsByRule(log, "  public-api-frozen  ")), ["C1", "C7"]);
  assert.deepEqual(ids(pinsByRule(log, "no-such-rule")), []);
});

test("link: enforcementLabel prints the three kinds", () => {
  assert.equal(enforcementLabel({ kind: "check", check: "npm test" }), "check npm test");
  assert.equal(enforcementLabel({ kind: "gate", gate: "compile-gate" }), "gate compile-gate");
  assert.equal(enforcementLabel({ kind: "test", file: "tests/a.test.ts", name: null }), "test tests/a.test.ts");
  assert.equal(enforcementLabel({ kind: "test", file: "tests/a.test.ts", name: "rejects a trailing comma" }), "test tests/a.test.ts > rejects a trailing comma");
});

test("link: pinLine is the one line the task carries", () => {
  assert.equal(pinLine(pinOf(fixtureLog(), "C1")), "C1 [pinned] do not change the public API — rule public-api-frozen — check npm run typecheck");
  assert.equal(pinLine(pinOf(fixtureLog(), "C4")), "C4 [pinned] a generated file carries the generated header — rule generated-header — unenforced");
  assert.equal(pinLine(pinOf(fixtureLog(), "C6")), "C6 [violated] the CLI prints one diagnostic per line — rule cli-one-line-per-diagnostic — check npm test");
});

// ---------------------------------------------------------------------------------------------
// 6. scope
// ---------------------------------------------------------------------------------------------

test("scope: normalizePinPath tidies a path for comparison", () => {
  assert.equal(normalizePinPath("./src/api/emit.ts"), "src/api/emit.ts");
  assert.equal(normalizePinPath("src\\api\\emit.ts"), "src/api/emit.ts");
  assert.equal(normalizePinPath("src//api///emit.ts"), "src/api/emit.ts");
  assert.equal(normalizePinPath("src/api/"), "src/api");
  assert.equal(normalizePinPath("././src/api"), "src/api");
  assert.equal(normalizePinPath("/"), "/");
});

test("scope: a directory entry matches the path itself and everything under it", () => {
  assert.equal(scopeMatches("src/api/emit.ts", "src/api"), true);
  assert.equal(scopeMatches("src/api/emit.ts", "src/api/"), true);
  assert.equal(scopeMatches("src/api", "src/api"), true);
  assert.equal(scopeMatches("src/api2/emit.ts", "src/api"), false);
  assert.equal(scopeMatches("process/ledger/writer.ts", "src/api"), false);
  assert.equal(scopeMatches("src/api/emit.ts", "./src/api"), true);
});

test("scope: an exact file entry matches only that file", () => {
  assert.equal(scopeMatches("src/api/emit.ts", "src/api/emit.ts"), true);
  assert.equal(scopeMatches("src/api/emit.ts", "src/api/emit.tsx"), false);
});

test("scope: a glob matches a path pattern", () => {
  assert.equal(scopeMatches("src/api/emit.ts", "src/api/**"), true);
  assert.equal(scopeMatches("src/api/nested/emit.ts", "src/api/**"), true);
  assert.equal(scopeMatches("src/api2/emit.ts", "src/api/**"), false);
  assert.equal(scopeMatches("src/api/emit.ts", "src/*/emit.ts"), true);
  assert.equal(scopeMatches("src/api/deep/emit.ts", "src/*/emit.ts"), false);
  assert.equal(scopeMatches("src/api/emit.ts", "**/*.ts"), true);
  assert.equal(scopeMatches("emit.ts", "**/*.ts"), true);
  assert.equal(scopeMatches("src/api/emit.ts", "**/emit.?s"), true);
  assert.equal(scopeMatches("src/api/emit.js", "**/*.ts"), false);
});

test("scope: an empty entry matches nothing", () => {
  assert.equal(scopeMatches("src/api/emit.ts", ""), false);
  assert.equal(scopeMatches("src/api/emit.ts", "   "), false);
});

test("scope: a pin with no scope applies to every change, one with a scope only to its paths", () => {
  const log = fixtureLog();
  const apiChange = emptyChange({ changedPaths: ["src/api/emit.ts"] });
  const docsChange = emptyChange({ changedPaths: ["docs/readme.md"] });
  assert.equal(pinAppliesToChange(pinOf(log, "C1"), apiChange), true);
  assert.equal(pinAppliesToChange(pinOf(log, "C1"), docsChange), false);
  assert.equal(pinAppliesToChange(pinOf(log, "C3"), docsChange), true);
  assert.equal(pinAppliesToChange(pinOf(log, "C3"), emptyChange()), true);
  assert.equal(pinAppliesToChange(pinOf(log, "C1"), emptyChange()), false);
});

// ---------------------------------------------------------------------------------------------
// 7. checking a change
// ---------------------------------------------------------------------------------------------

test("change: an enforcement that passed is not reported and lands in passed", () => {
  const log = oneLog();
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "pass" }],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.checked, ["C1"]);
  assert.deepEqual(report.passed, ["C1"]);
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.unenforced, []);
  assert.deepEqual(report.waived, []);
});

test("change: an enforcement that failed is reported with its detail", () => {
  const log = oneLog();
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "fail", detail: "TS2345 in src/api/emit.ts" }],
  });
  assert.equal(report.ok, false);
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-FAILED"]);
  assert.deepEqual(report.failed, ["C1"]);
  assert.deepEqual(report.passed, []);
  const finding = report.findings[0];
  assert.equal(finding?.constraintId, "C1");
  assert.equal(finding?.message, "the enforcement check npm run typecheck failed: TS2345 in src/api/emit.ts");
  assert.deepEqual(finding?.enforcement, { kind: "check", check: "npm run typecheck" });
  assert.match(finding?.fix ?? "", /fix the violation|waive/);
});

test("change: an enforcement that failed without a detail says so plainly", () => {
  const report = checkChangeAgainstPins(oneLog(), {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "fail" }],
  });
  assert.equal(report.findings[0]?.message, "the enforcement check npm run typecheck failed");
});

test("change: an enforcement the change reported as missing no longer exists", () => {
  const report = checkChangeAgainstPins(oneLog(), {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "missing" }],
  });
  assert.equal(report.ok, false);
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-MISSING"]);
  assert.match(report.findings[0]?.message ?? "", /no longer exists/);
  assert.deepEqual(report.failed, ["C1"]);
});

test("change: an enforcement the change reported nothing about did not run", () => {
  const report = checkChangeAgainstPins(oneLog(), { changedPaths: ["src/api/emit.ts"], observations: [] });
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-NOT-RUN"]);
  assert.match(report.findings[0]?.message ?? "", /reported nothing for this change/);
  assert.deepEqual(report.failed, ["C1"]);
  assert.deepEqual(report.passed, []);
});

test("change: a test file absent from the tree is a missing enforcement even when a stale run passed", () => {
  const log = oneLog({ enforcement: { kind: "test", file: "tests/gone.test.ts", name: null } });
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    presentPaths: ["src/api/emit.ts", "tests/other.test.ts"],
    observations: [{ name: "tests/gone.test.ts", outcome: "pass" }],
  });
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-MISSING"]);
  assert.match(report.findings[0]?.message ?? "", /tests\/gone\.test\.ts is not in the tree/);
  assert.deepEqual(report.failed, ["C1"]);
});

test("change: a test file that is present and passed is not reported", () => {
  const log = oneLog({ enforcement: { kind: "test", file: "tests/ledger/writer.test.ts", name: null } });
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    presentPaths: ["./tests/ledger/writer.test.ts"],
    observations: [{ name: "tests/ledger/writer.test.ts", outcome: "pass" }],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.passed, ["C1"]);
});

test("change: a file-level run covers a pin on one test in the file", () => {
  const log = oneLog({ enforcement: { kind: "test", file: "tests/ledger/writer.test.ts", name: "ledger writer does no I/O" } });
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "tests/ledger/writer.test.ts", outcome: "pass" }],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.passed, ["C1"]);
});

test("change: the named test's own observation wins over the file-level one", () => {
  const log = oneLog({ enforcement: { kind: "test", file: "tests/ledger/writer.test.ts", name: "ledger writer does no I/O" } });
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts"],
    observations: [
      { name: "tests/ledger/writer.test.ts", outcome: "pass" },
      { name: "tests/ledger/writer.test.ts > ledger writer does no I/O", outcome: "fail" },
    ],
  });
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-FAILED"]);
  assert.match(report.findings[0]?.message ?? "", /ledger writer does no I\/O/);
});

test("change: a gate is matched by its gate name", () => {
  const log = oneLog({ enforcement: { kind: "gate", gate: "compile-gate" } });
  const passed = checkChangeAgainstPins(log, { changedPaths: ["src/api/emit.ts"], observations: [{ name: "compile-gate", outcome: "pass" }] });
  assert.equal(passed.ok, true);
  const failed = checkChangeAgainstPins(log, { changedPaths: ["src/api/emit.ts"], observations: [{ name: "compile-gate", outcome: "fail" }] });
  assert.deepEqual(codes(failed), ["CONSTRAINT-ENFORCEMENT-FAILED"]);
  assert.match(failed.findings[0]?.message ?? "", /gate compile-gate/);
});

test("change: a pin with no enforcement is reported as unenforced, not as a failure", () => {
  const log = oneLog({ enforcement: undefined });
  const report = checkChangeAgainstPins(log, { changedPaths: ["src/api/emit.ts"], observations: [] });
  assert.deepEqual(codes(report), ["CONSTRAINT-UNENFORCED"]);
  assert.deepEqual(report.unenforced, ["C1"]);
  assert.deepEqual(report.failed, []);
  assert.equal(report.findings[0]?.enforcement, null);
  assert.match(report.findings[0]?.fix ?? "", /review checklist/);
});

test("change: a violated pin is reported whatever its enforcement says", () => {
  const violated = markPinViolated(oneLog(), "C1", "the exported signature list changed");
  const report = checkChangeAgainstPins(violated, {
    changedPaths: ["src/api/emit.ts"],
    observations: [{ name: "npm run typecheck", outcome: "pass" }],
  });
  assert.deepEqual(codes(report), ["CONSTRAINT-VIOLATED"]);
  assert.deepEqual(report.failed, ["C1"]);
  assert.deepEqual(report.passed, []);
  assert.match(report.findings[0]?.message ?? "", /marked violated: the exported signature list changed/);
});

test("change: a waived pin is listed apart and produces no finding", () => {
  const waived = waivePin(oneLog(), "C1", "the field goes away in 2.0");
  const report = checkChangeAgainstPins(waived, { changedPaths: ["src/api/emit.ts"], observations: [] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.waived, ["C1"]);
  assert.deepEqual(report.checked, []);
  assert.deepEqual(report.failed, []);
});

test("change: a pin out of scope for the change is not checked", () => {
  const report = checkChangeAgainstPins(oneLog(), { changedPaths: ["docs/readme.md"], observations: [] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.checked, []);
  assert.deepEqual(report.passed, []);
});

test("change: a pin without a scope is checked against a change that touched nothing in particular", () => {
  const log = oneLog({ scope: undefined });
  const report = checkChangeAgainstPins(log, { changedPaths: [], observations: [] });
  assert.deepEqual(codes(report), ["CONSTRAINT-ENFORCEMENT-NOT-RUN"]);
  assert.deepEqual(report.checked, ["C1"]);
});

test("change: one finding per pin, in the order the pins were recorded", () => {
  const log = fixtureLog();
  const report = checkChangeAgainstPins(log, {
    changedPaths: ["src/api/emit.ts", "process/ledger/writer.ts", "process/checkpoint/writer.ts"],
    presentPaths: ["src/api/emit.ts", "process/ledger/writer.ts", "process/checkpoint/writer.ts", "tests/ledger/writer.test.ts"],
    observations: [
      { name: "npm run typecheck", outcome: "fail", detail: "the export list changed" },
      { name: "tests/ledger/writer.test.ts", outcome: "missing" },
      { name: "compile-gate", outcome: "pass" },
    ],
  });
  assert.deepEqual(codes(report), [
    "CONSTRAINT-ENFORCEMENT-FAILED",
    "CONSTRAINT-ENFORCEMENT-MISSING",
    "CONSTRAINT-UNENFORCED",
  ]);
  assert.deepEqual(report.findings.map((finding) => finding.constraintId), ["C1", "C2", "C4"]);
  assert.deepEqual(report.failed, ["C1", "C2"]);
  assert.deepEqual(report.passed, ["C3"]);
  assert.deepEqual(report.unenforced, ["C4"]);
  assert.deepEqual(report.waived, ["C5"]);
  assert.deepEqual(report.checked, ["C1", "C2", "C3", "C4"]);
  assert.equal(report.ok, false);
});

test("change: findingsWithCode picks the findings of one code", () => {
  const log = fixtureLog();
  const report = checkChangeAgainstPins(log, { changedPaths: ["src/api/emit.ts"], presentPaths: ["src/api/emit.ts"], observations: [] });
  assert.deepEqual(findingsWithCode(report, "CONSTRAINT-ENFORCEMENT-NOT-RUN").map((finding) => finding.constraintId), ["C1", "C3"]);
  assert.deepEqual(findingsWithCode(report, "CONSTRAINT-UNENFORCED").map((finding) => finding.constraintId), ["C4"]);
  assert.deepEqual(findingsWithCode(report, "CONSTRAINT-ENFORCEMENT-FAILED"), []);
});

test("change: every finding code is one of the five the module declares", () => {
  const log = fixtureLog();
  const report = checkChangeAgainstPins(log, { changedPaths: ["src/api/emit.ts", "process/ledger/writer.ts", "src/cli.ts"], observations: [] });
  for (const finding of report.findings) {
    assert.ok((PIN_FINDING_CODES as readonly string[]).includes(finding.code), `unknown code ${finding.code}`);
    assert.equal(finding.message.trim().length > 0, true);
    assert.equal(finding.fix.trim().length > 0, true);
    assert.equal(finding.message.includes("!"), false);
    assert.equal(finding.fix.startsWith(" "), false);
  }
  assert.deepEqual([...OBSERVATION_OUTCOMES], ["pass", "fail", "missing"]);
  assert.equal(isObservationOutcome("pass"), true);
  assert.equal(isObservationOutcome("skipped"), false);
});

test("change: an empty pin log is satisfied by every change", () => {
  const report = checkChangeAgainstPins(emptyPinLog(), { changedPaths: ["src/a.ts"], observations: [] });
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.checked, []);
});

// ---------------------------------------------------------------------------------------------
// 8. validate
// ---------------------------------------------------------------------------------------------

test("validate: a well-formed pin log has no issues", () => {
  assert.deepEqual(validatePins(emptyPinLog()), []);
  assert.deepEqual(validatePins(fixtureLog()), []);
});

/** A pin log built by hand, bypassing `recordPin`, so validate sees the malformed shapes. */
function rawLog(pin: Partial<ConstraintPin>): ConstraintPinLog {
  const base: ConstraintPin = { id: "C1", statement: "do not change the public API", rule: "public-api-frozen", status: "pinned" };
  return { pins: [{ ...base, ...pin }] };
}

test("validate: a bad id, an empty statement and an empty rule", () => {
  assert.deepEqual(validatePins(rawLog({ id: "C 1" })).map((issue) => issue.code), ["CONSTRAINT-BAD-ID"]);
  assert.deepEqual(validatePins(rawLog({ statement: "   " })).map((issue) => issue.code), ["CONSTRAINT-EMPTY-STATEMENT"]);
  assert.deepEqual(validatePins(rawLog({ rule: "   " })).map((issue) => issue.code), ["CONSTRAINT-EMPTY-RULE"]);
});

test("validate: a duplicate id", () => {
  const issues = validatePins(rawLog({}));
  assert.deepEqual(issues, []);
  const log: ConstraintPinLog = { pins: [pinOf(fixtureLog(), "C1"), pinOf(fixtureLog(), "C1")] };
  const duplicate = validatePins(log).filter((issue) => issue.code === "CONSTRAINT-DUPLICATE-ID");
  assert.equal(duplicate.length, 1);
  assert.equal(duplicate[0]?.id, "C1");
  assert.match(duplicate[0]?.fix ?? "", /own id/);
});

test("validate: a malformed enforcement and an unknown status", () => {
  const badEnforcement = rawLog({ enforcement: { kind: "check", check: "" } });
  assert.deepEqual(validatePins(badEnforcement).map((issue) => issue.code), ["CONSTRAINT-BAD-ENFORCEMENT"]);
  const badStatus = rawLog({ status: "open" as unknown as ConstraintPin["status"] });
  assert.deepEqual(validatePins(badStatus).map((issue) => issue.code), ["CONSTRAINT-BAD-STATUS"]);
});

test("validate: an empty scope and an empty scope entry", () => {
  assert.deepEqual(validatePins(rawLog({ scope: [] })).map((issue) => issue.code), ["CONSTRAINT-BAD-SCOPE"]);
  assert.deepEqual(validatePins(rawLog({ scope: ["src/api/**", " "] })).map((issue) => issue.code), ["CONSTRAINT-BAD-SCOPE"]);
  assert.deepEqual(validatePins(rawLog({ scope: ["src/api/**"] })), []);
});

test("validate: a violated pin needs its violation text and a waived pin its reason", () => {
  assert.deepEqual(validatePins(rawLog({ status: "violated" })).map((issue) => issue.code), ["CONSTRAINT-VIOLATED-NO-REASON"]);
  assert.deepEqual(validatePins(rawLog({ status: "violated", violation: "  " })).map((issue) => issue.code), ["CONSTRAINT-VIOLATED-NO-REASON"]);
  assert.deepEqual(validatePins(rawLog({ status: "violated", violation: "it broke" })), []);
  assert.deepEqual(validatePins(rawLog({ status: "waived" })).map((issue) => issue.code), ["CONSTRAINT-WAIVED-NO-REASON"]);
  assert.deepEqual(validatePins(rawLog({ status: "waived", waivedReason: "not now" })), []);
});

test("validate: a status that still carries the detail of another one is reported as stale", () => {
  assert.deepEqual(validatePins(rawLog({ status: "pinned", violation: "it broke" })).map((issue) => issue.code), ["CONSTRAINT-STALE-DETAIL"]);
  assert.deepEqual(validatePins(rawLog({ status: "pinned", waivedReason: "not now" })).map((issue) => issue.code), ["CONSTRAINT-STALE-DETAIL"]);
  assert.deepEqual(validatePins(rawLog({ status: "violated", violation: "it broke", waivedReason: "not now" })).map((issue) => issue.code), ["CONSTRAINT-STALE-DETAIL"]);
  assert.deepEqual(validatePins(rawLog({ status: "waived", waivedReason: "not now", violation: "it broke" })).map((issue) => issue.code), ["CONSTRAINT-STALE-DETAIL"]);
});

test("validate: every issue carries the pin it is about and a fix", () => {
  const issues = validatePins(rawLog({ id: "C1", statement: "", rule: "" }));
  assert.deepEqual(issues.map((issue) => issue.code), ["CONSTRAINT-EMPTY-STATEMENT", "CONSTRAINT-EMPTY-RULE"]);
  for (const issue of issues) {
    assert.equal(issue.id, "C1");
    assert.equal(issue.message.trim().length > 0, true);
    assert.equal(issue.fix.trim().length > 0, true);
  }
});

// ---------------------------------------------------------------------------------------------
// 9. the JSON form
// ---------------------------------------------------------------------------------------------

test("json: the format name and the version", () => {
  const json = pinsToJson(fixtureLog());
  assert.equal(json.format, CONSTRAINT_PINS_FORMAT_NAME);
  assert.equal(json.format, "setu-constraint-pins");
  assert.equal(json.version, CONSTRAINT_PINS_FORMAT_VERSION);
  assert.equal(json.version, 1);
  assert.equal(json.pins.length, 6);
});

test("json: the round trip is the same log", () => {
  const log = fixtureLog();
  assert.deepEqual(pinsFromJson(pinsToJson(log)), log);
  assert.deepEqual(parsePins(renderPins(log)), log);
});

test("json: the key order of a pin is fixed, so the rendering is deterministic", () => {
  const log = oneLog({ note: "the API is frozen for 1.0" });
  const violated = markPinViolated(log, "C1", "it broke");
  const json = pinsToJson(violated);
  assert.deepEqual(Object.keys(json.pins[0] ?? {}), ["id", "statement", "rule", "enforcement", "status", "scope", "note", "violation"]);
  assert.equal(renderPins(violated), renderPins(violated));
  assert.equal(renderPins(violated).endsWith("}\n"), true);
});

test("json: a pin with no optional field carries no optional key", () => {
  const log = recordPin(emptyPinLog(), { id: "C1", statement: "the tree compiles", rule: "tree-compiles" });
  const json = pinsToJson(log);
  assert.deepEqual(Object.keys(json.pins[0] ?? {}), ["id", "statement", "rule", "status"]);
});

test("json: a value that is not a pin log is refused", () => {
  throwsPin(() => pinsFromJson(null), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson([]), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson({ format: "setu-assumptions", version: 1, pins: [] }), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson({ format: "setu-constraint-pins", version: 2, pins: [] }), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson({ format: "setu-constraint-pins", version: 1 }), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson({ format: "setu-constraint-pins", version: 1, pins: [], extra: true }), "CONSTRAINT-BAD-JSON");
});

test("json: a pin of the wrong shape is refused, naming the path", () => {
  const base = { id: "C1", statement: "do not change the public API", rule: "public-api-frozen", status: "pinned" };
  const wrap = (pin: unknown): unknown => ({ format: "setu-constraint-pins", version: 1, pins: [pin] });
  throwsPin(() => pinsFromJson(wrap("C1")), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson(wrap({ ...base, extra: 1 })), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson(wrap({ ...base, id: 7 })), "CONSTRAINT-BAD-JSON");
  throwsPin(() => pinsFromJson(wrap({ ...base, statement: 7 })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, rule: 7 })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, status: "open" })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, enforcement: { kind: "check" } })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, scope: "src/api/**" })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, scope: [1] })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, note: 7 })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, violation: 7 })), "CONSTRAINT-BAD-JSON", "C1");
  throwsPin(() => pinsFromJson(wrap({ ...base, waivedReason: 7 })), "CONSTRAINT-BAD-JSON", "C1");
});

test("json: the path of a bad pin is named in the error", () => {
  const error = throwsPin(
    () => pinsFromJson({ format: "setu-constraint-pins", version: 1, pins: [{ id: "C1", statement: "x", rule: "r", status: "pinned" }, { id: 7 }] }),
    "CONSTRAINT-BAD-JSON",
  );
  assert.match(error.message, /pins\[1\]\.id/);
});

test("json: a pin log that reads but does not validate is refused with the validate code", () => {
  const error = throwsPin(
    () => pinsFromJson({ format: "setu-constraint-pins", version: 1, pins: [{ id: "C1", statement: "", rule: "r", status: "pinned" }] }),
    "CONSTRAINT-EMPTY-STATEMENT",
    "C1",
  );
  assert.match(error.message, /statement is empty/);
});

test("json: a test enforcement reads back with its name, or null for the whole file", () => {
  const log = pinsFromJson({
    format: "setu-constraint-pins",
    version: 1,
    pins: [
      { id: "C1", statement: "s", rule: "r", status: "pinned", enforcement: { kind: "test", file: "tests/a.test.ts" } },
      { id: "C2", statement: "s", rule: "r", status: "pinned", enforcement: { kind: "test", file: "./tests/b.test.ts", name: "  one test  " } },
    ],
  });
  assert.deepEqual(pinOf(log, "C1").enforcement, { kind: "test", file: "tests/a.test.ts", name: null });
  assert.deepEqual(pinOf(log, "C2").enforcement, { kind: "test", file: "tests/b.test.ts", name: "one test" });
});

test("json: the scope reads back normalised", () => {
  const log = pinsFromJson({
    format: "setu-constraint-pins",
    version: 1,
    pins: [{ id: "C1", statement: "s", rule: "r", status: "pinned", scope: ["./src/api/", "src\\api"] }],
  });
  assert.deepEqual(pinOf(log, "C1").scope, ["src/api", "src/api"]);
});

test("parse: text that is not JSON is refused", () => {
  throwsPin(() => parsePins("not json"), "CONSTRAINT-BAD-JSON");
  throwsPin(() => parsePins(""), "CONSTRAINT-BAD-JSON");
});

test("parse: JSON that is not a pin log is refused", () => {
  throwsPin(() => parsePins("{}"), "CONSTRAINT-BAD-JSON");
  throwsPin(() => parsePins('{"format":"setu-assumptions","version":1,"pins":[]}'), "CONSTRAINT-BAD-JSON");
});

test("errors: a ConstraintError carries the code, the id and the fix", () => {
  const error = throwsPin(() => oneLog({ statement: "" }), "CONSTRAINT-EMPTY-STATEMENT", "C1");
  assert.equal(error.name, "ConstraintError");
  assert.equal(error.fix, "write the constraint as the task stated it, e.g. do not change the public API");
  assert.match(error.message, /^CONSTRAINT-EMPTY-STATEMENT: C1: /);
  assert.match(error.message, /\(fix: /);
  assert.equal(error instanceof Error, true);
});

test("errors: a ConstraintError with no id names no id in its message", () => {
  const error = throwsPin(() => pinsFromJson(null), "CONSTRAINT-BAD-JSON");
  assert.equal(error.id, null);
  assert.match(error.message, /^CONSTRAINT-BAD-JSON: a pin log must be a JSON object/);
});

// ---------------------------------------------------------------------------------------------
// 10. purity
// ---------------------------------------------------------------------------------------------

/** A deep copy of a value, so a call can be shown to leave its input alone. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

test("purity: recording a pin does not modify the log it was given", () => {
  const log = fixtureLog();
  const before = copy(log);
  recordPin(log, input({ id: "C7", statement: "the CLI stays one file", rule: "cli-single-file", scope: undefined }));
  assert.deepEqual(log, before);
});

test("purity: every status change returns a new log and leaves the old one alone", () => {
  const log = fixtureLog();
  const before = copy(log);
  markPinViolated(log, "C1", "it broke");
  waivePin(log, "C1", "not now");
  repinPin(log, "C6");
  assert.deepEqual(log, before);
  assert.deepEqual(fixtureLog(), before);
});

test("purity: checking a change does not modify the log or the change", () => {
  const log = fixtureLog();
  const change = copy(CHANGE);
  const logBefore = copy(log);
  const changeBefore = copy(change);
  checkChangeAgainstPins(log, change);
  assert.deepEqual(log, logBefore);
  assert.deepEqual(change, changeBefore);
});

test("purity: a lookup does not modify the log", () => {
  const log = fixtureLog();
  const before = copy(log);
  whatEnforces(log, "C1");
  enforcementOf(log, "C1");
  enforcementIndex(log);
  unenforcedPins(log);
  pinsByRule(log, "public-api-frozen");
  validatePins(log);
  assert.deepEqual(log, before);
});

test("purity: the same inputs give the same answers", () => {
  const log = fixtureLog();
  assert.deepEqual(checkChangeAgainstPins(log, CHANGE), checkChangeAgainstPins(fixtureLog(), copy(CHANGE)));
  assert.equal(renderPins(log), PINS_TEXT);
  assert.deepEqual(validatePins(log), validatePins(fixtureLog()));
  assert.deepEqual(whatEnforces(log, "C2"), whatEnforces(fixtureLog(), "C2"));
  assert.deepEqual([...enforcementIndex(log)], [...enforcementIndex(fixtureLog())]);
  assert.equal(pinLine(pinOf(log, "C1")), pinLine(pinOf(fixtureLog(), "C1")));
});

test("purity: two records of the same pin are the same bytes", () => {
  const a = renderPins(oneLog({ note: "frozen for 1.0" }));
  const b = renderPins(recordPin(emptyPinLog(), input({ note: "frozen for 1.0" })));
  assert.equal(a, b);
});
