/** GAP-8 acceptance test — `match` and enum variant construction on the JavaScript target.
 *
 * Before this package `match` was reported by the JavaScript backend as E8902 and a variant in a
 * value position (`C.Red`, `C.Circle(2.5)`) was E4019 "field access on a non-struct", so no Setu
 * program could destructure an enum on the target that is the reference one. The package closes
 * both: the parser takes `,` between match arms as well as a newline, the type checker types a
 * variant constructor, and the emitter lowers a match to an if-chain over the runtime's enum tag
 * (WP-027's value model: an enum value is `{ tag, payload }` with the enum's name in `enum`).
 *
 * The acceptance case is the program the gap was recorded with:
 *
 *     enum C { Red, Blue }
 *     fn pick(c: C) -> int {
 *       return match c { C.Red => 1, C.Blue => 2 }
 *     }
 *     fn main() -> int { return pick(C.Red) }
 *
 * It is compiled through the pipeline the CLI drives (`analyzeSource` then `emitSource`), the
 * emitted JavaScript is written to a temporary `.mjs` file and run under node, and the test
 * asserts what it prints.
 *
 * Sections of the test:
 *   1. the acceptance case: the program above, run under node;
 *   2. the fixture inventory: `tests/fixtures/js-match/` holds one source per case;
 *   3. the fixtures run and print what they print;
 *   4. enum variant construction in a value position type checks — and an unknown variant is
 *      still E4007, a wrong payload arity is still E4005;
 *   5. exhaustiveness: a match on an enum is exhaustive exactly when every variant is covered,
 *      judged by the exhaustiveness checker (PASS-011), which is the one place the rule lives;
 *      a match that leaves a case out still reports its existing E4031;
 *   6. the emitted text: a match is an if-chain over the tag, the subject is evaluated once, and
 *      no E8902 is reported for a match any more;
 *   7. determinism: the same source emits byte-identical text twice.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitJsModule } from "../../src/backend/js/emit.js";
import { analyzeSource, emitSource } from "../../src/cli.js";
import { checkExhaustivenessSource } from "../../src/exhaustiveness/check.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js-match");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-enum-match.setu",
  "02-payload-variants.setu",
  "03-literals-wildcard-guard.setu",
  "04-match-in-statements.setu",
  "05-non-exhaustive.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-enum-match.setu": ["1", "2", "1"].join("\n"),
  "02-payload-variants.setu": [
    "circle",
    "rect",
    "empty",
    "3.5",
    "Circle(2.5)",
    "Empty",
  ].join("\n"),
  "03-literals-wildcard-guard.setu": [
    "zero",
    "small",
    "negative",
    "many",
    "10",
    "20",
    "1",
    "0",
  ].join("\n"),
  "04-match-in-statements.setu": ["10", "blue", "other"].join("\n"),
};

/** The program the gap was recorded with: `match` on an enum, arms separated by commas, and a
 *  unit variant built in a value position. */
const ACCEPTANCE_SOURCE = [
  "enum C { Red, Blue }",
  "fn pick(c: C) -> int {",
  "  return match c { C.Red => 1, C.Blue => 2 }",
  "}",
  "fn main() -> int { return pick(C.Red) }",
  "",
].join("\n");

/** A fresh temporary directory for the emitted modules of one test. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-match-"));

/** Write emitted JavaScript to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const file = join(TEMP, `${name}.mjs`);
  writeFileSync(file, code, "utf8");
  return file;
}

/** Run one emitted module under node and return what it wrote to stdout. */
function runModule(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" }).trimEnd();
}

/** Compile one source text to JavaScript through the pipeline the CLI drives. */
function compile(source: string): { readonly code: string; readonly codes: readonly string[] } {
  const emitted = emitSource(source, "js");
  return { code: emitted.code, codes: emitted.diagnostics.map((diagnostic) => diagnostic.code) };
}

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the fixture must lower to an HIR clean");
  return hir.hir;
}

/** The codes `setuc check` reports for a source text. */
function checkCodes(source: string): readonly string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

