/** Setu Forge — std.path path handling (WP-4.2.4, "Path handling").
 *
 * Plan: `docs/setu-plan/03-stdlib/path.md` (STD-018) — "Cross-platform path parsing and joining",
 * key API `Path, join, parent, name, extension, normalize`, error type PathError, "No string
 * concatenation for paths; use join", "Every function that can fail returns Result, never a
 * panic." The package's scope line: "Join and normalise on both separators." Its acceptance line:
 * "Ten path cases pass."
 *
 * What this module is
 * -------------------
 * The path calls of std.path over one separator model:
 *
 *   join(...parts)   -> Result<string, PathError>    put parts together and clean the result
 *   normalize(path)  -> Result<string, PathError>    drop `.`, resolve `..`, drop extra separators
 *   parent(path)     -> Result<string, PathError>    the directory that holds the path
 *   name(path)       -> Result<string, PathError>    the last segment
 *   extension(path)  -> Result<string, PathError>    the last `.ext` of the name, dot included
 *   isAbsolute(path) -> boolean                      cannot fail, so no Result
 *
 * Both separators are accepted on input, `/` and `\`, and every result is written with `/` — the
 * one form both Windows and Linux read. `a\b\c` and `a/b/c` are the same path.
 *
 * The clean
 * ---------
 * Empty segments and `.` are dropped; `..` drops the segment before it. A `..` with nothing before
 * it stops at the root when the path is absolute (`/../../x` is `/x`) and is kept when the path is
 * relative (`../a` stays `../a`, `a/../../b` is `../b`) — the same rule as Go's `path.Clean`. The
 * root is `/`; an empty relative path is `.`; a trailing separator is dropped (`a/b/` is `a/b`).
 *
 * `join` takes the absoluteness of its first part and cleans the whole; an empty part is dropped
 * (`join("a", "", "b")` is `a/b`). `parent` drops the last segment (`parent("/a")` is `/`,
 * `parent("a")` is `.`); `name` of the root is `""`. `extension` is the last dot of the name when
 * that dot is not the first character: `.bashrc` has none, `a.tar.gz` has `.gz`, `a.` has `.`.
 *
 * The Result
 * ----------
 * A PathError is `{ kind, path, message }` with kind `"empty"` (an empty path, or `join()` with no
 * part) or `"nul"` (a NUL byte in the path). Nothing here throws.
 *
 * What is not here
 * ----------------
 * The sandbox-root capability check (fs.md's fs capability), Windows drive letters and UNC roots
 * (not decided by any plan page), globbing (std.glob), URL handling (std.url), and the file
 * calls of std.fs (branch 4.2). Nothing in the compiler calls this module yet.
 */

/** The Result shape of the Setu runtime: `{ tag: "ok", value }` or `{ tag: "err", error }`. */
export type Result<T, E> =
  | { readonly tag: "ok"; readonly value: T }
  | { readonly tag: "err"; readonly error: E };

/** A std.path result: a string in an ok Result, or a PathError in an err Result. */
export type PathResult<T = string> = Result<T, PathError>;

/** What kind of failure a PathError is. */
export type PathErrorKind = "empty" | "nul";

/** The error value of std.path. */
export interface PathError {
  readonly kind: PathErrorKind;
  readonly path: string;
  readonly message: string;
}

function ok<T>(value: T): PathResult<T> {
  return { tag: "ok", value };
}

function fail<T>(kind: PathErrorKind, path: string, message: string): PathResult<T> {
  return { tag: "err", error: { kind, path, message } };
}

/** Check one path argument: an empty path or a NUL byte is a PathError. */
function check<T>(path: string, call: string): PathResult<T> | null {
  if (typeof path !== "string" || path.length === 0) {
    return fail<T>("empty", path, `${call}: the path is empty`);
  }
  if (path.includes("\0")) {
    return fail<T>("nul", path, `${call}: the path holds a NUL byte`);
  }
  return null;
}

/** The non-empty segments of a path, split on both separators. */
function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter((part) => part.length > 0);
}

/** Is the path absolute: it starts with a separator. */
export function isAbsolute(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\");
}

/** Drop `.`, resolve `..` (clamped at the root when absolute, kept when relative), keep the rest. */
function clean(parts: string[], absolute: boolean): string[] {
  const out: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      const last = out[out.length - 1];
      if (last !== undefined && last !== "..") out.pop();
      else if (!absolute) out.push("..");
      continue;
    }
    out.push(part);
  }
  return out;
}

/** Join cleaned segments back into a path: `/a/b`, `/`, or `a/b`, or `.`. */
function render(parts: string[], absolute: boolean): string {
  if (absolute) return `/${parts.join("/")}`;
  return parts.length === 0 ? "." : parts.join("/");
}

/** Normalise a path: both separators accepted, `.` dropped, `..` resolved, written with `/`. */
export function normalize(path: string): PathResult<string> {
  const bad = check<string>(path, "normalize");
  if (bad !== null) return bad;
  const absolute = isAbsolute(path);
  return ok(render(clean(segments(path), absolute), absolute));
}

/** Join path parts and clean the result. An empty part is dropped; the first part decides
 *  whether the result is absolute. */
export function join(...parts: string[]): PathResult<string> {
  if (parts.length === 0) return fail<string>("empty", "", "join: no path part was given");
  for (const part of parts) {
    if (typeof part !== "string" || part.includes("\0")) {
      return fail<string>("nul", part, "join: a path part holds a NUL byte");
    }
  }
  const first = parts[0] ?? "";
  const absolute = isAbsolute(first);
  const all: string[] = [];
  for (const part of parts) for (const seg of segments(part)) all.push(seg);
  return ok(render(clean(all, absolute), absolute));
}

/** The directory that holds the path: the path without its last segment. */
export function parent(path: string): PathResult<string> {
  const bad = check<string>(path, "parent");
  if (bad !== null) return bad;
  const absolute = isAbsolute(path);
  const segs = segments(path);
  segs.pop();
  return ok(render(segs, absolute));
}

/** The last segment of the path; the root has no name. */
export function name(path: string): PathResult<string> {
  const bad = check<string>(path, "name");
  if (bad !== null) return bad;
  const segs = segments(path);
  return ok(segs[segs.length - 1] ?? "");
}

/** The extension of the name, dot included: `.gz` for `a.tar.gz`; `.bashrc` and `a` have none. */
export function extension(path: string): PathResult<string> {
  const bad = check<string>(path, "extension");
  if (bad !== null) return bad;
  const segs = segments(path);
  const last = segs[segs.length - 1] ?? "";
  const dot = last.lastIndexOf(".");
  if (dot <= 0) return ok("");
  return ok(last.slice(dot));
}
