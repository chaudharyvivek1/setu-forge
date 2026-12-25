import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cseFunction, cseModule } from "../../src/passes/cse.js";
import { dceFunction, dceModule } from "../../src/passes/dce.js";
import { isSirTerminator } from "../../src/sir/instructions.js";
import { parseModule, printModule, type SirFunction, type SirInstr, type SirModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "cse-dce");
const SIR_FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir");

/** The text of one fixture under tests/fixtures/cse-dce, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse one fixture of tests/fixtures/cse-dce. */
function parseFixture(name: string): SirModule {
  return parseModule(readFixture(name));
}

/** The verifier codes of a module, in the order the verifier returns them. */
function codesOf(module: SirModule): string[] {
  return verifyModule(module).map((d) => d.code);
}

/** CSE then DCE: the pipeline the two passes form (PASS-027 feeds PASS-028). */
function optimise(module: SirModule): SirModule {
  return dceModule(cseModule(module).module).module;
}

/** Every instruction of a module, function by function, block by block. */
function instructionsOf(module: SirModule): SirInstr[] {
  const out: SirInstr[] = [];
  for (const fn of module.functions) {
    for (const block of fn.blocks) out.push(...block.instructions);
  }
  return out;
}

/** The block labels of the first function of a module. */
function labelsOf(module: SirModule): string[] {
  return (module.functions[0]?.blocks ?? []).map((block) => block.label);
}

/** Freeze a module and everything inside it, so a pass that mutates it throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** The well-formed fixtures of the SIR corpus: the modules both passes may be run over. */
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

test("cse and dce: dedupe and dead instruction removal", () => {
  const input = parseFixture("pipeline.sir");
  const afterCse = cseModule(input);
  const afterDce = dceModule(afterCse.module);
  const out = afterDce.module;

  /* A repeated pure expression is computed once: the second `mul %2 = %a * %b` is dropped and
   * its result is replaced by `%0` everywhere it was read. */
  assert.equal(afterCse.merged, 1);
  assert.equal(afterCse.operandsRewritten, 1);
  assert.equal(instructionsOf(out).filter((instr) => instr.opcode === "mul").length, 1);

  /* An unused pure instruction is removed: nothing reads `mul %3 = %a * %1`. */
  assert.equal(afterDce.removedInstructions, 1);
  assert.equal(instructionsOf(out).some((instr) => instr.result === "%3"), false);

  /* An effectful instruction is kept although nothing reads its result. */
  assert.equal(instructionsOf(out).some((instr) => instr.opcode === "call" && instr.result === "%4"), true);

  /* An unreachable block is removed. */
  assert.equal(afterDce.removedBlocks, 1);
  assert.deepEqual(labelsOf(out), ["entry"]);

  /* The module is exactly the one the fixture expects, and it verifies. */
  assert.equal(printModule(out), readFixture("pipeline.expected.sir"));
  assert.deepEqual(codesOf(out), []);

  /* The input carried the unreachable block the pass is there to remove. */
  assert.deepEqual(codesOf(input), ["SIR-E011"]);
});

/* ------------------------------------------------------------------ CSE */

