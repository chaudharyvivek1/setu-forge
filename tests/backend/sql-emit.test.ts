/** WP-094 acceptance test — the sql backend: query and schema modules.
 *
 * The point of the package is that the emitted sql is a pair of modules the plan page BACK-014
 * names: a schema module (a CREATE TABLE per struct) and a query module (a SELECT per query
 * function). There is no sql engine in the sandbox this package was written in (and none can be
 * installed: the egress allowlist has no package mirror for one), so the test is structural: it
 * checks the emitted text for what a server would reject first — every statement terminated,
 * parentheses and quotes balanced, one column per field with a mapped type, one placeholder per
 * bound parameter, and no construct the backend could not map left in the file. The emitted
 * statements are also re-read with a small scanner of this test's own, so a statement that is
 * not one of the two shapes fails the test.
 *
 * The fixtures live in `tests/fixtures/sql/`:
 *
 *   01-schema.setu        a schema module: three structs, the four column types, an optional field
 *   02-query.setu         a query module: a struct and three query functions
 *   03-query-filters.setu the filter shapes: AND, OR, NOT, a column projection, no guard
 *   04-unsupported.setu   one construct per diagnostic code, E9601-E9610
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: CREATE TABLE for the struct and SELECT for the query functions;
 *   3. the schema module: a table per struct, a column per field, the type mapping;
 *   4. the query shapes: the WHERE clause, the projection, the bind comment;
 *   5. determinism, the dialect option and the runtime option;
 *   6. diagnostics: every construct the backend leaves out is reported, in source order, and the
 *      record table is well formed;
 *   7. the runtime shim: quoting, literals, placeholders, column types and the contract comment.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitSqlModule,
  SQL_BACKEND_DIAGNOSTIC_RECORDS,
  type SqlBackendDiagnosticCode,
  type SqlEmitResult,
} from "../../src/backend/sql/emit.js";
import {
  DEFAULT_SQL_DIALECT,
  SQL_COLUMN_TYPES,
  SQL_DIALECTS,
  SQL_RUNTIME_CONTRACT,
  SQL_RUNTIME_TITLE,
  sqlBooleanLiteral,
  sqlColumnType,
  sqlIdent,
  sqlLiteral,
  sqlNumberLiteral,
  sqlPlaceholder,
  sqlRuntimeLines,
  sqlStringLiteral,
} from "../../src/backend/sql/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sql");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-schema.setu",
  "02-query.setu",
  "03-query-filters.setu",
  "04-unsupported.setu",
];

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the fixture must lower to an HIR clean");
  return hir.hir;
}

/** Compile one source text to sql. */
function compile(source: string): SqlEmitResult {
  return emitSqlModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): SqlEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

// ---- a small structural reader of the emitted text ---------------------------------------------

