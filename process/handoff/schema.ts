/** Setu compiler — the handoff payload schema (WP-124).
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — "A fresh session gets a handoff payload, not
 * a transcript: the goal, the ledger, the assumption log, the checkpoint, the last gate result and
 * the next step. The payload is typed and its size is capped (about 1,500 tokens), which is what
 * makes a 200-step task affordable: the agent does not re-read the history, it reads the state."
 * The same page adds: "The handoff is the same record the runtime writes at a checkpoint, so there
 * is one format and one test." LONG-023 (11-long-tasks/context-budget.md) is why the cap exists:
 * the context window is a budget, and the handoff is the smallest thing that fits in it.
 * Work package: WP-124 (handoff payload: schema and size cap).
 *
 * What a handoff payload is
 * -------------------------
 * One JSON object, the state a fresh session reads instead of the transcript. The fields, in the
 * order the writer emits them:
 *
 *   - `schemaVersion`  — the version of this schema (`HANDOFF_SCHEMA_VERSION`). A reader refuses a
 *     version it does not know rather than guessing at the fields.
 *   - `taskId`         — the long task the handoff is for (`"long-task-200"`).
 *   - `goal`           — the task's goal, one line: what the task is for, in the words the task was
 *     given in. A fresh session reads this first.
 *   - `done`           — what is done, in the order it was done: one short line each. A line is the
 *     outcome ("checkpoint writer written, npm test green"), not a diff.
 *   - `next`           — what is next, in the order the next session runs it: the step after the
 *     last verified step first.
 *   - `openQuestions`  — what the task left undecided: the questions the next session must answer
 *     or carry forward. May be empty, never omitted.
 *   - `keyFiles`       — the files the next session reads first: `{ path, why? }`, `path`
 *     repository-relative. `why` is optional: one line on what the file is for.
 *   - `ledgerSummary`  — the progress ledger (LONG-016) summarised: a count per status and the
 *     total, plus optional short `lines` naming the entries. The ledger itself is not copied into
 *     the payload: a count per status is what fits in the cap.
 *   - `checkpoint`     — the latest checkpoint reference: `{ taskId, step, path? }`. The checkpoint
 *     is the record WP-114 writes (`process/checkpoint/`); the payload carries the reference to it,
 *     not a copy of it.
 *   - `assumptions`    — optional: the assumption log (LONG-017) as short lines. The plan page
 *     names the assumption log as part of the handoff; it is optional here because the payload
 *     must still fit the cap without it, and it is the first thing the shrink drops.
 *   - `lastGate`       — optional: the last gate result, `{ name, ok, step? }` — the plan page's
 *     "last gate result".
 *
 * The schema is closed: a field not in `HANDOFF_FIELDS` is a validation error, so a typo is
 * caught when the payload is read rather than silently dropped when it is resumed from.
 *
 * The size cap
 * ------------
 * The plan states the cap in tokens and gives no byte figure: "its size is capped (about 1,500
 * tokens)". The rule this module enforces, and the only one it enforces:
 *
 *     one token is four bytes of the rendered payload,
 *     so the cap is HANDOFF_TOKEN_BUDGET * HANDOFF_BYTES_PER_TOKEN = 6,000 bytes,
 *     measured as the UTF-8 byte length of the JSON `renderHandoff` writes — the exact bytes a
 *     fresh session reads.
 *
 * Four bytes per token is the usual English-and-JSON approximation. The measurement is on the
 * rendered text, not on the object, so the number a caller sees is the number of bytes that would
 * be put in front of the next session, indent and trailing newline included. A payload over the
 * cap is refused (`renderHandoff`, `parseHandoff`) unless it is shrunk first (`shrinkHandoff`),
 * which trims the optional detail in a fixed order and reports every cut.
 *
 * This module is data and constants only. Validation, rendering, parsing, measurement and
 * shrinking are in `payload.ts`; building a payload from a ledger and a checkpoint is in
 * `build.ts`.
 */

/** The schema version this reader and writer implement. */
export const HANDOFF_SCHEMA_VERSION = 1;

/** The token budget the plan gives the payload: "its size is capped (about 1,500 tokens)". */
export const HANDOFF_TOKEN_BUDGET = 1500;

/** The bytes one token is counted as, for the cap. The plan gives tokens only; this is the
 *  conversion this module documents and uses. */
