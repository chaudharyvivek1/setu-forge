/** WP-104 acceptance test — the per-target performance benchmark and its ratios.
 *
 * Plan: WP-104 ("Per-target performance benchmark and ratios"), AGT-0056 / bench-agent ("Owns the
 * token benchmark and the performance benchmark and their reports"), PROC-023 /
 * benchmark-method.md ("How the token and performance benchmarks are run and reported").
 *
 * The module under test is `process/benchmark/perf.ts`. Its three fixed programs live in
 * `tests/fixtures/benchmark-perf/` as readable Setu files and a manifest (`expected.json`), and
 * the same three sources are held as text in `PERF_PROGRAMS`; the test holds the two copies to
 * the same bytes.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: per-target performance and ratios" — the acceptance test itself: the fixed
 *      program set, the JS target run with an injected clock, the baseline's ratios of exactly
 *      1.000, a missing toolchain marked unavailable, and the report lines;
 *   2. the fixtures: the manifest and the three programs agree with `PERF_PROGRAMS`;
 *   3. the compiler: every program compiles to js, py and ts with no diagnostic;
 *   4. the ratios: a scripted clock and an injected executor give exact time ratios, the size
 *      ratios come from the emitted bytes, and a zero baseline gives no ratio rather than one;
 *   5. a failed run: a runtime that fails, a program that prints the wrong line, and a program
 *      the compiler refuses are failures, not measurements;
 *   6. toolchains: the probe, the availability record and the default probe for `js`;
 *   7. the executor: `executeProgram` runs a file and reports a missing runtime honestly;
 *   8. determinism: the report is a pure function of the options and carries no path or clock
 *      reading of its own.
 *
 * The test never waits on a stopwatch: the clock is injected everywhere it matters, and the only
 * real work it does is three short node runs of the JS target, so the file finishes in well under
 * a second.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  PERF_BASELINE_TARGET,
  PERF_PROGRAMS,
  PERF_PROGRAM_KINDS,
  PERF_RATIO_PLACES,
  PERF_TARGETS,
  PERF_TOOLCHAINS,
  defaultPerfClock,
  detectToolchain,
  detectToolchains,
  executeProgram,
  formatPerfBenchmark,
  formatPerfRun,
  formatPerfTarget,
  perfProgramById,
  perfRatio,
  probeCommand,
  runPerfBenchmark,
  type PerfBenchmark,
  type PerfClock,
  type PerfExecutionRequest,
  type PerfExecutor,
  type PerfProgram,
  type PerfProbe,
  type TargetPerformance,
  type ToolchainAvailability,
} from "../../process/benchmark/perf.js";
import { runFrontEnd } from "../../src/build/pipeline.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark-perf");

/** The toolchain map the acceptance test injects: `js` is there, the other two are not. */
const JS_ONLY: Readonly<Record<(typeof PERF_TARGETS)[number], ToolchainAvailability>> = {
  js: { available: true, reason: null },
  py: { available: false, reason: "python3 is not on PATH" },
  ts: { available: false, reason: "no TypeScript runtime: node with --experimental-strip-types" },
};

/** A scripted clock: it hands out `values` in order, one per read, and repeats the last one. The
 *  benchmark reads it twice per measured run, so a pair of values is one run's time. */
function scriptedClock(values: readonly number[]): { clock: PerfClock; reads: () => number } {
  let index = 0;
  const clock: PerfClock = () => {
    const value = values[index] ?? values[values.length - 1] ?? 0;
    index += 1;
    return value;
  };
  return { clock, reads: () => index };
}

/** A stepping clock: every read advances by `step`, so every run reports exactly `step` ms. */
function steppingClock(step: number): { clock: PerfClock; reads: () => number } {
  let now = 0;
  let reads = 0;
  return {
    clock: () => {
      reads += 1;
      now += step;
      return now;
    },
    reads: () => reads,
  };
}

/** An executor that claims every program printed what it should, and records what it was asked
 *  to run. The benchmark then measures only what the test scripts: the clock and the emitted
 *  source. */