/** The non-comment text of an emitted file, with the `-- ...` comment lines removed. */
function body(code: string): string {
  return code
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

/** The statements of an emitted file: the non-comment text split on `;`. A file of comments
 *  only has no statement. */
function statements(code: string): string[] {
  return body(code)
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** The query blocks of an emitted file: the `-- query` comment, its `-- bind:` comment and the
 *  SELECT that follows. */
function queryBlocks(code: string): { header: string; bind: string; statement: string }[] {
  const lines = code.split("\n");
  const blocks: { header: string; bind: string; statement: string }[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith("-- query ") || line.includes("is not emitted")) continue;
    const header = line;
    const bind = lines[index + 1] ?? "";
    const statement = lines[index + 2] ?? "";
    blocks.push({ header, bind, statement });
  }
  return blocks;
}

/** The parameter names a `-- bind:` comment lists, in binding order. */
function boundNames(bindLine: string): string[] {
  const value = bindLine.replace("-- bind: ", "").trim();
  if (value === "none") return [];
  return value.split(", ").map((entry) => entry.split(" ")[0] ?? "");
}

/** The placeholder positions a statement uses, in the order they appear. */
function placeholderPositions(statement: string, dialect: "postgres" | "sqlite"): number[] {
  if (dialect === "sqlite") {
    return [...statement.matchAll(/\?/g)].map(() => 0);
  }
  return [...statement.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
}

/** The structural checks every emitted file must pass, whatever it contains: statements only of
 *  the two shapes, balanced parentheses and quotes, and one placeholder per bound parameter. */
function checkStructure(code: string, dialect: "postgres" | "sqlite"): void {
  const found = statements(code);
  for (const statement of found) {
    assert.match(
      statement,
      /^(CREATE TABLE IF NOT EXISTS|SELECT) /,
      `a statement must be a CREATE TABLE or a SELECT: ${statement}`,
    );
    let depth = 0;
    let quotes = 0;
    for (const ch of statement) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      else if (ch === "'") quotes += 1;
      assert.ok(depth >= 0, `unbalanced parentheses in: ${statement}`);
    }
    assert.equal(depth, 0, `unbalanced parentheses in: ${statement}`);
    assert.equal(quotes % 2, 0, `unbalanced string quotes in: ${statement}`);
  }
  for (const block of queryBlocks(code)) {
    assert.match(block.statement, /^SELECT /, "a query block must be followed by its SELECT");
    assert.ok(block.statement.endsWith(";"), "a SELECT must end with a semicolon");
    const names = boundNames(block.bind);
    const positions = placeholderPositions(block.statement, dialect);
    if (dialect === "postgres") {
      assert.deepEqual(
        positions,
        positions.map((_, index) => index + 1),
        `placeholders must be numbered in binding order: ${block.statement}`,
      );
    }
    assert.equal(
      names.length,
      positions.length,
      `one bound parameter per placeholder: ${block.header} / ${block.statement}`,
    );
  }
}

// ---- 1. the fixture inventory -------------------------------------------------------------------

test("sql backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, [...FIXTURE_NAMES].sort(), "every fixture of the package is listed");
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    assert.ok(source.length > 0, `${name} is not empty`);
    hirOf(source);
  }
});

// ---- 2. the acceptance run ----------------------------------------------------------------------

test("sql backend: query and schema modules", () => {
  const result = emitFixture("02-query.setu");
  assert.deepEqual(result.diagnostics, [], "a clean query module reports no diagnostic");
  const code = result.code;

  // The schema module: one CREATE TABLE for the struct, a column per field.
  assert.ok(code.includes("-- ---- schema module ----"), "the file names the schema module");
  assert.ok(code.includes('CREATE TABLE IF NOT EXISTS "User" ('), "the struct is a table");
  assert.ok(code.includes('  "id" INTEGER NOT NULL'), "an int field is an INTEGER column");
  assert.ok(code.includes('  "name" TEXT NOT NULL'), "a string field is a TEXT column");
  assert.ok(code.includes('  "score" REAL NOT NULL'), "a float field is a REAL column");
  assert.ok(code.includes('  "active" INTEGER NOT NULL'), "a bool field is an INTEGER column");

  // The query module: one SELECT for each query function.
  assert.ok(code.includes("-- ---- query module ----"), "the file names the query module");
  assert.ok(
    code.includes("-- query active_users(role string) -> list[User]"),
    "the query comment names the function, its parameters and its result",
  );
  assert.ok(code.includes("-- bind: role (string)"), "the query comment names what to bind");
  assert.ok(
    code.includes('SELECT * FROM "User" WHERE "active" = TRUE AND "role" = $1;'),
    "the guards are the WHERE clause and the parameter is a placeholder",
  );
  assert.ok(code.includes('SELECT "name" FROM "User";'), "a column projection selects the column");
  assert.ok(
    code.includes('SELECT * FROM "User" WHERE "score" >= $1;'),
    "a second query binds its own parameter",
  );

  // No statement is anything but the two shapes, and the text is structurally sound.
  checkStructure(code, "postgres");
  assert.equal(statements(code).length, 4, "one CREATE TABLE and three SELECT statements");
  assert.equal(queryBlocks(code).length, 3, "three query blocks");

  // The runtime contract is written into the file by default.
  assert.ok(code.includes(SQL_RUNTIME_TITLE), "the runtime contract is inlined by default");
  assert.ok(code.endsWith("\n"), "the text ends in one newline");
  assert.ok(!code.endsWith("\n\n"), "the text ends in one newline only");
});

