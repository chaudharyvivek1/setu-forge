/** Setu compiler — the Source Map v3 writer (WP-029, PASS-037).
 *
 * The pass writes the mapping from generated positions back to Setu positions. This module is
 * the whole of that pass as a pure library: a builder that collects mappings, the JSON document
 * of the Source Map v3 format with VLQ base64-encoded `mappings`, a decoder (the writer's own
 * inverse, used by the tests and by any consumer that wants the segments back), and the
 * "unmapped generated range" check PASS-037 names.
 *
 * ## Where the mappings come from
 *
 * The JavaScript emitter (`src/backend/js/emit.ts`) returns text and diagnostics only: it does
 * not carry generated positions, so there is no position to read out of it today. The writer
 * therefore takes its input as data: either a `SourceMapBuilder` that a future emitter calls at
 * the point it writes a token, or a source-to-generated line table (`SourceMapInput`) that a
 * caller constructs. When the emitter starts tracking positions it calls `addMapping` and
 * nothing else here changes.
 *
 * ## Coordinates
 *
 * The Source Map v3 format counts generated lines from 1 and columns from 0, and original lines
 * from 1 and columns from 0. This module keeps those conventions in the decoded `Mapping` type
 * and only subtracts one from the original line at the moment of encoding, which is what the
 * format's VLQ fields are relative to. Every delta is relative to the previous segment, so a
 * `Mapping` list must be sorted by generated position; the builder sorts, and `encodeMappings`
 * rejects an unsorted list rather than writing a wrong map.
 *
 * ## Determinism
 *
 * No clock, no environment, no filesystem, no iteration over unordered collections: the same
 * input always gives byte-identical JSON. `SourceMapBuilder.toJSON()` emits the fields in a
 * fixed order (`version`, `file`, `sourceRoot`, `sources`, `sourcesContent`, `names`,
 * `mappings`).
 *
 * Plan: PASS-037 (source map writer), BACK-001 (source map: full), WP-029.
 */

import type { DiagnosticRecord, DiagnosticSpec } from "../diagnostics/record.js";

/** The base64 alphabet of the Source Map v3 `mappings` field, in its canonical order. */
export const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The base64 digit of one character, or `-1` when the character is not in the alphabet. */
const BASE64_VALUES: ReadonlyMap<string, number> = new Map(
  Array.from(BASE64_CHARS, (ch, i) => [ch, i] as const),
);

/** One decoded mapping segment.
 *
 * `generatedLine` is 1-based and `generatedColumn` 0-based, as the format defines them.
 * `originalLine` is 1-based and `originalColumn` 0-based. A segment with no source (the format's
 * one-field segment) has `sourceIndex`, `originalLine`, `originalColumn` and `nameIndex` all
 * `null`: it says "the generated text from here on is not mapped".
 */
export interface Mapping {
  readonly generatedLine: number;
  readonly generatedColumn: number;
  readonly sourceIndex: number | null;
  readonly originalLine: number | null;
  readonly originalColumn: number | null;
  readonly nameIndex: number | null;
}

/** The Source Map v3 JSON document this module writes. */
export interface SourceMapV3 {
  readonly version: 3;
  readonly file: string;
  readonly sourceRoot?: string;
  readonly sources: readonly string[];
  readonly sourcesContent?: readonly (string | null)[];
  readonly names: readonly string[];
  readonly mappings: string;
}

/** One source of the map: its path as the consumer sees it, and optionally its text. */
export interface SourceEntry {
  readonly path: string;
  readonly content?: string;
}

/** One row of a source-to-generated line table: a generated position and the Setu position it
 *  came from. Column defaults to 0 on both sides, so the common case (a generated line that
 *  starts at the Setu line it was lowered from) is one line of input. */
export interface LineMappingEntry {
  readonly generatedLine: number;
  readonly originalLine: number;
  readonly generatedColumn?: number;
  readonly originalColumn?: number;
  /** The index into `SourceMapInput.sources`; defaults to 0. */
  readonly sourceIndex?: number;
  /** A name to record for the segment; it is added to `names` when it is not there yet. */
  readonly name?: string;
}

