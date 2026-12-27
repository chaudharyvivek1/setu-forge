/** Audit findings B-01 and B-07 (audit/priority-backlog.md): a Setu name shadows the builtin.
 *
 * B-01 — a local function did not shadow a std.math prelude builtin on the JavaScript target:
 *
 *     fn round(x: float) -> int { return 99 }
 *     print(round(2.5))            // JavaScript printed 3 (Math.round); Python and TypeScript 99
 *
 * The emitter picked the builtin by the callee's *spelling* (`MATH_BUILTINS[node.callee.name]`),
 * so any user function whose name was one of the prelude's math names was lowered to `Math.*`.
 * The fix: the lowering records what the callee resolves to (`HirCall.preludeCall`, read from
 * PASS-006's name resolution — the symbol's kind is `preludeItem`), and the JavaScript emitter
 * lowers only a genuine prelude call to the runtime shim. The Python and TypeScript emitters
 * never lowered the math names by spelling (they emit the call as written), so both already
 * printed 99; the test asserts that too, so the three targets stay in agreement.
 *
 * B-07 — `let Math = 1` then `print(9 / 2)` crashed on JavaScript: integer division lowered to
 * `Math.trunc(a / b)` (audit finding A-12), and the user's `Math` shadowed the global. The fix:
 * every `Math` reference the emitter writes now goes through the runtime shim's namespace
 * (`__setu.round`, …), and the shim reaches the Math object through the global object rather
 * than by its name. `__setu` is the emitter's own namespace and no Setu binding can be mistaken
 * for it. Integer division now lowers to `__setu.idiv(a, b)`, which truncates and traps on a
 * zero divisor (audit finding B-06).
 *
 * Sections:
 *   1. the HIR carries the resolved declaration (B-01);
 *   2. a user function shadows the builtin, on every target (B-01);
 *   3. a user binding named `Math` does not break integer division or the math builtins (B-07);
 *   4. the builtin is still the builtin when nothing shadows it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { emitJsModule } from "../../src/backend/js/emit.js";
import { emitPyModule } from "../../src/backend/py/emit.js";
import { RUNTIME_NAME } from "../../src/backend/js/runtime.js";
import { emitTsModule } from "../../src/backend/ts/emit.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirCall, HirModule } from "../../src/hir/hir.js";
import { checkExpressions } from "../../src/typecheck/check.js";

/** The front end as the compiler runs it: resolve names, check expressions, lower to the HIR.
 *  The resolution is what marks a prelude call (`HirCall.preludeCall`). */
function hirOf(source: string): HirModule {
  const lowered = lowerCstToAst(parse(lex(source).tokens).tree);
  const resolution = resolveNames(lowered.ast);
  const expressions = checkExpressions(resolution.ast, resolution);
  const hir = lowerAst(resolution.ast, { types: expressions.types, resolution });
  assert.deepEqual(
    [...lowered.diagnostics, ...resolution.diagnostics, ...hir.diagnostics],
    [],
    "the source must lex, parse, resolve and lower clean",
  );
  return hir.hir;
}

/** Every call node of a module, in source order. */
function calls(node: unknown, found: HirCall[] = []): HirCall[] {
  if (node === null || typeof node !== "object") return found;
  const record = node as { kind?: unknown };
  if (record.kind === "call") found.push(node as HirCall);
  for (const value of Object.values(node as Record<string, unknown>)) {
    if (Array.isArray(value)) for (const item of value) calls(item, found);
    else calls(value, found);
  }
  return found;
}

/** The call whose callee is the identifier `name`, or `undefined`. */
function callTo(module: HirModule, name: string): HirCall | undefined {
  return calls(module).find((call) => call.callee.kind === "ident" && call.callee.name === name);
}