// ---- 3. the schema module -----------------------------------------------------------------------

test("sql backend: the schema module emits a table per struct and a column per field", () => {
  const result = emitFixture("01-schema.setu");
  assert.deepEqual(result.diagnostics, []);
  const code = result.code;

  assert.ok(code.includes('CREATE TABLE IF NOT EXISTS "User" ('));
  assert.ok(code.includes('CREATE TABLE IF NOT EXISTS "Order" ('));
  assert.ok(code.includes('CREATE TABLE IF NOT EXISTS "Tag" ('));

  // One column per field, in field order.
  const userTable = [
    'CREATE TABLE IF NOT EXISTS "User" (',
    '  "id" INTEGER NOT NULL,',
    '  "name" TEXT NOT NULL,',
    '  "score" REAL NOT NULL,',
    '  "active" INTEGER NOT NULL',
    ");",
  ].join("\n");
  assert.ok(code.includes(userTable), "the columns of a table are its fields, in field order");

  // The type mapping of the task: int -> INTEGER, float -> REAL, string -> TEXT, bool -> INTEGER.
  assert.deepEqual(
    { ...SQL_COLUMN_TYPES },
    { int: "INTEGER", float: "REAL", string: "TEXT", text: "TEXT", Text: "TEXT", bool: "INTEGER" },
  );

  // An optional field is the mapped type with no NOT NULL.
  assert.ok(code.includes('  "note" TEXT\n'), "an optional field is a nullable column");

  // The table name is the struct's own name, quoted; the last column has no trailing comma.
  assert.ok(!code.includes("," + "\n);"), "no trailing comma before the closing parenthesis");
  checkStructure(code, "postgres");
  assert.equal(statements(code).length, 3, "one statement per struct");
});

