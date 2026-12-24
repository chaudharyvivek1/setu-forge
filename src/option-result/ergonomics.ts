/** Setu compiler — Option and Result ergonomics (WP-016).
 *
 * The type rules of the four Option/Result ergonomics the language reference describes, as pure
 * functions over the type model (`src/types/types.ts`):
 *
 *   - the `?` propagation operator (LANG-068): an expression of type `Result[T, E]` or `Option[T]`
 *     inside a function that returns a `Result` or an `Option` gives the `Ok`/`Some` value; on
 *     `Err`/`None` it returns early. The enclosing function's return type must be a Result (for a
 *     Result operand) or an Option (for an Option operand) — E4022 otherwise — the value type must
 *     match the return type's value type (E4035), and the error type must convert into the
 *     return type's error type through a declared `From` impl (E4023, LANG-068 "the error types
 *     must convert into the caller's error type through a declared From impl");
 *   - `a ?? b` (LANG-020, GRAM-003 operator table, precedence 9): the left operand must be
 *     optional (E4021) and the right must unify with its inner type (E4016); the result is the
 *     inner type, or the fallback type when the inner type is `never` (an `none` default);
 *   - `.unwrap_or(default)` on a `T?`: the default must unify with `T` (E4004) and the result is
 *     `T`; on a value that is not optional it is E4021;
 *   - `if let`-style use: the scrutinee must be a `T?` or a `Result[T, E]` (E4036) and the two
 *     branches must have a common type (E4017); the name bound in the then branch has the
 *     payload type, which is what this module returns as `boundType`.
 *
 * The rules are the same ones `src/typecheck/check.ts` already applies to `??` (`coalesceType`)
 * and to branches (`branchType`); this module holds them as a reusable, standalone table so the
 * `?` operator and `if let` have one place to be checked in. Nothing here reads an AST: the
 * frontend has no `?` or `if let` node yet (see summary.md, "gaps"), so a caller hands in the
 * operand types it inferred and gets back the type of the expression plus the diagnostics. The
 * pass is a pure function: the same types and span give the same type and the same diagnostics.
 *
 * Diagnostics. The codes and records are the plan's: E4004, E4016, E4017 and E4021 come from the
 * type checker's table (`src/typecheck/diagnostics.ts`), E4022 and E4023 are copied verbatim
 * from docs/setu-plan/02-compiler/diagnostics/E4022.md and E4023.md. Three codes are new to this
 * work package because the plan has no code for the situation they name; they are documented on
 * `ERGONOMICS_RECORDS` below and in summary.md:
 *
 *   - E4034 — `?` applied to a value that is not a Result or an Option;
 *   - E4035 — the `Ok`/`Some` value of a `?` operand does not match the function's return type;
 *   - E4036 — `if let` on a value that is not an Option or a Result.
 *
 * Plan: WP-016, LANG-020 (optional types), LANG-021 (Result types), LANG-068 (propagation),
 * LANG-054 (guard clauses), GRAM-003 (operator precedence), PROC-017 (diagnostic style).
 */

import type { Diagnostic, Span } from "../frontend/token.js";
import { DIAGNOSTIC_RECORDS } from "../typecheck/diagnostics.js";
import {
  NEVER,
  normalize,
  renderType,
  resolve,
  type Substitution,
  type Type,
} from "../types/types.js";
import { unify } from "../types/unify.js";

/** The diagnostic codes the Option/Result ergonomics can report. */
export type ErgonomicsCode =
  | "E4004"
  | "E4016"
  | "E4017"
  | "E4021"
  | "E4022"
  | "E4023"
  | "E4034"
  | "E4035"
  | "E4036";

/** The fixed fields of one diagnostic record, the shape the frontend's and the type checker's
 *  code tables use (`src/typecheck/diagnostics.ts`: `TypeCheckDiagnosticRecord`). */
