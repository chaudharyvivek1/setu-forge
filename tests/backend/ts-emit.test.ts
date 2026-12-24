/** WP-038 acceptance test — the TypeScript backend for expressions and statements.
 *
 * The point of the package is that the emitted TypeScript *is* TypeScript: it type-checks with
 * the TypeScript compiler the repository already depends on, and it runs. Every runnable fixture
 * is compiled (lex -> parse -> cst-to-ast -> lowerAst -> emitTsModule), type-checked in memory
 * with the TypeScript compiler API, transpiled to JavaScript with the same API and executed with
 * node; the test asserts the value it prints. The fixtures live in `tests/fixtures/ts/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls, typed functions
 *   02-expressions.setu    operator precedence, unary, a typed arrow, an if expression, a pipe
 *   03-option-result.setu  Some/None/Ok/Err, the accessors and the Option/Result annotations
 *   04-statements.setu     guard, a nested block, a for loop, indexing, throw/try/catch
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E89xx diagnostic each
 *   07-types.setu          structs, enums, type aliases, generics and the annotations the HIR
 *                          carries, all kept in the emitted TypeScript
 *   08-diagnostics.setu    what the target cannot express: trait, impl, reserved names, a bound
 *                          on a type parameter and a type application of the wrong arity
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, type-check the emitted TypeScript
 *      with the compiler API, run the JavaScript it compiles to under node and assert what it
 *      prints;
 *   3. the type annotations of 07, which are the point of this target;
 *   4. the string literals of 05, which are checked as text;
 *   5. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   6. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   7. the defensive E8954 path, which the current grammar cannot reach;
 *   8. the runtime shim: the helpers the emitted code calls are all there, and the shim itself
 *      type-checks on its own.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import {
  emitTsModule,
  TS_BACKEND_DIAGNOSTIC_RECORDS,
  type TsEmitResult,
} from "../../src/backend/ts/emit.js";
import { RUNTIME_NAME, TS_RUNTIME_SOURCE } from "../../src/backend/ts/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ts");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
  "07-types.setu",
  "08-diagnostics.setu",
];

/** The fixtures that compile with no diagnostic and therefore type-check and run. */
const RUNNABLE = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "07-types.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-arithmetic.setu": ["45", "negative", "zero", "positive"].join("\n"),
  "02-expressions.setu": ["5", "42", "big", "3", "9", "-2", "true", "setu forge", "6", "6"].join(
    "\n",
  ),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "9", "true"].join("\n"),
  "04-statements.setu": ["a", "b", "c", "6", "-1", "hi!", "e", "boom"].join("\n"),
  "05-strings.setu": "",
  "07-types.setu": [
    "3",
    "0",
    "Point { x: 0, y: 0 }",
    "true",
    "42",
    "user u1",
    "one",
    "missing",
    "Circle(2.5)",
    "Empty",
    "Circle",
    "Left",
    "true",
  ].join("\n"),
};

