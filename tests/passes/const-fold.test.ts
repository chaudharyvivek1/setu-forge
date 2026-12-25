import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  constFoldFunction,
  constFoldModule,
  formatLiteral,
  parseLiteral,
  type ConstFoldResult,
  type ConstValue,
} from "../../src/passes/const-fold.js";
import { mayCarryEffect, sirInstruction } from "../../src/sir/instructions.js";
import { parseModule, printModule, type SirFunction, type SirInstr, type SirModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "const-fold");

/** The text of one fixture under tests/fixtures/const-fold, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse, fold and print: the pass's result as the text a reader can compare. */
function foldText(text: string): { readonly text: string; readonly result: ConstFoldResult; readonly module: SirModule } {
  const result = constFoldModule(parseModule(text));
  return { text: printModule(result.module), result, module: result.module };
}

/** The instructions of the first block of the first function. */
function instructionsOf(module: SirModule): readonly SirInstr[] {
  return module.functions[0]?.blocks[0]?.instructions ?? [];
}

/** The instruction that defines `result` anywhere in the first function. */
function instructionDefining(module: SirModule, result: string): SirInstr | undefined {
  for (const block of module.functions[0]?.blocks ?? []) {
    for (const instr of block.instructions) if (instr.result === result) return instr;
  }
  return undefined;
}

/** The canonical text of one instruction, for a readable assertion message. */
function line(instr: SirInstr): string {
  return printModule({ functions: [{ name: null, params: [], result: null, blocks: [{ label: "b", instructions: [instr] }] }] })
    .trim()
    .replace(/\n\s*/g, " | ");
}

/* -------------------------------------------------------------------------- */
/* The acceptance test of WP-060.                                             */
/* -------------------------------------------------------------------------- */

test("const fold: folding and propagation", () => {
  /* 1. `const` + `add` folds to a `const`. */
  const folded = foldText(`fn add() -> int {
  entry:
      const %0 = 2 : int
      const %1 = 3 : int
      add %2 = %0 + %1 : int
      return %2
}
`);
  const sum = instructionDefining(folded.module, "%2");
  assert.ok(sum !== undefined, "the add still defines %2");
  assert.equal(sum.opcode, "const", `the add folded to a const, got ${line(sum)}`);
  assert.deepEqual(sum.operands, ["5"], "the folded constant is 5");
  assert.equal(sum.type, "int", "the folded const keeps the annotation of the instruction it replaces");
  assert.equal(folded.result.counts.folded, 1, "one instruction folded");
  assert.equal(folded.text, `fn add() -> int {
  entry:
      const %0 = 2 : int
      const %1 = 3 : int
      const %2 = 5 : int
      return %2
}
`);

  /* 2. A constant propagates into the next instruction: through a `copy` (a local), and as
   *    the canonical register of the same constant. */
  const propagated = foldText(readFixture("propagate.sir"));
  const next = instructionDefining(propagated.module, "%2");
  assert.ok(next !== undefined, "the instruction after the consts is still there");
  assert.deepEqual(next.operands, ["%0", "+", "%x"], `the use of %1 became the canonical const %0: ${line(next)}`);
  const local = instructionDefining(propagated.module, "%3");
  assert.ok(local !== undefined, "the copy still defines %3");
  assert.equal(local.opcode, "const", `the copy of a constant folded to a const: ${line(local)}`);
  assert.deepEqual(local.operands, ["7"], "the constant reached the local");
  assert.equal(propagated.result.counts.propagated, 2, "two operand uses were rewritten");
  assert.equal(propagated.result.counts.folded, 1, "one instruction folded");
  assert.ok(
    propagated.text.includes("add %2 = %0 + %x : int"),
    "the propagated operand is visible in the printed module",
  );

  /* 3. An effectful instruction is untouched, constants or not. */
  const effects = foldText(readFixture("effects.sir"));
  const concat = instructionDefining(effects.module, "%5");
  assert.ok(concat !== undefined, "str_concat is still there");
  assert.equal(concat.opcode, "str_concat", "str_concat of two constants is not folded: it allocates");
  assert.deepEqual(concat.operands, ["%2", "+", "%3"], "the effectful operands are exactly as written");
  const effectOp = instructionDefining(effects.module, "%6");
  assert.ok(effectOp !== undefined && effectOp.opcode === "effect_op", "effect_op is untouched");
  const call = instructionDefining(effects.module, "%7");
  assert.ok(call !== undefined && call.opcode === "call", "call is untouched");
  const assertion = instructionsOf(effects.module).find((instr) => instr.opcode === "assert");
  assert.ok(assertion !== undefined, "assert is untouched");
  assert.deepEqual(assertion.operands, ["%4,", "%s"], "assert keeps its operands");
  /* The pure instruction next to them does fold. */
  const sumInEffects = instructionDefining(effects.module, "%8");
  assert.ok(sumInEffects !== undefined && sumInEffects.opcode === "const", "the pure add beside them folds");
  assert.deepEqual(sumInEffects.operands, ["5"], "2 + 3 is 5");
  assert.equal(effects.result.counts.folded, 1, "exactly the one pure instruction folded");

  /* 4. The result verifies. */
  for (const name of ["propagate.sir", "effects.sir"]) {
    const before = parseModule(readFixture(name));
    assert.deepEqual(verifyModule(before), [], `${name} verifies before the pass`);
    const after = constFoldModule(before);
    assert.deepEqual(verifyModule(after.module), [], `${name} verifies after the pass`);
  }
  assert.deepEqual(verifyModule(folded.module), [], "the folded add verifies");
  assert.deepEqual(verifyModule(propagated.module), [], "the propagated module verifies");
});

