/** Setu compiler — the SARIF 2.1.0 renderer for diagnostics (PASS-040, WP-018).
 *
 * Renders a list of `DiagnosticRecord`s as a SARIF 2.1.0 log with one run, so CI and code
 * scanning tools can read the compiler's diagnostics (plan: PASS-040 "SARIF for CI",
 * OVR-011 "the same record renders as text for a person, as JSON for a tool and as SARIF for
 * CI", ADR-020).
 *
 *     {
 *       "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
 *       "version": "2.1.0",
 *       "runs": [
 *         {
 *           "tool": { "driver": { "name": "setuc", "version": "0.0.1", "rules": [ ... ] } },
 *           "columnKind": "unicodeCodePoints",
 *           "results": [ ... ]
 *         }
 *       ]
 *     }
 *
 * The log is a pure function of the record list: records are sorted with `compareDiagnostics`,
 * `rules[]` holds one rule per distinct code in code order, and every object has a fixed key
 * order, so the same input always serialises to the same bytes.
 *
 * Regions. A `DiagnosticRecord` carries a 1-based line and column and, when the pass knew it, a
 * UTF-8 byte span. SARIF wants a `startLine`, a `startColumn` and the position *following* the
 * region as `endLine` / `endColumn`. When the source text is supplied (`sources`), the end
 * position is computed exactly from the span with `positionAt`, which also handles a span that
 * runs over several lines. Without the source the renderer cannot see the line breaks inside
 * the span: it assumes a single-line span and counts the span's bytes as columns, which is
 * exact for ASCII text and approximate for multi-byte text. `byteOffset` / `byteLength` carry
 * the exact span either way.
 *
 * Columns are counted in Unicode code points, matching the text renderer, and the run says so
 * with `columnKind: "unicodeCodePoints"`.
 */

import { SETUC_VERSION } from "../cli.js";
import type { Severity } from "../frontend/token.js";
import { SETUC_TOOL_NAME } from "./json.js";
import { compareDiagnostics, positionAt, type DiagnosticRecord } from "./record.js";
import type { SourceInput } from "./text.js";

/** The SARIF version this renderer emits. */
export const SARIF_VERSION = "2.1.0";

/** The `$schema` URI of the SARIF 2.1.0 log. */
export const SARIF_SCHEMA_URI = "https://json.schemastore.org/sarif-2.1.0.json";

/** The SARIF result levels this renderer emits. */
export type SarifLevel = "error" | "warning" | "note";

/** A SARIF message: the text to show. */
export interface SarifMessage {
  readonly text: string;
}

/** One rule of the driver: the shared description of a diagnostic code. */
export interface SarifRule {
  readonly id: string;
  readonly shortDescription: SarifMessage;
  readonly fullDescription: SarifMessage;
  readonly help: { readonly text: string; readonly markdown: string };
  readonly defaultConfiguration: { readonly level: SarifLevel };
  readonly properties: { readonly severity: Severity };
}

/** A region of an artifact. `endLine` / `endColumn` are the position following the region. */
export interface SarifRegion {
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly byteOffset?: number;
  readonly byteLength?: number;
}

/** The artifact a location names. */
export interface SarifArtifactLocation {
  readonly uri: string;
}

/** Where a result applies. */
export interface SarifPhysicalLocation {
  readonly artifactLocation: SarifArtifactLocation;
  readonly region: SarifRegion;
}

export interface SarifLocation {
  readonly physicalLocation: SarifPhysicalLocation;
}

/** One result: one diagnostic record. */
export interface SarifResult {
  readonly ruleId: string;
  readonly level: SarifLevel;
  readonly message: SarifMessage;
  readonly locations: readonly SarifLocation[];
  readonly properties: { readonly severity: Severity };
}

/** The tool driver: the compiler, its version, and the rules the results refer to. */
export interface SarifDriver {
  readonly name: string;
  readonly version: string;
  readonly rules: readonly SarifRule[];
}

export interface SarifTool {
  readonly driver: SarifDriver;
}

/** The one run of the log. */
export interface SarifRun {
  readonly tool: SarifTool;
  readonly columnKind: "unicodeCodePoints";
  readonly results: readonly SarifResult[];
}

/** A SARIF 2.1.0 log with one run. */
export interface SarifLog {
  readonly $schema: string;
  readonly version: string;
  readonly runs: readonly SarifRun[];
}

/** Options for the SARIF renderer. `toolVersion` defaults to the compiler's own version;
 *  `sources` is the source text (or a map from file to source) used to compute exact region
 *  ends; `pretty` indents the output with two spaces (compact, single-line by default). */
export interface SarifOptions {
  readonly toolVersion?: string;
  readonly sources?: SourceInput;
  readonly pretty?: boolean;
}