test("sql backend: a table is quoted, and a struct declared after a query is still its table", () => {
  const result = compile(
    [
      "module shop",
      "",
      "fn later(n: int) -> list[Row] {",
      "  for r in Row {",
      "    if r.id > n {",
      "      return r",
      "    }",
      "  }",
      "}",
      "",
      "struct Row {",
      "  id: int",
      "  name: string",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("-- Setu module: shop"), "the module name is a comment");
  assert.ok(result.code.includes('SELECT * FROM "Row" WHERE "id" > $1;'));
  checkStructure(result.code, "postgres");
});

// ---- 4. the query shapes ------------------------------------------------------------------------

test("sql backend: the WHERE clause, the projection and the bind order", () => {
  const result = emitFixture("03-query-filters.setu");
  assert.deepEqual(result.diagnostics, []);
  const code = result.code;

  // An `or` guard is parenthesised, so it keeps its precedence inside the AND-joined WHERE.
  assert.ok(
    code.includes('SELECT * FROM "Item" WHERE ("price" < $1 OR "id" = 0);'),
    "an or guard is wrapped in parentheses",
  );
  // A boolean column compared with a boolean literal.
  assert.ok(code.includes('SELECT * FROM "Item" WHERE "in_stock" = TRUE;'));
  // Two guards joined with AND, a negation, and a column projection.
  assert.ok(code.includes('SELECT "sku" FROM "Item" WHERE "sku" = $1 AND "in_stock" <> FALSE;'));
  // A query with no guard has no WHERE clause.
  assert.ok(code.includes('SELECT * FROM "Item";'));

  // Every query block binds exactly the parameters its statement uses.
  for (const block of queryBlocks(code)) {
    assert.match(block.bind, /^-- bind: /, "every query block has a bind comment");
    assert.equal(
      boundNames(block.bind).length,
      placeholderPositions(block.statement, "postgres").length,
      `one bound parameter per placeholder: ${block.header}`,
    );
  }
  checkStructure(code, "postgres");
});

test("sql backend: a parameter is bound in the order its placeholder appears", () => {
  const result = compile(
    [
      "struct Row {",
      "  id: int",
      "  name: string",
      "  score: float",
      "}",
      "",
      "fn find(a: int, b: string) -> list[Row] {",
      "  for r in Row {",
      "    if r.name == b and r.id > a {",
      "      return r",
      "    }",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  // The statement names `b` first, so `b` is $1 and `a` is $2, whatever the parameter order.
  assert.ok(result.code.includes('SELECT * FROM "Row" WHERE "name" = $1 AND "id" > $2;'));
  assert.ok(result.code.includes("-- bind: b (string), a (int)"));
  checkStructure(result.code, "postgres");
});

// ---- 5. determinism and options -----------------------------------------------------------------

test("sql backend: the same module emits byte-identical text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} emits the same text twice`);
    assert.deepEqual(
      first.diagnostics.map((d) => `${d.code}@${d.span.start}`),
      second.diagnostics.map((d) => `${d.code}@${d.span.start}`),
      `${name} reports the same diagnostics twice`,
    );
  }
});

test("sql backend: the dialect option sets the placeholder and the boolean literal", () => {
  assert.deepEqual([...SQL_DIALECTS], ["postgres", "sqlite"]);
  assert.equal(DEFAULT_SQL_DIALECT, "postgres");

  const hir = hirOf(readFileSync(join(FIXTURES, "03-query-filters.setu"), "utf8"));
  const sqlite = emitSqlModule(hir, { dialect: "sqlite" });
  assert.deepEqual(sqlite.diagnostics, []);
  assert.ok(sqlite.code.includes("-- Dialect: sqlite"));
  assert.ok(sqlite.code.includes('SELECT * FROM "Item" WHERE "in_stock" = 1;'));
  assert.ok(sqlite.code.includes('SELECT "sku" FROM "Item" WHERE "sku" = ? AND "in_stock" <> 0;'));
  assert.ok(!sqlite.code.includes("$1"), "the sqlite dialect emits no numbered placeholder");
  checkStructure(sqlite.code, "sqlite");

  const postgres = emitSqlModule(hir);
  assert.ok(postgres.code.includes("-- Dialect: postgres"));
  assert.ok(postgres.code.includes('SELECT * FROM "Item" WHERE "in_stock" = TRUE;'));
});

test("sql backend: the runtime option leaves the contract comment out", () => {
  const hir = hirOf(readFileSync(join(FIXTURES, "02-query.setu"), "utf8"));
  const inline = emitSqlModule(hir, { runtime: "inline" });
  const none = emitSqlModule(hir, { runtime: "none" });
  assert.ok(inline.code.includes(SQL_RUNTIME_TITLE));
  assert.ok(!none.code.includes(SQL_RUNTIME_TITLE), "runtime: none leaves the contract out");
  assert.ok(none.code.includes("-- Dialect: postgres"), "the dialect line stays");
  // Only the contract comment differs: the statements are the same.
  assert.deepEqual(statements(none.code), statements(inline.code));
  assert.equal(emitSqlModule(hir).code, inline.code, "inline is the default");
});

// ---- 6. diagnostics -----------------------------------------------------------------------------

test("sql backend: every construct the backend leaves out is reported", () => {
  const result = emitFixture("04-unsupported.setu");
  const codes = result.diagnostics.map((d) => d.code);
  const expected: SqlBackendDiagnosticCode[] = [
    "E9603", // struct Row: a field of type list[string]
    "E9610", // struct Empty: no fields
    "E9601", // enum Colour
    "E9601", // const LIMIT
    "E9602", // module statement print(1)
    "E9604", // fn imperative: a while loop, not a query
    "E9606", // fn unknown_table: iterates a name that is not a declared struct
    "E9607", // fn unknown_column: a column the table does not declare
    "E9608", // fn bad_parameter: a parameter of type list[Row]
    "E9609", // fn bad_projection: returns a literal
    "E9605", // fn bad_condition: the % operator
    "E9609", // fn two_projections: two different projections
  ];
  assert.deepEqual(codes, expected, "one diagnostic per construct, in source order");

  // Every diagnostic is a complete record, with the detail of the construct it names.
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0 && !diagnostic.title.endsWith("."));
    assert.ok(diagnostic.cause.startsWith(`${SQL_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as SqlBackendDiagnosticCode].cause} (`));
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start, "a diagnostic carries its span");
  }
  assert.ok(
    result.diagnostics[0]?.cause.includes("field 'tags' of type list[string]"),
    "the E9603 names the field and its type",
  );
  assert.ok(result.diagnostics[1]?.cause.includes("struct 'Empty'"));
  assert.ok(result.diagnostics[2]?.cause.includes("enum 'Colour'"));
  assert.ok(result.diagnostics[5]?.cause.includes("body with 3 statement(s)"));
  assert.ok(result.diagnostics[6]?.cause.includes("table 'Missing'"));
  assert.ok(result.diagnostics[7]?.cause.includes("column 'nope' of table 'Plain'"));
  assert.ok(result.diagnostics[8]?.cause.includes("parameter 'rows' of type list[Row]"));
  assert.ok(result.diagnostics[10]?.cause.includes("operator '%'"));

  // Nothing unmappable reaches the emitted text: every statement is a CREATE TABLE or a SELECT,
  // the two tables that cannot be emitted leave a comment, and the rejected queries do too.
  checkStructure(result.code, "postgres");
  assert.equal(statements(result.code).length, 1, "only the Plain table and no query is emitted");
  assert.ok(result.code.includes('CREATE TABLE IF NOT EXISTS "Plain" ('));
  assert.ok(result.code.includes('-- table "Row" is not emitted'));
  assert.ok(result.code.includes('-- table "Empty" is not emitted'));
  assert.ok(result.code.includes("-- query 'imperative' is not emitted"));
  assert.ok(result.code.includes("-- enum 'Colour' is not emitted by the sql backend."));
  assert.ok(result.code.includes("-- ---- not emitted ----"));
});

