/** WP-110 acceptance — the Setu-written bootstrap lexer (bootstrap/lexer.setu).
 *
 * The bootstrap is the first self-hosted stage of the compiler: a Setu program that lexes Setu
 * source text and prints one line per token. The acceptance test `bootstrap: Setu-written lexer
 * runs` compiles it with the real compiler and checks what it prints for the small sample it
 * embeds, against `tests/fixtures/bootstrap/expected-tokens.txt`.
 *
 * The expected tokens are not hand-written: `bootstrap: the bootstrap agrees with the TypeScript
 * lexer on the sample` derives them from the TypeScript lexer (src/frontend/lexer.ts) over
 * `tests/fixtures/bootstrap/sample.setu` and compares them with the fixture, so the fixture can
 * only be right when the bootstrap and the compiler's own lexer agree.
 *
 * Plan: WP-110 (Bootstrap: compiler written in Setu).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { run } from "../../src/cli.js";
import { lex } from "../../src/frontend/lexer.js";

/** The compiled test runs from dist/tests/bootstrap, so the repository root is three up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const BOOTSTRAP = join(REPO_ROOT, "bootstrap", "lexer.setu");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "bootstrap");

const LEXER_SOURCE = readFileSync(BOOTSTRAP, "utf8");
const SAMPLE = readFileSync(join(FIXTURES, "sample.setu"), "utf8");
const EXPECTED = readFileSync(join(FIXTURES, "expected-tokens.txt"), "utf8");

/** The text the bootstrap lexes: the body of the `let source = """…"""` literal it embeds. */
function embeddedSource(text: string): string {
  const marker = 'let source = """';
  const open = text.indexOf(marker);
  assert.notEqual(open, -1, 'bootstrap/lexer.setu has no `let source = """` literal');
  const start = open + marker.length;
  const close = text.indexOf('"""', start);
  assert.notEqual(close, -1, "the embedded source literal is not closed");
  return text.slice(start, close);
}

/** One output line per token, in the bootstrap's format: `<kind> <lexeme>`, `newline \n`, `eof`. */
function formatTokens(tokens: readonly { readonly kind: string; readonly text: string }[]): string {
  const lines = tokens.map((token) =>
    token.kind === "newline" ? "newline \\n" : `${token.kind} ${token.text}`,
  );
  lines.push("eof");
  return `${lines.join("\n")}\n`;
}

test("bootstrap: Setu-written lexer runs", () => {
  // The sample the bootstrap embeds is the fixture, so the expected tokens describe this input.
  assert.equal(embeddedSource(LEXER_SOURCE), SAMPLE);

  // The bootstrap compiles clean with the real compiler: no lexer, parser, lowering, name,
  // type or effect diagnostic.
  const checked = run(["check", BOOTSTRAP]);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.equal(checked.stdout, `setuc check: ${BOOTSTRAP}: ok (0 diagnostics)\n`);
  assert.equal(checked.stderr, "");

  // Run it: `setuc run` builds the JavaScript and runs it with node, and the tokens it prints
  // are the expected ones.
  const ran = run(["run", BOOTSTRAP]);
  assert.equal(ran.code, 0, ran.stderr);
  assert.equal(ran.stderr, "");
  assert.equal(ran.stdout, EXPECTED);

  // The sample is lexed into the tokens a reader expects: a keyword, an identifier, an operator,
  // a number, a string, a comment that is skipped and the newline tokens between the lines.
  assert.match(EXPECTED, /^newline \\n\nkeyword let\nident total\n= =\nint 1\n\+ \+\nint 2\nnewline \\n\n/);
  assert.match(EXPECTED, /\nkeyword fn\nident twice\n\( \(\nident n\n: :\nident int\n\) \)\n-> ->\n/);
  assert.match(EXPECTED, /\nstring "twice: \{twice\(total\)\}"\n/);
  assert.match(EXPECTED, /\nchar 'a'\n/);
  assert.doesNotMatch(EXPECTED, /a block comment/);
  assert.match(EXPECTED, /\neof\n$/);
});

test("bootstrap: the built JavaScript runs on node and prints the same tokens", () => {
  // `build --target js` then `node`, the other half of the way the bootstrap is run.
  const dir = mkdtempSync(join(tmpdir(), "setu-bootstrap-"));
  try {
    const out = join(dir, "lexer.mjs");
    const built = run(["build", BOOTSTRAP, "--target", "js", "--out", out]);
    assert.equal(built.code, 0, built.stderr);
    assert.match(built.stdout + built.stderr, /0 errors, 0 warnings/);

    const ran = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stdout, EXPECTED);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bootstrap: the bootstrap agrees with the TypeScript lexer on the sample", () => {
  const result = lex(SAMPLE);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(formatTokens(result.tokens), EXPECTED);
});
