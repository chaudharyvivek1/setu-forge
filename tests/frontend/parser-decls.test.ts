/** WP-004 acceptance test — declarations (GRAM-005), types and function types (GRAM-002),
 *  patterns (GRAM-006) and the parser diagnostics E2005–E2012, E2021, E2022.
 *
 * The fixtures live in tests/fixtures/parser/decls/: `decl-*.setu` (one per declaration
 * production), `type-*.setu`, `pat-*.setu` and one `fail-e20xx-<what>.setu` per diagnostic code.
 * Every good fixture must parse with zero diagnostics into a lossless CST that reproduces the
 * source byte-for-byte; every fail fixture must report exactly the code its name promises.
 *
 * Two known gaps shape the fixtures:
 *   - the WP-002 lexer emits no `@` token (E1014), so no `.setu` fixture can write
 *     `ident '@' pat`; the `atPat` production is checked below on a hand-built token stream;
 *   - a match arm whose pattern starts with `(` or `[` directly after an arm whose body is a
 *     plain expression can be read as a call continuation (E2001), so each pattern kind lives in
 *     its own small match and the tuple/list arms come first in theirs.
 */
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
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "parser", "decls");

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

/** Every node of the tree, depth first (source order). */
function collect(node: CstNode): CstNode[] {
  const out: CstNode[] = [node];
  for (const child of nodes(node)) out.push(...collect(child));
  return out;
}

/** How many nodes of this kind the tree holds. */
function count(tree: CstNode, kind: CstNodeKind): number {
  return collect(tree).filter((n) => n.kind === kind).length;
}

/** The token spellings of a node, trivia excluded. */
function tokenText(node: CstNode): string {
  return cstLeaves(node)
    .map((l) => l.token.text)
    .join("");
}

/** A compact shape string for a node: its kind and the kinds of its children. */
function shape(node: CstNode): string {
  return `${node.kind}(${node.children.map((c) => (isCstNode(c) ? shape(c) : JSON.stringify(c.token.text))).join(" ")})`;
}

/** The match arms of a tree, in source order. */
function arms(tree: CstNode): CstNode[] {
  return collect(tree).filter((n) => n.kind === "matchArm");
}

/** The pattern of the match arm at `index`: the arm's first node child. */
function patternOf(tree: CstNode, index: number): CstNode {
  const arm = arms(tree)[index];
  assert.ok(arm !== undefined, `no match arm at index ${index}`);
  return nodes(arm)[0]!;
}