/** The SARIF level of a severity: `error` and `warning` keep their names, `info` becomes
 *  `note` (SARIF has no `info` level). */
export function sarifLevel(severity: Severity): SarifLevel {
  if (severity === "error") return "error";
  if (severity === "warning") return "warning";
  return "note";
}

function sourceFor(sources: SourceInput | undefined, file: string): string | undefined {
  if (sources === undefined) return undefined;
  if (typeof sources === "string") return sources;
  if (!Object.prototype.hasOwnProperty.call(sources, file)) return undefined;
  return sources[file];
}

function regionFor(record: DiagnosticRecord, sources: SourceInput | undefined): SarifRegion {
  const { file, line, column, span } = record.location;
  if (span === undefined) {
    return { startLine: line, startColumn: column, endLine: line, endColumn: column };
  }
  const source = sourceFor(sources, file);
  const end =
    source === undefined
      ? { line, column: column + Math.max(0, span.end - span.start) }
      : positionAt(source, span.end);
  return {
    startLine: line,
    startColumn: column,
    endLine: end.line,
    endColumn: end.column,
    byteOffset: span.start,
    byteLength: Math.max(0, span.end - span.start),
  };
}

function ruleFor(record: DiagnosticRecord): SarifRule {
  return {
    id: record.code,
    shortDescription: { text: record.title },
    fullDescription: { text: record.cause },
    help: { text: record.fix, markdown: `**${record.title}**\n\n${record.fix}` },
    defaultConfiguration: { level: sarifLevel(record.severity) },
    properties: { severity: record.severity },
  };
}

function resultFor(record: DiagnosticRecord, sources: SourceInput | undefined): SarifResult {
  return {
    ruleId: record.code,
    level: sarifLevel(record.severity),
    message: { text: `${record.title}: ${record.cause}` },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: record.location.file },
          region: regionFor(record, sources),
        },
      },
    ],
    properties: { severity: record.severity },
  };
}

function compareRules(a: SarifRule, b: SarifRule): number {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** Build the SARIF log for a list of records. The input array is not modified; the records are
 *  sorted by `compareDiagnostics`, and `rules[]` holds one rule per distinct code, in code
 *  order, taken from the first record of that code. */
export function buildSarifLog(
  records: readonly DiagnosticRecord[],
  options: SarifOptions = {},
): SarifLog {
  const sorted = records.slice().sort(compareDiagnostics);
  const seen = new Set<string>();
  const rules: SarifRule[] = [];
  for (const record of sorted) {
    if (seen.has(record.code)) continue;
    seen.add(record.code);
    rules.push(ruleFor(record));
  }
  rules.sort(compareRules);
  const results = sorted.map((record) => resultFor(record, options.sources));
  return {
    $schema: SARIF_SCHEMA_URI,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: SETUC_TOOL_NAME,
            version: options.toolVersion ?? SETUC_VERSION,
            rules,
          },
        },
        columnKind: "unicodeCodePoints",
        results,
      },
    ],
  };
}

/** Render an already-built log as JSON text, ending in a newline. */
export function renderSarifLogDocument(
  log: SarifLog,
  options: Pick<SarifOptions, "pretty"> = {},
): string {
  const text = options.pretty === true ? JSON.stringify(log, null, 2) : JSON.stringify(log);
  return `${text}\n`;
}

/** Render a list of diagnostics as a SARIF 2.1.0 log, ending in a newline. An empty list
 *  renders as a valid log with one run, no rules and no results. */
