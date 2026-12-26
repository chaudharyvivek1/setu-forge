/** AUDIT-P3 grammar sync test — grammar/setu.ebnf against what the parser accepts.
 *
 * The grammar file is the single source the parser tables are generated from
 * (tools/gen_grammar.py, ADR-057), and tests/frontend/grammar.test.ts pins the page blocks
 * verbatim against docs/setu-plan/01-language/grammar/*.md. What it did not check is the other
 * direction: a form the parser accepts that the grammar file never grew a production for.
 *
 * Three forms had drifted out of grammar/setu.ebnf, all of them in the `(* @support *)` section
 * the page blocks leave to the compiler:
 *
 *   - `mut` parameters — LANG-032 (reference/mut-binding.md), AUDIT-P3:
 *     `fn bump(mut self: P)`, `fn add(mut x: int)`. The file said `param = ident [ ':' type ]`;
 *     the parser reads `param = [ 'mut' ] ident [ ':' type ]` (src/frontend/parser.ts,
 *     parseParam). GRAM-005 (declarations.md) left `params` undefined; since 2026-12-26 the
 *     production is that page's own, folded back from @support into the page block.
 *   - loop labels — LANG-049 (reference/labelled-break.md), AUDIT-P2: `outer: for …`,
 *     `outer: while …`, `break outer`, `continue outer`. GRAM-004 (statements.md) defined no
 *     label production; the parser reads `forStmt = [ label ':' ] 'for' …` and
 *     `whileStmt = [ label ':' ] 'while' …` (parseLoopLabel), and since 2026-12-26 both the
 *     label and the labelled loops are GRAM-004's own productions.
 *   - `break` / `continue` — LANG-048 (reference/loop-control.md), GAP-17: two statements the
 *     GRAM-004 page block did not list in `stmt`; since 2026-12-26 it does. The parser reads
 *     `breakStmt = 'break' [ label ]` and `continueStmt = 'continue' [ label ]`
 *     (parseBreakStmt / parseContinueStmt).
 *
 * Two more productions in @support were brought in line in the same pass, and are checked here
 * too: `letStmt = 'let' [ 'mut' ] ident [ ':' type ] [ '=' expr ]` (LANG-031) and
 * `ifLetExpr = 'if' 'let' pat '=' expr block [ 'else' … ]` (LANG-020, LANG-068).
 *
 * The grammar text and the parser are checked together on purpose: a production the file
 * carries but the parser refuses, or a form the parser accepts that the file does not describe,
 * fails here. The plan page blocks themselves are the business of
 * tests/frontend/grammar.test.ts and are not restated.
 *
 * Sections of the test:
 *   1. the acceptance case: "grammar: the file describes mut parameters, loop labels and
 *      break/continue";
 *   2. the same productions as the generated rule-name index sees them;
 *   3. the parser's statement dispatch and the grammar's statement rules, side by side.
 *
 * Plan: LANG-032, LANG-049, LANG-048, LANG-031, LANG-020, LANG-068, GRAM-004, GRAM-005,
 * AUDIT-P3, AUDIT-P2, GAP-17.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { CstNode } from "../../src/frontend/cst.js";

/** Repository root: this file compiles to <root>/dist/tests/grammar/grammar-sync.test.js. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRAMMAR_FILE = join(ROOT, "grammar", "setu.ebnf");

interface RuleEntry {
  readonly name: string;
  readonly page: string;
  readonly docId: string;
}
interface Tables {
  readonly RULES: readonly RuleEntry[];
}

/** The generated rule-name index, loaded from dist so a stale table fails the test. */
async function tables(): Promise<Tables> {
  const url = pathToFileURL(join(ROOT, "dist", "src", "frontend", "grammar.js")).href;
  return (await import(url)) as Tables;
}

/** The grammar file as text, with its comments left in — the productions are read from it. */
function grammarText(): string {
  return readFileSync(GRAMMAR_FILE, "utf8");
}

