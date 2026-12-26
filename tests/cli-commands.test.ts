/** WP-047 acceptance — `setuc check`, `build`, `run` and `explain` over the real world.
 *
 * Where `tests/cli.test.ts` drives the command surface through a fake `CliIo`, these tests use
 * the default one: the real filesystem and the real node binary, over the fixtures in
 * `tests/fixtures/cli/`. The acceptance test `cli: check, build, run, doc` is the one the work
 * package page names: check on a good file exits 0, on a bad file exits 1 with a diagnostic;
 * build --target js prints JavaScript; run prints the program's output; explain prints JSON.
 *
 * Plan: WP-047 (CLI: check, build, run, doc).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SETUC_VERSION, USAGE, run } from "../src/cli.js";

/** The compiled test runs from dist/tests, so the fixtures are two levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "cli");

const GOOD = join(FIXTURES, "good.setu");
const BAD = join(FIXTURES, "bad.setu");
const SYNTAX = join(FIXTURES, "syntax-error.setu");
const FUNCTIONS = join(FIXTURES, "functions.setu");

/** What `tests/fixtures/cli/good.setu` prints, one line per `print`. */
const GOOD_OUTPUT = "5\n84\n";

test("cli: check, build, run, doc", () => {
  // check on a good file exits 0.
  const clean = run(["check", GOOD]);
  assert.equal(clean.code, 0, clean.stderr);
  assert.equal(clean.stdout, `setuc check: ${GOOD}: ok (0 diagnostics)\n`);

  // check on a bad file exits 1 with a diagnostic.
  const broken = run(["check", BAD]);
  assert.equal(broken.code, 1);
  assert.match(broken.stdout, /error\[E4003\]: Type mismatch in return/);
  assert.match(broken.stdout, /cause: The returned expression does not match the declared return type\./);
  assert.equal(broken.stderr, "");

  // build --target js prints JavaScript.
  const built = run(["build", GOOD, "--target", "js"]);
  assert.equal(built.code, 0, built.stderr);
  assert.match(built.stdout, /function add\(a, b\) \{/);
  assert.match(built.stdout, /return a \+ b;/);
  assert.match(built.stdout, /print\(double\(answer\)\);/);
  assert.match(built.stderr, /setuc build: js -> stdout \(0 diagnostics: 0 errors, 0 warnings\)/);

  // run prints the program's output.
  const ran = run(["run", GOOD]);
  assert.equal(ran.code, 0, ran.stderr);
  assert.equal(ran.stdout, GOOD_OUTPUT);
  assert.equal(ran.stderr, "");

  // explain prints JSON.
  const explained = run(["explain", GOOD]);
  assert.equal(explained.code, 0, explained.stderr);
  const description = JSON.parse(explained.stdout) as {
    schemaVersion: number;
    module: string | null;
    items: { kind: string; name?: string; signature?: string }[];
  };
  assert.equal(description.schemaVersion, 1);
  assert.equal(description.module, "demo");
  assert.deepEqual(
    description.items.map((item) => item.kind),
    ["module", "const", "struct", "enum", "fn", "fn", "stmt", "stmt"],
  );
  assert.equal(
    description.items.find((item) => item.name === "add")?.signature,
    "fn add(a: int, b: int) -> int",
  );
});

test("cli: --version and --help run from the command surface", () => {
  const version = run(["--version"]);
  assert.equal(version.code, 0);
  assert.equal(version.stdout, `setuc ${SETUC_VERSION}\n`);

  const help = run(["--help"]);
  assert.equal(help.code, 0);
  assert.equal(help.stdout, USAGE);
});

test("cli: check reports a parser diagnostic for a missing brace", () => {
  const r = run(["check", SYNTAX]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /syntax-error\.setu:2:20: error\[E2004\]: Missing closing brace/);
  assert.match(r.stdout, /  cause: /);
  assert.match(r.stdout, /  fix: /);
});

test("cli: check --format json and --format sarif are valid machine documents", () => {
  const json = run(["check", BAD, "--format", "json"]);
  assert.equal(json.code, 1);
  const document = JSON.parse(json.stdout) as {
    schemaVersion: number;
    diagnostics: { code: string; severity: string; location: { file: string; line: number } }[];
    summary: { total: number; error: number; warning: number; info: number };
  };
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.diagnostics.length, 1);
  assert.equal(document.diagnostics[0]?.code, "E4003");
  assert.equal(document.diagnostics[0]?.location.file, BAD);
  assert.equal(document.diagnostics[0]?.location.line, 3);
  assert.equal(document.summary.error, 1);

  const sarif = run(["check", BAD, "--format", "sarif"]);
  assert.equal(sarif.code, 1);
  const log = JSON.parse(sarif.stdout) as {
    $schema: string;
    version: string;
    runs: { results: { ruleId: string; level: string }[] }[];
  };
  assert.equal(log.version, "2.1.0");
  assert.match(log.$schema, /sarif-2\.1\.0\.json$/);
  assert.equal(log.runs[0]?.results.length, 1);
  assert.equal(log.runs[0]?.results[0]?.ruleId, "E4003");
  assert.equal(log.runs[0]?.results[0]?.level, "error");

  // A clean file is an empty document in both formats and still exits 0.
  const cleanJson = run(["check", GOOD, "--format", "json"]);
  assert.equal(cleanJson.code, 0);
  assert.deepEqual((JSON.parse(cleanJson.stdout) as { diagnostics: unknown[] }).diagnostics, []);
  const cleanSarif = run(["check", GOOD, "--format", "sarif"]);
  assert.equal(cleanSarif.code, 0);
  assert.deepEqual(
    (JSON.parse(cleanSarif.stdout) as { runs: { results: unknown[] }[] }).runs[0]?.results,
    [],
  );
});

