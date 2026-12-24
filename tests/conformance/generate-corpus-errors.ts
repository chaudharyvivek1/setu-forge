/** WP-032 — the generator of the type-and-effect error corpus.
 *
 * The corpus lives in `tests/fixtures/corpus/errors/` in the WP-030 format: one `<id>.setu`
 * and one `<id>.expected.json` per case, every case `kind: "reject"`. This file is the source
 * of truth for those files: `ERROR_CASES` is the table, and running this module writes them.
 * The generated files are the deliverable; this script is how they were produced and how they
 * are regenerated after a diagnostic changes.
 *
 *     node dist/tests/conformance/generate-corpus-errors.js            # write the corpus
 *     node dist/tests/conformance/generate-corpus-errors.js --check    # verify, write nothing
 *
 * ## What a case pins
 *
 * A `reject` case passes when the compile fails, every code in `expectDiagnostics` is reported
 * and the first code reported is one of them (WP-030, `src/conformance/runner.ts`). Every case
 * here pins the primary code — the one the source is written to trigger — and nothing else,
 * except where the note says the cascade is pinned too: those cases list every code the compile
 * reports, in order, so a change in the cascade is caught rather than hidden. The convention is
 * the one the two WP-030 reject fixtures already use.
 *
 * ## What the compiler can report today
 *
 * The conformance pipeline is `lex -> parse -> lower to AST -> resolve names -> type check ->
 * lower to HIR -> emit JS` (`compileToJs`), so the corpus reaches six families: E10xx (lexer),
 * E20xx (parser), E29xx (CST->AST and AST->HIR lowering), E30xx (name resolution, and the
 * declaration checker's E3013/E3015/E3016), E40xx (the type checker) and E89xx (JavaScript
 * backend). The E30xx and E40xx cases are the ones at the end of the table: their lexer, parser
 * and lowering are clean, so the analysis pass's code is the primary diagnostic. Seven cases
 * written before those passes ran have an E30xx or E40xx code ahead of the code they used to
 * pin; their `expect` lists the new primary first and keeps the old code behind it. See
 * `summary.md` for the count and the gaps.
 *
 * Plan: WP-032, WP-030, PASS-042.
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compileToJs } from "../../src/conformance/runner.js";

/** One case of the corpus: the id, the codes it pins, the note and the Setu source. */
export interface ErrorCase {
  /** The case id: the file stem of both files. */
  readonly id: string;
  /** The diagnostic codes the case pins, primary first. */
  readonly expect: readonly string[];
  /** One sentence on what the source is written to trigger. */
  readonly note: string;
  /** The Setu source, without the header comment the generator adds. */
  readonly source: string;
  /** The line ending of the generated file. `"\n"` unless the case is about line endings. */
  readonly eol?: string;
}

/** The header comment of one case, the way the WP-030 fixtures are written. */
function header(entry: ErrorCase): string {
  const eol = entry.eol ?? "\n";
  const codes = entry.expect.join(", ");
  return [
    `// Conformance case ${entry.id}: ${entry.note}`,
    `// kind: reject - the compile reports ${codes} and no module is run.`,
  ].join(eol) + eol;
}

/** The text of `<id>.setu`: the header comment, then the source. */
export function sourceText(entry: ErrorCase): string {
  return header(entry) + entry.source;
}

/** The text of `<id>.expected.json`, formatted the way the WP-030 fixtures are. */
export function expectationText(entry: ErrorCase): string {
  const codes = entry.expect.map((code) => JSON.stringify(code)).join(", ");
  return (
    [
      "{",
      `  "id": ${JSON.stringify(entry.id)},`,
      `  "kind": "reject",`,
      `  "targets": ["js"],`,
      `  "expectDiagnostics": [${codes}]`,
      "}",
    ].join("\n") + "\n"
  );
}

/** The corpus directory, relative to the compiled test (dist/tests/conformance). */
export const CORPUS_DIRECTORY = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "tests",
  "fixtures",
  "corpus",
  "errors",
);

/** Every case of the corpus, grouped by the pass that reports it: lexer, parser, lowering,
 *  backend. Within a group the cases are in code order. */
