/** WP-039 acceptance test — the TypeScript backend's type emission and its tsc check.
 *
 * The package has two halves, and the test covers both.
 *
 * The first half is the type emission: a Setu type reaches the emitted TypeScript as the type
 * the plan's mapping names — a struct as an `interface` with typed fields and a typed factory, an
 * enum as a discriminated union `type` with a typed namespace, a type alias as a real `type`,
 * generic parameters kept in the types and erased in the values, a function signature with its
 * parameter and result types, and `Option`/`Result` as the runtime shim's own aliases. The point
 * is not that the text looks right: it is that the emitted module *type-checks*, so every
 * runnable fixture is emitted and then checked with `typeCheckTsSource`, and the JavaScript the
 * module compiles to is run under node and its output asserted.
 *
 * The second half is the check itself: `typeCheckTsSource` in `src/backend/ts/tscheck.ts` is the
 * reusable tsc check — the emitter's tests and a future CLI call it — and it reports the
 * TypeScript compiler's diagnostics in the compiler's own shape. The test asserts the mapping
 * (code, severity, title, cause, fix, byte span, line and column), that a clean module has none,
 * and that a deliberately wrong emitted type is reported.
 *
 * The fixtures live in `tests/fixtures/ts-types/`:
 *
 *   01-structs-types.setu       structs: primitives, Option, collections, a function type, a
 *                               nested struct, a generic struct
 *   02-enums-types.setu         enums: payload variants, unit variants, a generic enum, an
 *                               Option payload
 *   03-option-result-types.setu Option and Result in a signature, a field and an alias
 *   04-generics-aliases.setu    generic parameters, type aliases, union and function types
 *   05-async-types.setu         an async function's declared result type (Promise<T>)
 *   06-diagnostics.setu         the type-level diagnostics: E8958 and E8959
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: "typescript backend: type emission and tsc check";
 *   3. `emitTsType`: one HIR type rendered on its own, every type form of the mapping;
 *   4. the shape of a TypeScript diagnostic mapped to the compiler's;
 *   5. the type-level diagnostics, reported and never dropped;
 *   6. the names the emitted module's text refers to are reserved.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { emitTsModule, type TsEmitResult } from "../../src/backend/ts/emit.js";
import { TS_RUNTIME_SOURCE } from "../../src/backend/ts/runtime.js";
import {
  formatTypeCheckDiagnostic,
  typeCheckErrorCount,
  typeCheckTsSource,
  TS_CHECK_OPTIONS,
  type TsTypeCheckDiagnostic,
} from "../../src/backend/ts/tscheck.js";
import { emitTsType, TsTypeWriter, UNKNOWN_TYPE } from "../../src/backend/ts/types.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirFnType, HirModule, HirType, HirTypeOptional, HirTypeRef, HirTypeUnion } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ts-types");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-structs-types.setu",
  "02-enums-types.setu",
  "03-option-result-types.setu",
  "04-generics-aliases.setu",
  "05-async-types.setu",
  "06-diagnostics.setu",
];

/** The fixtures that emit with no diagnostic and therefore type-check and run. */
const RUNNABLE = [
  "01-structs-types.setu",
  "02-enums-types.setu",
  "03-option-result-types.setu",
  "04-generics-aliases.setu",
  "05-async-types.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-structs-types.setu": ["7", "alpha", "true", "false", "no note", "payload", "2"].join("\n"),
  "02-enums-types.setu": ["Circle", "Rect", "Empty", "Just", "Nothing", "Flag", "0"].join("\n"),
  "03-option-result-types.setu": ["5", "-1", "3", "true", "ok", "5", "8", "ok"].join("\n"),
  "04-generics-aliases.setu": ["1", "one", "true", "42", "u-1"].join("\n"),
  "05-async-types.setu": "true",
};

