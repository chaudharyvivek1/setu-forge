// Backlog A-06 (audit/priority-backlog.md): the ownership and concurrency checkers are wired
// into the front end, so `setuc check` reports them.
//
// Before: `src/ownership/check.ts` (E60xx) and `src/concurrency/check.ts` (E61xx / E60xx lock
// order) were libraries with tests that the CLI never called (audit finding A-3).
// After: `runFrontEnd` (`src/build/pipeline.ts`) runs both on the resolved AST, so every CLI
// command that goes through the front end — check, build, run, sir, explain — reports them.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSource } from "../../src/cli.js";

/** The compiled test runs from dist/tests/typecheck, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures");

function codesOf(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

test("typecheck: setuc check reports the ownership checker's diagnostics", () => {
  const doubleMove = readFileSync(
    join(FIXTURES, "ownership", "fail-double-move.setu"),
    "utf8",
  );
  const codes = codesOf(doubleMove);
  assert.ok(
    codes.includes("E6004"),
    `a double move is reported by setuc check, got [${codes.join(", ")}]`,
  );

  // A valid ownership program reports no E60xx from the checker.
  const clean = readFileSync(join(FIXTURES, "ownership", "01-valid-shared-borrow-ok.setu"), "utf8");
  assert.deepEqual(
    codesOf(clean).filter((code) => code.startsWith("E60")),
    [],
    "a valid borrow program reports no ownership code",
  );
});

test("typecheck: setuc check reports the concurrency checker's diagnostics", () => {
  const conflict = readFileSync(
    join(FIXTURES, "concurrency", "fail-lock-order-conflict.setu"),
    "utf8",
  );
  const codes = codesOf(conflict);
  assert.ok(
    codes.includes("E6010"),
    `a lock-order cycle is reported by setuc check, got [${codes.join(", ")}]`,
  );

  const clean = readFileSync(
    join(FIXTURES, "concurrency", "01-consistent-lock-order.setu"),
    "utf8",
  );
  assert.deepEqual(
    codesOf(clean).filter((code) => code.startsWith("E61") || code === "E6010"),
    [],
    "a consistent lock order reports no concurrency code",
  );
});
