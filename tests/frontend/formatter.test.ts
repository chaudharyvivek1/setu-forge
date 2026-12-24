import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isCstNode, type CstLeaf, type CstNode } from "../../src/frontend/cst.js";
import {
  concat,
  group,
  hardline,
  line,
  nest,
  render,
  softline,
  text,
} from "../../src/frontend/doc.js";
import {
  DEFAULT_INDENT,
  DEFAULT_WIDTH,
  format,
  formatTokens,
  formatTree,
} from "../../src/frontend/formatter.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "formatter");

/** The formatter fixtures: every `.setu` file, sorted, so the corpus is deterministic. */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
}

/** A tree with its layout taken out: node kinds and their children, and token leaves as their
 *  kind and spelling. Spans and trivia are not part of it, and neither are newline tokens —
 *  they are the layout the formatter recomputes from the tree (a block's items are separated by
 *  a break the formatter places itself), so comparing them would compare the input's line
 *  breaks, which are exactly what formatting is allowed to change. */
function shape(node: CstNode | CstLeaf): unknown {
  if (node.kind === "token") return { token: node.token.kind, text: node.token.text };
  return {
    node: node.kind,
    children: node.children
      .filter((child) => isCstNode(child) || child.token.kind !== "newline")
      .map(shape),
  };
}

/** Every non-newline token of a source, as `kind:spelling`, in order. */
function tokensOf(source: string): string[] {
  return lex(source)
    .tokens.filter((token) => token.kind !== "newline")
    .map((token) => `${token.kind}:${token.text}`);
}

/** Every comment of a source, in order. */
function commentsOf(source: string): string[] {
  return lex(source)
    .tokens.flatMap((token) =>
      token.trivia
        .filter((piece) => piece.kind !== "whitespace" && piece.kind !== "newline")
        .map((piece) => piece.text),
    );
}

/** Parse a source the way the frontend composes: lex, then parse. */
function parseSource(source: string): ReturnType<typeof parse> {
  return parse(lex(source).tokens);
}

test("formatter: round-trip (T-007)", () => {
  const files = fixtureFiles();
  assert.ok(files.length >= 8, `the formatter corpus is not empty (found ${files.length} files)`);

  for (const file of files) {
    const source = readFileSync(join(FIXTURES, file), "utf8");

    // The fixture is a valid Setu file, so the property is stated over a clean tree.
    const input = parseSource(source);
    assert.deepEqual(input.diagnostics, [], `${file}: the fixture parses with zero diagnostics`);

    // format(parse(x)) parses to the same tree.
    const formatted = format(source);
    const output = parseSource(formatted);
    assert.deepEqual(
      output.diagnostics,
      [],
      `${file}: the formatted output parses with zero diagnostics`,
    );
    assert.deepEqual(
      shape(output.tree),
      shape(input.tree),
      `${file}: parse(format(x)) is the same tree as parse(x)`,
    );

    // format(format(x)) === format(x).
    assert.equal(format(formatted), formatted, `${file}: formatting is idempotent`);

    // The tree comparison drops newline tokens; the tokens themselves must all survive.
    assert.deepEqual(
      tokensOf(formatted),
      tokensOf(source),
      `${file}: formatting keeps every token, in order, with the same spelling`,
    );
    assert.deepEqual(
      commentsOf(formatted),
      commentsOf(source),
      `${file}: formatting keeps every comment`,
    );

    // The canonical layout is pinned: the fixture's `.expected` file is what the formatter gives.
    const expected = readFileSync(join(FIXTURES, file.replace(/\.setu$/, ".expected")), "utf8");
    assert.equal(formatted, expected, `${file}: the canonical layout`);
    assert.ok(formatted.endsWith("\n"), `${file}: a formatted file ends with a newline`);
  }
});

test("formatter: the document algebra fits a group by width", () => {
  // f(alpha, beta) as a group: one line when it fits, one item per line when it does not.
  const call = group(
    concat(
      text("f("),
      nest(2, concat(softline, text("alpha,"), line, text("beta"))),
      softline,
      text(")"),
    ),
  );
  assert.equal(render(call, 80), "f(alpha, beta)", "it fits, so the breaks are a space");
  assert.equal(
    render(call, 8),
    "f(\n  alpha,\n  beta\n)",
    "it does not fit, so every break in the group breaks, nested by 2",
  );

  // A hard break inside a group can never flatten, so the group breaks whatever the width.
  const forced = group(concat(text("["), text("a"), hardline, text("b"), text("]")));
  assert.equal(render(forced, 80), "[a\nb]");

  // nest indents the breaks inside it and nothing else.
  assert.equal(render(nest(2, concat(hardline, text("x"))), 80), "\n  x");
  assert.equal(render(concat(text("a"), hardline, text("b")), 80), "a\nb");
});

