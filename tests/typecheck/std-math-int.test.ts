// std.math (STD-005) says "integer and float maths", but the prelude's numeric builtins —
// `abs`, `min`, `max` — were float-only: `abs(-3)` was E4004 "Type mismatch in argument".
// They now take a type parameter, so the checker binds it to the argument's type:
// `abs(-3)` is `int`, `abs(-3.5)` is `float`, and a non-numeric argument is still E4004.

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The diagnostic codes `analyzeSource` reports for one source. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

test("typecheck: std.math abs/min/max take an int or a float", () => {
  assert.deepEqual(codes("print(abs(-3))\n"), [], "abs of an int is clean");
  assert.deepEqual(codes("print(abs(-3.5))\n"), [], "abs of a float is clean");
  assert.deepEqual(codes("print(min(2, 5))\n"), [], "min of two ints is clean");
  assert.deepEqual(codes("print(max(2.5, 1.5))\n"), [], "max of two floats is clean");

  // The result type is the argument's type: an int result is an int, not a float.
  assert.deepEqual(codes("let x: int = abs(-7)\nprint(x)\n"), [], "abs(int) is an int");
  assert.deepEqual(
    codes("let y: float = abs(-7)\nprint(y)\n"),
    ["E4001"],
    "an int result is not a float: the binding is a type error",
  );

  // A non-numeric argument is still rejected.
  assert.ok(
    codes('print(abs("x"))\n').includes("E4004"),
    "abs of a string is E4004",
  );
  assert.ok(
    codes("print(min(1, 2.5))\n").includes("E4004"),
    "min of an int and a float is E4004 (there is no implicit conversion)",
  );
});
