/** WP-084 acceptance test — the replay harness for a failing task (`process/replay/harness.ts`).
 *
 * Plan: LONG-029 / `11-long-tasks/failure-replay.md` — "A failed long task is replayed from its
 * last checkpoint with the recorded effect handlers: same time, same randomness, same tool
 * answers. The replay is deterministic, so the failure reproduces at the same step." and "The
 * replay is what turns a postmortem into a test: the failing step becomes a regression case with
 * the same inputs, and the next run of the benchmark includes it."
 * VER-010 / `06-verification/replay.md` — "A recorded run reproduces exactly. Method: effect
 * handlers record their answers; the replay harness compares outputs."
 * VER-052 / `06-verification/replay-exact.md` — "A replayed long task fails at the same step
 * with the same message. Method: replay the recorded run and compare the trace."
 * Work package: WP-084 (Replay harness for a failing task).
 *
 * The acceptance test `replay: harness for a failing task` walks the two things WP-084 asks for:
 * a failing long task is recorded once (seven effects: two clock reads, a random draw, a file
 * read, a model call, a file write and a failing gate) and replayed with the recorded answers —
 * the transcript is the same and the run fails with the same message; then one recorded answer is
 * changed and the replay reports it as the first divergence at that step, with the recorded and
 * the replayed effect beside it.
 *
 * Sections:
 *   1. "replay: harness for a failing task" — the acceptance test;
 *   2. recording: the transcript is the effects the task performed, in order; the same task runs
 *      under live and replayed handlers;
 *   3. the comparison: one field at a time, JSON-deep, at most one divergence per step, and the
 *      walk stopping at a structural difference (`missing`, `extra`, `kind`);
 *   4. the tape: answers in order, what it consumed, and the abort when it has no answer for a
 *      call (it ran out, or it answers another kind of effect);
 *   5. a changed answer and what it cascades to;
 *   6. the failure message: compared when the recording recorded the outcome;
 *   7. a checkpoint's recorded effects (WP-114/WP-115) as a transcript;
 *   8. the report and its rendering;
 *   9. the fixtures in tests/fixtures/replay/: each is a recording, an optional second tape, the
 *      script of the re-run, and the report it must produce;
 *  10. determinism and purity: two replays agree and the recording is never modified.
 *
 * The fixtures live in tests/fixtures/replay/: one `.json` file per case, carrying the recording,
 * the answers to feed when they are not the recording, the calls the re-run makes and the report
 * the replay must produce.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { EffectAnswers, JsonValue } from "../../process/checkpoint/schema.js";
import {
  ReplayAbortError,
  compareTranscripts,
  recordEffects,
  recordingFromEffects,
  renderReplayReport,
  replayEffects,
  runReplay,
  type Recording,
  type ReplayEffect,
  type ReplayHandlers,
} from "../../process/replay/harness.js";

/** The compiled test runs from dist/tests/replay, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "replay");

// ---- 1. the task that failed and the acceptance test -----------------------------------------

/** The task that failed — a small long task, written as one function of the effect handlers so
 *  that the *same* code runs against the live handlers and against a replay tape.
 *
 * It reads the plan, asks the clock, draws a random number, asks the model for an edit, writes the
 * file, runs the gate, and fails when the gate does not answer `"ok"`. */
function failingTask(handlers: ReplayHandlers): string {
  const startedAt = handlers.clock();
  const pick = handlers.random();
  const plan = handlers.tool("read_file", { path: "docs/plan.md" });
  const edit = handlers.llm(
    `plan ${JSON.stringify(plan)} pick ${JSON.stringify(pick)} at ${startedAt}`,
  );
  handlers.tool("write_file", { path: "src/a.ts", text: edit });
  const gate = handlers.tool("run_gate", { command: "npm test" });
  const finishedAt = handlers.clock();
  if (gate !== "ok") {
    throw new Error(
      `gate failed: ${JSON.stringify(gate)} (${startedAt}..${finishedAt})`,
    );
  }
  return `done at ${finishedAt}`;
}

