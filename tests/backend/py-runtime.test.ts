/** WP-037 acceptance test — the Python runtime shim and Result/Option support.
 *
 * WP-036 proved that emitted Python runs for the basics; this package is the shim itself: the
 * Option and Result tags with their accessors, the combinators that transform a Result or an
 * Option without unwrapping it (`map`, `mapErr`, `andThen`, `orElse`, `okOr`, `okOrElse`), the
 * error helpers, structural equality, `show`/`print`, and the bounds-checked index read and
 * write. The fixtures live in `tests/fixtures/py-runtime/`:
 *
 *   01-result.setu   Result[T, E]: Ok/Err, the accessors, the combinators, equality, show
 *   02-option.setu   Option[T]: Some/None, `??`, the accessors, the combinators, equality
 *   03-errors.setu   unwrap/unwrapErr/expect raise a SetuError, and catch reads its value
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run ("python backend: runtime shim and Result"): compile, check the
 *      emitted text, check the emitted file parses with python3, run it, assert what it prints;
 *   3. the shim's API surface: every helper the shim documents is bound on `__setu`;
 *   4. the combinators, driven directly against the shim (the cases the fixtures cannot write,
 *      such as `okOrElse`, and the error path of each combinator);
 *   5. the index check: a negative index and an index past the length raise IndexError, a
 *      non-integer index raises a SetuError, a missing dict key raises KeyError;
 *   6. equality and `show`: structural, kind-strict, and the printed form of each tag;
 *   7. determinism and the runtime option;
 *   8. the emitter's method table: the combinators lower to the shim, and a method the table
 *      does not list stays an attribute call.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitPyModule, type PyEmitResult } from "../../src/backend/py/emit.js";
import { PY_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/py/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "py-runtime");

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = ["01-result.setu", "02-option.setu", "03-errors.setu"];

/** What each fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-result.setu": [
    // the printed form of each Result
    "Ok(5)",
    'Err("divide by zero")',
    // isOk / isErr
    "true",
    "true",
    // unwrap, unwrapOr, unwrapOrElse, unwrapErr, expect
    "5",
    "-1",
    "-2",
    "divide by zero",
    "5",
    // structural equality: a tag and its contents, and two different tags
    "true",
    "true",
    "false",
    // map keeps the tag; mapErr transforms the error only
    "Ok(6)",
    'Err("divide by zero")',
    'Err("divide by zero!")',
    // andThen chains a Result-returning function; orElse recovers from an Err
    "Ok(10)",
    'Err("divide by zero")',
    "Ok(0)",
    "Ok(5)",
  ].join("\n"),
  "02-option.setu": [
    // the printed form of each Option
    'Some("one")',
    "None",
    // isSome / isNone
    "true",
    "true",
    // unwrap, unwrapOr, `??`
    "one",
    "missing",
    "default",
    // structural equality
    "true",
    "true",
    "false",
    "true",
    // map, andThen, okOr, expect
    'Some("one!")',
    "None",
    'Some("one?")',
    "None",
    'Ok("one")',
    'Err("not found")',
    "one",
  ].join("\n"),
  "03-errors.setu": [
    // unwrap of None, expect on an Err, unwrapErr of an Ok: each raises a SetuError, and the
    // catch clause reads the Setu value the exception carries
    "unwrap of none",
    "expected a value",
    "unwrap_err of ok",
    // the happy paths of the same helpers
    "bad",
    "1",
  ].join("\n"),
};

/** The text each fixture's emitted Python must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-result.setu": [
    "def safe_div(a, b):",
    "    if __setu.eq(b, 0):",
    '        return __setu.err("divide by zero")',
    "    return __setu.ok(a / b)",
    "print(__setu.is_ok(safe_div(10, 2)))",
    "print(__setu.is_err(safe_div(1, 0)))",
    "print(__setu.unwrap(safe_div(10, 2)))",
    "print(__setu.unwrap_or(safe_div(1, 0), -1))",
    "print(__setu.unwrap_or_else(safe_div(1, 0), lambda : -2))",
    "print(__setu.expect(safe_div(10, 2), \"must divide\"))",
    "print(__setu.eq(safe_div(10, 2), __setu.ok(5)))",
    "print(__setu.map(safe_div(10, 2), lambda n: n + 1))",
    'print(__setu.map_err(safe_div(1, 0), lambda e: e + "!"))',
    "print(__setu.and_then(safe_div(10, 2), double_ok))",
    "print(__setu.or_else(safe_div(1, 0), recover))",
  ],
  "02-option.setu": [
    '        return __setu.some("one")',
    "    return __setu.NONE",
    "print(__setu.is_some(find(1)))",
    "print(__setu.is_none(find(2)))",
    'print(__setu.unwrap_or(find(2), "missing"))',
    'print(__setu.unwrap_or(find(2), "default"))',
    "print(__setu.eq(find(2), __setu.NONE))",
    "print(__setu.map(find(1), lambda s: s + \"!\"))",
    "print(__setu.and_then(find(1), longer))",
    'print(__setu.ok_or(find(2), "not found"))',
    'print(__setu.expect(find(1), "must find"))',
  ],
  "03-errors.setu": [
    "print(__setu.unwrap(__setu.NONE))",
    'print(__setu.expect(__setu.err("boom"), "expected a value"))',
    "print(__setu.unwrap_err(__setu.ok(1)))",
    "except Exception as err:",
    "    err = __setu.caught(err)",
  ],
};

/** Every helper the shim binds on the runtime namespace, and its kind: a constructor or
 *  accessor function, or a value. */
