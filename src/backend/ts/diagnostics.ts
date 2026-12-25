/** Setu compiler — the TypeScript backend's diagnostic records (WP-038, WP-039).
 *
 * One record per code the TypeScript emitter reports: E8951-E8961. E8xxx is the range
 * `docs/setu-plan/04-backends/ts.md` reserves for a construct the target cannot express. Title,
 * cause and fix follow the diagnostic style guide: what is wrong, why, and what to do about it.
 *
 * The records live here, apart from the emitter, so that the pieces of the backend that report
 * them — the module emitter (`emit.ts`) and the type writer (`types.ts`) — share one table
 * without importing each other. `emit.ts` re-exports both the code type and the table, so
 * `TS_BACKEND_DIAGNOSTIC_RECORDS` is still the emitter's public name for them.
 *
 * Plan: BACK-002 (TypeScript backend), PASS-036 (code emitter), WP-038, WP-039.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the TypeScript emitter reports. E8xxx is the range `ts.md` reserves for
 *  a construct the target cannot express. */
export type TsBackendDiagnosticCode =
  | "E8951"
  | "E8952"
  | "E8953"
  | "E8954"
  | "E8955"
  | "E8956"
  | "E8957"
  | "E8958"
  | "E8959"
  | "E8960"
  | "E8961";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const TS_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<TsBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8951: {
    code: "E8951",
    severity: "error",
    title: "Declaration not emitted by the TypeScript backend yet",
    cause:
      "The declaration kind is outside the functions, constants, structs, enums and type aliases this work package emits.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8952: {
    code: "E8952",
    severity: "error",
    title: "Construct not emitted by the TypeScript backend yet",
    cause: "The construct is outside the expressions and statements this work package covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8953: {
    code: "E8953",
    severity: "error",
    title: "Named argument dropped by the TypeScript backend",
    cause:
      "TypeScript has no named arguments, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E8954: {
    code: "E8954",
    severity: "error",
    title: "Operator has no TypeScript mapping",
    cause: "The operator is not one of the operators this backend maps.",
    fix: "Use an operator from the precedence table that the TypeScript target maps.",
  },
  E8955: {
    code: "E8955",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause:
      "TypeScript has one catch binding per try, so the later catch clauses of this try are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E8956: {
    code: "E8956",
    severity: "error",
    title: "Import not mapped by the TypeScript backend",
    cause:
      "The standard library and the program modules are not lowered to TypeScript modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps modules.",
  },
  E8957: {
    code: "E8957",
    severity: "error",
    title: "Name reserved by the TypeScript backend",
    cause:
      "The emitted TypeScript keeps its own tag in this name, so a Setu declaration using it would collide with the tag and not with the value.",
    fix: "Rename the field or variant: `__type` and `__proto__` are the two names the backend reserves.",
  },
  E8958: {
    code: "E8958",
    severity: "error",
    title: "Type name cannot be bound in TypeScript",
    cause:
      "The name is a TypeScript keyword, or the name of a type or binding the emitted module already declares.",
    fix: "Rename the declaration so that its name is a free TypeScript identifier.",
  },
  E8959: {
    code: "E8959",
    severity: "error",
    title: "Type application has no TypeScript form",
    cause:
      "The type constructor is applied to a number of type arguments the TypeScript target does not have for it.",
    fix: "Apply the type constructor to its own arity: Option[T], Result[T, E], list[T] or map[K, V].",
  },
  E8960: {
    code: "E8960",
    severity: "error",
    title: "Generic parameter bound cannot be expressed in TypeScript",
    cause:
      "The bound names a trait, and traits are not emitted as TypeScript types in this package, so the bound is dropped from the type parameter.",
    fix: "Drop the bound, or wait for the work package that emits traits as TypeScript types.",
  },
  E8961: {
    code: "E8961",
    severity: "error",
    title: "Local declaration shadows a parameter",
    cause:
      "A `let` in the function body re-declares a parameter name; the TypeScript target has one flat scope per function and would re-declare it.",
    fix: "Rename the local or the parameter so the two names differ.",
  },
};