/** The text each fixture's emitted TypeScript must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "function sum_to(n: number): number {",
    "let total = 0;",
    "while (i < n) {",
    "total += i;",
    "if (n < 0) {",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "} else if (__setu.eq(n, 0)) {",
    'return "negative";',
    "function classify(n: number): string {",
  ],
  "02-expressions.setu": [
    "function add(a: number, b: number): number {",
    "const inc: (p0: number) => number = (x: number) => x + 1;",
    'const big = add(1, 2) > 2 ? "big" : "small";',
    "print(1 + 2 * 3 - 4);",
    "print((1 + 2) * 3);",
    "print(-5 + 3);",
    "print(!false);",
    'print("setu" + " forge");',
    "print(inc(5));",
  ],
  "03-option-result.setu": [
    "function safe_div(a: number, b: number): Result<number, string> {",
    'return __setu.err("divide by zero");',
    "return __setu.ok(a / b);",
    "print(__setu.unwrapOr(safe_div(10, 2), 0));",
    "print(__setu.isErr(safe_div(1, 0)));",
    "print(__setu.unwrap(safe_div(6, 3)));",
    "const maybe: Option<number> = __setu.some(7);",
    "const nothing: Option<number> = __setu.none;",
  ],
  "04-statements.setu": [
    "if (!(n > 0)) {",
    'for (const ch of "abc") {',
    "let out = text;",
    '  {\n    const inner = text + "!";',
    'print(__setu.index("setu", 1));',
    "} catch (err) {",
    'throw "boom";',
  ],
  "05-strings.setu": [
    'const raw = "a\\\\b";',
    "const banner = `",
    "const b = 97;",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the TS backend yet.',
    "// trait 'Show' is not emitted by the TS backend yet.",
    'const Point = __setu.structType("Point", ["x", "y"]) as (x: number, y: number) => Point;',
    'const named = call(1, "x");',
    "// defer is not emitted by the TS backend yet.",
    "const picked = (undefined as never);",
    "return a + 1;",
  ],
  "07-types.setu": [
    "interface Point {\n  x: number;\n  y: number;\n}",
    'const Point = __setu.structType("Point", ["x", "y"]) as (x: number, y: number) => Point;',
    "interface Box<T> {\n  value: T;\n}",
    'const Box = __setu.structType("Box", ["value"]) as <T>(value: T) => Box<T>;',
    'type Shape = { readonly tag: "Circle"; readonly payload: readonly [number] } | { readonly tag: "Rect"; readonly payload: readonly [number, number] } | { readonly tag: "Empty"; readonly payload: readonly [] };',
    'const Shape = __setu.enumType("Shape", { Circle: 1, Rect: 2, Empty: 0 }) as {',
    "  readonly Circle: (a0: number) => Shape;",
    "  readonly Rect: (a0: number, a1: number) => Shape;",
    "  readonly Empty: Shape;",
    'type Either<L, R> = { readonly tag: "Left"; readonly payload: readonly [L] } | { readonly tag: "Right"; readonly payload: readonly [R] };',
    "  readonly Left: <L, R>(a0: L) => Either<L, R>;",
    "type UserId = string;",
    "type MaybeInt = Option<number>;",
    "type Names = Array<string>;",
    "type Handler = (p0: number) => boolean;",
    "function move(p: Point, dx: number): Point {",
    "function wrap<T>(v: T): Box<T> {",
    "function describe(id: UserId): string {",
    "function find(id: number): Option<string> {",
    "const h: Handler = (n: number) => n > 0;",
  ],
  "08-diagnostics.setu": [
    "// impl 'Show' is not emitted by the TS backend yet.",
    "// field '__type' of struct 'Weird' is a name the emitted TypeScript reserves.",
    "// struct 'class' cannot be emitted: 'class' is reserved in the emitted TypeScript.",
    "interface Bag<T> {",
    "function wide(p: unknown): number {",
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

/** Compile one source text to TypeScript. */
function compile(source: string): TsEmitResult {
  return emitTsModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): TsEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-ts-emit-"));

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

/** The compiler options the emitted TypeScript is checked with: the repository's own strict
 *  flags (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) on a modern target,
 *  with the default library set (which includes the DOM `print`, shadowed by the module's own). */
const CHECK_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
};

/** Type-check one emitted module with the TypeScript compiler API and return its diagnostics as
 *  text. The module is served from memory, at a path inside `dist/` so that the compiler finds
 *  the repository's `node_modules` for the default library and for `@types/node`. */
function typeCheck(name: string, code: string): string[] {
  const fileName = join(here, `${name.replace(/\.setu$/, "")}.check.ts`);
  const host = ts.createCompilerHost(CHECK_OPTIONS, true);
  const baseGetSourceFile = host.getSourceFile.bind(host);
  const baseReadFile = host.readFile.bind(host);
  const baseFileExists = host.fileExists.bind(host);
  host.getSourceFile = (requested, languageVersion, onError, shouldCreate) =>
    requested === fileName
      ? ts.createSourceFile(fileName, code, languageVersion, true)
      : baseGetSourceFile(requested, languageVersion, onError, shouldCreate);
  host.readFile = (requested) => (requested === fileName ? code : baseReadFile(requested));
  host.fileExists = (requested) => (requested === fileName ? true : baseFileExists(requested));
  const program = ts.createProgram([fileName], CHECK_OPTIONS, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const where = diagnostic.file === undefined ? "" : `${diagnostic.file.fileName}: `;
    return `${where}${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  });
}

/** The JavaScript the emitted TypeScript compiles to, through the TypeScript compiler API. */
function toJavaScript(name: string, code: string): string {
  return ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    fileName: name.replace(/\.setu$/, ".ts"),
  }).outputText;
}

/** Every node of an HIR module, in a stable order (the node, then its children). */
function hirNodes(root: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("ts backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    assert.ok(RUNNABLE.includes(name), `${name} must be one of the runnable fixtures`);
  }
  for (const name of RUNNABLE) {
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have expected output`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("typescript backend: expressions and statements", async (t) => {
  await t.test("the emitted TypeScript contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted TypeScript must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted TypeScript type-checks with tsc", () => {
    for (const name of RUNNABLE) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      assert.deepEqual(typeCheck(name, result.code), [], `${name} must type-check clean`);
    }
  });

  await t.test("the type check is real: a type error in the emitted text is reported", () => {
    const result = emitFixture("01-arithmetic.setu");
    const broken = result.code.replace("return total;", 'return "total";');
    assert.notEqual(broken, result.code, "the fixture must contain the line the test breaks");
    const diagnostics = typeCheck("broken", broken);
    assert.ok(diagnostics.length > 0, "the compiler must reject a wrongly typed return");
    assert.ok(
      diagnostics.some((text) => text.includes("not assignable to type 'number'")),
      `the diagnostic must name the type mismatch, got ${JSON.stringify(diagnostics)}`,
    );
  });

  await t.test("the emitted TypeScript compiles and runs, printing the expected value", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      const path = writeModule(name, toJavaScript(name, result.code));
      const output = runModule(path).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a module with no top-level statements prints nothing", () => {
    const source = "fn answer() -> int {\n  42\n}\n";
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("function answer(): number {\n  return 42;\n}"));
    assert.deepEqual(typeCheck("no-init", result.code), []);
    const path = writeModule("no-init", toJavaScript("no-init", result.code));
    assert.equal(runModule(path), "");
  });

  await t.test("an exported function makes the module a module on its own", () => {
    const source = "pub fn answer() -> int {\n  42\n}\n";
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("export function answer(): number {"));
    assert.ok(!result.code.includes("export {};"), "an exporting module needs no export marker");
    assert.deepEqual(typeCheck("exported", result.code), []);
  });
});

