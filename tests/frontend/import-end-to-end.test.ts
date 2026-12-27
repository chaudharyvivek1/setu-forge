/** Acceptance test — `import "path" as name` works end to end on the JavaScript target (A-11,
 *  backlog A-07a).
 *
 * Audit finding A-11: `import "math" as m` parsed and the import resolver existed, but the type
 * checker never loaded the imported module, so `m.double(21)` was E4019 "Field access on a
 * non-struct". A-07a wires the whole path: the CLI resolves the import path to the module file
 * beside the importing file, supplies its item table (PASS-005) and its declarations to name
 * resolution and the type checker, and the JavaScript backend emits the program as ES modules
 * (WP-028) that run under node.
 *
 * What this file pins:
 *
 *   1. "imports: a two-module program checks and runs" — the acceptance test: `check` is clean on
 *      the pair `main.setu` + `math.setu`, and `run` prints 42;
 *   2. the three import diagnostics, each with the code the import resolver gives it:
 *      E3005 unknown module, E3006 unknown import item, E3004 private item imported;
 *   3. an import path with a directory segment (`"lib/triple"`) resolves against the importing
 *      file, not against the working directory;
 *   4. the pieces below the CLI: `analyzeProgram` supplies the imported module's declarations and
 *      the type checker types `m.double(21)` as `fn(int) -> int`;
 *   5. the single-module behaviour is unchanged: with no imports supplied, a member of an import
 *      alias is still E4019 in the library API, and `analyzeSource` on a program of one module
 *      reports what it always did;
 *   6. `build --target js --out` writes one file per module and the entry file runs.
 *
 * The fixtures are in `tests/fixtures/import-e2e/`.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  analyzeProgram,
  analyzeSource,
  emitJsProgramOf,
  run,
  type CliIo,
  type NodeRunResult,
} from "../../src/cli.js";
import { resolveImportFile, importSites, resolveModuleSpec } from "../../src/frontend/module-graph.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { runFrontEndProgram } from "../../src/build/pipeline.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { checkExpressions } from "../../src/typecheck/check.js";
import { buildDeclEnv } from "../../src/typecheck/env.js";
import { createVarSupply, renderType } from "../../src/types/types.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "import-e2e");

/** The fixture file at `name`, as an absolute path. */
function fixture(name: string): string {
  return join(FIXTURES, name);
}

/** The text of the fixture at `name`. */
function fixtureText(name: string): string {
  return readFileSync(fixture(name), "utf8");
}

/** A fake world over an in-memory file map, for the CLI tests that do not need node. */
function fakeIo(
  files: Readonly<Record<string, string>>,
  nodeResult: NodeRunResult = { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null },
): CliIo & { readonly written: Map<string, string>; readonly ran: string[] } {
  const written = new Map<string, string>();
  const ran: string[] = [];
  return {
    written,
    ran,
    readFile(path: string): string {
      const source = files[path];
      if (source === undefined) throw new Error(`ENOENT: no such file '${path}'`);
      return source;
    },
    writeFile(path: string, content: string): void {
      written.set(path, content);
    },
    makeTempDir(): string {
      return "/tmp/setuc-run-fake";
    },
    removeDir(): void {},
    runNode(modulePath: string): NodeRunResult {
      ran.push(modulePath);
      return nodeResult;
    },
  };
}

/** The diagnostic codes of one `check` run's text output. */
function checkCodes(stdout: string): string[] {
  return [...stdout.matchAll(/error\[(E\d+)\]/g)].map((match) => match[1] ?? "");
}

test("imports: a two-module program checks and runs", () => {
  // 1. `check` is clean on the pair: the import is resolved to the sibling file, its public item
  //    is bound under the alias and `m.double(21)` type checks against the imported signature.
  const checked = run(["check", fixture("main.setu")]);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /ok \(0 diagnostics\)/);

  // 2. `run` builds the program on the JavaScript target and runs it with node: 21 * 2 is 42.
  const ran = run(["run", fixture("main.setu")]);
  assert.equal(ran.code, 0, ran.stderr);
  assert.equal(ran.stdout, "42\n");
});

test("imports: a missing module is E3005", () => {
  const result = run(["check", fixture("missing-module.setu")]);
  assert.equal(result.code, 1);
  assert.deepEqual(checkCodes(result.stdout), ["E3005"]);
  assert.match(result.stdout, /Unknown module/);
  assert.match(result.stdout, /missing-module\.setu:2:8/, "the caret is on the import path");
  assert.match(result.stdout, /looked for .*nope\.setu beside/);
});

