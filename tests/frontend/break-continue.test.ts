/** GAP-17 acceptance test — `break` and `continue` in the language.
 *
 * The gap was recorded in the parser: `break` reported E2001 ("Found 'break' where an expression
 * was expected"), so no Setu program could leave a loop early or skip an iteration. Both words
 * were already lexer keywords (`src/frontend/lexer.ts`), so the work was the four passes after
 * the lexer: parse the statement, check it, lower it to the HIR, emit it for the JavaScript
 * target.
 *
 * What the plan says, and where:
 *
 *   - LANG-048 (`reference/loop-control.md`): "break leaves the innermost loop; continue skips
 *     to the next iteration", "A break outside a loop is a syntax error, reported with the
 *     nearest enclosing function as context", and "All targets have a direct mapping" — so the
 *     JavaScript lowering is `break;` and `continue;`;
 *   - LANG-053 (`reference/defer.md`): a `defer` runs when its enclosing block exits, in reverse
 *     order of declaration; the JavaScript backend lowers a block that holds a `defer` to
 *     `try`/`finally` (GAP-14), so a `break` in such a block sits in the `try` and the `finally`
 *     still runs the deferred calls before the `break` takes effect;
 *   - E2013 "break outside a loop" and E2014 "continue outside a loop"
 *     (`docs/setu-plan/02-compiler/diagnostics/E2013.md`, `E2014.md`) — the plan's own codes for
 *     the two errors. The plan puts them in the parser family ("Phase | parser"); they are
 *     reported by the type checker, which is the first pass that knows what encloses a statement
 *     (see summary.md and the note on `LOOP_CONTROL_DIAGNOSTIC_TABLE`).
 *
 * The grammar page (`docs/setu-plan/01-language/grammar/statements.md`, GRAM-004) lists the
 * statement productions and names neither `break` nor `continue`, and no page defines a labelled
 * loop (`LANG-049`'s `break outer` has no production the parser can build). So the two statements
 * parse in their unlabelled form only, and `break outer` is E2001 — section 7 pins that.
 *
 * Sections of the test:
 *   1. the acceptance case: "loops: break and continue", run under node;
 *   2. the parser: the two statements are CST nodes of their own, and the tree stays lossless;
 *   3. the checker: E2013 and E2014 outside a loop, and no diagnostic inside one;
 *   4. the HIR: the two statements lower, with their spans;
 *   5. the JavaScript text: `break;` and `continue;`, and the `try`/`finally` of a defer;
 *   6. the fixture inventory and the fixtures run, printing what they print;
 *   7. the gaps this package leaves: labelled break, and a break in a block used as a value.
 *
 * Plan: LANG-048, LANG-049, LANG-053, LANG-029 (never), GRAM-004, E2013, E2014, GAP-17.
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
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { cstText, type CstNode } from "../../src/frontend/cst.js";
import { format } from "../../src/frontend/formatter.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { checkExpressions } from "../../src/typecheck/check.js";
import { LOOP_CONTROL_DIAGNOSTIC_TABLE } from "../../src/typecheck/diagnostics.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "break-continue");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-for-break.setu",
  "02-for-continue.setu",
  "03-while-break-continue.setu",
  "04-nested-inner-only.setu",
  "05-break-with-defer.setu",
  "06-continue-with-defer.setu",
];

/** What each fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  // 1 + 2 + 3, then `n > 3` breaks before adding 4
  "01-for-break.setu": "6",
  // 1 + 2 + 4 + 5: 3 is skipped by `continue`
  "02-for-continue.setu": "12",
  // the `while` stops at 6 and `i` is 6 when it leaves: 1 + 2 + 4 + 5
  "03-while-break-continue.setu": ["12", "6"].join("\n"),
  // the inner `break` leaves the inner loop only, so the outer one runs its three times
  "04-nested-inner-only.setu": "3",
  // iteration 1 prints 0 then its deferred 1; iteration 2 breaks and its deferred 2 still runs
  "05-break-with-defer.setu": ["0", "1", "2", "9"].join("\n"),
  // every iteration runs its defer on the way out, `continue` and all
  "06-continue-with-defer.setu": ["0", "1", "2", "0", "3", "9"].join("\n"),
};

/** The program the acceptance test runs: a `for` loop that skips 2 and stops at 5. */
const ACCEPTANCE_SOURCE = [
  "fn main() -> int effect[io] {",
  "  let mut total = 0",
  "  for n in [1, 2, 3, 4, 5] {",
  "    if n == 2 {",
  "      continue",
  "    }",
  "    if n == 5 {",
  "      break",
  "    }",
  "    total += n",
  "  }",
  "  print(total)",
  "  return 0",
  "}",
  "main()",
  "",
].join("\n");

