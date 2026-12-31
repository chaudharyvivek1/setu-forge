/** GAP-5 acceptance test — every diagnostic record table is registered in the style checker.
 *
 * `tools/check-diagnostic-style.mjs` walks the tables named in `TABLE_SOURCES`, and a table it
 * does not name is invisible: its wording is never checked against
 * docs/diagnostics/style-guide.md and its records are missing from docs/diagnostics/messages.md.
 * GAP-5 closed that gap by registering the 29 tables the compiler exports beyond the 11 that were
 * there. This test is what keeps it closed:
 *
 *   1. every `*_RECORDS` table a module under `src/` declares is in `TABLE_SOURCES`, or is on the
 *      documented exception list below with the reason it is not a style-guide record table;
 *   2. every entry of `TABLE_SOURCES` points at the module that declares the table, loads from
 *      `dist/src`, and yields at least one record with the five text fields;
 *   3. the table list of the catalogue (`docs/diagnostics/messages.md`) is the list the checker
 *      walks, so the catalogue cannot be generated from a shorter list than the check.
 *
 * The compiler's tables are found by reading the source of `src/**\/*.ts` for an exported
 * `const`, not by importing every module: a few modules under `src/` run on import (the CLI
 * prints its usage), and the table's declaring module is what the checker must name anyway.
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The compiled test runs from dist/tests/diagnostics, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const SRC = join(ROOT, "src");
const PROCESS = join(ROOT, "process");
const DIST = join(ROOT, "dist");
const CATALOGUE = join(ROOT, "docs", "diagnostics", "messages.md");

/** The export-name shape of a diagnostic record table: `DIAGNOSTIC_RECORDS`, `…_RECORDS`. */
const RECORD_TABLE_NAME = /^[A-Z][A-Z0-9_]*RECORDS$/;

/** One table a module under `src/` declares. `module` is the path under `src/`, with `.js`. */
interface DeclaredTable {
  readonly module: string;
  readonly exportName: string;
}

interface TableSource {
  readonly id: string;
  readonly module: string;
  readonly exportName: string;
  readonly family: string;
}

interface RecordEntry {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

interface LoadedTables {
  readonly tables: ReadonlyArray<{ id: string; module: string; family: string; records: RecordEntry[] }>;
  readonly records: RecordEntry[];
}

interface Checker {
  readonly TABLE_SOURCES: ReadonlyArray<TableSource>;
  loadDiagnosticTables(): Promise<LoadedTables>;
}

/** The checker is a script, not a compiled module: load it by URL and type it here. */
const checkerUrl = new URL("../../../tools/check-diagnostic-style.mjs", import.meta.url).href;
const checker = (await import(checkerUrl)) as Checker;

/**
 * The tables the compiler exports that are not diagnostic record tables of the style guide.
 *
 * Each entry names the module, the export and the reason. An entry is only valid while the table
 * is still there: the test fails on an exception that no longer matches anything, so the list
 * cannot outlive the gap it records.
 */
const EXCEPTIONS: ReadonlyArray<{ module: string; exportName: string; reason: string }> = [
  {
    module: "src/sir/lower.js",
    exportName: "LOWER_DIAGNOSTIC_RECORDS",
    reason:
      "The SIR lowering's own records: they carry a code of the SIR form (SIR-LOWER-UNSUPPORTED), a " +
      "title and a fix, and no severity and no cause, so they are not the five-field record of " +
      "DS-01 and are reported by the SIR pipeline, not by the compiler's diagnostic renderer.",
  },
  {
    module: "src/sir/verify.js",
    exportName: "SIR_VERIFY_RECORDS",
    reason:
      "The SIR verifier's own records: SIR-E001 … SIR-E014, with no severity and no cause. They are " +
      "the verifier's findings, not compiler diagnostics, and the SIR format prints them itself.",
  },
  {
    module: "src/tasks/lower.js",
    exportName: "TASK_LOWER_DIAGNOSTIC_RECORDS",
    reason:
      "The task lowering's table keys its one record (E9020) by the code and the record itself " +
      "carries no `code` field, so it does not satisfy DS-01 and DS-02 without a change to the " +
      "table's declared type. Recorded as a gap for the work package that owns src/tasks/lower.ts; " +
      "the wording of E9020 is checked against the style guide by hand in the meantime.",
  },
];

/** Every `.ts` file under one source root, sorted. */
function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) found.push(full);
  }
  return found;
}

/** The exported `const` names of one source file that have the shape of a record table. */
function recordTablesOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const names: string[] = [];
  for (const match of text.matchAll(/^export const ([A-Z][A-Z0-9_]*)/gm)) {
    const name = match[1];
    if (name !== undefined && RECORD_TABLE_NAME.test(name)) names.push(name);
  }
  return names;
}

/** Every record table the modules under `src/` and `process/` declare, sorted by module then
 *  export name. `module` is the path under `dist/` (so `src/…` or `process/…`). */
function declaredTables(): DeclaredTable[] {
  const tables: DeclaredTable[] = [];
  const roots: ReadonlyArray<readonly [string, string]> = [["src", SRC], ["process", PROCESS]];
  for (const [prefix, dir] of roots) {
    for (const file of sourceFiles(dir)) {
      const module = `${prefix}/${relative(dir, file).split(sep).join("/").replace(/\.ts$/, ".js")}`;
      for (const exportName of recordTablesOf(file)) tables.push({ module, exportName });
    }
  }
  return tables.sort((a, b) =>
    a.module === b.module ? (a.exportName < b.exportName ? -1 : 1) : a.module < b.module ? -1 : 1,
  );
}

