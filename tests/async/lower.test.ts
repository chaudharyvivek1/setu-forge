import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  assign,
  awaitExpr,
  binary,
  block,
  call,
  ident,
  letStmt,
  lit,
  returnStmt,
  type AirBlock,
  type AirFunction,
  type AirStmt,
  countAwaits,
  containsAwait,
} from "../../src/async/ir.js";
import {
  AWAIT_NON_FUTURE,
  AWAIT_NON_MOVABLE,
  AWAIT_OUTSIDE_ASYNC,
  DUPLICATE_LOCAL,
  UNKNOWN_LOCAL,
  lowerAsyncFunction,
  lowerAsyncFunctions,
  stateCount,
} from "../../src/async/lower.js";
import {
  frameLayout,
  initialFrame,
  labelIndex,
  MachineError,
  run,
  step,
  type StateMachine,
} from "../../src/async/machine.js";
import { printMachine, printOp } from "../../src/async/text.js";

/** The compiled test runs from dist/tests/async, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "async");

/** The text of one fixture under tests/fixtures/async, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The AIR function a fixture file holds. The fixtures are written in the AIR's own shape. */
function loadFunction(name: string): AirFunction {
  return JSON.parse(readFixture(name)) as AirFunction;
}

/** Freeze a value and everything inside it, so any mutation throws under ESM strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Lower a function that must be accepted, and return its machine. */
function lowerOrThrow(fn: AirFunction): StateMachine {
  const result = lowerAsyncFunction(fn);
  assert.deepEqual(result.diagnostics, [], "the function lowers without a diagnostic");
  const machine = result.machine;
  assert.notEqual(machine, null, "an accepted function has a machine");
  if (machine === null) throw new Error("unreachable: diagnostics were empty");
  return machine;
}

/** A function wrapper for the hand-written cases below. */
function fn(
  name: string,
  params: readonly string[],
  body: readonly AirStmt[],
  options: { readonly async?: boolean; readonly returnType?: string | null } = {},
): AirFunction {
  return {
    name,
    async: options.async ?? true,
    params: params.map((p) => ({ name: p, type: null })),
    returnType: options.returnType ?? null,
    body: block(...body),
  };
}

/** The pc of the await instruction with the given id. */
function awaitPc(machine: StateMachine, awaitId: number): number {
  const instr = machine.instructions.find((i) => i.op.op === "await" && i.op.awaitId === awaitId);
  assert.notEqual(instr, undefined, `the machine has an await instruction with id ${awaitId}`);
  return instr?.index ?? -1;
}

/* -------------------------------------------------------------------------- */
/* The acceptance test of WP-070.                                             */
/* -------------------------------------------------------------------------- */

