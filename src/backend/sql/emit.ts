/** Setu compiler — the sql backend: query and schema modules (WP-094).
 *
 * `emitSqlModule(hir, options?)` lowers one HIR module to sql text. The input is the same
 * `HirModule` the other backends take from `src/hir/lower.ts`. The output is not a program: the
 * plan page BACK-014 gives this target two things only — a **schema module** (DDL) and a **query
 * module** (DML) — and says it "emits parameterised statements and migrations; not a general
 * backend". Everything else is a diagnostic naming the target, never a silent change.
 *
 * ## What a schema module is
 *
 * A `struct` declaration is a table. For each struct, in source order, the emitter writes:
 *
 *     CREATE TABLE IF NOT EXISTS "User" (
 *       "id" INTEGER NOT NULL,
 *       "name" TEXT NOT NULL
 *     );
 *
 * One column per field, in field order. The column type is the field type mapped by
 * `sqlColumnType` (`src/backend/sql/runtime.ts`): int -> INTEGER, float -> REAL, string -> TEXT,
 * bool -> INTEGER (the task's "int/float/text/bool" mapping; the plan's `Text` spelling maps to
 * TEXT as well, because the plan's own examples use it). A field of any other type — `bytes`,
 * `unit`, `list[T]`, an enum, a struct — is E9603, and the whole table is left out of the file
 * rather than emitted with a column whose type the backend would have to invent. A field of an
 * optional type (`T?`) is the mapped type with no NOT NULL: the column is nullable. A struct with
 * no field is E9610, because sql has no zero-column table.
 *
 * The table name is the struct's own name, double-quoted; the column name is the field's own
 * name, double-quoted. Nothing is case-folded or pluralised, so the mapping is lossless and a
 * name that is a sql keyword stays a plain identifier.
 *
 * ## What a query module is
 *
 * A `fn` declaration is a query. The plan names no syntax for one, so this package defines the
 * smallest shape that reads a table, and documents it here: **a query function is one `for` loop
 * over a table whose body is guarded returns of one row.** In Setu:
 *
 *     fn active_users(role: string) -> list[User] {
 *       for u in User {
 *         if u.active == true and u.role == role {
 *           return u
 *         }
 *       }
 *     }
 *
 * becomes:
 *
 *     -- query active_users(role string) -> list[User]
 *     -- bind: role (string)
 *     SELECT * FROM "User" WHERE "active" = TRUE AND "role" = $1;
 *
 * The rules, each of them checked, and each failing with a diagnostic rather than a guess:
 *
 *   - the function body is exactly one statement, a `for` loop, and the block has no value
 *     expression (E9604 otherwise — this is the plan's E8025, "the sql backend only accepts
 *     query and schema modules", in this backend's own code block);
 *   - the loop pattern is a name, which is the row variable (E9604 otherwise);
 *   - the loop iterable is a name, and the name is a struct this module declares: that struct is
 *     the table (E9606 when the name is not a declared struct, E9604 when the iterable is not a
 *     name). A query module therefore carries the structs of the tables it reads, which is what
 *     "query and schema modules" means here;
 *   - the loop body is zero or more guards `if <cond> { return <projection> }` with no `else`,
 *     followed optionally by one `return <projection>`; any other statement is E9604;
 *   - every projection is the row variable (emitted as `*`) or one of its columns (emitted as the
 *     quoted column name), and every projection in one query is the same one (E9609 otherwise,
 *     E9607 for a column the struct does not declare);
 *   - the guards' conditions become the WHERE clause, joined with AND. A condition is a
 *     comparison (`==`, `!=`, `<`, `<=`, `>`, `>=`), `and`, `or`, `!`, a boolean literal, a
 *     boolean column of the row, or a boolean parameter. A comparison operand is a column of the
 *     row, a parameter, a literal, or `+ - * /` of those. Anything else is E9605;
 *   - a parameter of the function is a bind parameter, in the order the placeholders appear in
 *     the statement; its type must map to a column type (E9608 otherwise). A parameter the query
 *     never uses simply has no placeholder, and the `-- bind:` comment lists the ones it does
 *     use, in binding order.
 *
 * The `-- query` and `-- bind:` comment lines above the statement are the driver's metadata:
 * sql has no parameter names, so the comment is where a caller reads what to bind, in order.
 *
 * ## The dialect and the runtime contract
 *
 * `options.dialect` is `"postgres"` (the default: PostgreSQL 16, the first runtime BACK-014
 * names) or `"sqlite"` (SQLite 3.45). It changes the placeholder (`$1` or `?`) and the boolean
 * literal (`TRUE`/`FALSE` or `1`/`0`); the column types, the quoting and the statement shapes are
 * the same for both. `options.runtime` is `"inline"` (the default), which writes the runtime
 * contract of `src/backend/sql/runtime.ts` into the file as a comment block, or `"none"`, which
 * leaves it out for a caller that supplies the contract itself.
 *
 * ## What is not emitted
 *
 * Every construct outside the two shapes above is reported, never dropped silently:
 *
 *   E9601  a declaration that is not a struct or a function (enum, trait, impl, agent, task,
 *          type alias, const), or an import
 *   E9602  a statement at module level, or a module initialiser value
 *   E9603  a field type with no column type
 *   E9604  a function body that is not the one query shape above
 *   E9605  a condition or a comparison operand with no sql form
 *   E9606  a query over a name that is not a struct this module declares
 *   E9607  a query that names a column the table's struct does not declare
 *   E9608  a parameter type with no column type
 *   E9609  a projection that is not the row variable or one of its columns
 *   E9610  a struct with no fields
 *
 * Each reported item is left out of the file and replaced by a `-- ... is not emitted` comment
 * in the `not emitted` section at the end, so the output never contains a statement the backend
 * could not map. A table that is left out still counts as declared: a query over it is emitted,
 * and the E9603 or E9610 that dropped it is what the reader sees.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module and options
 * always yield byte-identical text, and the diagnostics are sorted by source position (stable),
 * so their order is the source order. The acceptance test asserts both by emitting twice.
 *
 * Plan: BACK-014 (sql backend), WP-094.
 */

