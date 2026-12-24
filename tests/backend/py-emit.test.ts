/** WP-036 acceptance test — the Python backend for expressions and statements.
 *
 * The point of the package is that emitted Python *runs*: every runnable fixture is compiled
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitPyModule), written to a temporary `.py` file,
 * and executed with `python3`; the test asserts the value it prints. The fixtures live in
 * `tests/fixtures/py/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     guard, a nested block, a for loop, indexing, throw/try/catch
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E89xx diagnostic each
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, check the emitted file parses with
 *      python3, run it, and assert what it prints (the fixture's own section of the package);
 *   3. the string literals of 05, which are checked as text (their printed form is not part of
 *      this package's contract);
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the defensive E8973 path, which the current grammar cannot reach;
 *   7. name spelling: a Setu name that is a Python keyword is emitted with a trailing underscore;
 *   8. the runtime shim: the helpers the emitted code calls are all there, and the shim runs.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitPyModule,
  PY_BACKEND_DIAGNOSTIC_RECORDS,
  type PyEmitResult,
} from "../../src/backend/py/emit.js";
import { PY_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/py/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "py");

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-arithmetic.setu": ["45", "negative", "zero", "positive"].join("\n"),
  "02-expressions.setu": [
    "5",
    "42",
    "big",
    "3",
    "9",
    "-2",
    "true",
    "setu forge",
    "6",
    "6",
    "true",
    "true",
    "true",
  ].join("\n"),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "Some(7)", "9", "true", "4"].join(
    "\n",
  ),
  "04-statements.setu": ["a", "b", "c", "6", "-1", "hi!", "e", "boom"].join("\n"),
};

/** The text each fixture's emitted Python must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "def sum_to(n):",
    "    total = 0",
    "    while i < n:",
    "        total += i",
    "        i += 1",
    "    if n < 0:",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "    elif __setu.eq(n, 0):",
    '        return "negative"',
    "    return total",
  ],
  "02-expressions.setu": [
    "def add(a, b):",
    "    return a + b",
    "inc = lambda x: x + 1",
    'big = "big" if add(1, 2) > 2 else "small"',
    "print(1 + 2 * 3 - 4)",
    "print((1 + 2) * 3)",
    "print(-5 + 3)",
    "print(not False)",
    'print("setu" + " forge")',
    "print(inc(5))",
    "print(True and not False)",
    "print(__setu.eq(2, 2))",
    "print(not __setu.eq(2, 3))",
  ],
  "03-option-result.setu": [
    "def safe_div(a, b):",
    '        return __setu.err("divide by zero")',
    "    return __setu.ok(a / b)",
    "print(__setu.unwrap_or(safe_div(10, 2), 0))",
    "print(__setu.is_err(safe_div(1, 0)))",
    "print(__setu.unwrap(safe_div(6, 3)))",
    "maybe = __setu.some(7)",
    "nothing = __setu.NONE",
    "print(__setu.is_none(nothing))",
    "print(__setu.unwrap_or(nothing, 4))",
  ],
  "04-statements.setu": [
    "    if not (n > 0):",
    'for ch in "abc":',
    "    out = text",
    '    inner = text + "!"',
    'print(__setu.index("setu", 1))',
    "except Exception as err:",
    "    err = __setu.caught(err)",
    '    raise __setu.SetuError("boom")',
  ],
  "05-strings.setu": ['raw = "a\\\\b"', 'banner = """', "b = 97"],
  "06-unsupported.setu": [
    '# import "std/io" is not mapped by the Python backend yet.',
    "# struct 'Point' is not emitted by the Python backend yet.",
    "# enum 'Colour' is not emitted by the Python backend yet.",
    "# defer is not emitted by the Python backend yet.",
    "def unsupported(a):",
    "    return a + 1",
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

/** Compile one source text to Python. */
function compile(source: string): PyEmitResult {
  return emitPyModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): PyEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-py-emit-"));

/** Write emitted Python to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.py`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under python3 and return its standard output. */
function runModule(path: string): string {
  return execFileSync(PYTHON, [path], { encoding: "utf8" });
}

/** Parse one Python file with python3's own compiler: a syntax error throws. */
function checkSyntax(path: string): void {
  execFileSync(PYTHON, ["-m", "py_compile", path], { encoding: "utf8" });
}

