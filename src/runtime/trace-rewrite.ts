/** Setu compiler — trace rewriting: a target stack trace to Setu frames (WP-083).
 *
 * Plan: `docs/setu-plan/00-overview/debugging.md` — "**Source maps across targets.** Every
 * backend writes a source map from the generated position back to the Setu position. A runtime
 * stack trace in JavaScript, Python or Java is rewritten to the Setu frame by `setu trace`. The
 * agent reads one frame list in one format regardless of target." ADR-017
 * (`07-engineering/adr/adr-017.md`) — "Every backend emits a source map back to the Setu
 * position." … "A stack trace is rewritten to Setu frames." Work package: WP-083 (Trace
 * rewriting: target stack to Setu frame).
 *
 * What this module is
 * -------------------
 * The Source Map v3 writer (`src/sourcemap/sourcemap.ts`, WP-029) produces the map and decodes
 * it again; this module is the consumer of that map that turns a stack trace the target runtime
 * printed into a list of Setu frames. It is a pure library: text and data in, data and text out,
 * no disk, no clock, no global state — the same stack, map and source always give the same
 * trace, byte for byte.
 *
 * The model
 * ---------
 *   TargetFrame        — one frame the target runtime reported: the generated `file`, the
 *                        1-based `line` and `column` (0 when the runtime gave no position), and
 *                        the `functionName` the target called it (`null` when the frame has
 *                        none). `parseTargetStack` reads these out of a JavaScript (V8) stack
 *                        text; a caller that has the frames already can build them directly.
 *   TargetStack        — `{ message, frames }`: the error message line (or `null`) and the
 *                        frames, outermost last, in the order the runtime printed them.
 *   SetuFrame          — one rewritten frame: `mapped: true`, the Setu `source`, the 1-based
 *                        `line` and `column`, the enclosing Setu `functionName` (or `null` at
 *                        module level), and the `target` frame it came from.
 *   UnmappedFrame      — one frame the map does not resolve: `mapped: false`, the `target` frame
 *                        kept as it was, a `reason` and a `detail` sentence. An unmapped frame is
 *                        never dropped: a trace that silently loses a frame is a trace that
 *                        points at the wrong line of the wrong function.
 *   RewrittenFrame     — `SetuFrame | UnmappedFrame`, discriminated by `mapped`.
 *   TraceRewriteResult — `{ message, frames, mappedCount, unmappedCount, generatedFile, text }`:
 *                        the rewritten trace and its rendered form (`text`).
 *
 * The API
 * -------
 *   parseTargetStack(text)                        -> the message and frames of a JS stack text
 *   rewriteTrace(stack, map, setuSource?, opts?)  -> TraceRewriteResult; the whole rewrite
 *   rewriteFrame(frame, map, setuSource?, opts?)  -> one RewrittenFrame
 *   renderSetuTrace(trace)                        -> the Setu-style trace text
 *   enclosingSetuFunction(source, line)           -> the Setu function whose span holds `line`
 *   setuFunctionRanges(source)                    -> every named Setu function range, by line
 *   matchesGeneratedFile(frameFile, generatedFile) -> whether a frame is in the generated file
 *   segmentAt(mappings, line, column)             -> the map segment that covers a position
 *
 * The source map's shape is the one `decodeSourceMap` returns: `generatedLine` and `originalLine`
 * are 1-based, `generatedColumn` and `originalColumn` are 0-based, and a one-field segment (every
 * field but the position `null`) says "the generated text from here on is not mapped".
 *
 * Columns, and why they are one more on the Setu side
 * ---------------------------------------------------
 * A JavaScript stack prints `file.js:5:12`, where the column is 1-based; a source map stores the
 * generated column 0-based, so the rewrite reads `column - 1`. A `TargetFrame.column` of `0`
 * means "the runtime gave no column" and is read as column 0 of the generated line. The Setu
 * frame's column is the map's `originalColumn + 1`, which is the 1-based column a Setu diagnostic
 * carries (`SourceLocation.column`); the map counts UTF-16 code units, so the column is that
 * count plus one. A caller that would rather not think about it can compare the line, which is
 * the same number on both sides.
 *
 * How a frame is resolved
 * -----------------------
 *   1. **the file.** A frame is a candidate only when its file is the generated file the map
 *      describes (`map.file`, or the `generatedFile` option). The comparison normalises a
 *      `file://` prefix, a query string, backslashes and repeated slashes, and then accepts an
 *      exact match or one path being a `/`-bounded suffix of the other — a runtime usually
 *      prints an absolute path (`/app/build/js/app.js`) where the map names a relative one
 *      (`build/js/app.js`). A frame in any other file (`node:internal/…`, a library, a native
 *      frame) is `other-file`.
 *   2. **the position.** The frame's generated position is resolved to the segment on the same
 *      generated line with the greatest generated column at or before the frame's column — the
 *      same "greatest lower bound on the line" rule a source-map consumer applies. A line the
 *      map has no segment on, or a column before the line's first segment, is `no-segment`. A
 *      position the map covers with a one-field segment is `unmapped-segment`: the map says so
 *      on purpose. A frame in the generated file whose line is below 1 or whose column is
 *      negative is `invalid-position` — a frame with no position at all parses to line 0, and
 *      that is the reason it gets when it is in the generated file. The file is checked first,
 *      so `at Array.map (<anonymous>)` is `other-file`: its file is not the generated file, and
 *      that is the fact that stops the lookup.
 *   3. **the Setu position.** The segment's `sourceIndex` names the Setu file in `sources`; its
 *      `originalLine` and `originalColumn` are the Setu position.
 *   4. **the Setu function.** The enclosing function is the narrowest named function of the
 *      Setu source whose span covers the mapped line — `fn`, a method of an `impl` block or of
 *      an `agent`, a `task` and a `macro`, named `Type.method` or `agent.member` for the ones
 *      that live inside a declaration. It is read from the AST (`lex` → `parse` → `lower`); a
 *      source that does not parse cleanly falls back to a line scan of `fn` / `task` / `macro`
 *      heads with brace matching, so a half-written file still names its function. A line
 *      outside every function (a module-level `let`, an import, a comment between functions)
 *      has `functionName: null`, which the renderer prints as `<module>`.
 *
 * The Setu source text comes from, in this order: the `setuSources` option (by source index),
 * the `setuSource` argument for source index 0, and the map's own `sourcesContent`. When none of
 * them has the text the frame is still mapped — the file, line and column come from the map —
 * and only the function name is unknown (`null`). The map's `names` table is the *generated*
 * name of the segment and is never used for the Setu function name.
 *
 * The rendered trace
 * ------------------
 * One line per frame, two leading spaces, the shape a JavaScript stack already has:
 *
 *     TypeError: cannot read properties of undefined (reading 'x')
 *       at greet (src/app.setu:7:10)
 *       at <module> (src/app.setu:10:1)
 *       at <unmapped> (build/js/app.js:12:3) [no-segment: no source map segment covers
 *         generated position 12:3]
 *
 * The message line is printed verbatim when there is one. A mapped frame prints the Setu
 * function (or `<module>`), then the Setu file, line and column. An unmapped frame prints
 * `<unmapped>` and the *target* position it was reported at, followed by `[reason: detail]`, so
 * the reader can see that a frame was kept rather than mapped. There is no trailing newline.
 */
