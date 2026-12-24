/** WP-048 acceptance — the `setuc fmt` command and the editor configuration it ships with.
 *
 * The acceptance test `cli: formatter command` drives the real command surface over the fixtures
 * in `tests/fixtures/cli-format/`: `fmt` prints the canonical source, `--check` exits 1 on an
 * unformatted file and 0 on a formatted one, `--write` rewrites the file, and a file with a
 * syntax error exits 1 with a diagnostic and is left alone. The tests after it cover the usage
 * errors and the `.editorconfig` the work package adds at the repository root.
 *
 * Plan: WP-048 (Formatter CLI and editor config), PASS-003 (lossless CST), T-007 (round trip).
 */

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { USAGE, renderFormatDiff, run } from "../src/cli.js";

/** The compiled test runs from dist/tests, so the fixtures are two levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "cli-format");

const UNFORMATTED = join(FIXTURES, "unformatted.setu");
const FORMATTED = join(FIXTURES, "formatted.setu");
const SYNTAX = join(FIXTURES, "syntax-error.setu");

const UNFORMATTED_SOURCE = readFileSync(UNFORMATTED, "utf8");
const FORMATTED_SOURCE = readFileSync(FORMATTED, "utf8");

/** Run `body` over a scratch copy of one fixture, and remove the directory afterwards. */
function withCopy<T>(fixture: string, name: string, body: (path: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), "setuc-fmt-"));
  try {
    const path = join(directory, name);
    copyFileSync(fixture, path);
    return body(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("cli: formatter command", () => {
  // fmt prints the formatted source and leaves the file alone.
  const printed = run(["fmt", UNFORMATTED]);
  assert.equal(printed.code, 0, printed.stderr);
  assert.equal(printed.stdout, FORMATTED_SOURCE);
  assert.equal(printed.stderr, "");
  assert.equal(readFileSync(UNFORMATTED, "utf8"), UNFORMATTED_SOURCE);

  // --check exits 1 on an unformatted file: a diff on stdout, a one-line message on stderr.
  const unformatted = run(["fmt", UNFORMATTED, "--check"]);
  assert.equal(unformatted.code, 1);
  assert.match(unformatted.stdout, /^--- .*unformatted\.setu\n\+\+\+ .*unformatted\.setu \(formatted\)\n/);
  assert.match(unformatted.stdout, /^@@ -\d+,\d+ \+\d+,\d+ @@$/m);
  assert.match(unformatted.stdout, /^-module {2}demo$/m);
  assert.match(unformatted.stdout, /^\+module demo$/m);
  assert.match(unformatted.stderr, /not formatted/);
  assert.equal(readFileSync(UNFORMATTED, "utf8"), UNFORMATTED_SOURCE);

  // --check exits 0 on a formatted file.
  const formatted = run(["fmt", FORMATTED, "--check"]);
  assert.equal(formatted.code, 0, formatted.stderr);
  assert.equal(formatted.stdout, `setuc fmt: ${FORMATTED}: ok (formatted)\n`);
  assert.equal(formatted.stderr, "");

  // --write rewrites the file in place; the second run finds nothing left to do.
  withCopy(UNFORMATTED, "work.setu", (path) => {
    const wrote = run(["fmt", path, "--write"]);
    assert.equal(wrote.code, 0, wrote.stderr);
    assert.equal(wrote.stdout, `setuc fmt: ${path}: written\n`);
    assert.equal(readFileSync(path, "utf8"), FORMATTED_SOURCE);

    const again = run(["fmt", path, "--write"]);
    assert.equal(again.code, 0, again.stderr);
    assert.equal(again.stdout, `setuc fmt: ${path}: unchanged\n`);
    assert.equal(readFileSync(path, "utf8"), FORMATTED_SOURCE);

    const check = run(["fmt", path, "--check"]);
    assert.equal(check.code, 0, check.stderr);
  });

  // A syntax error exits 1 with a diagnostic, and the file is not rewritten.
  withCopy(SYNTAX, "broken.setu", (path) => {
    const before = readFileSync(path, "utf8");
    for (const argv of [["fmt", path], ["fmt", path, "--write"], ["fmt", path, "--check"]]) {
      const r = run(argv);
      assert.equal(r.code, 1, `${argv.join(" ")} must exit 1`);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /error\[E2004\]: Missing closing brace/);
      assert.match(r.stderr, /cause: /);
      assert.match(r.stderr, /fix: /);
      assert.match(r.stderr, /syntax error\(s\); the file was not formatted/);
      assert.equal(readFileSync(path, "utf8"), before);
    }
  });
});

test("cli: fmt is in the usage and takes --help", () => {
  assert.ok(USAGE.includes("setuc fmt <file.setu> [--check] [--write]"));
  const help = run(["fmt", "--help"]);
  assert.equal(help.code, 0);
  assert.equal(help.stdout, USAGE);
  assert.equal(help.stderr, "");
});

test("cli: fmt is idempotent", () => {
  const once = run(["fmt", UNFORMATTED]);
  assert.equal(once.code, 0, once.stderr);
  assert.equal(once.stdout, FORMATTED_SOURCE);
  const twice = run(["fmt", FORMATTED]);
  assert.equal(twice.code, 0, twice.stderr);
  assert.equal(twice.stdout, FORMATTED_SOURCE);
});

test("cli: fmt usage errors exit 2", () => {
  const cases: readonly (readonly string[])[] = [
    ["fmt"],
    ["fmt", UNFORMATTED, "extra.setu"],
    ["fmt", UNFORMATTED, "--bogus"],
    ["fmt", UNFORMATTED, "--check", "--write"],
    ["fmt", join(FIXTURES, "no-such-file.setu")],
  ];
  for (const argv of cases) {
    const r = run(argv);
    assert.equal(r.code, 2, `${argv.join(" ")} must be a usage error`);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^setuc fmt: /);
  }
});

