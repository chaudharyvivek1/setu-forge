/** Setu compiler — the Kotlin backend's diagnostic records (WP-092).
 *
 * One record per code the Kotlin emitter reports: E9501-E9509. E95xx is the block this backend
 * takes from the E9xxx range the backends own — the JavaScript backend holds E8901-E8911, the
 * Python backend E8971-E8975, the TypeScript backend E8951-E8961, the Java backend
 * E8981-E8987, the Go backend E8991-E8997, and no other module uses E95xx.
 *
 * The records live here, apart from the emitter, so that the pieces of the backend that report
 * them share one table without importing each other. `emit.ts` re-exports both the code type and
 * the table, so `KOTLIN_BACKEND_DIAGNOSTIC_RECORDS` is the emitter's public name for them.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it — a title of at most 60 characters, one present-tense sentence of cause, and one
 * imperative sentence of fix.
 *
 * Plan: BACK-010 (Kotlin 1.9 backend), WP-092.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Kotlin emitter reports. E95xx is the block this backend takes. */
export type KotlinBackendDiagnosticCode =
  | "E9501"
  | "E9502"
  | "E9503"
  | "E9504"
  | "E9505"
  | "E9506"
  | "E9507"
  | "E9508"
  | "E9509";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const KOTLIN_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<KotlinBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9501: {
    code: "E9501",
    severity: "error",
    title: "Declaration not emitted by the Kotlin backend yet",
    cause:
      "The declaration is a kind the Kotlin backend does not emit: it emits functions, constants, type aliases, structs and enums.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9502: {
    code: "E9502",
    severity: "error",
    title: "Construct not emitted by the Kotlin backend yet",
    cause:
      "The construct has no Kotlin form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9503: {
    code: "E9503",
    severity: "error",
    title: "Operator has no Kotlin mapping",
    cause: "The operator is not one of the operators the Kotlin backend maps.",
    fix: "Use an operator from the precedence table that the Kotlin target maps.",
  },
  E9504: {
    code: "E9504",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause:
      "A Kotlin catch clause matches a thrown type, not a Setu pattern, so the later catch clauses of this try are unreachable and are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E9505: {
    code: "E9505",
    severity: "error",
    title: "Import not mapped by the Kotlin backend",
    cause:
      "The standard library is not lowered to Kotlin declarations yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9506: {
    code: "E9506",
    severity: "error",
    title: "Named argument not mapped by the Kotlin backend",
    cause:
      "The callee has no Kotlin parameter of that name, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site, or name a parameter the callee declares.",
  },
  E9507: {
    code: "E9507",
    severity: "error",
    title: "Wrong number of arguments for a struct or a variant",
    cause:
      "A Setu struct is a Kotlin data class and an enum variant is one too, so constructing one takes one argument per field or per payload type.",
    fix: "Pass one argument for every field of the struct or every payload type of the variant.",
  },
  E9508: {
    code: "E9508",
    severity: "error",
    title: "Match pattern has no Kotlin when branch",
    cause:
      "The pattern has no Kotlin when condition: the backend emits a wildcard, a name, a literal, an enum variant, a struct and a guard over them.",
    fix: "Rewrite the arm with one of the pattern shapes this backend emits, or wait for the work package that covers it.",
  },
  E9509: {
    code: "E9509",
    severity: "error",
    title: "Local declaration shadows an earlier name in the block",
    cause:
      "A Kotlin block binds each local name once, and the Setu block binds this name a second time in the same block.",
    fix: "Rename the later binding so the two names differ.",
  },
};