test("async: lowering to state machines", () => {
  /* 1. A function with no await is one state. */
  const plain = lowerOrThrow(loadFunction("no-await.json"));
  assert.equal(plain.awaitCount, 0);
  assert.equal(stateCount(plain), 1);
  assert.equal(plain.states.length, 1);
  assert.equal(plain.states[0]?.id, 0);
  assert.equal(plain.states[0]?.kind, "entry");
  assert.equal(plain.states[0]?.entry, 0);
  assert.equal(plain.states[0]?.resumedFrom, null);
  assert.equal(plain.discriminant, "state");
  assert.equal(run(plain, [21], () => null), 42, "the one-state machine still computes the function");

  /* 2. A function with one await has a state before and a state after. */
  const one = lowerOrThrow(loadFunction("one-await.json"));
  assert.equal(one.awaitCount, 1);
  assert.equal(one.states.length, 2);
  const before = one.states[0];
  const after = one.states[1];
  assert.equal(before?.id, 0);
  assert.equal(before?.kind, "entry");
  assert.equal(before?.entry, 0);
  assert.equal(after?.id, 1);
  assert.equal(after?.kind, "resume");
  assert.equal(after?.resumedFrom, 0);
  assert.equal(after?.resumedInto, "data");
  assert.equal(after?.entry, awaitPc(one, 0) + 1, "the second state starts just after the await");

  /* 3. The state machine carries the live locals across the await. */
  assert.deepEqual(before?.liveLocals, ["url"], "state 0 needs the parameter it reads");
  assert.deepEqual(after?.liveLocals, ["base", "data"], "state 1 needs what the await leaves live");
  assert.equal(
    (after?.liveLocals ?? []).includes("url"),
    false,
    "a local that is dead after the await is not carried",
  );
  assert.deepEqual(
    frameLayout(one, 1).map((local) => local.name),
    ["base", "data"],
    "the frame struct of state 1 holds exactly the live locals",
  );
  assert.deepEqual(
    frameLayout(one, 0).map((local) => local.name),
    ["url"],
    "the frame struct of state 0 holds the parameter",
  );

  /* 4. step(state, input) suspends with a pending marker carrying those locals. */
  const first = step(one, initialFrame(one, ["https://setu.dev"]), null);
  assert.equal(first.kind, "pending");
  if (first.kind !== "pending") return;
  assert.equal(first.awaitId, 0);
  assert.equal(first.callee, "fetch");
  assert.deepEqual(first.args, ["https://setu.dev"]);
  assert.equal(first.frame.state, 1, "the pending frame names the state to resume");
  assert.deepEqual(Object.keys(first.frame.locals).sort(), ["base", "data"]);
  assert.equal(first.frame.locals["base"], 2);

  /* 5. Feeding the awaited value back resumes the machine and returns the value. */
  const done = step(one, first.frame, 40);
  assert.deepEqual(done, { kind: "done", value: 42 });
  assert.equal(run(one, ["https://setu.dev"], () => 40), 42);
  assert.equal(run(one, ["https://setu.dev"], () => -2), 0);
});

/* -------------------------------------------------------------------------- */
/* The shape of the machine.                                                   */
/* -------------------------------------------------------------------------- */

test("async: the frame struct, the state enum and the code agree", () => {
  const machine = lowerOrThrow(loadFunction("loop-await.json"));

  /* Every local has a distinct slot, in registration order, parameters first. */
  for (let i = 0; i < machine.locals.length; i += 1) {
    assert.equal(machine.locals[i]?.slot, i);
  }
  assert.equal(machine.locals[0]?.name, "text");
  assert.equal(machine.locals[0]?.param, true);
  assert.equal(machine.locals[1]?.param, false);

  /* State ids are 0..n, and state k+1 starts right after the await that resumes into it. */
  assert.deepEqual(
    machine.states.map((s) => s.id),
    [0, 1],
  );
  assert.equal(machine.states[1]?.entry, awaitPc(machine, 0) + 1);

  /* Every jump and branch names a label the machine defines, and the pc is in range. */
  const labels = labelIndex(machine);
  for (const instr of machine.instructions) {
    if (instr.op.op === "jump") assert.ok(labels.has(instr.op.target), `label ${instr.op.target}`);
    if (instr.op.op === "branch") {
      assert.ok(labels.has(instr.op.then), `label ${instr.op.then}`);
      assert.ok(labels.has(instr.op.otherwise), `label ${instr.op.otherwise}`);
    }
  }
  for (const label of machine.labels) {
    assert.ok(label.pc >= 0 && label.pc < machine.instructions.length, `label ${label.label} in range`);
  }

  /* The code ends with a return on every path the loop can leave by. */
  assert.equal(machine.instructions[machine.instructions.length - 1]?.op.op, "return");

  /* The live locals of the resume state are the ones the loop still needs. */
  assert.deepEqual(machine.states[1]?.liveLocals, ["chunk", "i", "text", "total"]);
});

