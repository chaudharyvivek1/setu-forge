import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONDITIONALLY_OWNING_OPCODES,
  DEFAULT_DROP_OPTIONS,
  DROP_DIAGNOSTIC_TITLES,
  OWNING_OPCODES,
  insertDrops,
  insertDropsInFunction,
  ownedResourceType,
  type DropOptions,
} from "../../src/passes/drop.js";
import { checkSnapshot, snapshotMessage } from "../../src/sir/snapshot.js";
import { blockByLabel, parseModule, parseInstr, printInstr, printModule, type SirFunction } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "drop");

/** The drop table the fixtures are written against: `File`, `Buffer`, `Socket` and `Error` have a
 *  destructor; `const_value` is the one const function. */
const OPTIONS: DropOptions = {
  resourceTypes: ["File", "Buffer", "Socket", "Error"],
  constFunctions: ["const_value"],
};

/** A fixture, parsed. */
function fixture(name: string): ReturnType<typeof parseModule> {
  return parseModule(readFileSync(join(FIXTURES, `${name}.sir`), "utf8"));
}

/** The `.sir` fixture names, sorted. */
function fixtureNames(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir"))
    .map((name) => name.slice(0, -".sir".length))
    .sort();
}

/** The one function of a module the fixtures hold. */
function only(fn: SirFunction | undefined): SirFunction {
  assert.ok(fn !== undefined, "the module has a function");
  return fn;
}

/** The instructions of a block, as their canonical text. */
function lines(fn: SirFunction, label: string): string[] {
  const block = blockByLabel(fn, label);
  assert.ok(block !== undefined, `the function has a block \`${label}\``);
  return block.instructions.map((instr) => printInstr(instr));
}

/** The instruction texts of a function's entry block, from an inline module. */
function entryLines(text: string, options: DropOptions = OPTIONS): string[] {
  const result = insertDrops(parseModule(text), options);
  return lines(only(result.module.functions[0]), "entry");
}

/* ------------------------------------------------------------------------- */
/* the acceptance test                                                        */
/* ------------------------------------------------------------------------- */

test("drop: destructor placement on every exit path", () => {
  /* A value dropped on the normal path (the block's `jump`), on the return path, and one that is
   * thrown rather than dropped. */
  const placed = insertDrops(fixture("normal_and_return"), OPTIONS);
  const fn = only(placed.module.functions[0]);

  /* entry ends in a conditional branch: the drop goes in front of it. */
  assert.deepEqual(lines(fn, "entry"), [
    "alloc %0 = new File",
    "call %1 = open(%0, %path) : bool",
    "drop %0",
    "branch %1 ? body : failed",
  ]);

  /* body ends in a jump: the normal path. */
  assert.deepEqual(lines(fn, "body"), [
    "alloc %2 = new Buffer",
    "call %3 = read(%2) : int",
    "drop %2",
    "jump done",
  ]);

  /* done ends in a return: the value the return carries is not dropped, the one the block owns is. */
  assert.deepEqual(lines(fn, "done"), ["alloc %4 = new Buffer", "drop %4", "return %3"]);

  /* failed throws the value it allocated: the throw transfers it, so it is not dropped. */
  assert.deepEqual(lines(fn, "failed"), ["alloc %5 = new Error", "throw %5"]);
  assert.equal(placed.dropsInserted, 3);

  /* A defer runs last-in-first-out, in front of the drops of the values it was declared over. */
  const deferred = insertDrops(fixture("defer_lifo"), OPTIONS);
  const served = only(deferred.module.functions[0]);
  assert.deepEqual(lines(served, "entry"), [
    "alloc %0 = new Socket",
    "call %1 = handle(%0, %req) : int",
    "call %_defer0 = log(%req)",
    "call %_defer1 = flush(%0)",
    "call %_defer2 = close(%0)",
    "drop %0",
    "return %1",
  ]);
  assert.equal(deferred.defersLowered, 3);
  assert.equal(deferred.deferredCallsInserted, 3);

  /* Nothing is inserted twice: a value the block dropped itself gets no second drop, and a second
   * run of the pass over its own output inserts nothing at all. */
  const released = insertDrops(fixture("already_dropped"), OPTIONS);
  assert.equal(released.dropsInserted, 0);
  assert.deepEqual(lines(only(released.module.functions[0]), "entry"), [
    "alloc %0 = new File",
    "call %1 = read(%0) : int",
    "drop %0",
    "return %1",
  ]);

  const again = insertDrops(placed.module, OPTIONS);
  assert.equal(again.dropsInserted, 0);
  assert.equal(again.defersLowered, 0);
  assert.equal(again.deferredCallsInserted, 0);
  assert.equal(again.trampolinesAdded, 0);
  assert.equal(printModule(again.module), printModule(placed.module));

  const againDeferred = insertDrops(deferred.module, OPTIONS);
  assert.equal(againDeferred.dropsInserted, 0);
  assert.equal(againDeferred.deferredCallsInserted, 0);
  assert.equal(printModule(againDeferred.module), printModule(deferred.module));
});