/** The table ids of the catalogue's `## Tables` section, in the order it lists them. */
function catalogueTables(text: string): string[] {
  const ids: string[] = [];
  let inTables = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) {
      inTables = line.trim() === "## Tables";
      continue;
    }
    if (!inTables || !line.startsWith("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const id = cells[1];
    if (id === undefined || id === "Table" || id === "" || /^-+$/.test(id)) continue;
    ids.push(id);
  }
  return ids;
}

const declared = declaredTables();
const registered = new Map<string, TableSource>();
for (const source of checker.TABLE_SOURCES) registered.set(`${source.module}#${source.exportName}`, source);

test("diagnostics: every record table is registered", async (t) => {
  await t.test("every record table a src module declares is in TABLE_SOURCES", () => {
    const exceptions = new Set(EXCEPTIONS.map((e) => `${e.module}#${e.exportName}`));
    const missing = declared
      .filter((table) => !registered.has(`${table.module}#${table.exportName}`))
      .filter((table) => !exceptions.has(`${table.module}#${table.exportName}`))
      .map((table) => `${table.exportName} in ${table.module.replace(/\.js$/, ".ts")}`);

    assert.ok(declared.length > 0, "no record table was found under src/");
    assert.deepEqual(
      missing,
      [],
      "a diagnostic record table is not registered in TABLE_SOURCES (tools/check-diagnostic-style.mjs) " +
        "and is not on the documented exception list in this test",
    );
  });

  await t.test("every exception names a table that is still there", () => {
    for (const exception of EXCEPTIONS) {
      const key = `${exception.module}#${exception.exportName}`;
      assert.ok(
        declared.some((table) => `${table.module}#${table.exportName}` === key),
        `${exception.exportName} in ${exception.module.replace(/\.js$/, ".ts")} is on the exception list but the module no longer declares it`,
      );
      assert.ok(exception.reason.length > 0, `${exception.exportName} has no recorded reason`);
      assert.ok(
        !registered.has(key),
        `${exception.exportName} is on the exception list and also in TABLE_SOURCES — remove one of the two`,
      );
    }
  });

  await t.test("every registered table is declared by the module it names", () => {
    for (const source of checker.TABLE_SOURCES) {
      const file = join(ROOT, source.module.replace(/\.js$/, ".ts"));
      const declaredHere = recordTablesOf(file);
      assert.ok(
        declaredHere.includes(source.exportName),
        `TABLE_SOURCES names ${source.exportName} in ${source.module.replace(/\.js$/, ".ts")}, which does not declare it`,
      );
    }
  });

  await t.test("every registered table loads from dist and carries records", async () => {
    const loaded = await checker.loadDiagnosticTables();
    assert.equal(loaded.tables.length, checker.TABLE_SOURCES.length);
    for (const source of checker.TABLE_SOURCES) {
      const table = loaded.tables.find((entry) => entry.id === source.id);
      assert.ok(table !== undefined, `${source.id} is in TABLE_SOURCES but not in the loaded tables`);
      assert.ok(table.records.length > 0, `${source.id} (${source.module}) has no records`);
      const module = (await import(pathToFileURL(join(DIST, source.module)).href)) as Record<string, unknown>;
      assert.ok(module[source.exportName] !== undefined, `${source.module} does not export ${source.exportName}`);
      for (const record of table.records) {
        for (const field of ["code", "severity", "title", "cause", "fix"] as const) {
          assert.equal(typeof record[field], "string", `${record.code} (${source.id}) has no ${field}`);
        }
      }
    }
    // One id per table, and no id registered twice.
    const ids = checker.TABLE_SOURCES.map((source) => source.id);
    assert.deepEqual([...new Set(ids)], ids, "TABLE_SOURCES registers the same table id twice");
    const keys = checker.TABLE_SOURCES.map((source) => `${source.module}#${source.exportName}`);
    assert.deepEqual([...new Set(keys)], keys, "TABLE_SOURCES registers the same module and export twice");
  });

  await t.test("the catalogue's table list is the list the checker walks", () => {
    const listed = catalogueTables(readFileSync(CATALOGUE, "utf8"));
    assert.deepEqual(listed, checker.TABLE_SOURCES.map((source) => source.id));
  });
});

/** The tables GAP-5 registered, so a regression that drops one names it. */
test("diagnostics: the 29 tables GAP-5 registered are in TABLE_SOURCES", () => {
  const expected = [
    "effects", "capabilities", "contracts", "handlers", "ownership", "concurrency", "closures",
    "duplicates", "migrate", "mono", "agents", "prompt", "summary",
    "backend-wasm", "backend-ts", "backend-dart", "backend-py", "backend-java", "backend-go",
    "backend-zig", "backend-rust", "backend-cs", "backend-cpp", "backend-swift", "backend-kotlin",
    "backend-sql", "backend-php", "backend-ruby", "backend-lua",
  ];
  assert.equal(expected.length, 29, "the GAP-5 list is 29 tables");
  const ids = new Set(checker.TABLE_SOURCES.map((source) => source.id));
  for (const id of expected) assert.ok(ids.has(id), `the table '${id}' is not registered in TABLE_SOURCES`);
  assert.ok(checker.TABLE_SOURCES.length >= 40, `TABLE_SOURCES has ${checker.TABLE_SOURCES.length} tables, expected at least 40`);
});
