/** WP-127 acceptance test — the AST duplicate helper check (LONG-006).
 *
 * LONG-006 says the same helper written twice is a correctness problem: "the two copies drift,
 * and a later fix lands in only one of them". It says the check "runs on the AST, not the text:
 * two functions with the same normalised body (names and literals ignored) are reported with
 * both locations", and that it is a warning in the W1050 family. WP-127 asks for
 * `src/duplicates/check.ts` — a finding `{ name, other, line, reason }` where `reason` is
 * `"same-body"` or `"same-name-shape"`, a deterministic report, and a pure pass — plus this test
 * and the `.setu` fixtures in `tests/fixtures/duplicates/`.
 *
 * Sections:
 *   1. "duplicates: AST duplicate helper check" — the acceptance test itself: two functions with
 *      the same normalised body are reported, different bodies are not, and the report is
 *      deterministic;
 *   2. the fixture inventory: every `.setu` fixture parses and lowers clean and gives exactly
 *      the findings recorded for it;
 *   3. normalisation: names are renamed positionally, literal values are ignored, and operators,
 *      statement order and literal kind still tell two bodies apart;
 *   4. names: `sameNameShape` and `nameTokens`, including the token boundary, equal names, the
 *      two-token limit and camelCase and digit tokens;
 *   5. precedence: a pair that is both is reported once, as `same-body`;
 *   6. order: findings are sorted by line, then name, then other, then reason;
 *   7. determinism: two runs over the same AST give deep-equal reports and the same text;
 *   8. purity: a deep-frozen AST and a re-checked source give the same report and nothing throws;
 *   9. lines: 1-based, counted in UTF-8 bytes, so non-ASCII text above a function still reports
 *      the right line;
 *  10. scope: only module-level functions are candidates — an `impl` method, an agent `task` and
 *      a `const` with the same shape are not reported;
 *  11. three copies give the pairwise findings; a file with no functions reports nothing;
 *  12. the rendered report: one header line, one line per finding, a one-line report when empty;
 *  13. the diagnostic record: W1050 follows the wording rules of the style guide (PROC-017).
 *
 * The fixtures live in tests/fixtures/duplicates/: one `.setu` file per case.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DUPLICATE_DIAGNOSTIC_RECORDS,
  MAX_SUFFIX_TOKENS,
  checkDuplicates,
  lineAtByte,
  nameTokens,
  normaliseBody,
  renderDuplicateReport,
  sameNameShape,
  type DuplicateFinding,
  type DuplicateReport,
} from "../../src/duplicates/check.js";
import type { FnDecl, SourceFile } from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/duplicates, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "duplicates");

// ---- helpers -----------------------------------------------------------------------------------

/** Lex, parse and lower one source text to its AST. Fails on any frontend diagnostic. */
function astOf(source: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, [], "the source must lex clean");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower clean");
  return lowered.ast;
}

/** The module-level functions of a source, in source order. */
function functionsOf(source: string): FnDecl[] {
  const out: FnDecl[] = [];
  for (const item of astOf(source).items) if (item.kind === "fnDecl") out.push(item);
  return out;
}

/** The check over a source text: parse it, then check it against itself. */
function check(source: string): DuplicateReport {
  return checkDuplicates(astOf(source), source);
}

/** Freeze an AST node graph so a write anywhere throws (the pass must only read). */
function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  return Object.freeze(value);
}

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The `.setu` fixtures, sorted, so the corpus is deterministic. */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
}

// ---- the fixtures and what each one must report ------------------------------------------------

/** What each fixture is there for, and the findings it must give. */
const EXPECTED: ReadonlyArray<{
  readonly file: string;
  readonly functions: number;
  readonly findings: readonly DuplicateFinding[];
}> = [
  {
    file: "01-same-body.setu",
    functions: 2,
    findings: [{ name: "clamp_high", other: "clamp_low", line: 9, reason: "same-body" }],
  },
  { file: "02-different-bodies.setu", functions: 2, findings: [] },
  {
    file: "03-same-name-shape.setu",
    functions: 2,
    findings: [{ name: "parse_helper", other: "parse", line: 9, reason: "same-name-shape" }],
  },
  {
    file: "04-mixed.setu",
    functions: 4,
    findings: [
      { name: "sum", other: "total", line: 8, reason: "same-body" },
      { name: "render_fast", other: "render", line: 16, reason: "same-name-shape" },
    ],
  },
  {
    file: "05-both.setu",
    functions: 2,
    findings: [{ name: "helper_copy", other: "helper", line: 8, reason: "same-body" }],
  },
  { file: "06-not-duplicate.setu", functions: 2, findings: [] },
];

