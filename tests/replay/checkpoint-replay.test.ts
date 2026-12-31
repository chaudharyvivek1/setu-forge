/** WP-131 acceptance test — checkpoint replay with recorded handlers
 *  (`process/replay/checkpoint-replay.ts`).
 *
 * Plan: LONG-029 / `11-long-tasks/failure-replay.md` — "A failed long task is replayed from its
 * last checkpoint with the recorded effect handlers: same time, same randomness, same tool
 * answers. The replay is deterministic, so the failure reproduces at the same step." and "The
 * replay is what turns a postmortem into a test: the failing step becomes a regression case with
 * the same inputs, and the next run of the benchmark includes it."
 * LONG-015 / `11-long-tasks/checkpointing.md` — "A checkpoint is the smallest state that lets a
 * fresh session continue: the ledger, the assumption log, the last green test result, the list of
 * changed files with their hashes, and the next step." and "a checkpoint that cannot be resumed
 * from is a bug in the task, not in the runtime".
 * VER-052 / `06-verification/replay-exact.md` — "A replayed long task fails at the same step with
 * the same message. Method: replay the recorded run and compare the trace."
 * Work package: WP-131 (Replay: checkpoint replay with recorded handlers).
 *
 * The acceptance test `replay: checkpoint replay with recorded handlers` walks the two things
 * WP-131 asks for: a seven-step long task is recorded once with the live handlers and fails at
 * step 7; the checkpoint it wrote at step 3 covers the first three of its effects, so the replay
 * runs steps 4..7 with the recorded answers, reproduces the transcript, the failure message and
 * the state it ends in; then one recorded answer is changed and the replay reports it as the
 * first divergence at that replayed step.
 *
 * Sections:
 *   1. "replay: checkpoint replay with recorded handlers" — the acceptance test;
 *   2. where the replay starts: the checkpoint's effect answers are the prefix of the recording,
 *      the steps the checkpoint covers are not run again, and the resume plan is handed to the
 *      task;
 *   3. the state: the hash of a state, what it is compared with, and what it is not;
 *   4. a changed answer, and what it cascades to;
 *   5. resuming: a stale newest checkpoint falls back, and what makes a replay impossible;
 *   6. the tape: a run that performs more effects than were recorded aborts, and a task that
 *      throws leaves no state;
 *   7. the fixtures in tests/fixtures/replay-checkpoint/;
 *   8. determinism and purity: two replays agree and the inputs are never modified;
 *   9. the report and its rendering.
 *
 * The fixtures live in tests/fixtures/replay-checkpoint/: one `.json` file per case, carrying the
 * checkpoint list, the state, the recording, the optional second tape, the calls the re-run makes,
 * the state it ends in, and the report the replay must produce.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CHECKPOINT_SCHEMA_VERSION, type Checkpoint, type JsonValue } from "../../process/checkpoint/schema.js";
import { parseCheckpointList } from "../../process/checkpoint/writer.js";
import { recordEffects, type FailureMatch, type Recording, type ReplayEffect, type ReplayHandlers } from "../../process/replay/harness.js";
import {
  CheckpointReplayError,
  recordedEffectCount,
  renderCheckpointReplayReport,
  replayFromCheckpoint,
  stateHash,
  type CheckpointReplayTask,
  type ReplayStart,
  type ReplayState,
} from "../../process/replay/checkpoint-replay.js";

/** The compiled test runs from dist/tests/replay, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "replay-checkpoint");

/** The long task these tests replay. */
const TASK_ID = "long-task-200";

/** A content hash in the shape `contentHash` produces: 64 hex digits. */
function h(ch: string): string {
  return ch.repeat(64);
}

/** The tree the task starts from — and, since steps 1..3 change no file, the tree the checkpoint
 *  at step 3 describes. */
const initialState: ReplayState = {
  "docs/plan.md": h("p"),
  "src/b.ts": h("b"),
};

// ---- 1. the task, the checkpoint and the acceptance test -------------------------------------

/** The long task, written as one function of the effect handlers and the resume start, so the
 *  same code runs live from step 0 and replayed from the checkpoint at step 3.
 *
 *   step 1  ask the clock          step 5  ask the model for the edit
 *   step 2  draw a random number   step 6  write the edit
 *   step 3  run the suite          step 7  run the gate, which fails
 *   step 4  read the plan
 *
 * A step at or before `start.step` is already done and is not run again. */