import type { SourceFile } from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { parse } from "../frontend/parser.js";
import {
  decodeSourceMap,
  type DecodedSourceMap,
  type Mapping,
  type SourceMapV3,
} from "../sourcemap/sourcemap.js";

// ---- the target side ---------------------------------------------------------------------------

/** One frame the target runtime reported: a position in the generated file.
 *
 * `line` is 1-based and `column` 1-based as the runtime prints them; `column: 0` means the
 * runtime gave no column, and is read as column 0 of the generated line. `functionName` is the
 * name the target called the frame (`null` when the frame has none, as in a bare
 * `at file.js:3:4`). */
export interface TargetFrame {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly functionName: string | null;
}

/** A whole stack as the target printed it: the error message (or `null`) and the frames. */
export interface TargetStack {
  readonly message: string | null;
  readonly frames: readonly TargetFrame[];
}

// ---- the Setu side -----------------------------------------------------------------------------

/** Why a frame could not be mapped to a Setu position. */
export type UnmappedReason =
  /** The frame is not in the generated file the map describes (a library, `node:internal/…`, a
   *  native frame). */
  | "other-file"
  /** The frame carried no usable position: a line below 1 or a negative column. */
  | "invalid-position"
  /** No segment of the map lies on the frame's generated line at or before its column. */
  | "no-segment"
  /** The map covers the position with a one-field segment: it marks the range unmapped. */
  | "unmapped-segment";

