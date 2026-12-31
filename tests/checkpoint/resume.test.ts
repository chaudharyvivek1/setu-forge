/** WP-115 acceptance test — resume from a checkpoint.
 *
 * Plan: LONG-015 ("A checkpoint is the smallest state that lets a fresh session continue: the
 * ledger, the assumption log, the last green test result, the list of changed files with their
 * hashes, and the next step"; "a checkpoint that cannot be resumed from is a bug in the task,
 * not in the runtime"), LONG-025 (a failed check reverts to the checkpoint), LONG-029 (a failed
 * run is replayed from its last checkpoint with the recorded effect handlers: same time, same
 * randomness, same tool answers).
 * Work package: WP-115 (checkpoint: resume from a checkpoint).
 *
 * `resume(checkpoints, state, options?)` takes a checkpoint list and the tree as it is now (a map
 * from path to content hash) and returns a resume plan: the last checkpoint to continue from, the
 * recorded files that still match and are skipped (`unchanged`), the files that changed and must
 * be re-checked (`changed`), the recorded files that are gone (`missing`), the ledger and the
 * assumption log carried forward, and the newer checkpoints that were rejected because their
 * files no longer match (`stale` — a tree rolled back to an earlier state resumes from the
 * earlier checkpoint).
 *
 * Sections of the test:
 *   1. "checkpoint: resume from a checkpoint" — the acceptance test: the last checkpoint is
 *      chosen, matching files are skipped, a changed file is reported for re-check, and a stale
 *      checkpoint falls back to the previous one;
 *   2. the file diff: unchanged, changed, missing, and a checkpoint with no files;
 *   3. the resume order and the per-task lookup;
 *   4. the ledger, the assumption log, the next step and the effects carried forward;
 *   5. purity: the list and the state are not modified, the plan is deterministic;
 *   6. what makes a checkpoint stale: a changed file, a missing file, and the fallback chain.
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
  CHECKPOINT_SCHEMA_VERSION,
  emptyEffectAnswers,
  type Checkpoint,
  type CheckpointFile,
  type LedgerEntry,
} from "../../process/checkpoint/schema.js";
import { parseCheckpointList, readCheckpointList } from "../../process/checkpoint/writer.js";
import {
  compareCheckpointFiles,
  resume,
  resumeCandidates,
  type ResumePlan,
  type ResumeState,
} from "../../process/checkpoint/resume.js";

/** The compiled test runs from dist/tests/checkpoint, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "checkpoint-resume");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A fixture checkpoint list, read through the writer so it is validated on the way in. */
function fixtureList(): Checkpoint[] {
  return parseCheckpointList(fixture("resume-list.json"));
}

/** A fixture state: path -> content hash, as JSON. */
function fixtureState(name: string): ResumeState {
  return JSON.parse(fixture(name)) as ResumeState;
}

/** A content hash in the shape `contentHash` produces: 64 hex digits. */
function hash(ch: string): string {
  return ch.repeat(64);
}

/** A recorded file. */
function file(path: string, ch: string): CheckpointFile {
  return { path, hash: hash(ch) };
}

/** A state that records exactly these files at these hashes. */
function stateOf(files: readonly CheckpointFile[]): ResumeState {
  const state: Record<string, string> = {};
  for (const entry of files) state[entry.path] = entry.hash;
  return state;
}

/** A checkpoint of `long-task-300` at `step` that records `files`. */
function makeCheckpoint(
  step: number,
  files: readonly CheckpointFile[],
  ledger: readonly LedgerEntry[] = [],
): Checkpoint {
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-300",
    step,
    nextStep: `${step + 1}: the next step`,
    lastGreenTest: { step, command: "npm test", ok: true },
    ledger,
    assumptions: [{ id: "A-1", text: "the suite stays under 60s" }],
    files,
    effects: emptyEffectAnswers(),
  };
}

/** The recorded paths of a list of files, in order. */
function paths(files: readonly { readonly path: string }[]): string[] {
  return files.map((entry) => entry.path);
}