export function renderSarifLog(
  records: readonly DiagnosticRecord[],
  options: SarifOptions = {},
): string {
  return renderSarifLogDocument(buildSarifLog(records, options), options);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

const SARIF_LEVELS: readonly string[] = ["error", "warning", "note", "none"];

function checkRegion(value: unknown, path: string, problems: string[]): void {
  if (!isObject(value)) {
    problems.push(`${path} must be an object`);
    return;
  }
  if (!isPositiveInteger(value["startLine"])) problems.push(`${path}.startLine must be a positive integer`);
  if (!isPositiveInteger(value["startColumn"])) problems.push(`${path}.startColumn must be a positive integer`);
  if (!isPositiveInteger(value["endLine"])) problems.push(`${path}.endLine must be a positive integer`);
  if (!isPositiveInteger(value["endColumn"])) problems.push(`${path}.endColumn must be a positive integer`);
  if (
    isPositiveInteger(value["startLine"]) &&
    isPositiveInteger(value["endLine"]) &&
    isPositiveInteger(value["startColumn"]) &&
    isPositiveInteger(value["endColumn"])
  ) {
    if (value["endLine"] < value["startLine"]) {
      problems.push(`${path}.endLine must not be before ${path}.startLine`);
    } else if (value["endLine"] === value["startLine"] && value["endColumn"] < value["startColumn"]) {
      problems.push(`${path}.endColumn must not be before ${path}.startColumn on the same line`);
    }
  }
}

/** Check a parsed value against the SARIF 2.1.0 shape this renderer emits. Returns the list of
 *  problems; an empty list means the value is a valid log. This is a shape check, not a full
 *  JSON-schema validation of SARIF. */
export function validateSarifLog(value: unknown): string[] {
  const problems: string[] = [];
  if (!isObject(value)) return ["the log must be an object"];
  if (value["version"] !== SARIF_VERSION) problems.push(`version must be "${SARIF_VERSION}"`);
  if (typeof value["$schema"] !== "string" || value["$schema"] === "") {
    problems.push("$schema must be a non-empty string");
  }
  const runs = value["runs"];
  if (!Array.isArray(runs)) {
    problems.push("runs must be an array");
    return problems;
  }
  if (runs.length !== 1) problems.push("runs must hold exactly one run");
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    const runPath = `runs[${i}]`;
    if (!isObject(run)) {
      problems.push(`${runPath} must be an object`);
      continue;
    }
    const tool = run["tool"];
    if (!isObject(tool) || !isObject(tool["driver"])) {
      problems.push(`${runPath}.tool.driver must be an object`);
    } else {
      const driver = tool["driver"];
      if (typeof driver["name"] !== "string" || driver["name"] === "") {
        problems.push(`${runPath}.tool.driver.name must be a non-empty string`);
      }
      if (typeof driver["version"] !== "string" || driver["version"] === "") {
        problems.push(`${runPath}.tool.driver.version must be a non-empty string`);
      }
      const rules = driver["rules"];
      if (!Array.isArray(rules)) {
        problems.push(`${runPath}.tool.driver.rules must be an array`);
      } else {
        for (let r = 0; r < rules.length; r += 1) {
          const rule = rules[r];
          const rulePath = `${runPath}.tool.driver.rules[${r}]`;
          if (!isObject(rule)) {
            problems.push(`${rulePath} must be an object`);
            continue;
          }
          if (typeof rule["id"] !== "string" || rule["id"] === "") {
            problems.push(`${rulePath}.id must be a non-empty string`);
          }
          const short = rule["shortDescription"];
          if (!isObject(short) || typeof short["text"] !== "string") {
            problems.push(`${rulePath}.shortDescription.text must be a string`);
          }
          const help = rule["help"];
          if (!isObject(help) || typeof help["text"] !== "string") {
            problems.push(`${rulePath}.help.text must be a string`);
          }
        }
      }
    }
    const results = run["results"];
    if (!Array.isArray(results)) {
      problems.push(`${runPath}.results must be an array`);
      continue;
    }
    for (let j = 0; j < results.length; j += 1) {
      const result = results[j];
      const resultPath = `${runPath}.results[${j}]`;
      if (!isObject(result)) {
        problems.push(`${resultPath} must be an object`);
        continue;
      }
      if (typeof result["ruleId"] !== "string" || result["ruleId"] === "") {
        problems.push(`${resultPath}.ruleId must be a non-empty string`);
      }
      if (typeof result["level"] !== "string" || !SARIF_LEVELS.includes(result["level"])) {
        problems.push(`${resultPath}.level must be one of ${SARIF_LEVELS.join(", ")}`);
      }
      const message = result["message"];
      if (!isObject(message) || typeof message["text"] !== "string" || message["text"] === "") {
        problems.push(`${resultPath}.message.text must be a non-empty string`);
      }
      const locations = result["locations"];
      if (!Array.isArray(locations) || locations.length === 0) {
        problems.push(`${resultPath}.locations must be a non-empty array`);
        continue;
      }
      for (let k = 0; k < locations.length; k += 1) {
        const location = locations[k];
        const locationPath = `${resultPath}.locations[${k}]`;
        if (!isObject(location) || !isObject(location["physicalLocation"])) {
          problems.push(`${locationPath}.physicalLocation must be an object`);
          continue;
        }
        const physical = location["physicalLocation"];
        const artifact = physical["artifactLocation"];
        if (!isObject(artifact) || typeof artifact["uri"] !== "string" || artifact["uri"] === "") {
          problems.push(`${locationPath}.physicalLocation.artifactLocation.uri must be a non-empty string`);
        }
        checkRegion(physical["region"], `${locationPath}.physicalLocation.region`, problems);
      }
    }
  }
  return problems;
}

/** Parse JSON text into a SARIF log, validating the shape. Throws `Error` naming every problem
 *  when the text is not JSON or not a log this renderer would emit. */
export function parseSarifLog(text: string): SarifLog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`not a SARIF log: invalid JSON: ${reason}`);
  }
  const problems = validateSarifLog(parsed);
  if (problems.length > 0) throw new Error(`not a SARIF log: ${problems.join("; ")}`);
  return parsed as SarifLog;
}
