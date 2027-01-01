/** Setu Forge — std.io mmap shim (WP-4.4.1, "mmap shim").
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." `docs/setu-plan/03-stdlib/io.md` — "Every handle is closed by defer or by scope."
 * The package's scope line: "Map a file read-only and expose bytes." Its acceptance line:
 * "Mapping reads the first 16 bytes."
 *
 * What this module is
 * -------------------
 * One call, the read-only map of a file:
 *
 *   mmap(path) -> Result<Mapping, IoError>
 *
 * A `Mapping` exposes the file's bytes as one `Uint8Array` view, its `size`, and `close()` (the
 * `unmap` of the module). `withMapping(path, use)` is the scope form: the mapping is released
 * when the scope ends, on the ok path and on the err path alike ("closed by defer or by scope").
 *
 * The shim
 * --------
 * Node's `node:fs` has no `mmap` call and no native addon is allowed here, so the shim reads the
 * file once into a Buffer and hands out a `Uint8Array` view over that buffer's own ArrayBuffer
 * (`new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)`) — a view, not a copy,
 * so `mapping.bytes()` twice returns the same buffer. It is a shim: the bytes are in the heap,
 * not page-cached by the kernel; a real mapping is a backend concern, not this module's.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/fs/read-at.ts` uses (`src/backend/js/runtime.ts`: `{ tag: "ok",
 * value }`, `{ tag: "err", error }`), and the same `IoError` — imported from there, not
 * redefined:
 *
 *   { tag: "ok", value: Mapping }         the mapping, open and readable
 *   { tag: "err", error: IoError }        what went wrong
 *
 * Nothing here throws. A missing file is `kind: "not-found"` (`ENOENT`), a directory is
 * `kind: "io"` (`EISDIR`), any other system failure is `kind: "io"` with its errno, and a read
 * of a released mapping or a second `close()` is `kind: "io"` with `EBADF`.
 *
 * What is not here
 * ----------------
 * The GGUF header parse (WP-4.4.2), the tensor table (WP-4.4.3) and the tensor view (WP-4.4.4),
 * the buffer views and lifetimes of branch 4.5, read_at (WP-4.2.3), the byte cursor (branch 4.3),
 * the sandbox-root capability check (the path layer and the fs capability), and writing through
 * a mapping — this package is read-only. There is no diagnostic code for mmap: the 320-code
 * catalogue has none, and the error type is `IoError`.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

import type { IoError, Result } from "../fs/read-at.js";

/** A read-only mapping of one file: the bytes as a view, its size, and its release. */
export interface Mapping {
  /** The path that was mapped. */
  readonly path: string;
  /** The number of bytes in the mapping (the file size when it was mapped). */
  readonly size: number;
  /** True once `close()` / `unmap` has released the mapping. */
  readonly closed: boolean;
  /** The mapped bytes as a view over the mapping's buffer, or an err Result once released. */
  bytes(): Result<Uint8Array, IoError>;
  /** Release the mapping. A second close is an err Result (`EBADF`), never a throw. */
  close(): Result<null, IoError>;
}

/** The errno code of a thrown system error, or "" when it has none. */
function errnoCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

/** Turn a thrown system error into the IoError of `mmap` of `path`. */
function ioError(path: string, error: unknown, call: string): IoError {
  const code = errnoCode(error);
  const detail = error instanceof Error ? error.message : String(error);
  if (code === "ENOENT" || code === "ENOTDIR") {
    return { kind: "not-found", code, path, message: `${call}: ${path}: no such file (${code})` };
  }
  return {
    kind: "io",
    code: code === "" ? "EIO" : code,
    path,
    message: `${call}: ${path}: ${detail}${code === "" ? "" : ` (${code})`}`,
  };
}

/** The mapping of `mmap`: a `Uint8Array` view over the buffer the file was read into. */
class MappedFile implements Mapping {
  readonly path: string;
  readonly size: number;
  #view: Uint8Array | null;
  #closed = false;

  constructor(path: string, view: Uint8Array) {
    this.path = path;
    this.size = view.byteLength;
    this.#view = view;
  }

  get closed(): boolean {
    return this.#closed;
  }

  bytes(): Result<Uint8Array, IoError> {
    if (this.#closed || this.#view === null) {
      return {
        tag: "err",
        error: {
          kind: "io",
          code: "EBADF",
          path: this.path,
          message: `mmap: ${this.path}: the mapping is released (EBADF)`,
        },
      };
    }
    return { tag: "ok", value: this.#view };
  }

  close(): Result<null, IoError> {
    if (this.#closed) {
      return {
        tag: "err",
        error: {
          kind: "io",
          code: "EBADF",
          path: this.path,
          message: `mmap: ${this.path}: the mapping is already released (EBADF)`,
        },
      };
    }
    this.#closed = true;
    this.#view = null;
    return { tag: "ok", value: null };
  }
}

/** Map `path` read-only and expose its bytes.
 *
 *  Returns the mapping in an ok Result, or an IoError in an err Result. It never throws: a
 *  missing path is `kind: "not-found"` (`ENOENT`), a directory is `kind: "io"` (`EISDIR`), and
 *  any other system failure is `kind: "io"` with its errno. An empty file maps to a zero-byte
 *  view. The mapping stays open until `close()` / `unmap` — or the end of a `withMapping` scope. */
export function mmap(path: string): Result<Mapping, IoError> {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    return { tag: "err", error: ioError(path, error, "mmap") };
  }

  try {
    const stat = fstatSync(fd);
    if (stat.isDirectory()) {
      return {
        tag: "err",
        error: {
          kind: "io",
          code: "EISDIR",
          path,
          message: `mmap: ${path}: is a directory (EISDIR)`,
        },
      };
    }
    const size = stat.size;
    const buffer = Buffer.allocUnsafe(size);
    let filled = 0;
    while (filled < size) {
      const got = readSync(fd, buffer, filled, size - filled, filled);
      if (got === 0) break;
      filled += got;
    }
    const view = new Uint8Array(buffer.buffer, buffer.byteOffset, filled);
    return { tag: "ok", value: new MappedFile(path, view) };
  } catch (error) {
    return { tag: "err", error: ioError(path, error, "mmap") };
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* the map result already decided the outcome */
    }
  }
}

/** Release a mapping: the `unmap` of the module, the same call as `mapping.close()`. */
export function unmap(mapping: Mapping): Result<null, IoError> {
  return mapping.close();
}

/** Map `path`, run `use` inside the scope, and release the mapping when the scope ends —
 *  on the ok path and on the err path alike. The mapping is released before the result of
 *  `use` is returned; a release that fails on an ok body turns the result into that err. */
export function withMapping<T>(
  path: string,
  use: (mapping: Mapping) => Result<T, IoError>,
): Result<T, IoError> {
  const mapped = mmap(path);
  if (mapped.tag === "err") return mapped;
  const mapping = mapped.value;
  let result: Result<T, IoError>;
  try {
    result = use(mapping);
  } catch (error) {
    unmap(mapping);
    throw error;
  }
  const released = unmap(mapping);
  if (result.tag === "ok" && released.tag === "err") return released;
  return result;
}
