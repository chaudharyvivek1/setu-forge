/** Setu compiler — what the Option/Result ergonomics mean, as a pure desugaring (WP-016).
 *
 * The plan states the meaning of each construct in one sentence:
 *
 *   - `?` (LANG-068): "returns early with the error when the value is Err, and unwraps the Ok
 *     value otherwise", and for an optional, returns early with `none` when the value is `none`;
 *   - `??` (LANG-020): "The ?? operator supplies a default";
 *   - `.unwrap_or(default)`: the same, as a method;
 *   - `if let`: a `match` whose then branch binds the payload and whose else branch is the else.
 *
 * This module writes each of them as that `match`, over a tiny synthetic expression tree, so a
 * test can pin the meaning without a parser or a backend. It is a helper, not a pass: nothing
 * in the compiler calls it yet, and it never changes the AST it is given — it builds new frozen
 * nodes. `renderDesugar` prints the tree in Setu's match syntax, which is what the tests compare
 * and what a reader of a diagnostic can be shown.
 *
 * The tags and the shapes are the JS runtime's (`src/backend/js/runtime.ts`: `{ tag: "ok",
 * value }`, `{ tag: "err", error }`, `{ tag: "some", value }`, `none`), so the desugaring says
 * exactly what the emitted code does.
 *
 * Plan: WP-016, LANG-068, LANG-020, LANG-021, LANG-054, GRAM-013 (patterns).
 */

import type { Type } from "../types/types.js";
import { shapeOf, type PropagatedShape } from "./ergonomics.js";

/** The two shapes a `?`, `??`, `.unwrap_or` or `if let` can work on. */
export type DesugarShape = "result" | "option";

/** A synthetic expression the desugaring builds.
 *
 * The leaves name a part of the original expression; the nodes are the `match`, the early
 * `return` and the `Ok`/`Err`/`Some`/`None` values the desugaring introduces. */
export type DesugarExpr =
  | { readonly kind: "operand" }
  | { readonly kind: "bound" }
  | { readonly kind: "errorValue" }
  | { readonly kind: "fallback" }
  | { readonly kind: "then" }
  | { readonly kind: "else" }
  | {
      readonly kind: "construct";
      readonly tag: "ok" | "err" | "some" | "none";
      readonly value: DesugarExpr | null;
    }
  | { readonly kind: "return"; readonly value: DesugarExpr };

/** One arm of the desugared `match`: the pattern it tests and the expression it yields. */
export interface DesugarBranch {
  readonly tag: "ok" | "err" | "some" | "none";
  readonly pattern: string;
  readonly body: DesugarExpr;
}

/** A `match` over the operand: the shape every construct in this module desugars to. */
export interface DesugarMatch {
  readonly kind: "match";
  readonly scrutinee: DesugarExpr;
  readonly branches: readonly DesugarBranch[];
}

// ---- the leaf names ---------------------------------------------------------------------------

const OPERAND: DesugarExpr = Object.freeze({ kind: "operand" });
const BOUND: DesugarExpr = Object.freeze({ kind: "bound" });
const ERROR_VALUE: DesugarExpr = Object.freeze({ kind: "errorValue" });
const FALLBACK: DesugarExpr = Object.freeze({ kind: "fallback" });
const THEN: DesugarExpr = Object.freeze({ kind: "then" });
const ELSE: DesugarExpr = Object.freeze({ kind: "else" });

/** The identifier the bound name is printed as: `Ok(v)` binds `v`. */
const BOUND_NAME = "v";
/** The identifier the error name is printed as: `Err(e)` binds `e`. */
const ERROR_NAME = "e";

/** `Ok(value)`, `Err(value)`, `Some(value)` or `None`. */
function construct(tag: "ok" | "err" | "some" | "none", value: DesugarExpr | null): DesugarExpr {
  return Object.freeze({ kind: "construct", tag, value });
}

/** `return value`. */
function earlyReturn(value: DesugarExpr): DesugarExpr {
  return Object.freeze({ kind: "return", value });
}

function branch(
  tag: "ok" | "err" | "some" | "none",
  pattern: string,
  body: DesugarExpr,
): DesugarBranch {
  return Object.freeze({ tag, pattern, body });
}

function matchOf(branches: readonly DesugarBranch[]): DesugarMatch {
  return Object.freeze({
    kind: "match",
    scrutinee: OPERAND,
    branches: Object.freeze([...branches]),
  });
}

