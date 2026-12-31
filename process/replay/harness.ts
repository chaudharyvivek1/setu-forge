/** Setu compiler — the replay harness for a failing task (WP-084).
 *
 * Plan: LONG-029 / `11-long-tasks/failure-replay.md` — "A failed long task is replayed from its
 * last checkpoint with the recorded effect handlers: same time, same randomness, same tool
 * answers. The replay is deterministic, so the failure reproduces at the same step." and "The
 * replay is what turns a postmortem into a test: the failing step becomes a regression case with
 * the same inputs, and the next run of the benchmark includes it."
 * VER-010 / `06-verification/replay.md` — "A recorded run reproduces exactly. Method: effect
 * handlers record their answers; the replay harness compares outputs."
 * VER-052 / `06-verification/replay-exact.md` — "A replayed long task fails at the same step with
 * the same message. Method: replay the recorded run and compare the trace."
 * Work package: WP-084 (Replay harness for a failing task).
 *
 * ## What this module is
 *
 * A task reaches the outside world through four effects: it reads the clock, draws a random
 * number, calls a tool and asks a model. A *recording* is the transcript of those effects in the
 * order the task performed them, each with the answer it got. The harness feeds that transcript
 * back to a new run, so the run sees the same time, the same randomness, the same tool answers
 * and the same model replies as the run that failed, and then compares the new run's transcript
 * with the recording.
 *
 * Two things are therefore separate and both are needed:
 *
 *   - the **tape** — the answers the harness hands the run. By default it is the recording
 *     itself; `runReplay`'s `answers` option lets a caller feed another tape, which is how the
 *     question "what if the tool had answered differently?" is asked.
 *   - the **recording** — the baseline the re-run is compared against. A divergence is always
 *     reported against the recording, whatever tape was fed.
 *
 * ## The model
 *
 *   ReplayEffect    — one effect, as a value: `{ kind: "clock", instant }`,
 *                     `{ kind: "random", value }`, `{ kind: "tool", tool, args, answer }` or
 *                     `{ kind: "llm", prompt, response }`. Every field is JSON, so a transcript
 *                     is a value that can be written to a fixture and read back.
 *   Recording       — `{ taskId, steps, failure? }`: the task it belongs to, its effects in order
 *                     (the *steps* of the transcript: `steps[i]` is step `i`, 0-based) and,
 *                     optionally, the message the task failed with. `failure: null` records that
 *                     the run finished; the field absent means the outcome was not recorded.
 *   ReplayHandlers  — the four effect handlers a task is given: `clock()`, `random()`,
 *                     `tool(name, args)`, `llm(prompt)`. The same interface a live run and a
 *                     replayed run use, which is what lets the *same* task code run under both.
 *   ReplayTape      — the replay handlers plus what the run did with them: `observed()` (the
 *                     transcript the run produced, in order), `aborted()`, `consumed()`.
 *   Divergence      — one difference between the recording and the re-run: `step`, `field`
 *                     (which part differs), `recorded`, `replayed` and a one-line `message`.
 *   ReplayReport    — the verdict: the counts, `reproduced`, the first divergence, every
 *                     divergence, whether the tape ran out or could not answer, and whether the
 *                     failure message matched.
 *
 * ## The API
 *
 *   recordEffects(live, taskId)              -> { handlers, recording }: run the task with the
 *                                               live handlers and get its transcript
 *   replayEffects(recording, answers?)       -> the tape: handlers that answer from `answers`
 *   compareTranscripts(recorded, replayed)   -> { reproduced, first, divergences }
 *   runReplay(recording, run, options?)      -> { report, outcome }: record-less one-shot replay
 *   recordingFromEffects(effects, taskId)    -> the transcript of a checkpoint's recorded effects
 *   renderReplayReport(report)               -> the report as text
 *
 * ## Comparing
 *
 * The comparison walks the two transcripts step by step and reports at most one divergence per
 * step, at the first field that differs, in a fixed order: `kind`; then `instant` for a clock
 * read, `value` for a random draw, `tool`, `args`, `answer` for a tool call, `prompt`,
 * `response` for an llm call. Comparison is JSON-deep, so `{a: 1}` and `{a: 1}` are equal and
 * `1` and `"1"` are not.
 *
 * The walk stops at the first structural difference, because after one the two transcripts are
 * out of step and every later comparison would be noise:
 *
 *   - `missing`     — the re-run stopped before the recording did: the recorded step has no
 *                     replayed counterpart;
 *   - `extra`       — the re-run performed an effect the recording does not have;
 *   - `kind`        — the two transcripts have different kinds of effect at the same step;
 *   - `unanswered`  — the tape had no answer for the call the re-run made (it ran out, or it
 *                     answers a different kind of effect). The replay handlers throw
 *                     `ReplayAbortError` carrying that divergence, so the run stops there; the
 *                     message names the call that could not be answered.
 *
 * A changed *answer* is not a structural difference: the run is handed the tape's answer, keeps
 * going, and the divergence is reported at the step where the answer changed — the first
 * divergence, so long as nothing before it differed.
 *
 * ## What this module is not
 *
 * It is not a sandbox and not a runtime: it does not drive a task, schedule steps, keep a
 * ledger or write a checkpoint. The caller's `run` is a plain function of the handlers, and the
 * harness only observes the effects it performs. It does not read the filesystem or a fixture —
 * `recordingFromEffects` turns the `effects` block a checkpoint already records (WP-114, carried
 * forward by `resume`, WP-115) into a transcript, and everything else is a value the caller
 * passes in. Errors are `ReplayAbortError`, not diagnostics: this is a test and postmortem tool
 * and the plan's diagnostic catalogue has no family for it.
 */