/** The text each fixture's emitted TypeScript must contain: the types of the mapping. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-structs-types.setu": [
    "interface Inner {\n  label: string;\n}",
    "interface Entry {\n  id: number;\n  ratio: number;\n  name: string;\n  live: boolean;\n  note: Option<string>;\n  inner: Inner;\n  run: (p0: number) => boolean;\n}",
    'const Entry = __setu.structType("Entry", ["id", "ratio", "name", "live", "note", "inner", "run"]) as (id: number, ratio: number, name: string, live: boolean, note: Option<string>, inner: Inner, run: (p0: number) => boolean) => Entry;',
    "interface Boxed<T> {\n  value: T;\n  count: number;\n}",
    "const Boxed = __setu.structType(\"Boxed\", [\"value\", \"count\"]) as <T>(value: T, count: number) => Boxed<T>;",
    "interface Archive {\n  tags: Array<string>;\n  index: Map<string, number>;\n  seen: Set<number>;\n}",
    "function make(id: number, label: string): Entry {",
  ],
  "02-enums-types.setu": [
    'type Shape = { readonly tag: "Circle"; readonly payload: readonly [number] } | { readonly tag: "Rect"; readonly payload: readonly [number, number] } | { readonly tag: "Empty"; readonly payload: readonly [] };',
    "  readonly Circle: (a0: number) => Shape;",
    "  readonly Rect: (a0: number, a1: number) => Shape;",
    "  readonly Empty: Shape;",
    'type Maybe<T> = { readonly tag: "Just"; readonly payload: readonly [T] } | { readonly tag: "Nothing"; readonly payload: readonly [] };',
    "  readonly Just: <T>(a0: T) => Maybe<T>;",
    "  readonly Nothing: Maybe<never>;",
    'type Tagged = { readonly tag: "Flag"; readonly payload: readonly [Option<string>] } | { readonly tag: "Plain"; readonly payload: readonly [] };',
    "function area(shape: Shape): number {",
  ],
  "03-option-result-types.setu": [
    "interface Outcome {\n  value: Result<number, string>;\n  maybe: Option<number>;\n}",
    "type Answer = Option<number>;",
    "type OutcomeAlias = Result<number, string>;",
    "function safe_div(a: number, b: number): Result<number, string> {",
    "function find(n: number): Answer {",
    "const maybe: Option<number> = __setu.some(5);",
    "const nothing: Option<number> = __setu.none;",
  ],
  "04-generics-aliases.setu": [
    "interface Pair<A, B> {\n  left: A;\n  right: B;\n}",
    "const Pair = __setu.structType(\"Pair\", [\"left\", \"right\"]) as <A, B>(left: A, right: B) => Pair<A, B>;",
    "type UserId = string;",
    "type Handler = (p0: number) => boolean;",
    "type Thunk = () => number;",
    "type Mapper = (p0: number) => (p0: number) => number;",
    "type Names = Array<string>;",
    "type Index = Map<string, number>;",
    "type Numbers = Set<number>;",
    "type Choice = number | string;",
    "type Nested = Array<Option<number>>;",
    "function identity<T>(value: T): T {",
    "function pair_of<A, B>(a: A, b: B): Pair<A, B> {",
    "function apply(h: Handler, n: number): boolean {",
  ],
  "05-async-types.setu": [
    "export async function fetch_count(url: string): Promise<number> {",
    "export async function fetch_nothing(): Promise<void> {",
    "export async function fetch_maybe(n: number): Promise<Option<number>> {",
    "export async function fetch_result(n: number): Promise<Result<number, string>> {",
    "export async function fetch_handler(): Promise<(p0: number) => number> {",
  ],
  "06-diagnostics.setu": [
    "// struct 'Map' cannot be emitted: 'Map' is reserved in the emitted TypeScript.",
    "// struct 'Record' cannot be emitted: 'Record' is reserved in the emitted TypeScript.",
    "// enum 'Promise' cannot be emitted: 'Promise' is reserved in the emitted TypeScript.",
    "// type alias 'Set' cannot be emitted: 'Set' is reserved in the emitted TypeScript.",
    "function wrong_arity(a: unknown, b: unknown, c: unknown): number {",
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

/** A fresh temporary directory for the modules the test runs. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-ts-types-"));

/** The JavaScript the emitted TypeScript compiles to, through the TypeScript compiler API. */
function toJavaScript(name: string, code: string): string {
  return ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    fileName: name.replace(/\.setu$/, ".ts"),
  }).outputText;
}

