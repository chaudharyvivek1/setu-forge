/** WP-067 acceptance test — the incremental rebuild benchmark and the 200 ms gate.
 *
 * Plan: SUCCESS-METRICS ("Incremental rebuild | under 200 ms for a one-line edit in a 50k-line
 * project | benchmark suite"), PASS-041 / incremental-engine ("a one-line edit re-runs only the
 * affected queries"), ADR-040 ("passes are queries keyed by content hash"), LONG-011 / stale-cache
 * ("the hash is computed from the content, not from a timestamp or a path"). Work package: WP-067.
 *
 * The benchmark (`process/benchmark/rebuild.ts`) generates a synthetic project of N modules, drives
 * the real `IncrementalSession` over it — a `parse` query and a `summary` query per module, one
 * `index` query for the project — and times three phases: the cold build, a rebuild with nothing
 * changed, and the rebuild after a one-line edit to one module. The gate is the edit phase against
 * the 200 ms budget.
 *
 * The fixtures live in tests/fixtures/benchmark-rebuild/:
 *   - `module-0007.setu` — the 8th generated module, as the generator writes it;
 *   - `module-0007.edited.setu` — the same module after the benchmark's one-line edit;
 *   - `expected-24.json` — the whole result for 24 modules on a scripted 1 ms-per-read clock.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: incremental rebuild and the 200 ms gate" — the acceptance test itself: the
 *      benchmark runs on a small N on an injected clock, reports which modules recomputed and
 *      which were reused, and the verdict follows the budget both ways;
 *   2. the generated project: deterministic, one module per file, ~50 lines each, 50k lines at
 *      1,000 modules, and the source fixture matches the generator;
 *   3. the one-line edit: exactly one line changes, and the edited fixture matches;
 *   4. the clock: two reads per phase in a fixed order, nanoseconds to milliseconds, rounding;
 *   5. the verdict: the boundary, the margin, a caller's own budget;
 *   6. determinism: the same clock gives the same bytes twice, and they are the committed golden;
 *   7. the report lines;
 *   8. the gate at 1,000 modules with the real clock (the metric's own claim).
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  formatRebuildBenchmark,
  formatRebuildPhase,
  formatRebuildSanity,
  formatRebuildVerdict,
  generateModuleSource,
  generateProject,
  moduleName,
  modulePath,
  nsToMs,
  oneLineEdit,
  processClock,
  REBUILD_BENCHMARK_CLAIM,
  REBUILD_BENCHMARK_CLAIM_SOURCE,
  REBUILD_BENCHMARK_KIND,
  REBUILD_BENCHMARK_VERSION,
  REBUILD_BUDGET_MS,
  REBUILD_DEFAULT_MODULES,
  REBUILD_PHASES,
  REBUILD_SOURCE_DIRECTORY,
  renderRebuildBenchmarkJson,
  roundMs,
  runRebuildBenchmark,
  verdictFor,
  type RebuildBenchmarkResult,
  type RebuildClock,
  type RebuildPhaseTiming,
  type RebuildSanity,
} from "../../process/benchmark/rebuild.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark-rebuild");

/** A clock that reads `stepMs` milliseconds apart, and counts its reads: every phase it times
 *  comes out at exactly `stepMs`, whatever the work in it, so a result is deterministic. */
function stepClock(stepMs: number): { readonly clock: RebuildClock; readonly reads: () => number } {
  const step = BigInt(Math.round(stepMs * 1_000_000));
  let t = 0n;
  let count = 0;
  return {
    clock: () => {
      const value = t;
      t += step;
      count += 1;
      return value;
    },
    reads: () => count,
  };
}

/** A clock that returns the given nanosecond readings in order, and fails when it runs out — the
 *  benchmark must read it exactly as many times as the script gives. */
function scriptedClock(readings: readonly bigint[]): RebuildClock {
  let index = 0;
  return () => {
    const value = readings[index];
    if (value === undefined) {
      throw new Error(`the benchmark read the clock more than ${readings.length} times`);
    }
    index += 1;
    return value;
  };
}