/** A fresh temporary directory for the emitted modules of one test. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-break-continue-"));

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

/** The codes `setuc check` reports for a source text, in pass order. */
function checkCodes(source: string): readonly string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

/** The parse tree of one source text, insisting the lexer had nothing to say about it. */
function parseSource(source: string): CstNode {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    "the source must be lexically valid",
  );
  return parse(lexed.tokens).tree;
}

/** The nested CST nodes of one kind, in source order. */
function cstNodesOfKind(node: CstNode, kind: string): CstNode[] {
  const out: CstNode[] = [];
  const visit = (current: CstNode): void => {
    if (current.kind === kind) out.push(current);
    for (const child of current.children) if (child.kind !== "token") visit(child);
  };
  visit(node);
  return out;
}

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the source must lower to an HIR clean");
  return hir.hir;
}

/** The emitted text of the module initialiser: everything after the declarations. */
function initText(code: string): string {
  const marker = "// ---- module initialiser ----";
  const at = code.indexOf(marker);
  return at === -1 ? code : code.slice(at + marker.length);
}

// ---- 1. the acceptance case ------------------------------------------------------------------

test("loops: break and continue", () => {
  // Parse: the two statements are CST nodes, not an E2001.
  const tree = parseSource(ACCEPTANCE_SOURCE);
  assert.equal(cstNodesOfKind(tree, "breakStmt").length, 1, "one `break` in the program");
  assert.equal(cstNodesOfKind(tree, "continueStmt").length, 1, "one `continue` in the program");

  // Check: the program is clean — no diagnostic, and no E2001 at either word.
  assert.deepEqual(checkCodes(ACCEPTANCE_SOURCE), [], "the acceptance program must check clean");

  // Lower: the two statements reach the HIR.
  const hir = hirOf(ACCEPTANCE_SOURCE);
  const main = hir.declarations.find((declaration) => declaration.kind === "function");
  assert.ok(main !== undefined && main.kind === "function", "the module declares `main`");
  assert.ok(
    main.body.statements.some((statement) => statement.kind === "forStmt"),
    "the loop is the statement of `main`",
  );

  // Compile and run: 1 + 3 + 4 = 8 — 2 is skipped by `continue`, and 5 breaks before adding.
  const compiled = compile(ACCEPTANCE_SOURCE);
  assert.deepEqual(compiled.codes, [], "the compile must report no diagnostic");
  assert.equal(
    runModule(writeModule("acceptance", compiled.code)),
    "8",
    "the program must print 8: 2 skipped by continue, 5 not added because of break",
  );
});

// ---- 2. the parser ---------------------------------------------------------------------------

test("frontend: break and continue parse as statements of their own", () => {
  // The lexer already knew both words: they are keywords, not identifiers.
  for (const word of ["break", "continue"]) {
    const lexed = lex(`${word}\n`);
    const first = lexed.tokens[0];
    assert.ok(first !== undefined, `${word}: the lexer must emit a token`);
    assert.equal(first.kind, "keyword", `${word} is a keyword`);
    assert.equal(first.text, word);
  }

  // The parser gives each a node of its own, and the tree stays lossless.
  const source = "for x in xs {\n  if x > 1 {\n    break\n  }\n  continue\n}\n";
  const tree = parseSource(source);
  assert.equal(cstText(tree), source, "the CST is the source text, byte for byte");
  const breaks = cstNodesOfKind(tree, "breakStmt");
  const continues = cstNodesOfKind(tree, "continueStmt");
  assert.equal(breaks.length, 1, "one breakStmt node");
  assert.equal(continues.length, 1, "one continueStmt node");
  // The node holds one leaf: the keyword itself, with the indentation it carries as trivia.
  assert.equal(
    cstText(breaks[0] ?? tree).trim(),
    "break",
    "the breakStmt node holds the keyword alone",
  );
  assert.equal(
    cstText(continues[0] ?? tree).trim(),
    "continue",
    "the continueStmt node holds the keyword alone",
  );

  // The statement is a statement at the top level too: the parser does not ask about loops.
  for (const statement of ["break", "continue"]) {
    const parsed = parse(lex(`${statement}\n`).tokens);
    assert.deepEqual(
      parsed.diagnostics.map((diagnostic) => diagnostic.code),
      [],
      `${statement}: the parser reports nothing — whether a loop encloses it is E2013/E2014`,
    );
  }

  // The formatter is a layout pass over the CST, so it keeps both words where they were.
  assert.equal(format(source), source, "the formatter round-trips break and continue");
});