test("async: an await inside a loop is one await and one resume state", () => {
  const machine = lowerOrThrow(loadFunction("loop-await.json"));
  assert.equal(machine.awaitCount, 1);
  assert.equal(machine.states.length, 2);

  /* The loop suspends at the same state pair on every turn, and the total accumulates. */
  const pendingStates: number[] = [];
  const value = run(machine, ["abcd"], (callee, args) => {
    if (callee !== "fetchAt") throw new Error(`unexpected callee ${String(callee)}`);
    return (Number(args[1]) + 1) * 10;
  });
  assert.equal(value, 100, "10 + 20 + 30 + 40");

  /* Zero turns: the condition is false at once and no await happens. */
  assert.equal(run(machine, [""], () => 1), 0);

  /* A step from the entry state suspends once, and the pending frame is state 1 again. */
  const outcome = step(machine, initialFrame(machine, ["xy"]), null);
  assert.equal(outcome.kind, "pending");
  if (outcome.kind === "pending") {
    pendingStates.push(outcome.frame.state);
    assert.equal(outcome.frame.state, 1);
    assert.deepEqual(outcome.frame.locals["total"], 0);
    assert.deepEqual(outcome.frame.locals["i"], 0);
    assert.equal(outcome.frame.locals["chunk"], null);
  }
  assert.deepEqual(pendingStates, [1]);
});

test("async: await on a future held in a local", () => {
  const machine = lowerOrThrow(
    fn("awaitLocal", ["future"], [
      letStmt("value", awaitExpr(ident("future"))),
      returnStmt(ident("value")),
    ]),
  );
  const instr = machine.instructions.find((i) => i.op.op === "await");
  assert.equal(instr?.op.op, "await");
  if (instr?.op.op === "await") {
    assert.equal(instr.op.callee, null, "no callee: the future is a value, not a call");
    assert.equal(instr.op.future, "future");
    assert.deepEqual(instr.op.args, []);
  }
  const outcome = step(machine, initialFrame(machine, ["a-future"]), null);
  assert.equal(outcome.kind, "pending");
  if (outcome.kind !== "pending") return;
  assert.equal(outcome.future, "a-future");
  assert.equal(outcome.callee, null);
  assert.equal(run(machine, ["a-future"], (_callee, _args, future) => `${String(future)}!`), "a-future!");
});

test("async: an await in each arm of an if gives one state per arm", () => {
  const machine = lowerOrThrow(
    fn("choose", ["flag", "a", "b"], [
      letStmt("out", null),
      {
        kind: "if",
        condition: ident("flag"),
        then: block(letStmt("x", awaitExpr(call("left", ident("a")))), assign("out", ident("x"))),
        otherwise: block(letStmt("y", awaitExpr(call("right", ident("b")))), assign("out", ident("y"))),
      },
      returnStmt(ident("out")),
    ]),
  );
  assert.equal(machine.awaitCount, 2);
  assert.equal(machine.states.length, 3);
  assert.deepEqual(
    machine.states.map((s) => s.resumedFrom),
    [null, 0, 1],
  );
  assert.deepEqual(
    machine.states.map((s) => s.resumedInto),
    [null, "x", "y"],
  );

  const seen: string[] = [];
  const resolve = (callee: string | null): string => {
    seen.push(String(callee));
    return callee === "left" ? "L" : "R";
  };
  assert.equal(run(machine, [true, "a", "b"], resolve), "L");
  assert.deepEqual(seen, ["left"]);
  seen.length = 0;
  assert.equal(run(machine, [false, "a", "b"], resolve), "R");
  assert.deepEqual(seen, ["right"]);
});

