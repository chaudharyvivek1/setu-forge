/** WP-100 acceptance test — the differential fuzzer.
 *
 * The fuzzer generates Setu programs from a seed (`src/fuzz/generator.ts`), compiles each one with
 * the JavaScript backend and the Python backend (`src/fuzz/targets.ts`), runs both modules and
 * compares what they printed and how they exited (`src/fuzz/differential.ts`). A difference is a
 * *divergence*: the report names the seed, the program and both outputs.
 *
 * Sections of the test:
 *   1. the seed: the same seed generates the same program twice, different seeds differ, and the
 *      PRNG is the fuzzer's own — no `Math.random` anywhere in `src/fuzz`;
 *   2. the generator: the pinned programs of `tests/fixtures/fuzz/pinned-programs.json` still
 *      come out of their seeds, they are well-formed Setu (a capped `while` keeps its step), and
 *      both backends print what the fixture records;
 *   3. the acceptance run, "fuzz: differential fuzzer": a fixed seed generates the same program
 *      twice; N programs compile on both targets and the two targets agree (a divergence would
 *      be reported with its seed); the report is deterministic — programs, ran, diverged and
 *      the divergence records are the same on two runs, only the time is not;
 *   4. a divergence is reported: a target that prints one extra byte makes the fuzzer report the
 *      seed, the program and both outputs, and the seed reproduces the program; a target that
 *      cannot compile against one that ran is a divergence too;
 *   5. the known divergence: `tests/fixtures/fuzz/known-divergence.setu` is a program the two
 *      real backends disagree on (an int past 2^53, which JavaScript's double cannot hold) —
 *      the comparison finds it and records both outputs, so the fuzzer is known not to be
 *      vacuous;
 *   6. the budget: 10,000 programs a week split over seven days adds back up to 10,000;
 *   7. the command line: the options, the weekly budget mode, and the report as text and JSON.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  budgetPlan,
  countForDay,
  DAYS_PER_WEEK,
  remainingBudget,
  sumCounts,
  WEEKLY_PROGRAM_BUDGET,
  withinBudget,
} from "../../src/fuzz/budget.js";
import { parseCliArgs, USAGE } from "../../src/fuzz/cli.js";
import {
  DEFAULT_FUZZ_COUNT,
  DEFAULT_FUZZ_SEED,
  detectFuzzDivergence,
  deterministicView,
  divergenceToJson,
  formatFuzzReport,
  fuzzProgram,
  reportDigest,
  runDifferential,
  type FuzzDivergence,
  type FuzzReport,
} from "../../src/fuzz/differential.js";
import { EXCLUDED_CONSTRUCTS, generateProgram, generatePrograms } from "../../src/fuzz/generator.js";
import { deriveSeed, makePrng, programSeeds } from "../../src/fuzz/prng.js";
import {
  defaultTargets,
  jsTarget,
  pyTarget,
  type FuzzTarget,
  type TargetRun,
} from "../../src/fuzz/targets.js";

/** The compiled test runs from dist/tests/fuzz, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "fuzz");
const FUZZ_SOURCE = join(ROOT, "src", "fuzz");

/** The seed and the program count of the acceptance run: small, so the gate stays fast. */
const ACCEPTANCE_SEED = 1;
const ACCEPTANCE_COUNT = 6;

/** One pinned program of the fixture. */
interface PinnedProgram {
  readonly seed: number;
  readonly source: string;
  readonly stdout: string;
}

/** The pinned-program fixture. */
function pinnedPrograms(): PinnedProgram[] {
  const text = readFileSync(join(FIXTURES, "pinned-programs.json"), "utf8");
  const parsed: unknown = JSON.parse(text);
  assert.ok(parsed !== null && typeof parsed === "object" && "programs" in parsed, "fixture shape");
  const programs = (parsed as { programs: unknown }).programs;
  assert.ok(Array.isArray(programs), "the fixture must hold a programs list");
  return programs as PinnedProgram[];
}

/** A fresh temporary directory for the emitted modules of one test. */
function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "setu-fuzz-test-"));
}

/** Run one target on one source in a directory of its own. */
function runTarget(target: FuzzTarget, source: string, directory: string): TargetRun {
  return target.evaluate(source, { directory, timeoutMs: 10_000, programIndex: 0 });
}

