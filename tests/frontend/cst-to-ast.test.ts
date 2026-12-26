/** WP-007 acceptance test — the AST node set and the CST→AST lowering (S-004, PASS-004).
 *
 * The fixtures live in tests/fixtures/ast/: `NN-<what>.setu` are the good fixtures, one per group
 * of the grammar (expressions, statements, declarations, agents, types, patterns, macros,
 * control-flow expressions, trivia), and `fail-<what>.setu` are the malformed ones. Every good
 * fixture must lex and parse clean, lower with no diagnostic at all, and produce exactly the
 * AST recorded in its `<name>.ast` snapshot (a small, readable dump of kinds, fields and spans'
 * structure — see `dumpAst`). Every fail fixture must produce the diagnostic its name promises
 * and no AST node for the broken construct.
 *
 * Sections of the acceptance test:
 *   1. the fixture inventory;
 *   2. every good fixture lowers to its snapshot, with no diagnostic;
 *   3. structural assertions per fixture (what each one is there to cover);
 *   4. every AST node kind is covered by the fixtures (plus `atPat`, which no `.setu` file can
 *      spell: the WP-002 lexer has no `@` token — E1014 — so it is checked on a hand-built
 *      token stream, exactly as WP-004 does);
 *   5. purity: lowering the same CST twice gives deep-equal ASTs, and the CST is not mutated;
 *   6. trivia is dropped: comments and layout leave the AST unchanged;
 *   7. a malformed node (E2901) and a missing required clause (E2902) give a diagnostic instead
 *      of an AST node;
 *   8. spans: every node's span lies inside the source and inside its parent's span;
 *   9. the whole existing fixture corpus (parser, cst, formatter) lowers without throwing, and
 *      the lowering reports nothing for a file the parser accepted.
 *
 * The snapshots are refreshed with `UPDATE_AST_SNAPSHOTS=1 npm test`; the normal run only reads
 * them, so a change in the lowering shows up as a failing diff rather than silently rewriting.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AST_NODE_KINDS,
  astChildren,
  isAstNode,
  type AstNode,
  type AstNodeKind,
  type SourceFile,
} from "../../src/frontend/ast.js";
import { AST_DIAGNOSTIC_RECORDS, lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { cstText, type CstNode } from "../../src/frontend/cst.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ast");

/** Set to "1" to rewrite the `.ast` snapshots from the current lowering. */
const UPDATE = process.env["UPDATE_AST_SNAPSHOTS"] === "1";

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The `.setu` fixtures, sorted, so the corpus is deterministic. */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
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

/** A scalar field of an AST node: a string, a number, a boolean, null, or a list of those.
 *  Everything else is a child node (or a list of child nodes) and is dumped as a nested line. */
function isScalarField(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) {
    return value.every(
      (item) =>
        item === null ||
        typeof item === "string" ||
        typeof item === "number" ||
        typeof item === "boolean",
    );
  }
  return false;
}

/** The snapshot text of an AST: one line per node — its kind, then its scalar fields in a fixed
 *  (sorted) order — and the child nodes indented under it, in the order the node holds them.
 *  Spans are not dumped: section 8 checks them, and leaving them out keeps the snapshot readable
 *  and stable across an edit that moves a fixture's lines. */
function dumpAst(node: AstNode, indent = 0): string {
  const record = node as unknown as Record<string, unknown>;
  const scalars: string[] = [];
  for (const key of Object.keys(record).sort()) {
    if (key === "kind" || key === "span") continue;
    const value = record[key];
    if (isScalarField(value)) scalars.push(`${key}=${JSON.stringify(value)}`);
  }
  const head = `${"  ".repeat(indent)}${node.kind}${scalars.length > 0 ? ` ${scalars.join(" ")}` : ""}`;
  const children = astChildren(node);
  if (children.length === 0) return head;
  return [head, ...children.map((child) => dumpAst(child, indent + 1))].join("\n");
}

