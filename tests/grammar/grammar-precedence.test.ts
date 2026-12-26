/** AUDIT-P3 grammar sync, batch 2 — the operator table and the expression productions.
 *
 * grammar/setu.ebnf is the single source the parser tables are generated from
 * (tools/gen_grammar.py, ADR-057). tests/frontend/grammar.test.ts pins the GRAM-012 `@prec`
 * block to the plan page docs/setu-plan/01-language/grammar/operators.md verbatim, and that page
 * is a 10-level table with no bitwise and no shift operator. The parser implements a different
 * table (src/frontend/parser.ts, BINARY_LEVELS): shift binds tighter than relational, relational
 * tighter than equality, and `&`, `^`, `|` sit between equality and `and`. GRAM-003
 * (expressions.md) likewise lists `call` and `pipe` and no member access, index, `?` postfix or
 * assignment, all of which the parser reads.
 *
 * The corrections were first put in the `(* @support *)` section beside the untouched page
 * blocks. On 2026-12-26 they were folded back into the pages that own them, so the page blocks
 * are the truth and the support section carries none of them:
 *
 *   - GRAM-012 (operators.md) carries the parser's table itself, tightest first — 15 levels,
 *     shift above relational, equality at its own level, `&`, `^`, `|` above `and`, `??` above
 *     `|>`. It is the only `(* @prec *)` block, generated as PRECEDENCE; SUPPORT_PRECEDENCE is
 *     empty;
 *   - `member`, `index`, `tryExpr` and `assign` are GRAM-003's own productions;
 *   - `catchClause` in GRAM-017 is the catch form the parser reads (`catch`, `catch e`,
 *     `catch (e)`); the typed form it used to give is rejected;
 *   - `range`, `spawnExpr` and `handle` are still described by the plan as forward spec and are
 *     recorded in @support as not accepted by this parser.
 *
 * Sections of the test:
 *   1. the acceptance case: "grammar: precedence and expression productions match the parser";
 *   2. the same for catchClause and the three productions the parser refuses.
 *
 * Plan: GRAM-012, GRAM-003, GRAM-017, GRAM-008, GRAM-011, GRAM-016, LANG-068, AUDIT-P3.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { CstNode } from "../../src/frontend/cst.js";

/** Repository root: this file compiles to <root>/dist/tests/grammar/grammar-precedence.test.js. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const GRAMMAR_FILE = join(ROOT, "grammar", "setu.ebnf");

interface PrecedenceRow {
  readonly level: number;
  readonly operators: readonly string[];
  readonly note: string;
}
interface GeneratedLevel {
  readonly level: number;
  readonly operators: readonly string[];
  readonly associativity: string;
  readonly note: string;
}
interface Tables {
  readonly PRECEDENCE: readonly GeneratedLevel[];
  readonly SUPPORT_PRECEDENCE: readonly GeneratedLevel[];
}

/** The parser's binary operator levels, loosest first (src/frontend/parser.ts, BINARY_LEVELS).
 *  It is restated here on purpose: the test is what keeps the grammar file and the parser in
 *  step, so it may not read the table out of the parser it is checking. */
const PARSER_BINARY_LEVELS: readonly (readonly string[])[] = [
  ["??"],
  ["or"],
  ["and"],
  ["|"],
  ["^"],
  ["&"],
  ["==", "!="],
  ["<", "<=", ">", ">="],
  ["<<", ">>", ">>>"],
  ["+", "-"],
  ["*", "/", "%"],
];

function at<T>(items: readonly T[], index: number, what: string): T {
  const value = items[index];
  if (value === undefined) throw new Error(`missing ${what} at index ${index}`);
  return value;
}

/** The generated tables, loaded from dist so a stale table fails the test. */
async function tables(): Promise<Tables> {
  const url = pathToFileURL(join(ROOT, "dist", "src", "frontend", "grammar.js")).href;
  return (await import(url)) as Tables;
}

function grammarText(): string {
  return readFileSync(GRAMMAR_FILE, "utf8");
}