test("formatter: one item per line in a block, one group per call", () => {
  const source = "fn f(a: int, b: int) -> int { let x = a + b\nreturn x }\n";
  const formatted = format(source);
  assert.equal(
    formatted,
    ["fn f(a: int, b: int) -> int {", "  let x = a + b", "  return x", "}", ""].join("\n"),
    "the block is one item per line, indented by DEFAULT_INDENT, and the file ends with a newline",
  );
  assert.equal(DEFAULT_INDENT, 2);
  assert.equal(DEFAULT_WIDTH, 80);

  // A long argument list breaks; a short one stays on its line.
  const long = format(`let r = compute(${Array.from({ length: 20 }, (_, i) => `arg${i}`).join(", ")})\n`);
  assert.ok(long.includes("compute(\n  arg0,\n  arg1,"), "the call breaks one argument per line");
  assert.ok(long.includes("\n  arg19\n)"), "the closing paren is on its own line");
  assert.equal(format("let s = short(1, 2)\n"), "let s = short(1, 2)\n");

  // The width option decides where a group breaks.
  assert.equal(
    format("let s = short(1, 2)\n", { width: 10 }),
    "let s = short(\n  1,\n  2\n)\n",
    "a narrow width breaks the call",
  );
});

test("formatter: comments are kept, blank lines are not", () => {
  const source = [
    "//! header",
    "/// doc for total",
    "let total = 1 + 2 // trailing",
    "",
    "",
    "/* own line */",
    "let name = \"Setu\" /* inline */",
    "",
    "fn f() -> int {",
    "  // inside",
    "  1 // value",
    "}",
    "",
  ].join("\n");
  const formatted = format(source);
  assert.equal(
    formatted,
    [
      "//! header",
      "/// doc for total",
      "let total = 1 + 2 // trailing",
      "/* own line */",
      'let name = "Setu" /* inline */',
      "fn f() -> int {",
      "  // inside",
      "  1 // value",
      "}",
      "",
    ].join("\n"),
    "a trailing comment stays on its line, a comment on its own line gets one, blank lines go",
  );
  assert.equal(format(formatted), formatted, "idempotent with comments in it");
  assert.deepEqual(commentsOf(formatted), commentsOf(source), "no comment is lost or reordered");
});

test("formatter: format, formatTokens and formatTree agree, and formatting is pure", () => {
  const source = "fn f(x: int) -> int {\n  let y = x + 1\n  y\n}\n";
  const tokens = lex(source).tokens;
  const tree = parse(tokens).tree;
  assert.equal(formatTree(tree), format(source), "formatTree and format give the same text");
  assert.equal(formatTokens(tokens), format(source), "formatTokens and format give the same text");
  assert.equal(format(source), format(source), "the same source always gives the same text");
  assert.equal(formatTree(tree), formatTree(tree), "the same tree always gives the same text");
});

test("formatter: a broken file is still formatted, and still idempotent", () => {
  // The parser recovers with E2001–E2004; the formatter must not throw on the recovery tree,
  // and its output must be a fixed point. This is what the `error` node kind is for.
  const broken: ReadonlyArray<readonly [string, string]> = [
    ["an unexpected token", "let x = @\n"],
    ["a missing closing brace", "fn f() -> int {\n  1\n"],
    ["an unclosed delimiter", "let x = f(1, 2\n"],
    ["a missing arrow in a match arm", "let m = match n {\n  1 \"one\"\n  _ => \"other\"\n}\n"],
    ["nothing but whitespace", "   \n\n  "],
    ["nothing at all", ""],
  ];
  for (const [what, source] of broken) {
    const formatted = format(source);
    assert.equal(format(formatted), formatted, `${what}: formatting is idempotent`);
    assert.deepEqual(
      tokensOf(formatted),
      tokensOf(source),
      `${what}: the recovery tokens survive, in order`,
    );
  }
  assert.equal(format("   \n\n  "), "", "a file with no tokens formats to nothing");
});

test("formatter: known lexer gap — trivia with no token after it never reaches the formatter", () => {
  // WP-002's lexer drops the trivia that no token follows (see tests/frontend/cst.test.ts,
  // "known lexer gap"), so a comment or blank space at the very end of a file is not in the tree
  // and the formatter cannot keep it. The formatter owns neither the lexer nor the CST: this
  // records the gap. When the lexer keeps EOF trivia, these become `format(x) === x`.
  const trailing: ReadonlyArray<readonly [string, string, string]> = [
    ["a trailing line comment", "let x = 1 // tail", "let x = 1\n"],
    ["trailing spaces", "let x = 1  ", "let x = 1\n"],
    ["a trailing block comment", "let x = 1 /* tail */", "let x = 1\n"],
    ["a comment with no newline after it", "// only a comment", ""],
  ];
  for (const [what, source, formatted] of trailing) {
    assert.equal(format(source), formatted, `${what}: the trivia never reached the tree`);
  }
  // A comment that does precede a token is kept, with or without a newline after it.
  assert.equal(format("// only a comment\n"), "// only a comment\n");
  assert.equal(format("\uFEFFlet x = 1\n"), "let x = 1\n", "a leading BOM is dropped by the lexer");
});
