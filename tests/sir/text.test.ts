import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  SIR_INSTRUCTIONS,
  SIR_OPCODES,
  SIR_TERMINATORS,
  isSirOpcode,
  isSirTerminator,
  mayCarryEffect,
  sirInstruction,
  type SirInstructionSpec,
} from "../../src/sir/instructions.js";
import {
  SirTextError,
  blockByLabel,
  parseFunction,
  parseInstr,
  parseModule,
  printBlock,
  printFunction,
  printInstr,
  printModule,
  type SirModule,
} from "../../src/sir/text.js";

/** The compiled test runs from dist/tests/sir, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const PAGES = join(here, "..", "..", "..", "docs", "setu-plan", "02-compiler", "ir");
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir");

/** One instruction page, read straight off disk: what the table must agree with. */
interface Page {
  file: string;
  opcode: string;
  docId: string;
  resultType: string;
  signature: string;
  example: string;
  verifierRules: string[];
}

/** The 84 instruction pages, in doc-id order. INDEX.md is the folder index, not an instruction. */
function readPages(): Page[] {
  const files = readdirSync(PAGES)
    .filter((name) => name.endsWith(".md") && name !== "INDEX.md")
    .sort();
  const pages = files.map((file) => {
    const text = readFileSync(join(PAGES, file), "utf8");
    const atAGlance = (name: string): string => {
      const m = new RegExp(`^\\| ${name} \\| (.*?) \\|$`, "m").exec(text);
      assert.ok(m !== null, `${file} has an At a glance row for ${name}`);
      return (m[1] ?? "").trim();
    };
    const block = (heading: string): string => {
      const m = new RegExp(`## ${heading}\\n\\n\`\`\`\\w*\\n(.*?)\\n\`\`\``, "s").exec(text);
      assert.ok(m !== null, `${file} has a ${heading} block`);
      return m[1] ?? "";
    };
    const rules = (): string[] => {
      const m = /## Verifier rules\n\n(.*?)\n\n/s.exec(text);
      assert.ok(m !== null, `${file} has a Verifier rules list`);
      return (m[1] ?? "")
        .split("\n")
        .filter((line) => line.startsWith("- "))
        .map((line) => line.slice(2).trim());
    };
    const docId = /Doc ID:\*\* (IR-\d+)/.exec(text);
    assert.ok(docId !== null, `${file} has a doc id`);
    return {
      file,
      opcode: atAGlance("Opcode").replace(/`/g, ""),
      docId: docId[1] ?? "",
      resultType: atAGlance("Result type").replace(/`/g, ""),
      signature: block("Signature"),
      example: block("Example"),
      verifierRules: rules(),
    };
  });
  return pages.sort((a, b) => a.docId.localeCompare(b.docId));
}

/** The fixture files, sorted, so the corpus is deterministic. */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir"))
    .sort();
}

/** A spec by opcode, asserting it exists. */
function specOf(opcode: string): SirInstructionSpec {
  const spec = sirInstruction(opcode);
  assert.ok(spec !== undefined, `the table has ${opcode}`);
  return spec;
}

