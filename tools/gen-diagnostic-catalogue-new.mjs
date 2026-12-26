#!/usr/bin/env node
/** Setu Forge — diagnostic catalogue generator for the newer families (GAP-3, extended by GAP-6).
 *
 * The E10xx/E20xx pages are written by `tools/gen-diagnostic-catalogue.mjs` and the E30xx/E40xx
 * pages by `tools/gen-diagnostic-catalogue-e3-e4.mjs`. The families added after those — the effect
 * and contract codes (E50xx), ownership and concurrency (E60xx), the backend emitters (E89xx), the
 * agent primitives and the ten language backends (E9xxx) and the warnings (W10xx) — had records in
 * the compiler's tables and no catalogue page. This generator closes that gap: it reads the same
 * record tables from `dist/` and writes one page per record to docs/diagnostics/<CODE>.md.
 *
 * GAP-6 extends the same generator to the one family GAP-3 left out: the Zig backend's records
 * (E88xx, `src/backend/zig/diagnostics.ts`, nine records).
 *
 * GAP-15 extends it to the last five records that had no page, the ones GAP-3 and GAP-6 left
 * uncatalogued because the two tests that own the older ranges pinned their pages by range:
 *
 *   - E29xx (three records: `src/frontend/cst-to-ast.ts`'s AST_DIAGNOSTIC_RECORDS and
 *     `src/hir/lower.ts`'s HIR_DIAGNOSTIC_RECORDS). tests/diagnostics/catalogue-e1-e2.test.ts
 *     selected the pages it pinned with `/^E[12]\d{3}\.md$/`, which matched E29xx too, so a page
 *     for E2901, E2902 or E2903 broke it (`70 !== 73`).
 *   - E4027 and E4032 (the ownership check's and the monomorphiser's records that no generator
 *     read). tests/diagnostics/catalogue-e3-e4.test.ts selected its pages with
 *     `/^E[34]\d{3}$/`, which matched both.
 *
 * Both tests now select the codes their own tables define (the E10xx/E20xx families, and the
 * E30xx/E40xx codes their six tables carry) instead of a range, so the five pages can be written
 * here: the two AST/HIR tables and the monomorphiser's are in TABLES, the ownership check's was
 * already there for E60xx, and E29xx/E4027/E4032 are in OWNED_CODE. The E40xx codes the E30xx/E40xx
 * generator owns (E4031, E4034, E4035, E4036 and the type-check records) are NOT in OWNED_CODE, so
 * no page is written twice. The gap is recorded in docs/diagnostics/families.md, "Gaps in this
 * guide", and pinned by tests/docs/catalogue-remaining.test.ts.
 *
 * The SIR verifier and SIR lowering tables (`SIR-E0xx`, `SIR-LOWER-*`) and the summary emitter's
 * (`SUM-W0xx`) are not catalogued either: their codes are internal identifiers, not the `E`/`W`
 * four-digit codes `setuc check` prints, and no generator, style table or count checker reads
 * them.
 *
 * AUDIT-P2 extends the same generator to the codes the plan defines and the compiler does not:
 *
 *   - the plan's catalogue (docs/setu-plan/02-compiler/diagnostics, 320 pages) names codes no
 *     record table in the compiler defines — the whole E41xx range, the E70xx module family and
 *     the E80xx backend family, and parts of E30xx, E40xx, E50xx, E60xx, E90xx and W10xx.
 *     Until AUDIT-P2 they had no page here at all, so a reader who was handed one of those codes
 *     found nothing (docs/audit/REPOSITORY_AUDIT.md §4, finding P2).
 *   - the generator now writes a page for each of them, marked **Not implemented in this
 *     compiler.** at the top and `Implemented | no` in the at-a-glance table. The page reads the
 *     plan page (title, cause, fix, family) and prints the plan's own record under "Plan record";
 *     it has no "Compiler record" block, because no compiler record exists. The pages are pinned
 *     by tests/docs/catalogue-plan-codes.test.ts.
 *   - a code gets a plan-only page only when no table the style checker registers defines it and
 *     it is not in the E10xx/E20xx range `tools/gen-diagnostic-catalogue.mjs` owns (that tool's
 *     `--check` counts every page of its range and would report one it did not write as an extra).
 *   - `--out <dir>` still writes the record pages only: the plan-only pages are written to
 *     docs/diagnostics on a plain run.
 *
 * A record table is the single source of truth for a diagnostic's code, severity, title, cause and
 * fix. The plan pages under docs/setu-plan/02-compiler/diagnostics/ are the SPEC: they are read
 * for the "Plan agreement" field of the page and are never written.
 *
 * The page shape is the one the E30xx/E40xx pages use: the title, the at-a-glance table (code,
 * severity, title, family, pass, implemented, plan agreement), the cause, the fix, the compiler
 * record as a JSON block, the plan cross-check and the record table the page was read from.
 *
 * Usage:
 *   node tools/gen-diagnostic-catalogue-new.mjs                  # write the pages
 *   node tools/gen-diagnostic-catalogue-new.mjs --check          # exit 1 if a page is missing or stale
 *   node tools/gen-diagnostic-catalogue-new.mjs --out <dir>      # write the GAP-3 families elsewhere
 *   node tools/gen-diagnostic-catalogue-new.mjs --out <dir> --all-families
 *                                                                # … and the GAP-6 families with them
 *
 * `--out <dir>` writes the GAP-3 families (E50xx, E60xx, E89xx, E9xxx, W10xx) and nothing else:
 * the GAP-3 acceptance test (tests/docs/catalogue-new.test.ts) compares that directory with those
 * pages and expects no other file. The GAP-6 family (E88xx) is written to docs/diagnostics on a
 * plain run, and `--all-families` adds it to an `--out` directory too.
 *
 * Run `npm run build` first: the tables are imported from dist/, which is the same build the tests
 * run against, so a page can never disagree with the compiled record.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadDiagnosticTables } from "./check-diagnostic-style.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const DEFAULT_OUT_DIR = join(ROOT, "docs", "diagnostics");
const PLAN_DIR = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

/** The name this tool is known by, printed on every page it writes. */
const TOOL = "tools/gen-diagnostic-catalogue-new.mjs";

