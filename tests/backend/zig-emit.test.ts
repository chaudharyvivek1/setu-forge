/** WP-099 acceptance test — the Zig backend for expressions, statements and declarations.
 *
 * The fixtures live in `tests/fixtures/zig/`:
 *
 *   01-functions.setu      let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, closures (one that captures a binding), an
 *                          if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-control.setu        a nested block, a defer, a for loop over a text, indexing, a match over
 *                          literals
 *   05-structs.setu        a struct as a record builder, an enum as one constant per variant, and a
 *                          match over enum variants, which is a Zig switch
 *   06-unsupported.setu    what this package does not emit, one E88xx diagnostic each
 *
 * There is no Zig toolchain in the sandbox this package was written in, so this test does not
 * compile the emitted text. What it does check is everything `zig build-exe` would reject first:
 * balanced braces, brackets and parentheses, the runtime shim, the `pub fn main() void` entry
 * point, the declarations each fixture must emit, the exact text of the constructs the package
 * promises (the tagged union, the lifted closures, the switch over an enum, the record builder,
 * `defer`), the diagnostic table (every code a fixture reports is a record of
 * `ZIG_BACKEND_DIAGNOSTIC_RECORDS`, and the codes are in the free E88xx block), and that every
 * `setu*` helper the emitted declarations and initialiser call is defined by the runtime shim.
 * The summary of the work package records that gap.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: each fixture emits the Zig text this package promises, with the
 *      structure a Zig compiler would check first;
 *   3. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. the defensive E8803 path, which the current grammar cannot reach;
 *   6. name spelling: a Setu name that is a Zig keyword, a shim name or a shadowing local is
 *      renamed consistently, and a module constant is a global that `main` fills in;
 *   7. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitZigModule,
  ZIG_BACKEND_DIAGNOSTIC_RECORDS,
  type ZigBackendDiagnosticCode,
  type ZigEmitResult,
} from "../../src/backend/zig/emit.js";
import {
  RUNTIME_PREFIX,
  SETU_NONE,
  SETU_VALUE_TYPE,
  ZIG_RUNTIME_SOURCE,
  runtimeLines,
} from "../../src/backend/zig/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirBlock, HirModule, HirStmt } from "../../src/hir/hir.js";
import type { Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "zig");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-functions.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-control.setu",
  "05-structs.setu",
  "06-unsupported.setu",
];

/** The text each fixture's emitted Zig must contain. Every entry is a substring of one line of
 *  the emitted module: the leading indentation is left out so the assertion is about the text,
 *  not about the depth it was written at. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-functions.setu": [
    "fn sum_to(SetuValue n) SetuValue {",
    "var total: SetuValue = setuInt(0);",
    "var i: SetuValue = setuInt(0);",
    "while (setuLt(i, n)) {",
    "total = setuAdd(total, i);",
    "i = setuAdd(i, setuInt(1));",
    "return total;",
    "fn classify(SetuValue n) SetuValue {",
    "} else if (setuEq(n, setuInt(0))) {",
    'return setuText("negative");',
    "pub fn main() void {",
    "_ = setuPrint(&.{ sum_to(setuInt(10)) });",
    "_ = setuPrint(&.{ classify(setuNeg(setuInt(3))) });",
  ],
  "02-expressions.setu": [
    "fn add(SetuValue a, SetuValue b) SetuValue {",
    "return setuAdd(a, b);",
    "fn SetuClosure_1(env: []const SetuValue, args: []const SetuValue) SetuValue {",
    "const x = setuArg(args, 0);",
    "const factor = setuArg(env, 0);",
    "const inc: SetuValue = SetuLambda_1: {",
    "const setuFunction = setuFnValue(1, &.{}, &SetuClosure_1);",
    "const setuFunction = setuFnValue(1, setuEnv(&.{ factor }), &SetuClosure_2);",
    "const big: SetuValue = SetuIf_1: {",
    'break :SetuIf_1 setuText("big");',
    'break :SetuIf_1 setuText("small");',
    "_ = setuPrint(&.{ setuCall(inc, &.{ setuInt(41) }) });",
    "_ = setuPrint(&.{ setuCall(scale, &.{ setuInt(7) }) });",
    "_ = setuPrint(&.{ setuSub(setuAdd(setuInt(1), setuMul(setuInt(2), setuInt(3))), setuInt(4)) });",
    "_ = setuPrint(&.{ setuMul(setuAdd(setuInt(1), setuInt(2)), setuInt(3)) });",
    "_ = setuPrint(&.{ setuAdd(setuNeg(setuInt(5)), setuInt(3)) });",
    "_ = setuPrint(&.{ setuNot(setuBool(false)) });",
    '_ = setuPrint(&.{ setuAdd(setuText("setu"), setuText(" forge")) });',
    "_ = setuPrint(&.{ setuCall(inc, &.{ setuInt(5) }) });",
    "_ = setuPrint(&.{ setuAdd(twice(setuInt(2)), add(setuInt(1), setuInt(1))) });",
    "_ = setuPrint(&.{ setuBool(setuEq(setuInt(2), setuInt(2))) });",
    "_ = setuPrint(&.{ setuBool(!setuEq(setuInt(2), setuInt(3))) });",
    '_ = setuPrint(&.{ setuText("a\\tb") });',
  ],
  "03-option-result.setu": [
    "fn safe_div(SetuValue a, SetuValue b) SetuValue {",
    'return setuErr(setuText("divide by zero"));',
    "return setuOk(setuDiv(a, b));",
    "_ = setuPrint(&.{ setuUnwrapOr(safe_div(setuInt(10), setuInt(2)), setuInt(0)) });",
    "_ = setuPrint(&.{ setuIsErr(safe_div(setuInt(1), setuInt(0))) });",
    "_ = setuPrint(&.{ setuUnwrap(safe_div(setuInt(6), setuInt(3))) });",
    "const maybe: SetuValue = setuSome(setuInt(7));",
    "_ = setuPrint(&.{ setuIsSome(maybe) });",
    "const nothing: SetuValue = setuNone;",
    "_ = setuPrint(&.{ setuIsNone(nothing) });",
    "_ = setuPrint(&.{ setuUnwrapOr(nothing, setuInt(4)) });",
  ],
  "04-control.setu": [
    "fn shout(SetuValue text) SetuValue {",
    "defer {",
    '_ = setuPrint(&.{ setuText("shouted") });',
    "var out: SetuValue = text;",
    'const inner: SetuValue = setuAdd(text, setuText("!"));',
    'var setuIter_1 = setuIter(setuText("abc"));',
    "while (setuIter_1.next()) |ch| {",
    '_ = setuPrint(&.{ setuIndex(setuText("setu"), setuInt(1)) });',
    "const label: SetuValue = SetuMatch_1: {",
    "const setuSubject = setuInt(2);",
    'if (setuEq(setuSubject, setuInt(1))) break :SetuMatch_1 setuText("one");',
    'break :SetuMatch_1 setuText("many");',
  ],
  "05-structs.setu": [
    "// struct Point { x, y }",
    "fn SetuStruct_Point(SetuValue x, SetuValue y) SetuValue {",
    "return setuRecord(&.{",
    '.{ .name = "x", .value = x },',
    '.{ .name = "y", .value = y },',
    "// enum Colour { Red, Green, Blue }",
    'const SetuVariant_Colour_Red: SetuValue = setuVariant("Colour", "Red", 0);',
    'const SetuVariant_Colour_Blue: SetuValue = setuVariant("Colour", "Blue", 2);',
    "fn shade(SetuValue colour) SetuValue {",
    "switch (setuVariantCode(setuSubject)) {",
    '0 => break :SetuMatch_1 setuText("warm"),',
    '2 => break :SetuMatch_1 setuText("cool"),',
    'else => break :SetuMatch_1 setuText("plain"),',
    "const start: SetuValue = SetuStruct_Point(setuInt(1), setuInt(2));",
    '_ = setuPrint(&.{ setuField(start, "x") });',
    'moved = setuFieldSet(moved, "x", setuInt(5));',
    "const paint: SetuValue = SetuVariant_Colour_Green;",
    "_ = setuPrint(&.{ shade(SetuVariant_Colour_Red) });",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the Zig backend yet.',
    "// enum 'Shape' is not emitted by the Zig backend yet.",
    "// trait 'Greeter' is not emitted by the Zig backend yet.",
    "// impl 'Greeter' is not emitted by the Zig backend yet.",
    "fn SetuStruct_Box(SetuValue value) SetuValue {",
    "fn fetch(SetuValue url) SetuValue {",
    "// guard is not emitted by the Zig backend yet.",
    "// try/catch is not emitted by the Zig backend yet.",
    "const picked: SetuValue = SetuMatch_1: {",
    "break :SetuMatch_1 setuInt(2);",
    "const box: SetuValue = SetuStruct_Box(setuInt(1), setuInt(2));",
    'const q: SetuValue = setuUnsupported("nope");',
    "return setuAdd(setuAdd(named(setuInt(1)), a), setuInt(1));",
  ],
};

/** The diagnostic codes `06-unsupported.setu` must report, in the order the emitter walks it. */
const EXPECTED_CODES: readonly ZigBackendDiagnosticCode[] = [
  "E8805", // import "std/io"
  "E8809", // enum Shape with a payload variant
  "E8801", // trait Greeter
  "E8801", // impl Greeter for Box
  "E8802", // async fn fetch
  "E8802", // guard
  "E8802", // try
  "E8802", // match pattern 'structPat'
  "E8808", // match arm after the catch-all arm
  "E8807", // Box(1, 2)
  "E8804", // nope(1)
  "E8806", // named(a: 1)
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

/** Compile one Setu source text to Zig. */
function compile(source: string): ZigEmitResult {
  return emitZigModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): ZigEmitResult {
  return emitZigModule(hirOf(readFileSync(join(FIXTURES, name), "utf8")));
}

/** The delimiters of one source text, with string literals and line comments skipped, so the
 *  counts can be compared pairwise: a Zig compiler rejects an unbalanced file first. */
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
  return new RegExp(`^fn ${helper}\\(`, "m").test(ZIG_RUNTIME_SOURCE);
}