function longTask(handlers: ReplayHandlers, start: ReplayStart): { state: ReplayState; failure?: string } {
  const state: Record<string, string> = { ...start.state };
  let plan = "";
  let edit = "";

  if (start.step < 1) handlers.clock();
  if (start.step < 2) handlers.random();
  if (start.step < 3) handlers.tool("run_tests", { command: "npm test" });
  if (start.step < 4) plan = String(handlers.tool("read_file", { path: "docs/plan.md" }));
  if (start.step < 5) edit = String(handlers.llm(`edit for plan: ${plan}`));
  if (start.step < 6) {
    handlers.tool("write_file", { path: "src/a.ts", text: edit });
    state["src/a.ts"] = h(edit.length % 2 === 0 ? "e" : "o");
  }
  if (start.step < 7) {
    const gate = handlers.tool("run_gate", { command: "npm test" });
    if (gate !== "ok") return { state, failure: `gate failed: ${JSON.stringify(gate)}` };
  }
  return { state };
}

/** The live handlers of the run that failed: a clock that ticks on every read, one random draw,
 *  a suite that passes, a plan that reads back, a model that answers, a write that succeeds and a
 *  gate that fails. */
function liveHandlers(): ReplayHandlers {
  let ticks = 0;
  return {
    clock: (): string => `2026-01-31T09:00:0${ticks++}Z`,
    random: (): JsonValue => 0.5,
    tool: (name: string, args: JsonValue): JsonValue => {
      switch (name) {
        case "run_tests":
          return { failed: 0, passed: 533 };
        case "read_file":
          return "# plan: replay from the last checkpoint";
        case "write_file":
          return "written";
        case "run_gate":
          return "npm test exited 1";
        default:
          throw new Error(`unknown tool ${name}: ${JSON.stringify(args)}`);
      }
    },
    llm: (prompt: string): JsonValue => `edit for ${prompt.length} chars`,
  };
}

/** The start a run from step `step` is handed: the state the task starts from and nothing carried
 *  forward, which is what a run from step 0 looks like. */
function startAt(step: number): ReplayStart {
  return {
    taskId: TASK_ID,
    step,
    nextStep: null,
    lastGreenTest: null,
    ledger: [],
    assumptions: [],
    state: initialState,
  };
}

/** The checkpoint the run wrote after step 3: the tree it had then, the ledger, the last green
 *  test and the three effect answers of steps 1..3. */
function checkpointAtStep3(): Checkpoint {
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: TASK_ID,
    step: 3,
    nextStep: "4: read the plan and ask the model for the edit",
    lastGreenTest: { step: 3, command: "npm test", ok: true },
    ledger: [
      { check: "npm test", file: "docs/plan.md", status: "verified" },
      { check: "npm test", file: "src/b.ts", status: "verified" },
    ],
    assumptions: [{ expiresAtStep: 12, id: "A-1", text: "the plan is stable" }],
    files: [
      { path: "docs/plan.md", hash: h("p") },
      { path: "src/b.ts", hash: h("b") },
    ],
    effects: {
      clock: [{ step: 1, instant: "2026-01-31T09:00:00Z" }],
      randomness: [{ step: 2, value: 0.5 }],
      tools: [{ step: 3, tool: "run_tests", answer: { failed: 0, passed: 533 } }],
    },
  };
}

/** Record the whole run against the live handlers: the seven effects it performed, the message it
 *  failed with, and the state it ended in. */
function recordRun(): { recording: Recording; end: { state: ReplayState; failure?: string } } {
  const recorded = recordEffects(liveHandlers(), TASK_ID);
  const end = longTask(recorded.handlers, startAt(0));
  assert.equal(end.failure !== undefined, true, "the recorded run must fail");
  return { recording: { ...recorded.recording, failure: end.failure ?? null }, end };
}

/** A copy of a recording with the answer of one tool step changed — the tape of "what if the tool
 *  had answered differently?". */
function withToolAnswer(recording: Recording, step: number, answer: JsonValue): Recording {
  const steps: ReplayEffect[] = recording.steps.map((effect, index) => {
    if (index !== step) return effect;
    if (effect.kind !== "tool") throw new Error(`step ${step} is not a tool call`);
    return { kind: "tool", tool: effect.tool, args: effect.args, answer };
  });
  return { ...recording, steps };
}

