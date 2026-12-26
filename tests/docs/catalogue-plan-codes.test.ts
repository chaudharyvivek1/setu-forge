/** AUDIT-P2 acceptance test — every code the plan defines has a catalogue page.
 *
 * The recorded gap (docs/audit/REPOSITORY_AUDIT.md §4, finding P2: "185 plan codes have no
 * catalogue page") was that the plan's own catalogue, docs/setu-plan/02-compiler/diagnostics
 * (320 pages), names codes no compiler record table defines — the whole E41xx range, the E70xx
 * module family, the E80xx backend family and parts of E30xx, E40xx, E50xx, E60xx, E90xx and
 * W10xx — and none of them had a page in docs/diagnostics. A reader handed one of those codes
 * found nothing.
 *
 * `tools/gen-diagnostic-catalogue-new.mjs` now writes one page for each of them, from the plan
 * page, marked **Not implemented in this compiler.** This test does not trust the generator or
 * the guide: it reads the plan's catalogue folder, reads the pages and checks that
 *
 *   - every page of the plan's catalogue (INDEX.md excluded) has a docs/diagnostics/<CODE>.md;
 *   - a page for a code no compiler record defines says so at the top and in its at-a-glance
 *     table, carries no "Compiler record" block, and prints the plan page's title, cause, fix and
 *     family;
 *   - a page for a code the compiler does define says `Implemented | yes` and is not marked
 *     not-implemented;
 *   - the generator's `--check` is in sync with the pages on disk, and the plan-only pages are in
 *     its scope;
 *   - the page total docs/diagnostics states is the folder's, and the plan-only count is the
 *     plan's codes minus the compiler's.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** The compiled test runs from dist/tests/docs, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE_DIR = join(ROOT, "docs", "diagnostics");
const PLAN_DIR = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");
const README = join(CATALOGUE_DIR, "README.md");
const GENERATOR = join(ROOT, "tools", "gen-diagnostic-catalogue-new.mjs");

/** The statement a page carries when the compiler defines no record for its code. */
const NOT_IMPLEMENTED = "**Not implemented in this compiler.**";

/** The five fields of a plan page's record, in the order the JSON block prints them. */
const FIELDS = ["code", "severity", "title", "cause", "fix"] as const;