import type { HirFunction, HirModule, HirParam, HirStmt, HirStruct, HirType } from "../../hir/hir.js";
import type { HirExpr } from "../../hir/hir.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import { SQL_BACKEND_DIAGNOSTIC_RECORDS, type SqlBackendDiagnosticCode } from "./diagnostics.js";
import {
  DEFAULT_SQL_DIALECT,
  SQL_DIALECTS,
  type SqlDialect,
  sqlBooleanLiteral,
  sqlColumnType,
  sqlIdent,
  sqlLiteral,
  sqlPlaceholder,
  sqlRuntimeLines,
} from "./runtime.js";

export { SQL_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";
export type { SqlBackendDiagnosticCode } from "./diagnostics.js";
export { DEFAULT_SQL_DIALECT, SQL_DIALECTS } from "./runtime.js";
export type { SqlDialect } from "./runtime.js";

/** The comparison operators the sql backend maps, as the source spelling to the sql spelling. */
const COMPARISON_OPERATORS: Readonly<Record<string, string>> = Object.freeze({
  "==": "=",
  "!=": "<>",
  "<": "<",
  "<=": "<=",
  ">": ">",
  ">=": ">=",
});

/** The arithmetic operators a comparison operand may use. */
const ARITHMETIC_OPERATORS: readonly string[] = ["+", "-", "*", "/"];

/** Options of one emit run. */
export interface SqlEmitOptions {
  /** The dialect to emit for: `"postgres"` (the default, PostgreSQL 16) or `"sqlite"`
   *  (SQLite 3.45). It sets the placeholder form and the boolean literal. */
  readonly dialect?: SqlDialect;
  /** `"inline"` (the default) writes the runtime contract of `src/backend/sql/runtime.ts` into
   *  the file as a comment block; `"none"` leaves it out, for a caller that states the contract
   *  itself. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the sql text and the pass's own diagnostics. */
export interface SqlEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** What the emitter knows about the query it is emitting: its function, its table, its row
 *  variable, and the parameters bound so far, in binding order. */
interface QueryContext {
  readonly fn: HirFunction;
  readonly table: HirStruct;
  readonly loopVar: string;
  readonly order: string[];
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class SqlEmitter {
  readonly diagnostics: Diagnostic[] = [];

  /** The structs the module declares, by name: the tables a query may read. Registered before
   *  anything is emitted, so a query may read a struct declared after it. */
  private readonly tables: Map<string, HirStruct> = new Map();

  constructor(
    private readonly dialect: SqlDialect,
    private readonly inlineRuntime: boolean,
  ) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") this.tables.set(declaration.name, declaration);
    }

    const header: string[] = ["-- Generated by the Setu sql backend (WP-094). Do not edit."];
    if (module.name !== null) header.push(`-- Setu module: ${module.name}`);
    header.push(`-- Dialect: ${this.dialect}`);
    if (this.inlineRuntime) {
      header.push("--");
      for (const line of sqlRuntimeLines(this.dialect)) header.push(line);
    }

    const schema: string[] = [];
    const queries: string[] = [];
    const skipped: string[] = [];

    for (const imported of module.imports) {
      this.report("E9601", imported.span, `import '${imported.path}'`);
      skipped.push(`-- import '${imported.path}' is not emitted by the sql backend.`);
    }

    for (const declaration of module.declarations) {
      switch (declaration.kind) {
        case "struct":
          schema.push(this.tableBlock(declaration).join("\n"));
          break;
        case "function":
          queries.push(this.queryBlock(declaration).join("\n"));
          break;
        default:
          this.report("E9601", declaration.span, `${declaration.kind} '${declaration.name}'`);
          skipped.push(`-- ${declaration.kind} '${declaration.name}' is not emitted by the sql backend.`);
          break;
      }
    }

    for (const statement of module.init.statements) {
      const detail = statementDetail(statement);
      this.report("E9602", statement.span, detail);
      skipped.push(`-- module statement ${detail} is not emitted by the sql backend.`);
    }
    if (module.init.value !== null) {
      this.report("E9602", module.init.value.span, "the module initialiser value");
      skipped.push("-- the module initialiser value is not emitted by the sql backend.");
    }

    const sections: string[] = [header.join("\n")];
    if (schema.length > 0) sections.push(["-- ---- schema module ----", schema.join("\n\n")].join("\n"));
    if (queries.length > 0) {
      sections.push(["-- ---- query module ----", queries.join("\n\n")].join("\n"));
    }
    if (skipped.length > 0) sections.push(["-- ---- not emitted ----", ...skipped].join("\n"));

    this.diagnostics.sort((a, b) => a.span.start - b.span.start);
    return `${sections.join("\n\n")}\n`;
  }

  // ---- the schema module --------------------------------------------------------------------

  /** One struct as a CREATE TABLE statement: a column per field, in field order. A struct that
   *  cannot be emitted whole leaves a comment in its place. */
  private tableBlock(decl: HirStruct): string[] {
    if (decl.fields.length === 0) {
      this.report("E9610", decl.span, `struct '${decl.name}'`);
      return [`-- table ${sqlIdent(decl.name)} is not emitted: the struct has no fields.`];
    }
    const columns: string[] = [];
    let failed = false;
    for (const field of decl.fields) {
      const column = this.column(field.name, field.type, field.span);
      if (column === null) failed = true;
      else columns.push(column);
    }
    if (failed) {
      return [`-- table ${sqlIdent(decl.name)} is not emitted: a field has no sql column type.`];
    }
    return [
      `-- table ${sqlIdent(decl.name)} (struct ${decl.name})`,
      `CREATE TABLE IF NOT EXISTS ${sqlIdent(decl.name)} (`,
      columns.join(",\n"),
      ");",
    ];
  }

  /** One column: its name, its type and NOT NULL, or null after an E9603. A field of an optional
   *  type is the mapped type with no NOT NULL. */
  private column(name: string, type: HirType, span: Span): string | null {
    const inner = type.kind === "typeOptional" ? type.inner : type;
    const nullable = type.kind === "typeOptional";
    const typeName = primitiveName(inner);
    const sqlType = typeName === undefined ? undefined : sqlColumnType(typeName);
    if (sqlType === undefined) {
      this.report("E9603", span, `field '${name}' of type ${typeText(type)}`);
      return null;
    }
    return `  ${sqlIdent(name)} ${sqlType}${nullable ? "" : " NOT NULL"}`;
  }

  // ---- the query module ---------------------------------------------------------------------

  /** One function as a query: the comment lines that name it and its parameters, then the
   *  SELECT. A function that is not the one query shape leaves a comment in its place. */
  private queryBlock(fn: HirFunction): string[] {
    const skip = (reason: string): string[] => [`-- query '${fn.name}' is not emitted: ${reason}`];

    if (fn.async) {
      this.report("E9604", fn.span, `async fn '${fn.name}'`);
      return skip("an async function is not a query.");
    }
    if (fn.generics.length > 0) {
      this.report("E9604", fn.span, `generic fn '${fn.name}'`);
      return skip("a generic function is not a query.");
    }
    for (const param of fn.params) {
      const typeName = paramTypeName(param);
      if (typeName === undefined || sqlColumnType(typeName) === undefined) {
        this.report("E9608", param.span, `parameter '${param.name}' of type ${typeText(param.type)}`);
        return skip("a parameter has no sql column type.");
      }
    }

    const body = fn.body;
    const first = body.statements[0];
    if (
      body.value !== null ||
      body.statements.length !== 1 ||
      first === undefined ||
      first.kind !== "forStmt"
    ) {
      this.report("E9604", fn.span, `body with ${body.statements.length} statement(s)`);
      return skip("the body is not one for loop over a table.");
    }

    if (first.pattern.kind !== "identPat") {
      this.report("E9604", first.pattern.span, `for-loop pattern '${first.pattern.kind}'`);
      return skip("the for-loop pattern is not a name.");
    }
    const loopVar = first.pattern.name;
    if (first.iterable.kind !== "ident") {
      this.report("E9604", first.iterable.span, `for loop over a ${first.iterable.kind} expression`);
      return skip("the for loop does not iterate a table name.");
    }
    const table = this.tables.get(first.iterable.name);
    if (table === undefined) {
      this.report("E9606", first.iterable.span, `table '${first.iterable.name}'`);
      return skip("the for loop iterates a name that is not a struct this module declares.");
    }

    const ctx: QueryContext = { fn, table, loopVar, order: [] };
    const inner = first.body;
    if (inner.value !== null) {
      this.report("E9604", inner.span, "the for-loop body has a value expression");
      return skip("the for-loop body has a value expression.");
    }

    const guards: HirExpr[] = [];
    let projection: string | null = null;
    let failure: string | null = null;

    for (const [index, statement] of inner.statements.entries()) {
      if (statement.kind === "ifStmt") {
        if (statement.else !== null) {
          this.report("E9604", statement.span, "'if' with an else branch");
          failure = "a guard has an else branch.";
          break;
        }
        const only = statement.then.statements[0];
        if (
          statement.then.value !== null ||
          statement.then.statements.length !== 1 ||
          only === undefined ||
          only.kind !== "returnStmt" ||
          only.value === null
        ) {
          this.report("E9604", statement.span, "a guard whose body is not one return");
          failure = "a guard is not one return of a row.";
          break;
        }
        const text = this.projection(only.value, ctx);
        if (text === null) {
          failure = "a guard returns a value that is not a projection.";
          break;
        }
        if (projection !== null && projection !== text) {
          this.report("E9609", only.span, `two projections: ${projection} and ${text}`);
          failure = "the guards return two different projections.";
          break;
        }
        projection = text;
        guards.push(statement.condition);
        continue;
      }
      if (statement.kind === "returnStmt") {
        if (statement.value === null) {
          this.report("E9604", statement.span, "return without a value");
          failure = "a return has no value.";
          break;
        }
        const text = this.projection(statement.value, ctx);
        if (text === null) {
          failure = "a return gives a value that is not a projection.";
          break;
        }
        if (projection !== null && projection !== text) {
          this.report("E9609", statement.span, `two projections: ${projection} and ${text}`);
          failure = "the returns give two different projections.";
          break;
        }
        projection = text;
        if (index !== inner.statements.length - 1) {
          this.report("E9604", statement.span, "a statement after the return");
          failure = "a statement follows the return.";
          break;
        }
        continue;
      }
      this.report("E9604", statement.span, `'${statement.kind}' inside the for loop`);
      failure = `a '${statement.kind}' statement is inside the for loop.`;
      break;
    }
    if (failure !== null) return skip(failure);
    if (projection === null) {
      this.report("E9604", inner.span, "the for loop has no return");
      return skip("the for loop returns nothing.");
    }

    const clauses: string[] = [];
    for (const guard of guards) {
      const text = this.condition(guard, ctx);
      if (text === null) return skip("a guard condition could not be emitted.");
      clauses.push(text);
    }

    const from = `SELECT ${projection} FROM ${sqlIdent(table.name)}`;
    const statement = clauses.length === 0 ? `${from};` : `${from} WHERE ${clauses.join(" AND ")};`;
    const params = fn.params.map((param) => `${param.name} ${typeText(param.type)}`).join(", ");
    const bound =
      ctx.order.length === 0
        ? "none"
        : ctx.order
            .map((name) => {
              const param = fn.params.find((candidate) => candidate.name === name);
              return `${name} (${typeText(param === undefined ? null : param.type)})`;
            })
            .join(", ");
    return [
      `-- query ${fn.name}(${params}) -> ${typeText(fn.returnType)}`,
      `-- bind: ${bound}`,
      statement,
    ];
  }

  /** The projection of one return: `*` for the row variable, the quoted column name for one of
   *  its columns, and null after E9609 or E9607. */
  private projection(expr: HirExpr, ctx: QueryContext): string | null {
    if (expr.kind === "ident" && expr.name === ctx.loopVar) return "*";
    if (
      expr.kind === "member" &&
      expr.object.kind === "ident" &&
      expr.object.name === ctx.loopVar
    ) {
      if (this.field(ctx.table, expr.name) === undefined) {
        this.report("E9607", expr.span, `column '${expr.name}' of table '${ctx.table.name}'`);
        return null;
      }
      return sqlIdent(expr.name);
    }
    this.report("E9609", expr.span, `${describeExpression(expr)}`);
    return null;
  }

  /** A WHERE condition: a comparison, `and`, `or`, `!`, a boolean literal, a boolean column of
   *  the row or a boolean parameter. Null after E9605. */
  private condition(expr: HirExpr, ctx: QueryContext): string | null {
    switch (expr.kind) {
      case "binary": {
        if (expr.op === "and" || expr.op === "or") {
          const left = this.condition(expr.left, ctx);
          if (left === null) return null;
          const right = this.condition(expr.right, ctx);
          if (right === null) return null;
          const joined = `${left}${expr.op === "and" ? " AND " : " OR "}${right}`;
          // An `or` is wrapped, so it never loses its precedence inside the AND-joined WHERE.
          return expr.op === "or" ? `(${joined})` : joined;
        }
        const sqlOp = COMPARISON_OPERATORS[expr.op];
        if (sqlOp !== undefined) {
          const left = this.value(expr.left, ctx);
          if (left === null) return null;
          const right = this.value(expr.right, ctx);
          if (right === null) return null;
          return `${left} ${sqlOp} ${right}`;
        }
        this.report("E9605", expr.span, `operator '${expr.op}'`);
        return null;
      }
      case "unary": {
        if (expr.op !== "!") {
          this.report("E9605", expr.span, `operator '${expr.op}'`);
          return null;
        }
        const inner = this.condition(expr.operand, ctx);
        if (inner === null) return null;
        return `NOT (${inner})`;
      }
      case "literal": {
        if (expr.literalKind !== "bool") {
          this.report("E9605", expr.span, `literal ${expr.text}`);
          return null;
        }
        return sqlBooleanLiteral(this.dialect, expr.text === "true");
      }
      case "ident": {
        const param = findParam(ctx.fn, expr.name);
        if (param === undefined) {
          this.report("E9605", expr.span, `name '${expr.name}'`);
          return null;
        }
        if (!isBoolType(param.type)) {
          this.report("E9605", expr.span, `parameter '${expr.name}' of a non-boolean type`);
          return null;
        }
        return this.bind(ctx, param);
      }
      case "member": {
        if (expr.object.kind !== "ident" || expr.object.name !== ctx.loopVar) {
          this.report("E9605", expr.span, `member '${expr.name}' of a non-row expression`);
          return null;
        }
        const field = this.field(ctx.table, expr.name);
        if (field === undefined) {
          this.report("E9607", expr.span, `column '${expr.name}' of table '${ctx.table.name}'`);
          return null;
        }
        if (!isBoolType(field.type)) {
          this.report("E9605", expr.span, `column '${expr.name}' of a non-boolean type`);
          return null;
        }
        return sqlIdent(expr.name);
      }
      default:
        this.report("E9605", expr.span, `a ${expr.kind} expression`);
        return null;
    }
  }

  /** A comparison operand: a column of the row, a parameter, a literal, or `+ - * /` of those.
   *  Null after E9605 (or E9607 for an unknown column). */
  private value(expr: HirExpr, ctx: QueryContext): string | null {
    switch (expr.kind) {
      case "literal": {
        const text = sqlLiteral(this.dialect, expr.literalKind, expr.text);
        if (text === undefined) {
          this.report("E9605", expr.span, `literal ${expr.text}`);
          return null;
        }
        return text;
      }
      case "ident": {
        const param = findParam(ctx.fn, expr.name);
        if (param !== undefined) return this.bind(ctx, param);
        if (expr.name === ctx.loopVar) {
          this.report("E9605", expr.span, `row variable '${expr.name}' as a value`);
          return null;
        }
        this.report("E9605", expr.span, `name '${expr.name}'`);
        return null;
      }
      case "member": {
        if (expr.object.kind !== "ident" || expr.object.name !== ctx.loopVar) {
          this.report("E9605", expr.span, `member '${expr.name}' of a non-row expression`);
          return null;
        }
        if (this.field(ctx.table, expr.name) === undefined) {
          this.report("E9607", expr.span, `column '${expr.name}' of table '${ctx.table.name}'`);
          return null;
        }
        return sqlIdent(expr.name);
      }
      case "unary": {
        if (expr.op !== "-" && expr.op !== "+") {
          this.report("E9605", expr.span, `operator '${expr.op}'`);
          return null;
        }
        const inner = this.value(expr.operand, ctx);
        if (inner === null) return null;
        return expr.op === "-" ? `-${inner}` : inner;
      }
      case "binary": {
        if (!ARITHMETIC_OPERATORS.includes(expr.op)) {
          this.report("E9605", expr.span, `operator '${expr.op}'`);
          return null;
        }
        const left = this.value(expr.left, ctx);
        if (left === null) return null;
        const right = this.value(expr.right, ctx);
        if (right === null) return null;
        return `(${left} ${expr.op} ${right})`;
      }
      default:
        this.report("E9605", expr.span, `a ${expr.kind} expression`);
        return null;
    }
  }

  /** The placeholder of one parameter, recording it in binding order when it is first bound. */
  private bind(ctx: QueryContext, param: HirParam): string {
    let index = ctx.order.indexOf(param.name);
    if (index === -1) {
      ctx.order.push(param.name);
      index = ctx.order.length - 1;
    }
    return sqlPlaceholder(this.dialect, index + 1);
  }

  private field(table: HirStruct, name: string): HirStruct["fields"][number] | undefined {
    return table.fields.find((field) => field.name === name);
  }

  private report(code: SqlBackendDiagnosticCode, span: Span, detail: string): void {
    const record = SQL_BACKEND_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }
}

/** Emit one HIR module as sql text: a schema module (CREATE TABLE per struct) and a query
 *  module (SELECT per query function).
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitSqlModule(module: HirModule, options: SqlEmitOptions = {}): SqlEmitResult {
  const dialect = options.dialect ?? DEFAULT_SQL_DIALECT;
  const emitter = new SqlEmitter(dialect, (options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type and name helpers ----------------------------------------------------------------------

/** The name of a type that is a bare primitive: `int`, `float`, `string`, `bool`, `Text`. A
 *  type with generic arguments (`list[int]`), a union, an optional or a function type is
 *  `undefined`: none of them is a column type. */
function primitiveName(type: HirType): string | undefined {
  if (type.kind !== "typeRef" || type.args.length > 0) return undefined;
  return type.name;
}

/** The primitive name of a parameter's type, or `undefined` when the parameter has no type
 *  annotation or its type is not a bare primitive. */
function paramTypeName(param: HirParam): string | undefined {
  return param.type === null ? undefined : primitiveName(param.type);
}

/** True when the type is `bool`. */
function isBoolType(type: HirType | null): boolean {
  return type !== null && primitiveName(type) === "bool";
}

/** A type as the Setu source spells it, for a comment line or a diagnostic detail. */
function typeText(type: HirType | null): string {
  if (type === null) return "?";
  switch (type.kind) {
    case "typeRef":
      return type.args.length === 0
        ? type.name
        : `${type.name}[${type.args.map(typeText).join(", ")}]`;
    case "typeUnion":
      return `${typeText(type.left)} | ${typeText(type.right)}`;
    case "typeOptional":
      return `${typeText(type.inner)}?`;
    case "fnType":
      return `fn(${type.params.map(typeText).join(", ")}) -> ${typeText(type.result)}`;
  }
}

/** The parameter of a query with this name, or `undefined` when the name is not a parameter. */
function findParam(fn: HirFunction, name: string): HirParam | undefined {
  return fn.params.find((param) => param.name === name);
}

/** What a rejected module statement is, for the E9602 detail: the callee of a call statement, so
 *  the message names `print(1)` as a 'print' call, else the statement's kind. */
function statementDetail(statement: HirStmt): string {
  if (statement.kind === "exprStmt" && statement.expression.kind === "call") {
    const callee = statement.expression.callee;
    if (callee.kind === "ident") return `'${callee.name}' call`;
  }
  return `'${statement.kind}'`;
}

/** What a rejected projection expression is, for the E9609 detail. */
function describeExpression(expr: HirExpr): string {
  if (expr.kind === "literal") return `literal ${expr.text}`;
  if (expr.kind === "ident") return `name '${expr.name}'`;
  if (expr.kind === "member") return `member '${expr.name}'`;
  return `a ${expr.kind} expression`;
}

/** Kept for a caller that wants to name the statement kinds of a rejected module body. */
export type SqlModuleStatement = HirStmt["kind"];
