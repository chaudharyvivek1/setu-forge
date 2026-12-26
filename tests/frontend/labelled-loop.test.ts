/** AUDIT-P2 acceptance test — labelled loops: `outer: for …`, `break outer`, `continue outer`.
 *
 * The audit finding (docs/audit/REPOSITORY_AUDIT.md, P2) recorded that the language had no
 * labelled `break`/`continue`: the unlabelled statements worked (GAP-17), but a loop label and
 * `break outer` were E2001. This package adds the construct on the JavaScript target, end to end.
 *
 * What the plan says, and where:
 *
 *   - LANG-049 (`docs/setu-plan/01-language/reference/labelled-break.md`): "A label names a loop
 *     so an inner loop can break or continue the outer one", syntax `outer: for i in 0..n { for
 *     j in 0..m { break outer } }`, "Labels are lexical and never escape their block; a duplicate
 *     label in the same block is an error", "Lowering to targets — JS: labels", and "a target
 *     that cannot express it fails with an E8xxx code, never by changing behaviour";
 *   - LANG-048 (`reference/loop-control.md`): `break`/`continue` without a label, and E2013/E2014
 *     outside a loop;
 *   - E3020 "Label not found" and E3021 "Duplicate label"
 *     (`docs/setu-plan/02-compiler/diagnostics/E3020.md`, `E3021.md`) — the plan's own codes for
 *     the two errors. The plan puts both in the name-resolution family ("Phase | name
 *     resolution"); they are reported by the type checker, for the same reason E2013/E2014 are:
 *     the checker is the pass that knows which labelled loops enclose a statement (see
 *     summary.md and the note on `LABEL_DIAGNOSTIC_TABLE`).
 *
 * The statement grammar (`docs/setu-plan/01-language/grammar/statements.md`, GRAM-004) defines no
 * label production at all — it names neither `break`, nor `continue`, nor a label on a loop. The
 * smallest honest form that carries LANG-049's syntax is therefore what this package implements,
 * and what section 7 pins as a gap:
 *
 *   - a label on a `for` or a `while` loop, and on nothing else (`outer: { }` is not a form);
 *   - `break <label>` / `continue <label>` pointing at an enclosing labelled loop;
 *   - an unknown label is E3020; a duplicate label is E3021 (see summary.md for the one place
 *     this package reads the rule wider than the plan's sentence);
 *   - a label does not cross a function boundary: a lambda body and a `defer` body start with no
 *     labels in scope, exactly as they start at loop depth 0 for E2013/E2014.
 *
 * Sections of the test:
 *   1. the acceptance case: "loops: labelled break and continue", run under node;
 *   2. the parser: the label is kept as an `ident` leaf, the tree stays lossless, the formatter
 *      round-trips, and the unlabelled forms still parse;
 *   3. the checker: E3020 and E3021, and the loop rules of LANG-048 unchanged;
 *   4. the HIR: the label reaches the loop and the statement;
 *   5. the JavaScript text: `outer: for (const i of …)`, `break outer;`, `continue outer;`, and
 *      the E8902 the target reports when a labelled break cannot be expressed;
 *   6. the fixture inventory and the fixtures run, printing what they print;
 *   7. the gap: the grammar page defines no label production, and a label is a loop's only.
 *
 * Plan: LANG-049, LANG-048, LANG-053 (defer), LANG-029 (never), GRAM-004, E3020, E3021, E2013,
 * E2014, E8902, AUDIT-P2.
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
import { LABEL_DIAGNOSTIC_TABLE } from "../../src/typecheck/diagnostics.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "labelled-loop");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-for-break-outer.setu",
  "02-for-continue-outer.setu",
  "03-while-break-outer.setu",
  "04-nested-three.setu",
  "05-label-with-defer.setu",
  "06-unlabelled-still-innermost.setu",
];

/** What each fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  // i=1: j=1 counts one pair, j=2 counts a second and leaves both loops
  "01-for-break-outer.setu": "2",
  // one count per outer iteration: `continue outer` at j == 2 skips j == 2 and j == 3
  "02-for-continue-outer.setu": "3",
  // the inner while counts four pairs, then `break outer` leaves; `i` is 1 when it does
  "03-while-break-outer.setu": ["4", "1"].join("\n"),
  // `continue b` always skips the tail of the middle loop, so `fell_through` stays 0
  "04-nested-three.setu": ["5", "0"].join("\n"),
  // iteration (1,1) prints 0 then its deferred 1; (1,2) breaks outer and its deferred 2 still runs
  "05-label-with-defer.setu": ["0", "1", "2", "9"].join("\n"),
  // the unlabelled `break` leaves the inner loop only, so each of the three outer runs adds one
  "06-unlabelled-still-innermost.setu": "3",
};

/** The program the acceptance test runs: `continue outer` skips a column, `break outer` stops. */
const ACCEPTANCE_SOURCE = [
  "fn main() -> int effect[io] {",
  "  let mut total = 0",
  "  outer: for i in [1, 2, 3] {",
  "    for j in [1, 2, 3] {",
  "      if j == 2 {",
  "        continue outer",
  "      }",
  "      if i == 3 {",
  "        break outer",
  "      }",
  "      total += 1",
  "    }",
  "  }",
  "  print(total)",
  "  return 0",
  "}",
  "main()",
  "",
].join("\n");