/** A deep copy of an AST with every span removed: two trees that differ only in positions (or in
 *  the trivia the source carried) compare equal. */
function withoutSpans(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSpans);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === "span") continue;
    out[key] = withoutSpans(item);
  }
  return out;
}

/** Every node of an AST, in source order. */
function allNodes(ast: AstNode): AstNode[] {
  const out: AstNode[] = [];
  walkAst(ast, (node) => out.push(node));
  return out;
}

/** The kinds an AST uses. */
function kindsOf(ast: AstNode): Set<AstNodeKind> {
  return new Set(allNodes(ast).map((node) => node.kind));
}

/** The first node of this kind in the AST (depth first), or undefined. */
function find(ast: AstNode, kind: AstNodeKind): AstNode | undefined {
  return allNodes(ast).find((node) => node.kind === kind);
}

/** How many nodes of this kind the AST holds. */
function count(ast: AstNode, kind: AstNodeKind): number {
  return allNodes(ast).filter((node) => node.kind === kind).length;
}

test("cst-to-ast: AST node set and lowering (S-004)", () => {
  const all = fixtureFiles();
  const good = all.filter((name) => !name.startsWith("fail-"));
  const fails = all.filter((name) => name.startsWith("fail-"));

  // --- 1. the fixture inventory ---------------------------------------------------------------
  assert.equal(good.length, 9, "nine good fixtures, one per grammar group");
  assert.equal(fails.length, 4, "four fail fixtures: one malformed node, three missing clauses");
  for (const name of good) {
    assert.match(name, /^\d\d-[a-z-]+\.setu$/, "a good fixture is named NN-<what>.setu");
  }
  for (const name of fails) {
    assert.match(name, /^fail-[a-z-]+\.setu$/, "a fail fixture is named fail-<what>.setu");
  }

  /** The AST of every good fixture, by file name: used by the later sections. */
  const asts = new Map<string, SourceFile>();
  const covered = new Set<AstNodeKind>();

  // --- 2. every good fixture lowers to its snapshot, with no diagnostic -----------------------
  for (const name of good) {
    const source = readFixture(name);
    const { tree, diagnostics } = parseSource(source);
    assert.deepEqual(diagnostics.map((d) => d.code), [], `${name}: the fixture must parse clean`);
    assert.equal(cstText(tree), source, `${name}: the CST must still round-trip the source`);

    const lowered = lower(tree);
    assert.deepEqual(
      lowered.diagnostics.map((d) => `${d.code} ${d.cause}`),
      [],
      `${name}: a well-formed fixture lowers with no diagnostic`,
    );
    assert.equal(lowered.ast.kind, "sourceFile", `${name}: the root of an AST is a sourceFile`);

    const snapshot = `${dumpAst(lowered.ast)}\n`;
    const snapshotPath = join(FIXTURES, `${name.replace(/\.setu$/, "")}.ast`);
    if (UPDATE) writeFileSync(snapshotPath, snapshot, "utf8");
    assert.equal(
      snapshot,
      readFileSync(snapshotPath, "utf8"),
      `${name}: the lowered AST does not match its snapshot (refresh with UPDATE_AST_SNAPSHOTS=1)`,
    );

    asts.set(name, lowered.ast);
    for (const kind of kindsOf(lowered.ast)) covered.add(kind);
  }

  // --- 3. structural assertions per fixture ---------------------------------------------------
  // Expressions: one node per GRAM-003 production.
  {
    const ast = asts.get("01-expressions.setu");
    assert.ok(ast !== undefined);
    const literalKinds = allNodes(ast)
      .filter((n) => n.kind === "literal")
      .map((n) => (n.kind === "literal" ? n.literalKind : ""));
    assert.deepEqual(
      literalKinds.slice(0, 6),
      ["int", "float", "string", "char", "bool", "none"],
      "the first six literals of the expression fixture, in source order",
    );
    assert.deepEqual(
      [...new Set(literalKinds)].sort(),
      ["bool", "char", "float", "int", "none", "string"],
      "the expression fixture spells every kind of literal except the byte and the raw strings",
    );
    for (const kind of ["ident", "binary", "unary", "group", "call", "arg", "member", "index", "pipe", "assign", "lambda"] as const) {
      assert.ok(count(ast, kind) > 0, `01-expressions.setu covers ${kind}`);
    }
    const call = find(ast, "call");
    assert.equal(call?.kind === "call" ? call.args.length : -1, 2, "the call has two arguments");
    assert.equal(
      call?.kind === "call" ? call.args[1]?.name : undefined,
      "step",
      "the second argument is the named argument 'step'",
    );
    const assign = find(ast, "assign");
    assert.equal(assign?.kind === "assign" ? assign.op : "", "=", "the first assignment is '='");
    assert.equal(count(ast, "assign"), 2, "one '=' and one '+=' assignment");
    const lambda = allNodes(ast).find((n) => n.kind === "lambda");
    assert.equal(
      lambda?.kind === "lambda" ? lambda.body.kind : "",
      "block",
      "a lambda may have a block body",
    );
    const shortLambda = allNodes(ast).filter((n) => n.kind === "lambda")[1];
    assert.equal(
      shortLambda?.kind === "lambda" ? shortLambda.body.kind : "",
      "binary",
      "a lambda may have an expression body",
    );
  }

  // Statements: one node per GRAM-004 production, plus the block's value.
  {
    const ast = asts.get("02-statements.setu");
    assert.ok(ast !== undefined);
    for (const kind of ["letStmt", "forStmt", "whileStmt", "ifStmt", "guardStmt", "tryStmt", "catchClause", "deferStmt", "throwStmt", "returnStmt", "exprStmt", "block"] as const) {
      assert.ok(count(ast, kind) > 0, `02-statements.setu covers ${kind}`);
    }
    const ifStmt = find(ast, "ifStmt");
    assert.equal(
      ifStmt?.kind === "ifStmt" ? ifStmt.else?.kind : "",
      "ifStmt",
      "an 'else if' is an ifStmt in the else branch",
    );
    const tryStmt = find(ast, "tryStmt");
    assert.deepEqual(
      tryStmt?.kind === "tryStmt" ? tryStmt.catches.map((c) => c.name) : [],
      ["err", null],
      "the try has a named catch and a bare catch",
    );
    const forStmt = find(ast, "forStmt");
    assert.equal(
      forStmt?.kind === "forStmt" ? forStmt.pattern.kind : "",
      "identPat",
      "the loop pattern is an ident pattern",
    );
    const fnValue = allNodes(ast).find((n) => n.kind === "fnDecl" && n.name === "value");
    assert.equal(
      fnValue?.kind === "fnDecl" ? fnValue.body.value?.kind : "",
      "binary",
      "a block's last expression without ';' is the block's value",
    );
    const fnCheck = allNodes(ast).find((n) => n.kind === "fnDecl" && n.name === "check");
    assert.equal(
      fnCheck?.kind === "fnDecl" ? fnCheck.body.statements.length : -1,
      5,
      "check's body holds five statements and no value",
    );
  }

  // Declarations: one node per GRAM-005 production (plus the agent, macro and task of GRAM-009/010).
  {
    const ast = asts.get("03-declarations.setu");
    assert.ok(ast !== undefined);
    for (const kind of ["moduleDecl", "importDecl", "constDecl", "typeAlias", "structDecl", "enumDecl", "traitDecl", "implDecl", "fnDecl", "macroDecl", "fieldDecl", "variantDecl", "fnSig", "genericParam", "param"] as const) {
      assert.ok(count(ast, kind) > 0, `03-declarations.setu covers ${kind}`);
    }
    const imports = allNodes(ast).filter((n) => n.kind === "importDecl");
    assert.deepEqual(
      imports.map((n) => (n.kind === "importDecl" ? n.alias : undefined)),
      ["io", null],
      "one import with an alias and one without",
    );
    const fetch = allNodes(ast).find((n) => n.kind === "fnDecl" && n.name === "fetch");
    assert.equal(fetch?.kind === "fnDecl" ? fetch.exported : false, true, "'pub' is kept as exported");
    assert.equal(fetch?.kind === "fnDecl" ? fetch.async : false, true, "'async' is kept as async");
    assert.deepEqual(
      fetch?.kind === "fnDecl" ? fetch.effects : [],
      ["net", "io"],
      "the effect names are kept, in order",
    );
    const point = allNodes(ast).find((n) => n.kind === "structDecl");
    assert.deepEqual(
      point?.kind === "structDecl" ? point.generics.map((g) => [g.name, g.bound]) : [],
      [["T", "Num"]],
      "a generic parameter keeps its bound",
    );
    const shape = allNodes(ast).find((n) => n.kind === "enumDecl");
    assert.deepEqual(
      shape?.kind === "enumDecl" ? shape.variants.map((v) => [v.name, v.payload.length]) : [],
      [["Circle", 1], ["Empty", 0]],
      "an enum variant keeps its payload types",
    );
    const impl = find(ast, "implDecl");
    assert.equal(
      impl?.kind === "implDecl" ? impl.forType?.kind : "",
      "typeRef",
      "the 'for' type of an impl is kept",
    );
  }

  // Agents: agent items (list and record literals kept whole), a method and a task.
  {
    const ast = asts.get("04-agent.setu");
    assert.ok(ast !== undefined);
    const agent = find(ast, "agentDecl");
    assert.deepEqual(
      agent?.kind === "agentDecl" ? agent.items.map((i) => i.kind) : [],
      ["agentItem", "agentItem", "fnDecl", "taskDecl"],
      "an agent body holds items, methods and tasks",
    );
    assert.equal(count(ast, "listLiteral"), 1, "the tools item holds a list literal");
    assert.equal(count(ast, "recordLiteral"), 1, "the budget item holds a record literal");
    const task = find(ast, "taskDecl");
    assert.equal(task?.kind === "taskDecl" ? task.name : "", "review", "the task keeps its name");
    const list = find(ast, "listLiteral");
    assert.equal(
      list?.kind === "listLiteral" ? list.raw : "",
      '["read","grep"]',
      "a list literal is kept whole, with no trivia inside it",
    );
  }

  // Types: the four GRAM-002 type forms.
  {
    const ast = asts.get("05-types.setu");
    assert.ok(ast !== undefined);
    for (const kind of ["typeRef", "typeUnion", "typeOptional", "fnType"] as const) {
      assert.ok(count(ast, kind) > 0, `05-types.setu covers ${kind}`);
    }
    const nested = allNodes(ast).find(
      (n) => n.kind === "typeAlias" && n.name === "Nested",
    );
    assert.equal(
      nested?.kind === "typeAlias" ? nested.type.kind : "",
      "typeRef",
      "a generic type is a typeRef with arguments",
    );
    const maybe = allNodes(ast).find((n) => n.kind === "typeAlias" && n.name === "Both");
    assert.equal(
      maybe?.kind === "typeAlias" && maybe.type.kind === "typeUnion" ? maybe.type.left.kind : "",
      "typeOptional",
      "'A? | B' is a union whose left side is the optional type",
    );
    const callback = allNodes(ast).find((n) => n.kind === "typeAlias" && n.name === "Callback");
    assert.equal(
      callback?.kind === "typeAlias" && callback.type.kind === "fnType"
        ? callback.type.params.length
        : -1,
      0,
      "a function type may take no parameters",
    );
  }

  // Patterns: one node per GRAM-006 production.
  {
    const ast = asts.get("06-patterns.setu");
    assert.ok(ast !== undefined);
    for (const kind of ["wildcardPat", "identPat", "literalPat", "enumPat", "structPat", "patField", "tuplePat", "listPat", "orPat", "guardPat"] as const) {
      assert.ok(count(ast, kind) > 0, `06-patterns.setu covers ${kind}`);
    }
    assert.equal(count(ast, "atPat"), 0, "no fixture can spell an atPat: the lexer has no '@'");
    const shorthand = allNodes(ast).find((n) => n.kind === "patField" && n.pattern === null);
    assert.ok(shorthand !== undefined, "a shorthand struct-pattern field has pattern: null");
    const enumPat = find(ast, "enumPat");
    assert.deepEqual(
      enumPat?.kind === "enumPat" ? [enumPat.enumName, enumPat.variant] : [],
      ["Color", "Red"],
      "an enum pattern keeps the enum and the variant",
    );
    const guard = find(ast, "guardPat");
    assert.equal(
      guard?.kind === "guardPat" ? guard.pattern.kind : "",
      "identPat",
      "a guarded pattern keeps its inner pattern",
    );
    const orPat = find(ast, "orPat");
    assert.equal(
      orPat?.kind === "orPat" ? orPat.left.kind : "",
      "literalPat",
      "an or-pattern keeps both operands",
    );
  }

  // Control-flow expressions: ifExpr with an else-if, a match as a value, a lambda with a block.
  {
    const ast = asts.get("08-control-flow-exprs.setu");
    assert.ok(ast !== undefined);
    const grade = allNodes(ast).find((n) => n.kind === "letStmt" && n.name === "grade");
    assert.equal(
      grade?.kind === "letStmt" && grade.initializer?.kind === "ifExpr"
        ? grade.initializer.else.kind
        : "",
      "ifExpr",
      "an 'else if' inside an if-expression is another ifExpr",
    );
    assert.equal(count(ast, "ifExpr"), 3, "one ifExpr plus the two of the else-if chain");
    assert.equal(count(ast, "matchExpr"), 1, "a match used as a value");
    assert.equal(count(ast, "matchArm"), 2, "the match has two arms");
  }

  // Macros: the parameter names and the body.
  {
    const ast = asts.get("07-macro.setu");
    assert.ok(ast !== undefined);
    const macro = find(ast, "macroDecl");
    assert.deepEqual(
      macro?.kind === "macroDecl" ? macro.params : [],
      ["first", "second"],
      "macro parameters are plain names",
    );
    assert.equal(
      macro?.kind === "macroDecl" ? macro.body.statements.length : -1,
      1,
      "the first body expression is a statement, the last is the body's value",
    );
  }

  // --- 4. every AST node kind is covered ------------------------------------------------------
  // `atPat` is the one kind no `.setu` fixture can reach: the WP-002 lexer emits no `@` token
  // (E1014). The parser matches the binding on the token's text, so a hand-built stream carrying
  // an '@' lowers to an atPat — checked here, the same way WP-004 checks the CST node.
  assert.ok(
    lex("let x = @").tokens.some((t) => t.text === "@"),
    "the lexer emits '@', so a fixture can spell the atPat production",
  );
  const atTokens = lex("match x { n q r => n }").tokens.map((t) =>
    t.text === "q" ? { ...t, text: "@" } : t,
  );
  const atParsed = parse(atTokens);
  assert.deepEqual(atParsed.diagnostics.map((d) => d.code), [], "the synthetic '@' stream parses clean");
  const atLowered = lower(atParsed.tree);
  assert.deepEqual(
    atLowered.diagnostics.map((d) => d.code),
    [],
    "the synthetic '@' stream lowers with no diagnostic",
  );
  const atPat = find(atLowered.ast, "atPat");
  assert.deepEqual(
    atPat?.kind === "atPat" ? [atPat.name, atPat.pattern.kind] : [],
    ["n", "identPat"],
    "ident '@' pat lowers to an atPat with the name and the inner pattern",
  );
  for (const kind of kindsOf(atLowered.ast)) covered.add(kind);

  // `tryExpr` and `ifLetExpr` are lowered from a source text too: the `ast` fixture corpus is
  // pinned at nine good files, one per grammar group, so the two Option/Result ergonomics
  // constructs are exercised here rather than in a tenth fixture. `breakStmt` and `continueStmt`
  // (GAP-17, LANG-048) are covered the same way, so the corpus keeps its nine files.
  for (const source of [
    "let text = read(p)?",
    "let label = if let n = count { \"some\" } else { \"none\" }",
    "for x in xs { break }",
    "while ready { continue }",
  ]) {
    const lowered = lower(parseSource(source).tree);
    assert.deepEqual(
      lowered.diagnostics.map((d) => d.code),
      [],
      `${source}: lowers with no diagnostic`,
    );
    for (const kind of kindsOf(lowered.ast)) covered.add(kind);
  }

  const missing = AST_NODE_KINDS.filter((kind) => !covered.has(kind));
  assert.deepEqual(missing, [], "every AST node kind is produced by the fixtures");
  assert.equal(
    AST_NODE_KINDS.length,
    67,
    "the node set: 1 file + 18 declaration nodes + 4 types + 11 patterns + 14 statements + 19 expression nodes",
  );
  assert.equal(new Set(AST_NODE_KINDS).size, AST_NODE_KINDS.length, "no duplicate node kind");
  // No node kind the node set does not name can appear: `isAstNode` only knows the listed kinds.
  for (const ast of asts.values()) {
    for (const node of allNodes(ast)) {
      assert.ok(isAstNode(node), `${node.kind}: every node of the AST is a node of the node set`);
      assert.ok(
        (AST_NODE_KINDS as readonly string[]).includes(node.kind),
        `${node.kind}: is a listed AST node kind`,
      );
    }
  }

  // --- 5. purity: the same CST gives the same AST, and the CST is left alone -------------------
  for (const name of good) {
    const source = readFixture(name);
    const { tree } = parseSource(source);
    const before = JSON.parse(JSON.stringify(tree)) as CstNode;

    const first = lower(tree);
    const second = lower(tree);
    assert.deepEqual(second.ast, first.ast, `${name}: lowering twice gives the same AST`);
    assert.deepEqual(
      second.diagnostics,
      first.diagnostics,
      `${name}: lowering twice gives the same diagnostics`,
    );
    assert.notEqual(second.ast, first.ast, `${name}: each call builds a fresh tree`);
    assert.notEqual(
      second.ast.items[0],
      first.ast.items[0],
      `${name}: the children are fresh objects too`,
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(tree)),
      before,
      `${name}: lowering does not mutate the CST`,
    );
    assert.equal(cstText(tree), source, `${name}: the CST still round-trips after lowering`);
  }

  // --- 6. trivia is dropped -------------------------------------------------------------------
  {
    const withTrivia = "// a leading comment\nlet a = 1 /* mid */ + 2\n\n/// doc\nlet b = 2\n";
    const withoutTrivia = "let a = 1 + 2\nlet b = 2\n";
    const plain = lower(parseSource(withTrivia).tree);
    const bare = lower(parseSource(withoutTrivia).tree);
    assert.deepEqual(
      plain.diagnostics.map((d) => d.code),
      [],
      "a comment is trivia, so it cannot produce a diagnostic",
    );
    assert.deepEqual(
      withoutSpans(plain.ast),
      withoutSpans(bare.ast),
      "comments and blank lines do not change the AST",
    );
    const dump = dumpAst(plain.ast);
    for (const word of ["comment", "mid", "doc", "//", "/*"]) {
      assert.ok(!dump.includes(word), `the AST dump carries no trivia (found ${JSON.stringify(word)})`);
    }
    // The fixture with comments lowers to the same shape as the same program without them.
    const comments = asts.get("09-comments.setu");
    assert.ok(comments !== undefined);
    assert.equal(count(comments, "binary"), 1, "the commented expression is one binary node");
    assert.deepEqual(
      allNodes(comments).filter((n) => n.kind === "literal").map((n) => (n.kind === "literal" ? n.text : "")),
      ["1", "2"],
      "the literals of '1 /* inline */ + 2' are 1 and 2, and the comment is gone",
    );
  }

  // --- 7. a malformed node and a missing clause give a diagnostic, not a node ------------------
  {
    // The fail fixtures: the code each one promises, and the diagnostic record behind it.
    // `dropped` is the node kind that must be absent from the AST; null when the broken part is
    // a malformed node (E2901), which has no AST kind at all — the statement around it survives.
    const expected: ReadonlyArray<readonly [string, "E2901" | "E2902", AstNodeKind | null]> = [
      ["fail-malformed-node.setu", "E2901", null],
      ["fail-missing-return-type.setu", "E2902", "fnDecl"],
      ["fail-if-expr-missing-else.setu", "E2902", "ifExpr"],
      ["fail-empty-match.setu", "E2902", "matchExpr"],
    ];
    for (const [name, code, dropped] of expected) {
      const source = readFixture(name);
      const { tree, diagnostics } = parseSource(source);
      assert.ok(diagnostics.length > 0, `${name}: the parser reports the syntax error first`);
      const lowered = lower(tree);
      assert.deepEqual(
        lowered.diagnostics.map((d) => d.code),
        [code],
        `${name}: the lowering reports exactly ${code}`,
      );
      const diagnostic = lowered.diagnostics[0];
      assert.ok(diagnostic !== undefined);
      const record = AST_DIAGNOSTIC_RECORDS[code];
      assert.equal(diagnostic.code, record.code, `${name}: the code is stable`);
      assert.equal(diagnostic.severity, "error", `${name}: severity`);
      assert.equal(diagnostic.title, record.title, `${name}: title`);
      assert.equal(diagnostic.fix, record.fix, `${name}: fix`);
      assert.ok(diagnostic.cause.startsWith(record.cause), `${name}: the cause starts from the record`);
      assert.ok(diagnostic.cause.length > record.cause.length, `${name}: the cause names the clause`);
      assert.ok(
        diagnostic.span.start >= 0 &&
          diagnostic.span.end >= diagnostic.span.start &&
          diagnostic.span.end <= source.length,
        `${name}: the span lies inside the source`,
      );
      if (dropped !== null) {
        assert.equal(
          count(lowered.ast, dropped),
          0,
          `${name}: no ${dropped} node is built for the broken construct`,
        );
      }
      assert.equal(lowered.ast.kind, "sourceFile", `${name}: the file still lowers`);
    }

    // The malformed fixture: `let x = )` keeps the statement and loses only its initializer.
    const malformed = lower(parseSource(readFixture("fail-malformed-node.setu")).tree).ast;
    const malformedLet = find(malformed, "letStmt");
    assert.equal(
      malformedLet?.kind === "letStmt" ? malformedLet.initializer : "missing",
      null,
      "the malformed initializer is absent rather than a node",
    );
    assert.equal(
      malformedLet?.kind === "letStmt" ? malformedLet.name : "",
      "x",
      "the statement around the malformed node still lowers",
    );

    // E2901: a malformed node in the middle of a good file drops only that node.
    const broken = parseSource("let a = 1\nlet b = )\nlet c = 2\n").tree;
    const brokenAst = lower(broken);
    assert.deepEqual(
      brokenAst.diagnostics.map((d) => d.code),
      ["E2901"],
      "one recovery node, one E2901",
    );
    assert.deepEqual(
      brokenAst.ast.items.map((item) => (item.kind === "letStmt" ? item.name : item.kind)),
      ["a", "b", "c"],
      "the two good statements around the broken one still lower",
    );
    const bStmt = brokenAst.ast.items[1];
    assert.equal(
      bStmt?.kind === "letStmt" ? bStmt.initializer : "missing",
      null,
      "the malformed initializer is absent rather than a node",
    );

    // E2902: the missing clause is named, and one broken declaration does not hide the next.
    const twoBroken = lower(
      parseSource("fn noReturn(x: int) {\n  x\n}\nfn fine(x: int) -> int {\n  x\n}\n").tree,
    );
    assert.deepEqual(
      twoBroken.diagnostics.map((d) => d.code),
      ["E2902"],
      "the function without a return type is the one reported",
    );
    assert.deepEqual(
      twoBroken.ast.items.map((item) => (item.kind === "fnDecl" ? item.name : item.kind)),
      ["fine"],
      "the good function after the broken one still lowers",
    );
    assert.match(
      twoBroken.diagnostics[0]?.cause ?? "",
      /return type/,
      "the cause names the missing clause",
    );

    // A root that is not a sourceFile is a malformed node, not a crash.
    const notAFile = lower({ kind: "ident", children: [], span: { start: 0, end: 0 } });
    assert.equal(notAFile.ast.kind, "sourceFile", "the root of the AST is always a sourceFile");
    assert.deepEqual(
      notAFile.ast.items,
      [],
      "a malformed root lowers to an empty file",
    );
    assert.deepEqual(
      notAFile.diagnostics.map((d) => d.code),
      ["E2901"],
      "a malformed root is reported as E2901",
    );
  }

  // --- 8. spans -------------------------------------------------------------------------------
  for (const [name, ast] of asts) {
    const source = readFixture(name);
    const check = (node: AstNode, parentEnd: number): void => {
      assert.ok(
        node.span.start >= 0 && node.span.end >= node.span.start,
        `${name}: ${node.kind} has a well-formed span`,
      );
      assert.ok(
        node.span.end <= parentEnd,
        `${name}: ${node.kind} lies inside its parent's span`,
      );
      assert.ok(node.span.end <= source.length, `${name}: ${node.kind} lies inside the source`);
      for (const child of astChildren(node)) check(child, node.span.end);
    };
    check(ast, source.length);
  }

  // --- 9. the whole existing fixture corpus ---------------------------------------------------
  // PASS-004: "The pass runs on the whole conformance corpus". The corpus today is the parser,
  // cst and formatter fixture directories. Every file must lower without throwing, and a file
  // the parser accepted (no diagnostic) must lower with no diagnostic either: the lowering may
  // drop a node it cannot build, but it must never reject a tree the parser accepted.
  const CORPUS = join(here, "..", "..", "..", "tests", "fixtures");
  const corpusFiles: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "ast") walk(path);
      } else if (entry.name.endsWith(".setu")) corpusFiles.push(path);
    }
  };
  for (const group of ["parser", "cst", "formatter"]) walk(join(CORPUS, group));
  assert.ok(corpusFiles.length >= 80, `the corpus has fixtures to run on (found ${corpusFiles.length})`);
  let accepted = 0;
  for (const path of corpusFiles) {
    const source = readFileSync(path, "utf8");
    const lexed = lex(source);
    const parsed = parse(lexed.tokens);
    const lowered = lower(parsed.tree);
    assert.equal(lowered.ast.kind, "sourceFile", `${path}: the AST root is a sourceFile`);
    for (const diagnostic of lowered.diagnostics) {
      const record = AST_DIAGNOSTIC_RECORDS[diagnostic.code as "E2901" | "E2902"];
      assert.ok(record !== undefined, `${path}: ${diagnostic.code} is a code of this pass`);
      assert.equal(diagnostic.severity, "error", path);
      assert.ok(diagnostic.cause.length > 0 && diagnostic.fix.length > 0, path);
      assert.ok(
        diagnostic.span.start >= 0 &&
          diagnostic.span.end >= diagnostic.span.start &&
          diagnostic.span.end <= source.length,
        `${path}: the diagnostic span lies inside the source`,
      );
    }
    if (lexed.diagnostics.length === 0 && parsed.diagnostics.length === 0) {
      accepted += 1;
      assert.deepEqual(
        lowered.diagnostics.map((d) => d.code),
        [],
        `${path}: a file the parser accepted lowers with no diagnostic`,
      );
    }
  }
  assert.ok(accepted >= 60, `most of the corpus parses clean (found ${accepted})`);
});
