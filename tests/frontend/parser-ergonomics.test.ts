/** Acceptance test — the `?` propagation operator and the `if let` expression in the parser.
 *
 * The Setu frontend had no node for the two Option/Result ergonomics that the plan describes:
 * the `?` propagation postfix operator (LANG-068, "The ? operator returns early with the error
 * when the value is Err, and unwraps the Ok value otherwise") and the `if let` expression
 * (LANG-020: "? on a call propagates absence"; the type rules are in
 * `src/option-result/ergonomics.ts`). This test covers the syntax half:
 *
 *   1. `expr?` parses to a `tryExpr` CST node over its operand;
 *   2. `?` binds tighter than every binary operator, and `x ?? y` is still the coalesce operator;
 *   3. `if let <pattern> = <expr> { ... } [else { ... }]` parses to an `ifLetExpr` CST node, with
 *      the GRAM-006 pattern grammar, an optional `else`, and `else if` / `else if let` chains;
 *   4. a `?` after a *type* is still `typeOptional`, never a `tryExpr`;
 *   5. a malformed form gives a diagnostic (E2001, E2002, E2012);
 *   6. the AST half of the gap is still open, and this test pins it so it cannot pass silently
 *      for the wrong reason (see the note on section 6 below).
 *
 * The fixtures live in `tests/fixtures/parser-ergonomics/`: `try-propagation.setu` and
 * `if-let.setu` are the good ones, `fail-<code>-<what>.setu` are the malformed ones.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  cstLeaves,
  cstText,
  isCstNode,
  type CstNode,
  type CstNodeKind,
} from "../../src/frontend/cst.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { format } from "../../src/frontend/formatter.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "parser-ergonomics");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Lex and parse one source text, insisting the lexer had nothing to say about it. */
function parseSource(source: string) {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((d) => d.code),
    [],
    `${source}: the source must be lexically valid`,
  );
  return parse(lexed.tokens);
}

/** The node children of a node, in source order (token leaves dropped). */
function nodes(node: CstNode): CstNode[] {
  return node.children.filter(isCstNode);
}

/** Every node of the tree, depth first, the root included. */
function collect(node: CstNode): CstNode[] {
  const out: CstNode[] = [node];
  for (const child of node.children) if (isCstNode(child)) out.push(...collect(child));
  return out;
}

/** How many nodes of this kind the tree has. */
function count(tree: CstNode, kind: CstNodeKind): number {
  return collect(tree).filter((n) => n.kind === kind).length;
}

/** The kinds of the node children of a node, in source order. */
function childKinds(node: CstNode): CstNodeKind[] {
  return nodes(node).map((n) => n.kind);
}

/** The text of the first direct token leaf of a node: the operator of a `binary` or `unary`. */
function opText(node: CstNode): string {
  for (const child of node.children) {
    if (child.kind === "token" && child.token.kind !== "newline") return child.token.text;
  }
  return "";
}

/** The expression at the top of a one-expression source. */
function topExpr(source: string): CstNode {
  const { tree, diagnostics } = parseSource(source);
  assert.deepEqual(diagnostics.map((d) => d.code), [], `${source}: unexpected diagnostics`);
  const stmt = nodes(tree).find((c) => c.kind === "exprStmt" || c.kind === "blockValue");
  assert.ok(stmt !== undefined, `${source}: no expression statement`);
  const expr = nodes(stmt)[0];
  assert.ok(expr !== undefined, `${source}: the statement holds no expression`);
  return expr;
}

