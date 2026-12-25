/** WP-105 acceptance test — the cost model in the compiler and its report.
 *
 * Plan: WP-105 ("Cost model in the compiler and the report"), AGT-0058 / perf-agent ("Owns the
 * cost model and the per-target performance ratios"), RES-029 / cost-models.md ("Estimating
 * runtime cost per construct and reporting it in diagnostics").
 *
 * The modules under test are `src/costmodel/model.ts` (the weights, the per-instruction cost table,
 * `costOfFunction` and `costOfModule`) and `src/costmodel/report.ts` (the markdown report and the
 * JSON form). The model is defined over the SIR (`src/sir/text.ts`), so every case here is a SIR
 * module: the fixtures in `tests/fixtures/costmodel/` and a few modules written inline.
 *
 * Sections of the acceptance test:
 *   1. "cost model: instruction costs and the report" — the acceptance test itself: the cost
 *      table covers the 84 opcodes, a function with a loop costs more than a straight-line one
 *      even when the straight-line one has more instructions, the report lists the top functions,
 *      and the report is deterministic;
 *   2. the fixtures: every fixture parses as SIR and every fixture's report is the one the model
 *      gives for it;
 *   3. the instruction costs: one weight per class, the per-instruction table, and the weights
 *      as an option;
 *   4. loops: a counted loop, a loop whose trip count is not a constant, nested loops and the
 *      loop multiplier;
 *   5. the report: the markdown sections, the JSON form, the top-N cut and an empty module;
 *   6. the model is total: a malformed module still yields a report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  COST_CLASS,
  COST_REPORT_SCHEMA,
  COST_SHARE_PLACES,
  COST_WEIGHTS,
  DEFAULT_TOP_N,
  INSTRUCTION_COSTS,
  costOfFunction,
  costOfModule,
  instructionCost,
  resolveWeights,
  type CostClass,
  type CostWeights,
  type ModuleCost,
} from "../../src/costmodel/model.js";
import {
  costReportJson,
  formatCostWeights,
  formatLoopCost,
  formatShare,
  formatTripCount,
  renderCostReport,
  renderFunctionCost,
} from "../../src/costmodel/report.js";
import { SIR_OPCODES } from "../../src/sir/instructions.js";
import { parseModule, type SirModule } from "../../src/sir/text.js";

/** The compiled test runs from dist/tests/costmodel, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "costmodel");

/** Read one fixture and parse it as a SIR module. */
function fixture(name: string): SirModule {
  return parseModule(readFileSync(join(FIXTURES, `${name}.sir`), "utf8"));
}

/** The cost of a module written inline. */
function costOfText(text: string, topN?: number): ModuleCost {
  return costOfModule(parseModule(text), topN === undefined ? {} : { topN });
}

/** A straight-line function: three instructions, one block, no loop. */
const STRAIGHT = `fn straight(%a: int, %b: int) -> int {
  entry:
      add %0 = %a + %b : int
      mul %1 = %0 * %b : int
      return %1
}
`;

/** Two calls and a return. */
const TWO_CALLS = `fn f(%a: int) -> int {
  entry:
      call %0 = %g(%a) : int
      call %1 = %g(%0) : int
      return %1
}
`;

/** One call and a return. */
const ONE_CALL = `fn f(%a: int) -> int {
  entry:
      call %0 = %g(%a) : int
      return %0
}
`;

/** A counted loop: 100 iterations of a body that adds and increments. */
const COUNTED = `fn sum_to() -> int {
  entry:
      const %n = 100 : int
      const %one = 1 : int
      const %zero = 0 : int
      jump loop
  loop:
      phi %i = [entry: %zero, body: %next]
      phi %acc = [entry: %zero, body: %acc2]
      cmp %c = %i < %n : bool
      branch %c ? body : exit
  body:
      add %acc2 = %acc + %i : int
      add %next = %i + %one : int
      jump loop
  exit:
      return %acc
}
`;

/* ------------------------------------------------- 1. the acceptance test */