/** One frame rewritten to a Setu position. */
export interface SetuFrame {
  readonly mapped: true;
  /** The Setu file, as the map's `sources` names it. */
  readonly source: string;
  /** 1-based line in the Setu source. */
  readonly line: number;
  /** 1-based column in the Setu source (`originalColumn + 1`). */
  readonly column: number;
  /** The narrowest named Setu function whose span covers `line`, or `null` at module level and
   *  when the Setu source text is not available. */
  readonly functionName: string | null;
  /** The frame this one was rewritten from. */
  readonly target: TargetFrame;
}

/** One frame the map did not resolve. It is kept, with the target position it reported. */
export interface UnmappedFrame {
  readonly mapped: false;
  readonly reason: UnmappedReason;
  /** One sentence naming the position and the reason, for a reader. */
  readonly detail: string;
  readonly target: TargetFrame;
}

/** One rewritten frame: either a Setu frame or an unmapped one, told apart by `mapped`. */
export type RewrittenFrame = SetuFrame | UnmappedFrame;

/** The rewritten trace and its rendered text. */
export interface TraceRewriteResult {
  readonly message: string | null;
  readonly frames: readonly RewrittenFrame[];
  readonly mappedCount: number;
  readonly unmappedCount: number;
  /** The generated file the frames were matched against (`map.file` unless overridden). */
  readonly generatedFile: string;
  /** `renderSetuTrace(result)`. */
  readonly text: string;
}

/** The parts of a result the renderer reads. */
export interface TraceRenderable {
  readonly message: string | null;
  readonly frames: readonly RewrittenFrame[];
}

/** Options of the rewrite. */
export interface RewriteOptions {
  /** Setu source texts by the map's source index; wins over `setuSource` and over the map's
   *  `sourcesContent` for the index it covers. */
  readonly setuSources?: readonly (string | null)[];
  /** The generated file name to match frames against. Default: the map's `file`. */
  readonly generatedFile?: string | null;
}

// ---- reading a JavaScript stack text -----------------------------------------------------------

/** Strip a leading `async ` from a frame's function name (`at async foo (…)` → `foo`). */
function stripAsync(name: string): string {
  return name.startsWith("async ") ? name.slice("async ".length).trim() : name;
}

/** One `at …` line of a JavaScript stack as a frame. A line with no `line:column` — `at
 *  <anonymous>`, `at Array.map (<anonymous>)` — becomes a frame with line 0, which the rewrite
 *  reports as `invalid-position` rather than dropping. */
function parseFrameLine(line: string): TargetFrame {
  const body = line.slice(3).trim();
  const withName = /^(.+?)\s+\((.+)\)$/.exec(body);
  const rawName = withName === null ? null : stripAsync((withName[1] ?? "").trim());
  const location = withName === null ? body : (withName[2] ?? "").trim();
  const functionName = rawName === null || rawName === "" ? null : rawName;
  const at = /^(.*):(\d+):(\d+)$/.exec(location);
  if (at === null) return { file: location, line: 0, column: 0, functionName };
  return {
    file: at[1] ?? "",
    line: Number.parseInt(at[2] ?? "0", 10),
    column: Number.parseInt(at[3] ?? "0", 10),
    functionName,
  };
}

/** Read a JavaScript (V8) stack text into its message and frames.
 *
 * A line whose trimmed text starts with `at ` is a frame; the lines before the first frame are
 * the message (joined with `\n`, `null` when there are none). A frame is
 * `at name (file:line:column)`, `at file:line:column` or `at name (location)`; anything after
 * the first frame that is not a frame (a `Caused by:` line, a blank) is not a frame and is
 * ignored. The frames come back in the order the runtime printed them. */
