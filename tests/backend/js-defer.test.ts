/** GAP-14 acceptance test — `defer` on the JavaScript target.
 *
 * Before this package a `defer` was reported by the JavaScript backend as E8902 ("Construct not
 * emitted by the JavaScript backend yet"), so the last construct of the language the target
 * refused was `defer` and no Setu program could release a resource at the end of a block. The
 * package closes the gap: LANG-053 says a defer runs when the enclosing block exits, in reverse
 * order of declaration, and its lowering for this target is `try`/`finally` — so the emitter
 * splits a block's statements into the ones that run in place and the ones that are deferred and
 * wraps the first in a `try` whose `finally` holds the second, last-declared first.
 *
 * The acceptance case is the program the gap was recorded with:
 *
 *     let x = 1
 *     defer print(x)
 *     print(2)
 *
 * It is compiled through the pipeline the CLI drives (`analyzeSource` then `emitSource`), the
 * emitted JavaScript is written to a temporary `.mjs` file and run under node, and the test
 * asserts what it prints: the block's own statement first, the deferred one last.
 *
 * Sections of the test:
 *   1. the acceptance case: the program above, run under node;
 *   2. the fixture inventory: `tests/fixtures/js-defer/` holds one source per case;
 *   3. the fixtures run and print what they print — LIFO, `return`, `throw`, a `mut` binding read
 *      at exit, a defer block, a loop body, the module body;
 *   4. the emitted text: a defer is a `try`/`finally` around the rest of its block, the deferred
 *      bodies sit in the `finally` last-declared first, and no E8902 is reported for a defer;
 *   5. a block that throws: the deferred body runs and the throw still propagates (exit code 1);
 *   6. the scoping the `try` needs: the block's own bindings stay visible to its `finally`, two
 *      deferred bodies that each declare a name keep their own scopes, and an arrow body and an
 *      `if` expression branch are lowered the same way;
 *   7. what the backend still refuses: E8902 is still reported for the constructs it does not
 *      emit, so the code was not weakened to close this gap;
 *   8. determinism: the same source emits byte-identical text twice.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitJsModule } from "../../src/backend/js/emit.js";
import { analyzeSource, emitSource } from "../../src/cli.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js-defer");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-lifo.setu",
  "02-on-return.setu",
  "03-on-throw.setu",
  "04-mut-sees-exit-value.setu",
  "05-defer-block.setu",
  "06-loop-body.setu",
  "07-module-level.setu",
];

/** What each fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  // the body, then the two defers in reverse order, then the returned value
  "01-lifo.setu": ["body", "second", "first", "0"].join("\n"),
  // the defer runs before the function returns, so before the caller's own print
  "02-on-return.setu": ["in compute", "exit compute", "7", "after"].join("\n"),
  // the defer runs while the throw is unwinding, and the throw still reaches the catch
  "03-on-throw.setu": ["before", "cleanup", "caught", "0"].join("\n"),
  // `x` is 5 when the block exits, not 1 when the defer was declared
  "04-mut-sees-exit-value.setu": ["set", "5", "0"].join("\n"),
  // a nested block's defer runs at the end of that block, not at the end of the function
  "05-defer-block.setu": ["inner body", "inner", "after inner", "outer a", "outer b", "0"].join(
    "\n",
  ),
  // the loop body is the defer's block: once per iteration, reading `i` at the exit of it
  "06-loop-body.setu": ["1", "2", "3", "0"].join("\n"),
  // the module body is the defer's block, and `count` is still visible to `bump`
  "07-module-level.setu": ["1", "2", "module exit"].join("\n"),
};

/** The program the gap was recorded with: a defer of a `let` that the block's next statement
 *  follows. */
const ACCEPTANCE_SOURCE = ["let x = 1", "defer print(x)", "print(2)", ""].join("\n");

