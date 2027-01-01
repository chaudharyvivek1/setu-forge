/** WP-4.2.4 acceptance test — std.path path handling.
 *
 * Plan: `docs/setu-plan/03-stdlib/path.md` (STD-018) — "Cross-platform path parsing and joining",
 * key API `Path, join, parent, name, extension, normalize`, error type PathError, "Every function
 * that can fail returns Result, never a panic." The package's scope line: "Join and normalise on
 * both separators." Its acceptance line: "Ten path cases pass."
 * Work package: WP-4.2.4 (path handling).
 *
 * Both separators are accepted on input (`/` and `\`) and the result is written with `/`, the one
 * form both Windows and Linux read. A function that can fail returns a Result:
 * `{ tag: "ok", value }` or `{ tag: "err", error: PathError }`; it never throws.
 *
 * Sections of the test:
 *   1. "path handling: ten path cases pass" — the acceptance test: ten cases in one table;
 *   2. "path handling: the errors are PathError Results" — an empty path and a NUL byte;
 *   3. "path handling: join and normalize are the same clean" — the pieces of the clean, and
 *      that a relative `..` above the start is kept while an absolute one stops at the root.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extension,
  isAbsolute,
  join,
  name,
  normalize,
  parent,
  type PathResult,
} from "../../../src/stdlib/path/index.js";

/** Unwrap a Result the test expects to be ok. */
function ok<T>(result: PathResult<T>, what: string): T {
  if (result.tag === "err") throw new Error(`${what}: ${result.error.message}`);
  assert.equal(result.tag, "ok", `${what} is ok`);
  return result.value;
}

test("path handling: ten path cases pass", () => {
  const cases: { what: string; got: () => string | boolean; want: string | boolean }[] = [
    { what: "join two names", got: () => ok(join("a", "b"), "join(a, b)"), want: "a/b" },
    { what: "join a trailing and a leading separator", got: () => ok(join("a/", "/b"), "join(a/, /b)"), want: "a/b" },
    { what: "a backslash input is accepted and normalised", got: () => ok(join("a\\b", "c"), "join(a\\b, c)"), want: "a/b/c" },
    { what: "normalize drops . and ..", got: () => ok(normalize("a/./b/../c"), "normalize(a/./b/../c)"), want: "a/c" },
    { what: "a .. above the root stops at the root", got: () => ok(normalize("/../../x"), "normalize(/../../x)"), want: "/x" },
    { what: "parent of /a/b/c", got: () => ok(parent("/a/b/c"), "parent(/a/b/c)"), want: "/a/b" },
    { what: "name of /a/b/c.txt", got: () => ok(name("/a/b/c.txt"), "name(/a/b/c.txt)"), want: "c.txt" },
    { what: "extension of /a/b/c.tar.gz", got: () => ok(extension("/a/b/c.tar.gz"), "extension(/a/b/c.tar.gz)"), want: ".gz" },
    { what: "absolute vs relative", got: () => [isAbsolute("/a"), isAbsolute("a"), isAbsolute("\\a")].join(","), want: "true,false,true" },
    { what: "an empty segment is dropped", got: () => ok(join("a", "", "b"), "join(a, '', b)"), want: "a/b" },
  ];

  assert.equal(cases.length, 10);
  for (const c of cases) assert.equal(c.got(), c.want, c.what);
});

test("path handling: the errors are PathError Results", () => {
  // An empty path is a PathError, never a throw.
  for (const result of [normalize(""), parent(""), name(""), extension("")]) {
    assert.equal(result.tag, "err");
    if (result.tag === "err") assert.equal(result.error.kind, "empty");
  }

  // A NUL byte is refused by every call that reads the path.
  for (const result of [normalize("a\0b"), parent("a\0b"), name("a\0b"), extension("a\0b"), join("a", "b\0c")]) {
    assert.equal(result.tag, "err");
    if (result.tag === "err") assert.equal(result.error.kind, "nul");
  }

  // join with no part at all is a PathError.
  const none = join();
  assert.equal(none.tag, "err");
  if (none.tag === "err") assert.equal(none.error.kind, "empty");
});

test("path handling: join and normalize are the same clean", () => {
  // A relative .. above the start is kept; an absolute one stops at the root.
  assert.equal(ok(normalize("../a"), "normalize(../a)"), "../a");
  assert.equal(ok(normalize("a/../../b"), "normalize(a/../../b)"), "../b");
  assert.equal(ok(normalize("/a/../../b"), "normalize(/a/../../b)"), "/b");

  // The root and the current directory.
  assert.equal(ok(normalize("/"), "normalize(/)"), "/");
  assert.equal(ok(normalize("./"), "normalize(./)"), ".");
  assert.equal(ok(normalize("a/b/"), "normalize(a/b/)"), "a/b");

  // parent of a single relative name is the current directory; parent of a root child is the root.
  assert.equal(ok(parent("a"), "parent(a)"), ".");
  assert.equal(ok(parent("/a"), "parent(/a)"), "/");
  assert.equal(ok(parent("/"), "parent(/)"), "/");

  // name of the root is empty; extension of a dotfile is empty; of a trailing dot is ".".
  assert.equal(ok(name("/"), "name(/)"), "");
  assert.equal(ok(extension(".bashrc"), "extension(.bashrc)"), "");
  assert.equal(ok(extension("a."), "extension(a.)"), ".");
  assert.equal(ok(extension("a"), "extension(a)"), "");

  // join keeps the first part's absoluteness and cleans the rest.
  assert.equal(ok(join("/a", "..", "b"), "join(/a, .., b)"), "/b");
  assert.equal(ok(join("a", "b/../c"), "join(a, b/../c)"), "a/c");
  assert.equal(ok(join("a\\b\\..\\c", "d"), "join(a\\b\\..\\c, d)"), "a/c/d");
});
