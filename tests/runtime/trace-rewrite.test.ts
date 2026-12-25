/** WP-083 acceptance test — trace rewriting: a target stack to Setu frames.
 *
 * Plan: `docs/setu-plan/00-overview/debugging.md` — "Every backend writes a source map from the
 * generated position back to the Setu position. A runtime stack trace in JavaScript, Python or
 * Java is rewritten to the Setu frame by `setu trace`. The agent reads one frame list in one
 * format regardless of target." ADR-017 — "A stack trace is rewritten to Setu frames." Work
 * package: WP-083.
 *
 * The fixture under `tests/fixtures/runtime-trace-rewrite` is one Setu module (`app.setu`), the
 * JavaScript it is emitted to (`app.js`), the Source Map v3 the writer produces for it
 * (`app.js.map`, built by `buildSourceMap` from the line table of the emitter) and a JavaScript
 * stack the runtime printed for it (`app.stack.txt`). The stack has four frames in the generated
 * file the map resolves and three it does not: a `node:` frame, an `<anonymous>` frame and a
 * generated line the map does not cover.
 *
 * Sections of the test:
 *   1. "runtime: trace rewriting to Setu frames" — the acceptance test: a JavaScript stack maps
 *      back to the Setu line and the Setu function, and an unmapped frame is flagged;
 *   2. the map lookup: the segment that covers a position, the column rules, a one-field
 *      segment, a line with no segment, a frame before the line's first segment;
 *   3. the generated file: an exact name, `file://`, a query string, backslashes, an absolute
 *      path against a relative one, a different file;
 *   4. the Setu function at a line: the fixture's two functions, the line of the closing brace,
 *      the module-level lines, an `impl` method, an `agent` function and `task`, a `macro`, the
 *      scan fallback for a source the front end cannot read, a bad line number;
 *   5. where the Setu source text comes from: the argument, the map's `sourcesContent`, a
 *      multi-source map and the `setuSources` option, no text at all;
 *   6. `parseTargetStack`: the fixture stack, no message, a bare frame, `async`, a frame with no
 *      position, lines after the frames, CRLF, an empty text;
 *   7. the rendering and the counts: the message line, `<module>`, an unmapped frame, an empty
 *      trace, `rewriteFrame` agreeing with `rewriteTrace`, determinism, the inputs left alone;
 *   8. the fixtures: the map's shape, its sources content, the `generatedFile` override.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  SourceMapBuilder,
  buildSourceMap,
  decodeSourceMap,
  type SourceMapV3,
} from "../../src/sourcemap/sourcemap.js";
import {
  enclosingSetuFunction,
  matchesGeneratedFile,
  parseTargetStack,
  renderSetuTrace,
  rewriteFrame,
  rewriteTrace,
  segmentAt,
  setuFunctionRanges,
  type RewrittenFrame,
  type SetuFrame,
  type TargetFrame,
  type TargetStack,
  type UnmappedFrame,
} from "../../src/runtime/trace-rewrite.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "runtime-trace-rewrite");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const SETU_SOURCE = readFixture("app.setu");
const MAP: SourceMapV3 = JSON.parse(readFixture("app.js.map")) as SourceMapV3;
const STACK_TEXT = readFixture("app.stack.txt");
const STACK: TargetStack = parseTargetStack(STACK_TEXT);

/** A frame with the fields the caller leaves out filled in. */
function frame(
  file: string,
  line: number,
  column: number,
  functionName: string | null = null,
): TargetFrame {
  return { file, line, column, functionName };
}

/** Narrow a rewritten frame to the Setu frame it must be. */
function mapped(frame: RewrittenFrame): SetuFrame {
  assert.equal(frame.mapped, true, `expected a mapped frame, got ${JSON.stringify(frame)}`);
  return frame as SetuFrame;
}

/** Narrow a rewritten frame to the unmapped frame it must be. */
function unmapped(frame: RewrittenFrame): UnmappedFrame {
  assert.equal(frame.mapped, false, `expected an unmapped frame, got ${JSON.stringify(frame)}`);
  return frame as UnmappedFrame;
}