/** A fresh temporary directory for the emitted modules of one test. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-defer-"));

/** Write emitted JavaScript to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const file = join(TEMP, `${name}.mjs`);
  writeFileSync(file, code, "utf8");
  return file;
}

/** Run one emitted module under node and return what it wrote to stdout. */
function runModule(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" }).trimEnd();
}

/** Compile one source text to JavaScript through the pipeline the CLI drives. */
function compile(source: string): { readonly code: string; readonly codes: readonly string[] } {
  const emitted = emitSource(source, "js");
  return { code: emitted.code, codes: emitted.diagnostics.map((diagnostic) => diagnostic.code) };
}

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

/** The codes `setuc check` reports for a source text. */
function checkCodes(source: string): readonly string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

/** The emitted text of the module initialiser: everything after the declarations. */
function initText(code: string): string {
  const marker = "// ---- module initialiser ----";
  const at = code.indexOf(marker);
  return at === -1 ? code : code.slice(at + marker.length);
}

// ---- 1. the acceptance case ----------------------------------------------------------------

test("js backend: defer runs at block exit", () => {
  // The program the gap was recorded with compiles clean: no E8902 for the defer.
  assert.deepEqual(checkCodes(ACCEPTANCE_SOURCE), [], "the acceptance program must check clean");
  const compiled = compile(ACCEPTANCE_SOURCE);
  assert.deepEqual(compiled.codes, [], "the compile must report no diagnostic");

  // The block's own statement prints first and the deferred one last.
  assert.equal(
    runModule(writeModule("acceptance", compiled.code)),
    ["2", "1"].join("\n"),
    "the module must print 2 then the deferred 1",
  );

  // Two defers of one block run in reverse order of declaration, after the block's own
  // statements (LANG-053): `defer` is LIFO, not a queue.
  const two = [
    "fn work() -> int effect[io] {",
    "  defer print(1)",
    "  defer print(2)",
    "  print(3)",
    "  return 0",
    "}",
    "print(work())",
    "",
  ].join("\n");
  assert.deepEqual(compile(two).codes, [], "two defers must compile with no diagnostic");
  assert.equal(
    runModule(writeModule("acceptance-lifo", compile(two).code)),
    ["3", "2", "1", "0"].join("\n"),
    "two defers must run last-declared first",
  );

  // The deferred body runs when the block exits by a throw as well — LANG-053's "when the
  // enclosing block exits", and the plan's lowering for this target is try/finally — and the
  // throw is not swallowed: it still reaches the catch around the call.
  const thrown = [
    "fn risky() -> int effect[io] {",
    "  defer print(1)",
    "  throw \"boom\"",
    "}",
    "fn main() -> int effect[io] {",
    "  try {",
    "    risky()",
    "  } catch err {",
    "    print(2)",
    "  }",
    "  return 0",
    "}",
    "print(main())",
    "",
  ].join("\n");
  assert.deepEqual(compile(thrown).codes, [], "a defer and a throw must compile clean");
  assert.equal(
    runModule(writeModule("acceptance-throw", compile(thrown).code)),
    ["1", "2", "0"].join("\n"),
    "the deferred body must run before the catch, and the throw must still propagate",
  );
});

// ---- 2. the fixture inventory ----------------------------------------------------------------

