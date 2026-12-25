/** Setu compiler — the core term calculus the proof obligations enumerate (WP-102).
 *
 * The type soundness claim (VER-001) is argued by progress and preservation over the core
 * rules: "a well-typed program does not get stuck at runtime". This module is the small
 * calculus that argument is stated over. It is not the Setu frontend — it is the core of it,
 * small enough to enumerate exhaustively and real enough that the type rules call the same
 * `unify` the compiler calls (`src/types/unify.ts`).
 *
 * The calculus:
 *
 *   terms   `0`, `true`, `"a"`, `unit`, a variable, `fn(x: int) { body }`, an application,
 *           `let x = e in e`, `if c then e else e`, a pair `(a, b)`, `fst p`, `snd p`,
 *           `some e`, `none`, a list literal `[e, ...]`;
 *   types   the `src/types/types.ts` model: primitives, functions, tuples, `T?`, `list[T]`.
 *
 * The rules are the usual ones, and the two that matter for soundness are the only two places
 * where two types have to agree:
 *
 *   - an application unifies the parameter type with the argument type (a failure is a type
 *     error, not a stuck term);
 *   - a conditional unifies the two branch types.
 *
 * Both go through `TypeOps.unify`, which the obligations supply, so a deliberately broken
 * `unify` is seen by the term-level obligations as well as by the type-level ones.
 *
 * Evaluation is small-step, deterministic and left-to-right (call by value), so a term has at
 * most one next step. `step` returns `null` for a value and for a stuck term; `isValue` tells
 * the two apart, which is exactly what the progress obligation needs.
 *
 * Plan: VER-001 (type soundness), WP-102.
 */

import {
  BOOL,
  EMPTY_SUBSTITUTION,
  INT,
  STRING,
  UNIT,
  fnOf,
  listOf,
  normalize as normalizeType,
  optionalOf,
  renderType,
  tupleOf,
  type Substitution,
  type Type,
} from "../types/types.js";
import { unify as unifyProduction, type UnifyResult } from "../types/unify.js";

/** The two type operations the core rules use. `PRODUCTION_OPS` is the compiler's own; a
 *  broken rule is an implementation of this interface that gets one of them wrong. */
export interface TypeOps {
  readonly unify: (left: Type, right: Type, substitution: Substitution) => UnifyResult;
  readonly normalize: (t: Type) => Type;
}

/** The compiler's own rules: `src/types/unify.ts` and `src/types/types.ts`. */
export const PRODUCTION_OPS: TypeOps = Object.freeze({
  unify: (left: Type, right: Type, substitution: Substitution): UnifyResult =>
    unifyProduction(left, right, substitution),
  normalize: normalizeType,
});

/** A term of the core calculus. Every node is plain frozen data. */
export type Term =
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "unit" }
  | { readonly kind: "var"; readonly name: string }
  | { readonly kind: "lam"; readonly param: string; readonly paramType: Type; readonly body: Term }
  | { readonly kind: "app"; readonly fn: Term; readonly arg: Term }
  | { readonly kind: "let"; readonly name: string; readonly value: Term; readonly body: Term }
  | { readonly kind: "if"; readonly cond: Term; readonly then: Term; readonly otherwise: Term }
  | { readonly kind: "pair"; readonly left: Term; readonly right: Term }
  | { readonly kind: "fst"; readonly pair: Term }
  | { readonly kind: "snd"; readonly pair: Term }
  | { readonly kind: "some"; readonly value: Term }
  | { readonly kind: "none"; readonly type: Type }
  | { readonly kind: "list"; readonly elements: readonly Term[] };

/** The types bound in the context a term is typed in. */
export type TermEnv = ReadonlyMap<string, Type>;

/** The empty context: the closed terms of the domain are typed in it. */
export const EMPTY_TERM_ENV: TermEnv = new Map<string, Type>();

/** What typing a term gives: its type, or why it has none. */
export type TermTypeResult =
  | { readonly ok: true; readonly type: Type }
  | { readonly ok: false; readonly error: string };

function typed(type: Type): TermTypeResult {
  return { ok: true, type };
}

function untyped(error: string): TermTypeResult {
  return { ok: false, error };
}

/** `env` with `name` bound to `type`, as a new map. */
export function extendTermEnv(env: TermEnv, name: string, type: Type): TermEnv {
  const next = new Map<string, Type>(env);
  next.set(name, type);
  return next;
}

/** The core typing rules. Total: it returns a type or an error, and never throws.
 *
 * The two rules that need two types to agree — an application and a conditional — call
 * `ops.unify`; a unification failure is reported as a typing error, so the term is rejected
 * rather than left ill-typed. */
