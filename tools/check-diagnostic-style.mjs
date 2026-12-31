#!/usr/bin/env node
/**
 * Setu compiler — diagnostic message style checker (WP-019).
 *
 * Walks every diagnostic record the compiler's tables define today, applies the wording rules of
 * docs/diagnostics/style-guide.md and reports every violation. With `--write` it also regenerates
 * docs/diagnostics/messages.md, the messages catalogue.
 *
 * Dependency-free: plain Node 20 ESM, no build step of its own. It reads the tables from `dist/`,
 * so run `npm run build` first (the test suite already has).
 *
 *   node tools/check-diagnostic-style.mjs            # check, exit 1 on a violation
 *   node tools/check-diagnostic-style.mjs --write    # regenerate the catalogue, then check
 *
 * Plan: PROC-017 (diagnostic message style), WP-019.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The repository root (this file lives in <root>/tools). */
export const REPO_ROOT = path.resolve(HERE, "..");

/** Where the build lives (`npm run build` writes it); `module` below is a path under it. */
const DIST = path.join(REPO_ROOT, "dist");

/** The catalogue this tool generates, relative to the repository root. */
export const CATALOGUE_PATH = path.join("docs", "diagnostics", "messages.md");

/** The style guide that states the rules, relative to the repository root. */
export const STYLE_GUIDE_PATH = path.join("docs", "diagnostics", "style-guide.md");

/**
 * Every diagnostic table the compiler defines today, and where it is exported.
 *
 * `id` is the name the catalogue and the checker report the table under; `module` is the path
 * under `dist/` after a build (`src/…` for the compiler, `process/…` for the process code);
 * `exportName` is the exported const.
 * Adding a table here is what makes its records part of the catalogue and of the style check.
 */
