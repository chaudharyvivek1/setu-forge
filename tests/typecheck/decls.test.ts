/** WP-012 acceptance test — the type checker for declarations and generics (PASS-010, S-010).
 *
 * PASS-010 lists the checks the pass makes ("type mismatch", "missing field", "argument count
 * mismatch") and the invariants it keeps ("the pass never accepts a program it should reject",
 * "the pass is a pure function of its input", "diagnostics carry a stable code, a cause and a
 * fix"). WP-011 pinned those down for expressions (`check.test.ts`); this file pins down the
 * declaration level: a function signature, a struct's fields, an enum's cases, a trait and an
 * impl, a type alias, a `const`, a generic parameter list and a generic instantiation.
 *
 * Sections:
 *   1. "typecheck: declarations and generics" — the acceptance test itself: well-typed
 *      declarations give no diagnostic and fill the declaration table, and a bad signature
 *      (E4010), a duplicate generic parameter (E3016), an arity mismatch (E4010) and a bound
 *      violation (E4011) each produce the code the plan gives;
 *   2. the fixture inventory: every `fail-*` fixture reports the code its name promises, every
 *      other fixture is clean, and the directory holds exactly those fixtures;
 *   3. the diagnostic records are the plan's records, verbatim, and every diagnostic the pass
 *      emits carries the record of its code;
 *   4. type references: the arity of every generic type, and the bound of every type argument;
 *   5. the generic parameter list, struct fields and enum cases: a duplicate is E3016, E3013
 *      and E3015; a generic type that contains itself by value is E4024;
 *   6. the effect clause and the `const` initialiser: E2033 and E4012;
 *   7. the declaration table and the typed view: every declaration has its shape and its type;
 *   8. the two passes together (`typeCheckProgram`), and purity and determinism.
 *
 * The fixtures live in tests/fixtures/typecheck-decls/ (a directory of its own: WP-011's
 * tests/fixtures/typecheck/ belongs to check.test.ts, which enumerates it).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { AstNode } from "../../src/frontend/ast.js";
import { lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import {
  STANDARD_EFFECTS,
  STANDARD_TYPE_ARITY,
  checkDeclarations,
  typeCheckDeclsSource,
  typeCheckProgram,
  type DeclarationCheckResult,
  type ProgramCheckResult,
} from "../../src/typecheck/decls.js";
import {
  DIAGNOSTIC_RECORDS,
  recordOf,
  type TypeCheckDiagnosticCode,
} from "../../src/typecheck/diagnostics.js";
import { renderType } from "../../src/types/types.js";

/** The compiled test runs from dist/tests/typecheck, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "typecheck-decls");

/** Every `fail-*` fixture and the code it must report. */
const FAILURE_FIXTURES: readonly (readonly [string, TypeCheckDiagnosticCode])[] = [
  ["fail-bad-signature.setu", "E4010"],
  ["fail-bound.setu", "E4011"],
  ["fail-const-none.setu", "E4012"],
  ["fail-duplicate-field.setu", "E3013"],
  ["fail-duplicate-generic.setu", "E3016"],
  ["fail-duplicate-variant.setu", "E3015"],
  ["fail-generic-arity.setu", "E4010"],
  ["fail-parameter-arity.setu", "E4010"],
  ["fail-recursive-generic.setu", "E4024"],
  ["fail-unknown-effect.setu", "E2033"],
];

/** The well-typed fixtures. */
const GOOD_FIXTURES: readonly string[] = ["01-declarations.setu", "02-generics.setu"];

/** What the front end reports for a failure fixture before the declaration pass runs. Only
 *  `fail-duplicate-generic.setu` has anything: PASS-006 declares a generic parameter with
 *  `declareName`, which reports the repeat as E3003; the plan's own code for it is E3016, which
 *  this pass reports (see summary.md). */
const FRONTEND_CODES: Readonly<Record<string, readonly string[]>> = {
  "fail-duplicate-generic.setu": ["E3003"],
};

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function checkFixture(name: string): ProgramCheckResult {
  return typeCheckProgram(readFixture(name));
}

function checkSource(source: string): ProgramCheckResult {
  return typeCheckProgram(source);
}

