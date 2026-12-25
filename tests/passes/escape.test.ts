import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ESCAPE_CONTAINER_SPLIT,
  ESCAPE_SAFE_READ_OPCODES,
  escapeFunction,
  escapeModule,
  escapeReport,
  type EscapeDecision,
  type EscapeReason,
  type EscapeStatus,
} from "../../src/passes/escape.js";
import { isSirOpcode, SIR_OPCODES } from "../../src/sir/instructions.js";
import {
  blockByLabel,
  parseModule,
  printInstr,
  printModule,
  type SirFunction,
  type SirInstr,
  type SirModule,
} from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/passes, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "escape");

/** Parse a piece of SIR text. */
function sir(text: string): SirModule {
  return parseModule(text);
}

/** The text of one fixture under tests/fixtures/escape, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse one fixture of tests/fixtures/escape. */
function fixture(name: string): SirModule {
  return parseModule(readFixture(name));
}

/** The `.sir` fixture names, sorted. */
function fixtureNames(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir"))
    .sort();
}

/** Every instruction of a module, function by function, block by block. */
function instructionsOf(module: SirModule): SirInstr[] {
  const out: SirInstr[] = [];
  for (const fn of module.functions) {
    for (const block of fn.blocks) out.push(...block.instructions);
  }
  return out;
}

/** The first function of a module, or a failure when the module has none. */
function firstFunction(module: SirModule): SirFunction {
  const fn = module.functions[0];
  assert.ok(fn !== undefined, "the module has a function");
  return fn;
}

/** The instruction at `index` of a block, or a failure when there is none. */
function instructionAt(module: SirModule, label: string, index: number): SirInstr {
  const fn = firstFunction(module);
  const block = blockByLabel(fn, label);
  assert.ok(block !== undefined, `the function has a block \`${label}\``);
  const instr = block.instructions[index];
  assert.ok(instr !== undefined, `block \`${label}\` has an instruction at index ${index}`);
  return instr;
}

/** The verifier codes of a module, in the order the verifier returns them. */
function codesOf(module: SirModule): string[] {
  return verifyModule(module).map((diagnostic) => diagnostic.code);
}

/** Freeze a module and everything inside it, so a pass that mutates it throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** A one-function SIR text whose body is `body`, wrapped in the usual header. */
function oneFunction(body: string, name = "f", params = "", result = "int"): string {
  const header = params.length === 0 ? `fn ${name}() -> ${result} {` : `fn ${name}(${params}) -> ${result} {`;
  return `${header}\n  entry:\n${body}}\n`;
}

/* ------------------------------------------------------------------ the acceptance test */

test("escape analysis: stack allocation for non-escaping values", () => {
  const input = sir(`fn local() -> int {
  entry:
      alloc %0 = new T
      const %v = 7 : int
      field_set %0.x = %v
      field_get %r = %0.x : int
      return %r
}
fn returned() -> T {
  entry:
      alloc %0 = new T
      return %0
}
fn passed() -> int {
  entry:
      alloc %0 = new T
      call %r = sink(%0) : int
      return %r
}
`);
  assert.deepEqual(codesOf(input), [], "the input module verifies");

  const result = escapeModule(input);
  const out = result.module;

  /* A value used only locally becomes `stack_alloc`. */
  const local = instructionAt(out, "entry", 0);
  assert.equal(local.opcode, "stack_alloc", "the local allocation is a stack allocation");
  assert.equal(local.result, "%0");
  assert.deepEqual(local.operands, ["T"], "`alloc %0 = new T` becomes `stack_alloc %0 = T`");
  assert.equal(printInstr(local), "stack_alloc %0 = T");

  /* A returned value stays `alloc`. */
  const returned = out.functions[1];
  assert.ok(returned !== undefined);
  assert.equal(returned.blocks[0]?.instructions[0]?.opcode, "alloc", "the returned allocation stays on the heap");

  /* A value passed to an effectful call stays `alloc`. */
  const passed = out.functions[2];
  assert.ok(passed !== undefined);
  assert.equal(passed.blocks[0]?.instructions[0]?.opcode, "alloc", "the passed allocation stays on the heap");

  /* The decisions say which is which, and the counts agree with them. */
  assert.deepEqual(
    result.decisions.map((d) => [d.fn, d.result, d.status, d.reason]),
    [
      ["local", "%0", "stack", "local"],
      ["returned", "%0", "escaped", "returned"],
      ["passed", "%0", "escaped", "call"],
    ],
  );
  assert.equal(result.stack, 1);
  assert.equal(result.escaped, 2);
  assert.equal(result.decisions.length, result.stack + result.escaped);

  /* The rewritten module still verifies. */
  assert.deepEqual(codesOf(out), [], "the rewritten module verifies");
});