test("sir: instruction set and textual form", () => {
  const pages = readPages();

  // --- the table matches the 84 pages: count, names, and every field the page states ---------
  assert.equal(pages.length, 84, "the plan folder holds 84 instruction pages");
  assert.equal(SIR_INSTRUCTIONS.length, 84, "the table holds one entry per page");
  assert.equal(SIR_OPCODES.length, 84, "the opcode list holds one name per page");
  assert.equal(new Set(SIR_OPCODES).size, 84, "the opcodes are distinct");

  assert.deepEqual(
    SIR_INSTRUCTIONS.map((spec) => spec.opcode),
    pages.map((page) => page.opcode),
    "the opcodes are the 84 page opcodes, in doc-id order",
  );
  assert.deepEqual(
    [...SIR_OPCODES].sort(),
    pages.map((page) => page.opcode).sort(),
    "SIR_OPCODES is the page opcode set",
  );

  for (const [i, page] of pages.entries()) {
    const spec = SIR_INSTRUCTIONS[i];
    assert.ok(spec !== undefined, `entry ${i} exists`);
    assert.equal(spec.opcode, page.opcode);
    assert.equal(spec.docId, page.docId, `${spec.opcode}: doc id`);
    assert.equal(spec.page, `docs/setu-plan/02-compiler/ir/${page.file}`, `${spec.opcode}: page`);
    assert.equal(spec.resultType, page.resultType, `${spec.opcode}: result type`);
    assert.equal(spec.signature, page.signature, `${spec.opcode}: signature`);
    assert.equal(spec.example, page.example, `${spec.opcode}: example`);
    assert.deepEqual(spec.verifierRules, page.verifierRules, `${spec.opcode}: verifier rules`);
    // the flags the pages do not state are still present and well-formed
    assert.equal(typeof spec.terminator, "boolean", `${spec.opcode}: terminator flag`);
    assert.equal(spec.mayCarryEffect, spec.effectKind !== null, `${spec.opcode}: effect flag agrees with its kind`);
    assert.equal(isSirTerminator(spec.opcode), spec.terminator, `${spec.opcode}: terminator lookup`);
    assert.equal(mayCarryEffect(spec.opcode), spec.mayCarryEffect, `${spec.opcode}: effect lookup`);
  }

  // the terminator list is exactly the entries flagged as terminators
  assert.deepEqual(
    [...SIR_TERMINATORS].sort(),
    SIR_INSTRUCTIONS.filter((spec) => spec.terminator)
      .map((spec) => spec.opcode)
      .sort(),
    "SIR_TERMINATORS is the flagged set",
  );
  for (const opcode of ["branch", "return", "jump", "switch_tag", "switch_val", "throw", "panic"]) {
    assert.ok(isSirTerminator(opcode), `${opcode} is a terminator`);
  }
  for (const opcode of ["add", "call", "phi", "const", "try_start"]) {
    assert.equal(isSirTerminator(opcode), false, `${opcode} is not a terminator`);
  }
  assert.equal(specOf("call").effectKind, "call", "call carries a call effect");
  assert.equal(specOf("llm_call").effectKind, "io", "llm_call carries an io effect");
  assert.equal(specOf("add").effectKind, "trap", "add may trap on its overflow check");
  assert.equal(specOf("const").effectKind, null, "const is pure");

  // --- every instruction prints and re-parses identically (round-trip) -----------------------
  for (const spec of SIR_INSTRUCTIONS) {
    const parsed = parseModule(spec.example);
    const printed = printModule(parsed);
    assert.equal(printed, `${spec.example}\n`, `${spec.opcode}: the page example prints back verbatim`);
    assert.deepEqual(parseModule(printed), parsed, `${spec.opcode}: the printed example re-parses`);
    assert.equal(printModule(parseModule(printed)), printed, `${spec.opcode}: printing is idempotent`);

    const block = parsed.functions[0]?.blocks[0];
    assert.ok(block !== undefined, `${spec.opcode}: the example has a block`);
    assert.equal(block.label, "entry", `${spec.opcode}: the example block is entry`);
    assert.equal(block.instructions.length, 1, `${spec.opcode}: the example holds one instruction`);
    const instr = block.instructions[0];
    assert.ok(instr !== undefined, `${spec.opcode}: the example has an instruction`);
    assert.equal(instr.opcode, spec.opcode, `${spec.opcode}: the parsed opcode is the page opcode`);
    assert.equal(printInstr(instr), spec.example.split("\n")[1]?.trim(), `${spec.opcode}: the line prints back`);
    assert.deepEqual(parseInstr(printInstr(instr)), instr, `${spec.opcode}: the line re-parses`);
  }

  // --- a few full modules (the pages' examples, and the fixtures) print and parse cleanly -----
  const addModule: SirModule = {
    functions: [
      {
        name: "add",
        params: [
          { name: "%a", type: "int" },
          { name: "%b", type: "int" },
        ],
        result: "int",
        blocks: [
          {
            label: "entry",
            instructions: [
              { opcode: "add", result: "%0", operands: ["%a", "+", "%b"], type: "int" },
              { opcode: "return", result: null, operands: ["%0"], type: null },
            ],
          },
        ],
      },
    ],
  };
  const addText = printModule(addModule);
  assert.equal(
    addText,
    "fn add(%a: int, %b: int) -> int {\n" +
      "  entry:\n" +
      "      add %0 = %a + %b : int\n" +
      "      return %0\n" +
      "}\n",
    "a named function prints with its header, its label and its instructions",
  );
  assert.deepEqual(parseModule(addText), addModule, "a named function round-trips through its text");
  assert.deepEqual(parseFunction(addText), addModule.functions[0], "parseFunction reads one function");
  assert.equal(printFunction(addModule.functions[0]!), addText, "printFunction is the same text");
  assert.equal(
    printBlock(addModule.functions[0]!.blocks[0]!),
    "entry:\n    add %0 = %a + %b : int\n    return %0\n",
    "a bare block prints flush left, as the pages write their examples",
  );

  const files = fixtureFiles();
  assert.ok(files.length >= 4, "there are SIR fixtures to read");
  for (const name of files) {
    const text = readFileSync(join(FIXTURES, name), "utf8");
    const module = parseModule(text);
    assert.ok(module.functions.length >= 1, `${name}: parses to at least one function`);
    assert.equal(printModule(module), text, `${name}: prints back verbatim`);
    assert.deepEqual(parseModule(printModule(module)), module, `${name}: re-parses to the same module`);
    for (const fn of module.functions) {
      for (const block of fn.blocks) {
        assert.ok(block.instructions.length >= 1, `${name}: block ${block.label} is not empty`);
        for (const instr of block.instructions) {
          assert.ok(isSirOpcode(instr.opcode), `${name}: ${instr.opcode} is a known opcode`);
        }
      }
    }
  }

  const control = parseModule(readFileSync(join(FIXTURES, "control.sir"), "utf8")).functions[0];
  assert.ok(control !== undefined);
  assert.equal(control.name, "classify");
  assert.deepEqual(
    control.blocks.map((block) => block.label),
    ["entry", "yes", "no", "one", "done"],
    "every block label survives",
  );
  assert.deepEqual(blockByLabel(control, "done")?.instructions.map((instr) => instr.opcode), [
    "phi",
    "return",
  ]);
  const branch = blockByLabel(control, "entry")?.instructions[0];
  assert.deepEqual(
    branch,
    { opcode: "branch", result: null, operands: ["%c", "?", "yes"], type: "no" },
    "the branch line splits into opcode, operands and its trailing label as the type",
  );
  assert.equal(
    printInstr({ opcode: "branch", result: null, operands: ["%c", "?", "yes"], type: "no" }),
    "branch %c ? yes : no",
    "and prints back as the same line",
  );

  // --- an unknown opcode is an error ---------------------------------------------------------
  assert.throws(
    () => parseModule("entry:\n    frobnicate %0 = %a : int\n"),
    (err: unknown) => {
      assert.ok(err instanceof SirTextError, "the error is a SirTextError");
      assert.equal(err.code, "SIR-TEXT-UNKNOWN-OPCODE");
      assert.equal(err.line, 2, "the error names the line");
      assert.match(err.message, /unknown SIR opcode `frobnicate`/);
      assert.match(err.message, /fix: /, "the message carries the fix");
      return true;
    },
  );
  assert.throws(() => parseInstr("frobnicate %0"), /SIR-TEXT-UNKNOWN-OPCODE/);
  assert.equal(sirInstruction("frobnicate"), undefined, "the lookup answers undefined for an unknown opcode");
  assert.equal(isSirOpcode("frobnicate"), false);
  assert.equal(mayCarryEffect("frobnicate"), false, "an unknown opcode carries no effect");
});

