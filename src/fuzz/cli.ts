/** Setu compiler — the differential fuzzer's command line (WP-100).
 *
 * Runs the fuzzer for a seed and a count and prints the report, so the "10,000 programs a week"
 * budget is a command a scheduled job can run:
 *
 *     node dist/src/fuzz/cli.js --seed 1 --count 1428
 *     node dist/src/fuzz/cli.js --seed 7 --weekly            # one day of the weekly budget
 *     node dist/src/fuzz/cli.js --seed 1 --count 20 --json   # the report as JSON
 *
 * The exit code is 0 when nothing diverged and every program compiled, 1 when a divergence was
 * found (the report names the seeds to replay), and 2 for a bad command line.
 *
 * `--weekly` takes the plan's 10,000-programs-a-week figure and runs one day of it: the count is
 * `countForDay(budgetPlan(weekly), 0)`. Pass `--count` to override, or `--day N` to pick another
 * day of the week.
 *
 * Plan: WP-100 (differential fuzzer and 10k programs a week).
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { budgetPlan, countForDay, WEEKLY_PROGRAM_BUDGET } from "./budget.js";
import {
  DEFAULT_FUZZ_COUNT,
  DEFAULT_FUZZ_SEED,
  divergenceToJson,
  formatFuzzReport,
  runDifferential,
  type FuzzOptions,
  type FuzzReport,
} from "./differential.js";

/** What the command line asked for. */
export interface CliOptions {
  readonly seed: number;
  readonly count: number;
  readonly json: boolean;
  readonly timeoutMs: number | null;
  readonly help: boolean;
}

/** The usage text. */
export const USAGE = [
  "usage: node dist/src/fuzz/cli.js [options]",
  "",
  "  --seed N       the run seed (default 1); the same seed always compares the same programs",
  "  --count N      how many programs to generate (default 10)",
  "  --weekly       one day of the 10,000-programs-a-week budget instead of --count",
  "  --day N        which day of the week with --weekly (0-6, default 0)",
  "  --timeout MS   how long one emitted module may run (default 5000)",
  "  --json         print the report as JSON",
  "  --help         print this text",
  "",
  "exit code: 0 when the targets agree, 1 when a divergence was found, 2 on a bad command line",
].join("\n");

/** Parse a non-negative integer option value, or throw. */
function integerOption(name: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${name} needs a value`);
  if (!/^[0-9]+$/.test(value)) throw new Error(`${name} needs a non-negative integer, got ${value}`);
  return Number.parseInt(value, 10);
}

/** Parse the command line. Throws on a bad option, with the message the CLI prints. */
export function parseCliArgs(argv: readonly string[]): CliOptions {
  let seed = DEFAULT_FUZZ_SEED;
  let count: number | null = null;
  let weekly = false;
  let day = 0;
  let json = false;
  let timeoutMs: number | null = null;
  let help = false;

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === undefined) continue;
    switch (argument) {
      case "--seed":
        seed = integerOption("--seed", argv[index + 1]);
        index += 1;
        break;
      case "--count":
        count = integerOption("--count", argv[index + 1]);
        index += 1;
        break;
      case "--weekly":
        weekly = true;
        break;
      case "--day":
        day = integerOption("--day", argv[index + 1]);
        index += 1;
        break;
      case "--timeout":
        timeoutMs = integerOption("--timeout", argv[index + 1]);
        index += 1;
        break;
      case "--json":
        json = true;
        break;
      case "--help":
      case "-h":
        help = true;
        break;
      default:
        throw new Error(`unknown option ${argument}`);
    }
  }

  if (weekly && day >= 7) throw new Error(`--day must be 0-6, got ${String(day)}`);
  const resolvedCount = count ?? (weekly ? countForDay(budgetPlan(WEEKLY_PROGRAM_BUDGET), day) : DEFAULT_FUZZ_COUNT);
  return { seed, count: resolvedCount, json, timeoutMs, help };
}

/** Run the fuzzer for the parsed options and return the report. */
export function runCli(options: CliOptions, onProgress?: (done: number, total: number) => void): FuzzReport {
  const fuzzOptions: FuzzOptions = {
    seed: options.seed,
    count: options.count,
    ...(options.timeoutMs === null ? {} : { timeoutMs: options.timeoutMs }),
    ...(onProgress === undefined ? {} : { onProgress }),
  };
  return runDifferential(fuzzOptions);
}

/** The CLI: returns the exit code. */
export function main(argv: readonly string[]): number {
  let options: CliOptions;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`fuzz: ${message}\n${USAGE}\n`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const report = runCli(options, (done, total) => {
    if (done % 100 === 0 || done === total) process.stderr.write(`fuzz: ${String(done)}/${String(total)}\n`);
  });
  if (options.json) {
    const payload = {
      seed: report.seed,
      targets: report.targets,
      programs: report.programs,
      ran: report.ran,
      diverged: report.diverged,
      compileErrors: report.compileErrors,
      elapsedMs: report.elapsedMs,
      ok: report.ok,
      divergences: report.divergences.map(divergenceToJson),
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(formatFuzzReport(report));
  }
  return report.ok ? 0 : 1;
}

/** True when this module is the process's entry point, so importing it in a test runs nothing. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
