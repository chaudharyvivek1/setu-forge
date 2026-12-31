/** WP-125 acceptance test — session resume: load payload and rebuild context.
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — "A fresh session gets a handoff payload, not
 * a transcript: the goal, the ledger, the assumption log, the checkpoint, the last gate result and
 * the next step. The payload is typed and its size is capped (about 1,500 tokens), which is what
 * makes a 200-step task affordable: the agent does not re-read the history, it reads the state."
 * Work package: WP-125 (session resume: load payload and rebuild context).
 *
 * `resumeSession(text, { checkpoints?, taskId? })` reads the text a fresh session was handed and
 * rebuilds the context the session works from: the task id, the goal, what is done, what is next,
 * the open questions, the key files, the ledger summary, the checkpoint reference, the assumption
 * lines and the warnings the checks produced. A malformed payload is an error (`ok: false`, a
 * `ResumeError` naming every problem); a payload for another task, a checkpoint reference the list
 * does not hold and a record over the size cap are warnings, and the context is still returned.
 *
 * Sections of the test:
 *   1. "session resume: load payload and rebuild context" — the acceptance test: a valid payload
 *      yields the context, a mismatched task id and a missing checkpoint are warnings, and a
 *      malformed payload is an error;
 *   2. the context: the payload's state rebuilt, the assumption lines defaulting to `[]`;
 *   3. the task id check: a warning, never a throw, and the context keeps the payload's task;
 *   4. the checkpoint check: `lastCheckpointFor` against the list, missing and step-mismatched;
 *   5. the size cap: the text fits while the rendered record does not — a warning;
 *   6. the error: not JSON, not a payload, an unknown field, over the cap text;
 *   7. `rebuildContext` on a payload that does not validate: a warning, not a throw;
 *   8. purity and determinism: the payload and the list are not modified, the context is a copy;
 *   9. the fixtures and the codes.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { HANDOFF_MAX_BYTES, HANDOFF_SCHEMA_VERSION, type HandoffPayload } from "../../process/handoff/schema.js";
import { handoffBytes, parseHandoff, renderHandoff, validate } from "../../process/handoff/payload.js";
import { parseCheckpointList } from "../../process/checkpoint/writer.js";
import type { Checkpoint } from "../../process/checkpoint/schema.js";
import {
  RESUME_ERROR_CODES,
  RESUME_WARNING_CODES,
  ResumeError,
  rebuildContext,
  resumeSession,
  type ResumeContext,
  type ResumeResult,
  type ResumeWarning,
} from "../../process/handoff/resume.js";

/** The compiled test runs from dist/tests/handoff, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "handoff-resume");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The checkpoint list fixture, read through the writer so it is validated on the way in. */
function fixtureCheckpoints(): Checkpoint[] {
  return parseCheckpointList(fixture("checkpoints.json"));
}

/** The payload fixture, parsed through the reader so it is validated on the way in. */
function fixturePayload(): HandoffPayload {
  return parseHandoff(fixture("payload-long-task-301.json"));
}

/** The context of a result that must have succeeded. */
function contextOf(result: ResumeResult): ResumeContext {
  assert.equal(result.ok, true, result.ok ? "" : `unexpected error: ${result.error.message}`);
  if (!result.ok) throw new Error("unreachable");
  return result.context;
}

/** The error of a result that must have failed. */
function errorOf(result: ResumeResult): ResumeError {
  assert.equal(result.ok, false, "expected the resume to fail");
  if (result.ok) throw new Error("unreachable");
  return result.error;
}

/** The warning codes of a context, in the order they were produced. */
function warningCodes(context: ResumeContext): string[] {
  return context.warnings.map((warning) => warning.code);
}

/** A minimal valid payload object; `overrides` replaces the fields named. */
function minimalPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    taskId: "long-task-301",
    goal: "Resume a session from a handoff payload",
    done: [],
    next: [],
    openQuestions: [],
    keyFiles: [],
    ledgerSummary: { total: 0, planned: 0, applied: 0, verified: 0, failed: 0 },
    checkpoint: { taskId: "long-task-301", step: 5 },
    ...overrides,
  };
}

