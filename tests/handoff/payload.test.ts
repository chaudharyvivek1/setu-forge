/** WP-124 acceptance test — the handoff payload schema and size cap.
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — "A fresh session gets a handoff payload, not
 * a transcript: the goal, the ledger, the assumption log, the checkpoint, the last gate result and
 * the next step. The payload is typed and its size is capped (about 1,500 tokens), which is what
 * makes a 200-step task affordable: the agent does not re-read the history, it reads the state."
 * and "The handoff is the same record the runtime writes at a checkpoint, so there is one format
 * and one test." LONG-023 (11-long-tasks/context-budget.md) is why the cap exists.
 * Work package: WP-124 (handoff payload: schema and size cap).
 *
 * The payload is one JSON object: a schema version, the task id, the goal, what is done, what is
 * next, the open questions, the key files, the ledger summary and the reference to the latest
 * checkpoint, with the assumption log and the last gate result as optional detail. `validate`
 * reports every problem with a path, `renderHandoff` writes the deterministic text, `parseHandoff`
 * reads it back, and the size cap — 1,500 tokens at four bytes per token, 6,000 bytes — is
 * enforced on the rendered bytes: refused by `renderHandoff`/`parseHandoff`, trimmed by
 * `shrinkHandoff`.
 *
 * Sections of the test:
 *   1. "handoff: payload schema and size cap" — the acceptance test: a round trip, malformed input
 *      refused, an oversized payload refused or shrunk per the documented rule;
 *   2. the fixtures: every valid fixture validates clean and re-renders to its own bytes;
 *   3. validate: every problem with its path;
 *   4. the size cap: the constants, the measurement, the boundary, the error;
 *   5. shrink: the ladder, its order, its purity, and the payload it cannot save;
 *   6. build: the ledger summary, the checkpoint reference and `makeHandoff`.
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
  HANDOFF_BYTES_PER_TOKEN,
  HANDOFF_FIELDS,
  HANDOFF_MAX_BYTES,
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_SHRINK_ELLIPSIS,
  HANDOFF_SHRINK_KEEP,
  HANDOFF_TOKEN_BUDGET,
  type HandoffPayload,
  type HandoffProblem,
} from "../../process/handoff/schema.js";
import {
  HANDOFF_SHRINK_ORDER,
  HandoffError,
  fitsHandoffBudget,
  handoffBytes,
  overBudgetBy,
  parseHandoff,
  renderHandoff,
  shrinkHandoff,
  validate,
} from "../../process/handoff/payload.js";
import { checkpointRef, makeHandoff, summarizeLedger } from "../../process/handoff/build.js";
import type { ProgressLedger } from "../../process/ledger/format.js";

/** The compiled test runs from dist/tests/handoff, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "handoff");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A fixture file parsed as plain JSON, unvalidated. */
function fixtureJson(name: string): unknown {
  return JSON.parse(fixture(name)) as unknown;
}

/** The paths `validate` reports, in the order it reports them. */
function problemPaths(problems: readonly HandoffProblem[]): string[] {
  return problems.map((problem) => problem.path);
}

/** A payload built in code: the smallest one a fresh session can continue from. */
function samplePayload(): HandoffPayload {
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    taskId: "long-task-200",
    goal: "Add the checkpoint schema and writer to the Setu compiler",
    done: ["checkpoint schema written", "writer written and npm test green"],
    next: ["write the resume plan", "run tools/verify.sh"],
    openQuestions: ["does a stale checkpoint at the same step get skipped?"],
    keyFiles: [
      { path: "process/checkpoint/schema.ts", why: "the record the handoff points at" },
      { path: "process/checkpoint/writer.ts" },
    ],
    ledgerSummary: { total: 2, planned: 0, applied: 1, verified: 1, failed: 0 },
    checkpoint: { taskId: "long-task-200", step: 3 },
  };
}

/** Assert that `text` fails validation at `path`, and that `parseHandoff` throws for it with the
 *  same path in its problems and its message. */
