/** WP-5.3.4 acceptance test — the matmul scaling page (docs/benchmark/matmul-scaling.md).
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. The branch
 * mission (seed): "Split the output rows of matmul across the pool, with the same numeric
 * result as the single-threaded kernel." This package's scope line: "Scaling table 1, 2, 4
 * threads." Its acceptance line: "Page regenerates from results." Its brief
 * (`ops/briefs/WP-5.3.4.md`): `tools/gen-scaling-benchmark.mjs` — runs the WP-5.3.1 row-split
 * kernel over the WP-5.2.1 pool at 1, 2 and 4 threads, writes
 * `docs/benchmark/matmul-scaling.{md,json}`, and has a `--check` mode that exits 1 when the
 * page is stale (wired into `tools/verify.sh`). Work package: WP-5.3.4.
 *
 * What this test is
 * -----------------
 * The page is output: every number on it comes from the JSON the same run wrote, so the page
 * is a pure function of its results. This test pins that:
 *
 *   1. "scaling page: the committed results are a 1, 2, 4 thread table" — the committed JSON
 *      holds exactly the thread counts 1, 2 and 4, a positive best time and a speed-up for
 *      each, speed-up = round(t1 / tn, 2), and every product matched the single-threaded
 *      reference kernel;
 *   2. "scaling page: regenerates from results" — a real run into a temp directory writes a
 *      page with one row per thread count (a time and a speed-up each) and a JSON with the
 *      three rows; then, with the page deleted, `--render` rebuilds it from the recorded JSON
 *      byte for byte;
 *   3. "scaling page: --check passes on the committed page and fails on an edited one" —
 *      `--check` exits 0 on the committed pair, 1 on an edited page and 1 when the JSON is
 *      missing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const GENERATOR = join(ROOT, "tools", "gen-scaling-benchmark.mjs");
const PAGE = join(ROOT, "docs", "benchmark", "matmul-scaling.md");
const JSON_FILE = join(ROOT, "docs", "benchmark", "matmul-scaling.json");
const THREAD_COUNTS = [1, 2, 4];

interface ScalingRow {
  readonly threads: number;
  readonly bestMs: number;
  readonly speedup: number;
  readonly matchesReference: boolean;
}

interface ScalingReport {
  readonly schemaVersion: number;
  readonly kind: string;
  readonly size: number;
  readonly runs: number;
  readonly machine: {
    readonly node: string;
    readonly platform: string;
    readonly arch: string;
    readonly cpuModel: string;
    readonly cpus: number;
  };
  readonly reference: { readonly bestMs: number };
  readonly threads: readonly ScalingRow[];
}

/** The page's table row for one thread count — the exact text the renderer writes. */
function rowLine(row: ScalingRow): string {
  return `| ${row.threads} | ${row.bestMs.toFixed(2)} | ${row.speedup.toFixed(2)} | ${row.matchesReference ? "yes" : "no"} |`;
}

/** Run the generator and return what it did. */
function generate(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, [GENERATOR, ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A fresh temp directory, removed by `cleanup`. */
function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "setu-matmul-scaling-"));
}

function report(): ScalingReport {
  return JSON.parse(readFileSync(JSON_FILE, "utf8")) as ScalingReport;
}

test("scaling page: the committed results are a 1, 2, 4 thread table", () => {
  const committed = report();

  assert.equal(committed.schemaVersion, 1);
  assert.equal(committed.kind, "matmul-scaling");
  assert.ok(committed.size > 0, "the recorded input size is stated");
  assert.ok(committed.runs >= 1, "the recorded run count is stated");
  assert.deepEqual(
    committed.threads.map((row) => row.threads),
    THREAD_COUNTS,
    "the table is exactly 1, 2 and 4 threads",
  );

  const baseline = committed.threads[0]!.bestMs;
  assert.ok(baseline > 0, "the 1-thread best time is positive");
  assert.ok(committed.reference.bestMs > 0, "the single-threaded reference time is positive");

  for (const row of committed.threads) {
    assert.ok(row.bestMs > 0, `${row.threads} thread(s): the best time is positive`);
    assert.ok(row.speedup > 0, `${row.threads} thread(s): the speed-up is recorded`);
    assert.equal(
      row.speedup,
      Math.round((baseline / row.bestMs) * 100) / 100,
      `${row.threads} thread(s): speed-up is the 1-thread time over its own`,
    );
    assert.equal(row.matchesReference, true, `${row.threads} thread(s): the product matches single-thread`);
  }
  assert.equal(committed.threads[0]!.speedup, 1, "the 1-thread row is the baseline, speed-up 1.00");

  // The machine the numbers came from is recorded beside the table, not in the page alone.
  assert.ok(committed.machine.node.length > 0, "the node version is recorded");
  assert.ok(committed.machine.platform.length > 0, "the platform is recorded");
  assert.ok(committed.machine.cpus >= 1, "the core count is recorded");

  // The committed page carries the same table, row for row.
  const page = readFileSync(PAGE, "utf8");
  for (const row of committed.threads) {
    assert.ok(page.includes(rowLine(row)), `the page has the row for ${row.threads} thread(s)`);
  }
  assert.ok(page.includes("Do not edit by hand"), "the page says it is generated");
});

