/** GAP-18 acceptance test — an assignment to an immutable binding is a compile error (E4026).
 *
 * The bug: `let` introduces an immutable binding and rebinding the name is a compile error
 * (LANG-031, docs/setu-plan/01-language/reference/let-binding.md), and `let mut` is the mutable
 * form (LANG-032). Before this package the type checker checked the *types* of an assignment
 * (E4002, E4016) but never whether the target could be assigned at all, so
 *
 *     fn main() -> int {
 *       let i = 0
 *       i = i + 1
 *       return i
 *     }
 *     print(main())
 *
 * passed `setuc check` with 0 diagnostics and then crashed at run time with a TypeError, because
 * the JavaScript backend lowers an immutable `let` to `const`. The program is now rejected before
 * any code is generated, with the plan's own record for this failure: E4026 "Cannot mutate an
 * immutable binding" (docs/setu-plan/02-compiler/diagnostics/E4026.md).
 *
 * Sections:
 *   1. "typecheck: assignment to an immutable binding is an error" — the acceptance case: the
 *      program above reports E4026, the `let mut` version is clean, and the JavaScript of the
 *      clean program runs and prints what it computes;
 *   2. the fixture inventory: every `fail-*` fixture under tests/fixtures/immutable reports
 *      E4026, every other fixture is clean and runs on the JS target;
 *   3. what is immutable: a `let` without `mut`, the loop variable of a `for` loop and a name a
 *      `match` arm binds all report the same code, for `=` and for the compound forms; a `let`
 *      declared with `mut` is accepted;
 *   4. what is not reported: reading an immutable binding, shadowing it in an inner block
 *      (LANG-031 says shadowing is legal) and a `mut` parameter. A plain parameter is immutable
 *      since AUDIT-P3 — see tests/frontend/mut-param.test.ts;
 *   5. the diagnostic: the plan's record verbatim, the span on the target name, the detail
 *      naming the binding, and the pass is a pure function of its input.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitSource } from "../../src/cli.js";
import { typeCheckSource, type SourceCheckResult } from "../../src/typecheck/check.js";
import {
  DIAGNOSTIC_RECORDS,
  recordOf,
  type TypeCheckDiagnosticCode,
} from "../../src/typecheck/diagnostics.js";

/** The compiled test runs from dist/tests/typecheck, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "immutable");

/** The code this package adds, and the one every failing fixture must report. */
const CODE: TypeCheckDiagnosticCode = "E4026";

/** Every `fail-*` fixture and the code it must report. */
const FAILURE_FIXTURES: readonly (readonly [string, TypeCheckDiagnosticCode])[] = [
  ["fail-assign-let.setu", "E4026"],
  ["fail-compound-let.setu", "E4026"],
  ["fail-for-binding.setu", "E4026"],
  ["fail-match-binding.setu", "E4026"],
  ["fail-shadow-outer-mut.setu", "E4026"],
];

/** The clean fixtures and what each prints when run on the JavaScript target. */
const CLEAN_FIXTURES: readonly (readonly [string, string])[] = [
  ["01-mut-assign.setu", "2"],
  ["02-let-read.setu", "8"],
  ["03-shadow-inner-let.setu", "7"],
  ["04-mut-in-loop.setu", "15"],
];

/** The program the gap was recorded with: `let i = 0` then `i = i + 1`. */
const ACCEPTANCE_SOURCE = [
  "fn main() -> int {",
  "  let i = 0",
  "  i = i + 1",
  "  return i",
  "}",
  "print(main())",
  "",
].join("\n");

/** The same program with the mutable form (LANG-032): it must be clean and run. */
const MUT_SOURCE = [
  "fn main() -> int {",
  "  let mut i = 0",
  "  i = i + 1",
  "  return i",
  "}",
  "print(main())",
  "",
].join("\n");