export function parseTargetStack(text: string): TargetStack {
  const messageLines: string[] = [];
  const frames: TargetFrame[] = [];
  let seenFrame = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("at ")) {
      seenFrame = true;
      frames.push(parseFrameLine(line));
      continue;
    }
    if (!seenFrame && line !== "") messageLines.push(line);
  }
  return {
    message: messageLines.length === 0 ? null : messageLines.join("\n"),
    frames,
  };
}

// ---- the generated file ------------------------------------------------------------------------

/** Normalise a path for comparison: no `file://`, no query or fragment, `/` separators, no
 *  repeated or `/./` segments. */
function normalizePath(path: string): string {
  let text = path.trim();
  if (text.startsWith("file://")) text = text.slice("file://".length);
  const cut = Math.min(
    ...["?", "#"].map((mark) => text.indexOf(mark)).filter((index) => index >= 0),
    text.length,
  );
  text = text.slice(0, cut);
  text = text.replace(/\\/g, "/");
  text = text.replace(/\/{2,}/g, "/");
  text = text.replace(/\/\.\//g, "/");
  return text;
}

/** Whether a frame's file is the generated file a map describes.
 *
 * True for an exact match after normalising, and for one path being a `/`-bounded suffix of the
 * other: a runtime prints the absolute path (`/app/build/js/app.js`) where the map names the
 * relative one (`build/js/app.js`), or the other way round. */
export function matchesGeneratedFile(frameFile: string, generatedFile: string): boolean {
  const frame = normalizePath(frameFile);
  const generated = normalizePath(generatedFile);
  if (frame === "" || generated === "") return false;
  if (frame === generated) return true;
  return frame.endsWith(`/${generated}`) || generated.endsWith(`/${frame}`);
}

// ---- the map lookup ----------------------------------------------------------------------------

/** The segment that covers a generated position: the segment on `line` (1-based) with the
 *  greatest `generatedColumn` at or before `column` (0-based), or `null` when the line has no
 *  such segment. A one-field segment is returned like any other; the caller reads its `null`
 *  source as "unmapped". */
export function segmentAt(
  mappings: readonly Mapping[],
  line: number,
  column: number,
): Mapping | null {
  let best: Mapping | null = null;
  for (const mapping of mappings) {
    if (mapping.generatedLine !== line) continue;
    if (mapping.generatedColumn > column) continue;
    if (best === null || mapping.generatedColumn > best.generatedColumn) best = mapping;
  }
  return best;
}

// ---- the Setu function at a line ---------------------------------------------------------------

/** One named Setu function, as the lines it spans. `kind` is `function` for a top-level `fn`,
 *  `method` for an `impl` or `agent` member, `task` for a `task` and `macro` for a `macro`.
 *  `name` is `Type.method` / `agent.member` for a member and the bare name otherwise. */
export interface SetuFunctionRange {
  readonly name: string;
  readonly kind: "function" | "method" | "task" | "macro";
  readonly startLine: number;
  readonly endLine: number;
}

/** The 1-based line of a UTF-8 byte offset in `source`. AST spans are byte offsets, so this
 *  counts UTF-8 byte lengths rather than string indices. */
function lineAtByte(source: string, offset: number): number {
  let bytes = 0;
  let line = 1;
  for (const char of source) {
    if (bytes >= offset) break;
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (char === "\n") line += 1;
  }
  return line;
}

/** A range from a declaration's byte span. */
function rangeOf(
  source: string,
  span: { readonly start: number; readonly end: number },
  name: string,
  kind: SetuFunctionRange["kind"],
): SetuFunctionRange {
  const startLine = lineAtByte(source, span.start);
  const endLine = lineAtByte(source, Math.max(span.start, span.end - 1));
  return { name, kind, startLine, endLine };
}

/** Every function range of a parsed module: top-level `fn`, `impl` and `agent` members, `task`
 *  and `macro`. */
function rangesFromAst(source: string, ast: SourceFile): SetuFunctionRange[] {
  const ranges: SetuFunctionRange[] = [];
  for (const item of ast.items) {
    switch (item.kind) {
      case "fnDecl":
        ranges.push(rangeOf(source, item.span, item.name, "function"));
        break;
      case "implDecl":
        for (const method of item.methods) {
          ranges.push(rangeOf(source, method.span, `${item.name}.${method.name}`, "method"));
        }
        break;
      case "agentDecl":
        for (const member of item.items) {
          if (member.kind === "fnDecl") {
            ranges.push(
              rangeOf(source, member.span, `${item.name}.${member.name}`, "method"),
            );
          } else if (member.kind === "taskDecl") {
            ranges.push(rangeOf(source, member.span, `${item.name}.${member.name}`, "task"));
          }
        }
        break;
      case "macroDecl":
        ranges.push(rangeOf(source, item.span, item.name, "macro"));
        break;
      default:
        break;
    }
  }
  return ranges;
}

/** The text with every comment and string literal replaced by spaces, newlines kept, so a brace
 *  inside a comment or a string does not count. */
function codeOnly(source: string): string {
  const out: string[] = [];
  let index = 0;
  let mode: "code" | "line" | "block" | "string" = "code";
  let quote = "";
  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (mode === "code") {
      if (char === "/" && next === "/") {
        mode = "line";
        out.push(" ", " ");
        index += 2;
        continue;
      }
      if (char === "/" && next === "*") {
        mode = "block";
        out.push(" ", " ");
        index += 2;
        continue;
      }
      if (char === '"' || char === "'") {
        mode = "string";
        quote = char;
        out.push(" ");
        index += 1;
        continue;
      }
      out.push(char);
      index += 1;
      continue;
    }
    if (mode === "line") {
      if (char === "\n") {
        mode = "code";
        out.push("\n");
      } else {
        out.push(" ");
      }
      index += 1;
      continue;
    }
    if (mode === "block") {
      if (char === "*" && next === "/") {
        mode = "code";
        out.push(" ", " ");
        index += 2;
        continue;
      }
      out.push(char === "\n" ? "\n" : " ");
      index += 1;
      continue;
    }
    // mode === "string"
    if (char === "\\") {
      out.push(" ", " ");
      index += 2;
      continue;
    }
    if (char === quote || char === "\n") {
      mode = "code";
      out.push(char === "\n" ? "\n" : " ");
      index += 1;
      continue;
    }
    out.push(" ");
    index += 1;
  }
  return out.join("");
}

