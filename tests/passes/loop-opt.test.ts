import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loopOptFunction, loopOptModule } from "../../src/passes/loop-opt.js";
import { parseModule, printModule, type SirBlock, type SirFunction, type SirInstr, type SirModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "loop-opt");
const SIR_FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir");

/** The text of one fixture under tests/fixtures/loop-opt, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse one fixture of tests/fixtures/loop-opt. */
function parseFixture(name: string): SirModule {
  return parseModule(readFixture(name));
}

/** The verifier codes of a module, in the order the verifier returns them. */
function codesOf(module: SirModule): string[] {
  return verifyModule(module).map((d) => d.code);
}

/** The first function of a module, which every fixture in this folder has exactly one of. */
function firstFunction(module: SirModule): SirFunction {
  const fn = module.functions[0];
  assert.ok(fn !== undefined, "the fixture carries a function");
  return fn;
}

/** One block of a function by label. */
function blockOf(fn: SirFunction, label: string): SirBlock {
  const block = fn.blocks.find((b) => b.label === label);
  assert.ok(block !== undefined, `the function has a block \`${label}\``);
  return block;
}

/** The block labels of the first function of a module. */
function labelsOf(module: SirModule): string[] {
  return firstFunction(module).blocks.map((block) => block.label);
}

/** Every instruction of a module, function by function, block by block. */
function instructionsOf(module: SirModule): SirInstr[] {
  const out: SirInstr[] = [];
  for (const fn of module.functions) {
    for (const block of fn.blocks) out.push(...block.instructions);
  }
  return out;
}

/** The instruction lines of a block, printed as the textual form writes them. */
function linesOf(block: SirBlock): string[] {
  return block.instructions.map((instr) => {
    const head = instr.result === null ? instr.opcode : `${instr.opcode} ${instr.result} =`;
    const operands = instr.operands.length === 0 ? "" : ` ${instr.operands.join(" ")}`;
    const type = instr.type === null ? "" : ` : ${instr.type}`;
    return `${head}${operands}${type}`;
  });
}

/** Freeze a module and everything inside it, so a pass that mutates it throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** The well-formed fixtures of the SIR corpus: the modules the pass may be run over. */
const SIR_CORPUS: readonly string[] = [
  "arith.sir",
  "control.sir",
  "effects.sir",
  "example_add.sir",
  "example_catch.sir",
  "example_switch.sir",
  "verified.sir",
];

/* ------------------------------------------------------------------ the acceptance test */

