import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SIR_INSTRUCTIONS, type SirOpcode } from "../../src/sir/instructions.js";
import { SirTextError, parseModule, printModule, type SirModule } from "../../src/sir/text.js";
import {
  SIR_VERIFY_CODES,
  SIR_VERIFY_RECORDS,
  verifyFunction,
  verifyModule,
  type SirVerifyCode,
  type SirVerifyDiagnostic,
} from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/sir, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sir");

/** The text of one fixture under tests/fixtures/sir, by file name. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Parse a fixture and verify it. */
function verifyText(text: string): SirVerifyDiagnostic[] {
  return verifyModule(parseModule(text));
}

/** The codes of a diagnostic list, in the order the verifier returned them. */
function codesOf(diagnostics: readonly SirVerifyDiagnostic[]): string[] {
  return diagnostics.map((d) => d.code);
}

/** The fixtures that must verify clean: the corpus, and the one added for the verifier. */
const WELL_FORMED: readonly string[] = [
  "arith.sir",
  "control.sir",
  "effects.sir",
  "example_add.sir",
  "example_catch.sir",
  "example_switch.sir",
  "verified.sir",
];

/** One malformed fixture per check: the file, the check it trips and the code it must give. */
const MALFORMED: readonly { readonly file: string; readonly code: SirVerifyCode }[] = [
  { file: "malformed-no-terminator.sir", code: "SIR-E001" },
  { file: "malformed-instruction-after-terminator.sir", code: "SIR-E002" },
  { file: "malformed-operand-shape.sir", code: "SIR-E003" },
  { file: "malformed-operand-type.sir", code: "SIR-E004" },
  { file: "malformed-result-type.sir", code: "SIR-E005" },
  { file: "malformed-unknown-label.sir", code: "SIR-E006" },
  { file: "malformed-undefined-value.sir", code: "SIR-E007" },
  { file: "malformed-use-before-definition.sir", code: "SIR-E008" },
  { file: "malformed-duplicate-definition.sir", code: "SIR-E009" },
  { file: "malformed-dominance.sir", code: "SIR-E010" },
  { file: "malformed-unreachable-block.sir", code: "SIR-E011" },
  { file: "malformed-duplicate-label.sir", code: "SIR-E012" },
  { file: "malformed-phi-predecessor.sir", code: "SIR-E013" },
];

/** The codes that need a hand-built module: the text reader refuses an unknown opcode. */
const UNPARSEABLE: readonly SirVerifyCode[] = ["SIR-E014"];

/* ------------------------------------------------------------------------ */

test("sir: verifier", () => {
  /* A well-formed module passes with no diagnostics at all. */
  const verified = parseModule(readFixture("verified.sir"));
  assert.deepEqual(verifyModule(verified), [], "verified.sir verifies with no diagnostics");

  /* Every well-formed fixture verifies. */
  for (const file of WELL_FORMED) {
    assert.deepEqual(codesOf(verifyText(readFixture(file))), [], `${file} verifies`);
  }

  /* Every fixture under tests/fixtures/sir verifies, or is a malformed one that trips its
   * own check and nothing else. */
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".sir"))
    .sort();
  const malformedFiles = new Map(MALFORMED.map((entry) => [entry.file, entry.code]));
  for (const file of onDisk) {
    if (file.startsWith("malformed-")) {
      const code = malformedFiles.get(file);
      assert.ok(code !== undefined, `${file} is listed in the MALFORMED table`);
      const diagnostics = verifyText(readFixture(file));
      assert.deepEqual(
        [...new Set(codesOf(diagnostics))],
        [code],
        `${file} trips ${code} and nothing else`,
      );
      const first = diagnostics[0];
      assert.ok(first !== undefined);
      assert.equal(first.title, SIR_VERIFY_RECORDS[code].title);
      assert.equal(first.fix, SIR_VERIFY_RECORDS[code].fix);
      assert.ok(first.cause.length > 0, `${file} has a cause`);
      assert.ok(first.fn !== null, `${file} names its function`);
      assert.ok(Number.isInteger(first.index), `${file} carries an instruction index`);
    } else {
      assert.deepEqual(codesOf(verifyText(readFixture(file))), [], `${file} verifies`);
    }
  }

  /* Every malformed fixture on disk is in the table, and every check has one. */
  for (const entry of MALFORMED) {
    assert.ok(onDisk.includes(entry.file), `${entry.file} exists under tests/fixtures/sir`);
  }
  for (const code of SIR_VERIFY_CODES) {
    if (UNPARSEABLE.includes(code)) continue;
    assert.ok(
      MALFORMED.some((entry) => entry.code === code),
      `${code} has a malformed fixture`,
    );
  }

  /* Determinism: the same module gives the same list, twice, and two modules that print the
   * same give the same list. */
  const text = readFixture("malformed-dominance.sir");
  const first = verifyText(text);
  const second = verifyText(text);
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(second), JSON.stringify(first));
  assert.deepEqual(verifyModule(parseModule(text)), first);
  assert.deepEqual(verifyModule(parseModule(printModule(parseModule(text)))), first);
});