/** The lines of a text, with the empty text after a trailing newline dropped. */
function linesOf(text: string): readonly string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** A fixture file as text. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("benchmark: incremental rebuild and the 200 ms gate", () => {
  const { clock, reads } = stepClock(4);
  const result = runRebuildBenchmark({ modules: 24, clock });

  // What the run says it is, and what it measured.
  assert.equal(result.kind, REBUILD_BENCHMARK_KIND);
  assert.equal(result.version, REBUILD_BENCHMARK_VERSION);
  assert.equal(result.modules, 24);
  assert.equal(result.budgetMs, REBUILD_BUDGET_MS);
  assert.equal(result.budgetMs, 200, "the budget is the plan's 200 ms");
  assert.deepEqual(REBUILD_PHASES, ["cold", "unchanged", "edit"]);
  assert.equal(result.editedModule, modulePath(12), "the edit lands on the middle module");
  assert.equal(reads(), 6, "the clock is read twice per phase, six reads a run");

  // The timings are the clock's: 4 ms a phase.
  assert.equal(result.cold.phase, "cold");
  assert.equal(result.cold.ms, 4);
  assert.equal(result.unchanged.ms, 4);
  assert.equal(result.edit.ms, 4);

  // The cold build recomputed every module and reused nothing: two queries per module plus the
  // project index.
  assert.equal(result.cold.modulesRecomputed, 24);
  assert.equal(result.cold.modulesReused, 0);
  assert.equal(result.cold.queriesComputed, 2 * 24 + 1);
  assert.equal(result.cold.queriesReused, 0);
  assert.equal(result.cold.queriesInvalidated, 0, "nothing had a cached result to invalidate");

  // Nothing changed: every module was reused and no query computed.
  assert.equal(result.unchanged.modulesRecomputed, 0);
  assert.equal(result.unchanged.modulesReused, 24);
  assert.equal(result.unchanged.queriesComputed, 0);
  assert.equal(result.unchanged.queriesReused, 2 * 24 + 1);
  assert.equal(result.unchanged.queriesInvalidated, 0);

  // One line of one module changed: that module's parse and summary queries and the project index
  // recomputed, and the other 23 modules' queries were reused.
  assert.equal(result.edit.modulesRecomputed, 1);
  assert.equal(result.edit.modulesReused, 23);
  assert.equal(result.edit.queriesComputed, 3, "parse, summary and the index");
  assert.equal(result.edit.queriesReused, 2 * 24 + 1 - 3);
  assert.equal(result.edit.queriesInvalidated, 3, "all three recomputed over a cached result");

  // The gate: 4 ms of a 200 ms budget.
  assert.equal(result.verdict.passed, true);
  assert.equal(result.verdict.budgetMs, 200);
  assert.equal(result.verdict.editMs, 4);
  assert.equal(result.verdict.marginMs, 196);

  // The machinery did what the benchmark claims it did.
  assert.equal(result.sanity.coldComputedAll, true);
  assert.equal(result.sanity.unchangedRecomputedNothing, true);
  assert.equal(result.sanity.editedModuleRecomputed, true);
  assert.equal(result.sanity.otherModulesReused, true);
  assert.equal(result.sanity.editedSummaryChanged, true);
  assert.equal(result.sanity.ok, true);

  // The generated project: 24 modules of about 50 lines, and every one compiles to a summary.
  assert.equal(result.project.modules, 24);
  assert.equal(result.project.lines, 24 * linesOf(generateModuleSource(0)).length);
  assert.ok(result.project.lines >= 24 * 50, `the project is 50+ lines a module (${result.project.lines})`);
  assert.ok(result.project.summaryLines > 0);
  assert.ok(result.project.summaryBytes > 0);
  assert.deepEqual(result.project.diagnostics, [], "the generated project compiles cleanly");

  // The gate follows the budget: the same project on a slower clock fails the gate, and the same
  // clock against a smaller budget fails it too.
  const slow = runRebuildBenchmark({ modules: 24, clock: stepClock(250).clock });
  assert.equal(slow.edit.ms, 250);
  assert.equal(slow.verdict.passed, false, "250 ms is over the 200 ms budget");
  assert.equal(slow.verdict.marginMs, -50);
  assert.equal(slow.verdict.budgetMs, 200);
  assert.equal(slow.sanity.ok, true, "the machinery is still right; only the time is not");

  const atTheBudget = runRebuildBenchmark({ modules: 24, clock: stepClock(200).clock });
  assert.equal(atTheBudget.verdict.passed, true, "exactly the budget is within it");
  assert.equal(atTheBudget.verdict.marginMs, 0);

  const tight = runRebuildBenchmark({ modules: 24, clock: stepClock(4).clock, budgetMs: 3 });
  assert.equal(tight.edit.ms, 4);
  assert.equal(tight.verdict.passed, false, "4 ms is over a 3 ms budget");
  assert.equal(tight.verdict.budgetMs, 3);
  assert.equal(tight.verdict.marginMs, -1);
});