/** The live handlers of the run that failed: a clock that ticks on every read, one random draw,
 *  a file that reads back, a model that answers, a write that succeeds and a gate that fails. */
function liveHandlers(): ReplayHandlers {
  let ticks = 0;
  return {
    clock: (): string => `2026-01-31T09:00:0${ticks++}Z`,
    random: (): JsonValue => 0.25,
    tool: (name: string, args: JsonValue): JsonValue => {
      switch (name) {
        case "read_file":
          return "# plan: add the replay harness";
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

/** Record the failing task against the live handlers, with the message it failed with. */
function recordFailingRun(): Recording {
  const recorded = recordEffects(liveHandlers(), "long-task-200");
  let failure: string | null = null;
  try {
    failingTask(recorded.handlers);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  assert.notEqual(failure, null, "the recorded run must fail");
  return { ...recorded.recording, failure };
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

test("replay: harness for a failing task", () => {
  const recording = recordFailingRun();
  assert.equal(recording.steps.length, 7, "the recorded run performed seven effects");
  assert.deepEqual(
    recording.steps.map((step) => step.kind),
    ["clock", "random", "tool", "llm", "tool", "tool", "clock"],
  );

  // 1. The recorded answers reproduce the run exactly: same steps, same answers, same failure.
  const replayed = runReplay(recording, failingTask);
  assert.equal(replayed.report.reproduced, true);
  assert.equal(replayed.report.first, null);
  assert.deepEqual(replayed.report.divergences, []);
  assert.equal(replayed.report.recordedSteps, 7);
  assert.equal(replayed.report.replayedSteps, 7);
  assert.equal(replayed.report.aborted, false);
  assert.deepEqual(replayed.report.failure, {
    recorded: recording.failure,
    replayed: recording.failure,
    same: true,
  });
  assert.equal(replayed.outcome.ok, false);
  assert.equal(
    replayed.outcome.ok ? "the run did not fail" : replayed.outcome.message,
    recording.failure,
  );

  // ... and it reproduces every time: the replay is deterministic.
  assert.deepEqual(runReplay(recording, failingTask).report, replayed.report);

  // 2. A changed answer is reported as the first divergence, at its step.
  const step = 5; // the gate's answer
  const changed = withToolAnswer(recording, step, "ok");
  const diverged = runReplay(recording, failingTask, { answers: changed });
  assert.equal(diverged.report.reproduced, false);
  assert.ok(diverged.report.first !== null, "a changed answer is a divergence");
  assert.equal(diverged.report.first.step, step);
  assert.equal(diverged.report.first.field, "answer");
  assert.deepEqual(diverged.report.first.recorded, recording.steps[step]);
  const replayedStep = diverged.report.first.replayed;
  assert.ok(replayedStep !== null && replayedStep.kind === "tool");
  assert.equal(replayedStep.answer, "ok");
  assert.deepEqual(
    diverged.report.divergences.map((d) => d.step),
    [step],
    "one divergence, at the step whose answer changed",
  );
  assert.equal(diverged.report.replayedSteps, 7, "the run still performed all seven effects");
  // The run no longer fails — the gate passed this time — and the recording says it did fail.
  assert.equal(diverged.outcome.ok, true);
  assert.equal(diverged.report.failure?.same, false);
});

// ---- 2. recording ----------------------------------------------------------------------------

test("replay: a recorded transcript is the effects the task performed, in order", () => {
  const recording = recordFailingRun();
  assert.equal(recording.taskId, "long-task-200");
  assert.deepEqual(recording.steps[0], { kind: "clock", instant: "2026-01-31T09:00:00Z" });
  assert.deepEqual(recording.steps[1], { kind: "random", value: 0.25 });
  assert.deepEqual(recording.steps[2], {
    kind: "tool",
    tool: "read_file",
    args: { path: "docs/plan.md" },
    answer: "# plan: add the replay harness",
  });

  const llmStep = recording.steps[3];
  assert.ok(llmStep !== undefined && llmStep.kind === "llm");
  assert.ok(llmStep.prompt.includes("pick 0.25"), "the prompt carries the recorded answers");
  assert.equal(typeof llmStep.response, "string");
  assert.ok((llmStep.response as string).startsWith("edit for "));

  assert.deepEqual(recording.steps[4], {
    kind: "tool",
    tool: "write_file",
    args: { path: "src/a.ts", text: llmStep.response },
    answer: "written",
  });
  assert.deepEqual(recording.steps[5], {
    kind: "tool",
    tool: "run_gate",
    args: { command: "npm test" },
    answer: "npm test exited 1",
  });
  assert.deepEqual(recording.steps[6], { kind: "clock", instant: "2026-01-31T09:00:01Z" });
  assert.equal(
    recording.failure,
    'gate failed: "npm test exited 1" (2026-01-31T09:00:00Z..2026-01-31T09:00:01Z)',
  );
});

test("replay: the same task runs under live and replayed handlers", () => {
  const recording = recordFailingRun();
  const tape = replayEffects(recording);
  let failure = "";
  try {
    failingTask(tape.handlers);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  assert.deepEqual(tape.observed(), recording.steps, "the re-run's transcript is the recording");
  assert.equal(tape.consumed(), 7);
  assert.equal(tape.aborted(), null);
  assert.equal(failure, recording.failure, "and it fails with the same message");
  assert.equal(recording.steps.length, 7, "the recording is not modified by the replay");
});

test("replay: the tape hands the answers back in order and counts what it consumed", () => {
  const recording: Recording = {
    taskId: "tape-order",
    steps: [
      { kind: "clock", instant: "2026-01-31T09:00:00Z" },
      { kind: "tool", tool: "read_file", args: { path: "a.ts" }, answer: "A" },
      { kind: "random", value: 0.5 },
      { kind: "llm", prompt: "plan", response: "edit" },
    ],
  };
  const tape = replayEffects(recording);
  assert.equal(tape.consumed(), 0);
  assert.equal(tape.handlers.clock(), "2026-01-31T09:00:00Z");
  assert.equal(tape.consumed(), 1);
  assert.equal(tape.handlers.tool("read_file", { path: "a.ts" }), "A");
  assert.equal(tape.consumed(), 2);
  assert.deepEqual(tape.handlers.random(), 0.5);
  assert.equal(tape.consumed(), 3);
  assert.equal(tape.handlers.llm("plan"), "edit");
  assert.equal(tape.consumed(), 4);
  assert.equal(tape.observed().length, 4);
  assert.equal(tape.aborted(), null);
  assert.deepEqual(tape.observed(), recording.steps);
});

// ---- 3. the comparison -----------------------------------------------------------------------

const clock = (instant: string): ReplayEffect => ({ kind: "clock", instant });
const random = (value: JsonValue): ReplayEffect => ({ kind: "random", value });
const tool = (name: string, args: JsonValue, answer: JsonValue): ReplayEffect => ({
  kind: "tool",
  tool: name,
  args,
  answer,
});
const llm = (prompt: string, response: JsonValue): ReplayEffect => ({
  kind: "llm",
  prompt,
  response,
});

test("replay: each field is reported at its own step", () => {
  const cases: readonly {
    readonly field: string;
    readonly recorded: ReplayEffect;
    readonly replayed: ReplayEffect;
  }[] = [
    {
      field: "instant",
      recorded: clock("2026-01-31T09:00:00Z"),
      replayed: clock("2026-01-31T09:00:01Z"),
    },
    { field: "value", recorded: random(0.25), replayed: random(0.5) },
    {
      field: "tool",
      recorded: tool("read_file", { path: "a.ts" }, "A"),
      replayed: tool("write_file", { path: "a.ts" }, "A"),
    },
    {
      field: "args",
      recorded: tool("read_file", { path: "a.ts" }, "A"),
      replayed: tool("read_file", { path: "b.ts" }, "A"),
    },
    {
      field: "answer",
      recorded: tool("read_file", { path: "a.ts" }, "A"),
      replayed: tool("read_file", { path: "a.ts" }, "B"),
    },
    { field: "prompt", recorded: llm("plan", "edit"), replayed: llm("plan again", "edit") },
    { field: "response", recorded: llm("plan", "edit"), replayed: llm("plan", "other edit") },
    { field: "kind", recorded: clock("2026-01-31T09:00:00Z"), replayed: random(0.25) },
  ];
  for (const one of cases) {
    const comparison = compareTranscripts([one.recorded], [one.replayed]);
    assert.equal(comparison.reproduced, false, one.field);
    assert.equal(comparison.divergences.length, 1, one.field);
    assert.equal(comparison.first?.step, 0, one.field);
    assert.equal(comparison.first?.field, one.field);
    assert.deepEqual(comparison.first?.recorded, one.recorded, one.field);
    assert.deepEqual(comparison.first?.replayed, one.replayed, one.field);
    assert.ok(
      comparison.first !== null && comparison.first.message.length > 0,
      `${one.field} has a message`,
    );
  }
});

test("replay: the same effect twice is no divergence, and the comparison is JSON-deep", () => {
  const same: ReplayEffect = tool("read_file", { path: "a.ts", lines: [1, 2, { to: 3 }] }, "A");
  assert.deepEqual(compareTranscripts([same], [structuredClone(same)]), {
    reproduced: true,
    first: null,
    divergences: [],
  });
  assert.deepEqual(compareTranscripts([], []), { reproduced: true, first: null, divergences: [] });
  // 1 and "1" are not the same answer, and neither are 0 and null.
  assert.equal(compareTranscripts([random(1)], [random("1")]).first?.field, "value");
  assert.equal(compareTranscripts([random(0)], [random(null)]).first?.field, "value");
  assert.equal(
    compareTranscripts([tool("read_file", { path: "a.ts" }, "A")], [
      tool("read_file", { path: "a.ts", mode: "r" }, "A"),
    ]).first?.field,
    "args",
    "an extra key in the arguments is a difference",
  );
});

test("replay: the first differing field of a step is the one reported", () => {
  const comparison = compareTranscripts(
    [tool("read_file", { path: "a.ts" }, "A")],
    [tool("write_file", { path: "b.ts" }, "B")],
  );
  assert.equal(comparison.divergences.length, 1, "at most one divergence per step");
  assert.equal(comparison.first?.field, "tool", "the tool name comes before the args and answer");
});

test("replay: the walk stops at the first structural difference", () => {
  const missing = compareTranscripts(
    [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:00:01Z")],
    [clock("2026-01-31T09:00:00Z")],
  );
  assert.equal(missing.reproduced, false);
  assert.equal(missing.first?.step, 1);
  assert.equal(missing.first?.field, "missing");
  assert.equal(missing.first?.replayed, null);
  assert.equal(missing.divergences.length, 1, "the steps after the gap are not reported");

  const extra = compareTranscripts(
    [clock("2026-01-31T09:00:00Z")],
    [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:00:01Z")],
  );
  assert.equal(extra.first?.step, 1);
  assert.equal(extra.first?.field, "extra");
  assert.equal(extra.first?.recorded, null);
  assert.equal(extra.divergences.length, 1);

  const kind = compareTranscripts(
    [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:00:01Z")],
    [random(0.25), clock("2026-01-31T09:00:01Z")],
  );
  assert.equal(kind.first?.step, 0);
  assert.equal(kind.first?.field, "kind");
  assert.equal(kind.divergences.length, 1, "out of step from here, so the walk stops");
});

test("replay: every divergence is kept, in step order, with the first one first", () => {
  const comparison = compareTranscripts(
    [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:00:01Z"), clock("2026-01-31T09:00:02Z")],
    [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:09:01Z"), clock("2026-01-31T09:09:02Z")],
  );
  assert.equal(comparison.reproduced, false);
  assert.deepEqual(
    comparison.divergences.map((d) => d.step),
    [1, 2],
  );
  assert.deepEqual(
    comparison.divergences.map((d) => d.field),
    ["instant", "instant"],
  );
  assert.equal(comparison.first?.step, 1);
});

// ---- 4. the tape that has no answer ----------------------------------------------------------

test("replay: a tape that runs out aborts the run at the step it ran out", () => {
  const recording: Recording = { taskId: "short-tape", steps: [clock("2026-01-31T09:00:00Z")] };
  const tape = replayEffects(recording);
  assert.equal(tape.handlers.clock(), "2026-01-31T09:00:00Z");

  let thrown: unknown;
  try {
    tape.handlers.clock();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof ReplayAbortError, "a call the tape cannot answer throws");
  assert.equal(thrown.divergence.step, 1);
  assert.equal(thrown.divergence.field, "unanswered");
  assert.equal(thrown.divergence.recorded, null);
  assert.equal(thrown.divergence.replayed, null);
  assert.ok(thrown.divergence.message.includes("a clock read"));
  assert.equal(tape.aborted(), thrown.divergence);
  assert.equal(tape.consumed(), 1, "a call that could not be answered consumes nothing");

  // Every later call throws the same divergence: the run is out of step with the recording.
  assert.throws(() => tape.handlers.tool("read_file", null), ReplayAbortError);
  assert.equal(tape.aborted(), thrown.divergence);
  assert.equal(tape.observed().length, 1);
});

test("replay: a tape that answers another kind of effect aborts the run", () => {
  const recording: Recording = {
    taskId: "kind-mismatch",
    steps: [tool("read_file", { path: "a.ts" }, "A"), clock("2026-01-31T09:00:00Z")],
  };
  const tape = replayEffects(recording);
  assert.equal(tape.handlers.tool("read_file", { path: "a.ts" }), "A");
  assert.throws(() => tape.handlers.random(), ReplayAbortError);
  const abort = tape.aborted();
  assert.ok(abort !== null);
  assert.equal(abort.step, 1);
  assert.equal(abort.field, "unanswered");
  assert.equal(abort.recorded?.kind, "clock", "the recorded effect at that step is reported");
  assert.ok(abort.message.includes("a clock read"), "the tape's effect is named");
  assert.ok(abort.message.includes("a random draw"), "and the call the re-run made");
  assert.equal(tape.consumed(), 1);
});

test("replay: an abort is reported as the divergence, not as the task's failure", () => {
  const recording: Recording = {
    taskId: "abort-report",
    steps: [clock("2026-01-31T09:00:00Z"), clock("2026-01-31T09:00:01Z")],
  };
  const run = (handlers: ReplayHandlers): string => {
    handlers.clock();
    handlers.random();
    return "done";
  };
  const result = runReplay(recording, run);
  assert.equal(result.report.aborted, true);
  assert.equal(result.report.reproduced, false);
  assert.equal(result.report.first?.step, 1);
  assert.equal(result.report.first?.field, "unanswered");
  assert.equal(result.report.divergences.length, 1, "the abort replaces the step the run never took");
  assert.equal(result.report.replayedSteps, 1);
  assert.equal(result.report.recordedSteps, 2);
  assert.equal(result.outcome.ok, false);
  assert.ok(result.outcome.ok || result.outcome.message.includes("replay aborted"));
});

test("replay: a run that throws is compared up to the throw", () => {
  const recording = recordFailingRun();
  const early = (handlers: ReplayHandlers): string => {
    handlers.clock();
    handlers.random();
    throw new Error("stopped after two steps");
  };
  const result = runReplay(recording, early);
  assert.equal(result.outcome.ok, false);
  assert.equal(result.outcome.ok || result.outcome.message, "stopped after two steps");
  assert.equal(result.report.replayedSteps, 2);
  assert.equal(result.report.first?.step, 2);
  assert.equal(result.report.first?.field, "missing");
  assert.equal(result.report.aborted, false, "the tape was not the thing that stopped the run");
  assert.equal(result.report.reproduced, false);
});

// ---- 5. a changed answer and what it cascades to ---------------------------------------------

test("replay: a changed answer cascades to the steps that depend on it", () => {
  const recording = recordFailingRun();
  // The model's answer is the text the file write uses: change it and the write's arguments
  // differ too, at the next step. The gate's answer is unchanged, so the failure is the same.
  const changed = withLlmResponse(recording, 3, "another edit");
  const result = runReplay(recording, failingTask, { answers: changed });
  assert.equal(result.report.reproduced, false);
  assert.equal(result.report.first?.step, 3);
  assert.equal(result.report.first?.field, "response");
  assert.deepEqual(
    result.report.divergences.map((d) => d.step),
    [3, 4],
  );
  assert.equal(result.report.divergences[1]?.field, "args");
  assert.equal(result.report.failure?.same, true, "the transcript changed, the failure did not");
  assert.equal(result.report.replayedSteps, 7);
});

test("replay: the tape may be another recording without touching the one it is compared with", () => {
  const recording = recordFailingRun();
  const before = JSON.stringify(recording);
  const changed = withToolAnswer(recording, 2, "a different file body");
  const result = runReplay(recording, failingTask, { answers: changed });
  assert.equal(result.report.first?.step, 2);
  assert.equal(result.report.first?.field, "answer");
  assert.equal(JSON.stringify(recording), before, "the recording is the baseline and is not changed");
  assert.equal(JSON.stringify(changed) === before, false);
});

// ---- 6. the failure message ------------------------------------------------------------------

test("replay: the failure message is compared when the recording records one", () => {
  const recording = recordFailingRun();
  // The same transcript, but the recording says the task failed with another message.
  const other = { ...recording, failure: "gate failed: something else" };
  const result = runReplay(other, failingTask);
  assert.equal(result.report.first, null, "the transcript matches");
  assert.equal(result.report.reproduced, false, "but the outcome does not");
  assert.deepEqual(result.report.failure, {
    recorded: "gate failed: something else",
    replayed: recording.failure,
    same: false,
  });
});

test("replay: a recording that records the run finished is compared with a run that finishes", () => {
  const recording = recordFailingRun();
  // The gate answers "ok" this time, so the task returns instead of failing.
  const passing = withToolAnswer(recording, 5, "ok");
  const finished = { ...passing, failure: null };
  const result = runReplay(finished, failingTask);
  assert.equal(result.report.first, null);
  assert.deepEqual(result.report.failure, { recorded: null, replayed: null, same: true });
  assert.equal(result.report.reproduced, true);
  assert.equal(result.outcome.ok, true);
  assert.equal(result.outcome.ok ? result.outcome.value : "", "done at 2026-01-31T09:00:01Z");

  // The recording says the run failed; this run finishes — the message does not match.
  const contradicted = runReplay(recording, failingTask, { answers: passing });
  assert.deepEqual(contradicted.report.failure, {
    recorded: recording.failure,
    replayed: null,
    same: false,
  });
});

test("replay: a recording with no recorded outcome leaves the failure uncompared", () => {
  const recording = recordFailingRun();
  const bare: Recording = { taskId: recording.taskId, steps: recording.steps };
  const result = runReplay(bare, failingTask);
  assert.equal(result.report.failure, null, "nothing was recorded, so nothing is compared");
  assert.equal(result.report.first, null);
  assert.equal(result.report.reproduced, true);
  assert.equal(result.outcome.ok, false, "the run still failed — the outcome is the caller's");
});

// ---- 7. a checkpoint's recorded effects as a transcript --------------------------------------

test("replay: a checkpoint's recorded effects become a transcript", () => {
  const effects: EffectAnswers = {
    clock: [
      { step: 1, instant: "2026-01-31T09:00:00Z" },
      { step: 3, instant: "2026-01-31T09:00:01Z" },
    ],
    randomness: [{ step: 2, value: 0.25 }],
    tools: [{ step: 2, tool: "read_file", answer: "A" }],
  };
  const recording = recordingFromEffects(effects, "long-task-200");
  assert.equal(recording.taskId, "long-task-200");
  assert.deepEqual(recording.steps, [
    { kind: "clock", instant: "2026-01-31T09:00:00Z" },
    { kind: "random", value: 0.25 },
    { kind: "tool", tool: "read_file", args: null, answer: "A" },
    { kind: "clock", instant: "2026-01-31T09:00:01Z" },
  ]);
  assert.equal(recording.failure, undefined, "a checkpoint records effects, not an outcome");
  assert.equal(effects.clock.length, 2, "the checkpoint's lists are not modified");

  // The transcript replays: a task that makes those calls reproduces.
  const run = (handlers: ReplayHandlers): readonly JsonValue[] => [
    handlers.clock(),
    handlers.random(),
    handlers.tool("read_file", null),
    handlers.clock(),
  ];
  const result = runReplay(recording, run);
  assert.equal(result.report.reproduced, true);
  assert.deepEqual(result.outcome, {
    ok: true,
    value: ["2026-01-31T09:00:00Z", 0.25, "A", "2026-01-31T09:00:01Z"],
  });

  // An empty effects block is an empty transcript, and it replays a task that does nothing.
  assert.deepEqual(recordingFromEffects({ clock: [], randomness: [], tools: [] }, "empty").steps, []);
});

// ---- 8. the report and its rendering ---------------------------------------------------------

test("replay: the report renders as text", () => {
  const recording = recordFailingRun();

  const reproduced = renderReplayReport(runReplay(recording, failingTask).report);
  const reproducedLines = reproduced.split("\n");
  assert.equal(reproducedLines[0], "long-task-200: reproduced — 7 of 7 steps");
  assert.equal(
    reproducedLines[1],
    `failure: same message — ${JSON.stringify(recording.failure)}`,
  );

  const changed = withToolAnswer(recording, 5, "ok");
  const report = runReplay(recording, failingTask, { answers: changed }).report;
  const lines = renderReplayReport(report).split("\n");
  assert.equal(
    lines[0],
    'long-task-200: diverged at step 5 — tool answer differs — recorded "npm test exited 1", replayed "ok"',
  );
  assert.ok(lines[1]?.startsWith("  recorded: "), "the recorded effect is rendered");
  assert.ok(lines[2]?.startsWith("  replayed: "), "the replayed effect is rendered");
  assert.equal(
    lines[3],
    `failure: differs — recorded ${JSON.stringify(recording.failure)}, replayed null`,
  );

  // A report with several divergences names the steps.
  const cascaded = runReplay(recording, failingTask, {
    answers: withLlmResponse(recording, 3, "another edit"),
  }).report;
  assert.ok(
    renderReplayReport(cascaded).includes("2 divergences in all: steps 3, 4"),
    renderReplayReport(cascaded),
  );
});

// ---- 9. the fixtures -------------------------------------------------------------------------

/** One call of a fixture's script: what the re-run does at that step. */
interface FixtureCall {
  readonly call: "clock" | "random" | "tool" | "llm";
  readonly tool?: string;
  readonly args?: JsonValue;
  readonly prompt?: string;
}

/** The report a fixture's replay must produce. */
interface FixtureExpect {
  readonly reproduced: boolean;
  readonly recordedSteps: number;
  readonly replayedSteps: number;
  readonly aborted: boolean;
  readonly divergences: readonly number[];
  readonly first: {
    readonly step: number;
    readonly field: string;
    readonly message: string;
  } | null;
  readonly failure: {
    readonly recorded: string | null;
    readonly replayed: string | null;
    readonly same: boolean;
  } | null;
}

/** One fixture: a recording, the tape to feed when it is not the recording, the calls the re-run
 *  makes, and the report the replay must produce. */
interface Fixture {
  readonly taskId: string;
  readonly note: string;
  readonly recording: Recording;
  readonly answers?: Recording;
  readonly run: readonly FixtureCall[];
  readonly expect: FixtureExpect;
}

/** The re-run of a fixture: it makes the calls its script lists, in order, and collects the
 *  answers. An abort stops it, as it stops any task. */
function scriptedTask(
  script: readonly FixtureCall[],
): (handlers: ReplayHandlers) => readonly JsonValue[] {
  return (handlers: ReplayHandlers): readonly JsonValue[] =>
    script.map((entry): JsonValue => {
      switch (entry.call) {
        case "clock":
          return handlers.clock();
        case "random":
          return handlers.random();
        case "tool":
          return handlers.tool(entry.tool ?? "", entry.args ?? null);
        case "llm":
          return handlers.llm(entry.prompt ?? "");
      }
    });
}

test("replay: the fixtures match their recorded reports", () => {
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
  assert.ok(files.length >= 6, `expected at least 6 fixtures, found ${files.length}`);
  for (const file of files) {
    const fixture = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Fixture;
    const result = runReplay(
      fixture.recording,
      scriptedTask(fixture.run),
      fixture.answers === undefined ? undefined : { answers: fixture.answers },
    );
    const report = result.report;
    assert.equal(report.reproduced, fixture.expect.reproduced, `${file}: reproduced`);
    assert.equal(report.recordedSteps, fixture.expect.recordedSteps, `${file}: recorded steps`);
    assert.equal(report.replayedSteps, fixture.expect.replayedSteps, `${file}: replayed steps`);
    assert.equal(report.aborted, fixture.expect.aborted, `${file}: aborted`);
    assert.deepEqual(
      report.divergences.map((d) => d.step),
      fixture.expect.divergences,
      `${file}: divergence steps`,
    );
    if (fixture.expect.first === null) {
      assert.equal(report.first, null, `${file}: no divergence`);
    } else {
      assert.ok(report.first !== null, `${file}: a divergence is reported`);
      assert.equal(report.first.step, fixture.expect.first.step, `${file}: first step`);
      assert.equal(report.first.field, fixture.expect.first.field, `${file}: first field`);
      assert.equal(report.first.message, fixture.expect.first.message, `${file}: first message`);
    }
    assert.deepEqual(report.failure, fixture.expect.failure, `${file}: failure`);
    assert.ok(fixture.note.length > 0, `${file}: the fixture says what it is`);
  }
});

// ---- 10. determinism and purity --------------------------------------------------------------

test("replay: replaying twice gives the same report and leaves the recording alone", () => {
  const recording = recordFailingRun();
  const before = JSON.stringify(recording);
  const first = runReplay(recording, failingTask);
  const second = runReplay(recording, failingTask);
  assert.deepEqual(second.report, first.report);
  assert.deepEqual(second.outcome, first.outcome);
  assert.equal(JSON.stringify(recording), before);
  assert.deepEqual(compareTranscripts(recording.steps, recording.steps), {
    reproduced: true,
    first: null,
    divergences: [],
  });

  // A recording compares equal to itself whatever order its arguments were built in.
  const recorded = tool("read_file", { path: "a.ts", mode: "r" }, "A");
  const replayed = tool("read_file", { mode: "r", path: "a.ts" }, "A");
  assert.equal(compareTranscripts([recorded], [replayed]).reproduced, true);
});