/** A copy of a recording with the response of one llm step changed. */
function withLlmResponse(recording: Recording, step: number, response: JsonValue): Recording {
  const steps: ReplayEffect[] = recording.steps.map((effect, index) => {
    if (index !== step) return effect;
    if (effect.kind !== "llm") throw new Error(`step ${step} is not an llm call`);
    return { kind: "llm", prompt: effect.prompt, response };
  });
  return { ...recording, steps };
}

test("replay: checkpoint replay with recorded handlers", () => {
  const { recording, end } = recordRun();
  assert.equal(recording.steps.length, 7, "the recorded run performed seven effects");
  assert.deepEqual(
    recording.steps.map((step) => step.kind),
    ["clock", "random", "tool", "tool", "llm", "tool", "tool"],
  );
  assert.equal(recording.failure, 'gate failed: "npm test exited 1"');

  const checkpoint = checkpointAtStep3();
  const expectedStateHash = stateHash(end.state);

  // 1. The checkpoint at step 3 replays steps 4..7 with the recorded answers: the first three
  //    effects are the checkpoint's own record and are not run again.
  const replayed = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    expectedStateHash,
  });
  assert.equal(replayed.report.checkpointStep, 3);
  assert.equal(replayed.report.replayedFrom, 4, "the replay starts at step 4");
  assert.equal(replayed.report.totalSteps, 7);
  assert.equal(replayed.report.prefixSteps, 3, "the checkpoint recorded three effects");
  assert.equal(replayed.report.recordedSteps, 4, "four effects are replayed");
  assert.equal(replayed.report.replayedSteps, 4, "the re-run performed four effects");
  assert.equal(replayed.report.reproduced, true);
  assert.equal(replayed.report.first, null);
  assert.deepEqual(replayed.report.divergences, []);
  assert.equal(replayed.report.aborted, false);
  assert.deepEqual(replayed.report.failure, {
    recorded: recording.failure,
    replayed: recording.failure,
    same: true,
  });
  assert.equal(replayed.outcome.ok, false);
  assert.equal(
    replayed.outcome.ok ? "the replayed run did not fail" : replayed.outcome.message,
    recording.failure,
  );

  // 2. It reaches the same final state, and the report carries its hash.
  assert.equal(replayed.report.stateHash, expectedStateHash);
  assert.equal(replayed.report.expectedStateHash, expectedStateHash);
  assert.equal(replayed.report.stateMatches, true);
  assert.deepEqual(replayed.finalState, end.state, "the replay ends in the recorded state");
  assert.equal(stateHash(replayed.finalState ?? {}), expectedStateHash);

  // 3. And it reproduces every time: the replay is deterministic.
  const again = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    expectedStateHash,
  });
  assert.deepEqual(again.report, replayed.report);
  assert.deepEqual(again.outcome, replayed.outcome);

  // 4. A changed answer is reported as a divergence, at the step it was replayed at. The gate is
  //    effect 6 of the recording, so effect 3 of the replayed transcript — task step 7.
  const changed = withToolAnswer(recording, 6, "ok");
  const diverged = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    answers: changed,
    expectedStateHash,
  });
  assert.equal(diverged.report.reproduced, false);
  assert.ok(diverged.report.first !== null, "a changed answer is a divergence");
  assert.equal(diverged.report.first.step, 3, "the fourth replayed effect");
  assert.equal(diverged.report.replayedFrom + diverged.report.first.step, 7, "task step 7");
  assert.equal(diverged.report.first.field, "answer");
  assert.equal(
    diverged.report.first.message,
    'tool answer differs — recorded "npm test exited 1", replayed "ok"',
  );
  assert.deepEqual(diverged.report.first.recorded, recording.steps[6]);
  const replayedStep = diverged.report.first.replayed;
  assert.ok(replayedStep !== null && replayedStep.kind === "tool");
  assert.equal(replayedStep.answer, "ok");
  assert.deepEqual(diverged.report.divergences.map((d) => d.step), [3]);
  assert.equal(diverged.report.replayedSteps, 4, "the run still performed all four effects");
  // The gate passed this time, so the run no longer fails where the recording says it did...
  assert.equal(diverged.outcome.ok, true);
  assert.equal(diverged.report.failure?.same, false);
  assert.equal(diverged.report.failure?.replayed, null);
  // ... and the state it ends in is still the recorded one.
  assert.equal(diverged.report.stateMatches, true);
  assert.equal(diverged.report.stateHash, expectedStateHash);
});