test("cse: a repeated pure expression in one block is computed once", () => {
  const result = cseModule(parseFixture("cse-dedupe.sir"));
  assert.equal(result.merged, 1);
  assert.equal(printModule(result.module), readFixture("cse-dedupe.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("cse: an instruction with an effect is never merged", () => {
  const input = parseFixture("cse-effect.sir");
  const result = cseModule(input);
  /* Two identical `call`s: the effect keeps them apart, so nothing moves. */
  assert.equal(result.merged, 0);
  assert.equal(result.operandsRewritten, 0);
  assert.equal(printModule(result.module), readFixture("cse-effect.sir"));
});

test("cse: an expression computed in a dominating block is reused below it", () => {
  const result = cseModule(parseFixture("cse-dominating.sir"));
  assert.equal(result.merged, 2);
  assert.equal(printModule(result.module), readFixture("cse-dominating.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("cse: two blocks that neither dominates the other are not merged", () => {
  const input = parseFixture("cse-siblings.sir");
  const result = cseModule(input);
  /* `left` and `right` each compute `%a * %b` on their own path: no one result is available on
   * entry to either, so both computations stay. */
  assert.equal(result.merged, 0);
  assert.equal(printModule(result.module), readFixture("cse-siblings.sir"));
});

test("cse: the pass is deterministic, idempotent and leaves its input alone", () => {
  const input = deepFreeze(parseFixture("cse-dominating.sir"));
  const first = cseModule(input);
  const second = cseModule(input);
  assert.equal(printModule(first.module), printModule(second.module));
  const again = cseModule(first.module);
  assert.equal(again.merged, 0);
  assert.equal(printModule(again.module), printModule(first.module));
});

test("cse: a repeated constant in a loop header's predecessor is merged once", () => {
  /* verified.sir holds `sum_to`: `const %0 = 0` and `const %1 = 0` in the same entry block, both
   * feeding phis of the loop below. */
  const input = parseModule(readFileSync(join(SIR_FIXTURES, "verified.sir"), "utf8"));
  const result = cseModule(input);
  assert.equal(result.merged, 1);
  assert.deepEqual(codesOf(result.module), []);
  const sum = result.module.functions.find((fn) => fn.name === "sum_to");
  assert.notEqual(sum, undefined);
  assert.equal(sum?.blocks[0]?.instructions.filter((instr) => instr.opcode === "const").length, 1);
  /* The loop still reads the value it needs, through the register that survived. */
  assert.equal(printModule(result.module).includes("phi %3 = [entry: %0, body: %5]"), true);
});

/* ------------------------------------------------------------------ DCE */

test("dce: an unused pure instruction is removed, to a fixpoint", () => {
  const result = dceModule(parseFixture("dce-dead.sir"));
  /* `mul %1` is dead, which makes `mul %0` dead in the next round, and `const %2` was dead from
   * the start: three instructions go, the terminator stays. */
  assert.equal(result.removedInstructions, 3);
  assert.equal(result.removedBlocks, 0);
  assert.equal(printModule(result.module), readFixture("dce-dead.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("dce: an instruction with an effect is kept even when its result is unused", () => {
  const result = dceModule(parseFixture("dce-effect.sir"));
  assert.equal(result.removedInstructions, 1);
  assert.equal(printModule(result.module), readFixture("dce-effect.expected.sir"));
  assert.equal(instructionsOf(result.module).some((instr) => instr.opcode === "call"), true);
  assert.deepEqual(codesOf(result.module), []);
});

test("dce: an unreachable block is removed", () => {
  const input = parseFixture("dce-unreachable.sir");
  assert.deepEqual(codesOf(input), ["SIR-E011"]);
  const result = dceModule(input);
  assert.equal(result.removedBlocks, 1);
  assert.equal(result.removedInstructions, 0);
  assert.deepEqual(labelsOf(result.module), ["entry"]);
  assert.equal(printModule(result.module), readFixture("dce-unreachable.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("dce: a use in an unreachable block does not keep its definition alive", () => {
  const input = parseFixture("dce-unreachable-use.sir");
  const result = dceModule(input);
  /* Reachability is settled first: once `orphan` is gone, nothing reads `mul %0`. */
  assert.equal(result.removedBlocks, 1);
  assert.equal(result.removedInstructions, 1);
  assert.equal(printModule(result.module), readFixture("dce-unreachable-use.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("dce: a terminator is never removed", () => {
  const input = parseFixture("dce-terminator.sir");
  const result = dceModule(input);
  assert.equal(result.removedInstructions, 0);
  assert.equal(result.removedBlocks, 0);
  assert.equal(printModule(result.module), readFixture("dce-terminator.sir"));
  for (const fn of result.module.functions) {
    for (const block of fn.blocks) {
      const last = block.instructions[block.instructions.length - 1];
      assert.equal(last !== undefined && isSirTerminator(last.opcode), true);
    }
  }
});

test("dce: the pass is deterministic, idempotent and leaves its input alone", () => {
  const input = deepFreeze(parseFixture("dce-dead.sir"));
  const first = dceModule(input);
  const second = dceModule(input);
  assert.equal(printModule(first.module), printModule(second.module));
  const again = dceModule(first.module);
  assert.equal(again.removedInstructions, 0);
  assert.equal(again.removedBlocks, 0);
  assert.equal(printModule(again.module), printModule(first.module));
});

/* ------------------------------------------------------------------ the whole pipeline */

test("cse and dce: every well-formed SIR fixture still verifies after both passes", () => {
  for (const name of SIR_CORPUS) {
    const text = readFileSync(join(SIR_FIXTURES, name), "utf8");
    const input = parseModule(text);
    assert.deepEqual(codesOf(input), [], `${name} must verify before the passes`);

    const cse = cseModule(input);
    const dce = dceModule(cse.module);
    const out = dce.module;

    assert.deepEqual(codesOf(out), [], `${name} must verify after the passes`);
    /* Nothing grows: the passes only drop instructions and blocks. */
    assert.equal(instructionsOf(out).length <= instructionsOf(input).length, true, `${name} grew`);
    assert.equal(
      out.functions.reduce((n, fn) => n + fn.blocks.length, 0) <=
        input.functions.reduce((n, fn) => n + fn.blocks.length, 0),
      true,
      `${name} grew a block`,
    );
    /* A block that ended in a terminator still ends in one: no terminator is ever removed. The
     * page-example fixtures are bare fragments with no terminator, and they keep that shape. */
    for (const fn of out.functions) {
      const source = input.functions.find((candidate) => candidate.name === fn.name);
      for (const block of fn.blocks) {
        const before = source?.blocks.find((candidate) => candidate.label === block.label)?.instructions ?? [];
        const beforeLast = before[before.length - 1];
        if (beforeLast === undefined || !isSirTerminator(beforeLast.opcode)) continue;
        const last = block.instructions[block.instructions.length - 1];
        assert.equal(last !== undefined && isSirTerminator(last.opcode), true, `${name}/${block.label}`);
      }
    }
    /* A second run finds nothing left to do. */
    const again = optimise(out);
    assert.equal(printModule(again), printModule(out), `${name} is not idempotent`);
  }
});

test("cse and dce: every fixture of tests/fixtures/cse-dce agrees with its expected file", () => {
  const inputs = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir") && !name.endsWith(".expected.sir"))
    .sort();
  assert.equal(inputs.length >= 8, true, "the fixture set is missing files");
  for (const name of inputs) {
    const input = parseFixture(name);
    const out = optimise(input);
    assert.deepEqual(codesOf(out), [], `${name} must verify after the passes`);
    const expectedName = name.replace(/\.sir$/, ".expected.sir");
    let expected: string | null = null;
    try {
      expected = readFixture(expectedName);
    } catch {
      expected = null;
    }
    /* A fixture with no `.expected.sir` twin is one the passes must leave exactly as it was. */
    assert.equal(printModule(out), expected ?? readFixture(name), name);
  }
});

test("cse and dce: an empty module and an empty function pass through untouched", () => {
  const empty: SirModule = { functions: [] };
  assert.equal(printModule(cseModule(empty).module), "");
  assert.equal(printModule(dceModule(empty).module), "");
  assert.equal(cseModule(empty).merged, 0);
  assert.equal(dceModule(empty).removedBlocks, 0);

  const noBlocks: SirFunction = { name: "nothing", params: [], result: null, blocks: [] };
  const cse = cseFunction(noBlocks);
  const dce = dceFunction(noBlocks);
  assert.equal(cse.merged, 0);
  assert.equal(dce.removedInstructions, 0);
  assert.equal(dce.removedBlocks, 0);
  assert.equal(printModule({ functions: [dce.function] }), "fn nothing() {\n}\n");
});
