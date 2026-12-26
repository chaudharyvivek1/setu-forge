/** WP-046 acceptance — the build driver and target selection.
 *
 * The acceptance test the work package page names is `build: driver and target selection`: a
 * fixture builds for js, py and ts; an unknown target is an error; the output is deterministic;
 * and the per-target file map is the one the layout rule gives.
 *
 * The fixtures are in `tests/fixtures/build/`:
 *
 *   hello.setu          a constant and two functions; every target emits it
 *   second.setu         a second module of the same build; every target emits it
 *   nested/helper.setu  a module in a subdirectory, for the nested output path
 *   broken.setu         a missing closing brace; the parser reports E2004 and the module is blocked
 *   type-error.setu     a string returned from a `-> int` function; the type checker reports E4003
 *                       and the module is still emitted
 *
 * Plan: WP-046 (build driver and target selection), AGT-0053, OVR-008.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BUILD_TARGETS,
  DEFAULT_OUT_DIR,
  build,
  buildFromFiles,
  modulePathError,
  outputPathOf,
  writeBuild,
  type BuildResult,
  type BuildIo,
} from "../../src/build/driver.js";
import { parseTargetList, targetExtension, type Target } from "../../src/build/targets.js";
import type { Target as CliTarget } from "../../src/cli.js";

/** The compiled test runs from dist/tests/build, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "build");

const HELLO = join(FIXTURES, "hello.setu");
const SECOND = join(FIXTURES, "second.setu");
const HELPER = join(FIXTURES, "nested", "helper.setu");
const BROKEN = join(FIXTURES, "broken.setu");
const TYPE_ERROR = join(FIXTURES, "type-error.setu");

/** Read a fixture as a module of the build: the path relative to the fixtures directory. */
function fixtureModule(path: string): { path: string; source: string } {
  const relativePath = path.slice(FIXTURES.length + 1).split("\\").join("/");
  return { path: relativePath, source: readFileSync(path, "utf8") };
}

/** A build's whole output as one string, in file map order: what "byte-identical" compares. */
function serialize(result: BuildResult): string {
  const lines: string[] = [];
  for (const output of result.outputs) {
    for (const [path, code] of output.files) lines.push(`== ${output.target} ${path}\n${code}`);
  }
  return lines.join("\n");
}

/** The paths of one target's file map, in order. */
function pathsOf(result: BuildResult, target: Target): string[] {
  const output = result.outputs.find((candidate) => candidate.target === target);
  assert.ok(output, `no output for target ${target}`);
  return [...output.files.keys()];
}

