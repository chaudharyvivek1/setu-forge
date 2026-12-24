/** Setu compiler — the JSON renderer for diagnostics (PASS-040, WP-018).
 *
 * Renders a list of `DiagnosticRecord`s as the stable machine-readable document the compiler
 * emits for `setuc check --format json` (plan: OVR-008's diagnostic stream, OVR-011's
 * "as JSON for a tool", ADR-020 "text, JSON and SARIF from the same record"):
 *
 *     {
 *       "schemaVersion": 1,
 *       "tool": { "name": "setuc", "version": "0.0.1" },
 *       "diagnostics": [
 *         {
 *           "code": "E2001",
 *           "severity": "error",
 *           "title": "Unexpected token",
 *           "cause": "The parser found a token that cannot appear at this point.",
 *           "fix": "Remove the token or check the previous line for a missing operator.",
 *           "location": { "file": "src/main.setu", "line": 2, "column": 5,
 *                         "span": { "start": 16, "end": 21 } }
 *         }
 *       ],
 *       "summary": { "total": 1, "error": 1, "warning": 0, "info": 0 }
 *     }
 *
 * The document is a pure function of the record list:
 *
 * - the records are sorted with `compareDiagnostics` (file, line, column, code, ...), so the
 *   order does not depend on the order the passes happened to report in;
 * - every object is built with a fixed key order, so the serialised text is byte-identical for
 *   the same input (a golden file can pin it);
 * - every key is always present. A record with no span carries `"span": null` rather than
 *   dropping the key, so a consumer can read a fixed shape.
 *
 * The records are not modified, and the renderer holds no state.
 */

import { SETUC_VERSION } from "../cli.js";
import type { Severity } from "../frontend/token.js";
import { compareDiagnostics, type DiagnosticRecord } from "./record.js";

/** The tool name every document names in `tool.name` (and the SARIF driver's name). */
export const SETUC_TOOL_NAME = "setuc";

/** The version of this JSON document shape. Bumped only for a breaking change to the shape. */
export const DIAGNOSTIC_JSON_SCHEMA_VERSION = 1;

/** The `severity` values a diagnostic may carry, in the order the summary counts them. */
export const DIAGNOSTIC_SEVERITIES: readonly Severity[] = Object.freeze(["error", "warning", "info"]);

/** The byte span of a diagnostic: half-open `[start, end)`, UTF-8 byte offsets, the frontend's
 *  own span. A record with no span renders as `null` in the document. */
export interface DiagnosticJsonSpan {
  readonly start: number;
  readonly end: number;
}

/** Where a diagnostic applies: file, 1-based line and column, and the span or `null`. */
export interface DiagnosticJsonLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly span: DiagnosticJsonSpan | null;
}

/** One diagnostic in the JSON document. */
export interface DiagnosticJsonDiagnostic {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  readonly location: DiagnosticJsonLocation;
}

/** The counts at the end of the document. `total` is the number of diagnostics; the three
 *  severity counts add up to it. */
export interface DiagnosticJsonSummary {
  readonly total: number;
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

/** The producing tool: the name and the version it was built at. */
export interface DiagnosticJsonTool {
  readonly name: string;
  readonly version: string;
}

/** The whole document. */
export interface DiagnosticJsonDocument {
  readonly schemaVersion: number;
  readonly tool: DiagnosticJsonTool;
  readonly diagnostics: readonly DiagnosticJsonDiagnostic[];
  readonly summary: DiagnosticJsonSummary;
}

/** Options for the JSON renderer. `toolVersion` defaults to the compiler's own version, and
 *  `pretty` indents the output with two spaces (compact, single-line by default). */
export interface DiagnosticJsonOptions {
  readonly toolVersion?: string;
  readonly pretty?: boolean;
}

/** The error `parseDiagnosticJson` throws when the text is not a diagnostic document. It names
 *  every problem it found, so a caller can print them all. */
export class DiagnosticJsonError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`not a setuc diagnostic document: ${problems.join("; ")}`);
    this.name = "DiagnosticJsonError";
    this.problems = problems;
  }
}

function toJsonLocation(record: DiagnosticRecord): DiagnosticJsonLocation {
  const { file, line, column, span } = record.location;
  const jsonSpan: DiagnosticJsonSpan | null = span === undefined ? null : { start: span.start, end: span.end };
  return { file, line, column, span: jsonSpan };
}

function toJsonDiagnostic(record: DiagnosticRecord): DiagnosticJsonDiagnostic {
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    location: toJsonLocation(record),
  };
}

/** Count the diagnostics by severity. A severity outside the three known ones is counted in
 *  `total` only (a record is plain data, so an unknown severity is possible). */
function summarize(diagnostics: readonly DiagnosticJsonDiagnostic[]): DiagnosticJsonSummary {
  let error = 0;
  let warning = 0;
  let info = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === "error") error += 1;
    else if (diagnostic.severity === "warning") warning += 1;
    else if (diagnostic.severity === "info") info += 1;
  }
  return { total: diagnostics.length, error, warning, info };
}

/** Build the JSON document for a list of records. The input array is not modified; the records
 *  are sorted by `compareDiagnostics` first. */
export function buildDiagnosticJson(
  records: readonly DiagnosticRecord[],
  options: DiagnosticJsonOptions = {},
): DiagnosticJsonDocument {
  const diagnostics = records.slice().sort(compareDiagnostics).map(toJsonDiagnostic);
  return {
    schemaVersion: DIAGNOSTIC_JSON_SCHEMA_VERSION,
    tool: { name: SETUC_TOOL_NAME, version: options.toolVersion ?? SETUC_VERSION },
    diagnostics,
    summary: summarize(diagnostics),
  };
}