// ---- 1. the acceptance case ----------------------------------------------------------------

test("js backend: match and enum variants", () => {
  // The program the gap was recorded with checks clean: no E2001 for the comma between the
  // arms, no E4019 for `C.Red` in a value position, and no E4031 — every variant is covered.
  assert.deepEqual(checkCodes(ACCEPTANCE_SOURCE), [], "the acceptance program must check clean");

  // Compiled with two prints so the run has something to assert; the functions are verbatim.
  const source = `${ACCEPTANCE_SOURCE}print(pick(C.Red))\nprint(pick(C.Blue))\n`;
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, [], "the compile must report no diagnostic");
  assert.ok(compiled.code.includes('const C = __setu.enumType("C", { Red: 0, Blue: 0 });'));
  assert.ok(compiled.code.includes("function pick(c) {"));
  assert.ok(compiled.code.includes("return pick(C.Red);"));

  const printed = runModule(writeModule("acceptance", compiled.code));
  assert.equal(printed, ["1", "2"].join("\n"), "the module must print 1 then 2");

  // `main` is a plain function on this target: calling it returns 1, the value of pick(C.Red).
  const called = compile(`${ACCEPTANCE_SOURCE}print(main())\n`);
  assert.equal(runModule(writeModule("acceptance-main", called.code)), "1");
});

// ---- 2. the fixture inventory ----------------------------------------------------------------

test("js backend: the js-match fixture inventory", () => {
  const names = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(names, FIXTURE_NAMES, "the fixture folder must hold the cases this test walks");
  for (const name of names) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.ok(source.includes("match"), `${name} must hold a match`);
    if (name === "03-literals-wildcard-guard.setu") continue; // the one over ints and strings
    assert.ok(source.includes("enum "), `${name} must declare the enum its match is over`);
  }
});

// ---- 3. the fixtures run ----------------------------------------------------------------------

test("js backend: the match fixtures compile and print what they print", () => {
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.deepEqual(checkCodes(source), [], `${name} must check clean`);
    const compiled = compile(source);
    assert.deepEqual(compiled.codes, [], `${name} must compile with no diagnostic`);
    const printed = runModule(writeModule(name.replace(/\.setu$/, ""), compiled.code));
    assert.equal(printed, EXPECTED_OUTPUT[name], `${name}: the printed output`);
  }

  // The fifth fixture is the one that leaves a case out: it still compiles and emits (the
  // analysis does not gate emission), and the arm it has is the arm that runs.
  const partial = readFileSync(join(FIXTURES, "05-non-exhaustive.setu"), "utf8");
  const compiled = compile(`${partial}\nprint(pick(C.Red))\n`);
  assert.equal(runModule(writeModule("05-non-exhaustive", compiled.code)), "1");
});

// ---- 4. enum variant construction ------------------------------------------------------------

test("js backend: a variant in a value position has the enum's type", () => {
  // A unit variant is a value of the enum, a payload variant is a function to it, and both fit
  // a parameter, a `let` annotation, an equality and a match subject.
  const source = [
    "enum Shape { Circle(float), Rect(float, float), Empty }",
    "fn area(s: Shape) -> float {",
    "  return match s {",
    "    Shape.Circle => 1.0",
    "    Shape.Rect => 2.0",
    "    Shape.Empty => 0.0",
    "  }",
    "}",
    "let c: Shape = Shape.Circle(2.5)",
    "let e: Shape = Shape.Empty",
    "print(area(c))",
    "print(area(e))",
    "print(Shape.Circle(2.5) == Shape.Circle(2.5))",
    "",
  ].join("\n");
  assert.deepEqual(checkCodes(source), [], "constructing a variant must check clean");
  const printed = runModule(writeModule("variants", compile(source).code));
  assert.equal(printed, ["1", "0", "true"].join("\n"));

  // An unknown variant is still E4007, and a payload of the wrong type is still E4004: the
  // variant is a constructor the checker knows the shape of, not a free pass.
  assert.deepEqual(
    checkCodes("enum C { Red, Blue }\nlet x = C.Green\n"),
    ["E4007"],
    "an unknown variant is E4007",
  );
  assert.deepEqual(
    checkCodes('enum Shape { Circle(float) }\nlet s = Shape.Circle("round")\n'),
    ["E4004"],
    "a payload of the wrong type is E4004",
  );
  assert.deepEqual(
    checkCodes("enum Shape { Circle(float) }\nlet s = Shape.Circle(1.0, 2.0)\n"),
    ["E4005"],
    "a payload of the wrong arity is E4005",
  );
});