function recordingExecutor(): {
  execute: PerfExecutor;
  requests: PerfExecutionRequest[];
} {
  const requests: PerfExecutionRequest[] = [];
  const execute: PerfExecutor = (request) => {
    requests.push(request);
    return { ok: true, output: request.program.expectedOutput, error: null };
  };
  return { execute, requests };
}

/** The target with this name, or a failed assertion naming it. */
function targetOf(benchmark: PerfBenchmark, target: string): TargetPerformance {
  const found = benchmark.targets.find((entry) => entry.target === target);
  assert.ok(found !== undefined, `the benchmark reported the ${target} target`);
  return found;
}

test("benchmark: per-target performance and ratios", async (t) => {
  await t.test("the fixed program set is one loop, one recursion and one string program", () => {
    assert.deepEqual(
      PERF_PROGRAMS.map((program) => program.kind),
      [...PERF_PROGRAM_KINDS],
      "one program of each kind, in the order the kinds are declared",
    );
    assert.deepEqual(
      PERF_PROGRAMS.map((program) => program.id),
      ["loop-sum", "recursive-fib", "string-build"],
    );
    for (const program of PERF_PROGRAMS) {
      assert.ok(program.source.length > 0, `${program.id} has a source`);
      assert.ok(
        program.source.endsWith("\n"),
        `${program.id} is a module file and ends with a newline`,
      );
      assert.ok(program.title.length > 0, `${program.id} has a title`);
      assert.ok(
        program.expectedOutput.length > 0 && !program.expectedOutput.includes("\n"),
        `${program.id} prints exactly one line`,
      );
    }
    assert.equal(perfProgramById("loop-sum"), PERF_PROGRAMS[0]);
    assert.equal(perfProgramById("no-such-program"), undefined);
    assert.equal(PERF_BASELINE_TARGET, "js");
  });

  await t.test("the JS target runs with an injected clock and reports the baseline ratio 1", () => {
    const { clock, reads } = steppingClock(25);
    const benchmark = runPerfBenchmark({ clock, toolchains: JS_ONLY });

    assert.equal(benchmark.baseline, "js");
    assert.deepEqual(benchmark.programs, ["loop-sum", "recursive-fib", "string-build"]);
    assert.deepEqual(
      benchmark.targets.map((entry) => entry.target),
      ["js", "py", "ts"],
      "the baseline is reported first, then the other targets in canonical order",
    );

    const js = targetOf(benchmark, "js");
    assert.equal(js.status, "measured");
    assert.equal(js.reason, null);
    assert.equal(js.ok, true, "every program ran and printed its expected line");
    assert.equal(js.runs.length, 3);

    for (const run of js.runs) {
      assert.equal(run.status, "measured", `${run.programId} measured`);
      assert.equal(run.ms, 25, `${run.programId} took the 25 ms the clock scripted`);
      assert.equal(run.outputMatched, true);
      assert.equal(run.error, null);
      assert.deepEqual([...run.diagnosticCodes], [], `${run.programId} compiles with no diagnostic`);
      assert.ok(run.sizeBytes > 0, `${run.programId} reports the size of the emitted source`);
    }
    assert.deepEqual(
      js.runs.map((run) => run.output),
      ["200000010000000", "832040", "100000"],
      "each program printed its expected line",
    );

    assert.equal(js.totalMs, 75);
    assert.equal(js.timeRatio, 1, "the baseline's time ratio is 1");
    assert.equal(js.sizeRatio, 1, "the baseline's size ratio is 1");
    assert.equal(
      js.totalSizeBytes,
      js.runs.reduce((sum, run) => sum + run.sizeBytes, 0),
    );
    for (const run of js.runs) {
      assert.equal(run.timeRatio, 1, `${run.programId} is its own baseline`);
      assert.equal(run.sizeRatio, 1, `${run.programId} is its own baseline`);
    }
    assert.equal(reads(), 6, "the clock is read twice per measured run: 3 programs, 6 reads");
  });

  await t.test("a missing toolchain is marked unavailable and claims no ratio", () => {
    const benchmark = runPerfBenchmark({ clock: steppingClock(10).clock, toolchains: JS_ONLY });
    for (const target of ["py", "ts"] as const) {
      const entry = targetOf(benchmark, target);
      assert.equal(entry.status, "unavailable", `${target} is unavailable, not measured`);
      assert.equal(entry.reason, JS_ONLY[target].reason);
      assert.deepEqual([...entry.runs], [], `${target} ran nothing`);
      assert.equal(entry.totalMs, null, `${target} claims no time`);
      assert.equal(entry.timeRatio, null, `${target} claims no time ratio`);
      assert.equal(entry.totalSizeBytes, null, `${target} claims no size`);
      assert.equal(entry.sizeRatio, null, `${target} claims no size ratio`);
      assert.equal(entry.ok, false, `${target} is not ok: it was not measured`);
    }
  });

  await t.test("the clock is read twice per measured run and never otherwise", () => {
    const stepping = steppingClock(10);
    runPerfBenchmark({
      clock: stepping.clock,
      toolchains: JS_ONLY,
      execute: recordingExecutor().execute,
    });
    assert.equal(stepping.reads(), 6, "3 measured programs, 2 reads each, none for the missing ones");

    // A program the compiler refuses is never timed, and neither is anything after it.
    const broken: PerfProgram = {
      id: "broken",
      kind: "loop",
      title: "a module that does not parse",
      source: "fn (\n",
      expectedOutput: "",
    };
    const refused = steppingClock(10);
    const benchmark = runPerfBenchmark({
      clock: refused.clock,
      toolchains: { js: { available: true, reason: null } },
      programs: [broken],
      execute: recordingExecutor().execute,
    });
    const js = targetOf(benchmark, "js");
    const run = js.runs[0];
    assert.ok(run !== undefined);
    assert.equal(run.status, "failed");
    assert.equal(run.ms, null, "a refused program is not timed");
    assert.equal(run.output, null);
    assert.equal(run.outputMatched, false);
    assert.ok(run.error !== null && run.error.includes("refused"), "the error names the refusal");
    assert.equal(js.ok, false);
    assert.equal(js.totalMs, null, "no run was timed, so the target has no total time");
    assert.equal(refused.reads(), 0, "the clock is not read for a program that never ran");
  });

  await t.test("the report prints the measured targets and the reason a target is missing", () => {
    const benchmark = runPerfBenchmark({
      clock: steppingClock(25).clock,
      toolchains: JS_ONLY,
      execute: recordingExecutor().execute,
    });
    const text = formatPerfBenchmark(benchmark);
    const lines = text.trimEnd().split("\n");
    assert.equal(
      lines[0],
      "per-target performance benchmark: 3 programs, baseline js (ratio x1.000 is the baseline)",
    );
    assert.match(lines[1] ?? "", /^js \[measured\]: 3 programs, 75\.000 ms \(x1\.000\), \d+ bytes \(x1\.000\), ok$/);
    assert.match(lines[2] ?? "", /^ {2}loop-sum \[loop\]: 25\.000 ms \(x1\.000\), \d+ bytes \(x1\.000\), output ok$/);
    assert.equal(lines[5], "py [unavailable]: python3 is not on PATH");
    assert.equal(
      lines[6],
      "ts [unavailable]: no TypeScript runtime: node with --experimental-strip-types",
    );
    assert.ok(text.endsWith("\n"), "the report ends with a newline");

    const js = targetOf(benchmark, "js");
    const firstRun = js.runs[0];
    assert.ok(firstRun !== undefined);
    assert.equal(formatPerfTarget(js), lines[1]);
    assert.equal(formatPerfRun(firstRun), (lines[2] ?? "").trim());
    assert.ok(!text.includes("setu-perf-"), "the report carries no temporary path");
  });
});