test("cost model: instruction costs and the report", () => {
  /* The per-instruction cost table covers every opcode of the SIR, and each cost is the weight of
     its class. */
  for (const opcode of SIR_OPCODES) {
    const cls: CostClass = COST_CLASS[opcode];
    assert.ok(cls in COST_WEIGHTS, `${opcode} is costed by a class that has a weight`);
    assert.equal(INSTRUCTION_COSTS[opcode], COST_WEIGHTS[cls], `${opcode} costs its class weight`);
  }
  assert.equal(Object.keys(INSTRUCTION_COSTS).length, SIR_OPCODES.length, "the table has 84 rows");
  /* The seven weights the work package names are the ones that separate the constructs. */
  assert.ok(COST_WEIGHTS.arithmetic < COST_WEIGHTS.call, "a call costs more than an add");
  assert.ok(COST_WEIGHTS.arithmetic < COST_WEIGHTS.allocation, "an allocation costs more than an add");
  assert.ok(COST_WEIGHTS.arithmetic < COST_WEIGHTS.index, "an index costs more than an add");
  assert.ok(COST_WEIGHTS.arithmetic < COST_WEIGHTS.field, "a field read costs more than an add");
  assert.ok(COST_WEIGHTS.arithmetic < COST_WEIGHTS.stringConcat, "a string concat costs more than an add");
  assert.ok(COST_WEIGHTS.loopBackEdge > 0, "a loop back edge is priced");
  assert.equal(COST_WEIGHTS.call, 10, "the default call weight");
  assert.equal(COST_WEIGHTS.allocation, 8, "the default allocation weight");
  assert.equal(COST_WEIGHTS.stringConcat, 5, "the default string-concat weight");
  assert.equal(COST_WEIGHTS.index, 2, "the default index weight");
  assert.equal(COST_WEIGHTS.field, 2, "the default field weight");
  assert.equal(COST_WEIGHTS.arithmetic, 1, "the default arithmetic weight");
  assert.equal(COST_WEIGHTS.loopBackEdge, 1, "the default loop back-edge weight");

  /* A function with a loop costs more than a straight-line one — and more than a straight-line one
     that has more instructions than it does, so the difference is the loop and not the size. */
  const straightFn = fixture("straight").functions[0];
  const loopFn = fixture("loop").functions[0];
  assert.ok(straightFn !== undefined && loopFn !== undefined, "the two fixtures hold a function");
  const straight = costOfFunction(straightFn);
  const loop = costOfFunction(loopFn);
  assert.equal(straight.loopCount, 0, "the straight-line function has no loop");
  assert.equal(loop.loopCount, 1, "the loop function has one loop");
  assert.ok(loop.staticCost > straight.staticCost, "the loop function is bigger code");
  assert.ok(loop.estimatedCost > straight.estimatedCost, "the loop function costs more to run");

  const module = costOfModule(fixture("module"));
  const byName = new Map(module.functions.map((fn) => [fn.name, fn]));
  const loopCost = byName.get("sum_to");
  const straightLong = byName.get("straight_long");
  assert.ok(loopCost !== undefined && straightLong !== undefined, "the module holds both functions");
  assert.ok(
    straightLong.instructions > loopCost.instructions,
    "the straight-line function has more instructions than the loop function",
  );
  assert.ok(
    straightLong.staticCost > loopCost.staticCost,
    "the straight-line function is the bigger static cost",
  );
  assert.ok(
    loopCost.estimatedCost > straightLong.estimatedCost,
    "the loop function is the more expensive one once the loop is counted",
  );
  /* The loop is the reason: its body is counted once per iteration. */
  const hot = loopCost.hotLoop;
  assert.ok(hot !== null, "the loop function reports its loop");
  assert.equal(hot.tripCount, 100, "the counted loop's trip count is read off the constant bound");
  assert.equal(hot.estimatedCost, hot.bodyCost * 100, "the loop costs its body times its trip count");
  assert.equal(
    loopCost.estimatedCost,
    loopCost.staticCost + hot.bodyCost * 99,
    "the estimated cost is the static cost with the loop body counted 99 more times",
  );

  /* The report lists the top functions, most expensive first, and the top loops. */
  assert.equal(module.functionCount, 4, "the module has four functions");
  assert.deepEqual(
    module.topFunctions.map((entry) => entry.name),
    ["sum_to", "straight_long", "grow", "straight"],
    "the top functions are the most expensive first, ties by module order",
  );
  assert.deepEqual(
    module.topFunctions.map((entry) => entry.rank),
    [1, 2, 3, 4],
    "the top functions are ranked from 1",
  );
  assert.equal(module.topFunctions[0]?.estimatedCost, loopCost.estimatedCost, "the top entry is sum_to's cost");
  assert.equal(module.topFunctions[0]?.index, 2, "the top entry points back at its function");
  const shares = module.topFunctions.reduce((sum, entry) => sum + entry.share, 0);
  assert.ok(Math.abs(shares - 1) < 0.01, "the shares add up to one");
  assert.equal(module.hotLoops[0]?.function, "sum_to", "the hottest loop is sum_to's");
  assert.equal(module.hotLoops[0]?.tripCount, 100, "the hottest loop reports its trip count");

  /* Deterministic: the same module gives the same report, twice, byte for byte. */
  const again = costOfModule(fixture("module"));
  assert.deepEqual(again, module, "two runs give the same report");
  assert.equal(renderCostReport(again), renderCostReport(module), "two renders give the same bytes");
  assert.equal(costReportJson(again), costReportJson(module), "two JSON forms give the same bytes");
  assert.equal(
    costReportJson(costOfText(COUNTED + STRAIGHT)),
    costReportJson(costOfText(COUNTED + STRAIGHT)),
    "a module written inline reports the same bytes twice",
  );
});

