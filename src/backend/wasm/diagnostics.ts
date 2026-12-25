/** Setu compiler — the WASM backend's diagnostic records (WP-093).
 *
 * One record per code the WebAssembly emitter reports: E8941-E8949. E8xxx is the range
 * `docs/setu-plan/04-backends/wasm.md` reserves for a construct the target cannot express
 * ("Any construct the target cannot express is a compile error naming the target (E8xxx), never a
 * silent change"). The E89xx family is shared by the code emitters; this backend takes the
 * E8941-E8949 block, which no other backend holds (the JS backend owns E8901-E8912, the
 * TypeScript backend E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987 and
 * the Go backend E8991-E8997).
 *
 * The records live here, apart from the emitter, so the runtime shim and the emitter can share
 * one table without importing each other. `emit.ts` re-exports both the code type and the table,
 * so `WASM_BACKEND_DIAGNOSTIC_RECORDS` is the emitter's public name for them.
 *
 * Title, cause and fix follow `docs/diagnostics/style-guide.md`: what is wrong, why, and what to
 * do about it. `docs/setu-plan/02-compiler/diagnostics` carries no page for these codes (they are
 * the backend's own, not the plan's), so DS-12 has nothing to compare against: a gap, recorded in
 * the work package summary.
 *
 * Plan: BACK-015 (WebAssembly backend), PASS-036 (code emitter), WP-093.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the WASM emitter reports. E8xxx is the range `wasm.md` reserves for a
 *  construct the target cannot express. */
export type WasmBackendDiagnosticCode =
  | "E8941"
  | "E8942"
  | "E8943"
  | "E8944"
  | "E8945"
  | "E8946"
  | "E8947"
  | "E8948"
  | "E8949";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const WASM_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<WasmBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8941: {
    code: "E8941",
    severity: "error",
    title: "Declaration not emitted by the WASM backend yet",
    cause:
      "The declaration kind is outside the functions, constants, structs and type aliases this work package emits.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8942: {
    code: "E8942",
    severity: "error",
    title: "Construct not emitted by the WASM backend yet",
    cause:
      "The construct is outside the expressions and statements this work package lowers to WebAssembly instructions.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8943: {
    code: "E8943",
    severity: "error",
    title: "Named argument dropped by the WASM backend",
    cause:
      "WebAssembly has no named parameters, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E8944: {
    code: "E8944",
    severity: "error",
    title: "Operator has no WASM mapping",
    cause: "The operator is not one of the operators this backend lowers to a WebAssembly instruction.",
    fix: "Use an operator from the precedence table that the WebAssembly target maps.",
  },
  E8945: {
    code: "E8945",
    severity: "error",
    title: "Type not representable on the WASM target",
    cause:
      "The type has no WebAssembly value: the target holds int as i64, float as f64, bool as i32 and a string, list or struct as an i32 pointer.",
    fix: "Use int, float, bool, string or a struct of this module in the annotation, or drop the type the target cannot hold.",
  },
  E8946: {
    code: "E8946",
    severity: "error",
    title: "Import not mapped by the WASM backend",
    cause:
      "The WASI preview 2 import surface is not wired to the emitted module yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the WASI imports.",
  },
  E8947: {
    code: "E8947",
    severity: "error",
    title: "Name not bound in the WASM module",
    cause:
      "The name is not a local, a parameter, a module constant, a function or a struct of this module, or it is a name the emitted module reserves.",
    fix: "Declare the name in this module, or rename the reference to a name that is in scope.",
  },
  E8948: {
    code: "E8948",
    severity: "error",
    title: "Value does not match the type the WASM target needs",
    cause:
      "An argument, a branch, a return value or a constant has a type the position does not accept and no conversion fits.",
    fix: "Change the value or the annotation so that the two types agree.",
  },
  E8949: {
    code: "E8949",
    severity: "error",
    title: "Member access the WASM backend cannot lower",
    cause:
      "The object of the member access is not a struct of this module, or the struct declares no field of that name.",
    fix: "Read a field the struct declares, on a value whose type is that struct.",
  },
};