// ---- 2. where the replay starts ---------------------------------------------------------------

test("replay: the checkpoint's effect answers are the prefix of the recording", () => {
  const { recording } = recordRun();
  const checkpoint = checkpointAtStep3();

  assert.equal(recordedEffectCount(checkpoint.effects), 3);
  assert.equal(recordedEffectCount({ clock: [], randomness: [], tools: [] }), 0);
  assert.equal(
    recordedEffectCount({
      clock: [{ step: 1, instant: "2026-01-31T09:00:00Z" }],
      randomness: [
        { step: 1, value: 0.5 },
        { step: 2, value: 0.25 },
      ],
      tools: [{ step: 2, tool: "read_file", answer: "x" }],
    }),
    4,
    "the three lists are counted together",
  );

  // The task is handed the resume plan's carried-forward fields and the tree it starts from.
  let seen: ReplayStart | null = null;
  const spy: CheckpointReplayTask = (handlers, start) => {
    seen = start;
    return longTask(handlers, start);
  };
  const result = replayFromCheckpoint([checkpoint], initialState, spy, { recording });
  assert.ok(seen !== null, "the task was run");
  const start: ReplayStart = seen;
  assert.equal(start.taskId, TASK_ID);
  assert.equal(start.step, 3, "the last step already done");
  assert.equal(start.nextStep, checkpoint.nextStep);
  assert.deepEqual(start.lastGreenTest, checkpoint.lastGreenTest);
  assert.deepEqual(start.ledger, checkpoint.ledger);
  assert.deepEqual(start.assumptions, checkpoint.assumptions);
  assert.deepEqual(start.state, initialState);
  assert.equal(result.plan.resumed, true);
  assert.equal(result.plan.checkpoint, checkpoint);

  // A checkpoint that recorded no effect answers replays the whole recording from its first
  // effect: there is no prefix to skip.
  const bare: Checkpoint = {
    ...checkpoint,
    step: 0,
    files: [],
    effects: { clock: [], randomness: [], tools: [] },
  };
  const whole = replayFromCheckpoint([bare], initialState, longTask, { recording });
  assert.equal(whole.report.checkpointStep, 0);
  assert.equal(whole.report.replayedFrom, 1);
  assert.equal(whole.report.prefixSteps, 0);
  assert.equal(whole.report.recordedSteps, 7);
  assert.equal(whole.report.replayedSteps, 7);
  assert.equal(whole.report.reproduced, true);
  assert.equal(whole.report.stateMatches, null, "no expected state hash was given");
  assert.equal(whole.report.expectedStateHash, null);
});

// ---- 3. the state ---------------------------------------------------------------------------

test("replay: the final state is reported as a hash and compared with the recorded one", () => {
  const { recording, end } = recordRun();
  const checkpoint = checkpointAtStep3();
  const expected = stateHash(end.state);

  // The hash is a sha256 hex digest, and it is a hash of the state: the order the paths were
  // inserted in does not matter, a path or a file hash that differs does.
  assert.match(expected, /^[0-9a-f]{64}$/);
  assert.equal(stateHash({ "a.ts": h("a"), "b.ts": h("b") }), stateHash({ "b.ts": h("b"), "a.ts": h("a") }));
  assert.notEqual(stateHash({ "a.ts": h("a") }), stateHash({ "a.ts": h("b") }));
  assert.notEqual(stateHash({ "a.ts": h("a") }), stateHash({ "a.ts": h("a"), "b.ts": h("b") }));
  assert.equal(stateHash({}), stateHash({}));

  // The state the run ends in hashes to the recorded one.
  const matched = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    expectedStateHash: expected,
  });
  assert.equal(matched.report.stateMatches, true);
  assert.equal(matched.report.reproduced, true);
  assert.equal(matched.report.stateHash, expected);

  // A state that is not the recorded one is reported as such, and the replay is not reproduced
  // even though the transcript matched.
  const other = stateHash({ "src/a.ts": h("z") });
  const mismatched = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    expectedStateHash: other,
  });
  assert.equal(mismatched.report.stateMatches, false);
  assert.equal(mismatched.report.stateHash, expected);
  assert.equal(mismatched.report.expectedStateHash, other);
  assert.equal(mismatched.report.reproduced, false);
  assert.equal(mismatched.report.first, null, "the transcript itself matched");
  assert.deepEqual(mismatched.report.divergences, []);

  // Without an expected hash the state is reported and not compared.
  const unchecked = replayFromCheckpoint([checkpoint], initialState, longTask, { recording });
  assert.equal(unchecked.report.stateHash, expected);
  assert.equal(unchecked.report.expectedStateHash, null);
  assert.equal(unchecked.report.stateMatches, null);
  assert.equal(unchecked.report.reproduced, true);
});

