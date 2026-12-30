// `setuc conformance <corpus-directory>` — the multi-target conformance runner behind a command.
//
// The runner (`src/conformance/multi-target.ts`) was a library: js and py run the corpus,
// ts is compile-only, any other target is skipped with a reason. This command prints the report
// per target — cases, ran, passed, failed, skipped and why — as text or as one JSON document.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { run } from "../../src/cli.js";

const io = {
  readFile(): string {
    throw new Error("conformance must not use CliIo.readFile");
  },
  writeFile(): void {},
  makeTempDir(): string {
    return "/tmp/setuc-conformance-fake";
  },
  removeDir(): void {},
  runNode(): { stdout: string; stderr: string; exitCode: number; timedOut: boolean; error: null } {
    return { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null };
  },
};

function withCorpus(body: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "setu-conformance-cmd-"));
  writeFileSync(join(directory, "a1.setu"), "print(1 + 2)\n", "utf8");
  writeFileSync(
    join(directory, "a1.expected.json"),
    JSON.stringify({ id: "a1", kind: "run", targets: ["js"], expectStdout: "3", expectExitCode: 0, expectDiagnostics: [] }),
    "utf8",
  );
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("conformance: the CLI runs a corpus on js and prints the per-target report", () => {
  withCorpus((directory) => {
    const result = run(["conformance", directory, "--targets", "js"], io);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /target js\s+run\s+1 case: 1 ran, 1 passed, 0 failed, 0 skipped/);
    assert.equal(result.stderr, "");
  });
});

test("conformance: --format json prints the report document, with the mode per target", () => {
  withCorpus((directory) => {
    const result = run(["conformance", directory, "--targets", "js,ts", "--format", "json"], io);
    assert.equal(result.code, 0);
    const report = JSON.parse(result.stdout) as {
      targets: { target: string; mode: string; passed: number; skipped: number }[];
    };
    assert.deepEqual(report.targets.map((t) => t.target), ["js", "ts"]);
    assert.equal(report.targets[0]?.mode, "run");
    assert.equal(report.targets[0]?.passed, 1);
    assert.equal(report.targets[1]?.mode, "compile-only");
    assert.equal(report.targets[1]?.skipped, 1, "a compile-only target never counts as a pass");
  });
});

test("conformance: a bad invocation exits 2 with a message", () => {
  assert.equal(run(["conformance"], io).code, 2);
  assert.match(run(["conformance"], io).stderr, /expected one <corpus-directory>/);

  withCorpus((directory) => {
    const badFormat = run(["conformance", directory, "--format", "yaml"], io);
    assert.equal(badFormat.code, 2);
    assert.match(badFormat.stderr, /unknown format 'yaml'/);

    const noTargets = run(["conformance", directory, "--targets", ","], io);
    assert.equal(noTargets.code, 2);
    assert.match(noTargets.stderr, /names no target/);

    // A corpus directory that does not exist is a report issue, not a usage error: the runner
    // reports it and the command exits 1.
    const missing = run(["conformance", join(directory, "nope")], io);
    assert.equal(missing.code, 1);
    assert.match(missing.stdout, /ISSUE .*cannot read the corpus directory/);
  });
});
