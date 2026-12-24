/** Setu compiler — unification of two types (WP-010).
 *
 * `unify(left, right, substitution)` answers one question: is there a way to bind the type
 * variables in these two types so that they become the same type? It returns the substitution
 * that does it, or a typed error that says what differs and where.
 *
 * The rules, in the order they apply:
 *
 *   1. A variable binds to the other type, after the occurs check. Binding `?0` to a type that
 *      contains `?0` would build an infinite type, so it is an `occurs` error instead
 *      (LANG-016).
 *   2. `never` unifies with anything: a branch of type `never` is compatible with every other
 *      branch type (LANG-029). It binds nothing.
 *   3. The two types must have the same kind, and then their parts unify pairwise: primitive
 *      names, named types (same name, same number of arguments), `T?` with `T?`, `fn` with the
 *      same number of parameters, tuples of the same length, `list[T]` with `list[T]`. A
 *      rigid parameter unifies only with a parameter of the same name.
 *   4. Unions unify when they have the same number of members and the members can be matched
 *      one to one. The matching is tried in canonical order first, and then by a search that
 *      is allowed to reorder the members, so `?a | string` unifies with `int | ?b`.
 *   5. Everything else is a mismatch.
 *
 * There is no implicit conversion: `int` does not unify with `float` (LANG-015), and `int`
 * does not unify with `int?` (LANG-020 — reading an optional needs `??` or `match`, not a
 * silent widening). `Option[int]` and `int?` are the same type, because `normalize` reads the
 * first as the second.
 *
 * Purity: the substitution is an immutable map, so a failed attempt leaves nothing behind and
 * `unify` never changes the substitution it was given. The result depends only on the
 * arguments: the same call gives a deep-equal result every time, with no ordering taken from
 * the environment.
 *
 * Plan: PASS-010 (type checker), LANG-015, LANG-016, LANG-020, LANG-021, LANG-029, WP-010.
 */

import {
  EMPTY_SUBSTITUTION,
  extendSubstitution,
  normalize,
  occursIn,
  renderType,
  resolve,
  substitute,
  type FunctionType,
  type NamedType,
  type OptionalType,
  type Substitution,
  type TupleType,
  type Type,
  type TypeVar,
  type UnionType,
} from "./types.js";

/** The step kinds a mismatch path can hold. */
export type PathStepKind =
  | "arg"
  | "param"
  | "result"
  | "element"
  | "listElement"
  | "optional"
  | "unionMember";

/** One step of the path from the two types given to `unify` down to the pair that did not
 *  match. `label` is the step in words; `parent` is the type the step descends into, so the
 *  error reads on its own. `index` is `null` for a step that has no position. */
export interface TypePathStep {
  readonly kind: PathStepKind;
  readonly index: number | null;
  readonly label: string;
  readonly parent: Type;
}

/** The steps from the outermost pair to the pair that failed; empty when the failure is at the
 *  top level. */
export type TypePath = readonly TypePathStep[];

/** Why unification failed: `mismatch` (the two types differ) or `occurs` (the occurs check
 *  fired). */
export type UnifyErrorKind = "mismatch" | "occurs";

/** A typed unification failure.
 *
 *   - `kind` says which check failed;
 *   - `left` and `right` are the two types at the point of failure, already resolved through
 *     the substitution — the left one is what the value has, the right one is what the
 *     position wants;
 *   - `path` and `pathText` say where in the original pair that point is;
 *   - `reason` is the difference in one phrase, and `message` is the whole sentence.
 */
export interface UnifyError {
  readonly kind: UnifyErrorKind;
  readonly left: Type;
  readonly right: Type;
  readonly path: TypePath;
  readonly pathText: string;
  readonly reason: string;
  readonly message: string;
}

/** The result of unifying two types: the extended substitution, or the error. */
export type UnifyResult =
  | { readonly ok: true; readonly substitution: Substitution }
  | { readonly ok: false; readonly error: UnifyError };

/** The text `renderPath` gives a failure at the top level. */
export const ROOT_PATH_TEXT = "(root)";

/** Unify `left` and `right` under `substitution`, returning the substitution that makes them
 *  the same type.
 *
 * The substitution passed in is not changed; the result carries a new one that holds both the
 * old bindings and the new. */
export function unify(
  left: Type,
  right: Type,
  substitution: Substitution = EMPTY_SUBSTITUTION,
): UnifyResult {
  return unifyTypes(left, right, substitution, []);
}

/** Unify several pairs in order under one substitution, stopping at the first failure.
 *
 * This is the shape a call check needs: every argument type against its parameter type, then
 * the result. */