test("benchmark perf: the fixtures hold the fixed program set", () => {
  const manifest = JSON.parse(readFileSync(join(FIXTURES, "expected.json"), "utf8")) as {
    version: number;
    programs: { id: string; kind: string; title: string; file: string; expectedOutput: string }[];
  };
  assert.equal(manifest.version, 1);
  assert.equal(manifest.programs.length, PERF_PROGRAMS.length);
  for (const [index, program] of PERF_PROGRAMS.entries()) {
    const entry = manifest.programs[index];
    assert.ok(entry !== undefined, `the manifest has an entry for ${program.id}`);
    assert.equal(entry.id, program.id);
    assert.equal(entry.kind, program.kind);
    assert.equal(entry.title, program.title);
    assert.equal(entry.file, `${program.id}.setu`);
    assert.equal(entry.expectedOutput, program.expectedOutput);
    assert.equal(
      readFileSync(join(FIXTURES, entry.file), "utf8"),
      program.source,
      `${entry.file} is the same source as PERF_PROGRAMS holds`,
    );
  }
});

test("benchmark perf: every program compiles to js, py and ts with no diagnostic", () => {
  for (const program of PERF_PROGRAMS) {
    const frontEnd = runFrontEnd(program.source);
    assert.equal(frontEnd.blocked, false, `${program.id} is not blocked by the front end`);
    assert.deepEqual(
      frontEnd.diagnostics.map((diagnostic) => diagnostic.code),
      [],
      `${program.id} compiles cleanly through the front end`,
    );
  }

  const { execute, requests } = recordingExecutor();
  const available: Readonly<Record<(typeof PERF_TARGETS)[number], ToolchainAvailability>> = {
    js: { available: true, reason: null },
    py: { available: true, reason: null },
    ts: { available: true, reason: null },
  };
  const benchmark = runPerfBenchmark({ clock: steppingClock(1).clock, toolchains: available, execute });
  assert.equal(requests.length, 9, "three programs on three targets");

  for (const target of PERF_TARGETS) {
    const entry = targetOf(benchmark, target);
    assert.equal(entry.status, "measured");
    assert.equal(entry.ok, true, `${target} ran every program`);
    assert.equal(entry.runs.length, PERF_PROGRAMS.length);
    for (const run of entry.runs) {
      assert.equal(run.status, "measured", `${target}/${run.programId}`);
      assert.deepEqual([...run.diagnosticCodes], [], `${target}/${run.programId} has no diagnostic`);
      assert.ok(run.sizeBytes > 0, `${target}/${run.programId} emitted a file`);
      assert.equal(run.error, null);
    }
  }

  // The emitted code is what the executor was handed, and the size is its UTF-8 length.
  for (const request of requests) {
    const entry = targetOf(benchmark, request.target);
    const run = entry.runs.find((candidate) => candidate.programId === request.program.id);
    assert.ok(run !== undefined);
    assert.equal(run.sizeBytes, Buffer.byteLength(request.code, "utf8"));
    assert.ok(request.code.length > 0);
    assert.equal(request.toolchain, PERF_TOOLCHAINS[request.target]);
  }
});

