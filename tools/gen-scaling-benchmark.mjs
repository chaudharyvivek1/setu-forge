#!/usr/bin/env node
/*
 * tools/gen-scaling-benchmark.mjs — the matmul scaling table for 1, 2 and 4 threads.
 *
 *   node tools/gen-scaling-benchmark.mjs                # run the benchmark, write the page + JSON
 *   node tools/gen-scaling-benchmark.mjs --render       # re-render the page from the recorded JSON
 *   node tools/gen-scaling-benchmark.mjs --check        # exit 1 when the page is out of date
 *   node tools/gen-scaling-benchmark.mjs --out <dir>    # read/write <dir>/matmul-scaling.{md,json}
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. The branch mission
 * (seed): "Split the output rows of matmul across the pool, with the same numeric result as the
 * single-threaded kernel." This package's scope line: "Scaling table 1, 2, 4 threads." Its
 * acceptance line: "Page regenerates from results." Its brief (`ops/briefs/WP-5.3.4.md`):
 * `tools/gen-scaling-benchmark.mjs` — runs the WP-5.3.1 row-split kernel over the WP-5.2.1 pool
 * at 1, 2 and 4 threads and writes `docs/benchmark/matmul-scaling.md` and
 * `docs/benchmark/matmul-scaling.json`, with a `--check` mode that exits 1 when the page is
 * stale (wired into `tools/verify.sh` beside the real-program benchmark gate). Work package:
 * WP-5.3.4.
 *
 * What it measures
 * ----------------
 * One fixed input: an N x N f64 row-major matrix A times an N x N f64 row-major matrix B
 * (N = 128), both filled from a small deterministic LCG — no `Math.random`, so every run
 * multiplies the same numbers. The kernel is `matmulRowSplit(a, b, pool)` from
 * `src/stdlib/num/matmul.ts` (WP-5.3.1) over `Pool.new(threads)` from `src/stdlib/sync/pool.ts`
 * (WP-5.2.1), one fresh pool per thread count, shut down after that count's runs. The
 * single-threaded `matmul` on the same input is timed beside it as the reference, and each
 * thread count's product is compared bit for bit with it — a benchmark of a wrong answer is
 * meaningless, so a mismatch or a failed Result fails the run.
 *
 * Timing is wall clock (`process.hrtime.bigint()`): one warm-up run, then the best of 3 timed
 * runs. The speed-up of a row is the 1-thread best time over that row's best time, so the
 * 1-thread row is the baseline (1.00). The numbers are from one shared, loaded machine; the
 * page says so and treats them as indicative.
 *
 * The page is a pure function of the JSON
 * ---------------------------------------
 * `renderPage(report)` reads every number it prints from the recorded report and nothing else,
 * so the same JSON always renders to the same bytes and `--render` (and `--check`) need no
 * build, no timing and no pool. `--check` renders in memory and compares with the committed
 * page byte for byte; it never writes. A missing or short results file is a failure too.
 *
 * Diagnostics: none. This tool adds no E-code and no error type; a failed run is a non-zero
 * exit with a message on stderr, as `tools/gen-benchmark-report.mjs` does today.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, arch } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "docs", "benchmark");
const JSON_NAME = "matmul-scaling.json";
const PAGE_NAME = "matmul-scaling.md";

/** The input size, the timed run count and the thread counts of the table. */
const SIZE = 128;
const RUNS = 3;
const THREAD_COUNTS = [1, 2, 4];

/** The LCG seed: the same matrices on every run, on every machine. */
const SEED = 123456789;

const args = process.argv.slice(2);
const check = args.includes("--check");
const renderOnly = args.includes("--render");
const outFlag = args.indexOf("--out");
const outDir = outFlag === -1 ? DEFAULT_OUT : resolve(args[outFlag + 1] ?? "");
if (outFlag !== -1 && (outFlag + 1 >= args.length || args[outFlag + 1].trim() === "" || args[outFlag + 1].startsWith("--"))) {
  console.error("--out needs a directory: node tools/gen-scaling-benchmark.mjs --out <dir>");
  process.exit(1);
}