test("sql backend: the diagnostic record table is complete and well formed", () => {
  const codes = Object.keys(SQL_BACKEND_DIAGNOSTIC_RECORDS).sort();
  assert.deepEqual(codes, [
    "E9601",
    "E9602",
    "E9603",
    "E9604",
    "E9605",
    "E9606",
    "E9607",
    "E9608",
    "E9609",
    "E9610",
  ]);
  for (const [key, record] of Object.entries(SQL_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, key, "the table key is the record's code");
    assert.equal(record.severity, "error", "every sql backend code is an error");
    assert.ok(record.title.length > 0 && record.title.length <= 60, `${key} title length`);
    assert.ok(!record.title.endsWith("."), `${key} title has no trailing period`);
    assert.ok(record.cause.length <= 160 && record.cause.endsWith("."), `${key} cause`);
    assert.ok(record.fix.length <= 160 && record.fix.endsWith("."), `${key} fix`);
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(!field.includes("\n") && !field.includes("\t"), `${key} is one line`);
      assert.ok(!/should|will|must/.test(field), `${key} names no modal verb`);
    }
  }
});

test("sql backend: a module with only a query reports its table and emits nothing else", () => {
  const result = compile(
    ["fn lonely() -> list[Row] {", "  for r in Row {", "    return r", "  }", "}", ""].join("\n"),
  );
  assert.deepEqual(
    result.diagnostics.map((d) => d.code),
    ["E9606"],
  );
  assert.ok(result.code.includes("-- query 'lonely' is not emitted"));
  assert.equal(statements(result.code).length, 0, "no statement is emitted");
});

// ---- 7. the runtime shim ------------------------------------------------------------------------

