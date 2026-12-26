/** WP-047 — the `setuc` command surface, driven through `run(argv, io)` with no disk and no
 *  process.
 *
 * These are the unit tests of the CLI contract: the global flags, the usage errors of every
 * command, the option parsing, and the fact that `run` is a pure function of argv and the `CliIo`
 * it is handed. The end-to-end tests over the real filesystem and the real node binary live in
 * `tests/cli-commands.test.ts`; the fixtures both use are in `tests/fixtures/cli/`.
 *
 * Plan: WP-047 (CLI: check, build, run, doc).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DIAGNOSTIC_FORMATS,
  RUN_TIMEOUT_MS,
  SETUC_VERSION,
  TARGETS,
  USAGE,
  run,
  type CliIo,
  type NodeRunResult,
} from "../src/cli.js";

/** The compiled test runs from dist/tests, so the fixtures are two levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "tests", "fixtures", "cli");

const GOOD_SOURCE = readFileSync(join(FIXTURES, "good.setu"), "utf8");
const BAD_SOURCE = readFileSync(join(FIXTURES, "bad.setu"), "utf8");
const SYNTAX_SOURCE = readFileSync(join(FIXTURES, "syntax-error.setu"), "utf8");
const FUNCTIONS_SOURCE = readFileSync(join(FIXTURES, "functions.setu"), "utf8");

/** A fake world: one file, one recorded write, one recorded node run. */
interface FakeIo extends CliIo {
  readonly written: Map<string, string>;
  readonly removed: string[];
  readonly ran: string[];
}

function fakeIo(
  files: Readonly<Record<string, string>>,
  nodeResult: NodeRunResult = { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null },
): FakeIo {
  const written = new Map<string, string>();
  const removed: string[] = [];
  const ran: string[] = [];
  return {
    written,
    removed,
    ran,
    readFile(path: string): string {
      const source = files[path];
      if (source === undefined) throw new Error(`ENOENT: no such file '${path}'`);
      return source;
    },
    writeFile(path: string, content: string): void {
      written.set(path, content);
    },
    makeTempDir(): string {
      return "/tmp/setuc-run-fake";
    },
    removeDir(path: string): void {
      removed.push(path);
    },
    runNode(modulePath: string): NodeRunResult {
      ran.push(modulePath);
      return nodeResult;
    },
  };
}

const GOOD_FILE = "good.setu";
const GOOD_FILES = { [GOOD_FILE]: GOOD_SOURCE };
const FUNCTIONS_FILES = { "functions.setu": FUNCTIONS_SOURCE };
const TRAIT_FILES = {
  "trait.setu": "trait Show {\n  fn show(self: Self) -> int\n}\n\npub fn main() -> int {\n  0\n}\n",
};

// ---- the global flags -------------------------------------------------------------------------

test("--version prints the version", () => {
  const r = run(["--version"], fakeIo({}));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, `setuc ${SETUC_VERSION}\n`);
  assert.equal(r.stderr, "");
});

test("-v is --version", () => {
  assert.equal(run(["-v"], fakeIo({})).stdout, `setuc ${SETUC_VERSION}\n`);
});

test("--help prints the usage", () => {
  const r = run(["--help"], fakeIo({}));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, USAGE);
  assert.equal(r.stderr, "");
});

test("no arguments prints the usage", () => {
  const r = run([], fakeIo({}));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, USAGE);
});

test("the usage names every command and every target", () => {
  for (const word of ["check", "build", "run", "explain", ...TARGETS, ...DIAGNOSTIC_FORMATS]) {
    assert.ok(USAGE.includes(word), `usage must mention ${word}`);
  }
});

test("an unknown command is an error", () => {
  const r = run(["frobnicate"], fakeIo({}));
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /unknown command/);
});

test("--help after a command prints the usage and does not run it", () => {
  for (const cmd of ["check", "build", "run", "explain"]) {
    const r = run([cmd, "--help"], fakeIo({}));
    assert.equal(r.code, 0);
    assert.equal(r.stdout, USAGE);
  }
});