// ---- 3. the checker --------------------------------------------------------------------------

test("typecheck: break and continue need an enclosing loop (E2013, E2014)", () => {
  // The plan's records: the code, title, cause and fix are the plan's, not this package's.
  assert.deepEqual(LOOP_CONTROL_DIAGNOSTIC_TABLE.E2013, {
    code: "E2013",
    severity: "error",
    title: "break outside a loop",
    cause: "break appears where no loop encloses it.",
    fix: "Remove the break, or add the loop.",
  });
  assert.deepEqual(LOOP_CONTROL_DIAGNOSTIC_TABLE.E2014, {
    code: "E2014",
    severity: "error",
    title: "continue outside a loop",
    cause: "continue appears where no loop encloses it.",
    fix: "Remove the continue, or add the loop.",
  });

  /** The loop-control diagnostics of one source text, with the title the reader sees. */
  const loopDiagnostics = (source: string): string[] => {
    const lexed = lex(source);
    const lowered = lowerCstToAst(parse(lexed.tokens).tree);
    const resolution = resolveNames(lowered.ast);
    return checkExpressions(resolution.ast, resolution)
      .diagnostics.filter((diagnostic) => diagnostic.code === "E2013" || diagnostic.code === "E2014")
      .map((diagnostic) => `${diagnostic.code}:${diagnostic.title}`);
  };

  // At the top level of a module: no loop, no function either.
  assert.deepEqual(loopDiagnostics("break\n"), ["E2013:break outside a loop"], "module-level break");
  assert.deepEqual(
    loopDiagnostics("continue\n"),
    ["E2014:continue outside a loop"],
    "module-level continue",
  );

  // Inside a function body that has no loop.
  assert.deepEqual(
    loopDiagnostics("fn f() -> int {\n  break\n  return 0\n}\n"),
    ["E2013:break outside a loop"],
    "a break in a function body with no loop",
  );
  assert.deepEqual(
    loopDiagnostics("fn f() -> int {\n  continue\n  return 0\n}\n"),
    ["E2014:continue outside a loop"],
    "a continue in a function body with no loop",
  );

  // A lambda body is a function of its own: the loop around the lambda does not enclose it.
  assert.deepEqual(
    loopDiagnostics("fn f(xs: int) -> int {\n  for x in xs {\n    let g = fn () { break }\n  }\n  return 0\n}\n"),
    ["E2013:break outside a loop"],
    "a break in a lambda body written inside a loop",
  );

  // A `defer` body runs when its block exits, not inside the loop it is written in.
  assert.deepEqual(
    loopDiagnostics("fn f(xs: int) -> int {\n  for x in xs {\n    defer { continue }\n  }\n  return 0\n}\n"),
    ["E2014:continue outside a loop"],
    "a continue in a defer body written inside a loop",
  );

  // Inside a loop — a `for`, a `while`, and either of them nested — both are fine.
  assert.deepEqual(
    loopDiagnostics("fn f(xs: int) -> int {\n  for x in xs {\n    break\n  }\n  while true {\n    continue\n  }\n  return 0\n}\n"),
    [],
    "a break in a for loop and a continue in a while loop",
  );
  assert.deepEqual(
    loopDiagnostics(
      "fn f(xs: int, ready: bool) -> int {\n  for x in xs {\n    while ready {\n      if ready {\n        continue\n      }\n      break\n    }\n    break\n  }\n  return 0\n}\n",
    ),
    [],
    "nested loops: every break and continue has a loop around it",
  );

  // A loop's *condition* is not inside the loop: `while` tests it before the body runs.
  assert.deepEqual(
    loopDiagnostics("fn f() -> int {\n  while true {\n    break\n  }\n  return 0\n}\n"),
    [],
    "the body of a while loop is inside the loop",
  );

  // The two errors are the only ones the statement can produce: `break` is not an expression, so
  // it cannot be used where a value is expected.
  const asValue = checkCodes("fn f() -> int {\n  let x = break\n  return x\n}\n");
  assert.ok(
    asValue.includes("E2001") || asValue.includes("E2013"),
    `break in a value position is rejected: ${asValue.join(", ")}`,
  );
});