/* ------------------------------------------------------------- 2. fixtures */

test("cost model: every fixture parses as SIR and reports", () => {
  const names = ["straight", "loop", "nested", "unknown-trip", "tolerant", "module"];
  for (const name of names) {
    const module = fixture(name);
    assert.ok(module.functions.length >= 1, `${name}.sir holds a function`);
    const cost = costOfModule(module);
    assert.equal(cost.schema, COST_REPORT_SCHEMA, `${name}.sir reports the schema`);
    assert.equal(cost.functionCount, module.functions.length, `${name}.sir reports every function`);
    assert.ok(cost.staticCost > 0, `${name}.sir has a static cost`);
    assert.ok(renderCostReport(cost).startsWith("# Setu cost model report\n"), `${name}.sir renders`);
  }
  /* The two fixtures the acceptance test compares are the ones the model reads: the loop fixture
     is a counted loop over 100, the straight-line fixture has none. */
  assert.equal(costOfModule(fixture("loop")).hotLoops[0]?.tripCount, 100, "loop.sir counts to 100");
  assert.equal(costOfModule(fixture("straight")).loopCount, 0, "straight.sir has no loop");
  assert.equal(costOfModule(fixture("nested")).loopCount, 2, "nested.sir has two loops");
  assert.equal(costOfModule(fixture("unknown-trip")).hotLoops[0]?.tripCount, null, "unknown-trip.sir is unknown");
});

/* ------------------------------------------------- 3. the instruction costs */

