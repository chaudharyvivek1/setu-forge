/** WP-020 acceptance test — the diagnostic catalogue pages for E10xx and E20xx.
 *
 * The pages under docs/diagnostics/ are generated from the compiler's own record tables
 * (src/frontend/lexer.ts for E10xx, src/frontend/parser.ts for E20xx). The tests pin that:
 *   - every code the compiler implements has a page, and no page exists for a code neither the
 *     compiler nor the plan defines;
 *   - each page's Compiler record block equals the code's record field for field;
 *   - the page count equals the implemented codes plus the plan-only codes;
 *   - the page says whether the code is implemented and whether the plan record agrees.
 *
 * GAP-15 relaxation: the page set is selected by the two family prefixes this test owns
 * (E10xx, E20xx) instead of the whole `/^E[12]\d{3}$/` range. The range also matched the E29xx
 * pages (E2901–E2903), which `tools/gen-diagnostic-catalogue-new.mjs` writes and
 * `tests/docs/catalogue-remaining.test.ts` pins; this test still pins every E10xx and E20xx code
 * the lexer and parser tables define, and the plan-only codes of the two families.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DIAGNOSTIC_RECORDS as LEXER_RECORDS } from "../../src/frontend/lexer.js";
import { DIAGNOSTIC_RECORDS as PARSER_RECORDS } from "../../src/frontend/parser.js";

/** The compiled test runs from dist/tests/diagnostics, so the repository root is three up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const CATALOGUE = join(ROOT, "docs", "diagnostics");
const PLAN = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

interface Spec {
  readonly code: string;
  readonly severity: string;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

const FIELDS = ["code", "severity", "title", "cause", "fix"] as const;

/** The records the compiler implements in the two families this package covers. */
const IMPLEMENTED: ReadonlyMap<string, Spec> = new Map(
  [...Object.entries(LEXER_RECORDS), ...Object.entries(PARSER_RECORDS)].map(([code, record]) => [
    code,
    {
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: record.cause,
      fix: record.fix,
    },
  ]),
);

/** The codes this test owns: the E10xx and E20xx families, the two the lexer and parser tables
 *  define. It is written as the two family prefixes rather than the whole E1xxx/E2xxx range,
 *  because the range also holds E29xx — the AST and HIR lowering's codes, which
 *  `tools/gen-diagnostic-catalogue-new.mjs` writes and `tests/docs/catalogue-remaining.test.ts`
 *  pins. A page in that family is not a page this test counts. */
const OWNED_CODE = /^E(?:10|20)\d{2}$/;

/** The E10xx and E20xx codes the plan defines, read from its page filenames. */
function planCodes(): string[] {
  return readdirSync(PLAN)
    .map((name) => (name.endsWith(".md") ? name.slice(0, -3) : ""))
    .filter((code) => OWNED_CODE.test(code))
    .sort();
}

/** The generated catalogue pages for the two families this test owns. */
function catalogueCodes(): string[] {
  return readdirSync(CATALOGUE)
    .map((name) => (name.endsWith(".md") ? name.slice(0, -3) : ""))
    .filter((code) => OWNED_CODE.test(code))
    .sort();
}

function page(code: string): string {
  return readFileSync(join(CATALOGUE, `${code}.md`), "utf8");
}

/** The record in a page's "## Compiler record" JSON block, or `undefined` when there is none. */
function compilerRecord(text: string): Record<string, string> | undefined {
  const m = /## Compiler record\s*```json\s*([\s\S]*?)```/.exec(text);
  if (m === null) return undefined;
  return JSON.parse(m[1] ?? "") as Record<string, string>;
}

/** The value of a "| Field | value |" row in the page's at-a-glance table. */
function glance(text: string, field: string): string {
  const m = new RegExp(`^\\| ${field} \\| (.*?) \\|$`, "m").exec(text);
  if (m === null) assert.fail(`page must have a "${field}" row`);
  return (m[1] ?? "").trim();
}

test("diagnostics: catalogue E10xx and E20xx", () => {
  assert.ok(existsSync(CATALOGUE), "docs/diagnostics must exist");

  const implemented = [...IMPLEMENTED.keys()].sort();
  assert.ok(implemented.length > 0, "the lexer and parser record tables are not empty");
  assert.ok(
    implemented.every((code) => /^E[12]\d{3}$/.test(code)),
    "every record in the lexer and parser tables is an E10xx or E20xx code",
  );

  const pages = catalogueCodes();
  const expected = [...new Set([...implemented, ...planCodes()])].sort();

  // Count: one page per implemented code, plus one per plan code not implemented yet.
  assert.equal(
    pages.length,
    expected.length,
    `the catalogue has one page per implemented or planned code (${expected.length})`,
  );
  assert.deepEqual(pages, expected, "the catalogue pages cover exactly the E10xx/E20xx codes");

  // Every implemented code has a page whose record equals the compiler's record, field for field.
  for (const code of implemented) {
    const spec = IMPLEMENTED.get(code) as Spec;
    const text = page(code);
    const record = compilerRecord(text);
    assert.notEqual(record, undefined, `${code}: the page must carry a Compiler record block`);
    for (const field of FIELDS) {
      assert.equal(
        (record as Record<string, string>)[field],
        spec[field],
        `${code}: ${field} in the page equals the compiler record`,
      );
    }
    assert.deepEqual(
      Object.keys(record as Record<string, string>),
      [...FIELDS],
      `${code}: the record block carries the five record fields`,
    );

    // The human-readable sections repeat the record, so the page reads on its own.
    assert.ok(text.includes(spec.title), `${code}: the page names the title`);
    assert.ok(text.includes(spec.cause), `${code}: the page states the cause`);
    assert.ok(text.includes(spec.fix), `${code}: the page states the fix`);

    // The page names the family, and says the code is implemented.
    const family = code.startsWith("E10") ? "Lexical errors (E10xx)" : "Syntax errors (E20xx)";
    assert.equal(glance(text, "Family"), family, `${code}: the page names its family`);
    assert.equal(glance(text, "Implemented"), "yes", `${code}: the page says it is implemented`);

    // And it states whether the plan page's Compiler record agrees on title, cause and fix.
    const agrees = glance(text, "Plan record agrees");
    assert.match(agrees, /^(yes|no)/, `${code}: the page records a plan-comparison verdict`);
  }

  // A plan code the compiler does not implement gets a page marked "not implemented", and no
  // Compiler record block (there is no compiler record to carry).
  const planOnly = planCodes().filter((code) => !IMPLEMENTED.has(code));
  assert.ok(planOnly.length > 0, "the plan names E20xx codes the compiler does not implement yet");
  for (const code of planOnly) {
    const text = page(code);
    assert.equal(glance(text, "Implemented"), "no", `${code}: the page says it is not implemented`);
    assert.equal(
      compilerRecord(text),
      undefined,
      `${code}: a not-implemented code has no Compiler record block`,
    );
    assert.ok(
      text.includes("## Plan record"),
      `${code}: the page shows the plan's wording instead`,
    );
  }
});
