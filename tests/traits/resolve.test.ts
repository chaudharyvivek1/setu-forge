/** WP-015 acceptance test — trait resolution and bounds (LANG-025, LANG-026, GRAM-007, PASS-010).
 *
 * LANG-025 says a trait is a set of method signatures a type may implement; LANG-026 says a
 * bound restricts a type parameter to types that implement the named trait, and that a bound is
 * checked at the definition. `src/traits/table.ts` collects the trait and impl facts of a file
 * and `src/traits/resolve.ts` answers the two questions the rest of the compiler asks of them:
 * which impl supplies a method for a type, and does a type argument satisfy a bound.
 *
 * Sections:
 *   1. "traits: resolution and bounds" — the acceptance test itself: a bound is satisfied by an
 *      impl; a missing impl is reported (E3010); a bound violation on a generic argument is
 *      reported (E4011); ambiguity is reported (E3026);
 *   2. the fixture inventory: the directory holds exactly the fixtures named here, and the
 *      fixtures the resolver calls clean are clean in the type checker too;
 *   3. the trait and impl table: its content, its lookups, and that it is a pure function of
 *      the AST (`renderTraitTable` twice is the same text);
 *   4. the name a type argument is matched by: a named type, a primitive, `list`, `Option`;
 *   5. resolving a method: found, missing impl, ambiguous, missing method, unknown trait;
 *   6. checking a bound: by an impl, by the bound of a rigid parameter, and the three failures;
 *   7. checking the impl blocks of a file: E3011, E3012, E3026, E3009;
 *   8. the diagnostic records are the plan's records, verbatim, and E3026 is the one new code;
 *   9. determinism: the same input gives the same diagnostics, in the same order.
 *
 * The fixtures live in tests/fixtures/traits/ (a directory of its own: the other suites'
 * fixture directories belong to their own tests, which enumerate them).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { AstNode, Type, TypeRef } from "../../src/frontend/ast.js";
import { lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { Span } from "../../src/frontend/token.js";
import {
  TRAIT_DIAGNOSTIC_RECORDS,
  boundRequests,
  checkBound,
  checkBounds,
  checkImpls,
  compareTraitDiagnostics,
  resolveMethod,
  traitDiagnostic,
  type TraitDiagnostic,
  type TraitDiagnosticCode,
} from "../../src/traits/resolve.js";
import {
  buildTraitTable,
  renderTraitTable,
  traitTableOfSource,
  typeArgumentOf,
  typeNameOf,
  type TraitTable,
  type TypeArgument,
} from "../../src/traits/table.js";
import { typeCheckProgram } from "../../src/typecheck/decls.js";

/** The compiled test runs from dist/tests/traits, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "traits");
const DIAGNOSTIC_DOCS = join(here, "..", "..", "..", "docs", "setu-plan", "02-compiler", "diagnostics");

/** Every fixture of the directory, in the order the tests read them. */
const FIXTURE_NAMES: readonly string[] = [
  "01-bound-satisfied.setu",
  "02-missing-impl.setu",
  "03-bound-violation.setu",
  "04-ambiguous-impl.setu",
  "05-trait-table.setu",
  "06-impl-methods.setu",
  "07-unknown-trait.setu",
];

/** The fixtures the type checker accepts as written: the ones that exercise trait resolution
 *  and not the declaration pass. `03-bound-violation.setu` is the exception — the declaration
 *  pass reports its own E4011 for the same bound the resolver reports (see section 2). */
const TYPECHECK_CLEAN: readonly string[] = [
  "01-bound-satisfied.setu",
  "02-missing-impl.setu",
  "04-ambiguous-impl.setu",
  "05-trait-table.setu",
  "06-impl-methods.setu",
  "07-unknown-trait.setu",
];

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function tableOf(name: string): TraitTable {
  return traitTableOfSource(readFixture(name));
}

/** The span of one character at `start`: enough to say where a use is written. */
function at(start: number): Span {
  return { start, end: start + 1 };
}

