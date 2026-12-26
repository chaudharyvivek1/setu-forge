/** GAP-3 acceptance test — the catalogue pages for the newer diagnostic families.
 *
 * The recorded gap (ops/runs/final-report.md) was that the families added after E40xx — the effect
 * and contract codes (E50xx), ownership and concurrency (E60xx), the backend emitters (E89xx), the
 * agent primitives and the ten language backends (E9xxx) and the warnings (W10xx) — had records in
 * the compiler's tables and no page in docs/diagnostics. `tools/gen-diagnostic-catalogue-new.mjs`
 * closes it. This test does not trust the generator: it reads the record tables again, runs the
 * generator into a scratch directory, and checks that
 *
 *   - the generator writes one page per record of the new families, and writes nothing else;
 *   - the pages on disk are in sync with the code (`--check` exits 0);
 *   - a record's title, cause and fix appear on its page, and the page's Compiler record block is
 *     the code's record field for field;
 *   - every new family that has pages states the count in docs/diagnostics/families.md.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DIAGNOSTIC_RECORDS as EFFECT_CHECK_RECORDS } from "../../src/effects/check.js";
import { CAPABILITY_DIAGNOSTIC_RECORDS as EFFECT_CAPABILITY_RECORDS } from "../../src/effects/capabilities.js";
import { DIAGNOSTIC_RECORDS as CONTRACTS_RECORDS } from "../../src/contracts/check.js";
import { HANDLER_DIAGNOSTIC_RECORDS } from "../../src/handlers/lower.js";
import { DIAGNOSTIC_RECORDS as OWNERSHIP_RECORDS } from "../../src/ownership/check.js";
import { DIAGNOSTIC_RECORDS as CONCURRENCY_RECORDS } from "../../src/concurrency/check.js";
import { JS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/js/emit.js";
import { WASM_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/wasm/diagnostics.js";
import { TS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/ts/diagnostics.js";
import { DART_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/dart/diagnostics.js";
import { PY_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/py/emit.js";
import { JAVA_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/java/emit.js";
import { GO_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/go/emit.js";
import { AGENT_DIAGNOSTIC_RECORDS } from "../../src/agents/check.js";
import { PROMPT_DIAGNOSTIC_RECORDS } from "../../src/agents/prompt.js";
import { TASK_LOWER_DIAGNOSTIC_RECORDS } from "../../src/tasks/lower.js";
import { RUST_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/rust/diagnostics.js";
import { CS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/cs/diagnostics.js";
import { CPP_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/cpp/diagnostics.js";
import { SWIFT_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/swift/diagnostics.js";
import { KOTLIN_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/kotlin/diagnostics.js";
import { SQL_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/sql/diagnostics.js";
import { PHP_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/php/diagnostics.js";
import { RUBY_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/ruby/diagnostics.js";
import { LUA_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/lua/diagnostics.js";
import { CLOSURE_DIAGNOSTIC_RECORDS } from "../../src/closures/convert.js";
import { DUPLICATE_DIAGNOSTIC_RECORDS } from "../../src/duplicates/check.js";
import { DEPRECATION_DIAGNOSTIC_RECORDS } from "../../src/migrate/deprecation.js";
import { DIAGNOSTIC_RECORDS as EXHAUSTIVENESS_RECORDS } from "../../src/exhaustiveness/diagnostics.js";

/** The compiled test runs from dist/tests/docs, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE_DIR = join(ROOT, "docs", "diagnostics");
const GUIDE = join(CATALOGUE_DIR, "families.md");
const GENERATOR = join(ROOT, "tools", "gen-diagnostic-catalogue-new.mjs");

/** One record of a compiler table. `code` is optional because one record (E9020) carries none:
 *  the code is the table key. */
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

