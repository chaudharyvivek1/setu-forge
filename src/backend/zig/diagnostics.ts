/** Setu compiler — the Zig backend's diagnostic records (WP-099).
 *
 * One record per code the Zig emitter reports: E8801-E8809. The E9xxx range is taken by the
 * backends that were written before this one — the JavaScript backend holds E8901-E8912, the
 * TypeScript backend E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987,
 * the Go backend E8991-E8997, the Rust backend E9101-E9107, the C# backend E9201-E9207, the C++
 * backend E9301-E9313, the Swift backend E9401-E9408, the Kotlin backend E9501-E9509, the SQL
 * backend E9601-E9610, the PHP backend E9701-E9708, the Ruby backend E9801-E9808 and the Lua
 * backend E9901-E9908, and the Dart backend took E8962-E8970. The plan's own compiler records in
 * the E80xx block run from E8001 to E8030 (E8015 source map, E8025 the SQL backend's own record
 * and so on). `grep -rn 'E88' src/` finds nothing else, so the Zig backend takes E8801-E8809.
 *
 * The records live here, apart from the emitter, so that a reader (and the acceptance test) can
 * see the whole table without reading the emitter, and so that a later package of the Zig backend
 * (types, threads, the C ABI lowering) can report the same codes from another module.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it — a title of at most 60 characters, one present-tense sentence of cause, and one
 * imperative sentence of fix.
 *
 * Plan: BACK-017 (Zig 0.13 backend), WP-099.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Zig emitter reports. E88xx is the block this backend takes. */
export type ZigBackendDiagnosticCode =
  | "E8801"
  | "E8802"
  | "E8803"
  | "E8804"
  | "E8805"
  | "E8806"
  | "E8807"
  | "E8808"
  | "E8809";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const ZIG_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<ZigBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8801: {
    code: "E8801",
    severity: "error",
    title: "Declaration not emitted by the Zig backend yet",
    cause:
      "The declaration is a kind the Zig backend does not emit: it emits functions, structs, enums, constants and type aliases.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8802: {
    code: "E8802",
    severity: "error",
    title: "Construct not emitted by the Zig backend yet",
    cause:
      "The construct has no Zig form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8803: {
    code: "E8803",
    severity: "error",
    title: "Operator has no Zig mapping",
    cause: "The operator is not one of the operators the Zig backend maps.",
    fix: "Use an operator from the precedence table that the Zig target maps.",
  },
  E8804: {
    code: "E8804",
    severity: "error",
    title: "Call target has no Zig form",
    cause:
      "The callee is not a function this module declares, a lambda binding, a struct of this module, a runtime helper or a builtin the backend maps.",
    fix: "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E8805: {
    code: "E8805",
    severity: "error",
    title: "Import not mapped by the Zig backend",
    cause:
      "The standard library is not lowered to Zig modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E8806: {
    code: "E8806",
    severity: "error",
    title: "Named argument passed positionally",
    cause:
      "The emitted Zig function takes positional parameters, so the argument name is dropped and the value is passed in its place.",
    fix: "Pass the argument positionally, or wait for the work package that emits named parameters.",
  },
  E8807: {
    code: "E8807",
    severity: "error",
    title: "Struct construction has the wrong number of arguments",
    cause:
      "The struct constructor takes one argument per field, in field order, and the call passes a different number.",
    fix: "Pass one argument for every field of the struct, in the order the struct declares them.",
  },
  E8808: {
    code: "E8808",
    severity: "error",
    title: "Match arm after a catch-all arm",
    cause:
      "An arm that matches every value makes every arm after it unreachable, so this arm is left out.",
    fix: "Move the catch-all arm to the end of the match, or delete the arms it shadows.",
  },
  E8809: {
    code: "E8809",
    severity: "error",
    title: "Enum variant with a payload not emitted",
    cause:
      "A variant that carries a payload has no Zig form here: the backend emits a unit enum as one constant per variant.",
    fix: "Use a struct for the data the variant carries, or wait for the work package that emits payload variants.",
  },
};