test("async: an await in the arguments of another await is two suspension points", () => {
  const machine = lowerOrThrow(
    fn("nested", ["n"], [
      letStmt("result", awaitExpr(call("outer", awaitExpr(call("inner", ident("n")))))),
      returnStmt(ident("result")),
    ]),
  );
  assert.equal(machine.awaitCount, 2);
  assert.equal(machine.states.length, 3);

  /* The inner await resumes into the state that evaluates the outer call's arguments. */
  const first = step(machine, initialFrame(machine, [1]), null);
  assert.equal(first.kind, "pending");
  if (first.kind !== "pending") return;
  assert.equal(first.callee, "inner");
  assert.deepEqual(first.args, [1]);
  assert.equal(first.frame.state, 1);

  const second = step(machine, first.frame, 5);
  assert.equal(second.kind, "pending");
  if (second.kind !== "pending") return;
  assert.equal(second.callee, "outer");
  assert.deepEqual(second.args, [5], "the inner value is carried into the outer call");
  assert.equal(second.frame.state, 2);

  assert.deepEqual(step(machine, second.frame, 7), { kind: "done", value: 7 });
  assert.equal(
    run(machine, [1], (callee) => (callee === "inner" ? 5 : 7)),
    7,
  );
});

test("async: a return before the await still lowers to one resume state", () => {
  const machine = lowerOrThrow(
    fn("early", ["n"], [
      {
        kind: "if",
        condition: binary("==", ident("n"), lit(0)),
        then: block(returnStmt(lit(0))),
        otherwise: null,
      },
      letStmt("value", awaitExpr(call("fetch", ident("n")))),
      returnStmt(binary("+", ident("value"), lit(1))),
    ]),
  );
  assert.equal(machine.states.length, 2);
  assert.equal(run(machine, [0], () => 99), 0, "the early return never awaits");
  assert.equal(run(machine, [4], () => 99), 100);
});

/* -------------------------------------------------------------------------- */
/* Determinism and purity.                                                     */
/* -------------------------------------------------------------------------- */

test("async: the pass is a pure function of its input", () => {
  const frozen = deepFreeze(loadFunction("loop-await.json"));
  const before = JSON.stringify(frozen);

  const first = lowerAsyncFunction(frozen);
  const second = lowerAsyncFunction(frozen);

  assert.deepEqual(first, second, "the same input gives the same machine");
  assert.equal(JSON.stringify(frozen), before, "the input is not mutated");
  assert.equal(first.machine?.name, "fetchTotal");
  if (first.machine !== null) {
    assert.equal(printMachine(first.machine), printMachine(second.machine as StateMachine));
  }

  /* Lowering a list is the same as lowering each function, in order. */
  const list = lowerAsyncFunctions([frozen, frozen]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], first);
  assert.deepEqual(list[1], first);
});

test("async: lowering twice is byte-identical for every fixture", () => {
  for (const name of ["no-await.json", "one-await.json", "loop-await.json"]) {
    const fnValue = loadFunction(name);
    const a = lowerOrThrow(fnValue);
    const b = lowerOrThrow(fnValue);
    assert.equal(printMachine(a), printMachine(b), name);
  }
});

/* -------------------------------------------------------------------------- */
/* The checks and failures.                                                    */
/* -------------------------------------------------------------------------- */

test("async: await outside an async function is E2016", () => {
  const result = lowerAsyncFunction(
    fn(
      "notAsync",
      ["n"],
      [letStmt("v", awaitExpr(call("fetch", ident("n")))), returnStmt(ident("v"))],
      { async: false },
    ),
  );
  assert.equal(result.machine, null, "a rejected function has no machine");
  assert.deepEqual(result.diagnostics, [AWAIT_OUTSIDE_ASYNC]);
  assert.equal(result.diagnostics[0]?.code, "E2016");
  assert.equal(result.diagnostics[0]?.severity, "error");
  assert.equal(result.diagnostics[0]?.title, "await outside an async context");
  assert.equal(result.diagnostics[0]?.cause, "await appears in a function that is not async.");
  assert.equal(result.diagnostics[0]?.fix, "Mark the function async, or remove the await.");

  /* Two awaits outside async still report the one code, once. */
  const twice = lowerAsyncFunction(
    fn(
      "notAsyncTwice",
      [],
      [
        letStmt("a", awaitExpr(call("f"))),
        letStmt("b", awaitExpr(call("g"))),
        returnStmt(ident("b")),
      ],
      { async: false },
    ),
  );
  assert.equal(twice.diagnostics.length, 1);

  /* The same function with async: true is accepted. */
  const accepted = lowerAsyncFunction(
    fn("isAsync", ["n"], [letStmt("v", awaitExpr(call("fetch", ident("n")))), returnStmt(ident("v"))]),
  );
  assert.deepEqual(accepted.diagnostics, []);
  assert.notEqual(accepted.machine, null);
});

