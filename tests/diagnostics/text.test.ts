/** WP-017 acceptance test — the shared diagnostic record and the text renderer (PASS-040).
 *
 * The tests pin the human format, the caret geometry against the source span (including
 * multi-byte text), the no-span case, unknown-code handling and the stable ordering.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMPILER_DIAGNOSTIC_TABLE,
  UNKNOWN_DIAGNOSTIC_TITLE,
  buildDiagnostic,
  compareDiagnostics,
  fromDiagnostic,
  isKnownDiagnosticCode,
  locationFromSpan,
  makeLocation,
  positionAt,
  unknownDiagnosticRecord,
  type DiagnosticRecord,
} from "../../src/diagnostics/record.js";
import { renderDiagnostic, renderDiagnostics } from "../../src/diagnostics/text.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/diagnostics, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "diagnostics");

const SAMPLE_PATH = "tests/fixtures/diagnostics/sample.setu";

function readSample(): string {
  return readFileSync(join(FIXTURES, "sample.setu"), "utf8");
}

/** Byte offset of the first occurrence of `needle` in `text`. */
function byteIndexOf(text: string, needle: string): number {
  const index = text.indexOf(needle);
  assert.notEqual(index, -1, `fixture must contain ${JSON.stringify(needle)}`);
  return Buffer.byteLength(text.slice(0, index), "utf8");
}

test("diagnostics: a record renders exactly as expected", () => {
  const source = readSample();
  const span = { start: byteIndexOf(source, "let x"), end: byteIndexOf(source, "let x") + 5 };
  const location = locationFromSpan(SAMPLE_PATH, source, span);
  assert.deepEqual(location, { file: SAMPLE_PATH, line: 2, column: 5, span });

  const record = buildDiagnostic(COMPILER_DIAGNOSTIC_TABLE, "E2001", location, "Found '+' where an expression was expected.");
  assert.equal(record.code, "E2001");
  assert.equal(record.severity, "error");
  assert.equal(record.title, "Unexpected token");

  const expected = [
    `${SAMPLE_PATH}:2:5: error[E2001]: Unexpected token`,
    " 2 |     let x = 1 +",
    "   |     ^^^^^",
    "  cause: The parser found a token that cannot appear at this point. Found '+' where an expression was expected.",
    "  fix: Remove the token or check the previous line for a missing operator.",
  ].join("\n");
  assert.equal(renderDiagnostic(record, source), expected);
  assert.equal(renderDiagnostics([record], { [SAMPLE_PATH]: source }), `${expected}\n`);
});

test("diagnostics: the caret span matches the source span", () => {
  const source = readSample();
  const start = byteIndexOf(source, "1 +");
  const record = buildDiagnostic(
    COMPILER_DIAGNOSTIC_TABLE,
    "E2001",
    locationFromSpan(SAMPLE_PATH, source, { start, end: start + 3 }),
  );
  const lines = renderDiagnostic(record, source).split("\n");
  assert.equal(lines[0], `${SAMPLE_PATH}:2:13: error[E2001]: Unexpected token`);
  assert.equal(lines[1], " 2 |     let x = 1 +");
  // "    let x = " is 12 columns, so the caret starts at column 13 and is 3 wide ("1 +").
  assert.equal(lines[2], "   |             ^^^");

  // A span that runs past the end of the line is clamped to the line: no caret over the newline.
  const clamped = buildDiagnostic(
    COMPILER_DIAGNOSTIC_TABLE,
    "E2001",
    locationFromSpan(SAMPLE_PATH, source, { start: start + 2, end: start + 20 }),
  );
  const clampedLines = renderDiagnostic(clamped, source).split("\n");
  assert.equal(clampedLines[0], `${SAMPLE_PATH}:2:15: error[E2001]: Unexpected token`);
  assert.equal(clampedLines[2], "   |               ^");

  // An empty span still marks the point with one caret.
  const point = buildDiagnostic(
    COMPILER_DIAGNOSTIC_TABLE,
    "E2001",
    locationFromSpan(SAMPLE_PATH, source, { start, end: start }),
  );
  assert.equal(renderDiagnostic(point, source).split("\n")[2], "   |             ^");
});

test("diagnostics: multi-byte source keeps byte spans and code-point columns aligned", () => {
  const source = "// café\nlet x = 1\n";
  const start = byteIndexOf(source, "x = 1");
  const location = locationFromSpan("cafe.setu", source, { start, end: start + 1 });
  assert.equal(location.line, 2);
  assert.equal(location.column, 5, "é is two bytes but one column");

  const record = buildDiagnostic(COMPILER_DIAGNOSTIC_TABLE, "E2001", location);
  const lines = renderDiagnostic(record, source).split("\n");
  assert.equal(lines[0], "cafe.setu:2:5: error[E2001]: Unexpected token");
  assert.equal(lines[1], " 2 | let x = 1");
  assert.equal(lines[2], "   |     ^");

  // CRLF: the carriage return is not a column and does not shift the caret.
  const crlf = "let a = 1\r\nlet b = 2\r\n";
  const crlfStart = byteIndexOf(crlf, "b = 2");
  assert.deepEqual(positionAt(crlf, crlfStart), { line: 2, column: 5 });
});

