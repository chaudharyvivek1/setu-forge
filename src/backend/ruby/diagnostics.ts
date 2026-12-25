/** Setu compiler — the Ruby backend's diagnostic records (WP-096).
 *
 * One record per code the Ruby emitter reports: E9801-E9808. E98xx is the block this backend
 * takes from the E9xxx range the backends own — the JavaScript backend holds E8901-E8912, the
 * Python backend E8971-E8975, the TypeScript backend E8951-E8961, the Java backend E8981-E8987,
 * the Go backend E8991-E8997, the Swift backend E9401-E9408 and the Kotlin backend E9501-E9509 —
 * and no other module uses E98xx.
 *
 * The records live here, apart from the emitter, so that the pieces of the backend that report
 * them share one table without importing each other. `emit.ts` re-exports both the code type and
 * the table, so `RUBY_BACKEND_DIAGNOSTIC_RECORDS` is the emitter's public name for them.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it — a title of at most 60 characters, one present-tense sentence of cause, and one
 * imperative sentence of fix.
 *
 * Plan: BACK-012 (Ruby 3.3 backend), WP-096.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Ruby emitter reports. E98xx is the block this backend takes. */
export type RubyBackendDiagnosticCode =
  | "E9801"
  | "E9802"
  | "E9803"
  | "E9804"
  | "E9805"
  | "E9806"
  | "E9807"
  | "E9808";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const RUBY_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<RubyBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9801: {
    code: "E9801",
    severity: "error",
    title: "Declaration not emitted by the Ruby backend yet",
    cause:
      "The declaration is a kind the Ruby backend does not emit: it emits functions, constants, type aliases, structs and enums.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9802: {
    code: "E9802",
    severity: "error",
    title: "Construct not emitted by the Ruby backend yet",
    cause:
      "The construct has no Ruby form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9803: {
    code: "E9803",
    severity: "error",
    title: "Operator has no Ruby mapping",
    cause: "The operator is not one of the operators the Ruby backend maps.",
    fix: "Use an operator from the precedence table that the Ruby target maps.",
  },
  E9804: {
    code: "E9804",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause:
      "A Ruby rescue clause matches a thrown value by class, not by a Setu pattern, so the later catch clauses of this try are unreachable and are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E9805: {
    code: "E9805",
    severity: "error",
    title: "Import not mapped by the Ruby backend",
    cause:
      "The standard library is not lowered to Ruby declarations yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9806: {
    code: "E9806",
    severity: "error",
    title: "Named argument not mapped by the Ruby backend",
    cause:
      "The emitted function takes positional parameters only, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site, or name a parameter the callee declares.",
  },
  E9807: {
    code: "E9807",
    severity: "error",
    title: "Wrong number of arguments for a struct or a variant",
    cause:
      "A Setu struct is a Ruby Struct and an enum variant is a tagged value, so constructing one takes one argument per field or per payload type.",
    fix: "Pass one argument for every field of the struct or every payload type of the variant.",
  },
  E9808: {
    code: "E9808",
    severity: "error",
    title: "Match pattern has no Ruby case branch",
    cause:
      "The pattern has no Ruby case branch: the backend emits a wildcard, a name, a literal, an enum variant, a struct and a guard over them.",
    fix: "Rewrite the arm with one of the pattern shapes this backend emits, or wait for the work package that covers it.",
  },
};
