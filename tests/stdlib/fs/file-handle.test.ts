/** WP-4.2.1 acceptance test — the std.fs file handle.
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", "Every handle is closed by defer or by scope." The package's scope line:
 * "open(path, mode) returns a handle."
 * Work package: WP-4.2.1 (file handle).
 *
 * `open(path, mode)` opens `path` and returns a `Result<FileHandle, IoError>`:
 * `{ tag: "ok", value: FileHandle }` or `{ tag: "err", error: IoError }`, the same Result and
 * IoError shapes as `src/stdlib/fs/read-at.ts` (WP-4.2.3). The handle carries its path, its mode
 * and `close()`. It never throws: a missing path, a bad mode and a close of a closed handle are
 * error values.
 *
 * Sections of the test:
 *   1. "file handle: a file opens and closes" — the acceptance test: open a temp file in mode
 *      "r" and get a handle carrying its path; close() succeeds; a second close is refused; a
 *      missing path is an IoError Result, not a throw;
 *   2. "file handle: the mode is checked" — "w" and "a" create, an unknown mode is an invalid
 *      IoError, a directory cannot be opened for writing;
 *   3. "file handle: the handle reports whether it is open" — `closed` before and after close.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { open } from "../../../src/stdlib/fs/file.js";

/** A fresh temp directory; `t.after` removes it. */
function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "setu-file-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("file handle: a file opens and closes", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "hello.txt");
  writeFileSync(path, "hello setu\n");

  const opened = open(path, "r");
  assert.equal(opened.tag, "ok");
  if (opened.tag !== "ok") return;
  const handle = opened.value;

  // The handle carries its path and its mode.
  assert.equal(handle.path, path);
  assert.equal(handle.mode, "r");
  assert.equal(handle.closed, false);

  // close() succeeds once.
  const first = handle.close();
  assert.equal(first.tag, "ok");
  assert.equal(handle.closed, true);

  // A second close is refused: it is an err Result, not a throw.
  const second = handle.close();
  assert.equal(second.tag, "err");
  if (second.tag === "err") {
    assert.equal(second.error.kind, "invalid");
    assert.equal(second.error.code, "EINVAL");
    assert.equal(second.error.path, path);
  }

  // The file is still there and untouched by the read-mode handle.
  assert.equal(readFileSync(path, "utf8"), "hello setu\n");
});

test("file handle: a missing path is an IoError Result, not a throw", (t) => {
  const dir = tempDir(t);
  const missing = join(dir, "no-such-file.txt");

  const result = open(missing, "r");
  assert.equal(result.tag, "err");
  if (result.tag === "err") {
    assert.equal(result.error.kind, "not-found");
    assert.equal(result.error.code, "ENOENT");
    assert.equal(result.error.path, missing);
    assert.match(result.error.message, /no-such-file\.txt/);
  }
});

test("file handle: the mode is checked", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "made.txt");

  // "w" creates the file.
  const written = open(path, "w");
  assert.equal(written.tag, "ok");
  if (written.tag === "ok") {
    assert.equal(written.value.mode, "w");
    assert.equal(written.value.close().tag, "ok");
  }
  assert.equal(readFileSync(path, "utf8"), "");

  // "a" opens an existing file for append.
  const appended = open(path, "a");
  assert.equal(appended.tag, "ok");
  if (appended.tag === "ok") appended.value.close();

  // A mode the module does not know is an invalid IoError, not a throw.
  const bad = open(path, "rwx");
  assert.equal(bad.tag, "err");
  if (bad.tag === "err") {
    assert.equal(bad.error.kind, "invalid");
    assert.equal(bad.error.code, "EINVAL");
    assert.equal(bad.error.path, path);
  }

  // A directory is not a file to open for writing: the system error comes back as an IoError.
  const dirResult = open(dir, "w");
  assert.equal(dirResult.tag, "err");
  if (dirResult.tag === "err") assert.equal(dirResult.error.kind, "io");
});

test("file handle: the handle reports whether it is open", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "flags.txt");
  writeFileSync(path, "x");

  const opened = open(path, "r");
  assert.equal(opened.tag, "ok");
  if (opened.tag !== "ok") return;

  assert.equal(opened.value.closed, false);
  opened.value.close();
  assert.equal(opened.value.closed, true);
  // Closing a closed handle again is still refused.
  assert.equal(opened.value.close().tag, "err");
  assert.equal(opened.value.closed, true);
});