/* -------------------------------------------------------------------------- */
/* Folding                                                                    */
/* -------------------------------------------------------------------------- */

test("const fold: integer, float, cast, boolean and string-comparison folding", () => {
  const { module, result } = foldText(readFixture("arithmetic.sir"));
  const expected: readonly (readonly [string, string])[] = [
    ["%2", "3"], /* 7 / 2 truncates toward zero */
    ["%5", "2.0"], /* 1.5 + 0.5 */
    ["%6", "1.3333333333333333"], /* 2.0 / 1.5 */
    ["%7", "7.0"], /* cast_int_float */
    ["%8", "1"], /* cast_float_int truncates */
    ["%11", "false"], /* true && false */
    ["%12", "true"], /* false || true */
    ["%13", "false"], /* !true */
    ["%16", "true"], /* "abc" < "abd" */
    ["%17", "true"], /* 2 < 7 */
    ["%18", "false"], /* 1.5 < 1.3333... */
    ["%20", "6"], /* str_len of "héllo" is its UTF-8 byte length */
  ];
  for (const [reg, literal] of expected) {
    const instr = instructionDefining(module, reg);
    assert.ok(instr !== undefined, `${reg} is defined`);
    assert.equal(instr.opcode, "const", `${reg} folded to a const: ${line(instr)}`);
    assert.deepEqual(instr.operands, [literal], `${reg} folded to ${literal}`);
  }
  assert.equal(result.counts.folded, expected.length, "one fold per expected instruction");
  /* A comparison of two strings outside ASCII is left alone: the order JavaScript compares
   * in is not the order of the UTF-8 bytes there. */
  assert.equal(instructionDefining(module, "%23")?.opcode, "cmp", "a non-ASCII string comparison is not folded");
  assert.deepEqual(verifyModule(module), [], "the folded module verifies");
});

test("const fold: sub, mul and rem fold too", () => {
  const { module, result } = foldText(readFixture("fold.sir"));
  assert.equal(instructionDefining(module, "%2")?.operands.join(""), "5", "2 + 3");
  assert.equal(instructionDefining(module, "%4")?.operands.join(""), "5", "10 - 5");
  assert.equal(instructionDefining(module, "%5")?.operands.join(""), "10", "5 * 2");
  assert.equal(instructionDefining(module, "%6")?.operands.join(""), "1", "10 % 3");
  assert.equal(result.counts.folded, 4, "four instructions folded");
  assert.deepEqual(verifyModule(module), [], "the folded module verifies");
});

test("const fold: a copy of a constant propagates it through a local", () => {
  const { module, result } = foldText(`entry:
    const %0 = 5 : int
    copy %1 = %0 : int
    add %2 = %1 + %0 : int
    return %2
`);
  assert.equal(instructionDefining(module, "%1")?.opcode, "const", "the copy folded to a const");
  assert.equal(instructionDefining(module, "%2")?.opcode, "const", "the add over the local folded too");
  assert.deepEqual(instructionDefining(module, "%2")?.operands, ["10"], "5 + 5");
  assert.equal(result.counts.folded, 2, "the copy and the add both folded");
});

