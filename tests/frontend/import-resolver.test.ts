/** WP-008 acceptance test — module graph (PASS-001) and import resolver (PASS-005), S-005.
 *
 * The fixture packages live in tests/fixtures/modules/, one directory per package, each with
 * its sources under src/ so the default source root resolves the module paths:
 *
 *   resolvable/      every import resolves to a module id and to public items
 *   unknown-module/  an import path that names no module          -> E3005
 *   unknown-item/    an import that names an item the module has not -> E3006
 *   private-item/    an import that names an item that is not pub  -> E3004
 *   cycle/           two modules that import each other            -> E3007
 *
 * Every fixture must lex and parse clean; every import of the resolvable package must resolve to
 * a module id and to a public item of that module's item table; and the resolver must be
 * deterministic — the same package, and the same files given in another order, give the same
 * tables, imports and diagnostics.
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  DIAGNOSTIC_RECORDS,
  buildItemTables,
  diagnosticFor,
  diagnosticsOfCode,
  itemReferences,
  moduleItems,
  resolveImport,
  resolvePackage,
  type ImportRequest,
  type ModuleItem,
  type ResolutionDiagnostic,
} from "../../src/frontend/import-resolver.js";
import {
  DEFAULT_SOURCE_ROOT,
  MODULE_EXTENSION,
  buildModuleGraph,
  compareText,
  dependenciesOf,
  dependentsOf,
  fileOfModulePath,
  mapLoader,
  moduleById,
  modulePathOfFile,
  resolveModuleSpec,
  type FileMap,
  type ModuleGraph,
} from "../../src/frontend/module-graph.js";
import { cstLeaves, isCstNode, type CstNode } from "../../src/frontend/cst.js";

/** The compiled test runs from dist/tests/frontend, so the repository is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const REPO = join(here, "..", "..", "..");
const FIXTURES = join(REPO, "tests", "fixtures", "modules");
const DIAGNOSTIC_PAGES = join(REPO, "docs", "setu-plan", "02-compiler", "diagnostics");

const PACKAGES = ["cycle", "private-item", "resolvable", "unknown-item", "unknown-module"] as const;
type PackageName = (typeof PACKAGES)[number];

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

/** One fixture package as a file map: package-relative path -> source text. */
function readPackage(name: PackageName): FileMap {
  const dir = join(FIXTURES, name);
  const files: Record<string, string> = {};
  for (const path of walk(dir)) {
    files[relative(dir, path).split("\\").join("/")] = readFileSync(path, "utf8");
  }
  return files;
}

/** A file map with its keys in reverse order, to show the resolver does not depend on key order. */
function reversedKeys(files: FileMap): FileMap {
  const out: Record<string, string> = {};
  for (const key of Object.keys(files).sort(compareText).reverse()) {
    const text = files[key];
    if (text !== undefined) out[key] = text;
  }
  return out;
}

/** Lex and parse one source, insisting both the lexer and the parser are silent about it. */
function parseClean(source: string, what: string): CstNode {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((d) => d.code),
    [],
    `${what}: the fixture must be lexically valid`,
  );
  const parsed = parse(lexed.tokens);
  assert.deepEqual(
    parsed.diagnostics.map((d) => d.code),
    [],
    `${what}: the fixture must parse clean`,
  );
  return parsed.tree;
}

/** The compiler record a plan diagnostic page prints in its ```json block. */
function planRecord(code: string): Record<string, string> {
  const page = readFileSync(join(DIAGNOSTIC_PAGES, `${code}.md`), "utf8");
  const block = /```json\n([\s\S]*?)```/.exec(page);
  assert.ok(block !== null, `${code}.md has no compiler record`);
  return JSON.parse(block[1] ?? "{}") as Record<string, string>;
}

/** The token spellings of a node, trivia excluded. */
function tokenTexts(node: CstNode): string[] {
  return cstLeaves(node).map((leaf) => leaf.token.text);
}

/** The first node child of this kind. */
function childOfKind(node: CstNode, kind: CstNode["kind"]): CstNode | undefined {
  return node.children.find((child): child is CstNode => isCstNode(child) && child.kind === kind);
}

