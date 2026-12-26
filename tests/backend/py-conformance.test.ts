/** P1 acceptance test — the three Python conformance cases the repository audit measured as
 *  failing (`docs/audit/REPOSITORY_AUDIT.md`, finding P1: js 200/200, py 197/200 on the core
 *  corpus):
 *
 *    ari17-mod-neg        `print(-7 % 3)` printed `2`; Setu's `%` is the truncated remainder,
 *                         so it must print `-1`, as the JavaScript target does;
 *    fn18-lambda-block    a lambda with a block body (`fn(x) { return x + 1 }`) was E8972;
 *    if07-if-expr-nested  a nested `if` expression (`if true { if false { 1 } else { 2 } } else
 *                         { 3 }`) was E8972.
 *
 *  Sections:
 *    1. the acceptance test: the three core cases run on both targets and the py column passes,
 *       printing what the js column prints;
 *    2. the core corpus on py: all 200 cases pass;
 *    3. the fixtures of this package (`tests/fixtures/py-conformance/cases`): the three
 *       constructs, and the shapes they take inside a function, on both targets;
 *    4. the emitted text: `%` is the shim's truncated remainder, a lambda with a block body and a
 *       branch with statements are `def`s hoisted before the statement that needs them, and a
 *       conditional expression in the `then` position is parenthesised;
 *    5. the diagnostics: a block that cannot be hoisted into a `def` without changing what it
 *       means (a `return` out of a branch, an assignment to an outer name, a `break` that leaves
 *       a loop) is still E8972;
 *    6. the runtime shim's `mod` on its own, and the emitted modules under python3.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitPyModule, type PyEmitResult } from "../../src/backend/py/emit.js";
import { PY_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/py/runtime.js";
import { loadCorpus, type ConformanceCase } from "../../src/conformance/corpus.js";
import {
  probePython,
  runMultiTargetCases,
  runMultiTargetDirectory,
  type MultiTargetCaseResult,
  type MultiTargetReport,
} from "../../src/conformance/multi-target.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures");
const CORE = join(FIXTURES, "corpus", "core");
const CASES = join(FIXTURES, "py-conformance", "cases");

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** The three cases the audit recorded as failing on py, and what the js target prints for each. */
const THREE: readonly { readonly id: string; readonly stdout: string }[] = [
  { id: "ari17-mod-neg", stdout: "-1" },
  { id: "fn18-lambda-block", stdout: "2" },
  { id: "if07-if-expr-nested", stdout: "undefined" },
];

/** The cases of this package's own fixture directory. */
const FIXTURE_IDS = ["if-expr-nested", "lambda-block", "mod-signs"];

/** A fresh temporary directory for the modules this test writes. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-py-conformance-"));

// ---- helpers ---------------------------------------------------------------------------------

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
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

/** Compile one source text to Python. */
function compile(source: string): PyEmitResult {
  return emitPyModule(hirOf(source));
}

/** Write emitted Python to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name}.py`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under python3 and return its standard output. */
function runModule(path: string): string {
  return execFileSync(PYTHON, [path], { encoding: "utf8" });
}

/** Compile a source text, run it under python3, and return what it printed. */
function compileAndRun(name: string, source: string): string {
  const result = compile(source);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    `${name} must compile clean`,
  );
  return runModule(writeModule(name, result.code)).replace(/\n$/, "");
}

/** The result of one case on one target. */
function resultOf(report: MultiTargetReport, id: string, target: string): MultiTargetCaseResult {
  const result = report.results.find((entry) => entry.id === id && entry.target === target);
  assert.ok(result !== undefined, `the report must hold ${id} on ${target}`);
  return result;
}

// ---- 1. the acceptance test ------------------------------------------------------------------

