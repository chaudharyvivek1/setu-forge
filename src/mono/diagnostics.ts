/** Setu compiler — the monomorphiser's diagnostics (WP-055, PASS-019).
 *
 * One record per code, in the shape the rest of the compiler uses (`DiagnosticSpec` in
 * `src/diagnostics/record.ts`): a stable code, a severity, a title, a cause and a fix.
 *
 * PASS-019 names two checks — "Infinite monomorphisation" and "missing trait impl" — and the
 * plan's diagnostic catalogue has a record for the second and none for the first:
 *
 *   - E4011 "Type argument does not satisfy bound" (docs/setu-plan/02-compiler/diagnostics/
 *     E4011.md) is the missing-impl record. The table below copies it from the type checker's
 *     table (`src/typecheck/diagnostics.ts`), which is the one place the record is written, so
 *     the two cannot drift apart;
 *   - E4010 "Wrong number of type arguments" is the plan's record for an instantiation that
 *     gives the wrong number of type arguments, and it is reused the same way;
 *   - E3001 "Unresolved name" is the plan's record for an instantiation request naming a
 *     declaration the program does not have, reused the same way;
 *   - GAP — the catalogue has no code for a bound on the work. The nearest is E4024 "Recursive
 *     generic instantiation" ("A generic type instantiates itself with no progress"), which the
 *     type checker already reports for a type that contains itself by value
 *     (`src/typecheck/decls.ts`); a depth bound that stops a chain of *distinct* copies is not
 *     that failure, and its cause and fix do not describe it. This pass therefore carries E4032,
 *     the first free code in the E40xx family after the exhaustiveness checker's E4031, and the
 *     title, cause and fix below are this work package's wording in the plan's diagnostic style
 *     (PROC-017: title, cause, fix). When the plan gets a page for the code, the record here is
 *     replaced by that page's record verbatim.
 *
 * The table is this pass's own (`MONO_DIAGNOSTIC_RECORDS`); it is not in the catalogue tool's
 * `TABLE_SOURCES` (tools/check-diagnostic-style.mjs), which this work package does not edit, so
 * the records are written to pass the style guide's rules (DS-01 to DS-10) rather than being
 * checked by it.
 *
 * Plan: PASS-019, PROC-017, WP-055.
 */

import type { Diagnostic, Severity, Span } from "../frontend/token.js";
import { DIAGNOSTIC_RECORDS as NAME_RESOLUTION_RECORDS } from "../frontend/name-resolution.js";
import { DIAGNOSTIC_RECORDS as TYPE_CHECK_RECORDS } from "../typecheck/diagnostics.js";

/** The diagnostic codes the monomorphiser can report. */
export type MonoDiagnosticCode = "E3001" | "E4010" | "E4011" | "E4032";

/** Every code the pass reports, in ascending order. */
export const MONO_DIAGNOSTIC_CODES: readonly MonoDiagnosticCode[] = Object.freeze([
  "E3001",
  "E4010",
  "E4011",
  "E4032",
] as const);

/** The fixed fields of one diagnostic record. */
export interface MonoDiagnosticRecord {
  readonly code: string;
  readonly severity: Severity;
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass. E3001, E4010 and E4011 are the plan's records, taken
 *  from the tables that already carry them; E4032 is this pass's own record (see the module
 *  comment). */
export const MONO_DIAGNOSTIC_RECORDS: Readonly<Record<MonoDiagnosticCode, MonoDiagnosticRecord>> =
  Object.freeze({
    E3001: NAME_RESOLUTION_RECORDS.E3001,
    E4010: TYPE_CHECK_RECORDS.E4010,
    E4011: TYPE_CHECK_RECORDS.E4011,
    E4032: Object.freeze({
      code: "E4032",
      severity: "error",
      title: "Monomorphisation bound reached",
      cause: "Generic instantiation reaches the bound before every copy is created.",
      fix: "Add a concrete type argument or remove the recursive instantiation.",
    }),
  });

/** A diagnostic of the monomorphiser: the record, the span, and the specific cause as text (the
 *  copy that was refused, the bound, the trait an impl is missing for). */
export interface MonoDiagnostic extends Diagnostic {
  readonly code: MonoDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function monoDiagnostic(
  code: MonoDiagnosticCode,
  span: Span,
  detail: string,
): MonoDiagnostic {
  const record = MONO_DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as MonoDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the pass reports its diagnostics in: by span start, then span end, then code, then
 *  detail, so the list is the same on every run (PASS-019: "the pass is a pure function of its
 *  input"). */
export function compareMonoDiagnostics(a: MonoDiagnostic, b: MonoDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}