const FN_HEAD = /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/;
const TASK_HEAD = /^\s*task\s+([A-Za-z_][A-Za-z0-9_]*)/;
const MACRO_HEAD = /^\s*macro\s+([A-Za-z_][A-Za-z0-9_]*)/;

/** The function ranges read off the text: a `fn` / `task` / `macro` head line and the brace
 *  block that follows it. The fallback for a source the AST could not be read from. */
function rangesFromScan(source: string): SetuFunctionRange[] {
  const code = codeOnly(source);
  const lines = code.split("\n");
  const ranges: SetuFunctionRange[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index] ?? "";
    const fn = FN_HEAD.exec(text);
    const task = fn === null ? TASK_HEAD.exec(text) : null;
    const macro = fn === null && task === null ? MACRO_HEAD.exec(text) : null;
    const match = fn ?? task ?? macro;
    if (match === null) continue;
    const name = match[1] ?? "";
    const kind: SetuFunctionRange["kind"] =
      fn !== null ? "function" : task !== null ? "task" : "macro";
    // Brace matching from the head line: the first `{` opens the body, the matching `}` closes it.
    let depth = 0;
    let opened = false;
    let endLine = index + 1;
    for (let row = index; row < lines.length; row += 1) {
      const body = lines[row] ?? "";
      for (const char of body) {
        if (char === "{") {
          depth += 1;
          opened = true;
        } else if (char === "}") {
          depth -= 1;
        }
      }
      if (opened && depth <= 0) {
        endLine = row + 1;
        break;
      }
      endLine = row + 1;
    }
    ranges.push({ name, kind, startLine: index + 1, endLine });
    index = endLine - 1;
  }
  return ranges;
}

