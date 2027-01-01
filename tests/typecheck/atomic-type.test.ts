// LANG-077 (atomic.md) and WP-5.4.1: `atomic[int]` with load, store and fetch_add.
// Before this change `atomic` was not a type the checker knew, so the Syntax example
//   let counter: atomic[int] = 0
//   counter.fetch_add(1)
// was E3001/E4019. Now `atomic` is a standard generic type of arity 1 whose three methods
// take and give the element type: load() gives int, store(v) takes int and gives unit,
// fetch_add(n) takes int and gives the old value (int, 02-compiler/ir/atomic_rmw.md).
// Sequential consistency is the default and the ordering argument is WP-5.4.2.

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The diagnostic codes `analyzeSource` reports for one source. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

test("atomic type: the counter test is exact", () => {
  // The Syntax example of atomic.md typechecks: an int initialises an atomic[int] and the
  // three methods exist on it.
  assert.deepEqual(
    codes(
      "let counter: atomic[int] = 0\ncounter.fetch_add(1)\ncounter.store(5)\nlet n: int = counter.load()\nprint(n)\n",
    ),
    [],
    "the atomic.md example checks clean",
  );

  // load() gives int, store(v) takes int, fetch_add(n) takes int and gives the old value.
  assert.deepEqual(codes("let c: atomic[int] = 0\nlet n: int = c.load()\nprint(n)\n"), []);
  assert.deepEqual(codes("let c: atomic[int] = 0\nc.store(3)\n"), []);
  assert.deepEqual(codes("let c: atomic[int] = 0\nlet old: int = c.fetch_add(1)\nprint(old)\n"), []);

  // The element type is the method's type: a string binding of load() is a type error.
  assert.ok(
    codes('let c: atomic[int] = 0\nlet s: string = c.load()\nprint(s)\n').includes("E4001"),
    "load() of atomic[int] is int, so a string binding is E4001",
  );
  // A string where the element type is expected is rejected: the initialiser, store and
  // fetch_add all take an int.
  assert.ok(
    codes('let c: atomic[int] = "x"\nprint(c.load())\n').includes("E4001"),
    "a string initialiser for atomic[int] is E4001",
  );
  assert.ok(
    codes('let c: atomic[int] = 0\nc.store("x")\n').includes("E4004"),
    "store of a string into atomic[int] is E4004",
  );
  assert.ok(
    codes('let c: atomic[int] = 0\nc.fetch_add("x")\n').includes("E4004"),
    "fetch_add of a string on atomic[int] is E4004",
  );
  // The arity of the type is 1, like list[T]: a signature naming `atomic` with 0 or 2 type
  // arguments is E4010, and a `let` annotation with the wrong arity never matches the value.
  assert.ok(
    codes("fn f(x: atomic[int, int]) -> int {\n  return 0\n}\nprint(f(0))\n").includes("E4010"),
    "atomic takes one type argument",
  );
  assert.ok(
    codes("fn f(x: atomic) -> int {\n  return 0\n}\nprint(f(0))\n").includes("E4010"),
    "atomic needs one type argument",
  );
  assert.ok(
    codes("let c: atomic = 0\nprint(c)\n").includes("E4001"),
    "a bare atomic annotation does not match an int value",
  );
  // An atomic[int] is not an int: passing one where an int is expected is E4004.
  assert.ok(
    codes("fn f(x: int) -> int {\n  return x\n}\nlet c: atomic[int] = 0\nprint(f(c))\n").includes("E4004"),
    "an atomic[int] value is not an int",
  );

  // A method the atomic type does not have is rejected.
  assert.ok(
    codes("let c: atomic[int] = 0\nc.compare_exchange(1)\n").includes("E4019"),
    "a method not in {load, store, fetch_add} is E4019",
  );

  // The type is generic over its element, like the other standard generic types: an
  // atomic[bool] takes a bool in store.
  assert.deepEqual(codes("let flag: atomic[bool] = true\nflag.store(false)\nprint(flag.load())\n"), []);
});