/** The codes of the declaration pass's diagnostics. */
function declCodes(result: ProgramCheckResult): string[] {
  return result.declarationDiagnostics.map((diagnostic) => diagnostic.code);
}

/** The codes of the expression pass's diagnostics. */
function exprCodes(result: ProgramCheckResult): string[] {
  return result.expressionDiagnostics.map((diagnostic) => diagnostic.code);
}

/** Every node of a kind, in source order. */
function nodes<T extends AstNode>(ast: AstNode, kind: AstNode["kind"]): T[] {
  const out: T[] = [];
  walkAst(ast, (node) => {
    if (node.kind === kind) out.push(node as T);
  });
  return out;
}

/** The single declaration diagnostic of a source text, with its code asserted; the expression
 *  pass must report nothing for it, so the test names one mistake and one code. */
function onlyDeclDiagnostic(source: string, code: TypeCheckDiagnosticCode) {
  const result = checkSource(source);
  assert.deepEqual(declCodes(result), [code], "the declaration pass reports exactly this code");
  assert.deepEqual(exprCodes(result), [], "the expression pass reports nothing");
  const diagnostic = result.declarationDiagnostics[0];
  assert.ok(diagnostic !== undefined);
  return diagnostic;
}

/** The declaration codes of a source text. */
function declCodesOf(source: string): string[] {
  return declCodes(checkSource(source));
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("typecheck: declarations and generics", () => {
  // A well-typed declaration fixture gives no diagnostics and fills the declaration table.
  const good = checkFixture("01-declarations.setu");
  assert.deepEqual(good.frontendDiagnostics, [], "the front end reports nothing");
  assert.deepEqual(good.declarationDiagnostics, [], "the declaration pass reports nothing");
  assert.deepEqual(good.expressionDiagnostics, [], "the expression pass reports nothing");
  assert.deepEqual(good.diagnostics, [], "the type checker reports nothing");

  const box = good.decls.structs.get("Box");
  assert.ok(box !== undefined, "the table holds Box");
  assert.deepEqual(
    box.generics.map((generic) => [generic.name, generic.bound]),
    [["T", "Show"]],
    "Box has one generic parameter, bound to Show",
  );
  assert.deepEqual(
    box.fields.map((field) => [field.name, renderType(field.type)]),
    [
      ["value", "T"],
      ["label", "string"],
    ],
    "Box's fields, in declaration order",
  );

  const showBox = good.decls.fns.get("show_box");
  assert.ok(showBox !== undefined, "the table holds show_box");
  assert.deepEqual(showBox.generics.map((generic) => generic.name), ["T"]);
  assert.equal(renderType(showBox.signature.type), "fn(Box[T]) -> string");

  const maybe = good.decls.enums.get("Maybe");
  assert.ok(maybe !== undefined, "the table holds Maybe");
  assert.deepEqual(
    maybe.variants.map((variant) => [variant.name, variant.payload.map(renderType)]),
    [
      ["Nothing", []],
      ["Just", ["T"]],
    ],
  );

  const show = good.decls.traits.get("Show");
  assert.ok(show !== undefined, "the table holds Show");
  assert.deepEqual(
    show.methods.map((method) => [method.name, renderType(method.signature.type)]),
    [["show", "fn(int) -> string"]],
  );
  assert.deepEqual(
    good.decls.impls.map((impl) => [impl.trait, impl.target]),
    [["Show", "int"]],
  );
  assert.equal(good.decls.aliases.get("Named")?.name, "Named");
  assert.equal(renderType(good.decls.aliases.get("Named")?.type ?? { kind: "never" }), "Box[int]");
  assert.deepEqual([...good.decls.consts.keys()], ["LIMIT"]);

  // A bad signature: the parameter names a type with a type argument the type does not take.
  const signature = onlyDeclDiagnostic(readFixture("fail-bad-signature.setu"), "E4010");
  assert.equal(signature.title, "Wrong number of type arguments");
  assert.equal(signature.detail, "`Point` expects 0 type argument(s), found 1.");

  // A duplicate generic parameter.
  const duplicate = onlyDeclDiagnostic(readFixture("fail-duplicate-generic.setu"), "E3016");
  assert.equal(duplicate.title, "Duplicate generic parameter");
  assert.equal(duplicate.detail, "`T` is declared twice in this type parameter list.");

  // An arity mismatch: a generic type used without its type argument.
  const arity = onlyDeclDiagnostic(readFixture("fail-generic-arity.setu"), "E4010");
  assert.equal(arity.title, "Wrong number of type arguments");
  assert.equal(arity.detail, "`Maybe` expects 1 type argument(s), found 0.");

  // A bound violation: the type argument does not implement the trait the parameter requires.
  const bound = onlyDeclDiagnostic(readFixture("fail-bound.setu"), "E4011");
  assert.equal(bound.title, "Type argument does not satisfy bound");
  assert.equal(bound.detail, "`Bar` does not implement `Ord`.");
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

test("typecheck: every declaration failure fixture reports the code its name promises", () => {
  for (const [fixture, code] of FAILURE_FIXTURES) {
    const result = checkFixture(fixture);
    assert.deepEqual(
      result.frontendDiagnostics.map((diagnostic) => diagnostic.code),
      FRONTEND_CODES[fixture] ?? [],
      `${fixture}: the front end reports what the test expects`,
    );
    assert.deepEqual(declCodes(result), [code], `${fixture}: one declaration diagnostic, ${code}`);
    assert.deepEqual(exprCodes(result), [], `${fixture}: the expression pass reports nothing`);
    const diagnostic = result.declarationDiagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.severity, "error", `${fixture}: severity`);
    assert.notEqual(diagnostic.detail, "", `${fixture}: the diagnostic says what it saw`);
    assert.ok(diagnostic.span.end >= diagnostic.span.start, `${fixture}: the span is well formed`);
  }
});

test("typecheck: every well-typed declaration fixture is clean", () => {
  for (const fixture of GOOD_FIXTURES) {
    const result = checkFixture(fixture);
    assert.deepEqual(result.frontendDiagnostics, [], `${fixture}: the front end is clean`);
    assert.deepEqual(declCodes(result), [], `${fixture}: no declaration error`);
    assert.deepEqual(exprCodes(result), [], `${fixture}: no expression error`);
  }
});

test("typecheck: the declaration fixture directory holds exactly the fixtures the test names", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const named = [...GOOD_FIXTURES, ...FAILURE_FIXTURES.map(([name]) => name)].sort();
  assert.deepEqual(onDisk, named);
});

// ---- 3. the records are the plan's ------------------------------------------------------------

test("typecheck: the declaration diagnostic records are the plan's records, verbatim", () => {
  // Title, cause and fix from docs/setu-plan/02-compiler/diagnostics/E4xxx.md (and E2033,
  // E3013, E3015, E3016, which the plan files under the parser and name-resolution families).
  assert.deepEqual(DIAGNOSTIC_RECORDS.E2033, {
    code: "E2033",
    severity: "error",
    title: "Unknown effect name",
    cause: "An effect name in an effect list or handle block is not declared.",
    fix: "Declare the effect, or fix the spelling.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3013, {
    code: "E3013",
    severity: "error",
    title: "Duplicate field in struct",
    cause: "Two fields of one struct share a name.",
    fix: "Rename or remove one field.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3015, {
    code: "E3015",
    severity: "error",
    title: "Duplicate enum case",
    cause: "Two cases of one enum share a name.",
    fix: "Rename one case.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3016, {
    code: "E3016",
    severity: "error",
    title: "Duplicate generic parameter",
    cause: "A type parameter list repeats a name.",
    fix: "Rename one parameter.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4010, {
    code: "E4010",
    severity: "error",
    title: "Wrong number of type arguments",
    cause: "A generic type is used with the wrong number of type arguments.",
    fix: "Supply all type arguments, or remove the ones that can be inferred.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4011, {
    code: "E4011",
    severity: "error",
    title: "Type argument does not satisfy bound",
    cause: "A type argument does not implement the required trait.",
    fix: "Use a type that implements the trait, or add the impl.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4024, {
    code: "E4024",
    severity: "error",
    title: "Recursive generic instantiation",
    cause: "A generic type instantiates itself with no progress.",
    fix: "Add an indirection such as Box or Option.",
  });
});

test("typecheck: every declaration diagnostic carries the record of its code", () => {
  for (const [fixture] of FAILURE_FIXTURES) {
    for (const diagnostic of checkFixture(fixture).declarationDiagnostics) {
      const record = recordOf(diagnostic.code);
      assert.equal(diagnostic.code, record.code);
      assert.equal(diagnostic.severity, record.severity);
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
    }
  }
});

// ---- 4. type references: arity and bounds -----------------------------------------------------

test("typecheck: a type reference is checked for its arity", () => {
  // A primitive or `never` takes no type arguments.
  assert.deepEqual(declCodesOf("fn f(a: int[string]) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: never[int]) -> int {\n  0\n}\n"), ["E4010"]);
  // A type parameter of the declaration takes none either.
  assert.deepEqual(declCodesOf("fn f[T](a: T[int]) -> int {\n  0\n}\n"), ["E4010"]);
  // The standard generic types, by the arity the reference gives them.
  assert.deepEqual(declCodesOf("fn f(a: list) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: list[int, string]) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: map[int]) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: Option) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: Result[int]) -> int {\n  0\n}\n"), ["E4010"]);
  for (const [name, arity] of STANDARD_TYPE_ARITY) {
    const args = Array.from({ length: arity }, () => "int").join(", ");
    assert.deepEqual(declCodesOf(`fn f(a: ${name}[${args}]) -> int {\n  0\n}\n`), [], name);
  }
  // A type the file declares: its own parameter list, no more and no fewer.
  const pair = "struct Pair[A, B] {\n  a: A\n  b: B\n}\n\n";
  assert.deepEqual(declCodesOf(`${pair}fn f(p: Pair[int, string]) -> int {\n  0\n}\n`), []);
  assert.deepEqual(declCodesOf(`${pair}fn f(p: Pair[int]) -> int {\n  0\n}\n`), ["E4010"]);
  assert.deepEqual(declCodesOf(`${pair}fn f(p: Pair[int, string, bool]) -> int {\n  0\n}\n`), [
    "E4010",
  ]);
  assert.deepEqual(declCodesOf(`${pair}fn f(p: Pair) -> int {\n  0\n}\n`), ["E4010"]);
  // A non-generic type and a type alias take no type arguments.
  const point = "struct Point {\n  x: int\n}\n\ntype Spot = Point\n\n";
  assert.deepEqual(declCodesOf(`${point}fn f(p: Point[int]) -> int {\n  0\n}\n`), ["E4010"]);
  assert.deepEqual(declCodesOf(`${point}fn f(p: Spot[int]) -> int {\n  0\n}\n`), ["E4010"]);
  // A wrong arity inside a type argument is reported at the argument.
  assert.deepEqual(declCodesOf("fn f(a: list[list]) -> int {\n  0\n}\n"), ["E4010"]);
  // A union, an optional and a function type are checked through to their members.
  assert.deepEqual(declCodesOf("fn f(a: list[int] | map[int]) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: list? ) -> int {\n  0\n}\n"), ["E4010"]);
  assert.deepEqual(declCodesOf("fn f(a: fn(list) -> int) -> int {\n  0\n}\n"), ["E4010"]);
  // The diagnostic names the type and the two counts.
  const arity = onlyDeclDiagnostic("fn f(a: map[int]) -> int {\n  0\n}\n", "E4010");
  assert.equal(arity.detail, "`map` expects 2 type argument(s), found 1.");
});

test("typecheck: a type argument must satisfy the bound of its parameter", () => {
  const preamble = [
    "trait Ord {",
    "  fn cmp(self: int, other: int) -> int",
    "}",
    "",
    "struct Bar {",
    "  v: int",
    "}",
    "",
    "struct Box[T: Ord] {",
    "  value: T",
    "}",
    "",
  ].join("\n");

  // No impl for Bar: the bound is not satisfied.
  assert.deepEqual(declCodesOf(`${preamble}fn f(b: Box[Bar]) -> int {\n  0\n}\n`), ["E4011"]);
  // An impl in the file satisfies it, for a declared type and for a primitive alike.
  assert.deepEqual(
    declCodesOf(
      `${preamble}impl Ord for Bar {\n  fn cmp(self: int, other: int) -> int {\n    0\n  }\n}\n\nfn f(b: Box[Bar]) -> int {\n  0\n}\n`,
    ),
    [],
  );
  assert.deepEqual(
    declCodesOf(
      `${preamble}impl Ord for int {\n  fn cmp(self: int, other: int) -> int {\n    0\n  }\n}\n\nfn f(b: Box[int]) -> int {\n  0\n}\n`,
    ),
    [],
  );
  // A rigid parameter satisfies the bound when its own bound is that trait, and not otherwise.
  assert.deepEqual(
    declCodesOf(`${preamble}fn f[T: Ord](b: Box[T]) -> int {\n  0\n}\n`),
    [],
  );
  assert.deepEqual(
    declCodesOf(`${preamble}fn f[U: Ord](b: Box[U]) -> int {\n  0\n}\n`),
    [],
  );
  assert.deepEqual(
    declCodesOf(`${preamble}trait Show {\n  fn show(self: int) -> string\n}\n\nfn f[U: Show](b: Box[U]) -> int {\n  0\n}\n`),
    ["E4011"],
  );
  // An impl is matched by the type's name, so an impl written for one instantiation covers the
  // type: `impl Ord for Box[int]` covers `Box[Box[int]]`. The impl's own type argument is
  // checked like any other, so `impl Ord for Box[int]` needs `impl Ord for int` beside it.
  assert.deepEqual(
    declCodesOf(
      `${preamble}impl Ord for int {\n  fn cmp(self: int, other: int) -> int {\n    0\n  }\n}\n\nimpl Ord for Box[int] {\n  fn cmp(self: int, other: int) -> int {\n    0\n  }\n}\n\nfn f(b: Box[Box[int]]) -> int {\n  0\n}\n`,
    ),
    [],
  );
  // Without the impl for `int`, the impl's own type argument is the one that does not satisfy
  // the bound: the error is on the impl, not on the use (LANG-026: a missing impl is reported
  // where the impl is written).
  assert.deepEqual(
    declCodesOf(
      `${preamble}impl Ord for Box[int] {\n  fn cmp(self: int, other: int) -> int {\n    0\n  }\n}\n`,
    ),
    ["E4011"],
  );
  // A union, an optional and a function type argument have no impl to match: E4011.
  assert.deepEqual(declCodesOf(`${preamble}fn f(b: Box[Bar?]) -> int {\n  0\n}\n`), ["E4011"]);
  assert.deepEqual(
    declCodesOf(`${preamble}fn f(b: Box[fn(int) -> int]) -> int {\n  0\n}\n`),
    ["E4011"],
  );
  // The diagnostic names the argument and the trait.
  const bound = onlyDeclDiagnostic(`${preamble}fn f(b: Box[Bar]) -> int {\n  0\n}\n`, "E4011");
  assert.equal(bound.detail, "`Bar` does not implement `Ord`.");
  // A bound on a second parameter is checked against the second argument.
  const two = "trait Ord {\n  fn cmp(self: int, other: int) -> int\n}\n\nstruct Bar {\n  v: int\n}\n\nstruct Duo[A, B: Ord] {\n  a: A\n  b: B\n}\n\n";
  assert.deepEqual(declCodesOf(`${two}fn f(d: Duo[int, Bar]) -> int {\n  0\n}\n`), ["E4011"]);
  assert.deepEqual(declCodesOf(`${two}fn f(d: Duo[Bar, int]) -> int {\n  0\n}\n`), ["E4011"]);
});

// ---- 5. duplicates and recursion --------------------------------------------------------------

test("typecheck: a repeated generic parameter, struct field or enum case is reported", () => {
  // A type parameter list that repeats a name: E3016, on the repeat.
  assert.deepEqual(declCodesOf("fn f[T, T](x: T) -> T {\n  x\n}\n"), ["E3016"]);
  assert.deepEqual(declCodesOf("struct Box[T, T] {\n  value: T\n}\n"), ["E3016"]);
  assert.deepEqual(declCodesOf("enum E[T, T] {\n  A\n}\n"), ["E3016"]);
  assert.deepEqual(declCodesOf("trait Tr[T, T] {\n  fn go(self: int) -> int\n}\n"), ["E3016"]);
  assert.deepEqual(declCodesOf("fn f[T, U, T](x: T) -> T {\n  x\n}\n"), ["E3016"]);
  assert.deepEqual(declCodesOf("fn f[T, U](x: T) -> T {\n  x\n}\n"), [], "two different names");
  const duplicate = onlyDeclDiagnostic("fn f[T, T](x: T) -> T {\n  x\n}\n", "E3016");
  assert.equal(duplicate.detail, "`T` is declared twice in this type parameter list.");

  // Two fields of one struct share a name: E3013.
  assert.deepEqual(declCodesOf("struct Point {\n  x: int\n  x: int\n}\n"), ["E3013"]);
  assert.deepEqual(
    declCodesOf("struct Point {\n  x: int\n  y: int\n  x: string\n}\n"),
    ["E3013"],
  );
  const field = onlyDeclDiagnostic("struct Point {\n  x: int\n  x: int\n}\n", "E3013");
  assert.equal(field.detail, "`Point` already has a field `x`.");

  // Two cases of one enum share a name: E3015.
  assert.deepEqual(declCodesOf("enum E {\n  A\n  A\n}\n"), ["E3015"]);
  const variant = onlyDeclDiagnostic("enum E {\n  A(int)\n  A(int)\n}\n", "E3015");
  assert.equal(variant.detail, "`E` already has a case `A`.");
});

test("typecheck: a generic type that contains itself by value is E4024", () => {
  assert.deepEqual(declCodesOf("struct Box[T] {\n  inner: Box[T]\n}\n"), ["E4024"]);
  assert.deepEqual(declCodesOf("enum Chain[T] {\n  Link(Chain[T])\n}\n"), ["E4024"]);
  assert.deepEqual(
    declCodesOf("struct Pair[A, B] {\n  a: A\n  b: B\n}\n\nstruct Loop[T] {\n  p: Pair[int, Loop[T]]\n}\n"),
    ["E4024"],
  );
  const recursive = onlyDeclDiagnostic("struct Box[T] {\n  inner: Box[T]\n}\n", "E4024");
  assert.equal(recursive.detail, "`Box[T]` contains `Box[T]` by value.");

  // An indirection makes the type finite, and an instantiation that makes progress is fine.
  assert.deepEqual(declCodesOf("struct Node[T] {\n  next: Node[T]?\n}\n"), []);
  assert.deepEqual(declCodesOf("struct Tree[T] {\n  children: list[Tree[T]]\n}\n"), []);
  assert.deepEqual(declCodesOf("struct Wrap[T] {\n  box: Box[list[T]]\n}\n\nstruct Box[T] {\n  value: T\n}\n"), []);
  // A non-generic recursive struct is not a generic instantiation: nothing is reported here.
  assert.deepEqual(declCodesOf("struct Node {\n  next: Node\n}\n"), []);
});

// ---- 6. the effect clause and the const initialiser -------------------------------------------

test("typecheck: an effect clause names the standard effects", () => {
  for (const effect of STANDARD_EFFECTS) {
    assert.deepEqual(declCodesOf(`fn f() -> int effect[${effect}] {\n  0\n}\n`), [], effect);
  }
  assert.deepEqual(declCodesOf("fn f() -> int effect[net, io] {\n  0\n}\n"), []);
  const unknown = onlyDeclDiagnostic("fn f() -> int effect[ioo] {\n  0\n}\n", "E2033");
  assert.equal(unknown.title, "Unknown effect name");
  assert.equal(unknown.detail, "`ioo` is not a known effect.");
  // A trait signature and an impl method have effect clauses too.
  assert.deepEqual(
    declCodesOf("trait Net {\n  fn get(self: int) -> int effect[net]\n}\n"),
    [],
  );
  assert.deepEqual(
    declCodesOf("trait Net {\n  fn get(self: int) -> int effect[nope]\n}\n"),
    ["E2033"],
  );
  assert.deepEqual(
    declCodesOf(
      "trait Net {\n  fn get(self: int) -> int\n}\n\nimpl Net for int {\n  fn get(self: int) -> int effect[nope] {\n    0\n  }\n}\n",
    ),
    ["E2033"],
  );
});

test("typecheck: a const initialiser that cannot have a type is E4012", () => {
  const none = onlyDeclDiagnostic("const EMPTY = none\n", "E4012");
  assert.equal(none.title, "Cannot infer type");
  assert.equal(none.detail, "`EMPTY` has no type: `none` needs an annotation, and a const has none.");
  assert.deepEqual(declCodesOf("const LIMIT = 10\n"), []);
  assert.deepEqual(declCodesOf("const NAME = \"setu\"\n"), []);
});

// ---- 7. the declaration table and the typed view ----------------------------------------------

test("typecheck: the declaration table holds every declaration of the file", () => {
  const result = checkFixture("01-declarations.setu");
  assert.deepEqual([...result.decls.structs.keys()], ["Box"]);
  assert.deepEqual([...result.decls.enums.keys()], ["Maybe"]);
  assert.deepEqual([...result.decls.traits.keys()], ["Show"]);
  assert.deepEqual([...result.decls.aliases.keys()], ["Named"]);
  assert.deepEqual([...result.decls.consts.keys()], ["LIMIT"]);
  assert.deepEqual([...result.decls.fns.keys()], ["show_box", "swap", "labelled", "main"]);
  assert.deepEqual(
    result.decls.impls.map((impl) => [impl.trait, impl.target, impl.methods.map((m) => m.name)]),
    [["Show", "int", ["show"]]],
  );
  // A signature: its parameters, its return type, its generic parameters and its effects.
  const swap = result.decls.fns.get("swap");
  assert.ok(swap !== undefined);
  assert.deepEqual(swap.signature.paramTypes.map(renderType), ["A", "B"]);
  assert.equal(renderType(swap.signature.returnType), "B");
  assert.deepEqual(swap.generics.map((generic) => generic.name), ["A", "B"]);
  assert.deepEqual(swap.effects, []);
  const main = result.decls.fns.get("main");
  assert.ok(main !== undefined);
  assert.deepEqual(main.effects, ["io"]);
  assert.equal(renderType(main.signature.type), "fn() -> int");
  // A struct field, an enum case and a trait method keep their declaration order.
  const second = checkFixture("02-generics.setu");
  const pair = second.decls.structs.get("Pair");
  assert.ok(pair !== undefined);
  assert.deepEqual(pair.fields.map((field) => [field.name, renderType(field.type)]), [
    ["first", "A"],
    ["second", "B"],
  ]);
  assert.deepEqual(
    second.decls.impls.map((impl) => [impl.trait, impl.target]),
    [
      ["Ord", "int"],
      ["Ord", "Box"],
    ],
  );
  // A generic parameter's bound is in the table.
  const box = second.decls.structs.get("Box");
  assert.ok(box !== undefined);
  assert.deepEqual(box.generics.map((generic) => [generic.name, generic.bound]), [["T", "Ord"]]);
  // A `fn` and a `task` inside an agent are in the table too.
  const agent = checkSource("agent Helper {\n  fn go() -> int {\n    0\n  }\n}\n");
  assert.deepEqual([...agent.decls.fns.keys()], ["go"]);
});

test("typecheck: the declaration nodes and their symbols are typed", () => {
  const result = typeCheckDeclsSource(readFixture("01-declarations.setu"));
  assert.deepEqual(result.frontendDiagnostics, []);
  assert.deepEqual(result.diagnostics, []);
  const box = result.ast.items.find((item) => item.kind === "structDecl");
  assert.ok(box !== undefined && box.kind === "structDecl");
  // A declaration node has its own type, a generic parameter is rigid, a field has its type.
  assert.equal(result.types.typeTextAt(box), "Box[T]");
  assert.equal(result.types.typeTextAt(box.generics[0] as AstNode), "T");
  assert.equal(result.types.typeTextAt(box.fields[0] as AstNode), "T");
  // A function's symbol carries its signature.
  const fns = nodes<AstNode>(result.ast, "fnDecl");
  const showBox = fns.find((node) => (node as { name?: string }).name === "show_box");
  assert.ok(showBox !== undefined);
  assert.equal(result.types.typeTextAt(showBox), "fn(Box[T]) -> string");
  const symbols = [...result.symbolTypes.values()].map(renderType);
  assert.ok(symbols.includes("fn(Box[T]) -> string"), "the symbol of show_box has its signature");
  assert.ok(symbols.includes("Box[T]"), "the symbol of Box has its type");
});

// ---- 8. the two passes together, and purity ---------------------------------------------------

test("typecheck: typeCheckProgram merges the declaration pass and the expression pass", () => {
  const source = [
    "struct Box[T] {",
    "  value: T",
    "}",
    "",
    "fn f(b: Box[int, string]) -> int {",
    "  \"text\"",
    "}",
  ].join("\n");
  const result = checkSource(source);
  // The declaration error is E4010 (three type arguments for a one-parameter type) and the
  // expression error is E4003 (the body is a string where int is declared); both are reported,
  // in source order.
  assert.deepEqual(declCodes(result), ["E4010"]);
  assert.deepEqual(exprCodes(result), ["E4003"]);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E4010", "E4003"],
  );
  for (let index = 1; index < result.diagnostics.length; index += 1) {
    const previous = result.diagnostics[index - 1];
    const current = result.diagnostics[index];
    assert.ok(previous !== undefined && current !== undefined);
    assert.ok(previous.span.start <= current.span.start, "the diagnostics are in source order");
  }
  // The view holds both passes' entries.
  assert.ok(result.types.entries.some((entry) => entry.kind === "fieldDecl"));
  assert.ok(result.types.entries.some((entry) => entry.kind === "literal"));
  assert.ok(result.decls.structs.has("Box"));
});