export function inferTerm(
  term: Term,
  ops: TypeOps,
  env: TermEnv = EMPTY_TERM_ENV,
): TermTypeResult {
  switch (term.kind) {
    case "int":
      return typed(INT);
    case "bool":
      return typed(BOOL);
    case "string":
      return typed(STRING);
    case "unit":
      return typed(UNIT);
    case "var": {
      const bound = env.get(term.name);
      if (bound === undefined) return untyped(`unbound variable ${term.name}`);
      return typed(bound);
    }
    case "lam": {
      const body = inferTerm(term.body, ops, extendTermEnv(env, term.param, term.paramType));
      if (!body.ok) return body;
      return typed(fnOf([ops.normalize(term.paramType)], body.type));
    }
    case "app": {
      const fn = inferTerm(term.fn, ops, env);
      if (!fn.ok) return fn;
      const fnType = ops.normalize(fn.type);
      if (fnType.kind !== "fn") {
        return untyped(`cannot apply a value of type ${renderType(fnType)}`);
      }
      const param = fnType.params[0];
      if (param === undefined || fnType.params.length !== 1) {
        return untyped(`the function of type ${renderType(fnType)} takes ${fnType.params.length} arguments`);
      }
      const arg = inferTerm(term.arg, ops, env);
      if (!arg.ok) return arg;
      const unified = ops.unify(param, arg.type, EMPTY_SUBSTITUTION);
      if (!unified.ok) {
        return untyped(
          `argument type ${renderType(arg.type)} does not unify with parameter ${renderType(param)}: ${unified.error.message}`,
        );
      }
      return typed(ops.normalize(fnType.result));
    }
    case "let": {
      const value = inferTerm(term.value, ops, env);
      if (!value.ok) return value;
      return inferTerm(term.body, ops, extendTermEnv(env, term.name, value.type));
    }
    case "if": {
      const cond = inferTerm(term.cond, ops, env);
      if (!cond.ok) return cond;
      const condType = ops.normalize(cond.type);
      if (condType.kind !== "prim" || condType.name !== "bool") {
        return untyped(`condition has type ${renderType(condType)}, not bool`);
      }
      const thenBranch = inferTerm(term.then, ops, env);
      if (!thenBranch.ok) return thenBranch;
      const elseBranch = inferTerm(term.otherwise, ops, env);
      if (!elseBranch.ok) return elseBranch;
      const unified = ops.unify(thenBranch.type, elseBranch.type, EMPTY_SUBSTITUTION);
      if (!unified.ok) {
        return untyped(
          `branches ${renderType(thenBranch.type)} and ${renderType(elseBranch.type)} do not unify: ${unified.error.message}`,
        );
      }
      return typed(ops.normalize(thenBranch.type));
    }
    case "pair": {
      const left = inferTerm(term.left, ops, env);
      if (!left.ok) return left;
      const right = inferTerm(term.right, ops, env);
      if (!right.ok) return right;
      return typed(tupleOf([left.type, right.type]));
    }
    case "fst":
    case "snd": {
      const pair = inferTerm(term.pair, ops, env);
      if (!pair.ok) return pair;
      const pairType = ops.normalize(pair.type);
      if (pairType.kind !== "tuple" || pairType.elements.length !== 2) {
        return untyped(`${term.kind} needs a pair, not ${renderType(pairType)}`);
      }
      const element = term.kind === "fst" ? pairType.elements[0] : pairType.elements[1];
      if (element === undefined) return untyped(`${term.kind} of an empty tuple`);
      return typed(element);
    }
    case "some": {
      const value = inferTerm(term.value, ops, env);
      if (!value.ok) return value;
      return typed(optionalOf(value.type));
    }
    case "none":
      return typed(optionalOf(ops.normalize(term.type)));
    case "list": {
      const first = term.elements[0];
      if (first === undefined) {
        return untyped("an empty list literal has no element type");
      }
      const head = inferTerm(first, ops, env);
      if (!head.ok) return head;
      for (const element of term.elements.slice(1)) {
        const one = inferTerm(element, ops, env);
        if (!one.ok) return one;
        const unified = ops.unify(head.type, one.type, EMPTY_SUBSTITUTION);
        if (!unified.ok) {
          return untyped(
            `list element type ${renderType(one.type)} does not unify with ${renderType(head.type)}: ${unified.error.message}`,
          );
        }
      }
      return typed(listOf(ops.normalize(head.type)));
    }
  }
}

/** True when `term` is a value: no rule applies to it any more. */
export function isValue(term: Term): boolean {
  switch (term.kind) {
    case "int":
    case "bool":
    case "string":
    case "unit":
    case "lam":
    case "none":
      return true;
    case "pair":
      return isValue(term.left) && isValue(term.right);
    case "some":
      return isValue(term.value);
    case "list":
      return term.elements.every(isValue);
    default:
      return false;
  }
}

/** Replace every free `name` in `term` by `value`. Binder names in the enumerated domain are
 *  unique, so capture cannot arise; a shadowing binder is still respected. */
