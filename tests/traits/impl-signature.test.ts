/** Audit finding B-03 — the trait impl checker compares method signatures, not only names.
 *
 * LANG-025 says a trait is a set of method signatures a type may implement. `checkImpls`
 * (`src/traits/resolve.ts`) compared the *names* of an impl's methods with the names the trait
 * declares, so a trait that requires `fn show(x: int) -> int` accepted an impl whose `show` took
 * no parameters and returned a string. It now compares the signature too: the number of
 * parameters, each parameter's type, and the return type. A signature that is not the trait's is
 * reported as E3011 "Missing required method for trait" at the impl's method — the plan's
 * catalogue has no code for a signature mismatch, and E3011's fix is "Add the method with the
 * exact signature" (see summary.md).
 *
 * Sections:
 *   1. the finding: the wrong arity, the wrong return type and the wrong parameter type are
 *      each reported, and a matching impl is clean;
 *   2. the receiver: a trait writes `self: Self` or a placeholder type and the impl writes the
 *      concrete type — both are accepted, and a trait parameter of the placeholder type is the
 *      impl's type too (`fn cmp(self: int, other: int) -> int`);
 *   3. the diagnostic: E3011, the plan's record, at the method, naming the difference;
 *   4. the existing fixtures under tests/fixtures/traits/ still produce exactly the diagnostics
 *      they produced before;
 *   5. `setuc check` reports the finding (the trait checker is wired into the front end).
 *
 * The fixture directory of `tests/traits/resolve.test.ts` is inventoried by that test, so the
 * sources here are inline and no fixture is added.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSource } from "../../src/cli.js";
import {
  TRAIT_DIAGNOSTIC_RECORDS,
  checkImpls,
  type TraitDiagnostic,
} from "../../src/traits/resolve.js";
import { traitTableOfSource, type TraitTable } from "../../src/traits/table.js";

/** The compiled test runs from dist/tests/traits, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "traits");

function tableOfSource(source: string): TraitTable {
  return traitTableOfSource(source);
}

function tableOfFixture(name: string): TraitTable {
  return traitTableOfSource(readFileSync(join(FIXTURES, name), "utf8"));
}

/** The codes of a list of trait diagnostics. */
function codes(diagnostics: readonly TraitDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** The details of a list of trait diagnostics. */
function details(diagnostics: readonly TraitDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.detail);
}

/** The diagnostics `checkImpls` reports for one source text. */
function implDiagnostics(source: string): readonly TraitDiagnostic[] {
  return checkImpls(tableOfSource(source)).diagnostics;
}

// ---- 1. the finding ----------------------------------------------------------------------------

test("impl signature: a wrong arity is rejected", () => {
  // The finding's own case: the trait requires one parameter and the impl declares none.
  const none = `
trait Show {
  fn show(x: int) -> int
}

struct Bar { v: int }

impl Show for Bar {
  fn show() -> string { "bar" }
}
`;
  assert.deepEqual(codes(implDiagnostics(none)), ["E3011"], "zero parameters where one is required");
  assert.deepEqual(details(implDiagnostics(none)), [
    "`show` in the impl of `Show` for `Bar` takes 0 parameters; the trait requires 1 parameter.",
  ]);

  // One parameter too many, and a receiver the trait does not declare, are arity differences too.
  const extra = `
trait Show {
  fn show(self: int) -> int
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar, extra: int) -> int { 0 }
}
`;
  assert.deepEqual(codes(implDiagnostics(extra)), ["E3011"], "two parameters where one is required");
  assert.deepEqual(details(implDiagnostics(extra)), [
    "`show` in the impl of `Show` for `Bar` takes 2 parameters; the trait requires 1 parameter.",
  ]);

  // The arity is reported alone: with a different count the parameters have no counterpart, so a
  // second diagnostic about a parameter type would be noise.
  assert.equal(implDiagnostics(none).length, 1, "one diagnostic for one arity difference");
});

test("impl signature: a wrong return type is rejected", () => {
  const source = `
trait Show {
  fn show(self: int) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar) -> int { 0 }
}
`;
  assert.deepEqual(codes(implDiagnostics(source)), ["E3011"]);
  assert.deepEqual(details(implDiagnostics(source)), [
    "`show` in the impl of `Show` for `Bar` returns `int`; the trait requires `string`.",
  ]);

  // The same arity and the same parameter types, only the return type differs.
  const sameParams = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point, other: Point) -> bool { true }
}
`;
  assert.deepEqual(details(implDiagnostics(sameParams)), [
    "`cmp` in the impl of `Ord` for `Point` returns `bool`; the trait requires `int`.",
  ]);
});

test("impl signature: a wrong parameter type is rejected", () => {
  const source = `