/** The codes of a list of trait diagnostics. */
function codes(diagnostics: readonly TraitDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** Every node of a kind in a source text, in source order. */
function nodesOfKind<T extends AstNode>(source: string, kind: AstNode["kind"]): T[] {
  const ast = lower(parse(lex(source).tokens).tree).ast;
  const out: T[] = [];
  walkAst(ast, (node) => {
    if (node.kind === kind) out.push(node as T);
  });
  return out;
}

/** The type arguments of the first type reference named `name` in a source text, as bound
 *  checks name them. */
function typeArgumentsOf(source: string, name: string): TypeArgument[] {
  const refs = nodesOfKind<TypeRef>(source, "typeRef").filter((ref) => ref.name === name);
  const ref = refs[0];
  assert.ok(ref !== undefined, `the source writes a \`${name}\` type reference`);
  const out: TypeArgument[] = [];
  for (const arg of ref.args) {
    const argument = typeArgumentOf(arg);
    assert.ok(argument !== null, "a type argument has a single name to match an impl by");
    out.push(argument);
  }
  return out;
}

/** The "Compiler record" JSON block of a plan diagnostic page, or `null` when the plan has no
 *  page for the code. */
function planRecord(code: string): Record<string, string> | null {
  const path = join(DIAGNOSTIC_DOCS, `${code}.md`);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, "utf8");
  const match = /## Compiler record\s*```json\s*([\s\S]*?)```/.exec(text);
  if (match === null || match[1] === undefined) return null;
  return JSON.parse(match[1]) as Record<string, string>;
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("traits: resolution and bounds", () => {
  // A bound is satisfied by an impl: `Point` implements `Ord`, so the type argument of
  // `Box[Point]` satisfies the bound `T: Ord` of `Box`, and `Ord::cmp` on `Point` resolves to
  // the one impl the file declares.
  const satisfied = tableOf("01-bound-satisfied.setu");
  const point = typeArgumentsOf(readFixture("01-bound-satisfied.setu"), "Box")[0];
  assert.ok(point !== undefined, "`Box[Point]` has one type argument");
  assert.equal(point.type, "Point");
  const okBounds = checkBounds(
    satisfied,
    boundRequests(satisfied.genericsOf("Box"), [point]),
  );
  assert.deepEqual(okBounds.diagnostics, [], "the bound holds, so nothing is reported");
  assert.deepEqual(
    okBounds.results.map((result) => [result.bound, result.type, result.satisfied, result.via]),
    [["Ord", "Point", true, "impl"]],
    "`Point` satisfies `Ord` through its impl",
  );
  const cmp = resolveMethod(satisfied, {
    trait: "Ord",
    type: "Point",
    method: "cmp",
    span: at(0),
  });
  assert.equal(cmp.status, "found", "the impl of Ord for Point provides cmp");
  assert.equal(cmp.diagnostic, null, "a found method reports nothing");
  assert.equal(cmp.impl, satisfied.implsFor("Ord", "Point")[0], "the impl is the one in the table");

  // A missing impl is reported: `Bar` implements `Show` and not `Ord`.
  const missing = tableOf("02-missing-impl.setu");
  const noImpl = resolveMethod(missing, {
    trait: "Ord",
    type: "Bar",
    method: "cmp",
    span: at(10),
  });
  assert.equal(noImpl.status, "missing-impl");
  assert.equal(noImpl.impl, null, "no impl is chosen");
  assert.ok(noImpl.diagnostic !== null, "the missing impl is reported");
  assert.equal(noImpl.diagnostic.code, "E3010");
  assert.equal(noImpl.diagnostic.title, "Trait not implemented for type");
  assert.equal(noImpl.diagnostic.detail, "`Bar` does not implement `Ord`.");
  assert.deepEqual(noImpl.diagnostic.span, at(10), "the diagnostic is at the use");
  assert.deepEqual(
    resolveMethod(missing, { trait: "Show", type: "Bar", method: "show", span: at(0) }).status,
    "found",
    "the impl Bar does have resolves",
  );

  // A bound violation on a generic argument is reported: `Box` requires `T: Ord` and the type
  // argument `Bar` has no impl of `Ord`. The request comes from the type the program wrote,
  // `Box[Bar]`, and the diagnostic is at the type argument.
  const violated = tableOf("03-bound-violation.setu");
  const bar = typeArgumentsOf(readFixture("03-bound-violation.setu"), "Box")[0];
  assert.ok(bar !== undefined, "`Box[Bar]` has one type argument");
  const badBounds = checkBounds(violated, boundRequests(violated.genericsOf("Box"), [bar]));
  assert.deepEqual(codes(badBounds.diagnostics), ["E4011"], "the bound violation is reported once");
  const violation = badBounds.diagnostics[0];
  assert.ok(violation !== undefined);
  assert.equal(violation.title, "Type argument does not satisfy bound");
  assert.equal(violation.detail, "`Bar` does not implement `Ord`.");
  assert.deepEqual(violation.span, bar.span, "the diagnostic is at the type argument `Bar`");
  assert.deepEqual(
    badBounds.results.map((result) => [result.satisfied, result.via]),
    [[false, "none"]],
  );

  // Ambiguity is reported: two impl blocks implement `Ord` for `Point`, so no impl provides the
  // method and the resolver says so (E3026, a new code — the plan has none for this).
  const ambiguous = tableOf("04-ambiguous-impl.setu");
  assert.equal(ambiguous.implsFor("Ord", "Point").length, 2, "the table holds both impls");
  const ambiguousMethod = resolveMethod(ambiguous, {
    trait: "Ord",
    type: "Point",
    method: "cmp",
    span: at(20),
  });
  assert.equal(ambiguousMethod.status, "ambiguous");
  assert.equal(ambiguousMethod.impl, null, "neither impl is chosen");
  assert.ok(ambiguousMethod.diagnostic !== null, "the ambiguity is reported");
  assert.equal(ambiguousMethod.diagnostic.code, "E3026");
  assert.equal(ambiguousMethod.diagnostic.title, "Ambiguous impl");
  assert.equal(ambiguousMethod.diagnostic.detail, "`Ord` is implemented for `Point` 2 times.");
  assert.deepEqual(ambiguousMethod.diagnostic.span, at(20), "the diagnostic is at the use");
  assert.equal(ambiguousMethod.diagnostic.cause, TRAIT_DIAGNOSTIC_RECORDS.E3026.cause);
  assert.equal(ambiguousMethod.diagnostic.fix, TRAIT_DIAGNOSTIC_RECORDS.E3026.fix);
  // The same ambiguity is reported for a bound: the impl the bound would be discharged by
  // cannot be chosen, so the bound is not counted as satisfied.
  const ambiguousBound = checkBound(ambiguous, { bound: "Ord", type: "Point", span: at(30) });
  assert.equal(ambiguousBound.satisfied, false, "an ambiguous impl does not satisfy a bound");
  assert.ok(ambiguousBound.diagnostic !== null);
  assert.equal(ambiguousBound.diagnostic.code, "E3026");
  assert.deepEqual(ambiguousBound.diagnostic.span, at(30));
  // And for the impl blocks of the file: the second block is the one reported.
  assert.deepEqual(codes(checkImpls(ambiguous).diagnostics), ["E3026"]);
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

test("traits: the fixture directory holds exactly the fixtures this test reads", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, [...FIXTURE_NAMES].sort(), "every fixture is named here, and only those");

  // The fixtures the resolver calls clean are clean in the type checker as well: the front end,
  // the declaration pass and the expression pass report nothing for them.
  for (const name of TYPECHECK_CLEAN) {
    const result = typeCheckProgram(readFixture(name));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      [],
      `${name} type checks`,
    );
  }

  // `03-bound-violation.setu` is the one fixture the declaration pass also rejects, and it
  // reports the same code for the same bound: WP-012's E4011 and this resolver's E4011 agree.
  const violated = typeCheckProgram(readFixture("03-bound-violation.setu"));
  assert.deepEqual(
    violated.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.detail]),
    [["E4011", "`Bar` does not implement `Ord`."]],
  );
});