/** The input of the writer: the file, its sources, and the line table of mappings. */
export interface SourceMapInput {
  readonly file: string;
  readonly sourceRoot?: string;
  readonly sources: readonly SourceEntry[];
  readonly mappings: readonly LineMappingEntry[];
  /** Names to place in `names` before any name a mapping introduces, so a caller can pin the
   *  index of a name it refers to elsewhere. */
  readonly names?: readonly string[];
  /** `false` omits `sourcesContent` from the document. Default: included. */
  readonly sourcesContent?: boolean;
}

/** The output of the pass: the JSON document, the segments it was encoded from, and the
 *  unmapped-range warnings of the check PASS-037 names. */
export interface SourceMapResult {
  readonly map: SourceMapV3;
  readonly mappings: readonly Mapping[];
  readonly warnings: readonly DiagnosticRecord[];
}

/** A generated range the map does not cover. `generatedLine` is 1-based, `startColumn` and
 *  `endColumn` are 0-based and half-open, `text` is the generated text in that range. */
export interface UnmappedRange {
  readonly generatedLine: number;
  readonly startColumn: number;
  readonly endColumn: number;
  readonly text: string;
}

/** Options of the unmapped-range check. */
export interface UnmappedRangeOptions {
  /** Trim leading and trailing whitespace off a range and drop a range that is only whitespace.
   *  Default: `true` — an indented blank region is not something a reader can point at. */
  readonly ignoreWhitespace?: boolean;
}

// ---- VLQ base64 --------------------------------------------------------------------------------

/** The largest magnitude a VLQ value may have: doubling it to make room for the sign bit must
 *  stay inside the safe-integer range. */
export const MAX_VLQ_VALUE = 2 ** 52 - 1;

/** Encode one signed integer as a VLQ base64 string (the format's variable-length quantity).
 *
 * The sign is the low bit of the quantity, so `0` encodes as `A`, `-1` as `D` and `16` as `gB`.
 * A value that is not an integer, or whose magnitude is beyond `MAX_VLQ_VALUE`, cannot be
 * encoded without losing precision and throws. */
export function encodeVlq(value: number): string {
  if (!Number.isInteger(value) || !Number.isSafeInteger(value)) {
    throw new RangeError(`encodeVlq: ${String(value)} is not a safe integer`);
  }
  if (Math.abs(value) > MAX_VLQ_VALUE) {
    throw new RangeError(
      `encodeVlq: ${String(value)} is outside the encodable range +-${String(MAX_VLQ_VALUE)}`,
    );
  }
  let vlq = Math.abs(value) * 2 + (value < 0 ? 1 : 0);
  let out = "";
  do {
    const digit = vlq % 32;
    vlq = Math.floor(vlq / 32);
    const index = vlq > 0 ? digit + 32 : digit;
    out += BASE64_CHARS.charAt(index);
  } while (vlq > 0);
  return out;
}

/** Decode one VLQ value starting at `start`, returning the value and the index just past it. */
function decodeVlqAt(text: string, start: number): { value: number; next: number } {
  let result = 0;
  let shift = 1;
  let i = start;
  for (;;) {
    if (i >= text.length) {
      throw new Error(`decodeVlq: truncated VLQ at offset ${start} of '${text}'`);
    }
    const ch = text.charAt(i);
    const digit = BASE64_VALUES.get(ch);
    if (digit === undefined) {
      throw new Error(`decodeVlq: '${ch}' at offset ${i} is not a base64 VLQ character`);
    }
    result += (digit % 32) * shift;
    shift *= 32;
    i += 1;
    if (digit < 32) break;
  }
  if (result > Number.MAX_SAFE_INTEGER) {
    throw new Error(`decodeVlq: the value at offset ${start} is outside the safe-integer range`);
  }
  const negative = result % 2 === 1;
  const magnitude = Math.floor(result / 2);
  return { value: negative ? -magnitude : magnitude, next: i };
}