// ---- 3. the type annotations ---------------------------------------------------------------

test("ts backend: the annotations the HIR carries are kept in the emitted text", () => {
  const result = emitFixture("07-types.setu");
  assert.deepEqual(result.diagnostics, []);
  // A struct is an interface plus a typed factory; the type and the value keep the same name.
  assert.ok(result.code.includes("interface Point {\n  x: number;\n  y: number;\n}"));
  assert.ok(
    result.code.includes('const Point = __setu.structType("Point", ["x", "y"]) as (x: number, y: number) => Point;'),
  );
  // Generics survive in the types and are erased in the values.
  assert.ok(result.code.includes("interface Box<T> {\n  value: T;\n}"));
  assert.ok(result.code.includes("as <T>(value: T) => Box<T>;"));
  assert.ok(result.code.includes("function wrap<T>(v: T): Box<T> {"));
  // An enum is a discriminated union type plus a typed namespace of tagged values.
  assert.ok(result.code.includes('type Shape = { readonly tag: "Circle"; readonly payload: readonly [number] }'));
  assert.ok(result.code.includes("  readonly Empty: Shape;"));
  assert.ok(result.code.includes("  readonly Left: <L, R>(a0: L) => Either<L, R>;"));
  // A type alias is a real `type` on this target, not a comment.
  assert.ok(result.code.includes("type UserId = string;"));
  assert.ok(result.code.includes("type MaybeInt = Option<number>;"));
  assert.ok(result.code.includes("type Names = Array<string>;"));
  assert.ok(result.code.includes("type Handler = (p0: number) => boolean;"));
  // A `let` annotation is kept, and a place the source left to inference gets none.
  assert.ok(result.code.includes("const h: Handler = (n: number) => n > 0;"));
  assert.ok(result.code.includes("const origin = Point(0, 0);"));
});

test("ts backend: every Setu type is written as its TypeScript type", () => {
  const source = [
    "fn prims(a: int, b: float, c: string, d: bool, e: bytes, f: unit) -> unit {",
    "  print(a)",
    "}",
    "",
    "fn opt(x: int?) -> Option[int] {",
    "  return x",
    "}",
    "",
    "fn either(x: int | string) -> Result[int, string] {",
    "  return Ok(1)",
    "}",
    "",
    "fn takes(f: fn(int, string) -> bool) -> fn(int) -> bool {",
    "  return fn(n: int) { f(n, \"x\") }",
    "}",
    "",
  ].join("\n");
  const result = compile(source);
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes("function prims(a: number, b: number, c: string, d: boolean, e: number, f: void): void {"),
  );
  assert.ok(result.code.includes("function opt(x: Option<number>): Option<number> {"));
  assert.ok(result.code.includes("function either(x: number | string): Result<number, string> {"));
  assert.ok(result.code.includes("function takes(f: (p0: number, p1: string) => boolean): (p0: number) => boolean {"));
  // The emitted TypeScript is accepted by the compiler as it stands.
  assert.deepEqual(typeCheck("types", result.code), []);
});

