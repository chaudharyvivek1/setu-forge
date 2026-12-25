/** Setu compiler — the differential fuzzer (WP-100).
 *
 * The fuzzer generates a Setu program from a seed, compiles it with two backends, runs both
 * modules and compares what they printed and how they exited. When the two disagree it reports
 * a *divergence*: the program source, the seed that produced it, and both outputs.
 *
 *     seed ──▶ generateProgram(seed) ──▶ source ──┬─▶ js target ──▶ stdout, exit code
 *                                                 └─▶ py target ──▶ stdout, exit code
 *                                                       │
 *                                                       ▼
 *                                          same? ──▶ ok, next seed
 *                                          no  ──▶ divergence { seed, program, outputs }
 *
 * ## Determinism
 *
 * Everything that decides *what* is compared is a function of `(seed, count)`: the programs come
 * from the seeded PRNG in `src/fuzz/prng.ts`, program `index` of a run uses
 * `deriveSeed(seed, index)`, and the report lists the programs in index order. So two runs with
 * the same seed and count compare the same programs and find the same divergences —
 * `deterministicView(report)` is the part of a report that is equal across the two runs, and
 * `reportDigest(report)` is a hash of it. The one field that is not reproducible is `elapsedMs`,
 * which is a measurement, not a result: it is kept out of both.
 *
 * ## The report
 *
 *   programs      how many programs the run generated
 *   ran           how many of them compiled on both targets and ran on both
 *   diverged      how many the two targets disagreed on
 *   compileErrors how many no target could compile (a generator problem, not a divergence)
 *   elapsedMs     how long the run took
 *   divergences   one record per divergence: seed, program, both outputs
 *
 * `ok` is true when nothing diverged and nothing failed to compile.
 *
 * ## What counts as a divergence
 *
 * The observable result of a target is its outcome (`ran` or `compile-error`), its standard
 * output with one trailing newline stripped (the last `print` ends its line) and its exit code.
 * A target that ran and one that could not compile diverge: one of the two backends has a gap
 * the other does not. Two targets that printed the same bytes and exited the same way agree.
 * Diagnostics are *not* compared: the two backends' pipelines report different families, and the
 * JavaScript pipeline runs the type checker while the Python one does not, so comparing them
 * would compare the front ends, not the backends.
 *
 * ## The budget
 *
 * "10,000 programs a week" is a budget, not a constant in the code: `count` is an option and the
 * report counts what was run. `src/fuzz/budget.ts` turns the weekly figure into a per-day count
 * and `src/fuzz/cli.ts` runs a whole budget from the command line. The test runs a small count
 * (a handful of programs, under a second) so the gate stays fast.
 *
 * Plan: WP-100 (differential fuzzer and 10k programs a week), T-038, T-039.
 */

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { normalizeStdout } from "../conformance/runner.js";
import { generateProgram } from "./generator.js";
import { deriveSeed } from "./prng.js";
import {
  DEFAULT_TARGET_TIMEOUT_MS,
  defaultTargets,
  type FuzzTarget,
  type TargetOutcome,
  type TargetRun,
} from "./targets.js";

/** The generator and the PRNG are the fuzzer's front half, so they are re-exported here: a caller
 *  that replays a divergence from its seed needs `generateProgram` and nothing else. */
export {
  EXCLUDED_CONSTRUCTS,
  generateProgram,
  generatePrograms,
  type GeneratedProgram,
} from "./generator.js";
export { deriveSeed, makePrng, programSeeds, type Prng } from "./prng.js";
export {
  defaultTargets,
  jsTarget,
  pyTarget,
  DEFAULT_TARGET_TIMEOUT_MS,
  type FuzzTarget,
  type TargetContext,
  type TargetOutcome,
  type TargetRun,
} from "./targets.js";

/** The seed a run uses when the caller does not give one. */
export const DEFAULT_FUZZ_SEED = 1;

/** How many programs a run generates when the caller does not say: small, so a call from a test
 *  stays fast. A real run passes `count` (see `src/fuzz/budget.ts` and `src/fuzz/cli.ts`). */
export const DEFAULT_FUZZ_COUNT = 10;

/** One target's observable result on one program: what a divergence report shows. */
export interface FuzzOutput {
  /** The target's name. */
  readonly target: string;
  /** Whether the module ran, or the backend reported an emission diagnostic. */
  readonly outcome: TargetOutcome;
  /** What the module printed, verbatim. */
  readonly stdout: string;
  /** The exit code of the run, or `null` when the module did not run. */
  readonly exitCode: number | null;
  /** Why the target produced no output, as one sentence, or `null`. */
  readonly detail: string | null;
}

/** Two targets disagreeing on one generated program. */
export interface FuzzDivergence {
  /** The seed that generates the program: `generateProgram(seed).source === program`. */
  readonly seed: number;
  /** The program source, verbatim. */
  readonly program: string;
  /** The targets that were compared, in order. */
  readonly targets: readonly string[];
  /** What each target produced, in the same order. */
  readonly outputs: readonly FuzzOutput[];
  /** What differs, as one sentence. */
  readonly detail: string;
}

