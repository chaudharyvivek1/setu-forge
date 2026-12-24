/** Setu compiler — the checkpoint schema (WP-114).
 *
 * Plan: LONG-015 ("A checkpoint is the smallest state that lets a fresh session continue: the
 * ledger, the assumption log, the last green test result, the list of changed files with their
 * hashes, and the next step"; "The file format is one JSON object"), LONG-022 (the handoff is the
 * same record the runtime writes at a checkpoint, so there is one format and one test), LONG-025
 * (a failed check reverts to the checkpoint), LONG-029 (a failed run is replayed from its last
 * checkpoint with the recorded effect handlers: same clock, same randomness, same tool answers).
 * Work package: WP-114 (checkpoint: schema and writer).
 *
 * What a checkpoint is
 * --------------------
 * One JSON object, with these fields:
 *
 *   - `schemaVersion` — the version of this schema (`CHECKPOINT_SCHEMA_VERSION`). A reader
 *     refuses a version it does not know rather than guessing at the fields.
 *   - `taskId`        — the long task the checkpoint belongs to (`"long-task-200"`).
 *   - `step`          — the step the checkpoint was written after, a non-negative integer. Steps
 *     increase along a task, and "the last checkpoint" is the one with the greatest step.
 *   - `nextStep`      — optional: the step the resumed session runs next, as the runtime wrote it.
 *   - `lastGreenTest` — optional: the last test result that passed at or before `step`.
 *   - `ledger`        — the progress ledger (LONG-016): an ordered list of entries. An entry is a
 *     *JSON value* and nothing more is assumed about it here: the checkpoint format stores the
 *     ledger the runtime recorded, it does not interpret it.
 *   - `assumptions`   — optional: the assumption log (LONG-017), the same way — a list of JSON
 *     values.
 *   - `files`         — the changed files with their content hashes, `{ path, hash }`, path
 *     repository-relative and hash the content hash of the file (LONG-011: keyed by the content,
 *     never by a timestamp). The compiler's `contentHash` yields a lowercase sha256 hex digest;
 *     the schema itself only requires a non-empty hash with no whitespace, so a runtime may record
 *     another digest.
 *   - `effects`       — the recorded effect answers (LONG-029): `clock` (the instants the clock
 *     returned), `randomness` (the values the random source returned) and `tools` (the answers
 *     the tools gave). Each answer carries the step it was recorded at, and the steps of a list
 *     are in non-decreasing order — the order replay hands them back in.
 *
 * A ledger entry, an assumption entry, a random value and a tool answer are all `JsonValue`: JSON
 * as the runtime recorded it, opaque to this module. That is deliberate — the ledger is a plan
 * the runtime owns, and pinning its shape here would make every ledger change a schema change.
 *
 * Determinism
 * -----------
 * The document is written by `renderCheckpoint` in `writer.ts`: keys in the order this file
 * declares them, ledger and assumption entries with their own keys sorted, `files` sorted by
 * path, two-space indent, one trailing newline. Two checkpoints that carry the same state render
 * to the same bytes, whatever order the caller built the object or the file list in.
 *
 * This module is data and constants only. Reading, writing, normalising and validating are in
 * `writer.ts`.
 */

/** The schema version this reader and writer implement. */
export const CHECKPOINT_SCHEMA_VERSION = 1;

/** A JSON value: what a ledger entry, an assumption entry or a recorded effect answer may be.
 *
 * `null`, a boolean, a finite number, a string, an array of JSON values, or an object whose
 * values are JSON values. No `undefined`, no `NaN`/`Infinity`, no `Date`, no `Map`, no cycle —
 * those have no JSON form, so a checkpoint carrying one cannot be written or read back. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** One line of the progress ledger (LONG-016). Opaque here: the runtime decides what it holds. */
export type LedgerEntry = JsonValue;

/** One line of the assumption log (LONG-017). Opaque here, like a ledger entry. */
export type AssumptionEntry = JsonValue;