test("const fold: an unknown operand stops the fold", () => {
  const text = `fn unknown(%a: int) -> int {
  entry:
      const %0 = 5 : int
      add %1 = %0 + %a : int
      return %1
}
`;
  const { module, result } = foldText(text);
  assert.equal(instructionDefining(module, "%1")?.opcode, "add", "the add stays: %a is not a constant");
  assert.equal(result.counts.folded, 0, "nothing folded");
  assert.equal(printModule(module), text, "the module is unchanged");
});

test("const fold: a fold that could trap is refused", () => {
  const text = readFixture("overflow.sir");
  const { module, result } = foldText(text);
  assert.equal(result.counts.folded, 0, "no instruction folded");
  assert.equal(result.counts.propagated, 0, "no operand rewritten");
  assert.equal(printModule(module), text, "the module is byte-identical to its input");
  assert.equal(instructionDefining(module, "%2")?.opcode, "add", "i64 overflow keeps its add and its trap");
  assert.equal(instructionDefining(module, "%5")?.opcode, "div", "division by zero keeps its div");
  assert.equal(instructionDefining(module, "%8")?.opcode, "fdiv", "float division by zero is not folded");
  assert.deepEqual(verifyModule(module), [], "the module verifies");
});

test("const fold: an effectful instruction is never folded, whatever its operands", () => {
  const text = readFixture("effects.sir");
  const before = parseModule(text);
  const after = constFoldModule(before).module;
  const beforeInstrs = before.functions[0]?.blocks[0]?.instructions ?? [];
  const afterInstrs = after.functions[0]?.blocks[0]?.instructions ?? [];
  assert.equal(afterInstrs.length, beforeInstrs.length, "no instruction is added or removed");
  for (let i = 0; i < beforeInstrs.length; i += 1) {
    const was = beforeInstrs[i];
    const now = afterInstrs[i];
    assert.ok(was !== undefined && now !== undefined, `instruction ${i} is there`);
    const spec = sirInstruction(was.opcode);
    /* A trap instruction may fold when the fold proves the trap cannot fire (`add`, `div`);
     * every other effect is never folded away. The fixture's one trap instruction is an
     * `assert`, whose rule is absent, so it must come through untouched as well. */
    const foldableTrap = spec?.effectKind === "trap" && (was.opcode === "add" || was.opcode === "div");
    if (mayCarryEffect(was.opcode) && !foldableTrap) {
      assert.deepEqual(now, was, `the effectful \`${was.opcode}\` is untouched`);
    }
  }
  /* The one trap-kind instruction in the fixture (`assert`) is untouched as well. */
  assert.equal(sirInstruction("assert")?.effectKind, "trap", "assert is a trap instruction");
  assert.equal(
    afterInstrs.filter((instr) => instr.opcode === "assert").length,
    1,
    "the assert is still an assert",
  );
});

/* -------------------------------------------------------------------------- */
/* Propagation                                                                */
/* -------------------------------------------------------------------------- */

test("const fold: a constant from a dominating block folds, and a local one too", () => {
  const { module, result } = foldText(readFixture("cross-block.sir"));
  assert.equal(instructionDefining(module, "%2")?.opcode, "const", "entry's constants fold into `yes`");
  assert.deepEqual(instructionDefining(module, "%2")?.operands, ["9"], "4 + 5");
  assert.equal(instructionDefining(module, "%4")?.opcode, "const", "`no`'s own constant folds there");
  assert.deepEqual(instructionDefining(module, "%4")?.operands, ["12"], "6 + 6");
  assert.equal(instructionDefining(module, "%5")?.opcode, "const", "entry's constant folds into `join`");
  assert.deepEqual(instructionDefining(module, "%5")?.operands, ["8"], "4 + 4");
  assert.equal(result.counts.folded, 3, "three instructions folded across the blocks");
  assert.deepEqual(verifyModule(module), [], "the module verifies after the pass");
});

test("const fold: a constant that does not dominate its use is not folded", () => {
  /* This fixture is deliberately malformed - `SIR-E010`, %1 is defined in `no` and used in
   * `join` - and the pass must not fold on the strength of it anyway. */
  const before = parseModule(readFixture("non-dominating.sir"));
  assert.ok(
    verifyModule(before).some((d) => d.code === "SIR-E010"),
    "the fixture trips the dominance check",
  );
  const { module, result } = foldText(readFixture("non-dominating.sir"));
  assert.equal(instructionDefining(module, "%2")?.opcode, "add", "the add over %1 is not folded");
  assert.equal(result.counts.folded, 0, "nothing folded");
  assert.equal(printModule(module), readFixture("non-dominating.sir"), "the module is unchanged");
});