export const TABLE_SOURCES = Object.freeze([
  { id: "lexer", module: "src/frontend/lexer.js", exportName: "DIAGNOSTIC_RECORDS", family: "E10xx lexical" },
  { id: "parser", module: "src/frontend/parser.js", exportName: "DIAGNOSTIC_RECORDS", family: "E20xx syntax" },
  { id: "cst-to-ast", module: "src/frontend/cst-to-ast.js", exportName: "AST_DIAGNOSTIC_RECORDS", family: "E29xx AST" },
  { id: "name-resolution", module: "src/frontend/name-resolution.js", exportName: "DIAGNOSTIC_RECORDS", family: "E30xx names" },
  { id: "import-resolver", module: "src/frontend/import-resolver.js", exportName: "DIAGNOSTIC_RECORDS", family: "E30xx modules" },
  { id: "typecheck", module: "src/typecheck/diagnostics.js", exportName: "DIAGNOSTIC_RECORDS", family: "E40xx types" },
  { id: "exhaustiveness", module: "src/exhaustiveness/diagnostics.js", exportName: "DIAGNOSTIC_RECORDS", family: "E4031 / W1006 match" },
  { id: "traits", module: "src/traits/resolve.js", exportName: "TRAIT_DIAGNOSTIC_RECORDS", family: "E30xx traits" },
  { id: "option-result", module: "src/option-result/ergonomics.js", exportName: "ERGONOMICS_RECORDS", family: "E40xx ergonomics" },
  { id: "backend-js", module: "src/backend/js/emit.js", exportName: "JS_BACKEND_DIAGNOSTIC_RECORDS", family: "E89xx JavaScript backend" },
  { id: "hir", module: "src/hir/lower.js", exportName: "HIR_DIAGNOSTIC_RECORDS", family: "E2903 HIR" },
  { id: "mono", module: "src/mono/diagnostics.js", exportName: "MONO_DIAGNOSTIC_RECORDS", family: "E30xx / E40xx monomorphisation" },
  { id: "effects", module: "src/effects/check.js", exportName: "DIAGNOSTIC_RECORDS", family: "E50xx effects" },
  { id: "capabilities", module: "src/effects/capabilities.js", exportName: "CAPABILITY_DIAGNOSTIC_RECORDS", family: "E50xx capabilities" },
  { id: "contracts", module: "src/contracts/check.js", exportName: "DIAGNOSTIC_RECORDS", family: "E50xx / W10xx contracts" },
  { id: "handlers", module: "src/handlers/lower.js", exportName: "HANDLER_DIAGNOSTIC_RECORDS", family: "E50xx handlers" },
  { id: "ownership", module: "src/ownership/check.js", exportName: "DIAGNOSTIC_RECORDS", family: "E60xx ownership" },
  { id: "concurrency", module: "src/concurrency/check.js", exportName: "DIAGNOSTIC_RECORDS", family: "E60xx concurrency" },
  { id: "closures", module: "src/closures/convert.js", exportName: "CLOSURE_DIAGNOSTIC_RECORDS", family: "W1047 closures" },
  { id: "duplicates", module: "src/duplicates/check.js", exportName: "DUPLICATE_DIAGNOSTIC_RECORDS", family: "W1050 duplicates" },
  { id: "migrate", module: "src/migrate/deprecation.js", exportName: "DEPRECATION_DIAGNOSTIC_RECORDS", family: "W10xx deprecation" },
  { id: "agents", module: "src/agents/check.js", exportName: "AGENT_DIAGNOSTIC_RECORDS", family: "E90xx agents" },
  { id: "prompt", module: "src/agents/prompt.js", exportName: "PROMPT_DIAGNOSTIC_RECORDS", family: "E90xx prompt" },
  { id: "summary", module: "process/summary/emit.js", exportName: "SUMMARY_DIAGNOSTIC_RECORDS", family: "SUM-W0xx summary" },
  { id: "backend-wasm", module: "src/backend/wasm/diagnostics.js", exportName: "WASM_BACKEND_DIAGNOSTIC_RECORDS", family: "E894x WASM backend" },
  { id: "backend-ts", module: "src/backend/ts/diagnostics.js", exportName: "TS_BACKEND_DIAGNOSTIC_RECORDS", family: "E895x TypeScript backend" },
  { id: "backend-dart", module: "src/backend/dart/diagnostics.js", exportName: "DART_BACKEND_DIAGNOSTIC_RECORDS", family: "E896x Dart backend" },
  { id: "backend-py", module: "src/backend/py/emit.js", exportName: "PY_BACKEND_DIAGNOSTIC_RECORDS", family: "E897x Python backend" },
  { id: "backend-java", module: "src/backend/java/emit.js", exportName: "JAVA_BACKEND_DIAGNOSTIC_RECORDS", family: "E898x Java backend" },
  { id: "backend-go", module: "src/backend/go/emit.js", exportName: "GO_BACKEND_DIAGNOSTIC_RECORDS", family: "E899x Go backend" },
  { id: "backend-zig", module: "src/backend/zig/diagnostics.js", exportName: "ZIG_BACKEND_DIAGNOSTIC_RECORDS", family: "E88xx Zig backend" },
  { id: "backend-rust", module: "src/backend/rust/diagnostics.js", exportName: "RUST_BACKEND_DIAGNOSTIC_RECORDS", family: "E91xx Rust backend" },
  { id: "backend-cs", module: "src/backend/cs/diagnostics.js", exportName: "CS_BACKEND_DIAGNOSTIC_RECORDS", family: "E92xx C# backend" },
  { id: "backend-cpp", module: "src/backend/cpp/diagnostics.js", exportName: "CPP_BACKEND_DIAGNOSTIC_RECORDS", family: "E93xx C++ backend" },
  { id: "backend-swift", module: "src/backend/swift/diagnostics.js", exportName: "SWIFT_BACKEND_DIAGNOSTIC_RECORDS", family: "E94xx Swift backend" },
  { id: "backend-kotlin", module: "src/backend/kotlin/diagnostics.js", exportName: "KOTLIN_BACKEND_DIAGNOSTIC_RECORDS", family: "E95xx Kotlin backend" },
  { id: "backend-sql", module: "src/backend/sql/diagnostics.js", exportName: "SQL_BACKEND_DIAGNOSTIC_RECORDS", family: "E96xx SQL backend" },
  { id: "backend-php", module: "src/backend/php/diagnostics.js", exportName: "PHP_BACKEND_DIAGNOSTIC_RECORDS", family: "E97xx PHP backend" },
  { id: "backend-ruby", module: "src/backend/ruby/diagnostics.js", exportName: "RUBY_BACKEND_DIAGNOSTIC_RECORDS", family: "E98xx Ruby backend" },
  { id: "backend-lua", module: "src/backend/lua/diagnostics.js", exportName: "LUA_BACKEND_DIAGNOSTIC_RECORDS", family: "E99xx Lua backend" },
]);

