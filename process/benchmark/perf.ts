/** Setu compiler — the per-target performance benchmark and its ratios (WP-104).
 *
 * Plan: WP-104 ("Per-target performance benchmark and ratios"), AGT-0056 / bench-agent ("Owns the
 * token benchmark and the performance benchmark and their reports"), PROC-023 /
 * benchmark-method.md ("How the token and performance benchmarks are run and reported"), and the
 * target list of `docs/setu-plan/04-backends/INDEX.md`.
 *
 * The token benchmark (`process/benchmark/run.ts`, `report.ts`) measures how many tokens a reader
 * spends. This package measures the other half: how long the *compiled* program takes on each
 * target, and how big the emitted file is, relative to the JavaScript baseline.
 *
 * ## The programs
 *
 * `PERF_PROGRAMS` is a small fixed set of three compute-heavy Setu programs — one of each kind
 * the plan names: a loop, a recursion and a string program:
 *
 *     loop-sum     loop       a while loop over 20,000,000 integers, summed            -> 200000010000000
 *     recursive-fib recursion  naive double recursion, fib(30)                         -> 832040
 *     string-build  string     100,000 string concatenations, then 200,000 indexed
 *                             character tests over the result                           -> 100000
 *
 * Each is a complete module that prints exactly one line, `expectedOutput`. The sources are held
 * here as text and a copy of each lives in `tests/fixtures/benchmark-perf/`; the acceptance test
 * holds the two to the same bytes, so the fixture is the readable copy and the module is the one
 * the benchmark runs. A program that prints anything other than its `expectedOutput` is a
 * **failed** run, not a measurement: a timing of a program that computed the wrong answer is
 * worth nothing.
 *
 * ## The targets and their toolchains
 *
 * `PERF_TARGETS` is the runnable target set of this build — `js`, `py`, `ts`, the three the build
 * driver can emit (`src/build/targets.ts`) — and `PERF_BASELINE_TARGET` is `js`, the target every
 * ratio is taken against.
 *
 * A target is only measured when its runtime exists. `PERF_TOOLCHAINS` says what each target
 * needs: `node` for `js`, `python3` for `py`, and a TypeScript runtime (`node` with
 * `--experimental-strip-types`, Node >= 22.6) for `ts`. `detectToolchain` probes it by running
 * the runtime with a harmless argument and checking the exit status. A target whose toolchain is
 * missing is reported with `status: "unavailable"` and a `reason` a person can read ("python3 is
 * not on PATH"); it is never reported as a zero time, a ratio of 0 or a ratio of 1. That is the
 * honest answer: the benchmark did not measure it.
 *
 * ## The clock
 *
 * `PerfClock` is `() => number`, a monotonic millisecond timestamp — the same shape as the
 * scheduler's clock (`src/runtime/scheduler.ts`), and the only ambient input this module has. The
 * default is `defaultPerfClock` (`performance.now()`). The clock is read **exactly twice per
 * measured run and never otherwise**: once before the compiled program is started and once after
 * it has finished; the run's `ms` is the difference. An unavailable target and a program the
 * compiler refused to emit are never timed, so they read the clock zero times. A scripted clock
 * therefore gives exact arithmetic — `runPerfBenchmark({ clock: () => (t += 10) })` reports
 * exactly 10 ms per run — and the acceptance test times a whole run with one, so the test never
 * waits on a stopwatch.
 *
 * What `ms` measures is the **run of the compiled program in its target runtime**, end to end:
 * starting the runtime process, executing the module and printing its line. It does not measure
 * the compile (the front end and the backend are the same compiler for every target and the
 * `sizeBytes` metric is what the compiler's output costs) and it is not a CPU-time measurement.
 * The ratio of two targets therefore compares whole runs, runtime start-up included; that is the
 * number a user waits for.
 *
 * ## The ratios
 *
 * For every target the report carries, and for every program of it:
 *
 *     totalMs         the sum of the run times that were measured
 *     timeRatio       totalMs / the baseline's totalMs      (1 for the baseline)
 *     totalSizeBytes  the sum of the emitted source sizes, in UTF-8 bytes
 *     sizeRatio       totalSizeBytes / the baseline's      (1 for the baseline)
 *
 * A ratio is rounded to three decimal places (`PERF_RATIO_PLACES`), and it is `null` — never a
 * made-up number — when it cannot be taken: the target is unavailable, the run failed before it
 * was timed, or the baseline total is not positive (a clock that never advanced). The baseline's
 * own ratios are exactly 1 when its total is positive. The baseline is always measured: a request
 * that leaves `js` out of `targets` still gets `js` measured and reported first, because a ratio
 * without its baseline means nothing.
 *
 * `ok` on a target is true when its toolchain was present and every program of it ran and printed
 * its `expectedOutput`.
 *
 * ## Running and injecting
 *
 * `runPerfBenchmark(options)` is the whole benchmark. It compiles each program once (one
 * `runFrontEnd` per program, shared by every target), emits it per target, and runs it through
 * `PerfExecutor`. The default executor, `executeProgram`, writes the emitted source to a file in
 * a temporary directory (`mkdtempSync`, removed afterwards) and spawns the target's runtime on it
 * with a 20-second timeout (`PERF_RUN_TIMEOUT_MS`). Every ambient input is injectable —
 * `clock`, `toolchains`, `probe`, `execute`, `programs`, `targets`, `workDir` — so a test can
 * script the timings, fake the toolchain probe, or replace the executor, and get a report that is
 * a pure function of its options. The report carries no path of its own, no timestamp and no
 * process id; a failed run's `error` is the runtime's own one-line reason, with the temporary
 * file's path stripped.
 *
 * `formatPerfTarget` and `formatPerfBenchmark` render a result as the lines a report prints.
 *
 * ## Gaps
 *
 *   - three programs of one kind each is a smoke test of the target, not a benchmark suite: the
 *     numbers say how the three fixed programs behave, and nothing about a general program;
 *   - the `ts` target needs a TypeScript runtime and Node 20 (the engine of this build) has
 *     none, so on Node 20 `ts` is reported unavailable. The emitted TypeScript is the same code
 *     the JS backend emits plus type annotations, but the `ts` run path is not exercised by this
 *     build's test suite on Node 20 — it is untested until a Node with `--experimental-strip-types`
 *     runs it;
 *   - `py` and `ts` are only measured when their runtime is present; on a machine without
 *     `python3` the report says so rather than estimating;
 *   - the timed region is the whole runtime process (see "The clock"), so for the smallest of the
 *     three programs the runtime's start-up is a large part of the number;
 *   - no warm-up, no repetition and no spread: one run per program per target, so a ratio carries
 *     no confidence interval;
 *   - the size metric is the emitted source bytes only: no gzip, no runtime shim separated out, no
 *     instruction count.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { emitJsModule } from "../../src/backend/js/emit.js";
import { emitPyModule } from "../../src/backend/py/emit.js";
import { emitTsModule } from "../../src/backend/ts/emit.js";
import { runFrontEnd } from "../../src/build/pipeline.js";
import type { Diagnostic } from "../../src/frontend/token.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The targets the performance benchmark runs, in the order a report lists them. */
export const PERF_TARGETS = ["js", "py", "ts"] as const;

