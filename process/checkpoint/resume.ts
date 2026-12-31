/** Setu compiler — resume from a checkpoint (WP-115).
 *
 * Plan: LONG-015 ("A checkpoint is the smallest state that lets a fresh session continue: the
 * ledger, the assumption log, the last green test result, the list of changed files with their
 * hashes, and the next step"; "a checkpoint that cannot be resumed from is a bug in the task,
 * not in the runtime"), LONG-025 (a failed check reverts to the checkpoint rather than repairing
 * in place), LONG-029 (a failed run is replayed from its last checkpoint with the recorded
 * effect handlers: same time, same randomness, same tool answers).
 * Work package: WP-115 (checkpoint: resume from a checkpoint).
 *
 * What resuming does
 * ------------------
 * `resume(checkpoints, state, options?)` turns a checkpoint list and the tree as it is now into
 * a resume plan. `state` is a map from repository-relative path to the content hash of the file
 * on disk now — the shape `contentHash` produces (64 hex digits); a path that is absent from the
 * map is a file that is not in the tree. The checkpoints are the records WP-114 writes
 * (`process/checkpoint/writer.ts`), already parsed and validated: this module reads them and never
 * writes one.
 *
 * The model, in four rules
 * ------------------------
 *   1. The candidate order is the resume order: a task's checkpoints by step descending, and
 *      between two entries at the same step the one written later (later in the list) comes
 *      first — the same preference `lastCheckpoint` has, read from the other end. `resumeCandidates`
 *      exposes that order.
 *   2. One task is resumed at a time. `options.taskId` names it; with no option it is the task of
 *      the last checkpoint in the list (`lastCheckpoint`), so the list may hold several tasks.
 *      A checkpoint of another task is never used as a fallback: a ledger belongs to its task.
 *   3. Every recorded `{ path, hash }` is compared with the state and lands in exactly one of
 *      three lists: `unchanged` (the hash is equal — the step is done, the file is skipped),
 *      `changed` (the hash differs — the file must be re-checked before the step is trusted) or
 *      `missing` (the path is not in the state — the recorded file is gone). A checkpoint whose
 *      files all still match is *fresh*; one with a changed or a missing file is *stale*.
 *   4. A stale checkpoint is not resumed from: the previous one in the resume order is tried, and
 *      so on down the list until a fresh one is found. That is the rollback of LONG-025 — the tree
 *      was put back to an earlier state, so the newest checkpoint no longer describes it while an
 *      earlier one does. Every checkpoint passed over is reported in `stale`, newest first, with
 *      the files that made it stale.
 *
 * The plan
 * --------
 * `ResumePlan` always describes one checkpoint. When one is fresh it is `checkpoint` and
 * `resumed` is true: `unchanged` lists the files to skip, `changed` and `missing` are empty, and
 * the ledger, the assumption log, `nextStep`, `lastGreenTest` and the recorded effect answers are
 * the ones carried forward. When no checkpoint is fresh, `resumed` is false, `checkpoint` is
 * null and the plan describes the newest checkpoint's files instead — `changed` and `missing`
 * then say what would have to be re-checked or restored before that step can be trusted again,
 * and `stale` holds every checkpoint that was passed over. An empty list, or a `taskId` no
 * checkpoint carries, gives the empty plan: `resumed` false, `checkpoint` null, nothing carried.
 *
 * What this module is not
 * -----------------------
 * It does not read the tree, hash a file or replay anything: the caller hashes the files and
 * passes the state in, so `resume` is a pure function of its arguments, returns a new object and
 * modifies neither the list nor the state. It does not validate a checkpoint either — a
 * checkpoint reaches it from `readCheckpoint`/`parseCheckpoint`, which already refuse a record
 * that does not match the schema (WP-114).
 */
import type {
  AssumptionEntry,
  Checkpoint,
  CheckpointFile,
  EffectAnswers,
  GreenTest,
  LedgerEntry,
} from "./schema.js";
import { lastCheckpoint } from "./writer.js";

/** The tree as it is now: repository-relative path -> content hash. A path that is absent from
 *  the map is a file that is not in the tree. */
export type ResumeState = Readonly<Record<string, string>>;

/** What `resume` may be told. */
export interface ResumeOptions {
  /** The task to resume. Default: the task of the last checkpoint in the list, so a list that
   *  holds several tasks resumes the one that got furthest. */
  readonly taskId?: string;
}

