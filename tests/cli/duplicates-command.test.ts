// `setuc duplicates <file.setu>` — the AST duplicate helper check (WP-127) gets a CLI path.
//
// `src/duplicates/check.ts` was a library with no command: it reports two module-level functions
// with the same body, or the same name shape (parse_a / parse_b). It is a report, not a
// diagnostic — a duplicate helper is a smell, not an error — so the command exits 0 when the
// file checks clean and 1 when it does not.

import assert from "node:assert/strict";
import { test } from "node:test";

import { run } from "../../src/cli.js";

/** The smallest CliIo `duplicates` needs: a file map, no writes, no node run. */
function fakeIo(files: Readonly<Record<string, string>>) {
  return {
    readFile(path: string): string {
      const source = files[path];
      if (source === undefined) throw new Error(`ENOENT: no such file '${path}'`);
      return source;
    },
    writeFile(): void {},
    makeTempDir(): string {
      return "/tmp/setuc-duplicates-fake";
    },
    removeDir(): void {},
    runNode(): { stdout: string; stderr: string; exitCode: number; timedOut: boolean; error: null } {
      return { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null };
    },
  };
}

const DUPLICATES = [
  "fn parse_a(x: int) -> int {",
  "  return x + 1",
  "}",
  "",
  "fn parse_b(x: int) -> int {",
  "  return x + 1",
  "}",
  "",
  "print(parse_a(1))",
  "",
].join("\n");

const CLEAN = ["fn one(x: int) -> int {", "  return x + 1", "}", "", "print(one(1))", ""].join(
  "\n",
);

test("cli: setuc duplicates prints the duplicate-helper report", () => {
  const report = run(["duplicates", "d.setu"], fakeIo({ "d.setu": DUPLICATES }));
  assert.equal(report.code, 0, report.stderr);
  assert.match(report.stdout, /duplicates: 1 finding\(s\) in 2 module-level function\(s\)/);
  assert.match(report.stdout, /same-body/);
  assert.match(report.stdout, /parse_b duplicates parse_a/);
  assert.equal(report.stderr, "");

  const clean = run(["duplicates", "c.setu"], fakeIo({ "c.setu": CLEAN }));
  assert.equal(clean.code, 0);
  assert.match(clean.stdout, /duplicates: 0 finding\(s\) in 1 module-level function\(s\)/);
});

test("cli: setuc duplicates is a usage error on a missing file and exits 1 on a broken one", () => {
  const missing = run(["duplicates", "nope.setu"], fakeIo({}));
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /setuc duplicates: cannot read 'nope\.setu'/);

  const noFile = run(["duplicates"], fakeIo({}));
  assert.equal(noFile.code, 2);
  assert.match(noFile.stderr, /setuc duplicates/);

  const broken = run(["duplicates", "b.setu"], fakeIo({ "b.setu": "fn broken( -> int {\n" }));
  assert.equal(broken.code, 1, "a file that does not check clean exits 1");
  assert.equal(broken.stdout, "");
});

test("cli: the usage names the duplicates command", () => {
  const help = run(["--help"], fakeIo({}));
  assert.equal(help.code, 0);
  assert.match(help.stdout, /setuc duplicates <file\.setu>/);
  assert.match(help.stdout, /duplicate-helper report/);
});