/** A fresh temporary directory for the emitted modules of one test. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-labelled-loop-"));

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
  const parsed = parse(lexed.tokens);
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

test("loops: labelled break and continue", () => {
  // Parse: the label is a leaf of the loop's node and of the statement's node — not an E2001.
  const tree = parseSource(ACCEPTANCE_SOURCE);
  const loops = cstNodesOfKind(tree, "forStmt");
  assert.equal(loops.length, 2, "two for loops in the program");
  assert.equal(
    cstText(loops[0] ?? tree).trim().startsWith("outer: for i in"),
    true,
    "the outer loop carries its label",
  );
  assert.equal(
    cstNodesOfKind(tree, "continueStmt").length,
    1,
    "one labelled continue in the program",
  );
  assert.equal(cstNodesOfKind(tree, "breakStmt").length, 1, "one labelled break in the program");
  assert.equal(cstText(tree), ACCEPTANCE_SOURCE, "the CST is the source text, byte for byte");

  // Check: the program is clean — no diagnostic at all, so no E3020 on either label.
  assert.deepEqual(checkCodes(ACCEPTANCE_SOURCE), [], "the acceptance program must check clean");

  // Lower: the label reaches the HIR, on the loop and on both statements.
  const hir = hirOf(ACCEPTANCE_SOURCE);
  const main = hir.declarations.find((declaration) => declaration.kind === "function");
  assert.ok(main !== undefined && main.kind === "function", "the module declares `main`");
  const outer = main.body.statements.find((statement) => statement.kind === "forStmt");
  assert.ok(outer !== undefined && outer.kind === "forStmt", "the labelled loop is a statement");
  assert.equal(outer.label, "outer", "the loop's label is in the HIR");
  const inner = outer.body.statements.find((statement) => statement.kind === "forStmt");
  assert.ok(inner !== undefined && inner.kind === "forStmt", "the inner loop is unlabelled");
  assert.equal(inner.label, null, "an unlabelled loop has no label in the HIR");
  // Both statements sit inside the inner loop's `if`s, so they are found by walking the body.
  const labels: (string | null)[] = [];
  const collect = (node: HirNode): void => {
    if (node.kind === "breakStmt" || node.kind === "continueStmt") labels.push(node.label);
    for (const child of hirChildren(node)) collect(child);
  };
  collect(inner);
  assert.deepEqual(labels, ["outer", "outer"], "both statements carry the label they name");

  // Compile and run: i=1 adds 1 then `continue outer`; i=2 adds 1 then `continue outer`; i=3
  // leaves at once by `break outer`. So the total is 2.
  const compiled = compile(ACCEPTANCE_SOURCE);
  assert.deepEqual(compiled.codes, [], "the compile must report no diagnostic");
  assert.equal(
    runModule(writeModule("acceptance", compiled.code)),
    "2",
    "the program must print 2: `continue outer` skips a column, `break outer` stops at i == 3",
  );
});

// ---- 2. the parser ---------------------------------------------------------------------------

test("frontend: a loop label and a labelled break/continue parse and keep the tree lossless", () => {
  const source = [
    "fn f() -> int {",
    "  outer: for i in xs {",
    "    inner: while true {",
    "      break outer",
    "    }",
    "    continue inner",
    "  }",
    "  return 0",
    "}",
    "",
  ].join("\n");
  const tree = parseSource(source);
  assert.equal(cstText(tree), source, "the CST is the source text, byte for byte");

  // The label is the first two leaves of the loop's node: the name and the colon.
  const loops = cstNodesOfKind(tree, "forStmt");
  assert.equal(loops.length, 1, "one forStmt node");
  assert.equal(
    cstText(loops[0] ?? tree).trim().startsWith("outer: for i in xs {"),
    true,
    "the forStmt node starts at its label",
  );
  const whiles = cstNodesOfKind(tree, "whileStmt");
  assert.equal(whiles.length, 1, "one whileStmt node");
  assert.equal(
    cstText(whiles[0] ?? tree).trim().startsWith("inner: while true {"),
    true,
    "the whileStmt node starts at its label",
  );

  // The statement nodes hold the keyword and the label.
  const breaks = cstNodesOfKind(tree, "breakStmt");
  const continues = cstNodesOfKind(tree, "continueStmt");
  assert.equal(breaks.length, 1, "one breakStmt node");
  assert.equal(continues.length, 1, "one continueStmt node");
  assert.equal(cstText(breaks[0] ?? tree).trim(), "break outer", "the break holds its label");
  assert.equal(
    cstText(continues[0] ?? tree).trim(),
    "continue inner",
    "the continue holds its label",
  );

  // No new CST kind was invented: the label rides on the existing nodes.
  assert.equal(cstNodesOfKind(tree, "error").length, 0, "no token was left in an error node");

  // The formatter is a layout pass over the CST, so it round-trips the labelled forms.
  assert.equal(format(source), source, "the formatter round-trips labels");

  // The unlabelled forms still parse, and a word after the keyword is the label and nothing else.
  const unlabelled = "for i in xs {\n  while true {\n    break\n  }\n  continue\n}\n";
  assert.deepEqual(
    parse(lex(unlabelled).tokens).diagnostics.map((diagnostic) => diagnostic.code),
    [],
    "the unlabelled forms still parse with no diagnostic",
  );
  const twoWords = parse(lex("for i in xs {\n  break a b\n}\n").tokens);
  assert.equal(
    twoWords.diagnostics.filter((diagnostic) => diagnostic.code === "E2001").length,
    1,
    "a second word after the label is E2001, not a second label",
  );
});

test("frontend: the AST carries the label on the loop and on the statement", () => {
  const source = "fn f() -> int {\n  outer: while true {\n    break outer\n  }\n  return 0\n}\n";
  const lowered = lowerCstToAst(parseSource(source));
  assert.deepEqual(lowered.diagnostics, [], "the source lowers to an AST clean");
  const fn = lowered.ast.items.find((item) => item.kind === "fnDecl");
  assert.ok(fn !== undefined && fn.kind === "fnDecl", "the module declares the function");
  const loop = fn.body.statements[0];
  assert.ok(loop !== undefined && loop.kind === "whileStmt", "the body holds the labelled loop");
  assert.equal(loop.label, "outer", "the while statement carries its label");
  const brk = loop.body.statements[0];
  assert.ok(brk !== undefined && brk.kind === "breakStmt", "the body holds the break");
  assert.equal(brk.label, "outer", "the break statement carries the label it names");

  // An unlabelled loop and an unlabelled break carry `null`, not an empty string.
  const plain = lowerCstToAst(parseSource("for i in xs {\n  break\n}\n")).ast;
  const plainLoop = plain.items[0];
  assert.ok(plainLoop !== undefined && plainLoop.kind === "forStmt");
  assert.equal(plainLoop.label, null, "an unlabelled for has no label");
  const plainBreak = plainLoop.body.statements[0];
  assert.ok(plainBreak !== undefined && plainBreak.kind === "breakStmt");
  assert.equal(plainBreak.label, null, "an unlabelled break has no label");
});

// ---- 3. the checker --------------------------------------------------------------------------

test("typecheck: a label must name an enclosing labelled loop (E3020), and labels are lexical", () => {
  // The plan's records: the code, title, cause and fix are the plan's, not this package's.
  assert.deepEqual(LABEL_DIAGNOSTIC_TABLE.E3020, {
    code: "E3020",
    severity: "error",
    title: "Label not found",
    cause: "break or continue names a label that is not in scope.",
    fix: "Check the label spelling.",
  });
  assert.deepEqual(LABEL_DIAGNOSTIC_TABLE.E3021, {
    code: "E3021",
    severity: "error",
    title: "Duplicate label",
    cause: "Two loops in one block share a label.",
    fix: "Rename one label.",
  });

  /** The label diagnostics of one source text, as code and detail. */
  const labelDiagnostics = (source: string): string[] => {
    const lowered = lowerCstToAst(parse(lex(source).tokens).tree);
    const resolution = resolveNames(lowered.ast);
    return checkExpressions(resolution.ast, resolution)
      .diagnostics.filter((diagnostic) => diagnostic.code === "E3020" || diagnostic.code === "E3021")
      .map((diagnostic) => `${diagnostic.code}:${diagnostic.detail}`);
  };

  // A label no loop in scope carries: E3020, for both statements, and the detail names the label.
  assert.deepEqual(
    labelDiagnostics("fn f() -> int {\n  outer: for i in [1, 2] {\n    break nope\n  }\n  return 0\n}\n"),
    ["E3020:No labelled loop named 'nope' encloses this 'break'."],
    "an unknown label on break",
  );
  assert.deepEqual(
    labelDiagnostics("fn f() -> int {\n  outer: for i in [1, 2] {\n    continue nope\n  }\n  return 0\n}\n"),
    ["E3020:No labelled loop named 'nope' encloses this 'continue'."],
    "an unknown label on continue",
  );

  // The label must be on an enclosing loop: one written after the loop is out of scope.
  assert.deepEqual(
    labelDiagnostics("fn f() -> int {\n  outer: for i in [1, 2] {\n  }\n  break outer\n  return 0\n}\n"),
    ["E3020:No labelled loop named 'outer' encloses this 'break'."],
    "a label used after its loop is out of scope",
  );

  // A loop's label is not visible from a sibling loop's body.
  assert.deepEqual(
    labelDiagnostics(
      "fn f() -> int {\n  outer: for i in [1, 2] {\n  }\n  for j in [1, 2] {\n    break outer\n  }\n  return 0\n}\n",
    ),
    ["E3020:No labelled loop named 'outer' encloses this 'break'."],
    "a sibling loop's label is not in scope",
  );

  // A lambda body is a function of its own: the label around the lambda does not reach into it.
  assert.deepEqual(
    labelDiagnostics(
      "fn f() -> int {\n  outer: for i in [1, 2] {\n    let g = fn () { break outer }\n  }\n  return 0\n}\n",
    ),
    ["E3020:No labelled loop named 'outer' encloses this 'break'."],
    "a labelled break in a lambda body written inside the labelled loop",
  );

  // A `defer` body runs when its block exits, not inside the loop it is written in.
  assert.deepEqual(
    labelDiagnostics(
      "fn f() -> int {\n  outer: for i in [1, 2] {\n    defer { break outer }\n  }\n  return 0\n}\n",
    ),
    ["E3020:No labelled loop named 'outer' encloses this 'break'."],
    "a labelled break in a defer body written inside the labelled loop",
  );

  // A label with no loop around it at all is E3020, not E2013: the label is what it names.
  assert.deepEqual(
    checkCodes("break outer\n"),
    ["E3020"],
    "a labelled break at module level names a label no loop carries",
  );

  // Duplicate labels (LANG-049: "a duplicate label in the same block is an error").
  assert.deepEqual(
    labelDiagnostics(
      "fn f() -> int {\n  a: for i in [1, 2] {\n  }\n  a: for j in [1, 2] {\n  }\n  return 0\n}\n",
    ),
    ["E3021:Two loops in this block share the label 'a'."],
    "two loops of one block with the same label",
  );
  assert.deepEqual(
    labelDiagnostics(
      "fn f() -> int {\n  a: for i in [1, 2] {\n    a: for j in [1, 2] {\n      break a\n    }\n  }\n  return 0\n}\n",
    ),
    ["E3021:The label 'a' is already the label of an enclosing loop."],
    "an inner loop repeating an enclosing loop's label",
  );

  // LANG-048's rules are unchanged: the unlabelled forms still need an enclosing loop.
  assert.deepEqual(checkCodes("break\n"), ["E2013"], "a bare break at module level is E2013");
  assert.deepEqual(checkCodes("continue\n"), ["E2014"], "a bare continue at module level is E2014");
  assert.deepEqual(
    checkCodes("fn f() -> int {\n  break\n  return 0\n}\n"),
    ["E2013"],
    "a bare break in a function with no loop is E2013",
  );

  // And the forms that are right are clean.
  for (const source of [
    "fn f() -> int {\n  outer: for i in [1, 2] {\n    break outer\n  }\n  return 0\n}\n",
    "fn f() -> int {\n  outer: for i in [1, 2] {\n    continue outer\n  }\n  return 0\n}\n",
    "fn f() -> int {\n  outer: while true {\n    break outer\n  }\n  return 0\n}\n",
    "fn f() -> int {\n  a: for i in [1, 2] {\n    b: for j in [1, 2] {\n      continue b\n    }\n    break a\n  }\n  return 0\n}\n",
    "fn f() -> int {\n  outer: for i in [1, 2] {\n    break\n  }\n  return 0\n}\n",
  ]) {
    assert.deepEqual(checkCodes(source), [], `must check clean: ${source.replace(/\n/g, " ")}`);
  }
});

