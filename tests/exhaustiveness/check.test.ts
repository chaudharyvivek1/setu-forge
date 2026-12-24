/** WP-014 acceptance test — the pattern matrix and the exhaustiveness checker (PASS-016,
 *  PASS-011, S-011).
 *
 * PASS-011 lists the two checks the pass makes — "Non-exhaustive match" and "unreachable
 * pattern" — and its invariants: "the pass never accepts a program it should reject", "the pass
 * is a pure function of its input", "diagnostics carry a stable code, a cause and a fix".
 * GRAM-006 and LANG-045 add the rules the checks follow: patterns are tried in order, an
 * unreachable pattern is a warning, a non-exhaustive match is an error, and "a guarded arm does
 * not make a match exhaustive". This file pins those down.
 *
 * Sections:
 *   1. "exhaustiveness: pattern matrix and match coverage" — the acceptance test itself: an
 *      exhaustive match passes, a missing case is reported with its witness, an unreachable arm
 *      is reported, and or-patterns and guards behave as the spec says;
 *   2. the fixture inventory: every `fail-*` fixture reports the code and the witness its name
 *      promises, and every other fixture is clean;
 *   3. the diagnostic records: W1006 is the plan's record verbatim, and every diagnostic the
 *      pass emits carries the record of its code;
 *   4. the pattern matrix: expansion of the AST patterns, specialisation, the default matrix,
 *      usefulness and the witnesses;
 *   5. coverage records, determinism and purity: the same input gives the same result, and the
 *      AST and the typed view are not modified.
 *
 * The fixtures live in tests/fixtures/exhaustiveness/: `NN-<what>.setu` are exhaustive matches,
 * and `fail-<what>.setu` must produce the diagnostic their name promises.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type {
  EnumPat,
  LiteralPat,
  OrPat,
  PatField,
  Pattern,
  StructPat,
  TuplePat,
} from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import type { Span } from "../../src/frontend/token.js";
import {
  checkExhaustiveness,
  checkExhaustivenessSource,
  checkResolvedFile,
  EXHAUSTIVENESS_CODES,
  type ExhaustivenessDiagnostic,
} from "../../src/exhaustiveness/check.js";
import {
  compareExhaustivenessDiagnostics,
  DIAGNOSTIC_RECORDS,
} from "../../src/exhaustiveness/diagnostics.js";
import {
  WILD,
  ctorArity,
  ctorKey,
  ctorPattern,
  defaultMatrix,
  expandPattern,
  hasGuard,
  headCtors,
  renderWitness,
  specialize,
  stripGuards,
  useful,
  type Ctor,
  type Matrix,
  type MatrixPattern,
  type PatternEnv,
  type SignatureEnv,
  type Witness,
} from "../../src/exhaustiveness/matrix.js";
import { typeCheckSource } from "../../src/typecheck/check.js";
import {
  BOOL,
  INT,
  listOf,
  named,
  tupleOf,
  type Type,
} from "../../src/types/types.js";

/** The compiled test runs from dist/tests/exhaustiveness, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "exhaustiveness");

/** What one `fail-*` fixture must report: the code, and the text of the witness or the arm. */
interface Expected {
  readonly code: "E4031" | "W1006";
  readonly detail: string;
}

/** Every `fail-*` fixture and what it must report. A fixture not listed here must be clean. */
const FAIL_FIXTURES: Readonly<Record<string, readonly Expected[]>> = {
  "fail-missing-variant.setu": [
    { code: "E4031", detail: "This match does not cover `Colour.Blue`." },
  ],
  "fail-missing-nested.setu": [
    { code: "E4031", detail: "This match does not cover `Box { colour: Colour.Green, n: _ }`." },
  ],
  "fail-guarded-arm-not-exhaustive.setu": [
    { code: "E4031", detail: "This match does not cover `Colour.Red`." },
  ],
  "fail-or-pattern-missing.setu": [
    { code: "E4031", detail: "This match does not cover `Colour.Blue`." },
  ],
  "fail-unreachable-arm.setu": [
    { code: "W1006", detail: "This arm is covered by an earlier arm." },
  ],
  "fail-unreachable-or-arm.setu": [
    { code: "W1006", detail: "This arm is covered by an earlier arm." },
  ],
  "fail-unreachable-guarded-arm.setu": [
    { code: "W1006", detail: "This arm is covered by an earlier arm." },
  ],
  "fail-literal-needs-wildcard.setu": [
    { code: "E4031", detail: "This match does not cover `_`." },
  ],
  "fail-list-needs-wildcard.setu": [
    { code: "E4031", detail: "This match does not cover `_`." },
  ],
};