/** A minimal payload read through `parseHandoff`: the text of `minimalPayload(overrides)`. */
function minimalText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify(minimalPayload(overrides));
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("session resume: load payload and rebuild context", () => {
  const text = fixture("payload-long-task-301.json");
  const payload = fixturePayload();
  const checkpoints = fixtureCheckpoints();

  // a valid payload yields the context, with every check passing
  const result = resumeSession(text, { taskId: "long-task-301", checkpoints });
  const context = contextOf(result);
  assert.deepEqual(context.warnings, []);
  assert.deepEqual(context, {
    taskId: payload.taskId,
    goal: payload.goal,
    done: payload.done,
    next: payload.next,
    openQuestions: payload.openQuestions,
    keyFiles: payload.keyFiles,
    ledgerSummary: payload.ledgerSummary,
    checkpoint: payload.checkpoint,
    assumptions: payload.assumptions,
    warnings: [],
  });

  // a payload for another task is a warning, and the context still comes back
  const mismatched = resumeSession(text, { taskId: "long-task-999", checkpoints });
  const other = contextOf(mismatched);
  assert.deepEqual(warningCodes(other), ["RESUME-TASK-ID-MISMATCH"]);
  assert.equal(other.taskId, "long-task-301");
  assert.equal(other.goal, payload.goal);

  // a checkpoint the list does not hold is a warning, and the context still comes back
  const withoutTask = resumeSession(text, {
    taskId: "long-task-301",
    checkpoints: checkpoints.filter((checkpoint) => checkpoint.taskId !== "long-task-301"),
  });
  const noCheckpoint = contextOf(withoutTask);
  assert.deepEqual(warningCodes(noCheckpoint), ["RESUME-CHECKPOINT-MISSING"]);
  assert.equal(noCheckpoint.checkpoint?.step, payload.checkpoint.step);

  // a malformed payload is an error, not a context
  const malformed = resumeSession(fixture("malformed-missing-next.json"), { taskId: "long-task-301" });
  const error = errorOf(malformed);
  assert.ok(error instanceof ResumeError);
  assert.equal(error.code, "RESUME-BAD-PAYLOAD");
  assert.ok(error.problems.length > 0);
  assert.ok(error.message.includes("$.next"), error.message);
});

// ---------------------------------------------------------------------------------------------
// 2. the context: the payload's state, rebuilt
// ---------------------------------------------------------------------------------------------

test("resume: the context is the payload's state, copied field by field", () => {
  const payload = fixturePayload();
  const context = rebuildContext(payload);

  assert.equal(context.taskId, "long-task-301");
  assert.equal(context.goal, "Resume a session from a handoff payload and rebuild its context");
  assert.deepEqual(context.done, payload.done);
  assert.deepEqual(context.next, payload.next);
  assert.deepEqual(context.openQuestions, payload.openQuestions);
  assert.deepEqual(context.keyFiles, payload.keyFiles);
  assert.deepEqual(context.ledgerSummary, payload.ledgerSummary);
  assert.deepEqual(context.checkpoint, payload.checkpoint);
  assert.deepEqual(context.assumptions, payload.assumptions);
  assert.deepEqual(context.warnings, []);

  // the optional detail is kept as the payload carries it
  assert.deepEqual(context.keyFiles[0], { path: "process/handoff/resume.ts", why: "resumeSession and rebuildContext" });
  assert.equal(context.ledgerSummary.lines?.length, 3);
  assert.equal(context.checkpoint.path, "ops/checkpoints/long-task-301-step5.json");
});

test("resume: a payload with no optional detail gives empty lists", () => {
  const payload = parseHandoff(minimalText());
  const context = rebuildContext(payload);

  assert.deepEqual(context.assumptions, []);
  assert.deepEqual(context.done, []);
  assert.deepEqual(context.next, []);
  assert.deepEqual(context.openQuestions, []);
  assert.deepEqual(context.keyFiles, []);
  assert.deepEqual(context.ledgerSummary, { total: 0, planned: 0, applied: 0, verified: 0, failed: 0 });
  assert.deepEqual(context.checkpoint, { taskId: "long-task-301", step: 5 });
  assert.equal(context.ledgerSummary.lines, undefined);
  assert.equal(context.checkpoint.path, undefined);
  assert.deepEqual(context.warnings, []);
});

test("resume: a payload with no checkpoints option is not checked against a list", () => {
  const result = resumeSession(fixture("payload-long-task-301.json"));
  const context = contextOf(result);
  assert.deepEqual(context.warnings, []);
  assert.deepEqual(context.checkpoint, fixturePayload().checkpoint);
});

// ---------------------------------------------------------------------------------------------
// 3. the task id check
// ---------------------------------------------------------------------------------------------