test("diagnostics: a diagnostic with no span renders without a caret", () => {
  const source = readSample();
  const record: DiagnosticRecord = {
    code: "E2006",
    severity: "error",
    title: "Missing return type on a function",
    cause: "A function declaration has no -> type.",
    fix: "Add -> unit for a function that returns nothing, or the real return type.",
    location: makeLocation("no-span.setu", 3, 1),
  };
  assert.equal("span" in record.location, false);

  const expected = [
    "no-span.setu:3:1: error[E2006]: Missing return type on a function",
    "  cause: A function declaration has no -> type.",
    "  fix: Add -> unit for a function that returns nothing, or the real return type.",
  ].join("\n");
  assert.equal(renderDiagnostic(record, source), expected);
  assert.equal(renderDiagnostic(record, { "no-span.setu": source }), expected);
  assert.equal(renderDiagnostic(record, "").includes("|"), false, "no caret line without a span");
});

test("diagnostics: unknown diagnostic code is reported, not thrown", () => {
  const location = makeLocation("a.setu", 1, 1);
  assert.equal(isKnownDiagnosticCode(COMPILER_DIAGNOSTIC_TABLE, "E2001"), true);
  assert.equal(isKnownDiagnosticCode(COMPILER_DIAGNOSTIC_TABLE, "E1001"), true);
  assert.equal(isKnownDiagnosticCode(COMPILER_DIAGNOSTIC_TABLE, "E2901"), true);
  assert.equal(isKnownDiagnosticCode(COMPILER_DIAGNOSTIC_TABLE, "E3004"), true);
  assert.equal(isKnownDiagnosticCode(COMPILER_DIAGNOSTIC_TABLE, "E9999"), false);

  const record = buildDiagnostic(COMPILER_DIAGNOSTIC_TABLE, "E9999", location, "extra detail is ignored");
  assert.equal(record.code, "E9999");
  assert.equal(record.severity, "error");
  assert.equal(record.title, UNKNOWN_DIAGNOSTIC_TITLE);
  assert.match(record.cause, /'E9999'/);
  assert.deepEqual(record, unknownDiagnosticRecord("E9999", location));

  const rendered = renderDiagnostic(record, "");
  assert.equal(
    rendered.split("\n")[0],
    "a.setu:1:1: error[E9999]: Unknown diagnostic code",
  );

  // A caller's own table works the same way: known codes resolve, others do not.
  const table = {
    X001: { code: "X001", severity: "warning" as const, title: "T", cause: "C", fix: "F" },
  };
  assert.equal(buildDiagnostic(table, "X001", location).severity, "warning");
  assert.equal(buildDiagnostic(table, "X002", location).title, UNKNOWN_DIAGNOSTIC_TITLE);
});

test("diagnostics: ordering is by file, line, column, code and is stable", () => {
  const location = (file: string, line: number, column: number): ReturnType<typeof makeLocation> =>
    makeLocation(file, line, column);
  const rec = (code: string, loc: ReturnType<typeof makeLocation>, cause = "cause"): DiagnosticRecord => ({
    code,
    severity: "error",
    title: `title ${code}`,
    cause,
    fix: "fix",
    location: loc,
  });

  const records: DiagnosticRecord[] = [
    rec("E2002", location("b.setu", 1, 1)),
    rec("E2001", location("b.setu", 1, 1)),
    rec("E1001", location("a.setu", 10, 2)),
    rec("E2002", location("a.setu", 2, 5)),
    rec("E2002", location("a.setu", 2, 5), "later cause"),
    rec("E1001", location("a.setu", 2, 5)),
  ];

  const sources = {
    "a.setu": "let a = 1\nlet b = 2\n",
    "b.setu": "let c = 3\n",
  };
  const rendered = renderDiagnostics(records, sources);
  const headers = rendered
    .split("\n")
    .filter((line) => /^\S+:\d+:\d+: /.test(line));

  assert.deepEqual(headers, [
    "a.setu:2:5: error[E1001]: title E1001",
    "a.setu:2:5: error[E2002]: title E2002",
    "a.setu:2:5: error[E2002]: title E2002",
    "a.setu:10:2: error[E1001]: title E1001",
    "b.setu:1:1: error[E2001]: title E2001",
    "b.setu:1:1: error[E2002]: title E2002",
  ]);

  // The tie on file/line/column/code is broken by the cause, not by input order.
  const samePlace = records.filter((r) => r.code === "E2002" && r.location.file === "a.setu");
  assert.deepEqual(
    samePlace.slice().sort(compareDiagnostics).map((r) => r.cause),
    ["cause", "later cause"],
  );

  // Any permutation of the input renders identically, and rendering does not mutate the input.
  const reversed = records.slice().reverse();
  assert.equal(renderDiagnostics(reversed, sources), rendered);
  assert.equal(renderDiagnostics(records, sources), rendered);
  assert.deepEqual(records.map((r) => r.code), ["E2002", "E2001", "E1001", "E2002", "E2002", "E1001"]);

  // The same records in the same order give the same text on a second render.
  assert.equal(renderDiagnostics(records, sources), renderDiagnostics(records, sources));
  assert.equal(renderDiagnostics([], sources), "");
});

test("diagnostics: a parser diagnostic lifts to the shared record and renders", () => {
  const source = readSample();
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, []);
  const { diagnostics } = parse(lexed.tokens);
  assert.equal(diagnostics.length, 1);
  const first = diagnostics[0]!;
  assert.equal(first.code, "E2001");

  const record = fromDiagnostic(first, SAMPLE_PATH, source);
  assert.equal(record.code, "E2001");
  assert.equal(record.location.line, 2);
  assert.equal(record.location.column, 16);
  assert.deepEqual(record.location.span, first.span);

  const rendered = renderDiagnostic(record, source);
  assert.equal(
    rendered.split("\n")[0],
    `${SAMPLE_PATH}:2:16: error[E2001]: Unexpected token`,
  );
  assert.match(rendered, /\n 2 \|     let x = 1 \+\n   \|                \^\n/);
});
