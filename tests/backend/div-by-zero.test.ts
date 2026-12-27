/** B-06 acceptance test — integer division by zero is one contract across the targets.
 *
 * The audit finding (audit/priority-backlog.md, B-06) recorded that the targets disagreed:
 *
 *     print(1 / 0)    JavaScript prints Infinity; TypeScript prints Infinity;
 *                     Python raises ZeroDivisionError and the program dies with a traceback.
 *     print(1 % 0)    JavaScript prints NaN;        TypeScript prints NaN;
 *                     Python raises ZeroDivisionError.
 *
 * The contract chosen is the language's own: the SIR `div` says "Integer division; division by
 * zero traps" (docs/setu-plan/02-compiler/ir/div.md), the wasm backend emits `i64.div_s` /
 * `i64.rem_s`, which trap, and the Python, Go, Dart, Lua, PHP, Rust and Swift shims already fail
 * at run time. So **integer division by zero is a runtime error, the same on every target**, and
 * so is the remainder of a division by zero (`1 % 0`), which the wasm backend's `i64.rem_s`
 * traps on as well.
 *
 * What changed:
 *
 *     js:  `__setu.trunc(a / b)`  →  `__setu.idiv(a, b)`   (src/backend/js/emit.ts, runtime.ts)
 *          `a % b`               →  `__setu.mod(a, b)`
 *     ts:  `globalThis.Math.trunc(a / b)`  →  `__setu.idiv(a, b)`  (src/backend/ts/emit.ts,
 *          `a % b`                         →  `__setu.mod(a, b)`       runtime.ts)
 *     py:  `__setu.idiv` and `__setu.mod` already raised ZeroDivisionError; they now raise it
 *          with the message "division by zero", the message the two shims above throw
 *          (src/backend/py/runtime.ts).
 *
 * A zero divisor throws a `RangeError("division by zero")` on JavaScript and TypeScript — the
 * error type the shim already uses for an out-of-bounds index — and raises
 * `ZeroDivisionError("division by zero")` on Python, the exception Python itself raises.
 *
 * Float division is deliberately left alone: `1.0 / 0.0` is still Infinity on JavaScript and
 * TypeScript (the IEEE result the SIR `fdiv` names) and still ZeroDivisionError on Python (what
 * Python's own `/` does). That divergence predates this change and is unchanged by it; section 4
 * pins it so it is recorded rather than assumed.
 *
 * Sections:
 *   1. the emitted text: all three targets lower `int / int` and `%` to the shim's `idiv` / `mod`,
 *      and float division keeps its own spelling;
 *   2. the acceptance run: `print(1 / 0)` and `let mut z = 0` then `print(1 / z)` fail at run time
 *      on all three targets — non-zero exit, an error on stderr, nothing on stdout;
 *   3. the remainder: `print(1 % 0)` and `print(1 % z)` fail the same way on all three;
 *   4. float division by zero: Infinity and exit 0 on js and ts, ZeroDivisionError on py;
 *   5. a non-zero divisor is untouched: the three targets still print the same values;
 *   6. the shims: `idiv` and `mod` are bound on both namespaces, and the emitted TypeScript
 *      still type-checks.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";

import { emitJsModule, type JsEmitResult } from "../../src/backend/js/emit.js";
import { RUNTIME_NAME as JS_RUNTIME_NAME, JS_RUNTIME_SOURCE } from "../../src/backend/js/runtime.js";
import { emitPyModule, type PyEmitResult } from "../../src/backend/py/emit.js";
import { PY_RUNTIME_SOURCE, RUNTIME_NAME as PY_RUNTIME_NAME } from "../../src/backend/py/runtime.js";
import { emitTsModule, type TsEmitResult } from "../../src/backend/ts/emit.js";
import { RUNTIME_NAME as TS_RUNTIME_NAME, TS_RUNTIME_SOURCE } from "../../src/backend/ts/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { checkExpressions } from "../../src/typecheck/check.js";
import { checkDeclarations } from "../../src/typecheck/decls.js";

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** A fresh temporary directory for the modules this test writes. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-div-by-zero-"));

// ---- the sources under test -----------------------------------------------------------------

/** Integer division by a constant zero. */
const CONST_DIV = "print(1 / 0)\n";

/** Integer division by a zero the compiler cannot see: `let mut z = 0` then `print(1 / z)`. */
const VAR_DIV = ["let mut z = 0", "print(1 / z)"].join("\n") + "\n";