/** One target the performance benchmark can run. */
export type PerfTarget = (typeof PERF_TARGETS)[number];

/** The target every ratio is taken against. */
export const PERF_BASELINE_TARGET: PerfTarget = "js";

/** The kinds of program the fixed set holds, one program each. */
export const PERF_PROGRAM_KINDS = ["loop", "recursion", "string"] as const;

/** One kind of compute-heavy program: a loop, a recursion or string work. */
export type PerfProgramKind = (typeof PERF_PROGRAM_KINDS)[number];

/** How many decimal places a ratio is rounded to. */
export const PERF_RATIO_PLACES = 3;

/** How long one run of one compiled program may take before it is killed. */
export const PERF_RUN_TIMEOUT_MS = 20_000;

/** How long one toolchain probe may take. */
export const PERF_PROBE_TIMEOUT_MS = 10_000;

/** One compute-heavy Setu program of the fixed set. */
export interface PerfProgram {
  /** The program's id: the name its fixture file carries (`loop-sum.setu`). */
  readonly id: string;
  readonly kind: PerfProgramKind;
  /** One line naming what the program computes. */
  readonly title: string;
  /** The Setu source: one module that prints exactly one line. */
  readonly source: string;
  /** The one line the program prints, without the trailing newline. */
  readonly expectedOutput: string;
}

