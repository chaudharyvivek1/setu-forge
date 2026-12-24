/** Setu compiler — the text renderer for diagnostics (PASS-040, WP-017).
 *
 * Renders a list of `DiagnosticRecord`s against the source text in the human format:
 *
 *     path/to/file.setu:2:9: error[E2001]: Unexpected token
 *      2 |     let x = @
 *        |             ^
 *       cause: The parser found a token that cannot appear at this point.
 *       fix: Remove the token or check the previous line for a missing operator.
 *
 * The source line and the caret block are printed only when the record carries a span and the
 * source text is known; a record with no span renders the header, the cause and the fix alone.
 * The caret covers exactly the record's byte span, clamped to the source line, and its indent
 * counts Unicode code points, matching the column in the header.
 *
 * The renderer is a pure function of its input: the same records and sources always give the
 * same text, sorted by file, line, column and code (see `compareDiagnostics`).
 */

import {
  compareDiagnostics,
  type DiagnosticRecord,
  type SourceLocation,
} from "./record.js";

/** The source text(s) to render against: one string for a single-file render, or a map from
 *  the record's `location.file` to that file's text. */
export type SourceInput = string | Readonly<Record<string, string>>;

interface LineSlice {
  readonly text: string;
  /** Byte offset of the first byte of the line. */
  readonly startByte: number;
  /** Byte offset just past the last content byte of the line (before CR/LF). */
  readonly endByte: number;
}

/** One line of `source` by 1-based number, with its byte range. Line breaks are 0x0a bytes in
 *  UTF-8, which never occur inside a multi-byte character. */
function lineSlice(source: string, lineNumber: number): LineSlice | undefined {
  if (!Number.isInteger(lineNumber) || lineNumber < 1) return undefined;
  const bytes = Buffer.from(source, "utf8");
  let current = 1;
  let start = 0;
  for (let i = 0; i <= bytes.length; i += 1) {
    if (i === bytes.length || bytes[i] === 0x0a) {
      if (current === lineNumber) {
        let end = i;
        if (end > start && bytes[end - 1] === 0x0d) end -= 1;
        return { text: bytes.subarray(start, end).toString("utf8"), startByte: start, endByte: end };
      }
      current += 1;
      start = i + 1;
    }
  }
  return undefined;
}

function sourceFor(sources: SourceInput, file: string): string | undefined {
  if (typeof sources === "string") return sources;
  if (!Object.prototype.hasOwnProperty.call(sources, file)) return undefined;
  return sources[file];
}

/** How many Unicode code points a UTF-8 byte range of `source` holds. */
function codePointCount(source: string, startByte: number, endByte: number): number {
  if (endByte <= startByte) return 0;
  const text = Buffer.from(source, "utf8").subarray(startByte, endByte).toString("utf8");
  let count = 0;
  for (const _ch of text) count += 1;
  return count;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** The source line and caret line of a record, or `undefined` when the record's line is not in
 *  the source. The caret starts at the span start and is one character wide at minimum, even for
 *  an empty span (a missing token sits at a point). */
function renderSnippet(location: SourceLocation, source: string): string[] | undefined {
  const span = location.span;
  if (span === undefined) return undefined;
  const slice = lineSlice(source, location.line);
  if (slice === undefined) return undefined;

  const caretStart = clamp(span.start, slice.startByte, slice.endByte);
  const caretEnd = clamp(Math.max(span.end, caretStart), caretStart, slice.endByte);
  const indent = codePointCount(source, slice.startByte, caretStart);
  const width = Math.max(1, codePointCount(source, caretStart, caretEnd));

  const gutterWidth = String(location.line).length;
  const pad = " ".repeat(gutterWidth);
  return [
    ` ${String(location.line).padStart(gutterWidth, " ")} | ${slice.text}`,
    ` ${pad} | ${" ".repeat(indent)}${"^".repeat(width)}`,
  ];
}

/** Render one diagnostic record. The result has no trailing newline. */
export function renderDiagnostic(record: DiagnosticRecord, sources: SourceInput): string {
  const { location } = record;
  const lines: string[] = [
    `${location.file}:${location.line}:${location.column}: ${record.severity}[${record.code}]: ${record.title}`,
  ];
  const source = sourceFor(sources, location.file);
  if (source !== undefined) {
    const snippet = renderSnippet(location, source);
    if (snippet !== undefined) lines.push(...snippet);
  }
  lines.push(`  cause: ${record.cause}`);
  lines.push(`  fix: ${record.fix}`);
  return lines.join("\n");
}

/** Render a list of diagnostics, sorted by file, line, column and code. The input array is not
 *  modified. An empty list renders as the empty string; a non-empty list ends in a newline. */
export function renderDiagnostics(records: readonly DiagnosticRecord[], sources: SourceInput): string {
  if (records.length === 0) return "";
  const sorted = records.slice().sort(compareDiagnostics);
  return `${sorted.map((record) => renderDiagnostic(record, sources)).join("\n")}\n`;
}