test("benchmark perf: the ratios are relative to the baseline", () => {
  // js: 10 + 20 + 10 = 40 ms.  py: 40 + 60 + 10 = 110 ms.  ts: 10 + 10 + 10 = 30 ms.
  const clock = scriptedClock([
    0, 10, 10, 30, 30, 40,
    100, 140, 140, 200, 200, 210,
    300, 310, 310, 320, 320, 330,
  ]);
  const { execute } = recordingExecutor();
  const available: Readonly<Record<(typeof PERF_TARGETS)[number], ToolchainAvailability>> = {
    js: { available: true, reason: null },
    py: { available: true, reason: null },
    ts: { available: true, reason: null },
  };
  const benchmark = runPerfBenchmark({ clock: clock.clock, toolchains: available, execute });
  assert.equal(clock.reads(), 18, "2 reads per run, 9 runs");

  const js = targetOf(benchmark, "js");
  const py = targetOf(benchmark, "py");
  const ts = targetOf(benchmark, "ts");

  assert.deepEqual(js.runs.map((run) => run.ms), [10, 20, 10]);
  assert.deepEqual(py.runs.map((run) => run.ms), [40, 60, 10]);
  assert.deepEqual(ts.runs.map((run) => run.ms), [10, 10, 10]);
  assert.equal(js.totalMs, 40);
  assert.equal(py.totalMs, 110);
  assert.equal(ts.totalMs, 30);

  assert.equal(js.timeRatio, 1);
  assert.equal(py.timeRatio, 2.75, "110 ms against the baseline's 40 ms");
  assert.equal(ts.timeRatio, 0.75, "30 ms against the baseline's 40 ms");

  assert.deepEqual(py.runs.map((run) => run.timeRatio), [4, 3, 1]);
  assert.deepEqual(ts.runs.map((run) => run.timeRatio), [1, 0.5, 1]);
  for (const run of js.runs) assert.equal(run.timeRatio, 1);

  // The size ratios come from the emitted bytes of the same program on each target.
  for (const [index, run] of js.runs.entries()) {
    const base = js.runs[index];
    assert.ok(base !== undefined);
    for (const target of [py, ts]) {
      const other = target.runs[index];
      assert.ok(other !== undefined);
      assert.equal(other.sizeRatio, perfRatio(other.sizeBytes, base.sizeBytes));
      assert.equal(other.timeRatio, perfRatio(other.ms ?? 0, base.ms ?? 0));
    }
  }
  assert.equal(py.sizeRatio, perfRatio(py.totalSizeBytes ?? 0, js.totalSizeBytes ?? 0));
  assert.equal(ts.sizeRatio, perfRatio(ts.totalSizeBytes ?? 0, js.totalSizeBytes ?? 0));
  assert.equal(js.sizeRatio, 1);

  // Every ratio is rounded to PERF_RATIO_PLACES decimals and no further.
  for (const entry of benchmark.targets) {
    for (const ratio of [entry.timeRatio, entry.sizeRatio]) {
      if (ratio === null) continue;
      assert.equal(ratio, Math.round(ratio * 10 ** PERF_RATIO_PLACES) / 10 ** PERF_RATIO_PLACES);
    }
  }
});