import { isDeepStrictEqual } from "node:util";

import type { EffectAnswers, JsonValue } from "../checkpoint/schema.js";

/** The four kinds of effect a task performs. */
export type ReplayEffectKind = "clock" | "random" | "tool" | "llm";

/** One effect a task performed, with the answer it got — one step of a transcript.
 *
 * `args` and `prompt` are recorded as well as the answer, so a re-run that calls the same tool
 * with other arguments, or asks the model another question, is a divergence at that step rather
 * than a silent hit. */
export type ReplayEffect =
  | { readonly kind: "clock"; readonly instant: string }
  | { readonly kind: "random"; readonly value: JsonValue }
  | {
      readonly kind: "tool";
      readonly tool: string;
      readonly args: JsonValue;
      readonly answer: JsonValue;
    }
  | {
      readonly kind: "llm";
      readonly prompt: string;
      readonly response: JsonValue;
    };

/** A recorded transcript: the task it belongs to, its effects in the order they were performed
 *  and, when the outcome was recorded, the message the task failed with.
 *
 * `steps[i]` is step `i` of the transcript, 0-based — the index a divergence is reported at.
 * `failure` absent means the outcome was not recorded; `failure: null` records that the run
 * finished without failing; a string is the message the run failed with. */
export interface Recording {
  readonly taskId: string;
  readonly steps: readonly ReplayEffect[];
  readonly failure?: string | null;
}

/** The effect handlers a task is given. A live run implements them against the real clock, the
 *  real random source, the real tools and the real model; a replayed run gets them from
 *  `replayEffects`. The task code is the same in both cases.
 *
 * `clock` answers with an ISO 8601 instant — the shape a checkpoint records for a clock answer
 * (`ClockAnswer`, `process/checkpoint/schema.ts`), so a recorded transcript and a recorded
 * checkpoint say the same thing. `random` answers a JSON value (a number, a permutation, …), and
 * `tool` and `llm` answer JSON values. `args` is required and JSON: a tool called with no
 * arguments is called with `null`. */
export interface ReplayHandlers {
  clock(): string;
  random(): JsonValue;
  tool(name: string, args: JsonValue): JsonValue;
  llm(prompt: string): JsonValue;
}

/** What `recordEffects` hands back: the handlers to run the task with, and the transcript they
 *  are filling in. `recording.steps` grows as the task performs effects, so read it after the
 *  run. */
export interface RecordingRun {
  readonly handlers: ReplayHandlers;
  readonly recording: Recording;
}

