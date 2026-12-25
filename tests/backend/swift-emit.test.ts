/** WP-091 acceptance test — the Swift backend for expressions, statements and declarations.
 *
 * The fixtures live in `tests/fixtures/swift/`:
 *
 *   01-functions.setu      let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-control.setu        a nested block, a for loop over a string, indexing, a match as a switch
 *   05-structs.setu        a struct declaration, its construction and its field access
 *   06-unsupported.setu    what this package does not emit, one E94xx diagnostic each
 *
 * There is no Swift toolchain in the sandbox this package was written in, so this test does not
 * compile the emitted text. What it does check is everything a Swift compiler would reject first:
 * balanced braces, brackets and parentheses, the `@main` entry point, the declarations each
 * fixture must emit, the exact text of the constructs the package promises, the diagnostic table
 * (every code a fixture reports is a record of `SWIFT_BACKEND_DIAGNOSTIC_RECORDS`, and the codes
 * are in the free E94xx block), and that every `setu*` helper the emitted text calls is defined by
 * the runtime shim. The summary of the work package records that gap.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: each fixture emits the Swift text this package promises, with the
 *      structure a Swift compiler would check first;
 *   3. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. the defensive E9403 path, which the current grammar cannot reach;
 *   6. name spelling: a Setu name that is a Swift keyword is emitted with a trailing underscore;
 *   7. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitSwiftModule,
  SWIFT_BACKEND_DIAGNOSTIC_RECORDS,
  type SwiftBackendDiagnosticCode,
  type SwiftEmitResult,
} from "../../src/backend/swift/emit.js";
import {
  RUNTIME_PREFIX,
  SETU_MAIN_TYPE,
  SETU_VALUE_TYPE,
  SWIFT_RUNTIME_SOURCE,
  runtimeLines,
} from "../../src/backend/swift/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirBlock, HirModule, HirStmt } from "../../src/hir/hir.js";
import type { Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "swift");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-functions.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-control.setu",
  "05-structs.setu",
  "06-unsupported.setu",
];

/** The text each fixture's emitted Swift must contain. Every entry is a substring of one line of
 *  the emitted module: the leading indentation is left out so the assertion is about the text,
 *  not about the depth it was written at. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-functions.setu": [
    "func sum_to(_ n: SetuValue) -> SetuValue {",
    "var total: SetuValue = .int(0)",
    "var i: SetuValue = .int(0)",
    "while setuLt(i, n) {",
    "total = setuAdd(total, i)",
    "i = setuAdd(i, .int(1))",
    "return total",
    "func classify(_ n: SetuValue) -> SetuValue {",
    "} else if setuEq(n, .int(0)) {",
    'return .text("negative")',
    "static func main() {",
    "setuPrint(sum_to(.int(10)))",
    "setuPrint(classify(setuNeg(.int(3))))",
  ],
  "02-expressions.setu": [
    "func add(_ a: SetuValue, _ b: SetuValue) -> SetuValue {",
    "return setuAdd(a, b)",
    "let inc: SetuValue = .fn({ (setuArgs: [SetuValue]) -> SetuValue in",
    "let x = setuArg(setuArgs, 0)",
    "let big: SetuValue = { () -> SetuValue in",
    "setuPrint(setuCall(inc, [.int(41)]))",
    "setuPrint(setuSub(setuAdd(.int(1), setuMul(.int(2), .int(3))), .int(4)))",
    "setuPrint(setuMul(setuAdd(.int(1), .int(2)), .int(3)))",
    "setuPrint(setuNot(.bool(false)))",
    'setuPrint(setuAdd(.text("setu"), .text(" forge")))',
    "setuPrint(setuCall(inc, [.int(5)]))",
    "setuPrint(.bool(setuEq(.int(2), .int(2))))",
    "setuPrint(.bool(!setuEq(.int(2), .int(3))))",
  ],
  "03-option-result.setu": [
    "func safe_div(_ a: SetuValue, _ b: SetuValue) -> SetuValue {",
    'return .err(.text("divide by zero"))',
    "return .ok(setuDiv(a, b))",
    "setuPrint(setuUnwrapOr(safe_div(.int(10), .int(2)), .int(0)))",
    "setuPrint(setuIsErr(safe_div(.int(1), .int(0))))",
    "setuPrint(setuUnwrap(safe_div(.int(6), .int(3))))",
    "let maybe: SetuValue = .some(.int(7))",
    "setuPrint(setuIsSome(maybe))",
    "let nothing: SetuValue = .none",
    "setuPrint(setuIsNone(nothing))",
    "setuPrint(setuUnwrapOr(nothing, .int(4)))",
  ],
  "04-control.setu": [
    "func shout(_ text: SetuValue) -> SetuValue {",
    "do {",
    "for ch in setuIter(.text(\"abc\")) {",
    "setuPrint(setuIndex(.text(\"setu\"), .int(1)))",
    "let label: SetuValue = { () -> SetuValue in",
    "switch SetuValue.int(2) {",
    "case .int(1):",
    'return .text("one")',
    "default:",
    'return .text("many")',
  ],
  "05-structs.setu": [
    "struct Point {",
    "var x: SetuValue",
    "var y: SetuValue",
    "var setuValue: SetuValue {",
    'return .record(["x": x, "y": y])',
    "static func fromSetu(_ setuArgs: [SetuValue]) -> SetuValue {",
    '"x": setuArg(setuArgs, 0),',
    "func origin() -> SetuValue {",
    "return Point.fromSetu([.int(0), .int(0)])",
    "let start: SetuValue = Point.fromSetu([.int(1), .int(2)])",
    'setuPrint(setuField(start, "x"))',
    "moved = setuFieldSet(moved, \"x\", .int(5))",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the Swift backend yet.',
    "// enum 'Colour' is not emitted by the Swift backend yet.",
    "struct Box {",
    "func fetch(_ url: SetuValue) -> SetuValue {",
    "// defer is not emitted by the Swift backend yet.",
    "// guard is not emitted by the Swift backend yet.",
    "// try/catch is not emitted by the Swift backend yet.",
    'setuUnsupported("nope", [.int(1)])',
    "return setuAdd(setuAdd(named(.int(1)), a), .int(1))",
  ],
};

/** The diagnostic codes `06-unsupported.setu` must report, in the order the emitter walks it. */
const EXPECTED_CODES: readonly SwiftBackendDiagnosticCode[] = [
  "E9405", // import "std/io"
  "E9401", // enum Colour
  "E9402", // async fn fetch
  "E9402", // defer
  "E9402", // guard
  "E9402", // try
  "E9402", // match pattern 'structPat'
  "E9408", // match arm after the catch-all arm
  "E9407", // Box(1, 2)
  "E9404", // nope(1)
  "E9406", // named(a: 1)
];