test("benchmark perf: a zero baseline gives no ratio rather than a made-up one", () => {
  // A clock that never advances: the baseline total is 0, so nothing can be divided by it.
  const frozen = runPerfBenchmark({
    clock: () => 0,
    toolchains: {
      js: { available: true, reason: null },
      py: { available: true, reason: null },
      ts: { available: false, reason: "no TypeScript runtime" },
    },
    execute: recordingExecutor().execute,
  });
  const js = targetOf(frozen, "js");
  assert.equal(js.totalMs, 0);
  assert.equal(js.timeRatio, null, "0 / 0 is not a ratio");
  assert.equal(js.ok, true, "the programs still ran and printed what they should");
  for (const run of js.runs) {
    assert.equal(run.ms, 0);
    assert.equal(run.timeRatio, null);
    assert.equal(run.sizeRatio, 1, "the size ratio does not need the clock");
  }
  assert.equal(targetOf(frozen, "py").timeRatio, null, "no time ratio without a baseline time");
  assert.notEqual(
    targetOf(frozen, "py").sizeRatio,
    null,
    "the size ratio does not need the clock: it is taken from the emitted bytes",
  );
  assert.equal(
    targetOf(frozen, "py").sizeRatio,
    perfRatio(targetOf(frozen, "py").totalSizeBytes ?? 0, js.totalSizeBytes ?? 0),
  );

  // And the helper itself refuses a non-positive baseline.
  assert.equal(perfRatio(5, 0), null);
  assert.equal(perfRatio(5, -1), null);
  assert.equal(perfRatio(5, Number.NaN), null);
  assert.equal(perfRatio(5, 2), 2.5);
  assert.equal(perfRatio(1, 3), 0.333);
});