export function unifyAll(
  pairs: readonly (readonly [Type, Type])[],
  substitution: Substitution = EMPTY_SUBSTITUTION,
): UnifyResult {
  let current = substitution;
  for (const pair of pairs) {
    const result = unify(pair[0], pair[1], current);
    if (!result.ok) return result;
    current = result.substitution;
  }
  return { ok: true, substitution: current };
}

/** The path of a failure in words: the step labels from the outside in, joined with an arrow,
 *  or `(root)` when the failure is at the top level. */
export function renderPath(path: TypePath): string {
  if (path.length === 0) return ROOT_PATH_TEXT;
  return path.map((step) => step.label).join(" → ");
}

/** The failure as one line: `type mismatch: int is not string (at result of fn(int) -> bool)`. */
export function formatUnifyError(error: UnifyError): string {
  return error.message;
}

// ---- the checker ---------------------------------------------------------------------------

function ok(substitution: Substitution): UnifyResult {
  return { ok: true, substitution };
}

function fail(error: UnifyError): UnifyResult {
  return { ok: false, error };
}

function unifyTypes(
  left: Type,
  right: Type,
  subst: Substitution,
  path: TypePath,
): UnifyResult {
  const l = resolve(left, subst);
  const r = resolve(right, subst);

  if (l.kind === "var" && r.kind === "var" && l.id === r.id) return ok(subst);

  if (l.kind === "var") {
    if (occursInSubstitution(l.id, r, subst)) return fail(occursError(l, r, path));
    return ok(extendSubstitution(subst, l.id, substitute(r, subst)));
  }
  if (r.kind === "var") {
    if (occursInSubstitution(r.id, l, subst)) return fail(occursError(r, l, path));
    return ok(extendSubstitution(subst, r.id, substitute(l, subst)));
  }

  const nl = normalize(l);
  const nr = normalize(r);

  // A branch of type never is compatible with every other branch type (LANG-029).
  if (nl.kind === "never" || nr.kind === "never") return ok(subst);

  if (nl.kind !== nr.kind) return fail(mismatchError(nl, nr, path));

  switch (nl.kind) {
    case "prim": {
      const rr = nr as typeof nl;
      return nl.name === rr.name ? ok(subst) : fail(mismatchError(nl, rr, path));
    }
    case "named": {
      const rr = nr as NamedType;
      if (nl.name !== rr.name || nl.args.length !== rr.args.length) {
        return fail(mismatchError(nl, rr, path));
      }
      return unifyLists(nl.args, rr.args, subst, path, "arg", nl);
    }
    case "optional": {
      const rr = nr as OptionalType;
      return unifyTypes(nl.inner, rr.inner, subst, push(path, makeStep("optional", null, nl)));
    }
    case "union": {
      const rr = nr as UnionType;
      if (nl.members.length !== rr.members.length) return fail(mismatchError(nl, rr, path));
      return unifyUnion(nl, rr, subst, path);
    }
    case "fn": {
      const rr = nr as FunctionType;
      if (nl.params.length !== rr.params.length) return fail(mismatchError(nl, rr, path));
      const params = unifyLists(nl.params, rr.params, subst, path, "param", nl);
      if (!params.ok) return params;
      return unifyTypes(
        nl.result,
        rr.result,
        params.substitution,
        push(path, makeStep("result", null, nl)),
      );
    }
    case "tuple": {
      const rr = nr as TupleType;
      if (nl.elements.length !== rr.elements.length) return fail(mismatchError(nl, rr, path));
      return unifyLists(nl.elements, rr.elements, subst, path, "element", nl);
    }
    case "list": {
      const rr = nr as typeof nl;
      return unifyTypes(
        nl.element,
        rr.element,
        subst,
        push(path, makeStep("listElement", null, nl)),
      );
    }
    case "param": {
      const rr = nr as typeof nl;
      return nl.name === rr.name ? ok(subst) : fail(mismatchError(nl, rr, path));
    }
    case "var":
      // Handled above: a variable binds to the other type. `never` was handled too.
      return ok(subst);
  }
}

/** Unify two lists of types of the same length, position by position, threading the
 *  substitution. */
function unifyLists(
  lefts: readonly Type[],
  rights: readonly Type[],
  subst: Substitution,
  path: TypePath,
  kind: PathStepKind,
  parent: Type,
): UnifyResult {
  let current = subst;
  for (let i = 0; i < lefts.length; i += 1) {
    const left = lefts[i];
    const right = rights[i];
    if (left === undefined || right === undefined) break;
    const result = unifyTypes(left, right, current, push(path, makeStep(kind, i, parent)));
    if (!result.ok) return result;
    current = result.substitution;
  }
  return ok(current);
}