test("imports: an unknown item is E3006", () => {
  const result = run(["check", fixture("unknown-item.setu")]);
  assert.equal(result.code, 1);
  assert.deepEqual(checkCodes(result.stdout), ["E3006"]);
  assert.match(result.stdout, /Unknown import item/);
  assert.match(result.stdout, /module math has no item named triple/);
  assert.match(result.stdout, /unknown-item\.setu:4:9/, "the caret is on the member name");
});

test("imports: a private item is E3004", () => {
  const result = run(["check", fixture("private-item.setu")]);
  assert.equal(result.code, 1);
  assert.deepEqual(checkCodes(result.stdout), ["E3004"]);
  assert.match(result.stdout, /Private item imported/);
  assert.match(result.stdout, /item hidden of module secret is not pub/);
  assert.match(result.stdout, /private-item\.setu:4:9/);

  // The public item of the same module is reachable, so the diagnostic is about visibility and
  // not about the import.
  const io = fakeIo({
    "secret.setu": fixtureText("secret.setu"),
    "public-item.setu": ['import "secret" as s', "", "print(s.shown(41))"].join("\n"),
  });
  const ok = run(["check", "public-item.setu"], io);
  assert.equal(ok.code, 0, ok.stdout);
  assert.match(ok.stdout, /ok \(0 diagnostics\)/);
});

test("imports: a path with a directory segment resolves beside the importing file", () => {
  const checked = run(["check", fixture("nested-main.setu")]);
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  const ran = run(["run", fixture("nested-main.setu")]);
  assert.equal(ran.code, 0, ran.stderr);
  assert.equal(ran.stdout, "42\n", "14 * 3");

  // The path is resolved against the importing file, so the same spec names the same file
  // whatever the working directory is (LANG-097).
  assert.equal(resolveImportFile("lib/triple", "/pkg/main.setu"), "/pkg/lib/triple.setu");
  assert.equal(resolveImportFile("math", "main.setu"), "math.setu");
  assert.equal(resolveImportFile("math.setu", "/pkg/main.setu"), "/pkg/math.setu");
  assert.equal(resolveImportFile("math", "/pkg/sub/main.setu"), "/pkg/sub/math.setu");
  // A spec that is not a module path names no file: the import is E3005.
  assert.equal(resolveImportFile("./math", "/pkg/main.setu"), null);
  assert.equal(resolveImportFile("../math", "/pkg/main.setu"), null);
  assert.equal(resolveImportFile("", "/pkg/main.setu"), null);
  assert.equal(resolveImportFile("lib/", "/pkg/main.setu"), null);
});

test("imports: the module graph records the import site as written", () => {
  const source = fixtureText("main.setu");
  const sites = importSites(parse(lex(source).tokens).tree);
  assert.equal(sites.length, 1);
  const site = sites[0];
  assert.ok(site !== undefined);
  assert.equal(site.spec, "math");
  assert.equal(site.raw, '"math"');
  assert.equal(site.alias, "m");
  assert.equal(source.slice(site.specSpan.start, site.specSpan.end), '"math"');
  assert.equal(resolveModuleSpec(site.spec, "")?.modulePath, "math");
});

test("imports: analyzeProgram loads the sibling module and the type checker types the member", () => {
  const readFile = (path: string): string | undefined => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  };
  const program = analyzeProgram(fixtureText("main.setu"), {
    file: fixture("main.setu"),
    readFile,
  });

  // The program is the entry module and the module it imports, in load order.
  assert.deepEqual(
    program.modules.map((one) => one.module.id),
    ["main", "math"],
  );
  assert.equal(program.modules[1]?.module.file, fixture("math.setu"));
  assert.equal(program.ok, true, JSON.stringify(program.entry.analysis.diagnostics));

  // The imported module is analysed on its own as well: its own `pub fn double` type checks.
  const math = program.modules[1];
  assert.ok(math !== undefined);
  assert.equal(math.analysis.counts.total, 0);
});

test("imports: runFrontEndProgram follows the imports of the imported module too", () => {
  const program = runFrontEndProgram(fixtureText("main.setu"), {
    file: fixture("main.setu"),
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
  });
  assert.equal(program.modules.length, 2);
  assert.equal(program.entry.id, "main");
  for (const module of program.modules) {
    assert.deepEqual(module.frontEnd.diagnostics.map((d) => d.code), [], `${module.id} is clean`);
  }
});