test("cost model: the instruction costs come from one weight per class", () => {
  assert.equal(instructionCost("add"), COST_WEIGHTS.arithmetic, "add is arithmetic");
  assert.equal(instructionCost("call"), COST_WEIGHTS.call, "call is a call");
  assert.equal(instructionCost("alloc"), COST_WEIGHTS.allocation, "alloc is an allocation");
  assert.equal(instructionCost("index_get"), COST_WEIGHTS.index, "index_get is an index");
  assert.equal(instructionCost("field_get"), COST_WEIGHTS.field, "field_get is a field read");
  assert.equal(instructionCost("str_concat"), COST_WEIGHTS.stringConcat, "str_concat is a string concat");
  assert.equal(instructionCost("jump"), COST_WEIGHTS.control, "jump is control");
  assert.equal(instructionCost("llm_call"), COST_WEIGHTS.effect, "llm_call is an effect");

  /* The classes partition the opcode set: every opcode has one, and every class is used. */
  const used = new Set(Object.values(COST_CLASS));
  assert.deepEqual(
    [...used].sort(),
    ["allocation", "arithmetic", "call", "control", "effect", "field", "index", "stringConcat", "value"],
    "every class of the model costs at least one opcode",
  );
  for (const opcode of SIR_OPCODES) {
    assert.ok(COST_CLASS[opcode] !== undefined, `${opcode} has a class`);
  }

  /* The weights are an option: an override moves only the class it names. */
  const weights: CostWeights = resolveWeights({ call: 100 });
  assert.equal(weights.call, 100, "the overridden weight is used");
  assert.equal(weights.arithmetic, COST_WEIGHTS.arithmetic, "an absent weight keeps its default");
  assert.equal(resolveWeights(), COST_WEIGHTS, "no override is the default table");
  assert.equal(resolveWeights({}).call, COST_WEIGHTS.call, "an empty override is the default table");
  assert.equal(instructionCost("call", weights), 100, "instructionCost takes the weights");
  assert.equal(instructionCost("add", weights), COST_WEIGHTS.arithmetic, "the other classes are unchanged");

  /* A call is 10 and an add is 1: two calls and a return cost 21, two adds and a return cost 3. */
  const adds = costOfText(`fn f(%a: int) -> int {
  entry:
      add %0 = %a + %a : int
      add %1 = %0 + %a : int
      return %1
}
`);
  const calls = costOfText(TWO_CALLS);
  assert.equal(adds.staticCost, 3, "two adds and a return cost three");
  assert.equal(calls.staticCost, 21, "two calls and a return cost twenty-one");

  /* A weight equal to the default changes nothing; a raised call weight is what the report costs. */
  const sameWeights = costOfModule(parseModule(TWO_CALLS), { weights: { call: COST_WEIGHTS.call } });
  assert.equal(sameWeights.staticCost, calls.staticCost, "an explicit default weight changes nothing");
  const expensive = costOfModule(parseModule(ONE_CALL), { weights: { call: 1000 } });
  assert.equal(expensive.staticCost, 1001, "the overridden call weight is what the report costs");
  assert.deepEqual(expensive.weights, resolveWeights({ call: 1000 }), "the report carries the weights it used");
  assert.equal(expensive.weights.allocation, COST_WEIGHTS.allocation, "an absent override keeps its default");
});

/* --------------------------------------------------------------- 4. loops */

