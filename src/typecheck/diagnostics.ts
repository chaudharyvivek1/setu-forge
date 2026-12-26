/** Setu compiler — the type checker's diagnostics (WP-011, WP-012, PASS-010).
 *
 * The records are copied verbatim from the plan's "Compiler record" blocks, one page per code
 * (docs/setu-plan/02-compiler/diagnostics/E4xxx.md). A record is never reworded here: the
 * `code`, `severity`, `title`, `cause` and `fix` are the plan's, and the specific value the
 * checker saw goes in `detail`, the way the name resolver (PASS-006) reports its own.
 *
 * WP-011 added the expression codes (E4001..E4030). WP-012 adds the declaration-level codes the
 * plan gives for the checks a declaration and a generic instantiation need. Three of them sit in
 * another family in the plan, and are reported here because no other pass checks them yet:
 *
 *   - E2033 "Unknown effect name" — the plan puts it in the parser family (GRAM-008: "an unknown
 *     effect name is reported at the declaration"); the parser does not check effect names, so
 *     the declaration checker does;
 *   - E3013 "Duplicate field in struct", E3015 "Duplicate enum case", E3016 "Duplicate generic
 *     parameter" — the plan puts them in the name-resolution family (PASS-006); the name resolver
 *     leaves the first two to this pass and reports E3003 for the third, so the declaration
 *     checker reports the plan's code for all three.
 *
 * E4010 (wrong number of type arguments), E4011 (type argument does not satisfy bound) and E4024
 * (recursive generic instantiation) are type-check-family codes and are new in WP-012.
 *
 * Plan: PASS-010 ("Checks and failures": type mismatch, missing field, argument count mismatch),
 * PROC-017 (diagnostic message style: title, cause, fix), GRAM-007, GRAM-008, LANG-026, WP-011,
 * WP-012.
 */

import type { Diagnostic, Span } from "../frontend/token.js";

/** The diagnostic codes the type checker can report.
 *
 * Expression codes (WP-011): E4001 type mismatch in let binding, E4002 type mismatch in
 * assignment, E4003 type mismatch in return, E4004 type mismatch in argument, E4005 wrong number
 * of arguments, E4007 unknown field, E4012 cannot infer type, E4013 condition is not bool, E4014
 * cannot index this type, E4015 index type mismatch, E4016 operator not defined for these types,
 * E4017 no common type for branches, E4018 cannot call a non-function, E4019 field access on a
 * non-struct, E4021 cannot unwrap a non-optional, E4030 string is not iterable as characters here.
 *
 * Declaration and generic codes (WP-012): E2033 unknown effect name, E3013 duplicate field in
 * struct, E3015 duplicate enum case, E3016 duplicate generic parameter, E4010 wrong number of
 * type arguments, E4011 type argument does not satisfy bound, E4024 recursive generic
 * instantiation.
 *
 * GAP-18 adds E4026 (cannot mutate an immutable binding): the plan's record for LANG-031, "let
 * introduces an immutable binding. Rebinding the name is a compile error", and LANG-032, "mut
 * allows reassignment". The checker reports it in `assignType` when the target is a binding
 * declared without `mut`.
 */
export type TypeCheckDiagnosticCode =
  | "E2033"
  | "E3013"
  | "E3015"
  | "E3016"
  | "E4001"
  | "E4002"
  | "E4003"
  | "E4004"
  | "E4005"
  | "E4007"
  | "E4010"
  | "E4011"
  | "E4012"
  | "E4013"
  | "E4014"
  | "E4015"
  | "E4016"
  | "E4017"
  | "E4018"
  | "E4019"
  | "E4021"
  | "E4024"
  | "E4026"
  | "E4030";

/** The fixed fields of one diagnostic record, in the shape the frontend's code tables use
 *  (`src/frontend/lexer.ts`: `DiagnosticRecord`). */