/** Which part of a step differs. The first nine compare one field of two effects of the same
 *  kind; the last three say the two transcripts are out of step. */
export type DivergenceField =
  | "kind"
  | "instant"
  | "value"
  | "tool"
  | "args"
  | "answer"
  | "prompt"
  | "response"
  | "missing"
  | "extra"
  | "unanswered";

/** One difference between the recording and the re-run.
 *
 * `step` is the index of the effect in the transcript, 0-based. `recorded` is the recorded
 * effect at that step (`null` when the recording has no step there) and `replayed` the effect
 * the re-run produced (`null` when the re-run stopped before that step, or when the call could
 * not be answered). `message` is a lowercase one-liner with no step in it, so a report can
 * prefix the step. */
export interface Divergence {
  readonly step: number;
  readonly field: DivergenceField;
  readonly recorded: ReplayEffect | null;
  readonly replayed: ReplayEffect | null;
  readonly message: string;
}

/** The result of comparing two transcripts: whether they are the same, the first divergence and
 *  every divergence found (at most one per step, and none after the walk stops). */
export interface ReplayComparison {
  readonly reproduced: boolean;
  readonly first: Divergence | null;
  readonly divergences: readonly Divergence[];
}

/** Whether the re-run failed the way the recording says it did. `recorded` is the recorded
 *  message (`null` when the recording records that the run finished), `replayed` the message the
 *  re-run failed with (`null` when it finished), `same` whether the two are equal. */
export interface FailureMatch {
  readonly recorded: string | null;
  readonly replayed: string | null;
  readonly same: boolean;
}

/** What a replay found. `reproduced` is the verdict: the re-run performed exactly the recorded
 *  steps with the recorded answers and, when the outcome was recorded and the tape did not
 *  abort, failed with the same message. */
export interface ReplayReport {
  readonly taskId: string;
  /** How many steps the recording has. */
  readonly recordedSteps: number;
  /** How many effects the re-run performed. */
  readonly replayedSteps: number;
  readonly reproduced: boolean;
  /** The first divergence, or `null` when the transcript matches. */
  readonly first: Divergence | null;
  readonly divergences: readonly Divergence[];
  /** Whether the tape ran out or could not answer a call, stopping the re-run early. */
  readonly aborted: boolean;
  /** The failure comparison, or `null` when the recording did not record the outcome or when the
   *  tape aborted — a replay the harness cut short says nothing about the outcome. */
  readonly failure: FailureMatch | null;
}

/** What `runReplay` gives back: the report and what the task answered. `outcome` is the task's
 *  own return value, or the message it threw with — including `ReplayAbortError`'s message when
 *  the tape could not answer a call. */
export type ReplayOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** What `runReplay` gives back. */
export interface ReplayRun<T> {
  readonly report: ReplayReport;
  readonly outcome: ReplayOutcome<T>;
}

/** What `runReplay` may be told. */
export interface ReplayOptions {
  /** The tape to feed the run. Default: the recording itself. Another tape is how "what if this
   *  answer had been different?" is asked — the divergence is still reported against the
   *  recording. */
  readonly answers?: Recording;
}

/** A replay handler that could not answer the call it was asked: the tape ran out, or it answers
 *  a different kind of effect. `divergence` is the divergence to report at that step.
 *
 * It is thrown from the handler, so it surfaces inside the task; `runReplay` catches it and
 * reports it as the divergence it carries. A caller that drives `replayEffects` itself can catch
 * it the same way. */
export class ReplayAbortError extends Error {
  readonly divergence: Divergence;

  constructor(divergence: Divergence) {
    super(`replay aborted at step ${divergence.step}: ${divergence.message}`);
    this.name = "ReplayAbortError";
    this.divergence = divergence;
  }
}

/** A replayed run's tape: the handlers it is given, and what it did with them.
 *
 * `observed()` is the transcript the run produced — one effect per call, in the order the run
 * made the calls, each with the answer the tape handed back. `aborted()` is the divergence that
 * stopped the run, or `null`. `consumed()` is how many steps of the tape the run took. */
export interface ReplayTape {
  readonly handlers: ReplayHandlers;
  observed(): readonly ReplayEffect[];
  aborted(): Divergence | null;
  consumed(): number;
}