test("cost model: a counted loop, an unknown loop and nested loops", () => {
  /* The counted loop: the trip count is read off the constant bound, the initial value and the
     step, and the loop costs its body times that count. */
  const counted = costOfModule(fixture("loop"));
  const fn = counted.functions[0];
  assert.ok(fn !== undefined, "loop.sir has a function");
  assert.equal(fn.loopCount, 1, "one loop");
  const loop = fn.loops[0];
  assert.ok(loop !== undefined, "the loop is reported");
  assert.equal(loop.header, "loop", "the header is the block the back edge returns to");
  assert.equal(loop.depth, 1, "an outermost loop has depth 1");
  assert.deepEqual(loop.blocks, ["loop", "body"], "the loop is its header and its body");
  assert.deepEqual(
    loop.backEdges.map((edge) => `${edge.block}:${edge.opcode}`),
    ["body:jump"],
    "the back edge is body's jump",
  );
  assert.equal(loop.tripCount, 100, "the trip count is 100");
  assert.equal(loop.bodyCost, 8, "one iteration costs the header and the body, back edge included");
  assert.equal(loop.estimatedCost, 800, "the loop costs 8 per iteration for 100 iterations");
  assert.equal(fn.hotLoop, loop, "the only loop is the hot loop");

  /* The back edge is priced: the body's jump costs one more than a jump that is not a back edge. */
  const body = fn.blockCosts.find((block) => block.label === "body");
  const entry = fn.blockCosts.find((block) => block.label === "entry");
  assert.equal(body?.instructions, 3, "the body has three instructions");
  assert.equal(body?.cost, 4, "two adds, a jump and the back-edge surcharge");
  assert.equal(entry?.cost, 4, "three constants and a jump");
  assert.equal(body?.loopDepth, 1, "the body is in one loop");
  assert.equal(body?.multiplier, 100, "the body is counted 100 times");
  assert.equal(entry?.multiplier, 1, "the entry is counted once");

  /* A loop whose bound is a parameter has no constant trip count: it is `null`, and the loop is
     counted once — the model does not guess a number it cannot read. */
  const unknown = costOfModule(fixture("unknown-trip"));
  const unknownFn = unknown.functions[0];
  assert.ok(unknownFn !== undefined, "unknown-trip.sir has a function");
  const unknownLoop = unknownFn.loops[0];
  assert.ok(unknownLoop !== undefined, "the loop is reported");
  assert.equal(unknownLoop.tripCount, null, "the trip count is unknown");
  assert.equal(unknownLoop.estimatedCost, unknownLoop.bodyCost, "an unknown trip count multiplies nothing");
  assert.equal(unknownFn.estimatedCost, unknownFn.staticCost, "the estimate is the static cost");
  assert.equal(unknownLoop.bodyCost, 8, "list_push is an index op, so the body costs 8");
  assert.equal(
    unknownFn.blockCosts.find((block) => block.label === "entry")?.cost,
    11,
    "list_new is an allocation: 8, two constants and a jump",
  );

  /* Nested loops multiply: a block inside both loops is counted the product of the two counts. */
  const nested = costOfModule(fixture("nested"));
  const nestedFn = nested.functions[0];
  assert.ok(nestedFn !== undefined, "nested.sir has a function");
  assert.equal(nestedFn.loopCount, 2, "two loops");
  const outer = nestedFn.loops.find((loop) => loop.header === "outer");
  const inner = nestedFn.loops.find((loop) => loop.header === "inner");
  assert.ok(outer !== undefined && inner !== undefined, "both loops are reported");
  assert.equal(outer.depth, 1, "the outer loop is depth 1");
  assert.equal(inner.depth, 2, "the inner loop is depth 2");
  assert.equal(outer.tripCount, 10, "the outer loop counts to 10");
  assert.equal(inner.tripCount, 5, "the inner loop counts to 5");
  assert.ok(outer.blocks.includes("inner"), "the inner loop is part of the outer loop's body");
  assert.equal(
    nestedFn.blockCosts.find((block) => block.label === "inner_body")?.multiplier,
    50,
    "the inner body is counted 10 * 5 times, not 10 + 5",
  );
  assert.equal(nestedFn.blockCosts.find((block) => block.label === "inner_body")?.loopDepth, 2, "in two loops");
  assert.equal(nestedFn.blockCosts.find((block) => block.label === "outer_body")?.multiplier, 10, "only in the outer");
  /* The inner body costs 4 per iteration (two adds, a jump and the back edge). */
  const innerBody = nestedFn.blockCosts.find((block) => block.label === "inner_body");
  assert.equal(innerBody?.cost, 4, "two adds, a jump and the back-edge surcharge");
  assert.equal(innerBody?.estimatedCost, 200, "4 per iteration for 50 iterations");
  /* The hottest loop is the outer one: it holds the inner loop's cost too. */
  assert.equal(nestedFn.hotLoop?.header, "outer", "the outer loop is the hottest");
  assert.equal(nested.hotLoops[0]?.header, "outer", "the module's hottest loop is the outer one");
  assert.equal(nested.hotLoops[1]?.header, "inner", "the inner loop is next");
});

/* --------------------------------------------------------------- 5. report */