// ---- the four desugarings ---------------------------------------------------------------------

/** What `operand?` means.
 *
 *   Result: `match operand { Ok(v) => v, Err(e) => return Err(e) }`
 *   Option: `match operand { Some(v) => v, None => return None }`
 *
 * The result of the match is the `Ok`/`Some` value, and the `Err`/`None` arm returns early with
 * the error (or with `none`) in the enclosing function's Result (or Option). */
export function desugarPropagation(shape: DesugarShape): DesugarMatch {
  if (shape === "result") {
    return matchOf([
      branch("ok", `Ok(${BOUND_NAME})`, BOUND),
      branch("err", `Err(${ERROR_NAME})`, earlyReturn(construct("err", ERROR_VALUE))),
    ]);
  }
  return matchOf([
    branch("some", `Some(${BOUND_NAME})`, BOUND),
    branch("none", "None", earlyReturn(construct("none", null))),
  ]);
}

/** What `operand?` means for a type: the shape of the type when it is a Result or an Option,
 *  `null` when it is neither (which is E4034, see `ergonomics.ts`). */
export function desugarPropagationOf(type: Type): DesugarMatch | null {
  const shape: PropagatedShape | null = shapeOf(type);
  if (shape === null) return null;
  return desugarPropagation(shape.kind);
}

/** What `left ?? right` means: `match left { Some(v) => v, None => right }`. */
export function desugarCoalesce(): DesugarMatch {
  return matchOf([
    branch("some", `Some(${BOUND_NAME})`, BOUND),
    branch("none", "None", FALLBACK),
  ]);
}

/** What `receiver.unwrap_or(default)` means: the same match as `??`, over the receiver. */
export function desugarUnwrapOr(): DesugarMatch {
  return desugarCoalesce();
}

/** What `if let` over a scrutinee of `shape` means: a match whose then branch binds the
 *  payload and whose else branch is the else.
 *
 *   Result: `match scrutinee { Ok(v) => then, Err(_) => else }`
 *   Option: `match scrutinee { Some(v) => then, None => else }` */
export function desugarIfLet(shape: DesugarShape): DesugarMatch {
  if (shape === "result") {
    return matchOf([
      branch("ok", `Ok(${BOUND_NAME})`, THEN),
      branch("err", "Err(_)", ELSE),
    ]);
  }
  return matchOf([
    branch("some", `Some(${BOUND_NAME})`, THEN),
    branch("none", "None", ELSE),
  ]);
}

/** What `if let` over a type means: `null` when the type is neither a Result nor an Option. */
export function desugarIfLetOf(type: Type): DesugarMatch | null {
  const shape: PropagatedShape | null = shapeOf(type);
  if (shape === null) return null;
  return desugarIfLet(shape.kind);
}

// ---- printing ----------------------------------------------------------------------------------

/** Print one expression of the desugaring. */
export function renderDesugar(expr: DesugarExpr): string {
  switch (expr.kind) {
    case "operand":
      return "operand";
    case "bound":
      return BOUND_NAME;
    case "errorValue":
      return ERROR_NAME;
    case "fallback":
      return "fallback";
    case "then":
      return "then";
    case "else":
      return "else";
    case "return":
      return `return ${renderDesugar(expr.value)}`;
    case "construct":
      return expr.value === null ? "None" : `${tagName(expr.tag)}(${renderDesugar(expr.value)})`;
  }
}

/** The Setu spelling of a construct's tag. */
function tagName(tag: "ok" | "err" | "some" | "none"): string {
  switch (tag) {
    case "ok":
      return "Ok";
    case "err":
      return "Err";
    case "some":
      return "Some";
    case "none":
      return "None";
  }
}

/** Print a desugared `match` in Setu's match syntax, one arm per line, the way a test or a
 *  diagnostic would show it:
 *
 *     match operand {
 *       Ok(v) => v
 *       Err(e) => return Err(e)
 *     }
 */
export function renderDesugarMatch(match: DesugarMatch): string {
  const arms = match.branches.map(
    (arm) => `  ${arm.pattern} => ${renderDesugar(arm.body)}`,
  );
  return [`match ${renderDesugar(match.scrutinee)} {`, ...arms, "}"].join("\n");
}