/** Decode a run of VLQ values (the fields of one segment, or of any VLQ text). */
export function decodeVlq(text: string): number[] {
  const values: number[] = [];
  let i = 0;
  while (i < text.length) {
    const decoded = decodeVlqAt(text, i);
    values.push(decoded.value);
    i = decoded.next;
  }
  return values;
}

// ---- mappings ----------------------------------------------------------------------------------

function checkInteger(name: string, value: number, minimum: number): void {
  if (!Number.isInteger(value) || value < minimum) {
    throw new RangeError(`${name}: ${String(value)} is not an integer >= ${minimum}`);
  }
}

function checkMapping(mapping: Mapping, index: number): void {
  const where = `mapping ${index}`;
  checkInteger(`${where}.generatedLine`, mapping.generatedLine, 1);
  checkInteger(`${where}.generatedColumn`, mapping.generatedColumn, 0);
  if (mapping.sourceIndex === null) {
    if (
      mapping.originalLine !== null ||
      mapping.originalColumn !== null ||
      mapping.nameIndex !== null
    ) {
      throw new Error(
        `${where}: a segment with no source must have no original position and no name`,
      );
    }
    return;
  }
  checkInteger(`${where}.sourceIndex`, mapping.sourceIndex, 0);
  if (mapping.originalLine === null || mapping.originalColumn === null) {
    throw new Error(`${where}: a segment with a source needs an original line and column`);
  }
  checkInteger(`${where}.originalLine`, mapping.originalLine, 1);
  checkInteger(`${where}.originalColumn`, mapping.originalColumn, 0);
  if (mapping.nameIndex !== null) {
    checkInteger(`${where}.nameIndex`, mapping.nameIndex, 0);
  }
}

/** True when `a` comes before `b` in generated order. */
function byGeneratedPosition(a: Mapping, b: Mapping): number {
  if (a.generatedLine !== b.generatedLine) return a.generatedLine - b.generatedLine;
  return a.generatedColumn - b.generatedColumn;
}

/** Encode decoded mappings as the `mappings` string of a Source Map v3 document.
 *
 * The input must be sorted by generated position and must not repeat a generated position; both
 * are rejected, because either one would encode a map whose segments do not mean what they say.
 * Segments are relative to the previous segment in document order: the generated column resets
 * at the start of every generated line, the source, original line, original column and name
 * indices carry across lines. */
export function encodeMappings(mappings: readonly Mapping[]): string {
  let out = "";
  let previousGeneratedLine = 1;
  let previousGeneratedColumn = 0;
  let previousSource = 0;
  let previousOriginalLine = 0;
  let previousOriginalColumn = 0;
  let previousName = 0;
  let firstSegmentOnLine = true;
  let previous: Mapping | undefined;

  for (let index = 0; index < mappings.length; index += 1) {
    const mapping = mappings[index];
    if (mapping === undefined) continue;
    checkMapping(mapping, index);
    if (previous !== undefined) {
      const order = byGeneratedPosition(previous, mapping);
      if (order > 0) {
        throw new Error(
          `encodeMappings: mapping ${index} is out of generated order ` +
            `(line ${mapping.generatedLine}, column ${mapping.generatedColumn})`,
        );
      }
      if (order === 0) {
        throw new Error(
          `encodeMappings: mapping ${index} repeats generated position ` +
            `(line ${mapping.generatedLine}, column ${mapping.generatedColumn})`,
        );
      }
    }

    if (mapping.generatedLine !== previousGeneratedLine) {
      out += ";".repeat(mapping.generatedLine - previousGeneratedLine);
      previousGeneratedLine = mapping.generatedLine;
      previousGeneratedColumn = 0;
      firstSegmentOnLine = true;
    }
    if (!firstSegmentOnLine) out += ",";
    firstSegmentOnLine = false;

    out += encodeVlq(mapping.generatedColumn - previousGeneratedColumn);
    previousGeneratedColumn = mapping.generatedColumn;

    if (mapping.sourceIndex !== null) {
      const originalLine = mapping.originalLine ?? 1;
      const originalColumn = mapping.originalColumn ?? 0;
      out += encodeVlq(mapping.sourceIndex - previousSource);
      previousSource = mapping.sourceIndex;
      out += encodeVlq(originalLine - 1 - previousOriginalLine);
      previousOriginalLine = originalLine - 1;
      out += encodeVlq(originalColumn - previousOriginalColumn);
      previousOriginalColumn = originalColumn;
      if (mapping.nameIndex !== null) {
        out += encodeVlq(mapping.nameIndex - previousName);
        previousName = mapping.nameIndex;
      }
    }
    previous = mapping;
  }
  return out;
}