// ---------------------------------------------------------------------------------------------
// 2. The generated project
// ---------------------------------------------------------------------------------------------

test("benchmark: the generated project is deterministic and shaped like a project", () => {
  // The same count is the same bytes.
  assert.deepEqual(generateProject(5), generateProject(5));
  assert.equal(JSON.stringify(generateProject(5)), JSON.stringify(generateProject(5)));

  const project = generateProject(5);
  assert.equal(project.length, 5);
  assert.deepEqual(
    project.map((module) => module.path),
    ["src/m0000.setu", "src/m0001.setu", "src/m0002.setu", "src/m0003.setu", "src/m0004.setu"],
  );
  assert.equal(moduleName(0), "m0000");
  assert.equal(moduleName(999), "m0999");
  assert.equal(modulePath(7), "src/m0007.setu");
  assert.equal(modulePath(7, "lib"), "lib/m0007.setu");
  assert.equal(REBUILD_SOURCE_DIRECTORY, "src");

  // No two modules have the same source, and each declares itself.
  const sources = new Set(project.map((module) => module.source));
  assert.equal(sources.size, project.length, "every module's source is distinct");
  for (const [index, module] of project.entries()) {
    assert.ok(module.source.includes(`module ${moduleName(index)}\n`), `${module.path} declares itself`);
    assert.ok(linesOf(module.source).length >= 50, `${module.path} is a module, not a stub`);
  }

  // The directory option moves the paths, not the source.
  const elsewhere = generateProject(2, { directory: "lib" });
  assert.deepEqual(
    elsewhere.map((module) => module.path),
    ["lib/m0000.setu", "lib/m0001.setu"],
  );
  assert.equal(elsewhere[0]?.source, generateProject(2)[0]?.source);

  // A count that is not a positive integer is refused rather than measured.
  assert.throws(() => generateProject(0), /at least one module/);
  assert.throws(() => generateProject(-1), /at least one module/);
  assert.throws(() => generateProject(1.5), /at least one module/);

  // The generator's output is pinned by a fixture: the 8th module, byte for byte.
  assert.equal(generateModuleSource(7), fixture("module-0007.setu"));
  assert.equal(generateModuleSource(7), generateProject(8)[7]?.source);

  // The default project is the plan's 50k-line project: 1,000 modules of ~50 lines.
  assert.equal(REBUILD_DEFAULT_MODULES, 1000);
  const thousand = generateProject(REBUILD_DEFAULT_MODULES);
  const lines = thousand.reduce((total, module) => total + linesOf(module.source).length, 0);
  assert.equal(thousand.length, 1000);
  assert.ok(lines >= 50_000, `1,000 modules are a 50k-line project (${lines} lines)`);
});

// ---------------------------------------------------------------------------------------------
// 3. The one-line edit
// ---------------------------------------------------------------------------------------------