test("sir: verifier reports each check at its position", () => {
  /* The position a diagnostic carries: the function, the block, the instruction index. */
  const terminator = verifyText(readFixture("malformed-no-terminator.sir"));
  assert.deepEqual(
    terminator.map((d) => [d.code, d.fn, d.block, d.index, d.opcode]),
    [["SIR-E001", "missing_terminator", "entry", -1, null]],
  );

  const shape = verifyText(readFixture("malformed-operand-shape.sir"));
  assert.deepEqual(
    shape.map((d) => [d.code, d.block, d.index, d.opcode]),
    [["SIR-E003", "entry", 0, "add"]],
  );

  const label = verifyText(readFixture("malformed-unknown-label.sir"));
  assert.deepEqual(
    label.map((d) => [d.code, d.block, d.index, d.opcode]),
    [["SIR-E006", "entry", 0, "branch"]],
  );
  assert.match(label[0]?.cause ?? "", /`gone`/);

  const dominance = verifyText(readFixture("malformed-dominance.sir"));
  assert.deepEqual(
    dominance.map((d) => [d.code, d.block, d.index]),
    [["SIR-E010", "join", 0]],
  );
  assert.match(dominance[0]?.cause ?? "", /`left`/);
  assert.match(dominance[0]?.cause ?? "", /`join`/);

  const unreachable = verifyText(readFixture("malformed-unreachable-block.sir"));
  assert.deepEqual(
    unreachable.map((d) => [d.code, d.block, d.index, d.opcode]),
    [["SIR-E011", "orphan", -1, null]],
  );
});

test("sir: verifier is pure - it never changes the module", () => {
  const module = parseModule(readFixture("malformed-dominance.sir"));
  const before = printModule(module);
  const snapshot = JSON.stringify(module);
  const diagnostics = verifyModule(module);
  assert.equal(printModule(module), before);
  assert.equal(JSON.stringify(module), snapshot);
  assert.ok(diagnostics.length > 0, "the fixture really did trip a check");
  /* And the list it returned is not shared between calls. */
  assert.notEqual(verifyModule(module), diagnostics);
});

test("sir: verifier reads every one of the 84 page examples without a diagnostic", () => {
  assert.equal(SIR_INSTRUCTIONS.length, 84);
  for (const spec of SIR_INSTRUCTIONS) {
    const module = parseModule(spec.example);
    assert.deepEqual(
      codesOf(verifyModule(module)),
      [],
      `the example of ${spec.docId} (${spec.opcode}) verifies`,
    );
  }
});

test("sir: verifier treats an anonymous block list as a fragment", () => {
  /* The page-example form has no terminator and no fn header: the checks that need a
   * complete function are skipped, the rest still run. */
  assert.deepEqual(verifyText("entry:\n    add %0 = %a + %b : int\n"), []);
  assert.deepEqual(verifyText(readFixture("example_add.sir")), []);
  assert.deepEqual(
    codesOf(verifyText("entry:\n    add %0 = %9 + %a : int\n")),
    ["SIR-E007"],
    "an undefined temporary is still reported in a fragment",
  );
  assert.deepEqual(
    codesOf(verifyText("entry:\n    add %0 = %a + %b : float\n")),
    ["SIR-E005"],
    "a wrong result type is still reported in a fragment",
  );
});

test("sir: verifier reports an opcode that is not one of the 84", () => {
  /* The text reader refuses the line first ... */
  const text = readFileSync(join(FIXTURES, "malformed", "unknown-opcode.sir"), "utf8");
  assert.throws(
    () => parseModule(text),
    (error: unknown) => {
      assert.ok(error instanceof SirTextError);
      assert.equal(error.code, "SIR-TEXT-UNKNOWN-OPCODE");
      return true;
    },
  );
  /* ... so the check is reached only by a module built by hand. */
  const module: SirModule = {
    functions: [
      {
        name: "unknown_opcode",
        params: [],
        result: null,
        blocks: [
          {
            label: "entry",
            instructions: [
              { opcode: "frobnicate" as SirOpcode, result: "%0", operands: ["%a"], type: "int" },
              { opcode: "return", result: null, operands: [], type: null },
            ],
          },
        ],
      },
    ],
  };
  const diagnostics = verifyModule(module);
  assert.deepEqual(codesOf(diagnostics), ["SIR-E014"]);
  assert.equal(diagnostics[0]?.block, "entry");
  assert.equal(diagnostics[0]?.index, 0);
  assert.equal(diagnostics[0]?.opcode, "frobnicate");
});

test("sir: verifier orders its diagnostics by function, block and instruction", () => {
  /* Two functions, each malformed in its own way, in one module. */
  const text =
    readFixture("malformed-no-terminator.sir") + readFixture("malformed-unreachable-block.sir");
  const module = parseModule(text);
  assert.equal(module.functions.length, 2);
  const diagnostics = verifyModule(module);
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.fn]),
    [
      ["SIR-E001", "missing_terminator"],
      ["SIR-E011", "unreachable"],
    ],
  );
  /* verifyFunction is the same check for one function. */
  const first = module.functions[0];
  assert.ok(first !== undefined);
  assert.deepEqual(verifyFunction(first), diagnostics.slice(0, 1));
});

test("sir: verifier code table covers every code exactly once", () => {
  assert.equal(new Set(SIR_VERIFY_CODES).size, SIR_VERIFY_CODES.length);
  assert.equal(SIR_VERIFY_CODES.length, 14);
  assert.deepEqual(Object.keys(SIR_VERIFY_RECORDS).sort(), [...SIR_VERIFY_CODES].sort());
  for (const code of SIR_VERIFY_CODES) {
    const record = SIR_VERIFY_RECORDS[code];
    assert.equal(record.code, code);
    assert.match(code, /^SIR-E0\d\d$/);
    assert.ok(record.title.length > 0);
    assert.ok(record.fix.length > 0);
  }
});
