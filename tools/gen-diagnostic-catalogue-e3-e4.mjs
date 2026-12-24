#!/usr/bin/env node
/** Setu Forge — diagnostic catalogue generator for the E30xx and E40xx families (WP-021).
 *
 * The generator reads the compiler's own record tables — the single source of truth for a
 * diagnostic's code, severity, title, cause and fix — and writes one page per implemented
 * E30xx/E40xx code to docs/diagnostics/E3xxx.md / E4xxx.md.
 *
 * The plan pages under docs/setu-plan/02-compiler/diagnostics/ are the SPEC. They are read for
 * the cross-check (the page's "Plan agreement" field) and are never written.
 *
 * Usage:
 *   node tools/gen-diagnostic-catalogue-e3-e4.mjs           # write the pages
 *   node tools/gen-diagnostic-catalogue-e3-e4.mjs --check   # exit 1 if a page is missing or stale
 *
 * Run `npm run build` first: the tables are imported from dist/, which is the same build the
 * tests run against, so a page can never disagree with the compiled record.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT_DIR = join(ROOT, "docs", "diagnostics");
const PLAN_DIR = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

/** The record fields a page and a plan page are compared on, in page order. */
const RECORD_FIELDS = ["code", "severity", "title", "cause", "fix"];

/** The record tables that carry E30xx and E40xx codes, in the order a "Pass" line lists them.
 *
 * `module` is relative to dist/, `table` is the exported name, `pass` is the human pass name and
 * `source` is the TypeScript file the table lives in (named on the page so a reader can find it).
 */
const TABLES = [
  {
    module: "frontend/name-resolution.js",
    table: "DIAGNOSTIC_RECORDS",
    pass: "name resolution",
    source: "src/frontend/name-resolution.ts",
  },
  {
    module: "frontend/import-resolver.js",
    table: "DIAGNOSTIC_RECORDS",
    pass: "import resolution",
    source: "src/frontend/import-resolver.ts",
  },
  {
    module: "typecheck/diagnostics.js",
    table: "DIAGNOSTIC_RECORDS",
    pass: "type check",
    source: "src/typecheck/diagnostics.ts",
  },
  {
    module: "exhaustiveness/diagnostics.js",
    table: "DIAGNOSTIC_RECORDS",
    pass: "exhaustiveness",
    source: "src/exhaustiveness/diagnostics.ts",
  },
  {
    module: "traits/resolve.js",
    table: "TRAIT_DIAGNOSTIC_RECORDS",
    pass: "trait resolution",
    source: "src/traits/resolve.ts",
  },
  {
    module: "option-result/ergonomics.js",
    table: "ERGONOMICS_RECORDS",
    pass: "option/result ergonomics",
    source: "src/option-result/ergonomics.ts",
  },
];

/** The two families this package owns. A code belongs to the family its first two digits name. */
const FAMILIES = {
  E3: "Name resolution errors (E30xx)",
  E4: "Type errors (E40xx)",
};

/** The codes this catalogue owns: E3000-E3999 and E4000-E4999. */
const OWNED_CODE = /^E[34]\d{3}$/;

/** The pass order a multi-pass code lists its passes in. */
const PASS_ORDER = TABLES.map((t) => t.pass);

async function loadTables() {
  const loaded = [];
  for (const spec of TABLES) {
    const path = join(ROOT, "dist", "src", spec.module);
    if (!existsSync(path)) {
      throw new Error(
        `dist/src/${spec.module} is missing — run \`npm run build\` before generating the catalogue.`,
      );
    }
    const mod = await import(path);
    const table = mod[spec.table];
    if (table === undefined || typeof table !== "object") {
      throw new Error(`dist/src/${spec.module} does not export ${spec.table}.`);
    }
    loaded.push({ ...spec, table });
  }
  return loaded;
}

/** Merge the tables into one entry per owned code, recording which passes define it and any
 *  disagreement between two tables that define the same code. */