test("benchmark: the one-line edit changes one line and nothing else", () => {
  const module = generateProject(8)[7];
  assert.ok(module !== undefined, "the project has an 8th module");

  const edited = oneLineEdit(module);
  assert.equal(edited.path, module.path, "the path is unchanged");

  // Exactly one line differs, and it is the LIMIT constant.
  const before = linesOf(module.source);
  const after = linesOf(edited.source);
  assert.equal(after.length, before.length, "no line is added or removed");
  const changed = before.filter((line, index) => line !== after[index]);
  assert.equal(changed.length, 1, `one line changed: ${JSON.stringify(changed)}`);
  assert.equal(changed[0], "const LIMIT_m0007 = 3");
  assert.equal(after[before.indexOf("const LIMIT_m0007 = 3")], "const LIMIT_m0007 = 4");

  // The edit is pinned by a fixture, and it is the edit the benchmark applies.
  assert.equal(edited.source, fixture("module-0007.edited.setu"));

  // The edit is idempotent in shape: editing the edited module moves the value again.
  assert.equal(
    linesOf(oneLineEdit(edited).source)[before.indexOf("const LIMIT_m0007 = 3")],
    "const LIMIT_m0007 = 5",
  );

  // A module with no such line is refused: a silent no-op edit would measure nothing.
  assert.throws(() => oneLineEdit({ path: "src/x.setu", source: "module x\n" }), /no "const LIMIT/);
});

// ---------------------------------------------------------------------------------------------
// 4. The clock
// ---------------------------------------------------------------------------------------------

test("benchmark: the clock is read twice per phase, in the order cold, unchanged, edit", () => {
  // The scripted readings give the phases their times: each phase is (end - start).
  const clock = scriptedClock([
    0n,
    5_000_000n, // cold: 5 ms
    5_000_000n,
    9_000_000n, // unchanged: 4 ms
    9_000_000n,
    9_500_000n, // edit: 0.5 ms
  ]);
  const result = runRebuildBenchmark({ modules: 8, clock });
  assert.equal(result.cold.ms, 5);
  assert.equal(result.unchanged.ms, 4);
  assert.equal(result.edit.ms, 0.5);
  assert.equal(result.verdict.passed, true);
  assert.equal(result.verdict.marginMs, 199.5);

  // One more read than the script allows is an error, which is how the test knows the benchmark
  // reads the clock exactly six times.
  const short = scriptedClock([0n, 1_000_000n, 1_000_000n, 2_000_000n]);
  assert.throws(
    () => runRebuildBenchmark({ modules: 4, clock: short }),
    /read the clock more than 4 times/,
  );

  // Nanoseconds to milliseconds, rounded to three decimals.
  assert.equal(nsToMs(0n), 0);
  assert.equal(nsToMs(1_000_000n), 1);
  assert.equal(nsToMs(1_500_000n), 1.5);
  assert.equal(nsToMs(1_234_567n), 1.235);
  assert.equal(nsToMs(600_000_000n), 600);
  assert.equal(roundMs(1.23456), 1.235);
  assert.equal(roundMs(1.2344), 1.234);
  assert.equal(roundMs(0), 0);

  // The default clock is the process's monotonic clock, in nanoseconds.
  const first = processClock();
  const second = processClock();
  assert.equal(typeof first, "bigint");
  assert.ok(second >= first, "process.hrtime.bigint() does not go backwards");
});

// ---------------------------------------------------------------------------------------------
// 5. The verdict
// ---------------------------------------------------------------------------------------------

test("benchmark: the verdict is the budget and nothing else", () => {
  assert.equal(REBUILD_BUDGET_MS, 200);
  assert.equal(REBUILD_BENCHMARK_CLAIM_SOURCE, "docs/setu-plan/00-overview/success-metrics.md");
  assert.ok(REBUILD_BENCHMARK_CLAIM.includes("200 ms"));
  assert.ok(REBUILD_BENCHMARK_CLAIM.includes("one-line edit"));

  const under = verdictFor(199, 200);
  assert.deepEqual(under, { budgetMs: 200, editMs: 199, marginMs: 1, passed: true });

  // Exactly the budget is within it.
  assert.deepEqual(verdictFor(200, 200), {
    budgetMs: 200,
    editMs: 200,
    marginMs: 0,
    passed: true,
  });

  // A thousandth of a millisecond over is over.
  const over = verdictFor(200.001, 200);
  assert.equal(over.passed, false);
  assert.equal(over.marginMs, -0.001);

  assert.equal(verdictFor(250, 200).passed, false);
  assert.equal(verdictFor(250, 200).marginMs, -50);

  // The default budget is 200 ms, and a caller can bring its own.
  assert.equal(verdictFor(10).budgetMs, 200);
  assert.equal(verdictFor(10).passed, true);
  assert.equal(verdictFor(10, 5).passed, false);
  assert.equal(verdictFor(0, 0).passed, true, "a zero budget allows a zero rebuild");
});

// ---------------------------------------------------------------------------------------------
// 6. Determinism
// ---------------------------------------------------------------------------------------------

test("benchmark: the same clock gives the same bytes on every run", () => {
  const first = runRebuildBenchmark({ modules: 24, clock: stepClock(1).clock });
  const second = runRebuildBenchmark({ modules: 24, clock: stepClock(1).clock });
  assert.deepEqual(first, second, "two runs on the same clock agree");

  const json = renderRebuildBenchmarkJson(first);
  assert.equal(json, renderRebuildBenchmarkJson(second), "the rendering is deterministic");
  assert.ok(json.endsWith("}\n"), "one trailing newline");

  // The committed golden is exactly this result: the counts, the timings, the verdict, the
  // sanity flags and the project's totals.
  assert.equal(json, fixture("expected-24.json"));

  // Nothing in the result is a timestamp or a machine path.
  assert.ok(!json.includes(process.cwd()), "no absolute path");
  assert.ok(!json.includes("/scratch"), "no sandbox path");
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(first)), "the JSON round-trips");

  // The run does not depend on what ran before it: a second run of the same size after a
  // different size is still the same bytes.
  runRebuildBenchmark({ modules: 6, clock: stepClock(1).clock });
  const third = runRebuildBenchmark({ modules: 24, clock: stepClock(1).clock });
  assert.equal(renderRebuildBenchmarkJson(third), json);
});

