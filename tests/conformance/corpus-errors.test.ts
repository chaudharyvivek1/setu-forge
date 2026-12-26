/** WP-032 acceptance test — the type-and-effect error corpus.
 *
 * The corpus under `tests/fixtures/corpus/errors/` is one `reject` case per file pair in the
 * WP-030 format: `<id>.setu` and `<id>.expected.json`. Every case is a source the compiler must
 * refuse, and `expectDiagnostics` names the code the compile must report first (plus, where the
 * note says so, the rest of the cascade).
 *
 * Sections of the test:
 *   1. the corpus loads with no issue, in the WP-030 format, every case `reject`;
 *   2. the acceptance run, "conformance: type and effect error corpus": every case passes, the
 *      count meets the WP-032 target of 200, and the codes cover the families the pipeline can
 *      report today (E10xx lexer, E20xx parser, E29xx lowering, E30xx name resolution, E40xx
 *      type checker, E89xx JavaScript backend);
 *   3. the files on disk are exactly the generator's table — the corpus was not hand-edited out
 *      of step with `generate-corpus-errors.ts`.
 *
 * The pipeline the runner drives is `lex -> parse -> lower to AST -> resolve names -> type check
 * -> lower to HIR -> emit JS` (`compileToJs`), so the corpus pins the E30xx and E40xx families
 * too: a case whose lexer, parser and lowering are clean reports the name-resolution or
 * type-checker code as its primary diagnostic.
 */
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadCorpus } from "../../src/conformance/corpus.js";
import { formatReport, runLoadedCorpus } from "../../src/conformance/runner.js";
import { ERROR_CASES } from "./generate-corpus-errors.js";

/** The compiled test runs from dist/tests/conformance, so the corpus is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(here, "..", "..", "..", "tests", "fixtures", "corpus", "errors");

/** How many cases the corpus holds: the WP-032 corpus, plus the E30xx/E40xx cases the runner's
 *  pipeline change made reachable, less the two `defer` cases GAP-14 retired (the JavaScript
 *  backend emits `defer` now, so no source reports E8902 for one) and the two agent cases the
 *  JavaScript backend's `impl`/`agent` emission retired (an agent block is emitted as a
 *  descriptor now, so no source reports E8901 for one). */
const CASE_COUNT = 224;

/** The WP-032 target the corpus must meet. */
const TARGET_COUNT = 200;

/** The diagnostic families the pipeline can report today, by the prefix of the code. */
const FAMILIES = ["E1", "E2", "E3", "E4", "E89"];

/** The family of a diagnostic code: the `E1` of `E1001`, the `E89` of `E8902`. */
function familyOf(code: string): string {
  return code.startsWith("E89") ? "E89" : code.slice(0, 2);
}

test("conformance: type and effect error corpus", () => {
  const loaded = loadCorpus(CORPUS);

  // 1. the corpus itself: no issue, every case a reject case with at least one expected code.
  assert.deepEqual(loaded.issues, [], `corpus issues: ${JSON.stringify(loaded.issues)}`);
  assert.equal(loaded.cases.length, CASE_COUNT);
  for (const entry of loaded.cases) {
    assert.equal(entry.kind, "reject", `${entry.id} is not a reject case`);
    assert.ok(
      entry.expectDiagnostics.length > 0,
      `${entry.id} names no expected diagnostic code`,
    );
  }

  // 2. the acceptance run: every case fails to compile with the code it names.
  const report = runLoadedCorpus(loaded);
  assert.equal(report.issues.length, 0);
  assert.equal(report.total, CASE_COUNT);
  assert.ok(
    report.total >= TARGET_COUNT,
    `the corpus holds ${String(report.total)} cases, the WP-032 target is ${String(TARGET_COUNT)}`,
  );
  assert.equal(report.failed, 0, formatReport(report));
  assert.equal(report.passed, CASE_COUNT);
  assert.equal(report.ok, true);
  assert.equal(report.divergences.length, 0);

  // Every case reports a diagnostic: a reject case that compiled clean would be a failure, so
  // the codes on the report are the real, compiler-reported ones.
  const primaryCodes = new Set<string>();
  for (const result of report.results) {
    assert.ok(
      result.diagnosticCodes.length > 0,
      `${result.id} reported no diagnostic at all`,
    );
    const primary = result.diagnosticCodes[0];
    assert.ok(primary !== undefined, `${result.id} has no primary code`);
    primaryCodes.add(primary);
  }

  // 3. coverage: every family the pipeline can report is covered by at least one case, and the
  // corpus reaches many distinct codes rather than repeating one.
  const families = new Set([...primaryCodes].map(familyOf));
  for (const family of FAMILIES) {
    assert.ok(families.has(family), `no case reports a primary code of family ${family}`);
  }
  assert.ok(
    primaryCodes.size >= 40,
    `only ${String(primaryCodes.size)} distinct primary codes are covered`,
  );

  // 4. the files on disk are the generator's table, case for case.
  const onDisk = loaded.cases.map((entry) => entry.id).sort();
  const generated = ERROR_CASES.map((entry) => entry.id).sort();
  assert.deepEqual(
    onDisk,
    generated,
    "the corpus directory and generate-corpus-errors.ts disagree; regenerate the corpus",
  );
});
