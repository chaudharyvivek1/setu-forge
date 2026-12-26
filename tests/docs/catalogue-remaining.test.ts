/** GAP-15 acceptance test — the codes the registered tables define that still had no page.
 *
 * The recorded gap (docs/diagnostics/families.md, "Gaps in this guide"; ops/runs/gap-closure-4.md)
 * was five records the compiler defines and the catalogue did not carry: the three E29xx codes of
 * the CST-to-AST and HIR lowering (`src/frontend/cst-to-ast.ts`, `src/hir/lower.ts`) and E4027 /
 * E4032 (`src/ownership/check.ts`, `src/mono/diagnostics.ts`). GAP-3 and GAP-6 left them out
 * because the two tests that own the E10xx/E20xx and E30xx/E40xx ranges pinned their pages by
 * range; GAP-15 relaxed those two tests to select the codes their own tables define, and
 * `tools/gen-diagnostic-catalogue-new.mjs` now writes the five pages.
 *
 * This test does not trust the generator or the guide. It reads the tables the style checker
 * registers (tools/check-diagnostic-style.mjs, TABLE_SOURCES — the 40 tables messages.md is built
 * from), reads the pages, and checks that
 *
 *   - every `E`/`W` four-digit code a registered table defines has a page in docs/diagnostics;
 *   - the five codes this package adds have a page whose Compiler record block is the code's
 *     record field for field;
 *   - the generator's `--check` is in sync with the pages on disk;
 *   - the guide no longer records the five as unpublished.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The compiled test runs from dist/tests/docs, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE_DIR = join(ROOT, "docs", "diagnostics");
const GUIDE = join(CATALOGUE_DIR, "families.md");
const GENERATOR = join(ROOT, "tools", "gen-diagnostic-catalogue-new.mjs");
const STYLE_TOOL = join(ROOT, "tools", "check-diagnostic-style.mjs");

/** The five codes GAP-15 adds, in order. */
const ADDED_CODES: readonly string[] = ["E2901", "E2902", "E2903", "E4027", "E4032"];

/** One record of a compiler table, as the page's Compiler record block carries it. */
interface Spec {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The record fields of a page, in the order the JSON block prints them. */
const FIELDS = ["code", "severity", "title", "cause", "fix"] as const;

/** A child program that imports the style checker's registered tables and prints their codes and
 *  records as JSON. Run out of process so a module with a side effect cannot write into this
 *  test's TAP output. */
const SWEEP = `
const style = await import(process.argv[1]);
const loaded = await style.loadDiagnosticTables();
const records = {};
for (const record of loaded.records) {
  if (typeof record.key !== "string" || !/^[EW]\\d{4}$/.test(record.key)) continue;
  records[record.key] = {
    code: record.key,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
  };
}
console.log(JSON.stringify({ tables: loaded.tables.length, records }));
`;

/** The `E`/`W` four-digit codes the registered tables define, with their records. */
function registeredRecords(): { tables: number; records: Map<string, Spec> } {
  const sweep = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", SWEEP, pathToFileURL(STYLE_TOOL).href],
    { encoding: "utf8", timeout: 120_000, cwd: ROOT },
  );
  assert.equal(sweep.status, 0, `the registered-table sweep runs (stderr: ${sweep.stderr})`);
  const parsed = JSON.parse(sweep.stdout.trim()) as {
    tables: number;
    records: Record<string, Spec>;
  };
  return { tables: parsed.tables, records: new Map(Object.entries(parsed.records)) };
}

/** Every catalogue page on disk: one `E`/`W` four-digit code per file. */
function catalogueCodes(): string[] {
  if (!existsSync(CATALOGUE_DIR)) return [];
  return readdirSync(CATALOGUE_DIR)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The JSON block of a page's "## Compiler record" section, or undefined when there is none. */
function recordBlock(markdown: string): Record<string, unknown> | undefined {
  const match = /^## Compiler record\s*\n+```json\s*\n([\s\S]*?)\n```/m.exec(markdown);
  const body = match?.[1];
  if (body === undefined) return undefined;
  return JSON.parse(body) as Record<string, unknown>;
}

test("diagnostics: the remaining codes have catalogue pages", () => {
  assert.ok(existsSync(CATALOGUE_DIR), "docs/diagnostics must exist");
  assert.ok(existsSync(GUIDE), "docs/diagnostics/families.md must exist");
  assert.ok(existsSync(GENERATOR), "tools/gen-diagnostic-catalogue-new.mjs must exist");
  assert.ok(existsSync(STYLE_TOOL), "tools/check-diagnostic-style.mjs must exist");

  const { tables, records } = registeredRecords();
  assert.ok(tables >= 40, `the style checker registers the compiler's tables (${tables})`);
  assert.ok(records.size > 0, "the registered tables define at least one E/W code");

  // ---- 1. Every code a registered table defines has a page ------------------------------------
  const pages = catalogueCodes();
  const pageSet = new Set(pages);
  const uncovered = [...records.keys()].filter((code) => !pageSet.has(code)).sort();
  assert.deepEqual(
    uncovered,
    [],
    "every E/W code the registered diagnostic tables define has a page in docs/diagnostics",
  );

  // ---- 2. The five GAP-15 codes have a page that is their record ------------------------------
  for (const code of ADDED_CODES) {
    const record = records.get(code);
    assert.notEqual(record, undefined, `${code} is defined by a registered record table`);
    const spec = record as Spec;
    const path = join(CATALOGUE_DIR, `${code}.md`);
    assert.ok(existsSync(path), `docs/diagnostics/${code}.md must exist`);
    const markdown = readFileSync(path, "utf8");

    assert.ok(
      markdown.includes(`# ${code} - ${spec.title}`),
      `${code}: the heading is the record's title`,
    );
    assert.ok(markdown.includes(`## Cause\n\n${spec.cause}\n`), `${code}: the Cause section`);
    assert.ok(markdown.includes(`## Fix\n\n${spec.fix}\n`), `${code}: the Fix section`);

    const block = recordBlock(markdown);
    assert.ok(block !== undefined, `${code}: the page has a Compiler record block`);
    assert.deepEqual(Object.keys(block), [...FIELDS], `${code}: the record has the five fields`);
    assert.deepEqual(
      block,
      {
        code: spec.code,
        severity: spec.severity,
        title: spec.title,
        cause: spec.cause,
        fix: spec.fix,
      },
      `${code}: the page's record equals the code's record`,
    );
  }

  // ---- 3. The generator's --check is in sync with the pages on disk ---------------------------
  const check = spawnSync(process.execPath, [GENERATOR, "--check"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(check.status, 0, `--check passes on the committed pages (stderr: ${check.stderr})`);
  const inSync = /pages in sync: (\d+) of (\d+)/.exec(check.stdout);
  assert.notEqual(inSync, null, "--check reports the pages in sync");
  assert.equal(
    Number(inSync?.[1]),
    Number(inSync?.[2]),
    "every page the generator owns is in sync with the compiler's records",
  );
  assert.ok(
    Number(inSync?.[2]) >= 198,
    "the generator owns the GAP-3, GAP-6 and GAP-15 pages (198 today)",
  );
  assert.ok(
    check.stdout.includes("plan disagreements: 0"),
    "no catalogue page disagrees with its plan page",
  );

  // ---- 4. The guide no longer records the five as unpublished --------------------------------
  const guide = readFileSync(GUIDE, "utf8");
  assert.equal(
    guide.includes("Five records still have no page"),
    false,
    "families.md no longer records the five records as unpublished",
  );
  for (const code of ADDED_CODES) {
    assert.ok(guide.includes(code), `families.md names ${code} now that it has a page`);
  }
});