trait Show {
  fn show(self: int, label: string) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar, label: int) -> string { "bar" }
}
`;
  assert.deepEqual(codes(implDiagnostics(source)), ["E3011"]);
  assert.deepEqual(details(implDiagnostics(source)), [
    "`show` in the impl of `Show` for `Bar` declares parameter 2 as `int`; the trait requires `string`.",
  ]);

  // A parameter of the trait that is neither the receiver nor the receiver's placeholder type is
  // compared exactly, at the position it is written.
  const position = `
trait Both {
  fn both(self: int, a: int, b: string) -> bool
}

struct Point { x: int }

impl Both for Point {
  fn both(self: Point, a: Point, b: bool) -> bool { true }
}
`;
  assert.deepEqual(details(implDiagnostics(position)), [
    "`both` in the impl of `Both` for `Point` declares parameter 3 as `bool`; the trait requires `string`.",
  ]);

  // Two parameters of the wrong type give one diagnostic each, in parameter order.
  const two = `
trait Both {
  fn both(self: int, a: string, b: string) -> bool
}

struct Point { x: int }

impl Both for Point {
  fn both(self: Point, a: int, b: int) -> bool { true }
}
`;
  assert.deepEqual(details(implDiagnostics(two)), [
    "`both` in the impl of `Both` for `Point` declares parameter 2 as `int`; the trait requires `string`.",
    "`both` in the impl of `Both` for `Point` declares parameter 3 as `int`; the trait requires `string`.",
  ]);
});

test("impl signature: a matching impl passes", () => {
  // Every type is written the same on both sides, the receiver included.
  const same = `
trait Show {
  fn show(self: Bar, label: string) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar, label: string) -> string { label }
}
`;
  assert.deepEqual(implDiagnostics(same), [], "the same signature on both sides is clean");

  // A trait of several methods: every one of them is compared, and a method that matches is not
  // reported beside one that does not.
  const several = `
trait Ord {
  fn cmp(self: int, other: int) -> int
  fn lt(self: int, other: int) -> bool
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point, other: Point) -> int { 0 }
  fn lt(self: Point, other: Point) -> bool { true }
}
`;
  assert.deepEqual(implDiagnostics(several), [], "a trait of two methods, both implemented");

  // Generic and composite types are compared by their written spelling: a list, an optional and
  // a generic argument must be written the same way on both sides.
  const composite = `
trait Show {
  fn show(self: int, items: list[int], name: string?) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar, items: list[int], name: string?) -> string { "bar" }
}
`;
  assert.deepEqual(implDiagnostics(composite), [], "list[int] and string? match themselves");

  // A trait method with no parameters at all: an impl that declares none matches.
  const noParams = `
trait Marker {
  fn name() -> string
}

struct Bar { v: int }

impl Marker for Bar {
  fn name() -> string { "bar" }
}
`;
  assert.deepEqual(implDiagnostics(noParams), [], "a trait method with no parameter");

  // The parameter's name is not part of the signature: only its type is.
  const renamed = `
trait Show {
  fn show(self: int, label: string) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar, text: string) -> string { text }
}
`;
  assert.deepEqual(implDiagnostics(renamed), [], "a parameter may be renamed in the impl");
});

// ---- 2. the receiver ---------------------------------------------------------------------------

test("impl signature: the receiver is the trait's Self and the impl's concrete type", () => {
  // The trait writes the receiver's type as a placeholder (`int`); the impl writes its own type.
  // Every parameter of the trait that carries that same placeholder type is the impl's type too.
  const placeholder = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point, other: Point) -> int { 0 }
}
`;
  assert.deepEqual(implDiagnostics(placeholder), [], "the receiver's placeholder type is Self");

  // The trait's placeholder type is ambiguous: the corpus writes `int` both for the impl's type
  // (`other: int` in `fn cmp(self: int, other: int)`) and for a real `int` (`by: int` in
  // `fn bump(self: int, by: int)`). A parameter the trait gives that type therefore accepts the
  // impl's type or the trait's own spelling — and nothing else.
  const placeholderOrSelf = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point, other: int) -> int { 0 }
}
`;
  assert.deepEqual(
    implDiagnostics(placeholderOrSelf),
    [],
    "a parameter of the placeholder type accepts the trait's own spelling too",
  );

  const wrongPlaceholder = `
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point, other: string) -> int { 0 }
}
`;
  assert.deepEqual(details(implDiagnostics(wrongPlaceholder)), [
    "`cmp` in the impl of `Ord` for `Point` declares parameter 2 as `string`; the trait requires `Point`.",
  ]);

  // A real `int` parameter beside a placeholder receiver is accepted: substituting the
  // placeholder everywhere would reject `by: int` in `fn bump(self: int, by: int) -> int`.
  const realInt = `
