/** WP-148 acceptance — the self-check: the five questions an agent answers before claiming done.
 *
 * Plan: `docs/setu-plan/11-long-tasks/self-check.md` — "Five questions, answered from the ledger and
 * the gate results, not from memory: does the tree compile, are the ledger lines verified, do the
 * affected tests pass, is the exported signature list unchanged (or is the change intended), and is
 * every assumption either re-checked or recorded?" "A task that cannot answer all five is not done."
 *
 * Sections:
 *   1. "self-check: the five questions" — the acceptance test: all five questions are asked, a state
 *      with a failed gate answers no for that question, and `ok` is false when any answer is no;
 *   2. the questions are the plan page's five, read from the page's own text;
 *   3. the state fixtures in `tests/fixtures/selfcheck/`: `done.json` answers yes to all five,
 *      `blocked.json` answers no and unknown, and both are read through `stateFromJson`;
 *   4. each question on its own: a gate that did not run, a gate the state does not carry, the
 *      ledger's statuses, a declared signature change, and the assumption lifecycle;
 *   5. the text form, `printSelfCheck`, the advisories, and the JSON state reader;
 *   6. the command over a state file.
 *
 * The fixtures are JSON states, not repository files: `runSelfCheck` reads nothing but the state it
 * is given, so the same fixture is the whole input.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { AssumptionEntry } from "../../process/assumptions/log.js";
import { runGates, type Gate } from "../../process/gates/runner.js";
import { parseLedger } from "../../process/ledger/writer.js";
import {
  PLAN_PAGE_PATH,
  PLAN_QUESTIONS,
  SELF_CHECK_QUESTION_IDS,
  SelfCheckStateError,
  formatSelfCheck,
  parsePlanQuestions,
  printSelfCheck,
  runSelfCheck,
  stateFromJson,
  type SelfCheckQuestionAnswer,
  type SelfCheckQuestionId,
  type SelfCheckResult,
  type SelfCheckState,
} from "../../process/selfcheck/check.js";
import { SELF_CHECK_USAGE, main } from "../../process/selfcheck/cli.js";

/** The compiled test runs from dist/tests/selfcheck, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "selfcheck");
const CLI = join(REPO_ROOT, "dist", "process", "selfcheck", "cli.js");

/** Read one JSON state fixture as a state. */
function stateFixture(name: string): SelfCheckState {
  return stateFromJson(JSON.parse(readFileSync(join(FIXTURES, name), "utf8")));
}

/** The answer to one question of a result, by id. The test fails loudly when the question was not
 *  asked at all, so a missing question is never mistaken for an answer. */
function answerOf(result: SelfCheckResult, id: SelfCheckQuestionId): SelfCheckQuestionAnswer {
  const found = result.questions.find((question) => question.id === id);
  assert.ok(found !== undefined, `question ${id} was asked`);
  return found;
}

/** The answer value for one question. */
function answerValue(result: SelfCheckResult, id: SelfCheckQuestionId): string {
  return answerOf(result, id).answer;
}

/** The evidence text of one question, joined, for a `match` assertion. */
function evidenceOf(result: SelfCheckResult, id: SelfCheckQuestionId): string {
  return answerOf(result, id).evidence.join("\n");
}

/** A state whose five questions all answer yes, before a test breaks one part of it. */
function goodState(): SelfCheckState {
  return {
    ledger: [
      {
        id: "L1",
        file: "process/selfcheck/check.ts",
        span: "1-200",
        expectedCheck: "npm run build",
        status: "verified",
        note: "",
      },
    ],
    gates: [
      { name: "compile", status: "pass", evidence: [] },
      { name: "affected-tests", status: "pass", evidence: [] },
      { name: "signature-freeze", status: "pass", evidence: [] },
    ],
    checkpoint: { step: 3, files: [{ path: "process/selfcheck/check.ts" }] },
    changedFiles: ["process/selfcheck/check.ts"],
    assumptions: [],
    signatureChangeIntended: false,
    planPage: { path: PLAN_PAGE_PATH, updated: true },
    remainingWork: [],
  };
}

/** The same state with some fields absent — a state that does not carry them. `undefined` cannot be
 *  written for an optional field under `exactOptionalPropertyTypes`, so the field is deleted. */