test("parser: ? propagation and if let", () => {
  // --- 1. `expr?` is a `tryExpr` node over the expression in front of it ---------------------
  const call = topExpr("read(p)?");
  assert.equal(call.kind, "tryExpr", "`read(p)?` is a tryExpr node");
  assert.equal(nodes(call)[0]?.kind, "call", "the operand of `?` is the call in front of it");
  assert.deepEqual(call.span, { start: 0, end: 8 }, "the span of `read(p)?` covers the `?`");
  const callLeaves = cstLeaves(call);
  assert.equal(
    callLeaves[callLeaves.length - 1]?.token.text,
    "?",
    "the `?` is the last leaf of the node, so the tree stays lossless",
  );

  // Every postfix form takes a `?`: a name, a call, a member access and an index.
  const postfixForms: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["x?", "ident"],
    ["f()?", "call"],
    ["a.b?", "member"],
    ["items[0]?", "index"],
    ["(a + b)?", "group"],
  ];
  for (const [source, operandKind] of postfixForms) {
    const node = topExpr(source);
    assert.equal(node.kind, "tryExpr", `${source}: is a tryExpr`);
    assert.equal(nodes(node)[0]?.kind, operandKind, `${source}: the operand is a ${operandKind}`);
  }

  // `?` is part of the postfix chain, so a member access after it applies to the unwrapped value.
  const chained = topExpr("read(p)?.len");
  assert.equal(chained.kind, "member", "`read(p)?.len` is a member access on the `?` result");
  assert.equal(nodes(chained)[0]?.kind, "tryExpr", "and its object is the tryExpr");

  // A `?` applied twice is two nodes, innermost first.
  const twice = topExpr("(read(p)?)?");
  assert.equal(twice.kind, "tryExpr");
  assert.equal(nodes(twice)[0]?.kind, "group");

  // `x ?? y` is the coalesce operator of GRAM-003, not two `?`s: the lexer emits one `??` token.
  const coalesce = topExpr("x ?? y");
  assert.equal(coalesce.kind, "binary", "`??` is a binary operator");
  assert.equal(opText(coalesce), "??");
  assert.equal(count(parseSource("x ?? y").tree, "tryExpr"), 0, "`??` is not a `?`");

  // --- 2. `?` binds tighter than every binary operator, and than the unary ones --------------
  const plusRight = topExpr("a + b?");
  assert.equal(plusRight.kind, "binary");
  assert.equal(opText(plusRight), "+");
  assert.deepEqual(childKinds(plusRight), ["ident", "tryExpr"], "`a + b?` is `a + (b?)`");

  const plusLeft = topExpr("a? + b");
  assert.equal(plusLeft.kind, "binary");
  assert.deepEqual(childKinds(plusLeft), ["tryExpr", "ident"], "`a? + b` is `(a?) + b`");

  const andBoth = topExpr("a? and b?");
  assert.equal(andBoth.kind, "binary");
  assert.equal(opText(andBoth), "and");
  assert.deepEqual(childKinds(andBoth), ["tryExpr", "tryExpr"], "each operand takes its own `?`");

  const fallback = topExpr("read(p)? ?? default");
  assert.equal(fallback.kind, "binary");
  assert.equal(opText(fallback), "??");
  assert.deepEqual(
    childKinds(fallback),
    ["tryExpr", "ident"],
    "`read(p)? ?? default` propagates first, then coalesces",
  );

  const piped = topExpr("read(p)? |> parse");
  assert.equal(piped.kind, "pipe", "the pipe operator is looser than `?`");
  assert.equal(nodes(piped)[0]?.kind, "tryExpr", "the left side of the pipe is the tryExpr");

  const negated = topExpr("-a?");
  assert.equal(negated.kind, "unary", "`?` binds tighter than unary `-`");
  assert.equal(nodes(negated)[0]?.kind, "tryExpr", "`-a?` is `-(a?)`");

  const compared = topExpr("a? == b?");
  assert.equal(compared.kind, "binary");
  assert.equal(opText(compared), "==");
  assert.deepEqual(childKinds(compared), ["tryExpr", "tryExpr"]);

  // --- 3. `if let` is an `ifLetExpr`: a pattern, the value it is tried against, two blocks ----
  const withElse = topExpr("if let n = count { n } else { 0 }");
  assert.equal(withElse.kind, "ifLetExpr", "`if let` is an ifLetExpr");
  assert.deepEqual(
    childKinds(withElse),
    ["identPat", "ident", "block", "elseClause"],
    "pattern, value, then block, else clause — in source order",
  );
  const elseClause = nodes(withElse).find((c) => c.kind === "elseClause");
  assert.deepEqual(
    elseClause === undefined ? [] : childKinds(elseClause),
    ["block"],
    "the else clause holds the else block",
  );

  // The `else` branch is optional, and unlike an `if` expression its absence is not E2005.
  const withoutElse = topExpr("if let n = count { n }");
  assert.equal(withoutElse.kind, "ifLetExpr");
  assert.deepEqual(
    childKinds(withoutElse),
    ["identPat", "ident", "block"],
    "an `if let` needs no else clause",
  );
  assert.deepEqual(
    parseSource("if let n = count { n }").diagnostics.map((d) => d.code),
    [],
    "a missing else is not E2005 for an `if let`",
  );

  // The pattern is the GRAM-006 pattern grammar, unchanged: name, wildcard, enum, struct,
  // tuple, list, literal and or-patterns all work.
  const patterns: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["if let n = o { n }", "identPat"],
    ["if let _ = o { 1 }", "wildcardPat"],
    ["if let Color.Red = c { 1 } else { 2 }", "enumPat"],
    ["if let Some { value } = o { value }", "structPat"],
    ["if let (a, b) = pair { a }", "tuplePat"],
    ["if let [a, b] = xs { a }", "listPat"],
    ["if let 0 = n { 1 } else { 2 }", "literalPat"],
    ["if let Color.Red | Color.Blue = c { 1 } else { 2 }", "orPat"],
  ];
  for (const [source, patternKind] of patterns) {
    const node = topExpr(source);
    assert.equal(node.kind, "ifLetExpr", `${source}: is an ifLetExpr`);
    assert.equal(nodes(node)[0]?.kind, patternKind, `${source}: the pattern is a ${patternKind}`);
  }

  // `else if let` chains another ifLetExpr; a plain `else if` inside one is an ifExpr.
  const chain = topExpr("if let a = x { 1 } else if let b = y { 2 } else { 3 }");
  const chainClause = nodes(chain).find((c) => c.kind === "elseClause");
  assert.equal(
    chainClause === undefined ? "" : childKinds(chainClause)[0],
    "ifLetExpr",
    "an `else if let` is another ifLetExpr",
  );
  const elseIf = topExpr("if let a = x { 1 } else if c { 2 } else { 3 }");
  const elseIfClause = nodes(elseIf).find((c) => c.kind === "elseClause");
  assert.equal(
    elseIfClause === undefined ? "" : childKinds(elseIfClause)[0],
    "ifExpr",
    "an `else if` of an if let is an ifExpr",
  );

  // An `if` that is not an `if let` is untouched.
  const plainTree = parseSource("let z = if a { 1 } else { 2 }").tree;
  const plainLet = collect(plainTree).find((n) => n.kind === "letStmt");
  assert.equal(
    plainLet === undefined ? "" : childKinds(plainLet)[0],
    "ifExpr",
    "a plain if expression is still an ifExpr",
  );
  assert.equal(count(parseSource("if a { 1 } else { 2 }").tree, "ifLetExpr"), 0);
  assert.equal(
    count(parseSource("if a { 1 }").tree, "ifStmt"),
    1,
    "a plain if statement is still an ifStmt",
  );

  // An `if let` in statement position is an expression statement, exactly like a `match`:
  // an `exprStmt` when another statement follows, the block's value when it is the last one.
  const twoStmts = parseSource(
    "fn f(o: int?) -> unit {\n  if let n = o { log(n) }\n  log(0)\n}",
  ).tree;
  const stmt = collect(twoStmts).find((n) => n.kind === "exprStmt");
  assert.equal(
    stmt === undefined ? "" : childKinds(stmt)[0],
    "ifLetExpr",
    "a statement-position if let is wrapped in an exprStmt",
  );
  const lastOne = parseSource("fn f(o: int?) -> unit {\n  if let n = o { log(n) }\n}").tree;
  const value = collect(lastOne).find((n) => n.kind === "blockValue");
  assert.equal(
    value === undefined ? "" : childKinds(value)[0],
    "ifLetExpr",
    "an if let as the last thing in a block is the block's value",
  );

  // --- 4. `int?` in a type is still a `typeOptional`, never a `tryExpr` ----------------------
  const typed = parseSource("fn pick(x: int?) -> Text? { x }");
  assert.deepEqual(typed.diagnostics.map((d) => d.code), [], "the types parse clean");
  assert.equal(count(typed.tree, "typeOptional"), 2, "the parameter type and the return type");
  assert.equal(count(typed.tree, "tryExpr"), 0, "a `?` after a type is not a tryExpr");

  const unionTree = parseSource("type Maybe = A? | B").tree;
  assert.equal(count(unionTree, "typeOptional"), 1, "`A?` is the optional type");
  assert.equal(count(unionTree, "tryExpr"), 0);

  const bothInOne = parseSource("let y: int? = x?").tree;
  assert.equal(count(bothInOne, "typeOptional"), 1, "the annotation is a type");
  assert.equal(count(bothInOne, "tryExpr"), 1, "the initialiser is an expression");

  // --- 5. a malformed form gives a diagnostic ------------------------------------------------
  const noEquals = parseSource("if let n count { n }");
  assert.deepEqual(
    noEquals.diagnostics.map((d) => d.code),
    ["E2002"],
    "an `if let` without '=' is E2002",
  );

  const noOperand = parseSource("let x = ?");
  assert.deepEqual(
    noOperand.diagnostics.map((d) => d.code),
    ["E2001"],
    "a `?` with nothing in front of it is E2001",
  );

  const noBlock = parseSource("if let n = o n");
  assert.ok(
    noBlock.diagnostics.some((d) => d.code === "E2012"),
    "an `if let` needs a block after its value: E2012",
  );

  const noPattern = parseSource("if let = o { 1 }");
  assert.ok(
    noPattern.diagnostics.some((d) => d.code === "E2002"),
    "an `if let` with no pattern is E2002",
  );

  // --- 6. the AST half of the gap is still open -----------------------------------------------
  // `?` and `if let` parse, but `ast.ts` has no node for either yet: a new kind in the closed
  // `Expr` union is a type error in name-resolution.ts, hir/lower.ts and typecheck/check.ts, and
  // the HIR's own closed `HirExpr` union needs matching kinds for typecheck/infer.ts and the JS
  // emitter. None of those files belongs to this change (see summary.md, "gaps"). The lowering
  // therefore reports E2901 for the two CST nodes instead of guessing at a shape; these two
  // assertions pin that and are the ones to replace when the AST node kinds land.
  const tryLowered = lower(parseSource("let x = read(p)?").tree);
  assert.deepEqual(
    tryLowered.diagnostics.map((d) => d.code),
    ["E2901"],
    "the `?` node is not lowered to the AST yet: E2901, not a silent drop",
  );
  const ifLetLowered = lower(parseSource("let y = if let n = o { 1 } else { 2 }").tree);
  assert.ok(
    ifLetLowered.diagnostics.some((d) => d.code === "E2901"),
    "the `if let` node is not lowered to the AST yet: E2901",
  );
});

