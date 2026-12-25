/** Setu compiler — the sql backend's runtime shim (WP-094).
 *
 * Every other backend ships a runtime library in its own language (a Go package, a Rust crate, a
 * Python module). Sql has no library to ship: the emitted file is a list of statements a driver
 * executes. The shim this backend owns is therefore the *contract* between the emitted text and
 * that driver, and the spelling rules the emitter uses to write it:
 *
 *   - the dialect (`postgres` for PostgreSQL 16, `sqlite` for SQLite 3.45 — the two runtimes the
 *     plan page BACK-014 names) and what it changes: the placeholder form (`$1` or `?`) and the
 *     spelling of a boolean literal (`TRUE`/`FALSE` or `1`/`0`);
 *   - the column type of a Setu primitive: int -> INTEGER, float -> REAL, string -> TEXT,
 *     bool -> INTEGER (sql has no boolean column in SQLite, so one mapping serves both dialects
 *     and a boolean column holds 1 or 0);
 *   - the spelling of an identifier (double-quoted, with an embedded quote doubled), a string
 *     literal (single-quoted, with an embedded quote doubled), a number and a boolean;
 *   - the comment block, `sqlRuntimeLines`, that the emitter writes into every file it produces
 *     when the `runtime` option is `"inline"` (the default). It states the binding rule the
 *     driver relies on: placeholders take their values by position, in the order they appear in
 *     the statement, and each query names the parameters in that order in its own comment.
 *
 * A Setu value has no runtime representation here: a literal is spelled directly in the
 * statement. `sqlLiteral` decodes the source spelling of a literal (a raw string, a
 * triple-quoted string, an escape sequence) to the text it stands for, the same way the other
 * backends' runtime shims do.
 *
 * Plan: BACK-014 (sql backend), WP-094.
 */

/** The dialects the sql backend emits for. */
export const SQL_DIALECTS = ["postgres", "sqlite"] as const;

/** One of the dialects the sql backend emits for: PostgreSQL 16 or SQLite 3.45. */
export type SqlDialect = (typeof SQL_DIALECTS)[number];

/** The dialect an emit run uses when the caller names none: PostgreSQL 16, the first runtime the
 *  plan page BACK-014 lists. */
export const DEFAULT_SQL_DIALECT: SqlDialect = "postgres";

/** The column type of each Setu primitive type name the backend maps.
 *
 *  The primitive set is closed (LANG-015): `int`, `float`, `string`, `bool`. The plan's own
 *  examples spell the text type `Text` (LANG-092, the db effect), so that spelling and the
 *  lower-case `text` map the same way, to TEXT. `bytes` and `unit` have no mapping: a column of
 *  either type is E9603. */
export const SQL_COLUMN_TYPES: Readonly<Record<string, string>> = Object.freeze({
  int: "INTEGER",
  float: "REAL",
  string: "TEXT",
  text: "TEXT",
  Text: "TEXT",
  bool: "INTEGER",
});

/** The column type of a Setu type name, or `undefined` when the type has no mapping. */
export function sqlColumnType(typeName: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(SQL_COLUMN_TYPES, typeName)
    ? SQL_COLUMN_TYPES[typeName]
    : undefined;
}

/** The placeholder of the first parameter of each dialect. PostgreSQL numbers its parameters
 *  (`$1`, `$2`, ...); SQLite takes them in order as a bare `?`. */
export const SQL_PLACEHOLDER: Readonly<Record<SqlDialect, string>> = Object.freeze({
  postgres: "$",
  sqlite: "?",
});

/** The placeholder of the parameter bound at 1-based position `index` in a statement. */
export function sqlPlaceholder(dialect: SqlDialect, index: number): string {
  const prefix = SQL_PLACEHOLDER[dialect];
  return prefix === "?" ? "?" : `${prefix}${index}`;
}

/** A sql identifier: double-quoted, with every embedded double quote doubled.
 *
 *  A Setu name is never case-folded, singularised or otherwise rewritten: the table of a struct
 *  is the struct's own name, quoted, and the column of a field is the field's own name, quoted.
 *  Quoting keeps the name exact whatever characters it holds, and keeps a Setu name that is a sql
 *  keyword (`order`, `select`, `user`) a plain identifier. */
export function sqlIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A sql string literal for `text`: single-quoted, with every embedded single quote doubled.
 *  A backslash is not an escape in a standard sql string, so it is written as it is. */
export function sqlStringLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

/** A sql number literal for a Setu int or float literal: the source text with its digit
 *  separators (`1_000`) removed. The lexer has already checked the spelling. */
export function sqlNumberLiteral(text: string): string {
  return text.replace(/_/g, "");
}

/** A sql boolean literal: `TRUE` or `FALSE` on PostgreSQL, `1` or `0` on SQLite, whose boolean
 *  column is an INTEGER. */
export function sqlBooleanLiteral(dialect: SqlDialect, value: boolean): string {
  if (dialect === "postgres") return value ? "TRUE" : "FALSE";
  return value ? "1" : "0";
}

/** The sql text of a Setu literal, or `undefined` when the literal has no sql spelling.
 *
 *  `literalKind` and `text` are the HIR's: `text` is the source spelling, quotes included. A
 *  string literal is decoded (escapes, a raw string, a triple-quoted string) to the text it
 *  stands for and re-quoted by `sqlStringLiteral`, so the same value comes out whatever the
 *  source spelling was. A char literal is a one-character text; a byte literal is its numeric
 *  value. `none` has no sql spelling. */