/** The name a call goes by in a message: `a clock read`, `a tool call (read_file)`, … */
const CALL_NAME: Readonly<Record<ReplayEffectKind, string>> = {
  clock: "a clock read",
  random: "a random draw",
  tool: "a tool call",
  llm: "an llm call",
};

/** A JSON value as text, for a message. */
function renderJson(value: JsonValue): string {
  return JSON.stringify(value) ?? "null";
}

/** One effect as text, for a message or a report line. An effect is JSON all the way down, so
 *  `JSON.stringify` renders it with the keys in the order the type declares them. */
function renderEffect(effect: ReplayEffect | null): string {
  return effect === null ? "nothing" : (JSON.stringify(effect) ?? "null");
}

/** Run a task against live handlers and record what it asked for.
 *
 * The task is given `handlers`; every call it makes is appended to `recording.steps` with the
 * answer the live handler returned. `taskId` names the transcript. The recording's `failure` is
 * the caller's to set — the recorder sees the effects, not the outcome — so a run that failed is
 * recorded as `{ ...recording, failure: message }`. */
export function recordEffects(live: ReplayHandlers, taskId: string): RecordingRun {
  const steps: ReplayEffect[] = [];
  const handlers: ReplayHandlers = {
    clock(): string {
      const instant = live.clock();
      steps.push({ kind: "clock", instant });
      return instant;
    },
    random(): JsonValue {
      const value = live.random();
      steps.push({ kind: "random", value });
      return value;
    },
    tool(name: string, args: JsonValue): JsonValue {
      const answer = live.tool(name, args);
      steps.push({ kind: "tool", tool: name, args, answer });
      return answer;
    },
    llm(prompt: string): JsonValue {
      const response = live.llm(prompt);
      steps.push({ kind: "llm", prompt, response });
      return response;
    },
  };
  return { handlers, recording: { taskId, steps } };
}

/** Build the tape a replayed run is given: handlers that answer from `answers` instead of from
 *  the world, and that keep the transcript of what the run did.
 *
 * The tape is consumed in order, one step per call: the first call gets `answers.steps[0]`, the
 * second `answers.steps[1]`, and so on, whatever the kind of the call. A call the tape has no
 * answer for — the tape ran out, or its step is another kind of effect — throws
 * `ReplayAbortError` carrying the divergence at that step, and every later call throws the same
 * one: the run is out of step with the recording and there is nothing to hand it. `observed()`
 * therefore holds exactly the effects the run completed. */
export function replayEffects(recording: Recording, answers: Recording = recording): ReplayTape {
  const observedSteps: ReplayEffect[] = [];
  let cursor = 0;
  let abort: Divergence | null = null;

  /** The tape's answer to a call of `kind`, or the abort that stops the replay. */
  function take<K extends ReplayEffectKind>(
    kind: K,
    describeCall: string,
  ): Extract<ReplayEffect, { readonly kind: K }> {
    // Once the tape has failed to answer, every later call gets the same divergence: the run is
    // out of step with the recording and the first one is the one worth reporting.
    if (abort !== null) throw new ReplayAbortError(abort);
    const step = cursor;
    const recorded = recording.steps[step] ?? null;
    const tape = answers.steps[step];
    if (tape === undefined) {
      abort = {
        step,
        field: "unanswered",
        recorded,
        replayed: null,
        message: `the tape has no answer for ${describeCall} — the re-run performed more effects than were recorded`,
      };
      throw new ReplayAbortError(abort);
    }
    if (tape.kind !== kind) {
      abort = {
        step,
        field: "unanswered",
        recorded,
        replayed: null,
        message: `the tape answers ${CALL_NAME[tape.kind]} where the re-run asked for ${describeCall}`,
      };
      throw new ReplayAbortError(abort);
    }
    cursor = step + 1;
    // The check above guarantees the kind, which is what the narrowing type says.
    return tape as Extract<ReplayEffect, { readonly kind: K }>;
  }

  const handlers: ReplayHandlers = {
    clock(): string {
      const tape = take("clock", CALL_NAME.clock);
      const effect: ReplayEffect = { kind: "clock", instant: tape.instant };
      observedSteps.push(effect);
      return tape.instant;
    },
    random(): JsonValue {
      const tape = take("random", CALL_NAME.random);
      const effect: ReplayEffect = { kind: "random", value: tape.value };
      observedSteps.push(effect);
      return tape.value;
    },
    tool(name: string, args: JsonValue): JsonValue {
      const tape = take("tool", `${CALL_NAME.tool} (${name})`);
      const effect: ReplayEffect = { kind: "tool", tool: name, args, answer: tape.answer };
      observedSteps.push(effect);
      return tape.answer;
    },
    llm(prompt: string): JsonValue {
      const tape = take("llm", CALL_NAME.llm);
      const effect: ReplayEffect = { kind: "llm", prompt, response: tape.response };
      observedSteps.push(effect);
      return tape.response;
    },
  };

  return {
    handlers,
    observed: (): readonly ReplayEffect[] => observedSteps.slice(),
    aborted: (): Divergence | null => abort,
    consumed: (): number => cursor,
  };
}