test("import resolver: module graph and imports (S-005)", () => {
  // --- the five fixture packages are there, and every fixture lexes and parses clean ----------
  const found = readdirSync(FIXTURES).sort(compareText);
  assert.deepEqual(found, [...PACKAGES], "one fixture directory per fixture package");
  for (const name of PACKAGES) {
    const files = readPackage(name);
    assert.ok(Object.keys(files).length > 0, `${name}: the package has no sources`);
    for (const [file, text] of Object.entries(files)) parseClean(text, `${name}/${file}`);
  }

  // --- resolvable: every import resolves to a module id and to public items ------------------
  const resolvable = resolvePackage(readPackage("resolvable"));
  assert.deepEqual(
    resolvable.diagnostics.map((d) => d.code),
    [],
    "the resolvable package reports no diagnostic",
  );
  assert.deepEqual(
    resolvable.graph.modules.map((m) => m.id),
    ["billing.invoice", "billing.money", "main"],
    "the module ids are the module paths, sorted",
  );
  assert.equal(resolvable.graph.modules.length, 3, "one module per file");
  assert.equal(resolvable.graph.cycles.length, 0, "no cycle");
  assert.equal(resolvable.imports.length, 3, "three imports in the package");

  const tablesById = new Map(resolvable.tables.map((t) => [t.moduleId, t]));
  assert.equal(resolvable.tables.length, 3, "one item table per module");

  for (const imp of resolvable.imports) {
    const target = tablesById.get(imp.moduleId);
    assert.ok(target !== undefined, `${imp.from}: the import resolves to a module of the package`);
    assert.ok(imp.moduleId.length > 0, `${imp.from}: the import has a module id`);
    assert.ok(imp.items.length > 0, `${imp.from} -> ${imp.moduleId}: the import names an item`);
    for (const item of imp.items) {
      const declared: ModuleItem | undefined = target.items.find(
        (candidate: ModuleItem) => candidate.name === item.name,
      );
      assert.ok(declared !== undefined, `item ${item.name} is declared in ${imp.moduleId}`);
      assert.equal(declared.public, true, `item ${item.name} of ${imp.moduleId} is public`);
      assert.equal(declared.kind, item.kind, `item ${item.name} keeps its kind`);
    }
    assert.deepEqual(
      imp.requested,
      imp.items.map((item) => item.name).sort(compareText),
      `${imp.from} -> ${imp.moduleId}: every requested item resolved`,
    );
  }

  // the three imports of the resolvable package, as the fixtures write them
  const resolved = resolvable.imports.map(
    (imp) => `${imp.from} -> ${imp.moduleId} as ${imp.alias}: ${imp.items.map((i) => `${i.kind} ${i.name}`).join(", ")}`,
  );
  assert.deepEqual(resolved, [
    "billing.invoice -> billing.money as money: fn amount",
    "main -> billing.invoice as invoice: fn make, fn total",
    "main -> billing.money as money: fn amount",
  ]);

  // the item table holds every kind of item, and `pub` is the visibility (LANG-037, LANG-039)
  const money = tablesById.get("billing.money");
  assert.ok(money !== undefined);
  assert.deepEqual(
    money.items.map((item) => `${item.kind} ${item.name} ${item.public ? "pub" : "private"}`),
    [
      "fn amount pub",
      "struct Money private",
      "const RATE private",
      "enum Kind private",
      "trait Show private",
      "typeAlias Amount private",
    ],
  );

  // --- unknown module -> E3005 ---------------------------------------------------------------
  const unknownModule = resolvePackage(readPackage("unknown-module"));
  assert.deepEqual(
    unknownModule.diagnostics.map((d) => d.code),
    ["E3005"],
    "an import path that names no module is E3005",
  );
  const unknownModuleDiagnostic = unknownModule.diagnostics[0];
  assert.ok(unknownModuleDiagnostic !== undefined);
  assert.equal(unknownModuleDiagnostic.moduleId, "main", "reported in the importing module");
  assert.equal(unknownModuleDiagnostic.title, "Unknown module");
  assert.equal(
    unknownModuleDiagnostic.cause,
    "The import path does not resolve to a module in the package or a dependency.",
  );
  assert.equal(unknownModuleDiagnostic.fix, "Check the path and add the dependency to setu.toml.");
  assert.equal(unknownModuleDiagnostic.severity, "error");
  assert.match(unknownModuleDiagnostic.detail, /billing\/nope/, "the detail names the path");
  // the other import of that module still resolved, and no resolved import points at the path
  assert.deepEqual(
    unknownModule.imports.map((imp) => imp.moduleId),
    ["billing.invoice"],
    "the resolvable import of the same module still links",
  );
  const mainNode = moduleById(unknownModule.graph, "main");
  assert.ok(mainNode !== undefined);
  const unresolved = mainNode.imports.filter((imp) => imp.to === null);
  assert.equal(unresolved.length, 1, "one import of main resolves to no module");
  assert.equal(unresolved[0]?.modulePath, "billing.nope", "the path still normalizes to a module path");

  // --- unknown import item -> E3006 ----------------------------------------------------------
  const unknownItem = resolvePackage(readPackage("unknown-item"));
  assert.deepEqual(unknownItem.diagnostics.map((d) => d.code), ["E3006"]);
  const unknownItemDiagnostic = unknownItem.diagnostics[0];
  assert.ok(unknownItemDiagnostic !== undefined);
  assert.equal(unknownItemDiagnostic.moduleId, "main");
  assert.equal(unknownItemDiagnostic.title, "Unknown import item");
  assert.equal(unknownItemDiagnostic.cause, "The module exists but has no such public item.");
  assert.equal(unknownItemDiagnostic.fix, "Check the name; list the module's public items with `setu doc`.");
  assert.match(unknownItemDiagnostic.detail, /missing/, "the detail names the item");
  assert.equal(unknownItem.imports.length, 1, "the import still links to its module id");
  assert.equal(unknownItem.imports[0]?.moduleId, "billing.invoice");
  assert.deepEqual(unknownItem.imports[0]?.items, [], "an unknown item resolves to no item");

  // --- private item imported -> E3004 --------------------------------------------------------
  const privateItem = resolvePackage(readPackage("private-item"));
  assert.deepEqual(privateItem.diagnostics.map((d) => d.code), ["E3004"]);
  const privateItemDiagnostic = privateItem.diagnostics[0];
  assert.ok(privateItemDiagnostic !== undefined);
  assert.equal(privateItemDiagnostic.moduleId, "main");
  assert.equal(privateItemDiagnostic.title, "Private item imported");
  assert.equal(privateItemDiagnostic.cause, "The imported item is not public.");
  assert.equal(privateItemDiagnostic.fix, "Make it pub in its module, or use the public API.");
  assert.match(privateItemDiagnostic.detail, /helper/, "the detail names the item");
  const privateTable = privateItem.tables.find((table) => table.moduleId === "billing.invoice");
  assert.ok(privateTable !== undefined);
  const helper = privateTable.items.find((item) => item.name === "helper");
  assert.ok(helper !== undefined, "the private item is still in the item table");
  assert.equal(helper.public, false, "the item table records its visibility");

  // --- module import cycle -> E3007 ----------------------------------------------------------
  const cycle = resolvePackage(readPackage("cycle"));
  assert.deepEqual(cycle.diagnostics.map((d) => d.code), ["E3007"]);
  const cycleDiagnostic = cycle.diagnostics[0];
  assert.ok(cycleDiagnostic !== undefined);
  assert.equal(cycleDiagnostic.title, "Module import cycle");
  assert.equal(cycleDiagnostic.cause, "Two or more modules import each other.");
  assert.equal(cycleDiagnostic.fix, "Move the shared type into a third module.");
  assert.equal(cycleDiagnostic.moduleId, "a", "reported in the first module of the cycle");
  assert.match(cycleDiagnostic.detail, /a -> b -> a/, "the detail names the cycle");
  assert.deepEqual(
    cycle.graph.cycles.map((c) => c.modules),
    [["a", "b"]],
    "the cycle is a -> b -> a, canonically rotated",
  );
  assert.equal(cycle.graph.cycles[0]?.closing.spec, "a", "the closing import is b's import of a");
  assert.deepEqual(
    cycle.imports.map((imp) => `${imp.from} -> ${imp.moduleId}`),
    ["a -> b", "b -> a"],
    "both imports still resolve to a module id",
  );
  // a cycle is reported once, not once per module of the cycle
  assert.equal(diagnosticsOfCode(cycle, "E3007").length, 1);

  // --- determinism: the same input gives the same output, whatever the file order ------------
  for (const name of PACKAGES) {
    const files = readPackage(name);
    const first = resolvePackage(files);
    const second = resolvePackage(files);
    const reversed = resolvePackage(reversedKeys(files));
    assert.equal(
      JSON.stringify(first),
      JSON.stringify(second),
      `${name}: two runs over the same package give the same result`,
    );
    assert.equal(
      JSON.stringify(first),
      JSON.stringify(reversed),
      `${name}: the result does not depend on the order of the file map`,
    );
    assert.deepEqual(
      first.graph.modules.map((m) => m.id),
      [...first.graph.modules.map((m) => m.id)].sort(compareText),
      `${name}: modules are sorted`,
    );
  }

  // --- every record this pass reports is the plan's record, verbatim -------------------------
  for (const code of ["E3004", "E3005", "E3006", "E3007"]) {
    assert.deepEqual(DIAGNOSTIC_RECORDS[code], planRecord(code), `${code}: the record matches the plan page`);
  }
  const withDetail: ResolutionDiagnostic = diagnosticFor(
    "E3006",
    { start: 1, end: 2 },
    "main",
    "module billing.invoice has no item named missing",
  );
  assert.deepEqual(withDetail, {
    code: "E3006",
    severity: "error",
    title: "Unknown import item",
    cause: "The module exists but has no such public item.",
    fix: "Check the name; list the module's public items with `setu doc`.",
    span: { start: 1, end: 2 },
    moduleId: "main",
    detail: "module billing.invoice has no item named missing",
  });
});

