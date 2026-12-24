/** WP-028 acceptance test — the JavaScript backend: module layout and imports.
 *
 * The point of the package is that a *package* of Setu modules compiles to a tree of ES modules
 * that node can run: one Setu module becomes one `.mjs` file at the path derived from the module
 * id, the imports become ES import statements with their specifiers rewritten to the generated
 * file paths, and the entry module runs. The fixture package lives in
 * `tests/fixtures/js-modules/`, three modules under `src/`:
 *
 *   src/main.setu              the entry: imports both other modules, prints at module level
 *   src/billing/invoice.setu   module `billing.invoice`: imports `billing/money`, keeps a helper
 *                              private, and has an item named like the entry's own `total`
 *   src/billing/money.setu     module `billing.money`: a leaf, no imports, one private item
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance test `js backend: module layout and imports`: the emitted file set and
 *      paths, the import statements and specifiers, exports and private items, the run under
 *      node, and determinism;
 *   3. the layout rule and the specifier rule, as pure functions;
 *   4. an imported name that is already taken in the importing module is renamed;
 *   5. an unused import is a side-effect import, so the target's initialiser still runs;
 *   6. what the program emitter cannot map is reported, never dropped silently: an import of a
 *      module outside the program, an item the target does not export, a duplicate module id,
 *      a module id that names no file, a module with no id at all;
 *   7. the single-module fallback: `emitJsModule` without `imports` still reports E8906.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitJsProgram,
  exportedNames,
  jsFilePathOfModuleId,
  jsImportSpecifier,
  type JsProgramModule,
  type JsProgramResult,
} from "../../src/backend/js/modules.js";
import { emitJsModule, JS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/js/emit.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { modulePathOfFile } from "../../src/frontend/module-graph.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js-modules");

/** Every source file of the fixture package, package-relative, sorted. */
const FIXTURE_FILES = [
  "src/billing/invoice.setu",
  "src/billing/money.setu",
  "src/main.setu",
];

/** What the entry module prints when the emitted package runs under node. */
const EXPECTED_OUTPUT = ["63", "large"].join("\n");

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the fixture must lower to an HIR clean");
  return hir.hir;
}

/** Every file under a directory, sorted. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

/** The fixture package as program entries: the module id comes from the file path, exactly as
 *  the frontend's module graph derives it (`src/billing/invoice.setu` -> `billing.invoice`). */
function readPackage(dir: string = FIXTURES): JsProgramModule[] {
  const entries: JsProgramModule[] = [];
  for (const path of walk(join(dir, "src"))) {
    const relative = path.slice(dir.length + 1).split("\\").join("/");
    const id = modulePathOfFile(relative);
    assert.notEqual(id, null, `${relative} must be a module path under src/`);
    entries.push({ id: id ?? relative, module: hirOf(readFileSync(path, "utf8")) });
  }
  return entries;
}

/** Emit a package from Setu source texts, one per module id. */
function emitSources(sources: Readonly<Record<string, string>>): JsProgramResult {
  return emitJsProgram(
    Object.entries(sources).map(([id, source]) => ({ id, module: hirOf(source) })),
  );
}

/** Write an emitted package to a temporary directory and return the directory. */
function writePackage(result: JsProgramResult): string {
  const root = mkdtempSync(join(tmpdir(), "setu-js-modules-"));
  for (const [path, code] of result.files) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, code, "utf8");
  }
  return root;
}

/** Run one emitted file under node and return its standard output. */
function runFile(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

/** The emitted file's text, which must exist. */
function file(result: JsProgramResult, path: string): string {
  const code = result.files.get(path);
  assert.notEqual(code, undefined, `the package must emit ${path}`);
  return code ?? "";
}

/** The diagnostic codes of a result, sorted. */
function codes(result: JsProgramResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code).sort();
}

// ---- 1. the fixture inventory ---------------------------------------------------------------

test("js backend: the module fixture package is a three-module package", () => {
  const onDisk = walk(join(FIXTURES, "src"))
    .map((path) => path.slice(FIXTURES.length + 1).split("\\").join("/"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_FILES);
  const entries = readPackage();
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["billing.invoice", "billing.money", "main"],
    "the module ids come from the file paths",
  );
  // The package is a graph, not three unrelated files: main -> invoice -> money.
  assert.deepEqual(
    entries.map((entry) => [entry.id, entry.module.imports.map((imported) => imported.alias)]),
    [
      ["billing.invoice", ["money"]],
      ["billing.money", []],
      ["main", ["invoice", "money"]],
    ],
  );
});