// ---- 1. the acceptance test --------------------------------------------------------------------

test("duplicates: AST duplicate helper check", () => {
  const source = [
    "module acceptance",
    "",
    "fn add_one(value: int) -> int {",
    "  let step: int = 1",
    "  value + step",
    "}",
    "",
    "// the same helper, written a second time: other names, other literal",
    "fn add_two(input: int) -> int {",
    "  let delta: int = 2",
    "  input + delta",
    "}",
    "",
    "// a different body: the operator differs",
    "fn subtract_one(value: int) -> int {",
    "  let step: int = 1",
    "  value - step",
    "}",
  ].join("\n");

  const report = check(source);

  // Two functions with the same normalised body are reported, with both names and the line.
  assert.equal(report.duplicates, 1);
  assert.deepEqual(report.findings, [
    { name: "add_two", other: "add_one", line: 9, reason: "same-body" },
  ]);

  // A function with a different body is not reported.
  assert.equal(
    report.findings.some((finding) => finding.name === "subtract_one"),
    false,
    "a different body is not a duplicate",
  );

  // The report is deterministic: a second run over a freshly parsed AST is deep-equal, and the
  // rendered text is the same string.
  const again = check(source);
  assert.deepEqual(again, report);
  assert.equal(again.text, report.text);
  assert.equal(
    report.text,
    [
      "duplicates: 1 finding(s) in 3 module-level function(s)",
      "  line 9  same-body       add_two duplicates add_one",
    ].join("\n"),
  );
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

test("duplicates: every fixture parses clean and reports exactly the findings recorded for it", () => {
  const files = fixtureFiles();
  assert.deepEqual(
    files,
    EXPECTED.map((entry) => entry.file),
    "every fixture has an expectation and every expectation a fixture",
  );
  for (const entry of EXPECTED) {
    const source = readFixture(entry.file);
    const report = check(source);
    assert.equal(report.functions, entry.functions, `${entry.file}: function count`);
    assert.deepEqual(report.findings, entry.findings, `${entry.file}: findings`);
    assert.equal(report.duplicates, entry.findings.length, `${entry.file}: duplicate count`);
  }
});

test("duplicates: a fixture's report text lists one line per finding under a header", () => {
  const report = check(readFixture("04-mixed.setu"));
  const lines = report.text.split("\n");
  assert.equal(lines.length, 1 + report.findings.length);
  assert.equal(lines[0], "duplicates: 2 finding(s) in 4 module-level function(s)");
  for (const line of lines.slice(1)) assert.match(line, /^ {2}line \d+ {2}(same-body|same-name-shape) /);
});

// ---- 3. normalisation --------------------------------------------------------------------------

test("duplicates: normalisation renames identifiers positionally and ignores literal values", () => {
  const [first, second] = functionsOf(
    [
      "module normalise",
      "fn a(x: int, y: int) -> int {",
      "  let total: int = x + 100",
      "  total * y",
      "}",
      "fn b(p: int, q: int) -> int {",
      "  let sum: int = p + 7",
      "  sum * q",
      "}",
    ].join("\n"),
  );
  assert.ok(first !== undefined && second !== undefined);
  assert.equal(normaliseBody(first), normaliseBody(second));

  // Renaming is positional and per name: a body that multiplies by the *same* variable it read
  // before has a different shape from one that multiplies by a fresh variable.
  const [reusing] = functionsOf(
    [
      "module reusing",
      "fn c(p: int, q: int) -> int {",
      "  let sum: int = q + 7",
      "  sum * q",
      "}",
    ].join("\n"),
  );
  assert.ok(reusing !== undefined);
  assert.notEqual(normaliseBody(first), normaliseBody(reusing));
});

test("duplicates: normalisation keeps operators, statement order and literal kind", () => {
  const body = (source: string): string => {
    const [fn] = functionsOf(source);
    assert.ok(fn !== undefined);
    return normaliseBody(fn);
  };
  const plus = body("module m\nfn f(x: int) -> int { x + 1 }");
  const minus = body("module m\nfn f(x: int) -> int { x - 1 }");
  const intLit = body("module m\nfn f(x: int) -> int { x + 1 }");
  const floatLit = body("module m\nfn f(x: float) -> int { x + 1.0 }");
  const orderA = body("module m\nfn f(x: int) -> int { let a: int = x\n let b: int = 2\n a }");
  const orderB = body("module m\nfn f(x: int) -> int { let b: int = 2\n let a: int = x\n b }");

  assert.notEqual(plus, minus, "the operator is part of the shape");
  assert.notEqual(intLit, floatLit, "the literal kind is part of the shape");
  assert.notEqual(orderA, orderB, "statement order is part of the shape");
});

test("duplicates: the same body under a name that is not a suffix is reported as same-body", () => {
  const report = check(
    [
      "module no_suffix",
      "fn alpha(x: int) -> int { x + 1 }",
      "fn omega(y: int) -> int { y + 2 }",
    ].join("\n"),
  );
  assert.deepEqual(report.findings, [
    { name: "omega", other: "alpha", line: 3, reason: "same-body" },
  ]);
});

// ---- 4. names ----------------------------------------------------------------------------------

test("duplicates: nameTokens splits separators, camelCase humps and digit runs", () => {
  assert.deepEqual(nameTokens("parse"), ["parse"]);
  assert.deepEqual(nameTokens("parse_helper"), ["parse", "helper"]);
  assert.deepEqual(nameTokens("fetchUser"), ["fetch", "user"]);
  assert.deepEqual(nameTokens("fetchUserV2"), ["fetch", "user", "v", "2"]);
  assert.deepEqual(nameTokens("sum2"), ["sum", "2"]);
  assert.deepEqual(nameTokens("HTTPClient"), ["http", "client"]);
  assert.deepEqual(nameTokens("a-b"), ["a", "b"]);
  assert.deepEqual(nameTokens(""), []);
});

test("duplicates: a name that differs only by a suffix is the same name shape", () => {
  assert.equal(sameNameShape("parse", "parse_helper"), true);
  assert.equal(sameNameShape("sum", "sum2"), true);
  assert.equal(sameNameShape("fetchUser", "fetchUserV2"), true);
  assert.equal(sameNameShape("parse_helper", "parse"), true, "the relation is symmetric");
  assert.equal(sameNameShape("parse", "parse_user_input_text"), false, "more than the suffix limit");
  assert.equal(MAX_SUFFIX_TOKENS, 2);
});

test("duplicates: names that share letters but not a token boundary are not a name shape", () => {
  assert.equal(sameNameShape("parse", "parser"), false);
  assert.equal(sameNameShape("helper", "help"), false);
  assert.equal(sameNameShape("a", "ab"), false);
  assert.equal(sameNameShape("render", "rendered_value"), false);
});

test("duplicates: equal names are the same name shape", () => {
  assert.equal(sameNameShape("helper", "helper"), true);
  const report = check(
    [
      "module twice",
      "fn helper(x: int) -> int { x + 1 }",
      "fn helper(y: int) -> int { y * 3 - 1 }",
    ].join("\n"),
  );
  assert.deepEqual(report.findings, [
    { name: "helper", other: "helper", line: 3, reason: "same-name-shape" },
  ]);
});

test("duplicates: a same-name-shape pair is reported even when the bodies differ", () => {
  const report = check(
    [
      "module shape",
      "fn load(path: Text) -> int { 1 }",
      "fn load_file(path: Text) -> int { if path == \"\" { 0 } else { 2 } }",
    ].join("\n"),
  );
  assert.deepEqual(report.findings, [
    { name: "load_file", other: "load", line: 3, reason: "same-name-shape" },
  ]);
});

// ---- 5. precedence -----------------------------------------------------------------------------

test("duplicates: a pair that is both same-body and same-name-shape is reported once, as same-body", () => {
  const report = check(
    [
      "module both",
      "fn helper(x: int) -> int { x + 1 }",
      "fn helper_copy(y: int) -> int { y + 2 }",
    ].join("\n"),
  );
  assert.equal(report.duplicates, 1, "one finding per pair, not two");
  assert.deepEqual(report.findings, [
    { name: "helper_copy", other: "helper", line: 3, reason: "same-body" },
  ]);
});

// ---- 6. order ----------------------------------------------------------------------------------

test("duplicates: findings are sorted by line, then name, then other, then reason", () => {
  const report = check(
    [
      "module sorted",
      "fn zeta(x: int) -> int { x + 1 }",
      "fn alpha(y: int) -> int { y + 2 }",
      "fn beta(z: int) -> int { z + 3 }",
      "fn late(w: int) -> int { w + 4 }",
      "fn late_more(v: int) -> int { if v == 0 { 1 } else { 2 } }",
    ].join("\n"),
  );
  const keys = report.findings.map((f) => [f.line, f.name, f.other, f.reason]);
  const sorted = [...keys].sort((a, b) => {
    const left = a.map(String).join("\u0000");
    const right = b.map(String).join("\u0000");
    return left < right ? -1 : left > right ? 1 : 0;
  });
  assert.deepEqual(keys, sorted);
  assert.deepEqual(
    report.findings.map((f) => `${f.line}:${f.name}:${f.other}:${f.reason}`),
    [
      "3:alpha:zeta:same-body",
      "4:beta:alpha:same-body",
      "4:beta:zeta:same-body",
      "5:late:alpha:same-body",
      "5:late:beta:same-body",
      "5:late:zeta:same-body",
      "6:late_more:late:same-name-shape",
    ],
  );
});

// ---- 7. determinism ----------------------------------------------------------------------------

test("duplicates: two runs over the same AST give deep-equal reports and the same text", () => {
  const source = readFixture("04-mixed.setu");
  const ast = astOf(source);
  const first = checkDuplicates(ast, source);
  const second = checkDuplicates(ast, source);
  assert.deepEqual(second, first);
  assert.equal(second.text, first.text);
  assert.equal(first.text, renderDuplicateReport(first.findings, first.functions));
});

// ---- 8. purity ---------------------------------------------------------------------------------

test("duplicates: the pass only reads — a deep-frozen AST gives the same report", () => {
  const source = readFixture("04-mixed.setu");
  const ast = astOf(source);
  const before = JSON.stringify(ast);
  const plain = checkDuplicates(ast, source);
  assert.equal(JSON.stringify(ast), before, "the AST is not modified");

  const frozen = deepFreeze(astOf(source));
  const fromFrozen = checkDuplicates(frozen, source);
  assert.deepEqual(fromFrozen, plain, "a frozen AST gives the same report");
});

// ---- 9. lines ----------------------------------------------------------------------------------

test("duplicates: line numbers are 1-based and counted in UTF-8 bytes", () => {
  const source = [
    "module lines",
    "",
    "// टिप्पणी: a comment with multi-byte characters above the functions",
    "fn first(x: int) -> int { x + 1 }",
    "",
    "fn second(y: int) -> int { y + 2 }",
  ].join("\n");
  assert.equal(lineAtByte(source, 0), 1, "offset 0 is line 1");
  assert.equal(check(source).findings.length, 1);
  assert.equal(check(source).findings[0]?.line, 6);
  assert.equal(
    check(source).findings[0]?.line,
    source.split("\n").findIndex((line) => line.startsWith("fn second")) + 1,
    "the byte walk agrees with the text",
  );
});

// ---- 10. scope ---------------------------------------------------------------------------------

test("duplicates: only module-level functions are candidates", () => {
  const report = check(
    [
      "module scope",
      "fn parse(x: int) -> int {",
      "  let n: int = 0",
      "  x + n",
      "}",
      "struct Box {",
      "  value: int",
      "}",
      "impl Box {",
      "  fn parse(self: Box) -> int {",
      "    let m: int = 1",
      "    self.value + m",
      "  }",
      "}",
      "const VALUE = 3",
      "agent Bot {",
      "  task run(x: int) -> int {",
      "    x + 1",
      "  }",
      "}",
    ].join("\n"),
  );
  assert.equal(report.functions, 1, "one module-level function in the file");
  assert.deepEqual(report.findings, []);
});

// ---- 11. counts --------------------------------------------------------------------------------

test("duplicates: three copies give the pairwise findings, and a file with no functions reports nothing", () => {
  const report = check(
    [
      "module three",
      "fn one(x: int) -> int { x + 1 }",
      "fn two(x: int) -> int { x + 2 }",
      "fn three(x: int) -> int { x + 3 }",
    ].join("\n"),
  );
  assert.equal(report.functions, 3);
  assert.equal(report.duplicates, 3, "three pairs from three copies");
  assert.deepEqual(
    report.findings.map((f) => [f.name, f.other, f.reason]),
    [
      ["two", "one", "same-body"],
      ["three", "one", "same-body"],
      ["three", "two", "same-body"],
    ],
  );

  const empty = check("module nothing\nconst LIMIT = 1\n");
  assert.equal(empty.functions, 0);
  assert.deepEqual(empty.findings, []);
  assert.equal(empty.text, "duplicates: 0 finding(s) in 0 module-level function(s)");
});

// ---- 12. the rendered report -------------------------------------------------------------------

test("duplicates: renderDuplicateReport pads the reason column and prints one line per finding", () => {
  const text = renderDuplicateReport(
    [
      { name: "dup", other: "original", line: 12, reason: "same-body" },
      { name: "parse_helper", other: "parse", line: 20, reason: "same-name-shape" },
    ],
    4,
  );
  assert.equal(
    text,
    [
      "duplicates: 2 finding(s) in 4 module-level function(s)",
      "  line 12  same-body       dup duplicates original",
      "  line 20  same-name-shape parse_helper duplicates parse",
    ].join("\n"),
  );
  assert.equal(renderDuplicateReport([], 2), "duplicates: 0 finding(s) in 2 module-level function(s)");
});

// ---- 13. the diagnostic record -----------------------------------------------------------------

test("duplicates: the W1050 record follows the diagnostic style guide", () => {
  const record = DUPLICATE_DIAGNOSTIC_RECORDS.W1050;
  assert.equal(record.code, "W1050");
  assert.equal(record.severity, "warning", "a W code is a warning");
  assert.match(record.code, /^[EW]\d{4}$/);

  // DS-04, DS-05: one line, no trailing period, no double space, at most 60 characters, sentence
  // case.
  assert.ok(record.title.length > 0 && record.title.length <= 60);
  assert.equal(record.title.includes("\n"), false);
  assert.equal(/[. ]$/.test(record.title), false);
  assert.equal(record.title.includes("  "), false);
  assert.match(record.title, /^[A-Z]/);

  // DS-06, DS-07: cause is one sentence, starts with a capital, ends with a period, at most 160
  // characters, no vague demonstrative opener and no should/will/must.
  assert.ok(record.cause.length <= 160);
  assert.match(record.cause, /^[A-Z].*\.$/);
  assert.equal(/\b(should|will|must)\b/i.test(record.cause), false);
  assert.equal(/^(This|That|It|These|Those)\b/.test(record.cause), false);

  // DS-08, DS-09: the fix is one imperative sentence within the limit.
  assert.ok(record.fix.length <= 160);
  assert.match(record.fix, /^[A-Z].*\.$/);
  assert.equal(/\b(should|will|must)\b/i.test(record.fix), false);
  const firstWord = record.fix.split(/\s+/)[0] ?? "";
  assert.equal(
    ["This", "That", "It", "These", "Those", "You", "We", "The", "A", "An", "All", "Each"].includes(
      firstWord,
    ),
    false,
    "the fix opens with a verb, not a determiner or a pronoun",
  );
  assert.match(firstWord, /^[A-Z][a-z]+$/);

  // DS-10: plain text.
  for (const field of [record.title, record.cause, record.fix]) {
    assert.equal(/[*_`<>\[\]!]|\t/.test(field), false, `plain text: ${field}`);
  }
});
