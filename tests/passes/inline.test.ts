import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_INLINE_BUDGET,
  DEFAULT_INLINE_THRESHOLD,
  INLINE_DIAGNOSTIC_TITLES,
  INLINE_REASON_CODES,
  inlineModule,
  inlineSize,
  refusalReport,
  type InlineOptions,
  type InlineResult,
} from "../../src/passes/inline.js";
import { parseModule, printModule, type SirFunction, type SirInstr, type SirModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "inline");

/** The text of one fixture under tests/fixtures/inline, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse one fixture of tests/fixtures/inline. */
function parseFixture(name: string): SirModule {
  return parseModule(readFixture(name));
}

/** The options each fixture is run with: the default run unless the fixture needs a budget or an
 *  `@inline` name to show the behaviour it is there for. */
const FIXTURE_OPTIONS: Readonly<Record<string, InlineOptions>> = {
  "budget.sir": { budget: 4 },
  "always-inline.sir": { sizeThreshold: 3, alwaysInline: ["big"] },
};

/** Run the inliner over one fixture with the options it is documented with. */
function runFixture(name: string): InlineResult {
  return inlineModule(parseFixture(name), FIXTURE_OPTIONS[name] ?? {});
}

/** The verifier codes of a module, in the order the verifier returns them. */
function codesOf(module: SirModule): string[] {
  return verifyModule(module).map((d) => d.code);
}

/** One function of a module by name. */
function fnNamed(module: SirModule, name: string): SirFunction {
  const fn = module.functions.find((f) => f.name === name);
  assert.ok(fn !== undefined, `the module has no function ${name}`);
  return fn;
}

/** Every instruction of a function, block by block. */
function instructionsOf(fn: SirFunction): SirInstr[] {
  const out: SirInstr[] = [];
  for (const block of fn.blocks) out.push(...block.instructions);
  return out;
}

/** Every instruction of a module, function by function. */
function allInstructions(module: SirModule): SirInstr[] {
  const out: SirInstr[] = [];
  for (const fn of module.functions) out.push(...instructionsOf(fn));
  return out;
}

/** The block labels of a function, in order. */
function labelsOf(fn: SirFunction): string[] {
  return fn.blocks.map((block) => block.label);
}

/** Freeze a module and everything inside it, so a pass that mutates it throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/* ------------------------------------------------------------------ the acceptance test */

