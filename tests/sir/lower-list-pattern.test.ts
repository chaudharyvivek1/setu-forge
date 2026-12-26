/** GAP-16 acceptance test — list patterns lowered to SIR.
 *
 * GAP-10 gave list literals a SIR form (`list_new` + `list_push`); a list pattern in a `match`
 * arm or a `for` loop still reported `SIR-LOWER-UNSUPPORTED`. The SIR does have what a list
 * pattern needs, and no opcode is invented here:
 *
 *   - `list_len` (IR-043, "length of a list") gives the length to compare;
 *   - `index_get` (IR-009, "reads a list element with a bounds check") gives the element.
 *
 * `index_get` traps out of bounds, so it may only run once the length is known to match: the
 * test of a list pattern is a `branch` on `list_len == n`, and the element reads live in the
 * block that branch guards. `HirListPat` carries no rest element, so the length is exact - the
 * same condition the JS backend emits (`Array.isArray(v) && v.length === n`).
 *
 * The acceptance test is the one named `hir to sir: list pattern lowering`. Its sections:
 *
 *   1. the SIR has the two instructions the lowering uses, so the lowering invents nothing;
 *   2. `[a, b]` lowers to `list_len`, a `const 2`, an `eq` and a `branch`, with the two
 *      `index_get` reads in the block the branch guards and the arm bound to their results;
 *   3. `for [a, b] in xs` lowers the same way, and an element that does not match ends the loop
 *      with a `panic` block;
 *   4. an empty list pattern, a nested list pattern, a literal element and a list pattern
 *      inside a tuple, struct, `|` or guard pattern all lower and verify;
 *   5. no list pattern anywhere reports `SIR-LOWER-UNSUPPORTED`;
 *   6. the output is deterministic: two runs print byte-identical text;
 *   7. the text form round-trips: `parseModule(printModule(m))` prints the same module and
 *      verifies;
 *   8. the fixture of `tests/fixtures/sir-lower-list-pattern/` lowers with no diagnostic and
 *      its snapshot `01-list-patterns.sir` matches the lowered text exactly;
 *   9. the pipeline (`lowerAndOptimise`) keeps the list instructions and still verifies.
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
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir-lower-list-pattern");

const FIXTURE_NAMES = ["01-list-patterns"];
const SNAPSHOTS = ["01-list-patterns"];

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

/** The named function of a lowered module. */
function fnOf(result: LowerResult, name: string): SirFunction {
  const fn = result.sir.functions.find((candidate) => candidate.name === name);
  assert.ok(fn !== undefined, `the module has a function \`${name}\``);
  return fn;
}

/** The instructions of one block of a function. */
function blockOf(fn: SirFunction, label: string): readonly SirInstr[] {
  const block = blockByLabel(fn, label);
  assert.ok(block !== undefined, `the function \`${fn.name ?? "?"}\` has a block \`${label}\``);
  return block.instructions;
}

/** The opcodes of one block, in order. */
function opcodesOf(fn: SirFunction, label: string): string[] {
  return blockOf(fn, label).map((instr) => instr.opcode);
}

/** Every `index_get` of a function, with the label of the block it sits in. */
function elementReads(fn: SirFunction): { label: string; instr: SirInstr }[] {
  const reads: { label: string; instr: SirInstr }[] = [];
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.opcode === "index_get") reads.push({ label: block.label, instr });
    }
  }
  return reads;
}

/** The two labels a `branch` names: `branch %c ? then : else` keeps the else in `type`. */
function branchTargets(instr: SirInstr): { then: string; otherwise: string } | null {
  if (instr.opcode !== "branch") return null;
  const then = instr.operands[2];
  const otherwise = instr.type;
  if (then === undefined || otherwise === null) return null;
  return { then, otherwise };
}

const HEAD = `fn head(xs: list[int]) -> int {
  return match xs {
    [a, b] => a + b,
    _ => 0,
  }
}
`;

const TOTAL = `fn total(pairs: list[list[int]]) -> int {
  let mut sum = 0
  for [a, b] in pairs {
    sum += a + b
  }
  return sum
}
`;