// ---- 4. a changed answer --------------------------------------------------------------------

test("replay: a changed recorded answer is reported as a divergence and cascades", () => {
  const { recording } = recordRun();
  const checkpoint = checkpointAtStep3();

  // The model's answer at step 5 — effect 4 of the recording, effect 1 of the replayed
  // transcript. The prompt carries the plan the run read at step 4, so a changed answer is
  // reported at the response, not the prompt.
  assert.equal(recording.steps[4]?.kind, "llm", "effect 4 is the model call");
  const changed = withLlmResponse(recording, 4, "something else");
  const diverged = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    answers: changed,
  });
  assert.equal(diverged.report.reproduced, false);
  assert.ok(diverged.report.first !== null);
  assert.equal(diverged.report.first.step, 1);
  assert.equal(diverged.report.first.field, "response");
  // The edit the model answered is written at the next step, so the changed answer cascades to
  // the arguments of the write — a second divergence, after the first one.
  assert.deepEqual(diverged.report.divergences.map((d) => d.step), [1, 2]);
  assert.deepEqual(
    diverged.report.divergences.map((d) => d.field),
    ["response", "args"],
  );

  // A changed answer to a call that was already recorded at a prefix step is never handed to the
  // run: the prefix is not replayed, so the divergence is not reported.
  const prefixChanged = withToolAnswer(recording, 2, { failed: 1, passed: 532 });
  const prefix = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    answers: prefixChanged,
  });
  assert.equal(prefix.report.reproduced, true, "the prefix is the checkpoint's record, not the tape");
  assert.equal(prefix.report.prefixSteps, 3);
  assert.deepEqual(prefix.report.divergences, []);
});

// ---- 5. resuming ----------------------------------------------------------------------------

test("replay: a stale newest checkpoint falls back, and some replays cannot start", () => {
  const { recording } = recordRun();
  const checkpoint = checkpointAtStep3();

  // A newer checkpoint that records a file hash the tree no longer has: the replay falls back to
  // the checkpoint that still describes the tree.
  const stale: Checkpoint = {
    ...checkpoint,
    step: 5,
    nextStep: "6: write the edit",
    files: [{ path: "src/b.ts", hash: h("z") }],
    effects: {
      clock: [{ step: 1, instant: "2026-01-31T09:00:00Z" }],
      randomness: [{ step: 2, value: 0.5 }],
      tools: [{ step: 3, tool: "run_tests", answer: { failed: 0, passed: 533 } }],
    },
  };
  const fell = replayFromCheckpoint([checkpoint, stale], initialState, longTask, { recording });
  assert.equal(fell.report.checkpointStep, 3, "the stale step 5 checkpoint is passed over");
  assert.equal(fell.report.reproduced, true);
  assert.deepEqual(fell.plan.stale.map((entry) => entry.step), [5]);
  assert.deepEqual(fell.plan.stale[0]?.changed.map((file) => file.path), ["src/b.ts"]);

  // A checkpoint of another task is never used: with `taskId` the replay picks the right one.
  const otherTask: Checkpoint = { ...checkpoint, taskId: "long-task-201", step: 9 };
  const chosen = replayFromCheckpoint([otherTask, checkpoint], initialState, longTask, {
    recording,
    taskId: TASK_ID,
  });
  assert.equal(chosen.report.taskId, TASK_ID);
  assert.equal(chosen.report.checkpointStep, 3);

  // No fresh checkpoint at all: nothing to replay from.
  assert.throws(
    () =>
      replayFromCheckpoint([checkpoint], { "docs/plan.md": h("x") }, longTask, { recording }),
    (error: unknown) =>
      error instanceof CheckpointReplayError &&
      error.message ===
        "no fresh checkpoint for task long-task-200: every checkpoint's recorded files no longer match the state",
  );

  // An empty list.
  assert.throws(
    () => replayFromCheckpoint([], initialState, longTask, { recording }),
    (error: unknown) =>
      error instanceof CheckpointReplayError &&
      error.message === "no checkpoint to replay from: the list is empty",
  );

  // A recording of another task.
  assert.throws(
    () =>
      replayFromCheckpoint([checkpoint], initialState, longTask, {
        recording: { ...recording, taskId: "long-task-201" },
      }),
    (error: unknown) =>
      error instanceof CheckpointReplayError &&
      error.message === "the recording is for task long-task-201, not long-task-200",
  );

  // A checkpoint that records more effects than the recording has: the recording is not the run
  // the checkpoint came from.
  assert.throws(
    () =>
      replayFromCheckpoint([checkpoint], initialState, longTask, {
        recording: { taskId: TASK_ID, steps: recording.steps.slice(0, 2) },
      }),
    (error: unknown) =>
      error instanceof CheckpointReplayError &&
      error.message ===
        "the checkpoint at step 3 records 3 effect answers but the recording has 2 steps",
  );
});

