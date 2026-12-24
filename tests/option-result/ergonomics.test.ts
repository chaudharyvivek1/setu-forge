/** WP-016 acceptance test — Option and Result ergonomics.
 *
 * The work package asks for the ergonomics the language reference describes: the `?` propagation
 * operator (LANG-068), `??` (LANG-020), `.unwrap_or(default)` and `if let`-style use, with the
 * type rules for each and the diagnostics they report.
 *
 * Sections:
 *   1. "option-result: ergonomics" — the acceptance test itself: `?` on a Result and on an
 *      Option type is typed correctly; a `?` in a function with a mismatched return type is a
 *      diagnostic (E4022); `??` on an optional gives the fallback type; `.unwrap_or` and
 *      `if let` behave the same way;
 *   2. the fixture inventory: every case of tests/fixtures/option-result/cases.json gives the
 *      type and the codes it names, and every `fail-*.setu` fixture names a code the module
 *      has a record for;
 *   3. the diagnostic records: the plan's records are verbatim and every diagnostic carries the
 *      record of its code;
 *   4. the desugaring: what each construct means as a `match`;
 *   5. purity and determinism: the same types give the same result, and the inputs are not
 *      changed.
 *
 * The type-level fixtures live in tests/fixtures/option-result/cases.json; the `.setu` files
 * beside them are the plan's source examples, written down for the record. They are not parsed:
 * the frontend has no `?` or `if let` node yet (see summary.md, "gaps").
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Span } from "../../src/frontend/token.js";
import {
  ERGONOMICS_RECORDS,
  coalesce,
  compareErgonomicsDiagnostics,
  ergonomicsDiagnostic,
  ifLet,
  isOptionType,
  isResultType,
  propagate,
  shapeOf,
  unwrapOr,
  type ErgonomicsCode,
  type ErgonomicsDiagnostic,
} from "../../src/option-result/ergonomics.js";
import {
  desugarCoalesce,
  desugarIfLet,
  desugarIfLetOf,
  desugarPropagation,
  desugarPropagationOf,
  desugarUnwrapOr,
  renderDesugarMatch,
} from "../../src/option-result/desugar.js";
import {
  INT,
  NEVER,
  STRING,
  listOf,
  named,
  optionalOf,
  renderType,
  type Type,
} from "../../src/types/types.js";

/** The compiled test runs from dist/tests/option-result, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "option-result");

/** A span in the middle of a line, the same for every case: the rules do not depend on it. */
const SPAN: Span = Object.freeze({ start: 10, end: 20 });

/** `Result[int, IoError]`, the type every Result case starts from. */
const IO_ERROR = named("IoError");
const APP_ERROR = named("AppError");
const RESULT_INT_IO: Type = named("Result", [INT, IO_ERROR]);

/** The codes of a diagnostic list, in order. */
function codesOf(diagnostics: readonly ErgonomicsDiagnostic[]): string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