/* ------------------------------------------------------------------------- */
/* the exit paths one at a time                                               */
/* ------------------------------------------------------------------------- */

test("drop: a value is dropped in front of every terminator its block ends in", () => {
  /* jump */
  assert.deepEqual(
    entryLines(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      jump done
  done:
      return %p
}
`),
    ["alloc %0 = new File", "drop %0", "jump done"],
  );

  /* return, carrying a value that is not the owned one */
  assert.deepEqual(
    entryLines(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      return %p
}
`),
    ["alloc %0 = new File", "drop %0", "return %p"],
  );

  /* return of the owned value itself: ownership leaves with the return */
  assert.deepEqual(
    entryLines(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      return %0
}
`),
    ["alloc %0 = new File", "return %0"],
  );

  /* throw: the error value is transferred, the other owned value is dropped */
  assert.deepEqual(
    entryLines(`fn f(%e: int) -> int {
  entry:
      alloc %0 = new File
      alloc %1 = new Error
      throw %1
}
`),
    ["alloc %0 = new File", "alloc %1 = new Error", "drop %0", "throw %1"],
  );

  /* panic and handoff are exits too */
  assert.deepEqual(
    entryLines(`fn f(%m: int) -> int {
  entry:
      alloc %0 = new File
      panic %m
}
`),
    ["alloc %0 = new File", "drop %0", "panic %m"],
  );
  assert.deepEqual(
    entryLines(`fn f(%a: int, %b: int) -> int {
  entry:
      alloc %0 = new File
      handoff %a, %b
}
`),
    ["alloc %0 = new File", "drop %0", "handoff %a, %b"],
  );
});

test("drop: the drops of a block run in reverse creation order", () => {
  assert.deepEqual(
    entryLines(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      alloc %1 = new Buffer
      list_new %2 = list[int]()
      return %p
}
`),
    [
      "alloc %0 = new File",
      "alloc %1 = new Buffer",
      "list_new %2 = list[int]()",
      "drop %2",
      "drop %1",
      "drop %0",
      "return %p",
    ],
  );
});

test("drop: a move hands ownership to the destination and keeps its place", () => {
  const result = insertDrops(fixture("struct_drop"), OPTIONS);
  const fn = only(result.module.functions[0]);
  /* `Point` has no destructor, `File` does; the move carries the `File` to `%2`. */
  assert.deepEqual(lines(fn, "entry"), [
    "struct_new %0 = Point { x: %x }",
    "struct_new %1 = File { handle: %x }",
    "move %2 = %1",
    "call %3 = use(%2) : int",
    "drop %2",
    "return %3",
  ]);
  assert.equal(result.dropsInserted, 1);
});

