# bootstrap/ — the compiler's front end, written in Setu

WP-110 (Bootstrap: compiler written in Setu). This directory holds the first self-hosted stage of
the compiler: `lexer.setu`, a Setu program that reads Setu source text, splits it into tokens and
prints them. It is compiled by the real compiler in this repository and runs on the JavaScript
backend.

## How to run it

From the repository root, after `npm run build`:

```
node dist/src/cli.js check bootstrap/lexer.setu          # ok (0 diagnostics)
node dist/src/cli.js run bootstrap/lexer.setu            # prints the tokens
node dist/src/cli.js build bootstrap/lexer.setu --target js --out /tmp/lexer.mjs && node /tmp/lexer.mjs
```

`setuc run` is `build --target js` followed by `node`; the two forms print the same thing.

## What it prints

One line per token: `<kind> <lexeme>`.

```
keyword let
ident total
= =
int 1
+ +
int 2
newline \n
...
eof
```

- The kinds are the `TokenKind` spellings of `src/frontend/lexer.ts`: `keyword`, `ident`, `int`,
  `float`, `string`, `multilineString`, `rawString`, `byte`, `char`, `newline`, and an operator or
  punctuation mark, which carries its own spelling as its kind (`= =`, `-> ->`, `( (`).
- The lexeme is printed raw. A newline token prints as `newline \n`, the two characters `\` and
  `n`, because a real newline would split the line.
- Whitespace and comments are trivia in the TypeScript lexer and print nothing here either.
- The last line is `eof`.

## What the bootstrap covers

- **Identifiers and keywords.** The same 36 reserved words as `KEYWORDS` in
  `src/frontend/lexer.ts` (`let`, `mut`, `fn`, `pub`, `async`, `module`, `import`, `struct`,
  `enum`, `trait`, `impl`, `type`, `const`, `agent`, `macro`, `if`, `else`, `when`, `match`,
  `for`, `while`, `loop`, `break`, `continue`, `return`, `throw`, `try`, `catch`, `defer`,
  `spawn`, `await`, `true`, `false`, `none`, `and`, `or`). ASCII letters, `_` and digits, as in
  the TypeScript lexer. `$name` is kept as one `ident`, as the TypeScript lexer keeps it.
- **Numbers.** Decimal integers with `_` separators, `0x`/`0b`/`0o` prefixed integers, floats with
  a fraction and an exponent (`1.5e-3`). A suffix the number cannot use stays in the token
  (`1e` is one `int` token), which is what the TypeScript lexer does.
- **Strings and characters.** `"..."` with backslash escapes, `"""..."""` multi-line strings,
  raw strings `r"..."` / `r'...'`, byte literals `b'...'`, and character literals `'a'`.
- **Comments.** `//` to the end of the line, and `/* ... */` block comments.
- **Operators.** The nine two-character operators `<=` `>=` `==` `!=` `|>` `??` `+=` `-=` `->`,
  and the one-character operators and punctuation `. ? ! * / % + - < > = ( ) [ ] { } , : @ ; |`.
- **Newlines.** `\n`, `\r\n` and a lone `\r` each produce one `newline` token.

The sample it lexes is embedded in `lexer.setu` as the `let source = """…"""` literal at the end of
the file. It holds exactly the text of `tests/fixtures/bootstrap/sample.setu` — the test asserts
the two are equal — and its tokens are `tests/fixtures/bootstrap/expected-tokens.txt`.

### Why the input is embedded

This build's emitted JavaScript has no file-reading builtin (the runtime shim provides `print`
only), and the program is one module with no arguments, so the bootstrap cannot open a file. The
source text is therefore a string literal in the program. To lex another input, edit that literal.

Two consequences of the literal being a triple-quoted string:

- the sample cannot contain `"""`;
- a triple-quoted string is emitted as a JavaScript template literal, so a backslash in the
  sample has to be written `\\` in the literal to survive. The sample in the file uses neither.

## The language subset it is written in

Only what this build accepts today (`docs/guides/pitfalls.md` says what that is). The bootstrap
uses: functions with full signatures, `let` / `let mut` / `const`, `if` / `else if` / `else`,
`while`, `return`, string concatenation with `+`, string comparison with `== != < <= > >=`, `and` /
`or` / `!`, string indexing `s[i]`, `print` with `effect[io]`, and `try` / `catch`.