test("loop opt: invariant hoisting and tail call conversion", () => {
  /* ---- hoisting: a loop-invariant `const` and the pure `mul` that reads it leave the loop ---- */
  const hoistInput = parseFixture("hoist.sir");
  const hoist = loopOptModule(hoistInput);
  const hoistOut = hoist.module;

  assert.deepEqual(labelsOf(hoistOut), ["entry", "loop.preheader", "loop", "body", "done"]);
  assert.deepEqual(
    linesOf(blockOf(firstFunction(hoistOut), "loop.preheader")),
    ["const %7 = 2 : int", "mul %8 = %7 * %n", "jump loop"],
    "the preheader holds the invariant const, the mul that reads it, and the jump into the loop",
  );

  /* The hoisted pair is gone from the loop body; the instructions that depend on the loop's own
   * values (%2 and %3 are the loop's phis) stay where they were. */
  const body = linesOf(blockOf(firstFunction(hoistOut), "body"));
  assert.deepEqual(body, [
    "add %9 = %8 + %2",
    "add %5 = %3 + %9",
    "add %6 = %2 + %1",
    "jump loop",
  ]);
  assert.ok(
    !body.some((line) => line.startsWith("const %7") || line.startsWith("mul %8")),
    "the invariant const and mul have left the loop body",
  );

  /* The block that used to jump into the loop now enters it through the preheader, and the phis
   * in the header name the preheader as their predecessor. */
  assert.deepEqual(linesOf(blockOf(firstFunction(hoistOut), "entry")), [
    "const %0 = 0 : int",
    "const %1 = 1 : int",
    "jump loop.preheader",
  ]);
  const loopBlock = blockOf(firstFunction(hoistOut), "loop");
  const phis = loopBlock.instructions.filter((instr) => instr.opcode === "phi");
  assert.equal(phis.length, 2);
  for (const phi of phis) {
    assert.ok(
      phi.operands.join(" ").includes("loop.preheader:"),
      "a phi in the header names the preheader, not the block that used to fall into the header",
    );
  }

  /* The report says what was hoisted, and the result is the recorded golden text. */
  assert.deepEqual(
    hoist.hoisted.map((h) => [h.header, h.preheader, h.instruction.opcode, h.instruction.result]),
    [
      ["loop", "loop.preheader", "const", "%7"],
      ["loop", "loop.preheader", "mul", "%8"],
    ],
  );
  assert.equal(hoist.tailCalls.length, 0);
  assert.equal(hoist.refusals.length, 0);
  assert.equal(printModule(hoistOut), readFixture("hoist.expected.sir"));
  assert.deepEqual(codesOf(hoistOut), []);

  /* ---- tail calls: a self-call in tail position becomes parameter assignments and a back jump -- */
  const tailInput = parseFixture("tailcall.sir");
  const tail = loopOptModule(tailInput);
  const tailOut = tail.module;

  assert.deepEqual(
    instructionsOf(tailOut).filter((instr) => instr.opcode === "call"),
    [],
    "no `call` is left: the self-tail-call became a jump",
  );
  assert.deepEqual(linesOf(blockOf(firstFunction(tailOut), "step")), [
    "mul %2 = %acc * %n",
    "sub %3 = %n - %0",
    "copy %n = %3",
    "copy %acc = %2",
    "jump entry",
  ]);
  assert.deepEqual(tail.tailCalls, [
    { fn: "countdown", block: "step", callee: "%countdown", copies: 2 },
  ]);
  /* The loop the tail call became is optimised in the same pass: its one invariant is hoisted. */
  assert.deepEqual(
    tail.hoisted.map((h) => [h.header, h.preheader, h.instruction.opcode, h.instruction.result]),
    [["entry", "entry.preheader", "const", "%0"]],
  );
  assert.deepEqual(labelsOf(tailOut), ["entry.preheader", "entry", "step", "done"]);
  assert.equal(printModule(tailOut), readFixture("tailcall.expected.sir"));
  assert.deepEqual(codesOf(tailOut), []);

  /* ---- a non-invariant instruction stays: nothing else in the loop moved ---- */
  const kept = instructionsOf(tailOut).filter((instr) => instr.result === "%2" || instr.result === "%3");
  assert.deepEqual(kept.map((instr) => instr.opcode), ["mul", "sub"]);
  assert.ok(
    blockOf(firstFunction(tailOut), "step").instructions.some((instr) => instr.result === "%2"),
    "`mul %2 = %acc * %n` reads a register the loop assigns, so it stays in the loop",
  );
});

/* ------------------------------------------------------------------ the other cases */

