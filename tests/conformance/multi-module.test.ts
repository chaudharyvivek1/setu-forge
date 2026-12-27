// Backlog A-07b (audit/priority-backlog.md): the multi-module conformance corpus.
//
// A-07a made `import "path" as name` work end to end on the JavaScript target. This is the
// corpus that keeps it working: five small programs of two or three modules, each a directory
// under `tests/fixtures/corpus/modules/` holding an entry `main.setu`, the modules it imports,
// and `main.expected.json` in the same shape the single-file corpus uses
// (`src/conformance/corpus.ts`).
//
// The 200-case core corpus is single-file programs; a multi-module case cannot be one file, so
// it lives in a directory of its own and this runner reads it. The runner is the CLI itself
// (`run(["check", ...])`, `run(["run", ...])`), so the corpus exercises the path a user takes.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { run } from "../../src/cli.js";

/** The compiled test runs from dist/tests/conformance, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const CASES = join(here, "..", "..", "..", "tests", "fixtures", "corpus", "modules");

interface MultiModuleExpectation {
  readonly id: string;
  readonly kind: "run";
  readonly targets: readonly string[];
  readonly expectStdout: string;
  readonly expectExitCode: number;
  readonly expectDiagnostics: readonly string[];
}

/** The case directories, sorted, each with its expectation read from `main.expected.json`. */
function cases(): { id: string; directory: string; expected: MultiModuleExpectation }[] {
  return readdirSync(CASES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((id) => {
      const directory = join(CASES, id);
      const expectationFile = join(directory, "main.expected.json");
      assert.ok(existsSync(expectationFile), `${id} has main.expected.json`);
      const expected = JSON.parse(readFileSync(expectationFile, "utf8")) as MultiModuleExpectation;
      assert.equal(expected.id, id, `${id}: the expectation names its case`);
      return { id, directory, expected };
    });
}

test("conformance: the multi-module corpus has five cases", () => {
  const all = cases();
  assert.equal(all.length, 5, "five multi-module cases");
  for (const one of all) {
    assert.equal(one.expected.kind, "run");
    assert.deepEqual([...one.expected.targets], ["js"], `${one.id} is written for the js target`);
    assert.deepEqual([...one.expected.expectDiagnostics], []);
  }
});

test("conformance: every multi-module case checks clean and prints what it expects", () => {
  for (const { id, directory, expected } of cases()) {
    const main = join(directory, "main.setu");

    // 1. the compile is clean — no error diagnostic on the program of two or more modules.
    const checked = run(["check", main]);
    assert.equal(checked.code, 0, `${id}: check must be clean\n${checked.stdout}${checked.stderr}`);
    assert.match(checked.stdout, /ok \(0 diagnostics\)/, `${id}: check reports no diagnostics`);

    // 2. the program runs on the JavaScript target and prints exactly what the expectation says.
    const ran = run(["run", main]);
    assert.equal(ran.code, expected.expectExitCode, `${id}: exit code\n${ran.stderr}`);
    assert.equal(ran.stdout.trimEnd(), expected.expectStdout, `${id}: stdout`);
  }
});

test("conformance: a multi-module case really imports a second module", () => {
  // Every case has at least one module file beside the entry: without one, the case would be a
  // single-file program and would not exercise the import path at all.
  for (const { id, directory } of cases()) {
    const files = readdirSync(directory, { recursive: true, encoding: "utf8" }) as string[];
    const modules = files.filter((name) => name.endsWith(".setu") && name !== "main.setu");
    assert.ok(modules.length >= 1, `${id} has at least one imported module`);
    const entry = readFileSync(join(directory, "main.setu"), "utf8");
    assert.match(entry, /^import "/m, `${id}: the entry imports a module`);
  }
});