export interface ErgonomicsDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this module.
 *
 * E4004, E4016, E4017 and E4021 are the type checker's records, read from its table so the two
 * passes cannot drift. E4022 and E4023 are the plan's records, copied verbatim from
 * `docs/setu-plan/02-compiler/diagnostics/E4022.md` and `E4023.md`. E4034, E4035 and E4036 are
 * new in WP-016 and follow the same wording rules (PROC-017): a title that names the mistake, a
 * cause that says what the compiler saw, a fix that says what to write instead. */
export const ERGONOMICS_RECORDS: Readonly<Record<ErgonomicsCode, ErgonomicsDiagnosticRecord>> = {
  E4004: DIAGNOSTIC_RECORDS.E4004,
  E4016: DIAGNOSTIC_RECORDS.E4016,
  E4017: DIAGNOSTIC_RECORDS.E4017,
  E4021: DIAGNOSTIC_RECORDS.E4021,
  E4022: {
    code: "E4022",
    severity: "error",
    title: "? used in a function that does not return Result",
    cause: "The ? operator needs a Result or Option return type.",
    fix: "Change the return type, or handle the error with match.",
  },
  E4023: {
    code: "E4023",
    severity: "error",
    title: "Error type mismatch in ?",
    cause: "The error type does not convert to the function's error type.",
    fix: "Add a From impl, or map the error with .map_err.",
  },
  E4034: {
    code: "E4034",
    severity: "error",
    title: "? applied to a value that is not a Result or Option",
    cause: "The operand of ? is neither Result[T, E] nor Option[T].",
    fix: "Use match or ?? to handle the value, or return a Result or Option from the call.",
  },
  E4035: {
    code: "E4035",
    severity: "error",
    title: "? value type does not match the function's return type",
    cause: "The Ok or Some value of the ? operand does not match the function's return type.",
    fix: "Convert the value, or change the function's return type.",
  },
  E4036: {
    code: "E4036",
    severity: "error",
    title: "if let on a value that is not an Option or Result",
    cause: "The scrutinee of if let is neither T? nor Result[T, E].",
    fix: "Use match or an is check on the value.",
  },
};

/** A diagnostic of this module: the plan's record, the span, and the specific cause as text.
 *  The same shape the type checker's diagnostics have (`TypeCheckDiagnostic`). */
export interface ErgonomicsDiagnostic extends Diagnostic {
  readonly code: ErgonomicsCode;
  readonly detail: string;
}

/** Build a diagnostic from the record table. The record's fields are copied unchanged; the
 *  detail is carried beside them. */