/** The fixed program set: one loop, one recursion, one string program. */
export const PERF_PROGRAMS: readonly PerfProgram[] = Object.freeze([
  Object.freeze({
    id: "loop-sum",
    kind: "loop",
    title: "a while loop over 20,000,000 integers, summed",
    source: [
      "// WP-104 performance program: a while loop over 20,000,000 integers.",
      "fn sum_loop(n: int) -> int {",
      "  let mut total = 0",
      "  let mut i = 1",
      "  while i <= n {",
      "    total += i",
      "    i += 1",
      "  }",
      "  return total",
      "}",
      "",
      "print(sum_loop(20000000))",
      "",
    ].join("\n"),
    expectedOutput: "200000010000000",
  }),
  Object.freeze({
    id: "recursive-fib",
    kind: "recursion",
    title: "naive double recursion, fib(30)",
    source: [
      "// WP-104 performance program: naive double recursion, fib(30).",
      "fn fib(n: int) -> int {",
      "  if n < 2 {",
      "    return n",
      "  }",
      "  return fib(n - 1) + fib(n - 2)",
      "}",
      "",
      "print(fib(30))",
      "",
    ].join("\n"),
    expectedOutput: "832040",
  }),
  Object.freeze({
    id: "string-build",
    kind: "string",
    title: "100,000 string concatenations, then 200,000 indexed character tests",
    source: [
      "// WP-104 performance program: 100,000 string concatenations, then 200,000 indexed",
      "// character tests over the result.",
      "fn repeat_join(n: int) -> string {",
      '  let mut out = ""',
      "  let mut i = 0",
      "  while i < n {",
      '    out = out + "ab"',
      "    i += 1",
      "  }",
      "  return out",
      "}",
      "",
      "fn count_a(text: string, n: int) -> int {",
      "  let mut count = 0",
      "  let mut i = 0",
      "  while i < n {",
      '    if text[i] == "a" {',
      "      count += 1",
      "    }",
      "    i += 1",
      "  }",
      "  return count",
      "}",
      "",
      "let text = repeat_join(100000)",
      "print(count_a(text, 200000))",
      "",
    ].join("\n"),
    expectedOutput: "100000",
  }),
]);

/** The program with this id, or `undefined` when the fixed set has none. */
export function perfProgramById(id: string): PerfProgram | undefined {
  return PERF_PROGRAMS.find((program) => program.id === id);
}

/** A clock: a monotonically non-decreasing timestamp in milliseconds. The benchmark's one
 *  ambient input, and it is injectable so a run can be made deterministic. */
export type PerfClock = () => number;

/** The default clock: the high-resolution monotonic timer of the runtime. */
export function defaultPerfClock(): number {
  return performance.now();
}

/** What one target's runtime is: how to start it, what to probe it with and what its absence
 *  reads like. */
export interface PerfToolchain {
  readonly target: PerfTarget;
  /** The runtime command. */
  readonly command: string;
  /** The arguments placed before the program path (for `ts`, the strip-types flag). */
  readonly args: readonly string[];
  /** The file extension the emitted program is written with. */
  readonly extension: string;
  /** The arguments that probe the runtime: exit status 0 means the toolchain is there. */
  readonly probeArgs: readonly string[];
  /** The one line a report prints when the probe fails. */
  readonly missing: string;
}

