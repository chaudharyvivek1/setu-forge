import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DIAGNOSTIC_RECORDS, KEYWORDS, lex } from "../../src/frontend/lexer.js";
import type { Token } from "../../src/frontend/token.js";

/** A snippet with a multi-byte character (é), an escape (\n) and a comment. */
const SOURCE = 'let s = "héllo\\n" // note\nlet n = 1 + 2\n';

/** The 30 lexical diagnostic codes this work package ships, E1001 through E1030. */
const CODES: readonly string[] = Array.from(
  { length: 30 },
  (_unused, k) => `E${1001 + k}`,
);

const fixture = (code: string): string =>
  readFileSync(`tests/fixtures/lexer/${code}.setu`, "utf8");

const tokenAt = (tokens: readonly Token[], index: number): Token => {
  const token = tokens[index];
  assert.ok(token !== undefined, `expected a token at index ${index}`);
  return token;
};

test("lexer: tokens, spans and trivia", async (t) => {
  await t.test("a snippet lexes to the expected token kinds with byte spans", () => {
    const { tokens, diagnostics } = lex(SOURCE);

    assert.deepEqual(diagnostics, []);

    assert.deepEqual(
      tokens.map((token) => token.kind),
      [
        "keyword",
        "ident",
        "=",
        "string",
        "newline",
        "keyword",
        "ident",
        "=",
        "int",
        "+",
        "int",
        "newline",
      ],
    );

    assert.deepEqual(
      tokens.map((token) => token.text),
      [
        "let",
        "s",
        "=",
        '"héllo\\n"',
        "\n",
        "let",
        "n",
        "=",
        "1",
        "+",
        "2",
        "\n",
      ],
    );

    // Spans are UTF-8 byte offsets, half-open [start, end). The é inside the
    // string is two bytes, so every span after it is one byte past its char index.
    assert.deepEqual(
      tokens.map((token) => token.span),
      [
        { start: 0, end: 3 },
        { start: 4, end: 5 },
        { start: 6, end: 7 },
        { start: 8, end: 18 },
        { start: 26, end: 27 },
        { start: 27, end: 30 },
        { start: 31, end: 32 },
        { start: 33, end: 34 },
        { start: 35, end: 36 },
        { start: 37, end: 38 },
        { start: 39, end: 40 },
        { start: 40, end: 41 },
      ],
    );

    // The source is 40 UTF-16 code units but 41 UTF-8 bytes; the string token is
    // 9 characters but 10 bytes, so its span is a byte range, not a char range.
    assert.equal(SOURCE.length, 40);
    assert.equal(Buffer.byteLength(SOURCE), 41);
    const stringToken = tokenAt(tokens, 3);
    assert.equal(stringToken.text.length, 9);
    assert.equal(stringToken.span.end - stringToken.span.start, 10);
    assert.equal(
      stringToken.span.start,
      Buffer.byteLength(SOURCE.slice(0, SOURCE.indexOf('"'))),
    );
    assert.equal(
      stringToken.span.end,
      Buffer.byteLength(SOURCE.slice(0, SOURCE.indexOf('"') + 9)),
    );

    // Words are keywords or identifiers.
    assert.equal(tokenAt(tokens, 0).kind, "keyword");
    assert.ok(KEYWORDS.has("let"));
    assert.ok(!KEYWORDS.has("s"));
    assert.equal(tokenAt(tokens, 1).kind, "ident");
    assert.equal(tokenAt(tokens, 5).kind, "keyword");
    assert.equal(tokenAt(tokens, 6).kind, "ident");

    // Numeric literals keep their own kind.
    assert.equal(tokenAt(tokens, 8).kind, "int");
    assert.equal(tokenAt(tokens, 10).kind, "int");
  });

  await t.test("leading trivia is attached to the token that follows it", () => {
    const { tokens } = lex(SOURCE);

    // Nothing precedes the first token.
    assert.deepEqual(tokenAt(tokens, 0).trivia, []);

    // The space before `s` is leading trivia on `s`.
    assert.deepEqual(tokenAt(tokens, 1).trivia, [
      { kind: "whitespace", text: " ", span: { start: 3, end: 4 } },
    ]);

    // The space before the string literal.
    assert.deepEqual(tokenAt(tokens, 3).trivia, [
      { kind: "whitespace", text: " ", span: { start: 7, end: 8 } },
    ]);

    // The newline token carries the trailing space and the line comment.
    assert.deepEqual(tokenAt(tokens, 4).trivia, [
      { kind: "whitespace", text: " ", span: { start: 18, end: 19 } },
      { kind: "lineComment", text: "// note", span: { start: 19, end: 26 } },
    ]);

    // Trivia spans are byte offsets too and line up with the token that follows.
    const newlineToken = tokenAt(tokens, 4);
    for (const piece of newlineToken.trivia) {
      assert.ok(piece.span.end <= newlineToken.span.start);
    }
    assert.equal(tokenAt(tokens, 5).trivia.length, 0);
  });

  await t.test("every E10xx fixture lexes to exactly its own diagnostic", () => {
    for (const code of CODES) {
      const record = DIAGNOSTIC_RECORDS[code];
      assert.ok(record !== undefined, `missing DIAGNOSTIC_RECORDS entry for ${code}`);

      const { diagnostics } = lex(fixture(code));

      // One code per fixture, no cascades.
      assert.deepEqual(
        diagnostics.map((diagnostic) => diagnostic.code),
        [code],
        `${code} fixture should emit exactly ${code}`,
      );

      const diagnostic = diagnostics[0];
      assert.ok(diagnostic !== undefined);
      assert.equal(diagnostic.code, record.code);
      assert.equal(diagnostic.severity, record.severity);
      assert.equal(diagnostic.severity, "error");
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause, `${code} cause`);
      assert.equal(diagnostic.fix, record.fix);
      assert.ok(diagnostic.span.start <= diagnostic.span.end);
    }
  });

  await t.test("'@' is a token: the binding pattern ident '@' pat needs it (GRAM-006)", () => {
    // GRAM-006 spells the binding pattern `ident '@' pat` and grammar/setu.ebnf lists '@' as
    // punctuation, so '@' must reach the parser as a token instead of failing as E1014.
    const { tokens, diagnostics } = lex("n @ 1");

    assert.deepEqual(diagnostics, [], "'@' is a valid token, so nothing is reported");
    assert.deepEqual(
      tokens.map((token) => token.kind),
      ["ident", "@", "int"],
      "'@' is a token of its own kind, spelled as its own source text",
    );
    assert.deepEqual(tokens.map((token) => token.text), ["n", "@", "1"]);
    assert.deepEqual(tokenAt(tokens, 1).span, { start: 2, end: 3 }, "'@' is one byte wide");

    // It is a single-character punctuation token, like ':' and ';', not a two-character operator.
    const inSource = lex("match x { n @ 1 => n }");
    assert.deepEqual(inSource.diagnostics, []);
    assert.equal(inSource.tokens.filter((token) => token.kind === "@").length, 1);

    // '@' alone is no longer an unexpected character; a character that cannot start a token is.
    assert.deepEqual(
      lex("let x = @").diagnostics,
      [],
      "'@' no longer falls through to E1014",
    );
    assert.deepEqual(
      lex("let x = ~").diagnostics.map((diagnostic) => diagnostic.code),
      ["E1014"],
      "a tilde still cannot start any token",
    );
  });

  await t.test("lexing the same input twice gives deeply equal output", () => {
    const first = lex(SOURCE);
    const second = lex(SOURCE);
    assert.deepEqual(first, second);
    assert.notEqual(first, second);
    assert.notEqual(first.tokens, second.tokens);
    assert.notEqual(first.diagnostics, second.diagnostics);

    for (const code of CODES) {
      const text = fixture(code);
      assert.deepEqual(lex(text), lex(text), `${code} is not deterministic`);
    }
  });
});
