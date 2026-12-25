/** Setu compiler — the diagnostic records of the PHP backend (WP-095).
 *
 * The codes the PHP emitter reports, and their stable records. E89xx is the range the backends
 * own; the PHP backend takes the free block after the Kotlin backend's E9501-E9509, so its codes
 * are E9701-E9708. The records are the same shape every other table of the compiler uses
 * (`src/diagnostics/record.ts`), and their wording follows
 * `docs/diagnostics/style-guide.md`: the title names what is wrong, the cause names what the
 * compiler saw, and the fix says what to do about it.
 *
 *   E9701  a declaration this package does not emit (trait, impl, agent)
 *   E9702  an expression or statement this package does not emit (`defer`, `guard`, `try`,
 *          `throw`, an `async fn`, a `for`-loop pattern other than a name or `_`, a pipe whose
 *          right side is not callable, an enum variant the module does not declare)
 *   E9703  an operator the PHP backend does not map
 *   E9704  a call target the PHP backend has no form for
 *   E9705  an import (the standard library is not lowered to PHP includes yet)
 *   E9706  a named argument (PHP arguments are positional)
 *   E9707  a match arm pattern a PHP match cannot test
 *   E9708  a match arm after a catch-all arm (a PHP `default` arm matches every value)
 *
 * Plan: BACK-011 (PHP 8.3 backend), WP-095.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";

/** The diagnostic codes the PHP emitter reports. */
export type PhpBackendDiagnosticCode =
  | "E9701"
  | "E9702"
  | "E9703"
  | "E9704"
  | "E9705"
  | "E9706"
  | "E9707"
  | "E9708";

/** The stable records of those codes. */
export const PHP_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<PhpBackendDiagnosticCode, DiagnosticSpec>
> = {
  E9701: {
    code: "E9701",
    severity: "error",
    title: "Declaration not emitted by the PHP backend yet",
    cause:
      "The declaration is a kind the PHP backend does not emit: it emits functions, constants, structs and enums.",
    fix:
      "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E9702: {
    code: "E9702",
    severity: "error",
    title: "Construct not emitted by the PHP backend yet",
    cause: "The construct has no PHP form among the expressions and statements this backend covers.",
    fix:
      "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E9703: {
    code: "E9703",
    severity: "error",
    title: "Operator has no PHP mapping",
    cause: "The operator is not one of the operators the PHP backend maps.",
    fix: "Use an operator from the precedence table that the PHP target maps.",
  },
  E9704: {
    code: "E9704",
    severity: "error",
    title: "Call target has no PHP form",
    cause:
      "The callee is not a function this module declares, a binding in scope, a struct constructor, an enum variant or a builtin the backend maps.",
    fix:
      "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E9705: {
    code: "E9705",
    severity: "error",
    title: "Import not mapped by the PHP backend",
    cause:
      "The standard library is not lowered to PHP includes yet, so the import is kept as a comment only.",
    fix:
      "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E9706: {
    code: "E9706",
    severity: "error",
    title: "Named argument has no PHP form",
    cause:
      "PHP arguments are emitted in positional order, so the argument name is dropped and only the value is written.",
    fix: "Pass the argument positionally, or wait for the package that maps named arguments.",
  },
  E9707: {
    code: "E9707",
    severity: "error",
    title: "Match arm pattern has no PHP match label",
    cause:
      "The pattern is a kind a PHP match arm cannot test, so the arm is left out of the emitted match.",
    fix: "Rewrite the arm with a literal, wildcard, binding or enum pattern.",
  },
  E9708: {
    code: "E9708",
    severity: "error",
    title: "Match arm after a catch-all arm",
    cause:
      "A PHP match arm is tested in order and the default arm matches every value, so the later arm is left out.",
    fix: "Move the catch-all arm to the end of the match, or delete the arms that follow it.",
  },
};