/** The first field of two effects of the same kind that differs, or `null` when they are the
 *  same. The fields are compared in a fixed order, so a step that differs in two fields is
 *  reported at the first of them. */
function firstDifference(recorded: ReplayEffect, replayed: ReplayEffect): DivergenceField | null {
  if (recorded.kind !== replayed.kind) return "kind";
  if (recorded.kind === "clock" && replayed.kind === "clock") {
    return recorded.instant === replayed.instant ? null : "instant";
  }
  if (recorded.kind === "random" && replayed.kind === "random") {
    return isDeepStrictEqual(recorded.value, replayed.value) ? null : "value";
  }
  if (recorded.kind === "tool" && replayed.kind === "tool") {
    if (recorded.tool !== replayed.tool) return "tool";
    if (!isDeepStrictEqual(recorded.args, replayed.args)) return "args";
    return isDeepStrictEqual(recorded.answer, replayed.answer) ? null : "answer";
  }
  if (recorded.kind === "llm" && replayed.kind === "llm") {
    if (recorded.prompt !== replayed.prompt) return "prompt";
    return isDeepStrictEqual(recorded.response, replayed.response) ? null : "response";
  }
  return "kind";
}

/** The message for a field that differs between two effects of the same kind. */
function differenceMessage(
  field: DivergenceField,
  recorded: ReplayEffect | null,
  replayed: ReplayEffect | null,
): string {
  const both = recorded !== null && replayed !== null;
  switch (field) {
    case "kind":
      return both
        ? `kind differs — recorded ${recorded.kind}, replayed ${replayed.kind}`
        : "kind differs";
    case "instant":
      return both && recorded.kind === "clock" && replayed.kind === "clock"
        ? `clock instant differs — recorded ${renderJson(recorded.instant)}, replayed ${renderJson(replayed.instant)}`
        : "clock instant differs";
    case "value":
      return both && recorded.kind === "random" && replayed.kind === "random"
        ? `random value differs — recorded ${renderJson(recorded.value)}, replayed ${renderJson(replayed.value)}`
        : "random value differs";
    case "tool":
      return both && recorded.kind === "tool" && replayed.kind === "tool"
        ? `tool name differs — recorded ${renderJson(recorded.tool)}, replayed ${renderJson(replayed.tool)}`
        : "tool name differs";
    case "args":
      return both && recorded.kind === "tool" && replayed.kind === "tool"
        ? `tool args differ — recorded ${renderJson(recorded.args)}, replayed ${renderJson(replayed.args)}`
        : "tool args differ";
    case "answer":
      return both && recorded.kind === "tool" && replayed.kind === "tool"
        ? `tool answer differs — recorded ${renderJson(recorded.answer)}, replayed ${renderJson(replayed.answer)}`
        : "tool answer differs";
    case "prompt":
      return both && recorded.kind === "llm" && replayed.kind === "llm"
        ? `llm prompt differs — recorded ${renderJson(recorded.prompt)}, replayed ${renderJson(replayed.prompt)}`
        : "llm prompt differs";
    case "response":
      return both && recorded.kind === "llm" && replayed.kind === "llm"
        ? `llm response differs — recorded ${renderJson(recorded.response)}, replayed ${renderJson(replayed.response)}`
        : "llm response differs";
    case "missing":
      return `the re-run stopped before this step — recorded ${renderEffect(recorded)}`;
    case "extra":
      return `the re-run performed an effect the recording does not have — replayed ${renderEffect(replayed)}`;
    case "unanswered":
      return "the tape could not answer this call";
  }
}

