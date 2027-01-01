// primitive-types.md: "No implicit widening exists. int to float needs float(x); the conversion
// is explicit and total." Before this fix both conversions were E4018 "Cannot call a non-function":
// the names were only the primitive type names, with no function signature and no emitter mapping.

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

test("conversions: float(x) is int or float to float; int(x) is int or float to int", () => {
  assert.deepEqual(codes("let x: float = float(3)\nprint(x)\n"), []);
  assert.deepEqual(codes("let x: float = float(3.5)\nprint(x)\n"), []);
  assert.deepEqual(codes("let i: int = int(3.7)\nprint(i)\n"), []);
  assert.deepEqual(codes("let i: int = int(3)\nprint(i)\n"), []);
});

test("conversions: the result type is enforced", () => {
  assert.ok(codes("let x: int = float(3)\nprint(x)\n").includes("E4001"), "float(3) is not int");
  assert.ok(codes("let i: float = int(3.7)\nprint(i)\n").includes("E4001"), "int(3.7) is not float");
  assert.ok(codes('let x = float("a")\nprint(x)\n').includes("E4004"), "float of a string is E4004");
});