/** A plan summarised for a comparison: the part that says what is resumed and what is skipped. */
function summary(plan: ResumePlan): unknown {
  return {
    resumed: plan.resumed,
    taskId: plan.taskId,
    step: plan.step,
    checkpointStep: plan.checkpoint === null ? null : plan.checkpoint.step,
    unchanged: paths(plan.unchanged),
    changed: plan.changed.map((entry) => [entry.path, entry.recorded, entry.current]),
    missing: plan.missing.map((entry) => [entry.path, entry.recorded]),
    stale: plan.stale.map((entry) => [entry.step, paths(entry.changed), paths(entry.missing)]),
  };
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume from a checkpoint", () => {
  const list = fixtureList();

  // The tree is where step 6 left it: the last checkpoint is chosen and every file it records is
  // unchanged, so every file is skipped.
  const fresh = resume(list, fixtureState("state-step6.json"));
  assert.equal(fresh.resumed, true);
  assert.equal(fresh.taskId, "long-task-300");
  assert.notEqual(fresh.checkpoint, null);
  assert.equal(fresh.step, 6);
  assert.equal(fresh.checkpoint?.step, 6);
  assert.equal(fresh.nextStep, "7: write the fixtures");
  assert.deepEqual(paths(fresh.unchanged), [
    "process/checkpoint/schema.ts",
    "process/checkpoint/writer.ts",
    "tests/checkpoint/resume.test.ts",
  ]);
  assert.deepEqual(fresh.changed, []);
  assert.deepEqual(fresh.missing, []);
  assert.deepEqual(fresh.stale, []);
  assert.equal(fresh.ledger.length, 4, "the ledger of step 6 is carried forward");
  assert.equal(fresh.lastGreenTest?.step, 6);

  // The tree was rolled back to step 4 (LONG-025): step 6 records a hash for schema.ts that the
  // tree no longer has, so step 6 is stale and the previous checkpoint, step 4, is resumed from.
  const rolledBack = resume(list, fixtureState("state-rollback-step4.json"));
  assert.equal(rolledBack.resumed, true);
  assert.equal(rolledBack.checkpoint?.step, 4);
  assert.equal(rolledBack.nextStep, "5: add the resume plan");
  assert.deepEqual(rolledBack.changed, []);
  assert.deepEqual(rolledBack.missing, []);
  assert.deepEqual(paths(rolledBack.unchanged), [
    "process/checkpoint/schema.ts",
    "process/checkpoint/writer.ts",
    "tests/checkpoint/resume.test.ts",
  ]);
  assert.equal(rolledBack.ledger.length, 2, "the ledger of step 4, not of step 6");
  // The changed file is reported for a re-check, with the hash recorded and the hash on disk.
  assert.deepEqual(rolledBack.stale, [
    {
      taskId: "long-task-300",
      step: 6,
      changed: [
        { path: "process/checkpoint/schema.ts", recorded: hash("5"), current: hash("1") },
      ],
      missing: [],
    },
  ]);

  // Rolled back further, to step 2: both step 6 and step 4 are stale and step 2 is resumed from.
  const rolledBackTwice = resume(list, fixtureState("state-rollback-step2.json"));
  assert.equal(rolledBackTwice.resumed, true);
  assert.equal(rolledBackTwice.checkpoint?.step, 2);
  assert.deepEqual(paths(rolledBackTwice.unchanged), ["process/checkpoint/schema.ts", "process/checkpoint/writer.ts"]);
  assert.deepEqual(
    rolledBackTwice.stale.map((entry) => entry.step),
    [6, 4],
    "the stale checkpoints are reported newest first",
  );

  // A tree that matches no checkpoint: nothing is resumed from, and the newest checkpoint's files
  // say what would have to be re-checked or restored.
  const none = resume(list, fixtureState("state-all-stale.json"));
  assert.equal(none.resumed, false);
  assert.equal(none.checkpoint, null);
  assert.equal(none.step, 6, "the newest checkpoint is the one described");
  assert.deepEqual(none.unchanged, []);
  assert.deepEqual(none.changed.map((entry) => entry.path), [
    "process/checkpoint/schema.ts",
    "process/checkpoint/writer.ts",
  ]);
  assert.deepEqual(none.missing, [
    { path: "tests/checkpoint/resume.test.ts", recorded: hash("4") },
  ]);
  assert.deepEqual(none.stale.map((entry) => entry.step), [4, 2]);
  assert.deepEqual(none.ledger, []);
  assert.equal(none.effects, null);
  assert.equal(none.nextStep, null);
  assert.equal(none.lastGreenTest, null);
});

