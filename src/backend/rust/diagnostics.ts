/** Setu compiler — the Rust backend's diagnostic records (WP-087).
 *
 * One record per code the Rust emitter reports: E9101-E9107. The Rust backend takes the next free
 * block of the E8xxx/E9xxx range the backends own — the JavaScript backend holds E8901-E8911, the
 * TypeScript backend E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987 and
 * the Go backend E8991-E8997 — so the Rust backend uses E9101-E9107 and no other module in the
 * compiler uses a code in that block. Title, cause and fix follow the diagnostic style guide:
 * what is wrong, why, and what to do about it.
 *
 * The records live here, apart from the emitter, so that `emit.ts` and any later piece of the
 * backend (a type writer, a pattern writer) share one table without importing each other.
 * `emit.ts` re-exports both the code type and the table, so `RUST_BACKEND_DIAGNOSTIC_RECORDS` is
 * the emitter's public name for them.
 *
 * Plan: BACK-006 (Rust 1.80 backend), PASS-036 (code emitter), WP-087.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the Rust emitter reports. E9101-E9107 is the block the Rust backend owns;
 *  no other module in the compiler uses a code in it. */
export type RustBackendDiagnosticCode =
  | "E9101"
  | "E9102"
  | "E9103"
  | "E9104"
  | "E9105"
  | "E9106"
  | "E9107";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const RUST_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<RustBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9101: {
    code: "E9101",
    severity: "error",
    title: "Declaration not emitted by the Rust backend yet",
    cause:
      "The declaration is a trait, an impl, an agent or a task, none of which this backend emits yet.",
    fix: "Keep the declaration out of a module the Rust backend emits, or wait for the work package that covers it.",
  },
  E9102: {
    code: "E9102",
    severity: "error",
    title: "Construct not emitted by the Rust backend yet",
    cause:
      "The construct has no Rust form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9103: {
    code: "E9103",
    severity: "error",
    title: "Operator has no Rust mapping",
    cause: "The operator is not one of the operators the Rust backend maps.",
    fix: "Use an operator from the precedence table that the Rust target maps.",
  },
  E9104: {
    code: "E9104",
    severity: "error",
    title: "Call target has no Rust form",
    cause:
      "The callee is not a function this module declares, a lambda binding, a runtime helper or a builtin the backend maps.",
    fix: "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E9105: {
    code: "E9105",
    severity: "error",
    title: "Pattern has no Rust form",
    cause:
      "The pattern is a tuple pattern, a list pattern or a guarded pattern, none of which this backend emits yet.",
    fix: "Rewrite the match with literal, enum, struct and name patterns, or wait for the work package that covers it.",
  },
  E9106: {
    code: "E9106",
    severity: "error",
    title: "Import not mapped by the Rust backend",
    cause:
      "The standard library is not lowered to Rust modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9107: {
    code: "E9107",
    severity: "error",
    title: "Named argument has no Rust form",
    cause:
      "Rust has no named arguments, so the argument value is emitted in positional order and its name is dropped.",
    fix: "Pass the argument positionally, or wait for the package that maps named arguments.",
  },
};