/** Compare a re-run's transcript with the recording it was replayed from.
 *
 * The walk is step by step: at each step the two effects are compared (see the module header for
 * the field order) and the first differing field is reported; the walk stops at a structural
 * difference — `missing`, `extra` or `kind` — because after one the transcripts are out of step.
 * At most one divergence is reported per step. `reproduced` is true when nothing differs. */
export function compareTranscripts(
  recorded: readonly ReplayEffect[],
  replayed: readonly ReplayEffect[],
): ReplayComparison {
  const divergences: Divergence[] = [];
  const length = Math.max(recorded.length, replayed.length);
  for (let step = 0; step < length; step += 1) {
    const left = recorded[step];
    const right = replayed[step];
    if (left === undefined) {
      divergences.push({
        step,
        field: "extra",
        recorded: null,
        replayed: right ?? null,
        message: differenceMessage("extra", null, right ?? null),
      });
      break;
    }
    if (right === undefined) {
      divergences.push({
        step,
        field: "missing",
        recorded: left,
        replayed: null,
        message: differenceMessage("missing", left, null),
      });
      break;
    }
    const field = firstDifference(left, right);
    if (field === null) continue;
    divergences.push({
      step,
      field,
      recorded: left,
      replayed: right,
      message: differenceMessage(field, left, right),
    });
    if (field === "kind") break;
  }
  const first = divergences[0] ?? null;
  return { reproduced: first === null, first, divergences };
}

/** Replay a recorded run against a new run and report the first divergence.
 *
 * `run` is the task: a function of the effect handlers, which is handed the tape built from
 * `answers` (the recording itself unless `options.answers` says otherwise). The run's transcript
 * is compared with `recording`. A run that throws is not an error of the harness: the message is
 * kept in `outcome` and the transcript up to the throw is still compared — a failing task is
 * exactly what is being replayed. `ReplayAbortError` is the one exception: it means the tape
 * could not answer a call, so it becomes the divergence at that step (`aborted` is true) rather
 * than the task's own failure.
 *
 * `reproduced` is the transcript comparison and, when the recording recorded the outcome and the
 * tape did not abort, the failure message comparison (`failure`). */