const SHIM_HELPERS = [
  "NONE",
  "none",
  "some",
  "ok",
  "err",
  "is_some",
  "is_none",
  "is_ok",
  "is_err",
  "tag",
  "unwrap",
  "unwrap_or",
  "unwrap_or_else",
  "unwrap_err",
  "expect",
  "expect_err",
  "map",
  "map_err",
  "and_then",
  "or_else",
  "ok_or",
  "ok_or_else",
  "caught",
  "eq",
  "show",
  "index",
  "index_set",
  "SetuError",
] as const;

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

/** Compile one fixture by name. */
function emitFixture(name: string): PyEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for the emitted modules of this test file. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-py-runtime-"));

/** Write a Python source text to the temporary directory and return its path. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name}.py`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one Python file under python3 and return its standard output. */
function runModule(path: string): string {
  return execFileSync(PYTHON, [path], { encoding: "utf8" });
}

/** Parse one Python file with python3's own compiler: a syntax error throws. */
function checkSyntax(path: string): void {
  execFileSync(PYTHON, ["-m", "py_compile", path], { encoding: "utf8" });
}

/** Run a snippet against the runtime shim alone and return what it prints. */
function runShim(name: string, body: readonly string[]): string {
  const path = writeModule(name, [...[PY_RUNTIME_SOURCE], "", ...body, ""].join("\n"));
  checkSyntax(path);
  return runModule(path).replace(/\n$/, "");
}

