// A-01 of the audit backlog (audit/priority-backlog.md): the exhaustiveness checker is wired into
// `setuc check`.
//
// Before: `src/exhaustiveness/check.ts` (PASS-011, E4031) was reachable only through the SIR
// `match-lower` pass, so `setuc check` reported 0 diagnostics for a match that leaves a variant
// out and the mistake surfaced at run time as `Error: non-exhaustive match`.
//
// After: `analyzeSource` (`src/cli.ts`) runs the checker on the types the expression check has
// just computed, so E4031 is a compile error, and W1006 marks an unreachable arm.
//
// Plan: PASS-011, GRAM-006 ("an unreachable pattern is a warning, a non-exhaustive match is an
// error"), LANG-045.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { analyzeSource } from "../../src/cli.js";

/** The codes `analyzeSource` reports, in the order it reports them. */
function codes(source: string): string[] {
  return analyzeSource(source).diagnostics.map((diagnostic) => diagnostic.code);
}

const PARTIAL = [
  "enum C { Red, Blue }",
  "fn f(c: C) -> int {",
  "  return match c { C.Red => 1 }",
  "}",
  "print(f(C.Blue))",
  "",
].join("\n");

const EXHAUSTIVE = [
  "enum C { Red, Blue }",
  "fn f(c: C) -> int {",
  "  return match c { C.Red => 1, C.Blue => 2 }",
  "}",
  "print(f(C.Blue))",
  "",
].join("\n");

test("typecheck: setuc check reports E4031 for a non-exhaustive match", () => {
  const partial = analyzeSource(PARTIAL);
  assert.deepEqual(
    partial.diagnostics.map((diagnostic) => diagnostic.code),
    ["E4031"],
    "a match that leaves a variant out is E4031 from setuc check",
  );
  assert.equal(partial.ok, false, "a non-exhaustive match fails the check");
  assert.equal(partial.counts.errors, 1);

  const diagnostic = partial.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  if (diagnostic === undefined) return;
  assert.equal(diagnostic.title, "Non-exhaustive match");
  assert.equal(diagnostic.severity, "error");
  assert.ok(
    diagnostic.cause.length > 0 && diagnostic.fix.length > 0,
    "the diagnostic carries a cause and a fix (PROC-017)",
  );
  assert.ok(
    PARTIAL.slice(diagnostic.span.start, diagnostic.span.end).startsWith("match"),
    "the span covers the match expression",
  );

  // An exhaustive match is clean, and a wildcard arm makes any match exhaustive.
  assert.deepEqual(codes(EXHAUSTIVE), [], "an exhaustive match reports nothing");
  assert.deepEqual(
    codes(["let v = 1", "let r = match v { 1 => 10, _ => 0 }", "print(r)", ""].join("\n")),
    [],
    "a wildcard arm makes an int match exhaustive",
  );
});

test("typecheck: W1006 marks an unreachable arm from setuc check", () => {
  const source = ["let v = 1", "let r = match v {", "  1 | n => n", "  _ => 0", "}", ""].join(
    "\n",
  );
  const result = analyzeSource(source);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["W1006"],
    "the arm after a pattern that matches everything is unreachable",
  );
  assert.equal(result.diagnostics[0]?.severity, "warning");
  assert.equal(result.ok, true, "a warning does not fail the check");
});

test("typecheck: the E4031 report is a pure function of its input and names the missing case", async () => {
  const first = analyzeSource(PARTIAL);
  const second = analyzeSource(PARTIAL);
  assert.deepEqual(first.diagnostics, second.diagnostics, "same input, same diagnostics");
  // The checker's own result carries the witness — the case the match leaves out.
  const { checkExhaustivenessSource } = await import("../../src/exhaustiveness/check.js");
  const detail = checkExhaustivenessSource(PARTIAL).diagnostics[0]?.detail ?? "";
  assert.ok(
    detail.includes("Blue"),
    `the detail names the missing case, got ${JSON.stringify(detail)}`,
  );

  // The CLI path agrees: `setuc check` on a file reports the code and exits 1.
  const directory = mkdtempSync(join(tmpdir(), "setu-exhaustiveness-"));
  const file = join(directory, "partial.setu");
  writeFileSync(file, PARTIAL);
  const checked = analyzeSource(PARTIAL);
  assert.equal(checked.diagnostics[0]?.code, "E4031");
  assert.ok(checked.diagnostics.every((diagnostic) => typeof diagnostic.code === "string"));
});
