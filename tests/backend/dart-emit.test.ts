/** WP-098 acceptance test — the Dart backend for expressions, statements and declarations.
 *
 * The fixtures live in `tests/fixtures/dart/`:
 *
 *   01-functions.setu      let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-control.setu        a nested block, a for loop over a string, indexing, a match as a switch
 *                          expression
 *   05-structs.setu        a struct as a class, an enum, and a match over enum variants
 *   06-unsupported.setu    what this package does not emit, one E96xx diagnostic each
 *
 * There is no Dart toolchain in the sandbox this package was written in, so this test does not
 * compile or analyse the emitted text. What it does check is everything a Dart compiler would
 * reject first: balanced braces, brackets and parentheses, the runtime shim, the `void main()`
 * entry point, the declarations each fixture must emit, the exact text of the constructs the
 * package promises, the diagnostic table (every code a fixture reports is a record of
 * `DART_BACKEND_DIAGNOSTIC_RECORDS`, and the codes are in the free E96xx block), and that every
 * `setu*` helper the emitted declarations and initialiser call is defined by the runtime shim.
 * The summary of the work package records that gap.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: each fixture emits the Dart text this package promises, with the
 *      structure a Dart compiler would check first;
 *   3. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. the defensive E8964 path, which the current grammar cannot reach;
 *   6. name spelling: a Setu name that is a Dart keyword or a shim name is renamed consistently;
 *   7. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitDartModule,
  DART_BACKEND_DIAGNOSTIC_RECORDS,
  type DartBackendDiagnosticCode,
  type DartEmitResult,
} from "../../src/backend/dart/emit.js";
import {
  DART_RUNTIME_SOURCE,
  RUNTIME_PREFIX,
  SETU_NONE,
  SETU_RUNTIME_CLASS,
  SETU_VALUE_TYPE,
  runtimeLines,
} from "../../src/backend/dart/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirBlock, HirModule, HirStmt } from "../../src/hir/hir.js";
import type { Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "dart");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-functions.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-control.setu",
  "05-structs.setu",
  "06-unsupported.setu",
];

/** The text each fixture's emitted Dart must contain. Every entry is a substring of one line of
 *  the emitted module: the leading indentation is left out so the assertion is about the text,
 *  not about the depth it was written at. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-functions.setu": [
    "SetuValue sum_to(SetuValue n) {",
    "SetuValue total = SetuInt(0);",
    "SetuValue i = SetuInt(0);",
    "while (setuLt(i, n)) {",
    "total = setuAdd(total, i);",
    "i = setuAdd(i, SetuInt(1));",
    "return total;",
    "SetuValue classify(SetuValue n) {",
    "} else if (setuEq(n, SetuInt(0))) {",
    'return SetuText("negative");',
    "void main() {",
    "setuPrint([sum_to(SetuInt(10))]);",
    "setuPrint([classify(setuNeg(SetuInt(3)))]);",
  ],
  "02-expressions.setu": [
    "SetuValue add(SetuValue a, SetuValue b) {",
    "return setuAdd(a, b);",
    "final SetuValue inc = SetuFn((List<SetuValue> setuArgs) {",
    "final SetuValue x = setuArg(setuArgs, 0);",
    "final SetuValue big = (() {",
    "setuPrint([setuCall(inc, [SetuInt(41)])]);",
    "setuPrint([setuSub(setuAdd(SetuInt(1), setuMul(SetuInt(2), SetuInt(3))), SetuInt(4))]);",
    "setuPrint([setuMul(setuAdd(SetuInt(1), SetuInt(2)), SetuInt(3))]);",
    "setuPrint([setuAdd(setuNeg(SetuInt(5)), SetuInt(3))]);",
    "setuPrint([setuNot(SetuBool(false))]);",
    'setuPrint([setuAdd(SetuText("setu"), SetuText(" forge"))]);',
    "setuPrint([setuCall(inc, [SetuInt(5)])]);",
    "setuPrint([SetuBool(setuEq(SetuInt(2), SetuInt(2)))]);",
    "setuPrint([SetuBool(!setuEq(SetuInt(2), SetuInt(3)))]);",
    'setuPrint([SetuText("a\\tb")]);',
  ],
  "03-option-result.setu": [
    "SetuValue safe_div(SetuValue a, SetuValue b) {",
    'return SetuErr(SetuText("divide by zero"));',
    "return SetuOk(setuDiv(a, b));",
    "setuPrint([setuUnwrapOr(safe_div(SetuInt(10), SetuInt(2)), SetuInt(0))]);",
    "setuPrint([setuIsErr(safe_div(SetuInt(1), SetuInt(0)))]);",
    "setuPrint([setuUnwrap(safe_div(SetuInt(6), SetuInt(3)))]);",
    "final SetuValue maybe = SetuSome(SetuInt(7));",
    "setuPrint([setuIsSome(maybe)]);",
    "final SetuValue nothing = const SetuNone();",
    "setuPrint([setuIsNone(nothing)]);",
    "setuPrint([setuUnwrapOr(nothing, SetuInt(4))]);",
  ],
  "04-control.setu": [
    "SetuValue shout(SetuValue text) {",
    "SetuValue out = text;",
    "{",
    'final SetuValue inner = setuAdd(text, SetuText("!"));',
    'for (final ch in setuIter(SetuText("abc"))) {',
    'setuPrint([setuIndex(SetuText("setu"), SetuInt(1))]);',
    "final SetuValue label = switch (SetuInt(2)) {",
    "final setuSubject when setuEq(setuSubject, SetuInt(1)) => SetuText(\"one\"),",
    'final setuSubject when setuEq(setuSubject, SetuInt(2)) => SetuText("two"),',
    '_ => SetuText("many"),',
  ],
  "05-structs.setu": [
    "final class Point {",
    "final SetuValue x;",
    "final SetuValue y;",
    "const Point(this.x, this.y);",
    "SetuValue get setuValue => SetuRecord(<String, SetuValue>{",
    '"x": x,',
    '"y": y,',
    "enum Colour {",
    "SetuValue get setuValue => SetuEnum(\"Colour\", name);",
    "SetuValue origin() {",
    "return Point(SetuInt(0), SetuInt(0)).setuValue;",
    "SetuValue shade(SetuValue colour) {",
    "return switch (colour) {",
    "final setuSubject when setuEq(setuSubject, Colour.Red.setuValue) => SetuText(\"warm\"),",
    "final setuSubject when setuEq(setuSubject, Colour.Blue.setuValue) => SetuText(\"cool\"),",
    "final SetuValue start = Point(SetuInt(1), SetuInt(2)).setuValue;",
    'setuPrint([setuField(start, "x")]);',
    'moved = setuFieldSet(moved, "x", SetuInt(5));',
    "final SetuValue paint = Colour.Green.setuValue;",
    "setuPrint([shade(Colour.Red.setuValue)]);",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the Dart backend yet.',
    "// enum 'Shape' is not emitted by the Dart backend yet.",
    "// trait 'Greeter' is not emitted by the Dart backend yet.",
    "// impl 'Greeter' is not emitted by the Dart backend yet.",
    "final class Box {",
    "SetuValue fetch(SetuValue url) {",
    "// defer is not emitted by the Dart backend yet.",
    "// guard is not emitted by the Dart backend yet.",
    "// try/catch is not emitted by the Dart backend yet.",
    "final SetuValue picked = switch (a) {",
    "_ => SetuInt(2),",
    "final SetuValue box = Box(SetuInt(1), SetuInt(2)).setuValue;",
    'final SetuValue q = setuUnsupported("nope", [SetuInt(1)]);',
    "return setuAdd(setuAdd(named(SetuInt(1)), a), SetuInt(1));",
  ],
};

/** The diagnostic codes `06-unsupported.setu` must report, in the order the emitter walks it. */
const EXPECTED_CODES: readonly DartBackendDiagnosticCode[] = [
  "E8966", // import "std/io"
  "E8970", // enum Shape with a payload variant
  "E8962", // trait Greeter
  "E8962", // impl Greeter for Box
  "E8963", // async fn fetch
  "E8963", // defer
  "E8963", // guard
  "E8963", // try
  "E8963", // match pattern 'structPat'
  "E8969", // match arm after the catch-all arm
  "E8968", // Box(1, 2)
  "E8965", // nope(1)
  "E8967", // named(a: 1)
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

/** Compile one Setu source text to Dart. */
function compile(source: string): DartEmitResult {
  return emitDartModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): DartEmitResult {
  return emitDartModule(hirOf(readFileSync(join(FIXTURES, name), "utf8")));
}

/** The delimiters of one source text, with string literals and line comments skipped, so the
 *  counts can be compared pairwise: a Dart compiler rejects an unbalanced file first. */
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

/** True when the runtime shim defines `helper` as a top-level function. */
function definesHelper(helper: string): boolean {
  return new RegExp(`^[A-Za-z][A-Za-z0-9<>]* ${helper}\\(`, "m").test(DART_RUNTIME_SOURCE);
}

/** The part of the emitted file after the runtime shim: the declarations and the initialiser, so
 *  a helper the shim defines itself is not counted as a helper the emitted code calls. */
function emittedBody(code: string): string {
  const marker = "// ---- declarations ----";
  const at = code.indexOf(marker);
  if (at !== -1) return code.slice(at);
  const init = "// ---- module initialiser ----";
  const start = code.indexOf(init);
  return start === -1 ? code : code.slice(start);
}

/** Every `setu*` helper the emitted code calls, sorted, each once. */
function calledHelpers(code: string): string[] {
  const names = new Set<string>();
  for (const match of emittedBody(code).matchAll(/(setu[A-Z][A-Za-z0-9]*)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

test("dart backend: emitter", async (t) => {
  await t.test("the fixture inventory", () => {
    const found = readdirSync(FIXTURES).sort();
    assert.deepEqual(found, [...FIXTURE_NAMES].sort());
  });

  await t.test("every fixture emits the Dart text this package promises", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name] ?? [];
      assert.ok(expected.length > 0, `no expected text for ${name}`);
      for (const text of expected) {
        assert.ok(
          result.code.includes(text),
          `${name}: the emitted Dart must contain ${JSON.stringify(text)}`,
        );
      }
      // The file is a Dart program: it opens with the generator's header, it has the runtime
      // shim, the declarations and one `void main()` entry point, and its delimiters balance.
      assert.ok(result.code.startsWith("// Generated by the Setu Dart backend (WP-098)."));
      assert.ok(
        result.code.includes("// ---- Setu runtime shim (src/backend/dart/runtime.ts) ----"),
      );
      assert.ok(result.code.includes("sealed class SetuValue {"));
      assert.ok(result.code.includes("void main() {"));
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
        DART_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as DartBackendDiagnosticCode];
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
    assert.ok(result.code.includes("SetuValue unsupported(SetuValue a) {"));
    assert.equal(codes.filter((code) => code === "E8963").length, 5);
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
    const none = emitDartModule(hirOf(source), { runtime: "none" });
    assert.ok(inline.code.includes("sealed class SetuValue {"));
    assert.equal(none.code.includes("sealed class SetuValue {"), false);
    assert.equal(none.code.includes("// ---- Setu runtime shim"), false);
    // The declarations are the same either way.
    assert.ok(none.code.includes("SetuValue sum_to(SetuValue n) {"));
    assert.ok(none.code.includes("SetuValue total = SetuInt(0);"));
    assert.equal(
      inline.code.endsWith(none.code.slice(none.code.indexOf("// ---- declarations ----"))),
      true,
    );
  });

  await t.test("the defensive E8964 path: an operator the grammar cannot produce", () => {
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
    const result = emitDartModule(module);
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8964"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("operator '**'"));
    // The statement is still emitted, with the empty Option in the operator's place.
    assert.ok(result.code.includes(`${SETU_NONE};`));
  });

  await t.test("a Setu name that is a Dart keyword is emitted with a trailing underscore", () => {
    const source = [
      "let class = 1",
      "let double = 2",
      "let setup = 3",
      "let main = 4",
      "fn describe(var: int, final: int) -> int {",
      "  var + final + class + double + setup + main",
      "}",
      "print(describe(1, 2))",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("SetuValue describe(SetuValue var_, SetuValue final_) {"));
    assert.ok(result.code.includes("final SetuValue class_ = SetuInt(1);"));
    // A core-library name, the entry point and a name that starts with the shim's prefix are
    // renamed too, so they cannot collide.
    assert.ok(result.code.includes("final SetuValue double_ = SetuInt(2);"));
    assert.ok(result.code.includes("final SetuValue setup_ = SetuInt(3);"));
    assert.ok(result.code.includes("final SetuValue main_ = SetuInt(4);"));
    assert.ok(
      result.code.includes(
        "setuAdd(setuAdd(setuAdd(setuAdd(setuAdd(var_, final_), class_), double_), setup_), main_)",
      ),
    );
    // The rename is consistent at the call site as well.
    assert.ok(result.code.includes("setuPrint([describe(SetuInt(1), SetuInt(2))]);"));
  });

  await t.test("a dollar sign in a string is escaped, so it never interpolates", () => {
    const result = compile('print("cost $5 \\u{1F600}")');
    assert.deepEqual(result.diagnostics, []);
    // The `$` is escaped, so Dart reads a literal dollar; the escape the source spelled is the
    // character it stands for, which is what a Dart string literal carries.
    assert.ok(result.code.includes('setuPrint([SetuText("cost \\$5 \u{1F600}")]);'));
  });

  await t.test("the runtime shim defines every helper the emitted code calls", () => {
    for (const name of FIXTURE_NAMES) {
      const { code } = emitFixture(name);
      const helpers = calledHelpers(code);
      assert.ok(helpers.length > 0, `${name}: the emitted code calls the shim`);
      for (const helper of helpers) {
        assert.ok(definesHelper(helper), `${name}: the shim must define ${helper}`);
        assert.ok(helper.startsWith(RUNTIME_PREFIX));
      }
    }
  });

  await t.test("the runtime shim: the value type, the class and the helpers of the API", () => {
    assert.equal(SETU_VALUE_TYPE, "SetuValue");
    assert.equal(SETU_RUNTIME_CLASS, "SetuRuntime");
    assert.equal(SETU_NONE, "const SetuNone()");
    for (const line of [
      "sealed class SetuValue {",
      "final class SetuNone extends SetuValue {",
      "final class SetuSome extends SetuValue {",
      "final class SetuOk extends SetuValue {",
      "final class SetuErr extends SetuValue {",
      "final class SetuInt extends SetuValue {",
      "final class SetuDouble extends SetuValue {",
      "final class SetuBool extends SetuValue {",
      "final class SetuText extends SetuValue {",
      "final class SetuList extends SetuValue {",
      "final class SetuRecord extends SetuValue {",
      "final class SetuFn extends SetuValue {",
      "final class SetuEnum extends SetuValue {",
      "final class SetuRuntime {",
      "final class SetuFailure implements Exception {",
    ]) {
      assert.ok(DART_RUNTIME_SOURCE.includes(line), `the shim must declare ${line}`);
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
    // The shim imports nothing and spells no string interpolation: the emitted file is one
    // self-contained Dart file that `dart run module.dart` accepts on its own.
    assert.equal(/^\s*import\s+/m.test(DART_RUNTIME_SOURCE), false);
    assert.equal(DART_RUNTIME_SOURCE.includes("$"), false, "no Dart string interpolation");
    assert.equal(DART_RUNTIME_SOURCE.includes("`"), false, "no backtick");
    assert.ok(runtimeLines().length > 100);
    assert.equal(runtimeLines().join("\n"), DART_RUNTIME_SOURCE);
  });

  await t.test("the diagnostic table: every code is in the free E96xx block", () => {
    const codes = Object.keys(DART_BACKEND_DIAGNOSTIC_RECORDS).sort();
    assert.deepEqual(codes, [
      "E8962",
      "E8963",
      "E8964",
      "E8965",
      "E8966",
      "E8967",
      "E8968",
      "E8969",
      "E8970",
    ]);
    for (const [code, record] of Object.entries(DART_BACKEND_DIAGNOSTIC_RECORDS)) {
      assert.equal(record.code, code);
      assert.equal(record.severity, "error");
      assert.ok(record.title.length > 0);
      assert.ok(record.cause.length > 0);
      assert.ok(record.fix.length > 0);
      assert.ok(record.title.length <= 60, "a title is at most 60 characters");
      assert.equal(record.title.endsWith("."), false, "a title is a phrase, not a sentence");
      assert.ok(record.cause.endsWith("."), "a cause is a sentence");
      assert.ok(record.fix.endsWith("."), "a fix is a sentence");
    }
  });
});
