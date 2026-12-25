/** GAP-1 acceptance test — the HIR to SIR lowering (PASS-017).
 *
 * The lowering is the link the pipeline was missing: `src/sir/lower.ts` turns a typed HIR
 * module into a SIR module that `verifyModule` accepts, and `lowerAndOptimise` then runs the
 * existing SIR passes over it, re-verifying after each.
 *
 * The acceptance test is the one named `hir to sir: lowering and verification`. Its sections:
 *
 *   1. a small function lowers to SIR that verifies;
 *   2. an if/else lowers to blocks with a branch and a jump;
 *   3. the optimised SIR still verifies, and every pass that ran reported a verifying module;
 *   4. the output is deterministic: two runs print byte-identical text;
 *   5. the fixtures of `tests/fixtures/sir-lower/` lower with no diagnostic and verify, and the
 *      two snapshots (`01-basic.sir`, `02-if-else.sir`) match the lowered text exactly;
 *   6. the text form round-trips: `parseModule(printModule(m))` prints the same module and
 *      verifies;
 *   7. what the lowering cannot lower is reported (`SIR-LOWER-*`), never dropped silently;
 *   8. a module that does not verify is reported (`SIR-LOWER-VERIFY-FAILED`, with the
 *      verifier's code) and `verified` is false - the lowering never returns an unverifiable
 *      module without a diagnostic.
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
import {
  LOWER_DIAGNOSTIC_RECORDS,
  PASS_NAMES,
  lowerAndOptimise,
  lowerHirToSir,
  type LowerResult,
  type OptimiseResult,
  type PassName,
} from "../../src/sir/lower.js";
import { blockByLabel, parseModule, printModule, type SirFunction, type SirModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/sir, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir-lower");

const FIXTURE_NAMES = [
  "01-basic",
  "02-if-else",
  "03-loop",
  "04-match",
  "05-optimise",
  "06-struct-enum",
];

/** The fixtures whose lowered text is pinned in a `.sir` file next to them. */
const SNAPSHOTS = ["01-basic", "02-if-else"];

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

/** The blocks of a named function of a module. */
function fnOf(module: SirModule, name: string): SirFunction {
  const fn = module.functions.find((candidate) => candidate.name === name);
  assert.ok(fn !== undefined, `the module has a function \`${name}\``);
  return fn;
}

/** The opcodes of one block, in order. */
function opcodesOf(fn: SirFunction, label: string): string[] {
  const block = blockByLabel(fn, label);
  assert.ok(block !== undefined, `the function \`${fn.name ?? "?"}\` has a block \`${label}\``);
  return block.instructions.map((instr) => instr.opcode);
}

const ADD = `fn add(a: int, b: int) -> int {
  let sum = a + b
  return sum
}
`;

const IF_ELSE = `fn bigger(a: int, b: int) -> int {
  if a > b {
    return a
  } else {
    return b
  }
}
`;

const OPTIMISE = `fn square(n: int) -> int {
  return n * n
}

fn sum_squares(n: int) -> int {
  let mut total = 0
  let mut i = 0
  while i < n {
    total += square(i)
    i += 1
  }
  let constant = 2 + 3
  return total + constant
}
`;