test("async: await inside a non-movable state is rejected", () => {
  const inIfCondition = lowerAsyncFunction(
    fn("inIf", [], [
      {
        kind: "if",
        condition: awaitExpr(call("ready")),
        then: block(returnStmt(lit(1))),
        otherwise: block(returnStmt(lit(0))),
      },
    ]),
  );
  assert.equal(inIfCondition.machine, null);
  assert.deepEqual(inIfCondition.diagnostics, [AWAIT_NON_MOVABLE]);
  assert.equal(inIfCondition.diagnostics[0]?.code, "PASS-022/non-movable-await");

  const inWhileCondition = lowerAsyncFunction(
    fn("inWhile", [], [
      {
        kind: "while",
        condition: awaitExpr(call("more")),
        body: block({ kind: "exprStmt", expression: call("step") }),
      },
      returnStmt(null),
    ]),
  );
  assert.equal(inWhileCondition.machine, null);
  assert.deepEqual(inWhileCondition.diagnostics, [AWAIT_NON_MOVABLE]);

  /* A condition without an await, and an await in the body, are both fine. */
  const ok = lowerAsyncFunction(
    fn("bodyOnly", ["n"], [
      {
        kind: "while",
        condition: binary("<", ident("n"), lit(3)),
        body: block(letStmt("v", awaitExpr(call("fetch", ident("n"))))),
      },
      returnStmt(ident("n")),
    ]),
  );
  assert.deepEqual(ok.diagnostics, []);
  assert.notEqual(ok.machine, null);
});

test("async: await on an operand that is not a future is E5012", () => {
  const result = lowerAsyncFunction(fn("bad", [], [letStmt("v", awaitExpr(lit(1))), returnStmt(ident("v"))]));
  assert.equal(result.machine, null);
  assert.deepEqual(result.diagnostics, [AWAIT_NON_FUTURE]);
  assert.equal(result.diagnostics[0]?.code, "E5012");
});

test("async: an undeclared or duplicated local is rejected", () => {
  const unknown = lowerAsyncFunction(fn("unknown", [], [returnStmt(ident("nope"))]));
  assert.equal(unknown.machine, null);
  assert.deepEqual(unknown.diagnostics, [UNKNOWN_LOCAL]);

  const duplicate = lowerAsyncFunction(
    fn("duplicate", ["n"], [letStmt("n", lit(1)), returnStmt(ident("n"))]),
  );
  assert.equal(duplicate.machine, null);
  assert.deepEqual(duplicate.diagnostics, [DUPLICATE_LOCAL]);

  /* A local read before its `let` is the same rejection as an undeclared one. */
  const readEarly = lowerAsyncFunction(
    fn("readEarly", [], [
      { kind: "exprStmt", expression: call("log", ident("later")) },
      letStmt("later", lit(1)),
      returnStmt(ident("later")),
    ]),
  );
  assert.equal(readEarly.machine, null);
  assert.deepEqual(readEarly.diagnostics, [UNKNOWN_LOCAL]);
});

/* -------------------------------------------------------------------------- */
/* The step function and the executor.                                         */
/* -------------------------------------------------------------------------- */

