/** Setu compiler — the progress ledger parser, writer and status rules (WP-111).
 *
 * Plan: LONG-016 / 11-long-tasks/progress-ledger.md. The format is in `format.ts`; this module
 * reads it, writes it, moves a line through its statuses and checks the ledger against the plan's
 * three rules:
 *
 *   - **Written before the edit.** The parser and the writer keep the lines in the order they were
 *     written, and the writer is deterministic: the same ledger is the same bytes, every time.
 *   - **Verified only when the named check ran.** `markVerified` refuses a line that is not
 *     `applied`, refuses a call with no check name, and refuses a check name that is not the one
 *     the line names (`LEDGER-CHECK-REQUIRED`, `LEDGER-CHECK-MISMATCH`).
 *   - **No done with a line in the applied state.** `validate` reports every line that is still
 *     `applied` as `LEDGER-APPLIED`, and `canReportDone` is false while any issue stands.
 *
 * What the parser accepts and what it refuses:
 *
 *   - a blank line and a line whose first character is `#` are skipped (comments, the header);
 *   - a line is five or six fields separated by a bar — `id | file | span | check | status | note`,
 *     with the note optional and the fields trimmed;
 *   - a field may hold a bar, a backslash, a newline, a carriage return or a tab through the
 *     escapes `\|`, `\\`, `\n`, `\r` and `\t`;
 *   - anything else is an error with the line number, the cause and the fix (`LedgerError`). No
 *     line is ever dropped silently.
 *
 * Every error carries a stable `LEDGER-*` code of this module's own family, the 1-based line in
 * the text it is about (`null` when the error is not about one line), and the fix. The codes are
 * not from the compiler's `E`-code catalogue: a ledger is a working artefact, not Setu source, and
 * `docs/setu-plan/02-compiler/diagnostics/` has no page for it. The wording follows
 * `docs/diagnostics/style-guide.md`: what was seen, then what to write instead.
 */

import {
  LEDGER_FIELD_SEPARATOR,
  LEDGER_FORMAT_NAME,
  LEDGER_FORMAT_VERSION,
  LEDGER_HEADER_LINES,
  LEDGER_ID_PATTERN,
  LEDGER_STATUSES,
  isLedgerStatus,
  isValidSpan,
  type LedgerEntry,
  type LedgerJson,
  type LedgerJsonEntry,
  type LedgerStatus,
  type ProgressLedger,
} from "./format.js";

/** A failure to read, write or move a ledger line, carrying a stable code, the line it is about
 *  and the fix. */