// ---- 2. the acceptance test -----------------------------------------------------------------

test("js backend: module layout and imports", async (t) => {
  const entries = readPackage();
  const result = emitJsProgram(entries);
  const main = file(result, "main.mjs");
  const invoice = file(result, "billing/invoice.mjs");
  const money = file(result, "billing/money.mjs");

  await t.test("one .mjs file per Setu module, at the path of the module id", () => {
    assert.deepEqual(result.diagnostics, [], "the fixture package emits without diagnostics");
    assert.deepEqual(
      [...result.files.keys()],
      ["billing/invoice.mjs", "billing/money.mjs", "main.mjs"],
      "billing.invoice -> billing/invoice.mjs, billing.money -> billing/money.mjs, main -> main.mjs",
    );
    assert.equal(result.files.size, FIXTURE_FILES.length, "one file per module, no extra files");
    for (const [path, code] of result.files) {
      assert.ok(path.endsWith(".mjs"), `${path} is an ES module`);
      assert.ok(code.endsWith("\n"), `${path} ends in a newline`);
      assert.ok(!code.endsWith("\n\n"), `${path} ends in exactly one newline`);
      assert.ok(code.startsWith("// Generated by the Setu JS backend"), `${path} is marked generated`);
    }
  });

  await t.test("the emitted files import each other by the generated path", () => {
    // main -> ./billing/invoice.mjs and ./billing/money.mjs, from the package root.
    assert.ok(
      main.includes('import { total as invoice_total } from "./billing/invoice.mjs";'),
      "main imports invoice's total, renamed because main declares its own total",
    );
    assert.ok(
      main.includes('import { amount } from "./billing/money.mjs";'),
      "main imports money's amount",
    );
    // billing/invoice -> ./money.mjs, a sibling, so no directory in the specifier.
    assert.ok(invoice.includes('import { amount } from "./money.mjs";'));
    // The leaf module imports nothing.
    assert.ok(!money.includes("\nimport "), "billing/money.mjs has no import statement");
    // No Setu spelling survives in the emitted code: the alias is gone, the item is bound.
    assert.ok(!main.includes("invoice.total("), "invoice.total() is rewritten to its binding");
    assert.ok(!main.includes("money.amount("), "money.amount() is rewritten to its binding");
    assert.ok(main.includes("return invoice_total() + amount();"));
    // Every specifier names a file the program emits, and every file imports only what it uses.
    const emitted = new Set(result.files.keys());
    for (const [path, code] of result.files) {
      for (const match of code.matchAll(/from "([^"]+)"/g)) {
        const specifier = match[1] ?? "";
        const target = join(dirname(path), specifier).split("\\").join("/");
        assert.ok(emitted.has(target), `${path}: ${specifier} names an emitted file`);
      }
    }
  });

  await t.test("public items are exported, private items are not", () => {
    // `pub fn` is the exported item of a module (LANG-037).
    assert.ok(main.includes("export function total() {"));
    assert.ok(main.includes("export function describe() {"));
    assert.ok(invoice.includes("export function total() {"));
    assert.ok(invoice.includes("export function label() {"));
    assert.ok(money.includes("export function amount() {"));
    assert.ok(invoice.includes("\nfunction helper() {"), "a private fn is emitted, not exported");
    assert.ok(!invoice.includes("export function helper"));
    assert.ok(money.includes("\nfunction secret() {"));
    assert.ok(!money.includes("export function secret"));
    // The export list of a module is its public items, sorted: what an import may name.
    const invoiceModule = entries.find((entry) => entry.id === "billing.invoice");
    assert.notEqual(invoiceModule, undefined);
    assert.deepEqual(exportedNames(invoiceModule?.module ?? hirOf("print(1)\n")), ["label", "total"]);
    // The import lists agree with the exports: main binds invoice's two items, not `helper`.
    assert.deepEqual(
      main.split("\n").filter((line) => line.includes("billing/invoice.mjs")),
      [
        '// import "billing/invoice" as invoice -> billing.invoice (./billing/invoice.mjs)',
        'import { total as invoice_total } from "./billing/invoice.mjs";',
      ],
    );
  });

  await t.test("the emitted package runs under node and prints the expected value", () => {
    const root = writePackage(result);
    for (const path of result.files.keys()) {
      // Every emitted file is a valid ES module on its own.
      execFileSync(process.execPath, ["--check", join(root, path)], { encoding: "utf8" });
    }
    assert.equal(runFile(join(root, "main.mjs")), `${EXPECTED_OUTPUT}\n`);
    // The inner module also runs on its own: it prints nothing, it only declares.
    assert.equal(runFile(join(root, "billing/invoice.mjs")), "");
    assert.equal(runFile(join(root, "billing/money.mjs")), "");
  });

  await t.test("the program is deterministic", () => {
    const second = emitJsProgram(readPackage());
    assert.deepEqual([...second.files], [...result.files], "the same package emits the same files");
    assert.deepEqual(second.diagnostics, result.diagnostics);
    // The order the modules are handed in does not change a byte of the output.
    const reversed = emitJsProgram([...entries].reverse());
    assert.deepEqual([...reversed.files], [...result.files], "the file map is in module id order");
    assert.deepEqual(reversed.diagnostics, []);
  });
});