/** Assert that a diagnostic list is exactly the codes named, and return it. */
function assertCodes(diagnostics: readonly ErgonomicsDiagnostic[], expected: readonly string[]): void {
  assert.deepEqual(codesOf(diagnostics), [...expected]);
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("option-result: ergonomics", () => {
  // `?` on a Result type: the expression is the Ok value, and the use is clean when the
  // function returns a Result whose value and error types agree.
  const result = propagate(RESULT_INT_IO, { returnType: RESULT_INT_IO }, SPAN);
  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(renderType(result.type), "int", "the Ok value type");

  // The error type converts into the function's error type through a declared From impl
  // (LANG-068), so the caller's oracle decides, and without one the use is E4023.
  const converted = propagate(
    RESULT_INT_IO,
    { returnType: named("Result", [INT, APP_ERROR]) },
    SPAN,
    { converts: (from, to) => renderType(from) === "IoError" && renderType(to) === "AppError" },
  );
  assert.equal(converted.ok, true);
  assert.equal(renderType(converted.type), "int");
  const unconverted = propagate(
    RESULT_INT_IO,
    { returnType: named("Result", [INT, APP_ERROR]) },
    SPAN,
  );
  assert.equal(unconverted.ok, false);
  assertCodes(unconverted.diagnostics, ["E4023"]);
  assert.equal(unconverted.diagnostics[0]?.title, "Error type mismatch in ?");
  assert.equal(unconverted.diagnostics[0]?.detail, "`IoError` does not convert to `AppError`.");

  // `?` on an Option type: the expression is the inner type.
  const option = propagate(optionalOf(STRING), { returnType: optionalOf(STRING) }, SPAN);
  assert.equal(option.ok, true);
  assert.deepEqual(option.diagnostics, []);
  assert.equal(renderType(option.type), "string", "the Some value type");

  // `?` in a function with a mismatched return type is a diagnostic: the function returns an
  // int, which is neither a Result nor an Option (E4022).
  const wrongReturn = propagate(optionalOf(STRING), { returnType: INT }, SPAN);
  assert.equal(wrongReturn.ok, false);
  assertCodes(wrongReturn.diagnostics, ["E4022"]);
  assert.equal(wrongReturn.diagnostics[0]?.title, "? used in a function that does not return Result");
  assert.equal(wrongReturn.diagnostics[0]?.cause, "The ? operator needs a Result or Option return type.");
  assert.equal(
    wrongReturn.diagnostics[0]?.detail,
    "The function returns `int`; `?` on `string?` needs an Option return type.",
  );

  // A Result `?` in a function returning an Option, and at module level, are E4022 too.
  assertCodes(
    propagate(RESULT_INT_IO, { returnType: optionalOf(INT) }, SPAN).diagnostics,
    ["E4022"],
  );
  assertCodes(propagate(optionalOf(INT), { returnType: null }, SPAN).diagnostics, ["E4022"]);

  // `??` on an optional gives the fallback type; on an `none` default it is the fallback's
  // type, and on a value that is not optional it is E4021.
  const fallback = coalesce(optionalOf(STRING), STRING, SPAN);
  assert.equal(fallback.ok, true);
  assert.equal(renderType(fallback.type), "string", "the fallback type");
  const noneDefault = coalesce(optionalOf(NEVER), INT, SPAN);
  assert.equal(noneDefault.ok, true);
  assert.equal(renderType(noneDefault.type), "int", "`none ?? 0` is an int");
  const notOptional = coalesce(INT, INT, SPAN);
  assert.equal(notOptional.ok, false);
  assertCodes(notOptional.diagnostics, ["E4021"]);
  assert.equal(notOptional.diagnostics[0]?.title, "Cannot unwrap a non-optional");

  // `.unwrap_or(default)` is the method form of the same rule.
  const unwrapped = unwrapOr(optionalOf(INT), INT, SPAN);
  assert.equal(unwrapped.ok, true);
  assert.equal(renderType(unwrapped.type), "int");
  const badDefault = unwrapOr(optionalOf(INT), STRING, SPAN);
  assertCodes(badDefault.diagnostics, ["E4004"]);
  assert.equal(badDefault.diagnostics[0]?.detail, "Found `string`, expected `int`.");

  // `if let`-style use: the bound name has the payload type and the branches must agree.
  const ifLetOption = ifLet(optionalOf(INT), STRING, STRING, SPAN);
  assert.equal(ifLetOption.ok, true);
  assert.equal(ifLetOption.boundType === null ? "null" : renderType(ifLetOption.boundType), "int");
  assert.equal(renderType(ifLetOption.type), "string");
  const ifLetResult = ifLet(RESULT_INT_IO, INT, INT, SPAN);
  assert.equal(ifLetResult.ok, true);
  assert.equal(ifLetResult.boundType === null ? "null" : renderType(ifLetResult.boundType), "int");
  const ifLetBranches = ifLet(optionalOf(INT), INT, STRING, SPAN);
  assertCodes(ifLetBranches.diagnostics, ["E4017"]);
  const ifLetNotOption = ifLet(INT, INT, INT, SPAN);
  assertCodes(ifLetNotOption.diagnostics, ["E4036"]);
  assert.equal(ifLetNotOption.boundType, null);

  // A `?` on a value that is neither a Result nor an Option is E4034, not E4022: the operand
  // is the mistake, not the return type.
  const notPropagatable = propagate(INT, { returnType: RESULT_INT_IO }, SPAN);
  assert.equal(notPropagatable.ok, false);
  assertCodes(notPropagatable.diagnostics, ["E4034"]);
  assert.equal(notPropagatable.diagnostics[0]?.title, "? applied to a value that is not a Result or Option");
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

/** One type-level case, as tests/fixtures/option-result/cases.json writes it. */
interface PropagateCase {
  readonly name: string;
  readonly operand: string;
  readonly returns: string | null;
  readonly converts: readonly (readonly [string, string])[];
  readonly type: string;
  readonly codes: readonly string[];
}

interface BinaryCase {
  readonly name: string;
  readonly left: string;
  readonly right: string;
  readonly type: string;
  readonly codes: readonly string[];
}

interface UnwrapOrCase {
  readonly name: string;
  readonly receiver: string;
  readonly fallback: string;
  readonly type: string;
  readonly codes: readonly string[];
}

interface IfLetCase {
  readonly name: string;
  readonly scrutinee: string;
  readonly then: string;
  readonly else: string;
  readonly bound: string | null;
  readonly type: string;
  readonly codes: readonly string[];
}

interface CaseTable {
  readonly propagate: readonly PropagateCase[];
  readonly coalesce: readonly BinaryCase[];
  readonly unwrapOr: readonly UnwrapOrCase[];
  readonly ifLet: readonly IfLetCase[];
}

/** A reader for the Setu type spelling the fixture uses: `int`, `string?`, `never?`,
 *  `Result[int, IoError]`, `list[int]`. It is the test's own reader, not the compiler's. */
function readType(text: string): Type {
  let at = 0;
  const fail = (what: string): never => {
    throw new Error(`type text \`${text}\`: ${what} at ${at}`);
  };
  const skip = (): void => {
    while (text.charAt(at) === " ") at += 1;
  };
  const ident = (): string => {
    skip();
    const start = at;
    while (/[A-Za-z0-9_]/.test(text.charAt(at))) at += 1;
    if (at === start) fail("expected a name");
    return text.slice(start, at);
  };
  const atom = (): Type => {
    const name = ident();
    skip();
    const args: Type[] = [];
    if (text.charAt(at) === "[") {
      at += 1;
      args.push(type());
      skip();
      while (text.charAt(at) === ",") {
        at += 1;
        args.push(type());
        skip();
      }
      if (text.charAt(at) !== "]") fail("expected ]");
      at += 1;
    }
    if (name === "never") return NEVER;
    if (name === "int" && args.length === 0) return INT;
    if (name === "string" && args.length === 0) return STRING;
    if (name === "list" && args.length === 1) {
      const element = args[0];
      if (element !== undefined) return listOf(element);
    }
    return named(name, args);
  };
  const type = (): Type => {
    let result = atom();
    for (;;) {
      skip();
      if (text.charAt(at) !== "?") return result;
      at += 1;
      result = optionalOf(result);
    }
  };
  const parsed = type();
  skip();
  if (at !== text.length) fail("trailing text");
  return parsed;
}

function readCases(): CaseTable {
  const raw: unknown = JSON.parse(readFileSync(join(FIXTURES, "cases.json"), "utf8"));
  assert.ok(typeof raw === "object" && raw !== null, "cases.json is an object");
  return raw as CaseTable;
}

test("option-result: every fixture case gives the type and the codes it names", () => {
  const table = readCases();
  assert.ok(table.propagate.length > 0, "the fixture has propagate cases");

  for (const one of table.propagate) {
    const operand = readType(one.operand);
    const converts = new Set(one.converts.map(([from, to]) => `${from}>${to}`));
    const result = propagate(
      operand,
      { returnType: one.returns === null ? null : readType(one.returns) },
      SPAN,
      {
        converts: (from, to) => converts.has(`${renderType(from)}>${renderType(to)}`),
      },
    );
    assert.equal(renderType(result.type), one.type, `propagate ${one.name}: the type`);
    assertCodes(result.diagnostics, one.codes);
    assert.equal(result.ok, one.codes.length === 0, `propagate ${one.name}: ok`);
  }

  for (const one of table.coalesce) {
    const result = coalesce(readType(one.left), readType(one.right), SPAN);
    assert.equal(renderType(result.type), one.type, `coalesce ${one.name}: the type`);
    assertCodes(result.diagnostics, one.codes);
  }

  for (const one of table.unwrapOr) {
    const result = unwrapOr(readType(one.receiver), readType(one.fallback), SPAN);
    assert.equal(renderType(result.type), one.type, `unwrapOr ${one.name}: the type`);
    assertCodes(result.diagnostics, one.codes);
  }

  for (const one of table.ifLet) {
    const result = ifLet(
      readType(one.scrutinee),
      readType(one.then),
      readType(one.else),
      SPAN,
    );
    assert.equal(renderType(result.type), one.type, `ifLet ${one.name}: the type`);
    assert.equal(
      result.boundType === null ? null : renderType(result.boundType),
      one.bound,
      `ifLet ${one.name}: the bound type`,
    );
    assertCodes(result.diagnostics, one.codes);
  }
});

test("option-result: the source fixtures name codes the module has a record for", () => {
  const files = readdirSync(FIXTURES).filter((name) => name.endsWith(".setu"));
  assert.ok(files.length > 0, "there are .setu fixtures");
  const failureFiles = files.filter((name) => name.startsWith("fail-"));
  assert.ok(failureFiles.length > 0, "there are failure fixtures");
  for (const name of failureFiles) {
    const text = readFileSync(join(FIXTURES, name), "utf8");
    const match = /^\/\/\s*(E\d{4}):/.exec(text);
    assert.ok(match !== null, `${name} names its code on the first line`);
    const code = match[1] as ErgonomicsCode;
    assert.ok(
      Object.prototype.hasOwnProperty.call(ERGONOMICS_RECORDS, code),
      `${name}: ${code} is a code the module records`,
    );
    assert.ok(text.includes("?"), `${name} shows the construct it fails on`);
  }
  // The clean fixtures show the constructs themselves.
  const clean = files.filter((name) => !name.startsWith("fail-"));
  const all = clean.map((name) => readFileSync(join(FIXTURES, name), "utf8")).join("\n");
  assert.ok(all.includes(")?"), "a clean fixture propagates with ?");
  assert.ok(all.includes("??"), "a clean fixture uses ??");
  assert.ok(all.includes("if let"), "a clean fixture uses if let");
});

// ---- 3. the diagnostic records -----------------------------------------------------------------

test("option-result: the diagnostic records are the plan's, verbatim", () => {
  // The plan's records (docs/setu-plan/02-compiler/diagnostics/E4xxx.md).
  const plan: readonly (readonly [ErgonomicsCode, string, string, string])[] = [
    [
      "E4022",
      "? used in a function that does not return Result",
      "The ? operator needs a Result or Option return type.",
      "Change the return type, or handle the error with match.",
    ],
    [
      "E4023",
      "Error type mismatch in ?",
      "The error type does not convert to the function's error type.",
      "Add a From impl, or map the error with .map_err.",
    ],
    [
      "E4021",
      "Cannot unwrap a non-optional",
      "The value is not T?, so there is nothing to unwrap.",
      "Remove the ? or the ?? default.",
    ],
    [
      "E4017",
      "No common type for branches",
      "The branches of an if or match have different types.",
      "Convert the branches to one type.",
    ],
    [
      "E4016",
      "Operator not defined for these types",
      "No operator impl exists for the operand types.",
      "Convert the operands or define an operator impl.",
    ],
    [
      "E4004",
      "Type mismatch in argument",
      "An argument does not match the parameter type.",
      "Convert the argument or fix the parameter type.",
    ],
  ];
  for (const [code, title, cause, fix] of plan) {
    const record = ERGONOMICS_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.equal(record.title, title, `${code} title`);
    assert.equal(record.cause, cause, `${code} cause`);
    assert.equal(record.fix, fix, `${code} fix`);
  }

  // The codes this work package adds are in the same shape and name the mistake.
  const added: readonly ErgonomicsCode[] = ["E4034", "E4035", "E4036"];
  for (const code of added) {
    const record = ERGONOMICS_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.ok(record.title.length > 0 && record.cause.length > 0 && record.fix.length > 0);
  }
  assert.equal(ERGONOMICS_RECORDS.E4034.title, "? applied to a value that is not a Result or Option");
  assert.equal(
    ERGONOMICS_RECORDS.E4035.title,
    "? value type does not match the function's return type",
  );
  assert.equal(
    ERGONOMICS_RECORDS.E4036.title,
    "if let on a value that is not an Option or Result",
  );

  // Every diagnostic a rule emits carries the record of its code, its span and a detail.
  const emitted: readonly ErgonomicsDiagnostic[] = [
    ...propagate(INT, { returnType: INT }, SPAN).diagnostics,
    ...propagate(RESULT_INT_IO, { returnType: named("Result", [INT, APP_ERROR]) }, SPAN).diagnostics,
    ...propagate(RESULT_INT_IO, { returnType: INT }, SPAN).diagnostics,
    ...coalesce(INT, INT, SPAN).diagnostics,
    ...coalesce(optionalOf(INT), STRING, SPAN).diagnostics,
    ...unwrapOr(INT, INT, SPAN).diagnostics,
    ...ifLet(INT, INT, INT, SPAN).diagnostics,
    ...ifLet(optionalOf(INT), INT, STRING, SPAN).diagnostics,
  ];
  assert.ok(emitted.length >= 7, "the rules emit their diagnostics");
  for (const diagnostic of emitted) {
    const record = ERGONOMICS_RECORDS[diagnostic.code];
    assert.equal(diagnostic.title, record.title);
    assert.equal(diagnostic.cause, record.cause);
    assert.equal(diagnostic.fix, record.fix);
    assert.equal(diagnostic.severity, "error");
    assert.deepEqual(diagnostic.span, SPAN);
    assert.ok(diagnostic.detail.length > 0, `${diagnostic.code} has a detail`);
  }
  // The helper builds the same record from the table.
  assert.deepEqual(ergonomicsDiagnostic("E4023", SPAN, "detail"), {
    code: "E4023",
    severity: "error",
    title: "Error type mismatch in ?",
    cause: "The error type does not convert to the function's error type.",
    fix: "Add a From impl, or map the error with .map_err.",
    span: SPAN,
    detail: "detail",
  });

  // The diagnostics sort by span, then code, then detail, so the list is the same on every run.
  const two = propagate(
    named("Result", [STRING, IO_ERROR]),
    { returnType: named("Result", [INT, APP_ERROR]) },
    SPAN,
  ).diagnostics;
  assertCodes(two, ["E4035", "E4023"]);
  const sorted = [...two].sort(compareErgonomicsDiagnostics);
  assertCodes(sorted, ["E4023", "E4035"]);
});

// ---- 4. the desugaring --------------------------------------------------------------------------

test("option-result: the desugaring says what each construct means", () => {
  // `?` on a Result: match on Ok/Err, the Err arm returns early.
  assert.equal(
    renderDesugarMatch(desugarPropagation("result")),
    ["match operand {", "  Ok(v) => v", "  Err(e) => return Err(e)", "}"].join("\n"),
  );
  // `?` on an Option: match on Some/None, the None arm returns none.
  assert.equal(
    renderDesugarMatch(desugarPropagation("option")),
    ["match operand {", "  Some(v) => v", "  None => return None", "}"].join("\n"),
  );
  // The same, chosen from the type.
  assert.equal(
    renderDesugarMatch(desugarPropagationOf(RESULT_INT_IO) ?? desugarPropagation("option")),
    renderDesugarMatch(desugarPropagation("result")),
  );
  assert.equal(desugarPropagationOf(optionalOf(INT))?.branches.length, 2);
  assert.equal(desugarPropagationOf(INT), null, "a `?` on an int has no desugaring (E4034)");

  // `??` and `.unwrap_or` are the same match.
  const coalesceText = [
    "match operand {",
    "  Some(v) => v",
    "  None => fallback",
    "}",
  ].join("\n");
  assert.equal(renderDesugarMatch(desugarCoalesce()), coalesceText);
  assert.equal(renderDesugarMatch(desugarUnwrapOr()), coalesceText);

  // `if let`: the then branch binds the payload, the else branch is the else.
  assert.equal(
    renderDesugarMatch(desugarIfLet("option")),
    ["match operand {", "  Some(v) => then", "  None => else", "}"].join("\n"),
  );
  assert.equal(
    renderDesugarMatch(desugarIfLet("result")),
    ["match operand {", "  Ok(v) => then", "  Err(_) => else", "}"].join("\n"),
  );
  assert.equal(desugarIfLetOf(INT), null, "an `if let` on an int has no desugaring (E4036)");

  // The desugaring is frozen data: a caller cannot change what a second call returns.
  const first = desugarPropagation("result");
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.branches));
  assert.deepEqual(desugarPropagation("result"), first);
});

// ---- 5. purity and determinism ------------------------------------------------------------------

test("option-result: the rules are pure and deterministic", () => {
  const operand = named("Result", [STRING, IO_ERROR]);
  const enclosing = { returnType: named("Result", [INT, APP_ERROR]) };
  const once = propagate(operand, enclosing, SPAN);
  const twice = propagate(operand, enclosing, SPAN);
  assert.deepEqual(once, twice, "the same input gives the same result");

  // The inputs are not changed, and the type of the expression is the operand's own Ok type.
  assert.deepEqual(operand, named("Result", [STRING, IO_ERROR]));
  const clean = propagate(RESULT_INT_IO, { returnType: RESULT_INT_IO }, SPAN);
  const inner = named("Result", [INT, IO_ERROR]).args[0];
  assert.ok(inner !== undefined);
  assert.deepEqual(clean.type, inner);
  assert.equal(isResultType(RESULT_INT_IO), true);
  assert.equal(isOptionType(RESULT_INT_IO), false);
  assert.equal(isOptionType(optionalOf(INT)), true);
  assert.equal(isOptionType(named("Option", [INT])), true, "Option[T] is T? (LANG-020)");
  assert.equal(shapeOf(named("Option", [STRING]))?.kind, "option");
  assert.equal(shapeOf(named("Result", [INT]))?.kind, undefined, "a Result needs two arguments");
});