/** A file the checkpoint recorded whose hash differs from the file in the tree: it must be
 *  re-checked before the step is trusted again. */
export interface ChangedFile {
  readonly path: string;
  /** The hash the checkpoint recorded. */
  readonly recorded: string;
  /** The hash of the file in the tree now. */
  readonly current: string;
}

/** A file the checkpoint recorded that is not in the tree. */
export interface MissingFile {
  readonly path: string;
  readonly recorded: string;
}

/** One checkpoint's recorded files compared with the state. `fresh` is true when every recorded
 *  file is still unchanged — a checkpoint with no recorded files is fresh, since it makes no
 *  claim about the tree. */
export interface FileDiff {
  readonly unchanged: readonly CheckpointFile[];
  readonly changed: readonly ChangedFile[];
  readonly missing: readonly MissingFile[];
  readonly fresh: boolean;
}

/** A checkpoint that was passed over because its files no longer match the tree. */
export interface StaleCheckpoint {
  readonly taskId: string;
  readonly step: number;
  readonly changed: readonly ChangedFile[];
  readonly missing: readonly MissingFile[];
}

/** The result of `resume`: one checkpoint to continue from (or none), the files to skip, and the
 *  newer checkpoints that were rejected on the way. */
export interface ResumePlan {
  /** True when a fresh checkpoint was found and the session can continue from it. */
  readonly resumed: boolean;
  /** The task the plan is for: `options.taskId`, or the task of the last checkpoint, or `null`
   *  when the list is empty. */
  readonly taskId: string | null;
  /** The checkpoint to resume from, or `null` when none is fresh. */
  readonly checkpoint: Checkpoint | null;
  /** The step of `checkpoint`, or of the newest checkpoint when none is fresh; `null` when the
   *  task has no checkpoint at all. */
  readonly step: number | null;
  /** The step the resumed session runs next (`nextStep`), or `null`. */
  readonly nextStep: string | null;
  /** The last test that passed at or before the checkpoint's step, or `null`. */
  readonly lastGreenTest: GreenTest | null;
  /** The progress ledger carried forward, in the order the checkpoint recorded it. */
  readonly ledger: readonly LedgerEntry[];
  /** The assumption log carried forward, or `[]`. */
  readonly assumptions: readonly AssumptionEntry[];
  /** The recorded effect answers a replay hands back (LONG-029), or `null` when nothing is
   *  carried forward. */
  readonly effects: EffectAnswers | null;
  /** Recorded files whose hash still matches: already done, skipped. */
  readonly unchanged: readonly CheckpointFile[];
  /** Recorded files whose hash differs: re-check them. Empty when `resumed` is true. */
  readonly changed: readonly ChangedFile[];
  /** Recorded files that are not in the tree. Empty when `resumed` is true. */
  readonly missing: readonly MissingFile[];
  /** The checkpoints passed over on the way to `checkpoint` (or, when none is fresh, all of them
   *  but the newest, which the top-level fields describe), newest first. */
  readonly stale: readonly StaleCheckpoint[];
}

/** The hash the state records for a path, or `undefined` when the path is not in the state.
 *
 * The state is a plain object, so a path such as `constructor` or `toString` is not read from
 * `Object.prototype`: a file is in the tree only when the state carries it as its own key. */
function hashIn(state: ResumeState, path: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(state, path)) return undefined;
  const value: unknown = state[path];
  return typeof value === "string" ? value : undefined;
}

/** Compare one checkpoint's recorded files with the state: `unchanged` (hash equal), `changed`
 *  (hash differs), `missing` (not in the state). The lists keep the order the checkpoint records
 *  the files in. `fresh` is true when nothing is changed or missing. */
export function compareCheckpointFiles(checkpoint: Checkpoint, state: ResumeState): FileDiff {
  const unchanged: CheckpointFile[] = [];
  const changed: ChangedFile[] = [];
  const missing: MissingFile[] = [];
  for (const file of checkpoint.files) {
    const current = hashIn(state, file.path);
    if (current === undefined) missing.push({ path: file.path, recorded: file.hash });
    else if (current === file.hash) unchanged.push({ path: file.path, hash: file.hash });
    else changed.push({ path: file.path, recorded: file.hash, current });
  }
  return { unchanged, changed, missing, fresh: changed.length === 0 && missing.length === 0 };
}