// ---- usage errors, one per command ------------------------------------------------------------

test("every command without a file is an error", () => {
  for (const cmd of ["check", "build", "run", "explain"]) {
    const r = run([cmd], fakeIo({}));
    assert.equal(r.code, 2, `${cmd} must exit 2 without a file`);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, new RegExp(`setuc ${cmd}: missing <file>`));
  }
});

test("a second file is an error", () => {
  const r = run(["check", GOOD_FILE, "other.setu"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unexpected argument 'other\.setu'/);
});

test("an unknown option is an error", () => {
  const r = run(["check", GOOD_FILE, "--colour"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown option '--colour'/);
});

test("an option without its value is an error", () => {
  const r = run(["check", GOOD_FILE, "--format"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /option '--format' needs a value/);
});

test("an unknown --format is an error", () => {
  const r = run(["check", GOOD_FILE, "--format", "yaml"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown format 'yaml'/);
});

test("build without --target is an error", () => {
  const r = run(["build", GOOD_FILE], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /missing --target/);
});

test("build with an unknown --target is an error", () => {
  // rust is a target since audit backlog A-05 (every emitter); cobol is not one.
  const r = run(["build", GOOD_FILE, "--target", "cobol"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown target 'cobol'/);
});

test("a file that cannot be read is a usage error", () => {
  const r = run(["check", "missing.setu"], fakeIo({}));
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /setuc check: cannot read 'missing\.setu'/);
});

// ---- check ------------------------------------------------------------------------------------

test("check on a clean file exits 0 and says so", () => {
  const r = run(["check", GOOD_FILE], fakeIo(GOOD_FILES));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, `setuc check: ${GOOD_FILE}: ok (0 diagnostics)\n`);
  assert.equal(r.stderr, "");
});

test("check on a type error exits 1 with the text renderer", () => {
  const r = run(["check", "bad.setu"], fakeIo({ "bad.setu": BAD_SOURCE }));
  assert.equal(r.code, 1);
  assert.match(r.stdout, /bad\.setu:3:3: error\[E4003\]: Type mismatch in return/);
  assert.match(r.stdout, /cause: /);
  assert.match(r.stdout, /fix: /);
  assert.equal(r.stderr, "");
});

test("check on a syntax error exits 1 with the parser's code", () => {
  const r = run(["check", "syntax.setu"], fakeIo({ "syntax.setu": SYNTAX_SOURCE }));
  assert.equal(r.code, 1);
  assert.match(r.stdout, /error\[E2004\]/);
});

test("check --format json prints the diagnostic document", () => {
  const r = run(["check", "bad.setu", "--format", "json"], fakeIo({ "bad.setu": BAD_SOURCE }));
  assert.equal(r.code, 1);
  const document = JSON.parse(r.stdout) as {
    schemaVersion: number;
    tool: { name: string; version: string };
    diagnostics: { code: string; severity: string; location: { file: string } }[];
    summary: { total: number; error: number };
  };
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.tool.name, "setuc");
  assert.equal(document.tool.version, SETUC_VERSION);
  assert.equal(document.diagnostics.length, 1);
  assert.equal(document.diagnostics[0]?.code, "E4003");
  assert.equal(document.diagnostics[0]?.location.file, "bad.setu");
  assert.deepEqual(document.summary, { total: 1, error: 1, warning: 0, info: 0 });
});

test("check --format sarif prints a SARIF 2.1.0 log", () => {
  const r = run(["check", "bad.setu", "--format", "sarif"], fakeIo({ "bad.setu": BAD_SOURCE }));
  assert.equal(r.code, 1);
  const log = JSON.parse(r.stdout) as {
    version: string;
    runs: { tool: { driver: { name: string; rules: { id: string }[] } }; results: { ruleId: string }[] }[];
  };
  assert.equal(log.version, "2.1.0");
  assert.equal(log.runs[0]?.tool.driver.name, "setuc");
  assert.deepEqual(log.runs[0]?.tool.driver.rules.map((rule) => rule.id), ["E4003"]);
  assert.deepEqual(log.runs[0]?.results.map((result) => result.ruleId), ["E4003"]);
});

test("check --format json on a clean file is an empty document and exits 0", () => {
  const r = run(["check", GOOD_FILE, "--format", "json"], fakeIo(GOOD_FILES));
  assert.equal(r.code, 0);
  const document = JSON.parse(r.stdout) as { diagnostics: unknown[]; summary: { total: number } };
  assert.equal(document.diagnostics.length, 0);
  assert.equal(document.summary.total, 0);
});

test("--format accepts both spellings of the value", () => {
  const files = { "bad.setu": BAD_SOURCE };
  const spaced = run(["check", "bad.setu", "--format", "json"], fakeIo(files));
  const joined = run(["check", "bad.setu", "--format=json"], fakeIo(files));
  assert.equal(spaced.stdout, joined.stdout);
  assert.equal(joined.code, 1);
});

// ---- build ------------------------------------------------------------------------------------

test("build --target js prints the JavaScript and the summary on stderr", () => {
  const io = fakeIo(GOOD_FILES);
  const r = run(["build", GOOD_FILE, "--target", "js"], io);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /function add\(a, b\) \{/);
  assert.match(r.stdout, /print\(add\(2, 3\)\);/);
  assert.match(r.stderr, /setuc build: js -> stdout \(0 diagnostics: 0 errors, 0 warnings\)/);
  assert.equal(io.written.size, 0);
});

test("build --target py emits Python", () => {
  const r = run(["build", "functions.setu", "--target", "py"], fakeIo(FUNCTIONS_FILES));
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^def add\(a, b\):/m);
  assert.match(r.stdout, /^print\(twice\(base\)\)$/m);
  assert.match(r.stderr, /setuc build: py -> stdout \(0 diagnostics/);
});

test("build --target ts emits TypeScript", () => {
  const r = run(["build", "functions.setu", "--target", "ts"], fakeIo(FUNCTIONS_FILES));
  assert.equal(r.code, 0);
  assert.match(r.stdout, /function add\(a: number, b: number\): number/);
  assert.match(r.stderr, /setuc build: ts -> stdout \(0 diagnostics/);
});

test("build exits 1 when the backend cannot emit a declaration", () => {
  // The Python backend emits functions, constants, structs and enums, but not a trait — E8971
  // is an emission error, which blocks the output.
  const r = run(["build", "trait.setu", "--target", "py"], fakeIo(TRAIT_FILES));
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E8971\]: Declaration not emitted by the Python backend yet/);
  assert.match(r.stderr, /no py output written/);
});

test("build --out writes the module and prints one summary line on stdout", () => {
  const io = fakeIo(GOOD_FILES);
  const r = run(["build", GOOD_FILE, "--target", "js", "--out", "out/good.mjs"], io);
  assert.equal(r.code, 0);
  assert.match(io.written.get("out/good.mjs") ?? "", /function add\(a, b\) \{/);
  assert.equal(r.stdout, "setuc build: js -> out/good.mjs (0 diagnostics: 0 errors, 0 warnings)\n");
  assert.equal(r.stderr, "");
});

test("build with a syntax error emits nothing and exits 1", () => {
  const io = fakeIo({ "syntax.setu": SYNTAX_SOURCE });
  const r = run(["build", "syntax.setu", "--target", "js"], io);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E2004\]/);
  assert.match(r.stderr, /no js output written/);
});