test("const fold: a named register is not tracked", () => {
  const text = `entry:
    const %x = 5 : int
    add %0 = %x + %x : int
    return %0
`;
  const { module, result } = foldText(text);
  assert.equal(instructionDefining(module, "%0")?.opcode, "add", "a named register is opaque to the pass");
  assert.equal(result.counts.folded, 0, "nothing folded");
  assert.equal(printModule(module), text, "the module is unchanged");
});

test("const fold: a register defined twice is not tracked", () => {
  const text = `entry:
    const %0 = 5 : int
    const %0 = 6 : int
    add %1 = %0 + %0 : int
    return %1
`;
  const { module, result } = foldText(text);
  assert.equal(instructionDefining(module, "%1")?.opcode, "add", "a register with two definitions has no one value");
  assert.equal(result.counts.folded, 0, "nothing folded");
});

/* -------------------------------------------------------------------------- */
/* Purity, determinism, counts                                                */
/* -------------------------------------------------------------------------- */

test("const fold: the pass is pure, deterministic and idempotent", () => {
  const before = parseModule(readFixture("arithmetic.sir"));
  const snapshot = JSON.stringify(before);
  const first = constFoldModule(before);
  const second = constFoldModule(before);
  assert.equal(JSON.stringify(before), snapshot, "the input module is not mutated");
  assert.equal(printModule(first.module), printModule(second.module), "two runs give the same module");
  assert.deepEqual(first.counts, second.counts, "two runs give the same counts");
  assert.notEqual(first.module, before, "the result is a new module");
  assert.notEqual(first.module.functions[0], before.functions[0], "the result holds new functions");

  const again = constFoldModule(first.module);
  assert.deepEqual(again.counts, { folded: 0, propagated: 0 }, "the pass reaches a fixpoint: a second run does nothing");
  assert.equal(printModule(again.module), printModule(first.module), "the fixpoint module is stable");
});

test("const fold: the pass is pure over a frozen input", () => {
  const before = parseModule(readFixture("cross-block.sir"));
  const deepFreeze = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  };
  deepFreeze(before);
  const result = constFoldModule(before);
  assert.equal(result.counts.folded, 3, "a frozen module folds the same way");
  assert.deepEqual(verifyModule(result.module), [], "the result verifies");
});

test("const fold: the pass never changes the instruction count", () => {
  for (const name of readdirSync(FIXTURES).filter((file) => file.endsWith(".sir")).sort()) {
    const before = parseModule(readFixture(name));
    const after = constFoldModule(before).module;
    const count = (module: SirModule): number =>
      module.functions.reduce((n, fn) => n + fn.blocks.reduce((m, block) => m + block.instructions.length, 0), 0);
    assert.equal(count(after), count(before), `${name}: dead constants are left for DCE`);
  }
});

test("const fold: the counts are reported per function and in total", () => {
  const text = `fn first() -> int {
  entry:
      const %0 = 1 : int
      const %1 = 2 : int
      add %2 = %0 + %1 : int
      return %2
}
fn second(%a: int) -> int {
  entry:
      const %0 = 4 : int
      const %1 = 4 : int
      add %2 = %1 + %a : int
      return %2
}
`;
  const result = constFoldModule(parseModule(text));
  assert.equal(result.functions.length, 2, "one entry per function, in module order");
  assert.deepEqual(result.functions[0]?.name, "first", "the first function is named");
  assert.deepEqual(result.functions[1]?.name, "second", "the second function is named");
  const firstCounts = result.functions[0]?.counts;
  const secondCounts = result.functions[1]?.counts;
  assert.ok(firstCounts !== undefined && secondCounts !== undefined, "both counts are reported");
  assert.equal(firstCounts.folded, 1, "the first function folds its add");
  assert.equal(firstCounts.propagated, 0, "the first function propagates nothing");
  assert.equal(secondCounts.folded, 0, "the second function cannot fold its add: %a is unknown");
  assert.equal(secondCounts.propagated, 1, "the second function propagates its duplicate constant");
  assert.equal(result.counts.folded, firstCounts.folded + secondCounts.folded, "the total is the sum");
  assert.equal(
    result.counts.propagated,
    firstCounts.propagated + secondCounts.propagated,
    "the total propagated count is the sum",
  );
  assert.deepEqual(verifyModule(result.module), [], "the module verifies");
});