// ---- 5. exhaustiveness -----------------------------------------------------------------------

test("js backend: a match on an enum is exhaustive exactly when every variant is covered", () => {
  const exhaustive = "enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1, C.Blue => 2 }\n}\n";
  const missing = "enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1 }\n}\n";
  const wildcard = "enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1, _ => 2 }\n}\n";

  // The rule is the exhaustiveness checker's (PASS-011, LANG-045, ADR-011); the type checker
  // accepts a match and the backend emits it, and this test reads that pass's own verdict.
  const covered = checkExhaustivenessSource(exhaustive);
  assert.deepEqual(covered.diagnostics, [], "every variant covered is exhaustive");
  assert.ok(covered.matches.every((one) => one.exhaustive));
  assert.deepEqual(checkExhaustivenessSource(wildcard).diagnostics, [], "a wildcard covers the rest");

  // A non-exhaustive match still reports its existing diagnostic, with the witness it names.
  const incomplete = checkExhaustivenessSource(missing);
  assert.equal(incomplete.diagnostics.length, 1);
  assert.equal(incomplete.diagnostics[0]?.code, "E4031");
  assert.equal(incomplete.diagnostics[0]?.title, "Non-exhaustive match");
  assert.match(incomplete.diagnostics[0]?.detail ?? "", /C\.Blue/);
  assert.equal(incomplete.matches[0]?.exhaustive, false);
  assert.equal(incomplete.matches[0]?.witness, "C.Blue");
});

// ---- 6. the emitted text ---------------------------------------------------------------------

test("js backend: a match is an if-chain over the runtime's enum tag", () => {
  const source = "enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1, C.Blue => 2 }\n}\n";
  const result = emitJsModule(hirOf(source));

  // No E8902 for a match any more, and nothing else either.
  assert.deepEqual(result.diagnostics, [], "a match is emitted, not reported");
  // The subject is evaluated once, into one binding.
  assert.ok(result.code.includes("const __setuMatch = c;"));
  // Each arm is an if on the enum's name and its tag, and the body returns from the arrow.
  assert.ok(
    result.code.includes(
      'if (__setuMatch.enum === "C" && __setuMatch.tag === "Red") { return 1; }',
    ),
  );
  assert.ok(
    result.code.includes(
      'if (__setuMatch.enum === "C" && __setuMatch.tag === "Blue") { return 2; }',
    ),
  );
  // A match that falls off the end throws rather than returning undefined: reaching the end
  // means the program did not check (E4031).
  assert.ok(result.code.includes('throw new Error("non-exhaustive match");'));
});

test("js backend: the subject of a match is evaluated once", () => {
  // A subject with a side effect must run once, not once per arm: the counter proves it.
  const source = [
    "enum C { Red, Blue }",
    "fn bump(n: int) -> int {",
    "  print(n)",
    "  return n",
    "}",
    "fn pick(c: C) -> int {",
    "  return match c { C.Red => 1, C.Blue => 2 }",
    "}",
    "print(pick(match bump(1) { 1 => C.Red, _ => C.Blue }))",
    "",
  ].join("\n");
  const compiled = compile(source);
  const printed = runModule(writeModule("subject-once", compiled.code));
  assert.equal(printed, ["1", "1"].join("\n"), "bump must run once and pick must answer 1");
});

// ---- 7. determinism ---------------------------------------------------------------------------

test("js backend: a match emits the same text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = emitJsModule(hirOf(source));
    const second = emitJsModule(hirOf(source));
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});