test("build with a type error still emits, and the summary counts it", () => {
  const io = fakeIo({ "bad.setu": BAD_SOURCE });
  const r = run(["build", "bad.setu", "--target", "js"], io);
  assert.equal(r.code, 0);
  assert.match(r.stderr, /error\[E4003\]/);
  assert.match(r.stderr, /\(1 diagnostics: 1 errors, 0 warnings\)/);
  assert.ok(r.stdout.length > 0, "the module is still emitted");
});

// ---- run --------------------------------------------------------------------------------------

test("run builds JavaScript, runs it and forwards the exit code", () => {
  const io = fakeIo(GOOD_FILES, {
    stdout: "5\n84\n",
    stderr: "",
    exitCode: 0,
    timedOut: false,
    error: null,
  });
  const r = run(["run", GOOD_FILE], io);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "5\n84\n");
  assert.equal(r.stderr, "");
  assert.deepEqual(io.ran, ["/tmp/setuc-run-fake/module.mjs"]);
  assert.match(io.written.get("/tmp/setuc-run-fake/module.mjs") ?? "", /function add\(a, b\) \{/);
  assert.deepEqual(io.removed, ["/tmp/setuc-run-fake"]);
});

test("run forwards a non-zero exit code and the program's stderr", () => {
  const io = fakeIo(GOOD_FILES, {
    stdout: "",
    stderr: "boom\n",
    exitCode: 3,
    timedOut: false,
    error: null,
  });
  const r = run(["run", GOOD_FILE], io);
  assert.equal(r.code, 3);
  assert.equal(r.stderr, "boom\n");
  assert.deepEqual(io.removed, ["/tmp/setuc-run-fake"], "the temporary directory is removed");
});