/** Write emitted JavaScript to the temporary directory and run it under node. */
function runModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.mjs`);
  writeFileSync(path, toJavaScript(name, code), "utf8");
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

/** One type reference, with no span: the spans do not matter to the type text. */
function typeRef(name: string, args: readonly HirType[] = []): HirTypeRef {
  return { kind: "typeRef", name, args, span: { start: 0, end: 0 } };
}

const INT = typeRef("int");
const STRING = typeRef("string");

/** `left | right`. */
function union(left: HirType, right: HirType): HirTypeUnion {
  return { kind: "typeUnion", left, right, span: { start: 0, end: 0 } };
}

/** `inner?`. */
function optional(inner: HirType): HirTypeOptional {
  return { kind: "typeOptional", inner, span: { start: 0, end: 0 } };
}

/** `fn(params) -> result`. */
function fnType(params: readonly HirType[], result: HirType): HirFnType {
  return { kind: "fnType", params, result, span: { start: 0, end: 0 } };
}

/** Every diagnostic of a check result as one text line each, for an assertion message. */
function texts(diagnostics: readonly TsTypeCheckDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => formatTypeCheckDiagnostic(diagnostic));
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("ts backend: the ts-types fixture inventory", () => {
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

test("typescript backend: type emission and tsc check", async (t) => {
  await t.test("every typed fixture emits TypeScript with no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      if (RUNNABLE.includes(name)) {
        assert.deepEqual(result.diagnostics, [], `${name} must emit with no diagnostic`);
      }
      assert.ok(result.code.length > 0, `${name} must emit text`);
    }
  });

  await t.test("the emitted TypeScript contains the expected type shapes", () => {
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

  await t.test("the emitted TypeScript type-checks clean with tsc", () => {
    for (const name of RUNNABLE) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      const diagnostics = typeCheckTsSource(result.code, { fileName: name.replace(/\.setu$/, ".ts") });
      assert.deepEqual(texts(diagnostics), [], `${name} must type-check clean`);
      assert.equal(typeCheckErrorCount(diagnostics), 0, `${name} must have no type error`);
    }
  });

  await t.test("the type check is real: a deliberately wrong emitted type is reported", () => {
    // Take a module that type-checks, and change the type of one struct field in the emitted
    // text. The factory's signature and the field's declaration then disagree with the value
    // the program passes, and the check must say so.
    const source = ["struct Point {", "  x: int", "}", "fn mk() -> Point {", "  return Point(1)", "}", "print(mk().x)"].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(texts(typeCheckTsSource(result.code)), [], "the module must type-check clean");

    const broken = result.code.replace("as (x: number) => Point", "as (x: string) => Point");
    assert.notEqual(broken, result.code, "the emitted text must contain the type the test breaks");
    const diagnostics = typeCheckTsSource(broken, { fileName: "broken.ts" });
    assert.ok(diagnostics.length > 0, "the check must reject a wrongly typed struct field");
    assert.equal(typeCheckErrorCount(diagnostics), diagnostics.length, "every diagnostic is an error");
    for (const diagnostic of diagnostics) {
      assert.equal(diagnostic.severity, "error");
      assert.equal(diagnostic.title, "TypeScript type error");
      assert.ok(diagnostic.code.startsWith("TS"), `the code is a TypeScript code, got ${diagnostic.code}`);
    }
    assert.ok(
      diagnostics.some((diagnostic) => diagnostic.message.includes("not assignable to parameter of type 'string'")),
      `the diagnostic must name the type mismatch, got ${JSON.stringify(texts(diagnostics))}`,
    );
  });

  await t.test("a wrong return type in the emitted text is reported as TS2322", () => {
    const source = ["fn answer() -> int {", "  42", "}"].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    const broken = result.code.replace("): number {", "): string {");
    assert.notEqual(broken, result.code, "the emitted text must contain the return type the test breaks");
    const diagnostics = typeCheckTsSource(broken, { fileName: "return.ts" });
    assert.equal(diagnostics.length, 1, `exactly one diagnostic, got ${JSON.stringify(texts(diagnostics))}`);
    const diagnostic = diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.code, "TS2322");
    assert.equal(diagnostic.tsCode, 2322);
    assert.ok(diagnostic.message.includes("Type 'number' is not assignable to type 'string'"));
    assert.equal(
      diagnostic.fix,
      "Make the value's type match the annotation, or widen the annotation to the value's type.",
    );
  });

  await t.test("the emitted TypeScript compiles and runs, printing the expected value", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      const output = runModule(name, result.code).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("the runtime shim type-checks clean inside a module", () => {
    // The shim is checked as the emitter places it: inside a module. A module is what lets its
    // `print` shadow the DOM library's `print(): void` global rather than redeclare it, so the
    // shim is wrapped the way an emitted module with no export is (`export {};`).
    const source = `${TS_RUNTIME_SOURCE}\nexport {};\n`;
    assert.deepEqual(texts(typeCheckTsSource(source, { fileName: "runtime.ts" })), []);
  });
});

// ---- 3. the type writer on its own ---------------------------------------------------------

test("ts backend: every Setu type is written as its TypeScript type", () => {
  const cases: ReadonlyArray<readonly [HirType, string]> = [
    [typeRef("int"), "number"],
    [typeRef("float"), "number"],
    [typeRef("string"), "string"],
    [typeRef("bool"), "boolean"],
    [typeRef("bytes"), "number"],
    [typeRef("unit"), "void"],
    [optional(typeRef("int")), "Option<number>"],
    [optional(typeRef("string")), "Option<string>"],
    [optional(optional(typeRef("int"))), "Option<Option<number>>"],
    [union(typeRef("int"), typeRef("string")), "number | string"],
    [union(optional(typeRef("int")), typeRef("string")), "Option<number> | string"],
    [fnType([], typeRef("int")), "() => number"],
    [fnType([typeRef("int")], typeRef("bool")), "(p0: number) => boolean"],
    [fnType([typeRef("int"), typeRef("string")], typeRef("unit")), "(p0: number, p1: string) => void"],
    [fnType([typeRef("int")], fnType([typeRef("int")], typeRef("int"))), "(p0: number) => (p0: number) => number"],
    // A function type on either side of a union is parenthesised, or the union would read as
    // the function's result.
    [union(fnType([typeRef("int")], typeRef("int")), typeRef("string")), "((p0: number) => number) | string"],
    [typeRef("Option", [typeRef("int")]), "Option<number>"],
    [typeRef("Option", [typeRef("string")]), "Option<string>"],
    [typeRef("Result", [typeRef("int"), typeRef("string")]), "Result<number, string>"],
    [typeRef("list", [typeRef("int")]), "Array<number>"],
    [typeRef("List", [typeRef("int")]), "Array<number>"],
    [typeRef("map", [typeRef("string"), typeRef("int")]), "Map<string, number>"],
    [typeRef("Map", [typeRef("string"), typeRef("int")]), "Map<string, number>"],
    [typeRef("set", [typeRef("int")]), "Set<number>"],
    [typeRef("Set", [typeRef("int")]), "Set<number>"],
    [typeRef("queue", [typeRef("int")]), "Array<number>"],
    [typeRef("deque", [typeRef("int")]), "Array<number>"],
    [typeRef("list", [typeRef("Option", [typeRef("int")])]), "Array<Option<number>>"],
    // A name the writer does not know is written through as the Setu name it is: the writer
    // keeps no symbol table, and the type checker is what resolves it.
    [typeRef("Point"), "Point"],
    [typeRef("UserId"), "UserId"],
    [typeRef("Box", [typeRef("int")]), "Box<number>"],
    [typeRef("Either", [typeRef("int"), typeRef("string")]), "Either<number, string>"],
    [typeRef("T"), "T"],
    // A function type in a type argument keeps its parentheses out: the angle brackets delimit it.
    [typeRef("list", [fnType([typeRef("int")], typeRef("bool"))]), "Array<(p0: number) => boolean>"],
  ];
  for (const [type, expected] of cases) {
    const emission = emitTsType(type);
    assert.equal(emission.code, expected, `${JSON.stringify(type)} must be written ${expected}`);
    assert.deepEqual(emission.diagnostics, [], `${expected} must report no diagnostic`);
  }
});

test("ts backend: a type application of the wrong arity is reported once, as unknown", () => {
  const twoArgs = typeRef("Option", [INT, STRING]);
  const emission = emitTsType(twoArgs);
  assert.equal(emission.code, UNKNOWN_TYPE);
  assert.equal(emission.diagnostics.length, 1);
  const diagnostic = emission.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "E8959");
  assert.equal(diagnostic.severity, "error");
  assert.equal(diagnostic.title, "Type application has no TypeScript form");
  assert.ok(diagnostic.cause.includes("type 'Option' applied to 2 type argument(s)"), diagnostic.cause);
  assert.deepEqual(diagnostic.span, { start: 0, end: 0 }, "the diagnostic carries the type's span");

  // The unknown type is what fits anywhere: inside a union it does not cascade.
  const inUnion = emitTsType(union(twoArgs, typeRef("string")));
  assert.equal(inUnion.code, `${UNKNOWN_TYPE} | string`);
  assert.equal(inUnion.diagnostics.length, 1);

  // One diagnostic per bad application, not one per visit.
  const writer = new TsTypeWriter(() => undefined);
  const reported: string[] = [];
  const counting = new TsTypeWriter((code, _span, detail) => reported.push(`${code} ${detail}`));
  assert.equal(counting.text(typeRef("Result", [INT])), UNKNOWN_TYPE);
  assert.equal(counting.text(typeRef("list", [INT, STRING])), UNKNOWN_TYPE);
  assert.deepEqual(reported, [
    "E8959 type 'Result' applied to 1 type argument(s)",
    "E8959 type 'list' applied to 2 type argument(s)",
  ]);
  // A writer with no sink still renders the type.
  assert.equal(writer.text(typeRef("Option", [INT])), "Option<number>");
});

// ---- 4. the shape of a TypeScript diagnostic -----------------------------------------------

test("ts backend: the tsc check maps a TypeScript diagnostic to the compiler's shape", () => {
  const source = ['const greeting = "héllo";', 'const count: number = "not a number";'].join("\n");
  const diagnostics = typeCheckTsSource(source, { fileName: "mapped.ts" });
  assert.equal(diagnostics.length, 1, JSON.stringify(texts(diagnostics)));
  const diagnostic = diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "TS2322");
  assert.equal(diagnostic.tsCode, 2322);
  assert.equal(diagnostic.severity, "error");
  assert.equal(diagnostic.title, "TypeScript type error");
  assert.equal(diagnostic.fileName, "mapped.ts");
  assert.ok(
    diagnostic.message.includes("Type 'string' is not assignable to type 'number'"),
    diagnostic.message,
  );
  assert.equal(diagnostic.cause, diagnostic.message, "a diagnostic with no related information");
  assert.ok(diagnostic.fix.length > 0, "the fix is an instruction");
  assert.ok(!diagnostic.fix.includes("should") && !diagnostic.fix.includes("must"), diagnostic.fix);

  // The position: the second line, at the declaration of `count`.
  assert.equal(diagnostic.line, 2);
  assert.equal(diagnostic.column, 7);
  // The span is in bytes, not UTF-16 code units: the first line carries a two-byte `é`, so the
  // byte offset is one more than the code-unit offset TypeScript reported.
  const lineOne = 'const greeting = "héllo";\n';
  assert.equal(diagnostic.span.start, Buffer.byteLength(`${lineOne}const `, "utf8"));
  assert.equal(diagnostic.span.end, Buffer.byteLength(`${lineOne}const count`, "utf8"));
  assert.ok(diagnostic.span.end > diagnostic.span.start);

  // The one-line form a CLI or a test failure message prints.
  assert.equal(
    formatTypeCheckDiagnostic(diagnostic),
    "TS2322 at 2:7: Type 'string' is not assignable to type 'number'.",
  );
});

test("ts backend: a clean module has no type-check diagnostic, and the check is pure", () => {
  const clean = ["const answer: number = 42;", "export { answer };"].join("\n");
  assert.deepEqual(typeCheckTsSource(clean), []);

  const wrong = ["const answer: number = \"no\";", "export { answer };"].join("\n");
  const first = typeCheckTsSource(wrong);
  const second = typeCheckTsSource(wrong);
  assert.ok(first.length > 0);
  assert.deepEqual(first, second, "the same source must give the same diagnostics");
  assert.deepEqual(typeCheckTsSource(wrong, { fileName: "named.ts" }).map((d) => d.fileName), ["named.ts"]);
});

test("ts backend: the check runs with the repository's strict flags", () => {
  assert.equal(TS_CHECK_OPTIONS.strict, true);
  assert.equal(TS_CHECK_OPTIONS.noUncheckedIndexedAccess, true);
  assert.equal(TS_CHECK_OPTIONS.exactOptionalPropertyTypes, true);
  assert.equal(TS_CHECK_OPTIONS.noEmit, true);

  // Each of those flags is on in the check: a construct that only they reject is reported.
  const implicitAny = "export function f(x) { return x; }";
  assert.ok(
    typeCheckTsSource(implicitAny).some((diagnostic) => diagnostic.code === "TS7006"),
    "an unannotated parameter must be reported under strict",
  );
  const maybeUndefined = ["const xs: number[] = [1];", "export const n: number = xs[0];"].join("\n");
  assert.ok(
    typeCheckTsSource(maybeUndefined).some((diagnostic) => diagnostic.code === "TS2322"),
    "an unchecked index read must be reported under noUncheckedIndexedAccess",
  );
  const exactOptional = ["interface P { readonly a?: number }", 'export const p: P = { a: undefined };'].join("\n");
  assert.ok(
    typeCheckTsSource(exactOptional).some((diagnostic) => diagnostic.code === "TS2375" || diagnostic.code === "TS2379"),
    "an explicit undefined for an optional property must be reported under exactOptionalPropertyTypes",
  );
});

// ---- 5. the type-level diagnostics ---------------------------------------------------------

test("ts backend: the type-level diagnostics are reported, never dropped", () => {
  const result = emitFixture("06-diagnostics.setu");
  const byCode = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(byCode, ["E8958", "E8958", "E8958", "E8958", "E8959", "E8959", "E8959"]);
  const reserved = result.diagnostics
    .filter((diagnostic) => diagnostic.code === "E8958")
    .map((diagnostic) => diagnostic.cause);
  for (const name of ["Map", "Record", "Promise", "Set"]) {
    assert.ok(
      reserved.some((cause) => cause.includes(`'${name}'`)),
      `E8958 must name the reserved declaration '${name}', got ${JSON.stringify(reserved)}`,
    );
  }
  const arities = result.diagnostics
    .filter((diagnostic) => diagnostic.code === "E8959")
    .map((diagnostic) => diagnostic.cause);
  assert.ok(arities.some((cause) => cause.includes("type 'Option' applied to 2 type argument(s)")));
  assert.ok(arities.some((cause) => cause.includes("type 'Result' applied to 1 type argument(s)")));
  assert.ok(arities.some((cause) => cause.includes("type 'list' applied to 2 type argument(s)")));

  // What was reported is left out of the text, and the rest of the module is emitted: the
  // module still type-checks, with the wrong types written as `unknown`.
  assert.deepEqual(texts(typeCheckTsSource(result.code)), []);
});

// ---- 6. the names the emitted module's text refers to --------------------------------------

test("ts backend: a name the emitted module's text refers to cannot be a type name", () => {
  // Each of these names is a global the emitted module's own text uses: the type text names
  // Array, Map, Set and Promise, and the runtime shim's text names Record, Readonly, Object,
  // Number, String, Error, RangeError, JSON and console. A Setu declaration of one of them
  // would shadow the global for the whole module and the module would stop type-checking.
  const names = ["Array", "Map", "Set", "Promise", "Record", "Readonly", "Object", "Number", "String", "Error", "RangeError", "JSON", "console"];
  for (const name of names) {
    const result = compile(`struct ${name} {\n  size: int\n}\nprint(0)`);
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    assert.deepEqual(codes, ["E8958"], `a struct named ${name} must be refused`);
    assert.ok(
      result.diagnostics[0]?.cause.includes(`'${name}'`),
      `the diagnostic must name '${name}', got ${result.diagnostics[0]?.cause}`,
    );
    assert.ok(
      result.code.includes(`// struct '${name}' cannot be emitted`),
      "the refused declaration is left out as a comment",
    );
    assert.deepEqual(texts(typeCheckTsSource(result.code)), [], "the module still type-checks");
  }
});