test("js backend: the js-defer fixture inventory", () => {
  const names = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(names, FIXTURE_NAMES, "the fixture folder must hold the cases this test walks");
  for (const name of names) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.ok(source.includes("defer"), `${name} must hold a defer`);
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have an expected output`);
  }
});

// ---- 3. the fixtures run ----------------------------------------------------------------------

test("js backend: the defer fixtures compile and print what they print", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.deepEqual(checkCodes(source), [], `${name} must check clean`);
    const compiled = compile(source);
    assert.deepEqual(compiled.codes, [], `${name} must compile with no diagnostic`);
    const printed = runModule(writeModule(name.replace(/\.setu$/, ""), compiled.code));
    assert.equal(printed, EXPECTED_OUTPUT[name], `${name}: the printed output`);
  }
});

// ---- 4. the emitted text ---------------------------------------------------------------------

test("js backend: a defer is a try/finally at the exit of its block", () => {
  // The module initialiser: `x` is declared before the `try` so the `finally` still sees it, the
  // block's own statement stays in the `try`, the deferred call is in the `finally`.
  const source = ACCEPTANCE_SOURCE;
  const result = emitJsModule(hirOf(source));
  assert.deepEqual(result.diagnostics, [], "a defer is emitted, not reported");
  assert.equal(
    initText(result.code),
    [
      "",
      "let x;",
      "try {",
      "  x = 1;",
      "  print(2);",
      "} finally {",
      "  print(x);",
      "}",
      "",
    ].join("\n"),
    "the initialiser must be a try/finally with the binding declared above the try",
  );

  // Two defers of one block: both in that block's one `finally`, last-declared first.
  const two = [
    'fn work() -> int effect[io] {',
    '  defer print("first")',
    '  defer print("second")',
    '  print("body")',
    "  return 0",
    "}",
    "",
  ].join("\n");
  const twoResult = emitJsModule(hirOf(two));
  assert.deepEqual(twoResult.diagnostics, [], "two defers are emitted, not reported");
  assert.ok(
    twoResult.code.includes(
      [
        "function work() {",
        "  try {",
        '    print("body");',
        "    return 0;",
        "  } finally {",
        '    print("second");',
        '    print("first");',
        "  }",
        "}",
      ].join("\n"),
    ),
    "the function body must be a try whose finally holds the two defers in reverse order",
  );

  // A defer block is one defer whose body is a block: its statements are the `finally`'s.
  const block = [
    "fn f() -> int effect[io] {",
    "  defer {",
    '    print("a")',
    '    print("b")',
    "  }",
    "  return 0",
    "}",
    "",
  ].join("\n");
  const blockResult = emitJsModule(hirOf(block));
  assert.deepEqual(blockResult.diagnostics, []);
  assert.ok(
    blockResult.code.includes(
      [
        "  } finally {",
        '    print("a");',
        '    print("b");',
        "  }",
      ].join("\n"),
    ),
    "the statements of a defer block are the statements of the finally",
  );
});

// ---- 5. a block that throws -------------------------------------------------------------------

test("js backend: a deferred body runs when its block throws, and the throw still propagates", () => {
  const source = [
    "fn f() -> int effect[io] {",
    '  defer print("cleanup")',
    '  throw "boom"',
    "}",
    "print(f())",
    "",
  ].join("\n");
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, [], "the source must compile with no diagnostic");
  const path = writeModule("uncaught", compiled.code);

  // The module exits 1 — the throw is not caught by the `finally` — and the deferred body's
  // output is there, before node reports the throw.
  const failure = ((): { readonly status: number | null; readonly stdout: string } => {
    try {
      execFileSync(process.execPath, [path], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      const failure = error as { readonly status?: number | null; readonly stdout?: unknown };
      return { status: failure.status ?? null, stdout: String(failure.stdout ?? "") };
    }
    return { status: 0, stdout: "" };
  })();
  assert.equal(failure.status, 1, "the uncaught throw must still exit the module with 1");
  assert.equal(failure.stdout.trimEnd(), "cleanup", "the deferred body must have run first");
});

// ---- 6. the scoping the try needs -------------------------------------------------------------

test("js backend: the block's own bindings stay visible to its defer", () => {
  // `x` is declared by the block, so it is declared before the `try`: a binding inside a `try`
  // block would not be visible to the `finally`, and the emitted module would throw a
  // ReferenceError instead of printing.
  const source = [
    "fn counter() -> int effect[io] {",
    "  let mut x = 1",
    "  defer print(x)",
    "  x = 5",
    "  return 0",
    "}",
    "print(counter())",
    "",
  ].join("\n");
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, []);
  assert.ok(compiled.code.includes("  let x;\n  try {\n    x = 1;"), "the binding is above the try");
  assert.equal(
    runModule(writeModule("scope", compiled.code)),
    ["5", "0"].join("\n"),
    "the defer must read the binding at its value at block exit",
  );

  // Two deferred bodies that each declare a name are each given a block of their own: they
  // share the one `finally`, and two `let y` in one JavaScript scope would be a SyntaxError.
  const two = [
    "fn f() -> int effect[io] {",
    "  defer {",
    "    let y = 1",
    "    print(y)",
    "  }",
    "  defer {",
    "    let y = 2",
    "    print(y)",
    "  }",
    "  return 0",
    "}",
    "print(f())",
    "",
  ].join("\n");
  const twoCompiled = compile(two);
  assert.deepEqual(twoCompiled.codes, []);
  assert.equal(
    runModule(writeModule("scope-two", twoCompiled.code)),
    ["2", "1", "0"].join("\n"),
    "both deferred bodies must run, last-declared first",
  );
});

test("js backend: a defer in an arrow body and in an if-expression branch is lowered the same way", () => {
  // An arrow body and a block in expression position are rendered onto one line; the defer is
  // still the block's exit, so the `try`/`finally` is there too.
  const arrow = [
    "let g = fn(n: int) {",
    '  defer print("exit g")',
    "  n + 1",
    "}",
    "print(g(1))",
    "",
  ].join("\n");
  assert.deepEqual(checkCodes(arrow), []);
  const arrowCompiled = compile(arrow);
  assert.deepEqual(arrowCompiled.codes, []);
  assert.ok(
    arrowCompiled.code.includes(
      'const g = (n) => { try {   return n + 1; } finally {   print("exit g"); } };',
    ),
    "the arrow body must be a try whose finally holds the defer",
  );
  assert.equal(
    runModule(writeModule("arrow", arrowCompiled.code)),
    ["exit g", "2"].join("\n"),
    "the arrow's defer must run when its body returns",
  );

  const branch = [
    "let v = if 1 < 2 {",
    '  defer print("if exit")',
    "  10",
    "} else {",
    "  20",
    "}",
    "print(v)",
    "",
  ].join("\n");
  assert.deepEqual(checkCodes(branch), []);
  const branchCompiled = compile(branch);
  assert.deepEqual(branchCompiled.codes, []);
  assert.equal(
    runModule(writeModule("branch", branchCompiled.code)),
    ["if exit", "10"].join("\n"),
    "the branch's defer must run when the branch's block exits",
  );
});

// ---- 7. what the backend still refuses --------------------------------------------------------

test("js backend: E8902 is still reported for the constructs the backend does not emit", () => {
  // The defer is emitted now; the code it used to be reported with was not weakened. An
  // or-pattern that binds a name is still outside what this backend can express, and the
  // analysis reports no error on that source (only W1006: `1 | n` covers everything, so the
  // `_` arm is unreachable), so the E8902 is the backend's own.
  const source = ["let v = 1", "let r = match v {", "  1 | n => n", "  _ => 0", "}", ""].join("\n");
  assert.deepEqual(
    checkCodes(source),
    ["W1006"],
    "the analysis reports only the unreachable-arm warning on that source",
  );
  const result = emitJsModule(hirOf(source));
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8902"],
    "an or-pattern that binds a name is still E8902",
  );
  // A defer reports nothing: the code is no longer reachable from one.
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const emitted = emitJsModule(hirOf(source));
    assert.ok(
      !emitted.diagnostics.some((diagnostic) => diagnostic.code === "E8902"),
      `${name} must report no E8902 for its defer`,
    );
  }
});

// ---- 8. determinism ---------------------------------------------------------------------------

test("js backend: a module with a defer emits byte-identical text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = emitJsModule(hirOf(source));
    const second = emitJsModule(hirOf(source));
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});
