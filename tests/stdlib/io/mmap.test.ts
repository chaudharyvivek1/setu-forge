/** WP-4.4.1 acceptance test — std.io mmap shim.
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." `docs/setu-plan/03-stdlib/io.md` — "Every handle is closed by defer or by scope."
 * The package's scope line: "Map a file read-only and expose bytes." Its acceptance line:
 * "Mapping reads the first 16 bytes."
 * Work package: WP-4.4.1 (mmap shim).
 *
 * `mmap(path)` maps a file read-only and returns the bytes in an IoError Result — the same
 * Result shape as `src/stdlib/fs/read-at.ts`: `{ tag: "ok", value }` / `{ tag: "err", error }`.
 * The mapping is released by `unmap` (the `close()` of the mapping) or at the end of a
 * `withMapping` scope.
 *
 * Sections of the test:
 *   1. "mmap: mapping reads the first 16 bytes" — the acceptance test: a 1,024-byte file of a
 *      known pattern, mapped read-only; the first 16 bytes of the mapping equal the file's
 *      first 16 bytes, and the whole mapping is the whole file;
 *   2. "mmap: a missing path is an IoError Result, never a throw" — also a directory;
 *   3. "mmap: unmap releases the mapping" — `unmap` / `close()` release it, the mapping reads
 *      `closed`, and a read of a closed mapping is an err Result, not a throw;
 *   4. "mmap: withMapping releases the mapping at scope end" — the mapping is closed when the
 *      scope ends, even when the body returns an err Result.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { mmap, unmap, withMapping } from "../../../src/stdlib/io/mmap.js";

/** The byte at position `i` of the test file's pattern. */
function patternByte(i: number): number {
  return (i * 31 + 7) % 251;
}

/** A 1,024-byte file of the known pattern in a fresh temp directory; `t.after` removes it. */
function patternFile(t: { after: (fn: () => void) => void }, bytes = 1024): string {
  const dir = mkdtempSync(join(tmpdir(), "setu-mmap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "pattern.bin");
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 1) data[i] = patternByte(i);
  writeFileSync(path, data);
  return path;
}

test("mmap: mapping reads the first 16 bytes", (t) => {
  const path = patternFile(t);

  const result = mmap(path);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;
  const mapping = result.value;

  const bytes = mapping.bytes();
  assert.equal(bytes.tag, "ok");
  if (bytes.tag !== "ok") return;

  const expected = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) expected[i] = patternByte(i);
  assert.deepEqual([...bytes.value.slice(0, 16)], [...expected]);
  assert.equal(bytes.value.length, 1024, "the mapping is the whole file");
  assert.equal(mapping.size, 1024, "the mapping knows its size");
  assert.equal(mapping.path, path);
  assert.equal(mapping.closed, false, "a fresh mapping is open");

  // The mapping is a view, not a copy: the same bytes on every read.
  const again = mapping.bytes();
  assert.equal(again.tag, "ok");
  if (again.tag === "ok") assert.equal(again.value.buffer, bytes.value.buffer);

  assert.equal(unmap(mapping).tag, "ok");
  assert.equal(mapping.closed, true, "unmap released the mapping");
});

test("mmap: a missing path is an IoError Result, never a throw", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "setu-mmap-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const missing = mmap(join(dir, "no-such-file.bin"));
  assert.equal(missing.tag, "err");
  if (missing.tag === "err") {
    assert.equal(missing.error.kind, "not-found");
    assert.equal(missing.error.code, "ENOENT");
  }

  const directory = mmap(dir);
  assert.equal(directory.tag, "err");
  if (directory.tag === "err") assert.equal(directory.error.code, "EISDIR");
});

test("mmap: unmap releases the mapping", (t) => {
  const path = patternFile(t);

  const result = mmap(path);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;
  const mapping = result.value;

  assert.equal(mapping.close().tag, "ok");
  assert.equal(mapping.closed, true);

  // Reading a released mapping is an err Result, not a throw.
  const after = mapping.bytes();
  assert.equal(after.tag, "err");
  if (after.tag === "err") assert.equal(after.error.kind, "io");

  // A second release is an err Result, not a throw.
  const twice = unmap(mapping);
  assert.equal(twice.tag, "err");
  if (twice.tag === "err") assert.equal(twice.error.kind, "io");
});

test("mmap: withMapping releases the mapping at scope end", (t) => {
  const path = patternFile(t);

  let seen: { closed: boolean } | undefined;
  const result = withMapping(path, (mapping) => {
    seen = mapping;
    const bytes = mapping.bytes();
    assert.equal(bytes.tag, "ok");
    if (bytes.tag === "ok") assert.equal(bytes.value.length, 1024);
    return { tag: "ok" as const, value: mapping.closed };
  });
  assert.equal(result.tag, "ok");
  if (result.tag === "ok") assert.equal(result.value, false, "open inside the scope");

  // The scope is over: the mapping the body saw is released.
  assert.equal(seen?.closed, true, "the mapping is released at scope end");

  // A body that fails still releases the mapping.
  let failed: { closed: boolean } | undefined;
  const failure = withMapping(path, (mapping) => {
    failed = mapping;
    return { tag: "err" as const, error: { kind: "io" as const, code: "EIO", path, message: "boom" } };
  });
  assert.equal(failure.tag, "err");
  assert.equal(failed?.closed, true, "the mapping is released on the error path too");
});

test("mmap: a release that fails on an ok body turns the result into that err", (t) => {
  const path = patternFile(t);

  // The body releases the mapping itself; the scope's release then fails (EBADF), and that
  // err is the result — the ok body does not hide a release that did not happen.
  const result = withMapping(path, (mapping) => {
    assert.equal(mapping.close().tag, "ok");
    return { tag: "ok" as const, value: mapping.closed };
  });
  assert.equal(result.tag, "err");
  if (result.tag === "err") {
    assert.equal(result.error.kind, "io");
    assert.equal(result.error.code, "EBADF");
  }
});