// ---------------------------------------------------------------------------------------------
// 2. the file diff
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume classifies every recorded file as unchanged, changed or missing", () => {
  const checkpoint = makeCheckpoint(1, [file("src/a.ts", "1"), file("src/b.ts", "2"), file("src/c.ts", "3")]);
  const state: ResumeState = {
    "src/a.ts": hash("1"), // unchanged
    "src/b.ts": hash("9"), // changed
    // src/c.ts is not in the tree at all
  };

  const diff = compareCheckpointFiles(checkpoint, state);
  assert.deepEqual(diff.unchanged, [file("src/a.ts", "1")]);
  assert.deepEqual(diff.changed, [
    { path: "src/b.ts", recorded: hash("2"), current: hash("9") },
  ]);
  assert.deepEqual(diff.missing, [{ path: "src/c.ts", recorded: hash("3") }]);
  assert.equal(diff.fresh, false, "a changed or a missing file makes the checkpoint stale");

  // The plan reports the same three lists, in the order the checkpoint records the files.
  const plan = resume([checkpoint], state);
  assert.equal(plan.resumed, false);
  assert.equal(plan.checkpoint, null);
  assert.equal(plan.step, 1);
  assert.deepEqual(plan.unchanged, diff.unchanged);
  assert.deepEqual(plan.changed, diff.changed);
  assert.deepEqual(plan.missing, diff.missing);
  assert.deepEqual(plan.stale, [], "there is no older checkpoint to fall back to");

  // Every file matching is a fresh checkpoint: all three are skipped.
  const allMatch = resume([checkpoint], stateOf(checkpoint.files));
  assert.equal(allMatch.resumed, true);
  assert.deepEqual(paths(allMatch.unchanged), ["src/a.ts", "src/b.ts", "src/c.ts"]);
  assert.deepEqual(allMatch.changed, []);
  assert.deepEqual(allMatch.missing, []);

  // A checkpoint that records no files makes no claim about the tree: it is fresh for any state.
  const empty = makeCheckpoint(2, []);
  const anyState = resume([empty], { "src/a.ts": hash("7") });
  assert.equal(anyState.resumed, true);
  assert.equal(anyState.checkpoint?.step, 2);
  assert.deepEqual(anyState.unchanged, []);
  assert.equal(compareCheckpointFiles(empty, {}).fresh, true);

  // An untracked file in the tree is not a recorded file: it changes nothing.
  const untracked = resume([checkpoint], { ...stateOf(checkpoint.files), "README.md": hash("e") });
  assert.equal(untracked.resumed, true);
  assert.deepEqual(paths(untracked.unchanged), ["src/a.ts", "src/b.ts", "src/c.ts"]);
});

// ---------------------------------------------------------------------------------------------
// 3. the resume order and the per-task lookup
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume tries the checkpoints by step descending, one task at a time", () => {
  const two = makeCheckpoint(2, [file("src/a.ts", "1")]);
  const five = makeCheckpoint(5, [file("src/a.ts", "1")]);
  const seven = makeCheckpoint(7, [file("src/a.ts", "1")]);

  // The list is not sorted; the resume order is by step descending.
  assert.deepEqual(
    resumeCandidates([five, two, seven]).map((checkpoint) => checkpoint.step),
    [7, 5, 2],
  );

  // Two checkpoints at the same step: the later entry in the list comes first, the same
  // preference `lastCheckpoint` has.
  const tieA = makeCheckpoint(4, [file("src/a.ts", "1")]);
  const tieB = makeCheckpoint(4, [file("src/a.ts", "1"), file("src/b.ts", "2")]);
  assert.deepEqual(resumeCandidates([tieA, tieB]), [tieB, tieA]);
  const tiePlan = resume([tieA, tieB], stateOf(tieB.files));
  assert.equal(tiePlan.checkpoint, tieB, "the later entry at a step is tried first");
  assert.deepEqual(tiePlan.stale, [], "it is fresh, so nothing was passed over");

  // The list may hold several tasks. With no option, the task of the last checkpoint is the one
  // resumed: long-task-300's step 6 is the greatest step in the fixture list, so the default is
  // the same plan as asking for long-task-300 by name.
  const list = fixtureList();
  const state6 = fixtureState("state-step6.json");
  const defaultTask = resume(list, state6);
  assert.equal(defaultTask.taskId, "long-task-300");
  assert.equal(defaultTask.checkpoint?.step, 6);
  assert.deepEqual(summary(defaultTask), summary(resume(list, state6, { taskId: "long-task-300" })));

  // `taskId` picks the other task, and only its checkpoints are candidates. long-task-301 records
  // no files, so it resumes from its step 3 whatever the tree holds.
  const perTask = resume(list, state6, { taskId: "long-task-301" });
  assert.equal(perTask.taskId, "long-task-301");
  assert.equal(perTask.resumed, true);
  assert.equal(perTask.checkpoint?.step, 3);
  assert.deepEqual(perTask.unchanged, []);
  assert.deepEqual(
    resumeCandidates(list, "long-task-300").map((checkpoint) => checkpoint.step),
    [6, 4, 2],
  );
  assert.deepEqual(resumeCandidates(list, "long-task-301").map((checkpoint) => checkpoint.step), [3]);

  // The default task is the one that got furthest: a list whose greatest step belongs to another
  // task resumes that task.
  const farAhead: Checkpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-302",
    step: 9,
    ledger: [],
    files: [],
    effects: emptyEffectAnswers(),
  };
  const defaultOther = resume([makeCheckpoint(2, [file("src/a.ts", "1")]), farAhead], {});
  assert.equal(defaultOther.taskId, "long-task-302");
  assert.equal(defaultOther.resumed, true);
  assert.equal(defaultOther.checkpoint, farAhead);

  // A task no checkpoint carries: the empty plan, with the requested task named.
  const unknown = resume(list, fixtureState("state-step6.json"), { taskId: "long-task-999" });
  assert.deepEqual(summary(unknown), {
    resumed: false,
    taskId: "long-task-999",
    step: null,
    checkpointStep: null,
    unchanged: [],
    changed: [],
    missing: [],
    stale: [],
  });

  // An empty list has nothing to resume from.
  const nothing = resume([], { "src/a.ts": hash("1") });
  assert.deepEqual(summary(nothing), {
    resumed: false,
    taskId: null,
    step: null,
    checkpointStep: null,
    unchanged: [],
    changed: [],
    missing: [],
    stale: [],
  });
  assert.deepEqual(resumeCandidates([]), []);

  // Another task's checkpoint is never used as a fallback: the ledger belongs to its task. Task
  // long-task-300's only checkpoint is stale and long-task-301's is fresh, and the plan stays
  // with long-task-300 and resumes from nothing.
  const onlyStale = makeCheckpoint(2, [file("src/a.ts", "1")]);
  const otherTask: Checkpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-301",
    step: 9,
    ledger: [{ check: "none", file: "README.md", line: 1, span: "1-1", status: "planned" }],
    files: [],
    effects: emptyEffectAnswers(),
  };
  const stay = resume([onlyStale, otherTask], { "src/a.ts": hash("9") }, { taskId: "long-task-300" });
  assert.equal(stay.resumed, false);
  assert.equal(stay.checkpoint, null);
  assert.equal(stay.taskId, "long-task-300");
  assert.deepEqual(stay.ledger, []);
  assert.deepEqual(stay.changed.map((entry) => entry.path), ["src/a.ts"]);
  assert.deepEqual(stay.stale, [], "the other task's checkpoint is not a candidate");
});