export class LedgerError extends Error {
  /** The stable code: `LEDGER-BAD-LINE`, `LEDGER-BAD-STATUS`, `LEDGER-APPLIED`, ... */
  readonly code: string;
  /** The 1-based line in the ledger text the error is about, or `null` when it is about no one
   *  line (a JSON value, a status transition, a whole-ledger check). */
  readonly line: number | null;
  /** The fix: what to write instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string, line: number | null = null) {
    super(line === null ? `${code}: ${message} (fix: ${fix})` : `${code}: line ${line}: ${message} (fix: ${fix})`);
    this.name = "LedgerError";
    this.code = code;
    this.line = line;
    this.fix = fix;
  }
}

/** One thing wrong with a ledger, as `validate` reports it: the code, the cause, the fix, the line
 *  id it is about and — when the ledger was parsed — the line in the text. */
export interface LedgerIssue {
  readonly code: string;
  readonly message: string;
  readonly fix: string;
  readonly id: string | null;
  readonly line: number | null;
}

/** The result of `validate`: `ok` is true when there is no issue at all. */
export interface LedgerValidation {
  readonly ok: boolean;
  readonly issues: readonly LedgerIssue[];
}

/** The escapes the text form uses, and the character each one stands for. */
const ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\",
  "|": "|",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** The character an escape stands for, or `null` when the escape is not one the format defines. */
function unescapeChar(char: string): string | null {
  return ESCAPES[char] ?? null;
}

/** One field value as the text form writes it: the five escaped characters, nothing else. */
function escapeField(value: string): string {
  let out = "";
  for (const char of value) {
    if (char === "\\") out += "\\\\";
    else if (char === "|") out += "\\|";
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else out += char;
  }
  return out;
}

/** Whether a field value begins or ends with whitespace. The parser trims a field, so the text
 *  form cannot carry that whitespace and the writer refuses it. */
function isPadded(value: string): boolean {
  return value !== value.trim();
}

/** The label an issue or an error uses for a line: its id, or a description when the id is not
 *  usable. */
function lineLabel(entry: LedgerEntry): string {
  return LEDGER_ID_PATTERN.test(entry.id) ? `line ${entry.id}` : "a line with no usable id";
}

/** Every rule one line must keep, as issues in field order.
 *
 *  `checkPadding` adds the text-form rule that a field may not begin or end with whitespace: the
 *  JSON form carries a value verbatim, so it may, and only `validate` and the text writer ask. */
function entryIssues(entry: LedgerEntry, line: number | null, checkPadding: boolean): LedgerIssue[] {
  const issues: LedgerIssue[] = [];
  const id = entry.id === "" ? null : entry.id;
  const label = lineLabel(entry);
  const add = (code: string, message: string, fix: string): void => {
    issues.push({ code, message, fix, id, line });
  };

  if (entry.id === "") add("LEDGER-EMPTY-FIELD", "the id field is empty", "write an id for the line, e.g. L1.");
  else if (!LEDGER_ID_PATTERN.test(entry.id)) {
    add(
      "LEDGER-BAD-ID",
      `the id ${JSON.stringify(entry.id)} has a character outside letters, digits and . _ : -`,
      "write an id of letters, digits and . _ : -, starting with a letter or a digit.",
    );
  }

  if (entry.file === "") add("LEDGER-EMPTY-FIELD", "the file field is empty", "write the file the change touches.");
  else if (checkPadding && isPadded(entry.file)) {
    add("LEDGER-BAD-FIELD", `the file field of ${label} begins or ends with whitespace`, "remove the whitespace at the ends of the field.");
  }

  if (entry.span === "") add("LEDGER-EMPTY-FIELD", "the span field is empty", "write a span: 12, 12-40, or * for the whole file.");
  else if (!isValidSpan(entry.span)) {
    add(
      "LEDGER-BAD-SPAN",
      `the span ${JSON.stringify(entry.span)} of ${label} is not a line span`,
      "write a span like 12-40, one line like 12, or * for the whole file, with the end not before the start.",
    );
  }

  if (entry.expectedCheck === "") {
    add("LEDGER-EMPTY-FIELD", "the check field is empty", "write the name of the check that decides the line, e.g. npm test.");
  } else if (checkPadding && isPadded(entry.expectedCheck)) {
    add("LEDGER-BAD-FIELD", `the check field of ${label} begins or ends with whitespace`, "remove the whitespace at the ends of the field.");
  }

  if (!isLedgerStatus(entry.status)) {
    add(
      "LEDGER-BAD-STATUS",
      `the status ${JSON.stringify(entry.status)} of ${label} is not one of ${LEDGER_STATUSES.join(", ")}`,
      "write planned, applied, verified or failed.",
    );
  }

  if (checkPadding && isPadded(entry.note)) {
    add("LEDGER-BAD-FIELD", `the note field of ${label} begins or ends with whitespace`, "remove the whitespace at the ends of the field.");
  }

  return issues;
}

/** Throw the first issue of `issues` as a `LedgerError` about `line`. */
function throwFirst(issues: readonly LedgerIssue[], line: number | null): void {
  const first = issues[0];
  if (first !== undefined) throw new LedgerError(first.code, first.message, first.fix, line);
}

/** One line of the text form as its six field values, trimmed and unescaped.
 *
 *  A bar that is not escaped starts the next field. A backslash that is not one of the five
 *  escapes is an error, and so is a backslash at the end of the line. */
function splitFields(text: string, line: number | null): string[] {
  const fields: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === "\\") {
      const next = text.charAt(i + 1);
      if (next === "") {
        throw new LedgerError("LEDGER-BAD-ESCAPE", "the line ends with a backslash", "write \\\\ for a backslash.", line);
      }
      const unescaped = unescapeChar(next);
      if (unescaped === null) {
        throw new LedgerError(
          "LEDGER-BAD-ESCAPE",
          `the escape \\${next} is not one the format defines`,
          "write \\\\ for a backslash, \\| for a bar, \\n, \\r or \\t.",
          line,
        );
      }
      current += unescaped;
      i += 1;
    } else if (char === "|") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

/** Parse one ledger line (the text of the line, without its newline).
 *
 *  `line` is the 1-based line number the error reports, and may be `null` when the caller has no
 *  line number. A blank line or a comment is not a line: the caller skips those.
 */
export function parseEntry(text: string, line: number | null = null): LedgerEntry {
  const trimmed = text.trim();
  if (trimmed === "") {
    throw new LedgerError("LEDGER-BAD-LINE", "the line is empty", "write id | file | span | check | status | note.", line);
  }
  if (trimmed.startsWith("#")) {
    throw new LedgerError("LEDGER-BAD-LINE", "a comment is not a ledger line", "read the ledger with parseLedger, which skips comments.", line);
  }
  const fields = splitFields(trimmed, line);
  if (fields.length !== 5 && fields.length !== 6) {
    throw new LedgerError(
      "LEDGER-BAD-LINE",
      `the line has ${fields.length} fields, and a ledger line has 5 or 6`,
      "write id | file | span | check | status | note, with the note optional and a bar inside a field written as \\|.",
      line,
    );
  }
  const entry: LedgerEntry = {
    id: fields[0] ?? "",
    file: fields[1] ?? "",
    span: fields[2] ?? "",
    expectedCheck: fields[3] ?? "",
    status: (fields[4] ?? "") as LedgerStatus,
    note: fields[5] ?? "",
  };
  throwFirst(entryIssues(entry, line, true), line);
  return entry;
}

/** Parse a ledger: the header comments, the blank lines and the entry lines, in order.
 *
 *  The first malformed line stops the read and is reported with its line number: a ledger with a
 *  line the parser dropped would be a plan with a change missing from it. A duplicate id is
 *  reported too (`LEDGER-DUPLICATE-ID`). */
export function parseLedger(text: string): ProgressLedger {
  const entries: LedgerEntry[] = [];
  const seen = new Map<string, number>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const entry = parseEntry(trimmed, lineNumber);
    const first = seen.get(entry.id);
    if (first !== undefined) {
      throw new LedgerError(
        "LEDGER-DUPLICATE-ID",
        `the id ${entry.id} is already on line ${first}`,
        "give every line its own id.",
        lineNumber,
      );
    }
    seen.set(entry.id, lineNumber);
    entries.push(entry);
  }
  return { entries };
}