/** The production body of `name`, comments stripped, as the grammar file writes it. */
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

/** Every `(* @prec *) … (* @end *)` block of the grammar file, in file order. */
function precBlocks(text: string): PrecedenceRow[][] {
  const blocks: PrecedenceRow[][] = [];
  let rows: PrecedenceRow[] | null = null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (/^\(\*\s*@prec\s*\*\)$/.test(trimmed)) {
      rows = [];
      continue;
    }
    if (rows !== null && /^\(\*\s*@end\s*\*\)$/.test(trimmed)) {
      blocks.push(rows);
      rows = null;
      continue;
    }
    if (rows === null) continue;
    const m = /^prec\s+(\d+)\s+(.+?)\s*$/.exec(trimmed);
    if (m === null) continue;
    const rest = m[2] ?? "";
    const note = /\(([^()]*)\)\s*$/.exec(rest);
    rows.push({
      level: Number(m[1]),
      operators: rest.replace(/\s*\([^()]*\)\s*$/, "").split(/\s+/).filter((op) => op.length > 0),
      note: note === null ? "" : (note[1] ?? "").trim(),
    });
  }
  return blocks;
}

/** Parse a source text, insisting the parser accepted it. */
function parseAccepted(source: string): CstNode {
  const lexed = lex(source);
  assert.deepEqual(
    lexed.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    `the example source is lexically valid: ${JSON.stringify(source)}`,
  );
  const parsed = parse(lexed.tokens);
  assert.deepEqual(
    parsed.diagnostics.map((diagnostic) => diagnostic.code),
    [],
    `the parser accepts: ${JSON.stringify(source)}`,
  );
  return parsed.tree;
}

/** The diagnostic codes a source text produces, lexer and parser together. */
function diagnosticCodes(source: string): readonly string[] {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  return [
    ...lexed.diagnostics.map((diagnostic) => diagnostic.code),
    ...parsed.diagnostics.map((diagnostic) => diagnostic.code),
  ];
}

/** The nested nodes of one kind, in source order. */
function cstNodesOfKind(node: CstNode, kind: string): CstNode[] {
  const out: CstNode[] = [];
  const visit = (current: CstNode): void => {
    if (current.kind === kind) out.push(current);
    for (const child of current.children) if (child.kind !== "token") visit(child);
  };
  visit(node);
  return out;
}

/** The operator leaf of a binary node (`a <op> b`): the token that is not a newline. */
function operatorOf(node: CstNode): string {
  for (const child of node.children) {
    if (child.kind !== "token") continue;
    const text = child.token.text;
    if (child.token.kind === "newline" || text.trim().length === 0) continue;
    if (/^(and|or)$/.test(text) || /^[+\-*/%<>=!&|^?.]+$/.test(text)) return text;
  }
  throw new Error(`no operator leaf in a ${node.kind} node`);
}

/** The expression children of a node, in source order (the operands of a binary node). */
function operands(node: CstNode): CstNode[] {
  return node.children.filter((child): child is CstNode => child.kind !== "token");
}

/** The single expression statement of `fn f() -> int { <expr> }`, parsed: its expression. */
function parseExpression(source: string): CstNode {
  const tree = parseAccepted(`fn f() -> int {\n  ${source}\n}\n`);
  const values = cstNodesOfKind(tree, "blockValue");
  assert.equal(values.length, 1, `one expression statement: ${source}`);
  const expression = operands(at(values, 0, "the block value"))[0];
  if (expression === undefined) throw new Error(`the block value of ${source} is empty`);
  return expression;
}

// ------------------------------------------------------- 1. the acceptance case