/** A fresh temporary directory for the emitted modules of this test file. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-immutable-"));

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function checkSource(source: string): SourceCheckResult {
  return typeCheckSource(source);
}

function checkFixture(name: string): SourceCheckResult {
  return checkSource(readFixture(name));
}

/** Every diagnostic code a result reports, in order. */
function codes(result: SourceCheckResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** Compile one source text to JavaScript through the pipeline the CLI drives, run it under node
 *  and return what it printed. */
function runJs(name: string, source: string): string {
  const emitted = emitSource(source, "js");
  assert.deepEqual(
    emitted.diagnostics,
    [],
    `${name} must compile to JavaScript with no diagnostic`,
  );
  const file = join(TEMP, `${name}.mjs`);
  writeFileSync(file, emitted.code, "utf8");
  return execFileSync(process.execPath, [file], { encoding: "utf8" }).trimEnd();
}

// ---- 1. the acceptance case --------------------------------------------------------------------

test("typecheck: assignment to an immutable binding is an error", () => {
  // The program the bug was found with is rejected before any code is generated.
  const rejected = checkSource(ACCEPTANCE_SOURCE);
  assert.deepEqual(rejected.frontendDiagnostics, [], "the program lexes, parses and resolves clean");
  assert.deepEqual(codes(rejected), [CODE], "the assignment reports E4026 and nothing else");
  const diagnostic = rejected.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  assert.equal(diagnostic?.title, "Cannot mutate an immutable binding");

  // The `let mut` version is the mutable form (LANG-032): clean, and the JS it emits runs.
  const accepted = checkSource(MUT_SOURCE);
  assert.deepEqual(codes(accepted), [], "the `let mut` version is clean");
  assert.equal(runJs("acceptance-mut", MUT_SOURCE), "1", "the clean program prints its result");
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

test("typecheck: the immutable fixtures report E4026 or are clean", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const named = [...FAILURE_FIXTURES.map(([name]) => name), ...CLEAN_FIXTURES.map(([name]) => name)].sort();
  assert.deepEqual(onDisk, named, "every fixture under tests/fixtures/immutable is listed here");

  for (const [name, code] of FAILURE_FIXTURES) {
    const result = checkFixture(name);
    assert.deepEqual(
      codes(result),
      [code],
      `${name} reports exactly ${code} (got ${codes(result).join(", ") || "nothing"})`,
    );
  }

  for (const [name, expected] of CLEAN_FIXTURES) {
    const result = checkFixture(name);
    assert.deepEqual(codes(result), [], `${name} must check clean`);
    assert.equal(runJs(name.replace(/\.setu$/, ""), readFixture(name)), expected, `${name} prints ${expected}`);
  }
});

// ---- 3. what is immutable ----------------------------------------------------------------------

test("typecheck: the loop variable and a match arm binding are immutable too", () => {
  // for-loop.md: "The loop variable is immutable inside the body."
  const loop = checkSource(
    ["fn main() -> int {", "  let mut total = 0", "  for x in [1, 2, 3] {", "    x = 1", "    total += x", "  }", "  return total", "}", ""].join(
      "\n",
    ),
  );
  assert.deepEqual(codes(loop), [CODE], "an assignment to the loop variable is E4026");

  // A `match` arm binds its names with no `mut` form: the binding is immutable.
  const arm = checkSource(
    ["fn main() -> int {", "  let n = 1", "  let y = match n {", "    m => m = 2", "  }", "  return n", "}", ""].join(
      "\n",
    ),
  );
  assert.deepEqual(codes(arm), [CODE], "an assignment to a match arm binding is E4026");
});

test("typecheck: every assignment form is rejected on an immutable binding", () => {
  for (const op of ["=", "+=", "-="]) {
    const result = checkSource(
      ["fn main() -> int {", "  let i = 1", `  i ${op} 1`, "  return i", "}", ""].join("\n"),
    );
    assert.ok(
      codes(result).includes(CODE),
      `\`i ${op} 1\` on an immutable binding reports ${CODE}`,
    );
  }
});

test("typecheck: a `let mut` binding accepts every assignment form", () => {
  const result = checkSource(
    [
      "fn main() -> int {",
      "  let mut i = 1",
      "  i = 2",
      "  i += 1",
      "  i -= 1",
      "  return i",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(result), [], "a `let mut` binding may be reassigned");
});

// ---- 4. what is not reported -------------------------------------------------------------------

test("typecheck: reading and shadowing are not E4026, and a plain parameter is", () => {
  // Reading an immutable binding is fine.
  const read = checkSource(
    ["fn main() -> int {", "  let i = 2", "  return i * 3", "}", ""].join("\n"),
  );
  assert.deepEqual(codes(read), [], "reading a `let` binding is not an error");

  // LANG-031: "Shadowing in an inner block is allowed". The inner name is a new binding, so an
  // assignment to the inner one is E4026 while the outer `mut` binding stays assignable.
  const shadow = checkSource(
    [
      "fn main() -> int {",
      "  let mut i = 0",
      "  {",
      "    let i = 10",
      "    i = i + 1",
      "  }",
      "  i = 2",
      "  return i",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(shadow), [CODE], "only the inner immutable binding is reported");

  // A parameter is an immutable binding unless it is written `mut` (AUDIT-P3, mut-param.test.ts):
  // an assignment to a plain parameter reports E4026, and the `mut` form is clean.
  const param = checkSource(
    ["fn bump(a: int) -> int {", "  a = a + 1", "  return a", "}", ""].join("\n"),
  );
  assert.deepEqual(codes(param), [CODE], "an assignment to a plain parameter is E4026");
  const mutParam = checkSource(
    ["fn bump(mut a: int) -> int {", "  a = a + 1", "  return a", "}", ""].join("\n"),
  );
  assert.deepEqual(codes(mutParam), [], "an assignment to a `mut` parameter is not E4026");

  // A module-level `const` is an immutable binding too: before this was recorded the check was
  // silent and the emitted JavaScript failed at run time (TypeError: Assignment to constant
  // variable).
  const constBinding = checkSource(["const x = 1", "x = 2", "print(x)", ""].join("\n"));
  assert.deepEqual(codes(constBinding), [CODE], "an assignment to a `const` is E4026");
  const constRead = checkSource(["const x = 1", "print(x)", ""].join("\n"));
  assert.deepEqual(codes(constRead), [], "reading a `const` is not an error");
});

// ---- 5. the diagnostic -------------------------------------------------------------------------

test("typecheck: E4026 is the plan's record, and the diagnostic carries it", () => {
  // Title, cause and fix from docs/setu-plan/02-compiler/diagnostics/E4026.md.
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4026, {
    code: "E4026",
    severity: "error",
    title: "Cannot mutate an immutable binding",
    cause: "A mutating operation targets a let binding without mut.",
    fix: "Declare the binding with mut.",
  });

  const result = checkSource(ACCEPTANCE_SOURCE);
  const diagnostic = result.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  if (diagnostic === undefined) return;
  const record = recordOf(diagnostic.code);
  assert.equal(diagnostic.code, record.code);
  assert.equal(diagnostic.severity, record.severity);
  assert.equal(diagnostic.title, record.title);
  assert.equal(diagnostic.cause, record.cause);
  assert.equal(diagnostic.fix, record.fix);
  // The span is the target name `i` on line 3, column 3, and the detail names the binding.
  assert.equal(ACCEPTANCE_SOURCE.slice(diagnostic.span.start, diagnostic.span.end), "i");
  assert.match(diagnostic.detail, /`i` is declared with `let` and no `mut`\./);
});

test("typecheck: the E4026 check is a pure function of its input", () => {
  const first = checkSource(ACCEPTANCE_SOURCE);
  const second = checkSource(ACCEPTANCE_SOURCE);
  assert.deepEqual(
    second.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span.start, diagnostic.span.end, diagnostic.detail]),
    first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span.start, diagnostic.span.end, diagnostic.detail]),
    "the same source reports the same diagnostic in the same place",
  );
});