/** One entry as one line of the text form, without a newline.
 *
 *  The note is written only when it is not empty. A field value that begins or ends with
 *  whitespace is refused (`LEDGER-BAD-FIELD`), because the parser trims it and the line would not
 *  read back as the entry it was written from. */
export function formatEntry(entry: LedgerEntry): string {
  throwFirst(entryIssues(entry, null, true), null);
  const values = [entry.id, entry.file, entry.span, entry.expectedCheck, entry.status, entry.note];
  const written = values.map((value) => escapeField(value));
  if (entry.note === "") written.pop();
  return written.join(LEDGER_FIELD_SEPARATOR);
}

/** The text of a ledger: the two header comment lines, then one line per entry, in order, each
 *  ending in a newline.
 *
 *  Deterministic: the same ledger is byte-identical on every run. The entries are not sorted — the
 *  order of the lines is the order the changes are planned in. */
export function writeLedger(ledger: ProgressLedger): string {
  const lines: string[] = [...LEDGER_HEADER_LINES];
  for (const entry of ledger.entries) lines.push(formatEntry(entry));
  return `${lines.join("\n")}\n`;
}

/** A ledger as its JSON form: `format`, `version` and one entry object per line, in order, with
 *  the fields under the names `id`, `file`, `span`, `check`, `status` and `note`.
 *
 *  The JSON form carries a field value verbatim, so it is not trimmed and the text-form padding
 *  rule does not apply. The line's own rules (id, span, status, a check name) are checked. */
export function ledgerToJson(ledger: ProgressLedger): LedgerJson {
  const entries: LedgerJsonEntry[] = ledger.entries.map((entry) => {
    throwFirst(entryIssues(entry, null, false), null);
    return {
      id: entry.id,
      file: entry.file,
      span: entry.span,
      check: entry.expectedCheck,
      status: entry.status,
      note: entry.note,
    };
  });
  return { format: LEDGER_FORMAT_NAME, version: LEDGER_FORMAT_VERSION, entries };
}