/** Every node of an HIR module, in a stable order (the node, then its children). */
function hirNodes(root: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("python backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    assert.ok(FIXTURE_NAMES.includes(name), `${name} must be one of the fixtures`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("python backend: expressions and statements", async (t) => {
  await t.test("the emitted Python contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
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
      const path = writeModule(name, emitFixture(name).code);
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
      const path = writeModule(name, result.code);
      const output = runModule(path).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a module with no top-level statements prints nothing", () => {
    const source = "fn answer() -> int {\n  42\n}\n";
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("def answer():\n    return 42\n"));
    const path = writeModule("no-init", result.code);
    assert.equal(runModule(path), "");
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("python backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string keeps its backslash and loses its `r` prefix.
  assert.ok(result.code.includes('raw = "a\\\\b"'));
  // A triple-quoted string becomes a Python triple-quoted string, content verbatim.
  assert.ok(result.code.includes('banner = """\nline one\nline two\n"""'));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("b = 97"));
  // The string value is the value the source wrote: the run proves the escapes decode.
  const run = compile(
    'print("a\\tb")\nprint("caf\\u{e9}")\nprint("x\\x41y")\nprint(r"a\\b")\n',
  );
  assert.deepEqual(run.diagnostics, []);
  const output = runModule(writeModule("escapes", run.code)).replace(/\n$/, "");
  assert.equal(output, ["a\tb", "café", "xAy", "a\\b"].join("\n"));
});

// ---- 4. determinism and options ------------------------------------------------------------

test("python backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("python backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitPyModule(hirOf(source));
  assert.ok(inlined.code.includes("# ---- Setu runtime shim (src/backend/py/runtime.ts"));
  assert.ok(inlined.code.includes(`__setu = _setu_Runtime()`));
  assert.ok(inlined.code.includes("def print(value):"));
  const bare = emitPyModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes("# ---- Setu runtime shim"));
  assert.ok(!bare.code.includes("def print(value):"));
  assert.ok(bare.code.includes("print(1)"));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("# ---- module initialiser ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("python backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(codes, ["E8971", "E8971", "E8972", "E8972", "E8974", "E8975"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("def unsupported(a):"));
  assert.ok(result.code.includes("return a + 1"));
});

test("python backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(PY_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
  }
});

// ---- 6. the defensive operator path --------------------------------------------------------

test("python backend: an operator with no Python mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitPyModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8973"],
  );
  assert.ok(result.code.includes("return None"));
});

// ---- 7. name spelling ----------------------------------------------------------------------

test("python backend: a Setu name that is a Python keyword is emitted with a trailing underscore", () => {
  const result = compile("fn f(class: int) -> int {\n  let def = class\n  def\n}\n\nprint(f(3))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("def f(class_):"));
  assert.ok(result.code.includes("    def_ = class_"));
  assert.ok(result.code.includes("    return def_"));
  // The rename is consistent, so the module still runs and prints what it computed.
  const path = writeModule("keywords", result.code);
  checkSyntax(path);
  assert.equal(runModule(path), "3\n");
});

// ---- 8. the runtime shim -------------------------------------------------------------------

test("python backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "NONE",
    "some",
    "ok",
    "err",
    "is_some",
    "is_none",
    "is_ok",
    "is_err",
    "unwrap",
    "unwrap_or",
    "unwrap_or_else",
    "unwrap_err",
    "expect",
    "eq",
    "show",
    "index",
    "index_set",
  ]) {
    assert.ok(
      PY_RUNTIME_SOURCE.includes(`__setu.${helper} =`),
      `the runtime shim must bind __setu.${helper}`,
    );
  }
  // The shim is valid Python on its own, and it runs.
  const path = writeModule(
    "runtime",
    `${PY_RUNTIME_SOURCE}\nprint(__setu.index("abc", 1))\nprint(__setu.show(__setu.some(2)))\n`,
  );
  checkSyntax(path);
  assert.equal(runModule(path), "b\nSome(2)\n");
  // A bounds check raises rather than wrapping around: Python's own negative indexing must not
  // make index(-1) mean the last item.
  const bad = writeModule("runtime-bounds", `${PY_RUNTIME_SOURCE}\nprint(__setu.index("abc", 3))\n`);
  assert.throws(
    () => runModule(bad),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(String((error as { stderr?: string }).stderr ?? ""), /IndexError/);
      return true;
    },
  );
  const negative = writeModule(
    "runtime-negative",
    `${PY_RUNTIME_SOURCE}\nprint(__setu.index("abc", -1))\n`,
  );
  assert.throws(
    () => runModule(negative),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(String((error as { stderr?: string }).stderr ?? ""), /IndexError/);
      return true;
    },
  );
  // `eq` is structural and strict about the kind: `true` is not 1 and `1` is not "1".
  const eq = writeModule(
    "runtime-eq",
    [
      PY_RUNTIME_SOURCE,
      "print(__setu.eq(__setu.some(1), __setu.some(1)))",
      "print(__setu.eq(__setu.some(1), __setu.NONE))",
      "print(__setu.eq(1, True))",
      'print(__setu.eq(1, "1"))',
      "print(__setu.eq([1, 2], [1, 2]))",
      "",
    ].join("\n"),
  );
  assert.equal(runModule(eq), ["true", "false", "false", "false", "true"].join("\n") + "\n");
});

test("python backend: the emitted module names the runtime namespace it calls", () => {
  assert.equal(RUNTIME_NAME, "__setu");
  const result = compile("print(Some(1).unwrapOr(0))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes(`print(${RUNTIME_NAME}.unwrap_or(${RUNTIME_NAME}.some(1), 0))`));
});
