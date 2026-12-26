/** The conformance runner's analysis passes — name resolution and the type checker.
 *
 * `compileToJs` used to stop at the JavaScript backend's diagnostics: it drove
 * `lex -> parse -> lower to AST -> lower to HIR -> emit JS` and never ran the name resolver
 * (`src/frontend/name-resolution.ts`, E30xx) or the type checker (`src/typecheck/decls.ts` and
 * `src/typecheck/check.ts`, E40xx), so no E30xx or E40xx code could ever be the primary
 * diagnostic of a reject case. The pipeline now runs both between the CST lowering and the HIR
 * lowering.
 *
 * Sections of the test:
 *   1. the pass order: one source per family reports that family's code first — E1 lexer,
 *      E2 parser, E3 name resolution, E4 type checker, E89 backend;
 *   2. the two groups of diagnostic: an emission diagnostic clears `emitted`, an analysis
 *      diagnostic does not, while both clear `ok`;
 *   3. the case rules: a `run` case is judged on the module the backend emitted, so an analysis
 *      diagnostic is reported and the case still passes; a `reject` case is judged on the
 *      diagnostics of every pass, so it can pin an E30xx or E40xx code as its primary;
 *   4. the corpus: the generator's table matches the compiler case for case, and twenty of its
 *      cases pin an E30xx or E40xx primary code.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { ConformanceCase } from "../../src/conformance/corpus.js";
import { compileToJs, evaluateTarget } from "../../src/conformance/runner.js";
import { checkCases, ERROR_CASES } from "./generate-corpus-errors.js";

/** A fresh temporary directory for the emitted modules of one test. */
function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "setu-analysis-test-"));
}

/** One case, with the defaults the loader fills in. */
function aCase(overrides: Partial<ConformanceCase> & { id: string; source: string }): ConformanceCase {
  return {
    kind: "run",
    targets: ["js"],
    expectStdout: "",
    expectExitCode: 0,
    expectDiagnostics: [],
    ...overrides,
  };
}

// ---- 1. the pass order ------------------------------------------------------------------------

test("conformance: the pipeline reports the earliest failing pass first", () => {
  const lexError = compileToJs('let s = "abc\nprint(s)\n');
  assert.equal(lexError.diagnosticCodes[0], "E1001", "the lexer reports first");

  const parseError = compileToJs("fn broken(n: int -> int {\n  return n\n}\n");
  assert.equal(parseError.diagnosticCodes[0], "E2002", "the parser reports after the lexer");

  // The lexer, the parser and the CST lowering are clean on the next two: the analysis pass
  // is the one that refuses the source.
  const unresolved = compileToJs("let total = missing\nprint(total)\n");
  assert.deepEqual(unresolved.diagnosticCodes, ["E3001"], "name resolution reports E3001");
  assert.deepEqual(unresolved.emissionDiagnosticCodes, []);
  assert.deepEqual(unresolved.analysisDiagnosticCodes, ["E3001"]);

  const mistyped = compileToJs('fn main() -> int {\n  let count: int = "three"\n  count\n}\n');
  assert.deepEqual(mistyped.diagnosticCodes, ["E4001"], "the type checker reports E4001");
  assert.deepEqual(mistyped.analysisDiagnosticCodes, ["E4001"]);

  // An or-pattern that binds a name is what the JavaScript backend still refuses (a `match`
  // and a `defer` are both emitted now, GAP-8 and GAP-14).
  const unemitted = compileToJs("let v = 1\nlet r = match v {\n  1 | n => n\n  _ => 0\n}\nprint(r)\n");
  assert.equal(unemitted.diagnosticCodes[0], "E8902", "the backend reports last");
  assert.deepEqual(unemitted.analysisDiagnosticCodes, [], "the analysis is clean on that source");
});

// ---- 2. the two groups of diagnostic ----------------------------------------------------------

test("conformance: only an emission diagnostic stops the backend from emitting", () => {
  // `1 + 2.5` is one of the places the type checker of this build is behind the language: it
  // reports E4016 and the JavaScript backend emits the module all the same.
  const widening = compileToJs("print(1 + 2.5)\n");
  assert.deepEqual(widening.diagnosticCodes, ["E4016"]);
  assert.equal(widening.ok, false, "an error diagnostic of any pass clears `ok`");
  assert.equal(widening.emitted, true, "an analysis diagnostic does not clear `emitted`");
  assert.ok(widening.code.length > 0, "the backend still produced the module text");

  const syntax = compileToJs("fn broken(n: int -> int {\n  return n\n}\n");
  assert.equal(syntax.ok, false);
  assert.equal(syntax.emitted, false, "a parser error clears `emitted`");

  const clean = compileToJs("print(1 + 2)\n");
  assert.equal(clean.ok, true);
  assert.equal(clean.emitted, true);
  assert.deepEqual(clean.diagnosticCodes, []);
});