test("benchmark perf: a failed run is a failure, not a measurement", () => {
  const failing: PerfExecutor = (request) =>
    request.program.id === "recursive-fib"
      ? { ok: false, output: "", error: "the js program recursive-fib exited with status 1: boom" }
      : { ok: true, output: request.program.expectedOutput, error: null };

  const benchmark = runPerfBenchmark({
    clock: steppingClock(5).clock,
    toolchains: JS_ONLY,
    execute: failing,
  });
  const js = targetOf(benchmark, "js");
  assert.equal(js.ok, false, "one failed program makes the target not ok");
  const failed = js.runs.find((run) => run.programId === "recursive-fib");
  assert.ok(failed !== undefined);
  assert.equal(failed.status, "failed");
  assert.equal(failed.outputMatched, false);
  assert.equal(failed.error, "the js program recursive-fib exited with status 1: boom");
  assert.equal(failed.ms, 5, "the run was timed, and the time is reported with the failure");
  assert.equal(formatPerfRun(failed).includes("output wrong"), true);

  // A runtime that reports success but prints something else is also a failure.
  const wrongOutput: PerfExecutor = (request) => ({
    ok: true,
    output: request.program.id === "loop-sum" ? "42" : request.program.expectedOutput,
    error: null,
  });
  const wrong = runPerfBenchmark({
    clock: steppingClock(5).clock,
    toolchains: JS_ONLY,
    execute: wrongOutput,
  });
  const wrongJs = targetOf(wrong, "js");
  assert.equal(wrongJs.ok, false);
  const wrongRun = wrongJs.runs.find((run) => run.programId === "loop-sum");
  assert.ok(wrongRun !== undefined);
  assert.equal(wrongRun.status, "failed");
  assert.equal(wrongRun.outputMatched, false);
  assert.equal(wrongRun.output, "42");
  assert.match(wrongRun.error ?? "", /printed "42", expected "200000010000000"/);
});

test("benchmark perf: the toolchain probe decides availability", () => {
  const yes: PerfProbe = () => true;
  const no: PerfProbe = () => false;
  const probed: string[] = [];
  const recording: PerfProbe = (command, args) => {
    probed.push(`${command} ${args.join(" ")}`.trim());
    return true;
  };

  assert.deepEqual(detectToolchain("js", yes), { available: true, reason: null });
  assert.deepEqual(detectToolchain("py", no), {
    available: false,
    reason: "python3 is not on PATH",
  });
  assert.deepEqual(detectToolchain("ts", no), {
    available: false,
    reason: PERF_TOOLCHAINS.ts.missing,
  });
  assert.match(detectToolchain("ts", no).reason ?? "", /--experimental-strip-types/);

  const all = detectToolchains(PERF_TARGETS, recording);
  assert.equal(probed.length, 3, "one probe per target");
  assert.equal(all.js.available, true);
  assert.equal(all.py.available, true);
  assert.equal(all.ts.available, true);

  const some = detectToolchains(["js"], no);
  assert.equal(some.js.available, false, "the probe said no");
  assert.equal(some.py.available, false);

  // The real probe of the runtime this test runs on: node exists, so js is available.
  assert.equal(probeCommand(process.execPath, ["--version"]), true);
  assert.equal(probeCommand("setu-no-such-runtime", ["--version"]), false);
  assert.deepEqual(detectToolchain("js"), { available: true, reason: null });

  // A target the toolchain map names is taken as given: the probe is not asked about it.
  const probedTargets: string[] = [];
  const given = runPerfBenchmark({
    clock: steppingClock(1).clock,
    toolchains: { js: { available: false, reason: "no node" } },
    probe: (command) => {
      probedTargets.push(command);
      return true;
    },
    execute: recordingExecutor().execute,
  });
  assert.equal(
    probedTargets.length,
    2,
    "the probe is asked about py and ts, and not about the js the map named",
  );
  assert.equal(targetOf(given, "js").status, "unavailable");
  assert.equal(targetOf(given, "js").reason, "no node");

  // With no toolchain map at all, the probe decides, and the baseline can be missing.
  const probedBenchmark = runPerfBenchmark({
    clock: steppingClock(1).clock,
    probe: no,
    execute: recordingExecutor().execute,
  });
  for (const entry of probedBenchmark.targets) {
    assert.equal(entry.status, "unavailable");
    assert.equal(entry.timeRatio, null);
  }
});

