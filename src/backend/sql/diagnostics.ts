/** Setu compiler — the sql backend's diagnostic records (WP-094).
 *
 * One record per code the sql emitter reports: E9601-E9610. The sql backend takes the next free
 * block of the E9xxx range the backends own — the JavaScript backend holds E8901-E8911, the
 * TypeScript backend E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987,
 * the Go backend E8991-E8997, the Rust backend E9101-E9107, the C# backend E9201-E9207, the
 * Kotlin backend E9301-E9313, the C++ backend E9401-E9408, the Swift backend E9501-E9509 and the
 * WebAssembly backend E9001-E9036 — so the sql backend uses E9601-E9610 and no other module in
 * the compiler uses a code in that block.
 *
 * Title, cause and fix follow the diagnostic style guide (docs/diagnostics/style-guide.md): what
 * is wrong, why, and what to do about it. The words "sql" and "SQL" are not in the style
 * checker's IDENTIFIER_WORDS list, so every message spells the target in lower case ("the sql
 * backend"), the way the plan's own E8025 record does.
 *
 * The records live here, apart from the emitter, so that `emit.ts` and any later piece of the
 * backend (a migration writer, a driver shim) share one table without importing each other.
 * `emit.ts` re-exports both the code type and the table, so `SQL_BACKEND_DIAGNOSTIC_RECORDS` is
 * the emitter's public name for them.
 *
 * Plan: BACK-014 (sql backend), WP-094.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the sql emitter reports. E9601-E9610 is the block the sql backend owns;
 *  no other module in the compiler uses a code in it. */
export type SqlBackendDiagnosticCode =
  | "E9601"
  | "E9602"
  | "E9603"
  | "E9604"
  | "E9605"
  | "E9606"
  | "E9607"
  | "E9608"
  | "E9609"
  | "E9610";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const SQL_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<SqlBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9601: {
    code: "E9601",
    severity: "error",
    title: "Declaration not emitted by the sql backend",
    cause:
      "The sql backend emits only struct declarations, which are tables, and function declarations, which are queries.",
    fix: "Move the declaration to a module of another target, or keep it out of the schema and query modules.",
  },
  E9602: {
    code: "E9602",
    severity: "error",
    title: "Module statement not emitted by the sql backend",
    cause:
      "The sql backend emits declarations only, and the module runs statements outside a query function.",
    fix: "Move the statements into another target's module, and keep this module to structs and queries.",
  },
  E9603: {
    code: "E9603",
    severity: "error",
    title: "Column type has no sql mapping",
    cause:
      "The field type is not one of int, float, string or bool, which are the types the sql backend maps to a column.",
    fix: "Give the field an int, float, string or bool type, or drop it from the schema module.",
  },
  E9604: {
    code: "E9604",
    severity: "error",
    title: "Query function has no sql form",
    cause:
      "The function body is not one for loop over a table whose body is guarded returns of one row.",
    fix: "Write the query as a single for loop over a table that returns the row or one of its columns.",
  },
  E9605: {
    code: "E9605",
    severity: "error",
    title: "Query condition has no sql form",
    cause:
      "The condition uses a construct outside the comparisons, and, or and not that the sql backend maps to a where clause.",
    fix: "Reduce the condition to comparisons of a column with a parameter or a literal.",
  },
  E9606: {
    code: "E9606",
    severity: "error",
    title: "Query reads an unknown table",
    cause:
      "The for loop iterates a name that is not a struct declared in this module, so there is no table to read.",
    fix: "Declare the struct in this module, or iterate a struct the module declares.",
  },
  E9607: {
    code: "E9607",
    severity: "error",
    title: "Query names an unknown column",
    cause: "The query reads a field the table's struct does not declare, so the column does not exist.",
    fix: "Name a field the struct declares, or add the field to the struct.",
  },
  E9608: {
    code: "E9608",
    severity: "error",
    title: "Query parameter has no sql mapping",
    cause:
      "The parameter type is not one of int, float, string or bool, which are the types the sql backend binds.",
    fix: "Give the parameter an int, float, string or bool type.",
  },
  E9609: {
    code: "E9609",
    severity: "error",
    title: "Query projection has no sql form",
    cause:
      "The query returns a value other than the row variable or one of its columns, or two different values.",
    fix: "Return the row variable, or one of its columns, from every return of the query.",
  },
  E9610: {
    code: "E9610",
    severity: "error",
    title: "Table has no columns",
    cause: "The struct declares no fields, and sql has no table without a column.",
    fix: "Add a field to the struct, or drop the struct from the schema module.",
  },
};