/** The remainder of a division by a constant zero. */
const CONST_MOD = "print(1 % 0)\n";

/** The remainder of a division by a zero the compiler cannot see. */
const VAR_MOD = ["let mut z = 0", "print(1 % z)"].join("\n") + "\n";

/** Float division by zero: not part of this contract, pinned in section 4. */
const FLOAT_DIV = "print(1.0 / 0.0)\n";

/** The message every target's runtime error carries. */
const MESSAGE = "division by zero";

// ---- helpers ---------------------------------------------------------------------------------

/** Lex, resolve, type-check and lower one source: every step must be clean. */
function hirOf(source: string) {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const resolution = resolveNames(lowered.ast);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  assert.deepEqual(declarations.diagnostics, [], "the source must type-check clean");
  assert.deepEqual(expressions.diagnostics, [], "the source must type-check clean");
  // The types the expression check computed: without them the lowering does not mark
  // `int / int` as integer division (audit finding A-12), and nothing here would trap.
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });
  assert.deepEqual(hir.diagnostics, [], "the source must lower to an HIR clean");
  return hir.hir;
}

/** Emit one source text to each of the three targets. */
function emitAll(source: string): { js: JsEmitResult; py: PyEmitResult; ts: TsEmitResult } {
  const hir = hirOf(source);
  return { js: emitJsModule(hir), py: emitPyModule(hir), ts: emitTsModule(hir) };
}

/** Write one emitted module to the temporary directory and return its path. */
function write(name: string, extension: string, code: string): string {
  const path = join(TEMP, `${name}${extension}`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** The JavaScript the emitted TypeScript compiles to, through the TypeScript compiler API. */
function toJavaScript(name: string, code: string): string {
  return ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    fileName: `${name}.ts`,
  }).outputText;
}

/** What one run did: its exit code, its stdout and its stderr. */
interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run one module under node or python3 and capture everything it did. */
function run(command: string, path: string): Run {
  const result = spawnSync(command, [path], { encoding: "utf8", timeout: 10_000 });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

/** Run one source on all three targets: node, python3, and node on the transpiled TypeScript. */
function runAll(name: string, source: string): { js: Run; py: Run; ts: Run } {
  const emitted = emitAll(source);
  const jsPath = write(`${name}-js`, ".mjs", emitted.js.code);
  const pyPath = write(`${name}-py`, ".py", emitted.py.code);
  const tsPath = write(`${name}-ts`, ".mjs", toJavaScript(`${name}-ts`, emitted.ts.code));
  return {
    js: run(process.execPath, jsPath),
    py: run(PYTHON, pyPath),
    ts: run(process.execPath, tsPath),
  };
}

/** Assert that one target failed at run time with the shared error, printing nothing. */
function assertTraps(target: Run, label: string): void {
  assert.notEqual(target.status, 0, `${label}: the program must not exit 0`);
  assert.notEqual(target.status, null, `${label}: the program must exit, not time out`);
  assert.equal(target.stdout, "", `${label}: a trapping program must print nothing`);
  assert.ok(
    target.stderr.includes(MESSAGE),
    `${label}: stderr must carry "${MESSAGE}", got ${JSON.stringify(target.stderr.slice(0, 400))}`,
  );
}

/** Type-check one emitted module with the TypeScript compiler API; returns its diagnostics. */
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
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    return `${String(diagnostic.code)}: ${message}`;
  });
}

// ---- 1. the emitted text ----------------------------------------------------------------------

