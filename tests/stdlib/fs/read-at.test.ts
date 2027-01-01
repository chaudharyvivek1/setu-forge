/** WP-4.2.3 acceptance test — std.fs read_at.
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." The package's scope line: "Read n bytes at an offset." Its acceptance line:
 * "Reads the last 16 bytes correctly."
 * Work package: WP-4.2.3 (read_at).
 *
 * `readAt(path, offset, n)` opens the file, reads up to `n` bytes starting at `offset` and
 * returns them as a Result: `{ tag: "ok", value: Uint8Array }` or `{ tag: "err", error: IoError }`.
 * It never throws: a missing file, an offset past the end of the file and a bad argument all
 * come back as the error value.
 *
 * Sections of the test:
 *   1. "read_at: reads the last 16 bytes correctly" — the acceptance test: a 1,024-byte file
 *      with a known pattern, read_at(path, 1008, 16) returns exactly the last 16 bytes;
 *   2. "read_at: a missing path and an offset past the end are IoError Results" — never a throw;
 *   3. "read_at: a short read at the end of the file" — fewer than n bytes are left, so fewer
 *      bytes come back; a read at the end of the file is empty; n = 0 is empty;
 *   4. "read_at: the arguments are checked" — a negative or fractional offset or length, and a
 *      directory, are error values, not throws;
 *   5. "read_at: a failing close does not throw out of readAt" — with `closeSync` made to fail,
 *      the read Result still comes back instead of an exception escaping the function.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readAt, read_at } from "../../../src/stdlib/fs/read-at.js";

/** The byte at position `i` of the test file's pattern. */
function patternByte(i: number): number {
  return (i * 31 + 7) % 251;
}

/** A 1,024-byte file of the known pattern in a fresh temp directory; `t.after` removes it. */
function patternFile(t: { after: (fn: () => void) => void }, bytes = 1024): string {
  const dir = mkdtempSync(join(tmpdir(), "setu-read-at-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "pattern.bin");
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 1) data[i] = patternByte(i);
  writeFileSync(path, data);
  return path;
}

test("read_at: reads the last 16 bytes correctly", (t) => {
  const path = patternFile(t);

  const result = readAt(path, 1008, 16);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;

  const expected = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) expected[i] = patternByte(1008 + i);
  assert.deepEqual([...result.value], [...expected]);
  assert.equal(result.value.length, 16);

  // The brief's own name for the call is the same function.
  assert.equal(read_at, readAt);

  // A read in the middle of the file, and the first bytes.
  const middle = readAt(path, 512, 4);
  assert.equal(middle.tag, "ok");
  if (middle.tag === "ok") {
    assert.deepEqual([...middle.value], [512, 513, 514, 515].map(patternByte));
  }
  const head = readAt(path, 0, 3);
  assert.equal(head.tag, "ok");
  if (head.tag === "ok") assert.deepEqual([...head.value], [0, 1, 2].map(patternByte));
});

test("read_at: a missing path and an offset past the end are IoError Results", (t) => {
  const path = patternFile(t);
  const missing = join(path, "..", "no-such-file.bin");

  const absent = readAt(missing, 0, 16);
  assert.equal(absent.tag, "err");
  if (absent.tag === "err") {
    assert.equal(absent.error.kind, "not-found");
    assert.equal(absent.error.code, "ENOENT");
    assert.equal(absent.error.path, missing);
    assert.ok(absent.error.message.includes("no-such-file.bin"));
  }

  const past = readAt(path, 1025, 16);
  assert.equal(past.tag, "err");
  if (past.tag === "err") {
    assert.equal(past.error.kind, "out-of-range");
    assert.equal(past.error.path, path);
    assert.ok(past.error.message.includes("1025"));
  }

  // Far past the end, too.
  assert.equal(readAt(path, 1_000_000, 1).tag, "err");
});

test("read_at: a short read at the end of the file", (t) => {
  const path = patternFile(t);

  // 10 bytes are left: a request for 16 returns those 10.
  const short = readAt(path, 1014, 16);
  assert.equal(short.tag, "ok");
  if (short.tag === "ok") {
    assert.equal(short.value.length, 10);
    assert.equal(short.value[0], patternByte(1014));
    assert.equal(short.value[9], patternByte(1023));
  }

  // At the end of the file there are no bytes to read.
  const atEnd = readAt(path, 1024, 16);
  assert.equal(atEnd.tag, "ok");
  if (atEnd.tag === "ok") assert.equal(atEnd.value.length, 0);

  // n = 0 is an empty read wherever it starts.
  const none = readAt(path, 100, 0);
  assert.equal(none.tag, "ok");
  if (none.tag === "ok") assert.equal(none.value.length, 0);
});

test("read_at: the arguments are checked", (t) => {
  const path = patternFile(t);

  for (const [offset, n] of [[-1, 4], [0, -1], [1.5, 4], [0, 2.5], [NaN, 1], [0, Infinity]] as const) {
    const result = readAt(path, offset, n);
    assert.equal(result.tag, "err", `offset ${offset}, n ${n} is refused`);
    if (result.tag === "err") assert.equal(result.error.kind, "invalid");
  }

  // A directory is an IoError, not a throw.
  const dir = join(path, "..");
  const onDir = readAt(dir, 0, 4);
  assert.equal(onDir.tag, "err");
  if (onDir.tag === "err") assert.equal(onDir.error.code, "EISDIR");

  // A read is bounded by the requested length: the returned buffer is exactly that many bytes.
  const exact = readAt(path, 0, 1024);
  assert.equal(exact.tag, "ok");
  if (exact.tag === "ok") assert.equal(exact.value.length, 1024);
});

test("read_at: a failing close does not throw out of readAt", (t) => {
  const path = patternFile(t);
  // Patch the builtin's CJS exports object, then re-sync the ESM named exports that
  // `read-at.ts` imports (`closeSync`).
  const require = createRequire(import.meta.url);
  const fsCjs = require("node:fs") as { closeSync: typeof import("node:fs").closeSync };
  const originalClose = fsCjs.closeSync;

  fsCjs.closeSync = () => {
    const error = new Error("EIO probe: close failed") as NodeJS.ErrnoException;
    error.code = "EIO";
    throw error;
  };
  syncBuiltinESMExports();
  try {
    // The close fails after the read succeeded: the ok Result is returned, not a throw.
    const result = readAt(path, 1008, 16);
    assert.equal(result.tag, "ok");
    if (result.tag === "ok") {
      assert.equal(result.value.length, 16);
      assert.equal(result.value[0], patternByte(1008));
    }
  } finally {
    fsCjs.closeSync = originalClose;
    syncBuiltinESMExports();
  }
});