/** A fresh temporary directory for the emitted modules of this test file. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-shadowing-"));

/** Run one source text on the JavaScript target and return what it prints. */
function runJs(name: string, source: string): string {
  const path = join(TEMP, `${name}.mjs`);
  writeFileSync(path, emitJsModule(hirOf(source)).code, "utf8");
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

// ---- 1. the HIR carries the resolved declaration (B-01) --------------------------------------

test("shadowing: the lowering marks a prelude call and not a call to a shadowing fn", () => {
  const shadowed = hirOf("fn round(x: float) -> int { return 99 }\nprint(round(2.5))\n");
  assert.equal(callTo(shadowed, "round")?.preludeCall, undefined, "a local `fn round` is not the prelude");
  assert.equal(callTo(shadowed, "print")?.preludeCall, true, "`print` is the prelude's");

  const builtin = hirOf("print(round(2.5))\n");
  assert.equal(callTo(builtin, "round")?.preludeCall, true, "an unshadowed `round` is the prelude's");
});

// ---- 2. a user function shadows the builtin (B-01) -------------------------------------------

test("shadowing: a local `fn round` is called instead of the std.math builtin", () => {
  const source = "fn round(x: float) -> int { return 99 }\nprint(round(2.5))\n";
  assert.equal(runJs("round", source), "99\n", "the user's `fn round` runs, not Math.round");
});

test("shadowing: a local `fn abs` / `fn min` / `fn max` shadow their builtins too", () => {
  const source = [
    "fn abs(x: int) -> int { return 41 }",
    "fn min(a: int, b: int) -> int { return 42 }",
    "fn max(a: int, b: int) -> int { return 43 }",
    "print(abs(-3))",
    "print(min(1, 2))",
    "print(max(1, 2))",
    "",
  ].join("\n");
  assert.equal(runJs("abs-min-max", source), "41\n42\n43\n", "each shadowing fn is the one that runs");
});

test("shadowing: Python and TypeScript call the user's function too", () => {
  // Audit B-04 gave both backends a typed prelude mapping, and B-01's `preludeCall` marker is
  // what keeps a user `fn round` the one that runs there as well.
  const hir = hirOf("fn round(x: float) -> int { return 99 }\nprint(round(2.5))\n");
  assert.ok(emitPyModule(hir).code.includes("print(round(2.5))"), "Python calls the user's round");
  assert.ok(emitTsModule(hir).code.includes("print(round(2.5));"), "TypeScript calls the user's round");
});

// ---- 3. a user binding named `Math` (B-07) ---------------------------------------------------

test("shadowing: `let Math = 1` does not break integer division", () => {
  const source = "let Math = 1\nprint(9 / 2)\n";
  const code = emitJsModule(hirOf(source)).code;
  assert.ok(
    code.includes(`${RUNTIME_NAME}.idiv(9, 2)`),
    "integer division goes through the runtime namespace, not the global Math",
  );
  assert.equal(runJs("math-int-division", source), "4\n", "the program runs and truncates");
});

test("shadowing: a `Math` binding inside a function or a block is shadowed too", () => {
  const source = [
    "fn half() -> int {",
    "  let Math = 1",
    "  return 9 / 2",
    "}",
    "print(half())",
    "{",
    "  let Math = 1",
    "  print(9 / 2)",
    "}",
    "print(9 / 2)",
    "",
  ].join("\n");
  assert.equal(runJs("math-nested", source), "4\n4\n4\n", "every scope truncates without throwing");
});

test("shadowing: `let Math = 1` does not break the math builtins either", () => {
  const source = [
    "let Math = 1",
    "print(round(2.5))",
    "print(abs(-3))",
    "print(max(2, 7))",
    "print(floor(2.7))",
    "",
  ].join("\n");
  assert.equal(runJs("math-builtins", source), "3\n3\n7\n2\n", "the shim's helpers still work");
});

// ---- 4. the builtin is still the builtin -----------------------------------------------------

test("shadowing: with nothing shadowing it, the prelude builtin still lowers to the shim", () => {
  const source = ["print(round(2.5))", "print(abs(-3))", "print(min(2, 7))", "print(max(2, 7))", ""].join(
    "\n",
  );
  const code = emitJsModule(hirOf(source)).code;
  assert.ok(code.includes(`${RUNTIME_NAME}.round(2.5)`), "round lowers to the shim's helper");
  assert.ok(code.includes(`${RUNTIME_NAME}.abs(-3)`), "abs lowers to the shim's helper");
  assert.ok(code.includes(`${RUNTIME_NAME}.min(2, 7)`), "min lowers to the shim's helper");
  assert.ok(code.includes(`${RUNTIME_NAME}.max(2, 7)`), "max lowers to the shim's helper");
  assert.equal(runJs("builtins", source), "3\n3\n2\n7\n", "the builtins compute what they did");
});
