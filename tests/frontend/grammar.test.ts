/** Acceptance tests for WP-001: grammar/setu.ebnf and its generator (tools/gen_grammar.py).
 *
 * The plan makes the grammar file the single source: parser tables, the formatter and
 * syntax highlighting are generated from it (docs/setu-plan/01-language/grammar/
 * grammar-change.md, ADR-057; the GRAM-012 precedence table is the operator table).
 * These tests read the plan pages and the grammar file, then check the generated tables
 * against them — they do not restate the generated values.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

/** Repository root: this file compiles to <root>/dist/tests/frontend/grammar.test.js. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRAMMAR_FILE = join(ROOT, "grammar", "setu.ebnf");
const TABLES_FILE = join(ROOT, "src", "frontend", "grammar.ts");
const GENERATOR = join(ROOT, "tools", "gen_grammar.py");
const GRAMMAR_PAGES = join(ROOT, "docs", "setu-plan", "01-language", "grammar");
const PAGE_LABEL = /^\(\* @page (\S+)(?: — ([A-Z]+-\d+))?.*?\*\)$/;

interface PrecedenceLevel {
  readonly level: number;
  readonly operators: readonly string[];
  readonly associativity: string;
  readonly note: string;
}
interface RuleEntry {
  readonly name: string;
  readonly page: string;
  readonly docId: string;
}
interface HighlightGroup {
  readonly name: string;
  readonly terminals: readonly string[];
  readonly rules: readonly string[];
}
interface TokenTable {
  readonly keywords: readonly string[];
  readonly operators: readonly string[];
  readonly punctuation: readonly string[];
}
interface Tables {
  readonly GENERATED_FROM: string;
  readonly GRAMMAR_VERSION: string;
  readonly PRECEDENCE: readonly PrecedenceLevel[];
  readonly KEYWORDS: readonly string[];
  readonly OPERATORS: readonly string[];
  readonly PUNCTUATION: readonly string[];
  readonly TOKENS: TokenTable;
  readonly RULES: readonly RuleEntry[];
  readonly HIGHLIGHT_GROUPS: readonly HighlightGroup[];
}

function at<T>(items: readonly T[], index: number, what: string): T {
  const value = items[index];
  if (value === undefined) throw new Error(`missing ${what} at index ${index}`);
  return value;
}

/** The generated tables, loaded from dist so a missing tables.ts fails the test, not the build. */
async function tables(): Promise<Tables> {
  const url = pathToFileURL(join(ROOT, "dist", "src", "frontend", "grammar.js")).href;
  return (await import(url)) as Tables;
}