/** A map of one source with the given line table, for the lookup cases. */
function smallMap(
  table: readonly { generatedLine: number; generatedColumn: number; originalLine: number;
    originalColumn: number; source?: number }[],
  sources: readonly string[] = ["a.setu"],
): SourceMapV3 {
  const builder = new SourceMapBuilder({ file: "a.js" });
  const indexes = sources.map((path) => builder.addSource(path));
  for (const row of table) {
    builder.addMapping(
      row.generatedLine,
      row.generatedColumn,
      indexes[row.source ?? 0] ?? 0,
      row.originalLine,
      row.originalColumn,
    );
  }
  return builder.toJSON();
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("runtime: trace rewriting to Setu frames", () => {
  const result = rewriteTrace(STACK, MAP, SETU_SOURCE);

  assert.equal(result.message, "TypeError: cannot read properties of undefined (reading 'name')");
  assert.equal(result.generatedFile, "app.js");
  assert.equal(result.frames.length, 7);
  assert.equal(result.mappedCount, 4);
  assert.equal(result.unmappedCount, 3);
  assert.equal(result.mappedCount + result.unmappedCount, result.frames.length);

  // `at greet (/app/build/js/app.js:8:12)` — generated line 8 is Setu line 7, inside `greet`.
  const greet = mapped(result.frames[0] as RewrittenFrame);
  assert.equal(greet.source, "app.setu");
  assert.equal(greet.line, 7);
  assert.equal(greet.column, 1);
  assert.equal(greet.functionName, "greet");
  assert.deepEqual(greet.target, frame("/app/build/js/app.js", 8, 12, "greet"));

  // `at double (/app/build/js/app.js:5:10)` — generated line 5 is Setu line 3, inside `double`.
  const double = mapped(result.frames[1] as RewrittenFrame);
  assert.equal(double.line, 3);
  assert.equal(double.functionName, "double");
  assert.equal(double.target.functionName, "double");

  // `at greet (/app/build/js/app.js:14:8)` — generated line 14 is Setu line 12, module level.
  const initialiser = mapped(result.frames[2] as RewrittenFrame);
  assert.equal(initialiser.line, 12);
  assert.equal(initialiser.functionName, null);

  // `at Object.<anonymous> (/app/build/js/app.js:13:16)` — Setu line 11, module level.
  const anonymous = mapped(result.frames[3] as RewrittenFrame);
  assert.equal(anonymous.line, 11);
  assert.equal(anonymous.functionName, null);
  assert.equal(anonymous.target.functionName, "Object.<anonymous>");

  // An unmapped frame is kept, flagged, with the reason and the target position it reported.
  const other = unmapped(result.frames[4] as RewrittenFrame);
  assert.equal(other.reason, "other-file");
  assert.equal(other.target.file, "node:internal/modules/cjs/loader");
  assert.equal(other.target.line, 1159);
  assert.match(other.detail, /not in the generated file app\.js/);

  // `at Array.map (<anonymous>)` — a frame that is not in the generated file and has no
  // position either; the file is the first thing the rewrite checks.
  const anonymousArray = unmapped(result.frames[5] as RewrittenFrame);
  assert.equal(anonymousArray.reason, "other-file");
  assert.equal(anonymousArray.target.file, "<anonymous>");
  assert.equal(anonymousArray.target.line, 0);
  assert.equal(anonymousArray.target.functionName, "Array.map");

  const gap = unmapped(result.frames[6] as RewrittenFrame);
  assert.equal(gap.reason, "no-segment");
  assert.equal(gap.target.line, 12);
  assert.equal(gap.target.column, 3);
  assert.match(gap.detail, /generated position 12:3/);

  assert.equal(
    result.text,
    [
      "TypeError: cannot read properties of undefined (reading 'name')",
      "  at greet (app.setu:7:1)",
      "  at double (app.setu:3:1)",
      "  at <module> (app.setu:12:1)",
      "  at <module> (app.setu:11:1)",
      "  at <unmapped> (node:internal/modules/cjs/loader:1159:14) " +
        "[other-file: frame is in node:internal/modules/cjs/loader, not in the generated file app.js]",
      "  at <unmapped> (<anonymous>:0:0) " +
        "[other-file: frame is in <anonymous>, not in the generated file app.js]",
      "  at <unmapped> (/app/build/js/app.js:12:3) " +
        "[no-segment: no source map segment covers generated position 12:3]",
    ].join("\n"),
  );
  assert.equal(result.text, renderSetuTrace(result));
  assert.ok(!result.text.endsWith("\n"), "the rendered trace has no trailing newline");
});

// ---- 2. the map lookup -------------------------------------------------------------------------

test("trace rewrite: the segment that covers a generated position", () => {
  const mappings = decodeSourceMap(
    smallMap([
      { generatedLine: 2, generatedColumn: 0, originalLine: 10, originalColumn: 0 },
      { generatedLine: 2, generatedColumn: 8, originalLine: 11, originalColumn: 4 },
      { generatedLine: 2, generatedColumn: 20, originalLine: 12, originalColumn: 2 },
      { generatedLine: 5, generatedColumn: 4, originalLine: 20, originalColumn: 0 },
    ]),
  ).mappings;

  // The greatest column at or before the position, on that line.
  assert.equal(segmentAt(mappings, 2, 0)?.originalLine, 10);
  assert.equal(segmentAt(mappings, 2, 7)?.originalLine, 10);
  assert.equal(segmentAt(mappings, 2, 8)?.originalLine, 11);
  assert.equal(segmentAt(mappings, 2, 19)?.originalLine, 11);
  assert.equal(segmentAt(mappings, 2, 20)?.originalLine, 12);
  assert.equal(segmentAt(mappings, 2, 500)?.originalLine, 12);

  // A line the map has no segment on, and a column before the line's first segment.
  assert.equal(segmentAt(mappings, 3, 0), null);
  assert.equal(segmentAt(mappings, 1, 0), null);
  assert.equal(segmentAt(mappings, 5, 3), null);
  assert.equal(segmentAt(mappings, 5, 4)?.originalLine, 20);
  assert.equal(segmentAt(mappings, 0, 0), null);
});

test("trace rewrite: the stack column is 1-based and the map column 0-based", () => {
  const map = smallMap([
    { generatedLine: 2, generatedColumn: 0, originalLine: 10, originalColumn: 0 },
    { generatedLine: 2, generatedColumn: 8, originalLine: 11, originalColumn: 4 },
  ]);

  // Column 9 in the stack is column 8 in the map: the second segment, Setu column 5.
  const second = mapped(rewriteFrame(frame("a.js", 2, 9), map));
  assert.equal(second.line, 11);
  assert.equal(second.column, 5);

  // Column 8 in the stack is column 7 in the map: still the first segment, Setu column 1.
  const first = mapped(rewriteFrame(frame("a.js", 2, 8), map));
  assert.equal(first.line, 10);
  assert.equal(first.column, 1);

  // Column 0 means "the runtime gave no column": column 0 of the generated line.
  const none = mapped(rewriteFrame(frame("a.js", 2, 0), map));
  assert.equal(none.line, 10);
  assert.equal(none.column, 1);
});

test("trace rewrite: a one-field segment marks the range unmapped", () => {
  const builder = new SourceMapBuilder({ file: "a.js" });
  const source = builder.addSource("a.setu");
  builder.addMapping(2, 0, source, 10, 0);
  builder.addUnmapped(2, 8);
  builder.addMapping(2, 20, source, 12, 0);
  const map = builder.toJSON();

  assert.equal(mapped(rewriteFrame(frame("a.js", 2, 3), map)).line, 10);
  assert.equal(mapped(rewriteFrame(frame("a.js", 2, 8), map)).line, 10, "the last mapped column");

  // From the one-field segment's column on, the range is unmapped until the next mapping.
  for (const column of [9, 10, 19, 20]) {
    const flagged = unmapped(rewriteFrame(frame("a.js", 2, column), map));
    assert.equal(flagged.reason, "unmapped-segment", `column ${column}`);
    assert.match(flagged.detail, new RegExp(`marks generated position 2:${column} as unmapped`));
  }

  // Past the one-field segment the next mapped segment covers the position again.
  assert.equal(mapped(rewriteFrame(frame("a.js", 2, 25), map)).line, 12);
});

test("trace rewrite: a generated line the map does not cover is unmapped", () => {
  const map = smallMap([
    { generatedLine: 2, generatedColumn: 0, originalLine: 10, originalColumn: 0 },
  ]);
  const result = rewriteTrace(
    { message: null, frames: [frame("a.js", 1, 1), frame("a.js", 2, 1), frame("a.js", 9, 1)] },
    map,
  );
  assert.equal(result.mappedCount, 1);
  assert.equal(result.unmappedCount, 2);
  assert.equal(unmapped(result.frames[0] as RewrittenFrame).reason, "no-segment");
  assert.equal(mapped(result.frames[1] as RewrittenFrame).line, 10);
  assert.equal(unmapped(result.frames[2] as RewrittenFrame).reason, "no-segment");
});

// ---- 3. the generated file ---------------------------------------------------------------------

test("trace rewrite: which frame file is the generated file", () => {
  assert.equal(matchesGeneratedFile("app.js", "app.js"), true);
  assert.equal(matchesGeneratedFile("/app/build/js/app.js", "app.js"), true);
  assert.equal(matchesGeneratedFile("/app/build/js/app.js", "build/js/app.js"), true);
  assert.equal(matchesGeneratedFile("build/js/app.js", "/app/build/js/app.js"), true);
  assert.equal(matchesGeneratedFile("file:///app/build/js/app.js", "build/js/app.js"), true);
  assert.equal(matchesGeneratedFile("/app/build/js/app.js?v=2", "build/js/app.js"), true);
  assert.equal(matchesGeneratedFile("C:\\app\\build\\app.js", "build/app.js"), true);
  assert.equal(matchesGeneratedFile("/app//build/./app.js", "build/app.js"), true);

  // A different file, a path that only shares a suffix of characters, and empty names.
  assert.equal(matchesGeneratedFile("/app/other.js", "app.js"), false);
  assert.equal(matchesGeneratedFile("/app/myapp.js", "app.js"), false);
  assert.equal(matchesGeneratedFile("node:internal/modules/cjs/loader", "app.js"), false);
  assert.equal(matchesGeneratedFile("", "app.js"), false);
  assert.equal(matchesGeneratedFile("app.js", ""), false);
});

test("trace rewrite: a frame in another file is other-file, not a mapped frame", () => {
  const result = rewriteTrace(
    { message: null, frames: [frame("/app/lib/other.js", 8, 12, "foo")] },
    MAP,
    SETU_SOURCE,
  );
  const flagged = unmapped(result.frames[0] as RewrittenFrame);
  assert.equal(flagged.reason, "other-file");
  assert.deepEqual(flagged.target, frame("/app/lib/other.js", 8, 12, "foo"));
  assert.equal(result.mappedCount, 0);
  assert.equal(result.unmappedCount, 1);
});

test("trace rewrite: a frame with a negative or fractional position is invalid-position", () => {
  const bad = [
    frame("app.js", 0, 1),
    frame("app.js", -3, 1),
    frame("app.js", 8, -1),
    frame("app.js", 8.5, 1),
  ];
  for (const one of bad) {
    const flagged = unmapped(rewriteFrame(one, MAP, SETU_SOURCE));
    assert.equal(flagged.reason, "invalid-position", JSON.stringify(one));
  }
});

// ---- 4. the Setu function at a line ------------------------------------------------------------

test("trace rewrite: the Setu functions of the fixture source", () => {
  assert.deepEqual(
    setuFunctionRanges(SETU_SOURCE).map((range) => [range.name, range.kind, range.startLine, range.endLine]),
    [
      ["double", "function", 2, 4],
      ["greet", "function", 6, 9],
    ],
  );
});

test("trace rewrite: the enclosing Setu function at a line", () => {
  const at = (line: number): string | null => enclosingSetuFunction(SETU_SOURCE, line)?.name ?? null;
  assert.equal(at(1), null, "the comment above the first function is module level");
  assert.equal(at(2), "double", "the declaration line is in the function");
  assert.equal(at(3), "double", "the body");
  assert.equal(at(4), "double", "the closing brace is in the function");
  assert.equal(at(5), null, "the blank line between functions is module level");
  assert.equal(at(6), "greet");
  assert.equal(at(7), "greet");
  assert.equal(at(9), "greet");
  assert.equal(at(10), null);
  assert.equal(at(13), null, "the last line of the file");
  assert.equal(at(99), null, "past the end of the file");
});

test("trace rewrite: a bad line number has no enclosing function", () => {
  assert.equal(enclosingSetuFunction(SETU_SOURCE, 0), null);
  assert.equal(enclosingSetuFunction(SETU_SOURCE, -1), null);
  assert.equal(enclosingSetuFunction(SETU_SOURCE, 2.5), null);
  assert.equal(enclosingSetuFunction("", 1), null);
});

test("trace rewrite: an impl method and an agent function and task are named by their owner", () => {
  const source = [
    "struct Invoice { total: int }",
    "",
    "impl Invoice {",
    "  fn add(x: int) -> int {",
    "    return x",
    "  }",
    "}",
    "",
    "agent Billing {",
    "  fn quote(x: int) -> int {",
    "    return x",
    "  }",
    "  task run(x: int) -> int {",
    "    return x",
    "  }",
    "}",
    "",
  ].join("\n");

  assert.deepEqual(
    setuFunctionRanges(source).map((range) => [range.name, range.kind, range.startLine, range.endLine]),
    [
      ["Invoice.add", "method", 4, 6],
      ["Billing.quote", "method", 10, 12],
      ["Billing.run", "task", 13, 15],
    ],
  );
  assert.equal(enclosingSetuFunction(source, 5)?.name, "Invoice.add");
  assert.equal(enclosingSetuFunction(source, 3)?.name ?? null, null, "the impl header is not a function");
  assert.equal(enclosingSetuFunction(source, 11)?.name, "Billing.quote");
  assert.equal(enclosingSetuFunction(source, 14)?.name, "Billing.run");
  assert.equal(enclosingSetuFunction(source, 8)?.name ?? null, null, "between the declarations");
});

test("trace rewrite: a macro is a named range", () => {
  const source = "macro twice(body) {\n  body\n  body\n}\n";
  const ranges = setuFunctionRanges(source);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0]?.name, "twice");
  assert.equal(ranges[0]?.kind, "macro");
  assert.equal(ranges[0]?.startLine, 1);
  assert.equal(ranges[0]?.endLine, 4);
});