// ---- 6. the tape ----------------------------------------------------------------------------

test("replay: a tape that cannot answer stops the replay and leaves no state", () => {
  const { recording } = recordRun();
  const checkpoint = checkpointAtStep3();

  // A run that performs one more effect than the recording has after the checkpoint: the tape
  // runs out at the fifth replayed effect.
  const greedy: CheckpointReplayTask = (handlers, start) => {
    const end = longTask(handlers, start);
    handlers.random();
    return end;
  };
  const aborted = replayFromCheckpoint([checkpoint], initialState, greedy, { recording });
  assert.equal(aborted.report.aborted, true);
  assert.equal(aborted.report.reproduced, false);
  assert.equal(aborted.report.replayedSteps, 4, "the run performed the four recorded effects");
  assert.ok(aborted.report.first !== null);
  assert.equal(aborted.report.first.step, 4);
  assert.equal(aborted.report.first.field, "unanswered");
  assert.equal(
    aborted.report.first.message,
    "the tape has no answer for a random draw — the re-run performed more effects than were recorded",
  );
  assert.equal(aborted.report.failure, null, "an aborted replay says nothing about the outcome");
  assert.equal(aborted.outcome.ok, false);
  assert.equal(aborted.report.stateHash, null, "the run threw, so it left no state");
  assert.equal(aborted.report.stateMatches, null);
  assert.equal(aborted.finalState, null);

  // A task that throws its own error is reported the same way: the message is the outcome and
  // there is no state to hash.
  const broken: CheckpointReplayTask = () => {
    throw new Error("the plan is unreadable");
  };
  const thrown = replayFromCheckpoint([checkpoint], initialState, broken, {
    recording,
    expectedStateHash: stateHash(initialState),
  });
  assert.equal(thrown.outcome.ok, false);
  assert.equal(thrown.outcome.ok ? "the task did not throw" : thrown.outcome.message, "the plan is unreadable");
  assert.equal(thrown.report.stateHash, null);
  assert.equal(thrown.report.stateMatches, null);
  assert.equal(thrown.report.reproduced, false);
  assert.ok(thrown.report.first !== null);
  assert.equal(thrown.report.first.field, "missing", "the run stopped before the first replayed step");
});

// ---- 7. the fixtures ------------------------------------------------------------------------

/** One call the scripted re-run makes. */
interface FixtureCall {
  readonly call: "clock" | "random" | "tool" | "llm";
  readonly tool?: string;
  readonly args?: JsonValue;
  readonly prompt?: string;
}

/** The report a fixture must produce. */
interface FixtureExpect {
  readonly reproduced: boolean;
  readonly checkpointStep: number;
  readonly replayedFrom: number;
  readonly totalSteps: number;
  readonly prefixSteps: number;
  readonly recordedSteps: number;
  readonly replayedSteps: number;
  readonly aborted: boolean;
  readonly divergences: readonly number[];
  readonly first: { readonly step: number; readonly field: string; readonly message: string } | null;
  readonly failure: FailureMatch | null;
  readonly stateMatches: boolean | null;
  readonly staleSteps: readonly number[];
}