test("sir: the textual form reports a malformed module with a line", () => {
  assert.throws(
    () => parseModule("    add %0 = %a + %b : int\n"),
    (err: unknown) => {
      assert.ok(err instanceof SirTextError);
      assert.equal(err.code, "SIR-TEXT-BAD-LINE");
      assert.equal(err.line, 1, "an instruction before any label is reported at its line");
      return true;
    },
  );
  assert.throws(() => parseModule("fn add(%a: int) -> int {\n  entry:\n      return %a\n"), /SIR-TEXT-UNCLOSED/);
  assert.throws(() => parseModule("fn add(%a) {\n}\n"), /SIR-TEXT-BAD-HEADER/);
  assert.throws(() => parseModule("fn add(\n"), /SIR-TEXT-BAD-HEADER/);
  assert.throws(() => parseInstr(""), /SIR-TEXT-BAD-LINE/);
  assert.throws(() => parseModule("entry:\n    \n}\n"), /SIR-TEXT-BAD-LINE/);
  assert.throws(() => parseFunction("fn a() {\n}\nfn b() {\n}\n"), /expected one function, found 2/);
  assert.throws(() => parseFunction(""), /expected one function, found 0/);
});

test("sir: blank lines and a fn header without a result type are accepted", () => {
  const text = "fn main() {\n\n  entry:\n      try_end\n      return\n}\n";
  const module = parseModule(text);
  assert.deepEqual(module, {
    functions: [
      {
        name: "main",
        params: [],
        result: null,
        blocks: [
          {
            label: "entry",
            instructions: [
              { opcode: "try_end", result: null, operands: [], type: null },
              { opcode: "return", result: null, operands: [], type: null },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(printModule(module), "fn main() {\n  entry:\n      try_end\n      return\n}\n");
});

test("sir: a bare block list is one anonymous function, however many blocks it has", () => {
  const text = "entry:\n    const %0 = 1 : int\nother:\n    drop %0\n";
  const module = parseModule(text);
  assert.equal(module.functions.length, 1, "a bare block list is one function, not one per block");
  assert.equal(module.functions[0]?.name, null, "it is the anonymous function of a page example");
  assert.deepEqual(
    module.functions[0]?.blocks.map((block) => block.label),
    ["entry", "other"],
    "both blocks belong to it",
  );
  assert.equal(module.functions[0]?.blocks[1]?.instructions[0]?.opcode, "drop");
  assert.equal(printModule(module), text, "and the text round-trips");
});

test("sir: a named function can follow an anonymous one", () => {
  const text =
    "entry:\n    const %0 = 1 : int\n" +
    "fn f(%a: int) -> int {\n  entry:\n      return %a\n}\n";
  const module = parseModule(text);
  assert.equal(module.functions.length, 2);
  assert.equal(module.functions[0]?.name, null);
  assert.equal(module.functions[1]?.name, "f");
  assert.equal(printModule(module), text);
});