test("trace rewrite: a source the front end cannot read still names its function by scan", () => {
  // `fn broken( {` does not parse into a function, so the line scan is the answer.
  const source = "module m\nfn broken( {\n  return 1\n}\n";
  const ranges = setuFunctionRanges(source);
  assert.deepEqual(
    ranges.map((range) => [range.name, range.kind, range.startLine, range.endLine]),
    [["broken", "function", 2, 4]],
  );
  assert.equal(enclosingSetuFunction(source, 3)?.name, "broken");
  assert.equal(enclosingSetuFunction(source, 1)?.name ?? null, null);
});

test("trace rewrite: the scan does not count a brace inside a string or a comment", () => {
  const source = [
    "fn tricky() -> int {",
    "  // a stray } in a comment",
    '  let text = "a } in a string"',
    "  return 1",
    "}",
    "fn after() -> int {",
    "  return 2",
    "}",
    "",
  ].join("\n");
  const ranges = setuFunctionRanges(source);
  assert.deepEqual(
    ranges.map((range) => [range.name, range.startLine, range.endLine]),
    [
      ["tricky", 1, 5],
      ["after", 6, 8],
    ],
  );
});

// ---- 5. where the Setu source text comes from --------------------------------------------------

test("trace rewrite: the Setu source argument is used when the map has no sourcesContent", () => {
  const map: SourceMapV3 = {
    version: 3,
    file: "app.js",
    sources: ["app.setu"],
    names: [...MAP.names],
    mappings: MAP.mappings,
  };

  // No text anywhere: the position maps, the function name is unknown.
  const anonymous = mapped(rewriteFrame(frame("app.js", 8, 12), map));
  assert.equal(anonymous.line, 7);
  assert.equal(anonymous.functionName, null);

  // The argument supplies the text: the function name comes back.
  const named = mapped(rewriteFrame(frame("app.js", 8, 12), map, SETU_SOURCE));
  assert.equal(named.functionName, "greet");

  // The map's own sourcesContent supplies it when the argument is null.
  const fromMap = mapped(rewriteFrame(frame("app.js", 8, 12), MAP, null));
  assert.equal(fromMap.functionName, "greet");
});