/** Every named Setu function of a source, as the lines it spans, in source order.
 *
 * Read from the AST (`lex` → `parse` → `lower`) when the source parses to at least one function;
 * otherwise — the front end threw, or it read no function at all out of a text that has one — the
 * line scan of `fn` / `task` / `macro` heads with brace matching is the answer. */
export function setuFunctionRanges(source: string): readonly SetuFunctionRange[] {
  let fromAst: SetuFunctionRange[] | null = null;
  try {
    const tokens = lex(source).tokens;
    const tree = parse(tokens).tree;
    const ast = lower(tree).ast;
    fromAst = rangesFromAst(source, ast);
  } catch {
    fromAst = null;
  }
  if (fromAst !== null && fromAst.length > 0) return fromAst;
  const scanned = rangesFromScan(source);
  return scanned.length > 0 ? scanned : (fromAst ?? []);
}

/** The narrowest named Setu function whose span covers `line` (1-based), or `null` when the line
 *  is outside every function (module level) or `line` is not a line.
 *
 * The narrowest wins, so a method inside an `impl` or a function inside an `agent` beats the
 * declaration that holds it; a tie on the span goes to the one that starts later. */
export function enclosingSetuFunction(
  source: string,
  line: number,
): SetuFunctionRange | null {
  return narrowestRange(setuFunctionRanges(source), line);
}

/** The narrowest range of a list that covers `line`, or `null`. The one place the "narrowest,
 *  later start on a tie" rule lives. */
function narrowestRange(
  ranges: readonly SetuFunctionRange[],
  line: number,
): SetuFunctionRange | null {
  if (!Number.isInteger(line) || line < 1) return null;
  let best: SetuFunctionRange | null = null;
  for (const range of ranges) {
    if (line < range.startLine || line > range.endLine) continue;
    if (best === null) {
      best = range;
      continue;
    }
    const span = range.endLine - range.startLine;
    const bestSpan = best.endLine - best.startLine;
    if (span < bestSpan || (span === bestSpan && range.startLine > best.startLine)) best = range;
  }
  return best;
}

// ---- the rewrite -------------------------------------------------------------------------------

/** The Setu source text for one map source index: the option, then the argument for index 0,
 *  then the map's `sourcesContent`. */
function setuSourceFor(
  decoded: DecodedSourceMap,
  index: number,
  setuSource: string | null,
  options: RewriteOptions,
): string | null {
  const given = options.setuSources === undefined ? undefined : options.setuSources[index];
  if (given !== undefined && given !== null) return given;
  if (index === 0 && setuSource !== null) return setuSource;
  const content = decoded.sourcesContent[index];
  return content === undefined ? null : content;
}

/** An unmapped frame, with its detail sentence. */
function unmappedFrame(
  target: TargetFrame,
  reason: UnmappedReason,
  detail: string,
): UnmappedFrame {
  return { mapped: false, reason, detail, target };
}

/** Rewrite one frame against a decoded map. `setuSources` caches the function ranges by source
 *  index so a trace of many frames reads the Setu source once. */