// ---- 4. the HIR ------------------------------------------------------------------------------

test("hir: break and continue lower to statements with their spans", () => {
  const source = "for x in xs {\n  break\n  continue\n}\n";
  const hir = hirOf(source);
  const loop = hir.init.statements[0];
  assert.ok(loop !== undefined && loop.kind === "forStmt", "the module holds the for loop");
  const kinds = loop.body.statements.map((statement) => statement.kind);
  assert.deepEqual(kinds, ["breakStmt", "continueStmt"], "both statements lower to the HIR");
  const [brk, cont] = loop.body.statements;
  assert.ok(brk !== undefined && cont !== undefined);
  assert.equal(source.slice(brk.span.start, brk.span.end), "break", "the break's span is its word");
  assert.equal(
    source.slice(cont.span.start, cont.span.end),
    "continue",
    "the continue's span is its word",
  );
});

// ---- 5. the JavaScript text ------------------------------------------------------------------

test("js backend: break and continue emit as the JavaScript statements of the same name", () => {
  const source = "fn main() -> int effect[io] {\n  for n in [1, 2, 3] {\n    if n == 2 {\n      continue\n    }\n    if n == 3 {\n      break\n    }\n    print(n)\n  }\n  return 0\n}\nmain()\n";
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, [], "the program compiles with no diagnostic");
  const text = compiled.code;
  assert.ok(text.includes("continue;"), "the continue is a JavaScript continue");
  assert.ok(text.includes("break;"), "the break is a JavaScript break");
  assert.ok(
    /for \(const n of .*\) \{/.test(text),
    "the loop stays a JavaScript for-of loop, so the break leaves it",
  );

  // LANG-048: "All targets have a direct mapping" — nothing is simulated with a flag variable.
  assert.equal(
    text.includes("__break") || text.includes("__continue"),
    false,
    "no flag variable is invented for the loop control",
  );
});

test("js backend: a break or continue in a block with a defer still runs the deferred calls", () => {
  // The block that holds the `defer` is a `try`/`finally` (GAP-14). The `break` sits in the
  // `try`, so JavaScript runs the `finally` — the deferred call — before the `break` leaves
  // the loop. The emitted text shows both halves.
  const source = [
    "fn main() -> int effect[io] {",
    "  for n in [1, 2, 3] {",
    "    defer print(n)",
    "    if n == 2 {",
    "      break",
    "    }",
    "    print(0)",
    "  }",
    "  print(9)",
    "  return 0",
    "}",
    "main()",
    "",
  ].join("\n");
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, [], "the program compiles with no diagnostic");
  assert.ok(
    /try \{\n(\s+).*break;/s.test(compiled.code),
    "the break is inside the try of the defer's block",
  );
  assert.ok(compiled.code.includes("} finally {"), "the deferred call is in the finally");
  assert.ok(
    compiled.code.indexOf("break;") < compiled.code.indexOf("} finally {"),
    "the break comes before the finally in the emitted text",
  );

  // And it runs: iteration 1 prints 0 then its deferred 1; iteration 2 breaks, and its deferred
  // 2 still runs before the loop is left; then the statement after the loop prints 9.
  assert.equal(
    runModule(writeModule("defer-break", compiled.code)),
    ["0", "1", "2", "9"].join("\n"),
    "the deferred call must run when the loop body exits by break",
  );

  // The same for `continue`: the deferred call runs, then the loop advances.
  const continued = [
    "fn main() -> int effect[io] {",
    "  for n in [1, 2] {",
    "    defer print(n)",
    "    if n == 1 {",
    "      continue",
    "    }",
    "    print(0)",
    "  }",
    "  return 0",
    "}",
    "main()",
    "",
  ].join("\n");
  assert.deepEqual(compile(continued).codes, [], "the continue program compiles clean");
  assert.equal(
    runModule(writeModule("defer-continue", compile(continued).code)),
    ["1", "0", "2"].join("\n"),
    "the deferred call must run when the loop body exits by continue",
  );
});