test("run stops at the timeout", () => {
  const io = fakeIo(GOOD_FILES, {
    stdout: "",
    stderr: "",
    exitCode: null,
    timedOut: true,
    error: "ETIMEDOUT",
  });
  const r = run(["run", GOOD_FILE], io);
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`ran past ${RUN_TIMEOUT_MS} ms`));
  assert.deepEqual(io.removed, ["/tmp/setuc-run-fake"]);
});

test("run of a file that does not compile does not spawn node", () => {
  const io = fakeIo({ "syntax.setu": SYNTAX_SOURCE });
  const r = run(["run", "syntax.setu"], io);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E2004\]/);
  assert.match(r.stderr, /the program was not run/);
  assert.deepEqual(io.ran, []);
  assert.deepEqual(io.removed, []);
});

// ---- explain ----------------------------------------------------------------------------------

test("explain prints the module description as JSON", () => {
  const r = run(["explain", GOOD_FILE], fakeIo(GOOD_FILES));
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "");
  const description = JSON.parse(r.stdout) as {
    schemaVersion: number;
    tool: { name: string; version: string };
    file: string;
    module: string | null;
    items: { kind: string; name?: string }[];
    diagnostics: number;
  };
  assert.equal(description.schemaVersion, 1);
  assert.equal(description.tool.version, SETUC_VERSION);
  assert.equal(description.file, GOOD_FILE);
  assert.equal(description.module, "demo");
  assert.equal(description.diagnostics, 0);
  assert.deepEqual(
    description.items.map((item) => `${item.kind}:${item.name ?? ""}`),
    ["module:demo", "const:answer", "struct:Point", "enum:Shape", "fn:add", "fn:double", "stmt:", "stmt:"],
  );
});

test("explain prints no description for a file with an error", () => {
  const r = run(["explain", "bad.setu"], fakeIo({ "bad.setu": BAD_SOURCE }));
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /error\[E4003\]/);
});

// ---- purity -----------------------------------------------------------------------------------

test("run is a pure function of argv and io", () => {
  const first = run(["check", GOOD_FILE, "--format", "json"], fakeIo(GOOD_FILES));
  const second = run(["check", GOOD_FILE, "--format", "json"], fakeIo(GOOD_FILES));
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first).sort(), ["code", "stderr", "stdout"]);
});

test("two runs of explain over one source give the same document", () => {
  const first = run(["explain", GOOD_FILE], fakeIo(GOOD_FILES));
  const second = run(["explain", GOOD_FILE], fakeIo(GOOD_FILES));
  assert.equal(first.stdout, second.stdout);
});