test("trace rewrite: a multi-source map picks the Setu source by the segment's source index", () => {
  const builder = new SourceMapBuilder({ file: "a.js" });
  const first = builder.addSource("one.setu", "fn one() -> int {\n  return 1\n}\n");
  const second = builder.addSource("two.setu", "fn two() -> int {\n  return 2\n}\n");
  builder.addMapping(2, 0, first, 2, 0);
  builder.addMapping(4, 0, second, 2, 0);
  const map = builder.toJSON();

  const result = rewriteTrace(
    { message: null, frames: [frame("a.js", 2, 1), frame("a.js", 4, 1)] },
    map,
  );
  const one = mapped(result.frames[0] as RewrittenFrame);
  const two = mapped(result.frames[1] as RewrittenFrame);
  assert.equal(one.source, "one.setu");
  assert.equal(one.functionName, "one", "from the map's sourcesContent");
  assert.equal(two.source, "two.setu");
  assert.equal(two.functionName, "two");

  // The positional source is index 0 only: it overrides the first source and leaves the second.
  const positional = rewriteTrace(
    { message: null, frames: [frame("a.js", 2, 1), frame("a.js", 4, 1)] },
    map,
    "fn wrong() -> int {\n  return 0\n}\n",
  );
  assert.equal(mapped(positional.frames[0] as RewrittenFrame).functionName, "wrong");
  assert.equal(mapped(positional.frames[1] as RewrittenFrame).functionName, "two");

  // The option overrides by index.
  const overridden = rewriteTrace(
    { message: null, frames: [frame("a.js", 4, 1)] },
    map,
    null,
    { setuSources: [null, "fn renamed() -> int {\n  return 2\n}\n"] },
  );
  assert.equal(mapped(overridden.frames[0] as RewrittenFrame).functionName, "renamed");
});