// ---- 6. the fixtures -------------------------------------------------------------------------

test("frontend: the break-continue fixture inventory", () => {
  const names = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(names, FIXTURE_NAMES, "the fixture folder must hold the cases this test walks");
  for (const name of names) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.ok(
      source.includes("break") || source.includes("continue"),
      `${name} must hold a break or a continue`,
    );
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have an expected output`);
  }
});

test("frontend: the break-continue fixtures compile and print what they print", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.deepEqual(checkCodes(source), [], `${name} must check clean`);
    const compiled = compile(source);
    assert.deepEqual(compiled.codes, [], `${name} must compile with no diagnostic`);
    const printed = runModule(writeModule(name.replace(/\.setu$/, ""), compiled.code));
    assert.equal(printed, EXPECTED_OUTPUT[name], `${name}: the printed output`);
  }
});

// ---- 7. the gaps this package leaves ---------------------------------------------------------

test("frontend: the labelled form is not in the statement grammar, and is reported as E2001", () => {
  // LANG-049 (`reference/labelled-break.md`) writes `break outer`, but the statement grammar
  // (GRAM-004, `grammar/statements.md`) has no production for a label on a loop and none for
  // `break ident`. The parser therefore cannot carry a label, and `break outer` is E2001 at the
  // word after `break` — recorded in summary.md as the part of LANG-049 this package leaves.
  for (const keyword of ["break", "continue"]) {
    const source = `fn f(xs: int) -> int {\n  for x in xs {\n    ${keyword} outer\n  }\n  return 0\n}\n`;
    const lexed = lex(source);
    const parsed = parse(lexed.tokens);
    const e2001 = parsed.diagnostics.filter((diagnostic) => diagnostic.code === "E2001");
    assert.equal(e2001.length, 1, `${keyword} outer: one E2001, not a cascade`);
    const diagnostic = e2001[0];
    assert.ok(diagnostic !== undefined);
    assert.ok(
      diagnostic.cause.includes(`'outer' after '${keyword}'`),
      `${keyword} outer: the cause names the word after the keyword`,
    );
    assert.equal(
      source.slice(diagnostic.span.start, diagnostic.span.end),
      "outer",
      "the diagnostic points at the label",
    );
    // The tree is still lossless: the word is kept in an `error` node.
    assert.equal(cstText(parsed.tree), source, `${keyword} outer: the tree is still lossless`);
  }
});

test("js backend: a break in a block used as a value is reported (E8902), not emitted as text node rejects", () => {
  // An if-expression branch that holds statements is an arrow IIFE in this target, and JavaScript
  // has no `break` that leaves a loop from inside a function. LANG-048's rule — "a target that
  // cannot express it fails with an E8xxx code, never by changing behaviour" — is what the
  // emitter does here.
  const source =
    "fn f(xs: int, ready: bool) -> int {\n  for x in xs {\n    let y = if ready { break } else { 1 }\n  }\n  return 0\n}\n";
  const emitted = emitSource(source, "js");
  const codes = emitted.diagnostics.map((diagnostic) => diagnostic.code);
  assert.ok(codes.includes("E8902"), `the emitter reports the construct: ${codes.join(", ")}`);
  assert.equal(emitted.ok, false, "the module is not reported as a clean build");
});

test("js backend: a program with break and continue emits byte-identical text twice", () => {
  // The emitter is a pure function of the HIR (WP-026): the same module always gives the same
  // text, which is what the build's determinism gate compares.
  const first = emitJsModule(hirOf(ACCEPTANCE_SOURCE)).code;
  const second = emitJsModule(hirOf(ACCEPTANCE_SOURCE)).code;
  assert.equal(first, second, "two emissions of the same module are identical");
  assert.ok(initText(first).includes("main();"), "the initialiser still calls main");
});