// ---- 4. the HIR ------------------------------------------------------------------------------

test("hir: the label lowers to the loop and to the statement, with spans intact", () => {
  const source = "outer: while true {\n  break outer\n  continue outer\n}\n";
  const hir = hirOf(source);
  const loop = hir.init.statements[0];
  assert.ok(loop !== undefined && loop.kind === "whileStmt", "the module holds the labelled while");
  assert.equal(loop.label, "outer", "the loop's label is in the HIR");
  const kinds = loop.body.statements.map((statement) => statement.kind);
  assert.deepEqual(kinds, ["breakStmt", "continueStmt"], "both statements lower to the HIR");
  const [brk, cont] = loop.body.statements;
  assert.ok(brk !== undefined && brk.kind === "breakStmt");
  assert.ok(cont !== undefined && cont.kind === "continueStmt");
  assert.equal(brk.label, "outer", "the break carries the label");
  assert.equal(cont.label, "outer", "the continue carries the label");
  // The statement's span still covers the keyword and the label.
  assert.equal(source.slice(brk.span.start, brk.span.end), "break outer", "the break's span");
  assert.equal(source.slice(cont.span.start, cont.span.end), "continue outer", "the continue's span");
});

// ---- 5. the JavaScript text ------------------------------------------------------------------

test("js backend: a labelled loop emits a JavaScript label, and the statements name it", () => {
  const source = [
    "fn main() -> int effect[io] {",
    "  outer: for i in [1, 2, 3] {",
    "    inner: while true {",
    "      break outer",
    "    }",
    "    continue outer",
    "  }",
    "  return 0",
    "}",
    "main()",
    "",
  ].join("\n");
  const compiled = compile(source);
  assert.deepEqual(compiled.codes, [], "the program compiles with no diagnostic");
  const text = compiled.code;

  // LANG-049: "Lowering to targets — JS: labels".
  assert.match(text, /outer: for \(const i of .*\) \{/, "the for loop carries the JS label");
  assert.match(text, /inner: while \(true\) \{/, "the while loop carries the JS label");
  assert.ok(text.includes("break outer;"), "the break names its label");
  assert.ok(text.includes("continue outer;"), "the continue names its label");

  // Nothing is simulated with a flag variable, and the label is not renamed.
  assert.equal(
    text.includes("__break") || text.includes("__continue"),
    false,
    "no flag variable is invented for the labelled control",
  );
  assert.equal(text.includes("outer: while"), false, "the label stays on the loop it was written on");
});

test("js backend: a labelled break the target cannot express is E8902, never a silent change", () => {
  // An if-expression branch with statements is an arrow IIFE, and JavaScript has no `break` that
  // leaves a loop from inside a function. LANG-049's rule — "a target that cannot express it
  // fails with an E8xxx code, never by changing behaviour" — is what the emitter does here.
  const outer = [
    "fn f(ready: bool) -> int {",
    "  outer: for i in [1, 2] {",
    "    let y = if ready { break outer } else { 1 }",
    "  }",
    "  return 0",
    "}",
    "",
  ].join("\n");
  const emitted = emitSource(outer, "js");
  const codes = emitted.diagnostics.map((diagnostic) => diagnostic.code);
  assert.ok(codes.includes("E8902"), `the emitter reports the construct: ${codes.join(", ")}`);
  assert.equal(emitted.ok, false, "the module is not reported as a clean build");

  // A labelled loop of the block's own, with a labelled break inside it, is expressible: the
  // arrow IIFE holds the loop and the label both, so nothing is reported.
  const own = [
    "fn f(ready: bool) -> int {",
    "  outer: for i in [1, 2] {",
    "    let y = if ready {",
    "      inner: for j in [1, 2] {",
    "        break inner",
    "      }",
    "      1",
    "    } else { 2 }",
    "  }",
    "  return 0",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(compile(own).codes, [], "a labelled break of the block's own loop is fine");
});

test("js backend: a program with labelled break and continue emits byte-identical text twice", () => {
  // The emitter is a pure function of the HIR (WP-026): the same module always gives the same
  // text, which is what the build's determinism gate compares.
  const first = emitJsModule(hirOf(ACCEPTANCE_SOURCE)).code;
  const second = emitJsModule(hirOf(ACCEPTANCE_SOURCE)).code;
  assert.equal(first, second, "two emissions of the same module are identical");
  assert.ok(initText(first).includes("main();"), "the initialiser still calls main");
});

// ---- 6. the fixtures -------------------------------------------------------------------------

test("frontend: the labelled-loop fixture inventory", () => {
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
  // Every fixture declares a labelled loop; the last one breaks without naming it, which is the
  // unlabelled form LANG-048 keeps.
  const labelled = names.filter((name) =>
    /^\s*[a-z]+:\s*(for|while)/m.test(readFileSync(join(FIXTURES, name), "utf8")),
  );
  assert.deepEqual(labelled, FIXTURE_NAMES, "every fixture declares a labelled loop");
  const unlabelled = names.filter((name) =>
    /^\s*(break|continue)\s*$/m.test(readFileSync(join(FIXTURES, name), "utf8")),
  );
  assert.deepEqual(
    unlabelled,
    ["06-unlabelled-still-innermost.setu"],
    "only the last fixture keeps an unlabelled break",
  );
});

test("frontend: the labelled-loop fixtures compile and print what they print", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.deepEqual(checkCodes(source), [], `${name} must check clean`);
    const compiled = compile(source);
    assert.deepEqual(compiled.codes, [], `${name} must compile with no diagnostic`);
    const printed = runModule(writeModule(name.replace(/\.setu$/, ""), compiled.code));
    assert.equal(printed, EXPECTED_OUTPUT[name], `${name}: the printed output`);
  }
});

// ---- 7. the gap this package leaves ----------------------------------------------------------

test("frontend: a label goes on a for or a while loop and on nothing else", () => {
  // The statement grammar (GRAM-004, `grammar/statements.md`) defines no label production at all:
  // its `stmt` production is `letStmt | exprStmt | ifStmt | forStmt | whileStmt | returnStmt |
  // tryStmt | throwStmt | deferStmt | guardStmt | block`. LANG-049's syntax is therefore carried
  // by the smallest form that needs no new node kind: a label on a loop. A label on a block or on
  // an `if` is not a form this parser accepts, and it stays E2001.
  for (const [what, source] of [
    ["a label on a block", "outer: {\n}\n"],
    ["a label on an if", "outer: if true {\n}\n"],
  ] as const) {
    const codes = parse(lex(source).tokens).diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(codes.includes("E2001"), `${what} is E2001: ${codes.join(", ")}`);
  }

  // The two forms this package does accept: a label on a `for` and a label on a `while`.
  for (const source of [
    "outer: for i in xs {\n  break outer\n}\n",
    "outer: while true {\n  continue outer\n}\n",
  ]) {
    assert.deepEqual(
      parse(lex(source).tokens).diagnostics.map((diagnostic) => diagnostic.code),
      [],
      `the labelled loop must parse clean: ${source.replace(/\n/g, " ")}`,
    );
  }

  // Two sibling loops may each carry their own label; only the same label twice is E3021.
  assert.deepEqual(
    checkCodes("fn f() -> int {\n  a: for i in [1, 2] {\n  }\n  b: for j in [1, 2] {\n  }\n  return 0\n}\n"),
    [],
    "two sibling loops with different labels are fine",
  );
});