export const ERROR_CASES: readonly ErrorCase[] = [
  // ---- E10xx: the lexer ----------------------------------------------------------------
  {
    id: "e1001-unterminated-string-in-let",
    expect: ["E1001"],
    note: "a string literal that reaches the end of the line before its closing quote",
    source: 'let s = "abc\nprint(1)\n',
  },
  {
    id: "e1001-unterminated-string-in-print",
    expect: ["E1001"],
    note: "an unterminated string as the argument of a call",
    source: 'print("hello\n',
  },
  {
    id: "e1001-unterminated-string-in-fn",
    expect: ["E1001"],
    note: "an unterminated string inside a function body",
    source: 'fn f() -> int {\n  let s = "x\n  return 1\n}\n',
  },
  {
    id: "e1001-unterminated-multiline-string",
    expect: ["E1001"],
    note: "a triple-quoted string that is never closed",
    source: 'let s = """abc\nprint(1)\n',
  },
  {
    id: "e1002-unterminated-block-comment-at-eof",
    expect: ["E1002"],
    note: "a block comment that is still open at the end of the file",
    source: "/* never closes\nprint(1)\n",
  },
  {
    id: "e1002-unterminated-block-comment-after-stmt",
    expect: ["E1002"],
    note: "a block comment opened after a statement and never closed",
    source: "let x = 1\n/* open\nprint(2)\n",
  },
  {
    id: "e1002-unterminated-block-comment-in-fn",
    expect: ["E1002"],
    note: "a block comment opened inside a function body and never closed",
    source: "fn f() -> int {\n  /* oops\n  return 1\n}\n",
  },
  {
    id: "e1002-unterminated-doc-block-comment",
    expect: ["E1002"],
    note: "a doc block comment with no closing delimiter",
    source: "/** doc\n\nlet x = 1\n",
  },
  {
    id: "e1003-invalid-escape-in-string",
    expect: ["E1003"],
    note: "an escape sequence that is not a defined escape",
    source: 'print("a\\qb")\n',
  },
  {
    id: "e1003-invalid-escape-in-let",
    expect: ["E1003"],
    note: "an invalid escape in a string bound by let",
    source: 'let s = "x\\z"\nprint(s)\n',
  },
  {
    id: "e1003-invalid-escape-in-char",
    expect: ["E1003"],
    note: "an invalid escape in a character literal",
    source: "let c = '\\q'\nprint(c)\n",
  },
  {
    id: "e1003-backslash-space",
    expect: ["E1003"],
    note: "a backslash followed by a space inside a string",
    source: 'let s = "a\\ b"\nprint(s)\n',
  },
  {
    id: "e1004-empty-hex-literal",
    expect: ["E1004"],
    note: "a 0x prefix with no digits after it",
    source: "let x = 0x\nprint(x)\n",
  },
  {
    id: "e1004-empty-binary-literal",
    expect: ["E1004"],
    note: "a 0b prefix with no digits after it",
    source: "let x = 0b\nprint(x)\n",
  },
  {
    id: "e1004-empty-octal-literal",
    expect: ["E1004"],
    note: "a 0o prefix with no digits after it",
    source: "let x = 0o\nprint(x)\n",
  },
  {
    id: "e1004-underscore-only-hex",
    expect: ["E1004"],
    note: "a 0x literal whose only digits are underscores",
    source: "let x = 0x_\nprint(x)\n",
  },
  {
    id: "e1005-integer-above-i64-max",
    expect: ["E1005"],
    note: "an integer literal one past the signed 64-bit maximum",
    source: "let x = 9223372036854775808\nprint(x)\n",
  },
  {
    id: "e1005-negated-integer-out-of-range",
    expect: ["E1005"],
    note: "a negated literal below the signed 64-bit minimum",
    source: "let x = -9223372036854775809\nprint(x)\n",
  },
  {
    id: "e1005-hex-out-of-range",
    expect: ["E1005"],
    note: "a hex literal wider than 64 bits",
    source: "let x = 0xFFFFFFFFFFFFFFFFF\nprint(x)\n",
  },
  {
    id: "e1005-long-decimal",
    expect: ["E1005"],
    note: "a decimal literal with far too many digits",
    source: "let x = 99999999999999999999999999\nprint(x)\n",
  },
  {
    id: "e1006-invalid-hex-digit",
    expect: ["E1006"],
    note: "a letter that is not a hex digit in a 0x literal",
    source: "let x = 0x1g\nprint(x)\n",
  },
  {
    id: "e1006-invalid-hex-digit-z",
    expect: ["E1006"],
    note: "a trailing z in a 0x literal",
    source: "let x = 0x12z\nprint(x)\n",
  },
  {
    id: "e1006-invalid-hex-digit-after-word",
    expect: ["E1006"],
    note: "a hex literal with a non-hex suffix letter",
    source: "let x = 0xdeadbeefx\nprint(x)\n",
  },
  {
    id: "e1006-invalid-hex-digit-with-underscore",
    expect: ["E1006"],
    note: "a 0x literal that mixes underscores and a non-hex letter",
    source: "let x = 0x0_1q\nprint(x)\n",
  },
  {
    id: "e1007-binary-digit-two",
    expect: ["E1007"],
    note: "a 2 in a 0b literal",
    source: "let x = 0b12\nprint(x)\n",
  },
  {
    id: "e1007-binary-digit-alone",
    expect: ["E1007"],
    note: "a 2 directly after the only binary digit of a 0b literal",
    source: "let x = 0b0_2\nprint(x)\n",
  },
  {
    id: "e1007-binary-digit-in-the-middle",
    expect: ["E1007"],
    note: "a 2 between binary digits",
    source: "let x = 0b0102\nprint(x)\n",
  },
  {
    id: "e1007-binary-letter",
    expect: ["E1007"],
    note: "a letter after a valid binary digit",
    source: "let x = 0b10a\nprint(x)\n",
  },
  {
    id: "e1008-octal-digit-nine",
    expect: ["E1008"],
    note: "a 9 in a 0o literal",
    source: "let x = 0o19\nprint(x)\n",
  },
  {
    id: "e1008-octal-digit-eight",
    expect: ["E1008"],
    note: "an 8 directly after the only octal digit of a 0o literal",
    source: "let x = 0o0_8\nprint(x)\n",
  },
  {
    id: "e1008-octal-digit-eight-in-the-middle",
    expect: ["E1008"],
    note: "an 8 between octal digits",
    source: "let x = 0o78\nprint(x)\n",
  },
  {
    id: "e1008-octal-digit-nine-at-the-end",
    expect: ["E1008"],
    note: "a 9 at the end of a 0o literal",
    source: "let x = 0o0129\nprint(x)\n",
  },
  {
    id: "e1009-empty-char-literal",
    expect: ["E1009"],
    note: "a character literal with nothing between the quotes",
    source: "let c = ''\nprint(c)\n",
  },
  {
    id: "e1009-empty-char-in-print",
    expect: ["E1009"],
    note: "an empty character literal passed to print",
    source: "print('')\n",
  },
  {
    id: "e1009-empty-char-in-fn",
    expect: ["E1009"],
    note: "an empty character literal inside a function body",
    source: "fn f() -> int {\n  let c = ''\n  return 1\n}\n",
  },
  {
    id: "e1009-empty-char-before-a-valid-char",
    expect: ["E1009"],
    note: "an empty character literal next to a well-formed one",
    source: "let c = ''\nlet d = 'a'\nprint(c)\nprint(d)\n",
  },
  {
    id: "e1010-char-literal-two-chars",
    expect: ["E1010"],
    note: "a character literal holding two characters",
    source: "let c = 'ab'\nprint(c)\n",
  },
  {
    id: "e1010-char-literal-three-chars",
    expect: ["E1010"],
    note: "a character literal holding three characters",
    source: "let c = 'abc'\nprint(c)\n",
  },
  {
    id: "e1010-char-literal-two-escapes",
    expect: ["E1010"],
    note: "two escape sequences in one character literal",
    source: "let c = '\\n\\n'\nprint(c)\n",
  },
  {
    id: "e1010-char-literal-in-fn",
    expect: ["E1010"],
    note: "an over-long character literal inside a function body",
    source: "fn f() -> int {\n  let c = 'xy'\n  return 1\n}\n",
  },
  {
    id: "e1011-unicode-escape-above-max",
    expect: ["E1011"],
    note: "a \\u{...} escape past the last code point",
    source: 'let s = "\\u{110000}"\nprint(s)\n',
  },
  {
    id: "e1011-unicode-escape-empty",
    expect: ["E1011"],
    note: "a \\u{...} escape with no digits",
    source: 'let s = "\\u{}"\nprint(s)\n',
  },
  {
    id: "e1011-unicode-escape-not-hex",
    expect: ["E1011"],
    note: "a \\u{...} escape with non-hex digits",
    source: 'let s = "\\u{xyz}"\nprint(s)\n',
  },
  {
    id: "e1011-unicode-escape-too-wide",
    expect: ["E1011"],
    note: "a \\u{...} escape with more digits than a code point has",
    source: 'let s = "\\u{FFFFFFFFFF}"\nprint(s)\n',
  },
  {
    id: "e1012-unterminated-raw-string",
    expect: ["E1012"],
    note: "a raw string that reaches the end of the line",
    source: 'let s = r"abc\nprint(s)\n',
  },
  {
    id: "e1012-unterminated-raw-single-quoted",
    expect: ["E1012"],
    note: "a single-quoted raw string that is never closed",
    source: "let s = r'abc\nprint(s)\n",
  },
  {
    id: "e1012-unterminated-raw-string-in-print",
    expect: ["E1012"],
    note: "an unterminated raw string as a call argument",
    source: 'print(r"abc)\n',
  },
  {
    id: "e1012-second-raw-string-unterminated",
    expect: ["E1012"],
    note: "a closed raw string followed by an unterminated one",
    source: 'let s = r"a" + r"b\nprint(s)\n',
  },
  {
    id: "e1013-empty-interpolation",
    expect: ["E1013"],
    note: "an interpolation brace pair with an empty expression",
    source: 'let s = "a{}b"\nprint(s)\n',
  },
  {
    id: "e1013-empty-interpolation-only",
    expect: ["E1013"],
    note: "a string that is nothing but an empty interpolation",
    source: 'let s = "{}"\nprint(s)\n',
  },
  {
    id: "e1013-empty-interpolation-in-print",
    expect: ["E1013"],
    note: "an empty interpolation in a printed string",
    source: 'print("x{}y")\n',
  },
  {
    id: "e1013-empty-interpolation-after-text",
    expect: ["E1013"],
    note: "an empty interpolation after a label",
    source: 'let s = "n={} items"\nprint(s)\n',
  },
  {
    id: "e1014-tilde",
    expect: ["E1014"],
    note: "a tilde, which cannot start any token",
    source: "let x = ~1\nprint(x)\n",
  },
  {
    id: "e1014-smart-quotes",
    expect: ["E1014"],
    note: "typographic quotes pasted from a document",
    source: "let s = \u201cabc\u201d\nprint(s)\n",
  },
  {
    id: "e1014-backtick",
    expect: ["E1014"],
    note: "a backtick around an identifier",
    source: "let x = `a`\nprint(x)\n",
  },
  {
    id: "e1014-tilde-between-operands",
    expect: ["E1014"],
    note: "a tilde between two operands",
    source: "let a = 1\nlet b = 2\nprint(a ~ b)\n",
  },
  {
    id: "e1015-tab-and-space-indent",
    expect: ["E1015"],
    note: "a triple-quoted string whose common indent mixes a tab and a space",
    source: 'let s = """\n\tx\n  y\n"""\nprint(s)\n',
  },
  {
    id: "e1015-space-then-tab-indent",
    expect: ["E1015"],
    note: "a triple-quoted string indented with spaces and then a tab",
    source: 'let s = """\n  a\n\tb\n"""\nprint(s)\n',
  },
  {
    id: "e1015-double-tab-indent",
    expect: ["E1015"],
    note: "a triple-quoted string indented with two tabs and two spaces",
    source: 'let s = """\n\t\ta\n  b\n"""\nprint(s)\n',
  },
  {
    id: "e1015-tab-indent-in-print",
    expect: ["E1015"],
    note: "a tab-indented triple-quoted string passed to print",
    source: 'print("""\n x\n\ty\n""")\n',
  },
  {
    id: "e1016-dollar-name-in-let",
    expect: ["E1016"],
    note: "a $name binding, which is not a Setu identifier",
    source: "let $x = 1\nprint($x)\n",
  },
  {
    id: "e1016-dollar-name-in-print",
    expect: ["E1016"],
    note: "a $name passed as an argument",
    source: "print($name)\n",
  },
  {
    id: "e1016-dollar-name-in-fn",
    expect: ["E1016"],
    note: "a $name binding inside a function body",
    source: "fn f() -> int {\n  let $y = 1\n  return 1\n}\n",
  },
  {
    id: "e1016-dollar-name-at-top-level",
    expect: ["E1016"],
    note: "a $name binding at the top level of the module",
    source: "let $total = 0\nprint($total)\n",
  },
  {
    id: "e1017-hyphen-in-let-name",
    expect: ["E1017"],
    note: "a hyphen inside a binding name",
    source: "let foo-bar = 1\nprint(foo-bar)\n",
  },
  {
    id: "e1017-hyphen-in-binding-and-use",
    expect: ["E1017"],
    note: "a hyphenated name bound and then used",
    source: "let my-var = 2\nprint(my-var)\n",
  },
  {
    id: "e1017-hyphen-between-operands",
    expect: ["E1017"],
    note: "a subtraction written with no spaces between two names",
    source: "print(x-y)\n",
  },
  {
    id: "e1017-hyphen-in-return",
    expect: ["E1017"],
    note: "a hyphenated expression in a return statement",
    source: "fn f(a: int) -> int {\n  return a-b\n}\nprint(f(1))\n",
  },
  {
    id: "e1018-unterminated-interpolation",
    expect: ["E1018"],
    note: "an interpolation brace that is never closed",
    source: 'print("a{b")\n',
  },
  {
    id: "e1018-unterminated-interpolation-in-let",
    expect: ["E1018"],
    note: "an unclosed interpolation in a string bound by let",
    source: 'let s = "x{y"\nprint(s)\n',
  },
  {
    id: "e1018-unterminated-interpolation-after-label",
    expect: ["E1018"],
    note: "a labelled string whose interpolation is not closed",
    source: 'print("count: {n")\n',
  },
  {
    id: "e1018-unterminated-interpolation-with-comma",
    expect: ["E1018"],
    note: "an interpolation that stops at a comma",
    source: 'let s = "a{b, c"\nprint(s)\n',
  },
  {
    id: "e1019-float-exponent-no-digits",
    expect: ["E1019"],
    note: "a float exponent with no digits after the e",
    source: "let x = 1.5e\nprint(x)\n",
  },
  {
    id: "e1019-float-exponent-trailing-sign",
    expect: ["E1019"],
    note: "a float exponent that ends in a sign",
    source: "let x = 1.5e+\nprint(x)\n",
  },
  {
    id: "e1019-float-exponent-upper-e",
    expect: ["E1019"],
    note: "an upper-case E exponent with a sign and no digits",
    source: "let x = 2.0E-\nprint(x)\n",
  },
  {
    id: "e1019-float-exponent-minus-sign",
    expect: ["E1019"],
    note: "a float exponent that ends in a minus sign",
    source: "let x = 3.0e-\nprint(x)\n",
  },
  {
    id: "e1020-float-above-max",
    expect: ["E1020"],
    note: "a float literal past the maximum finite double",
    source: "let x = 1e400\nprint(x)\n",
  },
  {
    id: "e1020-float-just-above-max",
    expect: ["E1020"],
    note: "a float literal just past the double maximum",
    source: "let x = 1e309\nprint(x)\n",
  },
  {
    id: "e1020-float-mantissa-above-max",
    expect: ["E1020"],
    note: "a mantissa with an exponent that overflows the double",
    source: "let x = 2.5e400\nprint(x)\n",
  },
  {
    id: "e1020-float-huge-exponent",
    expect: ["E1020"],
    note: "a float with an exponent far past the double maximum",
    source: "let x = 1e999\nprint(x)\n",
  },
  {
    id: "e1021-letter-suffix-on-integer",
    expect: ["E1021"],
    note: "letters after an integer literal",
    source: "let x = 123abc\nprint(x)\n",
  },
  {
    id: "e1021-unknown-base-letter",
    expect: ["E1021"],
    note: "a 0z prefix, which is not a known base",
    source: "let x = 0z12\nprint(x)\n",
  },
  {
    id: "e1021-letter-after-single-digit",
    expect: ["E1021"],
    note: "a letter directly after a one-digit literal",
    source: "let x = 1x\nprint(x)\n",
  },
  {
    id: "e1021-float-suffix",
    expect: ["E1021"],
    note: "a letter suffix on a float literal",
    source: "let x = 3.14f\nprint(x)\n",
  },
  {
    id: "e1022-continuation-after-literal",
    expect: ["E1022"],
    note: "a backslash line continuation where newlines are not significant",
    source: "let x = 1 \\\n  + 2\nprint(x)\n",
  },
  {
    id: "e1022-continuation-after-operator",
    expect: ["E1022"],
    note: "a line continuation after a binary operator",
    source: "let x = 1 + \\\n  2\nprint(x)\n",
  },
  {
    id: "e1022-continuation-inside-a-call",
    expect: ["E1022"],
    note: "a line continuation inside an argument list",
    source: "print(1 \\\n)\n",
  },
  {
    id: "e1022-continuation-between-strings",
    expect: ["E1022"],
    note: "a line continuation between two string operands",
    source: 'let s = "a" + \\\n  "b"\nprint(s)\n',
  },
  {
    id: "e1023-nested-block-comment",
    expect: ["E1023"],
    note: "a block comment opened inside another block comment",
    source: "/* a /* b */ c */\nlet x = 1\nprint(x)\n",
  },
  {
    id: "e1023-nested-block-comment-after-stmt",
    expect: ["E1023"],
    note: "a nested block comment that opens after a statement",
    source: "let x = 1\n/* a /* b */\n",
  },
  {
    id: "e1023-nested-block-comment-at-top",
    expect: ["E1023"],
    note: "a nested block comment at the top of the file",
    source: "/* outer /* inner */\nlet x = 1\nprint(x)\n",
  },
  {
    id: "e1023-nested-block-comment-in-fn",
    expect: ["E1023"],
    note: "a nested block comment inside a function body",
    source: "fn f() -> int {\n  /* a /* b */\n  return 1\n}\n",
  },
  {
    id: "e1024-bom-before-second-statement",
    expect: ["E1024"],
    note: "a byte order mark in the middle of the file",
    source: "let x = 1\n\ufefflet y = 2\nprint(x + y)\n",
  },
  {
    id: "e1024-bom-on-its-own-line",
    expect: ["E1024"],
    note: "a byte order mark alone on a line of its own",
    source: "let x = 1\nlet y = 2\n\ufeff\nprint(x)\n",
  },
  {
    id: "e1024-bom-after-a-comment",
    expect: ["E1024"],
    note: "a byte order mark after a comment line",
    source: "// a comment\n\ufefflet x = 1\nprint(x)\n",
  },
  {
    id: "e1024-bom-inside-a-fn",
    expect: ["E1024"],
    note: "a byte order mark inside a function body",
    source: "fn f() -> int {\n  let x = 1\n  \ufefflet y = 2\n  return x\n}\n",
  },
  {
    id: "e1025-replacement-char-alone",
    expect: ["E1025"],
    note: "a U+FFFD replacement character, the mark of a non-UTF-8 byte, on a line of its own",
    source: "let x = 1\n\ufffd\nprint(x)\n",
  },
  {
    id: "e1025-replacement-char-in-expression",
    expect: ["E1025"],
    note: "a replacement character where an expression should be",
    source: "let x = \ufffd 1\nprint(x)\n",
  },
  {
    id: "e1025-replacement-char-after-statement",
    expect: ["E1025"],
    note: "a replacement character after a statement",
    source: "let x = 1\ufffd\nprint(x)\n",
  },
  {
    id: "e1025-replacement-char-in-block",
    expect: ["E1025"],
    note: "a replacement character inside a block",
    source: "if true {\n  \ufffd\n}\n",
  },
  {
    id: "e1026-cr-only-line-endings",
    expect: ["E1026"],
    note: "a file that uses carriage-return-only line endings",
    eol: "\r",
    source: "let x = 1\rlet y = 2\rprint(x)\r",
  },
  {
    id: "e1026-cr-only-with-comment",
    expect: ["E1026"],
    note: "carriage-return-only line endings on a comment line",
    eol: "\r",
    source: "// a comment\rlet x = 1\rprint(x)\r",
  },
  {
    id: "e1026-cr-only-in-fn",
    expect: ["E1026"],
    note: "carriage-return-only line endings inside a function body",
    eol: "\r",
    source: "fn f() -> int {\r  return 1\r}\rprint(f())\r",
  },
  {
    id: "e1026-cr-only-mixed-with-lf",
    expect: ["E1026"],
    note: "one carriage-return-only line ending among LF lines",
    source: "let x = 1\rlet y = 2\nprint(x)\n",
  },
  {
    id: "e1027-byte-literal-unknown-escape",
    expect: ["E1027"],
    note: "a byte literal with an escape that is not a byte escape",
    source: "let s = b'\\q'\nprint(s)\n",
  },
  {
    id: "e1027-byte-literal-z-escape",
    expect: ["E1027"],
    note: "a z escape in a byte literal",
    source: "let s = b'\\z'\nprint(s)\n",
  },
  {
    id: "e1027-byte-literal-newline-escape",
    expect: ["E1027"],
    note: "a newline escape in a byte literal, which takes only byte escapes",
    source: "let s = b'\\n'\nprint(s)\n",
  },
  {
    id: "e1027-byte-literal-short-hex-escape",
    expect: ["E1027"],
    note: "a hex escape in a byte literal with fewer than two digits",
    source: "let s = b'\\x4'\nprint(s)\n",
  },
  {
    id: "e1028-shebang-after-comment",
    expect: ["E1028"],
    note: "a shebang line that is not the first line of the file",
    source: "// a comment\n#!/usr/bin/env setu\nprint(1)\n",
  },
  {
    id: "e1028-shebang-after-blank-line",
    expect: ["E1028"],
    note: "a shebang line after a leading blank line",
    source: "\n#!/usr/bin/env setu\nprint(1)\n",
  },
  {
    id: "e1028-shebang-after-let",
    expect: ["E1028"],
    note: "a shebang line after a statement",
    source: "let x = 1\n#!/usr/bin/env setu\nprint(x)\n",
  },
  {
    id: "e1028-shebang-after-fn",
    expect: ["E1028"],
    note: "a shebang line after a function declaration",
    source: "fn f() -> int {\n  return 1\n}\n#!/usr/bin/env setu\nprint(f())\n",
  },
  {
    id: "e1029-raw-string-odd-backslashes",
    expect: ["E1029"],
    note: "a raw string that ends on an odd number of backslashes",
    source: 'let s = r"abc\\\nprint(s)\n',
  },
  {
    id: "e1029-raw-string-single-quoted-odd-backslash",
    expect: ["E1029"],
    note: "a single-quoted raw string ending on one backslash",
    source: "let s = r'a\\\nprint(s)\n",
  },
  {
    id: "e1029-raw-string-in-print",
    expect: ["E1029"],
    note: "a raw string argument ending on a backslash",
    source: 'print(r"x\\\n)\n',
  },
  {
    id: "e1029-raw-string-three-backslashes",
    expect: ["E1029"],
    note: "a raw string ending on three backslashes",
    source: 'let s = r"\\\\\\\nprint(s)\n',
  },
  {
    id: "e1030-doc-comment-open-delimiter",
    expect: ["E1030"],
    note: "a block-comment opener inside a doc comment",
    source: "/// doc /* here\nfn f() -> int {\n  return 1\n}\n",
  },
  {
    id: "e1030-doc-comment-close-delimiter",
    expect: ["E1030"],
    note: "a block-comment closer inside a doc comment",
    source: "/// note */ here\nfn f() -> int {\n  return 1\n}\n",
  },
  {
    id: "e1030-doc-comment-second-line",
    expect: ["E1030"],
    note: "a comment delimiter on the second line of a doc comment",
    source: "/// doc\n/// more /* here\nprint(1)\n",
  },
  {
    id: "e1030-doc-comment-stray-closer",
    expect: ["E1030"],
    note: "a stray closer at the end of a doc comment line",
    source: "/// x */\nprint(1)\n",
  },

  // ---- E20xx: the parser ---------------------------------------------------------------
  {
    id: "e2001-close-paren-as-expression",
    expect: ["E2001"],
    note: "a closing parenthesis where an expression should start",
    source: "let x = )\nprint(x)\n",
  },
  {
    id: "e2001-stray-close-brace",
    expect: ["E2001"],
    note: "a closing brace with no matching opener",
    source: "}\n",
  },
  {
    id: "e2001-missing-left-operand",
    expect: ["E2001"],
    note: "a multiplication sign with no left operand",
    source: "let x = * 2\nprint(x)\n",
  },
  {
    id: "e2001-two-expressions-in-a-row",
    expect: ["E2001"],
    note: "a second expression where a statement should end",
    source: "let x = 1\nlet y = 2 extra\n",
  },
  {
    id: "e2002-let-without-a-name",
    expect: ["E2002"],
    note: "a let binding with no name after the keyword",
    source: "let x = 1\nlet = 2\nprint(x)\n",
  },
  {
    id: "e2002-struct-field-without-colon",
    expect: ["E2002"],
    note: "a struct field with no colon before its type",
    source: "struct S {\n  x int\n}\nprint(1)\n",
  },
  {
    id: "e2002-member-name-missing",
    expect: ["E2002"],
    note: "a dot with no member name after it",
    source: "let x = 1.\nprint(x)\n",
  },
  {
    id: "e2002-params-without-close-paren",
    expect: ["E2002"],
    note: "a parameter list that is never closed before the arrow",
    source: "fn f(a: int, b: int -> int {\n  return a\n}\n",
  },
  {
    id: "e2003-unclosed-call-paren",
    expect: ["E2003"],
    note: "a call whose opening parenthesis is never closed",
    source: "print(1\n",
  },
  {
    id: "e2003-unclosed-grouping-paren",
    expect: ["E2003"],
    note: "a grouping parenthesis that the file never closes",
    source: "let t = (1 + 2\n",
  },
  {
    id: "e2003-unclosed-nested-paren",
    expect: ["E2003"],
    note: "an inner parenthesis left open inside a call",
    source: "print(a, (b\n",
  },
  {
    id: "e2003-unclosed-inner-paren",
    expect: ["E2003"],
    note: "a nested parenthesis left open at the end of the file",
    source: "let x = (1 * (2 + 3)\n",
  },
  {
    id: "e2004-fn-body-not-closed",
    expect: ["E2004"],
    note: "a function body that the file ends before closing",
    source: "fn f() -> int {\n  return 1\n",
  },
  {
    id: "e2004-struct-body-not-closed",
    expect: ["E2004"],
    note: "a struct body that is never closed",
    source: "struct S {\n  x: int\n",
  },
  {
    id: "e2004-if-body-not-closed",
    expect: ["E2004"],
    note: "an if block that is never closed",
    source: "if true {\n  print(1)\n",
  },
  {
    id: "e2004-inner-block-closed-outer-open",
    expect: ["E2004"],
    note: "a closed inner block inside a function body that is never closed",
    source: "fn f() -> int {\n  if true {\n    return 1\n  }\n",
  },
  {
    id: "e2005-if-expression-without-else",
    expect: ["E2005"],
    note: "an if used as a value with no else branch",
    source: "let x = if true { 1 }\nprint(x)\n",
  },
  {
    id: "e2005-if-expression-comparison",
    expect: ["E2005"],
    note: "an if expression whose condition is a comparison and which has no else",
    source: "let a = 1\nlet y = if a > 1 { 2 }\nprint(y)\n",
  },
  {
    id: "e2005-if-expression-in-print",
    expect: ["E2005"],
    note: "an if expression passed as a call argument with no else branch",
    source: "print(if true { 1 })\n",
  },
  {
    id: "e2005-else-if-chain-without-final-else",
    expect: ["E2005"],
    note: "an else-if chain used as a value whose last branch has no else",
    source: "let a = 1\nlet b = 2\nlet z = if a { 1 } else if b { 2 }\nprint(z)\n",
  },
  {
    id: "e2006-fn-without-return-type",
    expect: ["E2006"],
    note: "a function declaration with no arrow and return type",
    source: "fn f() {\n  return 1\n}\n",
  },
  {
    id: "e2006-pub-fn-without-return-type",
    expect: ["E2006"],
    note: "a public function with no return type",
    source: "pub fn g() {\n  print(1)\n}\n",
  },
  {
    id: "e2006-fn-with-params-no-return-type",
    expect: ["E2006"],
    note: "a function with typed parameters and no return type",
    source: "fn h(a: int) {\n  print(a)\n}\n",
  },
  {
    id: "e2007-param-without-type",
    expect: ["E2007"],
    note: "a function parameter with no type annotation",
    source: "fn f(a) -> int {\n  return 1\n}\n",
  },
  {
    id: "e2007-second-param-without-type",
    expect: ["E2007"],
    note: "the second of two parameters has no type",
    source: "fn f(a: int, b) -> int {\n  return a\n}\n",
  },
  {
    id: "e2007-first-param-without-type",
    expect: ["E2007"],
    note: "the first of two parameters has no type",
    source: "fn f(a, b: int) -> int {\n  return b\n}\n",
  },
  {
    id: "e2008-duplicate-param",
    expect: ["E2008"],
    note: "two parameters of one function with the same name",
    source: "fn f(a: int, a: int) -> int {\n  return a\n}\n",
  },
  {
    id: "e2008-duplicate-param-among-three",
    expect: ["E2008"],
    note: "a repeated parameter name among three parameters",
    source: "fn f(x: int, y: int, x: int) -> int {\n  return x\n}\n",
  },
  {
    id: "e2008-param-repeated-three-times",
    expect: ["E2008"],
    note: "one parameter name repeated three times",
    source: "fn f(a: int, a: int, a: int) -> int {\n  return a\n}\n",
  },
  {
    id: "e2009-match-arm-without-pattern",
    expect: ["E2009"],
    note: "a match arm that starts with the arrow and has no pattern",
    source: "fn f(n: int) -> int {\n  let x = match n {\n    => 1\n  }\n  return x\n}\n",
  },
  {
    id: "e2009-match-arm-starting-with-comma",
    expect: ["E2009"],
    note: "a match arm whose first token is a comma",
    source: "let x = match n {\n  , => 1\n}\n",
  },
  {
    id: "e2009-match-arm-starting-with-operator",
    expect: ["E2009"],
    note: "a match arm whose first token is a plus sign",
    source: "let x = match n {\n  + => 1\n}\n",
  },
  {
    id: "e2010-match-arm-without-arrow",
    expect: ["E2010"],
    note: "a match arm with a pattern and no arrow before the body",
    source: "fn f(n: int) -> int {\n  let x = match n {\n    0 1\n  }\n  return x\n}\n",
  },
  {
    id: "e2010-wildcard-arm-without-arrow",
    expect: ["E2010"],
    note: "a wildcard match arm with no arrow",
    source: "fn f(n: int) -> int {\n  return match n {\n    _ 2\n  }\n}\n",
  },
  {
    id: "e2010-second-arm-without-arrow",
    expect: ["E2010"],
    note: "the second arm of a match missing its arrow",
    source: "fn f(n: int) -> int {\n  return match n {\n    0 => 1\n    2 3\n  }\n}\n",
  },
  {
    id: "e2011-empty-match",
    expect: ["E2011"],
    note: "a match with no arms",
    source: "fn f(n: int) -> int {\n  let x = match n { }\n  return x\n}\n",
  },
  {
    id: "e2011-empty-match-in-return",
    expect: ["E2011"],
    note: "an arm-less match in a return statement",
    source: "fn f(n: int) -> int {\n  return match n { }\n}\n",
  },
  {
    id: "e2011-empty-match-in-let",
    expect: ["E2011"],
    note: "an arm-less match as a let initialiser",
    source: "let x = match 1 { }\nprint(x)\n",
  },
  {
    id: "e2012-if-without-block",
    expect: ["E2012"],
    note: "an if followed by an expression instead of a block",
    source: "if true print(1)\n",
  },
  {
    id: "e2012-while-without-block",
    expect: ["E2012"],
    note: "a while followed by an expression instead of a block",
    source: "while true print(1)\n",
  },
  {
    id: "e2012-for-without-block",
    expect: ["E2012"],
    note: "a for loop followed by an expression instead of a block",
    source: "for x in xs print(x)\n",
  },
  {
    id: "e2012-try-without-block",
    expect: ["E2012"],
    note: "a try followed by an expression instead of a block",
    source: "try print(1)\n",
  },
  {
    id: "e2021-empty-generic-list",
    expect: ["E2021"],
    note: "an empty generic parameter list on a function",
    source: "fn f[]() -> int {\n  return 1\n}\n",
  },
  {
    id: "e2021-generic-bound-missing",
    expect: ["E2021"],
    note: "a generic parameter with a colon and no bound",
    source: "struct S[T: ] {\n  x: int\n}\n",
  },
  {
    id: "e2021-generic-list-leading-comma",
    expect: ["E2021"],
    note: "a generic parameter list that starts with a comma",
    source: "fn f[,]() -> int {\n  return 1\n}\n",
  },
  {
    id: "e2022-let-without-a-type",
    expect: ["E2022"],
    note: "a let annotation whose colon is followed by the equals sign",
    source: "let x: = 1\nprint(x)\n",
  },
  {
    id: "e2022-param-without-a-type",
    expect: ["E2022"],
    note: "a parameter whose colon is followed by the closing parenthesis",
    source: "fn f(x: ) -> int {\n  return 1\n}\n",
  },
  {
    id: "e2022-number-as-a-type",
    expect: ["E2022"],
    note: "a number where a type name should be",
    source: "let x: 1 = 2\nprint(x)\n",
  },

  // ---- E29xx: the lowering from CST to AST and AST to HIR ------------------------------
  {
    id: "e2901-malformed-node-after-hyphen",
    expect: ["E1017", "E2001", "E2901"],
    note: "a recovery node kept by the parser for a hyphenated name; the cascade is pinned",
    source: "let my-var = 2\nprint(1)\n",
  },
  {
    id: "e2901-malformed-node-after-extra-token",
    expect: ["E2001", "E2901"],
    note: "a recovery node kept for an expression with a trailing token; the cascade is pinned",
    source: "let x = 1\nlet y = 2 extra\n",
  },
  {
    id: "e2901-malformed-node-after-close-bracket",
    expect: ["E2001", "E2901"],
    note: "a recovery node kept for a stray closing bracket; the cascade is pinned",
    source: "let x = 1\nlet y = ]\n",
  },
  {
    id: "e2901-malformed-node-in-match-arm",
    expect: ["E2009", "E2901", "E2901", "E2902", "E2902"],
    note: "the recovery nodes of a match arm with no pattern; the cascade is pinned",
    source: "let x = match n {\n  , => 1\n}\n",
  },
  {
    id: "e2902-missing-let-name",
    expect: ["E2002", "E2902"],
    note: "a let binding with no name, so the statement has no required clause; cascade pinned",
    source: "let x = 1\nlet = 2\nprint(x)\n",
  },
  {
    id: "e2902-missing-struct-field-name",
    expect: ["E2002", "E2902"],
    note: "a struct field with no name; the field has no required clause; cascade pinned",
    source: "struct S {\n  : int\n}\nprint(1)\n",
  },
  {
    id: "e2902-missing-module-name",
    expect: ["E2002", "E2902"],
    note: "a module declaration with no name; the declaration has no required clause",
    source: "module {\n}\nprint(1)\n",
  },
  {
    id: "e2902-missing-import-alias",
    expect: ["E2002", "E2902"],
    note: "an import whose alias is missing after as; the import has no required clause",
    source: 'import "std/io" as\nprint(1)\n',
  },
  {
    id: "e2903-macro-declaration",
    expect: ["E3001", "E2903"],
    note: "a macro declaration: the name resolver does not know the name, then the lowering has no HIR for it",
    source: "macro m() {\n  quote { 1 }\n}\nprint(1)\n",
  },
  {
    id: "e2903-two-macro-declarations",
    expect: ["E3001", "E3001", "E2903", "E2903"],
    note: "two macro declarations, each name unresolved first and each reported once by the lowering",
    source: "macro m(a) {\n  quote { 1 }\n}\nmacro n(b) {\n  quote { 2 }\n}\n",
  },

  // ---- E89xx: the JavaScript backend ---------------------------------------------------
  {
    id: "e8901-trait-declaration",
    expect: ["E8901"],
    note: "a trait declaration, which the JavaScript backend does not emit",
    source: "trait T {\n  fn f(self: T) -> int\n}\n",
  },
  {
    id: "e8901-impl-block",
    expect: ["E3008", "E8901"],
    note: "an impl block: its trait and type are not types in scope, then the backend does not emit it",
    source: "impl T for S {\n  fn f(self: S) -> int {\n    return 1\n  }\n}\n",
  },
  {
    id: "e8901-agent-declaration",
    expect: ["E8901"],
    note: "an agent declaration, which the JavaScript backend does not emit",
    source: "agent A {\n  fn f() -> int {\n    return 1\n  }\n}\n",
  },
  {
    id: "e8901-agent-with-task",
    expect: ["E8901"],
    note: "an agent with a task item, reported once for the declaration",
    source: "agent A {\n  task t() -> int {\n    return 1\n  }\n}\n",
  },
  {
    id: "e8901-trait-and-impl",
    expect: ["E3008", "E8901", "E8901"],
    note: "a trait and an impl block in one module: the types are not in scope, then each block is reported once",
    source:
      'trait Show {\n  fn show(self: Self) -> Text\n}\nimpl Show for Point {\n  fn show(self: Point) -> Text {\n    return "point"\n  }\n}\n',
  },
  {
    id: "e8902-match-expression",
    expect: ["E8902"],
    note: "a match expression, which the JavaScript backend does not emit",
    source: "fn f() -> int {\n  match 1 { _ => 2 }\n}\n",
  },
  {
    id: "e8902-defer-statement",
    expect: ["E8902"],
    note: "a defer statement, which the JavaScript backend does not emit",
    source: "let x = 1\ndefer print(x)\n",
  },
  {
    id: "e8902-defer-block",
    expect: ["E8902"],
    note: "a defer block inside a function body",
    source: "fn f() -> int {\n  defer {\n    print(1)\n  }\n  return 1\n}\n",
  },
  {
    id: "e8902-pipe-into-non-callable",
    expect: ["E4018", "E8902"],
    note: "a pipe whose right side is not callable: the type checker refuses the call, then the backend",
    source: "let y = 1 |> 2\nprint(y)\n",
  },
  {
    id: "e8902-pipe-into-paren-expression",
    expect: ["E4018", "E8902"],
    note: "a pipe into a parenthesised expression: the type checker refuses the call, then the backend",
    source: "let y = (1 + 2) |> 3\nprint(y)\n",
  },
  {
    id: "e8902-for-loop-list-pattern",
    expect: ["E3001", "E8902"],
    note: "a for loop over a name that resolves to nothing, then a list pattern the backend cannot emit",
    source: "for [a, b] in xs {\n  print(a)\n}\n",
  },
  {
    id: "e8902-byte-literal-bad-escape",
    expect: ["E1027", "E8902"],
    note: "a byte literal with a bad escape: the lexer reports it and the backend drops it",
    source: "let s = b'\\q'\nprint(s)\n",
  },
  {
    id: "e8903-one-named-argument",
    expect: ["E8903"],
    note: "a named call argument, which JavaScript cannot express",
    source: "fn f(a: int) -> int {\n  return a\n}\nprint(f(a: 1))\n",
  },
  {
    id: "e8903-two-named-arguments",
    expect: ["E8903", "E8903"],
    note: "two named call arguments, each reported",
    source: "fn f(a: int, b: int) -> int {\n  return a + b\n}\nprint(f(a: 1, b: 2))\n",
  },
  {
    id: "e8903-named-argument-in-second-call",
    expect: ["E8903", "E8903"],
    note: "one named argument in each of two calls",
    source:
      "fn f(a: int) -> int {\n  return a\n}\nfn g(a: int) -> int {\n  return a\n}\nprint(f(a: 1) + g(a: 2))\n",
  },
  {
    id: "e8905-two-catch-clauses-parenthesised",
    expect: ["E8905"],
    note: "a try with two parenthesised catch clauses; JavaScript has one catch binding",
    source: "try {\n  print(1)\n} catch (e) {\n  print(e)\n} catch (e2) {\n  print(e2)\n}\n",
  },
  {
    id: "e8905-two-catch-clauses-named",
    expect: ["E8905"],
    note: "a try with two named catch clauses",
    source: "try {\n  print(1)\n} catch e {\n  print(e)\n} catch e2 {\n  print(e2)\n}\n",
  },
  {
    id: "e8905-three-catch-clauses",
    expect: ["E8905"],
    note: "a try with three catch clauses, reported once for the statement",
    source:
      "try {\n  print(1)\n} catch (e) {\n  print(e)\n} catch (e2) {\n  print(e2)\n} catch (e3) {\n  print(e3)\n}\n",
  },
  {
    id: "e8906-single-import",
    expect: ["E8906"],
    note: "an import, which is kept as a comment because the standard library is not mapped yet",
    source: 'import "std/io"\nprint(1)\n',
  },
  {
    id: "e8906-import-with-alias",
    expect: ["E8906"],
    note: "an aliased import, reported once",
    source: 'import "std/io" as io\nprint(io)\n',
  },
  {
    id: "e8906-two-imports",
    expect: ["E8906", "E8906"],
    note: "two imports, each reported",
    source: 'import "std/io" as io\nimport "std/text" as text\nprint(1)\n',
  },
  {
    id: "e8906-import-twice-same-module",
    expect: ["E8906", "E8906"],
    note: "the same import twice, each reported",
    source: 'import "std/io"\nimport "std/io"\nprint(1)\n',
  },
  {
    id: "e8907-struct-field-reserved-tag",
    expect: ["E8907"],
    note: "a struct field named __type, which the emitted JavaScript uses as its own tag",
    source: "struct S {\n  __type: int\n}\nprint(1)\n",
  },
  {
    id: "e8907-struct-field-proto",
    expect: ["E8907"],
    note: "a struct field named __proto__",
    source: "struct S {\n  __proto__: int\n}\nprint(1)\n",
  },
  {
    id: "e8907-enum-variant-reserved-tag",
    expect: ["E8907"],
    note: "an enum variant named __type",
    source: "enum E {\n  __type\n}\nprint(1)\n",
  },
  {
    id: "e8907-two-structs-one-reserved-field",
    expect: ["E8907"],
    note: "a reserved field name in one of two structs, reported once",
    source: "struct S {\n  __proto__: int\n}\nstruct T {\n  x: int\n}\nprint(1)\n",
  },
  {
    id: "e8908-struct-named-print",
    expect: ["E8908"],
    note: "a struct named print, which the emitted module already binds",
    source: "struct print {\n  x: int\n}\n",
  },
  {
    id: "e8908-enum-named-class",
    expect: ["E8908"],
    note: "an enum named class, a JavaScript reserved word",
    source: "enum class {\n  A\n}\n",
  },
  {
    id: "e8908-struct-named-runtime-namespace",
    expect: ["E8908"],
    note: "a struct named __setu, the runtime namespace the emitted module declares",
    source: "struct __setu {\n  x: int\n}\n",
  },
  {
    id: "e8908-struct-named-new",
    expect: ["E8908"],
    note: "a struct named new, a JavaScript reserved word",
    source: "struct new {\n  x: int\n}\n",
  },
  {
    id: "e8908-enum-named-ok-constructor",
    expect: ["E8908"],
    note: "an enum named Ok, one of the Option/Result constructors the shim binds",
    source: "enum Ok {\n  A\n}\n",
  },

  // ---- E30xx: name resolution (PASS-006) and the declaration checker's E30xx codes (WP-012) ----
  // These cases are only reachable now that `compileToJs` runs the name resolver and the type
  // checker: the lexer, the parser and the lowering are clean on every one of them, so the code
  // the case pins is the primary diagnostic of the whole pipeline.
  {
    id: "e3001-unknown-name-in-binding",
    expect: ["E3001"],
    note: "a binding whose initialiser names nothing in scope",
    source: "let total = missing\nprint(total)\n",
  },
  {
    id: "e3003-duplicate-let-in-one-block",
    expect: ["E3003"],
    note: "two let bindings of one name in one block, which is a duplicate and not a shadow",
    source: "let count = 1\nlet count = 2\nprint(count)\n",
  },
  {
    id: "e3008-type-name-not-in-scope",
    expect: ["E3008"],
    note: "a type annotation that names no type declaration in scope",
    source: 'let total: Missing = 1\nprint(total)\n',
  },
  {
    id: "e3013-duplicate-struct-field",
    expect: ["E3013"],
    note: "two fields of one struct share a name, reported by the declaration checker",
    source: "struct Point {\n  x: int\n  x: int\n}\n",
  },
  {
    id: "e3015-duplicate-enum-case",
    expect: ["E3015"],
    note: "two cases of one enum share a name, reported by the declaration checker",
    source: "enum Shape {\n  Circle\n  Circle\n}\n",
  },
  {
    id: "e3016-duplicate-generic-parameter",
    expect: ["E3003", "E3016"],
    note: "a type parameter list that repeats a name: the resolver reports the duplicate E3003 first, then the declaration checker reports the plan's E3016",
    source: "fn first[T, T](x: T) -> T {\n  x\n}\n",
  },

  // ---- E40xx: the expression checker (PASS-010) and the declaration checker (WP-012) ----------
  {
    id: "e4001-let-annotation-mismatch",
    expect: ["E4001"],
    note: "an initialiser whose type differs from the let annotation",
    source: 'fn main() -> int {\n  let count: int = "three"\n  count\n}\n',
  },
  {
    id: "e4002-assignment-mismatch",
    expect: ["E4002"],
    note: "a string assigned to a binding that holds an int",
    source: 'fn main() -> int {\n  let mut count = 1\n  count = "one"\n  count\n}\n',
  },
  {
    id: "e4003-return-mismatch",
    expect: ["E4003"],
    note: "a function body whose value is a string where it declares int",
    source: 'fn main() -> int {\n  "one"\n}\n',
  },
  {
    id: "e4004-argument-type-mismatch",
    expect: ["E4004"],
    note: "a call that passes a string where the parameter is an int",
    source:
      'fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn main() -> int {\n  add(1, "two")\n}\n',
  },
  {
    id: "e4005-argument-count-mismatch",
    expect: ["E4005"],
    note: "a call with fewer arguments than the function declares",
    source: "fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn main() -> int {\n  add(1)\n}\n",
  },
  {
    id: "e4007-unknown-field",
    expect: ["E4007"],
    note: "a field access on a struct that has no such field",
    source:
      "struct Point {\n  x: int\n  y: int\n}\n\nfn depth(p: Point) -> int {\n  p.z\n}\n",
  },
  {
    id: "e4010-wrong-type-argument-count",
    expect: ["E4010"],
    note: "a type named with type arguments it does not take, reported by the declaration checker",
    source: "struct Point {\n  x: int\n}\n\nfn offset(p: Point[int]) -> int {\n  p.x\n}\n",
  },
  {
    id: "e4013-condition-not-bool",
    expect: ["E4013"],
    note: "an if condition whose type is int",
    source: "fn main() -> int {\n  let n = 1\n  if n { 1 } else { 0 }\n}\n",
  },
  {
    id: "e4014-index-non-indexable",
    expect: ["E4014"],
    note: "an index applied to an int, which cannot be indexed",
    source: "fn main() -> int {\n  let n = 1\n  n[0]\n}\n",
  },
  {
    id: "e4016-operator-not-defined",
    expect: ["E4016"],
    note: "a `+` with an int on the left and a string on the right",
    source: 'fn main() -> int {\n  let total = 1 + "two"\n  total\n}\n',
  },
  {
    id: "e4017-branches-no-common-type",
    expect: ["E4017"],
    note: "an if expression whose branches are an int and a string, with no common type",
    source: 'fn main() -> int {\n  let value = if true { 1 } else { "one" }\n  0\n}\n',
  },
  {
    id: "e4018-call-non-function",
    expect: ["E4018"],
    note: "a call of a binding whose type is int",
    source: "fn main() -> int {\n  let total = 1\n  total(2)\n}\n",
  },
  {
    id: "e4019-field-on-non-struct",
    expect: ["E4019"],
    note: "a field access on an int, which is not a struct",
    source: "fn main() -> int {\n  let n = 1\n  n.value\n}\n",
  },
  {
    id: "e4021-coalesce-non-optional",
    expect: ["E4021"],
    note: "`??` applied to an int, which is not optional",
    source: "fn main() -> int {\n  let n = 1\n  n ?? 0\n}\n",
  },
];