test("resume: a mismatched task id is a warning and the payload's task is kept", () => {
  const text = fixture("payload-long-task-301.json");
  const result = resumeSession(text, { taskId: "long-task-999" });
  const context = contextOf(result);

  assert.deepEqual(warningCodes(context), ["RESUME-TASK-ID-MISMATCH"]);
  const warning = context.warnings[0] as ResumeWarning;
  assert.ok(warning.message.includes("long-task-301"), warning.message);
  assert.ok(warning.message.includes("long-task-999"), warning.message);
  assert.ok(warning.fix.length > 0);
  assert.equal(context.taskId, "long-task-301");
  assert.equal(context.goal, fixturePayload().goal);
});

test("resume: the expected task id that matches, or no expectation, is no warning", () => {
  const text = fixture("payload-long-task-301.json");
  assert.deepEqual(contextOf(resumeSession(text, { taskId: "long-task-301" })).warnings, []);
  assert.deepEqual(contextOf(resumeSession(text, {})).warnings, []);
  assert.deepEqual(contextOf(resumeSession(text)).warnings, []);
});

// ---------------------------------------------------------------------------------------------
// 4. the checkpoint check
// ---------------------------------------------------------------------------------------------

test("resume: the checkpoint reference is looked up with lastCheckpointFor", () => {
  const text = fixture("payload-long-task-301.json");
  const checkpoints = fixtureCheckpoints();

  // the fixture list's last checkpoint for the task is at step 5, the step the payload names
  assert.deepEqual(warningCodes(contextOf(resumeSession(text, { checkpoints }))), []);

  // a list with no checkpoint for the task at all
  const otherTask = checkpoints.filter((checkpoint) => checkpoint.taskId !== "long-task-301");
  const missing = contextOf(resumeSession(text, { checkpoints: otherTask }));
  assert.deepEqual(warningCodes(missing), ["RESUME-CHECKPOINT-MISSING"]);
  const missingWarning = missing.warnings[0] as ResumeWarning;
  assert.ok(missingWarning.message.includes("long-task-301"), missingWarning.message);
  assert.ok(missingWarning.message.includes("step 5"), missingWarning.message);
  assert.ok(missingWarning.fix.length > 0);

  // an empty list holds no checkpoint either
  assert.deepEqual(warningCodes(contextOf(resumeSession(text, { checkpoints: [] }))), ["RESUME-CHECKPOINT-MISSING"]);

  // a checkpoint at a step before the reference: the reference names the last one, which is absent
  const earlier = [parseCheckpointList(fixture("checkpoints.json"))[0] as Checkpoint];
  assert.equal(earlier[0]?.step, 2);
  const stale = contextOf(resumeSession(text, { checkpoints: earlier }));
  assert.deepEqual(warningCodes(stale), ["RESUME-CHECKPOINT-STEP-MISMATCH"]);
  const staleWarning = stale.warnings[0] as ResumeWarning;
  assert.ok(staleWarning.message.includes("step 5"), staleWarning.message);
  assert.ok(staleWarning.message.includes("step 2"), staleWarning.message);
});

test("resume: the checkpoint check uses the last checkpoint of that task only", () => {
  const text = fixture("payload-long-task-301.json");
  const checkpoints = fixtureCheckpoints();

  // long-task-302 is at step 3 in the list and does not stand in for long-task-301
  assert.equal(
    checkpoints.filter((checkpoint) => checkpoint.taskId === "long-task-302")[0]?.step,
    3,
  );
  assert.deepEqual(warningCodes(contextOf(resumeSession(text, { checkpoints }))), []);

  // a payload whose reference is for a task the list holds at another step
  const other = parseHandoff(minimalText({ taskId: "long-task-302", checkpoint: { taskId: "long-task-302", step: 9 } }));
  const context = rebuildContext(other, { checkpoints });
  assert.deepEqual(warningCodes(context), ["RESUME-CHECKPOINT-STEP-MISMATCH"]);
  assert.ok((context.warnings[0] as ResumeWarning).message.includes("step 3"));
});

// ---------------------------------------------------------------------------------------------
// 5. the size cap
// ---------------------------------------------------------------------------------------------

test("resume: a record over the size cap is a warning, not an error", () => {
  const text = fixture("payload-compact-over-cap.json");

  // the text a session reads fits the cap; the record renderHandoff writes does not
  assert.ok(Buffer.byteLength(text, "utf8") <= HANDOFF_MAX_BYTES);
  const payload = parseHandoff(text);
  assert.ok(handoffBytes(payload) > HANDOFF_MAX_BYTES);

  const result = resumeSession(text, { taskId: "long-task-401" });
  const context = contextOf(result);
  assert.deepEqual(warningCodes(context), ["RESUME-OVER-CAP"]);
  const warning = context.warnings[0] as ResumeWarning;
  assert.ok(warning.message.includes(`${HANDOFF_MAX_BYTES}-byte cap`), warning.message);
  assert.ok(warning.message.includes(String(handoffBytes(payload))), warning.message);
  assert.ok(warning.fix.includes("shrinkHandoff"), warning.fix);
  assert.equal(context.keyFiles.length, 100);
  assert.equal(context.taskId, "long-task-401");
});

