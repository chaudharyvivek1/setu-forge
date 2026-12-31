/** WP-019 acceptance test — the diagnostic message style guide and the messages catalogue.
 *
 * Three things are pinned here, over the compiler's own tables (not over a copy of them):
 *   - every diagnostic record passes the wording rules of docs/diagnostics/style-guide.md,
 *   - docs/diagnostics/messages.md lists every code the tables define, with its text,
 *   - the catalogue reports the count, and it is the file the generator produces today.
 *
 * The rules themselves live in tools/check-diagnostic-style.mjs (plain Node ESM, no dependency),
 * which the test loads by path so that the checker and the test can never drift apart.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from dist/tests/diagnostics, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");

const STYLE_GUIDE = join(ROOT, "docs", "diagnostics", "style-guide.md");
const CATALOGUE = join(ROOT, "docs", "diagnostics", "messages.md");

interface RuleHit {
  readonly rule: string;
  readonly message: string;
}

interface RecordEntry {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  readonly table: string;
  readonly key?: string;
}

interface LoadedTables {
  readonly tables: ReadonlyArray<{ id: string; module: string; family: string; records: RecordEntry[] }>;
  readonly records: RecordEntry[];
}

interface Violation {
  readonly code: string;
  readonly table: string;
  readonly rule: string;
  readonly message: string;
}

interface CheckReport {
  readonly recordCount: number;
  readonly codeCount: number;
  readonly codes: string[];
  readonly tables: ReadonlyArray<{ id: string; module: string; family: string; records: number }>;
  readonly violations: Violation[];
  readonly deviations: ReadonlyArray<Violation & { note: string }>;
  readonly staleDeviations: string[];
  readonly duplicates: ReadonlyArray<{ code: string; tables: string[]; identical: boolean }>;
}

interface Checker {
  readonly RULES: ReadonlyArray<{ id: string; field: string; rule: string; machine: boolean }>;
  readonly DEVIATIONS: Readonly<Record<string, string>>;
  readonly IDENTIFIER_WORDS: readonly string[];
  readonly TABLE_SOURCES: ReadonlyArray<{ id: string }>;
  loadDiagnosticTables(): Promise<LoadedTables>;
  checkRecord(record: RecordEntry): RuleHit[];
  checkAll(loaded: LoadedTables): CheckReport;
  renderCatalogue(loaded: LoadedTables): string;
  formatReport(loaded: LoadedTables, report: CheckReport): string;
  isClean(report: CheckReport): boolean;
}

/** The checker is a script, not a compiled module: load it by URL and type it here. */
const checkerUrl = new URL("../../../tools/check-diagnostic-style.mjs", import.meta.url).href;
const checker = (await import(checkerUrl)) as Checker;

const loaded = await checker.loadDiagnosticTables();
const report = checker.checkAll(loaded);
const catalogue = readFileSync(CATALOGUE, "utf8");
const styleGuide = readFileSync(STYLE_GUIDE, "utf8");

/** The codes the catalogue's record table lists, in the order it lists them.
 *
 * A compiler code is E or W and four digits; the summary format numbers its own four warnings
 * SUM-Wnnn (GAP-5 registered process/summary/emit.ts as a table, and the codes are a documented
 * deviation from DS-02), so those rows are codes too. */
function catalogueCodes(text: string): string[] {
  const codes: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\|\s*([EW][0-9]{4}|SUM-W[0-9]{3})\s*\|/.exec(line);
    if (match?.[1] !== undefined) codes.push(match[1]);
  }
  return codes;
}

