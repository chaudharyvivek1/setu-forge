/** Setu compiler — the Swift backend's diagnostic records (WP-091).
 *
 * One record per code the Swift emitter reports: E9401-E9408. E9xxx is the range the backends
 * own; the JavaScript backend holds E8901-E8912, the TypeScript backend E8951-E8961, the Python
 * backend E8971-E8975, the Java backend E8981-E8987 and the Go backend E8991-E8997, so the Swift
 * backend takes the next free block, E9401-E9408. Title, cause and fix follow the diagnostic
 * style guide: what is wrong, why, and what to do about it.
 *
 * The records live here, apart from the emitter, so that a reader (and the acceptance test) can
 * see the whole table without reading the emitter, and so that a later package of the Swift
 * backend (types, concurrency) can report the same codes from another module.
 *
 * Plan: BACK-009 (Swift 5.10 backend), WP-091.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Swift emitter reports. */
export type SwiftBackendDiagnosticCode =
  | "E9401"
  | "E9402"
  | "E9403"
  | "E9404"
  | "E9405"
  | "E9406"
  | "E9407"
  | "E9408";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const SWIFT_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<SwiftBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9401: {
    code: "E9401",
    severity: "error",
    title: "Declaration not emitted by the Swift backend yet",
    cause:
      "The declaration is a kind the Swift backend does not emit: it emits functions, structs, constants and type aliases.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9402: {
    code: "E9402",
    severity: "error",
    title: "Construct not emitted by the Swift backend yet",
    cause:
      "The construct has no Swift form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9403: {
    code: "E9403",
    severity: "error",
    title: "Operator has no Swift mapping",
    cause: "The operator is not one of the operators the Swift backend maps.",
    fix: "Use an operator from the precedence table that the Swift target maps.",
  },
  E9404: {
    code: "E9404",
    severity: "error",
    title: "Call target has no Swift form",
    cause:
      "The callee is not a function this module declares, a lambda binding, a struct of this module, a runtime helper or a builtin the backend maps.",
    fix: "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E9405: {
    code: "E9405",
    severity: "error",
    title: "Import not mapped by the Swift backend",
    cause:
      "The standard library is not lowered to Swift modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9406: {
    code: "E9406",
    severity: "error",
    title: "Named argument dropped by the Swift backend",
    cause:
      "The emitted Swift function takes one unlabelled parameter per Setu parameter, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E9407: {
    code: "E9407",
    severity: "error",
    title: "Wrong number of arguments for a struct",
    cause:
      "A Setu struct is built from one argument per field, in declaration order, so the number of arguments must match the number of fields.",
    fix: "Pass one argument for every field of the struct, in the order the struct declares them.",
  },
  E9408: {
    code: "E9408",
    severity: "error",
    title: "Match arm after a catch-all arm",
    cause:
      "Swift rejects a case that an unconditional case before it already matches, so the arms after a catch-all arm are left out.",
    fix: "Move the catch-all arm last, or remove the arms it makes unreachable.",
  },
};
