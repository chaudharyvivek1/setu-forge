import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CstBuilder, CstBuilderError, cstBuilder } from "../../src/frontend/cst-builder.js";
import {
  cstLeaves,
  cstText,
  isCstNode,
  type CstLeaf,
  type CstNode,
  type CstNodeKind,
} from "../../src/frontend/cst.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "cst");

/** Every node kind `cst.ts` declares, sorted. A new kind must come with a fixture. */
const ALL_KINDS: readonly CstNodeKind[] = [
  "agentDecl",
  "agentItem",
  "arg",
  "assign",
  "atPat",
  "binary",
  "block",
  "blockValue",
  "breakStmt",
  "call",
  "catchClause",
  "constDecl",
  "continueStmt",
  "deferStmt",
  "effects",
  "elseClause",
  "enumDecl",
  "enumPat",
  "error",
  "exprStmt",
  "fieldDecl",
  "fnDecl",
  "fnSig",
  "fnType",
  "forStmt",
  "generic",
  "genericParam",
  "group",
  "guardPat",
  "guardStmt",
  "ident",
  "identPat",
  "ifExpr",
  "ifLetExpr",
  "ifStmt",
  "implDecl",
  "importDecl",
  "index",
  "lambda",
  "letStmt",
  "listLiteral",
  "listPat",
  "literal",
  "literalPat",
  "macroDecl",
  "matchArm",
  "matchExpr",
  "member",
  "moduleDecl",
  "orPat",
  "param",
  "patField",
  "pipe",
  "recordLiteral",
  "returnStmt",
  "sourceFile",
  "structDecl",
  "structPat",
  "taskDecl",
  "throwStmt",
  "traitDecl",
  "tryExpr",
  "tryStmt",
  "tuplePat",
  "typeAlias",
  "typeOptional",
  "typeRef",
  "typeUnion",
  "unary",
  "variantDecl",
  "whileStmt",
  "wildcardPat",
];

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Every node of the tree, depth first, the root included. */
function collectNodes(node: CstNode): CstNode[] {
  const out: CstNode[] = [node];
  for (const child of node.children) {
    if (isCstNode(child)) out.push(...collectNodes(child));
  }
  return out;
}

/** Every node kind that occurs in the tree. */
function collectKinds(node: CstNode, into: Set<CstNodeKind>): void {
  for (const n of collectNodes(node)) into.add(n.kind);
}

/** The leaves of the tree must cover the source exactly: trivia and token of each leaf sit
 *  end-to-end on the byte offsets, starting at byte 0 and stopping at the last byte. */
function assertLeavesCoverSource(file: string, source: string, leaves: readonly CstLeaf[]): void {
  const bytes = Buffer.from(source, "utf8");
  let cursor = 0;
  for (const leaf of leaves) {
    for (const piece of leaf.token.trivia) {
      assert.equal(
        piece.span.start,
        cursor,
        `${file}: trivia ${piece.kind} does not continue where the previous piece ended`,
      );
      assert.equal(
        bytes.subarray(piece.span.start, piece.span.end).toString("utf8"),
        piece.text,
        `${file}: trivia ${piece.kind} does not match the source bytes at its span`,
      );
      cursor = piece.span.end;
    }
    assert.equal(leaf.span.start, cursor, `${file}: token ${JSON.stringify(leaf.token.text)} leaves a gap`);
    assert.equal(
      leaf.span.end,
      cursor + Buffer.byteLength(leaf.token.text, "utf8"),
      `${file}: token ${JSON.stringify(leaf.token.text)} has a span that is not its text`,
    );
    assert.equal(
      bytes.subarray(leaf.span.start, leaf.span.end).toString("utf8"),
      leaf.token.text,
      `${file}: token text does not match the source bytes at its span`,
    );
    cursor = leaf.span.end;
  }
  assert.equal(cursor, bytes.length, `${file}: the leaves stop before the end of the source`);
}

