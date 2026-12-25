/** GAP-2 acceptance test — the `setuc sir` command: the HIR to SIR lowering and the SIR passes
 *  wired into the command surface (`src/cli.ts`).
 *
 * The acceptance test is the one named `cli: setuc sir lowers to SIR`. Its sections:
 *
 *   1. `run(["sir", fixture])` prints the SIR text of the module: the functions the fixture
 *      declares and the `__init` of its top-level statements, on stdout, exit 0, nothing on
 *      stderr, and the printed text parses back and verifies;
 *   2. an invalid file reports its diagnostics: a syntax error blocks the lowering (exit 1, no
 *      SIR on stdout, the diagnostic on stderr), and a type error is reported on stderr while the
 *      module still lowers (exit 0, the rule `build` follows);
 *   3. `--passes const-fold` runs the named pass and the module still verifies.
 *
 * The rest of the file holds the contract around that: the usage text, the usage errors, the
 * `--format json` document, and one run per pass name.
 *
 * The fixtures are in `tests/fixtures/cli-sir/`.
 */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SIR_FORMATS, SIR_PASSES, USAGE, run, type CliResult } from "../../src/cli.js";
import { PASS_NAMES } from "../../src/sir/lower.js";
import { parseModule, printModule } from "../../src/sir/text.js";
import { verifyModule } from "../../src/sir/verify.js";

/** The compiled test runs from dist/tests/cli, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "cli-sir");

const FUNCTIONS = join(FIXTURES, "functions.setu");
const TYPE_ERROR = join(FIXTURES, "type-error.setu");
const SYNTAX_ERROR = join(FIXTURES, "syntax-error.setu");

/** Run the CLI over one `sir` command line and fail the test on an unexpected exit code. */
function sir(args: readonly string[], expectedCode = 0): CliResult {
  const result = run(["sir", ...args]);
  assert.equal(result.code, expectedCode, `setuc sir ${args.join(" ")}: ${result.stderr}`);
  return result;
}

// ---- the acceptance test ----------------------------------------------------------------------