function stateWithout(state: SelfCheckState, ...keys: readonly (keyof SelfCheckState)[]): SelfCheckState {
  const copy: Record<string, unknown> = { ...state };
  for (const key of keys) delete copy[key];
  return copy as SelfCheckState;
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("self-check: the five questions", () => {
  const result = runSelfCheck(goodState());

  // all five are asked, in the plan page's order, each with a question and its evidence
  assert.equal(result.questions.length, 5);
  assert.deepEqual(
    result.questions.map((question) => question.id),
    [...SELF_CHECK_QUESTION_IDS],
  );
  for (const question of result.questions) {
    assert.ok(question.question.length > 0, `${question.id} has a question`);
    assert.ok(Array.isArray(question.evidence), `${question.id} has evidence`);
    assert.ok(question.evidence.length > 0, `${question.id} says why`);
  }
  assert.equal(result.ok, true, "a state that answers yes to all five is done");

  // a state with a failed gate answers no for that question
  const failed = runSelfCheck({
    ...goodState(),
    gates: [
      { name: "compile", status: "fail", evidence: ["E4004"] },
      { name: "affected-tests", status: "pass", evidence: [] },
      { name: "signature-freeze", status: "pass", evidence: [] },
    ],
  });
  assert.equal(answerValue(failed, "compile"), "no");
  assert.match(evidenceOf(failed, "compile"), /E4004/);
  assert.equal(answerValue(failed, "affected-tests"), "yes");

  // ok is false when any answer is no
  assert.equal(failed.ok, false);

  // ... and when any answer is unknown: a question the state cannot answer is not a pass
  const unanswered = runSelfCheck(stateWithout(goodState(), "assumptions"));
  assert.equal(answerValue(unanswered, "assumptions"), "unknown");
  assert.equal(unanswered.ok, false);
});

// ---- 2. the five are the plan page's five -----------------------------------------------------

test("self-check: the five questions are the plan page's own", () => {
  const page = readFileSync(join(REPO_ROOT, PLAN_PAGE_PATH), "utf8");
  const fromPage = parsePlanQuestions(page);

  assert.equal(fromPage.length, 5, "the plan page asks five questions");
  assert.deepEqual(
    fromPage,
    PLAN_QUESTIONS.map((question) => question.question),
    "the script asks the plan page's five questions, in its order and its words",
  );
  assert.deepEqual(
    PLAN_QUESTIONS.map((question) => question.id),
    [...SELF_CHECK_QUESTION_IDS],
  );
});

test("self-check: parsePlanQuestions keeps a question's parenthesis in one piece", () => {
  const questions = parsePlanQuestions(
    "Intro.\n\nFive questions, answered from the ledger\nand the gate results, not from memory: " +
      "does the tree compile, is the list unchanged (or is the change intended), and is it recorded?\n\nNext.",
  );
  assert.deepEqual(questions, [
    "does the tree compile",
    "is the list unchanged (or is the change intended)",
    "is it recorded",
  ]);
  assert.deepEqual(parsePlanQuestions("no questions here"), []);
});

// ---- 3. the fixtures --------------------------------------------------------------------------

test("self-check: the done fixture answers yes to all five", () => {
  const state = stateFixture("done.json");
  const result = runSelfCheck(state);
  assert.deepEqual(
    result.questions.map((question) => question.answer),
    ["yes", "yes", "yes", "yes", "yes"],
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.advisories, [], "a current checkpoint and an updated plan page advise nothing");
});

test("self-check: the blocked fixture answers no and unknown", () => {
  const result = runSelfCheck(stateFixture("blocked.json"));
  assert.equal(answerValue(result, "compile"), "no");
  assert.match(evidenceOf(result, "compile"), /gate compile: fail/);
  assert.match(evidenceOf(result, "compile"), /E4004/);
  assert.equal(answerValue(result, "ledger"), "no");
  assert.match(evidenceOf(result, "ledger"), /applied L2/);
  assert.equal(answerValue(result, "affected-tests"), "unknown", "a gate that did not run answers nothing");
  assert.match(evidenceOf(result, "affected-tests"), /not-run/);
  assert.equal(answerValue(result, "signatures"), "no");
  assert.match(evidenceOf(result, "signatures"), /changed runSelfCheck/);
  assert.equal(answerValue(result, "assumptions"), "no");
  assert.match(evidenceOf(result, "assumptions"), /A1 is expired/);
  assert.equal(result.ok, false);

  // the plan page and the checkpoint are advisories, not one of the five
  const advisories = result.advisories.join("\n");
  assert.match(advisories, /plan page not updated: docs\/setu-plan\/11-long-tasks\/self-check\.md/);
  assert.match(advisories, /changed files not in the last checkpoint \(step 2\): tests\/selfcheck\/check\.test\.ts/);
  assert.match(advisories, /remaining work recorded as none while ledger lines are open: L2/);
});

// ---- 4. each question on its own --------------------------------------------------------------

test("self-check: the compile question reads the compile gate and the changed files", () => {
  const result = runSelfCheck(goodState());
  assert.equal(answerValue(result, "compile"), "yes");
  assert.match(evidenceOf(result, "compile"), /gate compile: pass/);
  assert.match(evidenceOf(result, "compile"), /1 changed files/);

  const missing = runSelfCheck({ ...goodState(), gates: [] });
  assert.equal(answerValue(missing, "compile"), "unknown");
  assert.match(evidenceOf(missing, "compile"), /no compile gate result in the state/);
  assert.equal(missing.ok, false);
});

test("self-check: the affected-tests question is the affected-tests gate", () => {
  const failed = runSelfCheck({
    ...goodState(),
    gates: [
      { name: "compile", status: "pass", evidence: [] },
      { name: "affected-tests", status: "fail", evidence: ["fail tests/selfcheck/check.test.ts"] },
      { name: "signature-freeze", status: "pass", evidence: [] },
    ],
  });
  assert.equal(answerValue(failed, "affected-tests"), "no");
  assert.match(evidenceOf(failed, "affected-tests"), /fail tests\/selfcheck\/check\.test\.ts/);
  assert.equal(failed.ok, false);
});

test("self-check: the ledger question counts the statuses and names the open lines", () => {
  const ledger = parseLedger(
    [
      "# setu-ledger v1",
      "# id | file | span | check | status | note",
      "L1 | process/selfcheck/check.ts | 1-200 | npm run build | verified | the five questions",
      "L2 | tests/selfcheck/check.test.ts | * | npm test | applied | the test",
      "L3 | process/selfcheck/cli.ts | 1-80 | npm run build | planned | the command",
      "L4 | process/selfcheck/index.ts | 1-40 | npm run build | failed | the barrel",
    ].join("\n"),
  );
  const result = runSelfCheck({ ...goodState(), ledger: ledger.entries });

  assert.equal(answerValue(result, "ledger"), "no");
  const evidence = evidenceOf(result, "ledger");
  assert.match(evidence, /4 ledger lines: 1 verified, 1 applied, 1 planned, 1 failed/);
  assert.match(evidence, /3 of 4 ledger lines not verified/);
  assert.match(evidence, /applied L2: tests\/selfcheck\/check\.test\.ts \* \(check: npm test\)/);
  assert.match(evidence, /planned L3/);
  assert.match(evidence, /failed L4/);
  assert.equal(result.ok, false);

  // a ledger with nothing in it says so instead of passing on an empty plan
  const empty = runSelfCheck({ ...goodState(), ledger: [] });
  assert.equal(answerValue(empty, "ledger"), "unknown");
  assert.match(evidenceOf(empty, "ledger"), /ledger has no lines/);

  // no ledger at all is unknown too
  const absent = runSelfCheck(stateWithout(goodState(), "ledger"));
  assert.equal(answerValue(absent, "ledger"), "unknown");
});

test("self-check: the signature question accepts an intended change", () => {
  const failing = {
    name: "signature-freeze",
    status: "fail" as const,
    evidence: ["changed runSelfCheck: fn a -> fn b"],
  };
  const gates = [
    { name: "compile", status: "pass" as const, evidence: [] },
    { name: "affected-tests", status: "pass" as const, evidence: [] },
    failing,
  ];

  const unintended = runSelfCheck({ ...goodState(), gates });
  assert.equal(answerValue(unintended, "signatures"), "no");
  assert.equal(unintended.ok, false);

  const intended = runSelfCheck({ ...goodState(), gates, signatureChangeIntended: true });
  assert.equal(answerValue(intended, "signatures"), "yes");
  assert.match(evidenceOf(intended, "signatures"), /the signature change is intended/);
  assert.match(evidenceOf(intended, "signatures"), /changed runSelfCheck/);
  assert.equal(intended.ok, true);

  // an intended change with no gate result is still an unanswered question
  const unrun = runSelfCheck({
    ...goodState(),
    gates: [
      { name: "compile", status: "pass", evidence: [] },
      { name: "affected-tests", status: "pass", evidence: [] },
    ],
    signatureChangeIntended: true,
  });
  assert.equal(answerValue(unrun, "signatures"), "unknown");
  assert.equal(unrun.ok, false);
});

test("self-check: the assumption question reads the assumption lifecycle", () => {
  const recorded = (over: Partial<AssumptionEntry>): AssumptionEntry => ({
    id: "A1",
    statement: "the field is nullable",
    evidence: { kind: "file", file: "src/a.ts", line: 12 },
    recordedAtStep: 1,
    status: "open",
    ...over,
  });

  const open = runSelfCheck({ ...goodState(), assumptions: [recorded({})] });
  assert.equal(answerValue(open, "assumptions"), "yes", "a recorded assumption that is not due is fine");
  assert.match(evidenceOf(open, "assumptions"), /1 assumptions: 0 held, 0 refuted, 1 open, 0 expired/);

  const held = runSelfCheck({
    ...goodState(),
    assumptions: [recorded({ status: "held", recheckedAtStep: 2 })],
  });
  assert.equal(answerValue(held, "assumptions"), "yes");

  const expired = runSelfCheck({
    ...goodState(),
    assumptions: [recorded({ status: "expired", expiredAtStep: 3, expiresAtStep: 3 })],
  });
  assert.equal(answerValue(expired, "assumptions"), "no");
  assert.match(evidenceOf(expired, "assumptions"), /A1 is expired and not re-checked/);
  assert.equal(expired.ok, false);

  // a held entry that is due again at the checkpoint's step has not been re-checked in time
  const due = runSelfCheck({
    ...goodState(),
    assumptions: [recorded({ status: "held", recheckedAtStep: 2, expiresAtStep: 3 })],
  });
  assert.equal(answerValue(due, "assumptions"), "no");
  assert.match(evidenceOf(due, "assumptions"), /A1 is due for re-check at step 3/);

  // an entry with no statement was never recorded
  const unrecorded = runSelfCheck({
    ...goodState(),
    assumptions: [recorded({ statement: "  " })],
  });
  assert.equal(answerValue(unrecorded, "assumptions"), "no");
  assert.match(evidenceOf(unrecorded, "assumptions"), /A1 is not recorded/);

  // an empty log records no assumption, so the question is answered yes; no log is unknown
  assert.equal(answerValue(runSelfCheck({ ...goodState(), assumptions: [] }), "assumptions"), "yes");
  assert.equal(answerValue(runSelfCheck(stateWithout(goodState(), "assumptions")), "assumptions"), "unknown");
});

test("self-check: a gate report from the runner is a state's gates", () => {
  const gates: readonly Gate[] = [
    { name: "compile", run: () => ({ ok: true, evidence: ["no error diagnostics"] }) },
    { name: "affected-tests", run: () => ({ ok: false, evidence: ["fail tests/x.test.ts"] }) },
  ];
  const report = runGates(gates, { now: () => 0 });
  const result = runSelfCheck({ ...goodState(), gates: report.entries });

  assert.equal(answerValue(result, "compile"), "yes");
  assert.match(evidenceOf(result, "compile"), /no error diagnostics/);
  assert.equal(answerValue(result, "affected-tests"), "no");
  assert.equal(answerValue(result, "signatures"), "unknown", "the runner did not reach the freeze gate");
  assert.equal(result.ok, false);
});

// ---- 5. the text form, printing and the state reader ------------------------------------------

test("self-check: the text form numbers the five questions and states the result", () => {
  const result = runSelfCheck(stateFixture("blocked.json"));
  const text = formatSelfCheck(result);

  assert.match(text, /^self-check: the five questions \(docs\/setu-plan\/11-long-tasks\/self-check\.md\)\n/);
  assert.match(text, /\n1\. does the tree compile\? no\n {5}gate compile: fail\n/);
  assert.match(text, /\n2\. are the ledger lines verified\? no\n/);
  assert.match(text, /\n3\. do the affected tests pass\? unknown\n/);
  assert.match(text, /\n4\. is the exported signature list unchanged \(or is the change intended\)\? no\n/);
  assert.match(text, /\n5\. is every assumption either re-checked or recorded\? no\n/);
  assert.match(text, /result: not done — 0 yes, 4 no, 1 unknown of 5/);
  assert.match(text, /advisories \(not scored by the five questions\):/);
  assert.ok(text.endsWith("\n"));

  const done = formatSelfCheck(runSelfCheck(stateFixture("done.json")));
  assert.match(done, /result: done — all 5 questions answered yes/);
  assert.ok(!done.includes("advisories"), "a clean state prints no advisory section");
  assert.equal(formatSelfCheck(result), text, "the same result is the same text");
});

test("self-check: printSelfCheck writes the report and returns the result", () => {
  const written: string[] = [];
  const result = printSelfCheck(stateFixture("done.json"), { write: (text) => written.push(text) });

  assert.equal(written.length, 1);
  assert.equal(written.join(""), formatSelfCheck(result));
  assert.equal(result.ok, true);
  const quiet: string[] = [];
  assert.equal(printSelfCheck(goodState(), { write: (text) => quiet.push(text) }).ok, true);
});

test("self-check: advisories report the plan page, the checkpoint and the remaining work", () => {
  const stale = runSelfCheck({
    ...goodState(),
    planPage: { path: "docs/setu-plan/11-long-tasks/self-check.md", updated: false },
    checkpoint: { step: 2 },
  });
  assert.equal(stale.ok, true, "advisories never change ok");
  assert.deepEqual(stale.advisories, [
    "plan page not updated: docs/setu-plan/11-long-tasks/self-check.md",
    "the last checkpoint (step 2) records no changed files",
  ]);

  const unrecorded = runSelfCheck({
    ...stateWithout(goodState(), "remainingWork"),
    ledger: [
      {
        id: "L1",
        file: "process/selfcheck/check.ts",
        span: "1-200",
        expectedCheck: "npm run build",
        status: "verified",
        note: "",
      },
      {
        id: "L2",
        file: "tests/selfcheck/check.test.ts",
        span: "*",
        expectedCheck: "npm test",
        status: "applied",
        note: "",
      },
    ],
  });
  assert.deepEqual(unrecorded.advisories, ["remaining work not recorded while ledger lines are open: L2"]);
});

test("self-check: stateFromJson reads a state and refuses one it cannot answer", () => {
  const state = stateFromJson({
    ledger: [],
    gates: [{ name: "compile", status: "pass", evidence: [] }],
    checkpoint: { step: 1, files: [{ path: "src/a.ts" }] },
    changedFiles: ["src/a.ts"],
    assumptions: [],
    signatureChangeIntended: false,
    planPage: { path: PLAN_PAGE_PATH, updated: true },
    remainingWork: [],
    runId: "ignored-extra-key",
  });
  assert.equal(state.gates?.length, 1);
  assert.equal(state.checkpoint?.step, 1);

  assert.deepEqual(stateFromJson({}), {}, "an empty object is a state that answers unknown");
  assert.deepEqual(stateFromJson({ ledger: null, gates: null }), {}, "null is an absent field");

  assert.throws(
    () => stateFromJson([]),
    (error: unknown) => error instanceof SelfCheckStateError && error.field === "state",
  );
  assert.throws(
    () => stateFromJson({ gates: [{ name: "compile", status: "green" }] }),
    (error: unknown) =>
      error instanceof SelfCheckStateError &&
      error.field === "gates[0].status" &&
      /expected one of pass, fail, not-run/.test(error.message),
  );
  assert.throws(
    () => stateFromJson({ checkpoint: { step: "three" } }),
    (error: unknown) => error instanceof SelfCheckStateError && error.field === "checkpoint.step",
  );
  assert.throws(
    () => stateFromJson({ assumptions: [{ id: "A1", statement: "s", status: "maybe", recordedAtStep: 1 }] }),
    (error: unknown) => error instanceof SelfCheckStateError && error.field === "assumptions[0].status",
  );
});

// ---- 6. the command ----------------------------------------------------------------------------

test("self-check: the cli answers the five questions over a state file", () => {
  const done = spawnSync(process.execPath, [CLI, join(FIXTURES, "done.json")], { encoding: "utf8" });
  assert.equal(done.status, 0, "all five yes exits 0");
  assert.match(done.stdout, /1\. does the tree compile\? yes/);
  assert.match(done.stdout, /result: done — all 5 questions answered yes/);

  const blocked = spawnSync(process.execPath, [CLI, join(FIXTURES, "blocked.json")], { encoding: "utf8" });
  assert.equal(blocked.status, 1, "a no or an unknown exits 1");
  assert.match(blocked.stdout, /result: not done — 0 yes, 4 no, 1 unknown of 5/);
});

test("self-check: the cli refuses a file it cannot read as a state", () => {
  const write = (lines: string[]) => (text: string) => void lines.push(text);
  const out: string[] = [];
  const err: string[] = [];

  assert.equal(main(["node", CLI], { stdout: write(out), stderr: write(err) }), 2, "no argument");
  assert.equal(err.join(""), SELF_CHECK_USAGE);

  assert.equal(main(["node", CLI, "--help"], { stdout: write(out), stderr: write(err) }), 0);
  assert.equal(out.join(""), SELF_CHECK_USAGE);

  assert.equal(main(["node", CLI, join(FIXTURES, "absent.json")], { stdout: write(out), stderr: write(err) }), 2);
  assert.match(err.join(""), /cannot read the state file/);

  assert.equal(main(["node", CLI, join(FIXTURES, "done.json")], { stdout: write(out), stderr: write(err) }), 0);
  assert.match(out.join(""), /result: done/);
});