const JSON_FILE = join(outDir, JSON_NAME);
const PAGE_FILE = join(outDir, PAGE_NAME);

/** A path as the messages and the page name it: repository-relative when it is inside ROOT. */
function label(path) {
  const rel = relative(ROOT, path);
  return rel === "" || rel.startsWith("..") ? path : rel.split(sep).join("/");
}

const round2 = (value) => Math.round(value * 100) / 100;

/* ------------------------------------------------------------------ the measurement */

/** N x N f64 values from a small LCG: deterministic, no Math.random. */
function fillLcg(count, seed) {
  let state = seed % 2147483648;
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out[i] = state / 2147483648 - 0.5;
  }
  return out;
}

/** True when two products are the same f64 values, element for element (bit for bit). */
function sameProduct(a, b) {
  if (a.rows !== b.rows || a.cols !== b.cols || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (!Object.is(a.data[i], b.data[i])) return false;
  return true;
}

/**
 * Time `run` — one warm-up call, then the best of RUNS timed calls — and return the best wall
 * time in ms together with whether every call's product matched `reference` (when given).
 * A failed Result is fatal: this prints it and exits 1.
 */
function measure(what, run, reference) {
  let product = null;
  let matches = true;
  const once = () => {
    const result = run();
    if (result === null || result.tag !== "ok") {
      console.error(`${what}: the kernel returned an err Result: ${JSON.stringify(result?.error ?? result)}`);
      process.exit(1);
    }
    product = result.value;
    if (reference !== null && !sameProduct(product, reference)) matches = false;
    return product;
  };

  once(); // warm-up: the pool's workers are started and the task source is compiled here
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    once();
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    if (ms < best) best = ms;
  }
  if (!matches) {
    console.error(`${what}: the product is not bit-identical to the single-threaded matmul`);
    process.exit(1);
  }
  return { bestMs: round2(best), product };
}

/** Run the benchmark at 1, 2 and 4 threads and return the report. */
async function runBenchmark() {
  const { matrix, matmul, matmulRowSplit } = await import(
    join(ROOT, "dist", "src", "stdlib", "num", "matmul.js")
  );
  const { Pool } = await import(join(ROOT, "dist", "src", "stdlib", "sync", "pool.js"));

  const make = (values, what) => {
    const made = matrix(SIZE, SIZE, values);
    if (made.tag !== "ok") {
      console.error(`${what}: matrix returned an err Result: ${JSON.stringify(made.error)}`);
      process.exit(1);
    }
    return made.value;
  };
  const a = make(fillLcg(SIZE * SIZE, SEED), "matrix A");
  const b = make(fillLcg(SIZE * SIZE, SEED * 2 + 1), "matrix B");

  // The single-threaded reference: both the answer every thread count must match and a time.
  const reference = measure(`matmul (single-thread, N=${SIZE})`, () => matmul(a, b), null);

  const threads = [];
  for (const count of THREAD_COUNTS) {
    const opened = Pool.new(count);
    if (opened.tag !== "ok") {
      console.error(`Pool.new(${count}) returned an err Result: ${JSON.stringify(opened.error)}`);
      process.exit(1);
    }
    const pool = opened.value;
    try {
      const measured = measure(
        `matmulRowSplit (${count} thread${count === 1 ? "" : "s"}, N=${SIZE})`,
        () => matmulRowSplit(a, b, pool),
        reference.product,
      );
      threads.push({ threads: count, bestMs: measured.bestMs, speedup: 1, matchesReference: true });
    } finally {
      pool.shutdown();
    }
  }

  // The speed-up is the 1-thread best time over the row's own, so the 1-thread row is 1.00.
  const baseline = threads[0].bestMs;
  for (const row of threads) row.speedup = baseline === 0 ? 0 : round2(baseline / row.bestMs);

  return {
    schemaVersion: 1,
    kind: "matmul-scaling",
    size: SIZE,
    runs: RUNS,
    machine: {
      node: process.version,
      platform: platform(),
      arch: arch(),
      cpuModel: (cpus()[0]?.model ?? "unknown").trim(),
      cpus: cpus().length,
    },
    reference: { bestMs: reference.bestMs },
    threads,
  };
}

