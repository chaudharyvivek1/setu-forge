/** Setu compiler — the C# backend's diagnostic table (WP-089).
 *
 * Every construct the C# emitter leaves out of the emitted file is reported with one stable code
 * from this table, so the caller can see that the output is incomplete. Nothing is dropped
 * silently: a construct the emitter cannot express becomes a comment in the C# and one record
 * from here.
 *
 * ## The code block
 *
 * The E89xx range is the backends' own. The JavaScript backend holds E8901-E8911, the Python
 * backend E8971-E8975, the Java backend E8981-E8987 and the Go backend E8991-E8997; the agent
 * checker holds E90xx. The C# backend therefore takes the next block, **E9201-E9207**, which no
 * other module in `src/` uses.
 *
 *   E9201  a declaration this package does not emit: a trait, an impl or an agent, and in the
 *          default `types: "records"` mode a struct or an enum in the `"erased"` mode
 *   E9202  an expression, statement or pattern this package does not emit: `defer`, a `match`
 *          in the erased mode, a pattern with no C# pattern form, an arm after a catch-all arm,
 *          a `for` binding that is not a name or `_`, an assignment to a non-place, a pipe into
 *          a non-callable expression
 *   E9203  an operator with no C# mapping
 *   E9204  a second catch clause, which the C# emitter drops
 *   E9205  an import, which is not mapped to a C# namespace yet
 *   E9206  a named argument, whose name C# has no way to pass
 *   E9207  a struct or enum-variant construction with the wrong number of arguments
 *
 * Title, cause and fix follow the wording rules of `docs/diagnostics/style-guide.md` (PROC-017):
 * a title of at most 60 characters in sentence case with no trailing period, a cause of at most
 * 160 characters that names what the compiler saw, and an imperative fix.
 *
 * Plan: BACK-007 (C# backend), PASS-036 (code emitter), WP-089.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the C# emitter reports. E92xx is the block this backend owns; no other
 *  module in `src/` uses a code in it. */
export type CsBackendDiagnosticCode =
  | "E9201"
  | "E9202"
  | "E9203"
  | "E9204"
  | "E9205"
  | "E9206"
  | "E9207";

/** The stable records of those codes: what is wrong, why, and what to do about it. */
export const CS_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<CsBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9201: {
    code: "E9201",
    severity: "error",
    title: "Declaration not emitted by the C# backend yet",
    cause:
      "The declaration is a kind the C# backend does not emit: it emits functions, constants, type aliases, structs and enums.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or emit with the records types option for a struct or an enum.",
  },
  E9202: {
    code: "E9202",
    severity: "error",
    title: "Construct not emitted by the C# backend yet",
    cause:
      "The construct has no C# form among the expressions, statements and patterns this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9203: {
    code: "E9203",
    severity: "error",
    title: "Operator has no C# mapping",
    cause: "The operator is not one of the operators the C# backend maps.",
    fix: "Use an operator from the precedence table that the C# target maps.",
  },
  E9204: {
    code: "E9204",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause:
      "A C# catch clause has no Setu pattern to match on, so the later catch clauses of this try are unreachable and are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E9205: {
    code: "E9205",
    severity: "error",
    title: "Import not mapped by the C# backend",
    cause:
      "The standard library is not lowered to C# types yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9206: {
    code: "E9206",
    severity: "error",
    title: "Named argument dropped by the C# backend",
    cause: "C# has no named arguments for a Setu call, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E9207: {
    code: "E9207",
    severity: "error",
    title: "Wrong number of arguments for a struct or a variant",
    cause:
      "A Setu struct is a C# record and an enum variant is a record too, so constructing one takes one argument per field or per payload type.",
    fix: "Pass one argument for every field of the struct or every payload type of the variant.",
  },
};