/** Every node spans a contiguous range of its children: the children sit in source order, never
 *  overlap, stay inside their parent, and the parent's span is its first child's start to its
 *  last child's end. An empty node is zero-width. */
function assertNodeSpans(file: string, node: CstNode): void {
  const { children, span } = node;
  assert.ok(
    Number.isInteger(span.start) && Number.isInteger(span.end) && span.end >= span.start,
    `${file}: ${node.kind} has an invalid span ${JSON.stringify(span)}`,
  );
  if (children.length === 0) {
    assert.equal(span.start, span.end, `${file}: empty ${node.kind} is not zero-width`);
    return;
  }
  const first = children[0];
  const last = children[children.length - 1];
  assert.ok(first !== undefined && last !== undefined, `${file}: ${node.kind} lost its children`);
  assert.equal(span.start, first.span.start, `${file}: ${node.kind} does not start at its first child`);
  assert.equal(span.end, last.span.end, `${file}: ${node.kind} does not end at its last child`);

  let previousEnd = -1;
  for (const child of children) {
    assert.ok(
      child.span.end >= child.span.start,
      `${file}: child of ${node.kind} has a reversed span`,
    );
    assert.ok(
      child.span.start >= previousEnd,
      `${file}: children of ${node.kind} are out of order or overlap at byte ${child.span.start}`,
    );
    assert.ok(
      child.span.start >= span.start && child.span.end <= span.end,
      `${file}: child ${child.kind} of ${node.kind} spills outside its parent`,
    );
    previousEnd = child.span.end;
  }
  for (const child of children) {
    if (isCstNode(child)) assertNodeSpans(file, child);
  }
}

/** Lex and parse one source text, insisting the lexer had nothing to say about it. */
function parseSource(source: string): { tree: CstNode; codes: string[] } {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((d) => d.code),
    [],
    "the fixture must be lexically valid",
  );
  const { tree, diagnostics } = parse(lexed.tokens);
  return { tree, codes: diagnostics.map((d) => d.code) };
}

test("cst: losslessness (T-006)", () => {
  const files = readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".setu"))
    .sort();
  assert.ok(files.length >= 13, `expected the cst corpus, found ${files.length} fixtures`);

  const kinds = new Set<CstNodeKind>();

  for (const file of files) {
    const source = readFixture(file);
    const lexed = lex(source);
    assert.deepEqual(
      lexed.diagnostics.map((d) => d.code),
      [],
      `${file}: the fixture must be lexically valid`,
    );

    const { tree, diagnostics } = parse(lexed.tokens);
    assert.equal(tree.kind, "sourceFile", `${file}: the root is not a sourceFile`);
    for (const d of diagnostics) {
      assert.equal(d.severity, "error", `${file}: unexpected severity ${d.severity}`);
    }

    // --- 1. concatenating the CST leaves the source bytes unchanged -------------------------
    const text = cstText(tree);
    assert.equal(text, source, `${file}: cstText(tree) is not the source text`);
    assert.ok(
      Buffer.from(text, "utf8").equals(Buffer.from(source, "utf8")),
      `${file}: cstText(tree) is not the source bytes`,
    );

    // --- 2. the leaf list is the token list, in source order, once each ---------------------
    const leaves = cstLeaves(tree);
    assert.equal(leaves.length, lexed.tokens.length, `${file}: the CST dropped or duplicated a token`);
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];
      assert.ok(leaf !== undefined, `${file}: leaf ${i} is missing`);
      assert.equal(leaf.kind, "token", `${file}: leaf ${i} is not a token leaf`);
      assert.equal(leaf.token, lexed.tokens[i], `${file}: leaf ${i} is not token ${i} of the stream`);
    }

    // --- 3. the leaves cover the whole source, trivia included ------------------------------
    assertLeavesCoverSource(file, source, leaves);

    // --- 4. every node spans a contiguous range of its children ----------------------------
    assertNodeSpans(file, tree);

    collectKinds(tree, kinds);
  }

  // --- 5. the corpus reaches every node kind the CST declares -------------------------------
  // No gap left: the lexer emits '@', so `atPat` (ident '@' pat) comes out of
  // 24-pattern-at.setu like every other kind. A new kind still fails this until a fixture
  // spells it.
  assert.deepEqual(
    [...kinds].sort(),
    [...ALL_KINDS].sort(),
    "the cst corpus must build every CstNodeKind at least once",
  );
});