// ---- 6. parseTargetStack -----------------------------------------------------------------------

test("trace rewrite: the fixture stack text parses into its message and seven frames", () => {
  assert.equal(STACK.message, "TypeError: cannot read properties of undefined (reading 'name')");
  assert.equal(STACK.frames.length, 7);
  assert.deepEqual(STACK.frames[0], frame("/app/build/js/app.js", 8, 12, "greet"));
  assert.deepEqual(STACK.frames[1], frame("/app/build/js/app.js", 5, 10, "double"));
  assert.deepEqual(STACK.frames[3], frame("/app/build/js/app.js", 13, 16, "Object.<anonymous>"));
  assert.deepEqual(STACK.frames[4], frame("node:internal/modules/cjs/loader", 1159, 14, null));
  assert.deepEqual(STACK.frames[5], frame("<anonymous>", 0, 0, "Array.map"));
  assert.deepEqual(STACK.frames[6], frame("/app/build/js/app.js", 12, 3, null));
});

test("trace rewrite: a stack text with no message line has a null message", () => {
  const stack = parseTargetStack("    at foo (/app/app.js:3:4)\n");
  assert.equal(stack.message, null);
  assert.deepEqual(stack.frames, [frame("/app/app.js", 3, 4, "foo")]);
});

test("trace rewrite: an async frame drops the async prefix and a named frame keeps its name", () => {
  const stack = parseTargetStack(
    [
      "Error: boom",
      "    at async double (/app/app.js:5:10)",
      "    at new Invoice (/app/app.js:9:3)",
      "    at Object.<anonymous> (/app/app.js:1:1)",
    ].join("\n"),
  );
  assert.equal(stack.message, "Error: boom");
  assert.equal(stack.frames[0]?.functionName, "double");
  assert.equal(stack.frames[1]?.functionName, "new Invoice");
  assert.equal(stack.frames[2]?.functionName, "Object.<anonymous>");
});