test("inline: inlining thresholds and the refusal report", () => {
  /* A small function is inlined: the call is gone and the body is there. */
  const small = inlineModule(parseFixture("small.sir"));
  const main = fnNamed(small.module, "main");
  assert.equal(small.inlined, 1);
  assert.equal(small.refused, 0);
  assert.equal(instructionsOf(main).some((instr) => instr.opcode === "call"), false, "the call is gone");
  assert.equal(instructionsOf(main).filter((instr) => instr.opcode === "add").length, 1, "the body is there");
  assert.equal(printModule(small.module), readFixture("small.expected.sir"));
  assert.deepEqual(codesOf(small.module), [], "the inlined module verifies");
  /* The callee itself is left alone, in place. */
  assert.equal(
    printModule({ functions: [fnNamed(small.module, "add2")] }),
    printModule({ functions: [fnNamed(parseFixture("small.sir"), "add2")] }),
  );

  /* A recursive function is refused, with the reason and a code that names it. */
  const recursive = inlineModule(parseFixture("recursive.sir"));
  assert.equal(recursive.inlined, 0);
  assert.equal(recursive.refused, 2, "the call inside `fact` and the call in `main`");
  for (const refusal of recursive.refusals) {
    assert.equal(refusal.reason, "recursive");
    assert.equal(refusal.code, "SIR-INLINE-RECURSIVE");
    assert.equal(refusal.title, "recursive callee");
    assert.equal(refusal.callee, "fact");
    assert.match(refusal.cause, /reaches itself/);
    assert.ok(refusal.fix.length > 0);
  }
  assert.deepEqual(
    recursive.refusals.map((r) => `${r.fn} ${r.block}[${r.index}]`),
    ["fact step[2]", "main entry[0]"],
  );
  assert.equal(printModule(recursive.module), readFixture("recursive.sir"), "a refused module is untouched");

  /* A function over the size threshold is refused, with the size it has and the threshold. */
  const large = inlineModule(parseFixture("large.sir"));
  assert.equal(large.inlined, 0);
  assert.equal(large.refused, 1);
  const tooLarge = large.refusals[0];
  assert.ok(tooLarge !== undefined);
  assert.equal(tooLarge.reason, "too-large");
  assert.equal(tooLarge.code, "SIR-INLINE-TOO-LARGE");
  assert.equal(tooLarge.title, "callee over the inline size threshold");
  assert.equal(tooLarge.cause, "The callee `big` has 13 instructions, over the size threshold of 12.");
  assert.equal(tooLarge.fn, "main");
  assert.equal(tooLarge.block, "entry");
  assert.equal(tooLarge.index, 0);

  /* The same callee is inlined when the threshold is raised: the threshold is what refused it. */
  const raised = inlineModule(parseFixture("large.sir"), { sizeThreshold: 13 });
  assert.equal(raised.inlined, 1);
  assert.equal(raised.refused, 0);

  /* The budget stops further inlining: one call is inlined, the rest are refused for budget. */
  const budget = inlineModule(parseFixture("budget.sir"), { budget: 4 });
  assert.equal(budget.inlined, 1);
  assert.equal(budget.refused, 2);
  assert.equal(budget.instructionsAdded, 3);
  assert.equal(budget.budgetRemaining, 1);
  assert.deepEqual(
    budget.refusals.map((r) => r.reason),
    ["budget", "budget"],
  );
  assert.deepEqual(
    budget.refusals.map((r) => r.code),
    ["SIR-INLINE-BUDGET", "SIR-INLINE-BUDGET"],
  );
  assert.equal(
    budget.refusals[0]?.cause,
    "The callee `small` needs 3 instructions and 1 instruction of the budget of 4 remain.",
  );
  assert.equal(budget.refusals[1]?.cause, "The inline budget of 4 instructions is spent.");
  /* Two calls survive in `main`; the module still verifies. */
  assert.equal(allInstructions(budget.module).filter((instr) => instr.opcode === "call").length, 2);
  assert.equal(printModule(budget.module), readFixture("budget.expected.sir"));
  assert.deepEqual(codesOf(budget.module), []);

  /* The refusal report names every refusal, in order, one line each. */
  const report = refusalReport(budget);
  assert.equal(report.trimEnd().split("\n").length, 2);
  assert.match(report, /^SIR-INLINE-BUDGET: main inl0\.cont\[0\]: The callee `small` needs 3 instructions/);
  assert.equal(refusalReport(small), "", "a run that refused nothing reports nothing");
});

/* ------------------------------------------------------------------ the fixtures */

test("inline: a small callee is spliced with its registers and labels renamed", () => {
  const result = runFixture("small.sir");
  const main = fnNamed(result.module, "main");
  /* `main` had %0 and %1, so the callee's %0 becomes %2 - the next free numeric temporary. */
  assert.deepEqual(labelsOf(main), ["entry", "inl0.entry", "inl0.cont"]);
  assert.equal(printModule(result.module), readFixture("small.expected.sir"));
  /* The call's destination is defined by the copy the return turned into. */
  const copy = instructionsOf(main).find((instr) => instr.opcode === "copy");
  assert.deepEqual(copy, { opcode: "copy", result: "%1", operands: ["%2"], type: "int" });
  assert.deepEqual(codesOf(result.module), []);
});