/** Check a source text: the exhaustiveness diagnostics of the whole front end. */
function check(source: string): readonly ExhaustivenessDiagnostic[] {
  const result = checkExhaustivenessSource(source);
  assert.deepEqual(result.frontendDiagnostics, [], "the fixture must parse and resolve cleanly");
  assert.deepEqual(result.typeDiagnostics, [], "the fixture must type-check cleanly");
  return result.diagnostics;
}

/** The code and detail of each diagnostic, as a plain list for `deepEqual`. */
function summary(diagnostics: readonly ExhaustivenessDiagnostic[]): Expected[] {
  return diagnostics.map((one) => ({ code: one.code, detail: one.detail }));
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("exhaustiveness: pattern matrix and match coverage", () => {
  // An exhaustive match passes: every variant named, in any order.
  assert.deepEqual(
    check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red => 1
    Colour.Green => 2
  }
}
`),
    [],
  );

  // The same match with a wildcard covers the variants the arms do not name.
  assert.deepEqual(
    check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red => 1
    _ => 2
  }
}
`),
    [],
  );

  // A missing case is reported as an error with the witness value that is not covered
  // (E4031, ADR-011 "Every match must cover every case", GRAM-006 "a non-exhaustive match is
  // an error").
  const missing = check(`
enum Colour {
  Red
  Green
  Blue
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red => 1
    Colour.Green => 2
  }
}
`);
  assert.deepEqual(summary(missing), [
    { code: "E4031", detail: "This match does not cover `Colour.Blue`." },
  ]);
  const only = missing[0];
  assert.ok(only !== undefined);
  assert.equal(only.severity, "error");
  assert.equal(only.title, "Non-exhaustive match");
  assert.equal(only.cause, "A match does not cover every case of the value it matches on.");
  assert.equal(only.fix, "Add an arm for the missing case, or add a wildcard arm.");
  // The diagnostic points at the whole match expression, not at an arm.
  assert.ok(only.span.end > only.span.start);

  // An unreachable arm is reported as the plan's W1006 warning (GRAM-006: "an unreachable
  // pattern is a warning").
  const unreachable = check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour) -> int {
  match c {
    _ => 1
    Colour.Red => 2
  }
}
`);
  assert.deepEqual(summary(unreachable), [
    { code: "W1006", detail: "This arm is covered by an earlier arm." },
  ]);
  const arm = unreachable[0];
  assert.ok(arm !== undefined);
  assert.equal(arm.severity, "warning");
  assert.equal(arm.title, "Unreachable match arm");

  // Or-patterns: both branches count as covered, and the match is exhaustive when the
  // branches together cover every variant.
  assert.deepEqual(
    check(`
enum Colour {
  Red
  Green
  Blue
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red | Colour.Green => 1
    Colour.Blue => 2
  }
}
`),
    [],
  );

  // Or-patterns: the missing case is the variant neither branch names.
  assert.deepEqual(
    summary(
      check(`
enum Colour {
  Red
  Green
  Blue
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red | Colour.Green => 1
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `Colour.Blue`." }],
  );

  // An arm whose every or-branch an earlier arm already covers is unreachable.
  assert.deepEqual(
    summary(
      check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red => 1
    Colour.Green => 2
    Colour.Red | Colour.Green => 3
  }
}
`),
    ),
    [{ code: "W1006", detail: "This arm is covered by an earlier arm." }],
  );

  // A guarded arm does not make a match exhaustive (LANG-045: "a guarded arm does not make a
  // match exhaustive"): the guard may fail, so Colour.Red is still missing.
  assert.deepEqual(
    summary(
      check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour, n: int) -> int {
  match c {
    Colour.Red if n > 0 => 1
    Colour.Green => 2
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `Colour.Red`." }],
  );

  // A guarded arm plus a wildcard arm is exhaustive: the wildcard covers the case the guard
  // can let through.
  assert.deepEqual(
    check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour, n: int) -> int {
  match c {
    Colour.Red if n > 0 => 1
    _ => 2
  }
}
`),
    [],
  );

  // A guarded arm does not hide the arms below it: the same pattern unguarded afterwards is
  // reachable.
  assert.deepEqual(
    check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour, n: int) -> int {
  match c {
    Colour.Red if n > 0 => 1
    Colour.Red => 2
    Colour.Green => 3
  }
}
`),
    [],
  );

  // bool has exactly two constructors, so true and false together are exhaustive.
  assert.deepEqual(
    check(`