export const HANDOFF_BYTES_PER_TOKEN = 4;

/** The size cap in bytes: `HANDOFF_TOKEN_BUDGET * HANDOFF_BYTES_PER_TOKEN` = 6,000. */
export const HANDOFF_MAX_BYTES = HANDOFF_TOKEN_BUDGET * HANDOFF_BYTES_PER_TOKEN;

/** One key file: the repository-relative `path`, and optionally one line on what it is for. */
export interface HandoffKeyFile {
  readonly path: string;
  readonly why?: string;
}

/** The progress ledger (LONG-016) summarised: a count per status, the total, and optionally short
 *  lines naming the entries. `total` is always `planned + applied + verified + failed`. */
export interface HandoffLedgerSummary {
  readonly total: number;
  readonly planned: number;
  readonly applied: number;
  readonly verified: number;
  readonly failed: number;
  /** Optional short lines, one per ledger entry the summary kept, e.g. `L1 verified
   *  process/ledger/format.ts`. */
  readonly lines?: readonly string[];
}

/** The reference to the latest checkpoint (WP-114): which task, which step, and optionally the
 *  file the checkpoint is written to. The checkpoint's own record is not copied in here. */
export interface HandoffCheckpointRef {
  readonly taskId: string;
  readonly step: number;
  /** Optional: the repository-relative path of the checkpoint file. */
  readonly path?: string;
}

/** The last gate result: the check's name, whether it passed, and optionally the step it ran at. */
export interface HandoffGate {
  readonly name: string;
  readonly ok: boolean;
  readonly step?: number;
}

/** One handoff payload: the record `renderHandoff` writes and `parseHandoff` returns. */
export interface HandoffPayload {
  readonly schemaVersion: number;
  readonly taskId: string;
  readonly goal: string;
  readonly done: readonly string[];
  readonly next: readonly string[];
  readonly openQuestions: readonly string[];
  readonly keyFiles: readonly HandoffKeyFile[];
  readonly ledgerSummary: HandoffLedgerSummary;
  readonly checkpoint: HandoffCheckpointRef;
  readonly assumptions?: readonly string[];
  readonly lastGate?: HandoffGate;
}

/** One thing wrong with a handoff payload, as `validate` reports it.
 *
 * `path` locates the value in the document, `$` for the payload itself and JSON-ish paths below
 * it (`$.keyFiles[1].path`, `$.ledgerSummary.total`); `message` is a lowercase phrase with no
 * closing period, so `validate` output reads as `path: message`. */
export interface HandoffProblem {
  readonly path: string;
  readonly message: string;
}

/** The fields a handoff payload may carry, in the order the writer emits them. Any other field is
 *  a validation error: the schema is closed. */
export const HANDOFF_FIELDS = Object.freeze([
  "schemaVersion",
  "taskId",
  "goal",
  "done",
  "next",
  "openQuestions",
  "keyFiles",
  "ledgerSummary",
  "checkpoint",
  "assumptions",
  "lastGate",
]);

/** The fields of a `keyFiles` entry, in the order the writer emits them. */
export const KEY_FILE_FIELDS = Object.freeze(["path", "why"]);

/** The fields of `ledgerSummary`, in the order the writer emits them. */
export const LEDGER_SUMMARY_FIELDS = Object.freeze([
  "total",
  "planned",
  "applied",
  "verified",
  "failed",
  "lines",
]);

/** The fields of `checkpoint`, in the order the writer emits them. */
export const CHECKPOINT_REF_FIELDS = Object.freeze(["taskId", "step", "path"]);

/** The fields of `lastGate`, in the order the writer emits them. */
export const GATE_FIELDS = Object.freeze(["name", "ok", "step"]);

/** The ledger statuses the summary counts, in the order `process/ledger/format.ts` declares them. */
export const HANDOFF_LEDGER_STATUSES = Object.freeze([
  "planned",
  "applied",
  "verified",
  "failed",
]);

/** How much of each list the shrink keeps when it has to trim one. The first entry of a list is
 *  the most important one (the first thing done, the next step to run), so the shrink keeps the
 *  head of the list and drops the tail. */
export const HANDOFF_SHRINK_KEEP = Object.freeze({
  openQuestions: 5,
  done: 8,
  next: 5,
  string: 240,
});

/** What a truncated string ends with. */
export const HANDOFF_SHRINK_ELLIPSIS = "…";
