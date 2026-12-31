/** WP-027 acceptance test — the JavaScript backend for types and the runtime shim.
 *
 * The point of the package is that emitted JavaScript *runs*: every runnable fixture is compiled
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitJsModule), written to a temporary `.mjs` file,
 * and executed with node; the test asserts the value it prints. The fixtures live in
 * `tests/fixtures/js-types/`:
 *
 *   01-structs.setu              struct -> factory over a plain record; field order, field
 *                                read and write, structural equality, printing
 *   02-enums.setu                enum with payload variants and unit variants -> tagged objects
 *   03-option-result-types.setu  Option/Result in a struct field, `??`, the new accessors,
 *                                structural equality of Option and Result values
 *   04-generics-alias.setu       generics erased, type aliases erased into comments
 *   05-unsupported.setu          what the types package does not emit, one E89xx diagnostic each
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, run the JavaScript under node and
 *      assert what it prints;
 *   3. the emitted text shape of a struct, an enum, a type alias and erased generics;
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the runtime shim: the helpers the emitted code calls are all there, and they behave;
 *   7. the value model: the tag of a struct, enum, Option and Result value is not a field.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitJsModule,
  JS_BACKEND_DIAGNOSTIC_RECORDS,
  type JsEmitResult,
} from "../../src/backend/js/emit.js";
import { JS_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/js/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js-types");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-structs.setu",
  "02-enums.setu",
  "03-option-result-types.setu",
  "04-generics-alias.setu",
  "05-unsupported.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-structs.setu": [
    "0",
    "0",
    "3",
    "true",
    "true",
    "Point { x: 1, y: 2 }",
    'Tag { label: "gold", weight: 3 }',
    "Point { x: 5, y: 2 }",
  ].join("\n"),
  "02-enums.setu": [
    "Circle(2.5)",
    "Rect(1.5, 2.5)",
    "Empty",
    "Circle",
    "[2.5]",
    "true",
    "false",
    "false",
    "true",
    "false",
    "true",
  ].join("\n"),
  "03-option-result-types.setu": [
    "ada",
    "Some(36)",
    "36",
    "one",
    "missing",
    "true",
    "false",
    "true",
    "Some(1)",
    "None",
    "Ok(3)",
    'Err("boom")',
    "true",
    "false",
    "divide by zero",
    "3",
  ].join("\n"),
  "04-generics-alias.setu": [
    "user u1",
    "42",
    'Box { value: "hi" }',
    "Left(7)",
    "Left",
    'Right("no")',
  ].join("\n"),
};

/** The text each fixture's emitted JavaScript must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-structs.setu": [
    "// struct Point { x: int, y: int }",
    'const Point = __setu.structType("Point", ["x", "y"]);',
    'const Tag = __setu.structType("Tag", ["label", "weight"]);',
    "function move(p, dx) {",
    "return Point(p.x + dx, p.y);",
    "const origin = Point(0, 0);",
    "print(origin.x);",
    "print(move(origin, 3).x);",
    "print(__setu.eq(Point(1, 2), Point(1, 2)));",
    "print(!__setu.eq(Point(1, 2), Point(1, 3)));",
    "p.x = 5;",
  ],
  "02-enums.setu": [
    "// enum Shape { Circle(float) | Rect(float, float) | Empty }",
    'const Shape = __setu.enumType("Shape", { Circle: 1, Rect: 2, Empty: 0 });',
    'const Color = __setu.enumType("Color", { Red: 0, Green: 0 });',
    "const circle = Shape.Circle(2.5);",
    "print(Shape.Rect(1.5, 2.5));",
    "print(circle.tag);",
    "print(circle.payload);",
  ],
  "03-option-result-types.setu": [
    "// struct Holder { name: string, age: Option[int] }",
    'const Holder = __setu.structType("Holder", ["name", "age"]);',
    "function find(id) {",
    "return __setu.some(\"one\");",
    "return __setu.none;",
    "function divide(a, b) {",
    'return __setu.err("divide by zero");',
    "return __setu.ok(a / b);",
    "print(__setu.unwrapOr(find(1), \"missing\"));",
    "print(__setu.unwrapOr(find(2), \"missing\"));",
    "print(__setu.eq(__setu.some(1), __setu.some(1)));",
    "print(__setu.unwrapErr(divide(1, 0)));",
    "print(__setu.unwrapOrElse(divide(9, 3), (n) => n + 1));",
  ],
  "04-generics-alias.setu": [
    "// type UserId = string — erased; a type alias is not a distinct type.",
    "// type MaybeInt = int? — erased; a type alias is not a distinct type.",
    "// struct Box[T] { value: T }",
    'const Box = __setu.structType("Box", ["value"]);',
    "// enum Either[L, R] { Left(L) | Right(R) }",
    'const Either = __setu.enumType("Either", { Left: 1, Right: 1 });',
    "function wrap(v) {",
    "return Box(v);",
    "function describe(id) {",
  ],
  "05-unsupported.setu": [
    "// trait 'Show' is not emitted by the JS backend yet.",
    'const Point = __setu.structType("Point", ["x", "y"]);',
    "// field '__type' of struct 'Weird' is a name the emitted JavaScript reserves.",
    'const Weird = __setu.structType("Weird", ["__type", "ok"]);',
    "// struct 'class' cannot be emitted: 'class' is reserved in the emitted JavaScript.",
    'const Shape = __setu.enumType("Shape", { Circle: 1, Empty: 0 });',
    // GAP-8 emits `match`: the match in `area` is an if-chain over the runtime's enum tag.
    "return (() => { const __setuMatch = s;",
    // An impl is emitted as methods on its target struct's prototype, after the declarations.
    "// impl Show for Point",
    '__setu.method(Point, "show", function (self) {',
  ],
};

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the fixture must lower to an HIR clean");
  return hir.hir;
}

/** Compile one source text to JavaScript. */
function compile(source: string): JsEmitResult {
  return emitJsModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): JsEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-types-"));