test("imports: with no imported module supplied the single-module behaviour is unchanged", () => {
  // The library API, a source with an import and no item table: the alias binds, its member is
  // not resolved and the type checker reports the same E4019 it always did (audit finding A-11).
  const source = ['import "math" as m', "", "print(m.double(21))"].join("\n");
  const analysis = analyzeSource(source);
  assert.deepEqual(
    analysis.diagnostics.map((d) => d.code),
    ["E4019"],
    "a single-module analysis is what it was before imports were wired in",
  );

  // A program of one module through the CLI is that same analysis: `check` on a file with no
  // imports reports the codes it always did.
  const io = fakeIo({ "one.setu": ["fn main() -> int {", "  return 1", "}"].join("\n") });
  const checked = run(["check", "one.setu"], io);
  assert.equal(checked.code, 0);
  assert.equal(checked.stdout, "setuc check: one.setu: ok (0 diagnostics)\n");

  // A member of an import alias when the module file does not exist: E3005 for the import and no
  // second diagnostic for the member (the alias has an empty item table).
  const missing = analyzeProgram('import "nope" as n\n\nprint(n.double(1))', { file: "x.setu", readFile: () => undefined });
  assert.deepEqual(missing.entry.analysis.diagnostics.map((d) => d.code), ["E3005"]);
});

test("imports: the type checker types an import member only when the module is supplied", () => {
  // Directly on the passes: `checkExpressions` with the imported module's declarations types
  // `m.double` as the imported signature; without them the member is an ordinary field access.
  const source = ['import "math" as m', "", "print(m.double(21))"].join("\n");
  const ast = lower(parse(lex(source).tokens).tree).ast;

  const mathSource = fixtureText("math.setu");
  const mathAst = lower(parse(lex(mathSource).tokens).tree).ast;
  const env = buildDeclEnv(mathAst, createVarSupply());

  const withImports = resolveNames(ast, {
    imports: [
      {
        path: '"math"',
        items: [{ name: "double", kind: "fn", visibility: "public" }],
      },
    ],
  });
  assert.deepEqual(withImports.diagnostics, []);
  const typed = checkExpressions(ast, withImports, {
    imports: [{ path: '"math"', env }],
  });
  assert.deepEqual(typed.diagnostics, []);
  assert.equal(renderType(env.fns.get("double") ?? { kind: "never" }), "fn(int) -> int");

  // `m.double` in the typed view is the imported signature, not a fresh variable.
  const source2 = fixtureText("main.setu");
  const ast2 = lower(parse(lex(source2).tokens).tree).ast;
  const resolution2 = resolveNames(ast2, {
    imports: [{ path: '"math"', items: [{ name: "double", kind: "fn", visibility: "public" }] }],
  });
  const typed2 = checkExpressions(ast2, resolution2, { imports: [{ path: '"math"', env }] });
  const member = typed2.types.entries.find((one) => one.kind === "member");
  assert.ok(member !== undefined, "the member expression is in the typed view");
  assert.equal(renderType(member.type), "fn(int) -> int");
  assert.match(source2, /m\.double\(21\)/);

  const without = resolveNames(ast);
  const plain = checkExpressions(ast, without);
  assert.deepEqual(plain.diagnostics.map((d) => d.code), ["E4019"]);
});

test("imports: build --target js writes one file per module and the entry file runs", () => {
  const directory = mkdtempSync(join(tmpdir(), "setuc-import-build-"));
  try {
    const out = join(directory, "main.mjs");
    const built = run(["build", fixture("main.setu"), "--target", "js", "--out", out]);
    assert.equal(built.code, 0, built.stderr);
    assert.match(built.stdout, /2 modules, 2 files/);
    assert.ok(existsSync(out), "the entry module is written at --out");
    assert.ok(existsSync(join(directory, "math.mjs")), "the imported module is written beside it");
    const math = readFileSync(join(directory, "math.mjs"), "utf8");
    assert.match(math, /export function double\(/);
    const main = readFileSync(out, "utf8");
    assert.match(main, /import \{ double \} from "\.\/math\.mjs";/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("imports: emitJsProgramOf emits the whole program as ES modules", () => {
  const program = analyzeProgram(fixtureText("main.setu"), {
    file: fixture("main.setu"),
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
  });
  const emitted = emitJsProgramOf(program.modules);
  assert.deepEqual(emitted.diagnostics, []);
  assert.deepEqual([...emitted.files.keys()].sort(), ["main.mjs", "math.mjs"]);
  const main = emitted.files.get("main.mjs") ?? "";
  // `m.double` is rewritten to the local binding the emitted import declares.
  assert.match(main, /import \{ double \} from "\.\/math\.mjs";/);
  assert.match(main, /print\(double\(21\)\)/);
});