test("cst: the binding pattern ident '@' pat is reachable from source", () => {
  // GRAM-006: `ident '@' pat`. The lexer emits '@', the parser matches it, and the CST keeps
  // the name, the '@' leaf and the inner pattern in source order.
  const source = readFixture("24-pattern-at.setu");
  const { tree, codes } = parseSource(source);
  assert.deepEqual(codes, [], "the binding pattern parses with no diagnostic");

  const atPats = collectNodes(tree).filter((n) => n.kind === "atPat");
  assert.equal(atPats.length, 1, "the fixture's one arm is an atPat");
  const atPat = atPats[0];
  assert.ok(atPat !== undefined);
  assert.deepEqual(
    atPat.children.map((c) => (isCstNode(c) ? c.kind : c.token.text)),
    ["n", "@", "literalPat"],
    "ident '@' pat keeps the name (a leaf), the '@' and the inner pattern",
  );
  assert.equal(cstText(tree), source, "the '@' leaf round-trips into the source text");
  const atLeaf = cstLeaves(atPat).find((leaf) => leaf.token.kind === "@");
  assert.ok(atLeaf !== undefined, "the '@' is a leaf of the atPat");
  assert.equal(atLeaf.token.text, "@");
});

test("cst: the corpus is lossless under CRLF and with non-ASCII text", () => {
  // Line endings are kept as the lexer saw them: the CRLF fixture holds CRLF, and cstText gives
  // those bytes back rather than normalising them.
  const crlf = readFixture("04-crlf.setu");
  assert.ok(crlf.includes("\r\n"), "04-crlf.setu must contain CRLF line endings");
  assert.equal(crlf.replaceAll("\r\n", "").includes("\r"), false, "no lone CR in the CRLF fixture");
  const crlfTree = parseSource(crlf).tree;
  assert.equal(cstText(crlfTree), crlf);
  assert.ok(cstText(crlfTree).includes("\r\n"));

  // A fixture of the same program with LF endings keeps LF: the tree never rewrites newlines.
  const lf = crlf.replaceAll("\r\n", "\n");
  assert.notEqual(lf, crlf);
  assert.equal(cstText(parseSource(lf).tree), lf);

  // UTF-8 byte offsets: a multi-byte character in a string or a comment does not shift the spans.
  const unicode = readFixture("05-unicode.setu");
  assert.ok(Buffer.byteLength(unicode, "utf8") > unicode.length, "05-unicode.setu must be non-ASCII");
  const unicodeTree = parseSource(unicode).tree;
  assert.equal(cstText(unicodeTree), unicode);
  assertLeavesCoverSource("05-unicode.setu", unicode, cstLeaves(unicodeTree));
  assertNodeSpans("05-unicode.setu", unicodeTree);
});

test("cst: recovery keeps the offending tokens, so a broken file is lossless too", () => {
  // file, the diagnostics it raises, and how many `error` nodes the recovery keeps its tokens in.
  // An unclosed delimiter (E2003/E2004) is reported without an error node: nothing was misplaced,
  // the closing token is simply absent.
  const expectations: ReadonlyArray<readonly [string, readonly string[], number]> = [
    ["06-recovery-e2001.setu", ["E2001", "E2001"], 2],
    ["07-recovery-e2002.setu", ["E2002"], 1],
    ["08-recovery-e2003.setu", ["E2003"], 0],
    ["09-recovery-e2004.setu", ["E2004"], 0],
    ["13-recovery-match-arm.setu", ["E2002"], 1],
  ];
  for (const [file, codes, errorNodes] of expectations) {
    const source = readFixture(file);
    const { tree, codes: got } = parseSource(source);
    assert.deepEqual(got, codes, `${file}: unexpected diagnostics`);
    assert.equal(cstText(tree), source, `${file}: recovery lost source text`);
    assert.equal(
      collectNodes(tree).filter((n) => n.kind === "error").length,
      errorNodes,
      `${file}: unexpected number of error nodes`,
    );
  }
});