/** One JSON value as an object, or `LEDGER-BAD-JSON` naming where it sits. */
function jsonObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new LedgerError("LEDGER-BAD-JSON", `${path} is not a JSON object`, `write a JSON object at ${path}.`);
  }
  return value as Record<string, unknown>;
}

/** One JSON value as a string, or `LEDGER-BAD-JSON` naming where it sits. */
function jsonString(object: Record<string, unknown>, key: string, path: string): string {
  const value = object[key];
  if (typeof value !== "string") {
    throw new LedgerError("LEDGER-BAD-JSON", `${path}.${key} is not a string`, `write a string for ${path}.${key}.`);
  }
  return value;
}

/** Read the JSON form of a ledger from an already-parsed JSON value.
 *
 *  The object must name the format (`setu-ledger`), carry the version this code writes, and hold
 *  an `entries` list of entry objects with the six keys. A missing `note` reads as the empty
 *  note. Every line is checked against the line's own rules, so a value that reads is a ledger
 *  that writes. */
export function ledgerFromJson(value: unknown): ProgressLedger {
  const root = jsonObject(value, "the ledger");
  const format = root["format"];
  if (format !== LEDGER_FORMAT_NAME) {
    throw new LedgerError(
      "LEDGER-BAD-JSON",
      `the format is ${JSON.stringify(format)} and a ledger is ${LEDGER_FORMAT_NAME}`,
      `write "format": "${LEDGER_FORMAT_NAME}".`,
    );
  }
  const version = root["version"];
  if (version !== LEDGER_FORMAT_VERSION) {
    throw new LedgerError(
      "LEDGER-BAD-JSON",
      `the version is ${JSON.stringify(version)} and this reader reads version ${LEDGER_FORMAT_VERSION}`,
      `write "version": ${LEDGER_FORMAT_VERSION}.`,
    );
  }
  const rawEntries = root["entries"];
  if (!Array.isArray(rawEntries)) {
    throw new LedgerError("LEDGER-BAD-JSON", "the entries of the ledger are not a list", "write an entries list.");
  }
  const entries: LedgerEntry[] = rawEntries.map((raw, index) => {
    const path = `entries[${index}]`;
    const object = jsonObject(raw, path);
    const note = object["note"] === undefined ? "" : jsonString(object, "note", path);
    const entry: LedgerEntry = {
      id: jsonString(object, "id", path),
      file: jsonString(object, "file", path),
      span: jsonString(object, "span", path),
      expectedCheck: jsonString(object, "check", path),
      status: jsonString(object, "status", path) as LedgerStatus,
      note,
    };
    throwFirst(entryIssues(entry, null, false), null);
    return entry;
  });
  return { entries };
}

/** The text of a ledger in its JSON form: two-space indented, a newline at the end, and the keys
 *  in the order `ledgerToJson` builds them. Deterministic for the same ledger. */
export function writeLedgerJson(ledger: ProgressLedger): string {
  return `${JSON.stringify(ledgerToJson(ledger), null, 2)}\n`;
}

/** Parse the text of a ledger in its JSON form. A text that is not JSON is `LEDGER-BAD-JSON`. */
export function parseLedgerJson(text: string): ProgressLedger {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new LedgerError("LEDGER-BAD-JSON", `the text is not JSON (${cause})`, "read the text with parseLedger when it is the line form.");
  }
  return ledgerFromJson(value);
}

/** Whether a ledger can be reported done: true when `validate` finds no issue.
 *
 *  A line in the `applied` state is an issue (`LEDGER-APPLIED`), which is the plan's rule that a
 *  task cannot report done with a line in the applied state. */
export function canReportDone(ledger: ProgressLedger): boolean {
  return validate(ledger).ok;
}

/** Check a ledger against the plan's rules and the line's own rules, and report every issue in
 *  entry order: the line's fields (`LEDGER-EMPTY-FIELD`, `LEDGER-BAD-ID`, `LEDGER-BAD-SPAN`,
 *  `LEDGER-BAD-STATUS`, `LEDGER-BAD-FIELD`), a duplicate id (`LEDGER-DUPLICATE-ID`), and a line
 *  that is still `applied` (`LEDGER-APPLIED` — the "cannot report done with a line in the applied
 *  state" rule).
 *
 *  The issues are about the ledger as a whole, so `line` is `null` on each of them; the id of the
 *  line each one is about is on the issue. */