test("import resolver: module path resolution (LANG-097)", () => {
  // one module per file, one package per directory tree
  assert.equal(MODULE_EXTENSION, ".setu");
  assert.equal(DEFAULT_SOURCE_ROOT, "src");
  assert.equal(modulePathOfFile("src/billing/invoice.setu"), "billing.invoice");
  assert.equal(modulePathOfFile("src/main.setu"), "main");
  assert.equal(modulePathOfFile("src/billing/invoice.setu", "lib"), null, "outside the source root");
  assert.equal(modulePathOfFile("src/billing/invoice.txt"), null, "not a module file");
  assert.equal(modulePathOfFile("src/billing/9nope.setu"), null, "a segment must be an identifier");
  assert.equal(modulePathOfFile("src\\billing\\invoice.setu"), "billing.invoice", "backslashes normalize");
  assert.equal(fileOfModulePath("billing.invoice"), "src/billing/invoice.setu");
  assert.equal(fileOfModulePath("main", "lib"), "lib/main.setu");

  // the same import always names the same file, in the form the grammar's string import takes
  assert.deepEqual(resolveModuleSpec("billing/invoice"), {
    modulePath: "billing.invoice",
    file: "src/billing/invoice.setu",
  });
  assert.deepEqual(resolveModuleSpec("billing.invoice"), {
    modulePath: "billing.invoice",
    file: "src/billing/invoice.setu",
  });
  assert.deepEqual(resolveModuleSpec("billing/invoice.setu"), {
    modulePath: "billing.invoice",
    file: "src/billing/invoice.setu",
  });
  assert.deepEqual(resolveModuleSpec("main"), { modulePath: "main", file: "src/main.setu" });
  assert.equal(resolveModuleSpec(""), null, "an empty spec names no module");
  assert.equal(resolveModuleSpec("./billing/invoice"), null, "a relative path is not a module path");
  assert.equal(resolveModuleSpec("../billing/invoice"), null);
  assert.equal(resolveModuleSpec("billing//invoice"), null, "an empty segment is not a module path");
  assert.equal(resolveModuleSpec("billing/9nope"), null);
});

