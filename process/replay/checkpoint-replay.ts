/** Setu compiler — replay a long task from its checkpoint with the recorded effect handlers
 *  (WP-131).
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
 * ## What this module is
 *
 * WP-084 (`harness.ts`) replays a *whole* run: it hands the task the recorded transcript from the
 * first effect on. WP-115 (`checkpoint/resume.ts`) picks the checkpoint a fresh session continues
 * from and carries its ledger, its assumption log and its recorded effect answers forward.
 * WP-131 is the join of the two: a run that failed is replayed **from its last checkpoint** —
 * the steps the checkpoint already covers are not run again, and the remaining steps are handed
 * the recorded answers.
 *
 * The three inputs are the ones the plan names:
 *
 *   - the **checkpoint** (WP-114, `process/checkpoint/schema.ts`) — a list of them, the way the
 *     runtime writes them, so a stale newest checkpoint falls back to the earlier one that
 *     describes the tree (`resume`, WP-115);
 *   - the **state** — the tree as it is now, repository-relative path -> content hash, the same
 *     map `resume` takes;
 *   - the **recording** (WP-084) — the transcript of the effect answers of the run that failed,
 *     the whole run from its first effect on, not only the part after the checkpoint.
 *
 * ## Where the replay starts
 *
 * A checkpoint records the effect answers of the steps it covers (`effects`: the clock instants,
 * the random values and the tool answers, each with the step it was recorded at). Those answers
 * are the *prefix* of the recording: the checkpoint was written after `checkpoint.step`, so every
 * answer it holds belongs to a step the replay does not run again. The prefix length is therefore
 * `recordedEffectCount(checkpoint.effects)` — how many answers the checkpoint carries — and the
 * replay hands the task the recording from that point on. A checkpoint that recorded no effect
 * answers gives a prefix of zero: the replay then starts at the recording's first effect, which
 * is what a checkpoint written before the run did any effect means.
 *
 * A checkpoint reaches this module already validated (`readCheckpoint` / `parseCheckpoint`,
 * WP-114), which is what makes the count sound: the writer refuses a checkpoint whose answers are
 * recorded after its own step. Like `resume`, this module does not validate a checkpoint.
 *
 * ## The run
 *
 * The task is one function of the effect handlers and of what the resume plan carried forward:
 *
 *     task(handlers, start) -> { state, failure? }
 *
 * `handlers` is the replay tape built from the recording (the answers the run is handed: same
 * clock, same randomness, same tool answers), and `start` is the resume plan — the checkpoint's
 * step, `nextStep`, `lastGreenTest`, the ledger, the assumption log and the state — so the task
 * runs the steps after `start.step` and nothing else. The same function runs against live
 * handlers and against the tape, which is what lets a recorded run and its replay be compared.
 *
 * The task returns the state it ends in (`ReplayEnd.state`, a `path -> content hash` map) and,
 * when it failed, the message it failed with (`ReplayEnd.failure`). Returning the failure rather
 * than throwing it is what keeps the final state: a failed run still leaves a tree, and the
 * postmortem wants its hash. A task that throws instead of returning `failure` is reported the
 * same way (`outcome` carries the message) but leaves no final state, so `stateHash` is `null`.
 *
 * ## The report
 *
 * `replayFromCheckpoint` returns the harness's `ReplayReport` fields — `reproduced`, `first`,
 * `divergences`, `aborted`, `failure` — beside the checkpoint's: the step the replay started
 * after, how many steps of the recording were the prefix, how many were replayed, and the hash of
 * the state the run ended in. `reproduced` is true when the transcript matches, the failure
 * message matches and — when `expectedStateHash` was given — the final state hashes the same.
 *
 * A divergence's `step` is the index of the effect in the *replayed* transcript, 0-based: index 0
 * is the first effect the run performed after the checkpoint (`replayedFrom`, which is the
 * checkpoint's step plus one). When a step performs exactly one effect, task step =
 * `replayedFrom + step`. The recording itself carries no step numbers — WP-084 keeps the
 * transcript in effect order, not step order — so this module does not invent them.
 *
 * ## The API
 *
 *   stateHash(state)                          -> the sha256 hex digest of a state
 *   recordedEffectCount(effects)              -> how many effect answers a checkpoint carries
 *   replayFromCheckpoint(checkpoints, state, task, options)
 *                                             -> { report, plan, finalState, outcome }
 *   renderCheckpointReplayReport(report)      -> the report as text, for a postmortem
 *
 * ## What this module is not
 *
 * It does not drive the task, schedule its steps, hash its files, read a fixture or write a
 * checkpoint: the task is the caller's function of the handlers and the state, and the module
 * only builds the tape, runs it and compares. It does not replay the steps the checkpoint covers:
 * they are the prefix, and their answers are the checkpoint's `effects`, not something the replay
 * re-derives. Errors are `CheckpointReplayError`, not diagnostics — this is a test and postmortem
 * tool and the plan's diagnostic catalogue has no family for it.
 */
