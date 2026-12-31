/** Setu compiler — session resume: load a handoff payload and rebuild the context (WP-125).
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — "A fresh session gets a handoff payload, not
 * a transcript: the goal, the ledger, the assumption log, the checkpoint, the last gate result and
 * the next step. The payload is typed and its size is capped (about 1,500 tokens), which is what
 * makes a 200-step task affordable: the agent does not re-read the history, it reads the state."
 * Work package: WP-125 (session resume: load payload and rebuild context).
 *
 * Where the two halves live
 * -------------------------
 * WP-124 (`payload.ts`) owns the record: `renderHandoff` writes it, `parseHandoff` reads it back
 * and refuses a text that is malformed or over the cap. WP-115 (`process/checkpoint/resume.ts`,
 * `process/checkpoint/writer.ts`) owns the checkpoint list: `lastCheckpointFor` finds the last
 * checkpoint of one task. This module is the session that comes after: it reads the text a fresh
 * session was handed and turns it into the context the session works from.
 *
 * The API
 * -------
 *   resumeSession(text, options?)  -> { ok: true, context } | { ok: false, error }
 *   rebuildContext(payload, opts?) -> the context for an already-parsed payload (never throws)
 *   ResumeError                    -> the clear error a malformed payload gives
 *
 * The context
 * -----------
 * The context is the payload's state, rebuilt for the new session: the task id, the goal, what is
 * done, what is next, the open questions, the key files, the ledger summary, the checkpoint
 * reference (`null` only for a payload that does not validate and carries none), the assumption
 * lines (`[]` when the payload carries none) and the `warnings` the checks below produced. It is a fresh object with fresh arrays: the payload is not modified and
 * not aliased, so the session cannot write back into the record it was handed.
 *
 * The checks, and which of them are errors
 * ----------------------------------------
 *   1. the payload validates — a text that does not parse or does not validate is an **error**
 *      (`ok: false`, a `ResumeError` naming every problem with its path): there is no state to
 *      rebuild from a record that is not a payload;
 *   2. the payload's `taskId` matches the expected one, when the caller names one — a **warning**
 *      (`RESUME-TASK-ID-MISMATCH`), because the payload is still readable and the session can
 *      decide to continue the task it was handed;
 *   3. the checkpoint reference exists in the checkpoint list the caller passed — a **warning**
 *      (`RESUME-CHECKPOINT-MISSING`), found with `lastCheckpointFor`; and when the list's last
 *      checkpoint for that task is at another step than the reference names, a **warning**
 *      (`RESUME-CHECKPOINT-STEP-MISMATCH`), because the payload then points at a checkpoint that
 *      is not the last one the list holds;
 *   4. the payload is within the size cap — a **warning** (`RESUME-OVER-CAP`). The cap is checked
 *      on the bytes of the record a session writes, not on the bytes of the text that was read: a
 *      compact text of 3,463 bytes can be a record of 6,152 bytes. `parseHandoff` refuses a text
 *      over the cap, so this warning is about the record the next session will get.
 *
 * A payload handed straight to `rebuildContext` is checked with `validate` too: a value that does
 * not validate is reported as the warning `RESUME-INVALID-PAYLOAD` (the size check is skipped,
 * since measuring an invalid payload throws), and the rest of the context is still rebuilt.
 * `resumeSession` never reaches that path — it reads through `parseHandoff`, which throws
 * `HandoffError`, and returns it as the error.
 *
 * Determinism: the checks are pure. The same text, the same checkpoint list and the same expected
 * task id give the same context, and the warnings come in the fixed order the checks run in.
 */
import type { Checkpoint } from "../checkpoint/schema.js";
import { lastCheckpointFor } from "../checkpoint/writer.js";
import {
  HANDOFF_MAX_BYTES,
  type HandoffCheckpointRef,
  type HandoffKeyFile,
  type HandoffLedgerSummary,
  type HandoffPayload,
  type HandoffProblem,
} from "./schema.js";
import { HandoffError, fitsHandoffBudget, handoffBytes, overBudgetBy, parseHandoff, validate } from "./payload.js";

/** The stable codes a resume warning carries, in the order the checks run. */
export const RESUME_WARNING_CODES = Object.freeze([
  "RESUME-INVALID-PAYLOAD",
  "RESUME-TASK-ID-MISMATCH",
  "RESUME-CHECKPOINT-MISSING",
  "RESUME-CHECKPOINT-STEP-MISMATCH",
  "RESUME-OVER-CAP",
] as const);

/** One of `RESUME_WARNING_CODES`. */
export type ResumeWarningCode = (typeof RESUME_WARNING_CODES)[number];

