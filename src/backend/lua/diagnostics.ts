/** Setu compiler — the Lua backend's diagnostic records (WP-097).
 *
 * One record per code the Lua emitter reports: E9901-E9908. E99xx is the block this backend
 * takes from the E9xxx range the backends own — the JavaScript backend holds E8901-E8912, the
 * Python backend E8971-E8975, the TypeScript backend E8951-E8961, the C# backend E8941-E8949,
 * the Rust backend E8981-E8987, the Go backend E8991-E8997, the C++ backend E9101-E9107, the
 * Swift backend E9401-E9408 and the Kotlin backend E9501-E9509, and no other module uses E99xx.
 *
 * The records live here, apart from the emitter, so that the pieces of the backend that report
 * them share one table without importing each other. `emit.ts` re-exports both the code type and
 * the table, so `LUA_BACKEND_DIAGNOSTIC_RECORDS` is the emitter's public name for them.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it — a title of at most 60 characters, one present-tense sentence of cause, and one
 * imperative sentence of fix.
 *
 * Plan: BACK-013 (Lua 5.4 backend), WP-097.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Lua emitter reports. E99xx is the block this backend takes. */
export type LuaBackendDiagnosticCode =
  | "E9901"
  | "E9902"
  | "E9903"
  | "E9904"
  | "E9905"
  | "E9906"
  | "E9907"
  | "E9908";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const LUA_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<LuaBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9901: {
    code: "E9901",
    severity: "error",
    title: "Declaration not emitted by the Lua backend yet",
    cause:
      "The declaration is a kind the Lua backend does not emit: it emits functions, constants and type aliases.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9902: {
    code: "E9902",
    severity: "error",
    title: "Construct not emitted by the Lua backend yet",
    cause:
      "The construct has no Lua form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9903: {
    code: "E9903",
    severity: "error",
    title: "Operator has no Lua mapping",
    cause: "The operator is not one of the operators the Lua backend maps.",
    fix: "Use an operator from the precedence table that the Lua target maps.",
  },
  E9904: {
    code: "E9904",
    severity: "error",
    title: "Call target has no Lua form",
    cause:
      "The callee is not a function this module declares, a local binding, a runtime helper or a builtin the backend maps.",
    fix: "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E9905: {
    code: "E9905",
    severity: "error",
    title: "Import not mapped by the Lua backend",
    cause:
      "The standard library is not lowered to Lua modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9906: {
    code: "E9906",
    severity: "error",
    title: "Named argument has no Lua form",
    cause:
      "Lua has no named arguments, so the argument value is emitted in positional order and its name is dropped.",
    fix: "Pass the argument positionally, or wait for the package that maps named arguments.",
  },
  E9907: {
    code: "E9907",
    severity: "error",
    title: "Byte literal cannot be read",
    cause:
      "The byte literal is not one of the forms the emitter reads (a character, an escape or a hex escape), so it has no numeric value.",
    fix: "Write the byte literal as one character, `\\0`, or `\\xNN`.",
  },
  E9908: {
    code: "E9908",
    severity: "error",
    title: "Match pattern has no Lua form",
    cause:
      "The pattern has no Lua condition: the backend emits a wildcard, a name, a literal, an or-pattern and an at-pattern over them.",
    fix: "Rewrite the arm with one of the pattern shapes this backend emits, or wait for the work package that covers it.",
  },
};