/** What each target needs in order to run an emitted program. */
export const PERF_TOOLCHAINS: Readonly<Record<PerfTarget, PerfToolchain>> = Object.freeze({
  js: Object.freeze({
    target: "js",
    command: process.execPath,
    args: Object.freeze([]),
    extension: ".mjs",
    probeArgs: Object.freeze(["--version"]),
    missing: "node is not on PATH",
  }),
  py: Object.freeze({
    target: "py",
    command: "python3",
    args: Object.freeze([]),
    extension: ".py",
    probeArgs: Object.freeze(["--version"]),
    missing: "python3 is not on PATH",
  }),
  ts: Object.freeze({
    target: "ts",
    command: process.execPath,
    args: Object.freeze(["--experimental-strip-types"]),
    extension: ".mts",
    probeArgs: Object.freeze(["--experimental-strip-types", "--version"]),
    missing: "no TypeScript runtime: node with --experimental-strip-types (Node >= 22.6)",
  }),
});

/** Whether a target's toolchain was found, and why not when it was not. */
export interface ToolchainAvailability {
  readonly available: boolean;
  /** One line naming what is missing; `null` when the toolchain is available. */
  readonly reason: string | null;
}

/** A toolchain probe: does this command run with these arguments and exit 0? The default,
 *  `probeCommand`, spawns it; a test passes a scripted one. */
export type PerfProbe = (command: string, args: readonly string[]) => boolean;

/** The default probe: run the command with the arguments and report whether it exited 0. */
export function probeCommand(command: string, args: readonly string[]): boolean {
  const spawned = spawnSync(command, [...args], {
    encoding: "utf8",
    timeout: PERF_PROBE_TIMEOUT_MS,
  });
  return spawned.status === 0;
}

/** Probe one target's toolchain and report what was found. */
export function detectToolchain(
  target: PerfTarget,
  probe: PerfProbe = probeCommand,
): ToolchainAvailability {
  const toolchain = PERF_TOOLCHAINS[target];
  if (probe(toolchain.command, toolchain.probeArgs)) {
    return { available: true, reason: null };
  }
  return { available: false, reason: toolchain.missing };
}

/** Probe every target of `targets`, in the order given. */
export function detectToolchains(
  targets: readonly PerfTarget[] = PERF_TARGETS,
  probe: PerfProbe = probeCommand,
): Readonly<Record<PerfTarget, ToolchainAvailability>> {
  const detected: Record<PerfTarget, ToolchainAvailability> = {
    js: { available: false, reason: null },
    py: { available: false, reason: null },
    ts: { available: false, reason: null },
  };
  for (const target of PERF_TARGETS) {
    detected[target] =
      targets.includes(target)
        ? detectToolchain(target, probe)
        : { available: false, reason: PERF_TOOLCHAINS[target].missing };
  }
  return detected;
}

/** One compiled program handed to an executor. */
export interface PerfExecutionRequest {
  readonly target: PerfTarget;
  readonly program: PerfProgram;
  /** The emitted source the target runtime is asked to run. */
  readonly code: string;
  /** A directory the executor may write the emitted program into. */
  readonly dir: string;
  readonly toolchain: PerfToolchain;
}

/** What running one compiled program gave back. */
export interface PerfExecutionResult {
  /** True when the runtime ran the program to completion and exited 0. */
  readonly ok: boolean;
  /** The program's standard output, without the trailing newline. */
  readonly output: string;
  /** One line naming what went wrong; `null` when the run succeeded. */
  readonly error: string | null;
}

/** Runs one emitted program on its target runtime. The default is `executeProgram`; a test may
 *  pass its own. */
export type PerfExecutor = (request: PerfExecutionRequest) => PerfExecutionResult;