/** The record fields a page and a plan page are compared on, in page order. */
const RECORD_FIELDS = ["code", "severity", "title", "cause", "fix"];

/** The record tables that carry the newer families, in the order a "Pass" line lists them.
 *
 * `module` is relative to dist/src/, `table` is the exported name, `pass` is the human pass name
 * and `source` is the TypeScript file the table lives in (named on the page so a reader can find
 * it). A table may also carry codes of the older families (the exhaustiveness table carries E4031
 * beside W1006, the agent check carries E2040); those are filtered out by OWNED_CODE below and are
 * left to the generator that owns them.
 */
const TABLES = [
  // ---- E50xx: effects, capabilities, contracts, handlers ----
  { module: "effects/check.js", table: "DIAGNOSTIC_RECORDS", pass: "effect check", source: "src/effects/check.ts" },
  {
    module: "effects/capabilities.js",
    table: "CAPABILITY_DIAGNOSTIC_RECORDS",
    pass: "capability check",
    source: "src/effects/capabilities.ts",
  },
  { module: "contracts/check.js", table: "DIAGNOSTIC_RECORDS", pass: "contract check", source: "src/contracts/check.ts" },
  { module: "handlers/lower.js", table: "HANDLER_DIAGNOSTIC_RECORDS", pass: "handler lowering", source: "src/handlers/lower.ts" },

  // ---- E60xx: ownership and concurrency ----
  { module: "ownership/check.js", table: "DIAGNOSTIC_RECORDS", pass: "ownership check", source: "src/ownership/check.ts" },
  { module: "concurrency/check.js", table: "DIAGNOSTIC_RECORDS", pass: "concurrency check", source: "src/concurrency/check.ts" },

  // ---- E89xx: the backend emitters ----
  { module: "backend/js/emit.js", table: "JS_BACKEND_DIAGNOSTIC_RECORDS", pass: "JavaScript emitter", source: "src/backend/js/emit.ts" },
  { module: "backend/wasm/diagnostics.js", table: "WASM_BACKEND_DIAGNOSTIC_RECORDS", pass: "WebAssembly emitter", source: "src/backend/wasm/diagnostics.ts" },
  { module: "backend/ts/diagnostics.js", table: "TS_BACKEND_DIAGNOSTIC_RECORDS", pass: "TypeScript emitter", source: "src/backend/ts/diagnostics.ts" },
  { module: "backend/dart/diagnostics.js", table: "DART_BACKEND_DIAGNOSTIC_RECORDS", pass: "Dart emitter", source: "src/backend/dart/diagnostics.ts" },
  { module: "backend/py/emit.js", table: "PY_BACKEND_DIAGNOSTIC_RECORDS", pass: "Python emitter", source: "src/backend/py/emit.ts" },
  { module: "backend/java/emit.js", table: "JAVA_BACKEND_DIAGNOSTIC_RECORDS", pass: "Java emitter", source: "src/backend/java/emit.ts" },
  { module: "backend/go/emit.js", table: "GO_BACKEND_DIAGNOSTIC_RECORDS", pass: "Go emitter", source: "src/backend/go/emit.ts" },

  // ---- E9xxx: the agent primitives and the ten language backends ----
  { module: "agents/check.js", table: "AGENT_DIAGNOSTIC_RECORDS", pass: "agent check", source: "src/agents/check.ts" },
  { module: "agents/prompt.js", table: "PROMPT_DIAGNOSTIC_RECORDS", pass: "prompt check", source: "src/agents/prompt.ts" },
  { module: "tasks/lower.js", table: "TASK_LOWER_DIAGNOSTIC_RECORDS", pass: "task lowering", source: "src/tasks/lower.ts" },
  { module: "backend/rust/diagnostics.js", table: "RUST_BACKEND_DIAGNOSTIC_RECORDS", pass: "Rust emitter", source: "src/backend/rust/diagnostics.ts" },
  { module: "backend/cs/diagnostics.js", table: "CS_BACKEND_DIAGNOSTIC_RECORDS", pass: "C# emitter", source: "src/backend/cs/diagnostics.ts" },
  { module: "backend/cpp/diagnostics.js", table: "CPP_BACKEND_DIAGNOSTIC_RECORDS", pass: "C++ emitter", source: "src/backend/cpp/diagnostics.ts" },
  { module: "backend/swift/diagnostics.js", table: "SWIFT_BACKEND_DIAGNOSTIC_RECORDS", pass: "Swift emitter", source: "src/backend/swift/diagnostics.ts" },
  { module: "backend/kotlin/diagnostics.js", table: "KOTLIN_BACKEND_DIAGNOSTIC_RECORDS", pass: "Kotlin emitter", source: "src/backend/kotlin/diagnostics.ts" },
  { module: "backend/sql/diagnostics.js", table: "SQL_BACKEND_DIAGNOSTIC_RECORDS", pass: "SQL emitter", source: "src/backend/sql/diagnostics.ts" },
  { module: "backend/php/diagnostics.js", table: "PHP_BACKEND_DIAGNOSTIC_RECORDS", pass: "PHP emitter", source: "src/backend/php/diagnostics.ts" },
  { module: "backend/ruby/diagnostics.js", table: "RUBY_BACKEND_DIAGNOSTIC_RECORDS", pass: "Ruby emitter", source: "src/backend/ruby/diagnostics.ts" },
  { module: "backend/lua/diagnostics.js", table: "LUA_BACKEND_DIAGNOSTIC_RECORDS", pass: "Lua emitter", source: "src/backend/lua/diagnostics.ts" },

  // ---- W10xx: the warnings ----
  { module: "closures/convert.js", table: "CLOSURE_DIAGNOSTIC_RECORDS", pass: "closure conversion", source: "src/closures/convert.ts" },
  { module: "duplicates/check.js", table: "DUPLICATE_DIAGNOSTIC_RECORDS", pass: "duplicate check", source: "src/duplicates/check.ts" },
  { module: "migrate/deprecation.js", table: "DEPRECATION_DIAGNOSTIC_RECORDS", pass: "deprecation check", source: "src/migrate/deprecation.ts" },
  { module: "exhaustiveness/diagnostics.js", table: "DIAGNOSTIC_RECORDS", pass: "exhaustiveness", source: "src/exhaustiveness/diagnostics.ts" },

  // ---- GAP-6: the Zig emitter, the one backend table GAP-3 left out ----
  { module: "backend/zig/diagnostics.js", table: "ZIG_BACKEND_DIAGNOSTIC_RECORDS", pass: "Zig emitter", source: "src/backend/zig/diagnostics.ts" },

  // ---- GAP-15: the last five records — the E29xx lowering codes and E4027/E4032 ----
  // The ownership check's table (E4027) is already above, under E60xx; the two lowering tables and
  // the monomorphiser's are added here. Each table may carry codes another generator owns
  // (the monomorphiser's carries E3001, E4010 and E4011 from the name-resolution and type-check
  // tables); OWNED_CODE keeps those out.
  { module: "frontend/cst-to-ast.js", table: "AST_DIAGNOSTIC_RECORDS", pass: "CST to AST lowering", source: "src/frontend/cst-to-ast.ts" },
  { module: "hir/lower.js", table: "HIR_DIAGNOSTIC_RECORDS", pass: "HIR lowering", source: "src/hir/lower.ts" },
  { module: "mono/diagnostics.js", table: "MONO_DIAGNOSTIC_RECORDS", pass: "monomorphisation", source: "src/mono/diagnostics.ts" },
];

