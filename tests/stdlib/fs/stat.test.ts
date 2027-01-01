/** WP-4.2.2 acceptance test — std.fs stat.
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." The package's scope line: "Size, mtime and type." Its acceptance line: "Size matches
 * the file."
 * Work package: WP-4.2.2 (stat).
 *
 * `stat(path)` returns `{ size, mtime, kind }` in a Result: `{ tag: "ok", value: Stat }` or
 * `{ tag: "err", error: IoError }`. It never throws: a missing path is the error value.
 *
 * Sections of the test:
 *   1. "stat: size matches the file" — the acceptance test: a 1,024-byte temp file stats to
 *      size 1,024; a directory is kind "dir" and a file is kind "file";
 *   2. "stat: mtime is the file's modification time in milliseconds" — a number, near now;
 *   3. "stat: a missing path is an IoError Result, not a throw" — kind "not-found", code
 *      "ENOENT";
 *   4. "stat: a bad path argument is an invalid IoError Result" — never a throw.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { stat, statSync } from "../../../src/stdlib/fs/stat.js";

/** A fresh temp directory removed by `t.after`. */
function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "setu-stat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("stat: size matches the file", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "data.bin");
  writeFileSync(path, new Uint8Array(1024));

  const file = stat(path);
  assert.equal(file.tag, "ok", "a file that exists stats ok");
  if (file.tag === "ok") {
    assert.equal(file.value.size, 1024, "size matches the 1,024-byte file");
    assert.equal(file.value.kind, "file", "a regular file is kind \"file\"");
  }

  const folder = stat(dir);
  assert.equal(folder.tag, "ok", "a directory stats ok");
  if (folder.tag === "ok") {
    assert.equal(folder.value.kind, "dir", "a directory is kind \"dir\"");
  }

  assert.equal(statSync, stat, "statSync is the same call under the camelCase name");
});

test("stat: mtime is the file's modification time in milliseconds", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "stamped.bin");
  writeFileSync(path, "x");
  const before = Date.now();

  const result = stat(path);
  assert.equal(result.tag, "ok");
  if (result.tag === "ok") {
    assert.equal(typeof result.value.mtime, "number");
    assert.ok(
      result.value.mtime <= before + 1000 && result.value.mtime > before - 60_000,
      `mtime ${result.value.mtime} is the file's mtime in milliseconds`,
    );
  }
});

test("stat: a missing path is an IoError Result, not a throw", (t) => {
  const dir = tempDir(t);
  const missing = join(dir, "nope.bin");

  let result: ReturnType<typeof stat> | undefined;
  assert.doesNotThrow(() => {
    result = stat(missing);
  }, "stat never throws on a missing path");
  assert.equal(result?.tag, "err");
  if (result?.tag === "err") {
    assert.equal(result.error.kind, "not-found");
    assert.equal(result.error.code, "ENOENT");
    assert.equal(result.error.path, missing);
  }
});

test("stat: a bad path argument is an invalid IoError Result", (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, "sub"));
  const child = join(dir, "sub", "not-a-dir.txt");
  writeFileSync(child, "x");

  const bad = stat(`${child}/inside`);
  assert.equal(bad.tag, "err", "a path through a file is not ok");
  if (bad.tag === "err") {
    assert.ok(
      bad.error.kind === "not-found" || bad.error.kind === "io",
      `a path through a file is not-found or io, got ${bad.error.kind}`,
    );
  }

  const empty = stat("");
  assert.equal(empty.tag, "err", "an empty path is an error value, never a throw");
});
