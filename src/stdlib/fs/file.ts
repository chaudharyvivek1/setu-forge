/** Setu Forge — the std.fs file handle (WP-4.2.1, "File handle").
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", "Every handle is closed by defer or by scope." The package's scope line:
 * "open(path, mode) returns a handle." Work package: WP-4.2.1.
 *
 * What this module is
 * -------------------
 * The one call of the package, and the handle it returns:
 *
 *   open(path, mode) -> Result<FileHandle, IoError>
 *
 *   FileHandle.path      the path it was opened on, unchanged
 *   FileHandle.mode      the mode it was opened with ("r", "w" or "a")
 *   FileHandle.closed    whether close() has already run
 *   FileHandle.close()   close the handle once; a second close is refused
 *
 * The handle holds the file descriptor `openSync` returned (`src/stdlib/fs/read-at.ts` opens,
 * reads and closes in one call; a handle is the same open fd the caller keeps). `close()` calls
 * `closeSync` once and marks the handle closed. The plan's "Every handle is closed by defer or
 * by scope" is the Setu-side `defer`; in this TypeScript module the caller calls `close()`, and
 * `close()` is what a `defer` would call.
 *
 * The Result and the IoError
 * --------------------------
 * The same shapes as `src/stdlib/fs/read-at.ts` (WP-4.2.3), so a Setu `Result[FileHandle,
 * IoError]` value is this value:
 *
 *   { tag: "ok", value: FileHandle }     the handle
 *   { tag: "err", error: IoError }       what went wrong
 *
 * An IoError is `{ kind, code, path, message }`:
 *   kind "not-found"   the path does not exist                      code "ENOENT"
 *   kind "invalid"     a bad argument — an unknown mode, a second close, a path that is not
 *                      a string                                     code "EINVAL"
 *   kind "io"          any other system error (EACCES, EISDIR ...)  code the errno name
 *
 * Nothing here throws. A missing path, a mode this module does not know, a directory opened for
 * writing and a second close all come back as the error value. There is no diagnostic code for
 * IO in the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md); the error type
 * is `IoError` (fs.md, io.md).
 *
 * The modes
 * ---------
 * The plan lists no mode strings, so this module takes the three the fs.md Key API names —
 * `read, write, append`:
 *
 *   "r"   read the existing file; a missing file is not-found
 *   "w"   write: create the file or empty it (openSync "w")
 *   "a"   append: create the file or write at its end (openSync "a")
 *
 * Any other string (including "" and "rb") is an invalid IoError: a mode this module does not
 * implement is refused rather than passed to the system as something else.
 *
 * What is not here
 * ----------------
 * stat (WP-4.2.2, `src/stdlib/fs/stat.ts`), read_at (WP-4.2.3, `src/stdlib/fs/read-at.ts`),
 * path join and normalise (WP-4.2.4, `src/stdlib/path/index.ts`), the sandbox-root check of
 * fs.md's Notes (it belongs to the path layer and the fs capability, and read_at skips it the
 * same way), the reads and writes on a handle (the std.io cursor and writer, branch 4.3),
 * mmap and the GGUF reader (branch 4.4). Nothing in the compiler calls this module yet.
 */
import { closeSync, openSync } from "node:fs";

import type { IoError, Result } from "./read-at.js";

/** The modes `open` takes: read, write (create or empty) and append (create). */
export type OpenMode = "r" | "w" | "a";

/** The three modes, in one place so a check and its message cannot drift apart. */
const OPEN_MODES: readonly OpenMode[] = ["r", "w", "a"];

/** An open file: the path it was opened on, its mode, and the one `close()` that releases it. */
export interface FileHandle {
  /** The path the handle was opened on. */
  readonly path: string;
  /** The mode it was opened with. */
  readonly mode: OpenMode;
  /** Whether `close()` has already run. */
  readonly closed: boolean;
  /** Close the handle. The first call is ok; every later call is an invalid IoError. */
  close(): Result<void, IoError>;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function err(error: IoError): Result<never, IoError> {
  return { tag: "err", error };
}

/** The errno code of a thrown system error, or "" when it has none. */
function errnoCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

/** Turn a thrown system error into the IoError of an `open` of `path`. */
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

/** The handle over an open descriptor. `close()` releases the descriptor exactly once. */
class Handle implements FileHandle {
  private readonly descriptor: number;
  private isClosed = false;

  constructor(
    readonly path: string,
    readonly mode: OpenMode,
    descriptor: number,
  ) {
    this.descriptor = descriptor;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  close(): Result<void, IoError> {
    if (this.isClosed) {
      return err({
        kind: "invalid",
        code: "EINVAL",
        path: this.path,
        message: `file handle: ${this.path}: close of a handle that is already closed`,
      });
    }
    this.isClosed = true;
    try {
      closeSync(this.descriptor);
    } catch (error) {
      return err(ioError(this.path, error, "close"));
    }
    return ok(undefined);
  }
}

/** Open `path` in `mode` and return the handle in a Result.
 *
 *  Returns `{ tag: "ok", value: FileHandle }` or `{ tag: "err", error: IoError }`; it never
 *  throws. A missing path in mode "r" is `kind: "not-found"` (ENOENT), a mode that is not "r",
 *  "w" or "a" is `kind: "invalid"` (EINVAL), and any other system failure (a directory opened
 *  for writing, a permission error) is `kind: "io"` with its errno. */
export function open(path: string, mode: string): Result<FileHandle, IoError> {
  if (typeof path !== "string" || path === "") {
    return err({
      kind: "invalid",
      code: "EINVAL",
      path: String(path),
      message: `open: ${String(path)}: a path must be a non-empty string`,
    });
  }
  if (!OPEN_MODES.includes(mode as OpenMode)) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      path,
      message: `open: ${path}: mode ${JSON.stringify(mode)} is not one of "r", "w", "a"`,
    });
  }
  const known = mode as OpenMode;

  let descriptor: number;
  try {
    descriptor = openSync(path, known);
  } catch (error) {
    return err(ioError(path, error, "open"));
  }
  return ok(new Handle(path, known, descriptor));
}