/** The default executor: write the emitted source to a file in `request.dir` and run it with the
 *  target's runtime, with a `PERF_RUN_TIMEOUT_MS` timeout. */
export function executeProgram(request: PerfExecutionRequest): PerfExecutionResult {
  const file = join(
    request.dir,
    `${request.target}-${request.program.id}${request.toolchain.extension}`,
  );
  writeFileSync(file, request.code, "utf8");
  const spawned = spawnSync(request.toolchain.command, [...request.toolchain.args, file], {
    encoding: "utf8",
    timeout: PERF_RUN_TIMEOUT_MS,
  });
  if (spawned.error !== undefined) {
    return {
      ok: false,
      output: "",
      error: `could not start ${request.toolchain.command} for ${request.program.id}: ${spawned.error.message}`,
    };
  }
  const stdout = spawned.stdout ?? "";
  const output = stdout.endsWith("\n") ? stdout.slice(0, -1) : stdout;
  if (spawned.status !== 0) {
    // The runtime's own header line is the path of the temporary file; it is dropped so a failed
    // run's error line names the cause and not a path that no longer exists.
    const lines = (spawned.stderr ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith(file));
    const detail = lines.find((line) => /error/i.test(line)) ?? lines[0] ?? "";
    const status = spawned.status === null ? "a signal" : `status ${spawned.status}`;
    return {
      ok: false,
      output,
      error: `the ${request.target} program ${request.program.id} exited with ${status}${detail === "" ? "" : `: ${detail}`}`,
    };
  }
  return { ok: true, output, error: null };
}

/** One program run on one target. */
export interface PerfProgramRun {
  readonly programId: string;
  readonly kind: PerfProgramKind;
  /** `"measured"` when the program ran and printed its expected line; `"failed"` otherwise. */
  readonly status: "measured" | "failed";
  /** The run's time in milliseconds as the clock reported it; `null` when it was never timed. */
  readonly ms: number | null;
  /** `ms` relative to the baseline's run of the same program; `null` when it cannot be taken. */
  readonly timeRatio: number | null;
  /** The emitted source size in UTF-8 bytes. */
  readonly sizeBytes: number;
  /** `sizeBytes` relative to the baseline's; `null` when it cannot be taken. */
  readonly sizeRatio: number | null;
  /** The line the program printed, or `null` when it never ran. */
  readonly output: string | null;
  readonly outputMatched: boolean;
  /** Every diagnostic code the front end and the backend reported for this program, in order. */
  readonly diagnosticCodes: readonly string[];
  /** One line naming what failed; `null` when the run succeeded. */
  readonly error: string | null;
}

/** One target measured: its runs and its ratios against the baseline. */
export interface TargetPerformance {
  readonly target: PerfTarget;
  /** `"unavailable"` when the target's toolchain is missing: nothing was run and nothing is
   *  claimed. */
  readonly status: "measured" | "unavailable";
  /** Why the target is unavailable; `null` when it is available. */
  readonly reason: string | null;
  readonly runs: readonly PerfProgramRun[];
  /** True when the toolchain was present and every program ran and printed its expected line. */
  readonly ok: boolean;
  /** The sum of the run times that were measured; `null` when there is none. */
  readonly totalMs: number | null;
  /** `totalMs` relative to the baseline's; 1 for the baseline; `null` when it cannot be taken. */
  readonly timeRatio: number | null;
  /** The sum of the emitted source sizes; `null` when the target was not measured. */
  readonly totalSizeBytes: number | null;
  /** `totalSizeBytes` relative to the baseline's; 1 for the baseline; `null` when it cannot be
   *  taken. */
  readonly sizeRatio: number | null;
}

/** A whole benchmark run: the baseline, the programs and one entry per target. */
export interface PerfBenchmark {
  /** The target every ratio is taken against. */
  readonly baseline: PerfTarget;
  /** The ids of the programs run, in the order they were run. */
  readonly programs: readonly string[];
  readonly targets: readonly TargetPerformance[];
}