test("cli: fmt reports a file it cannot read", () => {
  // A directory where the file should be: reading it fails, so the command is a usage error.
  const r = run(["fmt", FIXTURES]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /^setuc fmt: cannot read /);
});

test("cli: the format diff has context and counts lines", () => {
  const diff = renderFormatDiff("a.setu", "one\ntwo\nthree\n", "one\n2\nthree\n");
  assert.equal(diff, ["--- a.setu", "+++ a.setu (formatted)", "@@ -1,3 +1,3 @@", " one", "-two", "+2", " three", ""].join("\n"));
  assert.equal(renderFormatDiff("a.setu", "same\n", "same\n"), "");
});

test("WP-048: the repository root carries the editor configuration", () => {
  const editorconfig = readFileSync(join(REPO_ROOT, ".editorconfig"), "utf8");
  assert.match(editorconfig, /^root = true$/m);
  assert.match(editorconfig, /^charset = utf-8$/m);
  assert.match(editorconfig, /^end_of_line = lf$/m);
  assert.match(editorconfig, /^indent_style = space$/m);
  assert.match(editorconfig, /^indent_size = 2$/m);
  assert.match(editorconfig, /^insert_final_newline = true$/m);
  assert.match(editorconfig, /^\[\[?.*\*\.setu\]$/m);

  // The editor note exists and names the command it wires.
  const note = readFileSync(join(REPO_ROOT, "editors", "README.md"), "utf8");
  assert.match(note, /setuc fmt/);
});

test("WP-048: the fixtures are what the test expects them to be", () => {
  // A fixture edited without regenerating the other fails here rather than in the acceptance test.
  assert.notEqual(UNFORMATTED_SOURCE, FORMATTED_SOURCE);
  assert.equal(run(["fmt", FORMATTED, "--check"]).code, 0);
  assert.equal(run(["fmt", UNFORMATTED, "--check"]).code, 1);
  // Writing a scratch file that is already formatted leaves the bytes alone.
  withCopy(FORMATTED, "clean.setu", (path) => {
    const r = run(["fmt", path, "--write"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `setuc fmt: ${path}: unchanged\n`);
  });
});