// ---- 3. the trait and impl table ---------------------------------------------------------------

test("traits: the table holds the traits, their methods and the impls per type", () => {
  const table = tableOf("05-trait-table.setu");
  assert.deepEqual(
    [...table.traits.keys()],
    ["Ord", "Show", "Marker"],
    "the traits, in declaration order",
  );
  assert.deepEqual(
    [...table.traits.values()].map((trait) => [trait.name, trait.methods.map((one) => one.name)]),
    [
      ["Ord", ["cmp", "lt"]],
      ["Show", ["show"]],
      ["Marker", []],
    ],
    "each trait's methods, in declaration order",
  );
  assert.deepEqual(
    table.impls.map((impl) => [impl.trait, impl.target, impl.methods.map((one) => one.name)]),
    [
      ["Ord", "Point", ["cmp", "lt"]],
      ["Show", "Point", ["show"]],
      ["Show", "Line", ["show"]],
      ["Marker", "Point", []],
    ],
    "the impl blocks, in declaration order",
  );
  assert.deepEqual(
    table.typesFor("Show"),
    ["Point", "Line"],
    "the types a trait is implemented for, in impl order",
  );
  assert.deepEqual(
    table.traitsFor("Point"),
    ["Ord", "Show", "Marker"],
    "the traits a type implements, in impl order",
  );
  assert.deepEqual(table.traitsFor("Line"), ["Show"]);
  assert.deepEqual(table.implsFor("Ord", "Line"), [], "no impl of Ord for Line");
  assert.deepEqual(table.implsFor("Nope", "Point"), [], "an unknown trait has no impl");
  assert.deepEqual(table.genericsOf("Point"), [], "Point has no generic parameter");
  assert.deepEqual(table.genericsOf("Nope"), [], "an unknown type has no generic parameter");
  assert.deepEqual(
    table.genericsOf("Ord"),
    [],
    "a trait's generic parameters are in the table too",
  );

  // The text form is the whole content, in declaration order.
  assert.equal(
    renderTraitTable(table),
    [
      "trait Ord { cmp, lt }",
      "trait Show { show }",
      "trait Marker {}",
      "impl Ord for Point { cmp, lt }",
      "impl Show for Point { show }",
      "impl Show for Line { show }",
      "impl Marker for Point {}",
    ].join("\n"),
  );

  // The table is a pure function of the AST: built twice from the same source it renders the
  // same text, and the same lookups answer the same.
  const again = traitTableOfSource(readFixture("05-trait-table.setu"));
  assert.equal(renderTraitTable(again), renderTraitTable(table));
  assert.equal(renderTraitTable(buildTraitTable(lower(parse(lex(readFixture("05-trait-table.setu")).tokens).tree).ast)), renderTraitTable(table));

  // The generic parameters of a declared type are in the table, so a bound can be read from it.
  const satisfied = tableOf("01-bound-satisfied.setu");
  assert.deepEqual(satisfied.genericsOf("Box"), [{ name: "T", bound: "Ord" }]);
  assert.deepEqual(satisfied.genericsOf("Ord"), []);
});