export function runReplay<T>(
  recording: Recording,
  run: (handlers: ReplayHandlers) => T,
  options?: ReplayOptions,
): ReplayRun<T> {
  const tape = replayEffects(recording, options?.answers ?? recording);
  let outcome: ReplayOutcome<T>;
  try {
    outcome = { ok: true, value: run(tape.handlers) };
  } catch (error) {
    outcome = {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const comparison = compareTranscripts(recording.steps, tape.observed());
  const abort = tape.aborted();
  const divergences = mergeAbort(comparison.divergences, abort);
  const first = divergences[0] ?? null;

  // An aborted replay says nothing about the outcome: the harness cut the run short, so the
  // failure is not compared rather than compared against the abort's own message.
  const failure = abort === null ? failureMatch(recording, outcome) : null;
  const reproduced = first === null && (failure === null || failure.same);

  return {
    report: {
      taskId: recording.taskId,
      recordedSteps: recording.steps.length,
      replayedSteps: tape.observed().length,
      reproduced,
      first,
      divergences,
      aborted: abort !== null,
      failure,
    },
    outcome,
  };
}

/** Put the abort where it belongs: the comparison reports the step the run never reached as
 *  `missing`, and the abort says why, so it replaces that entry. */
function mergeAbort(divergences: readonly Divergence[], abort: Divergence | null): readonly Divergence[] {
  if (abort === null) return divergences;
  const kept = divergences.filter((d) => d.step !== abort.step || d.field !== "missing");
  return [...kept, abort].sort((a, b) => a.step - b.step);
}

/** Compare the recorded outcome with the run's: `null` when the recording did not record one. */
function failureMatch(recording: Recording, outcome: ReplayOutcome<unknown>): FailureMatch | null {
  const recorded = recording.failure;
  if (recorded === undefined) return null;
  const replayed = outcome.ok ? null : outcome.message;
  return { recorded: recorded ?? null, replayed, same: (recorded ?? null) === replayed };
}

/** The transcript of a checkpoint's recorded effect answers (LONG-029: replay from the last
 *  checkpoint with the recorded effect handlers).
 *
 * `effects` is the `effects` block of a checkpoint (`process/checkpoint/schema.ts`): the clock
 * instants, the random values and the tool answers, each with the step it was recorded at. The
 * three lists are merged into one transcript ordered by step; entries recorded at the same step
 * are ordered clock, random, tool, which is the order the schema lists them in.
 *
 * That order is a reading of the record, not a fact about the run: the checkpoint format keeps
 * the three lists apart, so it cannot say whether a clock read or a tool call came first within
 * one step. A run whose effects interleave inside a step needs a transcript recorded with
 * `recordEffects`, which keeps the true order. */
export function recordingFromEffects(effects: EffectAnswers, taskId: string): Recording {
  const entries: { readonly step: number; readonly order: number; readonly effect: ReplayEffect }[] = [];
  for (const answer of effects.clock) {
    entries.push({
      step: answer.step,
      order: 0,
      effect: { kind: "clock", instant: answer.instant },
    });
  }
  for (const answer of effects.randomness) {
    entries.push({ step: answer.step, order: 1, effect: { kind: "random", value: answer.value } });
  }
  for (const answer of effects.tools) {
    entries.push({
      step: answer.step,
      order: 2,
      effect: { kind: "tool", tool: answer.tool, args: null, answer: answer.answer },
    });
  }
  // A stable sort: the original order of each list is kept, and the order of the three lists is
  // what breaks a tie at the same step.
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.step - b.entry.step || a.entry.order - b.entry.order || a.index - b.index)
    .map((item) => item.entry.effect);
  return { taskId, steps: ordered };
}

/** Render a replay report as text, for a log or a postmortem:
 *
 *     long-task-200: reproduced — 7 of 7 steps
 *     failure: same message — "gate failed: npm test exited 1"
 *
 *     long-task-200: diverged at step 3 — tool answer differs — recorded "ok", replayed "failed"
 *       recorded: {"kind":"tool","tool":"run_gate","args":{"cmd":"npm test"},"answer":"ok"}
 *       replayed: {"kind":"tool","tool":"run_gate","args":{"cmd":"npm test"},"answer":"failed"}
 *       2 divergences in all: steps 3, 4
 *     failure: differs — recorded "gate failed: npm test exited 1", replayed null
 */
export function renderReplayReport(report: ReplayReport): string {
  const lines: string[] = [];
  const counts = `${report.replayedSteps} of ${report.recordedSteps} steps`;
  if (report.first === null) {
    lines.push(`${report.taskId}: reproduced — ${counts}`);
  } else {
    lines.push(`${report.taskId}: diverged at step ${report.first.step} — ${report.first.message}`);
    lines.push(`  recorded: ${renderEffect(report.first.recorded)}`);
    lines.push(`  replayed: ${renderEffect(report.first.replayed)}`);
    if (report.divergences.length > 1) {
      const steps = report.divergences.map((d) => d.step).join(", ");
      lines.push(`  ${report.divergences.length} divergences in all: steps ${steps}`);
    }
  }
  if (report.failure !== null) {
    const recorded = report.failure.recorded === null ? "null" : renderJson(report.failure.recorded);
    const replayed = report.failure.replayed === null ? "null" : renderJson(report.failure.replayed);
    lines.push(
      report.failure.same
        ? `failure: same message — ${recorded}`
        : `failure: differs — recorded ${recorded}, replayed ${replayed}`,
    );
  }
  return lines.join("\n");
}