export function ergonomicsDiagnostic(
  code: ErgonomicsCode,
  span: Span,
  detail: string,
): ErgonomicsDiagnostic {
  const record = ERGONOMICS_RECORDS[code];
  return {
    code: record.code as ErgonomicsCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

// ---- the shapes of the two types -------------------------------------------------------------

/** What a value of type `Result[T, E]` or `Option[T]` carries: the value type and, for a
 *  Result, the error type. */
export type PropagatedShape =
  | { readonly kind: "result"; readonly value: Type; readonly error: Type }
  | { readonly kind: "option"; readonly inner: Type };

/** The Result/Option shape of a type, or `null` when it is neither.
 *
 * `Option[T]` and `T?` are the same type (LANG-020: "T? is sugar for Option[T]"), and
 * `normalize` already reads `Option[T]` as `T?`, so one `optional` node covers both spellings.
 * A `Result` is `Result[T, E]` with two arguments; a `Result` used with any other number of
 * arguments is not a Result the operator can propagate and gives `null` here. */
export function shapeOf(type: Type): PropagatedShape | null {
  const t = normalize(type);
  if (t.kind === "optional") return { kind: "option", inner: t.inner };
  if (t.kind === "named" && t.name === "Result" && t.args.length === 2) {
    const value = t.args[0];
    const error = t.args[1];
    if (value !== undefined && error !== undefined) {
      return { kind: "result", value, error };
    }
  }
  return null;
}

/** True when the type is an optional (`T?` or `Option[T]`). */
export function isOptionType(type: Type): boolean {
  return shapeOf(type)?.kind === "option";
}

/** True when the type is `Result[T, E]`. */
export function isResultType(type: Type): boolean {
  return shapeOf(type)?.kind === "result";
}

/** The common type of two types that unified under `substitution`: `never` yields to the other
 *  branch (LANG-029: a branch of type `never` is compatible with every other branch). The same
 *  rule `src/typecheck/check.ts` applies to `if` and `match` branches. */
function commonType(a: Type, b: Type, substitution: Substitution): Type {
  const left = resolve(a, substitution);
  const right = resolve(b, substitution);
  if (left.kind === "never") return right;
  if (right.kind === "never") return left;
  return left;
}

// ---- `?` -------------------------------------------------------------------------------------

/** Where a `?` use appears: the declared return type of the function whose body holds it, or
 *  `null` at module level and inside a lambda body (the same context `src/typecheck/check.ts`
 *  carries for a `return`). */
export interface EnclosingFunction {
  readonly returnType: Type | null;
}

/** The oracle that answers "does a declared `From` impl convert this error type into that one?".
 *
 * LANG-068: "The error types must convert into the caller's error type through a declared From
 * impl." There is no trait or impl table for the ergonomics pass to read yet (see summary.md,
 * "gaps"), so the caller supplies the answer. With no oracle the only conversion is identity: an
 * error type that unifies with the function's error type is accepted (E4023 otherwise). */
export interface ConversionOracle {
  readonly converts?: (from: Type, to: Type) => boolean;
}

/** The type of a `?` expression and the diagnostics of one use. `ok` is true when the use is
 *  well-typed (no diagnostics). */
export interface PropagationResult {
  /** The type of the `?` expression: the `Ok` value of a Result, the `Some` value of an
   *  Option. `never` when the operand is not a Result or an Option. */
  readonly type: Type;
  readonly diagnostics: readonly ErgonomicsDiagnostic[];
  readonly ok: boolean;
}

/** Check one use of the `?` operator: `operand?` in a function that returns `enclosing.returnType`.
 *
 * The rules, in the order the reference gives them:
 *
 *   1. the operand must be a `Result[T, E]` or an `Option[T]` — E4034 otherwise (the operand
 *      type `never` is a poisoned expression from an earlier error and is passed through);
 *   2. the enclosing function must return a Result, for a Result operand, or an Option, for an
 *      Option operand — E4022 otherwise, including at module level and inside a lambda, where
 *      there is no return type to propagate into;
 *   3. the value type must unify with the return type's value type — E4035 otherwise;
 *   4. for a Result operand, the error type must unify with the function's error type or a
 *      declared `From` impl must convert it (`oracle`) — E4023 otherwise.
 *
 * The type of the expression is always the `Ok`/`Some` value type (or `never` when the operand
 * has neither shape), so one mistake gives one message rather than a cascade. */
export function propagate(
  operand: Type,
  enclosing: EnclosingFunction,
  span: Span,
  oracle: ConversionOracle = {},
): PropagationResult {
  const diagnostics: ErgonomicsDiagnostic[] = [];
  const operandType = normalize(operand);
  if (operandType.kind === "never") return { type: NEVER, diagnostics, ok: true };

  const shape = shapeOf(operandType);
  if (shape === null) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4034",
        span,
        `The operand has type \`${renderType(operandType)}\`.`,
      ),
    );
    return { type: NEVER, diagnostics, ok: false };
  }

  const value = shape.kind === "result" ? shape.value : shape.inner;

  const declared = enclosing.returnType;
  const returns = declared === null ? null : normalize(declared);
  if (returns === null) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4022",
        span,
        `\`?\` is not inside a function, so \`${renderType(operandType)}\` has no Result or Option return type to propagate into.`,
      ),
    );
    return { type: value, diagnostics, ok: false };
  }

  const returnShape = shapeOf(returns);
  if (returnShape === null || returnShape.kind !== shape.kind) {
    const needs = shape.kind === "result" ? "a Result" : "an Option";
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4022",
        span,
        `The function returns \`${renderType(returns)}\`; \`?\` on \`${renderType(operandType)}\` needs ${needs} return type.`,
      ),
    );
    return { type: value, diagnostics, ok: false };
  }

  if (shape.kind === "result" && returnShape.kind === "result") {
    const unified = unify(shape.value, returnShape.value);
    if (!unified.ok) {
      diagnostics.push(
        ergonomicsDiagnostic(
          "E4035",
          span,
          `Found \`${renderType(shape.value)}\`, expected \`${renderType(returnShape.value)}\`.`,
        ),
      );
    }
    if (!converts(shape.error, returnShape.error, oracle)) {
      diagnostics.push(
        ergonomicsDiagnostic(
          "E4023",
          span,
          `\`${renderType(shape.error)}\` does not convert to \`${renderType(returnShape.error)}\`.`,
        ),
      );
    }
  } else if (shape.kind === "option" && returnShape.kind === "option") {
    const unified = unify(shape.inner, returnShape.inner);
    if (!unified.ok) {
      diagnostics.push(
        ergonomicsDiagnostic(
          "E4035",
          span,
          `Found \`${renderType(shape.inner)}\`, expected \`${renderType(returnShape.inner)}\`.`,
        ),
      );
    }
  }

  return { type: value, diagnostics, ok: diagnostics.length === 0 };
}