export function substituteVar(term: Term, name: string, value: Term): Term {
  switch (term.kind) {
    case "int":
    case "bool":
    case "string":
    case "unit":
    case "none":
      return term;
    case "var":
      return term.name === name ? value : term;
    case "lam":
      if (term.param === name) return term;
      return { ...term, body: substituteVar(term.body, name, value) };
    case "app":
      return {
        ...term,
        fn: substituteVar(term.fn, name, value),
        arg: substituteVar(term.arg, name, value),
      };
    case "let":
      return {
        ...term,
        value: substituteVar(term.value, name, value),
        body: term.name === name ? term.body : substituteVar(term.body, name, value),
      };
    case "if":
      return {
        ...term,
        cond: substituteVar(term.cond, name, value),
        then: substituteVar(term.then, name, value),
        otherwise: substituteVar(term.otherwise, name, value),
      };
    case "pair":
      return {
        ...term,
        left: substituteVar(term.left, name, value),
        right: substituteVar(term.right, name, value),
      };
    case "fst":
      return { ...term, pair: substituteVar(term.pair, name, value) };
    case "snd":
      return { ...term, pair: substituteVar(term.pair, name, value) };
    case "some":
      return { ...term, value: substituteVar(term.value, name, value) };
    case "list":
      return { ...term, elements: term.elements.map((e) => substituteVar(e, name, value)) };
  }
}

/** One small step of the core reduction, call by value and left to right. `null` when the
 *  term is a value or is stuck; `isValue` tells the two apart. */
export function step(term: Term): Term | null {
  switch (term.kind) {
    case "app": {
      if (term.fn.kind === "lam") {
        if (isValue(term.arg)) return substituteVar(term.fn.body, term.fn.param, term.arg);
        const arg = step(term.arg);
        return arg === null ? null : { ...term, arg };
      }
      if (!isValue(term.fn)) {
        const fn = step(term.fn);
        return fn === null ? null : { ...term, fn };
      }
      return null;
    }
    case "let": {
      if (isValue(term.value)) return substituteVar(term.body, term.name, term.value);
      const value = step(term.value);
      return value === null ? null : { ...term, value };
    }
    case "if": {
      if (term.cond.kind === "bool") return term.cond.value ? term.then : term.otherwise;
      const cond = step(term.cond);
      return cond === null ? null : { ...term, cond };
    }
    case "pair": {
      if (!isValue(term.left)) {
        const left = step(term.left);
        return left === null ? null : { ...term, left };
      }
      const right = step(term.right);
      return right === null ? null : { ...term, right };
    }
    case "fst": {
      if (term.pair.kind === "pair" && isValue(term.pair.left)) return term.pair.left;
      const pair = step(term.pair);
      return pair === null ? null : { ...term, pair };
    }
    case "snd": {
      if (term.pair.kind === "pair" && isValue(term.pair.left) && isValue(term.pair.right)) {
        return term.pair.right;
      }
      const pair = step(term.pair);
      return pair === null ? null : { ...term, pair };
    }
    case "some": {
      const value = step(term.value);
      return value === null ? null : { ...term, value };
    }
    case "list": {
      for (let index = 0; index < term.elements.length; index += 1) {
        const element = term.elements[index];
        if (element === undefined || isValue(element)) continue;
        const stepped = step(element);
        if (stepped === null) return null;
        const elements = [...term.elements];
        elements[index] = stepped;
        return { ...term, elements };
      }
      return null;
    }
    default:
      return null;
  }
}

/** The term as one line of source-like text, for a counterexample label. */
export function renderTerm(term: Term): string {
  switch (term.kind) {
    case "int":
      return String(term.value);
    case "bool":
      return String(term.value);
    case "string":
      return JSON.stringify(term.value);
    case "unit":
      return "unit";
    case "var":
      return term.name;
    case "lam":
      return `fn(${term.param}: ${renderType(term.paramType)}) { ${renderTerm(term.body)} }`;
    case "app":
      return `(${renderTerm(term.fn)})(${renderTerm(term.arg)})`;
    case "let":
      return `let ${term.name} = ${renderTerm(term.value)} in ${renderTerm(term.body)}`;
    case "if":
      return `if ${renderTerm(term.cond)} then ${renderTerm(term.then)} else ${renderTerm(term.otherwise)}`;
    case "pair":
      return `(${renderTerm(term.left)}, ${renderTerm(term.right)})`;
    case "fst":
      return `fst(${renderTerm(term.pair)})`;
    case "snd":
      return `snd(${renderTerm(term.pair)})`;
    case "some":
      return `some(${renderTerm(term.value)})`;
    case "none":
      return `none: ${renderType(optionalOf(term.type))}`;
    case "list":
      return `[${term.elements.map(renderTerm).join(", ")}]`;
  }
}
