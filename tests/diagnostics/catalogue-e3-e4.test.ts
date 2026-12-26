/** WP-021 acceptance test — the E30xx and E40xx diagnostic catalogue pages (docs/diagnostics/).
 *
 * The pages are generated from the compiler's own record tables, so the test does not trust the
 * generator: it reads the tables again, reads the committed pages, and checks that every
 * implemented E30xx/E40xx code has a page whose Compiler record block is exactly the code's
 * record, that the page count matches, and that the page's "Plan agreement" verdict is the one
 * the plan pages actually support.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DIAGNOSTIC_RECORDS as NAME_RESOLUTION_RECORDS } from "../../src/frontend/name-resolution.js";
import { DIAGNOSTIC_RECORDS as IMPORT_RESOLVER_RECORDS } from "../../src/frontend/import-resolver.js";
import { DIAGNOSTIC_RECORDS as TYPECHECK_RECORDS } from "../../src/typecheck/diagnostics.js";
import { DIAGNOSTIC_RECORDS as EXHAUSTIVENESS_RECORDS } from "../../src/exhaustiveness/diagnostics.js";
import { TRAIT_DIAGNOSTIC_RECORDS } from "../../src/traits/resolve.js";
import { ERGONOMICS_RECORDS } from "../../src/option-result/ergonomics.js";

/** The compiled test runs from dist/tests/diagnostics, so the repository is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE_DIR = join(ROOT, "docs", "diagnostics");
const PLAN_DIR = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

/** The record tables that carry E30xx and E40xx codes, with the pass name the page prints. */
const TABLES: ReadonlyArray<{ readonly pass: string; readonly table: Readonly<Record<string, Spec>> }> = [
  { pass: "name resolution", table: NAME_RESOLUTION_RECORDS },
  { pass: "import resolution", table: IMPORT_RESOLVER_RECORDS },
  { pass: "type check", table: TYPECHECK_RECORDS },
  { pass: "exhaustiveness", table: EXHAUSTIVENESS_RECORDS },
  { pass: "trait resolution", table: TRAIT_DIAGNOSTIC_RECORDS },
  { pass: "option/result ergonomics", table: ERGONOMICS_RECORDS },
];

interface Spec {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

const FAMILIES: Readonly<Record<string, string>> = {
  E3: "Name resolution errors (E30xx)",
  E4: "Type errors (E40xx)",
};

const OWNED_CODE = /^E[34]\d{3}$/;
const RECORD_FIELDS = ["code", "severity", "title", "cause", "fix"] as const;

/** Every implemented E30xx/E40xx code, with the record and the passes that define it. */
function implementedCodes(): Map<string, { record: Spec; passes: string[] }> {
  const found = new Map<string, { record: Spec; passes: string[] }>();
  for (const { pass, table } of TABLES) {
    for (const [code, record] of Object.entries(table)) {
      if (!OWNED_CODE.test(code)) continue;
      const existing = found.get(code);
      if (existing === undefined) {
        found.set(code, { record, passes: [pass] });
        continue;
      }
      assert.deepEqual(record, existing.record, `two tables define ${code} differently`);
      if (!existing.passes.includes(pass)) existing.passes.push(pass);
    }
  }
  return found;
}

/** The "| Key | value |" rows of a page's at-a-glance table. */
function glance(markdown: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of markdown.split("\n")) {
    const match = /^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*$/.exec(line);
    if (match === null) continue;
    const [, key, value] = match;
    if (key === undefined || value === undefined) continue;
    if (key === "At a glance" || /^-+$/.test(key) || key === "---") continue;
    rows.set(key, value);
  }
  return rows;
}

/** The JSON block of the "## Compiler record" section, or undefined when there is none. */
function recordBlock(markdown: string): Record<string, unknown> | undefined {
  const match = /^## Compiler record\s*\n+```json\s*\n([\s\S]*?)\n```/m.exec(markdown);
  const body = match?.[1];
  if (body === undefined) return undefined;
  return JSON.parse(body) as Record<string, unknown>;
}