/** The production body of `name`, as the grammar file writes it (comments stripped). */
function production(text: string, name: string): string {
  const body: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const head = new RegExp(`^${name}\\s*=(.*)$`).exec(line);
    if (head === null) continue;
    body.push(head[1] ?? "");
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j] ?? "";
      if (!next.startsWith(" ") && !next.startsWith("\t")) break;
      body.push(next);
    }
    break;
  }
  assert.ok(body.length > 0, `grammar/setu.ebnf declares the production ${name}`);
  return body
    .join(" ")
    .replace(/\(\*[\s\S]*?\*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse a source text and return the diagnostic codes the parser reported. */
function parseCodes(source: string): readonly string[] {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    "the example source must be lexically valid",
  );
  return parse(lexed.tokens).diagnostics.map((diagnostic) => diagnostic.code);
}

/** Parse a source text, insisting the parser accepted it. */
function parseAccepted(source: string): CstNode {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  assert.deepEqual(
    parsed.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    `the parser accepts: ${JSON.stringify(source)}`,
  );
  return parsed.tree;
}

/** The nested CST nodes of one kind, in source order. */
function cstNodesOfKind(node: CstNode, kind: string): CstNode[] {
  const out: CstNode[] = [];
  const visit = (current: CstNode): void => {
    if (current.kind === kind) out.push(current);
    for (const child of current.children) if (child.kind !== "token") visit(child);
  };
  visit(node);
  return out;
}

// --------------------------------------------------------------- 1. the acceptance case

test("grammar: the file describes mut parameters, loop labels and break/continue", () => {
  const text = grammarText();

  // the productions, in the file's own EBNF dialect ({ } repetition, [ ] optional, | alternation)
  assert.equal(
    production(text, "param"),
    "[ 'mut' ] ident [ ':' type ]",
    "param carries the mut modifier (LANG-032, AUDIT-P3)",
  );
  assert.equal(
    production(text, "label"),
    "ident",
    "a loop label is an ident (LANG-049, AUDIT-P2)",
  );
  assert.equal(
    production(text, "forStmt"),
    "[ label ':' ] 'for' pat 'in' expr block",
    "forStmt carries the optional label",
  );
  assert.equal(
    production(text, "whileStmt"),
    "[ label ':' ] 'while' expr block",
    "whileStmt carries the optional label",
  );
  assert.equal(
    production(text, "breakStmt"),
    "'break' [ label ]",
    "breakStmt carries the optional label (LANG-048, LANG-049)",
  );
  assert.equal(
    production(text, "continueStmt"),
    "'continue' [ label ]",
    "continueStmt carries the optional label",
  );
  for (const word of ["'mut'", "'break'", "'continue'"]) {
    assert.ok(text.includes(word), `grammar/setu.ebnf names the terminal ${word}`);
  }

  // and the parser accepts one example of each form — no E2001
  const examples: readonly (readonly [string, string])[] = [
    ["a mut parameter", "fn add(mut x: int) -> int {\n  x\n}\n"],
    ["a mut self parameter", "fn bump(mut self: P) -> int {\n  1\n}\n"],
    ["a labelled for loop", "outer: for i in [1, 2, 3] {\n  break outer\n}\n"],
    ["a labelled while loop", "outer: while true {\n  continue outer\n}\n"],
    ["break", "for i in xs {\n  break\n}\n"],
    ["continue", "for i in xs {\n  continue\n}\n"],
  ];
  for (const [what, source] of examples) {
    assert.ok(
      !parseCodes(source).includes("E2001"),
      `the parser accepts ${what}: no E2001 for ${JSON.stringify(source)}`,
    );
  }
});

// ------------------------------------------------- 2. the productions and the rule index

test("grammar: the generator indexes the new productions", async () => {
  const generated = await tables();
  const names = new Set(generated.RULES.map((rule) => rule.name));
  for (const name of ["param", "label", "forStmt", "whileStmt", "breakStmt", "continueStmt", "letStmt", "ifLetExpr"]) {
    assert.ok(names.has(name), `the rule-name index has ${name}`);
  }
  const rule = (name: string): RuleEntry => {
    const found = generated.RULES.find((entry) => entry.name === name);
    if (found === undefined) throw new Error(`no rule ${name}`);
    return found;
  };
  // the loop-control and label productions are GRAM-004's own since 2026-12-26 (statements.md),
  // and `param` is GRAM-005's (declarations.md); `letStmt` and `ifLetExpr` stay in @support
  for (const name of ["breakStmt", "continueStmt", "label", "forStmt", "whileStmt"]) {
    assert.equal(rule(name).page, "statements.md", `${name} is a GRAM-004 production`);
    assert.equal(rule(name).docId, "GRAM-004", `${name} carries the GRAM-004 Doc ID`);
  }
  assert.equal(rule("param").page, "declarations.md", "param is a GRAM-005 production");
  assert.equal(rule("param").docId, "GRAM-005", "param carries the GRAM-005 Doc ID");
  for (const name of ["letStmt", "ifLetExpr"]) {
    assert.equal(rule(name).page, "supporting", `${name} is a supporting rule`);
    assert.equal(rule(name).docId, "", `${name} claims no plan Doc ID`);
  }
});

// --------------------------------------- 3. the parser's dispatch and the grammar's rules

test("grammar: the parser's statement forms are productions the grammar describes", () => {
  const text = grammarText();

  // the CST node kind each example produces is the production name the grammar uses
  const tree = parseAccepted("outer: for i in [1, 2, 3] {\n  break outer\n}\n");
  assert.equal(cstNodesOfKind(tree, "forStmt").length, 1, "a labelled loop is one forStmt");
  assert.equal(cstNodesOfKind(tree, "breakStmt").length, 1, "break outer is one breakStmt");
  assert.ok(production(text, "forStmt").includes("label"), "forStmt mentions the label");
  assert.ok(production(text, "breakStmt").includes("label"), "breakStmt mentions the label");

  const whileTree = parseAccepted("outer: while true {\n  continue outer\n}\n");
  assert.equal(cstNodesOfKind(whileTree, "whileStmt").length, 1, "a labelled while is one whileStmt");
  assert.equal(cstNodesOfKind(whileTree, "continueStmt").length, 1, "continue outer is one continueStmt");

  const paramTree = parseAccepted("fn add(mut x: int) -> int {\n  x\n}\n");
  assert.equal(cstNodesOfKind(paramTree, "param").length, 1, "a mut parameter is one param");

  // the two supporting productions brought in line in the same pass
  assert.equal(
    production(text, "letStmt"),
    "'let' [ 'mut' ] ident [ ':' type ] [ '=' expr ]",
    "letStmt carries `let mut` and an optional initialiser (LANG-031)",
  );
  assert.equal(
    production(text, "ifLetExpr"),
    "'if' 'let' pat '=' expr block [ 'else' ( block | ifExpr | ifLetExpr ) ]",
    "ifLetExpr describes `if let` (LANG-020, LANG-068)",
  );
  assert.ok(
    !parseCodes("fn f() -> int {\n  let mut n: int = 1\n  if let some(x) = n {\n    x\n  } else {\n    0\n  }\n}\n").includes("E2001"),
    "the parser accepts `let mut` and `if let` with no E2001",
  );
});