test("cli: check runs the effect check as well as the type check", () => {
  // The effect check (E50xx) is the last pass of `check`; a function whose declared effects do
  // not match its body is reported through the same diagnostic stream.
  const directory = mkdtempSync(join(tmpdir(), "setuc-cli-"));
  try {
    const path = join(directory, "effect.setu");
    writeFileSync(
      path,
      "effect Log\n\nfn write(x: int) -> int effect[Log] {\n  x\n}\n\nfn caller() -> int {\n  write(1)\n}\n",
      "utf8",
    );
    const r = run(["check", path]);
    assert.equal(r.code, 1, "an undeclared effect must be reported");
    assert.match(r.stdout, /error\[E500[0-9]\]/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("cli: build --out writes the module and prints one summary line", () => {
  const directory = mkdtempSync(join(tmpdir(), "setuc-cli-"));
  try {
    const out = join(directory, "nested", "good.mjs");
    const r = run(["build", GOOD, "--target", "js", "--out", out]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `setuc build: js -> ${out} (0 diagnostics: 0 errors, 0 warnings)\n`);
    assert.equal(r.stderr, "");
    const written = readFileSync(out, "utf8");
    assert.match(written, /function add\(a, b\) \{/);

    // The file the CLI wrote is a module node can run.
    const nodeRun = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(nodeRun.status, 0, nodeRun.stderr);
    assert.equal(nodeRun.stdout, GOOD_OUTPUT);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("cli: build emits all three targets for a module every backend can lower", () => {
  const js = run(["build", FUNCTIONS, "--target", "js"]);
  assert.equal(js.code, 0, js.stderr);
  assert.match(js.stdout, /function add\(a, b\) \{/);

  const py = run(["build", FUNCTIONS, "--target", "py"]);
  assert.equal(py.code, 0, py.stderr);
  assert.match(py.stdout, /^def add\(a, b\):/m);

  const ts = run(["build", FUNCTIONS, "--target", "ts"]);
  assert.equal(ts.code, 0, ts.stderr);
  assert.match(ts.stdout, /function add\(a: number, b: number\): number/);

  // Every one of them ends with the module initialiser that prints the result.
  for (const built of [js, py, ts]) {
    assert.match(built.stdout, /twice\(base\)/);
  }
});

test("cli: build reports a backend diagnostic and writes nothing", () => {
  const directory = mkdtempSync(join(tmpdir(), "setuc-cli-"));
  try {
    // A trait is a declaration the Python backend still cannot emit (E8971).
    const source = join(directory, "trait.setu");
    writeFileSync(
      source,
      "trait Show {\n  fn show(self: Self) -> int\n}\n\npub fn main() -> int {\n  0\n}\n",
      "utf8",
    );
    const out = join(directory, "trait.py");
    const r = run(["build", source, "--target", "py", "--out", out]);
    assert.equal(r.code, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /error\[E8971\]: Declaration not emitted by the Python backend yet/);
    assert.match(r.stderr, /no py output written/);
    assert.throws(() => readFileSync(out, "utf8"), "the output file must not exist");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("cli: build of a file with a syntax error exits 1 and prints the parser diagnostic", () => {
  const r = run(["build", SYNTAX, "--target", "js"]);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E2004\]: Missing closing brace/);
  assert.match(r.stderr, /no js output written/);
});

test("cli: run forwards the program's exit code", () => {
  const directory = mkdtempSync(join(tmpdir(), "setuc-cli-"));
  try {
    const path = join(directory, "panic.setu");
    writeFileSync(path, 'print(1)\npanic("boom")\n', "utf8");
    const r = run(["run", path]);
    assert.notEqual(r.code, 0, "a program that panics must not exit 0");
    assert.equal(r.stdout, "1\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("cli: run of a file that does not compile exits 1 without running it", () => {
  const r = run(["run", SYNTAX]);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E2004\]/);
  assert.match(r.stderr, /the program was not run/);
});

test("cli: explain describes every kind of item the fixture declares", () => {
  const r = run(["explain", GOOD]);
  assert.equal(r.code, 0, r.stderr);
  const description = JSON.parse(r.stdout) as {
    tool: { name: string; version: string };
    file: string;
    diagnostics: number;
    items: {
      kind: string;
      name?: string;
      exported?: boolean;
      signature?: string;
      fields?: string[];
      variants?: string[];
      text?: string;
      line?: number;
    }[];
  };
  assert.equal(description.tool.name, "setuc");
  assert.equal(description.tool.version, SETUC_VERSION);
  assert.equal(description.file, GOOD);
  assert.equal(description.diagnostics, 0);

  const byName = new Map(description.items.map((item) => [item.name ?? "", item]));
  assert.deepEqual(byName.get("Point")?.fields, ["x: int", "y: int"]);
  assert.deepEqual(byName.get("Shape")?.variants, ["Dot", "Line"]);
  assert.equal(byName.get("add")?.exported, true);
  assert.equal(byName.get("add")?.signature, "fn add(a: int, b: int) -> int");
  assert.equal(byName.get("double")?.exported, false);
  const statements = description.items.filter((item) => item.kind === "stmt");
  assert.deepEqual(
    statements.map((item) => item.text),
    ["print(add(2, 3))", "print(double(answer))"],
  );
  for (const item of description.items) {
    assert.equal(typeof item.line, "number", `every item carries its line: ${JSON.stringify(item)}`);
  }
});

test("cli: explain of a file with an error prints the diagnostics instead", () => {
  const r = run(["explain", BAD]);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E4003\]/);
});

test("cli: the dist/src/cli.js bin entry runs on its own", () => {
  const entry = join(REPO_ROOT, "dist", "src", "cli.js");
  const version = spawnSync(process.execPath, [entry, "--version"], { encoding: "utf8" });
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout, `setuc ${SETUC_VERSION}\n`);

  const checked = spawnSync(process.execPath, [entry, "check", GOOD], { encoding: "utf8" });
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /ok \(0 diagnostics\)/);

  const failed = spawnSync(process.execPath, [entry, "check", BAD], { encoding: "utf8" });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /error\[E4003\]/);
});

test("cli: the dist/src/main.js entry prints the same output", () => {
  const entry = join(REPO_ROOT, "dist", "src", "main.js");
  const result = spawnSync(process.execPath, [entry, "run", GOOD], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, GOOD_OUTPUT);
});

test("cli: two invocations over the same file give the same output", () => {
  for (const argv of [
    ["check", BAD],
    ["check", BAD, "--format", "json"],
    ["build", GOOD, "--target", "js"],
    ["explain", GOOD],
  ]) {
    assert.deepEqual(run(argv), run(argv), `same argv, same result: ${argv.join(" ")}`);
  }
});
