/** Setu compiler — the Dart backend's diagnostic records (WP-098).
 *
 * One record per code the Dart emitter reports: E8962-E8970. E9xxx is the range the backends own;
 * the JavaScript backend holds E8901-E8912, the TypeScript backend E8951-E8961, the Python backend
 * E8971-E8975, the Java backend E8981-E8987, the Go backend E8991-E8997, the Rust backend
 * E9101-E9107, the C# backend E9201-E9207, the C++ backend E9301-E9313, the Swift backend
 * E9401-E9408 and the Kotlin backend E9501-E9509. No other module uses E96xx, so the Dart backend
 * takes E8962-E8970.
 *
 * The records live here, apart from the emitter, so that a reader (and the acceptance test) can
 * see the whole table without reading the emitter, and so that a later package of the Dart
 * backend (types, concurrency) can report the same codes from another module.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it — a title of at most 60 characters, one present-tense sentence of cause, and one
 * imperative sentence of fix.
 *
 * Plan: BACK-016 (Dart 3 backend), WP-098.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Dart emitter reports. E96xx is the block this backend takes. */
export type DartBackendDiagnosticCode =
  | "E8962"
  | "E8963"
  | "E8964"
  | "E8965"
  | "E8966"
  | "E8967"
  | "E8968"
  | "E8969"
  | "E8970";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const DART_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<DartBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8962: {
    code: "E8962",
    severity: "error",
    title: "Declaration not emitted by the Dart backend yet",
    cause:
      "The declaration is a kind the Dart backend does not emit: it emits functions, structs, enums, constants and type aliases.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8963: {
    code: "E8963",
    severity: "error",
    title: "Construct not emitted by the Dart backend yet",
    cause:
      "The construct has no Dart form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8964: {
    code: "E8964",
    severity: "error",
    title: "Operator has no Dart mapping",
    cause: "The operator is not one of the operators the Dart backend maps.",
    fix: "Use an operator from the precedence table that the Dart target maps.",
  },
  E8965: {
    code: "E8965",
    severity: "error",
    title: "Call target has no Dart form",
    cause:
      "The callee is not a function this module declares, a lambda binding, a struct of this module, a runtime helper or a builtin the backend maps.",
    fix: "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E8966: {
    code: "E8966",
    severity: "error",
    title: "Import not mapped by the Dart backend",
    cause:
      "The standard library is not lowered to Dart libraries yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E8967: {
    code: "E8967",
    severity: "error",
    title: "Named argument dropped by the Dart backend",
    cause:
      "The emitted Dart function takes one positional parameter per Setu parameter, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E8968: {
    code: "E8968",
    severity: "error",
    title: "Wrong number of arguments for a struct",
    cause:
      "A Setu struct is built from one argument per field, in declaration order, so the number of arguments must match the number of fields.",
    fix: "Pass one argument for every field of the struct, in the order the struct declares them.",
  },
  E8969: {
    code: "E8969",
    severity: "error",
    title: "Match arm after a catch-all arm",
    cause:
      "Dart rejects a switch expression arm that an unconditional arm before it already matches, so the arms after a catch-all arm are left out.",
    fix: "Move the catch-all arm last, or remove the arms it makes unreachable.",
  },
  E8970: {
    code: "E8970",
    severity: "error",
    title: "Enum payload not emitted by the Dart backend yet",
    cause:
      "A Setu enum variant may carry payload types, and the Dart backend emits a Dart enum whose values hold no payload.",
    fix: "Use an enum whose variants carry no payload, or wait for the work package that emits payload variants.",
  },
};