test("python backend: the three conformance cases", (t) => {
  const python = probePython(PYTHON);
  if (!python.available) {
    t.skip(`python3 is not available here: ${python.reason}`);
    return;
  }
  const loaded = loadCorpus(CORE);
  assert.deepEqual(loaded.issues, [], "the core corpus must load without issues");
  const cases: ConformanceCase[] = THREE.map(({ id }) => {
    const entry = loaded.cases.find((candidate) => candidate.id === id);
    assert.ok(entry !== undefined, `the core corpus must hold ${id}`);
    return entry;
  });

  const report = runMultiTargetCases(cases, { targets: ["js", "py"] });
  assert.equal(report.total, 3);
  for (const { id, stdout } of THREE) {
    const py = resultOf(report, id, "py");
    assert.equal(py.outcome, "ran", `${id}: the py module must run, not fail to compile`);
    assert.deepEqual(
      py.emissionDiagnosticCodes,
      [],
      `${id}: the py compile must report no emission diagnostic (E8972 was the failure)`,
    );
    assert.equal(py.status, "pass", `${id} on py: ${py.failures.join("; ")}`);
    assert.equal(py.exitCode, 0, `${id}: the py module must exit 0`);
    assert.equal(py.stdout, stdout, `${id}: the py module must print what the audit recorded`);

    const js = resultOf(report, id, "js");
    assert.equal(js.status, "pass", `${id} on js: ${js.failures.join("; ")}`);
    assert.equal(py.stdout, js.stdout, `${id}: the two targets must print the same thing`);
  }
  assert.equal(report.ok, true, "no case failed on either target");
});

// ---- 2. the core corpus on py ----------------------------------------------------------------

test("python backend: the core corpus passes every case on py", (t) => {
  const python = probePython(PYTHON);
  if (!python.available) {
    t.skip(`python3 is not available here: ${python.reason}`);
    return;
  }
  const report = runMultiTargetDirectory(CORE, { targets: ["py"] });
  const summary = report.targets[0];
  assert.ok(summary !== undefined);
  assert.equal(summary.target, "py");
  assert.equal(summary.cases, 200, "the core corpus holds 200 cases");
  assert.equal(summary.failed, 0, "no core case fails on py");
  assert.equal(summary.passed, 200, "all 200 core cases pass on py");
  assert.equal(summary.skipped, 0);
  assert.equal(summary.ok, true);
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
});

// ---- 3. this package's fixtures --------------------------------------------------------------

test("python backend: the conformance fixtures pass on both targets", (t) => {
  const onDisk = readdirSync(CASES)
    .filter((name) => name.endsWith(".setu"))
    .map((name) => name.replace(/\.setu$/, ""))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_IDS, "the fixture inventory is the one the test names");

  const python = probePython(PYTHON);
  const report = runMultiTargetDirectory(CASES, { targets: python.available ? ["js", "py"] : ["js"] });
  assert.deepEqual(report.issues, [], "the fixture directory must load without issues");
  assert.equal(report.total, FIXTURE_IDS.length);
  for (const id of FIXTURE_IDS) {
    const js = resultOf(report, id, "js");
    assert.equal(js.status, "pass", `${id} on js: ${js.failures.join("; ")}`);
    if (!python.available) continue;
    const py = resultOf(report, id, "py");
    assert.equal(py.status, "pass", `${id} on py: ${py.failures.join("; ")}`);
    assert.deepEqual(py.emissionDiagnosticCodes, [], `${id} must compile clean on py`);
    assert.equal(py.stdout, js.stdout, `${id}: the two targets must print the same thing`);
  }
  if (python.available) assert.equal(report.ok, true);
});

// ---- 4. the emitted text ---------------------------------------------------------------------

test("python backend: `%` is the runtime shim's truncated remainder", () => {
  const result = compile("print(-7 % 3)\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes(`print(${RUNTIME_NAME}.mod(-7, 3))`),
    "`%` must lower to the shim's mod, not to Python's `%`",
  );
  assert.ok(!/print\(-7 % 3\)/.test(result.code), "Python's own `%` floors, so it must not be used");
  // The precedence is a call's: `a * b % c` is `(a * b) % c` and `n % 2 == 0` is `eq(mod(n, 2), 0)`.
  const nested = compile("print(1 + 2 * 3 % 4)\nprint(6 % 4 == 2)\n");
  assert.deepEqual(nested.diagnostics, []);
  assert.ok(nested.code.includes(`print(1 + ${RUNTIME_NAME}.mod(2 * 3, 4))`));
  assert.ok(nested.code.includes(`print(${RUNTIME_NAME}.eq(${RUNTIME_NAME}.mod(6, 4), 2))`));
  assert.ok(PY_RUNTIME_SOURCE.includes("__setu.mod = _setu_mod"), "the shim must bind __setu.mod");
});