export interface TypeCheckDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E4xxx.md). */
export const DIAGNOSTIC_RECORDS: Readonly<Record<TypeCheckDiagnosticCode, TypeCheckDiagnosticRecord>> =
  {
    E2033: {
      code: "E2033",
      severity: "error",
      title: "Unknown effect name",
      cause: "An effect name in an effect list or handle block is not declared.",
      fix: "Declare the effect, or fix the spelling.",
    },
    E3013: {
      code: "E3013",
      severity: "error",
      title: "Duplicate field in struct",
      cause: "Two fields of one struct share a name.",
      fix: "Rename or remove one field.",
    },
    E3015: {
      code: "E3015",
      severity: "error",
      title: "Duplicate enum case",
      cause: "Two cases of one enum share a name.",
      fix: "Rename one case.",
    },
    E3016: {
      code: "E3016",
      severity: "error",
      title: "Duplicate generic parameter",
      cause: "A type parameter list repeats a name.",
      fix: "Rename one parameter.",
    },
    E4001: {
      code: "E4001",
      severity: "error",
      title: "Type mismatch in let binding",
      cause: "The initialiser type differs from the annotation.",
      fix: "Change the annotation, or convert the value.",
    },
    E4002: {
      code: "E4002",
      severity: "error",
      title: "Type mismatch in assignment",
      cause: "The value type differs from the binding type.",
      fix: "Convert the value or change the binding's type.",
    },
    E4003: {
      code: "E4003",
      severity: "error",
      title: "Type mismatch in return",
      cause: "The returned expression does not match the declared return type.",
      fix: "Convert the value, or change the return type.",
    },
    E4004: {
      code: "E4004",
      severity: "error",
      title: "Type mismatch in argument",
      cause: "An argument does not match the parameter type.",
      fix: "Convert the argument or fix the parameter type.",
    },
    E4005: {
      code: "E4005",
      severity: "error",
      title: "Wrong number of arguments",
      cause: "The call has fewer or more arguments than the function takes.",
      fix: "Add or remove arguments; check the named arguments too.",
    },
    E4007: {
      code: "E4007",
      severity: "error",
      title: "Unknown field in struct literal",
      cause: "A struct literal names a field the struct does not have.",
      fix: "Remove the field or fix its spelling.",
    },
    E4010: {
      code: "E4010",
      severity: "error",
      title: "Wrong number of type arguments",
      cause: "A generic type is used with the wrong number of type arguments.",
      fix: "Supply all type arguments, or remove the ones that can be inferred.",
    },
    E4011: {
      code: "E4011",
      severity: "error",
      title: "Type argument does not satisfy bound",
      cause: "A type argument does not implement the required trait.",
      fix: "Use a type that implements the trait, or add the impl.",
    },
    E4012: {
      code: "E4012",
      severity: "error",
      title: "Cannot infer type",
      cause: "The type of a binding cannot be inferred from its use.",
      fix: "Add a type annotation.",
    },
    E4013: {
      code: "E4013",
      severity: "error",
      title: "Condition is not bool",
      cause: "An if or while condition has a non-boolean type.",
      fix: "Compare the value explicitly, or call a bool-returning method.",
    },
    E4014: {
      code: "E4014",
      severity: "error",
      title: "Cannot index this type",
      cause: "The value does not support [ ].",
      fix: "Use a list, map or string, or implement the Index trait.",
    },
    E4015: {
      code: "E4015",
      severity: "error",
      title: "Index type mismatch",
      cause: "The index expression has the wrong type for the container.",
      fix: "Use int for a list and the key type for a map.",
    },
    E4016: {
      code: "E4016",
      severity: "error",
      title: "Operator not defined for these types",
      cause: "No operator impl exists for the operand types.",
      fix: "Convert the operands or define an operator impl.",
    },
    E4017: {
      code: "E4017",
      severity: "error",
      title: "No common type for branches",
      cause: "The branches of an if or match have different types.",
      fix: "Convert the branches to one type.",
    },
    E4018: {
      code: "E4018",
      severity: "error",
      title: "Cannot call a non-function",
      cause: "The callee is not a function or a value with a call operator.",
      fix: "Check the name; a struct needs a method call.",
    },
    E4019: {
      code: "E4019",
      severity: "error",
      title: "Field access on a non-struct",
      cause: "The value before . is not a struct, tuple or module.",
      fix: "Check the expression type.",
    },
    E4021: {
      code: "E4021",
      severity: "error",
      title: "Cannot unwrap a non-optional",
      cause: "The value is not T?, so there is nothing to unwrap.",
      fix: "Remove the ? or the ?? default.",
    },
    E4024: {
      code: "E4024",
      severity: "error",
      title: "Recursive generic instantiation",
      cause: "A generic type instantiates itself with no progress.",
      fix: "Add an indirection such as Box or Option.",
    },
    E4026: {
      code: "E4026",
      severity: "error",
      title: "Cannot mutate an immutable binding",
      cause: "A mutating operation targets a let binding without mut.",
      fix: "Declare the binding with mut.",
    },
    E4030: {
      code: "E4030",
      severity: "error",
      title: "String is not iterable as characters here",
      cause: "A for loop over a string is not allowed.",
      fix: "Use text.graphemes(s) or string.chars(s).",
    },
  };

/** The loop-control codes the type checker reports (GAP-17): E2013 "break outside a loop" and
 *  E2014 "continue outside a loop".
 *
 * The plan puts both in the parser family (`docs/setu-plan/02-compiler/diagnostics/E2013.md`,
 * E2014.md: "Phase | parser"), and they are reported here for the same reason the declaration
 * checker reports E2033, E3013, E3015 and E3016 (see the note at the top of this file): no pass
 * before this one asks whether a loop encloses the statement, so this is the pass that can. The
 * wording is the plan's, copied from its "Compiler record" block.
 *
 * They live in a table of their own rather than in `DIAGNOSTIC_RECORDS` because the E20xx
 * catalogue (`tools/gen-diagnostic-catalogue.mjs`) generates the pages of docs/diagnostics from
 * the parser's table, and the pages of E2013 and E2014 still read "not implemented"; adding the
 * records to the type checker's exported table would also make docs/diagnostics/messages.md stale
 * (docs/ is outside this package's files). The records are the plan's, so the day the catalogue
 * covers them they can move into the exported table unchanged. See summary.md. */