/** True when the error type `from` converts into `to`: they unify, or a declared `From` impl
 *  converts one into the other (LANG-068). */
function converts(from: Type, to: Type, oracle: ConversionOracle): boolean {
  if (unify(from, to).ok) return true;
  return oracle.converts !== undefined && oracle.converts(from, to);
}

// ---- `??` ------------------------------------------------------------------------------------

/** The type of a `??` expression and the diagnostics of one use. */
export interface CoalesceResult {
  /** The type of `left ?? right`: the inner type of the optional, or the fallback type when the
   *  inner type is `never` (a `none` default). `never` when the expression is ill-typed. */
  readonly type: Type;
  readonly diagnostics: readonly ErgonomicsDiagnostic[];
  readonly ok: boolean;
}

/** Check `left ?? right` (LANG-020: "The ?? operator supplies a default").
 *
 * The rules are the ones `src/typecheck/check.ts` applies (`coalesceType`): a poisoned operand
 * (`never`) passes through; the left operand must be optional (E4021 otherwise); the right
 * operand must unify with the inner type (E4016 otherwise); the result is the inner type, or the
 * right type when the inner type is `never`. */
export function coalesce(left: Type, right: Type, span: Span): CoalesceResult {
  const diagnostics: ErgonomicsDiagnostic[] = [];
  if (left.kind === "never" || right.kind === "never") {
    return { type: NEVER, diagnostics, ok: true };
  }
  const leftType = normalize(left);
  if (leftType.kind !== "optional") {
    diagnostics.push(
      ergonomicsDiagnostic("E4021", span, `The left operand has type \`${renderType(left)}\`.`),
    );
    return { type: NEVER, diagnostics, ok: false };
  }
  const unified = unify(leftType.inner, right);
  if (!unified.ok) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4016",
        span,
        `\`??\` is not defined for \`${renderType(left)}\` and \`${renderType(right)}\`.`,
      ),
    );
    return { type: NEVER, diagnostics, ok: false };
  }
  return {
    type: commonType(leftType.inner, right, unified.substitution),
    diagnostics,
    ok: true,
  };
}

// ---- `.unwrap_or(default)` --------------------------------------------------------------------

/** The type of a `.unwrap_or(default)` call and the diagnostics of one use. */
export interface UnwrapOrResult {
  /** The type of the call: the inner type of the optional, or the default's type when the inner
   *  type is `never`. `never` when the call is ill-typed. */
  readonly type: Type;
  readonly diagnostics: readonly ErgonomicsDiagnostic[];
  readonly ok: boolean;
}