trait Show {
  fn bump(mut self: int, by: int) -> int
}

struct Bar { v: int }

impl Show for Bar {
  fn bump(mut self: Bar, by: int) -> int { by }
}
`;
  assert.deepEqual(
    implDiagnostics(realInt),
    [],
    "an int parameter beside a placeholder receiver is an int, not the impl's type",
  );

  // `Self` is accepted on both sides: the trait writes `self: Self`, and the impl may write its
  // own type or `Self`.
  const selfKeyword = `
trait Show {
  fn show(self: Self) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar) -> string { "bar" }
}
`;
  assert.deepEqual(implDiagnostics(selfKeyword), [], "self: Self, the impl writes its type");

  const selfOnImpl = `
trait Show {
  fn show(self: Self) -> Self
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Self) -> Self { self }
}
`;
  assert.deepEqual(implDiagnostics(selfOnImpl), [], "Self on both sides");

  // `Self` in return position is the impl's type: returning a different type is rejected.
  const wrongSelfReturn = `
trait Show {
  fn show(self: Self) -> Self
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar) -> int { 0 }
}
`;
  assert.deepEqual(details(implDiagnostics(wrongSelfReturn)), [
    "`show` in the impl of `Show` for `Bar` returns `int`; the trait requires `Bar`.",
  ]);

  // A receiver of the trait's placeholder type is never compared itself: an impl whose receiver
  // is a generic parameter (a generic method in an impl) is accepted.
  const genericReceiver = `
trait Show {
  fn show(self: int) -> string
}

struct Bar { v: int }

impl Show for Bar {
  fn show(self: Bar) -> string { "bar" }
}
`;
  assert.deepEqual(implDiagnostics(genericReceiver), [], "the receiver's own type is not compared");
});

// ---- 3. the diagnostic -------------------------------------------------------------------------

test("impl signature: a mismatch is E3011 at the method, with the plan's record", () => {
  const source = `
trait Show {
  fn show(x: int) -> int
}

struct Bar { v: int }

impl Show for Bar {
  fn show() -> string { "bar" }
}
`;
  const table = tableOfSource(source);
  const result = checkImpls(table);
  assert.deepEqual(codes(result.diagnostics), ["E3011"]);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.title, "Missing required method for trait");
  assert.equal(diagnostic.cause, "An impl block does not implement a method the trait requires.");
  assert.equal(diagnostic.fix, "Add the method with the exact signature.");
  assert.equal(diagnostic.severity, "error");
  // The record is the plan's record, field for field: no code was invented for the finding.
  assert.deepEqual({ ...TRAIT_DIAGNOSTIC_RECORDS[diagnostic.code] }, {
    code: "E3011",
    severity: "error",
    title: "Missing required method for trait",
    cause: "An impl block does not implement a method the trait requires.",
    fix: "Add the method with the exact signature.",
  });
  // The diagnostic is reported at the impl's method: the method is what is wrong, not the block.
  assert.deepEqual(
    diagnostic.span,
    table.impls[0]?.methods.find((method) => method.name === "show")?.span,
    "E3011 for a signature is reported at the method",
  );
  assert.ok(diagnostic.detail.endsWith("."), "a detail is a sentence, like the checker's");
  assert.equal(
    result.checks.length,
    1,
    "one check per impl block, the same as before the signature is compared",
  );
  assert.deepEqual(result.checks[0]?.diagnostics, result.diagnostics);

  // A missing method is still reported at the block, and an extra one at the method: the three
  // impl-level findings of one block keep their own spans.
  const mixed = `
trait Ord {
  fn cmp(self: int, other: int) -> int
  fn lt(self: int, other: int) -> bool
}

struct Point { x: int }