test("cst: the builder wraps tokens into a lossless tree", () => {
  const source = "1 + 2 // the sum\n";
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, []);

  const b = cstBuilder(lexed.tokens);
  b.startNode("sourceFile");
  b.startNode("exprStmt");
  b.child(
    b.wrap("binary", (x) => {
      x.child(x.wrap("literal", (y) => void y.token()));
      x.token(); // '+'
      x.child(x.wrap("literal", (y) => void y.token()));
    }),
  );
  b.token(); // the newline that ends the statement
  b.child(b.finishNode()); // the exprStmt, now a child of sourceFile
  const tree = b.end();

  assert.equal(tree.kind, "sourceFile");
  assert.equal(b.depth, 0, "end() closes the last open node");
  assert.equal(b.consumed, lexed.tokens.length);
  assert.deepEqual(b.unconsumed(), []);
  assert.equal(cstText(tree), source, "a tree built through the builder is lossless");
  assert.equal(cstLeaves(tree).length, lexed.tokens.length);
  assertLeavesCoverSource("builder", source, cstLeaves(tree));
  assertNodeSpans("builder", tree);

  // The shape is what the calls asked for: sourceFile > exprStmt > binary > (literal, '+', literal)
  const stmt = tree.children[0];
  assert.ok(stmt !== undefined && isCstNode(stmt) && stmt.kind === "exprStmt");
  const binary = stmt.children[0];
  assert.ok(binary !== undefined && isCstNode(binary) && binary.kind === "binary");
  assert.deepEqual(
    binary.children.map((c) => (isCstNode(c) ? c.kind : c.token.text)),
    ["literal", "+", "literal"],
  );
  assert.equal(binary.span.start, 0);
  assert.equal(binary.span.end, 5, "the binary expression spans '1 + 2'");
});

test("cst: the builder refuses to drop, invent or reorder a token", () => {
  const source = "let x = 1\n";
  const tokens = lex(source).tokens;

  // a dropped token: the tree stops before the end of the stream
  const dropped = cstBuilder(tokens);
  dropped.startNode("sourceFile");
  dropped.token();
  assert.throws(
    () => dropped.end(),
    (error: unknown) =>
      error instanceof CstBuilderError &&
      /left 4 token\(s\) out of the tree/.test(error.message) &&
      /ident "x"/.test(error.message),
    "end() must name the tokens it was asked to drop",
  );
  // ... unless the caller says the parse is deliberately partial
  const partial = dropped.end({ requireAllTokens: false });
  assert.equal(partial.kind, "sourceFile");
  assert.equal(cstText(partial), "let");

  // an invented token: the stream is exhausted, so there is nothing to consume
  const past = cstBuilder(tokens);
  past.startNode("sourceFile");
  for (const _ of tokens) past.token();
  assert.equal(past.atEnd(), true);
  assert.equal(past.peek(), undefined);
  assert.throws(() => past.token(), CstBuilderError);
  assert.equal(cstText(past.end()), source, "every token consumed exactly once is lossless");

  // a child with no open node has nowhere to go
  assert.throws(() => cstBuilder(tokens).token(), CstBuilderError);
  assert.throws(() => cstBuilder(tokens).child(cstBuilder().startNode("ident").end()), CstBuilderError);
  assert.throws(() => cstBuilder(tokens).finishNode(), CstBuilderError);
  assert.throws(() => cstBuilder(tokens).end(), CstBuilderError);

  // end() with an unclosed inner node
  const unclosed = cstBuilder(tokens);
  unclosed.startNode("sourceFile");
  unclosed.startNode("exprStmt");
  assert.throws(
    () => unclosed.end(),
    (error: unknown) => error instanceof CstBuilderError && /exactly one open node/.test(error.message),
  );

  // reordering: tokens can only enter the tree at the cursor, so they come out in source order
  const ordered = cstBuilder(tokens);
  ordered.startNode("sourceFile");
  const seen: string[] = [];
  while (!ordered.atEnd()) seen.push(ordered.token().text);
  assert.deepEqual(seen, tokens.map((t) => t.text));
  assert.equal(cstText(ordered.end()), source);
});