/** Unify two unions of the same arity.
 *
 * The index-aligned attempt is tried first: when it works it is the cheapest, and when it
 * fails its error names the first member that did not match, which is the clearest thing to
 * report. When it fails, a search over the one-to-one matchings is allowed to reorder the
 * members; the first matching that succeeds wins, in a fixed order, so the answer is
 * deterministic. A failed attempt leaves nothing behind — the substitution is immutable. */
function unifyUnion(
  left: UnionType,
  right: UnionType,
  subst: Substitution,
  path: TypePath,
): UnifyResult {
  const aligned = unifyLists(left.members, right.members, subst, path, "unionMember", left);
  if (aligned.ok) return aligned;

  const used = right.members.map(() => false);
  const matched = matchUnionMembers(left, right, 0, subst, path, used);
  if (matched !== null) return ok(matched);

  return aligned;
}

function matchUnionMembers(
  left: UnionType,
  right: UnionType,
  index: number,
  subst: Substitution,
  path: TypePath,
  used: readonly boolean[],
): Substitution | null {
  const member = left.members[index];
  if (member === undefined) return subst;
  for (let j = 0; j < right.members.length; j += 1) {
    if (used[j] === true) continue;
    const candidate = right.members[j];
    if (candidate === undefined) continue;
    const result = unifyTypes(
      member,
      candidate,
      subst,
      push(path, makeStep("unionMember", index, left)),
    );
    if (!result.ok) continue;
    const nextUsed = [...used];
    nextUsed[j] = true;
    const rest = matchUnionMembers(left, right, index + 1, result.substitution, path, nextUsed);
    if (rest !== null) return rest;
  }
  return null;
}

/** The occurs check, through the substitution: `id` occurs in `t` either as written or inside
 *  what a variable in `t` is bound to. */
function occursInSubstitution(id: number, t: Type, subst: Substitution): boolean {
  const resolved = resolve(t, subst);
  if (resolved.kind === "var") return resolved.id === id;
  if (occursIn(resolved, id)) return true;
  switch (resolved.kind) {
    case "named":
      return resolved.args.some((arg) => occursInSubstitution(id, arg, subst));
    case "optional":
      return occursInSubstitution(id, resolved.inner, subst);
    case "list":
      return occursInSubstitution(id, resolved.element, subst);
    case "union":
      return resolved.members.some((m) => occursInSubstitution(id, m, subst));
    case "fn":
      return (
        resolved.params.some((p) => occursInSubstitution(id, p, subst)) ||
        occursInSubstitution(id, resolved.result, subst)
      );
    case "tuple":
      return resolved.elements.some((e) => occursInSubstitution(id, e, subst));
    default:
      return false;
  }
}

// ---- errors --------------------------------------------------------------------------------

function makeStep(kind: PathStepKind, index: number | null, parent: Type): TypePathStep {
  return { kind, index, label: stepLabel(kind, index, parent), parent };
}

function stepLabel(kind: PathStepKind, index: number | null, parent: Type): string {
  const of = renderType(parent);
  switch (kind) {
    case "arg":
      return `type argument ${index ?? 0} of ${of}`;
    case "param":
      return `parameter ${(index ?? 0) + 1} of ${of}`;
    case "result":
      return `result of ${of}`;
    case "element":
      return `element ${index ?? 0} of ${of}`;
    case "listElement":
      return `element type of ${of}`;
    case "optional":
      return `inner type of ${of}`;
    case "unionMember":
      return `member ${index ?? 0} of ${of}`;
  }
}

function push(path: TypePath, step: TypePathStep): TypePath {
  return [...path, step];
}

function mismatchError(left: Type, right: Type, path: TypePath): UnifyError {
  return buildError("mismatch", left, right, path, `${renderType(left)} is not ${renderType(right)}`);
}

function occursError(variable: TypeVar, other: Type, path: TypePath): UnifyError {
  const name = variable.hint ?? `?${variable.id}`;
  return buildError("occurs", variable, other, path, `type variable ${name} occurs in ${renderType(other)}`);
}

function buildError(
  kind: UnifyErrorKind,
  left: Type,
  right: Type,
  path: TypePath,
  reason: string,
): UnifyError {
  const pathText = renderPath(path);
  const prefix = kind === "occurs" ? "occurs check failed" : "type mismatch";
  const where = path.length === 0 ? "" : ` (at ${pathText})`;
  return {
    kind,
    left,
    right,
    path,
    pathText,
    reason,
    message: `${prefix}: ${reason}${where}`,
  };
}