/** Run a snippet under python3 and return the stderr of the failure it is expected to raise. */
function runFailing(name: string, body: readonly string[]): string {
  const path = writeModule(name, [...[PY_RUNTIME_SOURCE], "", ...body, ""].join("\n"));
  try {
    runModule(path);
  } catch (error: unknown) {
    assert.ok(error instanceof Error);
    return String((error as { stderr?: string }).stderr ?? "");
  }
  assert.fail(`${name} was expected to raise`);
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("python backend: the py-runtime fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have expected output`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("python backend: runtime shim and Result", async (t) => {
  await t.test("the emitted Python contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Python must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Python parses with python3's own compiler", () => {
    for (const name of FIXTURE_NAMES) {
      const path = writeModule(name.replace(/\.setu$/, ""), emitFixture(name).code);
      checkSyntax(path);
    }
  });

  await t.test("the emitted Python runs and prints the expected value", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must compile with no diagnostic for the Python to run`,
      );
      const path = writeModule(name.replace(/\.setu$/, ""), result.code);
      const output = runModule(path).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("the emitted module is self-contained: it imports nothing but json, math and sys", () => {
    const code = emitFixture("01-result.setu").code;
    const imports = code
      .split("\n")
      .filter((line) => line.startsWith("import ") || line.startsWith("from "));
    assert.deepEqual(imports, [
      "import json as _json",
      "import math as _math",
      "import sys as _sys",
    ]);
  });
});

// ---- 3. the API surface --------------------------------------------------------------------

test("python backend: the runtime shim binds every Option/Result helper on __setu", () => {
  assert.equal(RUNTIME_NAME, "__setu");
  for (const helper of SHIM_HELPERS) {
    assert.ok(
      PY_RUNTIME_SOURCE.includes(`__setu.${helper} =`),
      `the runtime shim must bind __setu.${helper}`,
    );
  }
  // The shim is valid Python on its own, and every helper answers what its name says.
  const output = runShim("api-surface", [
    "print([__setu.is_some(__setu.some(1)), __setu.is_none(__setu.NONE)])",
    'print([__setu.is_ok(__setu.ok(1)), __setu.is_err(__setu.err("e"))])',
    "print([__setu.tag(__setu.some(1)), __setu.tag(__setu.ok(1)), __setu.tag(__setu.NONE)])",
    "print(__setu.none is __setu.NONE)",
    'print([__setu.unwrap(__setu.some("v")), __setu.unwrap_or(__setu.NONE, "d")])',
    'print(__setu.unwrap_or_else(__setu.NONE, lambda: "lazy"))',
    'print(__setu.unwrap_err(__setu.err("bad")))',
    'print([__setu.expect(__setu.ok(3), "msg"), __setu.expect_err(__setu.err("bad"), "msg")])',
  ]);
  assert.equal(
    output,
    [
      "[true, true]",
      "[true, true]",
      '["some", "ok", "none"]',
      "true",
      '["v", "d"]',
      "lazy",
      "bad",
      '[3, "bad"]',
    ].join("\n"),
  );
});

// ---- 4. the combinators --------------------------------------------------------------------

test("python backend: the combinators keep the tag and transform only its contents", () => {
  const output = runShim("combinators", [
    "print(__setu.map(__setu.some(2), lambda x: x + 1))",
    "print(__setu.map(__setu.NONE, lambda x: x + 1))",
    'print(__setu.map(__setu.err("e"), lambda x: x + 1))',
    'print(__setu.map_err(__setu.err("e"), lambda e: e + "!"))',
    "print(__setu.map_err(__setu.ok(2), lambda e: e))",
    "print(__setu.and_then(__setu.ok(2), lambda x: __setu.ok(x * 3)))",
    'print(__setu.and_then(__setu.err("no"), lambda x: __setu.ok(x)))',
    "print(__setu.and_then(__setu.NONE, lambda x: __setu.some(x)))",
    'print(__setu.or_else(__setu.err("e"), lambda e: __setu.ok("recovered:" + e)))',
    "print(__setu.or_else(__setu.NONE, lambda: __setu.some(9)))",
    "print(__setu.or_else(__setu.ok(1), lambda: __setu.ok(2)))",
    'print([__setu.ok_or(__setu.some(1), "missing"), __setu.ok_or(__setu.NONE, "missing")])',
    "print(__setu.ok_or_else(__setu.NONE, lambda: 'lazy'))",
    "print(__setu.ok_or_else(__setu.some(1), lambda: 'never'))",
  ]);
  assert.equal(
    output,
    [
      "Some(3)",
      "None",
      'Err("e")',
      'Err("e!")',
      "Ok(2)",
      "Ok(6)",
      'Err("no")',
      "None",
      'Ok("recovered:e")',
      "Some(9)",
      "Ok(1)",
      '[Ok(1), Err("missing")]',
      'Err("lazy")',
      "Ok(1)",
    ].join("\n"),
  );
  // A callback that does not return a tag is a Setu error naming the mistake, not a silent
  // success: and_then would otherwise hand back a plain value that the next call cannot use.
  const stderr = runFailing("combinator-bad-callback", [
    "print(__setu.and_then(__setu.ok(1), lambda x: x))",
  ]);
  assert.match(stderr, /and_then callback must return an Option or a Result/);
  // The combinators refuse a receiver that is not a tag rather than guessing.
  const notATag = runFailing("combinator-not-a-tag", ["print(__setu.map([1], lambda x: x))"]);
  assert.match(notATag, /map of/);
});

// ---- 5. the index check --------------------------------------------------------------------

test("python backend: the index check bounds a read and a write", () => {
  // In bounds: a list, a string and a dict key.
  const ok = runShim("index-ok", [
    'print(__setu.index("abc", 1))',
    "print(__setu.index([1, 2, 3], 2))",
    'print(__setu.index({"a": 1}, "a"))',
    'xs = [1, 2]\n__setu.index_set(xs, 1, 9)\nprint(__setu.show(xs))',
    'd = {}\n__setu.index_set(d, "k", 7)\nprint(__setu.show(d))',
  ]);
  assert.equal(ok, ["b", "3", "1", "[1, 9]", '{ "k": 7 }'].join("\n"));
  // Out of bounds, negative, and a non-integer index: each raises, and Python's own negative
  // wrap-around never makes index(-1) mean the last item.
  assert.match(runFailing("index-past-end", ['print(__setu.index("abc", 3))']), /IndexError/);
  assert.match(runFailing("index-negative", ['print(__setu.index("abc", -1))']), /IndexError/);
  assert.match(runFailing("index-not-int", ['print(__setu.index("abc", "1"))']), /not an integer/);
  // A write to an out-of-bounds index raises before it mutates the list.
  const write = runFailing("index-set-past-end", ["xs = [1]\n__setu.index_set(xs, 5, 9)"]);
  assert.match(write, /IndexError/);
  // A dict read of a key that is absent is a KeyError naming the key, not a None.
  assert.match(
    runFailing("index-missing-key", ['print(__setu.index({"a": 1}, "zz"))']),
    /KeyError/,
  );
});

// ---- 6. equality and show ------------------------------------------------------------------

test("python backend: equality is structural and show writes the Setu form", () => {
  const output = runShim("equality", [
    "print(__setu.eq(__setu.some(1), __setu.some(1)))",
    "print(__setu.eq(__setu.some(1), __setu.NONE))",
    "print(__setu.eq(__setu.ok(1), __setu.err(1)))",
    "print(__setu.eq(__setu.ok(1), __setu.ok(1)))",
    "print(__setu.eq(__setu.NONE, __setu.NONE))",
    "print(__setu.eq(1, True))",
    'print(__setu.eq(1, "1"))',
    "print(__setu.eq([1, 2], [1, 2]))",
    'print(__setu.eq({"a": 1}, {"a": 1}))',
    "print(__setu.eq([__setu.some(1)], [__setu.some(1)]))",
  ]);
  assert.equal(
    output,
    [
      "true",
      "false",
      "false",
      "true",
      "true",
      "false",
      "false",
      "true",
      "true",
      "true",
    ].join("\n"),
  );
  // `show` writes a string bare at the top level and quoted when nested, so a tag's payload is
  // never mistaken for the tag; a float with no fractional part prints without it.
  const shown = runShim("show", [
    'print(__setu.show("plain"))',
    'print(__setu.show(__setu.some("a")))',
    'print(__setu.show(__setu.ok([1, 2])))',
    'print(__setu.show(__setu.err(__setu.err("inner"))))',
    "print(__setu.show(__setu.NONE))",
    "print(__setu.show(5.0))",
    "print(__setu.show(True))",
  ]);
  assert.equal(
    shown,
    [
      "plain",
      'Some("a")',
      "Ok([1, 2])",
      'Err(Err("inner"))',
      "None",
      "5",
      "true",
    ].join("\n"),
  );
});

// ---- 7. determinism and the runtime option -------------------------------------------------

test("python backend: the Result fixtures emit byte-identical text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
  // With `runtime: "none"` the shim is left out and the module body is unchanged.
  const source = readFileSync(join(FIXTURES, "01-result.setu"), "utf8");
  const inline = emitPyModule(hirOf(source));
  const bare = emitPyModule(hirOf(source), { runtime: "none" });
  assert.ok(inline.code.includes("def _setu_map(value, f):"));
  assert.ok(!bare.code.includes("def _setu_map(value, f):"));
  const tail = (code: string): string => code.slice(code.indexOf("# ---- module initialiser ----"));
  assert.equal(tail(inline.code), tail(bare.code));
});

// ---- 8. the emitter's method table ---------------------------------------------------------

test("python backend: the combinator method names lower to the shim", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["Some(1).map(fn(x: int) { x })", "__setu.map(__setu.some(1), lambda x: x)"],
    ['Err("e").mapErr(fn(e: Text) { e })', '__setu.map_err(__setu.err("e"), lambda e: e)'],
    ["Ok(1).andThen(fn(x: int) { Ok(x) })", "__setu.and_then(__setu.ok(1), lambda x: __setu.ok(x))"],
    ["Err(1).orElse(fn(x: int) { Ok(x) })", "__setu.or_else(__setu.err(1), lambda x: __setu.ok(x))"],
    ['None.okOr("e")', '__setu.ok_or(__setu.NONE, "e")'],
    ['None.okOrElse(fn() { "e" })', '__setu.ok_or_else(__setu.NONE, lambda : "e")'],
    ['Ok(1).expectErr("m")', '__setu.expect_err(__setu.ok(1), "m")'],
    ["Some(1).isSome()", "__setu.is_some(__setu.some(1))"],
  ];
  for (const [source, expected] of cases) {
    const result = compile(`print(${source})\n`);
    assert.deepEqual(result.diagnostics, [], `${source} must compile clean`);
    assert.ok(
      result.code.includes(`print(${expected})`),
      `${source} must emit ${expected}, got ${result.code.split("# ---- module initialiser ----")[1] ?? ""}`,
    );
  }
  // A method the table does not list stays an attribute call on the Python object: the emitter
  // does not know the receiver's type, so it does not invent a shim call for it.
  const other = compile("print(Some(1).filter(fn(x: int) { true }))\n");
  assert.deepEqual(other.diagnostics, []);
  assert.ok(other.code.includes("print(__setu.some(1).filter(lambda x: True))"));
});