test("build: driver and target selection", () => {
  const modules = [fixtureModule(HELLO), fixtureModule(SECOND)];

  // One build of the three targets: the pipeline runs once and every target is emitted.
  const built = build({ modules, targets: "js,py,ts" });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  assert.equal(built.blocked, false);
  assert.deepEqual(built.errors, []);
  assert.deepEqual(built.targets, ["js", "py", "ts"]);
  assert.deepEqual(built.modules, ["hello.setu", "second.setu"]);
  assert.deepEqual(built.counts, { total: 0, errors: 0, warnings: 0, infos: 0 });

  // The per-target file map is the layout rule: build/<target>/<module path with the extension>.
  assert.deepEqual(pathsOf(built, "js"), ["build/js/hello.js", "build/js/second.js"]);
  assert.deepEqual(pathsOf(built, "py"), ["build/py/hello.py", "build/py/second.py"]);
  assert.deepEqual(pathsOf(built, "ts"), ["build/ts/hello.ts", "build/ts/second.ts"]);
  assert.deepEqual([...built.files.keys()], [
    "build/js/hello.js",
    "build/js/second.js",
    "build/py/hello.py",
    "build/py/second.py",
    "build/ts/hello.ts",
    "build/ts/second.ts",
  ]);

  // Each target's file holds that target's source.
  assert.match(built.files.get("build/js/hello.js") ?? "", /function scaled\(n\) \{\n {2}return add\(n, base\);\n\}/);
  assert.match(built.files.get("build/py/hello.py") ?? "", /def scaled\(n\):\n {4}return add\(n, base\)/);
  assert.match(
    built.files.get("build/ts/hello.ts") ?? "",
    /function scaled\(n: number\): number \{\n {2}return add\(n, base\);\n\}/,
  );

  // A module in a subdirectory keeps its path: the target directory comes first.
  const nested = build({ modules: [fixtureModule(HELPER)], targets: ["py"] });
  assert.deepEqual(pathsOf(nested, "py"), ["build/py/nested/helper.py"]);

  // An unknown target is an error, and it blocks the build: nothing is emitted.
  const unknown = build({ modules, targets: "js,cobol" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked, true);
  assert.equal(unknown.files.size, 0);
  assert.equal(unknown.errors.length, 1);
  const error = unknown.errors[0];
  assert.ok(error);
  assert.equal(error.kind, "unknown-target");
  assert.equal(error.value, "cobol");
  assert.equal(
    error.message,
    "unknown target 'cobol' (expected js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig)",
  );
  assert.deepEqual(error.expected, BUILD_TARGETS);

  // The same rejection through the selection function alone.
  const selection = parseTargetList("js,cobol");
  assert.equal(selection.ok, false);
  assert.deepEqual(selection.targets, []);
  assert.equal(selection.errors.length, 1);

  // A list that names no target is an error too.
  const none = build({ modules, targets: " , " });
  assert.equal(none.ok, false);
  assert.equal(none.errors[0]?.kind, "no-targets");
  assert.equal(none.errors[0]?.message, "no target selected (expected js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig)");

  // The output is deterministic: the same request twice is byte-identical, and so is the
  // request with the modules in the other order and the targets written in the other order.
  const again = build({ modules, targets: "js,py,ts" });
  assert.equal(serialize(again), serialize(built));
  const reordered = build({
    modules: [fixtureModule(SECOND), fixtureModule(HELLO)],
    targets: "ts,py,js,py",
  });
  assert.equal(serialize(reordered), serialize(built));
  assert.deepEqual(reordered.targets, ["js", "py", "ts"]);
  for (const path of built.files.keys()) {
    assert.equal(reordered.files.get(path), built.files.get(path), path);
  }
});

test("build: target selection parses, rejects and dedupes a --target list", () => {
  assert.deepEqual(parseTargetList("js"), { targets: ["js"], errors: [], ok: true });
  // Deduped and in canonical order, whatever order the list named them in.
  assert.deepEqual(parseTargetList("py,js,py").targets, ["js", "py"]);
  assert.deepEqual(parseTargetList("ts,js,py,ts").targets, ["js", "py", "ts"]);
  // Surrounding whitespace and empty items are allowed: a trailing comma is not an error.
  assert.deepEqual(parseTargetList(" js , py , ").targets, ["js", "py"]);
  // Repeated flags: the items of each value, in one list.
  assert.deepEqual(parseTargetList(["js", "py,js"]).targets, ["js", "py"]);

  // Unknown items are reported, one error each, in the order they appeared.
  const mixed = parseTargetList("js,cobol,fortran");
  assert.equal(mixed.ok, false);
  assert.deepEqual(mixed.targets, []);
  assert.deepEqual(
    mixed.errors.map((error) => [error.kind, error.value, error.message]),
    [
      [
        "unknown-target",
        "cobol",
        "unknown target 'cobol' (expected js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig)",
      ],
      [
        "unknown-target",
        "fortran",
        "unknown target 'fortran' (expected js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig)",
      ],
    ],
  );

  // An empty list names no target.
  assert.deepEqual(
    parseTargetList("").errors.map((error) => error.kind),
    ["no-targets"],
  );
  assert.deepEqual(parseTargetList([]).errors.map((error) => error.kind), ["no-targets"]);
  assert.equal(parseTargetList("").ok, false);

  // The extensions the layout rule uses.
  assert.deepEqual(BUILD_TARGETS.map(targetExtension), [
    ".js",
    ".py",
    ".ts",
    ".java",
    ".go",
    ".rs",
    ".cs",
    ".cpp",
    ".swift",
    ".kt",
    ".wat",
    ".sql",
    ".php",
    ".rb",
    ".lua",
    ".dart",
    ".zig",
  ]);
  assert.equal(DEFAULT_OUT_DIR, "build");
});

test("build: the output path is build/<target>/<module path>", () => {
  assert.equal(outputPathOf("hello.setu", "js"), "build/js/hello.js");
  assert.equal(outputPathOf("hello.setu", "py"), "build/py/hello.py");
  assert.equal(outputPathOf("hello.setu", "ts"), "build/ts/hello.ts");
  assert.equal(outputPathOf("src/a/b.setu", "js"), "build/js/src/a/b.js");
  // A chosen outDir replaces `build`, with trailing slashes removed.
  assert.equal(outputPathOf("src/a.setu", "py", "out"), "out/py/src/a.py");
  assert.equal(outputPathOf("src/a.setu", "py", "out/"), "out/py/src/a.py");

  // A module path that would escape the target tree is refused.
  assert.equal(modulePathError("src/a.setu"), null);
  assert.match(modulePathError("../a.setu") ?? "", /'\.\.' segment/);
  assert.match(modulePathError("/abs/a.setu") ?? "", /absolute/);
  assert.match(modulePathError("a\\b.setu") ?? "", /backslash/);
  assert.match(modulePathError("a.txt") ?? "", /does not end in \.setu/);
  assert.match(modulePathError("a//b.setu") ?? "", /empty segment/);
  assert.match(modulePathError("") ?? "", /empty/);
});

test("build: a module with an emission error is blocked and writes no file", () => {
  const result = build({ modules: [fixtureModule(HELLO), fixtureModule(BROKEN)], targets: "js,py,ts" });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, false, "hello.setu is still emitted");
  assert.equal(result.counts.errors, 1);

  // broken.setu has no file on any target; hello.setu has one on each.
  assert.deepEqual([...result.files.keys()], [
    "build/js/hello.js",
    "build/py/hello.py",
    "build/ts/hello.ts",
  ]);
  // The module's diagnostics are reported once, not once per target, and the code is the
  // parser's E2004.
  const broken = result.moduleBuilds.find((moduleBuild) => moduleBuild.module === "broken.setu");
  assert.ok(broken);
  assert.equal(broken.blocked, true);
  assert.deepEqual(
    broken.diagnostics.map((diagnostic) => diagnostic.code),
    ["E2004"],
  );
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0]?.code, "E2004");
});