test("const fold: constFoldFunction leaves the module level alone", () => {
  const fn = parseModule(readFixture("fold.sir")).functions[0];
  assert.ok(fn !== undefined, "the fixture has a function");
  const result = constFoldFunction(fn);
  assert.equal(result.counts.folded, 4, "the function folds its four instructions");
  assert.equal(result.fn.name, "fold", "the function keeps its name");
  assert.deepEqual(result.fn.params, fn.params, "the function keeps its parameters");
  assert.equal(result.fn.result, "int", "the function keeps its result type");
  assert.deepEqual(verifyModule({ functions: [result.fn] }), [], "the folded function verifies");
  const unchanged: SirFunction = fn;
  assert.equal(
    printModule({ functions: [unchanged] }),
    readFixture("fold.sir"),
    "the input function is not mutated",
  );
});

/* -------------------------------------------------------------------------- */
/* Literals                                                                   */
/* -------------------------------------------------------------------------- */

test("const fold: a literal round-trips through format and parse", () => {
  const values: readonly ConstValue[] = [
    { kind: "int", value: 0n },
    { kind: "int", value: -7n },
    { kind: "int", value: 9223372036854775807n },
    { kind: "int", value: -9223372036854775808n },
    { kind: "float", value: 2 },
    { kind: "float", value: 1.3333333333333333 },
    { kind: "float", value: -0.5 },
    { kind: "bool", value: true },
    { kind: "bool", value: false },
    { kind: "string", value: "abc" },
    { kind: "string", value: "" },
  ];
  for (const value of values) {
    const text = formatLiteral(value);
    assert.ok(text !== null, `the ${value.kind} constant has a literal`);
    const back = parseLiteral(text, value.kind);
    assert.deepEqual(back, value, `${text} reads back as the value it was written from`);
  }
  assert.equal(formatLiteral({ kind: "float", value: 2 }), "2.0", "an integral float keeps its .0");
  assert.equal(formatLiteral({ kind: "float", value: -0 }), null, "-0 has no literal this pass will write");
  assert.equal(formatLiteral({ kind: "float", value: Number.POSITIVE_INFINITY }), null, "an infinity is refused");
  assert.equal(formatLiteral({ kind: "float", value: Number.NaN }), null, "a NaN is refused");
  assert.equal(formatLiteral({ kind: "string", value: 'a"b' }), null, "a quote has no escape syntax here");
  assert.equal(formatLiteral({ kind: "string", value: "a\nb" }), null, "a newline has no escape syntax here");
  assert.equal(formatLiteral({ kind: "int", value: 2n ** 63n }), "9223372036854775808", "format writes any int");
  assert.equal(parseLiteral("9223372036854775808", "int"), null, "an int past i64 does not parse");
  assert.equal(parseLiteral("value", "T"), null, "a symbolic const is not read");
  assert.equal(parseLiteral("5", null), null, "a const with no annotation is not read");
  assert.equal(parseLiteral("1.5", "int"), null, "a float literal is not an int");
});

/* -------------------------------------------------------------------------- */
/* The fixture corpus                                                         */
/* -------------------------------------------------------------------------- */

test("const fold: every well-formed fixture verifies before and after the pass", () => {
  const names = readdirSync(FIXTURES).filter((file) => file.endsWith(".sir")).sort();
  assert.ok(names.length >= 5, "the fixture folder holds the corpus");
  for (const name of names) {
    if (name === "non-dominating.sir") continue;
    const before = parseModule(readFixture(name));
    assert.deepEqual(verifyModule(before), [], `${name} verifies before the pass`);
    assert.deepEqual(verifyModule(constFoldModule(before).module), [], `${name} verifies after the pass`);
  }
});

test("const fold: folding a module twice is folding it once", () => {
  const names = readdirSync(FIXTURES).filter((file) => file.endsWith(".sir")).sort();
  for (const name of names) {
    const once = constFoldModule(parseModule(readFixture(name)));
    const twice = constFoldModule(once.module);
    assert.deepEqual(twice.counts, { folded: 0, propagated: 0 }, `${name}: a second run does nothing`);
    assert.equal(printModule(twice.module), printModule(once.module), `${name}: the fixpoint is stable`);
  }
});