/* ------------------------------------------------------------------ the fixtures */

/** What each fixture under tests/fixtures/escape must decide, in decision order. */
const EXPECTED: Readonly<
  Record<string, readonly { readonly result: string; readonly status: EscapeStatus; readonly reason: EscapeReason }[]>
> = {
  "alias-local.sir": [{ result: "%0", status: "stack", reason: "local" }],
  "alias.sir": [{ result: "%0", status: "escaped", reason: "returned" }],
  "call.sir": [{ result: "%0", status: "escaped", reason: "call" }],
  "closure-capture.sir": [{ result: "%0", status: "escaped", reason: "captured" }],
  "container.sir": [
    { result: "%a", status: "stack", reason: "local" },
    { result: "%b", status: "stack", reason: "local" },
  ],
  "field-store.sir": [
    { result: "%a", status: "escaped", reason: "stored" },
    { result: "%b", status: "stack", reason: "local" },
  ],
  "local.sir": [{ result: "%0", status: "stack", reason: "local" }],
  "mixed.sir": [
    { result: "%0", status: "stack", reason: "local" },
    { result: "%0", status: "escaped", reason: "returned" },
  ],
  "nested.sir": [
    { result: "%a", status: "escaped", reason: "escapes-through" },
    { result: "%b", status: "escaped", reason: "returned" },
  ],
  "phi-alias.sir": [{ result: "%0", status: "escaped", reason: "returned" }],
  "returned.sir": [{ result: "%0", status: "escaped", reason: "returned" }],
  "stack-alloc.sir": [],
};

test("escape analysis: every fixture decides as recorded", async (t) => {
  const names = fixtureNames();
  assert.deepEqual(
    names,
    Object.keys(EXPECTED).sort(),
    "every fixture under tests/fixtures/escape has an expectation",
  );

  for (const name of names) {
    await t.test(name, () => {
      const input = fixture(name);
      assert.deepEqual(codesOf(input), [], `${name} verifies as written`);

      const result = escapeModule(input);
      const want = EXPECTED[name] ?? [];

      assert.deepEqual(
        result.decisions.map((d) => ({ result: d.result, status: d.status, reason: d.reason })),
        want,
        `${name}: the decisions match`,
      );
      assert.equal(result.stack, want.filter((d) => d.status === "stack").length, `${name}: stack count`);
      assert.equal(result.escaped, want.filter((d) => d.status === "escaped").length, `${name}: escaped count`);

      /* The output verifies, round-trips through the printer, and changed only where a rewrite
       * happened. */
      assert.deepEqual(codesOf(result.module), [], `${name}: the output verifies`);
      assert.equal(printModule(parseModule(printModule(result.module))), printModule(result.module));
      assert.equal(
        printModule(result.module) !== readFixture(name),
        result.stack > 0,
        `${name}: the text changed exactly when something was rewritten`,
      );
    });
  }
});

/* ------------------------------------------------------------------ purity and determinism */

test("escape analysis: the pass is deterministic", () => {
  for (const name of fixtureNames()) {
    const first = escapeModule(fixture(name));
    const second = escapeModule(fixture(name));
    assert.equal(printModule(second.module), printModule(first.module), `${name}: same module text`);
    assert.deepEqual(second.decisions, first.decisions, `${name}: same decisions`);
    assert.equal(second.stack, first.stack);
    assert.equal(second.escaped, first.escaped);
  }
});