/** Trim trailing whitespace per line and drop blank lines at both ends. */
function normalize(text: string): string {
  const lines = text.split("\n").map((line) => line.replace(/\s+$/, ""));
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/** The ```ebnf block of a plan page, or null when the page has none. */
function ebnfBlock(page: string): string | null {
  const text = readFileSync(join(GRAMMAR_PAGES, page), "utf8");
  const match = /```ebnf\n([\s\S]*?)```/.exec(text);
  return match === null ? null : normalize(match[1] ?? "");
}

/** The 19 grammar pages of the plan, with the Doc ID each one declares. */
function grammarPages(): Map<string, { docId: string; block: string }> {
  const pages = new Map<string, { docId: string; block: string }>();
  for (const file of readdirSync(GRAMMAR_PAGES).sort()) {
    if (!file.endsWith(".md") || file === "INDEX.md") continue;
    const text = readFileSync(join(GRAMMAR_PAGES, file), "utf8");
    const id = /\*\*Doc ID:\*\*\s*([A-Z]+-\d+)/.exec(text);
    const block = ebnfBlock(file);
    assert.ok(block !== null, `${file} has a fenced ebnf block`);
    pages.set(file, { docId: id === null ? "" : (id[1] ?? ""), block: block ?? "" });
  }
  return pages;
}

/** The grammar file split into its labelled sections: page file name -> body. */
function sections(text: string): Map<string, { docId: string; body: string }> {
  const out = new Map<string, { docId: string; body: string }>();
  let current: string | null = null;
  let docId = "";
  let body: string[] = [];
  const flush = (): void => {
    if (current !== null) out.set(current, { docId, body: normalize(body.join("\n")) });
  };
  for (const line of text.split("\n")) {
    const label = PAGE_LABEL.exec(line.trim());
    if (label !== null) {
      flush();
      current = label[1] ?? "";
      docId = label[2] ?? "";
      body = [];
      continue;
    }
    if (current !== null) body.push(line);
  }
  flush();
  return out;
}

/** Every production name the grammar file declares (`name = ...` at the start of a line). */
function declaredRules(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split("\n")) {
    const m = /^([a-z][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m !== null && m[1] !== undefined) names.add(m[1]);
  }
  return names;
}

/** Parse a GRAM-012 precedence table block (`prec <n> <operators> [(note)]` lines). */
function parsePrecedence(block: string): PrecedenceLevel[] {
  const rows: PrecedenceLevel[] = [];
  for (const line of block.split("\n")) {
    const m = /^prec\s+(\d+)\s+(.+?)\s*$/.exec(line.trim());
    if (m === null) continue;
    let rest = m[2] ?? "";
    let note = "";
    const withNote = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(rest);
    if (withNote !== null) {
      rest = withNote[1] ?? "";
      note = (withNote[2] ?? "").trim();
    }
    rows.push({
      level: Number(m[1]),
      operators: rest.split(/\s+/).filter((op) => op.length > 0),
      associativity: note.includes("right associative") ? "right" : "left",
      note,
    });
  }
  return rows;
}

/** The GRAM-012 precedence table as the plan's operators.md block gives it. */
function planPrecedence(): PrecedenceLevel[] {
  const block = ebnfBlock("operators.md");
  assert.ok(block !== null, "operators.md has a fenced ebnf block");
  return parsePrecedence(block ?? "");
}

/** The precedence table block carried inside grammar/setu.ebnf. */
function grammarPrecedenceBlock(text: string): string {
  const block = /\(\* @prec \*\)\n([\s\S]*?)\n\(\* @end \*\)/.exec(text);
  assert.ok(block !== null, "grammar/setu.ebnf carries a @prec block");
  return normalize(block?.[1] ?? "");
}

/** Run the generator; never throws on a non-zero exit. */
function runGenerator(args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("python3", [GENERATOR, ...args], { cwd: ROOT, encoding: "utf8" });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

test("grammar/setu.ebnf exists and declares a rule for every grammar page", () => {
  assert.ok(existsSync(GRAMMAR_FILE), "grammar/setu.ebnf exists");
  const text = readFileSync(GRAMMAR_FILE, "utf8");

  const pages = grammarPages();
  assert.equal(pages.size, 19, "the plan has 19 grammar pages (GRAM-001 … GRAM-019)");

  const blocks = sections(text);
  for (const [page, plan] of pages) {
    const section = blocks.get(page);
    assert.ok(section !== undefined, `grammar/setu.ebnf has a labelled rule block for ${page}`);
    assert.equal(section.docId, plan.docId, `the ${page} block is labelled ${plan.docId}`);
    assert.ok(
      section.body.includes(plan.block),
      `the ${page} block carries that page's ebnf block text`,
    );
  }

  // and the page blocks are real productions, not just quoted text
  const declared = declaredRules(text);
  const expected = [
    "ident", "int", "string", "comment", // GRAM-001 lexical
    "type", "fnType", "union", // GRAM-002 types
    "expr", "call", "arg", "pipe", // GRAM-003 expressions
    "stmt", "block", // GRAM-004 statements
    "decl", "fnDecl", // GRAM-005 declarations
    "pat", // GRAM-006 patterns
    "generic", // GRAM-007 generics
    "effects", "effectDecl", "handle", // GRAM-008 effects
    "agentDecl", "agentItem", "taskDecl", // GRAM-009 agents
    "macroDecl", "quote", "expand", // GRAM-010 macros
    "literal", // GRAM-011 literals
    "attribute", // GRAM-013 attributes
    "lineComment", "docComment", "blockComment", // GRAM-014 comments
    "manifest", "key", "value", // GRAM-015 packages
    "spawnExpr", "selectExpr", "arm", // GRAM-016 concurrency
    "tryStmt", "catchClause", "throwStmt", // GRAM-017 error handling
  ];
  for (const name of expected) {
    assert.ok(declared.has(name), `grammar/setu.ebnf declares the rule ${name}`);
  }
  assert.ok(declared.size > expected.length, "the grammar declares supporting rules too");
});

test("the GRAM-012 operator table is generated from grammar/setu.ebnf", async () => {
  const plan = planPrecedence();
  assert.equal(plan.length, 15, "operators.md lists 15 precedence levels (the parser's table)");

  const grammarText = readFileSync(GRAMMAR_FILE, "utf8");
  assert.equal(
    grammarPrecedenceBlock(grammarText),
    normalize(ebnfBlock("operators.md") ?? ""),
    "the @prec block is the GRAM-012 block from operators.md, verbatim",
  );

  const generated = await tables();
  assert.equal(generated.PRECEDENCE.length, 15, "the generated table has 15 levels");
  assert.deepEqual(
    generated.PRECEDENCE.map((row) => row.level),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    "levels 1…15 in order",
  );
  for (let i = 0; i < plan.length; i += 1) {
    const want = at(plan, i, "plan precedence level");
    const got = at(generated.PRECEDENCE, i, "generated precedence level");
    assert.equal(got.level, want.level, `level ${want.level} number`);
    assert.deepEqual(got.operators, want.operators, `level ${want.level} operators, in order`);
    assert.equal(got.associativity, want.associativity, `level ${want.level} associativity`);
  }

  // the plan states right associativity for one level only
  const right = generated.PRECEDENCE.filter((row) => row.associativity === "right");
  assert.equal(right.length, 1, "exactly one level is right associative");
  assert.equal(at(right, 0, "right associative level").level, 15);
  assert.equal(at(right, 0, "right associative level").note, "right associative");
});

test("the generator emits parser tables and syntax highlighting from the grammar file", async () => {
  const generated = await tables();
  const text = readFileSync(GRAMMAR_FILE, "utf8");
  const declared = declaredRules(text);

  assert.equal(generated.GENERATED_FROM, "grammar/setu.ebnf");
  assert.equal(generated.GRAMMAR_VERSION, "0.1");
  assert.equal(
    readFileSync(TABLES_FILE, "utf8").split("\n")[0],
    "// generated from grammar/setu.ebnf — do not edit",
    "the generated file carries the do-not-edit header",
  );

  // rule-name index: one entry per production, sorted, attributed to its page
  assert.equal(generated.RULES.length, declared.size, "every production is in the rule index");
  assert.deepEqual(
    generated.RULES.map((rule) => rule.name),
    [...declared].sort(),
    "the rule index is the sorted list of productions",
  );
  for (const rule of generated.RULES) {
    assert.ok(rule.page.length > 0, `rule ${rule.name} is attributed to a page`);
  }
  const fnDecl = generated.RULES.find((rule) => rule.name === "fnDecl");
  assert.equal(fnDecl?.page, "declarations.md");
  assert.equal(fnDecl?.docId, "GRAM-005");
  const precRow = generated.RULES.find((rule) => rule.name === "pipe");
  assert.equal(precRow?.docId, "GRAM-003");

  // lexical token tables: sorted, disjoint, and drawn from the grammar
  for (const [name, list] of [
    ["KEYWORDS", generated.KEYWORDS],
    ["OPERATORS", generated.OPERATORS],
    ["PUNCTUATION", generated.PUNCTUATION],
  ] as const) {
    assert.deepEqual(list, [...list].sort(), `${name} is sorted`);
  }
  const all = [...generated.KEYWORDS, ...generated.OPERATORS, ...generated.PUNCTUATION];
  assert.equal(new Set(all).size, all.length, "the three token tables do not overlap");
  assert.deepEqual(generated.TOKENS.keywords, generated.KEYWORDS);
  assert.deepEqual(generated.TOKENS.operators, generated.OPERATORS);
  assert.deepEqual(generated.TOKENS.punctuation, generated.PUNCTUATION);
  for (const word of ["fn", "pub", "async", "try", "catch", "throw", "effect", "handle", "with", "macro", "quote", "agent", "task", "tools", "budget", "none", "and", "or"]) {
    assert.ok(generated.KEYWORDS.includes(word), `the keyword table has '${word}'`);
  }
  for (const op of [".", "|>", "??", "==", "->", "=>"]) {
    assert.ok(generated.OPERATORS.includes(op), `the operator table has '${op}'`);
  }
  // every terminal the tables list is quoted in the grammar file, or is one of the
  // operators the grammar file's own GRAM-012 precedence table names
  const sourced = new Set<string>();
  const code = text.replace(/\(\*[\s\S]*?\*\)/g, " ");
  for (const match of code.matchAll(/'([^']*)'/g)) sourced.add(match[1] ?? "");
  for (const row of parsePrecedence(grammarPrecedenceBlock(text))) {
    for (const op of row.operators) sourced.add(op);
  }
  // the dialect also allows a bare ellipsis for "anything here" (lexical.md: comment = '//' ... newline)
  if (/(?:^|\s)\.\.\.(?:\s|$)/.test(code)) sourced.add("...");
  for (const terminal of all) {
    assert.ok(sourced.has(terminal), `terminal '${terminal}' comes from grammar/setu.ebnf`);
  }

  // syntax-highlighting groups
  const group = (name: string): HighlightGroup => {
    const found = generated.HIGHLIGHT_GROUPS.find((g) => g.name === name);
    if (found === undefined) throw new Error(`no highlight group ${name}`);
    return found;
  };
  assert.deepEqual(
    generated.HIGHLIGHT_GROUPS.map((g) => g.name),
    ["keyword", "operator", "punctuation", "comment", "string", "number", "identifier", "type"],
    "the highlight groups are emitted in a fixed order",
  );
  assert.deepEqual(group("keyword").terminals, generated.KEYWORDS);
  assert.deepEqual(group("operator").terminals, generated.OPERATORS);
  assert.deepEqual(group("punctuation").terminals, generated.PUNCTUATION);
  assert.deepEqual(group("comment").rules, ["blockComment", "comment", "docComment", "lineComment"]);
  assert.deepEqual(group("string").rules, ["string"]);
  assert.deepEqual(group("number").rules, ["float", "int"]);
  assert.deepEqual(group("identifier").rules, ["ident"]);
  assert.ok(group("type").rules.includes("type"));
  for (const g of generated.HIGHLIGHT_GROUPS) {
    for (const rule of g.rules) {
      assert.ok(declared.has(rule), `highlight rule ${rule} is a production of the grammar`);
    }
    for (const terminal of g.terminals) {
      assert.ok(all.includes(terminal), `highlight terminal ${terminal} is in the token table`);
    }
  }
});

test("regenerating from the grammar file is byte-identical", () => {
  const committed = readFileSync(TABLES_FILE, "utf8");
  const work = mkdtempSync(join(tmpdir(), "setu-grammar-"));
  try {
    const first = join(work, "tables.ts");
    const run = runGenerator(["--out", first]);
    assert.equal(run.status, 0, `generator exits 0: ${run.stderr}`);
    assert.equal(
      readFileSync(first, "utf8"),
      committed,
      "a fresh regeneration is byte-identical to src/frontend/grammar.ts",
    );

    const second = join(work, "tables-again.ts");
    const again = runGenerator(["--out", second]);
    assert.equal(again.status, 0, `second run exits 0: ${again.stderr}`);
    assert.equal(
      readFileSync(second, "utf8"),
      readFileSync(first, "utf8"),
      "two regenerations are byte-identical to each other",
    );

    const check = runGenerator(["--check"]);
    assert.equal(check.status, 0, `--check accepts the committed tables: ${check.stderr}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("the generator rejects a grammar file with an undefined rule", () => {
  const work = mkdtempSync(join(tmpdir(), "setu-grammar-bad-"));
  try {
    const bad = join(work, "bad.ebnf");
    const out = join(work, "tables.ts");
    const source = readFileSync(GRAMMAR_FILE, "utf8");
    writeFileSync(bad, `${source}\nbrokenRule = 'x' missingRule\n`, "utf8");

    const run = runGenerator(["--grammar", bad, "--out", out]);
    assert.notEqual(run.status, 0, "the generator exits non-zero on an undefined rule");
    assert.match(run.stderr, /undefined nonterminal 'missingRule'/, "the message names the missing rule");
    assert.match(run.stderr, /brokenRule/, "the message names the rule that references it");
    assert.equal(existsSync(out), false, "no tables are written from a broken grammar");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