test("parser: declarations, types and patterns", () => {
  const all = readdirSync(FIXTURES).filter((f) => f.endsWith(".setu")).sort();
  const good = all.filter((f) => !f.startsWith("fail-"));
  const fails = all.filter((f) => f.startsWith("fail-"));

  // --- 1. every good fixture parses clean and keeps every token ------------------------------
  assert.equal(good.filter((f) => f.startsWith("decl-")).length, 11, "one fixture per GRAM-005 declaration production");
  assert.equal(good.filter((f) => f.startsWith("type-")).length, 3, "three type fixtures");
  assert.equal(good.filter((f) => f.startsWith("pat-")).length, 9, "nine pattern fixtures");
  assert.equal(good.length, 23, "11 declaration + 3 type + 9 pattern fixtures");
  assert.equal(fails.length, 10, "E2005–E2012, E2021 and E2022 — one fixture each");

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

  // --- every decl production of GRAM-005 is a node of the tree -------------------------------
  const declKinds: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["decl-module.setu", "moduleDecl"],
    ["decl-import.setu", "importDecl"],
    ["decl-fn.setu", "fnDecl"],
    ["decl-struct.setu", "structDecl"],
    ["decl-enum.setu", "enumDecl"],
    ["decl-trait.setu", "traitDecl"],
    ["decl-impl.setu", "implDecl"],
    ["decl-type-alias.setu", "typeAlias"],
    ["decl-const.setu", "constDecl"],
    ["decl-agent.setu", "agentDecl"],
    ["decl-macro.setu", "macroDecl"],
  ];
  assert.equal(new Set(declKinds.map(([, kind]) => kind)).size, 11, "11 distinct declaration kinds");
  for (const [file, kind] of declKinds) {
    const { tree } = parseSource(readFixture(file));
    const top = nodes(tree);
    assert.equal(top.length, 1, `${file}: a declaration fixture holds exactly one module-level node`);
    assert.equal(top[0]!.kind, kind, `${file}: the declaration node at module level`);
    assert.equal(count(tree, kind), 1, `${file}: exactly one ${kind} in the tree`);
  }

  // --- the pieces a declaration is made of are nodes too -------------------------------------
  const declParts: ReadonlyArray<readonly [string, CstNodeKind, number]> = [
    ["decl-struct.setu", "fieldDecl", 2],
    ["decl-struct.setu", "generic", 1],
    ["decl-struct.setu", "genericParam", 1],
    ["decl-enum.setu", "variantDecl", 2],
    ["decl-enum.setu", "generic", 1],
    ["decl-enum.setu", "genericParam", 1],
    ["decl-trait.setu", "fnSig", 2],
    ["decl-fn.setu", "effects", 1],
    ["decl-agent.setu", "agentItem", 2],
    ["decl-agent.setu", "taskDecl", 1],
    ["decl-agent.setu", "listLiteral", 1],
    ["decl-agent.setu", "recordLiteral", 1],
    ["decl-impl.setu", "fnDecl", 1],
  ];
  for (const [file, kind, expected] of declParts) {
    const { tree } = parseSource(readFixture(file));
    assert.equal(count(tree, kind), expected, `${file}: ${kind} nodes`);
  }
  // the impl body holds its fn: the only fnDecl is nested, not a second module-level declaration
  const impl = parseSource(readFixture("decl-impl.setu")).tree;
  assert.equal(nodes(impl).length, 1, "the impl fixture is one module-level declaration");
  assert.equal(nodes(impl)[0]!.kind, "implDecl");
  assert.equal(only(nodes(impl)[0]!, "fnDecl").kind, "fnDecl", "the fn lives inside the impl");
  // the macro fixture keeps its body block
  assert.equal(count(parseSource(readFixture("decl-macro.setu")).tree, "block"), 1, "macro body block");

  // --- 2. the type and fnType productions of GRAM-002 ----------------------------------------
  const typeKinds: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["type-optional.setu", "typeOptional"],
    ["type-union-optional.setu", "typeUnion"],
    ["type-fn.setu", "fnType"],
  ];
  for (const [file, kind] of typeKinds) {
    const { tree } = parseSource(readFixture(file));
    assert.notEqual(count(tree, kind), 0, `${file}: no ${kind} node in the CST`);
    assert.notEqual(count(tree, "typeRef"), 0, `${file}: no typeRef node in the CST`);
  }

  // `A? | B` is `(A?) | B`: the optional binds tighter than the union. Pinned by exact shape.
  const unionTree = parseSource(readFixture("type-union-optional.setu")).tree;
  const maybeAlias = nodes(unionTree)[0]!;
  assert.equal(maybeAlias.kind, "typeAlias", "the first declaration is the alias under test");
  const pinned = only(maybeAlias, "typeUnion");
  assert.equal(
    shape(pinned),
    'typeUnion(typeOptional(typeRef("A") "?") "|" typeRef("B"))',
    "A? | B must be typeUnion(typeOptional(A), '|', typeRef B)",
  );
  assert.deepEqual(
    nodes(pinned).map((n) => n.kind),
    ["typeOptional", "typeRef"],
    "the union's left operand is the optional, its right operand the bare reference",
  );
  assert.equal(tokenText(nodes(pinned)[0]!), "A?", "the optional covers A and its '?'");
  assert.equal(tokenText(nodes(pinned)[1]!), "B");

  // a chain of unions groups on the left: Text | Ident | Num is (Text | Ident) | Num
  const chainAlias = nodes(unionTree)[1]!;
  assert.equal(chainAlias.kind, "typeAlias");
  const chain = only(chainAlias, "typeUnion");
  assert.equal(
    shape(chain),
    'typeUnion(typeUnion(typeRef("Text") "|" typeRef("Ident")) "|" typeRef("Num"))',
    "union is left-associative",
  );
  assert.equal(nodes(chain)[0]!.kind, "typeUnion", "the left operand of the outer union is the inner union");

  // fnType: 'fn' '(' [type {',' type}] ')' '->' type
  const fnTypeTree = parseSource(readFixture("type-fn.setu")).tree;
  const fnTypes = collect(fnTypeTree).filter((n) => n.kind === "fnType");
  assert.equal(fnTypes.length, 2, "a parameter type and a type alias both hold a function type");
  assert.equal(
    shape(fnTypes[0]!),
    'fnType("fn" "(" typeRef("int") ")" "->" typeRef("int"))',
    "fn(int) -> int as a parameter type",
  );
  assert.equal(
    shape(fnTypes[1]!),
    'fnType("fn" "(" typeRef("Text") "," typeRef("int") ")" "->" typeRef("Result"))',
    "fn(Text, int) -> Result as a type alias",
  );
  const applyFn = nodes(fnTypeTree)[0]!;
  assert.equal(applyFn.kind, "fnDecl");
  const applyParams = nodes(applyFn).filter((n) => n.kind === "param");
  assert.equal(applyParams.length, 2, "apply takes a function type and a value");
  assert.equal(only(applyParams[0]!, "fnType").kind, "fnType", "the first parameter's type is a function type");

  // --- 3. the pattern productions of GRAM-006 ------------------------------------------------
  const patKinds: ReadonlyArray<readonly [string, CstNodeKind]> = [
    ["pat-wildcard.setu", "wildcardPat"],
    ["pat-ident.setu", "identPat"],
    ["pat-literal.setu", "literalPat"],
    ["pat-enum.setu", "enumPat"],
    ["pat-struct.setu", "structPat"],
    ["pat-tuple.setu", "tuplePat"],
    ["pat-list.setu", "listPat"],
    ["pat-or.setu", "orPat"],
    ["pat-guard.setu", "guardPat"],
  ];
  for (const [file, kind] of patKinds) {
    const { tree } = parseSource(readFixture(file));
    assert.ok(arms(tree).length > 0, `${file}: no match arm in the CST`);
    assert.equal(patternOf(tree, 0).kind, kind, `${file}: the first arm's pattern is a ${kind}`);
    assert.notEqual(count(tree, kind), 0, `${file}: no ${kind} node in the CST`);
  }

  // the shape of each pattern, pinned: one arm per pattern production
  const armShapes: ReadonlyArray<readonly [string, number, string]> = [
    ["pat-wildcard.setu", 0, 'matchArm(wildcardPat("_") "=" ">" literal("0"))'],
    ["pat-ident.setu", 0, 'matchArm(identPat("n") "=" ">" ident("n"))'],
    ["pat-literal.setu", 1, 'matchArm(literalPat("true") "=" ">" literal("20"))'],
    ["pat-enum.setu", 0, 'matchArm(enumPat("Color" "." "Red") "=" ">" literal("1"))'],
    [
      "pat-struct.setu",
      0,
      'matchArm(structPat("Point" "{" patField("x" ":" identPat("a")) "," patField("y" ":" identPat("b")) "}") "=" ">" ident("a"))',
    ],
    ["pat-struct.setu", 1, 'matchArm(structPat("Point" "{" patField("x") "," patField("y") "}") "=" ">" ident("y"))'],
    ["pat-tuple.setu", 0, 'matchArm(tuplePat("(" identPat("a") "," identPat("b") ")") "=" ">" ident("a"))'],
    ["pat-list.setu", 0, 'matchArm(listPat("[" identPat("a") "," identPat("b") "]") "=" ">" ident("a"))'],
    ["pat-or.setu", 0, 'matchArm(orPat(literalPat("1") "|" literalPat("2")) "=" ">" literal("3"))'],
    ["pat-or.setu", 1, 'matchArm(orPat(identPat("a") "|" identPat("b")) "=" ">" ident("a"))'],
    [
      "pat-guard.setu",
      0,
      'matchArm(guardPat(identPat("n") "if" binary(ident("n") ">" literal("2"))) "=" ">" ident("n"))',
    ],
  ];
  for (const [file, index, expected] of armShapes) {
    const { tree } = parseSource(readFixture(file));
    const arm = arms(tree)[index];
    assert.ok(arm !== undefined, `${file}: no arm at index ${index}`);
    assert.equal(shape(arm), expected, `${file}: arm ${index}`);
  }

  // literal patterns keep the literal they match: a number, a bool and a string
  const literalTree = parseSource(readFixture("pat-literal.setu")).tree;
  assert.deepEqual(
    arms(literalTree).map((a) => tokenText(nodes(a)[0]!)),
    ["1", "true", '"one"', "_"],
    "each literal pattern is the token it matches",
  );
  // the struct pattern carries one patField per field, with and without ': pat'
  const structTree = parseSource(readFixture("pat-struct.setu")).tree;
  assert.equal(count(structTree, "patField"), 4, "two fields in each of the two struct patterns");
  assert.equal(count(structTree, "structPat"), 2);
  // the or-pattern holds both alternatives; the guard holds the pattern and its condition
  const orPat = patternOf(parseSource(readFixture("pat-or.setu")).tree, 1);
  assert.deepEqual(nodes(orPat).map((n) => n.kind), ["identPat", "identPat"]);
  const guard = patternOf(parseSource(readFixture("pat-guard.setu")).tree, 0);
  assert.equal(nodes(guard)[0]!.kind, "identPat", "the guard wraps the pattern it guards");
  assert.equal(nodes(guard)[1]!.kind, "binary", "the guard condition is an expression");

  // `ident '@' pat` (atPat) cannot be written in a .setu fixture: the lexer has no `@` token.
  assert.ok(
    lex("let x = @").diagnostics.some((d) => d.code === "E1014"),
    "the lexer still rejects '@', so no fixture can spell the atPat production",
  );
  // The parser matches the binding on the token's text, so a hand-built stream carrying '@' parses.
  const atSource = "match x { n q r => n }";
  const atTokens = lex(atSource).tokens.map((t) => (t.text === "q" ? { ...t, text: "@" } : t));
  const atResult = parse(atTokens);
  assert.deepEqual(atResult.diagnostics.map((d) => d.code), [], "the synthetic '@' stream parses clean");
  assert.equal(count(atResult.tree, "atPat"), 1, "the binding form is an atPat node");
  assert.equal(
    shape(patternOf(atResult.tree, 0)),
    'atPat("n" "@" identPat("r"))',
    "ident '@' pat keeps the name, the '@' and the inner pattern",
  );
  // and no fixture accidentally relies on it
  for (const file of all) {
    const { tree } = parseSource(readFixture(file));
    assert.equal(count(tree, "atPat"), 0, `${file}: no atPat without an '@' token`);
  }

  // --- 4. each of E2005–E2012, E2021, E2022 is reported on its own fixture -------------------
  const EXPECTED_CODES = ["E2005", "E2006", "E2007", "E2008", "E2009", "E2010", "E2011", "E2012", "E2021", "E2022"];
  const seen: string[] = [];
  for (const file of fails) {
    const name = /^fail-(e\d{4})-[a-z0-9-]+\.setu$/.exec(file);
    assert.ok(name !== null, `${file}: a fail fixture is named fail-e20xx-<what>.setu`);
    const code = name[1]!.toUpperCase();
    seen.push(code);

    const source = readFixture(file);
    const { tree, diagnostics } = parseSource(source);
    assert.equal(cstText(tree), source, `${file}: recovery keeps every token, so the CST still round-trips`);
    assert.ok(diagnostics.length > 0, `${file}: expected a diagnostic`);
    for (const d of diagnostics) {
      assert.equal(d.severity, "error", file);
      assert.ok(d.title.length > 0 && d.cause.length > 0 && d.fix.length > 0, `${file}: incomplete diagnostic`);
      assert.ok(d.span.start >= 0 && d.span.end >= d.span.start && d.span.end <= source.length, `${file}: bad span`);
    }
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      [code],
      `${file}: exactly the code its name promises, and no cascade`,
    );
  }
  assert.deepEqual(
    [...seen].sort(),
    [...EXPECTED_CODES].sort(),
    "one fixture per WP-004 diagnostic code, and nothing else",
  );

  // --- the diagnostics are a pure function of the tokens, like the tree ----------------------
  for (const file of ["decl-agent.setu", "type-union-optional.setu", "pat-guard.setu", "fail-e2011-empty-match.setu"]) {
    const source = readFixture(file);
    const first = parseSource(source);
    const second = parseSource(source);
    assert.equal(cstText(first.tree), cstText(second.tree), `${file}: same tokens in, same tree out`);
    assert.deepEqual(shape(first.tree), shape(second.tree), `${file}: same tokens in, same shape out`);
    assert.deepEqual(first.diagnostics, second.diagnostics, `${file}: same tokens in, same diagnostics out`);
  }
});