export function validate(ledger: ProgressLedger): LedgerValidation {
  const issues: LedgerIssue[] = [];
  const seen = new Map<string, number>();
  ledger.entries.forEach((entry, index) => {
    issues.push(...entryIssues(entry, null, true));
    if (entry.id !== "") {
      const first = seen.get(entry.id);
      if (first === undefined) {
        seen.set(entry.id, index);
      } else {
        issues.push({
          code: "LEDGER-DUPLICATE-ID",
          message: `the id ${entry.id} is already the id of the line at position ${first + 1}`,
          fix: "give every line its own id.",
          id: entry.id,
          line: null,
        });
      }
    }
    if (entry.status === "applied") {
      issues.push({
        code: "LEDGER-APPLIED",
        message: `${lineLabel(entry)} is in the applied state`,
        fix: "run the check the line names and mark it verified, or mark it failed.",
        id: entry.id === "" ? null : entry.id,
        line: null,
      });
    }
  });
  return { ok: issues.length === 0, issues };
}

/** A copy of `entry` with the given status and, when one is given, the given note. */
function withStatus(entry: LedgerEntry, status: LedgerStatus, note?: string): LedgerEntry {
  return note === undefined ? { ...entry, status } : { ...entry, status, note };
}

/** Move a line to `applied`: the edit is made and the check has not run yet.
 *
 *  A line moves there from `planned` and from `failed` (a retry after the fix). A line that is
 *  already `applied` or is `verified` is refused with `LEDGER-TRANSITION`. */
export function markApplied(entry: LedgerEntry, note?: string): LedgerEntry {
  if (entry.status !== "planned" && entry.status !== "failed") {
    throw new LedgerError(
      "LEDGER-TRANSITION",
      `line ${entry.id} is ${entry.status} and cannot move to applied`,
      entry.status === "verified"
        ? "add a new line for a further change to the same file."
        : "mark the line verified or failed, since it is applied already.",
    );
  }
  return withStatus(entry, "applied", note);
}

/** Move a line to `verified`: the check the line names ran and passed.
 *
 *  The line must be `applied` (`LEDGER-TRANSITION`), `checkName` must be the name of the check
 *  that ran and must not be empty (`LEDGER-CHECK-REQUIRED`), and it must be the check the line
 *  names (`LEDGER-CHECK-MISMATCH`). `null` is the "no check name given" form of the argument. */
export function markVerified(entry: LedgerEntry, checkName: string | null, note?: string): LedgerEntry {
  if (entry.status !== "applied") {
    throw new LedgerError(
      "LEDGER-TRANSITION",
      `line ${entry.id} is ${entry.status} and cannot move to verified`,
      entry.status === "verified"
        ? "leave the line verified; a line moves to verified once."
        : "mark the line applied before it is verified.",
    );
  }
  const name = checkName === null ? "" : checkName.trim();
  if (name === "") {
    throw new LedgerError(
      "LEDGER-CHECK-REQUIRED",
      `line ${entry.id} moves to verified with no check name`,
      `pass the name of the check that ran, ${JSON.stringify(entry.expectedCheck)}.`,
    );
  }
  if (name !== entry.expectedCheck) {
    throw new LedgerError(
      "LEDGER-CHECK-MISMATCH",
      `the check that ran is ${JSON.stringify(name)} and line ${entry.id} names ${JSON.stringify(entry.expectedCheck)}`,
      "pass the check the line names, or add a line for the check that ran.",
    );
  }
  return withStatus(entry, "verified", note);
}

/** Move a line to `failed`: the check the line names ran and did not pass.
 *
 *  A line moves there from `planned` and from `applied`. A line that is `verified` is refused with
 *  `LEDGER-TRANSITION`: verified is where a line ends, and a change that fails later is a new
 *  line. */
export function markFailed(entry: LedgerEntry, note?: string): LedgerEntry {
  if (entry.status !== "planned" && entry.status !== "applied") {
    throw new LedgerError(
      "LEDGER-TRANSITION",
      `line ${entry.id} is ${entry.status} and cannot move to failed`,
      entry.status === "verified"
        ? "add a new line for the change that failed."
        : "mark the line applied before it fails.",
    );
  }
  return withStatus(entry, "failed", note);
}