test("build: an analysis error is reported and the module is still emitted", () => {
  // type-error.setu returns a string from a function declared `-> int`: the type checker reports
  // E4003. It is an analysis error, so it is counted but does not block the build.
  const result = build({ modules: [fixtureModule(TYPE_ERROR)], targets: "js,py,ts" });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, false);
  assert.deepEqual(result.counts, { total: 1, errors: 1, warnings: 0, infos: 0 });
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity]),
    [["E4003", "error"]],
  );
  assert.deepEqual([...result.files.keys()], [
    "build/js/type-error.js",
    "build/py/type-error.py",
    "build/ts/type-error.ts",
  ]);
  assert.equal(result.moduleBuilds[0]?.blocked, false);
});

test("build: a driver error blocks the whole build", () => {
  const modules = [fixtureModule(HELLO)];

  // The same module twice.
  const duplicate = build({ modules: [...modules, ...modules], targets: "js" });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.blocked, true);
  assert.equal(duplicate.files.size, 0);
  assert.deepEqual(
    duplicate.errors.map((error) => [error.kind, error.value, error.message]),
    [["duplicate-module", "hello.setu", "module 'hello.setu' is given more than once"]],
  );

  // A module path that is not a .setu path relative to the root.
  const badPath = build({ modules: [{ path: "../escape.setu", source: "fn f() -> int { 1 }" }], targets: "js" });
  assert.equal(badPath.ok, false);
  assert.equal(badPath.blocked, true);
  assert.equal(badPath.errors[0]?.kind, "invalid-module-path");
  assert.equal(badPath.files.size, 0);

  // No module at all.
  const empty = build({ modules: [], targets: "js" });
  assert.equal(empty.ok, false);
  assert.equal(empty.blocked, true);
  assert.deepEqual(
    empty.errors.map((error) => error.kind),
    ["no-modules"],
  );
});

test("build: buildFromFiles reads the fixtures from disk and writeBuild writes the files", () => {
  // Relative to the fixtures directory, so the module paths are the fixture names.
  const result = buildFromFiles({
    root: FIXTURES,
    paths: [HELLO, SECOND, HELPER],
    targets: "js,py",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.modules, ["hello.setu", "nested/helper.setu", "second.setu"]);
  assert.deepEqual(pathsOf(result, "js"), [
    "build/js/hello.js",
    "build/js/nested/helper.js",
    "build/js/second.js",
  ]);
  assert.deepEqual(pathsOf(result, "py"), [
    "build/py/hello.py",
    "build/py/nested/helper.py",
    "build/py/second.py",
  ]);
  // The same build as the in-memory one over the same modules.
  assert.equal(serialize(result), serialize(build({ modules: [
    fixtureModule(HELLO),
    fixtureModule(SECOND),
    fixtureModule(HELPER),
  ], targets: "js,py" })));

  // A file that cannot be read is a driver error.
  const missing = buildFromFiles({
    root: FIXTURES,
    paths: [join(FIXTURES, "nope.setu")],
    targets: "js",
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.blocked, true);
  assert.equal(missing.errors[0]?.kind, "unreadable-module");
  assert.equal(missing.errors[0]?.value, "nope.setu");

  // writeBuild writes every emitted file, in file map order, and nothing for a blocked build.
  const written: string[] = [];
  const io: BuildIo = {
    writeFile(path: string, content: string): void {
      written.push(path);
      assert.equal(content, result.files.get(path));
    },
  };
  assert.deepEqual(writeBuild(result, io), [...result.files.keys()]);
  assert.deepEqual(written, [...result.files.keys()]);

  written.length = 0;
  // An unknown target selects nothing, so nothing is written (rust is a target now; cobol is not).
  assert.deepEqual(writeBuild(build({ modules: [fixtureModule(HELLO)], targets: "cobol" }), io), []);
  assert.deepEqual(written, []);
});

test("build: the driver's targets are the CLI's targets", () => {
  // `src/cli.ts` (WP-047) spells the same targets (17 since audit backlog A-05: every emitter);
  // a target the driver emits is a target the CLI can ask for, and the other way round.
  const fromCli: readonly CliTarget[] = BUILD_TARGETS;
  const fromDriver: readonly Target[] = fromCli;
  assert.deepEqual([...fromDriver], [...fromCli]);
});