/** Decode the `mappings` string of a Source Map v3 document back into segments. */
export function decodeMappings(mappings: string): Mapping[] {
  const out: Mapping[] = [];
  let generatedLine = 1;
  let generatedColumn = 0;
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let nameIndex = 0;

  for (const lineText of mappings.split(";")) {
    generatedColumn = 0;
    for (const segmentText of lineText.split(",")) {
      if (segmentText.length === 0) continue;
      const fields = decodeVlq(segmentText);
      if (fields.length !== 1 && fields.length !== 4 && fields.length !== 5) {
        throw new Error(
          `decodeMappings: a segment has ${fields.length} fields; expected 1, 4 or 5`,
        );
      }
      const generatedDelta = fields[0] ?? 0;
      generatedColumn += generatedDelta;
      if (fields.length === 1) {
        out.push({
          generatedLine,
          generatedColumn,
          sourceIndex: null,
          originalLine: null,
          originalColumn: null,
          nameIndex: null,
        });
      } else {
        sourceIndex += fields[1] ?? 0;
        originalLine += fields[2] ?? 0;
        originalColumn += fields[3] ?? 0;
        if (fields.length === 5) nameIndex += fields[4] ?? 0;
        out.push({
          generatedLine,
          generatedColumn,
          sourceIndex,
          originalLine: originalLine + 1,
          originalColumn,
          nameIndex: fields.length === 5 ? nameIndex : null,
        });
      }
    }
    generatedLine += 1;
  }
  return out;
}

// ---- the builder -------------------------------------------------------------------------------

/** Options of one map: the generated file the map describes and, optionally, the root the
 *  `sources` paths are relative to. */
export interface SourceMapBuilderOptions {
  readonly file: string;
  readonly sourceRoot?: string;
  /** `false` omits `sourcesContent`. Default: included. */
  readonly sourcesContent?: boolean;
}

/** Collects mappings for one generated file and writes the Source Map v3 document.
 *
 * `addSource` and `addName` return the index the entry has, so a caller can pass it to
 * `addMapping`; a path or name added twice keeps its first index. `addMapping` takes the five
 * fields of a mapped segment and an optional name index; `addUnmapped` records the format's
 * one-field segment, which marks a generated position as deliberately unmapped. Segments are
 * sorted by generated position when the document is written, so a caller may add them in any
 * order; two segments at the same generated position are a caller bug and throw. */
export class SourceMapBuilder {
  private readonly file: string;
  private readonly sourceRoot: string | undefined;
  private readonly includeContent: boolean;
  private readonly sources: string[] = [];
  private readonly sourceIndexByPath = new Map<string, number>();
  private readonly contents: (string | null)[] = [];
  private readonly names: string[] = [];
  private readonly nameIndexByName = new Map<string, number>();
  private readonly segments: Mapping[] = [];

  constructor(options: SourceMapBuilderOptions) {
    this.file = options.file;
    this.sourceRoot = options.sourceRoot;
    this.includeContent = options.sourcesContent ?? true;
  }

  /** Add a source (its path, and optionally its text) and return its index. */
  addSource(path: string, content?: string): number {
    const existing = this.sourceIndexByPath.get(path);
    if (existing !== undefined) {
      if (content !== undefined && this.contents[existing] === null) {
        this.contents[existing] = content;
      }
      return existing;
    }
    const index = this.sources.length;
    this.sources.push(path);
    this.sourceIndexByPath.set(path, index);
    this.contents.push(content ?? null);
    return index;
  }