function assertRejected(text: string, path: string, pattern?: RegExp): void {
  assert.throws(
    () => parseHandoff(text),
    (error: unknown) => {
      assert.ok(error instanceof HandoffError, "the error is a HandoffError");
      const hit = error.problems.find((problem) => problem.path === path);
      assert.ok(hit !== undefined, `a problem at ${path}, got ${JSON.stringify(error.problems)}`);
      if (pattern !== undefined) {
        assert.match(hit.message, pattern);
        assert.match(error.message, pattern);
      }
      assert.match(error.message, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      return true;
    },
  );
}

/** The payload an over-cap fixture holds, read without the cap check (`validate` accepts it, only
 *  the size refuses it), so the shrink can be tested on it. */
function overCapPayload(name: string): HandoffPayload {
  const value = fixtureJson(name) as HandoffPayload;
  assert.deepEqual(validate(value), [], `${name} is a valid payload, it is only over the cap`);
  return value;
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("handoff: payload schema and size cap", async (t) => {
  await t.test("round-trips a payload", () => {
    const text = fixture("handoff-step-7.json");
    const payload = parseHandoff(text);

    assert.equal(payload.schemaVersion, HANDOFF_SCHEMA_VERSION);
    assert.equal(payload.taskId, "long-task-200");
    assert.equal(payload.goal, "Add checkpoint schema, writer and resume to the Setu compiler, with tests");

    // The fixture is the writer's own output: parsing it and rendering it again is the same text.
    assert.equal(renderHandoff(payload), text);
    assert.deepEqual(parseHandoff(renderHandoff(payload)), payload);

    // What the fresh session needs is in the payload, not in a transcript.
    assert.equal(payload.done.length, 4);
    assert.equal(payload.next.length, 3);
    assert.equal(payload.openQuestions.length, 2);
    assert.deepEqual(
      payload.keyFiles.map((file) => file.path),
      [
        "process/checkpoint/schema.ts",
        "process/checkpoint/writer.ts",
        "process/ledger/format.ts",
        "tests/checkpoint/resume.test.ts",
      ],
    );
    assert.deepEqual(payload.ledgerSummary, {
      total: 5,
      planned: 1,
      applied: 1,
      verified: 2,
      failed: 1,
      lines: ["L1 verified process/checkpoint/schema.ts", "L2 verified process/checkpoint/writer.ts", "L3 applied process/checkpoint/resume.ts"],
    });
    assert.deepEqual(payload.checkpoint, {
      taskId: "long-task-200",
      step: 7,
      path: "ops/checkpoints/long-task-200-step7.json",
    });
    assert.deepEqual(payload.lastGate, { name: "npm test", ok: true, step: 7 });
    assert.equal(payload.assumptions?.length, 2);

    // A payload built in code round-trips too, and so does one the shrink produced.
    const built = samplePayload();
    assert.deepEqual(parseHandoff(renderHandoff(built)), built);

    const shrunk = shrinkHandoff(overCapPayload("handoff-shrinkable.json"));
    assert.equal(shrunk.ok, true);
    assert.notEqual(shrunk.payload, null);
    assert.deepEqual(parseHandoff(renderHandoff(shrunk.payload as HandoffPayload)), shrunk.payload);
  });

  await t.test("rejects an invalid payload", () => {
    // Not JSON at all: one problem at the root, and a message that says it is not JSON.
    assert.throws(
      () => parseHandoff(fixture("malformed-syntax.json")),
      (error: unknown) => {
        assert.ok(error instanceof HandoffError);
        assert.deepEqual(problemPaths(error.problems), ["$"]);
        assert.match(error.message, /is not valid JSON/);
        return true;
      },
    );

    assertRejected(fixture("malformed-bad-version.json"), "$.schemaVersion", /unsupported schema version 99/);
    assertRejected(fixture("malformed-missing-goal.json"), "$.goal", /non-empty string/);
    assertRejected(fixture("malformed-unknown-field.json"), "$.handoffAt", /not a field of this schema/);
    assertRejected(fixture("malformed-key-files.json"), "$.keyFiles[1].path", /repository-relative path/);
    assertRejected(fixture("malformed-key-files.json"), "$.keyFiles[2].path", /duplicates the key file/);
    assertRejected(fixture("malformed-key-files.json"), "$.keyFiles[3].why", /non-empty string/);
    assertRejected(fixture("malformed-ledger-summary.json"), "$.ledgerSummary.lines", /names 6 entries but the ledger has 4/);
    assertRejected(fixture("malformed-checkpoint.json"), "$.checkpoint.taskId", /payload's task/);
    assertRejected(fixture("malformed-checkpoint.json"), "$.checkpoint.step", /non-negative integer/);
    assertRejected(fixture("malformed-checkpoint.json"), "$.checkpoint.path", /repository-relative path/);
    assertRejected(fixture("malformed-lists.json"), "$.done[1]", /non-empty string/);
    assertRejected(fixture("malformed-lists.json"), "$.done[2]", /non-empty string/);
    assertRejected(fixture("malformed-lists.json"), "$.lastGate.name", /non-empty string/);
    assertRejected(fixture("malformed-lists.json"), "$.lastGate.ok", /true or false/);
    assertRejected(fixture("malformed-lists.json"), "$.lastGate.step", /non-negative integer/);
  });

  await t.test("refuses or shrinks a payload over the cap", () => {
    // The cap is the plan's 1,500 tokens at four bytes per token: 6,000 bytes.
    assert.equal(HANDOFF_TOKEN_BUDGET, 1500);
    assert.equal(HANDOFF_BYTES_PER_TOKEN, 4);
    assert.equal(HANDOFF_MAX_BYTES, 6000);

    // An oversized payload is valid in shape and over the cap in size: `validate` says nothing,
    // the byte measurement says everything.
    const shrinkable = overCapPayload("handoff-shrinkable.json");
    const oversized = overCapPayload("handoff-oversized.json");
    assert.ok(handoffBytes(shrinkable) > HANDOFF_MAX_BYTES);
    assert.ok(handoffBytes(oversized) > HANDOFF_MAX_BYTES);

    // Refused on the way in: the text is over the cap, so no session reads it.
    const text = fixture("handoff-shrinkable.json");
    assert.throws(
      () => parseHandoff(text),
      (error: unknown) => {
        assert.ok(error instanceof HandoffError);
        assert.deepEqual(error.problems, [
          { path: "$", message: `is ${Buffer.byteLength(text, "utf8")} bytes, over the ${HANDOFF_MAX_BYTES}-byte cap by ${Buffer.byteLength(text, "utf8") - HANDOFF_MAX_BYTES}` },
        ]);
        assert.match(error.message, /over the 6000-byte cap/);
        assert.match(error.message, /1500 tokens at 4 bytes per token/);
        assert.match(error.message, /shrinkHandoff/);
        return true;
      },
    );

    // Refused on the way out: the writer does not write what the next session cannot afford.
    assert.throws(
      () => renderHandoff(shrinkable),
      (error: unknown) => {
        assert.ok(error instanceof HandoffError);
        assert.match(error.message, /over the 6000-byte cap/);
        return true;
      },
    );

    // Shrunk instead: the ladder trims the optional detail, in its documented order, and the
    // result fits and round-trips.
    const shrunk = shrinkHandoff(shrinkable);
    assert.equal(shrunk.ok, true);
    assert.equal(shrunk.budget, HANDOFF_MAX_BYTES);
    assert.equal(shrunk.overBy, 0);
    assert.equal(shrunk.reason, null);
    assert.ok(shrunk.bytes <= HANDOFF_MAX_BYTES);
    assert.deepEqual(shrunk.cuts.map((cut) => cut.step), [
      "key-files.why",
      "ledger.lines",
      "last-gate",
      "assumptions",
      "open-questions",
    ]);
    const trimmed = shrunk.payload as HandoffPayload;
    assert.ok(trimmed.keyFiles.every((file) => file.why === undefined), "the key-file notes went");
    assert.equal(trimmed.ledgerSummary.lines, undefined, "the ledger lines went");
    assert.equal(trimmed.lastGate, undefined, "the last gate result went");
    assert.equal(trimmed.assumptions, undefined, "the assumption log went");
    assert.equal(trimmed.openQuestions.length, HANDOFF_SHRINK_KEEP.openQuestions);
    assert.equal(trimmed.done.length, shrinkable.done.length, "the done list was not cut");
    assert.equal(renderHandoff(trimmed), renderHandoff(parseHandoff(renderHandoff(trimmed))));

    // A payload whose key files alone are over the cap is refused, with what to cut: the ladder
    // never cuts the paths, so no shrink can save it.
    const refused = shrinkHandoff(oversized);
    assert.equal(refused.ok, false);
    assert.equal(refused.payload, null);
    assert.ok(refused.bytes > HANDOFF_MAX_BYTES);
    assert.equal(refused.overBy, refused.bytes - HANDOFF_MAX_BYTES);
    assert.match(refused.reason ?? "", /after every optional detail was trimmed/);
    assert.ok(refused.cuts.length > 0, "the cuts it would take are reported");
  });
});

// ---------------------------------------------------------------------------------------------
// 2. the fixtures
// ---------------------------------------------------------------------------------------------

test("handoff: the valid fixtures are the writer's own output", () => {
  for (const name of ["handoff-minimal.json", "handoff-full.json", "handoff-step-7.json"]) {
    const text = fixture(name);
    assert.deepEqual(validate(fixtureJson(name)), [], `${name} validates clean`);
    const payload = parseHandoff(text);
    assert.equal(renderHandoff(payload), text, `${name} re-renders to its own bytes`);
    assert.ok(handoffBytes(payload) <= HANDOFF_MAX_BYTES, `${name} fits the cap`);
    assert.equal(fitsHandoffBudget(payload), true);
    assert.equal(overBudgetBy(payload), 0);
  }

  // The minimal payload: the required fields only, and no optional field written.
  const minimal = parseHandoff(fixture("handoff-minimal.json"));
  assert.deepEqual(Object.keys(minimal), [
    "schemaVersion",
    "taskId",
    "goal",
    "done",
    "next",
    "openQuestions",
    "keyFiles",
    "ledgerSummary",
    "checkpoint",
  ]);
  assert.equal(minimal.assumptions, undefined);
  assert.equal(minimal.lastGate, undefined);
  assert.deepEqual(minimal.done, []);
  assert.deepEqual(minimal.keyFiles, []);

  // The full payload: every optional field present, the last gate failing and the ledger lines
  // naming the failed entry.
  const full = parseHandoff(fixture("handoff-full.json"));
  assert.equal(full.assumptions?.length, 1);
  assert.deepEqual(full.lastGate, { name: "npm test", ok: false, step: 4 });
  assert.equal(full.ledgerSummary.lines?.length, 4);
  assert.equal(full.ledgerSummary.failed, 1);
  assert.ok(full.keyFiles.every((file) => file.why !== undefined));
});

// ---------------------------------------------------------------------------------------------
// 3. validate
// ---------------------------------------------------------------------------------------------

test("handoff: validate reports every problem with its path", () => {
  assert.deepEqual(validate(samplePayload()), []);
  assert.deepEqual(validate(parseHandoff(fixture("handoff-full.json"))), []);

  // Not an object at all.
  assert.deepEqual(validate(null), [{ path: "$", message: "must be a handoff payload object" }]);
  assert.deepEqual(validate([]), [{ path: "$", message: "must be a handoff payload object" }]);
  assert.deepEqual(validate("handoff"), [{ path: "$", message: "must be a handoff payload object" }]);

  // Every problem in one value, reported together rather than at the first one.
  const broken = {
    schemaVersion: "1",
    taskId: "   ",
    goal: "",
    done: "not a list",
    next: [1],
    openQuestions: null,
    keyFiles: [{ path: "src/a.ts", why: 7, extra: true }],
    ledgerSummary: { total: 2, planned: 1, applied: 0, verified: 0, failed: 0 },
    checkpoint: { taskId: "another-task", step: 1.5 },
    assumptions: ["ok", ""],
    lastGate: { name: "npm test", ok: "yes" },
    schemaVersion2: 1,
  };
  const problems = validate(broken);
  assert.deepEqual(problemPaths(problems), [
    "$.schemaVersion2",
    "$.schemaVersion",
    "$.taskId",
    "$.goal",
    "$.done",
    "$.next[0]",
    "$.openQuestions",
    "$.keyFiles[0].extra",
    "$.keyFiles[0].why",
    "$.ledgerSummary.total",
    "$.checkpoint.step",
    "$.assumptions[1]",
    "$.lastGate.ok",
  ]);
  assert.deepEqual(problems.find((problem) => problem.path === "$.schemaVersion"), {
    path: "$.schemaVersion",
    message: "must be an integer",
  });
  assert.deepEqual(problems.find((problem) => problem.path === "$.ledgerSummary.total"), {
    path: "$.ledgerSummary.total",
    message: "must be the sum of the status counts (1), not 2",
  });

  // An unknown field is caught when the payload is read, not silently dropped.
  assert.deepEqual(validate({ ...samplePayload(), handoffAt: "2026-12-25T09:00:00Z" }), [
    { path: "$.handoffAt", message: "is not a field of this schema" },
  ]);
  assert.ok(HANDOFF_FIELDS.includes("lastGate"));
  assert.ok(!HANDOFF_FIELDS.includes("handoffAt"));

  // The nested objects are closed too.
  assert.deepEqual(validate({ ...samplePayload(), lastGate: { name: "npm test", ok: true, when: "now" } }), [
    { path: "$.lastGate.when", message: "is not a field of this schema" },
  ]);
  assert.deepEqual(validate({ ...samplePayload(), checkpoint: { taskId: "long-task-200", step: 1, file: "x.json" } }), [
    { path: "$.checkpoint.file", message: "is not a field of this schema" },
  ]);
  assert.deepEqual(validate({ ...samplePayload(), keyFiles: [{ path: "src/a.ts", note: "x" }] }), [
    { path: "$.keyFiles[0].note", message: "is not a field of this schema" },
  ]);

  // The schema version is checked, not assumed.
  assert.deepEqual(validate({ ...samplePayload(), schemaVersion: 2 }), [
    { path: "$.schemaVersion", message: "unsupported schema version 2 (this reader supports 1)" },
  ]);

  // The ledger summary counts are non-negative integers and the total is their sum.
  assert.deepEqual(validate({ ...samplePayload(), ledgerSummary: { total: 0, planned: -1, applied: 0, verified: 0, failed: 0 } }), [
    { path: "$.ledgerSummary.planned", message: "must be a non-negative integer" },
  ]);
  assert.deepEqual(validate({ ...samplePayload(), ledgerSummary: { total: 1, planned: 1, applied: 0, verified: 0, failed: 0, lines: ["L1 verified src/a.ts", "L2 verified src/b.ts"] } }), [
    { path: "$.ledgerSummary.lines", message: "names 2 entries but the ledger has 1" },
  ]);

  // The checkpoint reference must be the payload's own task: a ledger belongs to its task.
  assert.deepEqual(validate({ ...samplePayload(), checkpoint: { taskId: "long-task-201", step: 1 } }), [
    { path: "$.checkpoint.taskId", message: "must be the payload's task (long-task-200)" },
  ]);

  // Paths are repository-relative: an absolute path or a `..` segment is refused.
  assert.deepEqual(problemPaths(validate({ ...samplePayload(), keyFiles: [{ path: "/etc/passwd" }, { path: "src/../a.ts" }, { path: "src\\a.ts" }] })), [
    "$.keyFiles[0].path",
    "$.keyFiles[1].path",
    "$.keyFiles[2].path",
  ]);

  // The same key file twice is a mistake, not a list.
  assert.deepEqual(validate({ ...samplePayload(), keyFiles: [{ path: "src/a.ts" }, { path: "src/a.ts" }] }), [
    { path: "$.keyFiles[1].path", message: "duplicates the key file at $.keyFiles[0]" },
  ]);

  // A payload that is valid in shape but over the cap has no validation problem: the cap is not a
  // problem with the shape of a payload, and `renderHandoff` is where it is enforced.
  assert.deepEqual(validate(overCapPayload("handoff-oversized.json")), []);
});

// ---------------------------------------------------------------------------------------------
// 4. the size cap
// ---------------------------------------------------------------------------------------------

test("handoff: the cap is 6000 bytes, measured on the rendered text", () => {
  const payload = samplePayload();

  // The measurement is the UTF-8 byte length of the text the writer produces — indent, trailing
  // newline and all — not the length of a JSON string built some other way.
  const text = renderHandoff(payload);
  assert.equal(handoffBytes(payload), Buffer.byteLength(text, "utf8"));
  assert.equal(fitsHandoffBudget(payload), true);
  assert.equal(overBudgetBy(payload), 0);

  // A non-ASCII character is measured as the bytes it takes, not as one character.
  const accented: HandoffPayload = { ...payload, goal: "…".repeat(10) };
  assert.equal(handoffBytes(accented), handoffBytes({ ...payload, goal: "x".repeat(10) }) + 20);

  // The boundary: a payload of exactly the cap renders and parses; one byte more is refused.
  const one = handoffBytes({ ...payload, goal: "x" });
  const pad = HANDOFF_MAX_BYTES - one + 1;
  const atCap: HandoffPayload = { ...payload, goal: "x".repeat(pad) };
  assert.equal(handoffBytes(atCap), HANDOFF_MAX_BYTES);
  assert.equal(fitsHandoffBudget(atCap), true);
  assert.equal(overBudgetBy(atCap), 0);
  const atCapText = renderHandoff(atCap);
  assert.equal(Buffer.byteLength(atCapText, "utf8"), HANDOFF_MAX_BYTES);
  assert.deepEqual(parseHandoff(atCapText), atCap);

  const overCap: HandoffPayload = { ...payload, goal: "x".repeat(pad + 1) };
  assert.equal(handoffBytes(overCap), HANDOFF_MAX_BYTES + 1);
  assert.equal(fitsHandoffBudget(overCap), false);
  assert.equal(overBudgetBy(overCap), 1);
  assert.throws(() => renderHandoff(overCap), /is 6001 bytes, over the 6000-byte cap by 1/);

  // A caller may measure against a tighter budget of its own.
  assert.equal(fitsHandoffBudget(payload, handoffBytes(payload)), true);
  assert.equal(fitsHandoffBudget(payload, handoffBytes(payload) - 1), false);
  assert.equal(overBudgetBy(payload, handoffBytes(payload) - 5), 5);

  // The size fixtures: one the ladder can save, one it cannot.
  assert.ok(handoffBytes(overCapPayload("handoff-shrinkable.json")) > HANDOFF_MAX_BYTES);
  assert.ok(handoffBytes(overCapPayload("handoff-oversized.json")) > HANDOFF_MAX_BYTES);
});

// ---------------------------------------------------------------------------------------------
// 5. shrink
// ---------------------------------------------------------------------------------------------

test("handoff: shrink trims the optional detail in a fixed order", () => {
  assert.deepEqual(HANDOFF_SHRINK_ORDER, [
    "key-files.why",
    "ledger.lines",
    "last-gate",
    "assumptions",
    "open-questions",
    "done",
    "next",
    "long-strings",
  ]);

  // A payload that already fits comes back untouched, with no cuts.
  const payload = samplePayload();
  const untouched = shrinkHandoff(payload);
  assert.equal(untouched.ok, true);
  assert.deepEqual(untouched.payload, payload);
  assert.deepEqual(untouched.cuts, []);
  assert.equal(untouched.bytes, handoffBytes(payload));
  assert.equal(untouched.overBy, 0);
  assert.equal(untouched.reason, null);

  // A payload over a budget the caller sets: the ladder stops as soon as it fits, so a tighter
  // budget cuts further than a looser one and never cuts what it does not need.
  const loose = shrinkHandoff(payload, { maxBytes: handoffBytes(payload) });
  assert.deepEqual(loose.cuts, []);
  const tight = shrinkHandoff(payload, { maxBytes: handoffBytes(payload) - 40 });
  assert.equal(tight.ok, true);
  assert.deepEqual(tight.cuts.map((cut) => cut.step), ["key-files.why"]);
  assert.ok(tight.bytes <= handoffBytes(payload) - 40);

  // Each cut says what it removed, in words a reader can act on.
  const shrinkable = overCapPayload("handoff-shrinkable.json");
  const shrunk = shrinkHandoff(shrinkable);
  assert.equal(shrunk.ok, true);
  const what = shrunk.cuts.map((cut) => cut.what);
  assert.match(what[0] ?? "", /^dropped the note from 8 key files$/);
  assert.match(what[1] ?? "", /^dropped 8 ledger summary lines$/);
  assert.match(what[2] ?? "", /^dropped the last gate result \(npm test, passed\)$/);
  assert.match(what[3] ?? "", /^dropped the assumption log \(6 lines\)$/);
  assert.match(what[4] ?? "", /^kept the first 5 of 16 open questions$/);
  assert.ok(shrunk.bytes <= HANDOFF_MAX_BYTES);

  // The shrink is pure: the payload it was given is unchanged, before and after.
  const before = structuredClone(shrinkable);
  shrinkHandoff(shrinkable);
  assert.deepEqual(shrinkable, before);

  // What the ladder never cuts: the fields a fresh session cannot continue without.
  const trimmed = shrunk.payload as HandoffPayload;
  assert.equal(trimmed.taskId, shrinkable.taskId);
  assert.equal(trimmed.goal, shrinkable.goal);
  assert.deepEqual(trimmed.keyFiles.map((file) => file.path), shrinkable.keyFiles.map((file) => file.path));
  assert.deepEqual(trimmed.ledgerSummary, {
    total: shrinkable.ledgerSummary.total,
    planned: shrinkable.ledgerSummary.planned,
    applied: shrinkable.ledgerSummary.applied,
    verified: shrinkable.ledgerSummary.verified,
    failed: shrinkable.ledgerSummary.failed,
  });
  assert.deepEqual(trimmed.checkpoint, shrinkable.checkpoint);

  // A payload the ladder cannot save is refused, with the cuts it would take and how far over it
  // still is — never returned over the cap.
  const oversized = overCapPayload("handoff-oversized.json");
  const refused = shrinkHandoff(oversized);
  assert.equal(refused.ok, false);
  assert.equal(refused.payload, null);
  assert.equal(refused.overBy, refused.bytes - HANDOFF_MAX_BYTES);
  assert.deepEqual(refused.cuts.map((cut) => cut.step), ["key-files.why"], "the only cut the ladder has");
  assert.match(refused.reason ?? "", /after every optional detail was trimmed/);

  // Shrinking a malformed payload is refused outright: trimming it would only hide what is wrong.
  assert.throws(
    () => shrinkHandoff({ ...samplePayload(), goal: "" }),
    (error: unknown) => {
      assert.ok(error instanceof HandoffError);
      assert.deepEqual(problemPaths(error.problems), ["$.goal"]);
      return true;
    },
  );

  // A budget that is not a positive integer is a caller error, not a silent no-op.
  assert.throws(() => shrinkHandoff(payload, { maxBytes: 0 }), /positive integer number of bytes/);
  assert.throws(() => shrinkHandoff(payload, { maxBytes: 12.5 }), /positive integer number of bytes/);

  // The long-string cut shortens a string to the kept length and marks it with the ellipsis.
  const verbose: HandoffPayload = {
    ...samplePayload(),
    goal: "g".repeat(HANDOFF_SHRINK_KEEP.string + 100),
    done: ["d".repeat(HANDOFF_SHRINK_KEEP.string + 1)],
    next: ["n"],
    openQuestions: [],
    keyFiles: [{ path: "src/a.ts" }],
  };
  const cut = shrinkHandoff(verbose, { maxBytes: handoffBytes(verbose) - 1 });
  assert.equal(cut.ok, true);
  const shortened = cut.payload as HandoffPayload;
  assert.equal([...shortened.goal].length, HANDOFF_SHRINK_KEEP.string);
  assert.ok(shortened.goal.endsWith(HANDOFF_SHRINK_ELLIPSIS));
  assert.equal([...shortened.done[0] ?? ""].length, HANDOFF_SHRINK_KEEP.string);
  assert.ok((shortened.done[0] ?? "").endsWith(HANDOFF_SHRINK_ELLIPSIS));
  assert.equal(cut.cuts.at(-1)?.step, "long-strings");
});

// ---------------------------------------------------------------------------------------------
// 6. build
// ---------------------------------------------------------------------------------------------

test("handoff: build the payload from the ledger and the checkpoint", () => {
  const ledger: ProgressLedger = {
    entries: [
      { id: "L1", file: "process/handoff/schema.ts", span: "1-120", expectedCheck: "npm run build", status: "verified", note: "" },
      { id: "L2", file: "process/handoff/payload.ts", span: "*", expectedCheck: "npm test", status: "verified", note: "" },
      { id: "L3", file: "process/handoff/build.ts", span: "*", expectedCheck: "npm test", status: "applied", note: "" },
      { id: "L4", file: "tests/handoff/payload.test.ts", span: "*", expectedCheck: "npm test", status: "planned", note: "" },
      { id: "L5", file: "tests/fixtures/handoff/handoff-full.json", span: "*", expectedCheck: "npm test", status: "failed", note: "" },
    ],
  };

  // The counts come from the ledger: the total is the number of entries and the sum of the four
  // status counts, which is the invariant `validate` checks on the way back in.
  const summary = summarizeLedger(ledger);
  assert.deepEqual(summary, { total: 5, planned: 1, applied: 1, verified: 2, failed: 1 });
  assert.equal(summary.total, summary.planned + summary.applied + summary.verified + summary.failed);

  // Lines are asked for, not assumed: none by default, one per entry when asked, the first N when
  // a number is given, and the field omitted when no line was asked for.
  assert.equal(summary.lines, undefined);
  assert.deepEqual(summarizeLedger(ledger, { lines: true }).lines, [
    "L1 verified process/handoff/schema.ts",
    "L2 verified process/handoff/payload.ts",
    "L3 applied process/handoff/build.ts",
    "L4 planned tests/handoff/payload.test.ts",
    "L5 failed tests/fixtures/handoff/handoff-full.json",
  ]);
  assert.deepEqual(summarizeLedger(ledger, { lines: 2 }).lines, [
    "L1 verified process/handoff/schema.ts",
    "L2 verified process/handoff/payload.ts",
  ]);
  assert.equal(summarizeLedger(ledger, { lines: 0 }).lines, undefined);
  assert.equal(summarizeLedger(ledger, { lines: false }).lines, undefined);
  assert.deepEqual(summarizeLedger({ entries: [] }), { total: 0, planned: 0, applied: 0, verified: 0, failed: 0 });

  // The checkpoint reference names the task and the step, and the file only when there is one.
  const checkpoint = {
    schemaVersion: 1,
    taskId: "long-task-201",
    step: 4,
    ledger: [],
    files: [],
    effects: { clock: [], randomness: [], tools: [] },
  };
  assert.deepEqual(checkpointRef(checkpoint), { taskId: "long-task-201", step: 4 });
  assert.deepEqual(checkpointRef(checkpoint, "ops/checkpoints/long-task-201-step4.json"), {
    taskId: "long-task-201",
    step: 4,
    path: "ops/checkpoints/long-task-201-step4.json",
  });

  // `makeHandoff` fills in the schema version, validates, and returns the payload — the cap is
  // not checked there, so a caller can measure and shrink it.
  const built = makeHandoff({
    taskId: "long-task-201",
    goal: "Write the handoff payload schema and its size cap",
    done: ["the payload written"],
    next: ["run tools/verify.sh"],
    openQuestions: [],
    keyFiles: [{ path: "process/handoff/schema.ts", why: "the payload record" }],
    ledgerSummary: summarizeLedger(ledger, { lines: 2 }),
    checkpoint: checkpointRef(checkpoint),
    lastGate: { name: "npm test", ok: true, step: 4 },
  });
  assert.equal(built.schemaVersion, HANDOFF_SCHEMA_VERSION);
  assert.deepEqual(parseHandoff(renderHandoff(built)), built);
  assert.ok(handoffBytes(built) <= HANDOFF_MAX_BYTES);

  // A payload built with a checkpoint of another task is refused by `makeHandoff` too.
  assert.throws(
    () =>
      makeHandoff({
        taskId: "long-task-999",
        goal: "a task whose checkpoint is someone else's",
        done: [],
        next: [],
        openQuestions: [],
        keyFiles: [],
        ledgerSummary: summarizeLedger({ entries: [] }),
        checkpoint: checkpointRef(checkpoint),
      }),
    (error: unknown) => {
      assert.ok(error instanceof HandoffError);
      assert.deepEqual(problemPaths(error.problems), ["$.checkpoint.taskId"]);
      return true;
    },
  );
});
