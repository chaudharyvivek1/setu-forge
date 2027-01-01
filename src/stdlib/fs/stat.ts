/** Setu Forge — std.fs stat (WP-4.2.2, "stat").
 *
 * Plan: `docs/setu-plan/03-stdlib/fs.md` (STD-017) — "File and directory operations with path
 * safety checks", error type IoError, "Every function that can fail returns Result, never a
 * panic." The package's scope line: "Size, mtime and type." Its acceptance line: "Size matches
 * the file."
 *
 * What this module is
 * -------------------
 * One call, the metadata read of the file system module:
 *
 *   stat(path) -> Result<Stat, IoError>
 *
 * It reads the file's metadata without opening the file (`node:fs`'s `statSync`, not `fstatSync`
 * on a descriptor the way `src/stdlib/fs/read-at.ts` does) and returns:
 *
 *   { size: number, mtime: number, kind: StatKind }
 *
 *   size   the size in bytes
 *   mtime  the modification time in milliseconds since the Unix epoch (the JS `mtimeMs` the
 *          runtime uses; the plan names no datetime type for fs)
 *   kind   "file" | "dir" | "symlink" | "other" — the type of the entry (the seed's "type")
 *
 * The Result
 * ----------
 * The same shape `read-at.ts` and the JS runtime use (`{ tag: "ok", value }`,
 * `{ tag: "err", error }`), and the same `IoError` value type is imported from there, so the
 * whole of std.fs has one error type:
 *
 *   kind "not-found"    the path does not exist                     code "ENOENT"
 *   kind "invalid"      a bad argument (an empty path)              code "EINVAL"
 *   kind "io"           any other system error (EACCES, ENOTDIR...) code the errno name
 *
 * Nothing here throws. A missing path is the error value.
 *
 * What is not here
 * ----------------
 * The file handle and open (WP-4.2.1), read_at (WP-4.2.3, `src/stdlib/fs/read-at.ts`), path join
 * and normalise (WP-4.2.4, `src/stdlib/path/index.ts`), mmap (branch 4.4), and the sandbox-root
 * capability check, which belongs to the path layer and the fs capability, not to this call.
 * `stat` follows a symlink (it reports the target's size and type); `lstat` is not part of this
 * package. There is no diagnostic code for IO in the 320-code catalogue.
 */
import { statSync as nodeStatSync } from "node:fs";

import type { IoError, Result } from "./read-at.js";

/** What kind of entry a path is: a regular file, a directory, a symlink or something else. */
export type StatKind = "file" | "dir" | "symlink" | "other";

/** The metadata `stat` returns: the size in bytes, the mtime in ms, and the type. */
export interface Stat {
  /** Size in bytes. */
  readonly size: number;
  /** Modification time in milliseconds since the Unix epoch. */
  readonly mtime: number;
  /** The type of the entry. */
  readonly kind: StatKind;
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

/** The size, mtime and type of `path`, in a Result.
 *
 *  Never throws: a missing path is an IoError (`kind: "not-found"`, `code: "ENOENT"`), an empty
 *  path is `kind: "invalid"`, and any other system failure (a path through a file, a permission
 *  error) is `kind: "io"` with its errno. */
export function stat(path: string): Result<Stat, IoError> {
  if (typeof path !== "string" || path === "") {
    return err({
      kind: "invalid",
      code: "EINVAL",
      path: String(path),
      message: "stat: the path is empty",
    });
  }

  let info: ReturnType<typeof nodeStatSync>;
  try {
    info = nodeStatSync(path);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") {
      return err({
        kind: "not-found",
        code,
        path,
        message: `stat: ${path}: no such file or directory (${code})`,
      });
    }
    const detail = error instanceof Error ? error.message : String(error);
    return err({
      kind: "io",
      code: code === "" ? "EIO" : code,
      path,
      message: `stat: ${path}: ${detail}${code === "" ? "" : ` (${code})`}`,
    });
  }

  const kind: StatKind = info.isDirectory()
    ? "dir"
    : info.isSymbolicLink()
      ? "symlink"
      : info.isFile()
        ? "file"
        : "other";
  return ok({ size: info.size, mtime: info.mtimeMs, kind });
}

/** The camelCase name for the same call: `statSync(path)`. */
export const statSync = stat;