test("python backend: the shim's mod is the truncated remainder, for every sign", () => {
  const source = [
    PY_RUNTIME_SOURCE,
    "print(__setu.mod(-7, 3))",
    "print(__setu.mod(7, -3))",
    "print(__setu.mod(-7, -3))",
    "print(__setu.mod(17, 5))",
    "print(__setu.mod(0, 5))",
    "print(__setu.mod(-1, 2))",
    "print(__setu.mod(-7.5, 2))",
    "",
  ].join("\n");
  assert.equal(
    runModule(writeModule("shim-mod", source)).replace(/\n$/, ""),
    ["-1", "1", "-1", "2", "0", "-1", "-1.5"].join("\n"),
    "the sign follows the dividend, as JavaScript's `%` does",
  );
  // A zero divisor raises, as it does in Python's own `%` and in the Dart and Lua backends.
  const zero = [
    PY_RUNTIME_SOURCE,
    "try:",
    "    __setu.mod(7, 0)",
    "except ZeroDivisionError:",
    '    print("zero")',
    "",
  ].join("\n");
  assert.equal(runModule(writeModule("shim-mod-zero", zero)), "zero\n");
  // A non-number is a SetuError, not a Python TypeError from abs().
  const bad = [
    PY_RUNTIME_SOURCE,
    "try:",
    '    __setu.mod("a", 2)',
    "except __setu.SetuError:",
    '    print("not a number")',
    "",
  ].join("\n");
  assert.equal(runModule(writeModule("shim-mod-bad", bad)), "not a number\n");
});

test("python backend: a lambda with a block body is hoisted to a def", () => {
  const source = readFileSync(join(CORE, "fn18-lambda-block.setu"), "utf8");
  const result = compile(source);
  assert.deepEqual(result.diagnostics, [], "the block body is emitted, not reported");
  // The `def` sits before the statement that needs it, and the lambda is its name.
  assert.ok(result.code.includes("def _setu_fn_0(x):"), "the body becomes a def");
  assert.ok(result.code.includes("    return x + 1"), "the def returns the block's value");
  assert.ok(result.code.includes("inc = _setu_fn_0"), "the lambda is the def's name");
  assert.ok(
    result.code.indexOf("def _setu_fn_0(x):") < result.code.indexOf("inc = _setu_fn_0"),
    "the def must be written before the statement that calls it",
  );
  assert.ok(!result.code.includes("E8972"), "no diagnostic is emitted");
});

test("python backend: a hoisted def is nested in the enclosing function, so it closes over it", () => {
  const source = [
    "fn add_to(base: int) -> int {",
    "  let step = fn(n: int) {",
    "    return base + n",
    "  }",
    "  return step(10)",
    "}",
    "print(add_to(5))",
    "",
  ].join("\n");
  const result = compile(source);
  assert.deepEqual(result.diagnostics, []);
  // Nested one level in, so `base` is a free variable of the enclosing function and not a global.
  assert.ok(
    result.code.includes("    def _setu_fn_0(n):"),
    "inside a function the def is nested, not moved to module level",
  );
  assert.ok(result.code.includes("        return base + n"));
  assert.equal(compileAndRun("closure", source), "15");
});

test("python backend: a nested if expression is hoisted, and its then branch is parenthesised", () => {
  const source = readFileSync(join(CORE, "if07-if-expr-nested.setu"), "utf8");
  const result = compile(source);
  assert.deepEqual(result.diagnostics, [], "the nested if expression is emitted, not reported");
  assert.ok(result.code.includes("def _setu_block_0():"), "the branch with a statement is a def");
  assert.ok(result.code.includes("x = _setu_block_0() if True else 3"), "the branch is a call");
  assert.equal(compileAndRun("if07", source), "undefined");

  // A conditional expression in the `then` position is parenthesised: Python reads the bare form
  // right-associatively, so `1 if False else 2 if True else 3` would be 2, not 2-if-true-else-3.
  const nested = compile("let w = if true { (if false { 1 } else { 2 }) } else { 3 }\nprint(w)\n");
  assert.deepEqual(nested.diagnostics, []);
  assert.ok(
    nested.code.includes("w = (1 if False else 2) if True else 3"),
    "the then position must be parenthesised",
  );
  assert.equal(compileAndRun("if-nested-then", "let w = if true { (if false { 1 } else { 2 }) } else { 3 }\nprint(w)\n"), "2");

  // The else position needs no parentheses: the same right-associativity is the reading Setu
  // gives it, so `a if c else b if d else e` is `a if c else (b if d else e)`. An `else if`
  // chain is where the HIR's else branch is an `ifExpr` rather than a block.
  const chain = "let v = if false { 1 } else if true { 2 } else { 3 }\nprint(v)\n";
  const elseNested = compile(chain);
  assert.deepEqual(elseNested.diagnostics, []);
  assert.ok(elseNested.code.includes("v = 1 if False else 2 if True else 3"));
  assert.equal(compileAndRun("if-nested-else", chain), "2");
});