test("grammar: precedence and expression productions match the parser", async () => {
  const text = grammarText();

  // one @prec block only: GRAM-012's, which is the plan page verbatim. Since 2026-12-26 that
  // page carries the parser's own table, so the AUDIT-P3 support addendum is folded into it.
  const blocks = precBlocks(text);
  assert.equal(blocks.length, 1, "the grammar carries one @prec block, GRAM-012's");
  const table = at(blocks, 0, "the GRAM-012 @prec block");

  // it names the bitwise and shift operators the plan page used to leave out
  const planOperators = new Set(table.flatMap((row) => row.operators));
  for (const op of ["&", "^", "|", "<<", ">>", ">>>"]) {
    assert.ok(planOperators.has(op), `the GRAM-012 block names '${op}'`);
  }

  // the table names every binary operator the parser knows
  const levelsOf = new Map<string, number[]>();
  for (const row of table) {
    for (const op of row.operators) {
      const seen = levelsOf.get(op) ?? [];
      seen.push(row.level);
      levelsOf.set(op, seen);
    }
  }
  // `!`, `-` and `+` are both postfix/unary and binary, so a level number is per operator and
  // per role: the binary level of an operator is its level above the postfix/unary pair
  const POSTFIX_LEVELS = 2;
  const binaryLevel = (op: string): number[] =>
    (levelsOf.get(op) ?? []).filter((level) => level > POSTFIX_LEVELS);
  const levelOf = new Map<string, number>();
  for (const group of PARSER_BINARY_LEVELS) {
    for (const op of group) {
      const levels = binaryLevel(op);
      assert.equal(levels.length, 1, `the @prec table gives the binary operator '${op}' one level`);
      const only = levels[0];
      if (only === undefined) throw new Error(`no binary level for ${op}`);
      levelOf.set(op, only);
    }
  }
  for (const op of ["|>", "=", "+=", "-=", "??"]) {
    assert.equal(levelsOf.get(op)?.length, 1, `'${op}' sits at one level only`);
  }

  // level 1 is the tightest: for two adjacent parser levels the looser one has the larger
  // number, so the table reads the same way as GRAM-012
  for (let i = 0; i + 1 < PARSER_BINARY_LEVELS.length; i += 1) {
    const loose = at(at(PARSER_BINARY_LEVELS, i, "parser level"), 0, "parser operator");
    const tight = at(at(PARSER_BINARY_LEVELS, i + 1, "parser level"), 0, "parser operator");
    const looseLevel = levelOf.get(loose);
    const tightLevel = levelOf.get(tight);
    assert.ok(looseLevel !== undefined && tightLevel !== undefined, `${loose} and ${tight} have levels`);
    assert.ok(
      looseLevel > tightLevel,
      `'${loose}' (level ${looseLevel}) is looser than '${tight}' (level ${tightLevel})`,
    );
  }

  // …and the parser agrees with the table: in `a LOOSE b TIGHT c` the loose operator is the
  // outer node and the tight one is inside it, and the other way round for `a TIGHT b LOOSE c`
  for (let i = 0; i + 1 < PARSER_BINARY_LEVELS.length; i += 1) {
    const loose = at(at(PARSER_BINARY_LEVELS, i, "parser level"), 0, "parser operator");
    const tight = at(at(PARSER_BINARY_LEVELS, i + 1, "parser level"), 0, "parser operator");

    const outerLoose = parseExpression(`a ${loose} b ${tight} c`);
    assert.equal(outerLoose.kind, "binary", `a ${loose} b ${tight} c is a binary expression`);
    assert.equal(operatorOf(outerLoose), loose, `'${loose}' binds looser than '${tight}'`);
    const inner = at(operands(outerLoose), 1, "the right operand");
    assert.equal(inner.kind, "binary", `the tight operator is nested inside '${loose}'`);
    assert.equal(operatorOf(inner), tight, `'${tight}' is the inner operator of a ${loose} b ${tight} c`);

    const outerTight = parseExpression(`a ${tight} b ${loose} c`);
    assert.equal(outerTight.kind, "binary", `a ${tight} b ${loose} c is a binary expression`);
    assert.equal(operatorOf(outerTight), loose, `'${loose}' binds looser than '${tight}'`);
    const innerLeft = at(operands(outerTight), 0, "the left operand");
    assert.equal(innerLeft.kind, "binary", `the tight operator is nested inside '${loose}'`);
    assert.equal(operatorOf(innerLeft), tight, `'${tight}' is the inner operator of a ${tight} b ${loose} c`);
  }

  // the postfix and unary levels, and the two levels above the binary operators
  const row = (level: number): readonly string[] => {
    const found = table.find((entry) => entry.level === level);
    if (found === undefined) throw new Error(`no precedence level ${level}`);
    return found.operators;
  };
  assert.equal(at(row(1), 0, "postfix level"), ".", "level 1 is postfix, starting with '.'");
  assert.ok(row(1).includes("?") && row(1).includes("!"), "level 1 carries '?' and '!'");
  assert.ok(row(2).includes("-") && row(2).includes("!") && row(2).includes("+"), "level 2 is unary");
  const pipeLevel = levelsOf.get("|>")?.[0];
  const assignLevel = levelsOf.get("=")?.[0];
  assert.ok(pipeLevel !== undefined && assignLevel !== undefined, "the table names '|>' and '='");
  for (const group of PARSER_BINARY_LEVELS) {
    for (const op of group) {
      const opLevel = levelOf.get(op);
      assert.ok(opLevel !== undefined, `'${op}' has a level`);
      assert.ok(opLevel < pipeLevel, `'${op}' binds tighter than '|>'`);
    }
  }
  assert.equal(assignLevel, Math.max(...[...levelsOf.values()].flatMap((levels) => levels)), "'=' is the loosest level");
  const assignRow = table.find((entry) => entry.level === assignLevel);
  assert.ok((assignRow?.note ?? "").includes("right associative"), "assignment is right associative");
  assert.deepEqual([...(assignRow?.operators ?? [])], ["=", "+=", "-="], "the assignment level");

  // `|>` sits between the binary operators and `??`-loose assignment, and the parser nests
  // them that way: `x = a |> b` is an assign whose value is a pipe
  const assigned = parseExpression("x = a |> b");
  assert.equal(assigned.kind, "assign", "x = a |> b is one assign node");
  assert.equal(at(operands(assigned), 1, "the assigned value").kind, "pipe", "assignment takes the pipe");
  const piped = parseExpression("a |> b ?? c");
  assert.equal(piped.kind, "pipe", "a |> b ?? c is one pipe node");
  assert.equal(operatorOf(at(operands(piped), 1, "the pipe's right operand")), "??", "'|>' binds looser than '??'");

  // the four expression productions GRAM-003 does not carry
  assert.equal(production(text, "member"), "expr '.' ident", "member access is a production");
  assert.equal(production(text, "index"), "expr '[' expr ']'", "index is a production");
  assert.equal(production(text, "tryExpr"), "expr '?'", "the postfix '?' is a production");
  assert.equal(production(text, "assign"), "expr ( '=' | '+=' | '-=' ) expr", "assignment is a production");

  // and the parser accepts one example of each, with the node kind the production names
  const examples: readonly (readonly [string, string, string])[] = [
    ["member access", "a.b", "member"],
    ["index", "a[i]", "index"],
    ["the postfix '?'", "read(p)?", "tryExpr"],
    ["assignment", "a = b", "assign"],
    ["compound assignment", "a += b", "assign"],
  ];
  for (const [what, source, kind] of examples) {
    const node = parseExpression(source);
    assert.equal(node.kind, kind, `${what}: ${JSON.stringify(source)} is one ${kind} node`);
  }

  // the postfix chain is left to right and binds tighter than every binary operator:
  // `read(p)?.len` is `(read(p)?).len`
  const chained = parseExpression("read(p)?.len");
  assert.equal(chained.kind, "member", "read(p)?.len is a member access");
  const receiver = at(operands(chained), 0, "the member's receiver");
  assert.equal(receiver.kind, "tryExpr", "the '?' applies to the call, before the member access");
  assert.equal(at(operands(receiver), 0, "the '?' receiver").kind, "call", "the '?' applies to the call");
  const added = parseExpression("a + b.c");
  assert.equal(added.kind, "binary", "a + b.c is one binary expression");
  assert.equal(operatorOf(added), "+", "member access binds tighter than '+': the '+' is outermost");
  assert.equal(
    at(operands(added), 1, "the right operand").kind,
    "member",
    "the right operand of a + b.c is the member access b.c",
  );

  // the generated PRECEDENCE is that one block, level for level; the support table is empty
  const generated = await tables();
  assert.equal(generated.PRECEDENCE.length, 15, "PRECEDENCE is the 15-level GRAM-012 table");
  assert.deepEqual(
    generated.PRECEDENCE.map((entry) => ({ level: entry.level, operators: [...entry.operators] })),
    table.map((entry) => ({ level: entry.level, operators: [...entry.operators] })),
    "PRECEDENCE is the GRAM-012 @prec block of grammar/setu.ebnf, level for level",
  );
  assert.equal(
    generated.SUPPORT_PRECEDENCE.length,
    0,
    "no support precedence addendum is left: it was folded into GRAM-012",
  );
});