/** Write one case into `directory`. */
function writeCase(directory: string, entry: ErrorCase): void {
  writeFileSync(join(directory, `${entry.id}.setu`), sourceText(entry), "utf8");
  writeFileSync(join(directory, `${entry.id}.expected.json`), expectationText(entry), "utf8");
}

/** Check every case against the compiler: the primary code must be the first reported and
 *  every pinned code must be reported. Returns one message per mismatch, empty when clean. */
export function checkCases(cases: readonly ErrorCase[] = ERROR_CASES): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of cases) {
    if (seen.has(entry.id)) problems.push(`${entry.id}: duplicate id`);
    seen.add(entry.id);
    const compiled = compileToJs(sourceText(entry));
    const codes = compiled.diagnosticCodes;
    if (codes.length === 0) {
      problems.push(`${entry.id}: compiled clean, expected [${entry.expect.join(", ")}]`);
      continue;
    }
    if (!entry.expect.includes(codes[0] ?? "")) {
      problems.push(
        `${entry.id}: primary is ${codes[0] ?? "(none)"}, expected one of [${entry.expect.join(", ")}] (reported: [${codes.join(", ")}])`,
      );
    }
    for (const expected of entry.expect) {
      if (!codes.includes(expected)) {
        problems.push(
          `${entry.id}: ${expected} not reported (reported: [${codes.join(", ")}])`,
        );
      }
    }
  }
  return problems;
}

/** Write the whole corpus into `directory`, replacing whatever was there. */
export function generate(directory: string = CORPUS_DIRECTORY): number {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  for (const entry of ERROR_CASES) writeCase(directory, entry);
  return ERROR_CASES.length;
}

/** The entry point: `--check` verifies without writing, anything else regenerates. */
function main(): void {
  const args = process.argv.slice(2);
  if (args.includes("--check")) {
    const problems = checkCases();
    for (const problem of problems) console.error(problem);
    const noun = problems.length === 1 ? "problem" : "problems";
    console.log(
      `corpus-errors: ${String(ERROR_CASES.length)} cases checked, ${String(problems.length)} ${noun}`,
    );
    process.exitCode = problems.length === 0 ? 0 : 1;
    return;
  }
  const count = generate();
  const written = readdirSync(CORPUS_DIRECTORY).length;
  console.log(`corpus-errors: wrote ${String(count)} cases (${String(written)} files)`);
}

/** True when this module is the process entry point, so importing it writes nothing. */
const invokedDirectly =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === (process.argv[1].startsWith("/") ? process.argv[1] : join(process.cwd(), process.argv[1]));

if (invokedDirectly) main();