test("import resolver: module graph edges, ordering and cycles (PASS-001)", () => {
  // a small in-memory package: two modules that import each other, one that imports one of
  // them, one with a self import, and a file that is not a module
  const files: FileMap = {
    "src/a.setu": 'module a\n\nimport "b" as b\n\npub fn one() -> int {\n  b.two()\n}\n',
    "src/b.setu": 'module b\n\nimport "a" as a\n\npub fn two() -> int {\n  a.one()\n}\n',
    "src/c.setu": 'module c\n\nimport "a" as a\n\npub fn three() -> int {\n  a.one()\n}\n',
    "src/selfish.setu": 'module selfish\n\nimport "selfish" as me\n\npub fn four() -> int {\n  me.four()\n}\n',
    "src/notes.txt": "not a module\n",
    "docs/readme.setu": 'module readme\n\npub fn x() -> int {\n  1\n}\n',
  };
  const graph: ModuleGraph = buildModuleGraph(files);
  assert.deepEqual(
    graph.modules.map((m) => m.id),
    ["a", "b", "c", "selfish"],
    "modules are the files under the source root, sorted by id",
  );
  assert.deepEqual(graph.ignored, ["docs/readme.setu", "src/notes.txt"], "non-module files are ignored");
  assert.equal(graph.root, "src");
  assert.deepEqual(
    graph.edges.map((e) => `${e.from} -> ${e.to}`),
    ["a -> b", "b -> a", "c -> a", "selfish -> selfish"],
    "edges are sorted by importer, then target",
  );
  assert.deepEqual(dependenciesOf(graph, "c"), ["a"]);
  assert.deepEqual(dependentsOf(graph, "a"), ["b", "c"]);
  assert.equal(moduleById(graph, "b")?.file, "src/b.setu");
  assert.equal(moduleById(graph, "b")?.declaredName, "b");
  assert.equal(moduleById(graph, "nope"), undefined);

  // cycles: the a/b cycle and the self import, each reported once and canonically rotated
  assert.deepEqual(
    graph.cycles.map((cycle) => cycle.modules.join(" -> ")),
    ["a -> b", "selfish"],
    "every distinct cycle, sorted by its module path",
  );
  assert.equal(graph.cycles[0]?.closing.to, "a", "the closing edge of a -> b points back at a");

  // the loader interface gives the same graph as the map
  const loader = mapLoader(files);
  assert.deepEqual(JSON.stringify(buildModuleGraph(loader)), JSON.stringify(graph));
  assert.deepEqual(loader.list(), Object.keys(files).sort(compareText));
  assert.equal(loader.read("src/a.setu"), files["src/a.setu"]);
  assert.equal(loader.read("src/missing.setu"), undefined);

  // a three-module cycle is rotated so its smallest id comes first
  const ring: FileMap = {
    "src/x.setu": 'module x\n\nimport "y" as y\n',
    "src/y.setu": 'module y\n\nimport "z" as z\n',
    "src/z.setu": 'module z\n\nimport "x" as x\n',
  };
  const ringGraph = buildModuleGraph(ring);
  assert.deepEqual(
    ringGraph.cycles.map((cycle) => cycle.modules),
    [["x", "y", "z"]],
    "one cycle, rotated to start at x",
  );

  // a module without imports is a module of the graph, with no edge
  const lone = buildModuleGraph({ "src/only.setu": "module only\n" });
  assert.deepEqual(lone.modules.map((m) => m.id), ["only"]);
  assert.equal(lone.edges.length, 0);
  assert.equal(lone.cycles.length, 0);
});