  /** Add a name and return its index. */
  addName(name: string): number {
    const existing = this.nameIndexByName.get(name);
    if (existing !== undefined) return existing;
    const index = this.names.length;
    this.names.push(name);
    this.nameIndexByName.set(name, index);
    return index;
  }

  /** Add a mapped segment: generated position to original position.
   *
   * `generatedLine` and `originalLine` are 1-based, the columns 0-based. */
  addMapping(
    generatedLine: number,
    generatedColumn: number,
    sourceIndex: number,
    originalLine: number,
    originalColumn: number,
    nameIndex?: number,
  ): void {
    this.segments.push({
      generatedLine,
      generatedColumn,
      sourceIndex,
      originalLine,
      originalColumn,
      nameIndex: nameIndex ?? null,
    });
  }

  /** Add an unmapped segment: from this generated position on, the text has no source. */
  addUnmapped(generatedLine: number, generatedColumn: number): void {
    this.segments.push({
      generatedLine,
      generatedColumn,
      sourceIndex: null,
      originalLine: null,
      originalColumn: null,
      nameIndex: null,
    });
  }

  /** The segments in generated order, with the references checked against the tables. */
  mappings(): readonly Mapping[] {
    const sorted = [...this.segments].sort(byGeneratedPosition);
    for (let index = 0; index < sorted.length; index += 1) {
      const mapping = sorted[index];
      if (mapping === undefined) continue;
      checkMapping(mapping, index);
      const previous = index === 0 ? undefined : sorted[index - 1];
      if (previous !== undefined && byGeneratedPosition(previous, mapping) === 0) {
        throw new Error(
          `mapping ${index}: generated position (line ${mapping.generatedLine}, ` +
            `column ${mapping.generatedColumn}) is already mapped`,
        );
      }
      if (mapping.sourceIndex !== null && mapping.sourceIndex >= this.sources.length) {
        throw new RangeError(
          `mapping ${index}: source index ${mapping.sourceIndex} is not in sources ` +
            `(${this.sources.length} entries)`,
        );
      }
      if (mapping.nameIndex !== null && mapping.nameIndex >= this.names.length) {
        throw new RangeError(
          `mapping ${index}: name index ${mapping.nameIndex} is not in names ` +
            `(${this.names.length} entries)`,
        );
      }
    }
    return sorted;
  }

  /** The `mappings` string of the document. */
  encodedMappings(): string {
    return encodeMappings(this.mappings());
  }

  /** The Source Map v3 document. */
  toJSON(): SourceMapV3 {
    const base = {
      version: 3 as const,
      file: this.file,
      ...(this.sourceRoot === undefined ? {} : { sourceRoot: this.sourceRoot }),
      sources: [...this.sources],
      ...(this.includeContent ? { sourcesContent: [...this.contents] } : {}),
      names: [...this.names],
      mappings: this.encodedMappings(),
    };
    return base;
  }

  /** The document as JSON text (two-space indent, no trailing newline). */
  toString(): string {
    return JSON.stringify(this.toJSON(), null, 2);
  }
}

// ---- the line-table writer ---------------------------------------------------------------------

/** Build a Source Map v3 document from a source-to-generated line table.
 *
 * Each entry maps the generated position (column 0 unless given) to the Setu position in
 * `sources[sourceIndex]` (column 0 unless given). The document has `sourcesContent` unless the
 * input says `sourcesContent: false`; a source with no content is `null` there. */
export function buildSourceMap(input: SourceMapInput): SourceMapV3 {
  if (input.sources.length === 0) {
    throw new Error("buildSourceMap: a source map needs at least one source");
  }
  const builder = new SourceMapBuilder({
    file: input.file,
    ...(input.sourceRoot === undefined ? {} : { sourceRoot: input.sourceRoot }),
    ...(input.sourcesContent === undefined ? {} : { sourcesContent: input.sourcesContent }),
  });
  for (const source of input.sources) {
    if (source.content === undefined) builder.addSource(source.path);
    else builder.addSource(source.path, source.content);
  }
  for (const name of input.names ?? []) builder.addName(name);
  for (const entry of input.mappings) {
    const nameIndex = entry.name === undefined ? undefined : builder.addName(entry.name);
    builder.addMapping(
      entry.generatedLine,
      entry.generatedColumn ?? 0,
      entry.sourceIndex ?? 0,
      entry.originalLine,
      entry.originalColumn ?? 0,
      nameIndex,
    );
  }
  return builder.toJSON();
}

