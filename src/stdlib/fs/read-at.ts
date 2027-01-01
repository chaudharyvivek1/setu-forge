/** Setu Forge — std.fs read_at (WP-4.2.3, "read_at").
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." The package's scope line: "Read n bytes at an offset." Its acceptance line: "Reads the
 * last 16 bytes correctly."
 *
 * What this module is
 * -------------------
 * One call, the random-access read of the file system module:
 *
 *   readAt(path, offset, n) -> Result<Uint8Array, IoError>
 *
 * It opens `path`, reads up to `n` bytes starting at `offset` and returns them. It does not
 * read the whole file: the file is opened, the requested range is read into a buffer of its own
 * and the file is closed, so the cost is O(n) and not O(file size).
 *
 * The Result
 * ----------
 * The same shape the JS runtime uses (`src/backend/js/runtime.ts`: `{ tag: "ok", value }`,
 * `{ tag: "err", error }`), so a Setu `Result[bytes, IoError]` value is this value:
 *
 *   { tag: "ok", value: Uint8Array }      the bytes that were read
 *   { tag: "err", error: IoError }        what went wrong
 *
 * Nothing here throws. Every failure — a missing file, a directory, a permission error, an
 * offset past the end of the file, a negative or fractional offset or length — comes back as
 * the error value. There is no diagnostic code for IO in the 320-code catalogue, and the error
 * type is `IoError` (fs.md, io.md).
 *
 * An IoError is `{ kind, code, path, message }`:
 *   kind "not-found"    the path does not exist                     code "ENOENT"
 *   kind "out-of-range" offset is past the end of the file          code "EIO"
 *   kind "invalid"      a bad argument (negative, fractional, NaN)  code "EINVAL"
 *   kind "io"           any other system error (EACCES, EISDIR ...) code the errno name
 *
 * A short read
 * ------------
 * Fewer than `n` bytes left in the file is not an error: the bytes that are there come back and
 * the buffer is shorter than `n`. An `offset` equal to the file size is a read of zero bytes
 * (`ok` with an empty buffer); an `offset` greater than the file size is `out-of-range`.
 *
 * What is not here
 * ----------------
 * The file handle and open (WP-4.2.1), stat (WP-4.2.2), path join and normalise (WP-4.2.4), the
 * std.io cursor (branch 4.3), mmap (branch 4.4), and the sandbox-root capability check, which
 * belongs to the path layer and the fs capability, not to this call. The returned bytes are a
 * fresh `Uint8Array`, not a view into a mapping.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** The Result shape of the Setu runtime: `{ tag: "ok", value }` or `{ tag: "err", error }`. */
export type Result<T, E> =
  | { readonly tag: "ok"; readonly value: T }
  | { readonly tag: "err"; readonly error: E };

/** What kind of IO failure an IoError is. */
export type IoErrorKind = "not-found" | "out-of-range" | "invalid" | "io";

/** The error value of std.fs: what failed, the system code, the path and a message. */
export interface IoError {
  readonly kind: IoErrorKind;
  /** The errno name ("ENOENT", "EACCES", "EISDIR" ...), or "EIO"/"EINVAL" for the two synthetic cases. */
  readonly code: string;
  readonly path: string;
  readonly message: string;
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

/** Turn a thrown system error into the IoError of a read_at of `path`. */
function ioError(path: string, error: unknown, call: string): IoError {
  const code = errnoCode(error);
  const detail = error instanceof Error ? error.message : String(error);
  if (code === "ENOENT" || code === "ENOTDIR") {
    return { kind: "not-found", code, path, message: `read_at: ${path}: no such file (${code})` };
  }
  return {
    kind: "io",
    code: code === "" ? "EIO" : code,
    path,
    message: `${call}: ${path}: ${detail}${code === "" ? "" : ` (${code})`}`,
  };
}

/** Read up to `n` bytes of `path` starting at `offset`.
 *
 *  Returns the bytes as a `Uint8Array` in an ok Result, or an IoError in an err Result. It never
 *  throws: a missing path is `kind: "not-found"`, an offset past the end of the file is
 *  `kind: "out-of-range"`, a negative or fractional offset or length is `kind: "invalid"`, and
 *  any other system failure (a directory, a permission error) is `kind: "io"` with its errno.
 *
 *  A read that starts inside the file but asks for more bytes than are left returns the shorter
 *  buffer — a short read is not an error. `offset === size` is an empty ok read. */
export function readAt(path: string, offset: number, n: number): Result<Uint8Array, IoError> {
  if (!Number.isInteger(offset) || offset < 0) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      path,
      message: `read_at: ${path}: offset ${String(offset)} is not a non-negative integer`,
    });
  }
  if (!Number.isInteger(n) || n < 0) {
    return err({
      kind: "invalid",
      code: "EINVAL",
      path,
      message: `read_at: ${path}: length ${String(n)} is not a non-negative integer`,
    });
  }

  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    return err(ioError(path, error, "read_at"));
  }

  try {
    const stat = fstatSync(fd);
    if (stat.isDirectory()) {
      return err({
        kind: "io",
        code: "EISDIR",
        path,
        message: `read_at: ${path}: is a directory (EISDIR)`,
      });
    }
    const size = stat.size;
    if (offset > size) {
      return err({
        kind: "out-of-range",
        code: "EIO",
        path,
        message: `read_at: ${path}: offset ${offset} is past the end of the ${size}-byte file`,
      });
    }
    const want = Math.min(n, size - offset);
    if (want === 0) return ok(new Uint8Array(0));

    const buffer = new Uint8Array(want);
    let filled = 0;
    while (filled < want) {
      const got = readSync(fd, buffer, filled, want - filled, offset + filled);
      if (got === 0) break;
      filled += got;
    }
    return ok(filled === want ? buffer : buffer.slice(0, filled));
  } catch (error) {
    return err(ioError(path, error, "read_at"));
  } finally {
    try {
      closeSync(fd);
    } catch {
      // the read result already decided the outcome
    }
  }
}

/** The brief's own name for `readAt`: `read_at(path, offset, n)`. */
export const read_at = readAt;