/** What `runPerfBenchmark` may be told; every field is optional. */
export interface PerfBenchmarkOptions {
  /** The targets to measure. The baseline (`js`) is always measured and reported first, whether
   *  or not it is listed here. Default: every `PERF_TARGETS` entry. */
  readonly targets?: readonly PerfTarget[];
  /** The programs to run. Default: `PERF_PROGRAMS`. */
  readonly programs?: readonly PerfProgram[];
  /** The clock the run times are taken with. Default: `defaultPerfClock`. */
  readonly clock?: PerfClock;
  /** The toolchain availability to assume, per target. Default: probe the real toolchain. */
  readonly toolchains?: Partial<Record<PerfTarget, ToolchainAvailability>>;
  /** The probe used for a target `toolchains` does not name. Default: `probeCommand`. */
  readonly probe?: PerfProbe;
  /** How one emitted program is run. Default: `executeProgram`. */
  readonly execute?: PerfExecutor;
  /** Where emitted programs are written. Default: a fresh temporary directory, removed after. */
  readonly workDir?: string;
}

/** A ratio, rounded to `PERF_RATIO_PLACES` decimals; `null` when the baseline is not positive
 *  (there is nothing to divide by) or either number is not finite. */
export function perfRatio(value: number, baseline: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(baseline) || baseline <= 0) return null;
  const factor = 10 ** PERF_RATIO_PLACES;
  return Math.round((value / baseline) * factor) / factor;
}

/** The targets of one run: the requested ones plus the baseline, deduped, in canonical order
 *  `js, py, ts` (so the baseline, `js`, is always first). An unknown target is refused rather
 *  than dropped silently. */
function orderTargets(requested: readonly PerfTarget[]): readonly PerfTarget[] {
  for (const target of requested) {
    if (!(PERF_TARGETS as readonly string[]).includes(target)) {
      throw new Error(
        `unknown target ${JSON.stringify(target)} (expected ${PERF_TARGETS.join(", ")})`,
      );
    }
  }
  const chosen = new Set<PerfTarget>(requested);
  chosen.add(PERF_BASELINE_TARGET);
  return PERF_TARGETS.filter((target) => chosen.has(target));
}

/** One program through the front end, once, for every target. */
interface PreparedProgram {
  readonly program: PerfProgram;
  /** True when a front-end emission pass reported an error: there is nothing to emit. */
  readonly blocked: boolean;
  readonly hir: HirModule;
  /** Every front-end diagnostic code, in pass order. */
  readonly diagnosticCodes: readonly string[];
}

/** Run the front end over one program: lex, parse, lower, resolve, type check, effects, HIR. */
function prepareProgram(program: PerfProgram): PreparedProgram {
  const frontEnd = runFrontEnd(program.source);
  return {
    program,
    blocked: frontEnd.blocked,
    hir: frontEnd.hir,
    diagnosticCodes: frontEnd.diagnostics.map((diagnostic) => diagnostic.code),
  };
}

/** Emit one prepared program for one target. */
function emitTarget(
  target: PerfTarget,
  hir: HirModule,
): { readonly code: string; readonly diagnostics: readonly Diagnostic[] } {
  if (target === "js") return emitJsModule(hir);
  if (target === "py") return emitPyModule(hir);
  return emitTsModule(hir);
}

/** Time and check one program on one target: emit it, read the clock, run it, read the clock
 *  again, and compare what it printed with what it must print. The clock is read twice — and
 *  not at all when the program cannot be emitted. */