test("cost model: the report renders as markdown and as JSON", () => {
  const cost = costOfModule(fixture("module"));
  const markdown = renderCostReport(cost);

  /* The markdown carries the totals, the two top lists and one section per function. */
  assert.ok(markdown.includes("# Setu cost model report\n"), "the title");
  assert.ok(markdown.includes(`Schema: \`${COST_REPORT_SCHEMA}\`.`), "the schema line");
  assert.ok(markdown.includes(`Weights: ${formatCostWeights(cost.weights)}.`), "the weights line");
  assert.ok(markdown.includes("| Functions | 4 |"), "the function count");
  assert.ok(markdown.includes("| Static cost | 56 |"), "the static total");
  assert.ok(markdown.includes("| Estimated cost | 848 |"), "the estimated total");
  assert.ok(markdown.includes("## Top functions"), "the top-functions section");
  assert.ok(markdown.includes("| 1 | `sum_to` | 13 | 805 | 94.9% |"), "the top row");
  assert.ok(markdown.includes("## Hot loops"), "the hot-loops section");
  assert.ok(markdown.includes("| 1 | `sum_to` | loop | 1 | 8 | 100 | 800 |"), "the hot-loop row");
  assert.ok(markdown.includes("| 2 | `grow` | loop | 1 | 8 | unknown | 8 |"), "an unknown trip count reads `unknown`");
  assert.ok(markdown.includes("### 1. `straight`"), "a section per function, in module order");
  assert.ok(markdown.includes("### 4. `grow`"), "the last function is the fourth");
  assert.ok(markdown.endsWith("\n"), "the report ends in a newline");
  assert.ok(!markdown.includes("\n\n\n"), "no blank-line run");
  assert.equal(renderCostReport(cost), markdown, "the renderer is a pure function of the report");

  /* The JSON form is the report itself: it parses back to the same object. */
  const json = costReportJson(cost);
  assert.ok(json.endsWith("}\n"), "the JSON document ends in a newline");
  assert.deepEqual(JSON.parse(json), cost, "the JSON form parses back to the report");
  assert.equal(json, costReportJson(costOfModule(fixture("module"))), "the JSON form is deterministic");
  assert.ok(json.includes(`"schema": "${COST_REPORT_SCHEMA}"`), "the JSON carries the schema");
  /* No path, no clock: nothing in the report names a file or a time. */
  assert.ok(!json.includes("fixtures"), "the report names no path");
  assert.ok(!markdown.includes("fixtures"), "the markdown names no path");

  /* The top-N cut: fewer entries when the caller asks for fewer, and the cut is stable. */
  const two = costOfModule(fixture("module"), { topN: 2 });
  assert.equal(two.topFunctions.length, 2, "two top functions");
  assert.equal(two.hotLoops.length, 2, "two hot loops");
  assert.deepEqual(two.topFunctions.map((entry) => entry.name), ["sum_to", "straight_long"], "the first two");
  assert.equal(two.topFunctions[0]?.share, cost.topFunctions[0]?.share, "the share is of the whole module");
  assert.equal(DEFAULT_TOP_N, 10, "the default top-N is ten");
  assert.equal(costOfModule(fixture("module")).topFunctions.length, 4, "the default keeps every function of four");
  assert.equal(costOfModule(fixture("module"), { topN: 0 }).topFunctions.length, 0, "a top-N of zero lists nothing");

  /* The smaller renderers. */
  const fn = cost.functions[2];
  assert.ok(fn !== undefined, "sum_to is the third function");
  const section = renderFunctionCost(fn);
  assert.ok(section.startsWith("### 3. `sum_to`"), "the section heads with the name");
  assert.ok(section.includes("| loop | 4 | 4 | 1 | 100 | 400 |"), "the loop header's row");
  assert.ok(section.includes("| 1 | loop | 1 | 8 | 100 | 800 | body: jump |"), "the loop row");
  assert.equal(formatTripCount(null), "unknown", "an unknown trip count");
  assert.equal(formatTripCount(100), "100", "a known trip count");
  assert.equal(formatShare(0.5), "50.0%", "a share as a percentage");
  assert.equal(
    formatCostWeights(COST_WEIGHTS),
    "value=1, arithmetic=1, field=2, index=2, stringConcat=5, allocation=8, call=10, control=1, effect=20, loopBackEdge=1",
    "the weights line, in the declared order",
  );
  const sumLoop = fn.loops[0];
  assert.ok(sumLoop !== undefined, "sum_to's loop");
  assert.equal(
    formatLoopCost(sumLoop),
    "loop loop (depth 1): body 8, 100 trips, estimated 800",
    "the one-line loop summary",
  );

  /* An empty module still reports, and reports nothing. */
  const empty = costOfModule({ functions: [] });
  assert.equal(empty.functionCount, 0, "no functions");
  assert.equal(empty.staticCost, 0, "no static cost");
  assert.equal(empty.estimatedCost, 0, "no estimated cost");
  assert.deepEqual(empty.topFunctions, [], "no top functions");
  assert.deepEqual(empty.hotLoops, [], "no hot loops");
  assert.ok(renderCostReport(empty).includes("No functions."), "the empty report says so");
  assert.ok(renderCostReport(empty).includes("No loops."), "the empty report says so");
  assert.deepEqual(JSON.parse(costReportJson(empty)), empty, "the empty JSON form parses back");

  /* A function with no blocks is still costed: zero. */
  const emptyFn = costOfFunction({ name: null, params: [], result: null, blocks: [] });
  assert.equal(emptyFn.name, "<anonymous>", "an anonymous function is named");
  assert.equal(emptyFn.staticCost, 0, "no blocks, no cost");
  assert.equal(emptyFn.loops.length, 0, "no loops");
  assert.equal(emptyFn.hotLoop, null, "no hot loop");
});