fn f(b: bool) -> int {
  match b {
    true => 1
    false => 2
  }
}
`),
    [],
  );

  // ... and one of them alone is not.
  assert.deepEqual(
    summary(
      check(`
fn f(b: bool) -> int {
  match b {
    true => 1
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `false`." }],
  );

  // An int has infinitely many values: literal arms alone never exhaust it, and the witness is
  // the wildcard.
  assert.deepEqual(
    summary(
      check(`
fn f(n: int) -> int {
  match n {
    1 => 1
    2 => 2
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `_`." }],
  );

  // A struct has one constructor, so the matrix recurses into the fields; the witness names
  // the field values that are left open.
  assert.deepEqual(
    summary(
      check(`
enum Colour {
  Red
  Green
}

struct Box {
  colour: Colour
  n: int
}

fn f(b: Box) -> int {
  match b {
    Box { colour: Colour.Red } => 1
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `Box { colour: Colour.Green, n: _ }`." }],
  );

  // A never-typed subject has no value, so any match on it is exhaustive (LANG-029).
  assert.deepEqual(
    check(`
fn f() -> int {
  match panic("no") {
    1 => 2
  }
}
`),
    [],
  );

  // Every match of a file is checked, including one nested in an arm body.
  assert.deepEqual(
    summary(
      check(`
enum Colour {
  Red
  Green
}

fn f(c: Colour) -> int {
  match c {
    Colour.Red => match c {
      Colour.Green => 1
    }
    Colour.Green => 2
  }
}
`),
    ),
    [{ code: "E4031", detail: "This match does not cover `Colour.Red`." }],
  );
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

test("exhaustiveness: fixture inventory", () => {
  const files = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.ok(files.length >= 10, "the fixture folder must hold the cases the plan names");
  assert.ok(files.some((name) => name.startsWith("fail-")));

  for (const name of files) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const result = checkExhaustivenessSource(source);
    assert.deepEqual(result.frontendDiagnostics, [], `${name}: the front end must be clean`);
    assert.deepEqual(result.typeDiagnostics, [], `${name}: the type checker must be clean`);
    const expected = FAIL_FIXTURES[name];
    if (expected === undefined) {
      assert.deepEqual(
        summary(result.diagnostics),
        [],
        `${name}: an exhaustive fixture must report nothing`,
      );
      assert.ok(
        result.matches.every((one) => one.exhaustive),
        `${name}: every match must be exhaustive`,
      );
    } else {
      assert.deepEqual(summary(result.diagnostics), [...expected], `${name}: the diagnostics`);
    }
  }

  // Every `fail-*` fixture is in the table above: a new one cannot be added without saying
  // what it must report.
  for (const name of files) {
    if (name.startsWith("fail-")) {
      assert.ok(name in FAIL_FIXTURES, `${name}: must be listed in FAIL_FIXTURES`);
    }
  }
});

// ---- 3. the diagnostic records -----------------------------------------------------------------

test("exhaustiveness: diagnostic records are the plan's records", () => {
  // W1006 is the plan's record, verbatim (docs/setu-plan/02-compiler/diagnostics/W1006.md,
  // "Compiler record").
  const w1006 = DIAGNOSTIC_RECORDS.W1006;
  assert.deepEqual(
    {
      code: w1006.code,
      severity: w1006.severity,
      title: w1006.title,
      cause: w1006.cause,
      fix: w1006.fix,
    },
    {
      code: "W1006",
      severity: "warning",
      title: "Unreachable match arm",
      cause: "An earlier arm already covers this pattern.",
      fix: "Remove or reorder the arm.",
    },
  );

  // E4031 is this pass's record for the code the plan's catalogue does not have yet (see the
  // module comment in src/exhaustiveness/diagnostics.ts). It follows the plan's style: a
  // stable code, an error severity, and a title, a cause and a fix (PROC-017).
  const e4031 = DIAGNOSTIC_RECORDS.E4031;
  assert.equal(e4031.code, "E4031");
  assert.equal(e4031.severity, "error");
  assert.equal(e4031.title, "Non-exhaustive match");
  assert.ok(e4031.cause.length > 0 && e4031.fix.length > 0);

  // The code list names both, and no code is reported with another code's record.
  assert.deepEqual([...EXHAUSTIVENESS_CODES].sort(), ["E4031", "W1006"]);
  for (const name of readdirSync(FIXTURES)) {
    if (!name.endsWith(".setu")) continue;
    const result = checkExhaustivenessSource(readFileSync(join(FIXTURES, name), "utf8"));
    for (const diagnostic of result.diagnostics) {
      const record = DIAGNOSTIC_RECORDS[diagnostic.code];
      assert.equal(diagnostic.title, record.title, name);
      assert.equal(diagnostic.cause, record.cause, name);
      assert.equal(diagnostic.fix, record.fix, name);
      assert.equal(diagnostic.severity, record.severity, name);
    }
  }
});

// ---- 4. the pattern matrix ---------------------------------------------------------------------

/** The declarations the matrix unit tests match on. */
const ENUM_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  Colour: ["Red", "Green", "Blue"],
  Small: ["A", "B"],
};

/** A struct the tests match on: two fields, `x` then `y`, both `int`. */
const POINT_FIELDS: readonly string[] = ["x", "y"];

/** The hooks the matrix needs, over the small type universe the tests use. */
const matrixEnv: SignatureEnv & PatternEnv = {
  structFields(structName: string): readonly string[] | null {
    return structName === "Point" ? POINT_FIELDS : null;
  },
  signature(type: Type) {
    if (type.kind === "never") return { constructors: [], complete: true };
    if (type.kind === "prim" && type.name === "bool") {
      return {
        constructors: [
          { kind: "bool", value: true },
          { kind: "bool", value: false },
        ],
        complete: true,
      };
    }
    if (type.kind === "tuple") {
      return { constructors: [{ kind: "tuple", arity: type.elements.length }], complete: true };
    }
    if (type.kind === "named") {
      const variants = ENUM_VARIANTS[type.name];
      if (variants !== undefined) {
        return {
          constructors: variants.map((variant) => ({
            kind: "enum" as const,
            enumName: type.name,
            variant,
          })),
          complete: true,
        };
      }
      if (type.name === "Point") {
        return {
          constructors: [{ kind: "struct", structName: "Point", fields: POINT_FIELDS }],
          complete: true,
        };
      }
    }
    return { constructors: [], complete: false };
  },
  argumentTypes(ctor: Ctor, type: Type): readonly Type[] {
    if (ctor.kind === "struct" && type.kind === "named" && type.name === "Point") {
      return [INT, INT];
    }
    if (ctor.kind === "tuple" && type.kind === "tuple") return type.elements;
    if (ctor.kind === "list" && type.kind === "list") return [type.element];
    return [];
  },
};

/** A span for a pattern the test builds by hand. */
function span(start: number): Span {
  return { start, end: start + 1 };
}

const COLOUR: Type = named("Colour");
const SMALL: Type = named("Small");
const POINT: Type = named("Point");
const PAIR: Type = tupleOf([BOOL, BOOL]);

function wild(): Pattern {
  return { kind: "wildcardPat", span: span(0) };
}

function ident(name: string): Pattern {
  return { kind: "identPat", name, span: span(0) };
}

function enumP(enumName: string, variant: string): EnumPat {
  return { kind: "enumPat", enumName, variant, span: span(0) };
}

function lit(literalKind: LiteralPat["literalKind"], text: string): LiteralPat {
  return { kind: "literalPat", literalKind, text, span: span(0) };
}

function orP(left: Pattern, right: Pattern): OrPat {
  return { kind: "orPat", left, right, span: span(0) };
}

function tupleP(elements: readonly Pattern[]): TuplePat {
  return { kind: "tuplePat", elements, span: span(0) };
}

function structP(structName: string, fields: readonly PatField[]): StructPat {
  return { kind: "structPat", structName, fields, span: span(0) };
}

function field(name: string, pattern: Pattern | null): PatField {
  return { kind: "patField", name, pattern, span: span(0) };
}

/** The key of the head of a matrix pattern, or `null` for a wildcard. */
function keyOf(pattern: MatrixPattern): string | null {
  return pattern.kind === "wild" ? null : ctorKey(pattern.ctor);
}

test("exhaustiveness: pattern matrix expansion", () => {
  // `_` and an identifier both cover every value.
  assert.deepEqual(expandPattern(wild(), matrixEnv), [WILD]);
  assert.deepEqual(expandPattern(ident("x"), matrixEnv), [WILD]);

  // A binding `x @ p` covers what its inner pattern covers.
  const binding: Pattern = { kind: "atPat", name: "x", pattern: enumP("Colour", "Red"), span: span(0) };
  assert.deepEqual(
    expandPattern(binding, matrixEnv).map(keyOf),
    ["enum:Colour.Red"],
  );

  // A literal becomes a constructor: true and false are the two bool constructors.
  assert.deepEqual(
    expandPattern(lit("bool", "true"), matrixEnv).map(keyOf),
    ["bool:true"],
  );
  assert.deepEqual(expandPattern(lit("int", "1"), matrixEnv).map(keyOf), ["literal:int:1"]);

  // An enum pattern is its variant, with no arguments.
  const red = expandPattern(enumP("Colour", "Red"), matrixEnv);
  assert.equal(red.length, 1);
  assert.equal(keyOf(red[0] ?? WILD), "enum:Colour.Red");
  assert.equal(ctorArity({ kind: "enum", enumName: "Colour", variant: "Red" }), 0);

  // An or-pattern is one pattern per branch, in source order.
  assert.deepEqual(
    expandPattern(orP(enumP("Colour", "Red"), enumP("Colour", "Green")), matrixEnv).map(keyOf),
    ["enum:Colour.Red", "enum:Colour.Green"],
  );

  // A tuple pattern with an or-pattern inside expands to the cross product of its branches.
  const tuple = expandPattern(
    tupleP([orP(lit("bool", "true"), lit("bool", "false")), lit("bool", "true")]),
    matrixEnv,
  );
  assert.equal(tuple.length, 2);
  assert.deepEqual(tuple.map(keyOf), ["tuple:2", "tuple:2"]);
  const first = tuple[0];
  const second = tuple[1];
  if (first === undefined || first.kind !== "ctor" || second === undefined || second.kind !== "ctor") {
    assert.fail("a tuple pattern must expand to tuple constructors");
  }
  assert.deepEqual(first.args.map(keyOf), ["bool:true", "bool:true"]);
  assert.deepEqual(second.args.map(keyOf), ["bool:false", "bool:true"]);

  // A struct pattern becomes the struct constructor with one argument per declared field, in
  // declaration order; a field the pattern leaves out is a wildcard.
  const partial = expandPattern(structP("Point", [field("y", lit("int", "2"))]), matrixEnv);
  assert.equal(partial.length, 1);
  const structRow = partial[0];
  assert.ok(structRow !== undefined && structRow.kind === "ctor");
  assert.equal(keyOf(structRow), "struct:Point");
  assert.equal(structRow.ctor.kind === "struct" ? structRow.ctor.fields.join(",") : "", "x,y");
  assert.deepEqual(structRow.args.map(keyOf), [null, "literal:int:2"]);

  // A shorthand field (`Point { x }`) binds the field, so it covers every value of it.
  const shorthand = expandPattern(structP("Point", [field("x", null)]), matrixEnv);
  const shorthandRow = shorthand[0];
  assert.ok(shorthandRow !== undefined && shorthandRow.kind === "ctor");
  assert.deepEqual(shorthandRow.args.map(keyOf), [null, null]);

  // A struct name no declaration answers to has no known shape: one constructor with no
  // arguments, which can never complete a signature.
  const unknown = expandPattern(structP("Nope", [field("x", lit("int", "1"))]), matrixEnv);
  const unknownRow = unknown[0];
  assert.ok(unknownRow !== undefined && unknownRow.kind === "ctor");
  assert.equal(unknownRow.ctor.kind === "struct" ? unknownRow.ctor.fields.length : -1, 0);
  assert.equal(unknownRow.args.length, 0);

  // A list pattern is a constructor of its length, applied to its elements.
  const emptyList = expandPattern({ kind: "listPat", elements: [], span: span(0) }, matrixEnv);
  assert.deepEqual(emptyList.map(keyOf), ["list:0"]);
  const oneList = expandPattern(
    { kind: "listPat", elements: [ident("x")], span: span(0) },
    matrixEnv,
  );
  const oneRow = oneList[0];
  assert.ok(oneRow !== undefined && oneRow.kind === "ctor");
  assert.equal(ctorArity(oneRow.ctor), 1);
  assert.deepEqual(oneRow.args.map(keyOf), [null]);

  // A guard is stripped: `p if e` expands as `p`, and the matrix never sees the guard.
  const guarded: Pattern = {
    kind: "guardPat",
    pattern: enumP("Colour", "Red"),
    guard: { kind: "literal", literalKind: "bool", text: "true", span: span(0) },
    span: span(0),
  };
  assert.equal(hasGuard(guarded), true);
  assert.equal(hasGuard(enumP("Colour", "Red")), false);
  assert.deepEqual(
    expandPattern(stripGuards(guarded), matrixEnv).map(keyOf),
    ["enum:Colour.Red"],
  );
  assert.equal(stripGuards(guarded).kind, "enumPat");
});

test("exhaustiveness: specialisation and the default matrix", () => {
  const red = ctorPattern({ kind: "enum", enumName: "Colour", variant: "Red" }, []);
  const green = ctorPattern({ kind: "enum", enumName: "Colour", variant: "Green" }, []);
  const matrix: Matrix = [[red], [green], [WILD]];

  // Specialising on Red keeps the Red row and the wildcard row (opened to the constructor's
  // arity, which is zero here), and drops the Green row.
  assert.deepEqual(specialize(matrix, red.ctor), [[], []]);
  assert.deepEqual(specialize(matrix, green.ctor), [[], []]);
  assert.deepEqual(specialize(matrix, { kind: "enum", enumName: "Colour", variant: "Blue" }), [[]]);

  // The default matrix is the wildcard rows with the wildcard dropped.
  assert.deepEqual(defaultMatrix(matrix), [[]]);

  // The constructors at the head of the first column, in order, without the wildcard.
  assert.deepEqual(headCtors(matrix).map(ctorKey), ["enum:Colour.Red", "enum:Colour.Green"]);

  // A struct constructor opens its fields as columns: a struct row keeps its arguments, a
  // wildcard row gets one wildcard per field.
  const point = ctorPattern({ kind: "struct", structName: "Point", fields: ["x", "y"] }, [
    ctorPattern({ kind: "literal", literalKind: "int", text: "1" }, []),
    WILD,
  ]);
  const structMatrix: Matrix = [[point], [WILD]];
  const opened = specialize(structMatrix, { kind: "struct", structName: "Point", fields: ["x", "y"] });
  assert.equal(opened.length, 2);
  assert.deepEqual(opened[0]?.map(keyOf), ["literal:int:1", null]);
  assert.deepEqual(opened[1]?.map(keyOf), [null, null]);
});

test("exhaustiveness: usefulness and witnesses", () => {
  const red = ctorPattern({ kind: "enum", enumName: "Colour", variant: "Red" }, []);
  const green = ctorPattern({ kind: "enum", enumName: "Colour", variant: "Green" }, []);
  const blue = ctorPattern({ kind: "enum", enumName: "Colour", variant: "Blue" }, []);
  const trueP = ctorPattern({ kind: "bool", value: true }, []);
  const falseP = ctorPattern({ kind: "bool", value: false }, []);

  // Every variant covered: a wildcard row is not useful, so the match is exhaustive.
  assert.equal(useful([[red], [green], [blue]], [WILD], [COLOUR], matrixEnv), null);

  // One variant missing: the witness names it.
  assert.deepEqual(useful([[red], [green]], [WILD], [COLOUR], matrixEnv), [blue]);

  // A row that is covered by the rows above it is not useful; a row that is not is.
  assert.equal(useful([[red]], [red], [COLOUR], matrixEnv), null);
  assert.deepEqual(useful([[red]], [green], [COLOUR], matrixEnv), [green]);

  // bool: both values covered is exhaustive, one value alone leaves the other as the witness.
  assert.equal(useful([[trueP], [falseP]], [WILD], [BOOL], matrixEnv), null);
  assert.deepEqual(useful([[trueP]], [WILD], [BOOL], matrixEnv), [falseP]);

  // A tuple has one constructor, so the matrix recurses into its elements: four rows cover a
  // pair of bools, three rows leave the fourth as the witness.
  const pair = (a: MatrixPattern, b: MatrixPattern): MatrixPattern =>
    ctorPattern({ kind: "tuple", arity: 2 }, [a, b]);
  const four: Matrix = [
    [pair(trueP, trueP)],
    [pair(trueP, falseP)],
    [pair(falseP, trueP)],
    [pair(falseP, falseP)],
  ];
  assert.equal(useful(four, [WILD], [PAIR], matrixEnv), null);
  assert.deepEqual(useful(four.slice(0, 3), [WILD], [PAIR], matrixEnv), [pair(falseP, falseP)]);
  // One row that names the first element and covers the second leaves every pair with a
  // `false` first element uncovered; the witness the matrix names is the first such value.
  assert.deepEqual(
    useful([[pair(trueP, WILD)]], [WILD], [PAIR], matrixEnv),
    [pair(falseP, trueP)],
  );

  // A struct is covered when its fields are: `Point { x: 1 }` alone leaves the rest open.
  const point = ctorPattern({ kind: "struct", structName: "Point", fields: ["x", "y"] }, [
    ctorPattern({ kind: "literal", literalKind: "int", text: "1" }, []),
    WILD,
  ]);
  assert.deepEqual(useful([[point]], [WILD], [POINT], matrixEnv), [
    ctorPattern({ kind: "struct", structName: "Point", fields: ["x", "y"] }, [WILD, WILD]),
  ]);

  // An int has infinitely many values: a wildcard row is always useful, and the witness is the
  // wildcard.
  const one = ctorPattern({ kind: "literal", literalKind: "int", text: "1" }, []);
  assert.deepEqual(useful([[one]], [WILD], [INT], matrixEnv), [{ kind: "wild" }]);
  // ... and a wildcard row covers a literal row below it.
  assert.equal(useful([[WILD]], [one], [INT], matrixEnv), null);

  // A list is never exhausted by a pattern that names a length.
  const empty = ctorPattern({ kind: "list", length: 0 }, []);
  assert.deepEqual(useful([[empty]], [WILD], [listOf(INT)], matrixEnv), [{ kind: "wild" }]);

  // An uninhabited type (`never`) has no value to leave uncovered.
  assert.equal(useful([], [WILD], [{ kind: "never" }], matrixEnv), null);

  // A column past the end of the type list is an unknown type: only a wildcard covers it.
  assert.deepEqual(useful([], [WILD], [], matrixEnv), [{ kind: "wild" }]);

  // `useful` is pure: it does not change the matrix it is given.
  const matrix: Matrix = [[red], [green]];
  const before = JSON.stringify(matrix);
  useful(matrix, [WILD], [COLOUR], matrixEnv);
  assert.equal(JSON.stringify(matrix), before);
});

test("exhaustiveness: witness rendering", () => {
  assert.equal(renderWitness({ kind: "wild" }), "_");
  assert.equal(renderWitness({ kind: "ctor", ctor: { kind: "enum", enumName: "Colour", variant: "Blue" }, args: [] }), "Colour.Blue");
  assert.equal(renderWitness({ kind: "ctor", ctor: { kind: "bool", value: false }, args: [] }), "false");
  assert.equal(renderWitness({ kind: "ctor", ctor: { kind: "literal", literalKind: "int", text: "7" }, args: [] }), "7");
  assert.equal(
    renderWitness({
      kind: "ctor",
      ctor: { kind: "tuple", arity: 2 },
      args: [
        { kind: "ctor", ctor: { kind: "bool", value: true }, args: [] },
        { kind: "wild" },
      ],
    }),
    "(true, _)",
  );
  assert.equal(
    renderWitness({
      kind: "ctor",
      ctor: { kind: "list", length: 1 },
      args: [{ kind: "wild" }],
    }),
    "[_]",
  );
  assert.equal(
    renderWitness({
      kind: "ctor",
      ctor: { kind: "struct", structName: "Box", fields: ["colour", "n"] },
      args: [
        { kind: "ctor", ctor: { kind: "enum", enumName: "Colour", variant: "Green" }, args: [] },
        { kind: "wild" },
      ],
    }),
    "Box { colour: Colour.Green, n: _ }",
  );
  assert.equal(
    renderWitness({ kind: "ctor", ctor: { kind: "struct", structName: "Unit", fields: [] }, args: [] }),
    "Unit {}",
  );
});

// ---- 5. coverage records, determinism and purity ----------------------------------------------

test("exhaustiveness: coverage records, determinism and purity", () => {
  const source = readFileSync(join(FIXTURES, "fail-missing-variant.setu"), "utf8");

  // The pass is a pure function of its input: the same source gives the same result twice.
  const first = checkExhaustivenessSource(source);
  const second = checkExhaustivenessSource(source);
  assert.deepEqual(first.diagnostics, second.diagnostics);
  assert.deepEqual(first.matches, second.matches);

  // The coverage record of the match names the witness and the arms it has.
  assert.equal(first.matches.length, 1);
  const coverage = first.matches[0];
  assert.ok(coverage !== undefined);
  assert.equal(coverage.exhaustive, false);
  assert.equal(coverage.witness, "Colour.Blue");
  assert.equal(coverage.subjectType, "Colour");
  assert.equal(coverage.arms, 2);
  assert.deepEqual(coverage.unreachableArms, []);

  // An unreachable arm is named by its index in the coverage record.
  const unreachable = checkExhaustivenessSource(
    readFileSync(join(FIXTURES, "fail-unreachable-arm.setu"), "utf8"),
  );
  const armCoverage = unreachable.matches[0];
  assert.ok(armCoverage !== undefined);
  assert.equal(armCoverage.exhaustive, true);
  assert.equal(armCoverage.witness, null);
  assert.deepEqual(armCoverage.unreachableArms, [1]);

  // The AST and the typed view are not modified by the check.
  const checked = typeCheckSource(source);
  const astBefore = JSON.stringify(checked.ast);
  const entriesBefore = checked.types.entries.length;
  const diagnostics = checkExhaustiveness(checked.ast, checked.types);
  assert.equal(JSON.stringify(checked.ast), astBefore);
  assert.equal(checked.types.entries.length, entriesBefore);
  assert.deepEqual(diagnostics.diagnostics, first.diagnostics);

  // A caller that runs the passes in order gets the same diagnostics through the resolved-file
  // entry point.
  const lowered = lower(parse(lex(source).tokens).tree);
  const resolution = resolveNames(lowered.ast);
  const fromResolved = checkResolvedFile(resolution.ast, resolution);
  assert.deepEqual(fromResolved.diagnostics, first.diagnostics);

  // The diagnostics are sorted: by span start, then end, then code, then detail.
  const both = checkExhaustivenessSource(
    readFileSync(join(FIXTURES, "fail-unreachable-or-arm.setu"), "utf8"),
  );
  const sorted = [...both.diagnostics].sort(compareExhaustivenessDiagnostics);
  assert.deepEqual(both.diagnostics, sorted);

  // The witness of a match the pass accepts is `null`, never a stale string.
  const clean = checkExhaustivenessSource(
    readFileSync(join(FIXTURES, "01-exhaustive-enum.setu"), "utf8"),
  );
  assert.ok(clean.matches.every((one) => one.exhaustive && one.witness === null));

  // A witness value built by hand compares equal to the one the matrix builds.
  const witness: Witness = { kind: "wild" };
  assert.equal(renderWitness(witness), "_");
});
