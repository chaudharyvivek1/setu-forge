/** Setu compiler — the shared diagnostic record (WP-017).
 *
 * One record shape for every pass: a stable code, a severity, a title, a cause, a fix and the
 * source location (file, line, column and, when the pass knows it, the byte span). The record
 * matches the wording rules of PROC-017 ("title, cause, fix, example") and the per-pass records
 * the frontend already carries, but adds the location the text renderer needs (PASS-040).
 *
 * Plan: PASS-040 (diagnostic renderer), PROC-017 (diagnostic message style), WP-017.
 *
 * The record is plain data: the same input gives the same record, with no hidden state.
 */

import { AST_DIAGNOSTIC_RECORDS } from "../frontend/cst-to-ast.js";
import { DIAGNOSTIC_RECORDS as IMPORT_DIAGNOSTIC_RECORDS } from "../frontend/import-resolver.js";
import { DIAGNOSTIC_RECORDS as LEXER_DIAGNOSTIC_RECORDS } from "../frontend/lexer.js";
import { DIAGNOSTIC_RECORDS as PARSER_DIAGNOSTIC_RECORDS } from "../frontend/parser.js";
import type { Diagnostic, Severity, Span } from "../frontend/token.js";

/** The fixed fields every diagnostic record of a code table carries.
 *
 * The per-pass tables in `src/frontend/` (lexer, parser, cst-to-ast, import-resolver) are
 * structurally `DiagnosticSpec` already, so they can be used as code tables without a copy.
 */
export interface DiagnosticSpec {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** A table of diagnostic specs keyed by code (E1001, E2001, ...). */
export type DiagnosticCodeTable = Readonly<Record<string, DiagnosticSpec>>;

/** A 1-based line and column position in a source text.
 *
 * `column` counts Unicode code points from the start of the line, so a multi-byte character is
 * one column wide even though it is several UTF-8 bytes long.
 */
export interface SourcePosition {
  readonly line: number;
  readonly column: number;
}

/** Where a diagnostic applies: the file, the 1-based line and column, and the byte span when
 *  the pass has one. Spans are the frontend's UTF-8 byte offsets, half-open `[start, end)`.
 *
 * `span` is optional: a diagnostic that has no offending range (a missing clause, a whole-file
 * condition) carries the position but no span, and the text renderer prints no caret for it.
 */
export interface SourceLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly span?: Span;
}

/** The one diagnostic record type for the whole compiler. */
export interface DiagnosticRecord extends DiagnosticSpec {
  readonly location: SourceLocation;
}

/** Every diagnostic record the frontend passes define today, merged into one code table.
 *
 * This is the table the renderer and `buildDiagnostic` treat as "known codes": E10xx (lexer),
 * E20xx (parser), E29xx (cst-to-ast) and E30xx (import resolver). Codes from passes that do not
 * exist yet are unknown until their table is added here or passed to `buildDiagnostic`.
 */
export const COMPILER_DIAGNOSTIC_TABLE: DiagnosticCodeTable = Object.freeze({
  ...LEXER_DIAGNOSTIC_RECORDS,
  ...PARSER_DIAGNOSTIC_RECORDS,
  ...AST_DIAGNOSTIC_RECORDS,
  ...IMPORT_DIAGNOSTIC_RECORDS,
});

/** The title an unknown diagnostic code is reported with (PASS-040 check: "Unknown diagnostic
 *  code"). */
export const UNKNOWN_DIAGNOSTIC_TITLE = "Unknown diagnostic code";

/** Build a source location, omitting `span` when there is none (the tsconfig forbids an
 *  explicit `undefined` for an optional property). */
export function makeLocation(
  file: string,
  line: number,
  column: number,
  span?: Span,
): SourceLocation {
  return span === undefined ? { file, line, column } : { file, line, column, span };
}

/** The 1-based line and column of a UTF-8 byte offset in `source`.
 *
 * A carriage return before a line feed is not a column of its own (CRLF files count the same as
 * LF files). An offset past the end of the text clamps to the end. The column counts Unicode
 * code points, so `positionAt` of the second byte of a multi-byte character still names the
 * column that character starts in.
 */
export function positionAt(source: string, byteOffset: number): SourcePosition {
  const bytes = Buffer.from(source, "utf8");
  const limit = Math.max(0, Math.min(byteOffset, bytes.length));
  const prefix = bytes.subarray(0, limit).toString("utf8");
  let line = 1;
  let column = 1;
  for (const ch of prefix) {
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else if (ch !== "\r") {
      column += 1;
    }
  }
  return { line, column };
}