/** A changed file and the hash of its content. `path` is repository-relative (`src/a.ts`). */
export interface CheckpointFile {
  readonly path: string;
  readonly hash: string;
}

/** One recorded clock answer: at `step`, the clock read `instant` (an ISO 8601 instant). */
export interface ClockAnswer {
  readonly step: number;
  readonly instant: string;
}

/** One recorded random value: at `step`, the random source returned `value`. */
export interface RandomAnswer {
  readonly step: number;
  readonly value: JsonValue;
}

/** One recorded tool answer: at `step`, the tool named `tool` answered `answer`. */
export interface ToolAnswer {
  readonly step: number;
  readonly tool: string;
  readonly answer: JsonValue;
}

/** The recorded effect answers a replay hands back in place of the real clock, random source and
 *  tools (LONG-029: "same time, same randomness, same tool answers"). Each list is in the order
 *  the answers were recorded, which is the order replay returns them in. */
export interface EffectAnswers {
  readonly clock: readonly ClockAnswer[];
  readonly randomness: readonly RandomAnswer[];
  readonly tools: readonly ToolAnswer[];
}

/** The last test result that passed at or before the checkpoint's step. */
export interface GreenTest {
  readonly step: number;
  readonly command: string;
  readonly ok: boolean;
}

/** One checkpoint: the record `renderCheckpoint` writes and `readCheckpoint` returns. */
export interface Checkpoint {
  readonly schemaVersion: number;
  readonly taskId: string;
  readonly step: number;
  readonly nextStep?: string | null;
  readonly lastGreenTest?: GreenTest | null;
  readonly ledger: readonly LedgerEntry[];
  readonly assumptions?: readonly AssumptionEntry[];
  readonly files: readonly CheckpointFile[];
  readonly effects: EffectAnswers;
}

/** The fields a checkpoint object may carry, in the order the writer emits them. Any other field
 *  is a validation error: the schema is closed, so a typo is caught when the checkpoint is read
 *  rather than silently dropped when it is resumed from. */
export const CHECKPOINT_FIELDS = Object.freeze([
  "schemaVersion",
  "taskId",
  "step",
  "nextStep",
  "lastGreenTest",
  "ledger",
  "assumptions",
  "files",
  "effects",
]);

/** The fields of `lastGreenTest`, in the order the writer emits them. */
export const GREEN_TEST_FIELDS = Object.freeze(["step", "command", "ok"]);

/** The fields of a `files` entry, in the order the writer emits them. */
export const FILE_FIELDS = Object.freeze(["path", "hash"]);

/** The fields of `effects`, in the order the writer emits them. */
export const EFFECT_FIELDS = Object.freeze(["clock", "randomness", "tools"]);

/** The fields of a clock answer, in the order the writer emits them. */
export const CLOCK_ANSWER_FIELDS = Object.freeze(["step", "instant"]);

/** The fields of a randomness answer, in the order the writer emits them. */
export const RANDOM_ANSWER_FIELDS = Object.freeze(["step", "value"]);

/** The fields of a tool answer, in the order the writer emits them. */
export const TOOL_ANSWER_FIELDS = Object.freeze(["step", "tool", "answer"]);

/** One thing wrong with a checkpoint, as `validate` reports it.
 *
 * `path` locates the value in the document, `$` for the checkpoint itself and JSON-ish paths
 * below it (`$.files[1].hash`, `$.effects.clock[0].instant`); `message` is a lowercase phrase
 * with no closing period, so `validate` output reads as `path: message`. */
export interface CheckpointProblem {
  readonly path: string;
  readonly message: string;
}

/** A checkpoint with nothing recorded: no ledger lines, no files, no effect answers. The starting
 *  point for a runtime that fills a checkpoint in as the task runs. `taskId` and `step` are the
 *  caller's; everything else is the empty state a step 0 checkpoint carries. */
export function emptyEffectAnswers(): EffectAnswers {
  return { clock: [], randomness: [], tools: [] };
}