/** The part of the emitted file after the runtime shim: the declarations, the constants, the
 *  lifted closures and the entry point, so a helper the shim defines itself is not counted as a
 *  helper the emitted code calls. */
function emittedBody(code: string): string {
  const marker = "// ---- declarations ----";
  const at = code.indexOf(marker);
  if (at !== -1) return code.slice(at);
  const init = "pub fn main() void {";
  const start = code.indexOf(init);
  return start === -1 ? code : code.slice(start);
}

/** Every `setu*` helper the emitted code calls, sorted, each once. A generated name of the
 *  emitted module starts with `Setu`, not `setu`, so it is never counted here. */
function calledHelpers(code: string): string[] {
  const names = new Set<string>();
  for (const match of emittedBody(code).matchAll(/(setu[A-Z][A-Za-z0-9]*)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return [...names].sort();
}

test("zig backend: emitter", async (t) => {
  await t.test("the fixture inventory", () => {
    const found = readdirSync(FIXTURES).sort();
    assert.deepEqual(found, [...FIXTURE_NAMES].sort());
  });

  await t.test("every fixture emits the Zig text this package promises", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name] ?? [];
      assert.ok(expected.length > 0, `no expected text for ${name}`);
      for (const text of expected) {
        assert.ok(
          result.code.includes(text),
          `${name}: the emitted Zig must contain ${JSON.stringify(text)}`,
        );
      }
      // The file is a Zig program: it opens with the generator's header and `std`, it has the
      // runtime shim with the tagged union, the declarations and one `pub fn main() void` entry
      // point, and its delimiters balance.
      assert.ok(result.code.startsWith("// Generated by the Setu Zig backend (WP-099)."));
      assert.ok(result.code.includes('const std = @import("std");'));
      assert.ok(
        result.code.includes("// ---- Setu runtime shim (src/backend/zig/runtime.ts) ----"),
      );
      assert.ok(result.code.includes("const SetuValue = union(enum) {"));
      assert.ok(result.code.includes("pub fn main() void {"));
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
      const record = ZIG_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as ZigBackendDiagnosticCode];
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
    assert.ok(result.code.includes("fn unsupported(SetuValue a) SetuValue {"));
    assert.equal(codes.filter((code) => code === "E8802").length, 4);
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
    const none = emitZigModule(hirOf(source), { runtime: "none" });
    assert.ok(inline.code.includes("const SetuValue = union(enum) {"));
    assert.equal(none.code.includes("const SetuValue = union(enum) {"), false);
    assert.equal(none.code.includes("// ---- Setu runtime shim"), false);
    // The declarations are the same either way.
    assert.ok(none.code.includes("fn sum_to(SetuValue n) SetuValue {"));
    assert.ok(none.code.includes("var total: SetuValue = setuInt(0);"));
    assert.equal(
      inline.code.endsWith(none.code.slice(none.code.indexOf("// ---- declarations ----"))),
      true,
    );
  });

  await t.test("the defensive E8803 path: an operator the grammar cannot produce", () => {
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
    const result = emitZigModule(module);
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8803"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("operator '**'"));
    // The statement is still emitted, with the empty Option in the operator's place.
    assert.ok(result.code.includes(`_ = ${SETU_NONE};`));
  });

  await t.test("a Setu name that is a Zig keyword is emitted with a trailing underscore", () => {
    const source = [
      "let switch = 1",
      "let var = 2",
      "let setup = 3",
      "let main = 4",
      "fn describe(test: int, comptime: int) -> int {",
      "  test + comptime + switch + var + setup + main",
      "}",
      "print(describe(1, 2))",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("fn describe(SetuValue test_, SetuValue comptime_) SetuValue {"));
    assert.ok(result.code.includes("const switch_: SetuValue = setuInt(1);"));
    assert.ok(result.code.includes("const var_: SetuValue = setuInt(2);"));
    // A name that starts with the shim's prefix and the entry point are renamed too, so they
    // cannot collide.
    assert.ok(result.code.includes("const setup_: SetuValue = setuInt(3);"));
    assert.ok(result.code.includes("const main_: SetuValue = setuInt(4);"));
    assert.ok(
      result.code.includes(
        "setuAdd(setuAdd(setuAdd(setuAdd(setuAdd(test_, comptime_), switch_), var_), setup_), main_)",
      ),
    );
    // The rename is consistent at the call site as well.
    assert.ok(result.code.includes("_ = setuPrint(&.{ describe(setuInt(1), setuInt(2)) });"));
  });

  await t.test("a shadowing local is renamed, and a module constant is a global", () => {
    const source = [
      "const limit = 10",
      "type Name = Text",
      "fn add(a: int, b: int) -> int {",
      "  a + b",
      "}",
      "let x = limit",
      "{",
      "  let x = 2",
      "  print(x)",
      "}",
      "print(x)",
      "print(add(1, 2))",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    // The module constant is a container-level `var` that `main` fills in, and the function reads
    // it by that name; the type alias is erased to the value type.
    assert.ok(result.code.includes("var SetuConst_limit: SetuValue = undefined;"));
    assert.ok(result.code.includes("SetuConst_limit = setuInt(10);"));
    assert.ok(result.code.includes("const x: SetuValue = SetuConst_limit;"));
    assert.ok(result.code.includes("const Name = SetuValue;"));
    // A local that would shadow a binding of an enclosing scope, or a module function, is renamed
    // with a numeric suffix at every use inside its scope, because Zig rejects a shadowing local.
    assert.ok(result.code.includes("const x_1: SetuValue = setuInt(2);"));
    assert.ok(result.code.includes("_ = setuPrint(&.{ x_1 });"));
    assert.ok(result.code.includes("_ = setuPrint(&.{ x });"));
  });

  await t.test("a string literal is re-encoded, and a binding is var only when assigned", () => {
    const result = compile('print("cost $5 \\u{1F600}")\nlet mut n = 1\nn += 1\nprint(n)');
    assert.deepEqual(result.diagnostics, []);
    // Zig has no string interpolation, so the dollar is literal; the escape the source spelled is
    // the character it stands for, which is what a Zig string literal carries.
    assert.ok(result.code.includes('setuText("cost $5 \u{1F600}")'));
    // A binding the rest of the block assigns is a `var`; one it never reads is marked as used.
    assert.ok(result.code.includes("var n: SetuValue = setuInt(1);"));
    assert.ok(result.code.includes("n = setuAdd(n, setuInt(1));"));
  });

  await t.test("a closure captures the bindings it reads, and nothing else", () => {
    const source = [
      "fn double(n: int) -> int {",
      "  n * 2",
      "}",
      "let factor = 3",
      "let scale = fn(x: int) { x * factor }",
      "let twice = double",
      "print(scale(7))",
      "print(twice(4))",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    // The closure's free variables are the environment, in order of first appearance.
    assert.ok(
      result.code.includes("fn SetuClosure_1(env: []const SetuValue, args: []const SetuValue) SetuValue {"),
    );
    assert.ok(result.code.includes("const factor = setuArg(env, 0);"));
    assert.ok(result.code.includes("const x = setuArg(args, 0);"));
    assert.ok(result.code.includes("return setuMul(x, factor);"));
    assert.ok(result.code.includes("setuFnValue(1, setuEnv(&.{ factor }), &SetuClosure_1)"));
    // A module function used as a value is a wrapper with the closure signature.
    assert.ok(
      result.code.includes("fn SetuWrap_double(env: []const SetuValue, args: []const SetuValue) SetuValue {"),
    );
    assert.ok(result.code.includes("return double(setuArg(args, 0));"));
    assert.ok(result.code.includes("setuFnValue(1, &.{}, &SetuWrap_double)"));
    // A call of a value that holds a closure goes through the shim.
    assert.ok(result.code.includes("setuCall(scale, &.{ setuInt(7) })"));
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
      // The empty Option is a constant of the shim, not a function.
      assert.ok(code.includes(SETU_NONE), `${name}: the emitted code names the empty Option`);
    }
  });

  await t.test("the runtime shim: the value type, the cursor and the helpers of the API", () => {
    assert.equal(SETU_VALUE_TYPE, "SetuValue");
    assert.equal(SETU_NONE, "setuNone");
    for (const line of [
      "const SetuValue = union(enum) {",
      "none: void,",
      "some: *SetuValue,",
      "ok: *SetuValue,",
      "err: *SetuValue,",
      "int: i64,",
      "double: f64,",
      "boolean: bool,",
      "text: []const u8,",
      "list: *SetuList,",
      "record: *SetuRecord,",
      "function: *SetuFn,",
      "variant: SetuVariant,",
      "const SetuList = struct {",
      "const SetuField = struct {",
      "const SetuRecord = struct {",
      "const SetuVariant = struct {",
      "const SetuFn = struct {",
      "const SetuIter = struct {",
      "const setuNone: SetuValue = SetuValue{ .none = {} };",
    ]) {
      assert.ok(ZIG_RUNTIME_SOURCE.includes(line), `the shim must declare ${line}`);
    }
    for (const helper of [
      "setuFail",
      "setuNew",
      "setuCopy",
      "setuTag",
      "setuInt",
      "setuDouble",
      "setuBool",
      "setuText",
      "setuSome",
      "setuOk",
      "setuErr",
      "setuListValue",
      "setuRecord",
      "setuVariant",
      "setuFnValue",
      "setuEnv",
      "setuArg",
      "setuVariantCode",
      "setuTruthy",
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
      "setuShow",
      "setuPrint",
      "setuCall",
      "setuUnsupported",
      "setuMethodCall",
      "setuNoMatch",
    ]) {
      assert.ok(definesHelper(helper), `the shim must define ${helper}`);
    }
    // The shim imports nothing (the emitter writes the file's one `@import` in its header) and
    // spells no template: the emitted file is one self-contained Zig file.
    assert.equal(ZIG_RUNTIME_SOURCE.includes("@import"), false, "the shim imports nothing");
    assert.equal(ZIG_RUNTIME_SOURCE.includes("`"), false, "no backtick");
    assert.equal(ZIG_RUNTIME_SOURCE.includes("$"), false, "no template placeholder");
    assert.ok(runtimeLines().length > 100);
    assert.equal(runtimeLines().join("\n"), ZIG_RUNTIME_SOURCE);
  });

  await t.test("the diagnostic table: every code is in the free E88xx block", () => {
    const codes = Object.keys(ZIG_BACKEND_DIAGNOSTIC_RECORDS).sort();
    assert.deepEqual(codes, [
      "E8801",
      "E8802",
      "E8803",
      "E8804",
      "E8805",
      "E8806",
      "E8807",
      "E8808",
      "E8809",
    ]);
    for (const [code, record] of Object.entries(ZIG_BACKEND_DIAGNOSTIC_RECORDS)) {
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