test("hir to sir: lowering and verification", async (t) => {
  await t.test("a small function lowers to SIR that verifies", () => {
    const { sir } = lower(ADD);
    assert.equal(sir.functions.length, 1);
    const fn = fnOf(sir, "add");
    assert.deepEqual(
      fn.params.map((param) => [param.name, param.type]),
      [
        ["%a", "int"],
        ["%b", "int"],
      ],
    );
    assert.equal(fn.result, "int");
    /* One entry block, terminated by the return. */
    assert.equal(fn.blocks.length, 1);
    assert.equal(fn.blocks[0]?.label, "entry");
    assert.deepEqual(opcodesOf(fn, "entry"), ["add", "return"]);
    const add = fn.blocks[0]?.instructions[0];
    assert.equal(add?.result, "%0");
    assert.deepEqual(add?.operands, ["%a", "+", "%b"]);
    assert.equal(add?.type, "int");
    /* The let is the value's own temporary: no extra instruction for it. */
    const ret = fn.blocks[0]?.instructions[1];
    assert.equal(ret?.opcode, "return");
    assert.deepEqual(ret?.operands, ["%0"]);
  });

  await t.test("a literal, a call and a module init lower to instructions", () => {
    const { sir } = lower(`let answer = 42

fn twice(n: int) -> int {
  return n * 2
}

fn main() -> int {
  let a = twice(21)
  return a + answer
}
`);
    /* The module's top-level statement becomes the init function, emitted last. */
    assert.deepEqual(
      sir.functions.map((fn) => fn.name),
      ["twice", "main", "__init"],
    );
    const main = fnOf(sir, "main");
    assert.ok(opcodesOf(main, "entry").includes("call"));
    const call = main.blocks[0]?.instructions.find((instr) => instr.opcode === "call");
    assert.deepEqual(call?.operands, ["twice(%0)"]);
    assert.equal(call?.type, "int");
    const init = fnOf(sir, "__init");
    /* The immutable `let` is the value's own temporary, and the init ends in a bare return. */
    assert.deepEqual(opcodesOf(init, "entry"), ["const", "return"]);
    assert.deepEqual(init.blocks[0]?.instructions[1]?.operands, []);
  });

  await t.test("an if/else lowers to blocks with a branch and a jump", () => {
    const { sir } = lower(IF_ELSE);
    const fn = fnOf(sir, "bigger");
    assert.deepEqual(
      fn.blocks.map((block) => block.label),
      ["entry", "then", "else"],
    );
    /* entry compares, then branches to the two arm blocks. */
    const entry = opcodesOf(fn, "entry");
    assert.deepEqual(entry.slice(-1), ["branch"]);
    assert.ok(entry.includes("cmp"));
    const branch = fn.blocks[0]?.instructions.at(-1);
    assert.deepEqual(branch?.operands, ["%0", "?", "then"]);
    assert.equal(branch?.type, "else");
    /* Each arm ends in its own terminator. */
    assert.deepEqual(opcodesOf(fn, "then"), ["return"]);
    assert.deepEqual(opcodesOf(fn, "else"), ["return"]);
  });

  await t.test("an if expression lowers to a phi in a join block", () => {
    const { sir } = lower(`fn label(n: int) -> string {
  let name = if n > 10 { "big" } else { "small" }
  return name
}
`);
    const fn = fnOf(sir, "label");
    assert.deepEqual(
      fn.blocks.map((block) => block.label),
      ["entry", "if.then", "if.else", "if.join"],
    );
    assert.deepEqual(opcodesOf(fn, "if.then"), ["const", "jump"]);
    assert.deepEqual(opcodesOf(fn, "if.else"), ["const", "jump"]);
    assert.deepEqual(opcodesOf(fn, "if.join"), ["phi", "return"]);
    const phi = fn.blocks[3]?.instructions[0];
    assert.equal(phi?.opcode, "phi");
    assert.deepEqual(phi?.operands, ["[if.then: %2, if.else: %3]"]);
    assert.equal(phi?.type, "string");
  });

  await t.test("a while loop lowers to a head, a body and an exit", () => {
    const { sir } = lower(`fn count_down(n: int) -> int {
  let mut left = n
  while left > 0 {
    left -= 1
  }
  return left
}
`);
    const fn = fnOf(sir, "count_down");
    assert.deepEqual(
      fn.blocks.map((block) => block.label),
      ["entry", "while.head", "while.body", "while.exit"],
    );
    /* The mutable local is a named register: the loop carries it without a phi. */
    const entry = fn.blocks[0]?.instructions ?? [];
    assert.ok(entry.some((instr) => instr.opcode === "copy" && instr.result === "%left"));
    assert.deepEqual(opcodesOf(fn, "while.head").slice(-1), ["branch"]);
    assert.deepEqual(opcodesOf(fn, "while.body").slice(-1), ["jump"]);
    assert.ok(opcodesOf(fn, "while.body").includes("sub"));
  });

  await t.test("the optimised SIR still verifies", () => {
    const result: OptimiseResult = lowerAndOptimise(OPTIMISE);
    assert.deepEqual(result.diagnostics, [], "the pipeline reports no diagnostic");
    assert.equal(result.verified, true, "the optimised module verifies");
    assert.deepEqual(verifyModule(result.sir), [], "verifyModule agrees");
    /* Every pass ran, in the documented order, and each of them verified. */
    assert.deepEqual(
      result.passes.map((run) => run.pass),
      [...PASS_NAMES],
    );
    for (const run of result.passes) {
      assert.equal(run.verified, true, `the module after \`${run.pass}\` verifies`);
      assert.deepEqual(run.diagnostics, [], `\`${run.pass}\` reports no verification failure`);
    }
    /* The passes had something to do: constants fold, the loop hoists, the call inlines. */
    const changed = new Set(result.passes.filter((run) => run.changed).map((run) => run.pass));
    assert.ok(changed.has("const-fold"), "constant folding changed the module");
    assert.ok(changed.has("inline"), "the inliner changed the module");
    assert.ok(changed.has("loop-opt"), "the loop optimiser changed the module");
    /* The call to `square` was inlined into its caller. */
    const caller = fnOf(result.sir, "sum_squares");
    const labels = caller.blocks.map((block) => block.label);
    assert.ok(labels.some((label) => label.startsWith("inl0.")), "the call was inlined");
  });

  await t.test("the passes can be selected, and the input can be a HIR module", () => {
    const passes: readonly PassName[] = ["const-fold", "dce"];
    const fromSource = lowerAndOptimise(OPTIMISE, { passes });
    assert.deepEqual(
      fromSource.passes.map((run) => run.pass),
      ["const-fold", "dce"],
    );
    assert.equal(fromSource.verified, true);
    /* The same program as a HIR module gives the same module, byte for byte. */
    const fromHir = lowerAndOptimise(hirOf(OPTIMISE), { passes });
    assert.equal(printModule(fromHir.sir), printModule(fromSource.sir));
    /* With no pass selected the module is the lowering's own output. */
    const none = lowerAndOptimise(OPTIMISE, { passes: [] });
    assert.deepEqual(none.passes, []);
    assert.equal(printModule(none.sir), printModule(lowerHirToSir(hirOf(OPTIMISE)).sir));
  });

  await t.test("the output is deterministic (byte-identical twice)", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFixture(name);
      const first = printModule(lowerHirToSir(hirOf(source)).sir);
      const second = printModule(lowerHirToSir(hirOf(source)).sir);
      assert.equal(first, second, `${name}: two lowerings print the same text`);
      /* The HIR is not mutated by the lowering: lowering the same module twice agrees too. */
      const hir = hirOf(source);
      assert.equal(
        printModule(lowerHirToSir(hir).sir),
        printModule(lowerHirToSir(hir).sir),
        `${name}: lowering one HIR module twice agrees`,
      );
      /* The optimised module is deterministic too. */
      assert.equal(
        printModule(lowerAndOptimise(source).sir),
        printModule(lowerAndOptimise(source).sir),
        `${name}: two pipeline runs print the same text`,
      );
    }
  });

  await t.test("the fixtures lower with no diagnostic and verify", () => {
    const files = readdirSync(FIXTURES)
      .filter((file) => file.endsWith(".setu"))
      .sort();
    assert.deepEqual(
      files,
      FIXTURE_NAMES.map((name) => `${name}.setu`),
      "the fixture inventory is the one this test names",
    );
    for (const name of FIXTURE_NAMES) {
      const source = readFixture(name);
      const result = lowerHirToSir(hirOf(source));
      assert.deepEqual(result.diagnostics, [], `${name}: no diagnostic`);
      assert.equal(result.verified, true, `${name}: the module verifies`);
      assert.ok(result.sir.functions.length > 0, `${name}: it lowered to at least one function`);
      const optimised = lowerAndOptimise(source);
      assert.deepEqual(optimised.diagnostics, [], `${name}: the pipeline reports no diagnostic`);
      assert.equal(optimised.verified, true, `${name}: the optimised module verifies`);
    }
  });

  await t.test("the snapshot fixtures match the lowered text", () => {
    for (const name of SNAPSHOTS) {
      const expected = readFileSync(join(FIXTURES, `${name}.sir`), "utf8");
      const actual = printModule(lowerHirToSir(hirOf(readFixture(name))).sir);
      assert.equal(actual, expected, `${name}.sir is the lowered text`);
    }
  });

  await t.test("the text form round-trips and still verifies", () => {
    for (const name of FIXTURE_NAMES) {
      const sir = lowerHirToSir(hirOf(readFixture(name))).sir;
      const text = printModule(sir);
      const again = parseModule(text);
      assert.equal(printModule(again), text, `${name}: the printed text parses back to the same text`);
      assert.deepEqual(verifyModule(again), [], `${name}: the parsed module verifies`);
    }
  });

  await t.test("what the lowering cannot lower is reported, not dropped silently", () => {
    /* A lambda has no SIR instruction yet: the diagnostic says so. */
    const lambda = lowerHirToSir(
      hirOf(`fn main() -> int {
  let f = fn(x: int) { x + 1 }
  return 0
}
`),
    );
    const codes = lambda.diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(codes.includes("SIR-LOWER-UNSUPPORTED"), "the lambda is reported");
    assert.equal(lambda.verified, true, "the rest of the module still lowers and verifies");
    const record = LOWER_DIAGNOSTIC_RECORDS["SIR-LOWER-UNSUPPORTED"];
    for (const diagnostic of lambda.diagnostics) {
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.fix, record.fix);
      assert.equal(diagnostic.fn, "main");
      assert.ok(diagnostic.span !== null, "the diagnostic carries the span of the construct");
    }

    /* A pattern that names an enum the module does not declare is reported. */
    const unknown = lowerHirToSir(
      hirOf(`fn main() -> int {
  let v = match 1 {
    Nope.Nada => 1
    _ => 2
  }
  return v
}
`),
    );
    assert.deepEqual(
      unknown.diagnostics.map((diagnostic) => diagnostic.code),
      ["SIR-LOWER-UNKNOWN-VARIANT"],
    );
    assert.equal(unknown.verified, true);

    /* A source that does not parse gives frontend diagnostics and an empty module. */
    const broken = lowerAndOptimise("fn main( { }\n");
    assert.ok(broken.diagnostics.length > 0, "the parse failure is reported");
    assert.ok(broken.diagnostics.every((diagnostic) => diagnostic.code === "SIR-LOWER-FRONTEND"));
    assert.deepEqual(broken.sir.functions, []);
    assert.deepEqual(broken.passes, []);
  });

  await t.test("a module that does not verify is reported, never returned silently", () => {
    /* `if 1` branches on an `int`: the verifier rejects it (SIR-E004) and the lowering passes
     * that rejection on as its own diagnostic with the verifier's code. */
    const result = lowerHirToSir(
      hirOf(`fn main() -> int {
  if 1 {
    return 0
  } else {
    return 1
  }
}
`),
    );
    assert.equal(result.verified, false, "the module does not verify");
    const failures = result.diagnostics.filter((diagnostic) => diagnostic.code === "SIR-LOWER-VERIFY-FAILED");
    assert.ok(failures.length > 0, "the verification failure is reported");
    assert.ok(
      failures.some((diagnostic) => diagnostic.sirCode === "SIR-E004"),
      "the diagnostic names the verifier's code",
    );
    for (const failure of failures) {
      assert.equal(failure.title, LOWER_DIAGNOSTIC_RECORDS["SIR-LOWER-VERIFY-FAILED"].title);
      assert.ok(failure.cause.includes("SIR-E004"), "the cause carries the SIR code");
      assert.equal(failure.fn, "main");
    }
    assert.ok(verifyModule(result.sir).length > 0, "verifyModule reports the same failure");

    /* The pipeline does not optimise a module that does not verify. */
    const pipeline = lowerAndOptimise(`fn main() -> int {
  if 1 {
    return 0
  } else {
    return 1
  }
}
`);
    assert.equal(pipeline.verified, false);
    assert.deepEqual(pipeline.passes, []);
    assert.ok(pipeline.diagnostics.some((diagnostic) => diagnostic.code === "SIR-LOWER-VERIFY-FAILED"));

    /* With verification switched off the module is handed back without the diagnostic - the
     * one documented way to get an unverified module from this pass. */
    const unverified = lowerHirToSir(
      hirOf(`fn main() -> int {
  if 1 {
    return 0
  } else {
    return 1
  }
}
`),
      { verify: false },
    );
    assert.equal(unverified.verified, true, "no verification ran");
    assert.deepEqual(unverified.diagnostics, []);
    assert.ok(verifyModule(unverified.sir).length > 0, "and the module really does not verify");
  });

  await t.test("the pipeline exposes its pass list", () => {
    assert.deepEqual(
      [...PASS_NAMES],
      ["const-fold", "cse", "dce", "drop", "match-lower", "escape", "loop-opt", "inline"],
    );
  });
});