/**
 * The rules of the style guide, one entry per rule id the checker can report.
 *
 * `machine` is true when the checker enforces it; a `false` entry is a reviewed rule that no
 * machine can decide (for example "the cause names what the compiler saw"). The guide carries the
 * same table, and tests/diagnostics/style.test.ts asserts the two lists agree.
 */
export const RULES = Object.freeze([
  { id: "DS-01", field: "record", rule: "Every record has code, severity, title, cause and fix, each a non-empty string.", machine: true },
  { id: "DS-02", field: "code", rule: "The code is E or W followed by four digits, and the table key is the code.", machine: true },
  { id: "DS-03", field: "severity", rule: "The severity is 'error' or 'warning' and matches the code prefix: E is error, W is warning.", machine: true },
  { id: "DS-04", field: "title", rule: "One line, no trailing period, no double or trailing space, at most 60 characters.", machine: true },
  { id: "DS-05", field: "title", rule: "Sentence case: a capital first letter, a digit, or a language token or keyword when that token is the subject; no capital inside a word unless it is a proper noun, a type name, an acronym or a code token.", machine: true },
  { id: "DS-06", field: "cause", rule: "One line, starts with a capital letter, ends with a period, at most 160 characters.", machine: true },
  { id: "DS-07", field: "cause", rule: "Names what the compiler saw: no vague demonstrative opener (This, That, It, These, Those) and no 'should', 'will' or 'must'.", machine: true },
  { id: "DS-08", field: "fix", rule: "One line, starts with a capital letter, ends with a period, at most 160 characters, no 'should', 'will' or 'must'.", machine: true },
  { id: "DS-09", field: "fix", rule: "An imperative sentence: the first word is a verb, not a determiner or a pronoun.", machine: true },
  { id: "DS-10", field: "all", rule: "Plain text: no markdown emphasis, no link, no HTML, no tab, no exclamation mark for emphasis.", machine: true },
  { id: "DS-11", field: "record", rule: "The cause states the observation in the present tense and the fix does not restate the cause.", machine: false },
  { id: "DS-12", field: "record", rule: "The wording matches the plan's Compiler record for the same code; a record the plan does not carry is reported as a gap.", machine: false },
]);

/** Rules the checker can report, by id, for the report and the test. */
export const MACHINE_RULES = Object.freeze(RULES.filter((r) => r.machine).map((r) => r.id));

/**
 * Words that may carry a capital letter after the first one inside a message: proper nouns, the
 * language's own type names, acronyms and code tokens. Anything else must be sentence case.
 */
export const IDENTIFIER_WORDS = Object.freeze([
  "API", "AST", "BOM", "CR", "CRLF", "FFFF", "HIR", "JavaScript", "LF", "Option", "PascalCase",
  "PHP", "Result", "Setu", "SIR", "TypeScript", "UTF", "WASI", "WASM", "WebAssembly", "xNN",
]);

/**
 * Keywords a title may open with in lower case, because the keyword is the subject of the
 * message (E4036: "if let on a value that is not an Option or Result"; E5008: "pure function
 * calls an impure function", where `pure` is the keyword that makes the function pure).
 */
export const TITLE_KEYWORDS = Object.freeze([
  "if", "let", "match", "for", "while", "loop", "fn", "type", "struct", "enum", "trait", "impl",
  "import", "pub", "return", "where", "when", "case", "as", "in", "else", "pure",
]);

/**
 * The one reason the four summary codes are recorded as a deviation: the summary format numbers its
 * own warnings in the SUM-Wnnn namespace, not in the compiler's E/W and four digits.
 */
