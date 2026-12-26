#!/usr/bin/env node
/** Generate the diagnostic catalogue pages for the E10xx (lexer) and E20xx (parser) families.
 *
 * WP-020. The source of truth is the compiler's own record tables:
 *   - E10xx: `DIAGNOSTIC_RECORDS` in src/frontend/lexer.ts
 *   - E20xx: `DIAGNOSTIC_RECORDS` in src/frontend/parser.ts
 * The generator reads them from the build output (`dist/`), so run `npm run build` first.
 *
 * One page per code is written to docs/diagnostics/<CODE>.md. The set of codes is the union of
 * what the code implements and what the plan defines (docs/setu-plan/02-compiler/diagnostics),
 * so a code the plan names but the compiler does not implement yet still gets a page, marked
 * "not implemented". The plan is read, never written.
 *
 * Each page carries the record as a JSON block under "## Compiler record" (implemented codes),
 * and a plan-comparison table saying whether the plan page's "Compiler record" agrees on
 * title, cause and fix.
 *
 * Usage:
 *   node tools/gen-diagnostic-catalogue.mjs            # write docs/diagnostics/E1*.md, E2*.md
 *   node tools/gen-diagnostic-catalogue.mjs --check    # exit 1 if the pages are out of date
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "docs", "diagnostics");
const PLAN_DIR = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");
const DIST = join(ROOT, "dist");

/** The two families this package covers. `prefix` selects the codes; `module` is the compiled
 *  record table to read them from. */
const FAMILIES = [
  {
    id: "E10xx",
    name: "Lexical errors (E10xx)",
    pass: "lexer",
    source: "src/frontend/lexer.ts",
    prefix: "E10",
    module: ["src", "frontend", "lexer.js"],
  },
  {
    id: "E20xx",
    name: "Syntax errors (E20xx)",
    pass: "parser",
    source: "src/frontend/parser.ts",
    prefix: "E20",
    module: ["src", "frontend", "parser.js"],
  },
];

const RECORD_FIELDS = ["code", "severity", "title", "cause", "fix"];

/** Load one compiled record table. */
async function loadTable(family) {
  const file = join(DIST, ...family.module);
  if (!existsSync(file)) {
    console.error(`missing ${file} — run \`npm run build\` before generating the catalogue`);
    process.exit(2);
  }
  const mod = await import(pathToFileURL(file).href);
  const table = mod.DIAGNOSTIC_RECORDS;
  if (table === undefined || table === null) {
    console.error(`${file} exports no DIAGNOSTIC_RECORDS`);
    process.exit(2);
  }
  return table;
}

/** Pick the five record fields, in a fixed order, so a page never depends on key order. */
function pickRecord(record) {
  const out = {};
  for (const field of RECORD_FIELDS) out[field] = String(record[field] ?? "");
  return out;
}

/** The "Compiler record" JSON block of a plan page, and whether it parsed as strict JSON.
 *
 * Five plan pages (E1003, E1005, E1009, E1011, E1027) carry a block that is not valid JSON: a
 * literal backslash escape inside a string. For those, fall back to a lenient scan of the
 * `"key": "value"` pairs. The lenient reading unescapes `\\` and `\"` only and leaves every
 * other backslash sequence as written, which is how the text reads to a human.
 */