function collectCodes(tables) {
  const entries = new Map();
  const conflicts = [];
  for (const spec of tables) {
    for (const [code, record] of Object.entries(spec.table)) {
      if (!OWNED_CODE.test(code)) continue;
      const existing = entries.get(code);
      if (existing === undefined) {
        entries.set(code, { code, record, passes: [spec.pass], sources: [spec.source] });
        continue;
      }
      if (existing.passes.includes(spec.pass)) continue;
      existing.passes.push(spec.pass);
      existing.sources.push(spec.source);
      for (const field of RECORD_FIELDS) {
        if (existing.record[field] !== record[field]) {
          conflicts.push(
            `${code}.${field}: ${existing.passes[0]} says ${JSON.stringify(existing.record[field])}, ` +
              `${spec.pass} says ${JSON.stringify(record[field])}`,
          );
        }
      }
    }
  }
  const sorted = [...entries.values()].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  for (const entry of sorted) {
    entry.passes.sort((a, b) => PASS_ORDER.indexOf(a) - PASS_ORDER.indexOf(b));
  }
  return { entries: sorted, conflicts };
}

/** Parse the "## Compiler record" JSON block of a plan page, or null when the page has none. */
export function readPlanRecord(markdown) {
  const match = /^## Compiler record\s*\n+```json\s*\n([\s\S]*?)\n```/m.exec(markdown);
  if (match === null) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/** The value of a "| Field | value |" row of a plan page's at-a-glance table, or null. */
function planField(markdown, field) {
  const match = new RegExp(`^\\|\\s*${field}\\s*\\|\\s*(.*?)\\s*\\|\\s*$`, "m").exec(markdown);
  return match === null ? null : match[1];
}

/** Cross-check one compiler record against the plan page of the same code. */
function crossCheck(entry) {
  const planPath = join(PLAN_DIR, `${entry.code}.md`);
  if (!existsSync(planPath)) {
    return {
      verdict: "no plan page",
      planPage: false,
      detail:
        "The plan has no page for this code, so there is nothing to agree or disagree with. " +
        "The record above comes from the compiler alone; the gap is reported in summary.md.",
      differences: [],
    };
  }
  const markdown = readFileSync(planPath, "utf8");
  const plan = readPlanRecord(markdown);
  if (plan === null) {
    return {
      verdict: "plan page has no record",
      planPage: true,
      detail: "The plan page exists but carries no `## Compiler record` JSON block to compare with.",
      differences: [],
    };
  }
  const differences = [];
  for (const field of RECORD_FIELDS) {
    if (plan[field] !== entry.record[field]) {
      differences.push({ field, plan: plan[field], compiler: entry.record[field] });
    }
  }
  const planSeverity = planField(markdown, "Severity");
  if (planSeverity !== null && planSeverity !== entry.record.severity) {
    differences.push({ field: "Severity (at a glance)", plan: planSeverity, compiler: entry.record.severity });
  }
  const planFamily = planField(markdown, "Family");
  const family = FAMILIES[entry.code.slice(0, 2)];
  if (planFamily !== null && planFamily !== family) {
    differences.push({ field: "Family (at a glance)", plan: planFamily, compiler: family });
  }
  if (differences.length === 0) {
    return {
      verdict: "agrees",
      planPage: true,
      detail:
        "The plan page's Compiler record block matches the compiler record field for field " +
        "(code, severity, title, cause, fix), and the page's Severity and Family rows agree.",
      differences,
    };
  }
  const lines = differences
    .map((d) => `- **${d.field}** — plan: ${JSON.stringify(d.plan)}, compiler: ${JSON.stringify(d.compiler)}`)
    .join("\n");
  return {
    verdict: "disagrees",
    planPage: true,
    detail: `The plan page and the compiler record differ on ${differences.length} field(s). The page keeps the compiler's record; the plan is the spec and is not edited here.\n\n${lines}`,
    differences,
  };
}

function fence(lines) {
  return ["```json", ...lines, "```"].join("\n");
}

/** The page for one code. */
function renderPage(entry, check) {
  const record = entry.record;
  const family = FAMILIES[entry.code.slice(0, 2)];
  const json = JSON.stringify(
    { code: record.code, severity: record.severity, title: record.title, cause: record.cause, fix: record.fix },
    null,
    2,
  ).split("\n");

  const planLink = check.planPage
    ? `[${entry.code} - ${record.title}](../setu-plan/02-compiler/diagnostics/${entry.code}.md)`
    : "none — the plan has no page for this code";

  const sources = entry.sources.map((s) => `\`${s}\``).join(", ");

  return [
    `# ${record.code} - ${record.title}`,
    "",
    `**Doc ID:** ${record.code} | **Type:** diagnostic catalogue entry | **Owner:** docs owner`,
    "",
    `> ${record.cause}`,
    "",
    "| At a glance | |",
    "|---|---|",
    `| Code | ${record.code} |`,
    `| Severity | ${record.severity} |`,
    `| Title | ${record.title} |`,
    `| Family | ${family} |`,
    `| Pass | ${entry.passes.join(", ")} |`,
    "| Implemented | yes |",
    `| Plan agreement | ${check.verdict} |`,
    "",
    "## Cause",
    "",
    record.cause,
    "",
    "## Fix",
    "",
    record.fix,
    "",
    "## Compiler record",
    "",
    fence(json),
    "",
    "## Plan cross-check",
    "",
    `Plan page: ${planLink}.`,
    "",
    check.detail,
    "",
    `Record table: ${sources}.`,
    "",
    "---",
    "",
    "Generated by `tools/gen-diagnostic-catalogue-e3-e4.mjs` (WP-021) from the compiler's record " +
      "table. Do not edit by hand; regenerate instead.",
    "",
  ].join("\n");
}

/** Codes the plan lists in these families that no compiler table defines yet. */
function planOnlyCodes(implemented) {
  const gaps = [];
  for (const prefix of Object.keys(FAMILIES)) {
    for (let n = 1; n <= 99; n += 1) {
      const code = `${prefix}${String(n).padStart(3, "0")}`;
      if (implemented.has(code)) continue;
      if (existsSync(join(PLAN_DIR, `${code}.md`))) gaps.push(code);
    }
  }
  return gaps;
}

async function main() {
  const checkOnly = process.argv.includes("--check");
  const tables = await loadTables();
  const { entries, conflicts } = collectCodes(tables);

  if (conflicts.length > 0) {
    console.error("Two record tables define the same code differently:");
    for (const line of conflicts) console.error(`  ${line}`);
    process.exitCode = 1;
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });

  const stale = [];
  const disagreements = [];
  const noPlanPage = [];
  for (const entry of entries) {
    const check = crossCheck(entry);
    if (check.verdict === "disagrees") disagreements.push({ code: entry.code, differences: check.differences });
    if (check.verdict === "no plan page") noPlanPage.push(entry.code);
    const page = renderPage(entry, check);
    const path = join(OUT_DIR, `${entry.code}.md`);
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current !== page) {
      if (checkOnly) stale.push(entry.code);
      else writeFileSync(path, page, "utf8");
    }
  }

  const e3 = entries.filter((e) => e.code.startsWith("E3")).length;
  const e4 = entries.filter((e) => e.code.startsWith("E4")).length;
  console.log(`WP-021 diagnostic catalogue (E30xx, E40xx)`);
  console.log(`  pages written: ${entries.length} (E30xx ${e3}, E40xx ${e4}) -> docs/diagnostics/`);
  console.log(`  plan disagreements: ${disagreements.length}`);
  for (const d of disagreements) console.log(`    ${d.code}: ${d.differences.map((x) => x.field).join(", ")}`);
  console.log(`  codes with no plan page: ${noPlanPage.length}${noPlanPage.length ? ` (${noPlanPage.join(", ")})` : ""}`);
  const gaps = planOnlyCodes(new Set(entries.map((e) => e.code)));
  console.log(`  plan codes not implemented yet: ${gaps.length}${gaps.length ? ` (${gaps.join(", ")})` : ""}`);

  if (checkOnly && stale.length > 0) {
    console.error(`Stale or missing pages: ${stale.join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