/** The stable codes a `ResumeError` carries. */
export const RESUME_ERROR_CODES = Object.freeze(["RESUME-BAD-PAYLOAD"] as const);

/** One of `RESUME_ERROR_CODES`. */
export type ResumeErrorCode = (typeof RESUME_ERROR_CODES)[number];

/** One thing a resume check found: the stable code, the cause and the fix. A warning never stops
 *  the resume — the context is returned with the warning in its `warnings` list. */
export interface ResumeWarning {
  /** One of `RESUME_WARNING_CODES`. */
  readonly code: ResumeWarningCode;
  /** The cause: one lowercase line naming what was found and the values it was compared with. */
  readonly message: string;
  /** What to do about it. */
  readonly fix: string;
}

/** The context a fresh session works from: the payload's state, rebuilt, with the warnings the
 *  resume checks produced (`[]` when every check passed). */
export interface ResumeContext {
  readonly taskId: string;
  readonly goal: string;
  readonly done: readonly string[];
  readonly next: readonly string[];
  readonly openQuestions: readonly string[];
  readonly keyFiles: readonly HandoffKeyFile[];
  readonly ledgerSummary: HandoffLedgerSummary;
  /** The payload's reference to the latest checkpoint (task, step, and the file when named), or
   *  `null` when the payload carries no usable reference at all. `resumeSession` never produces
   *  `null` — it reads through `parseHandoff`, which refuses a payload without one; only a
   *  hand-built payload handed to `rebuildContext` can. */
  readonly checkpoint: HandoffCheckpointRef | null;
  /** The payload's assumption lines; `[]` when it carries none. */
  readonly assumptions: readonly string[];
  /** What the checks found, in the order they run: `[]` when everything checked out. */
  readonly warnings: readonly ResumeWarning[];
}

/** What the resume is checked against. Both are optional: with neither, the context is the
 *  payload's state with only the validation and size checks behind it. */
export interface ResumeOptions {
  /** The checkpoint list the payload's checkpoint reference is looked up in
   *  (`lastCheckpointFor`). Absent means the caller has no list to check against. */
  readonly checkpoints?: readonly Checkpoint[];
  /** The task the caller expects the payload to be for. Absent means no expectation. */
  readonly taskId?: string;
}

/** A handoff payload that cannot be resumed from: not JSON, not a payload, or over the size cap.
 *  `code` is the stable code, `problems` the validation problems `validate` reported (empty when
 *  the failure was not a validation one). */
export class ResumeError extends Error {
  readonly code: ResumeErrorCode;
  readonly problems: readonly HandoffProblem[];

  constructor(code: ResumeErrorCode, message: string, problems: readonly HandoffProblem[] = []) {
    super(message);
    this.name = "ResumeError";
    this.code = code;
    this.problems = problems;
  }
}

/** The outcome of `resumeSession`: the context, or the error that stopped the resume. */
export type ResumeResult =
  | { readonly ok: true; readonly context: ResumeContext }
  | { readonly ok: false; readonly error: ResumeError };

/** The problems as one line: `path: message`, joined with `; `. */
function describeProblems(problems: readonly HandoffProblem[]): string {
  return problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
}

/** A copy of the payload's checkpoint reference, when the payload carries one that has the two
 *  fields the lookup needs. A payload that does not validate can be missing it or have it of the
 *  wrong shape, and the checks must warn rather than throw on one. */
function checkpointRefOf(payload: HandoffPayload): HandoffCheckpointRef | null {
  const ref = (payload as { readonly checkpoint?: unknown }).checkpoint;
  if (typeof ref !== "object" || ref === null || Array.isArray(ref)) return null;
  const taskId = (ref as { readonly taskId?: unknown }).taskId;
  const step = (ref as { readonly step?: unknown }).step;
  if (typeof taskId !== "string" || typeof step !== "number") return null;
  return ref as HandoffCheckpointRef;
}

/** The copy of a key file: `why` kept only when the payload carries it. */
function copyKeyFile(file: HandoffKeyFile): HandoffKeyFile {
  return file.why === undefined ? { path: file.path } : { path: file.path, why: file.why };
}

/** The copy of a ledger summary: the counts, and `lines` only when the payload carries it. */
function copyLedgerSummary(summary: HandoffLedgerSummary): HandoffLedgerSummary {
  const counts = {
    total: summary.total,
    planned: summary.planned,
    applied: summary.applied,
    verified: summary.verified,
    failed: summary.failed,
  };
  return summary.lines === undefined ? counts : { ...counts, lines: [...summary.lines] };
}

/** The copy of a checkpoint reference: `path` kept only when the payload carries it. */
function copyCheckpointRef(ref: HandoffCheckpointRef): HandoffCheckpointRef {
  const copy = { taskId: ref.taskId, step: ref.step };
  return typeof ref.path === "string" ? { ...copy, path: ref.path } : copy;
}