test("B-06: all three targets lower int division and the remainder to the shim's trapping helpers", () => {
  for (const [label, source] of [
    ["constant", CONST_DIV],
    ["variable", VAR_DIV],
  ] as const) {
    const { js, py, ts: tsResult } = emitAll(source);
    for (const [target, code] of [
      ["js", js.code],
      ["py", py.code],
      ["ts", tsResult.code],
    ] as const) {
      assert.ok(
        code.includes("__setu.idiv("),
        `${label}: the ${target} target must lower integer division to __setu.idiv`,
      );
      // The old shape: JavaScript truncated a division the shim had not checked, so a zero
      // divisor came out as Infinity. The shim's own `trunc` (and the TypeScript shim's
      // `idiv`, which truncates after its check) still mention `trunc`, so look for the
      // emitted call shape, not for the word.
      for (const old of ["__setu.trunc(1 /", "globalThis.Math.trunc(1 /"]) {
        assert.ok(
          !code.includes(old),
          `${label}: the ${target} target must not truncate a division the shim did not check`,
        );
      }
    }
  }
  for (const [label, source] of [
    ["constant", CONST_MOD],
    ["variable", VAR_MOD],
  ] as const) {
    const { js, py, ts: tsResult } = emitAll(source);
    for (const [target, code] of [
      ["js", js.code],
      ["py", py.code],
      ["ts", tsResult.code],
    ] as const) {
      assert.ok(
        code.includes("__setu.mod("),
        `${label}: the ${target} target must lower the remainder to __setu.mod`,
      );
    }
  }
  // Float division is not part of the contract: it keeps the target's own `/` and the IEEE
  // result. It must not be routed through `idiv`, which would trap on a float zero.
  const float = emitAll(FLOAT_DIV);
  assert.ok(float.js.code.includes("print(1.0 / 0.0)"), "js keeps float division as `/`");
  assert.ok(float.ts.code.includes("print(1.0 / 0.0)"), "ts keeps float division as `/`");
  assert.ok(float.py.code.includes("print(1.0 / 0.0)"), "py keeps float division as `/`");
  assert.ok(!float.js.code.includes("__setu.idiv(1.0"), "js must not trap a float division");
  assert.ok(!float.ts.code.includes("__setu.idiv(1.0"), "ts must not trap a float division");
});

// ---- 2. the acceptance run: integer division by zero -----------------------------------------

test("B-06: `print(1 / 0)` fails at run time on js, py and ts", () => {
  const ran = runAll("const-div", CONST_DIV);
  assertTraps(ran.js, "js print(1 / 0)");
  assertTraps(ran.py, "py print(1 / 0)");
  assertTraps(ran.ts, "ts print(1 / 0)");
  // The error is the target's own runtime error, not a compile diagnostic.
  assert.ok(ran.js.stderr.includes("RangeError"), "js throws a RangeError");
  assert.ok(ran.ts.stderr.includes("RangeError"), "ts throws a RangeError");
  assert.ok(ran.py.stderr.includes("ZeroDivisionError"), "py raises ZeroDivisionError");
});

test("B-06: `let mut z = 0` then `print(1 / z)` fails at run time on js, py and ts", () => {
  const ran = runAll("var-div", VAR_DIV);
  assertTraps(ran.js, "js print(1 / z)");
  assertTraps(ran.py, "py print(1 / z)");
  assertTraps(ran.ts, "ts print(1 / z)");
  assert.ok(ran.js.stderr.includes("RangeError"), "js throws a RangeError");
  assert.ok(ran.ts.stderr.includes("RangeError"), "ts throws a RangeError");
  assert.ok(ran.py.stderr.includes("ZeroDivisionError"), "py raises ZeroDivisionError");
});

// ---- 3. the acceptance run: the remainder by zero ---------------------------------------------

test("B-06: `print(1 % 0)` fails at run time on js, py and ts", () => {
  const ran = runAll("const-mod", CONST_MOD);
  assertTraps(ran.js, "js print(1 % 0)");
  assertTraps(ran.py, "py print(1 % 0)");
  assertTraps(ran.ts, "ts print(1 % 0)");
});

test("B-06: `let mut z = 0` then `print(1 % z)` fails at run time on js, py and ts", () => {
  const ran = runAll("var-mod", VAR_MOD);
  assertTraps(ran.js, "js print(1 % z)");
  assertTraps(ran.py, "py print(1 % z)");
  assertTraps(ran.ts, "ts print(1 % z)");
});

// ---- 4. float division by zero: unchanged, and pinned -----------------------------------------

