/** Setu frontend — the AST half of the Option/Result ergonomics.
 *
 * The parser builds two CST nodes the rest of the grammar does not have: `tryExpr` (the `?`
 * propagation postfix, LANG-068) and `ifLetExpr` (`if let <pat> = <expr> { .. } [else ..]`,
 * LANG-020). This file checks that the CST→AST lowering (PASS-004) turns them into the AST nodes
 * `tryExpr` and `ifLetExpr` of `ast.ts`, with no diagnostic — the two constructs used to be
 * reported as E2901 because the AST had no node for either.
 *
 * What is pinned here:
 *   1. `expr?` lowers to a `tryExpr` whose `operand` is the expression in front of the `?`;
 *      the postfix chain keeps its shape (`read(p)?.len?` is a tryExpr over a member over a
 *      tryExpr), and `?` binds tighter than a binary operator (`a + b?` is `a + (b?)`);
 *   2. `if let` lowers to an `ifLetExpr` with the pattern, the value expression, the `then`
 *      block and the optional `else` branch — `null` when it is not written, a block, the
 *      `ifExpr` of an `else if`, or the `ifLetExpr` of an `else if let`;
 *   3. both kinds are members of `AST_NODE_KINDS`, so `isAstNode` accepts them, and every child
 *      node lies inside its parent's span;
 *   4. no diagnostic: neither construct is E2901 (malformed node) or E2902 (missing clause) any
 *      more.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AST_NODE_KINDS,
  astChildren,
  isAstNode,
  type AstNode,
  type Expr,
  type SourceFile,
} from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** Lex, parse and lower one source text, insisting every step had nothing to report. */
function lowerSource(source: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics.map((d) => d.code), [], `${source}: lexes clean`);
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics.map((d) => d.code), [], `${source}: parses clean`);
  const lowered = lower(parsed.tree);
  assert.deepEqual(
    lowered.diagnostics.map((d) => d.code),
    [],
    `${source}: lowers to AST nodes with no diagnostic`,
  );
  return lowered.ast;
}

/** Every node of an AST, depth first in source order. */
function allNodes(node: AstNode): AstNode[] {
  const out: AstNode[] = [];
  const visit = (current: AstNode): void => {
    out.push(current);
    for (const child of astChildren(current)) visit(child);
  };
  visit(node);
  return out;
}

/** The initialiser expression of the `let <name> = ...` statement of a file. */
function letInit(ast: SourceFile, name: string): Expr {
  for (const node of allNodes(ast)) {
    if (node.kind !== "letStmt" || node.name !== name) continue;
    assert.ok(node.initializer !== null, `let ${name}: has an initialiser`);
    return node.initializer;
  }
  throw new Error(`no 'let ${name}' statement in the AST`);
}

/** Every node lies inside its parent's span, and the parent's span covers it. */
function assertSpans(ast: AstNode, parentEnd: number): void {
  assert.ok(ast.span.start >= 0 && ast.span.end >= ast.span.start, `${ast.kind}: a well-formed span`);
  assert.ok(ast.span.end <= parentEnd, `${ast.kind}: lies inside its parent's span`);
  for (const child of astChildren(ast)) assertSpans(child, ast.span.end);
}