/** Write emitted JavaScript to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.mjs`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under node and return its standard output. */
function runModule(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

/** Compile a source text, run it and return what it prints, without the trailing newline. */
function runSource(name: string, source: string): string {
  const result = compile(source);
  assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
  return runModule(writeModule(name, result.code)).replace(/\n$/, "");
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("js backend: the types fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    assert.ok(FIXTURE_NAMES.includes(name), `${name} must be one of the fixtures`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("js backend: types and runtime shim", async (t) => {
  await t.test("the emitted JavaScript contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted JavaScript must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted JavaScript is a valid ES module", () => {
    for (const name of FIXTURE_NAMES) {
      const path = writeModule(name, emitFixture(name).code);
      // `node --check` parses the file with node's own parser and throws on a syntax error.
      execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
    }
  });

  await t.test("the emitted JavaScript runs and prints the expected value", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must compile with no diagnostic for the JavaScript to run`,
      );
      const path = writeModule(name, result.code);
      const output = runModule(path).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a struct field is the field, not the tag", () => {
    // `Object.keys` of a struct value is its field list: `__type` is not enumerable.
    const source = [
      "struct Point {",
      "  x: int",
      "  y: int",
      "}",
      "",
      "let p = Point(1, 2)",
      "print(p.x + p.y)",
      "print(p == Point(1, 2))",
      "",
    ].join("\n");
    assert.equal(runSource("struct-keys", source), "3\ntrue");
  });

  await t.test("an enum variant carries its enum, tag and payload", () => {
    const source = [
      "enum Shape {",
      "  Circle(float)",
      "  Empty",
      "}",
      "",
      "let s = Shape.Circle(2.5)",
      "print(s.tag)",
      "print(s.payload)",
      "print(s.enum)",
      "print(Shape.Empty.enum)",
      "",
    ].join("\n");
    assert.equal(runSource("enum-fields", source), "Circle\n[2.5]\nShape\nShape");
  });

  await t.test("a struct of another type with the same fields is not equal", () => {
    const source = [
      "struct Left {",
      "  v: int",
      "}",
      "",
      "struct Right {",
      "  v: int",
      "}",
      "",
      "print(Left(1) == Right(1))",
      "print(Left(1) == Left(1))",
      "print(1 == \"1\")",
      "",
    ].join("\n");
    assert.equal(runSource("struct-nominal", source), "false\ntrue\nfalse");
  });

  await t.test("a payload variant and a unit variant never compare equal", () => {
    const source = [
      "enum Shape {",
      "  Circle(float)",
      "  Empty",
      "}",
      "",
      "print(Shape.Circle(1.0) == Shape.Empty)",
      "print(Shape.Empty == Shape.Empty)",
      "print(Shape.Circle(1.0) != Shape.Circle(1.0))",
      "",
    ].join("\n");
    assert.equal(runSource("enum-equality", source), "false\ntrue\nfalse");
  });

  await t.test("the runtime shim's equality is structural, not by identity", () => {
    const source = [
      "struct Point {",
      "  x: int",
      "  y: int",
      "}",
      "",
      "let a = Point(1, 2)",
      "let b = Point(1, 2)",
      "print(a == b)",
      "print(a == Point(1, 3))",
      "print(Some(a) == Some(b))",
      "print(Ok(Point(1, 2)) == Ok(Point(1, 2)))",
      "",
    ].join("\n");
    assert.equal(runSource("structural-equality", source), "true\nfalse\ntrue\ntrue");
  });
});

// ---- 3. the emitted text shape -------------------------------------------------------------

test("js backend: a struct is a factory over a plain record", () => {
  const result = compile("struct Point {\n  x: int\n  y: int\n}\n\nlet p = Point(1, 2)\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("// struct Point { x: int, y: int }\n"));
  assert.ok(
    result.code.includes('const Point = __setu.structType("Point", ["x", "y"]);\n'),
    "the factory lists the fields in field order",
  );
  // The construction site is unchanged: the factory is called like the struct.
  assert.ok(result.code.includes("const p = Point(1, 2);"));
  // No class, no `new`: the plan's "object plus tag" for this target.
  assert.ok(!result.code.includes("class Point"));
  assert.ok(!result.code.includes("new Point"));
});

test("js backend: an enum is a namespace of tagged objects", () => {
  const result = compile("enum Shape {\n  Circle(float)\n  Rect(float, float)\n  Empty\n}\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("// enum Shape { Circle(float) | Rect(float, float) | Empty }\n"));
  assert.ok(
    result.code.includes('const Shape = __setu.enumType("Shape", { Circle: 1, Rect: 2, Empty: 0 });'),
    "the arity of each variant is its payload length, in variant order",
  );
  // A variant with a payload is a call, a unit variant is a value.
  const used = compile("enum Color {\n  Red\n}\n\nprint(Color.Red)\nprint(Color.Red == Color.Red)\n");
  assert.deepEqual(used.diagnostics, []);
  assert.ok(used.code.includes("print(Color.Red);"));
  assert.ok(used.code.includes("print(__setu.eq(Color.Red, Color.Red));"));
});

test("js backend: a type alias is erased into a comment", () => {
  const clean = compile("type UserId = string\n\ntype MaybeInt = int?\n");
  assert.deepEqual(clean.diagnostics, []);
  assert.ok(
    clean.code.includes(
      "// type UserId = string — erased; a type alias is not a distinct type.",
    ),
  );
  assert.ok(
    clean.code.includes(
      "// type MaybeInt = int? — erased; a type alias is not a distinct type.",
    ),
  );
  // An alias declares no JavaScript binding: nothing else is emitted for it.
  assert.ok(!clean.code.includes("const UserId"));
  assert.ok(!clean.code.includes("const MaybeInt"));
});

test("js backend: generics are erased from a struct, an enum and a function", () => {
  const result = compile(
    [
      "struct Box[T] {",
      "  value: T",
      "}",
      "",
      "enum Either[L, R] {",
      "  Left(L)",
      "  Right(R)",
      "}",
      "",
      "fn wrap[T](v: T) -> Box[T] {",
      "  return Box(v)",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("// struct Box[T] { value: T }"));
  assert.ok(result.code.includes('const Box = __setu.structType("Box", ["value"]);'));
  assert.ok(result.code.includes("// enum Either[L, R] { Left(L) | Right(R) }"));
  assert.ok(result.code.includes('const Either = __setu.enumType("Either", { Left: 1, Right: 1 });'));
  // The generic parameter list is gone from the emitted function.
  assert.ok(result.code.includes("function wrap(v) {\n  return Box(v);\n}"));
  assert.ok(!result.code.includes("<T>"));
  assert.ok(!result.code.includes("function wrap<"));
  assert.ok(!result.code.includes("const Box["));
  assert.ok(!result.code.includes("const Either["));
});

test("js backend: an Option or Result annotation is erased with its field", () => {
  const result = compile(
    [
      "struct Holder {",
      "  name: string",
      "  age: Option[int]",
      "  nick: string?",
      "}",
      "",
      "fn read(p: string) -> Result[string, IoError] {",
      "  return Ok(p)",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes("// struct Holder { name: string, age: Option[int], nick: string? }"),
    "the comment keeps the annotation as written",
  );
  assert.ok(
    result.code.includes('const Holder = __setu.structType("Holder", ["name", "age", "nick"]);'),
  );
  assert.ok(result.code.includes("function read(p) {"));
  assert.ok(!result.code.includes("Option[int] ="));
});

// ---- 4. determinism and options ------------------------------------------------------------

test("js backend: the types fixtures emit byte-identical text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("js backend: the runtime option covers the type helpers too", () => {
  const source = "struct Point {\n  x: int\n}\n\nprint(Point(1))\n";
  const inlined = emitJsModule(hirOf(source));
  for (const helper of ["structType", "enumType", "eq", "show"]) {
    assert.ok(inlined.code.includes(helper), `the inlined shim must define ${helper}`);
  }
  const bare = emitJsModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes("const __setu = (() => {"));
  assert.ok(!bare.code.includes("structType = "));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- declarations ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
  // A module with `runtime: "none"` still names the helpers it expects the caller to provide.
  assert.ok(bare.code.includes('const Point = __setu.structType("Point", ["x"]);'));
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("js backend: what the types package does not emit is reported, never dropped silently", () => {
  const result = emitFixture("05-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  // GAP-8 emits `match`, so the E8902 the match in `area` used to report is gone; the impl
  // block is emitted as prototype methods, so the E8901 it used to report is gone too. The
  // trait declaration still has no JavaScript form.
  assert.deepEqual(codes, ["E8901", "E8907", "E8908"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes('const Point = __setu.structType("Point", ["x", "y"]);'));
  assert.ok(result.code.includes("function area(s) {"));
  assert.ok(result.code.includes("print(p.x);"));
});

test("js backend: E8907 and E8908 have a record each and a stable cause", () => {
  for (const code of ["E8907", "E8908"] as const) {
    const record = JS_BACKEND_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.ok(record.title.length > 0);
    assert.ok(record.cause.length > 0);
    assert.ok(record.fix.length > 0);
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
  }
  // A reserved field name is reported where it is written.
  const field = compile("struct Weird {\n  __type: string\n}\n");
  assert.deepEqual(
    field.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8907"],
  );
  assert.ok(field.diagnostics[0]?.cause.includes("__type"));
  // A reserved variant name is reported too.
  const variant = compile("enum Odd {\n  __proto__\n  Ok\n}\n");
  assert.deepEqual(
    variant.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8907"],
  );
  // A type name JavaScript cannot bind is reported and left out as a comment.
  const named = compile("enum class {\n  A\n}\n");
  assert.deepEqual(
    named.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8908"],
  );
  assert.ok(named.code.includes("// enum 'class' cannot be emitted"));
  assert.ok(!named.code.includes("const class"));
});

test("js backend: a struct named after a binding of the emitted module is refused", () => {
  // `const print = ...` is emitted by the runtime shim, so a struct called `print` cannot bind.
  const result = compile("struct print {\n  x: int\n}\n");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8908"],
  );
  // The emitted module is still valid JavaScript.
  const path = writeModule("reserved-print", result.code);
  execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
  // `Some` is lowered to the runtime shim at every call site, so a struct called `Some` would be
  // mis-lowered: the backend reserves the Option and Result constructor names as type names too.
  for (const name of ["Some", "Ok", "Err", "None"]) {
    const clashing = compile(`struct ${name} {\n  x: int\n}\n`);
    assert.deepEqual(
      clashing.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8908"],
      `a struct named ${name} must be refused`,
    );
    assert.ok(!clashing.code.includes(`const ${name} =`));
  }
});

// ---- 6. the runtime shim -------------------------------------------------------------------

test("js backend: the runtime shim provides the type helpers the emitted code calls", () => {
  for (const helper of ["structType", "enumType", "eq", "show", "unwrapOrElse", "unwrapErr"]) {
    assert.ok(
      JS_RUNTIME_SOURCE.includes(helper),
      `the runtime shim must define ${helper}`,
    );
  }
  // The shim is valid JavaScript on its own, and the type helpers behave.
  const path = writeModule(
    "runtime-types",
    [
      JS_RUNTIME_SOURCE,
      "const Point = __setu.structType(\"Point\", [\"x\", \"y\"]);",
      "const Shape = __setu.enumType(\"Shape\", { Circle: 1, Empty: 0 });",
      "print(Point(1, 2));",
      "print(__setu.eq(Point(1, 2), Point(1, 2)));",
      "print(__setu.eq(Shape.Circle(1), Shape.Circle(1)));",
      "print(__setu.eq(Shape.Empty, Shape.Circle(1)));",
      "print(__setu.unwrapOrElse(__setu.none, () => 9));",
      "print(__setu.unwrapErr(__setu.err(\"bad\")));",
      "",
    ].join("\n"),
  );
  execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
  assert.equal(
    runModule(path),
    [
      "Point { x: 1, y: 2 }",
      "true",
      "true",
      "false",
      "9",
      "bad",
      "",
    ].join("\n"),
  );
});

test("js backend: the shim's equality does not confuse a value with another type", () => {
  const path = writeModule(
    "runtime-eq",
    [
      JS_RUNTIME_SOURCE,
      "const A = __setu.structType(\"A\", [\"v\"]);",
      "const B = __setu.structType(\"B\", [\"v\"]);",
      "const E1 = __setu.enumType(\"E1\", { X: 0 });",
      "const E2 = __setu.enumType(\"E2\", { X: 0 });",
      "print(__setu.eq(A(1), B(1)));",
      "print(__setu.eq(A(1), A(1)));",
      "print(__setu.eq(E1.X, E2.X));",
      "print(__setu.eq(__setu.some(1), __setu.ok(1)));",
      "print(__setu.eq([1, 2], [1, 2]));",
      "print(__setu.eq([1, 2], [1, 3]));",
      "print(__setu.eq(1, \"1\"));",
      "print(__setu.eq(__setu.NONE, __setu.NONE));",
      "",
    ].join("\n"),
  );
  assert.equal(
    runModule(path),
    ["false", "true", "false", "false", "true", "false", "false", "true", ""].join("\n"),
  );
});

test("js backend: the shim's print shows every value the type constructs build", () => {
  const path = writeModule(
    "runtime-show",
    [
      JS_RUNTIME_SOURCE,
      "const Point = __setu.structType(\"Point\", [\"x\", \"y\"]);",
      "const Unit = __setu.structType(\"Unit\", []);",
      "const Shape = __setu.enumType(\"Shape\", { Circle: 1, Rect: 2, Empty: 0 });",
      "print(Unit());",
      "print(Point(1, Point(2, 3)));",
      "print(Shape.Rect(1, \"a\"));",
      "print(__setu.some(\"x\"));",
      "print(__setu.ok(Shape.Empty));",
      "print(__setu.err(Point(0, 0)));",
      "print(\"plain\");",
      "print(7);",
      "print(true);",
      "print([1, [2, 3]]);",
      "",
    ].join("\n"),
  );
  assert.equal(
    runModule(path),
    [
      "Unit",
      "Point { x: 1, y: Point { x: 2, y: 3 } }",
      'Rect(1, "a")',
      'Some("x")',
      "Ok(Empty)",
      "Err(Point { x: 0, y: 0 })",
      "plain",
      "7",
      "true",
      "[1, [2, 3]]",
      "",
    ].join("\n"),
  );
});

test("js backend: the runtime namespace is one frozen object with the helpers named", () => {
  const path = writeModule(
    "runtime-names",
    [
      JS_RUNTIME_SOURCE,
      `print(Object.keys(${RUNTIME_NAME}).sort().join(","));`,
      `print(Object.isFrozen(${RUNTIME_NAME}));`,
      "",
    ].join("\n"),
  );
  const expected = [
    "NONE",
    // std.math (STD-005): the prelude's math functions, the shim's helpers for a prelude call
    // (`trunc` is integer division's truncation). They are in the namespace so that a Setu
    // `let Math = 1` cannot shadow them (audit findings B-01, B-07).
    "abs",
    "agent",
    "ceil",
    "cos",
    "enumType",
    "eq",
    "err",
    "expect",
    "floor",
    // Integer division and the remainder (audit finding B-06): the two helpers that trap on a
    // zero divisor, so `1 / 0` and `1 % 0` fail at run time on every target.
    "idiv",
    "index",
    "indexSet",
    "isErr",
    "isNone",
    "isOk",
    "isSome",
    "len",
    "list",
    "ln",
    "max",
    "method",
    "min",
    // The remainder of a division, which traps on a zero divisor (audit finding B-06).
    "mod",
    "none",
    "ok",
    "round",
    "show",
    "sin",
    "some",
    "sqrt",
    "structType",
    // the explicit numeric conversions (primitive-types.md): float(x) and int(x)
    "toFloat",
    "toInt",
    "trunc",
    "unwrap",
    "unwrapErr",
    "unwrapOr",
    "unwrapOrElse",
  ];
  // One line of keys (the test prints them comma-separated), then the frozen flag.
  assert.equal(runModule(path).trim(), `${expected.join(",")}\ntrue`);
});