// ---- 3. the layout rule and the specifier rule ------------------------------------------------

test("js backend: the file path of a module id, and the specifier between two files", () => {
  assert.equal(jsFilePathOfModuleId("main"), "main.mjs");
  assert.equal(jsFilePathOfModuleId("billing.invoice"), "billing/invoice.mjs");
  assert.equal(jsFilePathOfModuleId("a.b.c"), "a/b/c.mjs");
  // Not a module path: no file can be derived from it.
  assert.equal(jsFilePathOfModuleId(""), null);
  assert.equal(jsFilePathOfModuleId("billing..invoice"), null);
  assert.equal(jsFilePathOfModuleId(".billing"), null);
  assert.equal(jsFilePathOfModuleId("billing.2invoice"), null);
  assert.equal(jsFilePathOfModuleId("billing/invoice"), null);

  assert.equal(jsImportSpecifier("main.mjs", "billing/invoice.mjs"), "./billing/invoice.mjs");
  assert.equal(jsImportSpecifier("billing/invoice.mjs", "billing/money.mjs"), "./money.mjs");
  assert.equal(jsImportSpecifier("billing/invoice.mjs", "main.mjs"), "../main.mjs");
  assert.equal(jsImportSpecifier("a/b/c.mjs", "a/d/e.mjs"), "../d/e.mjs");
  assert.equal(jsImportSpecifier("a/b.mjs", "a/b.mjs"), "./b.mjs");
});

// ---- 4. a name that is taken locally -----------------------------------------------------------

test("js backend: an imported name that is already taken is renamed, and still runs", () => {
  const result = emitSources({
    x: 'module x\n\npub fn value() -> int {\n  1\n}\n',
    y:
      'module y\n\nimport "x" as x\n\npub fn value() -> int {\n  x.value() + 1\n}\n\nprint(value())\n',
  });
  assert.deepEqual(result.diagnostics, []);
  const y = file(result, "y.mjs");
  assert.ok(y.includes('import { value as x_value } from "./x.mjs";'));
  assert.ok(y.includes("export function value() {"));
  assert.ok(y.includes("return x_value() + 1;"));
  assert.ok(!y.includes("x.value("));
  // Two imports of the same item name from two modules: the second is renamed as well.
  const two = emitSources({
    a: "module a\n\npub fn one() -> int {\n  1\n}\n",
    b: "module b\n\npub fn one() -> int {\n  2\n}\n",
    c:
      'module c\n\nimport "a" as a\nimport "b" as b\n\npub fn sum() -> int {\n  a.one() + b.one()\n}\n\nprint(sum())\n',
  });
  assert.deepEqual(two.diagnostics, []);
  const c = file(two, "c.mjs");
  assert.ok(c.includes('import { one } from "./a.mjs";'));
  assert.ok(c.includes('import { one as b_one } from "./b.mjs";'));
  assert.ok(c.includes("return one() + b_one();"));
  const root = writePackage(two);
  assert.equal(runFile(join(root, "c.mjs")), "3\n");
  // The renamed module runs too: y prints value() = x.value() + 1 = 2.
  assert.equal(runFile(join(writePackage(result), "y.mjs")), "2\n");
});

// ---- 5. an import that binds nothing ------------------------------------------------------------

