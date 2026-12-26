/** Acceptance test — the formatter and CLI output contracts over the conformance corpus.
 *
 * The acceptance test is the one named `cli: formatter and output contracts`. It drives the real
 * command surface (`run`) and the real formatter over every `.setu` file of
 * `tests/fixtures/corpus/**` and pins the properties a user relies on:
 *
 *   1. the corpus: every file is either a clean module (lex and parse report no error) or a
 *      fixture that deliberately carries a syntax error, and both groups are non-empty;
 *   2. idempotence: for every clean file `fmt(fmt(x)) == fmt(x)`, the CLI's `fmt` prints exactly
 *      what `format()` returns, and the output parses with no error;
 *   3. meaning preservation: for every clean file the formatted source keeps every token (kind
 *      and spelling, in order), parses to the same tree, emits the same JavaScript and — compiled
 *      and run before and after on the JS target — prints the same bytes and exits the same way;
 *   4. the two unary/propagation juxtapositions: `print(- -8)` stays `print(- -8)` (never `--8`),
 *      and `print(x? ?)` never becomes `print(x??)`, which is the `??` operator;
 *   5. `--check` / `--write` exit codes: 0 when the file is already canonical, 1 when it is not
 *      (with a diff on stdout), `--write` rewrites once and is a no-op the second time;
 *   6. the machine formats: `check --format json` is a valid document whose summary counts its
 *      own diagnostics and whose exit code agrees with its error count, and `check --format
 *      sarif` is a SARIF 2.1.0 log with `runs[].results[]` whose rule ids are in
 *      `runs[].tool.driver.rules[]` and whose regions are complete.
 *
 * The tests after the acceptance test pin the two juxtaposition regressions on hand-written
 * sources, and record the decision about the two hand-written corpus fixtures that are not in
 * canonical form (`if06-if-expr-else`, `stc13-empty-struct`): they are valid inputs whose
 * formatting preserves meaning, so they are left as they are and the formatter is not changed.
 *
 * The compiled test runs from dist/tests/cli, so the corpus is three levels up.
 */
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { renderFormatDiff, run } from "../../src/cli.js";
import { compileToJs, runNodeModule } from "../../src/conformance/runner.js";
import { isCstNode, type CstLeaf, type CstNode } from "../../src/frontend/cst.js";
import { format } from "../../src/frontend/formatter.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const CORPUS = join(REPO_ROOT, "tests", "fixtures", "corpus");

/** Every `.setu` file under a directory, sorted, so the walk is deterministic. */
function setuFiles(directory: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) out.push(...setuFiles(path));
    else if (name.endsWith(".setu")) out.push(path);
  }
  return out;
}

/** The corpus files, each paired with its path relative to the corpus root. */
const FILES: readonly { readonly path: string; readonly rel: string }[] = setuFiles(CORPUS).map(
  (path) => ({ path, rel: path.slice(CORPUS.length + 1) }),
);

/** The error diagnostics of lexing and parsing a source. */
function syntaxErrors(source: string): number {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  return [...lexed.diagnostics, ...parsed.diagnostics].filter((d) => d.severity === "error").length;
}

/** The files whose lex and parse report no error: the ones the formatter formats. */
const CLEAN = FILES.filter((file) => syntaxErrors(readFileSync(file.path, "utf8")) === 0);

/** A tree with its layout taken out: node kinds and their children, tokens by kind and spelling.
 *  Newline tokens are the layout the formatter recomputes, so they are left out. */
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