import { createHash } from "node:crypto";

import type {
  AssumptionEntry,
  Checkpoint,
  EffectAnswers,
  GreenTest,
  LedgerEntry,
} from "../checkpoint/schema.js";
import { resume, type ResumePlan, type ResumeState } from "../checkpoint/resume.js";
import {
  runReplay,
  type Divergence,
  type FailureMatch,
  type Recording,
  type ReplayEffect,
  type ReplayHandlers,
  type ReplayOutcome,
} from "./harness.js";

/** The tree as a replay sees it: repository-relative path -> content hash — the same map `resume`
 *  takes (`ResumeState`, WP-115). A path that is absent from the map is a file that is not in the
 *  tree. */
export type ReplayState = ResumeState;

/** What a replayed run is handed besides the effect handlers: what the resume plan carried forward
 *  from the checkpoint it continues from.
 *
 * `step` is the step the checkpoint was written after — the last step that is already done — so
 * the task runs the steps after it and nothing else. `state` is the tree the run starts from, the
 * same map the checkpoint was resumed against. */
export interface ReplayStart {
  /** The long task being replayed (`"long-task-200"`). */
  readonly taskId: string;
  /** The checkpoint's step: the last step already done. */
  readonly step: number;
  /** The step the resumed session runs next, as the checkpoint wrote it, or `null`. */
  readonly nextStep: string | null;
  /** The last test that passed at or before the checkpoint's step, or `null`. */
  readonly lastGreenTest: GreenTest | null;
  /** The progress ledger carried forward, in the order the checkpoint recorded it. */
  readonly ledger: readonly LedgerEntry[];
  /** The assumption log carried forward, or `[]`. */
  readonly assumptions: readonly AssumptionEntry[];
  /** The tree the run starts from: path -> content hash. */
  readonly state: ReplayState;
}

/** What a replayed run ends with: the tree it leaves behind and, when it failed, the message it
 *  failed with.
 *
 * `failure` absent or `null` records that the run finished; a string is the message the run
 * failed with, and is compared with the recording's `failure` (WP-084) — the replay of a failed
 * long task must fail with the same message. */
export interface ReplayEnd {
  readonly state: ReplayState;
  readonly failure?: string | null;
}

/** The task being replayed: a function of the effect handlers (the tape, when it is replayed) and
 *  of what the checkpoint carried forward. The same function runs under live handlers and under
 *  the tape. */
export type CheckpointReplayTask = (handlers: ReplayHandlers, start: ReplayStart) => ReplayEnd;

/** What `replayFromCheckpoint` is told. */
export interface CheckpointReplayOptions {
  /** The recorded effect answers of the run being replayed (WP-084): the transcript of the whole
   *  run, from its first effect on. The answers the checkpoint recorded are its prefix and are
   *  not replayed. */
  readonly recording: Recording;
  /** The task to replay. Default: the task of the last checkpoint in the list, so a list that
   *  holds several tasks replays the one that got furthest. */
  readonly taskId?: string;
  /** Another tape for the replayed steps — "what if this answer had been different?". A recording
   *  of the same run, sliced the same way as `recording`; the divergence is still reported
   *  against `recording`. */
  readonly answers?: Recording;
  /** The state hash the run must end in for the replay to count as reproduced — the hash of the
   *  state the recorded run ended in. Without it the final state is reported but not compared. */
  readonly expectedStateHash?: string;
}

/** What a checkpoint replay found.
 *
 * `reproduced` is the verdict: the replayed transcript matched the recording's, the failure
 * message matched (when the recording recorded one) and — when `expectedStateHash` was given —
 * the state the run ended in hashed the same. */
export interface CheckpointReplayReport {
  /** The task replayed. */
  readonly taskId: string;
  /** The step the checkpoint the replay started from was written after. */
  readonly checkpointStep: number;
  /** The task step the replay started at: `checkpointStep + 1`. */
  readonly replayedFrom: number;
  /** How many effects the recording has — the whole run. */
  readonly totalSteps: number;
  /** How many leading effects of the recording are the prefix the checkpoint already covers and
   *  the replay did not run again. */
  readonly prefixSteps: number;
  /** How many effects the replayed transcript has: `totalSteps - prefixSteps`. */
  readonly recordedSteps: number;
  /** How many effects the re-run performed. */
  readonly replayedSteps: number;
  readonly reproduced: boolean;
  /** The first divergence, or `null` when the transcript matches. Its `step` is the index of the
   *  effect in the replayed transcript: `replayedFrom + step` is the task step when a step
   *  performs exactly one effect. */
  readonly first: Divergence | null;
  readonly divergences: readonly Divergence[];
  /** Whether the tape ran out or could not answer a call, stopping the re-run early. */
  readonly aborted: boolean;
  /** The failure comparison, or `null` when the recording did not record the outcome or when the
   *  tape aborted. */
  readonly failure: FailureMatch | null;
  /** The sha256 of the state the run ended in, or `null` when the run left no state (it threw). */
  readonly stateHash: string | null;
  /** The hash the replay was asked to end in, or `null` when it was not asked. */
  readonly expectedStateHash: string | null;
  /** Whether the two hashes are equal; `null` when there was nothing to compare — no expected
   *  hash, or no final state. */
  readonly stateMatches: boolean | null;
}