/* ------------------------------------------------------------ the page and the JSON */

/**
 * The page, rendered from the report alone: every number it prints is read from `report`, so
 * the same report always gives the same bytes.
 */
function renderPage(report) {
  const rows = report.threads
    .map(
      (row) =>
        `| ${row.threads} | ${row.bestMs.toFixed(2)} | ${row.speedup.toFixed(2)} | ${
          row.matchesReference ? "yes" : "no"
        } |`,
    )
    .join("\n");
  const { machine, size, runs } = report;

  return `# Matmul scaling — ${report.threads.map((row) => row.threads).join(", ")} threads

> Generated by \`tools/gen-scaling-benchmark.mjs\`. Do not edit by hand: change the
> generator, then run \`node tools/gen-scaling-benchmark.mjs\`.

**What it measures.** The row-split matmul of std.num — the WP-5.3.1 kernel \`matmulRowSplit\`
over the WP-5.2.1 thread pool — against the single-threaded kernel \`matmul\` on the same
input: a ${size} x ${size} f64 row-major matrix A times a ${size} x ${size} f64 row-major
matrix B. One row per thread count; the 1-thread row is the baseline.

| Threads | Best time (ms) | Speed-up | Same result as single-thread |
|---:|---:|---:|:---:|
${rows}

The single-threaded \`matmul\` kernel on the same input took **${report.reference.bestMs.toFixed(2)} ms**.

## The machine

- **CPU:** ${machine.cpuModel} (${machine.cpus} logical core${machine.cpus === 1 ? "" : "s"})
- **Node:** ${machine.node}
- **Platform:** ${machine.platform} / ${machine.arch}

## Method

- **Input:** N = ${size}. Two ${size} x ${size} f64 row-major matrices filled from a small
  deterministic LCG — no \`Math.random\` — so every run, and every thread count, multiplies the
  same numbers.
- **Kernel:** \`matmulRowSplit(a, b, pool)\` from \`src/stdlib/num/matmul.ts\`, which splits the
  output rows into one contiguous band per worker; one fresh \`Pool.new(threads)\` per thread
  count, shut down after that count's runs.
- **Timing:** wall clock, \`process.hrtime.bigint()\`. One warm-up run (which starts the pool's
  workers), then the best of ${runs} timed runs.
- **Speed-up:** the 1-thread best time divided by that row's best time, rounded to two
  decimals — so the 1-thread row is the baseline, 1.00.
- **Correctness:** each thread count's product is compared bit for bit with the single-threaded
  \`matmul\` on the same input; a mismatch, or a failed Result, fails the run.
- **Caveat:** these are wall-clock times on one shared, loaded machine. They are indicative,
  not a claim: run the command below on your own machine before reading anything into them.

## Reproduce

\`\`\`bash
npm run build
node tools/gen-scaling-benchmark.mjs
node tools/gen-scaling-benchmark.mjs --check
\`\`\`

\`--check\` renders this page from \`docs/benchmark/matmul-scaling.json\` and exits 1 when the two
disagree; \`--render\` rewrites the page from the recorded JSON without timing anything.
`;
}

function renderJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/* ------------------------------------------------------------------------- results */