/** One program of a run: the source, what each target did with it, and whether they agreed. */
export interface ProgramResult {
  /** The program seed. */
  readonly seed: number;
  /** The program source. */
  readonly source: string;
  /** What each target did, in target order. */
  readonly runs: readonly TargetRun[];
  /** True when every target compiled the program and ran it to an exit. */
  readonly ran: boolean;
  /** The divergence the program exposed, or `null` when the targets agreed. */
  readonly divergence: FuzzDivergence | null;
}

/** The report of one fuzzing run. */
export interface FuzzReport {
  /** The run seed. */
  readonly seed: number;
  /** The target names, in the order they were compared. */
  readonly targets: readonly string[];
  /** How many programs the run generated. */
  readonly programs: number;
  /** How many programs compiled and ran on every target. */
  readonly ran: number;
  /** How many programs the targets disagreed on. */
  readonly diverged: number;
  /** How many programs no target could compile. */
  readonly compileErrors: number;
  /** How long the run took, in milliseconds. The one field a report does not reproduce. */
  readonly elapsedMs: number;
  /** Every divergence, in program order. */
  readonly divergences: readonly FuzzDivergence[];
  /** True when nothing diverged and every program compiled. */
  readonly ok: boolean;
}

/** A report without its timing: the part two runs with the same seed and count must reproduce. */
export type DeterministicFuzzReport = Omit<FuzzReport, "elapsedMs">;

/** Options of one fuzzing run. */
export interface FuzzOptions {
  /** The run seed. `DEFAULT_FUZZ_SEED` by default. */
  readonly seed?: number;
  /** How many programs to generate. `DEFAULT_FUZZ_COUNT` by default. */
  readonly count?: number;
  /** The targets to compare, two or more. The JavaScript and Python backends by default. */
  readonly targets?: readonly FuzzTarget[];
  /** How long one emitted module may run, in milliseconds. `DEFAULT_TARGET_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
  /** The parent of the temporary directory the modules are written to. `os.tmpdir()`. */
  readonly tempParent?: string;
  /** Called after each program with the number done and the total. For a long CLI run. */
  readonly onProgress?: (done: number, total: number) => void;
}

/** The observable result of one target, as one string to compare: the outcome, the stdout with
 *  its trailing newline stripped, the exit code and whether the process was killed. */
function observable(run: TargetRun): string {
  return [
    run.outcome,
    run.outcome === "ran" ? normalizeStdout(run.stdout) : "",
    run.exitCode === null ? "null" : String(run.exitCode),
    run.timedOut ? "timeout" : "",
  ].join("|");
}

/** One target's result as a short phrase, for a divergence's detail sentence. */
function describeRun(run: TargetRun): string {
  if (run.outcome === "compile-error") {
    return `${run.target} reported a compile error [${run.diagnosticCodes.join(", ")}]`;
  }
  const stdout = normalizeStdout(run.stdout);
  const exit = run.timedOut ? "timed out" : `exited ${String(run.exitCode)}`;
  return `${run.target} printed ${JSON.stringify(stdout)} and ${exit}`;
}

/** The observable result of a target run, as a report shows it. */
function outputOf(run: TargetRun): FuzzOutput {
  return {
    target: run.target,
    outcome: run.outcome,
    stdout: run.stdout,
    exitCode: run.exitCode,
    detail: run.detail,
  };
}

/** Compare the runs of one program. Returns `null` when every target produced the same
 *  observable result, or fewer than two targets ran. */
export function detectFuzzDivergence(
  seed: number,
  source: string,
  runs: readonly TargetRun[],
): FuzzDivergence | null {
  if (runs.length < 2) return null;
  const first = runs[0];
  if (first === undefined) return null;
  const expected = observable(first);
  const differing = runs.filter((run) => observable(run) !== expected);
  if (differing.length === 0) return null;

  const detail = differing
    .map((run) => `${describeRun(first)} but ${describeRun(run)}`)
    .join("; ");
  return {
    seed,
    program: source,
    targets: runs.map((run) => run.target),
    outputs: runs.map(outputOf),
    detail,
  };
}

/** One target's run of one program, with the temp directory and timeout a caller supplies. */
function evaluateAll(
  targets: readonly FuzzTarget[],
  source: string,
  directory: string,
  timeoutMs: number,
  programIndex: number,
): TargetRun[] {
  return targets.map((target) =>
    target.evaluate(source, { directory, timeoutMs, programIndex }),
  );
}

/** The result of one program: generate it from the seed, run every target on it, compare. */
export interface FuzzProgramOptions {
  /** The targets to compare. The JavaScript and Python backends by default. */
  readonly targets?: readonly FuzzTarget[];
  /** How long one emitted module may run, in milliseconds. */
  readonly timeoutMs?: number;
  /** The temporary directory the modules are written to. `os.tmpdir()` by default. */
  readonly tempParent?: string;
  /** The program's index in a run, used only for the emitted file's name. */
  readonly programIndex?: number;
}