/** Compile a source and run the JavaScript it emits, in a scratch directory of its own. */
function compileAndRun(source: string): {
  readonly code: string;
  readonly emitted: boolean;
  readonly stdout: string;
  readonly exitCode: number | null;
} {
  const compiled = compileToJs(source);
  if (!compiled.emitted) {
    return { code: compiled.code, emitted: false, stdout: "", exitCode: null };
  }
  const directory = mkdtempSync(join(tmpdir(), "setuc-contracts-"));
  try {
    const path = join(directory, "module.mjs");
    writeFileSync(path, compiled.code);
    const result = runNodeModule(path, {});
    return { code: compiled.code, emitted: true, stdout: result.stdout, exitCode: result.exitCode };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// ---- the acceptance test ----------------------------------------------------------------------

test("cli: formatter and output contracts", () => {
  // 1. The corpus: clean modules and syntax-error fixtures are both there.
  assert.ok(FILES.length >= 400, `the corpus is not empty (found ${FILES.length} files)`);
  assert.ok(CLEAN.length >= 250, `the clean part of the corpus is not empty (found ${CLEAN.length})`);
  assert.ok(CLEAN.length < FILES.length, "the corpus still carries syntax-error fixtures");
  for (const required of [
    "core/ari11-double-neg.setu",
    "core/if06-if-expr-else.setu",
    "core/stc13-empty-struct.setu",
  ]) {
    assert.ok(
      FILES.some((file) => file.rel === required),
      `the corpus holds ${required}`,
    );
  }

  // 2-4. Idempotence, the CLI's agreement with the formatter, and meaning preservation.
  for (const file of CLEAN) {
    const source = readFileSync(file.path, "utf8");
    const formatted = format(source);

    // Idempotence: format(format(x)) === format(x).
    assert.equal(format(formatted), formatted, `${file.rel}: formatting is idempotent`);

    // The formatted source is a clean module again.
    assert.equal(syntaxErrors(formatted), 0, `${file.rel}: the formatted output parses with no error`);

    // Every token survives, in order, with the same kind and spelling — the formatter is a
    // layout pass, it never adds, drops or respells a token.
    assert.deepEqual(
      tokensOf(formatted),
      tokensOf(source),
      `${file.rel}: formatting keeps every token, in order, with the same spelling`,
    );

    // parse(format(x)) is parse(x).
    assert.deepEqual(
      shape(parse(lex(formatted).tokens).tree),
      shape(parse(lex(source).tokens).tree),
      `${file.rel}: parse(format(x)) is the same tree as parse(x)`,
    );

    // `setuc fmt` prints exactly the formatter's output and exits 0, whatever the input was.
    const printed = run(["fmt", file.path]);
    assert.equal(printed.code, 0, `${file.rel}: setuc fmt exits 0 (${printed.stderr})`);
    assert.equal(printed.stderr, "", `${file.rel}: setuc fmt writes nothing to stderr`);
    assert.equal(printed.stdout, formatted, `${file.rel}: setuc fmt prints the canonical source`);

    // 5. `--check` exits 0 exactly when the file is already canonical, 1 when it is not.
    const checked = run(["fmt", file.path, "--check"]);
    if (formatted === source) {
      assert.equal(checked.code, 0, `${file.rel}: --check exits 0 on a formatted file`);
      assert.equal(checked.stdout, `setuc fmt: ${file.path}: ok (formatted)\n`);
      assert.equal(checked.stderr, "");
    } else {
      assert.equal(checked.code, 1, `${file.rel}: --check exits 1 on a file that is not formatted`);
      assert.notEqual(checked.stdout, "", `${file.rel}: --check shows the diff it exited 1 for`);
      assert.match(checked.stdout, /^--- .*\n\+\+\+ .* \(formatted\)\n@@ -\d+,\d+ \+\d+,\d+ @@$/m);
      assert.match(checked.stderr, /not formatted/);
    }

    // 3. Meaning preservation: the same JavaScript is emitted, and it prints the same bytes and
    // exits the same way before and after formatting.
    const before = compileAndRun(source);
    const after = compileAndRun(formatted);
    assert.equal(after.code, before.code, `${file.rel}: formatting does not change the emitted JS`);
    assert.equal(after.emitted, before.emitted, `${file.rel}: formatting does not change emission`);
    if (before.emitted) {
      assert.equal(after.stdout, before.stdout, `${file.rel}: formatting does not change stdout`);
      assert.equal(after.exitCode, before.exitCode, `${file.rel}: formatting does not change the exit code`);
    }
  }

  // 4. The `- -8` case: the two unary minuses stay apart, and the fixture is canonical.
  const doubleNeg = join(CORPUS, "core", "ari11-double-neg.setu");
  const doubleNegSource = readFileSync(doubleNeg, "utf8");
  assert.match(doubleNegSource, /^print\(- -8\)$/m);
  assert.match(format(doubleNegSource), /^print\(- -8\)$/m);
  assert.ok(!format(doubleNegSource).includes("--8"), "the formatter never writes `--8`");
  assert.equal(run(["fmt", doubleNeg, "--check"]).code, 0, "ari11-double-neg is canonical");

  // 5. `--write` rewrites an unformatted file once, and is a no-op the second time.
  const unformatted = join(CORPUS, "core", "if06-if-expr-else.setu");
  const unformattedSource = readFileSync(unformatted, "utf8");
  assert.notEqual(format(unformattedSource), unformattedSource, "the fixture starts unformatted");
  const directory = mkdtempSync(join(tmpdir(), "setuc-contracts-"));
  try {
    const copy = join(directory, "if06-if-expr-else.setu");
    copyFileSync(unformatted, copy);

    const wrote = run(["fmt", copy, "--write"]);
    assert.equal(wrote.code, 0, wrote.stderr);
    assert.equal(wrote.stdout, `setuc fmt: ${copy}: written\n`);
    assert.equal(readFileSync(copy, "utf8"), format(unformattedSource), "--write writes the canonical source");

    const again = run(["fmt", copy, "--write"]);
    assert.equal(again.code, 0, again.stderr);
    assert.equal(again.stdout, `setuc fmt: ${copy}: unchanged\n`);
    assert.equal(run(["fmt", copy, "--check"]).code, 0, "--check is 0 after --write");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  // 6. The machine formats: `check --format json` and `check --format sarif` over the corpus.
  for (const file of FILES) {
    const json = run(["check", file.path, "--format", "json"]);
    assert.ok(json.code === 0 || json.code === 1, `${file.rel}: check --format json exit ${json.code}`);
    assert.equal(json.stderr, "", `${file.rel}: check --format json writes nothing to stderr`);
    const document = JSON.parse(json.stdout) as {
      schemaVersion: number;
      tool: { name: string; version: string };
      diagnostics: { code: string; severity: string; location: { file: string; line: number } }[];
      summary: { total: number; error: number; warning: number; info: number };
    };
    assert.equal(document.schemaVersion, 1, `${file.rel}: json schemaVersion`);
    assert.equal(typeof document.tool?.name, "string", `${file.rel}: json tool name`);
    assert.ok(Array.isArray(document.diagnostics), `${file.rel}: json diagnostics is a list`);
    assert.equal(document.summary.total, document.diagnostics.length, `${file.rel}: json summary.total`);
    const errors = document.diagnostics.filter((d) => d.severity === "error").length;
    assert.equal(document.summary.error, errors, `${file.rel}: json summary.error`);
    for (const diagnostic of document.diagnostics) {
      assert.equal(typeof diagnostic.code, "string", `${file.rel}: a diagnostic has a code`);
      assert.equal(diagnostic.location.file, file.path, `${file.rel}: a diagnostic names its file`);
      assert.ok(diagnostic.location.line >= 1, `${file.rel}: a diagnostic has a line`);
    }
    assert.equal(
      json.code === 0,
      errors === 0,
      `${file.rel}: check exits 1 exactly when it reported an error`,
    );

    const sarif = run(["check", file.path, "--format", "sarif"]);
    assert.equal(sarif.code, json.code, `${file.rel}: json and sarif agree on the exit code`);
    const log = JSON.parse(sarif.stdout) as {
      $schema: string;
      version: string;
      runs: {
        tool: { driver: { name: string; version: string; rules: { id: string }[] } };
        results: {
          ruleId: string;
          level: string;
          locations: {
            physicalLocation: {
              artifactLocation: { uri: string };
              region: { startLine: number; startColumn: number };
            };
          }[];
        }[];
      }[];
    };
    assert.equal(log.version, "2.1.0", `${file.rel}: SARIF version`);
    assert.match(log.$schema, /sarif-2\.1\.0\.json$/, `${file.rel}: SARIF $schema`);
    assert.equal(log.runs.length, 1, `${file.rel}: SARIF has one run`);
    const run0 = log.runs[0];
    assert.ok(run0 !== undefined, `${file.rel}: SARIF has a run`);
    assert.equal(run0.tool.driver.name, "setuc", `${file.rel}: SARIF driver name`);
    assert.ok(Array.isArray(run0.tool.driver.rules), `${file.rel}: SARIF rules is a list`);
    assert.ok(Array.isArray(run0.results), `${file.rel}: SARIF results is a list`);
    assert.equal(
      run0.results.length,
      document.diagnostics.length,
      `${file.rel}: SARIF has one result per diagnostic`,
    );
    const ruleIds = new Set(run0.tool.driver.rules.map((rule) => rule.id));
    for (const result of run0.results) {
      assert.ok(ruleIds.has(result.ruleId), `${file.rel}: SARIF result '${result.ruleId}' has a rule`);
      assert.ok(
        result.level === "error" || result.level === "warning" || result.level === "note",
        `${file.rel}: SARIF level '${result.level}'`,
      );
      const location = result.locations[0]?.physicalLocation;
      assert.ok(location !== undefined, `${file.rel}: SARIF result has a physical location`);
      assert.equal(typeof location.artifactLocation.uri, "string", `${file.rel}: SARIF artifact uri`);
      assert.ok(location.region.startLine >= 1, `${file.rel}: SARIF startLine`);
      assert.ok(location.region.startColumn >= 1, `${file.rel}: SARIF startColumn`);
    }
  }
});

// ---- the juxtaposition regressions ------------------------------------------------------------

test("cli: fmt keeps two adjacent unary operators apart (regression: - -8 -> --8)", () => {
  /** Format a source, check the layout, and check the token stream and the tree are unchanged. */
  const same = (source: string, expected: string): void => {
    const formatted = format(source);
    assert.equal(formatted, expected);
    assert.deepEqual(tokensOf(formatted), tokensOf(source), `${JSON.stringify(source)}: tokens kept`);
    assert.deepEqual(
      shape(parse(lex(formatted).tokens).tree),
      shape(parse(lex(source).tokens).tree),
      `${JSON.stringify(source)}: same tree`,
    );
    assert.equal(format(formatted), formatted, `${JSON.stringify(source)}: idempotent`);
  };

  // The reported bug: `- -8` became `--8`.
  same("print(- -8)\n", "print(- -8)\n");
  // The same juxtaposition with the other prefix operators.
  same("print(+ +8)\n", "print(+ +8)\n");
  same("print(! !true)\n", "print(! !true)\n");
  same("print(- +8)\n", "print(- +8)\n");
  same("print(+ -8)\n", "print(+ -8)\n");
  same("print(- - -8)\n", "print(- - -8)\n");
  // A unary operator still glues to its own operand, and a binary minus still takes its spaces.
  same("print(- 8)\n", "print(-8)\n");
  same("print(! true)\n", "print(!true)\n");
  same("print(a - -b)\n", "print(a - -b)\n");
  same("print(-8)\n", "print(-8)\n");
});

test("cli: fmt never joins two `?` into the `??` operator", () => {
  // Two propagations `?` `?` are two tokens; written `??` they are the null-coalescing operator,
  // which is a different token and a parse error here.
  const sources = [
    "print(f(1)? ?)\n",
    "print(a? ?.b)\n",
    "let v = f(x)? ?\nprint(v)\n",
    "fn f(x: int?) -> int? ? {\n  x\n}\n",
  ];
  for (const source of sources) {
    assert.equal(syntaxErrors(source), 0, `${JSON.stringify(source)}: the source parses cleanly`);
    const formatted = format(source);
    assert.equal(formatted, source, `${JSON.stringify(source)}: the two propagations stay apart`);
    assert.ok(!formatted.includes("??"), `${JSON.stringify(source)}: no ?? operator is written`);
    assert.equal(syntaxErrors(formatted), 0, `${JSON.stringify(source)}: the output parses cleanly`);
    assert.deepEqual(tokensOf(formatted), tokensOf(source), `${JSON.stringify(source)}: tokens kept`);
  }
});

test("cli: --check shows a hunk for a file whose only defect is its final newline", () => {
  // A file whose lines are all canonical but whose last line has no newline: the line diff is
  // empty, so the hunk has to name the missing newline. Without it `--check` would exit 1 with
  // nothing on stdout to explain why.
  const file = join(CORPUS, "edge", "emp06-no-trailing-newline.setu");
  const source = readFileSync(file, "utf8");
  assert.ok(!source.endsWith("\n"), "the fixture ends without a newline");
  assert.equal(format(source), `${source}\n`, "the only defect is the missing final newline");

  const checked = run(["fmt", file, "--check"]);
  assert.equal(checked.code, 1);
  assert.equal(
    checked.stdout,
    [
      `--- ${file}`,
      `+++ ${file} (formatted)`,
      "@@ -3,1 +3,1 @@",
      "-print(1)",
      "\\ No newline at end of file",
      "+print(1)",
      "",
    ].join("\n"),
  );
  assert.match(checked.stderr, /not formatted/);

  // The same shape for a file that ends with a newline and would not: the marker follows the
  // line that loses it.
  assert.equal(
    renderFormatDiff("a.setu", "one\n", "one"),
    ["--- a.setu", "+++ a.setu (formatted)", "@@ -1,1 +1,1 @@", "-one", "+one", "\\ No newline at end of file", ""].join("\n"),
  );
  // Identical texts still have no diff at all.
  assert.equal(renderFormatDiff("a.setu", "one\n", "one\n"), "");
});

test("cli: the two hand-written corpus fixtures that are not canonical are valid inputs", () => {
  // `if06-if-expr-else` and `stc13-empty-struct` are hand-written and not in canonical form: the
  // formatter breaks the `print(if … { … } else { … })` group and collapses `struct Empty {}`.
  // Both formattings keep the tree and the emitted JavaScript, so this is the fixture and not
  // the formatter: the fixtures are left as they are.
  for (const rel of ["core/if06-if-expr-else.setu", "core/stc13-empty-struct.setu"]) {
    const path = join(CORPUS, rel);
    const source = readFileSync(path, "utf8");
    const formatted = format(source);
    assert.equal(syntaxErrors(source), 0, `${rel}: the fixture parses cleanly`);
    assert.notEqual(formatted, source, `${rel}: the fixture is not in canonical form`);
    assert.equal(format(formatted), formatted, `${rel}: formatting it is idempotent`);
    assert.deepEqual(tokensOf(formatted), tokensOf(source), `${rel}: formatting keeps every token`);
    assert.equal(
      compileToJs(formatted).code,
      compileToJs(source).code,
      `${rel}: formatting does not change the emitted JavaScript`,
    );
  }
});
