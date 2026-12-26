// Backlog A-05 and A-04 (audit/priority-backlog.md).
//
// A-05: `setuc build --target` accepted three targets (js, py, ts) while the compiler has 17
// emitters — 11 of them compiled and run in CI. Now every emitter is a target.
// A-04: the npm tarball shipped `ops/` (the work-package ledger) and `agents/` (the fleet
// registry); the package now carries only the compiler.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { run, TARGETS, USAGE } from "../../src/cli.js";
import { BUILD_TARGETS } from "../../src/build/targets.js";

/** The compiled test runs from dist/tests/cli, so package.json is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(readFileSync(join(here, "..", "..", "..", "package.json"), "utf8")) as {
  files: string[];
};

const JAVA_SOURCE = readFileSync(
  join(here, "..", "..", "..", "tests", "fixtures", "java", "01-arithmetic.setu"),
  "utf8",
);


/** The smallest CliIo a `build` run needs: the file map, no writes, no node run. */
function fakeIo(files: Readonly<Record<string, string>>) {
  return {
    readFile(path: string): string {
      const source = files[path];
      if (source === undefined) throw new Error(`ENOENT: no such file '${path}'`);
      return source;
    },
    writeFile(): void {},
    makeTempDir(): string {
      return "/tmp/setuc-targets-fake";
    },
    removeDir(): void {},
    runNode(): { stdout: string; stderr: string; exitCode: number; timedOut: boolean; error: null } {
      return { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null };
    },
  };
}

const EMITTERS = [
  "js",
  "py",
  "ts",
  "java",
  "go",
  "rust",
  "cs",
  "cpp",
  "swift",
  "kotlin",
  "wasm",
  "sql",
  "php",
  "ruby",
  "lua",
  "dart",
  "zig",
];

test("cli: every emitter is a build target", () => {
  assert.deepEqual([...TARGETS], EMITTERS, "the CLI accepts every emitter");
  assert.deepEqual([...BUILD_TARGETS], EMITTERS, "the driver emits every emitter");
  for (const target of EMITTERS) {
    assert.ok(USAGE.includes(target), `the usage names ${target}`);
  }

  // A non-js target builds: `--target java` emits Java and says so.
  const io = fakeIo({ "arith.setu": JAVA_SOURCE });
  const built = run(["build", "arith.setu", "--target", "java"], io);
  assert.notEqual(built.code, 2, "java is a known target, not a usage error");
  assert.ok(!built.stderr.includes("unknown target"), built.stderr);

  // An unknown target is still a usage error.
  const bad = run(["build", "arith.setu", "--target", "cobol"], io);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /unknown target 'cobol'/);
});

test("cli: the npm package carries the compiler, not the ledger or the registry", () => {
  assert.ok(packageJson.files.includes("dist/src"), "the compiled compiler is shipped");
  assert.ok(packageJson.files.includes("grammar"), "the grammar file is shipped");
  assert.ok(!packageJson.files.includes("ops"), "the work-package ledger is not shipped");
  assert.ok(!packageJson.files.includes("agents"), "the fleet registry is not shipped");
});