/** Compile one Setu source text to its HIR, asserting the front end is clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the source must lower to an HIR clean");
  return hir.hir;
}

/** Compile one Setu source text to Swift. */
function compile(source: string): SwiftEmitResult {
  return emitSwiftModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): SwiftEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** The delimiters of one source text, with string literals and line comments skipped, so the
 *  counts can be compared pairwise: a Swift compiler rejects an unbalanced file first. */
function delimiters(text: string): Record<string, number> {
  const counts: Record<string, number> = { "(": 0, ")": 0, "{": 0, "}": 0, "[": 0, "]": 0 };
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (inString) {
      if (ch === "\\") i += 2;
      else {
        if (ch === '"') inString = false;
        i += 1;
      }
      continue;
    }
    if (ch === "/" && text.charAt(i + 1) === "/") {
      while (i < text.length && text.charAt(i) !== "\n") i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      i += 1;
      continue;
    }
    if (ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
    i += 1;
  }
  return counts;
}

/** True when the runtime shim defines `helper`: a `func` with that name, generic or not. */
function definesHelper(helper: string): boolean {
  return new RegExp(`func ${helper}[<(]`).test(SWIFT_RUNTIME_SOURCE);
}

/** Every `setu*` helper the emitted text calls, sorted, each once. */
function calledHelpers(code: string): string[] {
  const names = new Set<string>();
  for (const match of code.matchAll(/(setu[A-Z][A-Za-z0-9]*)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

test("swift backend: emitter", async (t) => {
  await t.test("the fixture inventory", () => {
    const found = readdirSync(FIXTURES).sort();
    assert.deepEqual(found, [...FIXTURE_NAMES].sort());
  });

  await t.test("every fixture emits the Swift text this package promises", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name] ?? [];
      assert.ok(expected.length > 0, `no expected text for ${name}`);
      for (const text of expected) {
        assert.ok(
          result.code.includes(text),
          `${name}: the emitted Swift must contain ${JSON.stringify(text)}`,
        );
      }
      // The file is a Swift program: it opens with the generator's header, it has the runtime
      // shim, the declarations and one `@main` entry point, and its delimiters balance.
      assert.ok(result.code.startsWith("// Generated by the Setu Swift backend (WP-091)."));
      assert.ok(result.code.includes("// ---- Setu runtime shim (src/backend/swift/runtime.ts) ----"));
      assert.ok(result.code.includes("indirect enum SetuValue {"));
      assert.ok(result.code.includes("@main"));
      assert.ok(result.code.includes(`enum ${SETU_MAIN_TYPE} {`));
      assert.ok(result.code.includes("static func main() {"));
      assert.equal(result.code.endsWith("\n"), true, `${name}: the text ends in one newline`);
      assert.equal(result.code.endsWith("\n\n"), false, `${name}: no trailing blank line`);
      const counts = delimiters(result.code);
      assert.equal(counts["("], counts[")"], `${name}: parentheses balance`);
      assert.equal(counts["{"], counts["}"], `${name}: braces balance`);
      assert.equal(counts["["], counts["]"], `${name}: brackets balance`);
    }
  });

  await t.test("an unsupported construct reports its code", () => {
    const result = emitFixture("06-unsupported.setu");
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    assert.deepEqual(codes, [...EXPECTED_CODES]);
    for (const diagnostic of result.diagnostics) {
      const record =
        SWIFT_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as SwiftBackendDiagnosticCode];
      assert.ok(record !== undefined, `${diagnostic.code} must be a record of the table`);
      assert.equal(diagnostic.severity, "error");
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.fix, record.fix);
      assert.ok(
        diagnostic.cause.startsWith(record.cause),
        `${diagnostic.code}: the cause is the record's cause plus the detail`,
      );
      assert.ok(diagnostic.span.end >= diagnostic.span.start);
    }
    // The rest of the module is still emitted: the unsupported constructs are left out with a
    // comment, and the declarations around them survive.
    assert.ok(result.code.includes("func unsupported(_ a: SetuValue) -> SetuValue {"));
    // The one construct the fixture reports twice is `try`/`catch`, reported once for the try.
    assert.equal(codes.filter((code) => code === "E9402").length, 5);
  });

  await t.test("the runnable fixtures report nothing", () => {
    for (const name of FIXTURE_NAMES) {
      if (name === "06-unsupported.setu") continue;
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name}: a fixture this package supports must report no diagnostic`,
      );
    }
  });

  await t.test("the same module emits byte-identical text twice", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name}: the emitted text is deterministic`);
      assert.deepEqual(first.diagnostics, second.diagnostics);
    }
  });

  await t.test("the runtime option: inline by default, omitted on request", () => {
    const source = readFileSync(join(FIXTURES, "01-functions.setu"), "utf8");
    const inline = compile(source);
    const none = emitSwiftModule(hirOf(source), { runtime: "none" });
    assert.ok(inline.code.includes("indirect enum SetuValue {"));
    assert.equal(none.code.includes("indirect enum SetuValue {"), false);
    assert.equal(none.code.includes("// ---- Setu runtime shim"), false);
    // The declarations are the same either way.
    assert.ok(none.code.includes("func sum_to(_ n: SetuValue) -> SetuValue {"));
    assert.ok(none.code.includes("var total: SetuValue = .int(0)"));
    assert.equal(inline.code.endsWith(none.code.slice(none.code.indexOf("// ---- declarations ----"))), true);
  });

  await t.test("the defensive E9403 path: an operator the grammar cannot produce", () => {
    // The grammar's operator table holds only the operators this backend maps, so `**` cannot
    // reach the emitter from source. The HIR can carry it, and the emitter reports it rather than
    // dropping it silently.
    const span: Span = { start: 0, end: 0 };
    const expression: HirStmt = {
      kind: "exprStmt",
      span,
      expression: {
        kind: "binary",
        span,
        op: "**",
        left: { kind: "literal", span, literalKind: "int", text: "2" },
        right: { kind: "literal", span, literalKind: "int", text: "3" },
      },
    };
    const init: HirBlock = { kind: "block", span, statements: [expression], value: null };
    const module: HirModule = {
      kind: "module",
      span,
      name: null,
      imports: [],
      declarations: [],
      init,
    };
    const result = emitSwiftModule(module);
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9403"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("operator '**'"));
    // The statement is still emitted, with the empty Option in the operator's place.
    assert.ok(result.code.includes("_ = SetuValue.none"));
  });

  await t.test("a Setu name that is a Swift keyword is emitted with a trailing underscore", () => {
    const source = [
      "let func = 1",
      "let setup = 2",
      "fn describe(class: int, var: int) -> int {",
      "  class + var + func + setup",
      "}",
      "print(describe(1, 2))",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("func describe(_ class_: SetuValue, _ var_: SetuValue) -> SetuValue {"));
    assert.ok(result.code.includes("let func_: SetuValue = .int(1)"));
    // A name that starts with the runtime shim's prefix is renamed too, so it cannot collide.
    assert.ok(result.code.includes("let setup_: SetuValue = .int(2)"));
    assert.ok(result.code.includes("setuAdd(setuAdd(setuAdd(class_, var_), func_), setup_)"));
    // The rename is consistent at the call site as well.
    assert.ok(result.code.includes("setuPrint(describe(.int(1), .int(2)))"));
  });

  await t.test("the runtime shim defines every helper the emitted code calls", () => {
    for (const name of FIXTURE_NAMES) {
      const { code } = emitFixture(name);
      for (const helper of calledHelpers(code)) {
        assert.ok(
          definesHelper(helper),
          `${name}: the shim must define ${helper}`,
        );
        assert.ok(helper.startsWith(RUNTIME_PREFIX));
      }
    }
  });

  await t.test("the runtime shim: the value type and the helpers of the API", () => {
    assert.equal(SETU_VALUE_TYPE, "SetuValue");
    for (const line of [
      "indirect enum SetuValue {",
      "case none",
      "case some(SetuValue)",
      "case ok(SetuValue)",
      "case err(SetuValue)",
      "case int(Int)",
      "case double(Double)",
      "case bool(Bool)",
      "case text(String)",
      "case list([SetuValue])",
      "case record([String: SetuValue])",
      "case fn(([SetuValue]) -> SetuValue)",
    ]) {
      assert.ok(SWIFT_RUNTIME_SOURCE.includes(line), `the shim must declare ${line}`);
    }
    for (const helper of [
      "setuFail",
      "setuArg",
      "setuTruthy",
      "setuShow",
      "setuPrint",
      "setuEq",
      "setuAdd",
      "setuSub",
      "setuMul",
      "setuDiv",
      "setuMod",
      "setuNeg",
      "setuPos",
      "setuNot",
      "setuLt",
      "setuLe",
      "setuGt",
      "setuGe",
      "setuIter",
      "setuIndex",
      "setuIndexSet",
      "setuField",
      "setuFieldSet",
      "setuUnwrap",
      "setuUnwrapOr",
      "setuUnwrapOrElse",
      "setuUnwrapErr",
      "setuExpect",
      "setuIsSome",
      "setuIsNone",
      "setuIsOk",
      "setuIsErr",
      "setuCall",
      "setuUnsupported",
      "setuMethodCall",
      "setuNoMatch",
    ]) {
      assert.ok(definesHelper(helper), `the shim must define ${helper}`);
    }
    // The shim imports nothing: the emitted file is one self-contained Swift file.
    assert.equal(/^\s*import\s+\w/m.test(SWIFT_RUNTIME_SOURCE), false);
    assert.ok(runtimeLines().length > 100);
    assert.equal(runtimeLines().join("\n"), SWIFT_RUNTIME_SOURCE);
  });

  await t.test("the diagnostic table: every code is in the free E94xx block", () => {
    const codes = Object.keys(SWIFT_BACKEND_DIAGNOSTIC_RECORDS).sort();
    assert.deepEqual(codes, [
      "E9401",
      "E9402",
      "E9403",
      "E9404",
      "E9405",
      "E9406",
      "E9407",
      "E9408",
    ]);
    for (const [code, record] of Object.entries(SWIFT_BACKEND_DIAGNOSTIC_RECORDS)) {
      assert.equal(record.code, code);
      assert.equal(record.severity, "error");
      assert.ok(record.title.length > 0);
      assert.ok(record.cause.length > 0);
      assert.ok(record.fix.length > 0);
      assert.equal(record.title.endsWith("."), false, "a title is a phrase, not a sentence");
      assert.ok(record.cause.endsWith("."), "a cause is a sentence");
      assert.ok(record.fix.endsWith("."), "a fix is a sentence");
    }
  });
});