/** Check `receiver.unwrap_or(default)`.
 *
 * The receiver must be a `T?` (E4021 otherwise — the same code `??` uses for a value that is not
 * optional) and the default must unify with `T` (E4004: `.unwrap_or` is a call with one
 * parameter of type `T`). The result is `T`, or the default's type when `T` is `never`. */
export function unwrapOr(receiver: Type, fallback: Type, span: Span): UnwrapOrResult {
  const diagnostics: ErgonomicsDiagnostic[] = [];
  if (receiver.kind === "never" || fallback.kind === "never") {
    return { type: NEVER, diagnostics, ok: true };
  }
  const receiverType = normalize(receiver);
  if (receiverType.kind !== "optional") {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4021",
        span,
        `\`.unwrap_or\` needs a \`T?\`; the receiver has type \`${renderType(receiver)}\`.`,
      ),
    );
    return { type: NEVER, diagnostics, ok: false };
  }
  const unified = unify(receiverType.inner, fallback);
  if (!unified.ok) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4004",
        span,
        `Found \`${renderType(fallback)}\`, expected \`${renderType(receiverType.inner)}\`.`,
      ),
    );
    return { type: NEVER, diagnostics, ok: false };
  }
  return {
    type: commonType(receiverType.inner, fallback, unified.substitution),
    diagnostics,
    ok: true,
  };
}

// ---- `if let` ---------------------------------------------------------------------------------

/** The type of an `if let` expression, the type of the name it binds and the diagnostics of one
 *  use. */
export interface IfLetResult {
  /** The type of the `if let` expression: the common type of the two branches. `never` when the
   *  scrutinee is neither an Option nor a Result. */
  readonly type: Type;
  /** The type of the name the then branch binds: `T` for a `T?`, the `Ok` value type for a
   *  `Result[T, E]`. `null` when the scrutinee is neither an Option nor a Result. */
  readonly boundType: Type | null;
  readonly diagnostics: readonly ErgonomicsDiagnostic[];
  readonly ok: boolean;
}

/** Check `if let` over a scrutinee of type `scrutinee`: the then branch runs with the payload
 *  bound and has type `thenType`, the else branch has type `elseType`.
 *
 * The scrutinee must be a `T?` or a `Result[T, E]` (E4036 otherwise, LANG-020: reading a value
 * out of an optional is a `??` or a `match`), and the branches must have a common type (E4017,
 * the code `if` and `match` use for branches that do not agree). */
export function ifLet(
  scrutinee: Type,
  thenType: Type,
  elseType: Type,
  span: Span,
): IfLetResult {
  const diagnostics: ErgonomicsDiagnostic[] = [];
  const shape = shapeOf(scrutinee);
  if (shape === null) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4036",
        span,
        `The scrutinee has type \`${renderType(scrutinee)}\`.`,
      ),
    );
    return { type: NEVER, boundType: null, diagnostics, ok: false };
  }
  const boundType = shape.kind === "result" ? shape.value : shape.inner;
  const unified = unify(thenType, elseType);
  if (!unified.ok) {
    diagnostics.push(
      ergonomicsDiagnostic(
        "E4017",
        span,
        `The branches have types \`${renderType(thenType)}\` and \`${renderType(elseType)}\`.`,
      ),
    );
    return { type: NEVER, boundType, diagnostics, ok: false };
  }
  return {
    type: commonType(thenType, elseType, unified.substitution),
    boundType,
    diagnostics,
    ok: true,
  };
}

/** The diagnostics of this module in the order the compiler reports them: by span start, then
 *  span end, then code, then detail — the order `compareTypeCheckDiagnostics` uses. */
export function compareErgonomicsDiagnostics(a: ErgonomicsDiagnostic, b: ErgonomicsDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}