// ---------------------------------------------------------------------------------------------
// 4. what the plan carries forward
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume carries the ledger, the assumption log, the next step and the effects", () => {
  const list = fixtureList();
  const plan = resume(list, fixtureState("state-step6.json"));
  const chosen = plan.checkpoint;
  assert.notEqual(chosen, null);
  if (chosen === null) return;

  assert.deepEqual(plan.ledger, chosen.ledger);
  assert.deepEqual(plan.assumptions, chosen.assumptions);
  assert.equal(plan.nextStep, chosen.nextStep);
  assert.deepEqual(plan.lastGreenTest, chosen.lastGreenTest);
  assert.deepEqual(plan.effects, chosen.effects);
  assert.equal(plan.step, chosen.step);

  // The plan is its own object: the ledger and the assumption log are copied, not shared, so a
  // resumed session cannot reach back into the checkpoint it came from.
  assert.notEqual(plan.ledger, chosen.ledger);
  assert.notEqual(plan.assumptions, chosen.assumptions);

  // The optional fields of a checkpoint are the null and empty forms in the plan.
  const bare: Checkpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-300",
    step: 1,
    nextStep: null,
    lastGreenTest: null,
    ledger: [],
    files: [file("src/a.ts", "1")],
    effects: emptyEffectAnswers(),
  };
  const barePlan = resume([bare], stateOf(bare.files));
  assert.equal(barePlan.resumed, true);
  assert.equal(barePlan.nextStep, null, "an explicit null next step stays null");
  assert.equal(barePlan.lastGreenTest, null);
  assert.deepEqual(barePlan.assumptions, [], "a checkpoint with no assumption log gives an empty one");
  assert.deepEqual(barePlan.ledger, []);
  assert.deepEqual(barePlan.effects, emptyEffectAnswers());

  // Nothing carried forward when nothing is resumed from.
  const none = resume(list, fixtureState("state-all-stale.json"));
  assert.deepEqual(none.ledger, []);
  assert.deepEqual(none.assumptions, []);
  assert.equal(none.effects, null);
  assert.equal(none.nextStep, null);
  assert.equal(none.lastGreenTest, null);
});