/** The location of a byte span in a source text: file, 1-based line and column of `span.start`,
 *  and the span itself. */
export function locationFromSpan(file: string, source: string, span: Span): SourceLocation {
  const { line, column } = positionAt(source, span.start);
  return makeLocation(file, line, column, span);
}

/** The spec for a code, or `undefined` when the table has no record for it. */
export function lookupDiagnostic(table: DiagnosticCodeTable, code: string): DiagnosticSpec | undefined {
  if (!Object.prototype.hasOwnProperty.call(table, code)) return undefined;
  return table[code];
}

/** True when `table` has a record for `code`. */
export function isKnownDiagnosticCode(table: DiagnosticCodeTable, code: string): boolean {
  return lookupDiagnostic(table, code) !== undefined;
}

/** The record reported when a pass names a code the table does not know (PASS-040's "Unknown
 *  diagnostic code" check). The record keeps the unknown code so the message names it, and says
 *  plainly that the code has no record. */
export function unknownDiagnosticRecord(code: string, location: SourceLocation): DiagnosticRecord {
  return {
    code,
    severity: "error",
    title: UNKNOWN_DIAGNOSTIC_TITLE,
    cause: `The diagnostic code '${code}' is not in the compiler's diagnostic table.`,
    fix: "Report this as a compiler defect: a pass raised a diagnostic with no record.",
    location,
  };
}

/** Build a record from a code table at a location.
 *
 * The spec's title, cause and fix are copied; `detail` (the concrete token, path or name the
 * pass saw) is appended to the cause with a space, the same way the parser reports its detail.
 * An unknown code is reported with `unknownDiagnosticRecord` rather than throwing, so the
 * renderer always has something to print.
 */
export function buildDiagnostic(
  table: DiagnosticCodeTable,
  code: string,
  location: SourceLocation,
  detail?: string,
): DiagnosticRecord {
  const spec = lookupDiagnostic(table, code);
  if (spec === undefined) return unknownDiagnosticRecord(code, location);
  const cause = detail === undefined ? spec.cause : `${spec.cause} ${detail}`;
  return {
    code: spec.code,
    severity: spec.severity,
    title: spec.title,
    cause,
    fix: spec.fix,
    location,
  };
}

/** Lift a per-pass `Diagnostic` (src/frontend/token.ts: code, severity, title, cause, fix, span)
 *  to the shared record by adding the file and position its span starts at.
 *
 * This is the bridge the existing passes need: they keep producing their own records, and the
 * caller turns them into the shared shape once, here, at the render boundary.
 */
export function fromDiagnostic(diagnostic: Diagnostic, file: string, source: string): DiagnosticRecord {
  const location = locationFromSpan(file, source, diagnostic.span);
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    title: diagnostic.title,
    cause: diagnostic.cause,
    fix: diagnostic.fix,
    location,
  };
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The total order the text renderer uses: file, line, column, code, then the remaining fields
 *  (severity, title, cause, fix, span start and end) so the order is stable even for ties. */
export function compareDiagnostics(a: DiagnosticRecord, b: DiagnosticRecord): number {
  const byFile = compareStrings(a.location.file, b.location.file);
  if (byFile !== 0) return byFile;
  if (a.location.line !== b.location.line) return a.location.line - b.location.line;
  if (a.location.column !== b.location.column) return a.location.column - b.location.column;
  const byCode = compareStrings(a.code, b.code);
  if (byCode !== 0) return byCode;
  const bySeverity = compareStrings(a.severity, b.severity);
  if (bySeverity !== 0) return bySeverity;
  const byTitle = compareStrings(a.title, b.title);
  if (byTitle !== 0) return byTitle;
  const byCause = compareStrings(a.cause, b.cause);
  if (byCause !== 0) return byCause;
  const byFix = compareStrings(a.fix, b.fix);
  if (byFix !== 0) return byFix;
  const aStart = a.location.span?.start ?? -1;
  const bStart = b.location.span?.start ?? -1;
  if (aStart !== bStart) return aStart - bStart;
  const aEnd = a.location.span?.end ?? -1;
  const bEnd = b.location.span?.end ?? -1;
  return aEnd - bEnd;
}