test("escape analysis: the input module is never mutated", () => {
  const frozen = deepFreeze(fixture("mixed.sir"));
  const before = printModule(frozen);
  const result = escapeModule(frozen);
  assert.equal(printModule(frozen), before, "the input still prints the same");
  assert.notEqual(printModule(result.module), before, "the output is a new module");
  assert.notEqual(result.module, frozen);
});

test("escape analysis: running the pass twice changes nothing", () => {
  for (const name of fixtureNames()) {
    const once = escapeModule(fixture(name));
    const twice = escapeModule(once.module);
    assert.equal(printModule(twice.module), printModule(once.module), `${name}: the second run is a no-op`);
    assert.equal(twice.stack, 0, `${name}: nothing is rewritten twice`);
    assert.equal(twice.decisions.length, once.escaped, `${name}: only the escaped allocations are reported`);
    assert.ok(
      twice.decisions.every((d) => d.status === "escaped"),
      `${name}: every remaining allocation escapes`,
    );
  }
});

/* ------------------------------------------------------------------ the report */

test("escape analysis: the report names every allocation and the counts", () => {
  const result = escapeModule(fixture("mixed.sir"));
  const report = escapeReport(result);
  const lines = report.trimEnd().split("\n");
  assert.equal(lines.length, 1 + result.decisions.length, "one header line and one line per allocation");
  assert.equal(lines[0], "escape analysis: 2 alloc(s), 1 stack, 1 escaped");
  assert.equal(lines[1], "stays/entry#0 %0 T: stack (local: no use lets the reference out)");
  assert.equal(lines[2], "leaves/entry#0 %0 T: escaped (returned: used by `return %0`)");
  assert.ok(report.endsWith("\n"), "the report ends with a newline");
});

test("escape analysis: a function with no allocations reports nothing", () => {
  const result = escapeModule(fixture("stack-alloc.sir"));
  assert.deepEqual(result.decisions, []);
  assert.equal(result.stack, 0);
  assert.equal(result.escaped, 0);
  assert.equal(escapeReport(result), "escape analysis: 0 alloc(s), 0 stack, 0 escaped\n");
});

test("escape analysis: a decision carries where the allocation is", () => {
  const result = escapeModule(fixture("container.sir"));
  assert.deepEqual(
    result.decisions.map((d) => [d.fn, d.block, d.index, d.result, d.type]),
    [
      ["container", "entry", 0, "%a", "T"],
      ["container", "entry", 1, "%b", "T"],
    ],
  );
});

/* ------------------------------------------------------------------ the rules, one at a time */

test("escape analysis: a value stored into a local allocation stays on the stack", () => {
  const result = escapeModule(fixture("container.sir"));
  assert.deepEqual(
    result.decisions.map((d) => d.status),
    ["stack", "stack"],
    "both the value and the container it is stored into are local",
  );
});

test("escape analysis: a value stored into an escaping allocation escapes through it", () => {
  const result = escapeModule(fixture("nested.sir"));
  assert.deepEqual(
    result.decisions.map((d) => [d.result, d.status, d.reason]),
    [
      ["%a", "escaped", "escapes-through"],
      ["%b", "escaped", "returned"],
    ],
  );
  assert.match(result.decisions[0]?.detail ?? "", /field_set %b\.inner = %a/, "the detail names the store");
});

test("escape analysis: a value stored into a parameter escapes", () => {
  const result = escapeModule(fixture("field-store.sir"));
  const a = result.decisions[0];
  assert.ok(a !== undefined);
  assert.equal(a.status, "escaped");
  assert.equal(a.reason, "stored");
  assert.match(a.detail, /%out/, "the detail names the container the value escapes into");
});

test("escape analysis: a copy aliases the allocation", () => {
  const escaped = escapeModule(fixture("alias.sir"));
  assert.equal(escaped.decisions[0]?.status, "escaped", "a copy that is returned takes the allocation with it");
  assert.match(escaped.decisions[0]?.detail ?? "", /return %1/, "the detail names the returning instruction");

  const local = escapeModule(fixture("alias-local.sir"));
  assert.equal(local.decisions[0]?.status, "stack", "a copy that is only read stays local");
  assert.equal(instructionAt(local.module, "entry", 0).opcode, "stack_alloc");
});