test("inline: a callee with a loop keeps its blocks, renamed, and verifies", () => {
  const input = parseFixture("loop.sir");
  const result = runFixture("loop.sir");
  const main = fnNamed(result.module, "main");
  assert.equal(result.inlined, 1);
  assert.deepEqual(labelsOf(main), ["entry", "inl0.entry", "inl0.loop", "inl0.body", "inl0.exit", "inl0.cont"]);
  /* The callee's phi entries name the renamed blocks, not the old ones. */
  const phis = instructionsOf(main).filter((instr) => instr.opcode === "phi");
  assert.equal(phis.length, 2);
  assert.match(phis[0]?.operands.join(" ") ?? "", /^\[inl0\.entry: %\d+, inl0\.body: %\d+\]$/);
  assert.equal(printModule(result.module), readFixture("loop.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
  /* The callee is still there, unchanged. */
  assert.equal(printModule({ functions: [fnNamed(result.module, "sum")] }), printModule({ functions: [fnNamed(input, "sum")] }));
});

test("inline: a callee with two returns merges them in a phi", () => {
  const result = runFixture("multi-return.sir");
  const main = fnNamed(result.module, "main");
  assert.equal(result.inlined, 1);
  assert.equal(result.instructionsAdded, 4, "the whole callee body is the cost");
  assert.deepEqual(labelsOf(main), ["entry", "inl0.entry", "inl0.less", "inl0.more", "inl0.merge", "inl0.cont"]);
  const phi = instructionsOf(main).find((instr) => instr.opcode === "phi");
  assert.ok(phi !== undefined);
  assert.equal(phi.result, "%1", "the merge phi defines the call's destination, once");
  assert.equal(phi.operands.join(" "), "[inl0.less: %x, inl0.more: %0]");
  assert.equal(phi.type, "int");
  /* Each returning block jumps to the merge; the merge jumps to the continuation. */
  const less = main.blocks.find((block) => block.label === "inl0.less");
  assert.equal(less?.instructions[0]?.opcode, "jump");
  assert.equal(less?.instructions[0]?.operands.join(" "), "inl0.merge");
  assert.equal(printModule(result.module), readFixture("multi-return.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("inline: a phi that named the split block names the continuation instead", () => {
  const result = runFixture("phi-predecessor.sir");
  const main = fnNamed(result.module, "main");
  const loop = main.blocks.find((block) => block.label === "loop");
  assert.ok(loop !== undefined);
  const phis = loop.instructions.filter((instr) => instr.opcode === "phi");
  assert.equal(phis.length, 2);
  for (const phi of phis) {
    assert.equal(phi.operands.join(" ").includes("latch"), false, "no phi entry names the split block any more");
    assert.equal(phi.operands.join(" ").includes("inl0.cont"), true);
  }
  /* The branch that *targets* the split block still targets it: jumping to `latch` still calls. */
  const branch = loop.instructions.find((instr) => instr.opcode === "branch");
  assert.equal(branch?.operands.join(" "), "%6 ? latch");
  assert.equal(printModule(result.module), readFixture("phi-predecessor.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("inline: a call inside the spliced body is inlined too", () => {
  const result = runFixture("nested.sir");
  assert.equal(result.inlined, 2, "`mid` inlines `leaf`, then `main` inlines the grown `mid`");
  assert.deepEqual(
    result.sites.map((site) => `${site.fn} ${site.callee} ${site.size}`),
    ["mid leaf 3", "main mid 8"],
  );
  assert.equal(result.instructionsAdded, 11, "the budget counts both inlines");
  assert.equal(result.budgetRemaining, DEFAULT_INLINE_BUDGET - 11);
  assert.equal(allInstructions(result.module).filter((instr) => instr.opcode === "call").length, 0);
  assert.equal(printModule(result.module), readFixture("nested.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("inline: a callee the module does not define is refused as no-body", () => {
  const result = runFixture("no-body.sir");
  assert.equal(result.inlined, 1);
  assert.equal(result.refused, 1);
  const refusal = result.refusals[0];
  assert.ok(refusal !== undefined);
  assert.equal(refusal.reason, "no-body");
  assert.equal(refusal.code, "SIR-INLINE-NO-BODY");
  assert.equal(refusal.callee, "ext");
  assert.equal(refusal.cause, "The call names `%ext`, and the module defines no function of that name.");
  assert.equal(printModule(result.module), readFixture("no-body.expected.sir"));
  assert.deepEqual(codesOf(result.module), []);
});

test("inline: a named register of the callee becomes a fresh named register", () => {
  const result = runFixture("no-body.sir");
  const main = fnNamed(result.module, "main");
  assert.equal(instructionsOf(main).some((instr) => instr.result === "%_inl0_sum"), true);
  assert.equal(allInstructions(result.module).some((instr) => instr.result === "%sum"), true, "the callee keeps its own");
});

test("inline: a callee over the threshold is inlined when it is named in alwaysInline", () => {
  const refused = inlineModule(parseFixture("always-inline.sir"), { sizeThreshold: 3 });
  assert.equal(refused.inlined, 0);
  assert.equal(refused.refusals[0]?.reason, "too-large");

  const inlined = runFixture("always-inline.sir");
  assert.equal(inlined.inlined, 1);
  assert.equal(inlined.refused, 0);
  assert.equal(inlined.instructionsAdded, 5);
  assert.equal(printModule(inlined.module), readFixture("always-inline.expected.sir"));
  assert.deepEqual(codesOf(inlined.module), []);

  /* The budget still applies to an @inline callee. */
  const broke = inlineModule(parseFixture("always-inline.sir"), {
    sizeThreshold: 3,
    alwaysInline: ["big"],
    budget: 4,
  });
  assert.equal(broke.inlined, 0);
  assert.equal(broke.refusals[0]?.reason, "budget");
});

/* ------------------------------------------------------------------ the checks */

test("inline: the threshold is a boundary, and the default is the documented one", () => {
  const large = parseFixture("large.sir");
  assert.equal(inlineSize(fnNamed(large, "big")), 13, "the size measure is the instruction count of the callee");
  assert.equal(inlineModule(large, { sizeThreshold: 12 }).inlined, 0, "13 instructions over a threshold of 12");
  assert.equal(inlineModule(large, { sizeThreshold: 13 }).inlined, 1, "13 instructions at a threshold of 13");
  assert.equal(DEFAULT_INLINE_THRESHOLD, 12);
  assert.equal(DEFAULT_INLINE_BUDGET, 64);
});

test("inline: a budget of zero inlines nothing and refuses every call", () => {
  const result = inlineModule(parseFixture("budget.sir"), { budget: 0 });
  assert.equal(result.inlined, 0);
  assert.equal(result.refused, 3);
  assert.deepEqual(
    result.refusals.map((r) => r.reason),
    ["budget", "budget", "budget"],
  );
  assert.equal(result.instructionsAdded, 0);
  assert.equal(result.budgetRemaining, 0);
  assert.equal(printModule(result.module), readFixture("budget.sir"));
});

test("inline: the budget is sticky once one callee is refused for it", () => {
  const module = parseModule(`fn big2(%a: int) -> int {
  entry:
      const %0 = 1 : int
      add %1 = %a + %0 : int
      return %1
}
fn tiny(%a: int) -> int {
  entry:
      return %a
}
fn main(%x: int) -> int {
  entry:
      call %0 = %big2(%x) : int
      call %1 = %tiny(%0) : int
      return %1
}
`);
  /* `big2` costs 3 and `tiny` costs 1: a budget of 2 cannot pay for `big2`, and the pass stops
   * there rather than paying for the cheaper `tiny` behind it. */
  const result = inlineModule(module, { budget: 2 });
  assert.equal(result.inlined, 0);
  assert.deepEqual(
    result.refusals.map((r) => `${r.callee}:${r.reason}`),
    ["big2:budget", "tiny:budget"],
  );
});

test("inline: the checks run in a fixed order, so one call reports one reason", () => {
  /* `fact` is both recursive and, at a threshold of 0, too large: recursive wins. */
  const recursive = inlineModule(parseFixture("recursive.sir"), { sizeThreshold: 0 });
  assert.deepEqual(
    recursive.refusals.map((r) => r.reason),
    ["recursive", "recursive"],
  );
  /* Every reason has a code, and every code a title. */
  for (const [reason, code] of Object.entries(INLINE_REASON_CODES)) {
    assert.ok(INLINE_DIAGNOSTIC_TITLES[code].length > 0, `no title for ${reason}`);
  }
});

test("inline: a callee that never returns, or returns no value, is refused", () => {
  const neverReturns = parseModule(`fn spin(%a: int) -> int {
  entry:
      jump entry
}
fn main(%x: int) -> int {
  entry:
      call %0 = %spin(%x) : int
      return %0
}
`);
  const spin = inlineModule(neverReturns);
  assert.equal(spin.inlined, 0);
  assert.equal(spin.refusals[0]?.reason, "no-return");
  assert.equal(spin.refusals[0]?.code, "SIR-INLINE-NO-RETURN");

  const noValue = parseModule(`fn unit(%a: int) -> int {
  entry:
      return
}
fn main(%x: int) -> int {
  entry:
      call %0 = %unit(%x) : int
      return %0
}
`);
  const unit = inlineModule(noValue);
  assert.equal(unit.inlined, 0);
  assert.equal(unit.refusals[0]?.reason, "no-result");
  assert.equal(unit.refusals[0]?.code, "SIR-INLINE-NO-RESULT");
});

test("inline: a call with the wrong number of arguments is refused as arity", () => {
  const module = parseModule(`fn two(%a: int, %b: int) -> int {
  entry:
      add %0 = %a + %b : int
      return %0
}
fn main(%x: int) -> int {
  entry:
      call %0 = %two(%x) : int
      return %0
}
`);
  const result = inlineModule(module);
  assert.equal(result.inlined, 0);
  assert.equal(result.refusals[0]?.reason, "arity");
  assert.equal(result.refusals[0]?.code, "SIR-INLINE-ARITY");
  assert.equal(
    result.refusals[0]?.cause,
    "The call passes 1 argument and the callee `two` declares 2 parameters.",
  );
});

test("inline: an indirect call is not a candidate, and is not reported either", () => {
  const module = parseModule(`fn main(%x: int) -> int {
  entry:
      call_indirect %0 = %c(%x) : int
      call %1 = %ext(%x) : int
      return %1
}
`);
  const result = inlineModule(module);
  /* Only the direct `call` is a candidate; `call_indirect` is never one. */
  assert.equal(result.refusals.length, 1);
  assert.equal(result.refusals[0]?.index, 1);
  assert.equal(instructionsOf(fnNamed(result.module, "main"))[0]?.opcode, "call_indirect");
});

test("inline: a module with an anonymous function is inlined the same way", () => {
  const module = parseModule(`fn zero() -> int {
  entry:
      const %0 = 7 : int
      return %0
}
entry:
    call %0 = %zero() : int
    return %0
`);
  const result = inlineModule(module);
  assert.equal(result.inlined, 1);
  assert.equal(result.sites[0]?.fn, null, "the caller has no name");
  assert.deepEqual(codesOf(result.module), []);
  assert.equal(allInstructions(result.module).filter((instr) => instr.opcode === "call").length, 0);
});

/* ------------------------------------------------------------------ purity and determinism */

test("inline: the pass is pure and deterministic", () => {
  const input = deepFreeze(parseFixture("nested.sir"));
  const first = inlineModule(input);
  const second = inlineModule(input);
  assert.equal(printModule(first.module), printModule(second.module), "same input, same module");
  assert.deepEqual(first, second, "same input, same report");
  assert.equal(printModule(input), readFixture("nested.sir"), "the input is untouched");

  /* The options are read, never kept: a second run with other options is unaffected by the first. */
  const tight = inlineModule(input, { budget: 4 });
  const loose = inlineModule(input);
  assert.equal(tight.inlined, 1);
  assert.equal(loose.inlined, 2);
});

test("inline: every fixture of the inline corpus verifies before and after the pass", () => {
  for (const name of [
    "small.sir",
    "recursive.sir",
    "large.sir",
    "budget.sir",
    "multi-return.sir",
    "loop.sir",
    "phi-predecessor.sir",
    "nested.sir",
    "no-body.sir",
    "always-inline.sir",
  ]) {
    assert.deepEqual(codesOf(parseFixture(name)), [], `${name} verifies before the pass`);
    assert.deepEqual(codesOf(runFixture(name).module), [], `${name} verifies after the pass`);
  }
});

test("inline: the counts of a run add up", () => {
  const result: InlineResult = inlineModule(parseFixture("nested.sir"));
  assert.equal(result.inlined, result.sites.length);
  assert.equal(result.refused, result.refusals.length);
  assert.equal(
    result.instructionsAdded,
    result.sites.reduce((sum, site) => sum + site.size, 0),
  );
  assert.equal(result.budgetRemaining, result.budget - result.instructionsAdded);
});
