// Audit finding A-12 (audit/architecture-findings.md): `int / int` is integer division.
//
// The compiler contradicted itself: the type checker types `int / int` as `int` (so
// `let y: float = 9 / 2` is E4001), the SIR has a separate integer `div`, and the wasm backend
// emitted `i64.div_s` — but the JavaScript and Python backends emitted `/` and printed 4.5.
//
// The fix: the lowering marks a `/` whose type is `int` (`HirBinary.intDivision`), the
// JavaScript backend emits `__setu.idiv(a, b)` — the runtime shim's truncation and zero check,
// so a Setu `let Math = 1` cannot shadow it (audit finding B-07) — and the Python backend the
// shim's `idiv` helper (truncating toward zero, like `i64.div_s`).
//
// Audit finding B-06 then gave the same helper the SIR `div`'s trap: a zero divisor throws on
// every target (`__setu.idiv(1, 0)` was `__setu.trunc(1 / 0)` before, which printed Infinity).

import assert from "node:assert/strict";
import { test } from "node:test";

import { emitJsModule } from "../../src/backend/js/emit.js";
import { emitPyModule } from "../../src/backend/py/emit.js";
import { emitWasmModule } from "../../src/backend/wasm/emit.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirBinary } from "../../src/hir/hir.js";
import { checkExpressions } from "../../src/typecheck/check.js";

/** The HIR of one source, lowered with the types the expression check computed. */
function hirOf(source: string) {
  const ast = lowerCstToAst(parse(lex(source).tokens).tree);
  const resolution = resolveNames(ast.ast);
  const expressions = checkExpressions(resolution.ast, resolution);
  return lowerAst(resolution.ast, { types: expressions.types }).hir;
}

/** Every binary node of a module, in source order. */
function binaries(node: unknown, found: HirBinary[] = []): HirBinary[] {
  if (node === null || typeof node !== "object") return found;
  const record = node as { kind?: unknown };
  if (record.kind === "binary") found.push(node as HirBinary);
  for (const value of Object.values(node as Record<string, unknown>)) {
    if (Array.isArray(value)) for (const item of value) binaries(item, found);
    else binaries(value, found);
  }
  return found;
}

test("typecheck: int / int is marked as integer division in the HIR", () => {
  const intDivision = binaries(hirOf("print(9 / 2)\n"));
  assert.equal(intDivision.length, 1);
  assert.equal(intDivision[0]?.op, "/");
  assert.equal(intDivision[0]?.intDivision, true, "a `/` on two ints carries intDivision");

  const floatDivision = binaries(hirOf("print(9.0 / 2.0)\n"));
  assert.equal(floatDivision[0]?.intDivision, undefined, "a `/` on two floats is not integer division");
});

test("typecheck: the JavaScript backend truncates int division, the Python shim divides as int", () => {
  const js = emitJsModule(hirOf("print(9 / 2)\n")).code;
  assert.ok(js.includes("__setu.idiv(9, 2)"), "the JavaScript backend truncates an int division");

  const py = emitPyModule(hirOf("print(9 / 2)\n")).code;
  assert.ok(py.includes("__setu.idiv(9, 2)"), "the Python backend calls the shim's idiv");
  assert.ok(py.includes("def _setu_idiv"), "the shim defines idiv");
});

test("typecheck: the wasm backend's int division is unchanged", () => {
  const wasm = emitWasmModule(hirOf("print(9 / 2)\n")).code;
  assert.ok(wasm.includes("i64.div_s"), "wasm still emits i64.div_s for an int division");
});