/** A target that wraps another and appends one byte to what it printed: it must be caught as a
 *  divergence. */
function perturbed(inner: FuzzTarget, name: string): FuzzTarget {
  return {
    name,
    evaluate(source, context) {
      const run = inner.evaluate(source, context);
      return { ...run, target: name, stdout: `${run.stdout}${run.stdout === "" ? "!" : "!"}` };
    },
  };
}

/** A target that always reports a compile error, with no process spawned. */
function neverCompiles(name: string): FuzzTarget {
  return {
    name,
    evaluate() {
      return {
        target: name,
        outcome: "compile-error",
        stdout: "",
        exitCode: null,
        diagnosticCodes: ["E8900"],
        stderr: "",
        timedOut: false,
        detail: `${name} reported a compile error [E8900]`,
      };
    },
  };
}

/** A target that always prints one fixed line, with no process spawned. */
function alwaysPrints(name: string, stdout: string): FuzzTarget {
  return {
    name,
    evaluate() {
      return {
        target: name,
        outcome: "ran",
        stdout,
        exitCode: 0,
        diagnosticCodes: [],
        stderr: "",
        timedOut: false,
        detail: null,
      };
    },
  };
}

// ---- 1. the seed ------------------------------------------------------------------------------

test("fuzz: the PRNG is seeded and reproducible", async (t) => {
  await t.test("the same seed gives the same stream", () => {
    const first = makePrng(12345);
    const second = makePrng(12345);
    const draws = (prng: ReturnType<typeof makePrng>): number[] =>
      Array.from({ length: 32 }, () => prng.next());
    assert.deepEqual(draws(first), draws(second), "two streams of one seed must be identical");
    assert.equal(makePrng(12345).seed, 12345);
  });

  await t.test("a different seed gives a different stream", () => {
    const draws = (seed: number): number[] => {
      const prng = makePrng(seed);
      return Array.from({ length: 32 }, () => prng.next());
    };
    assert.notDeepEqual(draws(1), draws(2));
    assert.notDeepEqual(draws(0), draws(1));
  });

  await t.test("the draws stay in range", () => {
    const prng = makePrng(7);
    for (let draw = 0; draw < 500; draw++) {
      const value = prng.next();
      assert.ok(value >= 0 && value < 1, `next() must be in [0, 1), got ${String(value)}`);
      const index = prng.int(7);
      assert.ok(Number.isInteger(index) && index >= 0 && index < 7, `int(7) gave ${String(index)}`);
    }
    assert.deepEqual(prng.pick(["a"]), "a");
    assert.throws(() => prng.int(0), RangeError);
    assert.throws(() => prng.pick([]), RangeError);
  });

  await t.test("program seeds are derived deterministically and differ per index", () => {
    assert.equal(deriveSeed(1, 0), deriveSeed(1, 0));
    assert.notEqual(deriveSeed(1, 0), deriveSeed(1, 1));
    assert.notEqual(deriveSeed(1, 0), deriveSeed(2, 0));
    const seeds = programSeeds(3, 8);
    assert.equal(seeds.length, 8);
    assert.equal(new Set(seeds).size, 8, "eight programs of one run get eight distinct seeds");
    assert.deepEqual(seeds, programSeeds(3, 8));
  });

  await t.test("no module under src/fuzz calls Math.random", () => {
    /** The module text with its comments removed: the comment that says "no Math.random" is not
     *  a call, so only the code is searched. */
    const code = (text: string): string =>
      text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const files = readdirSync(FUZZ_SOURCE).filter((name) => name.endsWith(".ts"));
    assert.ok(files.length >= 5, `expected the fuzz modules, found ${files.join(", ")}`);
    for (const name of files) {
      const text = code(readFileSync(join(FUZZ_SOURCE, name), "utf8"));
      assert.ok(!text.includes("Math.random"), `${name} must not call Math.random`);
      assert.ok(!text.includes("new Date("), `${name} must not seed from the clock`);
    }
  });
});

// ---- 2. the generator -------------------------------------------------------------------------

