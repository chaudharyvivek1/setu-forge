/** GAP-10 acceptance test — list literals lowered to SIR.
 *
 * GAP-7 gave the frontend, the HIR and the JS backend a list literal; GAP-1's lowering then
 * reported `SIR-LOWER-UNSUPPORTED` ("a list literal is not lowered to SIR") for it. The SIR
 * does have the instructions a list literal needs - `list_new` (IR-039, "creates an empty
 * list") and `list_push` (IR-040, "appends an element") - so the lowering now emits them:
 * `[1, 2, 3]` becomes one `list_new` and one `list_push` per element, in source order.
 *
 * The acceptance test is the one named `hir to sir: list literal lowering`. Its sections:
 *
 *   1. the SIR has the two opcodes the lowering uses, so the lowering invents nothing;
 *   2. `[1, 2, 3]` lowers to `list_new` + three `list_push`, reports nothing and verifies;
 *   3. the element type `T` of `list[T]()`: inferred from the elements, from a `let`
 *      annotation for an empty list, and the signature's `T` when neither says;
 *   4. a nested list, a list of strings and a list built for a `for` loop all lower;
 *   5. the output is deterministic: two runs print byte-identical text;
 *   6. the text form round-trips: `parseModule(printModule(m))` prints the same module and
 *      verifies;
 *   7. the fixture of `tests/fixtures/sir-lower-list/` lowers with no diagnostic and its
 *      snapshot `01-lists.sir` matches the lowered text exactly;
 *   8. the pipeline (`lowerAndOptimise`) keeps the list instructions - they carry an effect,
 *      so no pass may remove them - and still verifies.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";
import { sirInstruction } from "../../src/sir/instructions.js";
import { lowerAndOptimise, lowerHirToSir, type LowerResult } from "../../src/sir/lower.js";
import { blockByLabel, parseModule, printModule, type SirFunction, type SirInstr } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/sir, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir-lower-list");

const FIXTURE_NAMES = ["01-lists"];
const SNAPSHOTS = ["01-lists"];

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.setu`), "utf8");
}

/** Lex, parse and lower one source text to its HIR. Fails the test on a frontend diagnostic. */
function hirOf(source: string): HirModule {
  const tokens = lex(source);
  const parsed = parse(tokens.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const ast = lowerCstToAst(parsed.tree);
  assert.deepEqual(ast.diagnostics, [], "the source must lower to an AST clean");
  const hir = lowerAst(ast.ast);
  assert.deepEqual(hir.diagnostics, [], "the source must lower to HIR clean");
  return hir.hir;
}

/** Lower one source text to SIR and check the invariants every run must hold. */
function lower(source: string): LowerResult {
  const result = lowerHirToSir(hirOf(source));
  assert.deepEqual(result.diagnostics, [], "the lowering must report nothing for a good source");
  assert.equal(result.verified, true, "the lowered module must verify");
  assert.deepEqual(verifyModule(result.sir), [], "verifyModule agrees the module verifies");
  return result;
}

/** The instructions of the `entry` block of the named function. */
function entryOf(result: LowerResult, name: string): readonly SirInstr[] {
  const fn: SirFunction | undefined = result.sir.functions.find((candidate) => candidate.name === name);
  assert.ok(fn !== undefined, `the module has a function \`${name}\``);
  const block = blockByLabel(fn, "entry");
  assert.ok(block !== undefined, `the function \`${name}\` has an entry block`);
  return block.instructions;
}

/** The `list_new` operands of the entry block: `list[T]()`, in order. */
function listNewOperands(instrs: readonly SirInstr[]): string[] {
  return instrs.filter((instr) => instr.opcode === "list_new").map((instr) => instr.operands.join(" "));
}

/** The `list_push` operand pairs of the entry block, as `%l, %v`. */
function listPushOperands(instrs: readonly SirInstr[]): string[] {
  return instrs.filter((instr) => instr.opcode === "list_push").map((instr) => instr.operands.join(" "));
}

const NUMBERS = `fn main() -> int {
  let xs = [1, 2, 3]
  return 0
}
`;

test("hir to sir: list literal lowering", async (t) => {
  await t.test("the SIR has the list instructions the lowering uses", () => {
    /* No opcode is invented: `list_new` and `list_push` are pages of the SIR, IR-039 and
     * IR-040. If either were missing the honest answer would be the diagnostic, not a new
     * opcode. */
    const listNew = sirInstruction("list_new");
    const listPush = sirInstruction("list_push");
    assert.ok(listNew !== undefined, "the SIR has `list_new` (IR-039)");
    assert.ok(listPush !== undefined, "the SIR has `list_push` (IR-040)");
    assert.equal(listNew?.resultType, "unit");
    assert.equal(listPush?.resultType, "unit");
    assert.equal(listNew?.mayCarryEffect, true, "`list_new` allocates, so no pass may drop it");
    assert.equal(listPush?.mayCarryEffect, true, "`list_push` mutates, so no pass may drop it");
  });

  await t.test("`[1, 2, 3]` lowers to list_new and three list_push", () => {
    const result = lower(NUMBERS);
    const entry = entryOf(result, "main");
    assert.deepEqual(
      entry.map((instr) => instr.opcode),
      ["const", "const", "const", "list_new", "list_push", "list_push", "list_push", "const", "return"],
    );
    /* The three elements are lowered first, in source order, then the list is made and each
     * element appended to it. */
    const constants = entry.filter((instr) => instr.opcode === "const");
    assert.deepEqual(
      constants.map((instr) => instr.operands.join(" ")),
      ["1", "2", "3", "0"],
    );
    const list = entry.find((instr) => instr.opcode === "list_new");
    assert.ok(list?.result !== null && list?.result !== undefined, "`list_new` writes a destination");
    assert.deepEqual(list?.operands, ["list[int]()"], "the element type is inferred from the elements");
    /* `list_new` has result type `unit` on its page, so the destination carries no `: type`. */
    assert.equal(list?.type, null);
    assert.deepEqual(listPushOperands(entry), [`${list.result}, %0`, `${list.result}, %1`, `${list.result}, %2`]);
  });

  await t.test("the element type T of list[T]() is inferred, annotated, or left as T", () => {
    /* Inferred: ints, floats, strings and a declared struct. */
    const ints = entryOf(lower(NUMBERS), "main");
    assert.deepEqual(listNewOperands(ints), ["list[int]()"]);
    const floats = entryOf(lower("fn main() -> int {\n  let xs = [1.5, 2.5]\n  return 0\n}\n"), "main");
    assert.deepEqual(listNewOperands(floats), ["list[float]()"]);
    const strings = entryOf(lower('fn main() -> int {\n  let xs = ["a", "b"]\n  return 0\n}\n'), "main");
    assert.deepEqual(listNewOperands(strings), ["list[string]()"]);

    /* An empty list has no element to read a type from, so the signature's `T` stands - and a
     * `let` annotation supplies the type when the source wrote one. */
    const bare = entryOf(lower("fn main() -> int {\n  let xs = []\n  return 0\n}\n"), "main");
    assert.deepEqual(listNewOperands(bare), ["list[T]()"]);
    assert.deepEqual(listPushOperands(bare), [], "an empty list pushes nothing");
    const annotated = entryOf(lower("fn main() -> int {\n  let xs: list[int] = []\n  return 0\n}\n"), "main");
    assert.deepEqual(listNewOperands(annotated), ["list[int]()"]);

    /* Elements of different types name no single element type: the signature's `T`. */
    const mixed = entryOf(lower('fn main() -> int {\n  let xs = [1, "a"]\n  return 0\n}\n'), "main");
    assert.deepEqual(listNewOperands(mixed), ["list[T]()"]);
    assert.deepEqual(listPushOperands(mixed).length, 2, "both elements are still pushed");
  });

  await t.test("a nested list, a list of strings and a list for a `for` loop all lower", () => {
    /* `[[1], [2]]`: the inner lists are built before the outer one, and the outer type nests. */
    const nested = entryOf(lower("fn main() -> int {\n  let xs = [[1], [2]]\n  return 0\n}\n"), "main");
    assert.deepEqual(listNewOperands(nested), ["list[int]()", "list[int]()", "list[list[int]]()"]);
    assert.equal(listPushOperands(nested).length, 4, "two inner pushes and two outer pushes");
    const outer = listNewOperands(nested)[2];
    assert.equal(outer, "list[list[int]]()");

    /* A list literal as the iterable of a `for` is the value `list_iter` reads. */
    const looped = lower(`fn total() -> int {
  let mut sum = 0
  for x in [1, 2, 3] {
    sum += x
  }
  return sum
}
`);
    const fn = looped.sir.functions.find((candidate) => candidate.name === "total");
    assert.ok(fn !== undefined, "the module has a function `total`");
    const entry = blockByLabel(fn, "entry");
    assert.ok(entry !== undefined, "`total` has an entry block");
    const ops = entry.instructions.map((instr) => instr.opcode);
    assert.ok(ops.includes("list_new"), "the list is built");
    assert.equal(ops.filter((op) => op === "list_push").length, 3, "one push per element");
    assert.ok(ops.includes("list_iter"), "the list is iterated");
    assert.ok(ops.includes("jump"), "the entry block jumps to the loop head");
  });

  await t.test("the output is deterministic", () => {
    for (const source of [NUMBERS, readFixture("01-lists")]) {
      const first = printModule(lowerHirToSir(hirOf(source)).sir);
      const second = printModule(lowerHirToSir(hirOf(source)).sir);
      assert.equal(first, second, "two lowerings of the same HIR print the same text");
    }
  });

  await t.test("the text form round-trips and still verifies", () => {
    for (const name of FIXTURE_NAMES) {
      const sir = lowerHirToSir(hirOf(readFixture(name))).sir;
      const text = printModule(sir);
      const again = parseModule(text);
      assert.equal(printModule(again), text, `${name}: the printed text parses back to the same text`);
      assert.deepEqual(verifyModule(again), [], `${name}: the parsed module verifies`);
      assert.ok(text.includes("list_new"), `${name}: the text names the list instruction`);
    }
  });

  await t.test("the fixture lowers with no diagnostic and matches its snapshot", () => {
    const files = readdirSync(FIXTURES)
      .filter((file) => file.endsWith(".setu"))
      .sort();
    assert.deepEqual(
      files,
      FIXTURE_NAMES.map((name) => `${name}.setu`),
      "the fixture inventory is the one this test names",
    );
    for (const name of FIXTURE_NAMES) {
      const result = lowerHirToSir(hirOf(readFixture(name)));
      assert.deepEqual(result.diagnostics, [], `${name}: no diagnostic`);
      assert.equal(result.verified, true, `${name}: the module verifies`);
    }
    for (const name of SNAPSHOTS) {
      const expected = readFileSync(join(FIXTURES, `${name}.sir`), "utf8");
      const actual = printModule(lowerHirToSir(hirOf(readFixture(name))).sir);
      assert.equal(actual, expected, `${name}.sir is the lowered text`);
    }
  });

  await t.test("the optimised module keeps the list instructions and verifies", () => {
    const optimised = lowerAndOptimise(readFixture("01-lists"));
    assert.deepEqual(optimised.diagnostics, [], "the pipeline reports no diagnostic");
    assert.equal(optimised.verified, true, "the optimised module verifies");
    const text = printModule(optimised.sir);
    /* `list_new` and `list_push` may carry an effect, so no pass may remove them. */
    assert.ok(text.includes("list_new"), "the list allocations survive the passes");
    assert.ok(text.includes("list_push"), "the pushes survive the passes");
  });
});