It uses no struct, enum, generic, `match`, closure, `Option`, `Result`, list literal, array,
`break`, `continue`, `for`, or module import.

### What the language could not express, and the workaround

| Needed | Not in this build | What `lexer.setu` does instead |
|---|---|---|
| the length of a string | no `len` on a string (`s.len()` is E4019), and `for ch in s` is E4030 | `textLength` reads `s[i]` until the runtime raises its out-of-bounds `RangeError` and catches it with `try`/`catch`; the index it reached is the length. It is the only way to ask a string for its length in this subset, and it is called once, on the sample. |
| cutting a token out of the source | no slicing, no `substring` | `slice(s, from, to)` concatenates `s[k]` one character at a time |
| a `{` in a string literal | `"{"` is E1018, an unterminated template expression, because the lexer reads `{` inside a double-quoted string as an interpolation | `const lbrace = """{"""` |
| a list of tokens | no list literal (`[1, 2]` does not parse), so there is no list to collect tokens into | each token is printed as it is recognised; the token kind and lexeme are the two columns of the output |
| a character code point | no `charCodeAt`: nothing converts a character to a number | every classification (`isDigit`, `isHexDigit`, `isIdentStart`, …) is a chain of comparisons of the one-character **string** `s[i]` against string literals, the same shape as the TypeScript lexer's predicates |

The scanner is one function per kind — `scanWord`, `scanNumber`, `scanString`,
`scanTripleString`, `scanRawString`, `scanByte`, `scanChar`, `skipLineComment`,
`skipBlockComment` — each of which returns the index just past what it scanned, plus `step`, which
prints the token at `src[i]` and returns the next index. The driver is one `while` loop, which is
why no `break` or `continue` is needed:

```
let length = textLength(source)
let mut at = 0
while at < length {
  at = step(source, at, length)
}
print("eof")
```

## Known gaps — where it differs from `src/frontend/lexer.ts`

Nothing here is faked: what the bootstrap does not do, it does not do.

- **No diagnostics.** The TypeScript lexer emits E10xx for unterminated strings, bad escapes,
  out-of-range integers and so on. The bootstrap reports none of them; it always produces a token.
- **An unexpected character.** The TypeScript lexer drops the character (with E1014). The
  bootstrap prints `error <char>` and moves on. In the samples compared, this is the only
  token-level difference: every other token, kind and order matched.
- **String templates.** `"a {b}"` is one `string` token; the `{...}` inside it is not analysed, so
  E1013 and E1018 are not produced.
- **Nested block comments.** `/* /* */` ends at the first `*/`. The TypeScript lexer reports E1023
  and keeps scanning.
- **Escapes are not validated.** `"\q"` is accepted; the TypeScript lexer reports E1003. A
  backslash always swallows the next character.
- **No numeric checks.** No E1005 (out of range), no E1004 / E1006 / E1007 / E1008 (bad digits
  after a base prefix), no E1019 / E1020 (bad exponent, non-finite float), no E1021 (numeric
  suffix). A `_` is accepted anywhere inside a number.
- **No line continuation.** A `\` at the end of a line (E1022) is just a `\` here.
- **Shebang and BOM.** `#!` and U+FEFF are not special; they come out as `error` tokens.
- **Non-ASCII.** An identifier or character outside ASCII is not recognised: the character is
  reported as `error`. (The TypeScript lexer's identifiers are ASCII too, but it drops the
  character instead of reporting it.)
- **No spans, no trivia.** The output is kind and lexeme only: no byte offsets, and comments are
  dropped rather than attached to the next token.

## Tests

`tests/bootstrap/bootstrap.test.ts` (node:test, no new dependency):

1. `bootstrap: Setu-written lexer runs` — the acceptance test. It asserts that the sample embedded
   in `lexer.setu` is `tests/fixtures/bootstrap/sample.setu`, that `setuc check` reports
   `ok (0 diagnostics)`, and that `setuc run` prints `tests/fixtures/bootstrap/expected-tokens.txt`.
2. `bootstrap: the built JavaScript runs on node and prints the same tokens` — `build --target js
   --out` and then `node` on the emitted file.
3. `bootstrap: the bootstrap agrees with the TypeScript lexer on the sample` — formats
   `lex(sample)` from `src/frontend/lexer.ts` the same way and compares it with the fixture, so
   the expected tokens are derived from the compiler's own lexer, not written by hand.