/** Read a Source Map v3 document back into its parts, with the segments decoded. */
export interface DecodedSourceMap {
  readonly file: string;
  readonly sourceRoot?: string;
  readonly sources: readonly string[];
  readonly sourcesContent: readonly (string | null)[];
  readonly names: readonly string[];
  readonly mappings: readonly Mapping[];
}

/** Decode a Source Map v3 document: check it is one, and turn `mappings` back into segments. */
export function decodeSourceMap(map: SourceMapV3): DecodedSourceMap {
  if (map.version !== 3) {
    throw new Error(`decodeSourceMap: version ${String(map.version)} is not a Source Map v3`);
  }
  const mappings = decodeMappings(map.mappings);
  const sourceCount = map.sources.length;
  for (let index = 0; index < mappings.length; index += 1) {
    const mapping = mappings[index];
    if (mapping === undefined) continue;
    if (mapping.sourceIndex !== null && mapping.sourceIndex >= sourceCount) {
      throw new Error(
        `decodeSourceMap: segment ${index} refers to source ${mapping.sourceIndex}, ` +
          `but the document lists ${sourceCount}`,
      );
    }
    if (mapping.nameIndex !== null && mapping.nameIndex >= map.names.length) {
      throw new Error(
        `decodeSourceMap: segment ${index} refers to name ${mapping.nameIndex}, ` +
          `but the document lists ${map.names.length}`,
      );
    }
  }
  const decoded: DecodedSourceMap = {
    file: map.file,
    ...(map.sourceRoot === undefined ? {} : { sourceRoot: map.sourceRoot }),
    sources: [...map.sources],
    sourcesContent:
      map.sourcesContent === undefined
        ? map.sources.map(() => null)
        : [...map.sourcesContent],
    names: [...map.names],
    mappings,
  };
  return decoded;
}

// ---- the unmapped generated range check --------------------------------------------------------

/** The code of PASS-037's "unmapped generated range" check.
 *
 * `docs/setu-plan/02-compiler/diagnostics/E8015.md` is the plan's record for it: "Source map
 * position has no mapping", cause "A generated position has no Setu source position", fix
 * "Report as a compiler bug with the source map." The diagnostic page lists its severity as
 * `error`; PASS-037 names the check a warning, and the pass reports it as one (see
 * `UNMAPPED_RANGE_SPEC`). */
export const UNMAPPED_RANGE_CODE = "E8015";

/** The plan's compiler record for E8015, with the severity the diagnostic page gives it. */
export const E8015_SPEC: DiagnosticSpec = Object.freeze({
  code: "E8015",
  severity: "error",
  title: "Source map position has no mapping",
  cause: "A generated position has no Setu source position.",
  fix: "Report as a compiler bug with the source map.",
});

/** The record the pass reports: the plan's E8015 code, title, cause and fix, at the severity
 *  PASS-037 gives the check ("Unmapped generated range (warning)"). */
export const UNMAPPED_RANGE_SPEC: DiagnosticSpec = Object.freeze({
  ...E8015_SPEC,
  severity: "warning",
});

/** The lines of `text`, each without its terminator. A trailing CR is dropped, so a CRLF file
 *  and an LF file give the same columns. */
