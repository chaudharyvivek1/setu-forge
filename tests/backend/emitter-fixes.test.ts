/** Two emitter bugs found in the phase-4 audit, and their fixes.
 *
 * 1. A decimal integer literal with leading zeros (`007`) is valid Setu (the grammar reads
 *    `digit { digit | '_' }`) but is a legacy octal literal in JavaScript and a syntax error in
 *    a strict-mode module, and Python rejects it outright. The js, ts and py emitters now write
 *    the canonical spelling of the value (`canonicalIntLiteral`), so the emitted file parses.
 *
 * 2. A `let` in a function body that re-declares a parameter name is allowed Setu (name
 *    resolution: shadowing is allowed and silent) but JavaScript and TypeScript have one flat
 *    scope per function, so `function f(a) { const a = 5; }` is a SyntaxError. The js and ts
 *    emitters now report E8912 / E8961 instead of writing a file that cannot parse.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { canonicalIntLiteral } from "../../src/backend/literals.js";
import { emitJsModule } from "../../src/backend/js/emit.js";
import { emitTsModule } from "../../src/backend/ts/emit.js";
import { emitPyModule } from "../../src/backend/py/emit.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hir(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const result = lowerAst(lowered.ast);
  assert.deepEqual(result.diagnostics, [], "the source must lower to an HIR clean");
  return result.hir;
}

test("canonicalIntLiteral drops leading zeros from a decimal literal only", () => {
  assert.equal(canonicalIntLiteral("007"), "7");
  assert.equal(canonicalIntLiteral("00"), "0");
  assert.equal(canonicalIntLiteral("0"), "0");
  assert.equal(canonicalIntLiteral("10"), "10");
  assert.equal(canonicalIntLiteral("1_000"), "1_000");
  assert.equal(canonicalIntLiteral("0x1F"), "0x1F");
  assert.equal(canonicalIntLiteral("0b1010"), "0b1010");
  assert.equal(canonicalIntLiteral("0o17"), "0o17");
  assert.equal(canonicalIntLiteral("0_0"), "0");
});

test("emitters: a leading-zero integer literal is written in canonical form", () => {
  const source = "fn main() -> int {\n  let a = 007\n  return a\n}\n";
  const module = hir(source);

  const js = emitJsModule(module);
  assert.equal(js.diagnostics.length, 0, "no diagnostic for a valid literal");
  assert.match(js.code, /const a = 7;/);
  assert.doesNotMatch(js.code, /const a = 007;/);

  const ts = emitTsModule(module);
  assert.doesNotMatch(ts.code, /= 007;/);
  const py = emitPyModule(module);
  assert.doesNotMatch(py.code, /= 007$/m);
});

test("emitters: the emitted JavaScript with a leading-zero literal runs", () => {
  const source = "fn main() -> int {\n  let a = 007\n  print(a)\n  return a\n}\n";
  const js = emitJsModule(hir(source));
  assert.equal(js.diagnostics.length, 0);
  const dir = mkdtempSync(join(tmpdir(), "setu-octal-"));
  const file = join(dir, "main.mjs");
  writeFileSync(file, `${js.code}\nmain();\n`, "utf8");
  const out = execFileSync(process.execPath, [file], { encoding: "utf8" });
  assert.equal(out.trim(), "7");
});

test("js backend: a local that shadows a parameter is E8912, not invalid JavaScript", () => {
  const source = "fn add(a: int) -> int {\n  let a = 5\n  return a\n}\n";
  const result = emitJsModule(hir(source));
  const codes = result.diagnostics.map((d) => d.code);
  assert.ok(codes.includes("E8912"), `expected E8912, got ${codes.join(", ") || "none"}`);
  const record = result.diagnostics.find((d) => d.code === "E8912");
  assert.equal(record?.severity, "error");
  assert.match(record?.title ?? "", /shadows a parameter/i);
});

test("ts backend: the same shadowing is E8961", () => {
  const source = "fn add(a: int) -> int {\n  let a = 5\n  return a\n}\n";
  const result = emitTsModule(hir(source));
  const codes = result.diagnostics.map((d) => d.code);
  assert.ok(codes.includes("E8961"), `expected E8961, got ${codes.join(", ") || "none"}`);
});

test("no false positive: a nested block may shadow a parameter", () => {
  // A nested block is a scope of its own in JavaScript too, so nothing is reported.
  const source = "fn f(a: int) -> int {\n  if true {\n    let a = 3\n    return a\n  }\n  return a\n}\n";
  const js = emitJsModule(hir(source));
  assert.deepEqual(
    js.diagnostics.filter((d) => d.code === "E8912"),
    [],
    "a nested block does not collide in JavaScript",
  );
});