test("traits: the table records trait impls only, and matches a type by its head name", () => {
  // An inherent impl (`impl Point { ... }`) is not a trait impl and is not in the table.
  const source = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Point {
  x: int
}

impl Point {
  fn norm(self: Point) -> int {
    0
  }
}

impl Ord for Point {
  fn cmp(self: Point, other: Point) -> int {
    0
  }
}
`;
  const table = traitTableOfSource(source);
  assert.deepEqual(
    table.impls.map((impl) => [impl.trait, impl.target]),
    [["Ord", "Point"]],
    "only the trait impl is recorded",
  );
  assert.deepEqual(
    table.implsFor("Ord", "Point")[0]?.methods.map((one) => one.name),
    ["cmp"],
    "the inherent method is not an Ord method",
  );

  // A type argument is matched by the type's head name: `impl Ord for Box` covers `Box[int]`,
  // `impl Ord for list` covers `list[int]`, and `T?` is `Option`.
  const generic = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Box[T] {
  value: T
}

impl Ord for Box {
  fn cmp(self: Box, other: Box) -> int {
    0
  }
}

impl Ord for list {
  fn cmp(self: list, other: list) -> int {
    0
  }
}

impl Ord for Option {
  fn cmp(self: Option, other: Option) -> int {
    0
  }
}
`;
  const genericTable = traitTableOfSource(generic);
  assert.deepEqual(genericTable.typesFor("Ord"), ["Box", "list", "Option"]);
  assert.equal(genericTable.implsFor("Ord", "Box").length, 1);
  assert.equal(genericTable.implsFor("Ord", "list").length, 1);
  assert.equal(genericTable.implsFor("Ord", "Option").length, 1);
  assert.deepEqual(genericTable.genericsOf("Box"), [{ name: "T", bound: null }]);
});

// ---- 4. the name of a type argument ------------------------------------------------------------

test("traits: a type argument is named by the type's head name", () => {
  const source = `
struct Box[T] {
  value: T
}

fn takes(a: Box[int], b: int?, c: list[int], d: int | string) -> int {
  0
}
`;
  const ast = lower(parse(lex(source).tokens).tree).ast;
  const refs: TypeRef[] = [];
  walkAst(ast, (node) => {
    if (node.kind === "typeRef") refs.push(node as TypeRef);
  });
  const byName = new Map(refs.map((ref) => [ref.name, ref]));
  const box = byName.get("Box");
  assert.ok(box !== undefined);
  assert.deepEqual(
    box.args.map((arg) => typeNameOf(arg)),
    ["int"],
    "the type argument of `Box[int]` is named `int`",
  );
  const list = byName.get("list");
  assert.ok(list !== undefined);
  assert.equal(typeNameOf(list), "list");
  const optional = nodesOfKind<Type>(source, "typeOptional")[0];
  assert.ok(optional !== undefined);
  assert.equal(typeNameOf(optional), "Option", "`int?` is named `Option` (LANG-020)");
  const union = nodesOfKind<Type>(source, "typeUnion")[0];
  assert.ok(union !== undefined);
  assert.equal(typeNameOf(union), null, "a union has no single name to match an impl by");
  assert.equal(typeArgumentOf(union), null);
  const argument = typeArgumentOf(box.args[0] ?? optional);
  assert.ok(argument !== null);
  assert.deepEqual(argument.type, "int");
});

