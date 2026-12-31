// LANG-102: the prelude imports Option, Result and the constructors Some, None, Ok, Err.
// Before this fix `setuc check` reported E3001 "Unresolved name" for `Some(1)` while
// `setuc run` printed the right answer: the constructors were missing from the prelude scope
// and the type checker had no type for them, nor for the Option and Result methods the
// emitter lowers (isSome, isNone, unwrap, unwrapOr, map, andThen; isOk, isErr, expect, …).

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The diagnostic codes `analyzeSource` reports for one source. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

test("typecheck: Some and None are prelude constructors — no E3001, no E4018", () => {
  assert.deepEqual(codes("let o = Some(1)\nprint(o.isSome())\n"), []);
  assert.deepEqual(codes("let o = None\nprint(o.isNone())\n"), []);
  assert.deepEqual(
    codes("fn f(n: int) -> Option[int] {\n  if n > 0 {\n    return Some(n)\n  }\n  return None\n}\nprint(f(3).unwrapOr(0))\n"),
    [],
    "the learn.md Option example checks clean",
  );
});

test("typecheck: the Option methods give the unwrapped type", () => {
  assert.deepEqual(codes("let o = Some(1)\nlet n: int = o.unwrapOr(0)\nprint(n)\n"), []);
  assert.deepEqual(codes("let o = Some(1)\nlet n: int = o.unwrap()\nprint(n)\n"), []);
  assert.ok(
    codes("let o = Some(1)\nlet s: string = o.unwrapOr(0)\nprint(s)\n").includes("E4001"),
    "unwrapOr on Option[int] is int, so a string binding is E4001",
  );
  assert.ok(
    codes("let n: int = Some(1)\nprint(n)\n").includes("E4001"),
    "Some(1) is Option[int], not int",
  );
});

test("typecheck: Ok and Err build Result, and the Result methods type", () => {
  assert.deepEqual(
    codes('fn f(a: int) -> Result[int, string] {\n  if a > 0 {\n    return Ok(a)\n  }\n  return Err("bad")\n}\nprint(f(1).unwrapOr(0))\n'),
    [],
  );
  assert.deepEqual(codes('let r = Ok(1)\nprint(r.isOk())\nprint(r.unwrapOr(0))\n'), []);
  assert.deepEqual(codes('let r: Result[int, string] = Err("no")\nprint(r.isErr())\n'), []);
});

test("typecheck: a wrong arity for Some is E4018, not a silent pass", () => {
  assert.ok(codes("let o = Some()\n").includes("E4018"));
  assert.ok(codes("let o = Some(1, 2)\n").includes("E4018"));
});
