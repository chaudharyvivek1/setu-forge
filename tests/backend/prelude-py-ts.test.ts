/** B-04 acceptance test — the std.math prelude builtins and `.len()` on the Python and
 *  TypeScript backends.
 *
 *  The audit finding (audit/priority-backlog.md, B-04) recorded two prelude calls that work on
 *  the JavaScript target and fail on Python and TypeScript:
 *
 *    print("abc".len())   JS 3; Python AttributeError; TypeScript TypeError
 *    print(sqrt(4.0))     JS 2; Python NameError;      TypeScript ReferenceError
 *
 *  The JavaScript emitter lowers the ten std.math prelude functions (`abs`, `min`, `max`,
 *  `floor`, `ceil`, `round`, `sqrt`, `ln`, `cos`, `sin`; `ln` is `Math.log`) to `Math.*`, and
 *  `.len()` to the runtime shim's `len` (`src/backend/js/emit.ts`). This package gives the
 *  Python and TypeScript emitters the same mappings:
 *
 *    py:  `__setu.sqrt(4.0)` / `__setu.len("abc")` — the shim's helpers, backed by `math` and
 *         the Python builtins (src/backend/py/runtime.ts);
 *    ts:  `globalThis.Math.sqrt(4.0)` / `__setu.len("abc")` — the JavaScript the JS target
 *         emits, through `globalThis` so a Setu `Math` cannot shadow it (src/backend/ts/runtime.ts).
 *
 *  Sections:
 *    1. the emitted text: every one of the ten functions and `.len()` is lowered on py and ts,
 *       to the same shapes the JS backend uses;
 *    2. the acceptance run: the same Setu source is emitted to js, py and ts and run (node,
 *       python3, node on the transpiled TypeScript); all three print the same lines, which are
 *       the expected values — `sqrt(4.0)` is 2, `abs`/`min`/`max`/`floor`/`ceil`/`ln`/`cos`/
 *       `sin` answer their mathematical value, `"abc".len()` is 3 and `"".len()` is 0;
 *    3. `.len()` on a non-ASCII string: a two-byte character, a three-byte character and a
 *       character outside the Basic Multilingual Plane (an emoji, two UTF-16 code units) all
 *       count exactly as the JavaScript target counts them;
 *    4. the round tie-breaking divergence (audit finding B-05) is unchanged: `round(2.5)` is 2
 *       on Python and 3 on JavaScript and TypeScript, and the test says so rather than hiding it;
 *    5. a Setu declaration named `abs` does not capture the prelude function on py (the shim's
 *       helpers reach Python's builtins through names the module cannot rebind);
 *    6. the shim API surface: `len` and the ten math helpers are bound on `__setu` on both
 *       targets, and the TypeScript shim still type-checks on its own;
 *    7. no diagnostic: none of these calls is an E89xx, because each has a mapping.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";

import { emitJsModule, type JsEmitResult } from "../../src/backend/js/emit.js";
import { emitPyModule, type PyEmitResult } from "../../src/backend/py/emit.js";
import { PY_RUNTIME_SOURCE, RUNTIME_NAME as PY_RUNTIME_NAME } from "../../src/backend/py/runtime.js";
import { emitTsModule, type TsEmitResult } from "../../src/backend/ts/emit.js";
import { RUNTIME_NAME as TS_RUNTIME_NAME, TS_RUNTIME_SOURCE } from "../../src/backend/ts/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** A fresh temporary directory for the modules this test writes. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-prelude-py-ts-"));

// ---- the sources under test -----------------------------------------------------------------

/** The acceptance program: every std.math prelude function and `.len()` on three strings. */
const ACCEPTANCE = [
  'print("abc".len())',
  'print("".len())',
  "print(sqrt(4.0))",
  "print(abs(-3.5))",
  "print(abs(3))",
  "print(min(2, 3))",
  "print(max(2, 3))",
  "print(floor(2.7))",
  "print(ceil(2.1))",
  "print(ln(1.0))",
  "print(cos(0.0))",
  "print(sin(0.0))",
].join("\n") + "\n";

/** What that program prints, on all three targets. */
const ACCEPTANCE_OUTPUT = [
  "3", // "abc".len()
  "0", // "".len()
  "2", // sqrt(4.0)
  "3.5", // abs(-3.5)
  "3", // abs(3)
  "2", // min(2, 3)
  "3", // max(2, 3)
  "2", // floor(2.7)
  "3", // ceil(2.1)
  "0", // ln(1.0)
  "1", // cos(0.0)
  "0", // sin(0.0)
].join("\n");