test("sql backend: the runtime shim spells names, literals and placeholders", () => {
  // Identifiers are double-quoted, with an embedded quote doubled.
  assert.equal(sqlIdent("user"), '"user"');
  assert.equal(sqlIdent("order"), '"order"');
  assert.equal(sqlIdent('we"ird'), '"we""ird"');
  // String literals are single-quoted, with an embedded quote doubled.
  assert.equal(sqlStringLiteral("it's"), "'it''s'");
  assert.equal(sqlStringLiteral("a\\b"), "'a\\b'");
  // Numbers drop the digit separators.
  assert.equal(sqlNumberLiteral("1_000"), "1000");
  // Boolean literals follow the dialect.
  assert.equal(sqlBooleanLiteral("postgres", true), "TRUE");
  assert.equal(sqlBooleanLiteral("postgres", false), "FALSE");
  assert.equal(sqlBooleanLiteral("sqlite", true), "1");
  assert.equal(sqlBooleanLiteral("sqlite", false), "0");
  // Placeholders follow the dialect and the binding position.
  assert.equal(sqlPlaceholder("postgres", 1), "$1");
  assert.equal(sqlPlaceholder("postgres", 3), "$3");
  assert.equal(sqlPlaceholder("sqlite", 1), "?");
  // Column types: int, float, string and bool, and nothing else.
  assert.equal(sqlColumnType("int"), "INTEGER");
  assert.equal(sqlColumnType("float"), "REAL");
  assert.equal(sqlColumnType("string"), "TEXT");
  assert.equal(sqlColumnType("Text"), "TEXT");
  assert.equal(sqlColumnType("bool"), "INTEGER");
  assert.equal(sqlColumnType("bytes"), undefined);
  assert.equal(sqlColumnType("list"), undefined);
  // Literals: the source spelling is decoded to the text it stands for.
  assert.equal(sqlLiteral("postgres", "int", "42"), "42");
  assert.equal(sqlLiteral("postgres", "float", "1.5"), "1.5");
  assert.equal(sqlLiteral("postgres", "string", '"a\\nb"'), "'a\nb'");
  assert.equal(sqlLiteral("postgres", "string", '"it\'s"'), "'it''s'");
  assert.equal(sqlLiteral("postgres", "rawString", 'r"a\\b"'), "'a\\b'");
  assert.equal(sqlLiteral("postgres", "multilineString", '"""x\ny"""'), "'x\ny'");
  assert.equal(sqlLiteral("postgres", "char", "'z'"), "'z'");
  assert.equal(sqlLiteral("postgres", "byte", "b'A'"), "65");
  assert.equal(sqlLiteral("postgres", "bool", "true"), "TRUE");
  assert.equal(sqlLiteral("sqlite", "bool", "true"), "1");
  assert.equal(sqlLiteral("postgres", "none", "none"), undefined);
  // The runtime contract: a title line, the dialect's placeholder form and the contract lines.
  const lines = sqlRuntimeLines("postgres");
  assert.equal(lines[0], SQL_RUNTIME_TITLE);
  assert.ok(lines[1]?.includes("$1, $2, ..."));
  assert.equal(lines.length, SQL_RUNTIME_CONTRACT.length + 2);
  assert.ok(sqlRuntimeLines("sqlite")[1]?.includes("? in binding order"));
  for (const line of lines) assert.ok(line.startsWith("-- "), "every runtime line is a comment");
});

test("sql backend: a comment line is the only thing a rejected item leaves behind", () => {
  const result = compile(
    [
      "struct Row {",
      "  id: int",
      "}",
      "",
      "fn two() -> list[Row] {",
      "  for r in Row {",
      "    if r.id == 1 {",
      "      return r",
      "    }",
      "    return r.id",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    result.diagnostics.map((d) => d.code),
    ["E9609"],
  );
  assert.ok(result.diagnostics[0]?.cause.includes('two projections: * and "id"'));
  assert.equal(statements(result.code).length, 1, "only the table is emitted");
});