// ---- 4. the string literals ----------------------------------------------------------------

test("ts backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string loses its `r` prefix and its raw escapes are decoded.
  assert.ok(result.code.includes('const raw = "a\\\\b";'));
  // A triple-quoted string becomes a template literal, content verbatim.
  assert.ok(result.code.includes("const banner = `\nline one\nline two\n`;"));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("const b = 97;"));
});

// ---- 5. determinism and options ------------------------------------------------------------

test("ts backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("ts backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitTsModule(hirOf(source));
  assert.ok(inlined.code.includes(`const ${RUNTIME_NAME} = (() => {`));
  assert.ok(inlined.code.includes("const print = (value: unknown): void =>"));
  const bare = emitTsModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes(`const ${RUNTIME_NAME} = (() => {`));
  assert.ok(!bare.code.includes("const print ="));
  assert.ok(bare.code.includes("print(1);"));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- module initialiser ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 6. diagnostics ------------------------------------------------------------------------

test("ts backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(codes, ["E8951", "E8952", "E8952", "E8953", "E8955", "E8956"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("function unsupported(a: number): number {"));
  assert.ok(result.code.includes("return a + 1;"));
});

test("ts backend: what the target cannot express is reported", () => {
  const result = emitFixture("08-diagnostics.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(codes, ["E8951", "E8951", "E8957", "E8958", "E8959", "E8960"]);
  const byCode = (code: string): string[] =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.code === code)
      .map((diagnostic) => diagnostic.cause);
  // The reserved field name keeps its declaration, the reserved type name does not.
  assert.ok(result.code.includes("  __type: string;"));
  assert.ok(!result.code.includes("interface class"));
  assert.ok(result.code.includes("// struct 'class' cannot be emitted"));
  // The bound is dropped, and said so: the parameter keeps its name.
  assert.ok(result.code.includes("interface Bag<T> {"));
  // A type application of the wrong arity becomes `unknown`, not invalid TypeScript.
  assert.ok(result.code.includes("function wide(p: unknown): number {"));
  assert.equal(byCode("E8959").length, 1);
  assert.match(byCode("E8959")[0] ?? "", /Option.*2 type argument/u);
});

test("ts backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(TS_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    // The wording rules of the diagnostic style guide (PROC-017).
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
    assert.ok(record.title.length <= 60, `${code}: the title is at most 60 characters`);
    assert.ok(record.cause.length <= 160, `${code}: the cause is at most 160 characters`);
    assert.ok(record.fix.length <= 160, `${code}: the fix is at most 160 characters`);
    assert.ok(record.cause.endsWith("."), `${code}: the cause ends with a period`);
    assert.ok(record.fix.endsWith("."), `${code}: the fix ends with a period`);
  }
});

// ---- 7. the defensive operator path --------------------------------------------------------

test("ts backend: an operator with no TypeScript mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitTsModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8954"],
  );
  assert.ok(result.code.includes("return (undefined as never);"));
});

// ---- 8. the runtime shim -------------------------------------------------------------------

test("ts backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "NONE",
    "some",
    "ok",
    "err",
    "isSome",
    "isNone",
    "isOk",
    "isErr",
    "unwrap",
    "unwrapOr",
    "unwrapOrElse",
    "unwrapErr",
    "expect",
    "structType",
    "enumType",
    "eq",
    "show",
    "index",
    "indexSet",
  ]) {
    assert.ok(
      TS_RUNTIME_SOURCE.includes(helper),
      `the runtime shim must define ${helper}`,
    );
  }
  // The shim is valid TypeScript on its own, and it runs. It is emitted into a module (the
  // emitter ends a module with `export {};` when it exports nothing), which is what lets its
  // `print` shadow the DOM library's `print(): void` global rather than collide with it.
  const source = `${TS_RUNTIME_SOURCE}\nprint(__setu.index("abc", 1));\nexport {};\n`;
  assert.deepEqual(typeCheck("runtime", source), [], "the shim must type-check on its own");
  const path = writeModule("runtime", toJavaScript("runtime", source));
  assert.equal(runModule(path), "b\n");
  // A bounds check really throws rather than returning undefined.
  const bad = writeModule(
    "runtime-bounds",
    toJavaScript(
      "runtime-bounds",
      `${TS_RUNTIME_SOURCE}\nprint(__setu.index("abc", 3));\nexport {};\n`,
    ),
  );
  assert.throws(
    () => runModule(bad),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(String((error as { stderr?: string }).stderr ?? ""), /RangeError/);
      return true;
    },
  );
});