test("cst-to-ast: ? propagation and if let lower to AST nodes", () => {
  // --- 0. the two kinds are AST node kinds ----------------------------------------------------
  assert.ok(
    (AST_NODE_KINDS as readonly string[]).includes("tryExpr"),
    "`tryExpr` is a kind of the AST node set",
  );
  assert.ok(
    (AST_NODE_KINDS as readonly string[]).includes("ifLetExpr"),
    "`ifLetExpr` is a kind of the AST node set",
  );

  // --- 1. `expr?` lowers to a tryExpr over its operand ----------------------------------------
  {
    const source = "let text = read(p)?";
    const ast = lowerSource(source);
    const init = letInit(ast, "text");
    assert.equal(init.kind, "tryExpr", "`read(p)?` is a tryExpr");
    if (init.kind !== "tryExpr") return;
    assert.ok(isAstNode(init), "the tryExpr is a node of the node set");
    assert.equal(init.operand.kind, "call", "the operand is the call in front of the `?`");
    assert.equal(
      init.span.end,
      source.length,
      "the tryExpr spans the operand and the `?` up to the end of the source",
    );
    assert.equal(
      init.span.start,
      init.operand.span.start,
      "the tryExpr starts where its operand starts",
    );
    assert.ok(init.operand.span.end < init.span.end, "the `?` adds to the operand's span");
    assertSpans(ast, source.length);
  }

  // The operand is whatever expression the `?` follows: a call, a member, an index, a group.
  {
    const ast = lowerSource("let name = user.name?\nlet first = items[0]?\nlet nested = (read(p)?)?");
    const member = letInit(ast, "name");
    assert.equal(member.kind, "tryExpr", "`user.name?` is a tryExpr");
    assert.equal(
      member.kind === "tryExpr" ? member.operand.kind : "",
      "member",
      "the operand of `user.name?` is the member access",
    );
    const index = letInit(ast, "first");
    assert.equal(
      index.kind === "tryExpr" ? index.operand.kind : "",
      "index",
      "the operand of `items[0]?` is the index",
    );
    const nested = letInit(ast, "nested");
    assert.equal(nested.kind, "tryExpr", "`(read(p)?)?` is a tryExpr");
    if (nested.kind === "tryExpr") {
      assert.equal(nested.operand.kind, "group", "the outer `?` applies to the parenthesised group");
      if (nested.operand.kind === "group") {
        assert.equal(
          nested.operand.expression.kind,
          "tryExpr",
          "the group holds the inner tryExpr",
        );
      }
    }
  }

  // `?` binds tighter than every binary operator: `a + b?` is `a + (b?)`, and each side of an
  // `and` takes its own `?`. The AST keeps that shape.
  {
    const plus = lowerSource("let total = len(text)? + 1");
    const init = letInit(plus, "total");
    assert.equal(init.kind, "binary", "`? + 1` is a binary expression");
    if (init.kind === "binary") {
      assert.equal(init.op, "+");
      assert.equal(init.left.kind, "tryExpr", "the left operand is the tryExpr");
      assert.equal(init.right.kind, "literal", "the right operand is the literal 1");
    }

    const both = lowerSource("let flagged = a? and b?");
    const and = letInit(both, "flagged");
    assert.equal(and.kind, "binary");
    if (and.kind === "binary") {
      assert.equal(and.op, "and");
      assert.equal(and.left.kind, "tryExpr", "the left operand takes its own `?`");
      assert.equal(and.right.kind, "tryExpr", "the right operand takes its own `?`");
    }
  }

  // A `?` on the right of a postfix chain: `read(p)?.len?` is a tryExpr over a member over a
  // tryExpr, so the chain is left-to-right, exactly as the parser built it.
  {
    const ast = lowerSource("let chained = read(p)?.len?");
    const init = letInit(ast, "chained");
    assert.equal(init.kind, "tryExpr", "the outer node is the second `?`");
    if (init.kind === "tryExpr") {
      assert.equal(init.operand.kind, "member", "under it is the member access");
      if (init.operand.kind === "member") {
        assert.equal(init.operand.name, "len", "the member is `len`");
        assert.equal(init.operand.object.kind, "tryExpr", "the object of the member is the first `?`");
      }
    }
  }

  // --- 2. `if let` lowers to an ifLetExpr ----------------------------------------------------
  {
    const source = 'let label = if let n = count { "some" } else { "none" }';
    const ast = lowerSource(source);
    const init = letInit(ast, "label");
    assert.equal(init.kind, "ifLetExpr", "`if let ... else ...` is an ifLetExpr");
    if (init.kind !== "ifLetExpr") return;
    assert.ok(isAstNode(init), "the ifLetExpr is a node of the node set");
    assert.equal(init.pattern.kind, "identPat", "the pattern is the name `n`");
    assert.equal(init.pattern.kind === "identPat" ? init.pattern.name : "", "n");
    assert.equal(init.value.kind, "ident", "the value expression is the name `count`");
    assert.equal(init.value.kind === "ident" ? init.value.name : "", "count");
    assert.equal(init.then.kind, "block", "the then branch is a block");
    assert.equal(
      init.then.value?.kind === "literal" ? init.then.value.text : "",
      '"some"',
      "the then block's value is the string literal",
    );
    assert.ok(init.else !== null, "an `else` branch is written");
    assert.equal(init.else?.kind, "block", "the else branch is a block");
    assert.equal(
      init.else?.kind === "block" && init.else.value?.kind === "literal"
        ? init.else.value.text
        : "",
      '"none"',
      "the else block's value is the string literal",
    );
    assertSpans(ast, source.length);
  }

  // Without an `else` the branch is `null`: an `if let` without one is a statement, not E2005.
  {
    const ast = lowerSource("if let n = count { log(n) }");
    const node = allNodes(ast).find((n) => n.kind === "ifLetExpr");
    assert.ok(node !== undefined, "the statement position lowers to an ifLetExpr too");
    if (node === undefined || node.kind !== "ifLetExpr") return;
    assert.equal(node.else, null, "a missing else branch is null, never undefined");
    assert.equal(node.pattern.kind, "identPat");
    assert.equal(node.then.statements.length, 0, "the block holds no statement before its value");
    assert.equal(
      node.then.value?.kind,
      "call",
      "the block's value is the call `log(n)`",
    );
  }

  // `else if let` chains another ifLetExpr; a plain `else if` inside one is an ifExpr.
  {
    const chain = lowerSource("let v = if let a = x { 1 } else if let b = y { 2 } else { 3 }");
    const outer = letInit(chain, "v");
    assert.equal(outer.kind, "ifLetExpr");
    if (outer.kind === "ifLetExpr") {
      assert.equal(outer.else?.kind, "ifLetExpr", "`else if let` is another ifLetExpr");
      if (outer.else?.kind === "ifLetExpr") {
        assert.equal(outer.else.else?.kind, "block", "the chain ends in a block");
      }
    }

    const plain = lowerSource("let w = if let c = z { 4 } else if ready { 5 } else { 6 }");
    const other = letInit(plain, "w");
    assert.equal(other.kind, "ifLetExpr");
    if (other.kind === "ifLetExpr") {
      assert.equal(other.else?.kind, "ifExpr", "`else if` is an ifExpr");
    }
  }

  // The pattern is the GRAM-006 pattern grammar: a wildcard, an enum pattern and a struct
  // pattern lower to their usual pattern nodes.
  {
    const wildcard = lowerSource("let a = if let _ = o { 1 } else { 2 }");
    const w = letInit(wildcard, "a");
    assert.equal(w.kind === "ifLetExpr" ? w.pattern.kind : "", "wildcardPat");

    const enumCase = lowerSource("let b = if let Color.Red = c { 1 } else { 2 }");
    const e = letInit(enumCase, "b");
    assert.equal(e.kind === "ifLetExpr" ? e.pattern.kind : "", "enumPat");

    const record = lowerSource("let d = if let Some { value } = o { value } else { 0 }");
    const r = letInit(record, "d");
    assert.equal(r.kind === "ifLetExpr" ? r.pattern.kind : "", "structPat");
  }

  // --- 3. both constructs inside a function body, and the kinds they add ----------------------
  {
    const source = [
      "fn load(p: string) -> int {",
      "  let text = read(p)?",
      "  let n = if let v = parse(text) { v } else { 0 }",
      "  n",
      "}",
      "",
    ].join("\n");
    const ast = lowerSource(source);
    const nodes = allNodes(ast);
    assert.equal(nodes.filter((n) => n.kind === "tryExpr").length, 1, "one tryExpr in the body");
    assert.equal(nodes.filter((n) => n.kind === "ifLetExpr").length, 1, "one ifLetExpr in the body");
    for (const node of nodes) {
      assert.ok(isAstNode(node), `${node.kind}: every node of the AST is a node of the node set`);
    }
    assertSpans(ast, source.length);
  }
});