test("B-06: float division by zero is not part of the contract and is unchanged", () => {
  // `1.0 / 0.0` is IEEE infinity, which the SIR `fdiv` names, so the JavaScript and TypeScript
  // targets print Infinity and exit 0 — and Python's own `/` raises, which the Python target
  // keeps. This is the one place the targets still disagree about a division by zero; the
  // finding B-06 is about integer division, and this test records the divergence rather than
  // hiding it.
  const ran = runAll("float-div", FLOAT_DIV);
  assert.equal(ran.js.status, 0, "js: 1.0 / 0.0 exits 0");
  assert.equal(ran.js.stdout, "Infinity\n", "js: 1.0 / 0.0 is Infinity");
  assert.equal(ran.js.stderr, "", "js: 1.0 / 0.0 writes nothing to stderr");
  assert.equal(ran.ts.status, 0, "ts: 1.0 / 0.0 exits 0");
  assert.equal(ran.ts.stdout, "Infinity\n", "ts: 1.0 / 0.0 is Infinity");
  assert.equal(ran.ts.stderr, "", "ts: 1.0 / 0.0 writes nothing to stderr");

  assert.notEqual(ran.py.status, 0, "py: 1.0 / 0.0 raises, as Python's own `/` does");
  assert.equal(ran.py.stdout, "", "py: 1.0 / 0.0 prints nothing");
  assert.ok(ran.py.stderr.includes("ZeroDivisionError"), "py: 1.0 / 0.0 raises ZeroDivisionError");
});

// ---- 5. a non-zero divisor is untouched -------------------------------------------------------

test("B-06: a non-zero divisor still truncates and takes the remainder the same on all three", () => {
  const source = [
    "print(9 / 2)",
    "print(-7 / 2)",
    "print(7 / -2)",
    "print(-7 / -2)",
    "print(9 % 2)",
    "print(-7 % 3)",
    "print(7 % -3)",
  ].join("\n") + "\n";
  const expected = ["4", "-3", "-3", "3", "1", "-1", "1"].join("\n") + "\n";
  const ran = runAll("non-zero", source);
  assert.equal(ran.js.status, 0, `js: ${ran.js.stderr}`);
  assert.equal(ran.py.status, 0, `py: ${ran.py.stderr}`);
  assert.equal(ran.ts.status, 0, `ts: ${ran.ts.stderr}`);
  assert.equal(ran.js.stdout, expected, "js prints the truncating quotient and remainder");
  assert.equal(ran.py.stdout, expected, "py prints what js prints");
  assert.equal(ran.ts.stdout, expected, "ts prints what js prints");
});

// ---- 6. the shims -----------------------------------------------------------------------------

test("B-06: both runtime shims bind idiv and mod, and the emitted TypeScript type-checks", () => {
  for (const helper of ["idiv", "mod"]) {
    assert.ok(
      JS_RUNTIME_SOURCE.includes(`const ${helper} = `),
      `the JavaScript shim must define ${helper}`,
    );
    assert.ok(
      JS_RUNTIME_SOURCE.includes(`len, trunc, idiv, mod,`),
      `the JavaScript shim must return ${helper} from its namespace object`,
    );
    assert.ok(
      TS_RUNTIME_SOURCE.includes(`const ${helper} = `),
      `the TypeScript shim must define ${helper}`,
    );
    assert.ok(
      TS_RUNTIME_SOURCE.includes(`len, idiv, mod });`),
      `the TypeScript shim must return ${helper} from its namespace object`,
    );
    assert.ok(
      PY_RUNTIME_SOURCE.includes(`__setu.${helper} = _setu_${helper}`),
      `the Python shim must bind __setu.${helper}`,
    );
  }
  assert.equal(JS_RUNTIME_NAME, "__setu");
  assert.equal(TS_RUNTIME_NAME, "__setu");
  assert.equal(PY_RUNTIME_NAME, "__setu");

  // The two helpers trap on their own, whatever the emitted code does.
  const jsProbe = write(
    "shim-idiv",
    ".mjs",
    [
      JS_RUNTIME_SOURCE,
      "try { __setu.idiv(1, 0); print('no throw'); } catch (error) { print(error.message); }",
      "try { __setu.mod(1, 0); print('no throw'); } catch (error) { print(error.message); }",
      "print(__setu.idiv(9, 2));",
      "print(__setu.mod(-7, 3));",
      "",
    ].join("\n"),
  );
  const jsRun = run(process.execPath, jsProbe);
  assert.equal(jsRun.status, 0, jsRun.stderr);
  assert.equal(jsRun.stdout, [MESSAGE, MESSAGE, "4", "-1"].join("\n") + "\n");

  // The emitted TypeScript for both sources still type-checks under the strict options the
  // shim is written for.
  for (const [label, source] of [
    ["const-div", CONST_DIV],
    ["var-div", VAR_DIV],
    ["const-mod", CONST_MOD],
  ] as const) {
    assert.deepEqual(
      typeCheck(`b06-${label}`, emitAll(source).ts.code),
      [],
      `the emitted TypeScript for ${label} must type-check`,
    );
  }
});