/** One record of a plan page, as its "## Compiler record" block carries it. */
interface PlanRecord {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The `E`/`W` four-digit codes the plan's catalogue defines: one page per code, INDEX excluded. */
function planCodes(): string[] {
  return readdirSync(PLAN_DIR)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The catalogue pages on disk, as codes: one `E`/`W` four-digit code per file. */
function catalogueCodes(): string[] {
  if (!existsSync(CATALOGUE_DIR)) return [];
  return readdirSync(CATALOGUE_DIR)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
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

/** The JSON block of a page's "## Compiler record" section, or undefined when there is none. */
function recordBlock(markdown: string): Record<string, unknown> | undefined {
  const match = /^## Compiler record\s*\n+```json\s*\n([\s\S]*?)\n```/m.exec(markdown);
  const body = match?.[1];
  if (body === undefined) return undefined;
  return JSON.parse(body) as Record<string, unknown>;
}

/** The plan page's record, or undefined when the plan page carries none. */
function planRecord(code: string): PlanRecord | undefined {
  const markdown = readFileSync(join(PLAN_DIR, `${code}.md`), "utf8");
  const block = recordBlock(markdown);
  if (block === undefined) return undefined;
  return block as unknown as PlanRecord;
}

/** The value of a "| Field | value |" row of a plan page's at-a-glance table, or undefined. */
function planField(code: string, field: string): string | undefined {
  const markdown = readFileSync(join(PLAN_DIR, `${code}.md`), "utf8");
  const match = new RegExp(`^\\|\\s*${field}\\s*\\|\\s*(.*?)\\s*\\|\\s*$`, "m").exec(markdown);
  return match?.[1];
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

test("diagnostics: every plan code has a catalogue page", () => {
  assert.ok(existsSync(CATALOGUE_DIR), "docs/diagnostics must exist");
  assert.ok(existsSync(PLAN_DIR), "the plan's diagnostic catalogue must exist");
  assert.ok(existsSync(GENERATOR), "tools/gen-diagnostic-catalogue-new.mjs must exist");

  const plan = planCodes();
  assert.ok(plan.length > 0, "the plan's catalogue defines at least one code");

  // ---- 1. Every code the plan defines has a page here -----------------------------------------
  const pages = catalogueCodes();
  const pageSet = new Set(pages);
  const missing = plan.filter((code) => !pageSet.has(code));
  assert.deepEqual(
    missing,
    [],
    "every code the plan's diagnostic catalogue defines has a page in docs/diagnostics",
  );

  // The pages split into the codes a compiler record defines and the codes only the plan defines.
  // The at-a-glance `Implemented` row is the split: a page the compiler has no record for says
  // `no`. (The E10xx/E20xx generator writes the same kind of page for its own range, in its own
  // wording, so the split is read from the row and not from any one sentence.)
  const planOnly: string[] = [];
  const implemented: string[] = [];
  for (const code of plan) {
    const markdown = readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8");
    if (glance(markdown).get("Implemented") === "no") planOnly.push(code);
    else implemented.push(code);
  }
  assert.ok(planOnly.length > 0, "the plan names codes the compiler does not define yet");
  assert.ok(implemented.length > 0, "the plan names codes the compiler does define");

  // The pages this package writes for those codes carry the statement at the top.
  const written = planOnly.filter((code) =>
    readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8").includes(NOT_IMPLEMENTED),
  );
  assert.ok(
    written.length > 0,
    "the plan-only pages written by tools/gen-diagnostic-catalogue-new.mjs are marked not implemented",
  );

  // ---- 2. A plan-only page is marked not implemented, and is the plan page's record -----------
  for (const code of planOnly) {
    const markdown = readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8");
    const record = planRecord(code);

    assert.ok(
      markdown.includes(`# ${code} - ${record?.title ?? ""}`),
      `${code}: the heading is the plan page's title`,
    );
    if (markdown.includes(NOT_IMPLEMENTED)) {
      assert.ok(
        /^> \*\*Not implemented in this compiler\.\*\*/m.test(markdown),
        `${code}: the page says at the top that the compiler does not implement it`,
      );
    }

    const rows = glance(markdown);
    assert.equal(rows.get("Code"), code, `${code}: Code row`);
    assert.equal(rows.get("Implemented"), "no", `${code}: Implemented row is "no"`);
    assert.equal(rows.get("Title"), record?.title, `${code}: Title row is the plan's title`);
    assert.equal(rows.get("Severity"), record?.severity, `${code}: Severity row is the plan's`);
    assert.equal(
      rows.get("Family"),
      planField(code, "Family"),
      `${code}: Family row is the plan page's family`,
    );
    if (markdown.includes(NOT_IMPLEMENTED)) {
      // A page this package writes names no compiler pass for a code none reports. The pages the
      // E10xx/E20xx generator writes for its own range name the pass that will report them.
      assert.ok(
        (rows.get("Pass") ?? "").includes("no compiler pass"),
        `${code}: the Pass row names no compiler pass`,
      );
    }

    assert.ok(
      markdown.includes(`## Cause\n\n${record?.cause ?? ""}\n`),
      `${code}: the Cause section is the plan page's cause`,
    );
    assert.ok(
      markdown.includes(`## Fix\n\n${record?.fix ?? ""}\n`),
      `${code}: the Fix section is the plan page's fix`,
    );

    // No compiler record exists, so the page carries no Compiler record block — only the plan's.
    assert.equal(
      recordBlock(markdown),
      undefined,
      `${code}: a plan-only page has no Compiler record block`,
    );
    const planBlock = /^## Plan record\s*\n+```json\s*\n([\s\S]*?)\n```/m.exec(markdown);
    assert.notEqual(planBlock, null, `${code}: the page prints the plan's own record`);
    const printed = JSON.parse(planBlock?.[1] ?? "{}") as Record<string, unknown>;
    assert.deepEqual(Object.keys(printed), [...FIELDS], `${code}: the plan record has five fields`);
    assert.deepEqual(
      printed,
      {
        code: record?.code,
        severity: record?.severity,
        title: record?.title,
        cause: record?.cause,
        fix: record?.fix,
      },
      `${code}: the plan record block is the plan page's record`,
    );

    if (markdown.includes(NOT_IMPLEMENTED)) {
      assert.ok(
        markdown.includes(`../setu-plan/02-compiler/diagnostics/${code}.md`),
        `${code}: the page links the plan page it was read from`,
      );
    }
  }

  // ---- 3. A page for a code the compiler defines is not marked not implemented ----------------
  for (const code of implemented) {
    const markdown = readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8");
    assert.equal(
      markdown.includes(NOT_IMPLEMENTED),
      false,
      `${code}: a code the compiler defines is not marked not implemented`,
    );
    const rows = glance(markdown);
    assert.equal(rows.get("Implemented"), "yes", `${code}: Implemented row is "yes"`);
    assert.notEqual(recordBlock(markdown), undefined, `${code}: the page has a Compiler record block`);
  }

  // ---- 4. The generator's --check is in sync, and the plan-only pages are in its scope --------
  const check = runGenerator(["--check"]);
  assert.equal(check.status, 0, `--check passes on the committed pages (stderr: ${check.stderr})`);
  const inSync = /pages in sync: (\d+) of (\d+)/.exec(check.stdout);
  assert.notEqual(inSync, null, "--check reports the record pages in sync");
  assert.equal(Number(inSync?.[1]), Number(inSync?.[2]), "every record page the generator owns is in sync");

  const planOnlySync = /plan-only pages in sync: (\d+) of (\d+)/.exec(check.stdout);
  assert.notEqual(planOnlySync, null, "--check reports the plan-only pages in sync");
  assert.equal(
    Number(planOnlySync?.[1]),
    Number(planOnlySync?.[2]),
    "every plan-only page is in sync with the plan page it is written from",
  );
  assert.equal(
    Number(planOnlySync?.[2]),
    written.length,
    `the generator owns a plan-only page for every plan code no compiler record defines (${written.length})`,
  );
  assert.ok(check.stdout.includes("plan disagreements: 0"), "no catalogue page disagrees with its plan page");
  assert.ok(
    check.stdout.includes("orphan pages: 0"),
    "no page in docs/diagnostics is an orphan of the generator's tables",
  );

  // ---- 5. The stated totals are the folder's -----------------------------------------------
  const readme = readFileSync(README, "utf8");
  const today = /(\d+) pages today/.exec(readme);
  assert.notEqual(today, null, "README.md states the catalogue total");
  assert.equal(Number(today?.[1]), pages.length, `README.md states the catalogue total (${pages.length})`);
  assert.ok(
    pages.length >= plan.length,
    `docs/diagnostics holds at least one page per plan code (${pages.length} >= ${plan.length})`,
  );
});