/** Non-ASCII strings: a two-byte character, a three-byte one, and a character outside the BMP,
 *  which is two UTF-16 code units and therefore two to the JavaScript target's `.length`. */
const NON_ASCII = [
  'print("héllo".len())', // é: one code point, one code unit
  'print("日本語".len())', // three code points, three code units
  'print("😀".len())', // one code point, TWO code units
  'print("a😀b".len())', // 4 code units
].join("\n") + "\n";

/** What the JavaScript target prints for it: `.length` counts UTF-16 code units. */
const NON_ASCII_OUTPUT = ["5", "3", "2", "4"].join("\n");

/** The round tie-breaking case of audit finding B-05. */
const ROUND_TIE = "print(round(2.5))\n";

/** A Setu function named `abs`: the prelude function still wins, as it does on JavaScript. */
const SHADOWED = [
  "fn abs(x: int) -> int {",
  "  return x + 100",
  "}",
  "print(abs(-3))",
  "print(min(1, 2))",
  'print("abc".len())',
].join("\n") + "\n";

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

/** Emit one source text to each of the three targets. */
function emitAll(source: string): { js: JsEmitResult; py: PyEmitResult; ts: TsEmitResult } {
  const hir = hirOf(source);
  return { js: emitJsModule(hir), py: emitPyModule(hir), ts: emitTsModule(hir) };
}

/** The diagnostic codes of one emit result. */
function codes(result: { diagnostics: readonly { code: string }[] }): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** Write one emitted module to the temporary directory and return its path. */
function write(name: string, extension: string, code: string): string {
  const path = join(TEMP, `${name}${extension}`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted JavaScript (or transpiled TypeScript) module under node. */
function runNode(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" }).replace(/\n$/, "");
}

/** Run one emitted Python module under python3. */
function runPython(path: string): string {
  return execFileSync(PYTHON, [path], { encoding: "utf8" }).replace(/\n$/, "");
}

/** The JavaScript the emitted TypeScript compiles to, through the TypeScript compiler API. */
function toJavaScript(name: string, code: string): string {
  return ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    fileName: `${name}.ts`,
  }).outputText;
}

/** Type-check one emitted module with the TypeScript compiler API and return its diagnostics as
 *  text. The module is served from memory, at a path inside `dist/` so that the compiler finds
 *  the repository's `node_modules` for the default library and for `@types/node`. */
const CHECK_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
};

