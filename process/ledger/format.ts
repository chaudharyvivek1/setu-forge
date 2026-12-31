/** Setu compiler — the progress ledger format (WP-111).
 *
 * Plan: LONG-016 / 11-long-tasks/progress-ledger.md — "The ledger is the plan for the task,
 * written before the first edit: one line per intended change, with the file, the span, the
 * expected check and the status." The page states three rules:
 *
 *   - the ledger is written before the edit;
 *   - a line moves to verified only when the named check ran;
 *   - the task cannot report done with a line in the applied state.
 *
 * This module is the format: the entry type, the statuses, the span grammar and the JSON shape.
 * The parser, the writer, the status transitions and `validate` are in `writer.ts`; this file
 * holds no state and does no I/O.
 *
 * ## The text form
 *
 * One line per entry, in the order the entries were written (the order is the order of intent, so
 * the writer does not sort). A line is six fields separated by a bar:
 *
 *     # setu-ledger v1
 *     # id | file | span | check | status | note
 *     L1 | process/ledger/format.ts | 1-140 | npm run build | verified | types, statuses and span rules
 *     L2 | process/ledger/writer.ts | 1-320 | npm test | applied | parser and writer
 *
 * The field names, in order, are `id`, `file`, `span`, `check` (the expected check), `status` and
 * `note`. The note is optional and is written as a sixth field only when it is not empty.
 *
 * A line that starts with `#` is a comment, and a blank line is ignored. Nothing else is skipped:
 * a line the parser does not understand is an error, never a silently dropped entry.
 *
 * A field is trimmed on read, so a field value may not begin or end with whitespace (the writer
 * reports that as `LEDGER-BAD-FIELD`). A field value may hold any character: the writer escapes
 * `\` as `\\`, `|` as `\|`, a newline as `\n`, a carriage return as `\r` and a tab as `\t`, and
 * the parser reads those five escapes back. That is what makes `parseLedger(writeLedger(l))` the
 * same ledger as `l`.
 *
 * ## The JSON form
 *
 * The same ledger as one object, with the fields spelled out under the key the plan uses:
 *
 *     {
 *       "format": "setu-ledger",
 *       "version": 1,
 *       "entries": [
 *         { "id": "L1", "file": "process/ledger/format.ts", "span": "1-140",
 *           "check": "npm run build", "status": "verified", "note": "..." }
 *       ]
 *     }
 *
 * The JSON form carries a field value verbatim, including leading and trailing whitespace, so a
 * padded field is a value the JSON form can hold and the text form cannot: the text writer and
 * `validate` report it as `LEDGER-BAD-FIELD`.
 */

/** The version of the ledger format, in both the text header and the JSON `version` key. Bumped
 *  only for a breaking change to the shape. */
export const LEDGER_FORMAT_VERSION = 1;

/** The value of the JSON `format` key: what makes a JSON object a ledger. */
export const LEDGER_FORMAT_NAME = "setu-ledger";

/** The statuses a line can be in, in the order the lifecycle passes through them.
 *
 *  `planned` is the line written before the edit; `applied` is the edit made and the check not
 *  yet run; `verified` is the named check run and green; `failed` is the check run and red. */
export const LEDGER_STATUSES = ["planned", "applied", "verified", "failed"] as const;

/** One status of a ledger line. */
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];

/** The field names of one line, in the order the text form writes them. */
export const LEDGER_FIELD_NAMES = ["id", "file", "span", "check", "status", "note"] as const;

/** One field name of a ledger line. */
export type LedgerFieldName = (typeof LEDGER_FIELD_NAMES)[number];

/** The separator the text form puts between two fields. */
export const LEDGER_FIELD_SEPARATOR = " | ";

/** The character that opens a comment line. */
export const LEDGER_COMMENT_MARK = "#";

/** The two comment lines the writer puts at the top of a ledger: the format and its columns. */
export const LEDGER_HEADER_LINES = [
  `${LEDGER_COMMENT_MARK} ${LEDGER_FORMAT_NAME} v${LEDGER_FORMAT_VERSION}`,
  `${LEDGER_COMMENT_MARK} ${LEDGER_FIELD_NAMES.join(" | ")}`,
] as const;

/** The span that means the whole file. */
export const LEDGER_SPAN_WHOLE_FILE = "*";

/** A span: `*` for the whole file, `12` for one line, `12-40` for a run of lines (1-based,
 *  inclusive, end not before start). */
export const LEDGER_SPAN_PATTERN = /^(?:\*|[1-9]\d*(?:-[1-9]\d*)?)$/;

/** An id: letters, digits and `. _ : -`, starting with a letter or a digit. */
export const LEDGER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** One line of a ledger: one intended change.
 *
 *  `span` is a line span in `file` (`LEDGER_SPAN_PATTERN`). `expectedCheck` is the name of the
 *  check that decides whether the line is verified — the plan's "expected check". `note` is a
 *  free-text remark and is the empty string when the line has none. */
export interface LedgerEntry {
  /** The stable id of the line, unique within the ledger, e.g. `L1`. */
  readonly id: string;
  /** The file the change touches, as a repository-relative path. */
  readonly file: string;
  /** The lines of `file` the change touches: `12`, `12-40`, or `*` for the whole file. */
  readonly span: string;
  /** The name of the check that decides the line, e.g. `npm test`. Never empty. */
  readonly expectedCheck: string;
  /** Where the line is in its lifecycle. */
  readonly status: LedgerStatus;
  /** A free-text remark; the empty string when there is none. */
  readonly note: string;
}

/** A progress ledger: its lines, in the order they were written. */
export interface ProgressLedger {
  readonly entries: readonly LedgerEntry[];
}

/** One entry in the JSON form: the same fields, with the expected check under the key `check`. */
export interface LedgerJsonEntry {
  readonly id: string;
  readonly file: string;
  readonly span: string;
  readonly check: string;
  readonly status: LedgerStatus;
  readonly note: string;
}

/** A ledger in the JSON form. */
export interface LedgerJson {
  readonly format: string;
  readonly version: number;
  readonly entries: readonly LedgerJsonEntry[];
}

/** The lines a span covers, or `null` when the span is the whole file or is not a line span. */
export function spanStartEnd(span: string): { readonly start: number; readonly end: number } | null {
  if (!LEDGER_SPAN_PATTERN.test(span) || span === LEDGER_SPAN_WHOLE_FILE) return null;
  const dash = span.indexOf("-");
  const start = Number(dash === -1 ? span : span.slice(0, dash));
  const end = Number(dash === -1 ? span : span.slice(dash + 1));
  return start <= end ? { start, end } : null;
}

/** Whether `span` is a well-formed span: the whole file, one line, or a run of lines whose end is
 *  not before its start. */
export function isValidSpan(span: string): boolean {
  if (!LEDGER_SPAN_PATTERN.test(span)) return false;
  return span === LEDGER_SPAN_WHOLE_FILE || spanStartEnd(span) !== null;
}

/** Whether `value` is one of the four statuses. */
export function isLedgerStatus(value: unknown): value is LedgerStatus {
  return typeof value === "string" && (LEDGER_STATUSES as readonly string[]).includes(value);
}

/** Whether `id` is a well-formed line id. */
export function isValidLedgerId(id: string): boolean {
  return LEDGER_ID_PATTERN.test(id);
}

/** Whether a line in this status still has work in front of it: `planned`, `applied` and `failed`
 *  are open, `verified` is closed. */
export function isOpenStatus(status: LedgerStatus): boolean {
  return status !== "verified";
}

/** An empty ledger: no lines yet. */
export function emptyLedger(): ProgressLedger {
  return { entries: [] };
}