test("parser: ? and if let fixtures round-trip, format and report", () => {
  const all = readdirSync(FIXTURES).filter((f) => f.endsWith(".setu")).sort();
  const good = all.filter((f) => !f.startsWith("fail-"));
  const fails = all.filter((f) => f.startsWith("fail-"));

  assert.deepEqual(
    good,
    ["if-let.setu", "try-propagation.setu"],
    "two good fixtures: the `?` operator and the `if let` expression",
  );
  assert.deepEqual(
    fails,
    ["fail-e2001-try-no-operand.setu", "fail-e2002-if-let-missing-equals.setu"],
    "two malformed fixtures, each named for the code it reports",
  );

  // A good fixture parses clean, keeps every token, round-trips the source and formats
  // idempotently — the formatter needs no change for the two new kinds (it walks the CST
  // generically and already puts no space before `?`).
  for (const file of good) {
    const source = readFixture(file);
    const lexed = lex(source);
    assert.deepEqual(
      lexed.diagnostics.map((d) => d.code),
      [],
      `${file}: the fixture must be lexically valid`,
    );
    const { tree, diagnostics } = parse(lexed.tokens);
    assert.deepEqual(diagnostics.map((d) => d.code), [], `${file}: unexpected diagnostics`);
    assert.equal(tree.kind, "sourceFile", `${file}: the root is a sourceFile`);
    assert.equal(cstText(tree), source, `${file}: the CST must round-trip the source`);
    assert.equal(
      cstLeaves(tree).length,
      lexed.tokens.length,
      `${file}: the CST dropped or duplicated a token`,
    );
    const formatted = format(source);
    assert.equal(format(formatted), formatted, `${file}: formatting is idempotent`);
    assert.deepEqual(
      parse(lex(formatted).tokens).diagnostics.map((d) => d.code),
      [],
      `${file}: the formatted source parses clean again`,
    );
    // Formatting recomputes the line breaks, so the newline tokens move; every other token
    // keeps its spelling and its order.
    const spell = (tokens: readonly { readonly kind: string; readonly text: string }[]) =>
      tokens.filter((t) => t.kind !== "newline").map((t) => t.text).join(" ");
    assert.equal(
      spell(cstLeaves(parse(lex(formatted).tokens).tree).map((l) => l.token)),
      spell(lexed.tokens),
      `${file}: formatting keeps every token in order`,
    );
  }

  // The `?` fixture covers the operator in every position it can take.
  const tryTree = parseSource(readFixture("try-propagation.setu")).tree;
  assert.ok(count(tryTree, "tryExpr") >= 10, "try-propagation.setu spells many `?` forms");
  assert.equal(count(tryTree, "typeOptional"), 0, "no `?` in it is a type");

  // The `if let` fixture covers the expression with and without an else, a struct pattern and
  // an `else if let` chain, and keeps the `int?` types of its signatures.
  const ifLetTree = parseSource(readFixture("if-let.setu")).tree;
  assert.equal(
    count(ifLetTree, "ifLetExpr"),
    6,
    "five `if let` expressions plus the `else if let` of the chain",
  );
  assert.equal(count(ifLetTree, "typeOptional"), 3, "its three `int?` parameters are types");
  assert.equal(count(ifLetTree, "tryExpr"), 0);

  // A malformed fixture reports the code its name promises, and still round-trips.
  for (const file of fails) {
    const source = readFixture(file);
    const code = /^fail-(e\d{4})-/.exec(file)?.[1] ?? "";
    const { tree, diagnostics } = parse(lex(source).tokens);
    assert.deepEqual(
      [...new Set(diagnostics.map((d) => d.code))],
      [code.toUpperCase()],
      `${file}: reports exactly the code its name promises`,
    );
    assert.equal(cstText(tree), source, `${file}: even a malformed file keeps every token`);
  }
});