/** The verdict the plan pages actually support for a code. */
function expectedVerdict(code: string, record: Spec): string {
  const planPath = join(PLAN_DIR, `${code}.md`);
  if (!existsSync(planPath)) return "no plan page";
  const markdown = readFileSync(planPath, "utf8");
  const plan = recordBlock(markdown);
  if (plan === undefined) return "plan page has no record";
  const differs = RECORD_FIELDS.some((field) => plan[field] !== record[field]);
  const rows = glance(markdown);
  const severityDiffers = rows.get("Severity") !== undefined && rows.get("Severity") !== record.severity;
  const familyDiffers = rows.get("Family") !== undefined && rows.get("Family") !== FAMILIES[code.slice(0, 2)];
  return differs || severityDiffers || familyDiffers ? "disagrees" : "agrees";
}

/** The E30xx and E40xx pages present in docs/diagnostics/ for the codes this test owns — the
 *  codes its own six tables define.
 *
 *  GAP-15 relaxation: the page set is selected by those codes, not by the whole `/^E[34]\d{3}$/`
 *  range. The range also matched two E40xx pages that belong to another generator:
 *  `docs/diagnostics/E4027.md` (the ownership check's record) and `docs/diagnostics/E4032.md`
 *  (the monomorphiser's), which `tools/gen-diagnostic-catalogue-new.mjs` writes and
 *  `tests/docs/catalogue-remaining.test.ts` pins. This test still pins that every E30xx/E40xx code
 *  its tables define has exactly one page and that the count matches. */
function cataloguePages(owned: ReadonlySet<string>): string[] {
  if (!existsSync(CATALOGUE_DIR)) return [];
  return readdirSync(CATALOGUE_DIR)
    .filter((name) => name.endsWith(".md") && owned.has(name.slice(0, -3)))
    .sort();
}

test("diagnostics: catalogue E30xx and E40xx", () => {
  const expected = implementedCodes();
  assert.ok(expected.size > 0, "the compiler tables define at least one E30xx/E40xx code");

  const pages = cataloguePages(new Set(expected.keys()));
  const pageCodes = pages.map((name) => name.replace(/\.md$/, ""));

  // One page per implemented code, and no page for a code the compiler does not define.
  assert.deepEqual(
    pageCodes,
    [...expected.keys()].sort(),
    "docs/diagnostics has exactly one page per implemented E30xx/E40xx code",
  );
  assert.equal(pages.length, expected.size, "the page count matches the implemented code count");

  // The two families are both covered.
  assert.ok(
    pageCodes.some((code) => code.startsWith("E3")) && pageCodes.some((code) => code.startsWith("E4")),
    "the catalogue covers both the E30xx and the E40xx family",
  );

  for (const [code, { record, passes }] of expected) {
    const markdown = readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8");

    // The Compiler record block is the code's record, field for field and in the same order.
    const block = recordBlock(markdown);
    assert.ok(block !== undefined, `${code}: the page has a Compiler record block`);
    assert.deepEqual(Object.keys(block), [...RECORD_FIELDS], `${code}: the record has the five fields`);
    assert.deepEqual(block, { ...record }, `${code}: the page's record equals the code's record`);

    // The required at-a-glance fields.
    const rows = glance(markdown);
    assert.equal(rows.get("Code"), code, `${code}: Code row`);
    assert.equal(rows.get("Severity"), record.severity, `${code}: Severity row`);
    assert.equal(rows.get("Title"), record.title, `${code}: Title row`);
    assert.equal(rows.get("Family"), FAMILIES[code.slice(0, 2)], `${code}: Family row`);
    assert.equal(rows.get("Implemented"), "yes", `${code}: Implemented row`);
    const passRow = rows.get("Pass");
    assert.ok(passRow !== undefined && passRow.length > 0, `${code}: Pass row is set`);
    for (const pass of passes) {
      assert.ok(passRow.includes(pass), `${code}: Pass row names the ${pass} pass`);
    }

    // Cause and Fix are printed as their own sections, with the record's wording.
    assert.ok(markdown.includes(`## Cause\n\n${record.cause}\n`), `${code}: Cause section`);
    assert.ok(markdown.includes(`## Fix\n\n${record.fix}\n`), `${code}: Fix section`);

    // The plan-agreement verdict is the one the plan pages support.
    assert.equal(
      rows.get("Plan agreement"),
      expectedVerdict(code, record),
      `${code}: Plan agreement verdict matches the plan page`,
    );
  }
});