/** What `replayFromCheckpoint` gives back: the report, the resume plan the replay started from,
 *  the state the run ended in and the task's own outcome. */
export interface CheckpointReplayResult {
  readonly report: CheckpointReplayReport;
  /** The resume plan the replay started from: the checkpoint chosen, the files it skipped and the
   *  newer checkpoints that were stale. */
  readonly plan: ResumePlan;
  /** The state the run ended in, or `null` when the run threw. */
  readonly finalState: ReplayState | null;
  /** The task's own return value — the state it ended in — or the message it threw with. */
  readonly outcome: ReplayOutcome<ReplayState>;
}

/** A checkpoint replay that cannot start: no fresh checkpoint to resume from, or a recording that
 *  does not belong to the task or is shorter than the checkpoint's recorded effects. */
export class CheckpointReplayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckpointReplayError";
  }
}

/** The hash of a state: sha256 hex over its paths in code-unit order, each with the hash it maps
 *  to. The same tree hashes the same whatever order its paths were inserted in, and two trees
 *  that differ in a path or in a file's hash hash differently.
 *
 * The digest is over `setu-replay-state v1` and one `"path" "hash"` line per file, so it is a hash
 * of the state and not of one file's content — it is never a content hash to compare with
 * `contentHash`. */
export function stateHash(state: ReplayState): string {
  const lines = Object.keys(state)
    .sort()
    .map((path) => `${JSON.stringify(path)} ${JSON.stringify(state[path] ?? "")}`);
  const text = `setu-replay-state v1\n${lines.join("\n")}\n`;
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** How many effect answers a checkpoint recorded: the length of its `effects` block, the three
 *  lists together. Every one of them belongs to a step at or before the checkpoint's step (the
 *  writer refuses a checkpoint that records an answer after its own step), so this is how many
 *  leading steps of the recording the checkpoint covers and the replay does not run again. */
export function recordedEffectCount(effects: EffectAnswers): number {
  return effects.clock.length + effects.randomness.length + effects.tools.length;
}

/** The recording from its `prefix`-th effect on, with the run's outcome carried over — the
 *  transcript of the steps the replay runs. */
function replayable(recording: Recording, prefix: number): Recording {
  const steps = recording.steps.slice(prefix);
  return recording.failure === undefined
    ? { taskId: recording.taskId, steps }
    : { taskId: recording.taskId, steps, failure: recording.failure };
}

/** One effect as text, for a report line. */
function renderEffect(effect: ReplayEffect | null): string {
  return effect === null ? "nothing" : (JSON.stringify(effect) ?? "null");
}

/** A JSON value as text, for a report line. */
function renderJson(value: string): string {
  return JSON.stringify(value);
}

/** Replay a long task from its last checkpoint with the recorded effect handlers.
 *
 * The checkpoint is the one `resume` picks for the task in `state` (the newest whose recorded
 * files still hash the same; a stale one falls back to the earlier checkpoint that describes the
 * tree). The replay does not run the steps the checkpoint covers: their effect answers are the
 * checkpoint's `effects`, the prefix of `options.recording`. The task is then run with the tape
 * built from the rest of the recording, and the run is reported the way WP-084 reports one — the
 * steps replayed, the first divergence, the failure comparison — beside the checkpoint's step and
 * the hash of the state the run ended in.
 *
 * Throws `CheckpointReplayError` when there is nothing to replay from: an empty list, no fresh
 * checkpoint for the task, a recording of another task, or a checkpoint that records more effects
 * than the recording has. A task that fails, or that the tape cannot answer, is not an error: it
 * is reported (`outcome`, `aborted`).
 *
 * A pure function of its arguments: the checkpoint list, the state and the recordings are read
 * and not modified. */