function parsePlanRecord(block) {
  try {
    const parsed = JSON.parse(block);
    return { record: pickRecord(parsed), validJson: true };
  } catch {
    const out = {};
    const pair = /"([A-Za-z_]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    for (let m = pair.exec(block); m !== null; m = pair.exec(block)) {
      out[m[1]] = m[2].replace(/\\(\\|")/g, "$1");
    }
    return { record: pickRecord(out), validJson: false };
  }
}

/** Read the plan page for a code, or `undefined` when the plan has none. */
function readPlanPage(code) {
  const file = join(PLAN_DIR, `${code}.md`);
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  const m = /## Compiler record\s*```json\s*([\s\S]*?)```/.exec(text);
  if (m === null) return { record: undefined, validJson: false, hasBlock: false };
  const parsed = parsePlanRecord(m[1]);
  return { record: parsed.record, validJson: parsed.validJson, hasBlock: true };
}

/** Every E1xxx / E2xxx code the plan defines, from its page filenames. */
function planCodes() {
  if (!existsSync(PLAN_DIR)) return [];
  return readdirSync(PLAN_DIR)
    .filter((name) => /^E[12]\d{3}\.md$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

/** Escape a value for a markdown table cell. */
function cell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Escape a value for a single-line blockquote. */
function quote(value) {
  return String(value).replace(/\n/g, " ");
}

/** The plan-comparison verdict for one code. */
function compare(record, plan) {
  if (plan === undefined) return { agrees: false, note: "the plan has no page for this code", diffs: [] };
  if (!plan.hasBlock) return { agrees: false, note: "the plan page has no Compiler record block", diffs: [] };
  if (plan.record === undefined) return { agrees: false, note: "the plan page has no Compiler record block", diffs: [] };
  const diffs = ["title", "cause", "fix"].filter((field) => record[field] !== plan.record[field]);
  return { agrees: diffs.length === 0, note: "", diffs };
}

/** The page text for one code. */
function renderPage(family, code, record, plan) {
  const implemented = record !== undefined;
  const lines = [];
  const title = implemented ? record.title : plan?.record?.title ?? code;
  const severity = implemented ? record.severity : plan?.record?.severity ?? "error";

  lines.push(`# ${code} - ${title}`, "");
  lines.push(
    "<!-- Generated by tools/gen-diagnostic-catalogue.mjs. Do not edit by hand; re-run the generator. -->",
    "",
  );
  lines.push("| At a glance | |", "|---|---|");
  lines.push(`| Code | ${cell(code)} |`);
  lines.push(`| Severity | ${cell(severity)} |`);
  lines.push(`| Title | ${cell(title)} |`);
  lines.push(`| Family | ${cell(family.name)} |`);
  lines.push(`| Pass | ${cell(family.pass)} |`);
  lines.push(`| Record table | \`${family.source}\` (\`DIAGNOSTIC_RECORDS\`) |`);
  lines.push(`| Implemented | ${implemented ? "yes" : "no"} |`);

  if (!implemented) {
    lines.push("| Plan record agrees | not applicable (no compiler record yet) |");
  } else {
    const verdict = compare(record, plan);
    const label = verdict.agrees
      ? "yes (title, cause, fix)"
      : verdict.note !== ""
        ? `no — ${verdict.note}`
        : `no — differs on ${verdict.diffs.join(", ")}`;
    lines.push(`| Plan record agrees | ${cell(label)} |`);
  }
  lines.push("");

  if (!implemented) {
    lines.push("## Status", "");
    lines.push(
      "The plan defines this code, but no compiler pass has a record for it yet: the lexer and",
      "parser record tables do not carry it. The wording below is the plan's, not the compiler's.",
      "",
    );
  }

  lines.push("## Cause", "");
  lines.push(implemented ? record.cause : plan?.record?.cause ?? "not stated", "");

  lines.push("## Fix", "");
  lines.push(implemented ? record.fix : plan?.record?.fix ?? "not stated", "");

  if (implemented) {
    lines.push("## Compiler record", "");
    lines.push("```json");
    lines.push(JSON.stringify(pickRecord(record), null, 2));
    lines.push("```", "");
  } else if (plan?.record !== undefined) {
    lines.push("## Plan record", "");
    lines.push("```json");
    lines.push(JSON.stringify(plan.record, null, 2));
    lines.push("```", "");
  }

  if (implemented) {
    lines.push("## Plan comparison", "");
    if (plan === undefined) {
      lines.push("The plan has no page for this code.", "");
    } else {
      lines.push(`Plan page: [${code}](../setu-plan/02-compiler/diagnostics/${code}.md)`, "");
      lines.push("| Field | Compiler record | Plan record | Agrees |", "|---|---|---|---|");
      for (const field of ["severity", "title", "cause", "fix"]) {
        const codeValue = record[field];
        const planValue = plan.record?.[field] ?? "(missing)";
        const agrees = codeValue === planValue ? "yes" : "no";
        lines.push(
          `| ${field} | ${cell(codeValue)} | ${cell(planValue)} | ${agrees} |`,
        );
      }
      lines.push("");
      if (!plan.validJson) {
        lines.push(
          "Note: the plan page's Compiler record block is not valid JSON (a literal backslash",
          "escape inside a string), so it was read leniently for this comparison.",
          "",
        );
      }
    }
  }

  lines.push("---", "");
  lines.push(
    "Generated by `node tools/gen-diagnostic-catalogue.mjs` (WP-020). The plan page is the spec; " +
      "a difference recorded here is reported, never fixed by editing the plan.",
    "",
  );

  return lines.join("\n");
}

async function main() {
  const check = process.argv.includes("--check");
  const tables = new Map();
  for (const family of FAMILIES) tables.set(family.id, await loadTable(family));

  /** code -> { family, record } for the codes the compiler implements today. */
  const implemented = new Map();
  for (const family of FAMILIES) {
    const table = tables.get(family.id);
    for (const code of Object.keys(table)) {
      if (!code.startsWith(family.prefix)) {
        console.error(`record ${code} in ${family.source} is not an ${family.id} code`);
        process.exit(2);
      }
      implemented.set(code, { family, record: pickRecord(table[code]) });
    }
  }

  const codes = new Set([...implemented.keys(), ...planCodes()]);
  const sorted = [...codes].sort();

  /** code -> page text */
  const pages = new Map();
  const disagreements = [];
  const notImplemented = [];

  for (const code of sorted) {
    const family = implemented.get(code)?.family ?? FAMILIES.find((f) => code.startsWith(f.prefix));
    const record = implemented.get(code)?.record;
    const plan = readPlanPage(code);
    pages.set(code, renderPage(family, code, record, plan));
    if (record === undefined) {
      notImplemented.push(code);
      continue;
    }
    const verdict = compare(record, plan);
    if (!verdict.agrees) disagreements.push({ code, verdict, plan, record });
  }

  if (check) {
    const stale = [];
    for (const [code, text] of pages) {
      const file = join(OUT_DIR, `${code}.md`);
      if (!existsSync(file) || readFileSync(file, "utf8") !== text) stale.push(code);
    }
    // The pages this generator owns are the E10xx and E20xx families. The `/^E[12]\d{3}\.md$/`
    // range also holds E29xx, whose pages `tools/gen-diagnostic-catalogue-new.mjs` writes (GAP-15),
    // so the two family prefixes are named here instead of the whole E1xxx/E2xxx range.
    const present = existsSync(OUT_DIR)
      ? readdirSync(OUT_DIR).filter((n) => /^E(?:10|20)\d{2}\.md$/.test(n)).map((n) => n.slice(0, -3))
      : [];
    const extra = present.filter((code) => !pages.has(code));
    if (stale.length > 0 || extra.length > 0) {
      console.error(`catalogue out of date: ${stale.length} stale, ${extra.length} extra`);
      for (const code of stale) console.error(`  stale: ${code}`);
      for (const code of extra) console.error(`  extra: ${code}`);
      console.error("run `node tools/gen-diagnostic-catalogue.mjs`");
      process.exit(1);
    }
    console.log(
      `catalogue in sync: ${pages.size} pages (${implemented.size} implemented, ${notImplemented.length} not implemented), ${disagreements.length} plan disagreements`,
    );
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  for (const [code, text] of pages) writeFileSync(join(OUT_DIR, `${code}.md`), text, "utf8");

  console.log(`wrote ${pages.size} pages to docs/diagnostics/`);
  console.log(`  implemented: ${implemented.size}`);
  console.log(`  not implemented: ${notImplemented.length} (${notImplemented.join(", ")})`);
  console.log(`  plan disagreements: ${disagreements.length}`);
  for (const d of disagreements) {
    const detail = d.verdict.note !== "" ? d.verdict.note : `differs on ${d.verdict.diffs.join(", ")}`;
    console.log(`  - ${d.code}: ${detail}`);
  }
}

await main();
