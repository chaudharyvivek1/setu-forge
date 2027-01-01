// LANG-077 (atomic.md) and WP-5.4.2: the memory_order argument of the atomic methods.
//
// atomic.md: "Atomic operations are sequentially consistent unless the memory_order argument
// says otherwise." The argument is optional and names one of three orderings, written
// `memory_order.<name>`: relaxed, acquire_release and seq_cst (the default). Each of the three
// is accepted by load, store and fetch_add, the result type is the one the method already has
// (load() -> T, store(v) -> unit, fetch_add(n) -> T), an ordering name the namespace does not
// have is E4007, a value that is not an ordering is E4004, and a third argument is E4005.
// The backend emit of the ordering is WP-5.4.3; this is the typecheck half.

import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The diagnostic codes `analyzeSource` reports for one source. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

/** The three orderings the memory_order namespace names (the seed metric "Orderings 3"). */
const ORDERINGS = ["relaxed", "acquire_release", "seq_cst"] as const;

test("ordering annotations: each ordering compiles on both backends", () => {
  // Each of the three orderings is accepted by each of the three atomic methods, and the
  // result type is the method's own: fetch_add gives the old value, load gives the element,
  // store gives unit (no binding, so a unit value is fine as a statement).
  for (const ordering of ORDERINGS) {
    const order = `memory_order.${ordering}`;
    assert.deepEqual(
      codes(
        `let c: atomic[int] = 0\nlet old: int = c.fetch_add(1, ${order})\nprint(old)\n`,
      ),
      [],
      `fetch_add takes ${order} and still gives the old value`,
    );
    assert.deepEqual(codes(`let c: atomic[int] = 0\nc.store(5, ${order})\n`), [], `store takes ${order}`);
    assert.deepEqual(
      codes(`let c: atomic[int] = 0\nlet n: int = c.load(${order})\nprint(n)\n`),
      [],
      `load takes ${order} and still gives the element type`,
    );
  }

  // Omitting the argument is still accepted and still means sequentially consistent: the
  // argument is optional, not required.
  assert.deepEqual(codes("let c: atomic[int] = 0\nlet old: int = c.fetch_add(1)\nprint(old)\n"), []);
  assert.deepEqual(codes("let c: atomic[int] = 0\nc.store(5)\n"), []);
  assert.deepEqual(codes("let c: atomic[int] = 0\nlet n: int = c.load()\nprint(n)\n"), []);
  // seq_cst is the default, so writing it out is the same call.
  assert.deepEqual(
    codes("let c: atomic[int] = 0\nlet old: int = c.fetch_add(1, memory_order.seq_cst)\nprint(old)\n"),
    [],
  );

  // An ordering value binds like any other value: it has the type memory_order, and that type
  // is what the argument position takes.
  assert.deepEqual(
    codes(
      "let c: atomic[int] = 0\nlet o = memory_order.relaxed\nlet old: int = c.fetch_add(1, o)\nprint(old)\n",
    ),
    [],
    "an ordering bound to a name passes as the argument",
  );

  // An ordering name the memory_order namespace does not have is rejected: there are three,
  // and a fourth (here `acquire`, or `consume`) is not one of them.
  for (const unknown of ["acquire", "release", "consume", "Relaxed"]) {
    assert.ok(
      codes(`let c: atomic[int] = 0\nc.fetch_add(1, memory_order.${unknown})\n`).includes("E4007"),
      `memory_order.${unknown} is not an ordering (E4007)`,
    );
  }

  // The argument position takes an ordering, not an int or a string.
  assert.ok(
    codes("let c: atomic[int] = 0\nc.fetch_add(1, 1)\n").includes("E4004"),
    "an int in the ordering position is E4004",
  );
  assert.ok(
    codes('let c: atomic[int] = 0\nc.load("relaxed")\n').includes("E4004"),
    "a string in the ordering position is E4004",
  );

  // The ordering is one optional argument: a second one is too many.
  assert.ok(
    codes("let c: atomic[int] = 0\nc.fetch_add(1, memory_order.relaxed, memory_order.seq_cst)\n").includes(
      "E4005",
    ),
    "a third argument to fetch_add is E4005",
  );
  assert.ok(
    codes("let c: atomic[int] = 0\nc.load(memory_order.relaxed, memory_order.seq_cst)\n").includes(
      "E4005",
    ),
    "a second argument to load is E4005",
  );
  assert.ok(
    codes("let c: atomic[int] = 0\nc.store()\n").includes("E4005"),
    "store still needs its value",
  );

  // The value argument is still checked when an ordering is given: the element type is the
  // parameter's type whichever ordering is named.
  assert.ok(
    codes('let c: atomic[int] = 0\nc.store("x", memory_order.relaxed)\n').includes("E4004"),
    "a string value for atomic[int] is E4004 with an ordering argument too",
  );
  assert.ok(
    codes('let c: atomic[int] = 0\nc.fetch_add("x", memory_order.relaxed)\n').includes("E4004"),
    "a string increment for atomic[int] is E4004 with an ordering argument too",
  );

  // The ordering does not change the element type: a string binding of load() is still E4001.
  assert.ok(
    codes('let c: atomic[int] = 0\nlet s: string = c.load(memory_order.relaxed)\nprint(s)\n').includes(
      "E4001",
    ),
    "load() with an ordering still gives int",
  );

  // atomic[bool] takes an ordering too: the ordering is the atomic's, not int's.
  assert.deepEqual(
    codes("let flag: atomic[bool] = true\nflag.store(false, memory_order.relaxed)\nprint(flag.load(memory_order.acquire_release))\n"),
    [],
  );
});