/** The family label of a code, keyed by its three-character prefix. The labels are the plan's
 *  own for the families the plan files (E50xx, E60xx, E90xx, W10xx) and the emitter's name for
 *  the families the plan does not file. */
const FAMILIES = {
  E29: "AST lowering errors (E29xx)",
  E40: "Type errors (E40xx)",
  E50: "Effect errors (E50xx)",
  E60: "Ownership and concurrency errors (E60xx)",
  E88: "Zig backend errors (E88xx)",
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

/** The families this catalogue owns: E50xx, E60xx, E88xx, E89xx, E9xxx and W10xx by range, and
 *  the five GAP-15 codes (E29xx, E4027, E4032), which are named one by one because the rest of the
 *  E29xx/E40xx range belongs to the E10xx/E20xx and E30xx/E40xx generators. */
const OWNED_CODE = /^(?:E[56]\d{3}|E88\d{2}|E89\d{2}|E9\d{3}|W10\d{2}|E29\d{2}|E4027|E4032)$/;

/** Whether this catalogue owns the page for a code. */
export function ownsCode(code) {
  return OWNED_CODE.test(code);
}

/** Whether a code is one of the families GAP-3 catalogued (E50xx, E60xx, E89xx, E9xxx, W10xx).
 *
 * `--out <dir>` writes only those, because the GAP-3 acceptance test
 * (tests/docs/catalogue-new.test.ts) compares the directory the generator writes with those pages
 * and expects no other file in it. The GAP-6 family (E88xx) is written to docs/diagnostics on a
 * plain run, and to an `--out` directory as well with `--all-families`. */
const GAP3_CODE = /^(?:E[56]\d{3}|E89\d{2}|E9\d{3}|W10\d{2})$/;

/** The family label of a code, or undefined when the code is not one of ours. */
export function familyOf(code) {
  return FAMILIES[code.slice(0, 3)];
}

/** The pass order a multi-pass code lists its passes in. */
const PASS_ORDER = TABLES.map((t) => t.pass);

/** The range `tools/gen-diagnostic-catalogue.mjs` owns. Its `--check` counts every `E10xx`/
 *  `E20xx` page in the folder and reports one it did not write as an extra, so this generator
 *  never writes a plan-only page there. Every E10xx and E20xx plan code has a compiler record
 *  today, so the exclusion costs no page. */
const E1_E2_CODE = /^E(?:10|20)\d{2}$/;

/** The line every plan-only page carries: the page's own statement that the compiler does not
 *  define the code. It is also how a plan-only page is recognised on disk (see
 *  planOnlyPagesOnDisk), so a code that gains a compiler record is rewritten as a record page and
 *  stops being counted here. */
const NOT_IMPLEMENTED = "**Not implemented in this compiler.**";

/** The plan's diagnostic codes: one `E`/`W` four-digit code per page of the plan's catalogue
 *  folder. `INDEX.md` is the folder index, not a code, and does not match the pattern. */
function planCodeList() {
  if (!existsSync(PLAN_DIR)) return [];
  return readdirSync(PLAN_DIR)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The first paragraph under a `## <heading>` of a plan page, or null when the page has none. */
function planSection(markdown, heading) {
  const match = new RegExp(`^## ${heading}\\s*\\n+([\\s\\S]*?)(?:\\n\\s*\\n|$)`, "m").exec(markdown);
  if (match === null) return null;
  const text = match[1].trim();
  return text === "" ? null : text;
}

/** The plan page of a code, as the plan-only page prints it: the title, severity, family, phase,
 *  cause and fix the plan states, and the plan's own record block when it has one. The plan page
 *  is read only; nothing here writes to docs/setu-plan. */
function readPlanPage(code) {
  const path = join(PLAN_DIR, `${code}.md`);
  const markdown = readFileSync(path, "utf8");
  const record = readPlanRecord(markdown);
  const heading = /^# ([EW]\d{4}) - (.+)$/m.exec(markdown);
  const title = String(record?.title ?? heading?.[2] ?? code).trim();
  const severity = String(
    record?.severity ?? planField(markdown, "Severity") ?? (code.startsWith("W") ? "warning" : "error"),
  ).trim();
  const family = planField(markdown, "Family") ?? familyOf(code) ?? "unclassified";
  const phase = planField(markdown, "Phase");
  const cause =
    record?.cause ?? planSection(markdown, "Meaning") ?? planSection(markdown, "Cause") ??
    "The plan page states no cause for this code.";
  const fix =
    record?.fix ?? planSection(markdown, "Fix") ?? "The plan page states no fix for this code.";
  return { code, title, severity, family, phase, cause, fix, record };
}

/** The plan codes that have no compiler record: the codes this generator publishes as plan-only
 *  pages. `compilerCodes` is every `E`/`W` four-digit code a table the style checker registers
 *  defines, so a code another generator writes a record page for is never claimed here. */
function collectPlanOnly(compilerCodes) {
  return planCodeList()
    .filter((code) => !compilerCodes.has(code) && !E1_E2_CODE.test(code))
    .map(readPlanPage);
}

/** The `E`/`W` four-digit codes the compiler's registered record tables define. */
async function compilerCodes() {
  const { records } = await loadDiagnosticTables();
  const codes = new Set();
  for (const record of records) {
    if (typeof record.key === "string" && /^[EW]\d{4}$/.test(record.key)) codes.add(record.key);
  }
  return codes;
}

/** The page for a plan code the compiler does not define: the plan's own specification, marked
 *  not implemented. It has no "Compiler record" block — there is no compiler record to print. */
function renderPlanOnlyPage(plan) {
  const glance = [
    "| At a glance | |",
    "|---|---|",
    `| Code | ${plan.code} |`,
    `| Severity | ${plan.severity} |`,
    `| Title | ${plan.title} |`,
    `| Family | ${plan.family} |`,
  ];
  if (plan.phase !== null) glance.push(`| Plan phase | ${plan.phase} |`);
  glance.push("| Pass | none — no compiler pass reports this code |");
  glance.push("| Implemented | no |");
  glance.push("| Plan agreement | not implemented — the compiler has no record to compare |");

  const recordLines = [];
  if (plan.record !== null) {
    const json = JSON.stringify(
      {
        code: plan.record.code,
        severity: plan.record.severity,
        title: plan.record.title,
        cause: plan.record.cause,
        fix: plan.record.fix,
      },
      null,
      2,
    ).split("\n");
    recordLines.push("## Plan record", "", "```json", ...json, "```", "");
  }

  return [
    `# ${plan.code} - ${plan.title}`,
    "",
    `**Doc ID:** ${plan.code} | **Type:** diagnostic catalogue entry | **Owner:** docs owner`,
    "",
    `> ${NOT_IMPLEMENTED} No record table in the compiler defines ${plan.code}, so \`setuc check\``,
    "> cannot report it. The severity, cause and fix below are the plan's, read from the plan page:",
    "> they are the specification of the code, not a message you can receive today.",
    "",
    ...glance,
    "",
    "## Status",
    "",
    `The plan defines this code and no record table in the compiler does: no pass reports it, and`,
    `\`setuc check\` cannot print it. The wording below is the plan's, read from the plan page, not`,
    "the compiler's — see the plan cross-check for the page it was read from.",
    "",
    "## Cause",
    "",
    plan.cause,
    "",
    "## Fix",
    "",
    plan.fix,
    "",
    ...recordLines,
    "## Plan cross-check",
    "",
    `Plan page: [${plan.code} - ${plan.title}](../setu-plan/02-compiler/diagnostics/${plan.code}.md).`,
    "",
    "The plan defines this code and the compiler does not, so there is nothing to agree or disagree",
    "with: the compiler has no record of its own to compare. The plan record above is the",
    "specification the compiler would implement.",
    "",
    "Record table: none — the plan defines this code and no compiler table does.",
    "",
    "---",
    "",
    `Generated by \`${TOOL}\` from the plan page. Do not edit by hand; regenerate instead.`,
    "",
    `<!-- Generated by ${TOOL} -->`,
    "",
  ].join("\n");
}

/** The plan-only pages on disk, as codes: the pages that carry the not-implemented statement. */
function planOnlyPagesOnDisk(outDir) {
  if (!existsSync(outDir)) return [];
  return readdirSync(outDir)
    .filter((name) => /^[EW]\d{4}\.md$/.test(name))
    .filter((name) => readFileSync(join(outDir, name), "utf8").includes(NOT_IMPLEMENTED))
    .map((name) => name.slice(0, -3))
    .sort();
}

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
 *  disagreement between two tables that define the same code. The code comes from the table key,
 *  because one record (E9020) carries no `code` field of its own. */
function collectCodes(tables) {
  const entries = new Map();
  const conflicts = [];
  for (const spec of tables) {
    for (const [code, raw] of Object.entries(spec.table)) {
      if (!ownsCode(code)) continue;
      const record = {
        code,
        severity: raw.severity,
        title: raw.title,
        cause: raw.cause,
        fix: raw.fix,
      };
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
        "The record above comes from the compiler alone.",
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
  const family = familyOf(entry.code);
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

/** The page for one code. */
function renderPage(entry, check) {
  const record = entry.record;
  const family = familyOf(entry.code);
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
    "```json",
    ...json,
    "```",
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
    `Generated by \`${TOOL}\` from the compiler's record table. Do not edit by hand; regenerate instead.`,
    "",
    `<!-- Generated by ${TOOL} -->`,
    "",
  ].join("\n");
}

/** The catalogue pages this generator owns that are already on disk, as codes. */
function pagesOnDisk(outDir) {
  if (!existsSync(outDir)) return [];
  return readdirSync(outDir)
    .filter((name) => name.endsWith(".md") && ownsCode(name.slice(0, -3)))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** The `--out <dir>` argument, or the default docs/diagnostics. */
function outDirFromArgs(argv) {
  const at = argv.indexOf("--out");
  if (at === -1) return DEFAULT_OUT_DIR;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error("--out needs a directory");
  }
  return resolve(value);
}

async function main() {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes("--check");
  const outDir = outDirFromArgs(argv);

  const tables = await loadTables();
  const { entries, conflicts } = collectCodes(tables);

  if (conflicts.length > 0) {
    console.error("Two record tables define the same code differently:");
    for (const line of conflicts) console.error(`  ${line}`);
    process.exitCode = 1;
    return;
  }

  // The default run covers every family this generator owns. An `--out` run covers the GAP-3
  // families only, unless `--all-families` is given (see GAP3_CODE).
  const allFamilies = argv.includes("--all-families") || outDir === DEFAULT_OUT_DIR;
  const selected = allFamilies ? entries : entries.filter((entry) => GAP3_CODE.test(entry.code));

  // The plan codes no compiler table defines: one page each, marked not implemented. A plain run
  // writes them to docs/diagnostics; an `--out` run stays the record pages the GAP-3 acceptance
  // test compares its scratch directory against. A code is "defined by the compiler" when a table
  // the style checker registers carries it OR one of the tables this generator reads does — the
  // task-lowering table (E9020) is not among the registered ones.
  const implemented = await compilerCodes();
  for (const entry of entries) implemented.add(entry.code);
  const planOnly = outDir === DEFAULT_OUT_DIR ? collectPlanOnly(implemented) : [];

  mkdirSync(outDir, { recursive: true });

  const stale = [];
  const written = [];
  const disagreements = [];
  const noPlanPage = [];
  for (const entry of selected) {
    const check = crossCheck(entry);
    if (check.verdict === "disagrees") disagreements.push({ code: entry.code, differences: check.differences });
    if (check.verdict === "no plan page") noPlanPage.push(entry.code);
    const page = renderPage(entry, check);
    const path = join(outDir, `${entry.code}.md`);
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current !== page) {
      stale.push(entry.code);
      if (!checkOnly) {
        writeFileSync(path, page, "utf8");
        written.push(entry.code);
      }
    }
  }

  // The plan-only pages: the plan's codes the compiler does not define, written from the plan
  // page and marked not implemented.
  const stalePlanOnly = [];
  const writtenPlanOnly = [];
  for (const plan of planOnly) {
    const page = renderPlanOnlyPage(plan);
    const path = join(outDir, `${plan.code}.md`);
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current !== page) {
      stalePlanOnly.push(plan.code);
      if (!checkOnly) {
        writeFileSync(path, page, "utf8");
        writtenPlanOnly.push(plan.code);
      }
    }
  }

  // A page this generator owns for a code its tables no longer define is an orphan. A plan-only
  // page whose code has left the plan, or has gained a compiler record, is an orphan too.
  const defined = new Set(entries.map((e) => e.code));
  const planOnlySet = new Set(planOnly.map((p) => p.code));
  for (const code of planOnlySet) defined.add(code);
  const orphans = pagesOnDisk(outDir)
    .filter((code) => allFamilies || GAP3_CODE.test(code))
    .filter((code) => !defined.has(code));
  const planOnlyOrphans = planOnlyPagesOnDisk(outDir)
    .filter((code) => !planOnlySet.has(code))
    .filter((code) => !defined.has(code));
  if (!checkOnly) {
    for (const code of [...orphans, ...planOnlyOrphans]) rmSync(join(outDir, `${code}.md`));
  }

  const byFamily = new Map();
  for (const entry of selected) {
    const key = `${entry.code.slice(0, 3)}xx`;
    byFamily.set(key, (byFamily.get(key) ?? 0) + 1);
  }
  const breakdown = [...byFamily.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([family, n]) => `${family} ${n}`)
    .join(", ");

  const planOnlyByFamily = new Map();
  for (const plan of planOnly) {
    const key = `${plan.code.slice(0, 3)}xx`;
    planOnlyByFamily.set(key, (planOnlyByFamily.get(key) ?? 0) + 1);
  }
  const planOnlyBreakdown = [...planOnlyByFamily.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([family, n]) => `${family} ${n}`)
    .join(", ");

  console.log(
    allFamilies
      ? `diagnostic catalogue (E29xx, E40xx, E50xx, E60xx, E88xx, E89xx, E9xxx, W10xx)`
      : `diagnostic catalogue (E50xx, E60xx, E89xx, E9xxx, W10xx)`,
  );
  console.log(`  pages ${checkOnly ? "in sync" : "written"}: ${checkOnly ? selected.length - stale.length : written.length} of ${selected.length} -> ${outDir}`);
  console.log(`  families: ${breakdown}`);
  if (outDir === DEFAULT_OUT_DIR) {
    console.log(
      `  plan-only pages ${checkOnly ? "in sync" : "written"}: ` +
        `${checkOnly ? planOnly.length - stalePlanOnly.length : writtenPlanOnly.length} of ${planOnly.length}`,
    );
    console.log(`  plan-only families: ${planOnlyBreakdown}`);
  }
  console.log(`  plan disagreements: ${disagreements.length}`);
  for (const d of disagreements) console.log(`    ${d.code}: ${d.differences.map((x) => x.field).join(", ")}`);
  console.log(`  codes with no plan page: ${noPlanPage.length}`);
  console.log(`  orphan pages: ${orphans.length}${orphans.length ? ` (${orphans.join(", ")})` : ""}`);
  if (planOnlyOrphans.length > 0) {
    console.log(`  orphan plan-only pages: ${planOnlyOrphans.length} (${planOnlyOrphans.join(", ")})`);
  }

  if (checkOnly && stale.length > 0) {
    console.error(`Stale or missing pages: ${stale.join(", ")}`);
    process.exitCode = 1;
  }
  if (checkOnly && stalePlanOnly.length > 0) {
    console.error(`Stale or missing plan-only pages: ${stalePlanOnly.join(", ")}`);
    process.exitCode = 1;
  }
  if (checkOnly && orphans.length > 0) {
    console.error(`Pages for codes no record defines: ${orphans.join(", ")}`);
    process.exitCode = 1;
  }
  if (checkOnly && planOnlyOrphans.length > 0) {
    console.error(`Plan-only pages for codes the plan no longer defines: ${planOnlyOrphans.join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