test("async: step ignores its input in the entry state and binds it on resume", () => {
  const machine = lowerOrThrow(
    fn("identity", ["n"], [letStmt("v", awaitExpr(call("fetch", ident("n")))), returnStmt(ident("v"))]),
  );
  /* The entry state reads the frame, not the input. */
  const first = step(machine, initialFrame(machine, [3]), 999);
  assert.equal(first.kind, "pending");
  if (first.kind !== "pending") return;
  assert.deepEqual(first.args, [3]);
  /* The resume state binds the input into the await's destination local. */
  assert.equal(first.frame.state, 1);
  assert.deepEqual(first.frame.locals, { v: null });
  assert.deepEqual(step(machine, first.frame, "awaited"), { kind: "done", value: "awaited" });
});

test("async: the executor refuses a malformed machine instead of guessing", () => {
  const machine = lowerOrThrow(loadFunction("one-await.json"));
  assert.throws(() => initialFrame(machine, []), RangeError, "wrong argument count");
  assert.throws(() => step(machine, { state: 7, locals: {} }, null), MachineError, "no such state");
  assert.throws(
    () => step({ ...machine, instructions: [], states: machine.states }, initialFrame(machine, ["u"]), null),
    MachineError,
    "a pc that leaves the code",
  );
  const looping = lowerOrThrow(loadFunction("loop-await.json"));
  assert.throws(
    () => run({ ...looping, labels: [] }, ["ab"], () => 1),
    MachineError,
    "an undefined label is not resolved to anything",
  );
});

test("async: a machine that never finishes is an error, not a hang", () => {
  /* A machine whose resume state jumps back to itself forever. */
  const loop: StateMachine = {
    name: "spin",
    discriminant: "state",
    locals: [{ name: "n", slot: 0, type: null, param: true }],
    instructions: [
      { index: 0, op: { op: "await", dst: "n", awaitId: 0, callee: "f", args: [], future: null } },
      { index: 1, op: { op: "jump", target: "L0" } },
      { index: 2, op: { op: "return", value: null } },
    ],
    labels: [{ label: "L0", pc: 1 }],
    states: [
      { id: 0, entry: 0, liveLocals: ["n"], kind: "entry", resumedFrom: null, resumedInto: null },
      { id: 1, entry: 1, liveLocals: ["n"], kind: "resume", resumedFrom: 0, resumedInto: "n" },
    ],
    awaitCount: 1,
    returnType: null,
  };
  assert.throws(() => run(loop, [0], () => 0), MachineError);
});

/* -------------------------------------------------------------------------- */
/* The rendered form and the fixtures.                                         */
/* -------------------------------------------------------------------------- */

test("async: the machine renders to the text the fixtures hold", () => {
  for (const name of ["no-await", "one-await", "loop-await"]) {
    const machine = lowerOrThrow(loadFunction(`${name}.json`));
    assert.equal(printMachine(machine), readFixture(`${name}.machine.txt`), name);
  }
});

test("async: one instruction renders on one line", () => {
  const machine = lowerOrThrow(loadFunction("one-await.json"));
  const lines = machine.instructions.map((instr) => printOp(instr.op));
  assert.ok(lines.includes('base = const 2'));
  assert.ok(lines.includes("data = await#0 fetch(%t0)"));
  assert.ok(lines.every((line) => !line.includes("\n")), "every instruction is one line");
});

/* -------------------------------------------------------------------------- */
/* The AIR helpers the pass is built on.                                       */
/* -------------------------------------------------------------------------- */

test("async: the AIR helpers walk a body in source order", () => {
  const body: AirBlock = {
    statements: [
      letStmt("a", awaitExpr(call("f", lit(1), ident("x")))),
      {
        kind: "if",
        condition: ident("a"),
        then: block(returnStmt(awaitExpr(call("g")))),
        otherwise: block(returnStmt(lit(0))),
      },
      returnStmt(null),
    ],
  };
  assert.equal(countAwaits(body), 2);
  assert.equal(containsAwait(ident("x")), false);
  assert.equal(containsAwait(awaitExpr(call("f"))), true);
  assert.equal(containsAwait(call("f", awaitExpr(call("g")))), true, "an await nested in an argument counts");
  assert.equal(countAwaits(block()), 0);
});