function typeCheck(name: string, code: string): string[] {
  const fileName = join(TEMP, `${name}.check.ts`);
  const host = ts.createCompilerHost(CHECK_OPTIONS, true);
  const baseGetSourceFile = host.getSourceFile.bind(host);
  const baseReadFile = host.readFile.bind(host);
  const baseFileExists = host.fileExists.bind(host);
  host.getSourceFile = (requested, languageVersion, onError, shouldCreate) =>
    requested === fileName
      ? ts.createSourceFile(fileName, code, languageVersion, true)
      : baseGetSourceFile(requested, languageVersion, onError, shouldCreate);
  host.readFile = (requested) => (requested === fileName ? code : baseReadFile(requested));
  host.fileExists = (requested) => (requested === fileName ? true : baseFileExists(requested));
  const program = ts.createProgram([fileName], CHECK_OPTIONS, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const where = diagnostic.file === undefined ? "" : `${diagnostic.file.fileName}: `;
    return `${where}${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  });
}

/** Emit one source text to all three targets, run all three, and return what each printed. The
 *  emitted TypeScript is type-checked before it is transpiled and run. */
function runAll(name: string, source: string): { js: string; py: string; ts: string } {
  const emitted = emitAll(source);
  assert.deepEqual(codes(emitted.js), [], `${name}: js must emit with no diagnostic`);
  assert.deepEqual(codes(emitted.py), [], `${name}: py must emit with no diagnostic`);
  assert.deepEqual(codes(emitted.ts), [], `${name}: ts must emit with no diagnostic`);
  assert.deepEqual(
    typeCheck(name, emitted.ts.code),
    [],
    `${name}: the emitted TypeScript must type-check`,
  );
  return {
    js: runNode(write(`${name}-js`, ".mjs", emitted.js.code)),
    py: runPython(write(`${name}-py`, ".py", emitted.py.code)),
    ts: runNode(write(`${name}-ts`, ".mjs", toJavaScript(name, emitted.ts.code))),
  };
}

// ---- 1. the emitted text ---------------------------------------------------------------------

test("B-04: the Python emitter lowers the std.math prelude to the shim's helpers", () => {
  const { py } = emitAll(ACCEPTANCE);
  assert.deepEqual(codes(py), []);
  for (const line of [
    'print(__setu.len("abc"))',
    'print(__setu.len(""))',
    "print(__setu.sqrt(4.0))",
    "print(__setu.abs(-3.5))",
    "print(__setu.min(2, 3))",
    "print(__setu.max(2, 3))",
    "print(__setu.floor(2.7))",
    "print(__setu.ceil(2.1))",
    "print(__setu.ln(1.0))",
    "print(__setu.cos(0.0))",
    "print(__setu.sin(0.0))",
  ]) {
    assert.ok(py.code.includes(line), `the Python module must contain ${line}`);
  }
  // `ln` is the natural logarithm and `round` is Python's, not a Math.* spelling.
  assert.ok(emitAll("print(round(2.4))\n").py.code.includes("print(__setu.round(2.4))"));
});

test("B-04: the TypeScript emitter lowers the std.math prelude to globalThis.Math", () => {
  const { ts: emitted } = emitAll(ACCEPTANCE);
  assert.deepEqual(codes(emitted), []);
  for (const line of [
    'print(__setu.len("abc"))',
    'print(__setu.len(""))',
    "print(globalThis.Math.sqrt(4.0))",
    "print(globalThis.Math.abs(-3.5))",
    "print(globalThis.Math.min(2, 3))",
    "print(globalThis.Math.max(2, 3))",
    "print(globalThis.Math.floor(2.7))",
    "print(globalThis.Math.ceil(2.1))",
    "print(globalThis.Math.log(1.0))",
    "print(globalThis.Math.cos(0.0))",
    "print(globalThis.Math.sin(0.0))",
  ]) {
    assert.ok(emitted.code.includes(line), `the TypeScript module must contain ${line}`);
  }
  assert.ok(
    emitAll("print(round(2.4))\n").ts.code.includes("print(globalThis.Math.round(2.4))"),
    "round is Math.round on the TypeScript target",
  );
  // `globalThis.Math`, so a Setu declaration named Math cannot shadow it (audit finding B-07).
  assert.ok(!/\b(?<!globalThis\.)Math\.sqrt\(/.test(emitted.code), "no bare Math.sqrt");
});

test("B-04: the JavaScript emitter lowers the prelude through its shim", () => {
  // The JavaScript emitter used to write Math.sqrt / Math.log straight out; audit B-07 moved the
  // math helpers onto the shim (`__setu.sqrt`, `__setu.log`) so a user binding named Math cannot
  // shadow them. The JavaScript target still prints the same thing (the acceptance test below).
  const { js } = emitAll(ACCEPTANCE);
  assert.deepEqual(codes(js), []);
  assert.ok(js.code.includes("__setu.sqrt(4.0)"));
  assert.ok(js.code.includes("__setu.ln(1.0)"));
  assert.ok(js.code.includes('__setu.len("abc")'));
});

// ---- 2. the acceptance run -------------------------------------------------------------------

test("B-04: every prelude call runs on py and ts and prints what the js target prints", () => {
  const printed = runAll("acceptance", ACCEPTANCE);
  assert.equal(printed.js, ACCEPTANCE_OUTPUT);
  assert.equal(printed.py, ACCEPTANCE_OUTPUT, "the Python target must print what JavaScript prints");
  assert.equal(printed.ts, ACCEPTANCE_OUTPUT, "the TypeScript target must print what JavaScript prints");
});

// ---- 3. len on a non-ASCII string -------------------------------------------------------------

test("B-04: .len() counts a non-ASCII string as the JavaScript target counts it", () => {
  const printed = runAll("non-ascii", NON_ASCII);
  assert.equal(printed.js, NON_ASCII_OUTPUT, "the JavaScript target counts UTF-16 code units");
  assert.equal(printed.py, NON_ASCII_OUTPUT, "the Python target must count as JavaScript counts");
  assert.equal(printed.ts, NON_ASCII_OUTPUT);
});

// ---- 4. the round divergence ------------------------------------------------------------------

test("B-05: round(2.5) is 2 on py and 3 on js and ts — the known divergence, unchanged", () => {
  const printed = runAll("round-tie", ROUND_TIE);
  assert.equal(printed.js, "3", "JavaScript's Math.round rounds halfway up");
  assert.equal(printed.ts, "3", "the TypeScript target is JavaScript underneath");
  assert.equal(printed.py, "2", "Python's round rounds halfway to even: audit finding B-05");
});

// ---- 5. a Setu declaration named abs does not capture the prelude ---------------------------

test("B-04: a Setu function named abs does not capture the prelude function on py or ts", () => {
  const printed = runAll("shadowed", SHADOWED);
  assert.equal(printed.js, ["3", "1", "3"].join("\n"), "the prelude wins on JavaScript");
  assert.equal(printed.py, ["3", "1", "3"].join("\n"), "the shim's helpers use captured builtins");
  assert.equal(printed.ts, ["3", "1", "3"].join("\n"));
});

// ---- 6. the shim API surface -----------------------------------------------------------------

test("B-04: both runtime shims bind len and the ten math helpers on __setu", () => {
  const helpers = ["len", "abs", "min", "max", "floor", "ceil", "round", "sqrt", "ln", "cos", "sin"];
  for (const helper of helpers) {
    assert.ok(
      PY_RUNTIME_SOURCE.includes(`__setu.${helper} =`),
      `the Python shim must bind __setu.${helper}`,
    );
  }
  assert.equal(PY_RUNTIME_NAME, "__setu");
  assert.equal(TS_RUNTIME_NAME, "__setu");
  // The TypeScript target lowers the ten math functions to `globalThis.Math`, so its shim needs
  // `len` and the two integer-arithmetic helpers (audit finding B-06); they are declared and
  // returned from the namespace object.
  assert.ok(TS_RUNTIME_SOURCE.includes("const len = (value: unknown): number =>"), "the shim declares len");
  assert.ok(
    TS_RUNTIME_SOURCE.includes("const idiv = (a: number, b: number): number =>"),
    "the shim declares idiv",
  );
  assert.ok(
    TS_RUNTIME_SOURCE.includes("index, indexSet, len, idiv, mod });"),
    "the TypeScript shim must return len, idiv and mod from its namespace object",
  );
  // The Python shim imports `math` for the std.math helpers, and nothing else new.
  const imports = PY_RUNTIME_SOURCE.split("\n").filter((line) => line.startsWith("import "));
  assert.deepEqual(imports, [
    "import json as _json",
    "import math as _math",
    "import sys as _sys",
  ]);
});

test("B-04: the Python shim's len and math helpers answer on their own", () => {
  const lines = [
    "print([__setu.len('abc'), __setu.len(''), __setu.len([1, 2, 3])])",
    "print([__setu.len('héllo'), __setu.len('😀')])",
    "print([__setu.sqrt(4.0), __setu.abs(-2), __setu.min(1, 2), __setu.max(1, 2)])",
    "print([__setu.floor(2.7), __setu.ceil(2.1), __setu.ln(1.0), __setu.cos(0.0), __setu.sin(0.0)])",
    "try:",
    "    __setu.len(5)",
    "    print('no error')",
    "except TypeError as error:",
    "    print('TypeError')",
  ].join("\n");
  const source = `${PY_RUNTIME_SOURCE}\n${lines}\n`;
  const path = write("shim-api", ".py", source);
  assert.equal(
    runPython(path),
    [
      "[3, 0, 3]",
      "[5, 2]",
      "[2, 2, 1, 2]",
      "[2, 3, 0, 1, 0]",
      "TypeError",
    ].join("\n"),
  );
});

test("B-04: the TypeScript shim type-checks on its own and its len answers", () => {
  const source = `${TS_RUNTIME_SOURCE}\n${[
    'print(__setu.len("abc"));',
    'print(__setu.len(""));',
    'print(__setu.len("😀"));',
    "print(__setu.len([1, 2, 3]));",
    "try {",
    "  print(__setu.len(5));",
    "} catch {",
    '  print("TypeError");',
    "}",
    "export {};",
  ].join("\n")}\n`;
  assert.deepEqual(typeCheck("shim-only", source), [], "the TypeScript shim must type-check");
  const path = write("shim-api-ts", ".mjs", toJavaScript("shim-only", source));
  assert.equal(runNode(path), ["3", "0", "2", "3", "TypeError"].join("\n"));
});

// ---- 7. no diagnostic ------------------------------------------------------------------------

test("B-04: no E89xx is reported for any of the prelude calls or for .len()", () => {
  const emitted = emitAll(ACCEPTANCE);
  for (const [target, result] of Object.entries(emitted)) {
    const found = codes(result).filter((code) => /^E89\d\d$/.test(code));
    assert.deepEqual(found, [], `${target} must report no E89xx for a mapped prelude call`);
  }
});
