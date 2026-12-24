/** Setu compiler — the exhaustiveness checker's diagnostics (WP-014, PASS-011).
 *
 * One record per code, in the shape the rest of the compiler uses (`DiagnosticSpec` in
 * `src/diagnostics/record.ts`): a stable code, a severity, a title, a cause and a fix.
 *
 * W1006 is the plan's record, copied verbatim from its "Compiler record" block
 * (docs/setu-plan/02-compiler/diagnostics/W1006.md):
 *
 *   {"code":"W1006","severity":"warning","title":"Unreachable match arm",
 *    "cause":"An earlier arm already covers this pattern.","fix":"Remove or reorder the arm."}
 *
 * GRAM-006 says the same thing in one line: "an unreachable pattern is a warning, a
 * non-exhaustive match is an error".
 *
 * GAP — the plan's diagnostic catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has
 * no code for the non-exhaustive match that GRAM-006 and LANG-045 call an error. Every E4xxx
 * code up to E4030 is taken by another check, and no page names a missing match arm. This pass
 * therefore carries E4031 for it: the first free code in the type-error family, which is the
 * family the match-expression reference points at (LANG-045 "Diagnostics" names E4013, a type
 * error). The title, cause and fix below are written in the plan's diagnostic style
 * (PROC-017: title, cause, fix) and are this work package's wording, not the plan's. When the
 * plan gets a page for the code, the record here is replaced by that page's record verbatim.
 *
 * Plan: PASS-011 ("Checks and failures": non-exhaustive match, unreachable pattern), GRAM-006,
 * LANG-045, ADR-011, PROC-017, WP-014.
 */

import type { Diagnostic, Severity, Span } from "../frontend/token.js";

/** The diagnostic codes the exhaustiveness checker can report. */
export type ExhaustivenessDiagnosticCode = "E4031" | "W1006";

/** The fixed fields of one diagnostic record. */
export interface ExhaustivenessDiagnosticRecord {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass. W1006 is the plan's record verbatim; E4031 is this
 *  pass's own record for the code the plan has not written yet (see the module comment). */
export const DIAGNOSTIC_RECORDS: Readonly<
  Record<ExhaustivenessDiagnosticCode, ExhaustivenessDiagnosticRecord>
> = Object.freeze({
  E4031: Object.freeze({
    code: "E4031",
    severity: "error",
    title: "Non-exhaustive match",
    cause: "A match does not cover every case of the value it matches on.",
    fix: "Add an arm for the missing case, or add a wildcard arm.",
  }),
  W1006: Object.freeze({
    code: "W1006",
    severity: "warning",
    title: "Unreachable match arm",
    cause: "An earlier arm already covers this pattern.",
    fix: "Remove or reorder the arm.",
  }),
});

/** A diagnostic of the exhaustiveness checker: the record, the span, and the specific cause as
 *  text (the witness of the missing case, or the arm that covers this one). */
export interface ExhaustivenessDiagnostic extends Diagnostic {
  readonly code: ExhaustivenessDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function exhaustivenessDiagnostic(
  code: ExhaustivenessDiagnosticCode,
  span: Span,
  detail: string,
): ExhaustivenessDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as ExhaustivenessDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code,
 *  then detail, so the list is the same on every run (PASS-011: "the pass is a pure function of
 *  its input"). */
export function compareExhaustivenessDiagnostics(
  a: ExhaustivenessDiagnostic,
  b: ExhaustivenessDiagnostic,
): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}