test("fuzz: the generator is deterministic and writes the core language", async (t) => {
  await t.test("the same seed generates the same program twice", () => {
    for (const seed of [0, 1, 7, 42, 12345]) {
      const first = generateProgram(seed);
      const second = generateProgram(seed);
      assert.equal(first.source, second.source, `seed ${String(seed)} must be reproducible`);
      assert.equal(first.seed, seed);
      assert.ok(first.source.startsWith(`// setu-fuzz program, seed ${String(seed)}\n`));
      assert.ok(first.source.endsWith("\n"));
    }
  });

  await t.test("different seeds generate different programs", () => {
    const sources = new Set(generatePrograms(1, 30).map((program) => program.source));
    assert.equal(sources.size, 30, "thirty programs of one run must be thirty different programs");
  });

  await t.test("the pinned programs still come out of their seeds", () => {
    for (const pinned of pinnedPrograms()) {
      const generated = generateProgram(pinned.seed);
      assert.equal(
        generated.source,
        pinned.source,
        `seed ${String(pinned.seed)} must generate the pinned program byte for byte`,
      );
    }
  });

  await t.test("a generated while loop is capped and keeps its step", () => {
    let loops = 0;
    for (const program of generatePrograms(1, 40)) {
      for (const match of program.source.matchAll(/while (i\d+) < (\d+) \{/g)) {
        loops += 1;
        const counter = match[1];
        const cap = Number(match[2]);
        assert.ok(counter !== undefined && cap >= 2 && cap <= 5, "a while cap is a small literal");
        assert.ok(
          program.source.includes(`${counter} += 1`),
          `the loop on ${String(counter)} must step its counter`,
        );
      }
    }
    assert.ok(loops > 0, "the generator must write while loops");
  });

  await t.test("the generator writes every construct it claims", () => {
    const sources = generatePrograms(1, 60).map((program) => program.source);
    const all = sources.join("\n");
    for (const construct of ["let mut ", "print(", "if ", "while ", "else {", "fn f0("]) {
      assert.ok(all.includes(construct), `the generator must write ${JSON.stringify(construct)}`);
    }
    assert.ok(sources.some((source) => /\d+\.\d+/.test(source)), "the generator must write floats");
    assert.ok(sources.some((source) => source.includes('"')), "the generator must write strings");
    assert.ok(sources.some((source) => source.includes("true") || source.includes("false")));
    assert.ok(sources.some((source) => source.includes(" and ") || source.includes(" or ")));
    // `%` is written now: the Python backend truncates like JavaScript (audit P1), so the two
    // agree on the sign of a negative remainder and `%` is no longer an exclusion.
    assert.ok(all.includes(" % "), "the generator must write % now that both targets agree on it");
    assert.ok(!EXCLUDED_CONSTRUCTS.some((text) => text.includes("`%`")));
  });

  await t.test("both backends print what the pinned programs record", () => {
    const directory = tempDirectory();
    try {
      const targets = defaultTargets();
      assert.deepEqual(targets.map((target) => target.name), ["js", "py"]);
      for (const pinned of pinnedPrograms()) {
        const runs = targets.map((target) => runTarget(target, pinned.source, directory));
        for (const run of runs) {
          assert.equal(run.outcome, "ran", `${run.target} must run seed ${String(pinned.seed)}`);
          assert.equal(
            run.stdout,
            pinned.stdout,
            `${run.target} must print the pinned output of seed ${String(pinned.seed)}`,
          );
        }
        assert.equal(
          detectFuzzDivergence(pinned.seed, pinned.source, runs),
          null,
          `the two backends must agree on seed ${String(pinned.seed)}`,
        );
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

// ---- 3. the acceptance run --------------------------------------------------------------------

test("fuzz: differential fuzzer", async (t) => {
  await t.test("a fixed seed generates the same program twice", () => {
    assert.equal(generateProgram(ACCEPTANCE_SEED).source, generateProgram(ACCEPTANCE_SEED).source);
    const run = generatePrograms(ACCEPTANCE_SEED, ACCEPTANCE_COUNT);
    const again = generatePrograms(ACCEPTANCE_SEED, ACCEPTANCE_COUNT);
    assert.deepEqual(run.map((program) => program.source), again.map((program) => program.source));
    assert.deepEqual(
      run.map((program) => program.seed),
      programSeeds(ACCEPTANCE_SEED, ACCEPTANCE_COUNT),
    );
  });

  await t.test("N generated programs compile on both targets and the targets agree", () => {
    const report = runDifferential({ seed: ACCEPTANCE_SEED, count: ACCEPTANCE_COUNT });
    assert.deepEqual(report.targets, ["js", "py"]);
    assert.equal(report.programs, ACCEPTANCE_COUNT);
    assert.equal(
      report.diverged,
      0,
      `the targets diverged on ${String(report.diverged)} program(s); replay each seed with generateProgram(seed):\n${report.divergences
        .map((divergence) => `  seed ${String(divergence.seed)}: ${divergence.detail}`)
        .join("\n")}`,
    );
    assert.equal(
      report.compileErrors,
      0,
      "every generated program must compile on both targets; a compile error is a generator bug",
    );
    assert.equal(report.ran, ACCEPTANCE_COUNT);
    assert.equal(report.ok, true);
    assert.equal(report.seed, ACCEPTANCE_SEED);
    assert.ok(Number.isFinite(report.elapsedMs) && report.elapsedMs >= 0);
  });

  await t.test("the report is deterministic", () => {
    const first = runDifferential({ seed: ACCEPTANCE_SEED, count: ACCEPTANCE_COUNT });
    const second = runDifferential({ seed: ACCEPTANCE_SEED, count: ACCEPTANCE_COUNT });
    assert.deepEqual(deterministicView(first), deterministicView(second));
    assert.equal(reportDigest(first), reportDigest(second));
    assert.equal(
      JSON.stringify(deterministicView(first)).includes("elapsedMs"),
      false,
      "the time is not part of the deterministic view",
    );
    // A different seed is a different run.
    const other = runDifferential({ seed: ACCEPTANCE_SEED + 1, count: ACCEPTANCE_COUNT });
    assert.notEqual(reportDigest(first), reportDigest(other));
  });

  await t.test("the defaults are a small run", () => {
    assert.ok(DEFAULT_FUZZ_COUNT > 0 && DEFAULT_FUZZ_COUNT <= 20, "the default count is small");
    assert.equal(DEFAULT_FUZZ_SEED, 1);
  });
});

// ---- 4. a divergence is reported --------------------------------------------------------------

test("fuzz: a divergence names its seed, program and both outputs", async (t) => {
  await t.test("a target that prints one extra byte is caught", () => {
    const targets = [jsTarget(), perturbed(jsTarget(), "js-perturbed")];
    const result = fuzzProgram(ACCEPTANCE_SEED, { targets });
    const divergence = result.divergence;
    assert.ok(divergence !== null, "the fuzzer must report the perturbed target");
    assert.equal(divergence.seed, ACCEPTANCE_SEED, "the report names the seed");
    assert.equal(divergence.program, result.source, "the report carries the program source");
    assert.equal(
      divergence.program,
      generateProgram(divergence.seed).source,
      "the seed must reproduce the program",
    );
    assert.deepEqual(divergence.targets, ["js", "js-perturbed"]);
    assert.equal(divergence.outputs.length, 2, "both outputs are in the report");
    const [plain, extra] = divergence.outputs;
    assert.ok(plain !== undefined && extra !== undefined);
    assert.equal(plain.target, "js");
    assert.equal(extra.target, "js-perturbed");
    assert.equal(extra.stdout, `${plain.stdout}!`, "the two outputs differ by the one byte");
    assert.equal(plain.outcome, "ran");
    assert.ok(divergence.detail.includes("js-perturbed"), "the detail names the target that differs");
    assert.ok(divergence.detail.includes("printed"), "the detail says what each target printed");
    assert.equal(result.ran, true, "both targets did run");
  });

  await t.test("a run over several programs reports each divergence with its seed", () => {
    const targets = [jsTarget(), perturbed(jsTarget(), "js-perturbed")];
    const report = runDifferential({ seed: ACCEPTANCE_SEED, count: 2, targets });
    assert.equal(report.programs, 2);
    assert.equal(report.diverged, 2, "every program diverges when the second target is perturbed");
    assert.equal(report.ran, 0, "a diverged program is not counted as having agreed");
    assert.equal(report.compileErrors, 0);
    assert.equal(report.ok, false);
    assert.equal(report.divergences.length, 2);
    report.divergences.forEach((divergence, index) => {
      assert.equal(divergence.seed, deriveSeed(ACCEPTANCE_SEED, index));
      assert.equal(divergence.program, generateProgram(divergence.seed).source);
      assert.equal(divergence.outputs.length, 2);
    });
  });

  await t.test("a target that cannot compile against one that ran is a divergence", () => {
    const targets = [alwaysPrints("js", "42\n"), neverCompiles("py")];
    const report = runDifferential({ seed: 1, count: 2, targets });
    assert.equal(report.diverged, 2);
    assert.equal(report.ok, false);
    const divergence = report.divergences[0];
    assert.ok(divergence !== undefined);
    assert.equal(divergence.outputs[0]?.outcome, "ran");
    assert.equal(divergence.outputs[1]?.outcome, "compile-error");
    assert.ok(divergence.detail.includes("compile error"));
    assert.equal(divergence.outputs[0]?.stdout, "42\n");
  });

  await t.test("two targets that agree are not a divergence, and one target compares nothing", () => {
    const agreeing: TargetRun[] = [
      { target: "a", outcome: "ran", stdout: "7\n", exitCode: 0, diagnosticCodes: [], stderr: "", timedOut: false, detail: null },
      { target: "b", outcome: "ran", stdout: "7", exitCode: 0, diagnosticCodes: ["E4001"], stderr: "", timedOut: false, detail: null },
    ];
    assert.equal(
      detectFuzzDivergence(1, "print(7)\n", agreeing),
      null,
      "a trailing newline and a diagnostic are not a divergence",
    );
    assert.equal(detectFuzzDivergence(1, "print(7)\n", agreeing.slice(0, 1)), null);
    const different: TargetRun[] = [
      agreeing[0] as TargetRun,
      { ...(agreeing[1] as TargetRun), exitCode: 1 },
    ];
    const divergence = detectFuzzDivergence(1, "print(7)\n", different);
    assert.ok(divergence !== null, "an exit code difference is a divergence");
    assert.equal(divergence.seed, 1);
  });

  await t.test("the report prints and serializes a divergence", () => {
    const targets = [jsTarget(), perturbed(jsTarget(), "js-perturbed")];
    const report: FuzzReport = runDifferential({ seed: ACCEPTANCE_SEED, count: 1, targets });
    const text = formatFuzzReport(report);
    const divergence: FuzzDivergence | undefined = report.divergences[0];
    assert.ok(divergence !== undefined);
    assert.ok(text.includes(`seed ${String(divergence.seed)}`), "the text names the seed");
    assert.ok(text.includes("FAILED"), "the text says the run failed");
    assert.ok(text.includes(divergence.program.split("\n")[0] ?? "?"), "the text quotes the program");
    const json = divergenceToJson(divergence);
    assert.equal(json["seed"], divergence.seed);
    assert.equal(json["program"], divergence.program);
    assert.equal((json["outputs"] as unknown[]).length, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(json)), json, "the JSON form round-trips");
  });
});

// ---- 5. the known divergence ------------------------------------------------------------------

test("fuzz: the comparison finds a real divergence between the two backends", () => {
  const source = readFileSync(join(FIXTURES, "known-divergence.setu"), "utf8");
  const expected = JSON.parse(
    readFileSync(join(FIXTURES, "known-divergence.expected.json"), "utf8"),
  ) as { stdout: { js: string; py: string } };

  const directory = tempDirectory();
  try {
    const runs = [runTarget(jsTarget(), source, directory), runTarget(pyTarget(), source, directory)];
    for (const run of runs) {
      assert.equal(run.outcome, "ran", `${run.target} must run the fixture with no diagnostic`);
      assert.deepEqual(run.diagnosticCodes, [], `${run.target} must compile the fixture clean`);
    }
    assert.equal(runs[0]?.stdout, expected.stdout.js, "the JavaScript backend prints what the fixture records");
    assert.equal(runs[1]?.stdout, expected.stdout.py, "the Python backend prints what the fixture records");
    assert.notEqual(runs[0]?.stdout, runs[1]?.stdout, "the fixture is a divergence");

    const divergence = detectFuzzDivergence(0, source, runs);
    assert.ok(divergence !== null, "the comparison must find the divergence");
    assert.equal(divergence.seed, 0);
    assert.equal(divergence.program, source);
    assert.equal(divergence.outputs[0]?.stdout, expected.stdout.js);
    assert.equal(divergence.outputs[1]?.stdout, expected.stdout.py);
    assert.ok(divergence.detail.includes("js") && divergence.detail.includes("py"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// ---- 6. the budget ----------------------------------------------------------------------------

test("fuzz: the weekly budget is 10,000 programs a week", async (t) => {
  await t.test("the plan's figure is the budget", () => {
    assert.equal(WEEKLY_PROGRAM_BUDGET, 10_000);
    assert.equal(DAYS_PER_WEEK, 7);
  });

  await t.test("the week splits into seven days that add back up", () => {
    const plan = budgetPlan();
    assert.equal(plan.weekly, 10_000);
    assert.equal(plan.days, 7);
    assert.equal(plan.perDay, 1428);
    assert.equal(plan.remainder, 4);
    assert.equal(plan.dayCounts.length, 7);
    assert.equal(sumCounts(plan.dayCounts), 10_000, "the days add up to the weekly figure exactly");
    assert.ok(plan.dayCounts.every((count) => count === 1428 || count === 1429));
    assert.equal(countForDay(plan, 0), 1429);
    assert.equal(countForDay(plan, 6), 1428);
    assert.equal(countForDay(plan, 99), 1428, "a day past the week repeats the last count");
  });

  await t.test("a week of runs stays inside the budget", () => {
    const plan = budgetPlan();
    assert.ok(withinBudget(plan.dayCounts));
    assert.equal(remainingBudget(plan.dayCounts), 0);
    assert.equal(withinBudget([...plan.dayCounts, 1]), false);
    assert.equal(remainingBudget([10, 10]), 9_980);
    assert.throws(() => budgetPlan(-1), RangeError);
    assert.throws(() => budgetPlan(10, 0), RangeError);
    assert.throws(() => countForDay(plan, -1), RangeError);
  });

  await t.test("a small count is a budget too", () => {
    const plan = budgetPlan(10);
    assert.deepEqual(plan.dayCounts, [2, 2, 2, 1, 1, 1, 1]);
    assert.equal(sumCounts(plan.dayCounts), 10);
    assert.deepEqual(budgetPlan(0).dayCounts, [0, 0, 0, 0, 0, 0, 0]);
  });
});

// ---- 7. the command line ----------------------------------------------------------------------

test("fuzz: the command line takes a seed and a count", async (t) => {
  await t.test("the defaults", () => {
    const options = parseCliArgs([]);
    assert.equal(options.seed, DEFAULT_FUZZ_SEED);
    assert.equal(options.count, DEFAULT_FUZZ_COUNT);
    assert.equal(options.json, false);
    assert.equal(options.timeoutMs, null);
    assert.equal(options.help, false);
  });

  await t.test("the options", () => {
    const options = parseCliArgs(["--seed", "7", "--count", "120", "--json", "--timeout", "2500"]);
    assert.equal(options.seed, 7);
    assert.equal(options.count, 120);
    assert.equal(options.json, true);
    assert.equal(options.timeoutMs, 2500);
  });

  await t.test("--weekly runs one day of the weekly budget", () => {
    const plan = budgetPlan();
    assert.equal(parseCliArgs(["--weekly"]).count, countForDay(plan, 0));
    assert.equal(parseCliArgs(["--weekly", "--day", "6"]).count, countForDay(plan, 6));
    assert.equal(
      parseCliArgs(["--weekly", "--count", "5"]).count,
      5,
      "--count overrides the budget",
    );
  });

  await t.test("a bad option throws", () => {
    assert.throws(() => parseCliArgs(["--nope"]), /unknown option --nope/);
    assert.throws(() => parseCliArgs(["--count", "many"]), /--count needs a non-negative integer/);
    assert.throws(() => parseCliArgs(["--seed"]), /--seed needs a value/);
    assert.throws(() => parseCliArgs(["--weekly", "--day", "7"]), /--day must be 0-6/);
  });

  await t.test("the usage text names the options", () => {
    for (const option of ["--seed", "--count", "--weekly", "--json", "--help"]) {
      assert.ok(USAGE.includes(option), `the usage text must mention ${option}`);
    }
  });
});