test("js backend: an import that binds no item is a side-effect import", () => {
  const result = emitSources({
    p: 'module p\n\npub fn f() -> int {\n  1\n}\n\nprint("p ran")\n',
    q: 'module q\n\nimport "p" as p\n\nprint("q ran")\n',
  });
  assert.deepEqual(result.diagnostics, []);
  const q = file(result, "q.mjs");
  assert.ok(q.includes('import "./p.mjs";'), "the unused import still runs the target module");
  assert.ok(!q.includes("import {"), "no name is bound for an unused import");
  // The module initialiser of the target runs, because the import is still an import.
  assert.equal(runFile(join(writePackage(result), "q.mjs")), "p ran\nq ran\n");
});

// ---- 6. what the program emitter cannot map ------------------------------------------------------

test("js backend: an import the program cannot map is reported, never dropped silently", () => {
  // A module that is not part of the program: the standard library is not a package yet.
  const missing = emitSources({
    main: 'module main\n\nimport "std/json" as json\n\nprint(1)\n',
  });
  assert.deepEqual(codes(missing), ["E8906", "E8910"]);
  const main = file(missing, "main.mjs");
  assert.ok(main.includes('// import "std/json" is not mapped by the JS backend yet.'));
  assert.ok(!main.includes("import {"));
  const unmapped = missing.diagnostics.find((diagnostic) => diagnostic.code === "E8910");
  assert.ok(unmapped !== undefined);
  assert.ok(unmapped.cause.includes('import "std/json"'), "the diagnostic names the import");
  assert.equal(unmapped.severity, "error");
  assert.ok(unmapped.span.end > unmapped.span.start);

  // An item the target module does not export: it has no binding, so the reference is reported.
  const privateItem = emitSources({
    a: "module a\n\npub fn one() -> int {\n  1\n}\n\nfn hidden() -> int {\n  2\n}\n",
    b: 'module b\n\nimport "a" as a\n\nprint(a.hidden())\n',
  });
  assert.deepEqual(codes(privateItem), ["E8910"]);
  const reported = privateItem.diagnostics[0];
  assert.ok(reported !== undefined && reported.cause.includes("'a.hidden'"));
  assert.ok(file(privateItem, "b.mjs").includes("a.hidden()"), "the reference is left as written");
});

test("js backend: a duplicate or invalid module id is reported, never emitted twice", () => {
  const one = hirOf("module a\n\npub fn one() -> int {\n  1\n}\n");
  const two = hirOf("module a\n\npub fn two() -> int {\n  2\n}\n");
  const duplicate = emitJsProgram([
    { id: "a", module: one },
    { id: "a", module: two },
  ]);
  assert.deepEqual(codes(duplicate), ["E8909"]);
  assert.deepEqual([...duplicate.files.keys()], ["a.mjs"], "the first module of the id is kept");
  assert.ok(file(duplicate, "a.mjs").includes("export function one() {"));

  const invalid = emitJsProgram([{ id: "billing..invoice", module: one }]);
  assert.deepEqual(codes(invalid), ["E8911"]);
  assert.equal(invalid.files.size, 0, "a module id that names no file emits no file");

  // A bare HirModule uses its declared module name as the module id.
  const bare = emitJsProgram([hirOf("module main\n\nprint(1)\n")]);
  assert.deepEqual(bare.diagnostics, []);
  assert.deepEqual([...bare.files.keys()], ["main.mjs"]);
  // ...and a module that declares no name has no id, so it cannot be placed.
  const anonymous = emitJsProgram([hirOf("print(1)\n")]);
  assert.deepEqual(codes(anonymous), ["E8911"]);
  assert.equal(anonymous.files.size, 0);
});

// ---- 7. the single-module fallback ---------------------------------------------------------------

test("js backend: a module emitted on its own keeps its imports as comments", () => {
  const result = emitJsModule(hirOf('module m\n\nimport "std/io" as io\n\nprint(1)\n'));
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8906"],
    "an unmapped import is still reported when no module binding is given",
  );
  assert.ok(result.code.includes('// import "std/io" is not mapped by the JS backend yet.'));
  assert.ok(!result.code.includes("import {"));
  assert.ok(!result.code.includes("from "));
  // The new program-level codes have a complete record, like the rest of the backend's codes.
  for (const code of ["E8909", "E8910", "E8911"] as const) {
    const record = JS_BACKEND_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.ok(record.title.length > 0);
    assert.ok(record.cause.length > 0);
    assert.ok(record.fix.length > 0);
  }
});