function measureProgram(
  target: PerfTarget,
  prepared: PreparedProgram,
  toolchain: PerfToolchain,
  context: { readonly clock: PerfClock; readonly execute: PerfExecutor; readonly workDir: string },
): PerfProgramRun {
  const program = prepared.program;
  const base = {
    programId: program.id,
    kind: program.kind,
    timeRatio: null,
    sizeRatio: null,
    outputMatched: false,
  } as const;

  if (prepared.blocked) {
    return {
      ...base,
      status: "failed",
      ms: null,
      sizeBytes: 0,
      output: null,
      diagnosticCodes: prepared.diagnosticCodes,
      error: `the front end refused ${program.id}: ${prepared.diagnosticCodes.join(", ")}`,
    };
  }

  const emitted = emitTarget(target, prepared.hir);
  const diagnosticCodes = [
    ...prepared.diagnosticCodes,
    ...emitted.diagnostics.map((diagnostic) => diagnostic.code),
  ];
  const sizeBytes = Buffer.byteLength(emitted.code, "utf8");
  const backendErrors = emitted.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (backendErrors.length > 0) {
    return {
      ...base,
      status: "failed",
      ms: null,
      sizeBytes,
      output: null,
      diagnosticCodes,
      error: `the ${target} backend refused ${program.id}: ${backendErrors
        .map((diagnostic) => diagnostic.code)
        .join(", ")}`,
    };
  }

  const before = context.clock();
  const executed = context.execute({
    target,
    program,
    code: emitted.code,
    dir: context.workDir,
    toolchain,
  });
  const after = context.clock();
  const ms = Math.max(0, after - before);
  const outputMatched = executed.ok && executed.output === program.expectedOutput;
  const error = executed.ok
    ? outputMatched
      ? null
      : `the ${target} program ${program.id} printed ${JSON.stringify(executed.output)}, expected ${JSON.stringify(program.expectedOutput)}`
    : (executed.error ?? `the ${target} program ${program.id} did not run`);

  return {
    ...base,
    status: outputMatched ? "measured" : "failed",
    ms,
    sizeBytes,
    output: executed.output,
    outputMatched,
    diagnosticCodes,
    error,
  };
}

/** One target's runs before the ratios are known. */
interface RawTarget {
  readonly target: PerfTarget;
  readonly availability: ToolchainAvailability;
  readonly runs: readonly PerfProgramRun[];
  readonly totalMs: number | null;
  readonly totalSizeBytes: number | null;
}

/** The sum of the run times that were measured, or `null` when there is none. */
function totalTime(runs: readonly PerfProgramRun[]): number | null {
  let total: number | null = null;
  for (const run of runs) {
    if (run.ms === null) continue;
    total = (total ?? 0) + run.ms;
  }
  return total;
}

/** Run the performance benchmark: compile the programs once, run each on every target whose
 *  toolchain exists, and report the times, the sizes and the ratios against the baseline. */