export type LoopControlDiagnosticCode = "E2013" | "E2014";

/** The label codes the type checker reports for LANG-049 (labelled `break`/`continue`):
 *  E3020 "Label not found" and E3021 "Duplicate label".
 *
 * The plan puts both in the name-resolution family (`docs/setu-plan/02-compiler/diagnostics/
 * E3020.md`, E3021.md: "Phase | name resolution"), and they are reported here for exactly the
 * reason E2013 and E2014 are: the checker is the pass that knows which labelled loops enclose a
 * statement, so it is the pass that can say whether a label names one. The wording is the plan's,
 * copied verbatim from its "Compiler record" blocks.
 *
 * They live in a table of their own, for the same reason `LOOP_CONTROL_DIAGNOSTIC_TABLE` does:
 * the E30xx catalogue (`tools/gen-diagnostic-catalogue-e3-e4.mjs`) generates one page per code of
 * the exported `DIAGNOSTIC_RECORDS` table, and docs/diagnostics has no E3020 or E3021 page yet. */
export type LabelDiagnosticCode = "E3020" | "E3021";

/** Every code a `TypeCheckDiagnostic` can carry: the exported table's, plus the loop-control and
 *  label codes above. */
export type AnyTypeCheckDiagnosticCode =
  | TypeCheckDiagnosticCode
  | LoopControlDiagnosticCode
  | LabelDiagnosticCode;

/** The plan's records for E2013 and E2014, verbatim from their "Compiler record" blocks. */
export const LOOP_CONTROL_DIAGNOSTIC_TABLE: Readonly<
  Record<LoopControlDiagnosticCode, TypeCheckDiagnosticRecord>
> = {
  E2013: {
    code: "E2013",
    severity: "error",
    title: "break outside a loop",
    cause: "break appears where no loop encloses it.",
    fix: "Remove the break, or add the loop.",
  },
  E2014: {
    code: "E2014",
    severity: "error",
    title: "continue outside a loop",
    cause: "continue appears where no loop encloses it.",
    fix: "Remove the continue, or add the loop.",
  },
};

/** The plan's records for E3020 and E3021, verbatim from their "Compiler record" blocks. */
export const LABEL_DIAGNOSTIC_TABLE: Readonly<
  Record<LabelDiagnosticCode, TypeCheckDiagnosticRecord>
> = {
  E3020: {
    code: "E3020",
    severity: "error",
    title: "Label not found",
    cause: "break or continue names a label that is not in scope.",
    fix: "Check the label spelling.",
  },
  E3021: {
    code: "E3021",
    severity: "error",
    title: "Duplicate label",
    cause: "Two loops in one block share a label.",
    fix: "Rename one label.",
  },
};

/** A diagnostic of the type checker: the plan's record, the span, and the specific cause as
 *  text. The same shape the name resolver's diagnostics have (`ResolutionDiagnostic`). */
export interface TypeCheckDiagnostic extends Diagnostic {
  readonly code: AnyTypeCheckDiagnosticCode;
  readonly detail: string;
}

/** The record of any code the type checker reports: the exported table's, or one of the two
 *  tables of its own for the loop-control and label codes. */
export function recordOf(code: AnyTypeCheckDiagnosticCode): TypeCheckDiagnosticRecord {
  if (code === "E2013" || code === "E2014") return LOOP_CONTROL_DIAGNOSTIC_TABLE[code];
  if (code === "E3020" || code === "E3021") return LABEL_DIAGNOSTIC_TABLE[code];
  return DIAGNOSTIC_RECORDS[code];
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged; the detail
 *  is carried beside them. */
export function typeCheckDiagnostic(
  code: TypeCheckDiagnosticCode,
  span: Span,
  detail: string,
): TypeCheckDiagnostic {
  return recordDiagnostic(DIAGNOSTIC_RECORDS[code], span, detail);
}

/** Build a loop-control diagnostic (E2013, E2014) from `LOOP_CONTROL_DIAGNOSTIC_TABLE`. */
export function loopControlDiagnostic(
  code: LoopControlDiagnosticCode,
  span: Span,
  detail: string,
): TypeCheckDiagnostic {
  return recordDiagnostic(LOOP_CONTROL_DIAGNOSTIC_TABLE[code], span, detail);
}

/** Build a label diagnostic (E3020, E3021) from `LABEL_DIAGNOSTIC_TABLE`. */
export function labelDiagnostic(
  code: LabelDiagnosticCode,
  span: Span,
  detail: string,
): TypeCheckDiagnostic {
  return recordDiagnostic(LABEL_DIAGNOSTIC_TABLE[code], span, detail);
}

/** One record of either table, plus the span and the detail, as a diagnostic. */
function recordDiagnostic(
  record: TypeCheckDiagnosticRecord,
  span: Span,
  detail: string,
): TypeCheckDiagnostic {
  return {
    code: record.code as AnyTypeCheckDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code,
 *  then detail, so the list is the same on every run (PASS-010: "the pass is a pure function of
 *  its input"). */
export function compareTypeCheckDiagnostics(a: TypeCheckDiagnostic, b: TypeCheckDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}