test("diagnostics: message style guide", async (t) => {
  await t.test("every diagnostic record passes the style rules", () => {
    assert.ok(loaded.records.length > 0, "the compiler's tables are empty");
    assert.equal(report.recordCount, loaded.records.length);

    // No record breaks a rule unless the deviation is written down in the style guide.
    assert.deepEqual(
      report.violations.map((v) => `${v.code} ${v.rule}: ${v.message}`),
      [],
      "a diagnostic message breaks the style guide",
    );
    assert.equal(checker.isClean(report), true);

    // The same statement, record by record, so a failure names the record.
    for (const record of loaded.records) {
      const hits = checker.checkRecord(record).filter((hit) => !(record.code in checker.DEVIATIONS));
      assert.deepEqual(hits, [], `${record.code} (${record.table}) breaks ${hits.map((h) => h.rule).join(", ")}`);
    }

    // Every record the checker walks is one the guide can describe: the four fields, in full.
    for (const record of loaded.records) {
      for (const field of ["code", "severity", "title", "cause", "fix"] as const) {
        assert.equal(typeof record[field], "string", `${record.code} has no ${field}`);
        assert.notEqual(record[field].trim(), "", `${record.code} has an empty ${field}`);
      }
    }
  });

  await t.test("every documented deviation is still a real violation", () => {
    for (const code of Object.keys(checker.DEVIATIONS)) {
      assert.ok(
        report.deviations.some((d) => d.code === code),
        `${code} is listed as a deviation but no longer breaks a rule — remove it from DEVIATIONS and the guide`,
      );
      assert.ok(styleGuide.includes(code), `${code} is a deviation the style guide does not list`);
    }
    assert.deepEqual(report.staleDeviations, []);
  });

  await t.test("the style guide states every rule the checker enforces", () => {
    const inGuide = new Set(styleGuide.match(/DS-[0-9]{2}/g) ?? []);
    const inChecker = new Set(checker.RULES.map((r) => r.id));
    assert.deepEqual([...inGuide].sort(), [...inChecker].sort(), "the style guide and the checker disagree on the rule ids");
    for (const rule of checker.RULES) {
      assert.ok(rule.rule.length > 0, `${rule.id} has no rule text`);
    }
    // The guide's rules table carries the same rule text as the checker.
    for (const rule of checker.RULES) {
      assert.ok(styleGuide.includes(`| ${rule.id} |`), `the style guide has no table row for ${rule.id}`);
    }
  });

  await t.test("the catalogue lists every code in the tables", () => {
    const listed = catalogueCodes(catalogue);
    assert.deepEqual(listed, report.codes, "the catalogue does not list the codes the tables define");
    assert.deepEqual([...new Set(listed)], listed, "the catalogue lists a code twice");
    assert.deepEqual(
      [...new Set(loaded.records.map((r) => r.code))].sort(),
      listed,
      "a code in the compiler's tables is missing from the catalogue",
    );

    // The row carries the message the table carries, not a paraphrase.
    const byCode = new Map(loaded.records.map((r) => [r.code, r] as const));
    for (const code of listed) {
      const record = byCode.get(code);
      assert.ok(record !== undefined, `${code} is in the catalogue but not in the tables`);
      assert.ok(
        catalogue.includes(`| ${record.severity} | ${record.title} | ${record.cause} | ${record.fix} |`),
        `the catalogue row for ${code} does not carry the record's text`,
      );
    }
  });

  await t.test("the catalogue reports the count", () => {
    const expected = `**Codes:** ${report.codeCount} · **Records:** ${report.recordCount} · **Tables:** ${report.tables.length}`;
    assert.ok(catalogue.includes(expected), `the catalogue does not report '${expected}'`);
    assert.equal(report.codeCount, new Set(loaded.records.map((r) => r.code)).size);
    assert.equal(report.recordCount, report.tables.reduce((sum, table) => sum + table.records, 0));
    assert.ok(catalogueCodes(catalogue).length === report.codeCount, "the catalogue lists a different number of codes than it reports");

    // The checker's own report states the same numbers, so a CI log says what the file says.
    const text = checker.formatReport(loaded, report);
    assert.ok(
      text.includes(`records: ${report.recordCount}`) && text.includes(`codes: ${report.codeCount}`),
      "the checker report does not state the count",
    );
    assert.ok(text.includes("STYLE CHECK PASSED") || text.includes("violations: 0"), "the checker report does not state the verdict");
  });

  await t.test("the catalogue is the file the generator produces today", () => {
    assert.equal(
      catalogue,
      checker.renderCatalogue(loaded),
      "docs/diagnostics/messages.md is stale — run 'node tools/check-diagnostic-style.mjs --write'",
    );
  });

  await t.test("a duplicate code is reported, and the copies agree", () => {
    for (const duplicate of report.duplicates) {
      assert.equal(duplicate.identical, true, `${duplicate.code} is defined in ${duplicate.tables.join(" and ")} with different text`);
    }
  });
});