test("hir to sir: list pattern lowering", async (t) => {
  await t.test("the SIR has the instructions the lowering uses", () => {
    /* No opcode is invented: `list_len` and `index_get` are pages of the SIR, IR-043 and
     * IR-009. If either were missing the honest answer would be the diagnostic, not a new
     * opcode. */
    const listLen = sirInstruction("list_len");
    const indexGet = sirInstruction("index_get");
    assert.ok(listLen !== undefined, "the SIR has `list_len` (IR-043)");
    assert.ok(indexGet !== undefined, "the SIR has `index_get` (IR-009)");
    assert.equal(listLen?.resultType, "int", "`list_len` gives an int to compare");
    assert.equal(indexGet?.resultType, "T", "`index_get` gives the element itself, not an Option");
    assert.equal(listLen?.mayCarryEffect, false, "`list_len` reads nothing a pass must keep");
    assert.equal(indexGet?.effectKind, "trap", "`index_get` traps out of bounds - so it must be guarded");
  });

  await t.test("`[a, b]` lowers to a length check and two guarded element reads", () => {
    const result = lower(HEAD);
    const fn = fnOf(result, "head");
    const entry = blockOf(fn, "entry");
    assert.deepEqual(
      entry.map((instr) => instr.opcode),
      ["list_len", "const", "eq", "branch"],
      "the entry block reads the length, compares it, and branches on the comparison",
    );
    const [length, count, comparison, branch] = entry;
    assert.deepEqual(length?.operands, ["%xs"], "`list_len` reads the subject");
    assert.equal(length?.type, "int");
    assert.deepEqual(count?.operands, ["2"], "the pattern's length is the number of its elements");
    assert.equal(count?.type, "int");
    assert.equal(comparison?.opcode, "eq", "`eq` compares the length against the pattern's");
    assert.deepEqual(comparison?.operands, [`${length?.result ?? ""}`, "==", `${count?.result ?? ""}`]);
    assert.equal(comparison?.type, "bool");
    assert.equal(branch?.operands[0], comparison?.result, "the branch is on the comparison");

    /* The reads are in the block the length check guards, not in the block that tests it. */
    const targets = branch === undefined ? null : branchTargets(branch);
    assert.ok(targets !== null, "the branch names both of its targets");
    assert.equal(targets.then, "match.list", "the guarded block is the branch's then-target");
    assert.deepEqual(opcodesOf(fn, "match.list"), ["const", "index_get", "const", "index_get", "jump"]);
    const reads = blockOf(fn, "match.list").filter((instr) => instr.opcode === "index_get");
    assert.deepEqual(
      reads.map((instr) => instr.operands.join(" ")),
      ["%xs[%3]", "%xs[%5]"],
      "one `index_get` per element, in source order",
    );
    assert.equal(entry.some((instr) => instr.opcode === "index_get"), false, "no read before the check");
    assert.deepEqual(elementReads(fn).map((read) => read.label), ["match.list", "match.list"]);

    /* The arm is bound to the two element registers, and the module verifies. */
    const arm = blockOf(fn, "arm0");
    assert.deepEqual(
      arm.map((instr) => instr.opcode),
      ["add", "jump"],
      "`a + b` adds the two element registers",
    );
    assert.equal(arm[0]?.operands.join(" "), "%4 + %6", "`a` and `b` are the two element reads");
    assert.equal(result.verified, true);
  });

  await t.test("`for [a, b] in xs` lowers, and a mismatched element ends the loop with a panic", () => {
    const result = lower(TOTAL);
    const fn = fnOf(result, "total");
    /* The loop head is unchanged: `iter_next`, the `Option` tag, and a branch into the body. */
    assert.deepEqual(opcodesOf(fn, "for.head"), ["iter_next", "enum_tag", "const", "eq", "branch"]);
    /* The body checks the element's length before it reads an element. */
    assert.deepEqual(
      opcodesOf(fn, "for.body"),
      ["enum_payload", "list_len", "const", "eq", "branch"],
      "the element is read from the `Option`, then its length is checked",
    );
    const bodyBranch = blockOf(fn, "for.body").find((instr) => instr.opcode === "branch");
    const targets = bodyBranch === undefined ? null : branchTargets(bodyBranch);
    assert.ok(targets !== null, "the body's branch names both of its targets");
    assert.equal(targets.then, "for.bind", "the matching length goes on to the bindings");
    assert.equal(targets.otherwise, "for.nomatch", "a mismatched element has its own block");
    assert.deepEqual(
      opcodesOf(fn, "for.nomatch"),
      ["const", "panic"],
      "a `for` has no arm to fall through to, so a mismatched element panics",
    );
    assert.deepEqual(
      opcodesOf(fn, "for.bind"),
      ["const", "index_get", "const", "index_get", "add", "add", "copy", "jump"],
      "the elements are read once the length is known, then the body runs",
    );
    assert.equal(elementReads(fn).every((read) => read.label === "for.bind"), true, "no unguarded read");
    assert.equal(result.verified, true);
  });

  await t.test("an empty, nested or literal-element list pattern lowers", () => {
    /* `[]`: the length check alone, and a jump to the arm - no read at all. */
    const empty = lower(`fn f(xs: list[int]) -> int {
  return match xs {
    [] => 1,
    _ => 0,
  }
}
`);
    const emptyFn = fnOf(empty, "f");
    assert.deepEqual(opcodesOf(emptyFn, "entry"), ["list_len", "const", "eq", "branch"]);
    assert.equal(elementReads(emptyFn).length, 0, "an empty list pattern reads no element");
    assert.deepEqual(blockOf(emptyFn, "entry").find((instr) => instr.opcode === "const")?.operands, ["0"]);

    /* `[[a, b], c]`: the outer length is checked, its elements read, then the inner length. */
    const nested = lower(`fn f(xss: list[list[int]]) -> int {
  return match xss {
    [[a, b], c] => a + b + c,
    _ => 0,
  }
}
`);
    const nestedFn = fnOf(nested, "f");
    assert.deepEqual(
      opcodesOf(nestedFn, "entry"),
      ["list_len", "const", "eq", "branch"],
      "the outer length is checked first",
    );
    assert.deepEqual(
      opcodesOf(nestedFn, "match.list"),
      ["const", "index_get", "const", "index_get", "list_len", "const", "eq", "branch"],
      "the inner list pattern's length is checked in the block the outer check guards",
    );
    assert.equal(elementReads(nestedFn).length, 4, "two outer reads and two inner reads");
    assert.equal(nested.verified, true);

    /* `[1, b]`: an element that is itself a pattern is tested with `eq`, like any literal. */
    const literal = lower(`fn f(xs: list[int]) -> int {
  return match xs {
    [1, b] => b,
    _ => 0,
  }
}
`);
    const literalFn = fnOf(literal, "f");
    const guarded = blockOf(literalFn, "match.list");
    assert.deepEqual(
      guarded.map((instr) => instr.opcode),
      ["const", "index_get", "const", "index_get", "const", "eq", "branch"],
      "both elements are read, then the literal element is compared against its read value",
    );
    assert.equal(literal.verified, true);
  });

  await t.test("a list pattern inside a tuple, struct, `|` or guard pattern lowers", () => {
    const cases: readonly { name: string; source: string }[] = [
      {
        name: "tuple",
        source: `fn f(pair: Pair) -> int {
  return match pair {
    ([a, b], c) => a + b + c,
    _ => 0,
  }
}
`,
      },
      {
        name: "struct",
        source: `struct Bag { items: list[int] }
fn f(bag: Bag) -> int {
  return match bag {
    Bag { items: [a, b] } => a + b,
    _ => 0,
  }
}
`,
      },
      {
        name: "or",
        source: `fn f(xs: list[int]) -> int {
  return match xs {
    [a, b] | [b, a] => a,
    _ => 0,
  }
}
`,
      },
      {
        name: "at",
        source: `fn f(xs: list[int]) -> int {
  return match xs {
    whole @ [a, b] => a,
    _ => 0,
  }
}
`,
      },
      {
        name: "guard",
        source: `fn f(xs: list[int]) -> int {
  return match xs {
    [a, b] if a > b => a,
    _ => 0,
  }
}
`,
      },
    ];
    for (const { name, source } of cases) {
      const result = lower(source);
      const text = printModule(result.sir);
      assert.ok(text.includes("list_len"), `${name}: the list pattern's length is checked`);
      assert.ok(text.includes("index_get"), `${name}: the elements are read`);
      assert.equal(result.verified, true, `${name}: the module verifies`);
    }
  });

  await t.test("no list pattern reports SIR-LOWER-UNSUPPORTED", () => {
    const sources = [
      HEAD,
      TOTAL,
      readFixture("01-list-patterns"),
      `fn f(xs: list[int]) -> int {
  return match xs {
    [a] => a,
    [a, b] => a + b,
    other => 0,
  }
}
`,
      `fn f(xs: list[int]) -> int {
  return match xs {
    [_, _, _] => 1,
    _ => 0,
  }
}
`,
    ];
    for (const source of sources) {
      const result = lowerHirToSir(hirOf(source));
      const unsupported = result.diagnostics.filter((diagnostic) => diagnostic.code === "SIR-LOWER-UNSUPPORTED");
      assert.deepEqual(
        unsupported.map((diagnostic) => diagnostic.cause),
        [],
        "a list pattern lowers, and the flat test's safety net is never reached",
      );
      assert.equal(result.verified, true);
    }
  });

  await t.test("the output is deterministic", () => {
    for (const source of [HEAD, TOTAL, readFixture("01-list-patterns")]) {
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
      assert.ok(text.includes("list_len"), `${name}: the text names the list instruction`);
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
    const optimised = lowerAndOptimise(readFixture("01-list-patterns"));
    assert.deepEqual(optimised.diagnostics, [], "the pipeline reports no diagnostic");
    assert.equal(optimised.verified, true, "the optimised module verifies");
    const text = printModule(optimised.sir);
    /* `index_get` may trap and `list_len` reads the list, so no pass may remove the reads. */
    assert.ok(text.includes("index_get"), "the element reads survive the passes");
    assert.ok(text.includes("list_len"), "the length checks survive the passes");
  });
});