impl Ord for Point {
  fn cmp(self: Point) -> string { "no" }
  fn norm(self: Point) -> int { 0 }
}
`;
  const mixedTable = tableOfSource(mixed);
  const mixedResult = checkImpls(mixedTable);
  assert.deepEqual(codes(mixedResult.diagnostics), ["E3011", "E3011", "E3012"]);
  assert.deepEqual(details(mixedResult.diagnostics), [
    "The impl of `Ord` for `Point` does not declare `lt`.",
    "`cmp` in the impl of `Ord` for `Point` takes 1 parameter; the trait requires 2 parameters.",
    "`norm` is not a method of `Ord`.",
  ]);
  assert.deepEqual(
    mixedResult.diagnostics[0]?.span,
    mixedTable.impls[0]?.span,
    "the missing method is reported at the impl block",
  );
  assert.deepEqual(
    mixedResult.diagnostics[1]?.span,
    mixedTable.impls[0]?.methods.find((method) => method.name === "cmp")?.span,
    "the signature is reported at the method",
  );
  assert.deepEqual(
    mixedResult.diagnostics[2]?.span,
    mixedTable.impls[0]?.methods.find((method) => method.name === "norm")?.span,
    "the extra method is reported at the method",
  );

  // The result is still a pure function of the table.
  assert.deepEqual(checkImpls(mixedTable).diagnostics, mixedResult.diagnostics);
});

// ---- 4. the existing fixtures ------------------------------------------------------------------

test("impl signature: the existing trait fixtures report what they reported before", () => {
  // 01, 02, 03 and 05 are the fixtures whose impls match their traits: the signature comparison
  // adds nothing to them. 06 is the one impl that does not match (E3011, E3012), 04 is the two
  // impls of one trait for one type (E3026), 07 names a trait the file does not declare (E3009).
  assert.deepEqual(checkImpls(tableOfFixture("01-bound-satisfied.setu")).diagnostics, []);
  assert.deepEqual(checkImpls(tableOfFixture("02-missing-impl.setu")).diagnostics, []);
  assert.deepEqual(checkImpls(tableOfFixture("03-bound-violation.setu")).diagnostics, []);
  assert.deepEqual(codes(checkImpls(tableOfFixture("04-ambiguous-impl.setu")).diagnostics), ["E3026"]);
  assert.deepEqual(checkImpls(tableOfFixture("05-trait-table.setu")).diagnostics, []);
  assert.deepEqual(codes(checkImpls(tableOfFixture("06-impl-methods.setu")).diagnostics), ["E3011", "E3012"]);
  assert.deepEqual(codes(checkImpls(tableOfFixture("07-unknown-trait.setu")).diagnostics), ["E3009"]);

  // `05-trait-table.setu` writes the receiver's placeholder type on the trait and the concrete
  // type on the impl for both of its traits, and `01-bound-satisfied.setu` writes the placeholder
  // on `other` as well: the Self rule is what keeps them clean.
  const table = tableOfFixture("05-trait-table.setu");
  assert.deepEqual(
    table.traits.get("Ord")?.methods.map((method) => [method.name, method.returnType]),
    [["cmp", "int"], ["lt", "bool"]],
    "the table records the return type of each trait method",
  );
  assert.deepEqual(
    table.traits.get("Ord")?.methods[0]?.params,
    [{ name: "self", type: "int" }, { name: "other", type: "int" }],
    "the table records each parameter's name and written type",
  );
});

// ---- 5. through `setuc check` ------------------------------------------------------------------

test("impl signature: setuc check reports the finding", () => {
  // The reproduction of audit finding B-03, as a file: before the fix this printed "ok (0
  // diagnostics)".
  const source = [
    "trait Show {",
    "  fn show(x: int) -> int",
    "}",
    "",
    "struct Bar { v: int }",
    "",
    "impl Show for Bar {",
    '  fn show() -> string { "bar" }',
    "}",
    "",
  ].join("\n");
  const diagnostics = analyzeSource(source).diagnostics;
  assert.ok(
    diagnostics.some((diagnostic) => diagnostic.code === "E3011"),
    `a wrong signature is E3011 from setuc check, got [${diagnostics.map((one) => one.code).join(", ")}]`,
  );

  // A matching impl is still clean through the front end.
  const valid = [
    "trait Show {",
    "  fn show(self: int, label: string) -> string",
    "}",
    "",
    "struct Bar { v: int }",
    "",
    "impl Show for Bar {",
    '  fn show(self: Bar, label: string) -> string { label }',
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    analyzeSource(valid).diagnostics.map((one) => one.code),
    [],
    "a matching impl reports nothing",
  );
});