test("escape analysis: a phi aliases the allocation", () => {
  const result = escapeModule(fixture("phi-alias.sir"));
  assert.equal(result.decisions.length, 1);
  assert.equal(result.decisions[0]?.status, "escaped");
  assert.match(result.decisions[0]?.detail ?? "", /return %p/, "the escape is the return of the phi's result");
});

test("escape analysis: a closure capture escapes", () => {
  const result = escapeModule(fixture("closure-capture.sir"));
  const decision = result.decisions[0];
  assert.ok(decision !== undefined);
  assert.equal(decision.status, "escaped");
  assert.equal(decision.reason, "captured");
  assert.equal(instructionAt(result.module, "entry", 0).opcode, "alloc");
});

test("escape analysis: the receiver of a method call escapes", () => {
  const module = sir(
    oneFunction(
      "      alloc %0 = new T\n      method_call %0.m(%x)\n      const %n = 0 : int\n      return %n\n",
      "receiver",
    ),
  );
  const result = escapeModule(module);
  assert.equal(result.decisions[0]?.status, "escaped");
  assert.equal(result.decisions[0]?.reason, "call");
  assert.equal(instructionAt(result.module, "entry", 0).opcode, "alloc", "the receiver stays on the heap");
});

test("escape analysis: a channel send and a spawn are calls", () => {
  const module = sir(`fn send(%ch: Chan) -> int {
  entry:
      alloc %0 = new T
      channel_send %ch, %0
      const %n = 0 : int
      return %n
}
fn thread() -> int {
  entry:
      alloc %0 = new T
      spawn worker(%0)
      const %n = 0 : int
      return %n
}
`);
  const result = escapeModule(module);
  assert.deepEqual(
    result.decisions.map((d) => [d.fn, d.status, d.reason]),
    [
      ["send", "escaped", "call"],
      ["thread", "escaped", "call"],
    ],
  );
});

test("escape analysis: a new aggregate is a store", () => {
  const module = sir(
    oneFunction("      alloc %0 = new T\n      struct_new %p = Point { x: %0 }\n      const %n = 0 : int\n      return %n\n", "aggregate"),
  );
  const result = escapeModule(module);
  assert.equal(result.decisions[0]?.status, "escaped");
  assert.equal(result.decisions[0]?.reason, "stored");
});

test("escape analysis: an instruction the pass does not know is an escape", () => {
  const module = sir(
    oneFunction(
      "      alloc %0 = new T\n      alloc %1 = new T\n      eq %b = %0 == %1 : bool\n      const %n = 0 : int\n      return %n\n",
      "compare",
    ),
  );
  const result = escapeModule(module);
  assert.deepEqual(
    result.decisions.map((d) => [d.status, d.reason]),
    [
      ["escaped", "unknown-use"],
      ["escaped", "unknown-use"],
    ],
    "a use the pass cannot classify is conservative",
  );
});

test("escape analysis: a safe read keeps the allocation on the stack", () => {
  const module = sir(
    oneFunction("      alloc %0 = new T\n      drop %0\n      const %n = 0 : int\n      return %n\n", "dropIt"),
  );
  const result = escapeModule(module);
  assert.equal(result.decisions[0]?.status, "stack");
  assert.equal(instructionAt(result.module, "entry", 0).opcode, "stack_alloc");
});

test("escape analysis: an allocation nobody uses is stack allocated", () => {
  const module = sir(oneFunction("      alloc %0 = new T\n      const %n = 0 : int\n      return %n\n", "unused"));
  const result = escapeModule(module);
  assert.equal(result.decisions[0]?.status, "stack");
  assert.equal(result.decisions[0]?.reason, "local");
});

test("escape analysis: a value stored into a pre-existing stack_alloc escapes", () => {
  const module = sir(
    oneFunction(
      "      alloc %0 = new T\n      stack_alloc %s = T\n      field_set %s.x = %0\n      const %n = 0 : int\n      return %n\n",
      "conservative",
    ),
  );
  const result = escapeModule(module);
  assert.equal(result.decisions.length, 1, "the stack_alloc is not an allocation this pass decides");
  assert.equal(result.decisions[0]?.status, "escaped", "the pass only trusts allocations it proved local itself");
  assert.equal(instructionAt(result.module, "entry", 1).opcode, "stack_alloc", "the existing stack_alloc is untouched");
});