/** One fixture: a checkpoint list, a state, a recording, the tape to feed when it is not the
 *  recording, the calls the re-run makes, the state it ends in, and the report it must produce. */
interface Fixture {
  readonly taskId: string;
  readonly note: string;
  readonly checkpoints: unknown;
  readonly state: ReplayState;
  readonly recording: Recording;
  readonly answers?: Recording;
  readonly run: readonly FixtureCall[];
  readonly writes?: Readonly<Record<string, string>>;
  readonly failure?: string | null;
  readonly expectedState?: ReplayState;
  readonly expect: FixtureExpect;
}

/** The re-run of a fixture: it makes the calls its script lists, in order, and ends in the state
 *  the fixture says it ends in. An abort stops it, as it stops any task. */
function fixtureTask(fixture: Fixture): {
  readonly task: CheckpointReplayTask;
  readonly started: () => ReplayStart | null;
} {
  let started: ReplayStart | null = null;
  const task: CheckpointReplayTask = (handlers, start) => {
    started = start;
    for (const entry of fixture.run) {
      switch (entry.call) {
        case "clock":
          handlers.clock();
          break;
        case "random":
          handlers.random();
          break;
        case "tool":
          handlers.tool(entry.tool ?? "", entry.args ?? null);
          break;
        case "llm":
          handlers.llm(entry.prompt ?? "");
          break;
      }
    }
    const state: Record<string, string> = { ...start.state, ...(fixture.writes ?? {}) };
    const failure = fixture.failure ?? null;
    return failure === null ? { state } : { state, failure };
  };
  return { task, started: () => started };
}

test("replay: the checkpoint-replay fixtures match their recorded reports", () => {
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.ok(files.length >= 5, `expected at least 5 fixtures, found ${files.length}`);
  for (const file of files) {
    const fixture = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Fixture;
    // The checkpoint list is read through the WP-114 writer, so a fixture is a valid checkpoint
    // list and the replay is handed what `readCheckpointList` returns.
    const checkpoints = parseCheckpointList(JSON.stringify(fixture.checkpoints));
    const { task, started } = fixtureTask(fixture);
    const result = replayFromCheckpoint(checkpoints, fixture.state, task, {
      recording: fixture.recording,
      ...(fixture.answers === undefined ? {} : { answers: fixture.answers }),
      ...(fixture.expectedState === undefined
        ? {}
        : { expectedStateHash: stateHash(fixture.expectedState) }),
    });
    const report = result.report;
    const expect = fixture.expect;

    assert.equal(report.reproduced, expect.reproduced, `${file}: reproduced`);
    assert.equal(report.checkpointStep, expect.checkpointStep, `${file}: checkpoint step`);
    assert.equal(report.replayedFrom, expect.replayedFrom, `${file}: replayed from`);
    assert.equal(report.totalSteps, expect.totalSteps, `${file}: total steps`);
    assert.equal(report.prefixSteps, expect.prefixSteps, `${file}: prefix steps`);
    assert.equal(report.recordedSteps, expect.recordedSteps, `${file}: recorded steps`);
    assert.equal(report.replayedSteps, expect.replayedSteps, `${file}: replayed steps`);
    assert.equal(report.aborted, expect.aborted, `${file}: aborted`);
    assert.deepEqual(report.divergences.map((d) => d.step), expect.divergences, `${file}: divergences`);
    if (expect.first === null) {
      assert.equal(report.first, null, `${file}: no divergence`);
    } else {
      assert.ok(report.first !== null, `${file}: a divergence is reported`);
      assert.equal(report.first.step, expect.first.step, `${file}: first step`);
      assert.equal(report.first.field, expect.first.field, `${file}: first field`);
      assert.equal(report.first.message, expect.first.message, `${file}: first message`);
    }
    assert.deepEqual(report.failure, expect.failure, `${file}: failure`);
    assert.equal(report.stateMatches, expect.stateMatches, `${file}: state matches`);
    assert.deepEqual(
      result.plan.stale.map((entry) => entry.step),
      expect.staleSteps,
      `${file}: stale checkpoints`,
    );

    // The task was handed the checkpoint's step and the state the replay was resumed against.
    const start = started();
    assert.ok(start !== null, `${file}: the task was run`);
    assert.equal(start.step, expect.checkpointStep, `${file}: the task starts after the checkpoint`);
    assert.deepEqual(start.state, fixture.state, `${file}: the task starts from the state`);

    // The state the run ends in is the one the fixture records, when the fixture says it has one.
    if (fixture.expectedState !== undefined && expect.stateMatches === true) {
      assert.deepEqual(result.finalState, fixture.expectedState, `${file}: the final state`);
      assert.equal(report.stateHash, stateHash(fixture.expectedState), `${file}: the final state hash`);
    }
    assert.ok(fixture.note.length > 0, `${file}: the fixture says what it is`);
  }
});