test("resume: a payload within the cap is no warning", () => {
  const text = fixture("payload-long-task-301.json");
  const payload = parseHandoff(text);
  assert.ok(handoffBytes(payload) <= HANDOFF_MAX_BYTES);
  assert.equal(handoffBytes(payload), Buffer.byteLength(renderHandoff(payload), "utf8"));
  assert.deepEqual(contextOf(resumeSession(text)).warnings, []);
});

// ---------------------------------------------------------------------------------------------
// 6. the error
// ---------------------------------------------------------------------------------------------

test("resume: a malformed payload is an error naming every problem", () => {
  // not JSON at all
  const syntax = errorOf(resumeSession(fixture("malformed-not-json.json")));
  assert.equal(syntax.code, "RESUME-BAD-PAYLOAD");
  assert.equal(syntax.name, "ResumeError");
  assert.ok(syntax.message.startsWith("cannot resume: "), syntax.message);
  assert.ok(syntax.message.includes("not valid JSON"), syntax.message);
  assert.deepEqual(
    syntax.problems.map((problem) => problem.path),
    ["$"],
  );

  // a payload missing a required field
  const missing = errorOf(resumeSession(fixture("malformed-missing-next.json")));
  assert.equal(missing.code, "RESUME-BAD-PAYLOAD");
  assert.deepEqual(
    missing.problems.map((problem) => problem.path),
    ["$.next"],
  );
  assert.ok(missing.message.includes("$.next"), missing.message);

  // an unknown field: the schema is closed
  const unknown = errorOf(resumeSession(minimalText({ extra: "no such field" })));
  assert.equal(unknown.code, "RESUME-BAD-PAYLOAD");
  assert.equal(unknown.problems.length, 1);
  assert.equal(unknown.problems[0]?.path, "$.extra");

  // a bad schema version
  const version = errorOf(resumeSession(minimalText({ schemaVersion: 99 })));
  assert.deepEqual(
    version.problems.map((problem) => problem.path),
    ["$.schemaVersion"],
  );

  // a checkpoint reference for another task
  const ref = errorOf(resumeSession(minimalText({ checkpoint: { taskId: "long-task-999", step: 1 } })));
  assert.deepEqual(
    ref.problems.map((problem) => problem.path),
    ["$.checkpoint.taskId"],
  );

  // a text over the cap is refused before any context is built
  const wide = JSON.stringify(
    minimalPayload({
      keyFiles: Array.from({ length: 300 }, (_, index) => ({ path: `src/k${index}.ts`, why: "key" })),
    }),
  );
  assert.ok(Buffer.byteLength(wide, "utf8") > HANDOFF_MAX_BYTES);
  const over = errorOf(resumeSession(wide));
  assert.equal(over.code, "RESUME-BAD-PAYLOAD");
  assert.ok(over.message.includes("cap"), over.message);
  assert.equal(over.problems.length, 1);
});