// ---- 3. the case rules ------------------------------------------------------------------------

test("conformance: a run case is not failed by an analysis diagnostic", () => {
  const entry = aCase({
    id: "run-with-analysis-error",
    source: "print(1 + 2.5)\n",
    expectStdout: "3.5",
    expectDiagnostics: ["E4016"],
  });
  const result = evaluateTarget(entry, "js", tempDirectory());
  assert.equal(result.status, "pass", result.failures.join("; "));
  assert.equal(result.outcome, "ran");
  assert.equal(result.stdout, "3.5");
  assert.deepEqual(result.diagnosticCodes, ["E4016"], "the code is still reported");
  assert.deepEqual(result.emissionDiagnosticCodes, [], "nothing gated emission");
});

test("conformance: a reject case can pin an E30xx or E40xx primary diagnostic", () => {
  const typeError = aCase({
    id: "reject-type-error",
    kind: "reject",
    source: 'fn main() -> int {\n  let count: int = "three"\n  count\n}\n',
    expectDiagnostics: ["E4001"],
  });
  const passed = evaluateTarget(typeError, "js", tempDirectory());
  assert.equal(passed.status, "pass", passed.failures.join("; "));
  assert.equal(passed.outcome, "compile-error");
  assert.equal(passed.stdout, "", "a rejected case is never executed");
  assert.equal(passed.exitCode, null);

  const nameError = aCase({
    id: "reject-name-error",
    kind: "reject",
    source: "let total = missing\nprint(total)\n",
    expectDiagnostics: ["E3001"],
  });
  assert.equal(evaluateTarget(nameError, "js", tempDirectory()).status, "pass");

  // The primary diagnostic is the first one the pipeline reports: pinning the backend's code
  // for a source the type checker refuses first is a failure, not a pass.
  const wrongPrimary = aCase({
    id: "reject-wrong-primary",
    kind: "reject",
    source: 'fn main() -> int {\n  let count: int = "three"\n  count\n}\n',
    expectDiagnostics: ["E8902"],
  });
  const failed = evaluateTarget(wrongPrimary, "js", tempDirectory());
  assert.equal(failed.status, "fail");
  assert.match(failed.failures[0] ?? "", /primary diagnostic is E4001/);
});

// ---- 4. the corpus ----------------------------------------------------------------------------

test("conformance: the error corpus pins the analysis families", () => {
  assert.deepEqual(checkCases(), [], "every case in the generator's table matches the compiler");

  // Twenty cases were written for these families (the ids that start with `e3` or `e4`), and
  // seven older cases now report an E30xx or E40xx code ahead of the code they used to pin:
  // their lexer, parser and lowering are clean, so the analysis pass reports first.
  const analysisCases = ERROR_CASES.filter((entry) => /^E[34]/.test(entry.expect[0] ?? ""));
  const newCases = analysisCases.filter((entry) => /^e[34]/.test(entry.id));
  const retargeted = analysisCases.filter((entry) => !/^e[34]/.test(entry.id));
  assert.equal(
    newCases.length,
    20,
    `twenty new cases pin an E30xx or E40xx primary code, ${String(newCases.length)} do`,
  );
  assert.deepEqual(
    retargeted.map((entry) => entry.id).sort(),
    [
      "e2903-macro-declaration",
      "e2903-two-macro-declarations",
      "e8901-impl-block",
      "e8901-trait-and-impl",
      "e8902-for-loop-list-pattern",
      "e8902-pipe-into-non-callable",
      "e8902-pipe-into-paren-expression",
    ],
    "seven older cases report an analysis code ahead of the code they used to pin",
  );
  for (const entry of analysisCases) {
    const compiled = compileToJs(entry.source);
    assert.equal(
      compiled.diagnosticCodes[0],
      entry.expect[0],
      `${entry.id} must report its primary code first`,
    );
    assert.ok(
      compiled.analysisDiagnosticCodes.length > 0,
      `${entry.id} must be refused by an analysis pass`,
    );
  }
});