// ---- 5. resolving a method ---------------------------------------------------------------------

test("traits: resolving a method finds the impl, or says why it cannot", () => {
  const satisfied = tableOf("01-bound-satisfied.setu");

  // Found: the impl provides the method, and the answer names it.
  const found = resolveMethod(satisfied, { trait: "Show", type: "Point", method: "show", span: at(0) });
  assert.equal(found.status, "found");
  assert.equal(found.impl?.trait, "Show");
  assert.equal(found.impl?.target, "Point");
  assert.equal(found.impls.length, 1);
  assert.equal(found.diagnostic, null);
  assert.equal(found.method, "show", "the answer echoes the request");

  // Missing impl: the trait is declared and no block implements it for the type.
  const missing = tableOf("02-missing-impl.setu");
  const noImpl = resolveMethod(missing, { trait: "Ord", type: "Bar", method: "cmp", span: at(4) });
  assert.equal(noImpl.status, "missing-impl");
  assert.deepEqual(noImpl.impls, []);
  assert.equal(noImpl.diagnostic?.code, "E3010");
  assert.deepEqual(noImpl.diagnostic?.span, at(4));

  // Ambiguous: two impl blocks of one trait for one type.
  const ambiguous = tableOf("04-ambiguous-impl.setu");
  const two = resolveMethod(ambiguous, { trait: "Ord", type: "Point", method: "cmp", span: at(4) });
  assert.equal(two.status, "ambiguous");
  assert.equal(two.impls.length, 2);
  assert.equal(two.impl, null);
  assert.equal(two.diagnostic?.code, "E3026");

  // Missing method: one impl of the trait for the type, and it does not declare the method the
  // trait requires. The diagnostic is at the impl block, which is what is incomplete.
  const partial = tableOf("06-impl-methods.setu");
  const implSpan = partial.implsFor("Ord", "Point")[0]?.span;
  assert.ok(implSpan !== undefined);
  const noMethod = resolveMethod(partial, { trait: "Ord", type: "Point", method: "lt", span: at(4) });
  assert.equal(noMethod.status, "missing-method");
  assert.equal(noMethod.impl, null);
  assert.equal(noMethod.diagnostic?.code, "E3011");
  assert.equal(
    noMethod.diagnostic?.detail,
    "The impl of `Ord` for `Point` does not declare `lt`.",
  );
  assert.deepEqual(noMethod.diagnostic?.span, implSpan, "E3011 is reported at the impl block");
  // The method the impl does declare resolves. The resolver answers for the impl the table
  // holds: `norm` is declared by the impl, so it is found — that `Ord` does not declare it is
  // the impl block's defect, which `checkImpls` reports as E3012 (section 7).
  assert.equal(
    resolveMethod(partial, { trait: "Ord", type: "Point", method: "cmp", span: at(4) }).status,
    "found",
  );
  const extra = resolveMethod(partial, { trait: "Ord", type: "Point", method: "norm", span: at(4) });
  assert.equal(extra.status, "found", "the impl declares `norm`");
  assert.equal(extra.diagnostic, null);

  // Unknown trait: the table declares no such trait, so nothing else can be said.
  const unknown = tableOf("07-unknown-trait.setu");
  const noTrait = resolveMethod(unknown, { trait: "Sortable", type: "Point", method: "sort", span: at(4) });
  assert.equal(noTrait.status, "unknown-trait");
  assert.deepEqual(noTrait.impls, []);
  assert.equal(noTrait.diagnostic?.code, "E3009");
  assert.equal(noTrait.diagnostic?.detail, "`Sortable` is not a declared trait.");
  assert.deepEqual(noTrait.diagnostic?.span, at(4));
});

// ---- 6. checking a bound -----------------------------------------------------------------------