export function sqlLiteral(
  dialect: SqlDialect,
  literalKind: string,
  text: string,
): string | undefined {
  switch (literalKind) {
    case "int":
    case "float":
      return sqlNumberLiteral(text);
    case "bool":
      return sqlBooleanLiteral(dialect, text === "true");
    case "string":
    case "char":
      return sqlStringLiteral(decodeEscapes(quotedContent(text, 1)));
    case "multilineString":
      return sqlStringLiteral(decodeEscapes(quotedContent(text, 3)));
    case "rawString":
      return sqlStringLiteral(decodeRawString(text));
    case "byte": {
      const value = decodeByte(text);
      return value === undefined ? undefined : String(value);
    }
    default:
      return undefined;
  }
}

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const quote = text.charAt(0);
  const content = text.slice(quotes);
  const close = quote.repeat(quotes);
  return content.endsWith(close) ? content.slice(0, content.length - quotes) : content;
}

/** Decode the escapes a Setu string literal allows (`\\`, `\n`, `\t`, `\r`, `\0`, `\"`, `\'`,
 *  `\xNN`, `\u{...}`) to the text they stand for. An escape the lexer would reject is kept as
 *  written: the emitter never invents a value. */
function decodeEscapes(content: string): string {
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch !== "\\" || i + 1 >= content.length) {
      out += ch;
      continue;
    }
    const next = content.charAt(i + 1);
    switch (next) {
      case "n":
        out += "\n";
        i += 1;
        continue;
      case "t":
        out += "\t";
        i += 1;
        continue;
      case "r":
        out += "\r";
        i += 1;
        continue;
      case "0":
        out += "\0";
        i += 1;
        continue;
      case "\\":
        out += "\\";
        i += 1;
        continue;
      case '"':
        out += '"';
        i += 1;
        continue;
      case "'":
        out += "'";
        i += 1;
        continue;
      case "x": {
        const digits = content.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(digits)) {
          out += String.fromCharCode(Number.parseInt(digits, 16));
          i += 3;
          continue;
        }
        break;
      }
      case "u": {
        if (content.charAt(i + 2) === "{") {
          const end = content.indexOf("}", i + 3);
          const digits = end === -1 ? "" : content.slice(i + 3, end);
          const code = /^[0-9a-fA-F]+$/.test(digits) ? Number.parseInt(digits, 16) : Number.NaN;
          if (end !== -1 && Number.isFinite(code) && code <= 0x10ffff) {
            out += String.fromCodePoint(code);
            i = end;
            continue;
          }
        }
        break;
      }
      default:
        break;
    }
    out += ch;
  }
  return out;
}

/** Decode a raw string (`r"..."`, `r'...'`): only `\"` and `\\` are escapes; every other
 *  backslash is literal. */
function decodeRawString(text: string): string {
  const quote = text.charAt(1);
  const content = text.slice(2, text.endsWith(quote) ? text.length - 1 : text.length);
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch === "\\" && i + 1 < content.length) {
      const next = content.charAt(i + 1);
      if (next === quote || next === "\\") {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** The numeric value of a byte literal (`b'A'`), or `undefined` when it has none. */
function decodeByte(text: string): number | undefined {
  const content = text.replace(/^b/i, "");
  const inner = quotedContent(content, 1);
  if (inner.length === 0) return undefined;
  if (inner.startsWith("\\")) {
    const decoded = decodeEscapes(inner);
    const code = decoded.codePointAt(0);
    return decoded.length === 0 || code === undefined ? undefined : code;
  }
  const code = inner.codePointAt(0);
  return code;
}

/** The title line of the runtime contract block the emitter writes into a file. */
export const SQL_RUNTIME_TITLE = "-- Runtime contract (src/backend/sql/runtime.ts):";

/** The runtime contract of the sql backend, one line per entry, without the `-- ` prefix. The
 *  emitter writes these lines as a comment at the top of every file when the `runtime` option is
 *  `"inline"`. */
export const SQL_RUNTIME_CONTRACT: readonly string[] = Object.freeze([
  "Each statement is parameterised: a placeholder takes its value by position, in the order the",
  "placeholders appear in the statement, and each query comment names its parameters in that order.",
  "A CREATE TABLE creates the table only when it does not exist yet.",
  "Run a file in one transaction: one statement per schema or query item, in source order.",
]);

/** The placeholder form of each dialect, as a runtime contract line names it. */
export const SQL_PLACEHOLDER_FORM: Readonly<Record<SqlDialect, string>> = Object.freeze({
  postgres: "$1, $2, ... in binding order",
  sqlite: "? in binding order",
});

/** The runtime contract comment of one dialect: the title line, the dialect's placeholder form,
 *  and the contract lines, each written as a sql comment. */
export function sqlRuntimeLines(dialect: SqlDialect): readonly string[] {
  const lines = [SQL_RUNTIME_TITLE, `-- Placeholders: ${SQL_PLACEHOLDER_FORM[dialect]}.`];
  for (const contractLine of SQL_RUNTIME_CONTRACT) lines.push(`-- ${contractLine}`);
  return lines;
}