/** Render an already-built document as JSON text, ending in a newline. */
export function renderDiagnosticJsonDocument(
  document: DiagnosticJsonDocument,
  options: Pick<DiagnosticJsonOptions, "pretty"> = {},
): string {
  const text = options.pretty === true ? JSON.stringify(document, null, 2) : JSON.stringify(document);
  return `${text}\n`;
}

/** Render a list of diagnostics as the JSON document text, ending in a newline. An empty list
 *  renders as a valid document with an empty `diagnostics` array and an all-zero summary. */
export function renderDiagnosticJson(
  records: readonly DiagnosticRecord[],
  options: DiagnosticJsonOptions = {},
): string {
  return renderDiagnosticJsonDocument(buildDiagnosticJson(records, options), options);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isSeverity(value: unknown): value is Severity {
  return value === "error" || value === "warning" || value === "info";
}

function checkLocation(value: unknown, path: string, problems: string[]): void {
  if (!isObject(value)) {
    problems.push(`${path} must be an object`);
    return;
  }
  if (typeof value["file"] !== "string" || value["file"] === "") {
    problems.push(`${path}.file must be a non-empty string`);
  }
  if (!isPositiveInteger(value["line"])) problems.push(`${path}.line must be a positive integer`);
  if (!isPositiveInteger(value["column"])) problems.push(`${path}.column must be a positive integer`);
  const span = value["span"];
  if (span === null || span === undefined) {
    if (span === undefined) problems.push(`${path}.span must be an object or null`);
    return;
  }
  if (!isObject(span)) {
    problems.push(`${path}.span must be an object or null`);
    return;
  }
  if (!isNonNegativeInteger(span["start"])) problems.push(`${path}.span.start must be a non-negative integer`);
  if (!isNonNegativeInteger(span["end"])) problems.push(`${path}.span.end must be a non-negative integer`);
  if (
    isNonNegativeInteger(span["start"]) &&
    isNonNegativeInteger(span["end"]) &&
    span["end"] < span["start"]
  ) {
    problems.push(`${path}.span.end must not be before ${path}.span.start`);
  }
}

function checkDiagnostic(value: unknown, path: string, problems: string[]): void {
  if (!isObject(value)) {
    problems.push(`${path} must be an object`);
    return;
  }
  for (const key of ["code", "title", "cause", "fix"] as const) {
    if (typeof value[key] !== "string" || value[key] === "") {
      problems.push(`${path}.${key} must be a non-empty string`);
    }
  }
  if (!isSeverity(value["severity"])) {
    problems.push(`${path}.severity must be one of ${DIAGNOSTIC_SEVERITIES.join(", ")}`);
  }
  checkLocation(value["location"], `${path}.location`, problems);
}

/** Check a parsed value against the document shape. Returns the list of problems; an empty
 *  list means the value is a valid diagnostic document. */
export function validateDiagnosticJson(value: unknown): string[] {
  const problems: string[] = [];
  if (!isObject(value)) {
    return ["the document must be an object"];
  }
  if (value["schemaVersion"] !== DIAGNOSTIC_JSON_SCHEMA_VERSION) {
    problems.push(`schemaVersion must be ${DIAGNOSTIC_JSON_SCHEMA_VERSION}`);
  }
  const tool = value["tool"];
  if (!isObject(tool)) {
    problems.push("tool must be an object");
  } else {
    if (typeof tool["name"] !== "string" || tool["name"] === "") {
      problems.push("tool.name must be a non-empty string");
    }
    if (typeof tool["version"] !== "string" || tool["version"] === "") {
      problems.push("tool.version must be a non-empty string");
    }
  }
  const diagnostics = value["diagnostics"];
  if (!Array.isArray(diagnostics)) {
    problems.push("diagnostics must be an array");
  } else {
    for (let i = 0; i < diagnostics.length; i += 1) {
      checkDiagnostic(diagnostics[i], `diagnostics[${i}]`, problems);
    }
  }
  const summary = value["summary"];
  if (!isObject(summary)) {
    problems.push("summary must be an object");
  } else {
    for (const key of ["total", "error", "warning", "info"] as const) {
      if (!isNonNegativeInteger(summary[key])) problems.push(`summary.${key} must be a non-negative integer`);
    }
    if (
      isNonNegativeInteger(summary["total"]) &&
      isNonNegativeInteger(summary["error"]) &&
      isNonNegativeInteger(summary["warning"]) &&
      isNonNegativeInteger(summary["info"])
    ) {
      const counted = summary["error"] + summary["warning"] + summary["info"];
      if (counted > summary["total"]) {
        problems.push("summary.error + summary.warning + summary.info must not exceed summary.total");
      }
      if (Array.isArray(diagnostics) && summary["total"] !== diagnostics.length) {
        problems.push("summary.total must equal diagnostics.length");
      }
    }
  }
  return problems;
}

/** Parse JSON text into a diagnostic document, validating the shape. Throws
 *  `DiagnosticJsonError` when the text is not JSON or not a diagnostic document. */
export function parseDiagnosticJson(text: string): DiagnosticJsonDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new DiagnosticJsonError([`invalid JSON: ${reason}`]);
  }
  const problems = validateDiagnosticJson(parsed);
  if (problems.length > 0) throw new DiagnosticJsonError(problems);
  return parsed as DiagnosticJsonDocument;
}