test("cli: setuc sir lowers to SIR", () => {
  // 1. A good file prints the SIR text of every function, then the `__init` of the top level.
  const plain = sir([FUNCTIONS]);
  assert.equal(plain.stderr, "");
  assert.match(plain.stdout, /^fn add\(%a: int, %b: int\) -> int \{$/m);
  assert.match(plain.stdout, /^fn compute\(%n: int\) -> int \{$/m);
  assert.match(plain.stdout, /^fn __init\(\) -> unit \{$/m);
  assert.match(plain.stdout, /^ {6}add %\d+ = %a \+ %b : int$/m);
  assert.match(plain.stdout, /^ {6}call %\d+ = print\(%\d+\)$/m);

  // The printed text is SIR: it parses back to the same text and it verifies.
  const module = parseModule(plain.stdout);
  assert.equal(printModule(module), plain.stdout);
  assert.deepEqual(verifyModule(module), []);

  // 2a. A file with a syntax error has no module to lower: exit 1, the diagnostic on stderr and
  //     nothing on stdout.
  const syntax = run(["sir", SYNTAX_ERROR]);
  assert.equal(syntax.code, 1);
  assert.equal(syntax.stdout, "");
  assert.match(syntax.stderr, /syntax-error\.setu:2:20: error\[E2004\]: Missing closing brace/);
  assert.match(syntax.stderr, /  cause: /);
  assert.match(syntax.stderr, /  fix: /);
  assert.match(syntax.stderr, /setuc sir: .*1 error\(s\) in the emission passes; no SIR output written/);

  // 2b. A file with a type error reports the diagnostic and still lowers, as `build` does: the
  //     type checker is an analysis pass, and an analysis error does not block an emission pass.
  const typed = sir([TYPE_ERROR]);
  assert.match(typed.stdout, /^fn wrong\(\) -> int \{$/m);
  assert.match(typed.stderr, /type-error\.setu:4:3: error\[E4003\]: Type mismatch in return/);

  // 3. `--passes const-fold` folds the constants and the module still verifies.
  const folded = sir([FUNCTIONS, "--passes", "const-fold"]);
  assert.equal(folded.stderr, "");
  assert.match(folded.stdout, /^fn compute\(%n: int\) -> int \{$/m);
  assert.match(folded.stdout, /^ {6}const %\d+ = 10 : int$/m);
  assert.notEqual(folded.stdout, plain.stdout, "const-fold must fold `2 + 3` and `a * 2`");
  assert.deepEqual(verifyModule(parseModule(folded.stdout)), []);
});

// ---- the usage text ---------------------------------------------------------------------------

test("the usage names the sir command and every SIR pass", () => {
  assert.ok(USAGE.includes("setuc sir <file.setu> [--passes <a,b,c>] [--verify|--no-verify] [--format text|json]"));
  for (const pass of SIR_PASSES) {
    assert.ok(USAGE.includes(pass), `usage must mention the pass ${pass}`);
  }
  for (const format of SIR_FORMATS) {
    assert.ok(USAGE.includes(format), `usage must mention the format ${format}`);
  }
  assert.equal(run(["sir", "--help"]).stdout, USAGE);
  assert.equal(run(["sir", FUNCTIONS, "--help"]).code, 0);
});

test("the pass list and the format list are the lowering's own", () => {
  assert.deepEqual(SIR_PASSES, PASS_NAMES);
  assert.deepEqual(SIR_FORMATS, ["text", "json"]);
});

// ---- the usage errors -------------------------------------------------------------------------

test("sir reports a usage error for a bad command line", () => {
  const missing = run(["sir"]);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /setuc sir: missing <file>/);

  const second = run(["sir", FUNCTIONS, FUNCTIONS]);
  assert.equal(second.code, 2);
  assert.match(second.stderr, /setuc sir: unexpected argument/);

  const unknownOption = run(["sir", FUNCTIONS, "--frobnicate"]);
  assert.equal(unknownOption.code, 2);
  assert.match(unknownOption.stderr, /setuc sir: unknown option '--frobnicate'/);

  const unknownPass = run(["sir", FUNCTIONS, "--passes", "nope"]);
  assert.equal(unknownPass.code, 2);
  assert.match(unknownPass.stderr, /setuc sir: unknown pass 'nope' \(expected const-fold, cse, dce/);

  const emptyPass = run(["sir", FUNCTIONS, "--passes", "const-fold,,cse"]);
  assert.equal(emptyPass.code, 2);
  assert.match(emptyPass.stderr, /setuc sir: --passes has an empty pass name/);

  const unknownFormat = run(["sir", FUNCTIONS, "--format", "yaml"]);
  assert.equal(unknownFormat.code, 2);
  assert.match(unknownFormat.stderr, /setuc sir: unknown format 'yaml' \(expected text, json\)/);

  const both = run(["sir", FUNCTIONS, "--verify", "--no-verify"]);
  assert.equal(both.code, 2);
  assert.match(both.stderr, /setuc sir: --verify and --no-verify cannot be combined/);

  const unreadable = run(["sir", join(FIXTURES, "no-such-file.setu")]);
  assert.equal(unreadable.code, 2);
  assert.match(unreadable.stderr, /setuc sir: cannot read/);
});

// ---- the passes -------------------------------------------------------------------------------

test("sir runs each named pass and the module still verifies", () => {
  for (const pass of SIR_PASSES) {
    const result = sir([FUNCTIONS, "--passes", pass]);
    assert.match(result.stdout, /^fn compute\(%n: int\) -> int \{$/m, `${pass} must keep the function`);
    assert.deepEqual(
      verifyModule(parseModule(result.stdout)),
      [],
      `${pass} must leave a module that verifies`,
    );
  }
});

test("sir runs the passes in the order --passes names them", () => {
  const result = sir([FUNCTIONS, "--passes", "const-fold,cse,dce", "--format", "json"]);
  const document = JSON.parse(result.stdout) as {
    passes: { pass: string; changed: boolean; verified: boolean; detail: string }[];
  };
  assert.deepEqual(
    document.passes.map((entry) => entry.pass),
    ["const-fold", "cse", "dce"],
  );
  for (const entry of document.passes) {
    assert.equal(entry.verified, true, `${entry.pass} must verify`);
    assert.equal(typeof entry.detail, "string");
  }
  assert.equal(document.passes[0]?.changed, true, "const-fold changes this fixture");
});

test("sir with no --passes runs no pass", () => {
  const result = sir([FUNCTIONS, "--format", "json"]);
  const document = JSON.parse(result.stdout) as { passes: unknown[] };
  assert.deepEqual(document.passes, []);
});

test("--no-verify still prints the SIR text", () => {
  const result = sir([FUNCTIONS, "--no-verify"]);
  assert.match(result.stdout, /^fn compute\(%n: int\) -> int \{$/m);
  assert.equal(result.stderr, "");
});

// ---- the JSON document ------------------------------------------------------------------------

test("sir --format json prints the SIR text, the passes and the diagnostics", () => {
  const text = sir([FUNCTIONS]);
  const json = sir([FUNCTIONS, "--format", "json"]);
  assert.equal(json.stderr, "");

  const document = JSON.parse(json.stdout) as {
    schemaVersion: number;
    file: string;
    verified: boolean;
    passes: unknown[];
    sir: string;
    diagnostics: {
      schemaVersion: number;
      diagnostics: unknown[];
      summary: { total: number; error: number; warning: number; info: number };
    };
  };
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.file, FUNCTIONS);
  assert.equal(document.verified, true);
  assert.equal(document.sir, text.stdout);
  assert.deepEqual(document.diagnostics.diagnostics, []);
  assert.equal(document.diagnostics.summary.error, 0);
});

test("sir --format json carries the diagnostic of a type error", () => {
  const json = sir([TYPE_ERROR, "--format", "json"]);
  const document = JSON.parse(json.stdout) as {
    verified: boolean;
    diagnostics: { diagnostics: { code: string; severity: string }[]; summary: { error: number } };
  };
  assert.equal(document.verified, true);
  assert.deepEqual(
    document.diagnostics.diagnostics.map((entry) => entry.code),
    ["E4003"],
  );
  assert.equal(document.diagnostics.summary.error, 1);
});