test("traits: a bound is satisfied by an impl, by a parameter's own bound, or not at all", () => {
  const table = tableOf("01-bound-satisfied.setu");

  // By an impl: `Point` implements `Ord`.
  const byImpl = checkBound(table, { bound: "Ord", type: "Point", span: at(0) });
  assert.equal(byImpl.satisfied, true);
  assert.equal(byImpl.via, "impl");
  assert.equal(byImpl.impls.length, 1);
  assert.equal(byImpl.diagnostic, null);

  // By a rigid parameter's own bound: `T: Ord` fills a parameter bound by `Ord`, and a
  // parameter with another bound, or none, fills none (LANG-026).
  const paramBounds = new Map<string, string | null>([
    ["T", "Ord"],
    ["U", "Show"],
    ["V", null],
  ]);
  const byParam = checkBound(table, { bound: "Ord", type: "T", span: at(0), paramBounds });
  assert.equal(byParam.satisfied, true);
  assert.equal(byParam.via, "param");
  assert.deepEqual(byParam.impls, [], "a parameter is satisfied by its bound, not by an impl");
  const wrongParam = checkBound(table, { bound: "Ord", type: "U", span: at(0), paramBounds });
  assert.equal(wrongParam.satisfied, false, "`U: Show` does not satisfy `Ord`");
  assert.equal(wrongParam.diagnostic?.code, "E4011");
  assert.equal(wrongParam.diagnostic?.detail, "`U` does not implement `Ord`.");
  const unboundParam = checkBound(table, { bound: "Ord", type: "V", span: at(0), paramBounds });
  assert.equal(unboundParam.satisfied, false, "a parameter with no bound satisfies nothing");
  assert.equal(unboundParam.diagnostic?.code, "E4011");

  // Not at all: `Box` is not a parameter, so it is looked up among the impls, and it has none.
  const byNothing = checkBound(table, { bound: "Ord", type: "Box", span: at(5) });
  assert.equal(byNothing.satisfied, false);
  assert.equal(byNothing.via, "none");
  assert.equal(byNothing.diagnostic?.code, "E4011");
  assert.equal(byNothing.diagnostic?.detail, "`Box` does not implement `Ord`.");
  assert.deepEqual(byNothing.diagnostic?.span, at(5));

  // An unknown trait cannot be satisfied: E3009, not E4011.
  const unknown = checkBound(table, { bound: "Sortable", type: "Point", span: at(5) });
  assert.equal(unknown.satisfied, false);
  assert.equal(unknown.diagnostic?.code, "E3009");
  assert.equal(unknown.diagnostic?.detail, "`Sortable` is not a declared trait.");

  // An ambiguous impl does not satisfy the bound: E3026.
  const ambiguous = checkBound(tableOf("04-ambiguous-impl.setu"), {
    bound: "Ord",
    type: "Point",
    span: at(5),
  });
  assert.equal(ambiguous.satisfied, false);
  assert.equal(ambiguous.impls.length, 2);
  assert.equal(ambiguous.diagnostic?.code, "E3026");
  assert.equal(ambiguous.diagnostic?.detail, "`Ord` is implemented for `Point` 2 times.");
});

test("traits: the bound requests of a generic instantiation are one per bound parameter", () => {
  const table = tableOf("03-bound-violation.setu");
  const generics = table.genericsOf("Box");
  assert.deepEqual(generics, [{ name: "T", bound: "Ord" }], "`Box[T: Ord]` has one bound parameter");
  const args = typeArgumentsOf(readFixture("03-bound-violation.setu"), "Box");
  const requests = boundRequests(generics, args);
  assert.equal(requests.length, 1, "one request: the bound of `T` against `Bar`");
  assert.deepEqual(requests[0]?.bound, "Ord");
  assert.deepEqual(requests[0]?.type, "Bar");
  assert.deepEqual(requests[0]?.span, args[0]?.span);

  // A parameter with no bound produces no request, and so does an argument the use leaves out.
  const source = `
struct Pair[A, B: Ord] {
  a: A
  b: B
}

fn takes(p: Pair[int, int]) -> int {
  0
}
`;
  const pairTable = traitTableOfSource(source);
  assert.deepEqual(pairTable.genericsOf("Pair"), [
    { name: "A", bound: null },
    { name: "B", bound: "Ord" },
  ]);
  const pairArgs = typeArgumentsOf(source, "Pair");
  assert.equal(pairArgs.length, 2);
  assert.deepEqual(
    boundRequests(pairTable.genericsOf("Pair"), pairArgs).map((request) => [request.bound, request.type]),
    [["Ord", "int"]],
    "`A` has no bound, so only `B`'s bound is checked",
  );
  assert.deepEqual(
    boundRequests(pairTable.genericsOf("Pair"), pairArgs.slice(0, 1)),
    [],
    "no argument fills `B`, so no bound is checked",
  );

  // `paramBounds` is passed through to each request.
  const passed = boundRequests(generics, [{ type: "T", span: at(0) }], new Map([["T", "Ord"]]));
  assert.equal(passed[0]?.paramBounds?.get("T"), "Ord");
});

