// Backlog A-02 and A-03 (audit/priority-backlog.md).
//
// A-02: the front end has one driver. `src/cli.ts` used to repeat the six steps of
// `src/build/pipeline.ts:runFrontEnd` twice (in `analyzeSource` and in `emitSource`), so a pass
// added to one was missing from the other — the exhaustiveness checker was wired into
// `analyzeSource` only (A-01) until this was fixed. Now `analyzeSource` and `emitSource` both
// call `runFrontEnd`.
//
// A-03: `setuc --version` reads the version from `package.json`, so a release bump is one edit.
// It used to be the constant `SETUC_VERSION = "0.0.1"` while the package said 0.0.2.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSource, emitSource, SETUC_VERSION } from "../../src/cli.js";
import { runFrontEnd } from "../../src/build/pipeline.js";

/** The compiled test runs from dist/tests/cli, so the package.json is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(readFileSync(join(here, "..", "..", "..", "package.json"), "utf8")) as {
  version: string;
};

/** A few sources that exercise different passes: clean, a type error, a non-exhaustive match. */
const SOURCES: readonly string[] = [
  "print(1 + 2)\n",
  'fn f(x: int) -> int {\n  return x * 2\n}\nprint(f(21))\n',
  'fn f(x: int) -> int {\n  let s: string = x\n  return 1\n}\n',
  "enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1 }\n}\nprint(f(C.Blue))\n",
  "let v = 1\nlet r = match v { 1 | n => n, _ => 0 }\nprint(r)\n",
];

test("cli: analyzeSource and emitSource share the one front-end driver", () => {
  for (const source of SOURCES) {
    const front = runFrontEnd(source);
    const analysis = analyzeSource(source);
    assert.deepEqual(
      analysis.diagnostics,
      front.diagnostics,
      "analyzeSource reports exactly what runFrontEnd reports",
    );
    assert.deepEqual(analysis.emissionDiagnostics, front.emissionDiagnostics);
    assert.deepEqual(analysis.analysisDiagnostics, front.analysisDiagnostics);
    assert.equal(analysis.blocked, front.blocked);

    const emitted = emitSource(source, "js");
    assert.deepEqual(
      emitted.emissionDiagnostics.slice(0, front.emissionDiagnostics.length),
      front.emissionDiagnostics,
      "emitSource starts from the same front-end diagnostics",
    );
    assert.deepEqual(
      emitted.diagnostics.slice(0, front.diagnostics.length),
      front.diagnostics,
      "and carries the same analysis diagnostics in the same order",
    );
  }

  // The pass A-01 added is on both paths: check and build agree on a non-exhaustive match.
  const partial = SOURCES[3] ?? "";
  assert.ok(analyzeSource(partial).diagnostics.some((d) => d.code === "E4031"));
  assert.ok(emitSource(partial, "js").diagnostics.some((d) => d.code === "E4031"));
});

test("cli: SETUC_VERSION is the package.json version", () => {
  assert.equal(SETUC_VERSION, packageJson.version, "the CLI and the package report one version");
  assert.match(SETUC_VERSION, /^\d+\.\d+\.\d+/);
});