test("drop: which instructions own a resource", () => {
  const resourceTypes = new Set(["File"]);
  const own = (text: string): string | null => ownedResourceType(parseInstr(text), resourceTypes);

  /* the allocation is the resource */
  assert.equal(own("alloc %0 = new File"), "File");
  assert.equal(own("alloc %0 = new Point"), "Point");
  assert.equal(own("stack_alloc %0 = File"), "File");
  assert.equal(own("list_new %0 = list[int]()"), "list_new");
  assert.equal(own("box %0 = %v"), "box");
  assert.equal(own("channel_new %0 = channel[int](%cap)"), "channel_new");

  /* a struct or an enum owns only when its type has a destructor */
  assert.equal(own("struct_new %0 = File { handle: %h }"), "File");
  assert.equal(own("struct_new %0 = Point { x: %a }"), null);
  assert.equal(own("enum_new %0 = File(%h)"), "File");
  assert.equal(own("enum_new %0 = Shape.Circle(%r)"), null);

  /* a copy or a closure owns only when the declared type is a resource type */
  assert.equal(own("copy %0 = %v : File"), "File");
  assert.equal(own("copy %0 = %v : int"), null);
  assert.equal(own("closure_new %0 = fn(%x) { %x } captures [%a] : File"), "File");
  assert.equal(own("closure_new %0 = fn(%x) { %x } captures [%a]"), null);

  /* nothing else owns */
  assert.equal(own("const %0 = 1 : int"), null);
  assert.equal(own("add %0 = %a + %b : int"), null);
  assert.equal(own("call %0 = %f(%a) : File"), null);
  assert.equal(own("drop %v"), null);

  /* the table is the two exported opcode lists */
  assert.deepEqual([...OWNING_OPCODES], [
    "alloc",
    "stack_alloc",
    "list_new",
    "map_new",
    "set_new",
    "box",
    "channel_new",
  ]);
  assert.deepEqual([...CONDITIONALLY_OWNING_OPCODES], ["struct_new", "enum_new", "closure_new", "copy"]);
});

/* ------------------------------------------------------------------------- */
/* defers                                                                     */
/* ------------------------------------------------------------------------- */

test("drop: a deferred call runs at every exit of its block, last declared first", () => {
  /* The normal exit of the block and the unwind edge of the protected region both run the defer. */
  const result = insertDrops(fixture("try_defer"), OPTIONS);
  const fn = only(result.module.functions[0]);
  assert.deepEqual(lines(fn, "entry"), [
    "alloc %0 = new File",
    "try_start handler.drop",
    "call %1 = read(%0) : int",
    "try_end",
    "call %_defer1 = close(%0)",
    "drop %0",
    "return %1",
  ]);
  assert.deepEqual(lines(fn, "handler.drop"), ["call %_defer0 = close(%0)", "drop %0", "jump handler"]);
  assert.equal(result.defersLowered, 1);
  assert.equal(result.deferredCallsInserted, 2);
  assert.equal(result.trampolinesAdded, 1);
});

test("drop: a defer_push is consumed, and the call keeps its callee and arguments", () => {
  const out = entryLines(`fn f(%a: int, %b: int) -> int {
  entry:
      defer_push cleanup()
      defer_push note.write(%a, %b)
      return %a
}
`);
  assert.deepEqual(out, [
    "call %_defer0 = note.write(%a, %b)",
    "call %_defer1 = cleanup()",
    "return %a",
  ]);
  /* the scheduling instruction is gone: leaving it would schedule the call a second time */
  assert.ok(out.every((line) => !line.startsWith("defer_push")));
});

test("drop: a defer in a block with no terminator still runs at the end of the block", () => {
  const result = insertDrops(
    parseModule(`fn f(%a: int) -> int {
  entry:
      defer_push cleanup(%a)
      const %0 = 1 : int
}
`),
    OPTIONS,
  );
  assert.deepEqual(lines(only(result.module.functions[0]), "entry"), [
    "const %0 = 1 : int",
    "call %_defer0 = cleanup(%a)",
  ]);
});

/* ------------------------------------------------------------------------- */
/* the unwind edge of a protected region                                      */
/* ------------------------------------------------------------------------- */

test("drop: a value owned at a try_start is dropped on the handler edge too", () => {
  const result = insertDrops(fixture("try_unwind"), OPTIONS);
  const fn = only(result.module.functions[0]);
  assert.deepEqual(lines(fn, "entry"), [
    "alloc %0 = new File",
    "try_start handler.drop",
    "call %1 = read(%0) : int",
    "try_end",
    "drop %0",
    "return %1",
  ]);
  /* the trampoline is appended to the function, drops in reverse order and jumps to the handler */
  assert.deepEqual(lines(fn, "handler.drop"), ["drop %0", "jump handler"]);
  assert.equal(fn.blocks[fn.blocks.length - 1]?.label, "handler.drop");
  assert.equal(result.trampolinesAdded, 1);
  assert.equal(result.dropsInserted, 2);
});