// ---- 7. checking the impl blocks of a file -----------------------------------------------------

test("traits: checking the impl blocks of a file reports what does not match the trait", () => {
  // `06-impl-methods.setu`: `lt` is required and not declared (E3011 at the block), `norm` is
  // declared and not part of `Ord` (E3012 at the method).
  const partial = tableOf("06-impl-methods.setu");
  const partialResult = checkImpls(partial);
  assert.deepEqual(codes(partialResult.diagnostics), ["E3011", "E3012"]);
  const missing = partialResult.diagnostics[0];
  const extra = partialResult.diagnostics[1];
  assert.ok(missing !== undefined && extra !== undefined);
  assert.equal(missing.title, "Missing required method for trait");
  assert.equal(missing.detail, "The impl of `Ord` for `Point` does not declare `lt`.");
  assert.deepEqual(missing.span, partial.impls[0]?.span, "E3011 is reported at the impl block");
  assert.equal(extra.title, "Extra method in an impl block");
  assert.equal(extra.detail, "`norm` is not a method of `Ord`.");
  assert.deepEqual(
    extra.span,
    partial.impls[0]?.methods.find((method) => method.name === "norm")?.span,
    "E3012 is reported at the method",
  );
  assert.equal(partialResult.checks.length, 1, "one check per impl block");
  assert.deepEqual(codes(partialResult.checks[0]?.diagnostics ?? []), ["E3011", "E3012"]);

  // `04-ambiguous-impl.setu`: the second impl block of `Ord` for `Point` is ambiguous. The
  // first block is the one that is checked against the trait.
  const ambiguous = tableOf("04-ambiguous-impl.setu");
  const ambiguousResult = checkImpls(ambiguous);
  assert.deepEqual(codes(ambiguousResult.diagnostics), ["E3026"]);
  assert.equal(
    ambiguousResult.diagnostics[0]?.detail,
    "`Ord` is implemented for `Point` 2 times.",
  );
  assert.deepEqual(ambiguousResult.diagnostics[0]?.span, ambiguous.impls[1]?.span);
  assert.deepEqual(ambiguousResult.checks[0]?.diagnostics, [], "the first block is fine");
  assert.deepEqual(codes(ambiguousResult.checks[1]?.diagnostics ?? []), ["E3026"]);

  // `07-unknown-trait.setu`: the trait the impl names is not declared.
  const unknown = tableOf("07-unknown-trait.setu");
  const unknownResult = checkImpls(unknown);
  assert.deepEqual(codes(unknownResult.diagnostics), ["E3009"]);
  assert.equal(unknownResult.diagnostics[0]?.detail, "`Sortable` is not a declared trait.");
  assert.deepEqual(unknownResult.diagnostics[0]?.span, unknown.impls[0]?.span);

  // A file whose impls all match their traits reports nothing: `05-trait-table.setu` has an
  // empty trait (`Marker`), a trait with two methods, and four impls.
  assert.deepEqual(checkImpls(tableOf("05-trait-table.setu")).diagnostics, []);
  assert.deepEqual(checkImpls(tableOf("01-bound-satisfied.setu")).diagnostics, []);
  assert.deepEqual(checkImpls(tableOf("02-missing-impl.setu")).diagnostics, []);
  assert.deepEqual(checkImpls(tableOf("03-bound-violation.setu")).diagnostics, []);

  // The result is a pure function of the table: checking twice gives the same diagnostics.
  assert.deepEqual(checkImpls(partial).diagnostics, partialResult.diagnostics);
});

// ---- 8. the records are the plan's -------------------------------------------------------------