// ---------------------------------------------------------------------------------------------
// 7. The report lines
// ---------------------------------------------------------------------------------------------

test("benchmark: the report lines carry the timings, the counts and the gate", () => {
  const result: RebuildBenchmarkResult = runRebuildBenchmark({ modules: 24, clock: stepClock(4).clock });

  assert.equal(
    formatRebuildPhase(result.cold),
    "cold: 4.000 ms | 24 recomputed, 0 reused of 24 modules | 49 computed, 0 reused queries",
  );
  assert.equal(
    formatRebuildPhase(result.unchanged),
    "unchanged: 4.000 ms | 0 recomputed, 24 reused of 24 modules | 0 computed, 49 reused queries",
  );
  assert.equal(
    formatRebuildPhase(result.edit),
    "edit: 4.000 ms | 1 recomputed, 23 reused of 24 modules | 3 computed, 46 reused queries",
  );

  assert.equal(
    formatRebuildVerdict(result.verdict),
    "gate: 4.000 ms <= 200 ms budget: PASS (margin 196.000 ms)",
  );
  assert.equal(
    formatRebuildVerdict(verdictFor(250, 200)),
    "gate: 250.000 ms > 200 ms budget: FAIL (margin -50.000 ms)",
  );

  assert.ok(formatRebuildSanity(result.sanity).startsWith("sanity: ok"));
  const broken: RebuildSanity = {
    coldComputedAll: true,
    unchangedRecomputedNothing: false,
    editedModuleRecomputed: false,
    otherModulesReused: true,
    editedSummaryChanged: true,
    ok: false,
  };
  const brokenLine = formatRebuildSanity(broken);
  assert.ok(brokenLine.startsWith("sanity: FAIL"));
  assert.ok(brokenLine.includes("unchanged recomputed something"));
  assert.ok(brokenLine.includes("the edited module did not recompute"));

  const report = formatRebuildBenchmark(result);
  const lines = report.split("\n");
  assert.equal(lines.at(-1), "", "the report ends with a newline");
  assert.equal(lines.length, 7, "the project, three phases, the gate and the sanity");
  assert.ok(report.includes("project: 24 modules, 1296 source lines"), report);
  assert.ok(report.includes("gate: 4.000 ms <= 200 ms budget: PASS"));
  assert.ok(report.includes("(edited src/m0012.setu)"));
  assert.ok(report.includes("sanity: ok"));
});

// ---------------------------------------------------------------------------------------------
// 8. The gate at 1,000 modules, with the real clock
// ---------------------------------------------------------------------------------------------

test("benchmark: the 200 ms gate holds at 1,000 modules with the real clock", () => {
  const result = runRebuildBenchmark();

  assert.equal(result.modules, 1000);
  assert.equal(result.budgetMs, 200);
  assert.equal(result.cold.modulesRecomputed, 1000);
  assert.equal(result.unchanged.modulesRecomputed, 0);
  assert.equal(result.edit.modulesRecomputed, 1);
  assert.equal(result.edit.modulesReused, 999);
  assert.equal(result.edit.queriesComputed, 3);
  assert.equal(result.sanity.ok, true, "the incremental machinery recomputed one module and reused 999");
  assert.deepEqual(result.project.diagnostics, []);
  assert.ok(result.project.lines >= 50_000, `the project is 50k+ lines (${result.project.lines})`);

  // The metric: under 200 ms for a one-line edit in a 50k-line project.
  assert.equal(
    result.verdict.passed,
    true,
    `the one-line-edit rebuild took ${result.edit.ms} ms of the ${result.budgetMs} ms budget`,
  );
  assert.ok(
    result.edit.ms < result.cold.ms,
    `the edit (${result.edit.ms} ms) is cheaper than the cold build (${result.cold.ms} ms)`,
  );
});

// ---------------------------------------------------------------------------------------------
// A phase object a caller builds itself renders the same way
// ---------------------------------------------------------------------------------------------

test("benchmark: a phase renders from its own numbers", () => {
  const phase: RebuildPhaseTiming = {
    phase: "edit",
    ms: 1.5,
    modulesRecomputed: 2,
    modulesReused: 8,
    queriesComputed: 5,
    queriesReused: 15,
    queriesInvalidated: 5,
  };
  assert.equal(
    formatRebuildPhase(phase),
    "edit: 1.500 ms | 2 recomputed, 8 reused of 10 modules | 5 computed, 15 reused queries",
  );
});