// ------------------------------------- 2. catchClause, and the forms the parser refuses

test("grammar: catchClause, range, spawnExpr and handle are recorded as the parser reads them", () => {
  const text = grammarText();

  // the catch form the parser reads: `catch`, `catch e`, `catch (e)` — no type
  assert.equal(
    production(text, "catchClause"),
    "'catch' [ '(' ] [ ident ] [ ')' ] block",
    "GRAM-017's own catchClause is the form the parser accepts",
  );
  for (const source of [
    "fn f() -> int {\n  try {\n    1\n  } catch {\n    2\n  }\n}\n",
    "fn f() -> int {\n  try {\n    1\n  } catch e {\n    2\n  }\n}\n",
    "fn f() -> int {\n  try {\n    1\n  } catch (e) {\n    2\n  }\n}\n",
  ]) {
    assert.deepEqual(diagnosticCodes(source), [], `the parser accepts ${JSON.stringify(source)}`);
  }
  // the typed form the page used to give is what the parser rejects
  assert.notDeepEqual(
    diagnosticCodes("fn f() -> int {\n  try {\n    1\n  } catch e: Error {\n    2\n  }\n}\n"),
    [],
    "the parser rejects the typed catchClause of GRAM-017",
  );

  // the three productions the plan pages describe and the parser refuses
  assert.notDeepEqual(
    diagnosticCodes("fn f() -> int {\n  spawn {\n    1\n  }\n}\n"),
    [],
    "the parser rejects spawnExpr (GRAM-016)",
  );
  assert.notDeepEqual(
    diagnosticCodes("fn f() -> int {\n  handle io with x {\n    1\n  }\n}\n"),
    [],
    "the parser rejects handle (GRAM-008)",
  );
  assert.notDeepEqual(
    diagnosticCodes("fn f() -> int {\n  let r = 1..2\n  r\n}\n"),
    [],
    "the parser rejects the range literal (GRAM-011)",
  );

  // and the grammar file says so, in the @support section, without deleting a page block
  const note = /\(\* not accepted by this parser[\s\S]*?\*\)/.exec(text);
  assert.ok(note !== null, "grammar/setu.ebnf records the productions this parser does not accept");
  for (const name of ["range", "spawnExpr", "handle"]) {
    assert.ok((note?.[0] ?? "").includes(name), `the note names ${name}`);
  }
  // the three rules are still declared: the plan page blocks reference them
  for (const name of ["range", "spawnExpr", "handle"]) {
    assert.ok(
      new RegExp(`^${name}\\s*=`, "m").test(text),
      `the production ${name} is still declared (a page block references it)`,
    );
  }

  // `stmt` in GRAM-004 lists break and continue since 2026-12-26, as the parser's dispatch does
  const dispatch = production(text, "stmt");
  assert.ok(dispatch.includes("breakStmt"), "GRAM-004's statement list includes breakStmt");
  assert.ok(dispatch.includes("continueStmt"), "GRAM-004's statement list includes continueStmt");
});
