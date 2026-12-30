/** Setu compiler — building a handoff payload from the records the task already has (WP-124).
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — the handoff carries "the goal, the ledger,
 * the assumption log, the checkpoint, the last gate result and the next step"; LONG-015 (a
 * checkpoint is the smallest state that lets a fresh session continue); LONG-016 (the progress
 * ledger is one line per intended change, with a status). Work package: WP-124 (handoff payload:
 * schema and size cap).
 *
 * The payload is the record a fresh session reads; the ledger (`process/ledger/`) and the checkpoint
 * (`process/checkpoint/`) are the records the task already keeps. These three helpers are the seam
 * between them, so the caller does not hand-write a summary that could disagree with the ledger:
 *
 *   summarizeLedger(ledger, options?)       -> the ledger summary: a count per status and the
 *                                              total, plus optional short lines
 *   checkpointRef(checkpoint, path?)        -> the reference to the latest checkpoint
 *   makeHandoff(parts)                      -> a payload with the schema version filled in
 *
 * None of them enforces the size cap: `makeHandoff` validates the shape and returns the payload,
 * and `renderHandoff`/`parseHandoff`/`shrinkHandoff` in `payload.ts` are where the cap is applied.
 * That is what lets a caller build a payload from a 200-line ledger, see how big it is and shrink
 * it, rather than having the build fail on a size the caller can fix.
 */
import type { Checkpoint } from "../checkpoint/schema.js";
import { LEDGER_STATUSES, type LedgerStatus, type ProgressLedger } from "../ledger/format.js";
import {
  HANDOFF_SCHEMA_VERSION,
  type HandoffCheckpointRef,
  type HandoffLedgerSummary,
  type HandoffPayload,
} from "./schema.js";
import { validate, HandoffError } from "./payload.js";

/** What `summarizeLedger` may be told. */
export interface SummarizeLedgerOptions {
  /** Whether to name the entries in `ledgerSummary.lines`.
   *
   * `false` or absent — no lines, counts only (the smallest summary). `true` — one line per entry
   * in ledger order. A number — the first `lines` entries, which is what a caller that knows its
   * cap wants. */
  readonly lines?: boolean | number;
}

/** One line per ledger entry, in ledger order: `<id> <status> <file>`. */
function ledgerLine(entry: ProgressLedger["entries"][number]): string {
  return `${entry.id} ${entry.status} ${entry.file}`;
}

/** The ledger summary: a count per status, the total, and optionally short lines naming the
 *  entries.
 *
 * The counts come from the ledger itself, so `total` is always the number of entries and the sum
 * of the four status counts — the invariant `validate` checks on the way back in. The ledger
 * itself is never copied into the summary: the counts are what fits in the cap, and the entries
 * are a file the task already keeps (`process/ledger/`).
 *
 * `lines` is a request, not a promise: `lines: 3` with a three-entry ledger gives three lines, and
 * `lines: 0` or `lines: false` gives none. The `lines` field is omitted from the summary when no
 * line was asked for, so the payload renders the same whether the caller asked for zero lines or
 * did not ask at all. */
export function summarizeLedger(
  ledger: ProgressLedger,
  options: SummarizeLedgerOptions = {},
): HandoffLedgerSummary {
  const counts: Record<LedgerStatus, number> = { planned: 0, applied: 0, verified: 0, failed: 0 };
  for (const entry of ledger.entries) counts[entry.status] += 1;

  const summary: HandoffLedgerSummary = {
    total: ledger.entries.length,
    planned: counts.planned,
    applied: counts.applied,
    verified: counts.verified,
    failed: counts.failed,
  };

  const wanted = options.lines ?? false;
  const take = wanted === true ? ledger.entries.length : wanted === false ? 0 : Math.max(0, Math.floor(wanted));
  if (take > 0) {
    return { ...summary, lines: ledger.entries.slice(0, take).map(ledgerLine) };
  }
  return summary;
}

/** The reference to the latest checkpoint: its task, its step, and the file it is written to when
 *  the caller names one. The checkpoint's own record is not copied into the payload — the payload
 *  says where to look, and `readCheckpoint` in `process/checkpoint/writer.ts` reads it. */
export function checkpointRef(checkpoint: Checkpoint, path?: string): HandoffCheckpointRef {
  const ref: HandoffCheckpointRef = { taskId: checkpoint.taskId, step: checkpoint.step };
  return path === undefined ? ref : { ...ref, path };
}

/** The parts of a payload a caller writes: everything but the schema version. */
export type HandoffParts = Omit<HandoffPayload, "schemaVersion">;

/** A handoff payload with the schema version filled in, validated on the way out.
 *
 * Throws `HandoffError` with every problem when the parts are not a valid payload — the same
 * problems `validate` reports. The size cap is not checked here: the payload is built, then
 * measured with `handoffBytes` and shrunk with `shrinkHandoff` if it is over. */
export function makeHandoff(parts: HandoffParts): HandoffPayload {
  const payload: HandoffPayload = { ...parts, schemaVersion: HANDOFF_SCHEMA_VERSION };
  const problems = validate(payload);
  if (problems.length > 0) {
    const detail = problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
    throw new HandoffError(`handoff payload is invalid: ${detail}`, problems);
  }
  return payload;
}

/** The ledger statuses a summary counts, re-exported so a caller building a summary by hand counts
 *  the same four `process/ledger/format.ts` defines. */
export const HANDOFF_SUMMARY_STATUSES: readonly LedgerStatus[] = LEDGER_STATUSES;