test("resume: an error carries no context and ignores the options", () => {
  const result = resumeSession(fixture("malformed-not-json.json"), {
    taskId: "long-task-301",
    checkpoints: fixtureCheckpoints(),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(result).sort(), ["error", "ok"]);
  assert.ok(errorOf(result) instanceof ResumeError);
});

// ---------------------------------------------------------------------------------------------
// 7. rebuildContext on a payload that does not validate
// ---------------------------------------------------------------------------------------------

test("resume: rebuildContext warns on a payload that does not validate instead of throwing", () => {
  const payload = fixturePayload();
  const bad: HandoffPayload = { ...payload, schemaVersion: 99 };

  assert.ok(validate(bad).length > 0);
  const context = rebuildContext(bad);
  assert.deepEqual(warningCodes(context), ["RESUME-INVALID-PAYLOAD"]);
  const warning = context.warnings[0] as ResumeWarning;
  assert.ok(warning.message.includes("$.schemaVersion"), warning.message);
  assert.ok(warning.fix.includes("makeHandoff"), warning.fix);
  assert.equal(context.taskId, payload.taskId);
  assert.deepEqual(context.done, payload.done);
});

test("resume: a payload with no usable checkpoint reference warns and skips the lookup", () => {
  const payload = fixturePayload();
  const bad = { ...payload, checkpoint: undefined } as unknown as HandoffPayload;

  const context = rebuildContext(bad, { checkpoints: fixtureCheckpoints() });
  assert.deepEqual(warningCodes(context), ["RESUME-INVALID-PAYLOAD"]);
  assert.ok((context.warnings[0] as ResumeWarning).message.includes("$.checkpoint"));
  assert.equal(context.checkpoint, null);
  assert.equal(context.goal, payload.goal);
});

// ---------------------------------------------------------------------------------------------
// 8. purity and determinism
// ---------------------------------------------------------------------------------------------

test("resume: the payload and the checkpoint list are not modified, and the context is a copy", () => {
  const payload = fixturePayload();
  const checkpoints = fixtureCheckpoints();
  const payloadBefore = structuredClone(payload);
  const checkpointsBefore = structuredClone(checkpoints);

  const first = rebuildContext(payload, { checkpoints });
  const second = rebuildContext(payload, { checkpoints });

  assert.deepEqual(first, second);
  assert.deepEqual(payload, payloadBefore);
  assert.deepEqual(checkpoints, checkpointsBefore);

  // the context holds its own arrays: writing to one leaves the payload alone
  (first.done as string[]).push("mutated");
  (first.assumptions as string[]).push("mutated");
  (first.keyFiles as unknown[]).push({ path: "mutated.ts" });
  (first.ledgerSummary.lines as string[]).push("mutated");
  assert.deepEqual(payload, payloadBefore);
  assert.notEqual(first.done, payload.done);
  assert.notEqual(first.ledgerSummary, payload.ledgerSummary);
});

test("resume: the same text resumes to the same context", () => {
  const text = fixture("payload-long-task-301.json");
  const options = { taskId: "long-task-999", checkpoints: fixtureCheckpoints() };
  assert.deepEqual(contextOf(resumeSession(text, options)), contextOf(resumeSession(text, options)));
});

// ---------------------------------------------------------------------------------------------
// 9. the fixtures and the codes
// ---------------------------------------------------------------------------------------------

test("resume: every fixture resumes as its case says", () => {
  // the valid payload: a clean resume
  assert.deepEqual(warningCodes(contextOf(resumeSession(fixture("payload-long-task-301.json")))), []);

  // the compact payload: a warning, never an error
  assert.deepEqual(warningCodes(contextOf(resumeSession(fixture("payload-compact-over-cap.json")))), [
    "RESUME-OVER-CAP",
  ]);

  // the two malformed fixtures: errors
  for (const name of ["malformed-not-json.json", "malformed-missing-next.json"]) {
    const result = resumeSession(fixture(name));
    assert.equal(result.ok, false, name);
    assert.equal(errorOf(result).code, "RESUME-BAD-PAYLOAD", name);
  }

  // the checkpoint list fixture holds two tasks, and the payload's task last at step 5
  const checkpoints = fixtureCheckpoints();
  assert.deepEqual(
    checkpoints.map((checkpoint) => `${checkpoint.taskId}@${checkpoint.step}`),
    ["long-task-301@2", "long-task-301@5", "long-task-302@3"],
  );
});

test("resume: the warning and error codes are the documented ones", () => {
  assert.deepEqual([...RESUME_WARNING_CODES], [
    "RESUME-INVALID-PAYLOAD",
    "RESUME-TASK-ID-MISMATCH",
    "RESUME-CHECKPOINT-MISSING",
    "RESUME-CHECKPOINT-STEP-MISMATCH",
    "RESUME-OVER-CAP",
  ]);
  assert.ok(Object.isFrozen(RESUME_WARNING_CODES));
  assert.deepEqual([...RESUME_ERROR_CODES], ["RESUME-BAD-PAYLOAD"]);
  assert.ok(Object.isFrozen(RESUME_ERROR_CODES));

  // every code a resume produces is one of the documented codes
  const text = fixture("payload-compact-over-cap.json");
  const context = contextOf(resumeSession(text, { taskId: "long-task-999", checkpoints: [] }));
  assert.deepEqual(warningCodes(context), ["RESUME-TASK-ID-MISMATCH", "RESUME-CHECKPOINT-MISSING", "RESUME-OVER-CAP"]);
  for (const warning of context.warnings) {
    assert.ok((RESUME_WARNING_CODES as readonly string[]).includes(warning.code), warning.code);
    assert.ok(warning.message.length > 0);
    assert.ok(warning.fix.length > 0);
  }
});