test("cst: the builder gives an empty node a zero-width span at emptyAt", () => {
  const empty = cstBuilder().startNode("sourceFile").end();
  assert.deepEqual(empty.children, []);
  assert.deepEqual(empty.span, { start: 0, end: 0 });
  assert.equal(cstText(empty), "");

  const at = cstBuilder([], 7).startNode("error").end();
  assert.deepEqual(at.span, { start: 7, end: 7 });

  // the same, through finishNode's own emptyAt, and through the CstBuilder constructor
  const built = new CstBuilder([]);
  built.startNode("sourceFile");
  built.child(built.wrap("blockValue", () => undefined, 3));
  const tree = built.end({ emptyAt: 0 });
  assert.deepEqual(tree.children.map((c) => c.span), [{ start: 3, end: 3 }]);
  assert.deepEqual(tree.span, { start: 3, end: 3 });
});

test("cst: the builder is pure — the same tokens and calls give the same tree", () => {
  const source = readFixture("01-exprs.setu");
  const tokens = lex(source).tokens;

  const build = (): CstNode => {
    const b = cstBuilder(tokens);
    b.startNode("sourceFile");
    while (!b.atEnd()) {
      const leaf = b.token();
      if (leaf.kind !== "newline") b.child(b.wrap("exprStmt", () => undefined, leaf.span.start));
    }
    return b.end();
  };

  const first = build();
  const second = build();
  assert.deepEqual(first, second, "same tokens in, same tree out");
  assert.notEqual(first, second, "each call builds a fresh tree");
  assert.equal(cstText(first), source, "the flat tree is still lossless");
  assert.ok(
    collectNodes(first).every((n) => n.kind === "sourceFile" || n.kind === "exprStmt"),
    "only the kinds the caller asked for appear",
  );
});

test("cst: known lexer gap — trailing trivia at EOF never reaches the CST", () => {
  // WP-002's lexer drops trivia that no token follows, and a leading BOM, so `cstText` cannot give
  // those bytes back (cst.ts documents the caveat). WP-005 owns neither file: this records the
  // gap so the losslessness property is honest about it. When the lexer keeps EOF trivia, these
  // assertions become `cstText(tree) === source` and the fixtures may end with a comment.
  // what the trivia is, the source, and what the tree gives back: everything up to the last token.
  const trailing: ReadonlyArray<readonly [string, string, string]> = [
    ["spaces", "let x = 1  ", "let x = 1"],
    ["a line comment", "let x = 1 // tail", "let x = 1"],
    ["a block comment", "let x = 1 /* tail */", "let x = 1"],
  ];
  for (const [what, source, kept] of trailing) {
    const { tree } = parseSource(source);
    assert.equal(cstText(tree), kept, `${what}: everything up to the last token is kept`);
    assert.notEqual(
      cstText(tree),
      source,
      `${what}: the lexer dropped the trailing trivia (known gap, WP-002)`,
    );
  }

  const bom = "\uFEFFlet x = 1\n";
  assert.equal(
    cstText(parseSource(bom).tree),
    "let x = 1\n",
    "a leading BOM is dropped by the lexer (known gap, WP-002)",
  );

  const badChar = "let x = ~\n";
  assert.equal(
    cstText(parse(lex(badChar).tokens).tree),
    "let x =\n",
    "a character the lexer cannot read produces no token, so it cannot be a leaf",
  );
});