test("python backend: the three cases emit byte-identical text twice", () => {
  for (const { id } of THREE) {
    const source = readFileSync(join(CORE, `${id}.setu`), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${id} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

// ---- 5. the diagnostics: a block that cannot be hoisted --------------------------------------

test("python backend: a block that cannot be hoisted into a def is still E8972", () => {
  // A `return` in an if-expression branch would return from the helper, not from the function.
  const returnInBranch = compile(
    [
      "fn f(c: bool) -> int {",
      "  let x = if c { return 5 } else { 2 }",
      "  return x",
      "}",
      "print(f(false))",
      "",
    ].join("\n"),
  );
  assert.deepEqual(returnInBranch.diagnostics.map((diagnostic) => diagnostic.code), ["E8972"]);
  assert.ok(
    returnInBranch.diagnostics[0]?.cause.includes("return inside a block"),
    "the diagnostic names the construct it cannot hoist",
  );
  // An assignment to a name the helper does not bind would write a local of the helper.
  const assign = compile(
    [
      "let mut total = 0",
      "let bump = fn() {",
      "  total = total + 1",
      "  return total",
      "}",
      "print(bump())",
      "",
    ].join("\n"),
  );
  assert.deepEqual(assign.diagnostics.map((diagnostic) => diagnostic.code), ["E8972"]);
  assert.ok(
    assign.diagnostics[0]?.cause.includes("assignment to a name bound outside"),
    "the diagnostic names the construct it cannot hoist",
  );
  // A `break` that leaves a loop the block is not inside is not valid Python in a def either.
  const brk = compile(
    [
      "let mut i = 0",
      "while i < 3 {",
      "  let x = if i > 1 { break } else { 2 }",
      "  i += 1",
      "}",
      "print(i)",
      "",
    ].join("\n"),
  );
  assert.ok(
    brk.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === "E8972" && diagnostic.cause.includes("break or continue"),
    ),
    "a break out of a hoisted block is reported",
  );
  // A `return` inside a lambda's own block body is the lambda's own return: that is not blocked,
  // and the lambda body is the one place `allowReturn` is true.
  const lambdaReturn = compile("let inc = fn(x) { return x + 1 }\nprint(inc(1))\n");
  assert.deepEqual(lambdaReturn.diagnostics, []);
  // A loop inside the hoisted block owns its own `break`.
  const ownLoop = compile(
    [
      "let found = fn(n: int) {",
      "  let mut i = 0",
      "  while i < n {",
      "    if i > 2 {",
      "      break",
      "    }",
      "    i += 1",
      "  }",
      "  return i",
      "}",
      "print(found(9))",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    ownLoop.diagnostics.filter((diagnostic) => diagnostic.code === "E8972"),
    [],
    "a break of the block's own loop is emitted, not reported",
  );
});

// ---- 6. the emitted modules run ---------------------------------------------------------------

test("python backend: the three conformance programs run under python3 and print what js prints", () => {
  for (const { id, stdout } of THREE) {
    const source = readFileSync(join(CORE, `${id}.setu`), "utf8");
    assert.equal(compileAndRun(id, source), stdout, `${id} must print ${stdout}`);
  }
  // The same three shapes from this package's fixtures, which carry more cases each.
  for (const id of FIXTURE_IDS) {
    const source = readFileSync(join(CASES, `${id}.setu`), "utf8");
    const expected = JSON.parse(
      readFileSync(join(CASES, `${id}.expected.json`), "utf8"),
    ) as { expectStdout: string };
    assert.equal(compileAndRun(`fixture-${id}`, source), expected.expectStdout);
  }
});