/** The warnings the four resume checks produce for a payload, in the order they run. Pure: the
 *  payload and the checkpoint list are read and never modified. */
function resumeWarnings(
  payload: HandoffPayload,
  options: ResumeOptions,
  ref: HandoffCheckpointRef | null,
): ResumeWarning[] {
  const warnings: ResumeWarning[] = [];

  // 1. the payload validates
  const problems = validate(payload);
  const valid = problems.length === 0;
  if (!valid) {
    warnings.push({
      code: "RESUME-INVALID-PAYLOAD",
      message: `the payload has ${problems.length} validation problem(s): ${describeProblems(problems)}`,
      fix: "fix the payload at the paths named, or rebuild it with makeHandoff",
    });
  }

  // 2. the payload is for the task the caller expects
  const expected = options.taskId;
  if (expected !== undefined && expected !== payload.taskId) {
    warnings.push({
      code: "RESUME-TASK-ID-MISMATCH",
      message: `payload is for task ${payload.taskId}, not the expected ${expected}`,
      fix: `resume ${payload.taskId} without a taskId option, or hand over the payload for ${expected}`,
    });
  }

  // 3. the checkpoint reference exists in the checkpoint list given
  const checkpoints = options.checkpoints;
  if (checkpoints !== undefined && ref !== null) {
    const last = lastCheckpointFor(checkpoints, ref.taskId);
    if (last === null) {
      warnings.push({
        code: "RESUME-CHECKPOINT-MISSING",
        message:
          `no checkpoint for task ${ref.taskId} among the ${checkpoints.length} given ` +
          `(the payload names step ${ref.step})`,
        fix: `pass the list that holds task ${ref.taskId}'s checkpoints, or re-checkpoint the task`,
      });
    } else if (last.step !== ref.step) {
      warnings.push({
        code: "RESUME-CHECKPOINT-STEP-MISMATCH",
        message:
          `payload names checkpoint step ${ref.step} for task ${ref.taskId}, but the last checkpoint ` +
          `in the list is at step ${last.step}`,
        fix: `rebuild the payload with checkpointRef for the step ${last.step} checkpoint`,
      });
    }
  }

  // 4. the record the next session gets is within the size cap
  if (valid && !fitsHandoffBudget(payload)) {
    const bytes = handoffBytes(payload);
    const over = overBudgetBy(payload);
    warnings.push({
      code: "RESUME-OVER-CAP",
      message: `the rendered payload is ${bytes} bytes, ${over} over the ${HANDOFF_MAX_BYTES}-byte cap`,
      fix: "shrink it with shrinkHandoff before the next session reads it",
    });
  }

  return warnings;
}

/** The session context for an already-parsed handoff payload. Never throws: every check that
 *  fails is a warning in `context.warnings`, in the order the checks run (the payload validates,
 *  the task id matches, the checkpoint reference exists, the payload is within the cap). The
 *  payload and the checkpoint list are not modified, and the context holds its own copies. */
export function rebuildContext(payload: HandoffPayload, options: ResumeOptions = {}): ResumeContext {
  const ref = checkpointRefOf(payload);
  const warnings = resumeWarnings(payload, options, ref);
  return {
    taskId: payload.taskId,
    goal: payload.goal,
    done: [...payload.done],
    next: [...payload.next],
    openQuestions: [...payload.openQuestions],
    keyFiles: payload.keyFiles.map(copyKeyFile),
    ledgerSummary: copyLedgerSummary(payload.ledgerSummary),
    checkpoint: ref === null ? null : copyCheckpointRef(ref),
    assumptions: payload.assumptions === undefined ? [] : [...payload.assumptions],
    warnings,
  };
}

/** Resume a session from the text of a handoff payload: parse it, then rebuild the context.
 *
 *  A text that is not JSON, not a handoff payload, or over the size cap gives `ok: false` with a
 *  `ResumeError` whose message names every problem and whose `problems` carries them with their
 *  paths. Everything else gives `ok: true` with the context; the checks that failed are warnings
 *  in `context.warnings`. */
export function resumeSession(text: string, options: ResumeOptions = {}): ResumeResult {
  let payload: HandoffPayload;
  try {
    payload = parseHandoff(text);
  } catch (error) {
    if (!(error instanceof HandoffError)) throw error;
    return {
      ok: false,
      error: new ResumeError(
        "RESUME-BAD-PAYLOAD",
        `cannot resume: ${error.message}`,
        error.problems,
      ),
    };
  }
  return { ok: true, context: rebuildContext(payload, options) };
}