test("loop opt: a copy cycle is broken with a fresh register", () => {
  const input = parseFixture("tailcall-swap.sir");
  const result = loopOptModule(input);
  const step = linesOf(blockOf(firstFunction(result.module), "step"));

  /* `%spin(%b, %a)` swaps the two parameters: the old %a has to be saved before %a is written. */
  assert.deepEqual(step, ["copy %tc0 = %a", "copy %a = %b", "copy %b = %tc0", "jump entry"]);
  assert.deepEqual(result.tailCalls, [{ fn: "spin", block: "step", callee: "%spin", copies: 3 }]);
  assert.equal(printModule(result.module), readFixture("tailcall-swap.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("loop opt: a loop with more than one entry is refused and reported", () => {
  const input = parseFixture("multi-entry.sir");
  const text = readFixture("multi-entry.sir");
  const result = loopOptModule(input);

  assert.equal(result.hoisted.length, 0, "nothing is hoisted out of a loop with more than one entry");
  assert.equal(result.tailCalls.length, 0);
  assert.equal(result.refusals.length, 1);
  const refusal = result.refusals[0];
  assert.ok(refusal !== undefined);
  assert.equal(refusal.code, "LOOP-OPT-MULTI-ENTRY");
  assert.equal(refusal.title, "loop has more than one entry");
  assert.equal(refusal.fn, "multi_entry");
  assert.equal(refusal.header, "loop");
  assert.equal(refusal.latch, "body");
  assert.deepEqual(refusal.entries, ["entry"]);
  assert.match(refusal.cause, /does not dominate the latch/);
  assert.match(refusal.fix, /^Rewrite the loop/);

  /* A refusal rewrites nothing: the module comes back exactly as it went in, and still verifies. */
  assert.equal(printModule(result.module), text);
  assert.deepEqual(codesOf(result.module), []);
});

test("loop opt: a header with two outside predecessors is refused, not given a preheader", () => {
  const input = parseFixture("two-preds.sir");
  const result = loopOptModule(input);

  assert.equal(result.hoisted.length, 0, "`mul %3 = %2 * %n` is invariant but the loop has no single entry edge");
  assert.equal(result.refusals.length, 1);
  const refusal = result.refusals[0];
  assert.ok(refusal !== undefined);
  assert.equal(refusal.code, "LOOP-OPT-NO-PREHEADER");
  assert.equal(refusal.title, "loop has no single preheader edge");
  assert.equal(refusal.header, "loop");
  assert.deepEqual(refusal.entries, ["loop"]);
  assert.match(refusal.cause, /2 edges into its header/);
  assert.equal(printModule(result.module), readFixture("two-preds.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("loop opt: only a pure instruction is hoisted", () => {
  /* `add %5 = %0 + %1` has loop-invariant operands, but `add` may trap, so the table in
   * src/sir/instructions.ts gives it an effect and the pass leaves it in the loop. */
  const input = parseFixture("effects.sir");
  const result = loopOptModule(input);

  assert.equal(result.hoisted.length, 0);
  assert.equal(result.refusals.length, 0);
  assert.equal(printModule(result.module), readFixture("effects.sir"));
  const body = linesOf(blockOf(firstFunction(result.module), "body"));
  assert.ok(body.includes("add %5 = %0 + %1"), "the trapping instruction stays in the loop");
});

test("loop opt: the pass is pure, deterministic and keeps a verified module verified", () => {
  const names = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir") && !name.endsWith(".expected.sir"))
    .sort();
  assert.ok(names.length >= 5, "the fixture folder holds the loop-opt cases");

  for (const name of names) {
    const text = readFixture(name);
    const input = deepFreeze(parseModule(text));
    const before = printModule(input);
    const first = loopOptModule(input);
    const second = loopOptModule(parseModule(text));

    /* The input is untouched and two runs give the same text. */
    assert.equal(printModule(input), before, `${name}: the input module is not mutated`);
    assert.equal(printModule(first.module), printModule(second.module), `${name}: two runs agree`);
    assert.deepEqual(first.hoisted, second.hoisted, `${name}: the hoist report is stable`);
    assert.deepEqual(first.tailCalls, second.tailCalls, `${name}: the tail-call report is stable`);
    assert.deepEqual(first.refusals, second.refusals, `${name}: the refusal report is stable`);

    /* Every fixture verifies going in, and the pass keeps it that way. */
    assert.deepEqual(codesOf(parseModule(text)), [], `${name}: the fixture verifies`);
    assert.deepEqual(codesOf(first.module), [], `${name}: the output verifies`);

    /* A second call finds nothing left to do. */
    const again = loopOptModule(first.module);
    assert.equal(printModule(again.module), printModule(first.module), `${name}: the pass is idempotent`);
    assert.equal(again.hoisted.length, 0, `${name}: nothing is hoisted twice`);
    assert.equal(again.tailCalls.length, 0, `${name}: no tail call is converted twice`);

    /* Every hoist record names a preheader block that exists and holds the instruction. */
    for (const hoist of first.hoisted) {
      const fn = first.module.functions.find((f) => f.name === hoist.fn);
      assert.ok(fn !== undefined, `${name}: the hoist names a function that exists`);
      const block = fn.blocks.find((b) => b.label === hoist.preheader);
      assert.ok(block !== undefined, `${name}: the hoist names a preheader that exists`);
      assert.ok(
        block.instructions.some(
          (instr) =>
            instr.opcode === hoist.instruction.opcode && instr.result === hoist.instruction.result,
        ),
        `${name}: the preheader holds the hoisted instruction`,
      );
      assert.equal(block.instructions[block.instructions.length - 1]?.opcode, "jump");
    }
  }

  /* The pass also runs over the SIR corpus without throwing, and leaves each module alone. */
  for (const name of SIR_CORPUS) {
    const text = readFileSync(join(SIR_FIXTURES, name), "utf8");
    const input = deepFreeze(parseModule(text));
    const result = loopOptModule(input);
    assert.equal(printModule(input), text, `${name}: the corpus module is not mutated`);
    assert.equal(printModule(result.module), text, `${name}: nothing in the corpus is rewritten`);
    assert.deepEqual(codesOf(result.module), [], `${name}: the corpus module still verifies`);
  }
});

test("loop opt: loopOptFunction reports the same work as loopOptModule for one function", () => {
  const module = parseFixture("tailcall.sir");
  const fn = firstFunction(module);
  const single = loopOptFunction(fn);
  const whole = loopOptModule(module);

  assert.equal(printModule({ functions: [single.function] }), printModule(whole.module));
  assert.deepEqual(single.hoisted, whole.hoisted);
  assert.deepEqual(single.tailCalls, whole.tailCalls);
  assert.deepEqual(single.refusals, whole.refusals);
  /* A function with no loop and no tail call comes back as it went in. */
  const plain = parseFixture("effects.sir");
  const untouched = loopOptFunction(firstFunction(plain));
  assert.equal(printModule({ functions: [untouched.function] }), readFixture("effects.sir"));
});