/** The record tables that carry the newer families, with the pass name the page prints. */
const TABLES: ReadonlyArray<{ readonly pass: string; readonly table: Readonly<Record<string, RawRecord>> }> = [
  { pass: "effect check", table: EFFECT_CHECK_RECORDS },
  { pass: "capability check", table: EFFECT_CAPABILITY_RECORDS },
  { pass: "contract check", table: CONTRACTS_RECORDS },
  { pass: "handler lowering", table: HANDLER_DIAGNOSTIC_RECORDS },
  { pass: "ownership check", table: OWNERSHIP_RECORDS },
  { pass: "concurrency check", table: CONCURRENCY_RECORDS },
  { pass: "JavaScript emitter", table: JS_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "WebAssembly emitter", table: WASM_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "TypeScript emitter", table: TS_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Dart emitter", table: DART_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Python emitter", table: PY_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Java emitter", table: JAVA_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Go emitter", table: GO_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "agent check", table: AGENT_DIAGNOSTIC_RECORDS },
  { pass: "prompt check", table: PROMPT_DIAGNOSTIC_RECORDS },
  { pass: "task lowering", table: TASK_LOWER_DIAGNOSTIC_RECORDS },
  { pass: "Rust emitter", table: RUST_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "C# emitter", table: CS_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "C++ emitter", table: CPP_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Swift emitter", table: SWIFT_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Kotlin emitter", table: KOTLIN_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "SQL emitter", table: SQL_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "PHP emitter", table: PHP_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Ruby emitter", table: RUBY_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "Lua emitter", table: LUA_BACKEND_DIAGNOSTIC_RECORDS },
  { pass: "closure conversion", table: CLOSURE_DIAGNOSTIC_RECORDS },
  { pass: "duplicate check", table: DUPLICATE_DIAGNOSTIC_RECORDS },
  { pass: "deprecation check", table: DEPRECATION_DIAGNOSTIC_RECORDS },
  { pass: "exhaustiveness", table: EXHAUSTIVENESS_RECORDS },
];

/** The family label of a code, as the page's Family row prints it. */
const FAMILIES: Readonly<Record<string, string>> = {
  E50: "Effect errors (E50xx)",
  E60: "Ownership and concurrency errors (E60xx)",
  E89: "Backend emitter errors (E89xx)",
  E90: "Agent primitive errors (E90xx)",
  E91: "Rust backend errors (E91xx)",
  E92: "C# backend errors (E92xx)",
  E93: "C++ backend errors (E93xx)",
  E94: "Swift backend errors (E94xx)",
  E95: "Kotlin backend errors (E95xx)",
  E96: "SQL backend errors (E96xx)",
  E97: "PHP backend errors (E97xx)",
  E98: "Ruby backend errors (E98xx)",
  E99: "Lua backend errors (E99xx)",
  W10: "Warnings (W10xx)",
};

/** The codes this catalogue owns: E50xx, E60xx, E89xx, E9xxx and W10xx. */
const OWNED_CODE = /^(?:E[56]\d{3}|E89\d{2}|E9\d{3}|W10\d{2})$/;

/** The family label of a code: `E5001` is in `E50xx`. */
function familyLabel(code: string): string {
  const label = FAMILIES[code.slice(0, 3)];
  assert.notEqual(label, undefined, `${code} is not in one of the new families`);
  return label as string;
}

/** The family section label of a code: `E5001` is in `E50xx`. */
function familyOf(code: string): string {
  return `${code.slice(0, 3)}xx`;
}

/** Every record of the new families, with the passes that define it. */
function implementedCodes(): Map<string, { record: Spec; passes: string[] }> {
  const found = new Map<string, { record: Spec; passes: string[] }>();
  for (const { pass, table } of TABLES) {
    for (const [code, raw] of Object.entries(table)) {
      if (!OWNED_CODE.test(code)) continue;
      const record: Spec = {
        code,
        severity: raw.severity,
        title: raw.title,
        cause: raw.cause,
        fix: raw.fix,
      };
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

/** The catalogue pages of the new families that are on disk, as codes. */
function catalogueCodes(): string[] {
  if (!existsSync(CATALOGUE_DIR)) return [];
  return readdirSync(CATALOGUE_DIR)
    .filter((name) => name.endsWith(".md") && OWNED_CODE.test(name.slice(0, -3)))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** Run the generator with the arguments given, from the repository root. */
function runGenerator(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, [GENERATOR, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

test("diagnostics: catalogue pages for the new families", () => {
  assert.ok(existsSync(CATALOGUE_DIR), "docs/diagnostics must exist");
  assert.ok(existsSync(GENERATOR), "tools/gen-diagnostic-catalogue-new.mjs must exist");

  const expected = implementedCodes();
  assert.ok(expected.size > 0, "the compiler tables define at least one code of the new families");

  // ---- 1. One page per record, and no page for a code no record defines ------------------------
  // AUDIT-P2 adds pages for the plan codes no compiler record defines, and some of those sit in
  // these families (E50xx, E60xx, E90xx, W10xx). They are marked "not implemented" and pinned by
  // tests/docs/catalogue-plan-codes.test.ts; they are not record pages, so this test counts the
  // pages whose code a record table of the new families defines.
  const pages = catalogueCodes().filter((code) => expected.has(code));
  assert.deepEqual(
    pages,
    [...expected.keys()].sort(),
    "docs/diagnostics has exactly one page per record of the new families",
  );
  assert.equal(pages.length, expected.size, "the page count matches the record count");

  // Every family this package names is covered: E50xx, E60xx, E89xx, E9xxx and W10xx.
  const families = new Set(pages.map(familyOf));
  for (const family of ["E50xx", "E60xx", "E89xx", "E90xx", "E91xx", "E92xx", "E93xx", "E94xx", "E95xx", "E96xx", "E97xx", "E98xx", "E99xx", "W10xx"]) {
    assert.ok(families.has(family), `the catalogue covers the ${family} family`);
  }

  // ---- 2. The generator writes those pages, and the pages on disk are in sync ------------------
  const scratch = mkdtempSync(join(tmpdir(), "setu-catalogue-new-"));
  try {
    const write = runGenerator(["--out", scratch]);
    assert.equal(write.status, 0, `the generator writes the pages (stderr: ${write.stderr})`);
    const written = readdirSync(scratch)
      .filter((name) => name.endsWith(".md"))
      .sort();
    assert.deepEqual(
      written,
      pages.map((code) => `${code}.md`),
      "the generator writes one page per record, and nothing else",
    );
    for (const code of pages) {
      assert.equal(
        readFileSync(join(scratch, `${code}.md`), "utf8"),
        readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8"),
        `${code}: the page the generator writes is the page on disk`,
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const check = runGenerator(["--check"]);
  assert.equal(
    check.status,
    0,
    `--check passes on the committed pages (stderr: ${check.stderr})`,
  );
  assert.match(check.stdout, /pages in sync: \d+ of \d+/, "--check reports the pages in sync");

  // ---- 3. A record's title, cause and fix are on its page --------------------------------------
  for (const [code, { record, passes }] of expected) {
    const markdown = readFileSync(join(CATALOGUE_DIR, `${code}.md`), "utf8");

    assert.ok(
      markdown.includes(`# ${code} - ${record.title}`),
      `${code}: the page's title is the record's title`,
    );
    assert.ok(markdown.includes(record.title), `${code}: the record's title appears on the page`);
    assert.ok(
      markdown.includes(`## Cause\n\n${record.cause}\n`),
      `${code}: the Cause section is the record's cause`,
    );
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
    assert.equal(rows.get("Family"), familyLabel(code), `${code}: Family row`);
    assert.equal(rows.get("Implemented"), "yes", `${code}: Implemented row`);
    const passRow = rows.get("Pass");
    assert.ok(passRow !== undefined && passRow.length > 0, `${code}: Pass row is set`);
    for (const pass of passes) {
      assert.ok(passRow.includes(pass), `${code}: Pass row names the ${pass} pass`);
    }

    // The source table the page was read from is named on it.
    assert.match(markdown, /^Record table: `src\/.+\.ts`\.$/m, `${code}: the page names its record table`);
  }

  // ---- 4. families.md states the page count of every new family that has pages -----------------
  // The count a section states is the folder's, per family: since AUDIT-P2 that includes the
  // pages written for plan codes no compiler record defines (tests/docs/catalogue-plan-codes.test.ts).
  const guide = readFileSync(GUIDE, "utf8");
  const counts = new Map<string, number>();
  for (const code of catalogueCodes()) {
    const family = familyOf(code);
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  for (const [family, count] of counts) {
    assert.ok(guide.includes(family), `families.md names the ${family} family`);
    const section = guide
      .split(/^## /m)
      .find((chunk) => chunk.startsWith(`${family} — `) || chunk.startsWith(`${family} `));
    assert.notEqual(section, undefined, `families.md has a section for ${family}`);
    assert.ok(
      (section as string).includes(`**Pages:** ${count}`),
      `the ${family} section states its catalogue page count (${count})`,
    );
  }
});