const SUMMARY_CODE_DEVIATION =
  "The code is SUM-Wnnn, the summary format's own namespace, not E or W and four digits: WP-040 " +
  "numbers the four summary warnings there, the summary format prints the code and " +
  "tests/summary/emit.test.ts asserts it, so the code is not renamed. Recorded for GAP-5; the " +
  "record lives in process/summary/emit.ts and has no plan page.";

/**
 * Records that are known to break a rule, with the reason, and are left as they are.
 *
 * The wording of a message is fixed by the plan (docs/setu-plan/02-compiler/diagnostics), which
 * WP-019 must not edit, and the record itself lives in src/**, which WP-019 does not own. A
 * deviation here is a defect to fix in the work package that owns the message, not a licence for
 * a new message to break the same rule: an entry is only valid while the record still breaks it,
 * which the test checks.
 *
 * The four SUM-Wnnn entries are the codes the summary format numbers for itself (WP-040): DS-02
 * asks for E or W and four digits, and the summary codes are neither, which is recorded rather
 * than fixed. Every other entry is a wording defect in a record GAP-5 does not own.
 */
export const DEVIATIONS = Object.freeze({
  E8901:
    "The cause opens with 'This' and describes the work package rather than the source the compiler saw " +
    "(\"This work package emits functions, constants, structs, enums and type aliases only.\"). " +
    "Recorded for WP-019; the record lives in src/backend/js/emit.ts and has no plan page.",
  "SUM-W001": SUMMARY_CODE_DEVIATION,
  "SUM-W002": SUMMARY_CODE_DEVIATION,
  "SUM-W003": SUMMARY_CODE_DEVIATION,
  "SUM-W004": SUMMARY_CODE_DEVIATION,
});

/** The allowed lengths of a message field. */
export const LIMITS = Object.freeze({ title: 60, cause: 160, fix: 160 });

const DETERMINERS = new Set(["The", "A", "An", "This", "That", "These", "Those", "It", "You", "There", "Its"]);

const MODALS = /\b(should|will|must)\b/i;

/**
 * Load every diagnostic table from `dist/`.
 *
 * @returns {Promise<{tables: {id: string, module: string, family: string, records: object[]}[], records: object[]}>}
 */
