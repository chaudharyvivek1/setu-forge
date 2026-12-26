/** GAP-6 acceptance test — the catalogue pages for the Zig E88xx records and the remaining
 * uncovered codes.
 *
 * The recorded gap (docs/diagnostics/families.md, "Gaps in this guide") was that the catalogue
 * covered E10xx–E40xx, E50xx, E60xx, E89xx, E9xxx and W10xx and stopped there: the Zig backend's
 * nine records (E88xx) had a table and no page. `tools/gen-diagnostic-catalogue-new.mjs` now
 * writes them. This test does not trust the generator or the guide: it reads the record table
 * again, reads the pages and the two hand-written pages, and checks that
 *
 *   - the nine Zig records have a page each, and the page is the record field for field;
 *   - `--check` is in sync with the code;
 *   - every count docs/diagnostics/families.md and docs/diagnostics/README.md state matches the
 *     folder it counts;
 *   - the `E`/`W` codes that any record table in dist/ defines and that still have no page are
 *     exactly the recorded residue — E2901, E2902, E2903, E4027 and E4032. Those five could not be
 *     published from this package: the two generators that own the E10xx/E20xx and E30xx/E40xx
 *     ranges have acceptance tests (tests/diagnostics/catalogue-e1-e2.test.ts,
 *     tests/diagnostics/catalogue-e3-e4.test.ts) that select the pages they pin by range —
 *     /^E[12]\d{3}\.md$/ matches E29xx, /^E[34]\d{3}$/ matches E4027 and E4032 — so a page for any
 *     of them breaks a test this package does not own. The set is pinned here so that it cannot
 *     grow unnoticed and so that the day those tests select their codes by table instead of by
 *     range, this test says so.
 *
 * GAP-15 closed that gap: the two tests now select the codes their own tables define,
 * `tools/gen-diagnostic-catalogue-new.mjs` writes the five pages, and the residue is empty. This
 * test keeps the sweep: a record table that grows a code with no page still fails here. The five
 * pages themselves are pinned by tests/docs/catalogue-remaining.test.ts.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ZIG_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/zig/diagnostics.js";

/** The compiled test runs from dist/tests/docs, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE_DIR = join(ROOT, "docs", "diagnostics");
const GUIDE = join(CATALOGUE_DIR, "families.md");
const README = join(CATALOGUE_DIR, "README.md");
const GENERATOR = join(ROOT, "tools", "gen-diagnostic-catalogue-new.mjs");

/** One record of a compiler table. `code` is optional: the code is the table key. */
interface RawRecord {
  readonly code?: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The five fields of a compiler record, in the order the page's JSON block prints them. */
interface Spec {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The record table GAP-6 adds, with the pass name and the source file the page prints. */
const TABLES: ReadonlyArray<{
  readonly pass: string;
  readonly source: string;
  readonly table: Readonly<Record<string, RawRecord>>;
}> = [
  { pass: "Zig emitter", source: "src/backend/zig/diagnostics.ts", table: ZIG_BACKEND_DIAGNOSTIC_RECORDS },
];

/** The range GAP-6 adds: E88xx, the Zig backend. */
const ADDED_RANGE = /^E88\d{2}$/;

/** Whether a code is one of the GAP-6 adds. */
function isAdded(code: string): boolean {
  return ADDED_RANGE.test(code);
}

/** The family label of a code, as the page's Family row prints it. */
const FAMILY_LABELS: Readonly<Record<string, string>> = {
  E88: "Zig backend errors (E88xx)",
};

/** The `E`/`W` codes a record table defines and no page exists for, as recorded in
 *  docs/diagnostics/families.md ("Gaps in this guide"). Empty since GAP-15 published the five
 *  records that were left (E2901, E2902, E2903, E4027, E4032) — see the file comment. */
const RECORDED_RESIDUE: readonly string[] = [];

/** The family section label of a code: `E8801` is in `E88xx`. */
function familyOf(code: string): string {
  return `${code.slice(0, 3)}xx`;
}

/** The nine Zig codes the gap closure adds, in order. */
const EXPECTED_CODES: readonly string[] = [
  "E8801",
  "E8802",
  "E8803",
  "E8804",
  "E8805",
  "E8806",
  "E8807",
  "E8808",
  "E8809",
];

/** Every Zig record, with the pass and source file its page prints. */
function addedRecords(): Map<string, { record: Spec; pass: string; source: string }> {
  const found = new Map<string, { record: Spec; pass: string; source: string }>();
  for (const { pass, source, table } of TABLES) {
    for (const [code, raw] of Object.entries(table)) {
      if (!isAdded(code)) continue;
      assert.equal(found.has(code), false, `${code} is defined by two of the GAP-6 tables`);
      found.set(code, {
        record: { code, severity: raw.severity, title: raw.title, cause: raw.cause, fix: raw.fix },
        pass,
        source,
      });
    }
  }
  return found;
}

/** Every catalogue page on disk: one `E`/`W` four-digit code per file. */
function catalogueCodes(): string[] {
  if (!existsSync(CATALOGUE_DIR)) return [];
  return readdirSync(CATALOGUE_DIR)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The catalogue pages of each family, by family label. */
function pagesByFamily(codes: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const code of codes) {
    const family = familyOf(code);
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  return counts;
}

/** The `| Key | value |` rows of a page's at-a-glance table. */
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

/** The body of the guide's section for a family, or undefined when it has none. */
function sectionFor(guide: string, family: string): string | undefined {
  return guide
    .split(/^## /m)
    .find((chunk) => chunk.startsWith(`${family} — `) || chunk.startsWith(`${family} `));
}

/** The data rows of the guide's "The families at a glance" table, as cells. */
function glanceRows(guide: string): string[][] {
  const at = guide.indexOf("## The families at a glance");
  if (at === -1) return [];
  const rows: string[][] = [];
  let started = false;
  for (const line of guide.slice(at).split("\n")) {
    if (line.startsWith("|")) {
      started = true;
      const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      if (/^[-: ]+$/.test(cells.join(""))) continue;
      rows.push(cells);
    } else if (started) {
      break;
    }
  }
  return rows.slice(1);
}

/** Run the generator with the arguments given, from the repository root. */
function runGenerator(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, [GENERATOR, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A child program that walks dist/src, imports every module that exports a `*RECORDS` table and
 *  prints the `E`/`W` four-digit codes those tables define. Run out of process so that a module
 *  with a side effect cannot write into this test's TAP output. */
const SWEEP = `
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (name.endsWith(".js")) out.push(path);
  }
  return out;
}
const codes = new Set();
let tables = 0;
for (const file of walk(process.argv[1], [])) {
  if (!/export const [A-Z0-9_]*RECORDS/.test(readFileSync(file, "utf8"))) continue;
  const mod = await import(pathToFileURL(resolve(file)).href);
  for (const [key, value] of Object.entries(mod)) {
    if (!/RECORDS/i.test(key) || value === null || typeof value !== "object") continue;
    tables += 1;
    const list = Array.isArray(value) ? value.map((r) => r && (r.code ?? r.id)) : Object.keys(value);
    for (const code of list) if (typeof code === "string" && /^[EW]\\d{4}$/.test(code)) codes.add(code);
  }
}
console.log(JSON.stringify({ tables, codes: [...codes].sort() }));
`;

test("diagnostics: Zig and the remaining catalogue pages", () => {
  assert.ok(existsSync(CATALOGUE_DIR), "docs/diagnostics must exist");
  assert.ok(existsSync(GUIDE), "docs/diagnostics/families.md must exist");
  assert.ok(existsSync(README), "docs/diagnostics/README.md must exist");
  assert.ok(existsSync(GENERATOR), "tools/gen-diagnostic-catalogue-new.mjs must exist");

  const records = addedRecords();
  assert.deepEqual(
    [...records.keys()].sort(),
    [...EXPECTED_CODES],
    "the Zig table defines exactly the nine codes the gap closure adds",
  );

  // ---- 1. Every added record has a page, and the page is the record ----------------------------
  for (const [code, { record, pass, source }] of records) {
    const path = join(CATALOGUE_DIR, `${code}.md`);
    assert.ok(existsSync(path), `docs/diagnostics/${code}.md must exist`);
    const markdown = readFileSync(path, "utf8");

    assert.ok(markdown.includes(`# ${code} - ${record.title}`), `${code}: the heading is the record's title`);
    assert.ok(markdown.includes(`## Cause\n\n${record.cause}\n`), `${code}: the Cause section is the record's cause`);
    assert.ok(markdown.includes(`## Fix\n\n${record.fix}\n`), `${code}: the Fix section is the record's fix`);

    const block = recordBlock(markdown);
    assert.ok(block !== undefined, `${code}: the page has a Compiler record block`);
    assert.deepEqual(
      block,
      { code, severity: record.severity, title: record.title, cause: record.cause, fix: record.fix },
      `${code}: the page's record equals the code's record`,
    );

    const rows = glance(markdown);
    assert.equal(rows.get("Code"), code, `${code}: Code row`);
    assert.equal(rows.get("Severity"), record.severity, `${code}: Severity row`);
    assert.equal(rows.get("Title"), record.title, `${code}: Title row`);
    assert.equal(rows.get("Family"), FAMILY_LABELS[code.slice(0, 3)], `${code}: Family row`);
    assert.equal(rows.get("Pass"), pass, `${code}: Pass row`);
    assert.equal(rows.get("Implemented"), "yes", `${code}: Implemented row`);
    assert.match(markdown, new RegExp(`^Record table: \`${source}\`\\.$`, "m"), `${code}: the page names its record table`);
  }

  // ---- 2. The pages on disk are in sync with the code ------------------------------------------
  const check = runGenerator(["--check"]);
  assert.equal(check.status, 0, `--check passes on the committed pages (stderr: ${check.stderr})`);
  const inSync = /pages in sync: (\d+) of (\d+)/.exec(check.stdout);
  assert.notEqual(inSync, null, "--check reports the pages in sync");
  const [inSyncCount, totalCount] = [Number(inSync?.[1]), Number(inSync?.[2])];
  assert.equal(inSyncCount, totalCount, "every page the generator owns is in sync");
  assert.ok(totalCount >= EXPECTED_CODES.length, "the generator owns at least the fourteen GAP-6 pages");

  // ---- 3. The stated counts match the folder ---------------------------------------------------
  const codes = catalogueCodes();
  const counts = pagesByFamily(codes);
  const guide = readFileSync(GUIDE, "utf8");
  const readme = readFileSync(README, "utf8");

  // The family sections: `**Pages:** N` and the section heading's own family.
  for (const [family, count] of counts) {
    const section = sectionFor(guide, family);
    assert.notEqual(section, undefined, `families.md has a section for ${family}`);
    assert.ok(
      (section as string).includes(`**Pages:** ${count}`),
      `the ${family} section states its catalogue page count (${count})`,
    );
  }
  assert.ok(counts.has("E88xx"), "docs/diagnostics holds the E88xx pages");
  assert.equal(counts.get("E88xx"), 9, "docs/diagnostics holds nine E88xx pages");

  // The "families at a glance" table: its Catalogue pages column, row by row.
  const rows = glanceRows(guide);
  assert.ok(rows.length >= 15, "families.md has a families-at-a-glance table");
  const seen = new Set<string>();
  for (const cells of rows) {
    const family = /([EW]\d\dxx)/.exec(cells[0] ?? "")?.[1];
    if (family === undefined) continue;
    seen.add(family);
    assert.equal(
      cells[3],
      String(counts.get(family) ?? 0),
      `the at-a-glance ${family} row states its catalogue page count`,
    );
  }
  assert.ok(seen.has("E88xx"), "the at-a-glance table has an E88xx row");

  // The folder index's breakdown and total.
  const breakdown = /\(((?:[EW]\d\dxx\s+\d+)(?:,\s*[EW]\d\dxx\s+\d+)*)\)/.exec(readme);
  assert.notEqual(breakdown, null, "README.md states the per-family breakdown");
  const stated = new Map<string, number>();
  for (const pair of (breakdown?.[1] ?? "").split(/,\s*/)) {
    const [family, n] = pair.trim().split(/\s+/);
    if (family === undefined || n === undefined) continue;
    stated.set(family, Number(n));
  }
  assert.deepEqual(
    [...stated.entries()].sort(),
    [...counts.entries()].sort(),
    "README.md's breakdown is the folder's pages, family by family",
  );
  for (const page of [GUIDE, README]) {
    const today = /(\d+)\s+pages\s+today/.exec(readFileSync(page, "utf8"));
    assert.notEqual(today, null, `${page} states the catalogue total`);
    assert.equal(Number(today?.[1]), codes.length, `${page} states the catalogue total (${codes.length})`);
  }
  // 495 after AUDIT-P2: the 310 record pages plus the 185 pages for the plan codes no compiler
  // record defines (tests/docs/catalogue-plan-codes.test.ts). Minimal edit to a pinned total.
  assert.equal(
    codes.length,
    495,
    "the catalogue holds 495 code pages: 310 record pages and 185 plan-only pages (AUDIT-P2)",
  );
  assert.ok(totalCount <= codes.length, "the generator owns no more pages than the folder holds");

  // ---- 4. No `E`/`W` code of any record table is left without a page, bar the recorded five -----
  const sweep = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", SWEEP, join(ROOT, "dist", "src")],
    { encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(sweep.status, 0, `the record-table sweep runs (stderr: ${sweep.stderr})`);
  const swept = JSON.parse(sweep.stdout.trim()) as { tables: number; codes: string[] };
  assert.ok(swept.tables >= 40, `the sweep read the compiler's record tables (${swept.tables})`);
  const pageSet = new Set(codes);
  const uncovered = swept.codes.filter((code) => !pageSet.has(code));
  assert.deepEqual(
    uncovered,
    [...RECORDED_RESIDUE],
    "the E/W codes a record table defines and no page exists for are the five recorded in families.md",
  );
  for (const code of [...EXPECTED_CODES, ...RECORDED_RESIDUE]) {
    assert.ok(swept.codes.includes(code), `${code} is still defined by a record table`);
  }
  assert.ok(
    guide.includes("The five records that had no page were published by GAP-15."),
    "families.md records that GAP-15 published the five records the catalogue did not cover",
  );
  assert.equal(
    guide.includes("Five records still have no page"),
    false,
    "families.md no longer records five records as unpublished",
  );
});
