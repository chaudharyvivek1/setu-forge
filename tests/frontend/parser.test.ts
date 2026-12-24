import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cstLeaves, cstText, isCstNode, type CstNode, type CstNodeKind } from "../../src/frontend/cst.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "parser");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Lex and parse one source text, insisting the lexer had nothing to say about it. */
function parseSource(source: string) {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((d) => d.code),
    [],
    "the fixture must be lexically valid",
  );
  return parse(lexed.tokens);
}

/** The node children of a node, in source order (token leaves dropped). */
function nodes(node: CstNode): CstNode[] {
  return node.children.filter(isCstNode);
}

/** The one child of `node` with this kind. */
function only(node: CstNode, kind: CstNodeKind): CstNode {
  const found = nodes(node).filter((c) => c.kind === kind);
  assert.equal(found.length, 1, `expected exactly one ${kind} child of ${node.kind}`);
  return found[0]!;
}

/** The expression at the top of a one-expression source. */
function topExpr(source: string): CstNode {
  const { tree, diagnostics } = parseSource(source);
  assert.deepEqual(diagnostics.map((d) => d.code), [], `${source}: unexpected diagnostics`);
  return nodes(only(tree, "exprStmt"))[0]!;
}

test("parser: expressions and statements", () => {
  // --- every expression and statement fixture parses clean and keeps every token -------------
  const all = readdirSync(FIXTURES).filter((f) => f.endsWith(".setu")).sort();
  const good = all.filter((f) => !f.startsWith("fail-"));
  assert.equal(good.length, 23, "12 expression + 11 statement fixtures");

  for (const file of good) {
    const source = readFixture(file);
    const lexed = lex(source);
    const { tree, diagnostics } = parseSource(source);
    assert.equal(tree.kind, "sourceFile", file);
    assert.deepEqual(diagnostics.map((d) => d.code), [], `${file}: unexpected diagnostics`);
    assert.equal(cstText(tree), source, `${file}: the CST does not round-trip the source`);
    assert.equal(cstLeaves(tree).length, lexed.tokens.length, `${file}: a token was dropped from the CST`);
    assert.equal(
      cstLeaves(tree).map((l) => l.token.text).join(""),
      lexed.tokens.map((t) => t.text).join(""),
      `${file}: the leaves are not the tokens in source order`,
    );
  }

  // --- each expr production of GRAM-003 is a node of the tree --------------------------------
  const exprKinds: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["expr-literal.setu", "literal"],
    ["expr-ident.setu", "ident"],
    ["expr-call.setu", "call"],
    ["expr-binary.setu", "binary"],
    ["expr-unary.setu", "unary"],
    ["expr-group.setu", "group"],
    ["expr-if.setu", "ifExpr"],
    ["expr-match.setu", "matchExpr"],
    ["expr-lambda.setu", "lambda"],
    ["expr-pipe.setu", "pipe"],
    ["expr-member.setu", "member"],
  ];
  for (const [file, kind] of exprKinds) {
    const { tree } = parseSource(readFixture(file));
    assert.ok(
      cstLeaves(tree).length > 0 && nodes(tree).length > 0,
      `${file}: empty tree`,
    );
    assert.notEqual(
      collect(tree).filter((n) => n.kind === kind).length,
      0,
      `${file}: no ${kind} node in the CST`,
    );
  }

  // --- each stmt production of GRAM-004 is a node of the tree --------------------------------
  const stmtKinds: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["stmt-let.setu", "letStmt"],
    ["stmt-expr.setu", "exprStmt"],
    ["stmt-if.setu", "ifStmt"],
    ["stmt-for.setu", "forStmt"],
    ["stmt-while.setu", "whileStmt"],
    ["stmt-return.setu", "returnStmt"],
    ["stmt-try.setu", "tryStmt"],
    ["stmt-throw.setu", "throwStmt"],
    ["stmt-defer.setu", "deferStmt"],
    ["stmt-guard.setu", "guardStmt"],
    ["stmt-block.setu", "block"],
  ];
  for (const [file, kind] of stmtKinds) {
    const { tree } = parseSource(readFixture(file));
    assert.notEqual(
      collect(tree).filter((n) => n.kind === kind).length,
      0,
      `${file}: no ${kind} node in the CST`,
    );
  }

  // --- a block's value is its last expression; a trailing semicolon discards it --------------
  const valueBlock = only(only(parseSource("{ let x = 1\n  x + 1 }").tree, "block"), "blockValue");
  assert.equal(valueBlock.kind, "blockValue");
  const discarded = parseSource("{ let x = 1\n  x + 1; }").tree;
  const discardedBlock = only(discarded, "block");
  assert.equal(
    collect(discardedBlock).filter((n) => n.kind === "blockValue").length,
    0,
    "a trailing semicolon discards the block value",
  );
  assert.equal(
    nodes(discardedBlock).at(-1)!.kind,
    "exprStmt",
    "the semicolon-terminated expression is a plain expression statement",
  );

  // --- pipe: left-associative, below call/binary, above assignment ---------------------------
  const chained = topExpr("a |> f |> g");
  assert.equal(chained.kind, "pipe");
  assert.equal(nodes(chained)[0]!.kind, "pipe", "a |> f |> g groups on the left: (a |> f) |> g");
  assert.equal(nodes(chained)[1]!.kind, "ident");

  const overCall = topExpr("a |> f() + 1");
  assert.equal(overCall.kind, "pipe", "pipe binds lower than call and binary");
  assert.equal(nodes(overCall)[0]!.kind, "ident");
  const binary = nodes(overCall)[1]!;
  assert.equal(binary.kind, "binary");
  assert.equal(nodes(binary)[0]!.kind, "call", "the call binds tighter than + inside the pipe rhs");

  const overBinary = topExpr("a |> b + c");
  assert.equal(overBinary.kind, "pipe");
  assert.equal(nodes(overBinary)[1]!.kind, "binary", "pipe binds lower than +");

  const underAssignment = topExpr("x = a |> f");
  assert.equal(underAssignment.kind, "assign", "assignment is the lowest precedence");
  assert.equal(nodes(underAssignment)[1]!.kind, "pipe", "pipe binds above assignment");

  // --- E2001, E2002, E2003 (and E2004) on malformed input ------------------------------------
  const expectCode = (file: string, code: string): void => {
    const source = readFixture(file);
    const { diagnostics } = parseSource(source);
    assert.ok(diagnostics.length > 0, `${file}: expected a diagnostic`);
    for (const d of diagnostics) {
      assert.equal(d.severity, "error");
      assert.ok(d.title.length > 0 && d.cause.length > 0 && d.fix.length > 0, `${file}: incomplete diagnostic`);
      assert.ok(d.span.start >= 0 && d.span.end >= d.span.start && d.span.end <= source.length, `${file}: bad span`);
    }
    assert.ok(
      diagnostics.some((d) => d.code === code),
      `${file}: expected ${code}, got ${diagnostics.map((d) => d.code).join(",")}`,
    );
  };
  expectCode("fail-e2001-unexpected-token.setu", "E2001");
  expectCode("fail-e2002-expected-token.setu", "E2002");
  expectCode("fail-e2002-missing-arrow.setu", "E2002");
  expectCode("fail-e2003-unclosed-delimiter.setu", "E2003");
  expectCode("fail-e2004-missing-closing-brace.setu", "E2004");

  // recovery: two stray tokens on two lines give two E2001s, not one
  const recovered = parseSource("let x = 1\n)\nlet y = 2\n)").diagnostics.map((d) => d.code);
  assert.deepEqual(recovered, ["E2001", "E2001"], "panic-mode recovery reports each stray token");

  // --- parse is a pure function of its input -------------------------------------------------
  const source = readFixture("expr-match.setu");
  const first = parseSource(source);
  const second = parseSource(source);
  assert.equal(cstText(first.tree), cstText(second.tree));
  assert.deepEqual(shape(first.tree), shape(second.tree), "same tokens in, same tree out");
  assert.deepEqual(first.diagnostics, second.diagnostics);
});

/** Every node of the tree, depth first. */
function collect(node: CstNode): CstNode[] {
  const out: CstNode[] = [node];
  for (const child of nodes(node)) out.push(...collect(child));
  return out;
}

/** A compact shape string for a node: its kind and the kinds of its children. */
function shape(node: CstNode): string {
  return `${node.kind}(${node.children.map((c) => (isCstNode(c) ? shape(c) : JSON.stringify(c.token.text))).join(" ")})`;
}