test("trace rewrite: a frame with no position keeps its file and reports line 0", () => {
  const stack = parseTargetStack(
    ["Error: boom", "    at <anonymous>", "    at Array.map (<anonymous>)"].join("\n"),
  );
  assert.deepEqual(stack.frames[0], frame("<anonymous>", 0, 0, null));
  assert.deepEqual(stack.frames[1], frame("<anonymous>", 0, 0, "Array.map"));
});

test("trace rewrite: lines after the frames are not frames and not message", () => {
  const stack = parseTargetStack(
    [
      "Error: boom",
      "    at foo (/app/app.js:3:4)",
      "",
      "Caused by: another error",
      "    at bar (/app/app.js:7:8)",
    ].join("\n"),
  );
  assert.equal(stack.message, "Error: boom");
  assert.deepEqual(
    stack.frames.map((one) => one.functionName),
    ["foo", "bar"],
  );
});

test("trace rewrite: CRLF line endings and an empty text", () => {
  const crlf = parseTargetStack("Error: boom\r\n    at foo (app.js:3:4)\r\n");
  assert.equal(crlf.message, "Error: boom");
  assert.deepEqual(crlf.frames, [frame("app.js", 3, 4, "foo")]);

  assert.deepEqual(parseTargetStack(""), { message: null, frames: [] });
  assert.deepEqual(parseTargetStack("\n\n"), { message: null, frames: [] });
});