test("drop: a trampoline takes the first free label, and is not built for a phi handler", () => {
  /* `handler.drop` is taken already, so the trampoline is `handler.drop2`. */
  const taken = insertDrops(
    parseModule(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      try_start handler
      call %1 = read(%0) : int
      try_end
      jump handler.drop
  handler:
      return %1
  handler.drop:
      return %1
}
`),
    OPTIONS,
  );
  const fn = only(taken.module.functions[0]);
  assert.equal(fn.blocks.some((block) => block.label === "handler.drop2"), true);
  assert.deepEqual(lines(fn, "handler.drop2"), ["drop %0", "jump handler"]);
  assert.equal(taken.trampolinesAdded, 1);

  /* a handler that holds a phi keeps its predecessor list: no trampoline, the try_start is left
     alone and the value is still dropped on the block's own exit. */
  const withPhi = insertDrops(
    parseModule(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      try_start handler
      call %1 = read(%0) : int
      try_end
      jump handler
  handler:
      phi %2 = [entry: %1]
      return %2
}
`),
    OPTIONS,
  );
  const phied = only(withPhi.module.functions[0]);
  assert.equal(withPhi.trampolinesAdded, 0);
  assert.deepEqual(lines(phied, "entry"), [
    "alloc %0 = new File",
    "try_start handler",
    "call %1 = read(%0) : int",
    "try_end",
    "drop %0",
    "jump handler",
  ]);
  assert.equal(phied.blocks.length, 2);

  /* an unknown handler label is the verifier's finding, not a block for the pass to invent */
  const unknown = insertDrops(
    parseModule(`fn f(%p: int) -> int {
  entry:
      alloc %0 = new File
      try_start nowhere
      return %p
}
`),
    OPTIONS,
  );
  assert.equal(unknown.trampolinesAdded, 0);
  assert.equal(only(unknown.module.functions[0]).blocks.length, 1);
});

/* ------------------------------------------------------------------------- */
/* the two checks of the pass page                                            */
/* ------------------------------------------------------------------------- */

test("drop: a drop of a borrowed value is reported", () => {
  const result = insertDrops(fixture("borrowed_drop"), OPTIONS);
  assert.equal(result.diagnostics.length, 1);
  const [finding] = result.diagnostics;
  assert.ok(finding !== undefined);
  assert.equal(finding.code, "SIR-DROP-BORROWED");
  assert.equal(finding.title, DROP_DIAGNOSTIC_TITLES["SIR-DROP-BORROWED"]);
  assert.equal(finding.title, "drop on a borrowed value");
  assert.equal(finding.fn, "release");
  assert.equal(finding.block, "entry");
  assert.equal(finding.index, 0);
  assert.match(finding.cause, /borrows/);
  assert.ok(finding.fix.length > 0);
  /* the pass reports and leaves the instruction alone; no drop of the parameter is inserted */
  assert.equal(result.dropsInserted, 0);
  assert.deepEqual(lines(only(result.module.functions[0]), "entry"), ["drop %f", "return"]);
});

test("drop: a defer in a const context is reported", () => {
  const result = insertDrops(fixture("const_defer"), OPTIONS);
  assert.equal(result.diagnostics.length, 1);
  const [finding] = result.diagnostics;
  assert.ok(finding !== undefined);
  assert.equal(finding.code, "SIR-DROP-DEFER-CONST");
  assert.equal(finding.title, "defer in a const context");
  assert.equal(finding.fn, "const_value");
  assert.equal(finding.block, "entry");
  assert.equal(finding.index, 0);
  assert.match(finding.cause, /const context/);
  assert.ok(finding.fix.length > 0);

  /* the same module with no const function named reports nothing */
  const plain = insertDrops(fixture("const_defer"), DEFAULT_DROP_OPTIONS);
  assert.deepEqual(plain.diagnostics, []);

  /* the deferred call is still placed: the finding is the driver's to reject, not the pass's */
  assert.equal(plain.deferredCallsInserted, 1);
});

/* ------------------------------------------------------------------------- */
/* the report, purity and determinism                                         */
/* ------------------------------------------------------------------------- */