// ---------------------------------------------------------------------------------------------
// 5. purity
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume is a pure function of the list and the state", () => {
  const list = fixtureList();
  const state = fixtureState("state-rollback-step4.json");
  const listBefore = JSON.stringify(list);
  const stateBefore = JSON.stringify(state);

  const first = resume(list, state);
  const second = resume(list, state);

  assert.deepEqual(first, second, "two calls on the same input give the same plan");
  assert.equal(JSON.stringify(list), listBefore, "the checkpoint list is not modified");
  assert.equal(JSON.stringify(state), stateBefore, "the state is not modified");
  assert.equal(
    first.checkpoint,
    list.find((checkpoint) => checkpoint.step === 4),
    "the plan points at the checkpoint in the list, it does not copy it",
  );

  // The list order does not matter when the steps are distinct: the same checkpoint is chosen.
  assert.deepEqual(summary(resume([...list].reverse(), state)), summary(first));

  // A path named like an Object.prototype member is not a file in the tree: it is missing.
  const proto = makeCheckpoint(1, [file("constructor", "1")]);
  const protoPlan = resume([proto], {});
  assert.equal(protoPlan.resumed, false);
  assert.deepEqual(protoPlan.missing, [{ path: "constructor", recorded: hash("1") }]);
  assert.deepEqual(protoPlan.unchanged, []);
  assert.deepEqual(protoPlan.changed, []);

  // A state value that is not a string is no hash: the recorded file counts as missing.
  const notAString = { "src/a.ts": 7 } as unknown as ResumeState;
  const weird = resume([makeCheckpoint(1, [file("src/a.ts", "1")])], notAString);
  assert.equal(weird.resumed, false);
  assert.deepEqual(weird.missing, [{ path: "src/a.ts", recorded: hash("1") }]);

  // The fixture list reads back through the writer unchanged.
  assert.equal(readCheckpointList(join(FIXTURES, "resume-list.json")).length, 4);
});

// ---------------------------------------------------------------------------------------------
// 6. what makes a checkpoint stale
// ---------------------------------------------------------------------------------------------

test("checkpoint: resume passes over a stale checkpoint and falls back to the previous one", () => {
  const step2 = makeCheckpoint(2, [file("src/a.ts", "1"), file("src/b.ts", "2")]);
  const step4 = makeCheckpoint(4, [file("src/a.ts", "1"), file("src/b.ts", "2"), file("src/c.ts", "3")]);
  const step6 = makeCheckpoint(6, [
    file("src/a.ts", "1"),
    file("src/b.ts", "2"),
    file("src/c.ts", "3"),
    file("src/d.ts", "4"),
  ]);
  const list = [step2, step4, step6];

  // The tree is at step 6: the last checkpoint is chosen.
  assert.equal(resume(list, stateOf(step6.files)).checkpoint, step6);

  // src/d.ts was removed: step 6 is stale, step 4 is chosen, and step 6 is reported as stale
  // with the missing file.
  const missing = resume(list, stateOf(step4.files));
  assert.equal(missing.resumed, true);
  assert.equal(missing.checkpoint, step4);
  assert.deepEqual(missing.stale, [
    { taskId: "long-task-300", step: 6, changed: [], missing: [{ path: "src/d.ts", recorded: hash("4") }] },
  ]);
  assert.deepEqual(paths(missing.unchanged), ["src/a.ts", "src/b.ts", "src/c.ts"]);

  // src/d.ts is there but different: step 6 is stale because of a changed file, which the plan
  // reports for a re-check.
  const changed = resume(list, { ...stateOf(step4.files), "src/d.ts": hash("f") });
  assert.equal(changed.checkpoint, step4);
  assert.deepEqual(changed.stale, [
    {
      taskId: "long-task-300",
      step: 6,
      changed: [{ path: "src/d.ts", recorded: hash("4"), current: hash("f") }],
      missing: [],
    },
  ]);

  // A stale checkpoint is never resumed from, however far down the list the fresh one is.
  const deep = resume(list, stateOf(step2.files));
  assert.equal(deep.resumed, true);
  assert.equal(deep.checkpoint, step2);
  assert.deepEqual(deep.stale.map((entry) => entry.step), [6, 4]);
  assert.deepEqual(
    deep.stale.map((entry) => entry.missing.length),
    [2, 1],
    "each stale checkpoint reports the files that made it stale",
  );

  // An older checkpoint is never examined once a newer one is fresh: the resume order is
  // descending, so step 6 is chosen and nothing is passed over.
  const newerFresh = resume(list, stateOf(step6.files));
  assert.equal(newerFresh.checkpoint, step6);
  assert.deepEqual(newerFresh.stale, []);

  // The plan of a fresh checkpoint reports no changed or missing files of its own.
  assert.deepEqual(newerFresh.changed, []);
  assert.deepEqual(newerFresh.missing, []);
});