/** Generate the program of one seed, run every target on it and compare the results.
 *
 * This is the unit a divergence report is about: `generateProgram(seed).source` is the program,
 * and `result.divergence.seed` is the seed to pass back here to reproduce it. It makes its own
 * temporary directory and removes it before returning. */
export function fuzzProgram(seed: number, options: FuzzProgramOptions = {}): ProgramResult {
  const targets = options.targets ?? defaultTargets();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS;
  const program = generateProgram(seed);
  const directory = mkdtempSync(join(options.tempParent ?? tmpdir(), "setu-fuzz-one-"));
  try {
    const runs = evaluateAll(targets, program.source, directory, timeoutMs, options.programIndex ?? 0);
    return {
      seed: program.seed,
      source: program.source,
      runs,
      ran: runs.every((run) => run.outcome === "ran"),
      divergence: detectFuzzDivergence(program.seed, program.source, runs),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Run the differential fuzzer over `count` programs generated from `seed`.
 *
 * Program `index` uses `deriveSeed(seed, index)`, so the run is a pure function of
 * `(seed, count, targets)` apart from the time it took. The emitted modules of all programs of
 * the run go into one temporary directory, which is removed before the function returns — the
 * report carries the sources, not the files. */
export function runDifferential(options: FuzzOptions = {}): FuzzReport {
  const started = Date.now();
  const seed = options.seed ?? DEFAULT_FUZZ_SEED;
  const count = options.count ?? DEFAULT_FUZZ_COUNT;
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`count must be an integer >= 0, got ${String(count)}`);
  }
  const targets = options.targets ?? defaultTargets();
  if (targets.length < 2) {
    throw new RangeError("the differential fuzzer needs at least two targets to compare");
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS;
  const directory = mkdtempSync(join(options.tempParent ?? tmpdir(), "setu-fuzz-"));

  let ran = 0;
  let compileErrors = 0;
  const divergences: FuzzDivergence[] = [];
  try {
    for (let index = 0; index < count; index++) {
      const programSeed = deriveSeed(seed, index);
      const program = generateProgram(programSeed);
      const runs = evaluateAll(targets, program.source, directory, timeoutMs, index);
      const divergence = detectFuzzDivergence(programSeed, program.source, runs);
      if (divergence !== null) {
        divergences.push(divergence);
      } else if (runs.every((run) => run.outcome === "ran")) {
        ran += 1;
      } else {
        compileErrors += 1;
      }
      if (options.onProgress !== undefined) options.onProgress(index + 1, count);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  const elapsedMs = Date.now() - started;
  return {
    seed,
    targets: targets.map((target) => target.name),
    programs: count,
    ran,
    diverged: divergences.length,
    compileErrors,
    elapsedMs,
    divergences,
    ok: divergences.length === 0 && compileErrors === 0,
  };
}

/** The part of a report that two runs with the same seed and count must reproduce: everything
 *  but the time the run took. */
export function deterministicView(report: FuzzReport): DeterministicFuzzReport {
  const { elapsedMs: _elapsedMs, ...rest } = report;
  return rest;
}

/** A stable hash of `deterministicView(report)`: two runs with the same seed and count give the
 *  same digest. Used by the acceptance test and by a caller that records what was fuzzed. */
export function reportDigest(report: FuzzReport): string {
  return createHash("sha256")
    .update(JSON.stringify(deterministicView(report)))
    .digest("hex");
}

/** The report as text: a few lines a person reads, then one block per divergence. */
export function formatFuzzReport(report: FuzzReport): string {
  const lines: string[] = [
    `differential fuzz: seed ${String(report.seed)}, targets ${report.targets.join(" vs ")}`,
    `programs ${String(report.programs)}, ran ${String(report.ran)}, diverged ${String(report.diverged)}, compile errors ${String(report.compileErrors)}, ${String(report.elapsedMs)} ms`,
    report.ok ? "ok: the targets agree on every program" : "FAILED: the targets disagree",
  ];
  for (const divergence of report.divergences) {
    lines.push("", `--- divergence, seed ${String(divergence.seed)} ---`);
    lines.push(divergence.detail);
    lines.push(`program (generateProgram(${String(divergence.seed)})):`);
    lines.push(
      ...divergence.program
        .replace(/\n$/, "")
        .split("\n")
        .map((line) => `  ${line}`),
    );
    for (const output of divergence.outputs) {
      lines.push(
        `output ${output.target}: ${output.outcome}, exit ${output.exitCode === null ? "null" : String(output.exitCode)}, stdout ${JSON.stringify(output.stdout)}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

/** A divergence as one JSON value, for `--json` and for a file a bug report can attach. */
export function divergenceToJson(divergence: FuzzDivergence): Record<string, unknown> {
  return {
    seed: divergence.seed,
    program: divergence.program,
    targets: divergence.targets,
    detail: divergence.detail,
    outputs: divergence.outputs.map((output) => ({
      target: output.target,
      outcome: output.outcome,
      stdout: output.stdout,
      exitCode: output.exitCode,
      detail: output.detail,
    })),
  };
}