export function runPerfBenchmark(options: PerfBenchmarkOptions = {}): PerfBenchmark {
  const clock = options.clock ?? defaultPerfClock;
  const programs = options.programs ?? PERF_PROGRAMS;
  const targets = orderTargets(options.targets ?? PERF_TARGETS);
  const probe = options.probe ?? probeCommand;
  const execute = options.execute ?? executeProgram;
  const prepared = programs.map((program) => prepareProgram(program));

  const ownsWorkDir = options.workDir === undefined;
  const workDir = options.workDir ?? mkdtempSync(join(tmpdir(), "setu-perf-"));
  try {
    const raw: RawTarget[] = [];
    for (const target of targets) {
      const availability = options.toolchains?.[target] ?? detectToolchain(target, probe);
      if (!availability.available) {
        raw.push({
          target,
          availability,
          runs: [],
          totalMs: null,
          totalSizeBytes: null,
        });
        continue;
      }
      const toolchain = PERF_TOOLCHAINS[target];
      const runs: PerfProgramRun[] = [];
      for (const entry of prepared) {
        runs.push(measureProgram(target, entry, toolchain, { clock, execute, workDir }));
      }
      raw.push({
        target,
        availability,
        runs,
        totalMs: totalTime(runs),
        totalSizeBytes: runs.reduce((sum, run) => sum + run.sizeBytes, 0),
      });
    }

    const baseline = raw.find((entry) => entry.target === PERF_BASELINE_TARGET);
    const baselineRuns = new Map<string, PerfProgramRun>();
    for (const run of baseline?.runs ?? []) baselineRuns.set(run.programId, run);
    const baselineMs = baseline?.totalMs ?? null;
    const baselineSize = baseline?.totalSizeBytes ?? null;

    const reported: TargetPerformance[] = raw.map((entry) => {
      const runs = entry.runs.map((run): PerfProgramRun => {
        const baseRun = baselineRuns.get(run.programId);
        return {
          ...run,
          timeRatio:
            run.ms === null || baseRun === undefined || baseRun.ms === null
              ? null
              : perfRatio(run.ms, baseRun.ms),
          sizeRatio:
            baseRun === undefined ? null : perfRatio(run.sizeBytes, baseRun.sizeBytes),
        };
      });
      return {
        target: entry.target,
        status: entry.availability.available ? "measured" : "unavailable",
        reason: entry.availability.reason,
        runs,
        ok:
          entry.availability.available &&
          runs.length > 0 &&
          runs.every((run) => run.status === "measured" && run.outputMatched),
        totalMs: entry.totalMs,
        timeRatio:
          entry.totalMs === null || baselineMs === null
            ? null
            : perfRatio(entry.totalMs, baselineMs),
        totalSizeBytes: entry.totalSizeBytes,
        sizeRatio:
          entry.totalSizeBytes === null || baselineSize === null
            ? null
            : perfRatio(entry.totalSizeBytes, baselineSize),
      };
    });

    return {
      baseline: PERF_BASELINE_TARGET,
      programs: programs.map((program) => program.id),
      targets: reported,
    };
  } finally {
    if (ownsWorkDir) rmSync(workDir, { recursive: true, force: true });
  }
}

/** A time as the report prints it: milliseconds to three decimals, or a plain word when there is
 *  no time to print. */
function formatMs(ms: number | null): string {
  return ms === null ? "not timed" : `${ms.toFixed(3)} ms`;
}

/** A ratio as the report prints it: `x1.000`, or `n/a` when it cannot be taken. */
function formatRatio(ratio: number | null): string {
  return ratio === null ? "n/a" : `x${ratio.toFixed(PERF_RATIO_PLACES)}`;
}

/** One program run as the report's line. */
export function formatPerfRun(run: PerfProgramRun): string {
  const verdict = run.outputMatched ? "output ok" : "output wrong";
  return `${run.programId} [${run.kind}]: ${formatMs(run.ms)} (${formatRatio(run.timeRatio)}), ${run.sizeBytes} bytes (${formatRatio(run.sizeRatio)}), ${verdict}`;
}

/** One target as the report's line: the ratios, or the reason it is unavailable. */
export function formatPerfTarget(performance: TargetPerformance): string {
  if (performance.status === "unavailable") {
    return `${performance.target} [unavailable]: ${performance.reason ?? "toolchain missing"}`;
  }
  const time = `${formatMs(performance.totalMs)} (${formatRatio(performance.timeRatio)})`;
  const size = `${performance.totalSizeBytes ?? 0} bytes (${formatRatio(performance.sizeRatio)})`;
  return `${performance.target} [measured]: ${performance.runs.length} programs, ${time}, ${size}, ${performance.ok ? "ok" : "not ok"}`;
}

/** A whole benchmark as the report's lines: a header, one line per target and one per run. */
export function formatPerfBenchmark(benchmark: PerfBenchmark): string {
  const lines: string[] = [
    `per-target performance benchmark: ${benchmark.programs.length} programs, baseline ${benchmark.baseline} (ratio x1.000 is the baseline)`,
  ];
  for (const performance of benchmark.targets) {
    lines.push(formatPerfTarget(performance));
    for (const run of performance.runs) lines.push(`  ${formatPerfRun(run)}`);
  }
  return `${lines.join("\n")}\n`;
}