// ---- 7. the rendering and the counts -----------------------------------------------------------

test("trace rewrite: the rendered trace without a message and without frames", () => {
  assert.equal(renderSetuTrace({ message: null, frames: [] }), "");
  const result = rewriteTrace({ message: null, frames: [] }, MAP, SETU_SOURCE);
  assert.equal(result.text, "");
  assert.equal(result.mappedCount, 0);
  assert.equal(result.unmappedCount, 0);
});

test("trace rewrite: a mapped frame with no function prints <module>", () => {
  const result = rewriteTrace({ message: null, frames: [frame("app.js", 14, 8)] }, MAP, SETU_SOURCE);
  assert.equal(result.text, "  at <module> (app.setu:12:1)");
});

test("trace rewrite: an unmapped frame prints its reason and its target position", () => {
  const result = rewriteTrace({ message: null, frames: [frame("app.js", 12, 3)] }, MAP, SETU_SOURCE);
  assert.equal(
    result.text,
    "  at <unmapped> (app.js:12:3) [no-segment: no source map segment covers generated position 12:3]",
  );
});

test("trace rewrite: rewriteFrame agrees with rewriteTrace on every frame of the fixture", () => {
  const result = rewriteTrace(STACK, MAP, SETU_SOURCE);
  STACK.frames.forEach((one, index) => {
    assert.deepEqual(rewriteFrame(one, MAP, SETU_SOURCE), result.frames[index]);
  });
});

test("trace rewrite: the same stack, map and source give the same trace", () => {
  const first = rewriteTrace(STACK, MAP, SETU_SOURCE);
  const second = rewriteTrace(parseTargetStack(STACK_TEXT), JSON.parse(readFixture("app.js.map")) as SourceMapV3, readFixture("app.setu"));
  assert.deepEqual(first, second);
  assert.equal(first.text, second.text);
});

