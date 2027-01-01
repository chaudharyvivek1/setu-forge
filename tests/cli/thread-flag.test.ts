// WP-5.2.4 — the thread-count flag: `-t N` on `setuc run` and the parse in the API.
//
// Brief (`ops/briefs/WP-5.2.4.md`), acceptance test: "thread flag: values 1 to 8 accepted".
// `setuc run <fixture> -t N` for N = 1..8 parses and hands N to the pool; `-t 0`, `-t 9`,
// `-t -1`, `-t abc` and a bare `-t` are refused (exit 2 usage error, or a LockError Result from
// the API parse — never a throw, never a silent clamp); the help text lists the option.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { defaultIo, run, USAGE } from "../../src/cli.js";
import { defaultPoolSize } from "../../src/stdlib/sync/cores.js";
import { Pool } from "../../src/stdlib/sync/pool.js";
import {
  MAX_THREAD_COUNT,
  MIN_THREAD_COUNT,
  THREAD_COUNT_ENV,
  activeThreadCount,
  parseThreadCount,
  resetThreadCount,
  resolveThreadCount,
  setThreadCount,
} from "../../src/stdlib/sync/threads.js";

const SOURCE = "print(1 + 2)\n";

/** A CLI io over one fixture file: nothing is written to disk, node is never really started. */
function fixture() {
  const writes: string[] = [];
  let runs = 0;
  const io = {
    ...defaultIo,
    readFile(file: string): string {
      if (file === "main.setu") return SOURCE;
      throw new Error("No fixture " + file);
    },
    writeFile(file: string): void {
      writes.push(file);
    },
    makeTempDir(): string {
      return "/tmp/setuc-thread-flag";
    },
    removeDir(): void {},
    runNode() {
      runs += 1;
      return { stdout: "3\n", stderr: "", exitCode: 0, timedOut: false, error: null };
    },
  };
  return { io, writes, runs: () => runs };
}

test("thread flag: values 1 to 8 accepted", () => {
  for (let n = MIN_THREAD_COUNT; n <= MAX_THREAD_COUNT; n += 1) {
    resetThreadCount();
    const { io, runs } = fixture();
    const result = run(["run", "main.setu", "-t", String(n)], io);
    assert.equal(result.code, 0, `-t ${n} is accepted: ${result.stderr}`);
    assert.equal(runs(), 1, `-t ${n} still runs the program`);
    assert.equal(activeThreadCount(), n, `-t ${n} is parsed and held`);
    // The flag reaches the pool: a pool with no size of its own is sized to it.
    const pool = Pool.new();
    assert.equal(pool.tag, "ok", `-t ${n} sizes Pool.new()`);
    if (pool.tag === "ok") {
      assert.equal(pool.value.size, n, `-t ${n} reaches the pool`);
      pool.value.shutdown();
    }
  }
});

test("thread flag: the long form --threads is the same option", () => {
  resetThreadCount();
  const { io } = fixture();
  const result = run(["run", "main.setu", "--threads", "3"], io);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(activeThreadCount(), 3);

  resetThreadCount();
  const equals = run(["run", "main.setu", "--threads=5"], fixture().io);
  assert.equal(equals.code, 0, equals.stderr);
  assert.equal(activeThreadCount(), 5);
});

test("thread flag: no flag means the available-CPU default", () => {
  resetThreadCount();
  const { io } = fixture();
  const result = run(["run", "main.setu"], io);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(activeThreadCount(), defaultPoolSize(), "the pool sizes to the core default");
});

test("thread flag: a value outside 1 to 8, a non-number and a bare -t are refused", () => {
  for (const argv of [
    ["run", "main.setu", "-t", "0"],
    ["run", "main.setu", "-t", "9"],
    ["run", "main.setu", "-t", "-1"],
    ["run", "main.setu", "-t", "abc"],
    ["run", "main.setu", "-t", "2.5"],
    ["run", "main.setu", "-t", ""],
    ["run", "main.setu", "-t"],
    ["run", "main.setu", "--threads", "9"],
  ]) {
    resetThreadCount();
    const { io, runs } = fixture();
    const result = run(argv, io);
    assert.equal(result.code, 2, `${JSON.stringify(argv)} is a usage error, got ${result.code}`);
    assert.match(result.stderr, /setuc run:/, "the usage error names the command");
    assert.equal(runs(), 0, "a refused flag never runs the program");
    assert.equal(activeThreadCount(), defaultPoolSize(), "a refused flag never changes the count");
  }
});

test("thread flag: the API parse returns a Result and never throws", () => {
  for (let n = MIN_THREAD_COUNT; n <= MAX_THREAD_COUNT; n += 1) {
    const parsed = parseThreadCount(String(n));
    assert.equal(parsed.tag, "ok", `${n} parses`);
    if (parsed.tag === "ok") assert.equal(parsed.value, n);
  }
  for (const raw of ["0", "9", "-1", "abc", "", "2.5", "1e1", "Infinity", " 9 ", "+4", "4x"]) {
    const parsed = parseThreadCount(raw);
    assert.equal(parsed.tag, "err", `${JSON.stringify(raw)} is refused`);
    if (parsed.tag === "err") {
      assert.equal(parsed.error.code, "ELOCK", "a LockError");
      assert.equal(parsed.error.kind, "invalid");
      assert.ok(parsed.error.message.length > 0);
    }
  }

  // undefined is not an error: the flag is optional and the default is the core count.
  const absent = resolveThreadCount(undefined);
  assert.equal(absent.tag, "ok");
  if (absent.tag === "ok") assert.equal(absent.value, defaultPoolSize());
  const present = resolveThreadCount("4");
  assert.equal(present.tag, "ok");
  if (present.tag === "ok") assert.equal(present.value, 4);

  // setThreadCount ignores a bad count instead of throwing or clamping.
  resetThreadCount();
  setThreadCount(9);
  assert.equal(activeThreadCount(), defaultPoolSize());
  resetThreadCount();
});

test("thread flag: the help text lists the option", () => {
  assert.match(USAGE, /setuc run <file\.setu>[^\n]*-t/, "the usage line names -t");
  assert.match(USAGE, /-t <n>|--threads/, "the option is documented");
  assert.match(USAGE, /threads/i);
});

test("thread flag: -t N reaches the child process the program runs in", () => {
  resetThreadCount();
  setThreadCount(3);
  const dir = mkdtempSync(join(tmpdir(), "setuc-thread-env-"));
  try {
    // The program runs in a child node process: the count must cross the boundary with it.
    const modulePath = join(dir, "module.mjs");
    writeFileSync(modulePath, `console.log(process.env.${THREAD_COUNT_ENV} ?? "unset");\n`, "utf8");
    const result = defaultIo.runNode(modulePath);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stdout.trim(), "3", "the child process sees the count the flag named");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    resetThreadCount();
  }
});