export function replayFromCheckpoint(
  checkpoints: readonly Checkpoint[],
  state: ReplayState,
  task: CheckpointReplayTask,
  options: CheckpointReplayOptions,
): CheckpointReplayResult {
  const plan = resume(checkpoints, state, options.taskId === undefined ? {} : { taskId: options.taskId });
  const checkpoint = plan.checkpoint;
  if (!plan.resumed || checkpoint === null || plan.taskId === null) {
    throw new CheckpointReplayError(
      plan.taskId === null
        ? "no checkpoint to replay from: the list is empty"
        : `no fresh checkpoint for task ${plan.taskId}: every checkpoint's recorded files no longer match the state`,
    );
  }

  const recording = options.recording;
  if (recording.taskId !== plan.taskId) {
    throw new CheckpointReplayError(
      `the recording is for task ${recording.taskId}, not ${plan.taskId}`,
    );
  }
  const prefix = recordedEffectCount(checkpoint.effects);
  if (prefix > recording.steps.length) {
    throw new CheckpointReplayError(
      `the checkpoint at step ${checkpoint.step} records ${prefix} effect answers but the recording has ${recording.steps.length} steps`,
    );
  }

  const remaining = replayable(recording, prefix);
  const start: ReplayStart = {
    taskId: plan.taskId,
    step: checkpoint.step,
    nextStep: plan.nextStep,
    lastGreenTest: plan.lastGreenTest,
    ledger: plan.ledger,
    assumptions: plan.assumptions,
    state,
  };

  // The state the run ended in, kept out of the run's own return value: a run that fails returns
  // its failure, which is thrown for the harness to compare with the recording's, and the state
  // it ended in would be lost with it.
  const ended: { state: ReplayState | null } = { state: null };
  const replayed = runReplay(
    remaining,
    (handlers: ReplayHandlers): ReplayState => {
      const end = task(handlers, start);
      ended.state = end.state;
      const failure = end.failure ?? null;
      if (failure !== null) throw new Error(failure);
      return end.state;
    },
    options.answers === undefined ? undefined : { answers: replayable(options.answers, prefix) },
  );

  const finalState = ended.state;
  const finalHash = finalState === null ? null : stateHash(finalState);
  const expectedStateHash = options.expectedStateHash ?? null;
  const stateMatches =
    finalHash === null || expectedStateHash === null ? null : finalHash === expectedStateHash;

  return {
    report: {
      taskId: plan.taskId,
      checkpointStep: checkpoint.step,
      replayedFrom: checkpoint.step + 1,
      totalSteps: recording.steps.length,
      prefixSteps: prefix,
      recordedSteps: remaining.steps.length,
      replayedSteps: replayed.report.replayedSteps,
      reproduced: replayed.report.reproduced && stateMatches !== false,
      first: replayed.report.first,
      divergences: replayed.report.divergences,
      aborted: replayed.report.aborted,
      failure: replayed.report.failure,
      stateHash: finalHash,
      expectedStateHash,
      stateMatches,
    },
    plan,
    finalState,
    outcome: replayed.outcome,
  };
}

/** Render a checkpoint replay report as text, for a log or a postmortem:
 *
 *     long-task-200: checkpoint at step 3 — reproduced — 4 of 4 steps replayed
 *     state: 6b1f…c2 — matches the recorded state
 *     failure: same message — "gate failed: \"npm test exited 1\""
 *
 * A divergence names the replayed transcript's step, and the recorded and replayed effects beside
 * it:
 *
 *     long-task-200: checkpoint at step 3 — diverged at step 3 — tool answer differs — recorded "npm test exited 1", replayed "ok"
 *       recorded: {"kind":"tool","tool":"run_gate","args":{"command":"npm test"},"answer":"npm test exited 1"}
 *       replayed: {"kind":"tool","tool":"run_gate","args":{"command":"npm test"},"answer":"ok"}
 *     state: 6b1f…c2 — matches the recorded state
 *     failure: differs — recorded "gate failed: \"npm test exited 1\"", replayed null */
export function renderCheckpointReplayReport(report: CheckpointReplayReport): string {
  const lines: string[] = [];
  const head = `${report.taskId}: checkpoint at step ${report.checkpointStep}`;
  if (report.first === null) {
    lines.push(`${head} — reproduced — ${report.replayedSteps} of ${report.recordedSteps} steps replayed`);
  } else {
    lines.push(`${head} — diverged at step ${report.first.step} — ${report.first.message}`);
    lines.push(`  recorded: ${renderEffect(report.first.recorded)}`);
    lines.push(`  replayed: ${renderEffect(report.first.replayed)}`);
    if (report.divergences.length > 1) {
      const steps = report.divergences.map((d) => d.step).join(", ");
      lines.push(`  ${report.divergences.length} divergences in all: steps ${steps}`);
    }
  }
  if (report.prefixSteps > 0) {
    lines.push(`  ${report.prefixSteps} steps before the checkpoint were not replayed`);
  }
  if (report.stateHash !== null) {
    const verdict =
      report.stateMatches === null
        ? ""
        : report.stateMatches
          ? " — matches the recorded state"
          : ` — differs from the recorded state ${report.expectedStateHash ?? ""}`.trimEnd();
    lines.push(`state: ${report.stateHash}${verdict}`);
  } else {
    lines.push("state: none — the run left no state");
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