test("benchmark perf: the baseline is measured even when the request leaves it out", () => {
  const { execute } = recordingExecutor();
  // js: 7 + 14 + 7 = 28 ms.  py: 14 + 28 + 14 = 56 ms.
  const benchmark = runPerfBenchmark({
    targets: ["py"],
    clock: scriptedClock([0, 7, 7, 21, 21, 28, 0, 14, 14, 42, 42, 56]).clock,
    toolchains: { js: { available: true, reason: null }, py: { available: true, reason: null } },
    execute,
  });
  assert.deepEqual(
    benchmark.targets.map((entry) => entry.target),
    ["js", "py"],
    "the baseline is inserted and reported first",
  );
  assert.equal(targetOf(benchmark, "js").totalMs, 28);
  assert.equal(targetOf(benchmark, "js").timeRatio, 1);
  assert.equal(targetOf(benchmark, "py").totalMs, 56);
  assert.equal(targetOf(benchmark, "py").timeRatio, 2);

  assert.throws(
    () => runPerfBenchmark({ targets: ["rb" as never] }),
    /unknown target "rb" \(expected js, py, ts\)/,
  );
});

test("benchmark perf: executeProgram runs an emitted program and reports a failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "setu-perf-test-"));
  const program = PERF_PROGRAMS[1];
  assert.ok(program !== undefined);
  try {
    const ok = executeProgram({
      target: "js",
      program,
      code: 'console.log("832040");\n',
      dir,
      toolchain: PERF_TOOLCHAINS.js,
    });
    assert.deepEqual(ok, { ok: true, output: "832040", error: null });

    const crashed = executeProgram({
      target: "js",
      program,
      code: 'throw new Error("boom");\n',
      dir,
      toolchain: PERF_TOOLCHAINS.js,
    });
    assert.equal(crashed.ok, false);
    assert.ok(crashed.error !== null && crashed.error.includes("boom"), "the error names the cause");
    assert.equal(crashed.output, "");

    const missing = executeProgram({
      target: "py",
      program,
      code: "print(1)\n",
      dir,
      toolchain: { ...PERF_TOOLCHAINS.py, command: "setu-no-such-runtime" },
    });
    assert.equal(missing.ok, false);
    assert.match(missing.error ?? "", /could not start setu-no-such-runtime/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("benchmark perf: the report is a pure function of the options", () => {
  const run = (): PerfBenchmark =>
    runPerfBenchmark({
      clock: scriptedClock([0, 10, 10, 20, 20, 30, 0, 40, 40, 60, 60, 70]).clock,
      toolchains: {
        js: { available: true, reason: null },
        py: { available: true, reason: null },
        ts: { available: false, reason: "no TypeScript runtime" },
      },
      execute: recordingExecutor().execute,
    });

  const first = run();
  const second = run();
  assert.deepEqual(first, second, "the same options give the same report");
  assert.equal(JSON.stringify(first), JSON.stringify(second));

  const text = JSON.stringify(first);
  assert.ok(!text.includes("setu-perf-"), "no temporary path");
  assert.ok(!text.includes(dirname(fileURLToPath(import.meta.url))), "no path of the test file");
  assert.ok(!text.includes(String(process.pid)), "no process id");

  const formatted = formatPerfBenchmark(first);
  assert.equal(formatted, formatPerfBenchmark(second));
  assert.deepEqual(
    formatted
      .trimEnd()
      .split("\n")
      .map((line) => line.trim().split(/[\s[]/)[0] ?? ""),
    [
      "per-target",
      "js",
      "loop-sum",
      "recursive-fib",
      "string-build",
      "py",
      "loop-sum",
      "recursive-fib",
      "string-build",
      "ts",
    ],
    "a header, one line per measured target and one per run, and the unavailable target",
  );
});

test("benchmark perf: the default clock is the runtime's monotonic timer", () => {
  const before = defaultPerfClock();
  const after = defaultPerfClock();
  assert.equal(typeof before, "number");
  assert.ok(after >= before, "the default clock does not go backwards");
});