/* ---------------------------------------------------------- 6. totality */

test("cost model: the model is total over a malformed module", () => {
  /* tolerant.sir has a block with no terminator and a jump to a label that does not exist. The
     model drops the missing label and takes the block to fall through; it never throws. */
  const module = fixture("tolerant");
  const cost = costOfModule(module);
  const fn = cost.functions[0];
  assert.ok(fn !== undefined, "the malformed function is still costed");
  assert.equal(fn.blocks, 2, "two blocks");
  assert.equal(fn.loopCount, 0, "a jump to nowhere is not a loop");
  assert.equal(fn.staticCost, 2, "an add and a jump");
  assert.equal(fn.estimatedCost, 2, "no loop, no multiplier");
  assert.ok(renderCostReport(cost).includes("### 1. `tolerant`"), "the report still renders");

  /* A self loop (a block that jumps to itself) is a loop with an unknown trip count. */
  const selfLoop = costOfText(`fn spin() -> int {
  entry:
      const %zero = 0 : int
      jump spin
  spin:
      add %0 = %zero + %zero : int
      jump spin
}
`);
  const spin = selfLoop.functions[0];
  assert.ok(spin !== undefined, "the self loop is costed");
  assert.equal(spin.loopCount, 1, "a block that jumps to itself is a loop");
  assert.equal(spin.loops[0]?.header, "spin", "its header is the block itself");
  assert.equal(spin.loops[0]?.tripCount, null, "its trip count is unknown");
  assert.deepEqual(spin.loops[0]?.blocks, ["spin"], "the loop is the block alone");

  /* A branch that names one label in the operands and one in the ` : ` annotation is two edges. */
  const twoWay = costOfText(`fn pick(%c: bool) -> int {
  entry:
      branch %c ? left : right
  left:
      const %0 = 1 : int
      jump done
  right:
      const %1 = 2 : int
      jump done
  done:
      phi %2 = [left: %0, right: %1]
      return %2
}
`);
  const pick = twoWay.functions[0];
  assert.ok(pick !== undefined, "the diamond is costed");
  assert.equal(pick.loopCount, 0, "a diamond is not a loop");
  assert.equal(pick.staticCost, 7, "a branch, two constants, two jumps, a phi and a return");
  assert.equal(pick.estimatedCost, pick.staticCost, "no loop multiplies anything");
});