test("drop: the pass reports how many drops it inserted", () => {
  const expected: Record<string, { drops: number; defers: number; calls: number; trampolines: number }> = {
    already_dropped: { drops: 0, defers: 0, calls: 0, trampolines: 0 },
    borrowed_drop: { drops: 0, defers: 0, calls: 0, trampolines: 0 },
    const_defer: { drops: 0, defers: 1, calls: 1, trampolines: 0 },
    defer_lifo: { drops: 1, defers: 3, calls: 3, trampolines: 0 },
    normal_and_return: { drops: 3, defers: 0, calls: 0, trampolines: 0 },
    struct_drop: { drops: 1, defers: 0, calls: 0, trampolines: 0 },
    try_defer: { drops: 2, defers: 1, calls: 2, trampolines: 1 },
    try_unwind: { drops: 2, defers: 0, calls: 0, trampolines: 1 },
  };
  assert.deepEqual(fixtureNames(), Object.keys(expected).sort());

  let drops = 0;
  for (const name of fixtureNames()) {
    const result = insertDrops(fixture(name), OPTIONS);
    const want = expected[name];
    assert.ok(want !== undefined, `${name} has an expected report`);
    assert.equal(result.dropsInserted, want.drops, `${name}: drops`);
    assert.equal(result.defersLowered, want.defers, `${name}: defers lowered`);
    assert.equal(result.deferredCallsInserted, want.calls, `${name}: deferred calls`);
    assert.equal(result.trampolinesAdded, want.trampolines, `${name}: trampolines`);
    /* the per-function reports add up to the module totals */
    assert.equal(result.functions.length, result.module.functions.length);
    assert.equal(
      result.functions.reduce((sum, report) => sum + report.dropsInserted, 0),
      result.dropsInserted,
      `${name}: the per-function drops sum to the module total`,
    );
    drops += want.drops;
  }
  assert.equal(drops, 9);
});

test("drop: the same input gives the same output and the input is never touched", () => {
  for (const name of fixtureNames()) {
    const first = fixture(name);
    const text = printModule(first);
    const a = insertDrops(first, OPTIONS);
    const b = insertDrops(fixture(name), OPTIONS);
    assert.equal(printModule(a.module), printModule(b.module), `${name}: two runs agree`);
    assert.deepEqual(a.functions, b.functions, `${name}: the reports agree`);
    assert.deepEqual(a.diagnostics, b.diagnostics, `${name}: the findings agree`);
    assert.equal(printModule(first), text, `${name}: the input module is unchanged`);
    assert.equal(a.dropsInserted, b.dropsInserted, `${name}: the counts agree`);
  }
});

test("drop: the rewritten module is still a valid SIR module", () => {
  for (const name of fixtureNames()) {
    const source = fixture(name);
    assert.deepEqual(
      verifyModule(source).map((d) => d.code),
      [],
      `${name}: the fixture is a valid module before the pass`,
    );
    const result = insertDrops(source, OPTIONS);
    assert.deepEqual(
      verifyModule(result.module).map((d) => `${d.code} ${d.block} ${d.cause}`),
      [],
      `${name}: the rewritten module verifies`,
    );
    /* and so does the output of a second run */
    assert.deepEqual(
      verifyModule(insertDrops(result.module, OPTIONS).module).map((d) => d.code),
      [],
      `${name}: the second run verifies`,
    );
  }
});

test("drop: insertDropsInFunction rewrites one function and reports on it", () => {
  const source = fixture("normal_and_return");
  const fn = only(source.functions[0]);
  const result = insertDropsInFunction(fn, OPTIONS);
  assert.equal(result.report.fn, "read_all");
  assert.equal(result.report.dropsInserted, 3);
  assert.deepEqual(result.report.diagnostics, []);
  assert.equal(printModule({ functions: [result.function] }), printModule(insertDrops(source, OPTIONS).module));
  /* the input function is unchanged */
  assert.equal(fn.blocks[0]?.instructions.length, 3);
});

test("drop: an anonymous fragment is handled like a named function", () => {
  const result = insertDrops(
    parseModule(`entry:
    alloc %0 = new File
    return %0
`),
    OPTIONS,
  );
  const fn = only(result.module.functions[0]);
  assert.equal(fn.name, null);
  assert.deepEqual(lines(fn, "entry"), ["alloc %0 = new File", "return %0"]);
  assert.deepEqual(result.functions[0]?.diagnostics, []);
});

/* ------------------------------------------------------------------------- */
/* the snapshot of every fixture                                              */
/* ------------------------------------------------------------------------- */

test("drop: every fixture matches its golden", () => {
  for (const name of fixtureNames()) {
    const result = insertDrops(fixture(name), OPTIONS);
    const snapshot = checkSnapshot(printModule(result.module), { dir: FIXTURES, name, update: false });
    assert.equal(snapshot.status, "match", snapshotMessage(snapshot));
  }
});