/** The resume order of a checkpoint list: by step descending, and between two entries at the same
 *  step the later entry first — the entry `lastCheckpoint` would pick, then the one before it. The
 *  list is not modified. */
function resumeOrder(checkpoints: readonly Checkpoint[]): Checkpoint[] {
  return checkpoints
    .map((checkpoint, index) => ({ checkpoint, index }))
    .sort((a, b) => a.checkpoint.step - b.checkpoint.step || a.index - b.index)
    .reverse()
    .map((entry) => entry.checkpoint);
}

/** The checkpoints `resume` tries, in the order it tries them: the task's checkpoints by step
 *  descending, later-in-list first on a tie. `taskId` defaults to the task of the last checkpoint
 *  in the list; a list that holds no checkpoint of that task gives `[]`. */
export function resumeCandidates(checkpoints: readonly Checkpoint[], taskId?: string): readonly Checkpoint[] {
  const task = taskId ?? lastCheckpoint(checkpoints)?.taskId;
  if (task === undefined) return [];
  return resumeOrder(checkpoints.filter((checkpoint) => checkpoint.taskId === task));
}

/** The plan with nothing in it: no checkpoint for the task. */
function emptyPlan(taskId: string | null): ResumePlan {
  return {
    resumed: false,
    taskId,
    checkpoint: null,
    step: null,
    nextStep: null,
    lastGreenTest: null,
    ledger: [],
    assumptions: [],
    effects: null,
    unchanged: [],
    changed: [],
    missing: [],
    stale: [],
  };
}

/** Resume a task from a checkpoint list.
 *
 * The task is `options.taskId`, or the task of the last checkpoint in the list. Its checkpoints
 * are tried in resume order (step descending, later-in-list first on a tie); a checkpoint is
 * resumed from when every file it records still hashes the same in `state`. A checkpoint with a
 * changed or a missing file is stale and is passed over, so a tree that was rolled back resumes
 * from the earlier checkpoint that describes it. The plan carries the ledger, the assumption log,
 * `nextStep`, `lastGreenTest` and the recorded effect answers forward from the checkpoint chosen.
 *
 * A pure function: it reads `checkpoints` and `state`, returns a new plan, and modifies neither. */
export function resume(
  checkpoints: readonly Checkpoint[],
  state: ResumeState,
  options: ResumeOptions = {},
): ResumePlan {
  const taskId = options.taskId ?? lastCheckpoint(checkpoints)?.taskId ?? null;
  if (taskId === null) return emptyPlan(null);

  const candidates = resumeCandidates(checkpoints, taskId);
  const stale: StaleCheckpoint[] = [];
  let chosen: { checkpoint: Checkpoint; diff: FileDiff } | null = null;

  for (const checkpoint of candidates) {
    const diff = compareCheckpointFiles(checkpoint, state);
    if (diff.fresh) {
      chosen = { checkpoint, diff };
      break;
    }
    stale.push({ taskId: checkpoint.taskId, step: checkpoint.step, changed: diff.changed, missing: diff.missing });
  }

  if (chosen !== null) {
    return {
      resumed: true,
      taskId,
      checkpoint: chosen.checkpoint,
      step: chosen.checkpoint.step,
      nextStep: chosen.checkpoint.nextStep ?? null,
      lastGreenTest: chosen.checkpoint.lastGreenTest ?? null,
      ledger: [...chosen.checkpoint.ledger],
      assumptions: [...(chosen.checkpoint.assumptions ?? [])],
      effects: chosen.checkpoint.effects,
      unchanged: chosen.diff.unchanged,
      changed: [],
      missing: [],
      stale,
    };
  }

  // No checkpoint of the task is fresh. Describe the newest one — the last checkpoint — so the
  // caller sees what would have to be re-checked or restored before that step is trusted again.
  // The loop above pushed every candidate into `stale` in resume order, so `stale[0]` is that
  // newest checkpoint and the rest are the older ones that were passed over too.
  const newest = candidates[0];
  if (newest === undefined) return emptyPlan(taskId);
  const diff = compareCheckpointFiles(newest, state);
  return {
    resumed: false,
    taskId,
    checkpoint: null,
    step: newest.step,
    nextStep: null,
    lastGreenTest: null,
    ledger: [],
    assumptions: [],
    effects: null,
    unchanged: diff.unchanged,
    changed: diff.changed,
    missing: diff.missing,
    stale: stale.slice(1),
  };
}