test("trace rewrite: the inputs are not modified", () => {
  const stack: TargetStack = { message: "Error: boom", frames: [frame("app.js", 8, 12, "greet")] };
  const mapText = readFixture("app.js.map");
  const stackText = JSON.stringify(stack);
  rewriteTrace(stack, MAP, SETU_SOURCE);
  assert.equal(JSON.stringify(stack), stackText);
  assert.equal(JSON.stringify(MAP, null, 2), mapText.trimEnd());
});

// ---- 8. the fixtures ---------------------------------------------------------------------------

test("trace rewrite: the fixture map is a Source Map v3 the decoder reads back", () => {
  assert.equal(MAP.version, 3);
  assert.equal(MAP.file, "app.js");
  assert.deepEqual(MAP.sources, ["app.setu"]);
  assert.deepEqual(MAP.names, ["double", "greet", "answer"]);
  assert.deepEqual(MAP.sourcesContent, [SETU_SOURCE]);

  const decoded = decodeSourceMap(MAP);
  assert.equal(decoded.mappings.length, 10);
  assert.deepEqual(decoded.mappings[0], {
    generatedLine: 4,
    generatedColumn: 0,
    sourceIndex: 0,
    originalLine: 2,
    originalColumn: 0,
    nameIndex: 0,
  });
  assert.deepEqual(decoded.mappings[9], {
    generatedLine: 15,
    generatedColumn: 0,
    sourceIndex: 0,
    originalLine: 13,
    originalColumn: 0,
    nameIndex: null,
  });
});

test("trace rewrite: the fixture map and the Setu source agree on the functions", () => {
  // Every generated line the map covers names the Setu function that holds its Setu line.
  const decoded = decodeSourceMap(MAP);
  for (const mapping of decoded.mappings) {
    const setuLine = mapping.originalLine ?? 0;
    const name = enclosingSetuFunction(SETU_SOURCE, setuLine)?.name ?? null;
    const rewritten = mapped(rewriteFrame(frame("app.js", mapping.generatedLine, 1), MAP));
    assert.equal(rewritten.functionName, name, `generated line ${mapping.generatedLine}`);
    assert.equal(rewritten.line, setuLine);
  }
  // The map's names table is the generated name of the segment, not the Setu function name:
  // generated line 5 is named for nothing, and its Setu function is `double`.
  assert.equal(decoded.names[0], "double");
  assert.equal(mapped(rewriteFrame(frame("app.js", 5, 10), MAP)).functionName, "double");
});

test("trace rewrite: the generatedFile option overrides the map's file", () => {
  const result = rewriteTrace(
    { message: null, frames: [frame("/app/build/js/bundle.js", 8, 12)] },
    MAP,
    SETU_SOURCE,
    { generatedFile: "bundle.js" },
  );
  assert.equal(result.generatedFile, "bundle.js");
  assert.equal(mapped(result.frames[0] as RewrittenFrame).functionName, "greet");

  // The same frame against the map's own file name is another file.
  const withoutOption = rewriteTrace(
    { message: null, frames: [frame("/app/build/js/bundle.js", 8, 12)] },
    MAP,
    SETU_SOURCE,
  );
  assert.equal(unmapped(withoutOption.frames[0] as RewrittenFrame).reason, "other-file");
});

test("trace rewrite: a map built by buildSourceMap over a line table rewrites a frame", () => {
  const map = buildSourceMap({
    file: "app.js",
    sources: [{ path: "app.setu", content: SETU_SOURCE }],
    mappings: [
      { generatedLine: 4, originalLine: 2, name: "double" },
      { generatedLine: 8, originalLine: 7 },
      { generatedLine: 14, originalLine: 12 },
    ],
  });
  const result = rewriteTrace(
    parseTargetStack(
      ["RangeError: out of range", "    at greet (/app/app.js:8:12)"].join("\n"),
    ),
    map,
  );
  assert.equal(result.message, "RangeError: out of range");
  assert.equal(result.text, "RangeError: out of range\n  at greet (app.setu:7:1)");
});