function rewriteOne(
  target: TargetFrame,
  decoded: DecodedSourceMap,
  generatedFile: string,
  setuSource: string | null,
  options: RewriteOptions,
  rangeCache: Map<number, readonly SetuFunctionRange[]>,
): RewrittenFrame {
  if (!matchesGeneratedFile(target.file, generatedFile)) {
    return unmappedFrame(
      target,
      "other-file",
      `frame is in ${target.file}, not in the generated file ${generatedFile}`,
    );
  }
  if (!Number.isInteger(target.line) || target.line < 1 || !Number.isInteger(target.column) ||
      target.column < 0) {
    return unmappedFrame(
      target,
      "invalid-position",
      `frame has no usable position (${target.file}:${target.line}:${target.column})`,
    );
  }
  // A stack column is 1-based; a source map column is 0-based. `column: 0` means "no column".
  const generatedColumn = target.column === 0 ? 0 : target.column - 1;
  const segment = segmentAt(decoded.mappings, target.line, generatedColumn);
  if (segment === null) {
    return unmappedFrame(
      target,
      "no-segment",
      `no source map segment covers generated position ${target.line}:${target.column}`,
    );
  }
  if (segment.sourceIndex === null || segment.originalLine === null ||
      segment.originalColumn === null) {
    return unmappedFrame(
      target,
      "unmapped-segment",
      `the source map marks generated position ${target.line}:${target.column} as unmapped`,
    );
  }
  const source = decoded.sources[segment.sourceIndex] ?? "";
  let ranges = rangeCache.get(segment.sourceIndex);
  if (ranges === undefined) {
    const text = setuSourceFor(decoded, segment.sourceIndex, setuSource, options);
    ranges = text === null ? [] : setuFunctionRanges(text);
    rangeCache.set(segment.sourceIndex, ranges);
  }
  const enclosing = narrowestRange(ranges, segment.originalLine);
  return {
    mapped: true,
    source,
    line: segment.originalLine,
    column: segment.originalColumn + 1,
    functionName: enclosing === null ? null : enclosing.name,
    target,
  };
}

/** Rewrite one target frame into a Setu frame, or an unmapped frame that keeps the target
 *  position. `setuSource` is the text of the Setu source at map source index 0 (the map's
 *  `sourcesContent` is used when it is `null`). */
export function rewriteFrame(
  frame: TargetFrame,
  map: SourceMapV3,
  setuSource: string | null = null,
  options: RewriteOptions = {},
): RewrittenFrame {
  const decoded = decodeSourceMap(map);
  const generatedFile = options.generatedFile ?? map.file;
  return rewriteOne(frame, decoded, generatedFile, setuSource, options, new Map());
}

/** Rewrite a whole target stack into Setu frames and render it.
 *
 * Every frame comes back in the order it was printed: a `SetuFrame` for each frame the map
 * resolves and an `UnmappedFrame` (never dropped) for each frame it does not. `mappedCount` and
 * `unmappedCount` add up to `frames.length`, and `text` is `renderSetuTrace` of the result. */
export function rewriteTrace(
  stack: TargetStack,
  map: SourceMapV3,
  setuSource: string | null = null,
  options: RewriteOptions = {},
): TraceRewriteResult {
  const decoded = decodeSourceMap(map);
  const generatedFile = options.generatedFile ?? map.file;
  const rangeCache = new Map<number, readonly SetuFunctionRange[]>();
  const frames: RewrittenFrame[] = [];
  let mappedCount = 0;
  let unmappedCount = 0;
  for (const frame of stack.frames) {
    const rewritten = rewriteOne(
      frame,
      decoded,
      generatedFile,
      setuSource,
      options,
      rangeCache,
    );
    if (rewritten.mapped) mappedCount += 1;
    else unmappedCount += 1;
    frames.push(rewritten);
  }
  const result: TraceRenderable = { message: stack.message, frames };
  return {
    message: stack.message,
    frames,
    mappedCount,
    unmappedCount,
    generatedFile,
    text: renderSetuTrace(result),
  };
}

// ---- rendering ---------------------------------------------------------------------------------

/** Render a rewritten trace as the Setu-style trace text: the message line when there is one,
 *  then one line per frame — `  at <function> (<file>:<line>:<column>)` for a Setu frame
 *  (`<module>` when the line is outside every function) and `  at <unmapped> (<target position>)
 *  [<reason>: <detail>]` for an unmapped one. No trailing newline. */
export function renderSetuTrace(trace: TraceRenderable): string {
  const lines: string[] = [];
  if (trace.message !== null) lines.push(trace.message);
  for (const frame of trace.frames) {
    if (frame.mapped) {
      const name = frame.functionName ?? "<module>";
      lines.push(`  at ${name} (${frame.source}:${frame.line}:${frame.column})`);
    } else {
      const { file, line, column } = frame.target;
      lines.push(
        `  at <unmapped> (${file}:${line}:${column}) [${frame.reason}: ${frame.detail}]`,
      );
    }
  }
  return lines.join("\n");
}