test("scaling page: regenerates from results", () => {
  const dir = tempDir();
  try {
    // (1) A real run: 1, 2 and 4 threads measured, the page and the JSON written.
    const run = generate(["--out", dir]);
    assert.equal(run.status, 0, `the generator's real run exits 0 (stderr: ${run.stderr})`);

    const measured = JSON.parse(readFileSync(join(dir, "matmul-scaling.json"), "utf8")) as ScalingReport;
    assert.deepEqual(
      measured.threads.map((row) => row.threads),
      THREAD_COUNTS,
      "the run recorded 1, 2 and 4 threads",
    );
    for (const row of measured.threads) {
      assert.ok(row.bestMs > 0, `${row.threads} thread(s): a real time was measured`);
      assert.equal(row.matchesReference, true, `${row.threads} thread(s): the product matches single-thread`);
    }

    const page = readFileSync(join(dir, "matmul-scaling.md"), "utf8");
    for (const row of measured.threads) {
      assert.ok(
        page.includes(rowLine(row)),
        `the page has a row with a time and a speed-up for ${row.threads} thread(s)`,
      );
    }
    assert.equal(
      page.split("\n").filter((line) => /^\| \d+ \|/.test(line)).length,
      THREAD_COUNTS.length,
      "the scaling table has one row per thread count",
    );

    // (2) Delete the page; `--render` rebuilds it from the recorded JSON alone, byte for byte.
    const recorded = tempDir();
    try {
      copyFileSync(JSON_FILE, join(recorded, "matmul-scaling.json"));
      copyFileSync(PAGE, join(recorded, "matmul-scaling.md"));
      unlinkSync(join(recorded, "matmul-scaling.md"));

      const render = generate(["--render", "--out", recorded]);
      assert.equal(render.status, 0, `--render exits 0 (stderr: ${render.stderr})`);
      assert.equal(
        readFileSync(join(recorded, "matmul-scaling.md"), "utf8"),
        readFileSync(PAGE, "utf8"),
        "the page regenerates from its recorded results byte for byte",
      );
    } finally {
      rmSync(recorded, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scaling page: --check passes on the committed page and fails on an edited one", () => {
  const clean = generate(["--check"]);
  assert.equal(clean.status, 0, `--check exits 0 on the committed page (stderr: ${clean.stderr})`);

  // An edited page is stale: exit 1, and say which command to run.
  const edited = tempDir();
  try {
    copyFileSync(JSON_FILE, join(edited, "matmul-scaling.json"));
    writeFileSync(join(edited, "matmul-scaling.md"), `${readFileSync(PAGE, "utf8")}\nA hand edit.\n`);
    const stale = generate(["--check", "--out", edited]);
    assert.equal(stale.status, 1, "an edited page fails the check");
    assert.match(stale.stderr, /gen-scaling-benchmark\.mjs/, "the failure names the command to run");
  } finally {
    rmSync(edited, { recursive: true, force: true });
  }

  // No recorded results at all is also a failure, not a pass.
  const missing = tempDir();
  try {
    copyFileSync(PAGE, join(missing, "matmul-scaling.md"));
    const absent = generate(["--check", "--out", missing]);
    assert.equal(absent.status, 1, "a missing results file fails the check");
  } finally {
    rmSync(missing, { recursive: true, force: true });
  }
});