test("escape analysis: an alloc that is not in the new T form is left alone", () => {
  const module = sir(oneFunction("      alloc %0 = new\n      const %n = 0 : int\n      return %n\n", "malformed"));
  const result = escapeModule(module);
  assert.equal(result.decisions.length, 1);
  assert.equal(result.decisions[0]?.status, "escaped");
  assert.equal(result.decisions[0]?.reason, "malformed");
  assert.equal(result.decisions[0]?.type, null);
  assert.equal(instructionAt(result.module, "entry", 0).opcode, "alloc", "a malformed alloc is never rewritten");
  assert.equal(printModule(result.module), printModule(module));
});

test("escape analysis: a type annotation on the alloc is kept on the stack_alloc", () => {
  const module = sir(oneFunction("      alloc %0 = new T : unit\n      const %n = 0 : int\n      return %n\n", "annotated"));
  const result = escapeModule(module);
  assert.equal(result.decisions[0]?.status, "stack");
  const rewritten = instructionAt(result.module, "entry", 0);
  assert.equal(rewritten.opcode, "stack_alloc");
  assert.equal(rewritten.type, "unit");
  assert.deepEqual(rewritten.operands, ["T"]);
  assert.deepEqual(codesOf(result.module), [], "the rewritten module verifies");
});

test("escape analysis: one function at a time gives the same decisions as the module", () => {
  const module = fixture("mixed.sir");
  const perFunction = module.functions.flatMap((fn) => escapeFunction(fn).decisions);
  assert.deepEqual(escapeModule(module).decisions, perFunction);
});

/* ------------------------------------------------------------------ the tables */

test("escape analysis: the safe lists name real SIR opcodes", () => {
  for (const opcode of ESCAPE_SAFE_READ_OPCODES) assert.ok(isSirOpcode(opcode), `${opcode} is an opcode`);
  for (const opcode of ESCAPE_CONTAINER_SPLIT.keys()) assert.ok(isSirOpcode(opcode), `${opcode} is an opcode`);
  assert.equal(
    ESCAPE_SAFE_READ_OPCODES.has("alloc"),
    false,
    "an allocation is never a safe read of another allocation",
  );
  assert.equal(ESCAPE_SAFE_READ_OPCODES.has("return"), false, "return is never safe");
  assert.equal(ESCAPE_SAFE_READ_OPCODES.has("call"), false, "a call is never safe");
  assert.equal(SIR_OPCODES.length, 84, "the table is the 84 opcodes of the plan");
});

test("escape analysis: a decision is one of the two statuses", () => {
  const statuses = new Set<EscapeStatus>();
  for (const name of fixtureNames()) {
    for (const decision of escapeModule(fixture(name)).decisions) {
      statuses.add(decision.status);
      assert.ok(decision.status === "escaped" || decision.status === "stack", "the status is escaped or stack");
      assert.ok(decision.detail.length > 0, "every decision carries a detail");
      assert.ok(decision.index >= 0, "the index is a position in the block");
      assert.ok(decision.block.length > 0, "the block label is named");
      assert.ok(decision.result.startsWith("%"), "the result is a register");
    }
  }
  assert.deepEqual([...statuses].sort(), ["escaped", "stack"], "both statuses are exercised by the fixtures");
});

test("escape analysis: escaped allocations keep every instruction of the input", () => {
  const decisions: readonly EscapeDecision[] = escapeModule(fixture("nested.sir")).decisions;
  const input = fixture("nested.sir");
  const out = escapeModule(input).module;
  assert.equal(instructionsOf(out).length, instructionsOf(input).length, "no instruction is added or removed");
  assert.ok(
    decisions.every((d) => d.status === "escaped"),
    "the nested fixture rewrites nothing",
  );
  assert.equal(printModule(out), printModule(input), "the module is returned as it came in");
});