/** Read the recorded report, or explain why there is none. Returns null on a failure. */
function readReport() {
  let text;
  try {
    text = readFileSync(JSON_FILE, "utf8");
  } catch {
    console.error(
      `no recorded results at ${label(JSON_FILE)} — run \`node tools/gen-scaling-benchmark.mjs\` to measure and write them`,
    );
    return null;
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch (error) {
    console.error(`${label(JSON_FILE)} is not valid JSON: ${String(error)}`);
    return null;
  }
  const problem = reportProblem(report);
  if (problem !== null) {
    console.error(
      `${label(JSON_FILE)} is not a matmul scaling report (${problem}) — run \`node tools/gen-scaling-benchmark.mjs\` to measure and write it`,
    );
    return null;
  }
  return report;
}

/** What is wrong with a recorded report, or null when it has every row the page needs. */
function reportProblem(report) {
  if (report === null || typeof report !== "object") return "not an object";
  if (report.schemaVersion !== 1) return `schemaVersion ${String(report.schemaVersion)}`;
  if (report.kind !== "matmul-scaling") return `kind ${String(report.kind)}`;
  if (!Number.isFinite(report.size) || report.size <= 0) return "no size";
  if (!Number.isFinite(report.runs) || report.runs <= 0) return "no run count";
  if (report.machine === null || typeof report.machine !== "object") return "no machine";
  if (report.reference === null || !Number.isFinite(report.reference?.bestMs)) return "no reference time";
  if (!Array.isArray(report.threads)) return "no threads table";
  if (report.threads.length !== THREAD_COUNTS.length) {
    return `${report.threads.length} thread rows, expected ${THREAD_COUNTS.length}`;
  }
  for (const row of report.threads) {
    if (row === null || typeof row !== "object") return "a thread row is not an object";
    if (!Number.isFinite(row.bestMs) || row.bestMs <= 0) return `threads ${String(row.threads)}: no positive bestMs`;
    if (!Number.isFinite(row.speedup) || row.speedup <= 0) return `threads ${String(row.threads)}: no speedup`;
    if (typeof row.matchesReference !== "boolean") return `threads ${String(row.threads)}: no matchesReference`;
  }
  const counts = report.threads.map((row) => row.threads).join(",");
  if (counts !== THREAD_COUNTS.join(",")) return `thread counts ${counts}, expected ${THREAD_COUNTS.join(",")}`;
  return null;
}

/* ---------------------------------------------------------------------------- main */

if (check) {
  // Never writes: render the page from the recorded results and compare it byte for byte.
  const report = readReport();
  if (report === null) process.exit(1);
  let current = null;
  try {
    current = readFileSync(PAGE_FILE, "utf8");
  } catch {
    // the page does not exist yet: stale
  }
  if (current !== renderPage(report)) {
    console.error(
      `${label(PAGE_FILE)} is out of date — run \`node tools/gen-scaling-benchmark.mjs\` and commit the result`,
    );
    process.exit(1);
  }
  const rows = report.threads.map((row) => `${row.threads}t ${row.bestMs.toFixed(2)}ms x${row.speedup.toFixed(2)}`);
  console.log(`ok: the matmul scaling page is current (N=${report.size}: ${rows.join(", ")})`);
  process.exit(0);
}

if (renderOnly) {
  // Re-render the page from the recorded results: no timing, no pool, no build needed.
  const report = readReport();
  if (report === null) process.exit(1);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(PAGE_FILE, renderPage(report));
  console.log(`wrote ${label(PAGE_FILE)} from ${label(JSON_FILE)} (N=${report.size}, ${report.threads.length} thread counts)`);
  process.exit(0);
}

const report = await runBenchmark();
mkdirSync(outDir, { recursive: true });
writeFileSync(JSON_FILE, renderJson(report));
writeFileSync(PAGE_FILE, renderPage(report));
const summary = report.threads.map((row) => `${row.threads}t ${row.bestMs.toFixed(2)}ms x${row.speedup.toFixed(2)}`);
console.log(`wrote ${label(PAGE_FILE)} and ${label(JSON_FILE)} (N=${report.size}: ${summary.join(", ")})`);