test("traits: the diagnostic records are the plan's records, verbatim", () => {
  // E3009, E3010, E3011, E3012 and E4011 are the plan's codes, and the record is copied from
  // the "Compiler record" block of the plan's page for the code, field for field.
  for (const code of ["E3009", "E3010", "E3011", "E3012", "E4011"] as const) {
    const planned = planRecord(code);
    assert.ok(planned !== null, `the plan has a page for ${code}`);
    assert.deepEqual(
      { ...TRAIT_DIAGNOSTIC_RECORDS[code] },
      planned,
      `${code}'s record is the plan's record`,
    );
  }

  // E3026 is the one new code: the plan has no page for it, because its catalogue has no code
  // for two impl blocks of one trait for one type. The record is written in the plan's style
  // (PROC-017: title, cause, fix) and is recorded in summary.md for a human to put in the plan.
  assert.equal(planRecord("E3026"), null, "the plan has no E3026 page yet");
  const newRecord = TRAIT_DIAGNOSTIC_RECORDS.E3026;
  assert.equal(newRecord.code, "E3026");
  assert.equal(newRecord.severity, "error");
  assert.equal(newRecord.title, "Ambiguous impl");
  assert.equal(newRecord.cause, "Two impl blocks implement the same trait for the same type.");
  assert.equal(newRecord.fix, "Remove one impl block, or implement the trait for a distinct type.");
  // The record's shape is the shape the plan's records have, and every field is filled.
  for (const code of Object.keys(TRAIT_DIAGNOSTIC_RECORDS) as TraitDiagnosticCode[]) {
    const record = TRAIT_DIAGNOSTIC_RECORDS[code];
    assert.deepEqual(Object.keys(record).sort(), ["cause", "code", "fix", "severity", "title"]);
    assert.ok(record.title.length > 0, `${code} has a title`);
    assert.ok(!record.title.endsWith("."), `${code}: a record's title has no full stop`);
    for (const field of [record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} has every field of a record`);
      assert.ok(field.endsWith("."), `${code}: a record's cause and fix end with a full stop`);
    }
  }

  // Every diagnostic the resolver emits carries the record of its code: `traitDiagnostic` copies
  // title, cause, fix and severity from the table and never rewords them.
  for (const code of Object.keys(TRAIT_DIAGNOSTIC_RECORDS) as TraitDiagnosticCode[]) {
    const diagnostic = traitDiagnostic(code, at(0), "detail");
    assert.equal(diagnostic.code, code);
    assert.equal(diagnostic.severity, "error");
    assert.equal(diagnostic.title, TRAIT_DIAGNOSTIC_RECORDS[code].title);
    assert.equal(diagnostic.cause, TRAIT_DIAGNOSTIC_RECORDS[code].cause);
    assert.equal(diagnostic.fix, TRAIT_DIAGNOSTIC_RECORDS[code].fix);
    assert.equal(diagnostic.detail, "detail", "the specific names go in the detail");
    assert.deepEqual(diagnostic.span, at(0));
  }

  // The diagnostics the fixtures produce all come from the table.
  const emitted = [
    ...checkImpls(tableOf("06-impl-methods.setu")).diagnostics,
    ...checkImpls(tableOf("04-ambiguous-impl.setu")).diagnostics,
    ...checkImpls(tableOf("07-unknown-trait.setu")).diagnostics,
  ];
  assert.ok(emitted.length > 0);
  for (const diagnostic of emitted) {
    const record = TRAIT_DIAGNOSTIC_RECORDS[diagnostic.code];
    assert.equal(diagnostic.title, record.title);
    assert.equal(diagnostic.cause, record.cause);
    assert.equal(diagnostic.fix, record.fix);
    assert.ok(diagnostic.detail.endsWith("."), "a detail is a sentence, like the checker's");
  }
});

// ---- 9. determinism ----------------------------------------------------------------------------

test("traits: the same input gives the same diagnostics, in the same order", () => {
  const table = traitTableOfSource(`
trait Ord {
  fn cmp(self: int, other: int) -> int
}

trait Show {
  fn show(self: int) -> string
}

struct Bar {
  v: int
}
`);
  assert.deepEqual(table.impls, [], "`Bar` implements neither trait");
  const requests = [
    { bound: "Ord", type: "Bar", span: at(40) },
    { bound: "Show", type: "Bar", span: at(10) },
    { bound: "Ord", type: "Bar", span: at(10) },
  ];
  const first = checkBounds(table, requests);
  const second = checkBounds(table, requests);
  assert.deepEqual(second, first, "checking the same bounds twice gives the same result");
  assert.deepEqual(
    first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.detail, diagnostic.span.start]),
    [
      ["E4011", "`Bar` does not implement `Ord`.", 10],
      ["E4011", "`Bar` does not implement `Show`.", 10],
      ["E4011", "`Bar` does not implement `Ord`.", 40],
    ],
    "sorted by span start, then span end, then code, then detail",
  );
  assert.equal(first.results.length, 3, "one verdict per request, in request order");
  assert.deepEqual(
    first.results.map((result) => result.bound),
    ["Ord", "Show", "Ord"],
    "the verdicts stay in request order",
  );
  const sorted = [...first.diagnostics].sort(compareTraitDiagnostics);
  assert.deepEqual(sorted, first.diagnostics, "the list is in the order the comparator defines");
  assert.equal(compareTraitDiagnostics(first.diagnostics[0] as TraitDiagnostic, first.diagnostics[0] as TraitDiagnostic), 0);
});