test("typecheck: the declaration check is pure and deterministic", () => {
  const source = readFixture("01-declarations.setu");
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = resolveNames(lowered.ast);
  const before = JSON.stringify(resolution.ast);
  const first: DeclarationCheckResult = checkDeclarations(resolution.ast, resolution);
  const second: DeclarationCheckResult = checkDeclarations(resolution.ast, resolution);
  assert.equal(JSON.stringify(resolution.ast), before, "the AST is not mutated");
  assert.deepEqual(first.diagnostics, second.diagnostics, "the same input gives the same diagnostics");
  assert.deepEqual(
    first.types.entries.map((entry) => [entry.span.start, entry.kind, renderType(entry.type)]),
    second.types.entries.map((entry) => [entry.span.start, entry.kind, renderType(entry.type)]),
    "the same input gives the same view",
  );
  assert.deepEqual([...first.symbolTypes.keys()], [...second.symbolTypes.keys()]);
  assert.deepEqual(
    [...first.decls.fns.keys()],
    [...second.decls.fns.keys()],
    "the same input gives the same declaration table",
  );
  // A source text gives the same result twice through the convenience entry point.
  const a = checkSource(source);
  const b = checkSource(source);
  assert.deepEqual(a.diagnostics, b.diagnostics);
  assert.deepEqual(declCodes(a), declCodes(b));
  assert.equal(JSON.stringify(a.decls), JSON.stringify(b.decls));
});

test("typecheck: typeCheckDeclsSource runs the front end and the declaration pass", () => {
  const clean = typeCheckDeclsSource("struct Point {\n  x: int\n}\n");
  assert.deepEqual(clean.frontendDiagnostics, []);
  assert.deepEqual(clean.diagnostics, []);
  assert.deepEqual([...clean.decls.structs.keys()], ["Point"]);
  // A file the parser cannot read still gives the pass a tree, and the front end says why.
  const broken = typeCheckDeclsSource("struct Point {\n  x: int\n");
  assert.ok(
    broken.frontendDiagnostics.length > 0,
    "the front end reports the unclosed declaration",
  );
});