function splitLines(text: string): string[] {
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** Report the generated ranges that no mapping covers.
 *
 * A segment covers its generated position up to the next segment on the same line (or the end
 * of the line), which is how a consumer reads the format; the text before the first segment of
 * a line is covered by nothing. A one-field (source-less) segment is an explicit "not mapped"
 * from its column to the next segment. Blank lines produce no range, and with
 * `ignoreWhitespace` (the default) a range is trimmed and dropped when only whitespace is left.
 *
 * The result is in generated order: line, then column. */
export function findUnmappedRanges(
  generatedCode: string,
  mappings: readonly Mapping[],
  options: UnmappedRangeOptions = {},
): UnmappedRange[] {
  const ignoreWhitespace = options.ignoreWhitespace ?? true;
  const lines = splitLines(generatedCode);
  const segmentsByLine = new Map<number, Mapping[]>();
  for (const mapping of mappings) {
    const list = segmentsByLine.get(mapping.generatedLine);
    if (list === undefined) segmentsByLine.set(mapping.generatedLine, [mapping]);
    else list.push(mapping);
  }

  const ranges: UnmappedRange[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const generatedLine = lineIndex + 1;
    const lineLength = line.length;
    const segments = [...(segmentsByLine.get(generatedLine) ?? [])].sort(byGeneratedPosition);

    // The boundaries of the line: column 0 is uncovered until a segment says otherwise, and
    // every segment starts a region that lasts until the next segment (or the line's end).
    const cuts: { start: number; mapped: boolean }[] = [{ start: 0, mapped: false }];
    for (const segment of segments) {
      const column = Math.max(0, Math.min(segment.generatedColumn, lineLength));
      const mapped = segment.sourceIndex !== null;
      const last = cuts[cuts.length - 1];
      if (last !== undefined && last.start === column) last.mapped = mapped;
      else cuts.push({ start: column, mapped });
    }

    for (let cutIndex = 0; cutIndex < cuts.length; cutIndex += 1) {
      const cut = cuts[cutIndex];
      if (cut === undefined) continue;
      const end = cuts[cutIndex + 1]?.start ?? lineLength;
      if (cut.mapped || end <= cut.start) continue;
      let startColumn = cut.start;
      let endColumn = end;
      if (ignoreWhitespace) {
        while (startColumn < endColumn && /\s/.test(line.charAt(startColumn))) startColumn += 1;
        while (endColumn > startColumn && /\s/.test(line.charAt(endColumn - 1))) endColumn -= 1;
      }
      if (endColumn <= startColumn) continue;
      ranges.push({
        generatedLine,
        startColumn,
        endColumn,
        text: line.slice(startColumn, endColumn),
      });
    }
  }
  return ranges;
}

/** Turn the unmapped ranges into diagnostic records of the pass.
 *
 * Each record carries the E8015 code, title, cause and fix, the severity of `UNMAPPED_RANGE_SPEC`
 * and the generated position the range starts at (`line` is the 1-based generated line,
 * `column` the 1-based column, as every diagnostic record counts them). The record's file is the
 * generated file the map describes. */
export function unmappedRangeWarnings(
  ranges: readonly UnmappedRange[],
  generatedFile: string,
): DiagnosticRecord[] {
  return ranges.map((range) => ({
    code: UNMAPPED_RANGE_SPEC.code,
    severity: UNMAPPED_RANGE_SPEC.severity,
    title: UNMAPPED_RANGE_SPEC.title,
    cause: `${UNMAPPED_RANGE_SPEC.cause} Generated line ${range.generatedLine}, ` +
      `columns ${range.startColumn}..${range.endColumn}: '${range.text}'.`,
    fix: UNMAPPED_RANGE_SPEC.fix,
    location: { file: generatedFile, line: range.generatedLine, column: range.startColumn + 1 },
  }));
}

/** Run the pass: build the map from the line table, decode it back, and report every generated
 *  range the map does not cover. `generatedCode` is the emitted text the map describes; it is
 *  needed for the unmapped-range check. */
export function writeSourceMap(
  input: SourceMapInput,
  generatedCode: string,
  options: UnmappedRangeOptions = {},
): SourceMapResult {
  const map = buildSourceMap(input);
  const mappings = decodeMappings(map.mappings);
  const ranges = findUnmappedRanges(generatedCode, mappings, options);
  return { map, mappings, warnings: unmappedRangeWarnings(ranges, input.file) };
}