export async function loadDiagnosticTables() {
  const tables = [];
  for (const source of TABLE_SOURCES) {
    const file = path.join(DIST, source.module);
    let mod;
    try {
      mod = await import(pathToFileURL(file).href);
    } catch (error) {
      throw new Error(
        `cannot load ${source.module} from dist/: run 'npm run build' first (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    const table = mod[source.exportName];
    if (table === null || typeof table !== "object") {
      throw new Error(`${source.module} does not export the table ${source.exportName}`);
    }
    const records = Object.keys(table).map((key) => ({ table: source.id, key, ...table[key] }));
    tables.push({ id: source.id, module: source.module, family: source.family, records });
  }
  return { tables, records: tables.flatMap((t) => t.records) };
}

/** True when `text` is a single line with no tab. */
function singleLine(text) {
  return !/[\n\r\t]/.test(text);
}

/** True when the first character may open a title under DS-05. */
function titleOpensCorrectly(title) {
  const first = title[0] ?? "";
  if (/[A-Z]/.test(first)) return true;
  if (/[0-9]/.test(first)) return true;
  // A language token used as the subject: ? applied to ... / #! ...
  if (/[?!@#$%&*+_.:]/.test(first)) return true;
  // A keyword used as the subject: if let on a value ...
  const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(title)?.[0] ?? "";
  return TITLE_KEYWORDS.includes(word);
}

/** The words of `text` that carry a capital letter after their first, and are not allowed to. */
function unexplainedCapitals(text) {
  const offenders = [];
  for (const token of text.match(/[A-Za-z0-9'’-]+/g) ?? []) {
    // A token with a digit or a hyphen is a code token (0-9a-fA-F, UTF-8, a_i, ...): skip it.
    if (/[0-9-]/.test(token)) continue;
    if (!/[A-Z]/.test(token.slice(1))) continue;
    if (IDENTIFIER_WORDS.includes(token)) continue;
    offenders.push(token);
  }
  return offenders;
}

/** Check one record against the machine rules. Returns `{rule, message}` entries. */
export function checkRecord(record) {
  const hits = [];
  const add = (rule, message) => hits.push({ rule, message });
  const { key, code, severity, title, cause, fix } = record;

  // DS-01 — the record has all four fields, each a non-empty string.
  for (const [name, value] of Object.entries({ code, severity, title, cause, fix })) {
    if (typeof value !== "string" || value.trim() === "") {
      add("DS-01", `the field '${name}' is missing or empty`);
    }
  }
  if (hits.some((h) => h.rule === "DS-01")) return hits;

  // DS-02 — code shape, and the key is the code.
  if (!/^[EW][0-9]{4}$/.test(code)) add("DS-02", `the code '${code}' is not E or W followed by four digits`);
  if (key !== undefined && key !== code) add("DS-02", `the table key '${key}' differs from the record's code '${code}'`);

  // DS-03 — severity, and it matches the code prefix.
  if (severity !== "error" && severity !== "warning") add("DS-03", `the severity '${severity}' is not 'error' or 'warning'`);
  else if ((code[0] === "E") !== (severity === "error")) {
    add("DS-03", `the severity '${severity}' does not match the code prefix '${code[0]}'`);
  }

  // DS-04 — the title is one line, has no trailing period, and is short.
  if (!singleLine(title)) add("DS-04", "the title is not one line");
  if (title.endsWith(".")) add("DS-04", "the title ends with a period");
  if (/\s$/.test(title) || /^\s/.test(title)) add("DS-04", "the title has leading or trailing whitespace");
  if (/\s{2,}/.test(title)) add("DS-04", "the title has a double space");
  if (title.length > LIMITS.title) add("DS-04", `the title is ${title.length} characters, over the limit of ${LIMITS.title}`);
  if (/[.!?]\s/.test(title.replace(/^\?/, ""))) add("DS-04", "the title runs into a second sentence");

  // DS-05 — sentence case.
  if (!titleOpensCorrectly(title)) {
    add("DS-05", `the title opens with '${title.slice(0, 12)}', which is neither a capital letter, a digit, a language token nor a keyword`);
  }
  for (const word of unexplainedCapitals(title)) {
    add("DS-05", `the title has the unexplained capital in '${word}'`);
  }

  // DS-06 — the cause is one sentence, a capital then a period.
  if (!singleLine(cause)) add("DS-06", "the cause is not one line");
  if (!/^[A-Z]/.test(cause)) add("DS-06", "the cause does not start with a capital letter");
  if (!cause.endsWith(".")) add("DS-06", "the cause does not end with a period");
  if (/\s{2,}/.test(cause)) add("DS-06", "the cause has a double space");
  if (cause.length > LIMITS.cause) add("DS-06", `the cause is ${cause.length} characters, over the limit of ${LIMITS.cause}`);

  // DS-07 — the cause names what the compiler saw.
  const causeFirst = cause.split(/\s+/)[0] ?? "";
  if (["This", "That", "It", "These", "Those"].includes(causeFirst)) {
    add("DS-07", `the cause opens with the vague '${causeFirst}' instead of naming what the compiler saw`);
  }
  if (MODALS.test(cause)) add("DS-07", "the cause uses 'should', 'will' or 'must'");
  for (const word of unexplainedCapitals(cause)) {
    add("DS-05", `the cause has the unexplained capital in '${word}'`);
  }

  // DS-08 — the fix is one sentence, a capital then a period.
  if (!singleLine(fix)) add("DS-08", "the fix is not one line");
  if (!/^[A-Z]/.test(fix)) add("DS-08", "the fix does not start with a capital letter");
  if (!fix.endsWith(".")) add("DS-08", "the fix does not end with a period");
  if (/\s{2,}/.test(fix)) add("DS-08", "the fix has a double space");
  if (fix.length > LIMITS.fix) add("DS-08", `the fix is ${fix.length} characters, over the limit of ${LIMITS.fix}`);
  if (MODALS.test(fix)) add("DS-08", "the fix uses 'should', 'will' or 'must'");
  for (const word of unexplainedCapitals(fix)) {
    add("DS-05", `the fix has the unexplained capital in '${word}'`);
  }

  // DS-09 — the fix is an imperative sentence.
  const fixFirst = fix.split(/\s+/)[0] ?? "";
  if (DETERMINERS.has(fixFirst)) {
    add("DS-09", `the fix opens with '${fixFirst}', which is not an imperative verb`);
  }

  // DS-10 — plain text. A backtick span is a code token (`__type`), not markup: strip the spans
  // before looking for emphasis, a link or a tag.
  for (const [name, text] of Object.entries({ title, cause, fix })) {
    const plain = text.replace(/`[^`]*`/g, " ");
    if (/\*\*|__|\[[^\]]*\]\([^)]*\)|<[a-zA-Z/][^>]*>/.test(plain)) add("DS-10", `the ${name} carries markup`);
    if (/(?<!#)!(?!=)/.test(plain)) add("DS-10", `the ${name} has an exclamation mark for emphasis`);
  }

  return hits;
}

/**
 * Check every record of every table.
 *
 * @returns {{recordCount: number, codeCount: number, codes: string[], tables: object[],
 *            violations: object[], deviations: object[], staleDeviations: string[],
 *            duplicates: object[]}}
 */
export function checkAll(loaded) {
  const violations = [];
  const deviations = [];
  const codes = [];
  const seen = new Map();
  const duplicates = [];

  for (const record of loaded.records) {
    codes.push(record.code);
    const hits = checkRecord(record);
    if (seen.has(record.code)) {
      const first = seen.get(record.code);
      duplicates.push({
        code: record.code,
        tables: [first.table, record.table],
        identical: first.title === record.title && first.cause === record.cause && first.fix === record.fix && first.severity === record.severity,
      });
    } else {
      seen.set(record.code, record);
    }
    for (const hit of hits) {
      const entry = { code: record.code, table: record.table, rule: hit.rule, message: hit.message };
      const note = DEVIATIONS[record.code];
      if (note === undefined) violations.push(entry);
      else deviations.push({ ...entry, note });
    }
  }

  const staleDeviations = Object.keys(DEVIATIONS).filter((code) => !deviations.some((d) => d.code === code));

  return {
    recordCount: loaded.records.length,
    codeCount: new Set(codes).size,
    codes: [...new Set(codes)].sort(),
    tables: loaded.tables.map((t) => ({ id: t.id, module: t.module, family: t.family, records: t.records.length })),
    violations,
    deviations,
    staleDeviations,
    duplicates,
  };
}

/** Escape a string for a markdown table cell. */
function cell(text) {
  return String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Render docs/diagnostics/messages.md from the loaded tables. Deterministic: same input, same bytes. */
export function renderCatalogue(loaded) {
  const report = checkAll(loaded);
  // One row per code, sorted by code. A code defined in two tables is one message with two
  // homes: the copies agree (the checker reports a duplicate that differs), so the row names
  // both tables.
  const byCode = new Map();
  for (const record of loaded.records) {
    const existing = byCode.get(record.code);
    if (existing === undefined) byCode.set(record.code, { record, tables: [record.table] });
    else existing.tables.push(record.table);
  }
  const rows = [...byCode.values()].sort((a, b) => (a.record.code < b.record.code ? -1 : a.record.code > b.record.code ? 1 : 0));

  const lines = [];
  lines.push("# Diagnostic messages catalogue");
  lines.push("");
  lines.push("<!-- Generated by tools/check-diagnostic-style.mjs --write. Do not edit by hand. -->");
  lines.push("");
  lines.push(
    "Every diagnostic message the Setu compiler defines today: one row per record in the compiler's",
  );
  lines.push("diagnostic tables, sorted by code. The wording rules these messages follow are in");
  lines.push("[style-guide.md](style-guide.md). The plan's 320 diagnostic pages are in");
  lines.push("`docs/setu-plan/02-compiler/diagnostics/`; a code that has no plan page is a gap, not a");
  lines.push("licence to invent one.");
  lines.push("");
  lines.push(`**Codes:** ${report.codeCount} · **Records:** ${report.recordCount} · **Tables:** ${report.tables.length}`);
  lines.push("");
  lines.push("One row per code. Where a code is defined in more than one table, the Table column names");
  lines.push("each of them; the copies carry the same text.");
  lines.push("");
  lines.push("## Records by code");
  lines.push("");
  lines.push("| Code | Severity | Title | Cause | Fix | Table |");
  lines.push("|---|---|---|---|---|---|");
  for (const { record, tables } of rows) {
    lines.push(
      `| ${cell(record.code)} | ${cell(record.severity)} | ${cell(record.title)} | ${cell(record.cause)} | ${cell(record.fix)} | ${cell(tables.join(", "))} |`,
    );
  }
  lines.push("");
  lines.push("## Tables");
  lines.push("");
  lines.push("| Table | Module | Family | Records |");
  lines.push("|---|---|---|---|");
  for (const t of report.tables) {
    lines.push(`| ${cell(t.id)} | \`src/${cell(t.module.replace(/\.js$/, ".ts"))}\` | ${cell(t.family)} | ${t.records} |`);
  }
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  lines.push(`- ${report.recordCount} records carry ${report.codeCount} distinct codes; the table above has one row per code.`);
  const shared = rows.filter((row) => row.tables.length > 1);
  if (shared.length === 0) {
    lines.push("- No code is defined in more than one table.");
  } else {
    lines.push(
      `- ${shared.length} codes are defined in more than one table (` +
        `${shared.map((row) => `${row.record.code} in ${row.tables.join(" and ")}`).join(", ")}); ` +
        "the copies carry the same text; the checker reports a duplicate whose copies differ.",
    );
  }
  lines.push("");
  return lines.join("\n");
}

/** A human-readable report of the check. */
export function formatReport(loaded, report) {
  const lines = [];
  lines.push("diagnostic message style check (WP-019)");
  lines.push(`  tables: ${report.tables.length}  records: ${report.recordCount}  codes: ${report.codeCount}`);
  for (const t of report.tables) lines.push(`    ${t.id.padEnd(18)} ${String(t.records).padStart(3)}  ${t.family}`);
  if (report.violations.length === 0) lines.push("  violations: 0");
  else {
    lines.push(`  violations: ${report.violations.length}`);
    for (const v of report.violations) lines.push(`    ${v.code} [${v.table}] ${v.rule} ${v.message}`);
  }
  if (report.deviations.length > 0) {
    lines.push(`  documented deviations: ${report.deviations.length}`);
    for (const d of report.deviations) lines.push(`    ${d.code} ${d.rule} ${d.message}`);
  }
  for (const code of report.staleDeviations) {
    lines.push(`  STALE deviation: ${code} no longer breaks a rule — remove it from DEVIATIONS and the style guide`);
  }
  for (const d of report.duplicates) {
    lines.push(`  duplicate code: ${d.code} in ${d.tables.join(" and ")} (${d.identical ? "identical text" : "TEXT DIFFERS"})`);
  }
  return lines.join("\n");
}

/** True when the check is green: no violations, no stale deviation, no contradicting duplicate. */
export function isClean(report) {
  return (
    report.violations.length === 0 &&
    report.staleDeviations.length === 0 &&
    report.duplicates.every((d) => d.identical)
  );
}

async function main(argv) {
  const write = argv.includes("--write");
  const loaded = await loadDiagnosticTables();

  if (write) {
    const target = path.join(REPO_ROOT, CATALOGUE_PATH);
    writeFileSync(target, renderCatalogue(loaded), "utf8");
    console.log(`wrote ${CATALOGUE_PATH}`);
  }

  const report = checkAll(loaded);
  console.log(formatReport(loaded, report));

  if (!write) {
    const current = readFileSync(path.join(REPO_ROOT, CATALOGUE_PATH), "utf8");
    if (current !== renderCatalogue(loaded)) {
      console.log(`  STALE catalogue: ${CATALOGUE_PATH} does not match the tables — run 'node tools/check-diagnostic-style.mjs --write'`);
      process.exitCode = 1;
      return;
    }
    console.log("  catalogue: current");
  }

  if (!isClean(report)) process.exitCode = 1;
  else console.log("  STYLE CHECK PASSED");
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
