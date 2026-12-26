/** WP-026 acceptance test — the JavaScript backend for expressions and statements.
 *
 * The point of the package is that emitted JavaScript *runs*: every runnable fixture is compiled
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitJsModule), written to a temporary `.mjs` file,
 * and executed with node; the test asserts the value it prints. The fixtures live in
 * `tests/fixtures/js/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, arrows, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     guard, a nested block, a for loop, indexing, throw/try/catch
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E89xx diagnostic each
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, run the JavaScript under node and
 *      assert what it prints (the fixture's own section of the package);
 *   3. the string literals of 05, which are checked as text (their printed form is not part of
 *      this package's contract);
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the defensive E8904 path, which the current grammar cannot reach;
 *   7. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitJsModule,
  JS_BACKEND_DIAGNOSTIC_RECORDS,
  type JsEmitResult,
} from "../../src/backend/js/emit.js";
import { JS_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/js/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js");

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
  "02-expressions.setu": ["5", "42", "big", "3", "9", "-2", "true", "setu forge", "6", "6"].join(
    "\n",
  ),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "9", "true"].join("\n"),
  "04-statements.setu": ["a", "b", "c", "6", "-1", "hi!", "e", "boom"].join("\n"),
};

/** The text each fixture's emitted JavaScript must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "function sum_to(n) {",
    "let total = 0;",
    "while (i < n) {",
    "total += i;",
    "if (n < 0) {",
    // WP-027: Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "} else if (__setu.eq(n, 0)) {",
    'return "negative";',
  ],
  "02-expressions.setu": [
    "function add(a, b) {",
    "const inc = (x) => x + 1;",
    'const big = add(1, 2) > 2 ? "big" : "small";',
    "print(1 + 2 * 3 - 4);",
    "print((1 + 2) * 3);",
    "print(-5 + 3);",
    "print(!false);",
    'print("setu" + " forge");',
    "print(inc(5));",
  ],
  "03-option-result.setu": [
    "function safe_div(a, b) {",
    'return __setu.err("divide by zero");',
    "return __setu.ok(a / b);",
    "print(__setu.unwrapOr(safe_div(10, 2), 0));",
    "print(__setu.isErr(safe_div(1, 0)));",
    "print(__setu.unwrap(safe_div(6, 3)));",
    "const maybe = __setu.some(7);",
    "const nothing = __setu.none;",
  ],
  "04-statements.setu": [
    "if (!(n > 0)) {",
    "for (const ch of \"abc\") {",
    "let out = text;",
    "  {\n    const inner = text + \"!\";",
    'print(__setu.index("setu", 1));',
    "} catch (err) {",
    "throw \"boom\";",
  ],
  "05-strings.setu": [
    'const raw = "a\\\\b";',
    "const banner = `",
    "const b = 97;",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the JS backend yet.',
    // WP-027 emits structs: the declaration of 06 is now a factory, not a diagnostic.
    'const Point = __setu.structType("Point", ["x", "y"]);',
    // GAP-14 emits `defer`: the function body is a `try`, the deferred call its `finally`, and
    // the bindings the body declares are declared above the `try` so the `finally` still sees
    // them.
    "let named;",
    "let picked;",
    "  try {",
    'named = call(1, "x");',
    "return a + 1;",
    "  } finally {",
    "cleanup();",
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

/** Compile one source text to JavaScript. */
function compile(source: string): JsEmitResult {
  return emitJsModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): JsEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-emit-"));

/** Write emitted JavaScript to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.mjs`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under node and return its standard output. */
function runModule(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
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

test("js backend: the fixture inventory", () => {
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

test("js backend: expressions and statements", async (t) => {
  await t.test("the emitted JavaScript contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted JavaScript must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted JavaScript is a valid ES module", () => {
    for (const name of FIXTURE_NAMES) {
      const path = writeModule(name, emitFixture(name).code);
      // `node --check` parses the file with node's own parser and throws on a syntax error.
      execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
    }
  });

  await t.test("the emitted JavaScript runs and prints the expected value", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must compile with no diagnostic for the JavaScript to run`,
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
    assert.ok(result.code.includes("function answer() {\n  return 42;\n}"));
    const path = writeModule("no-init", result.code);
    assert.equal(runModule(path), "");
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("js backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string loses its `r` prefix and its raw escapes are decoded.
  assert.ok(result.code.includes('const raw = "a\\\\b";'));
  // A triple-quoted string becomes a template literal, content verbatim.
  assert.ok(result.code.includes("const banner = `\nline one\nline two\n`;"));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("const b = 97;"));
});

// ---- 4. determinism and options ------------------------------------------------------------

test("js backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("js backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitJsModule(hirOf(source));
  assert.ok(inlined.code.includes(`const ${RUNTIME_NAME} = (() => {`));
  assert.ok(inlined.code.includes("const print = (value) =>"));
  const bare = emitJsModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes(`const ${RUNTIME_NAME} = (() => {`));
  assert.ok(!bare.code.includes("const print ="));
  assert.ok(bare.code.includes("print(1);"));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- module initialiser ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("js backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  // WP-027 emits structs, so the E8901 of this fixture is gone; trait, impl and agent stay.
  // GAP-8 emits `match` and GAP-14 emits `defer`, so neither is an E8902 any more: the fixture
  // holds no E8902 at all now.
  assert.deepEqual(codes, ["E8903", "E8905", "E8906"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("function unsupported(a) {"));
  assert.ok(result.code.includes("return a + 1;"));
});

test("js backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(JS_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
  }
});

// ---- 6. the defensive operator path --------------------------------------------------------

test("js backend: an operator with no JavaScript mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "**"; // no JS mapping: `^` is a real operator now
  const result = emitJsModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8904"],
  );
  assert.ok(result.code.includes("return undefined;"));
});

// ---- 7. the runtime shim -------------------------------------------------------------------

test("js backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "NONE",
    "some",
    "ok",
    "err",
    "isSome",
    "isNone",
    "isOk",
    "isErr",
    "unwrap",
    "unwrapOr",
    "expect",
    "index",
    "indexSet",
  ]) {
    assert.ok(
      JS_RUNTIME_SOURCE.includes(`${helper}`),
      `the runtime shim must define ${helper}`,
    );
  }
  // The shim is valid JavaScript on its own, and it runs.
  const path = writeModule("runtime", `${JS_RUNTIME_SOURCE}\nprint(__setu.index("abc", 1));\n`);
  execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
  assert.equal(runModule(path), "b\n");
  // A bounds check really throws rather than returning undefined.
  const bad = writeModule("runtime-bounds", `${JS_RUNTIME_SOURCE}\nprint(__setu.index("abc", 3));\n`);
  assert.throws(
    () => runModule(bad),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(String((error as { stderr?: string }).stderr ?? ""), /RangeError/);
      return true;
    },
  );
});