// ---- 8. determinism and purity ----------------------------------------------------------------

test("replay: replaying twice gives the same report and leaves the inputs alone", () => {
  const { recording } = recordRun();
  const checkpoint = checkpointAtStep3();
  const checkpoints = [checkpoint];
  const state: ReplayState = { ...initialState };

  const before = JSON.stringify({ checkpoints, state, recording });
  const first = replayFromCheckpoint(checkpoints, state, longTask, { recording });
  const second = replayFromCheckpoint(checkpoints, state, longTask, { recording });
  assert.deepEqual(second.report, first.report);
  assert.deepEqual(second.outcome, first.outcome);
  assert.deepEqual(second.finalState, first.finalState);
  assert.equal(JSON.stringify({ checkpoints, state, recording }), before);

  // The task is handed a state it may change; the state the caller passed is not that state.
  const copy: CheckpointReplayTask = (handlers, start) => {
    const end = longTask(handlers, start);
    (end.state as Record<string, string>)["src/z.ts"] = h("z");
    return end;
  };
  const mutated = replayFromCheckpoint(checkpoints, state, copy, { recording });
  assert.equal(mutated.finalState?.["src/z.ts"], h("z"));
  assert.equal(state["src/z.ts"], undefined, "the caller's state is untouched");
  assert.equal(mutated.report.stateMatches, null);
});

// ---- 9. the report and its rendering ---------------------------------------------------------

test("replay: the report renders as a postmortem line, a divergence and the state", () => {
  const { recording, end } = recordRun();
  const checkpoint = checkpointAtStep3();
  const expected = stateHash(end.state);

  const reproduced = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    expectedStateHash: expected,
  });
  const text = renderCheckpointReplayReport(reproduced.report);
  assert.equal(
    text,
    [
      "long-task-200: checkpoint at step 3 — reproduced — 4 of 4 steps replayed",
      "  3 steps before the checkpoint were not replayed",
      `state: ${expected} — matches the recorded state`,
      'failure: same message — "gate failed: \\"npm test exited 1\\""',
    ].join("\n"),
  );

  const diverged = replayFromCheckpoint([checkpoint], initialState, longTask, {
    recording,
    answers: withToolAnswer(recording, 6, "ok"),
    expectedStateHash: expected,
  });
  const divergedText = renderCheckpointReplayReport(diverged.report);
  const lines = divergedText.split("\n");
  assert.equal(
    lines[0],
    'long-task-200: checkpoint at step 3 — diverged at step 3 — tool answer differs — recorded "npm test exited 1", replayed "ok"',
  );
  assert.equal(
    lines[1],
    '  recorded: {"kind":"tool","tool":"run_gate","args":{"command":"npm test"},"answer":"npm test exited 1"}',
  );
  assert.equal(
    lines[2],
    '  replayed: {"kind":"tool","tool":"run_gate","args":{"command":"npm test"},"answer":"ok"}',
  );
  assert.equal(lines[3], "  3 steps before the checkpoint were not replayed");
  assert.equal(lines[4], `state: ${expected} — matches the recorded state`);
  assert.equal(lines[5], 'failure: differs — recorded "gate failed: \\"npm test exited 1\\"", replayed null');

  // A replay that ends in another state says so, and a run that left no state says that.
  const mismatched = renderCheckpointReplayReport(
    replayFromCheckpoint([checkpoint], initialState, longTask, {
      recording,
      expectedStateHash: stateHash({}),
    }).report,
  );
  assert.ok(mismatched.includes(` — differs from the recorded state ${stateHash({})}`));
  const noState = renderCheckpointReplayReport(
    replayFromCheckpoint(
      [checkpoint],
      initialState,
      () => {
        throw new Error("the plan is unreadable");
      },
      { recording },
    ).report,
  );
  assert.ok(noState.includes("state: none — the run left no state"));
});