test("import resolver: item table, visibility and explicit item requests (LANG-037)", () => {
  const files: FileMap = {
    "src/lib.setu": [
      "module lib",
      "",
      "pub fn shown() -> int {",
      "  1",
      "}",
      "",
      "fn hidden() -> int {",
      "  2",
      "}",
      "",
      "struct Record {",
      "  field: int",
      "}",
      "",
      "const LIMIT = 3",
      "",
      "type Alias = int",
      "",
    ].join("\n"),
    "src/app.setu": [
      "module app",
      "",
      'import "lib" as lib',
      "",
      "pub fn main() -> int {",
      "  lib.shown()",
      "}",
      "",
    ].join("\n"),
  };
  const graph = buildModuleGraph(files);
  const tables = buildItemTables(graph);
  const lib = tables.find((table) => table.moduleId === "lib");
  assert.ok(lib !== undefined);
  assert.deepEqual(
    lib.items.map((item) => `${item.kind} ${item.name} ${item.public ? "pub" : "private"}`),
    ["fn shown pub", "fn hidden private", "struct Record private", "const LIMIT private", "typeAlias Alias private"],
  );

  // the item references of the app module: `lib.shown` asks for item `shown` of module lib
  const app = moduleById(graph, "app");
  assert.ok(app !== undefined);
  const refs = itemReferences(app.tree, "lib");
  assert.deepEqual(refs.map((r) => r.name), ["shown"]);
  assert.deepEqual(itemReferences(app.tree, "other"), [], "another alias names no item of lib");

  // the declared name of a module is recorded; the id comes from the file path
  const libNode = moduleById(graph, "lib");
  assert.ok(libNode !== undefined);
  assert.equal(libNode.declaredName, "lib");
  assert.equal(moduleItems(libNode.tree).length, 5);
  assert.deepEqual(
    libNode.tree.children.filter(isCstNode).map((child) => child.kind),
    ["moduleDecl", "fnDecl", "fnDecl", "structDecl", "constDecl", "typeAlias"],
    "the item table holds the six item kinds, and no other declaration",
  );

  // explicit item requests: the API the item-list form of LANG-037 will call
  const byId = new Map(tables.map((table) => [table.moduleId, table]));
  const request = (spec: string, items: readonly string[]): ImportRequest => ({
    spec,
    alias: "lib",
    items: items.map((name) => ({ name, span: { start: 0, end: name.length } })),
    span: { start: 0, end: 0 },
    specSpan: { start: 0, end: 0 },
  });

  const good = resolveImport("app", request("lib", ["shown"]), graph, byId);
  assert.deepEqual(good.diagnostics, []);
  assert.deepEqual(good.resolved?.items.map((item) => item.name), ["shown"]);
  assert.equal(good.resolved?.moduleId, "lib");

  const unknown = resolveImport("app", request("lib", ["nope"]), graph, byId);
  assert.deepEqual(unknown.diagnostics.map((d) => d.code), ["E3006"]);

  const hidden = resolveImport("app", request("lib", ["hidden"]), graph, byId);
  assert.deepEqual(hidden.diagnostics.map((d) => d.code), ["E3004"]);

  // wildcard imports are not allowed (LANG-037): no module has an item named `*`
  const wildcard = resolveImport("app", request("lib", ["*"]), graph, byId);
  assert.deepEqual(wildcard.diagnostics.map((d) => d.code), ["E3006"]);

  // a spec that names no module is E3005, even through the API
  const missing = resolveImport("app", request("nope", ["shown"]), graph, byId);
  assert.deepEqual(missing.diagnostics.map((d) => d.code), ["E3005"]);
  assert.equal(missing.resolved, null);

  // an import without an alias names no item, so it links the module only
  const bare: ImportRequest = {
    spec: "lib",
    alias: null,
    items: [],
    span: { start: 0, end: 0 },
    specSpan: { start: 0, end: 0 },
  };
  const linked = resolveImport("app", bare, graph, byId);
  assert.deepEqual(linked.diagnostics, []);
  assert.deepEqual(linked.resolved?.items, []);
  assert.equal(linked.resolved?.moduleId, "lib");

  // the two requests for the same item in one import are one request
  const twice = resolveImport("app", request("lib", ["shown", "shown"]), graph, byId);
  assert.deepEqual(twice.resolved?.requested, ["shown"]);
  assert.deepEqual(twice.resolved?.items.map((item) => item.name), ["shown"]);

  // the declaration spans of the table point into the source text of the module
  const shown = lib.items.find((item) => item.name === "shown");
  assert.ok(shown !== undefined);
  assert.equal(files["src/lib.setu"]?.slice(shown.span.start, shown.span.end).startsWith("pub fn shown"), true);
  const firstFn = childOfKind(libNode.tree, "fnDecl");
  assert.ok(firstFn !== undefined, "the first fn declaration is a node of the tree");
  assert.equal(
    tokenTexts(firstFn).filter((text) => text !== "\n").join(""),
    "pubfnshown()->int{1}",
    "the item table reads the declaration from the CST",
  );
});
