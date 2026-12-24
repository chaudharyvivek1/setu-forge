/** Setu compiler — the effect set model (WP-033, PASS-013, GRAM-008).
 *
 * An effect set is the set of effects a function may perform. GRAM-008 gives the syntax
 * (`effect[io, net]`) and LANG-086 the rule it expresses: "Effects are part of a function's
 * type" and "A function may only call effect operations it declares, directly or through its
 * callees". This module is the data model the effect checker (`check.ts`, PASS-013) works on:
 *
 *   - the seven standard effects the reference pages name — `io` (LANG-088), `net` (LANG-090),
 *     `fs` (LANG-091), `db` (LANG-092), `time` (LANG-093), `random` (LANG-094), `async`
 *     (LANG-089) — plus user-declared effect names (`effectDecl`, GRAM-008, LANG-086);
 *   - an immutable `EffectSet`, with union, difference, subset and membership;
 *   - the per-function record `FunctionEffects`: the effects a function declares, the effects
 *     its body was computed to perform, the difference between the two, and the sites the
 *     effects come from.
 *
 * Deterministic ordering
 *   The names of an `EffectSet` are unique and sorted: the standard effects first, in the fixed
 *   order of `STANDARD_EFFECTS`, then every user-declared name by code unit. `effectSetOf` is the
 *   only constructor, so two sets with the same members always have the same `names` array and
 *   `assert.deepEqual` compares them directly. Nothing here reads a clock, a map's iteration
 *   order or any other state, so the same input always gives the same set.
 *
 * What this module is not
 *   It does not decide whether a name is a *legal* effect name in a declaration: an effect
 *   clause naming something outside the standard set is E2033, reported by the declaration
 *   checker (`src/typecheck/decls.ts`), which is where the plan puts it (GRAM-008: "an unknown
 *   effect name is reported at the declaration"). The model accepts any name as a user-declared
 *   effect so that the checker can reason about user effects once the AST gains an `effect`
 *   declaration (see summary.md).
 *
 * Plan: PASS-013, WP-033, GRAM-008, LANG-086, LANG-087, LANG-088, LANG-089, LANG-090, LANG-091,
 * LANG-092, LANG-093, LANG-094, LANG-095.
 */

import type { Span } from "../frontend/token.js";

/** The seven standard effects, in the order every rendering uses. `io` is the console and file
 *  descriptors (LANG-088), `net` sockets (LANG-090), `fs` files (LANG-091), `db` a database
 *  connection (LANG-092), `time` the clock and timers (LANG-093), `random` randomness (LANG-094)
 *  and `async` suspension (LANG-089). */
export const STANDARD_EFFECTS = Object.freeze([
  "io",
  "net",
  "fs",
  "db",
  "time",
  "random",
  "async",
] as const);

/** One of the seven standard effects. */
export type StandardEffect = (typeof STANDARD_EFFECTS)[number];

const STANDARD_INDEX: ReadonlyMap<string, number> = new Map(
  STANDARD_EFFECTS.map((name, index) => [name, index] as const),
);

/** True when `name` is one of the seven standard effects. */
export function isStandardEffect(name: string): name is StandardEffect {
  return STANDARD_INDEX.has(name);
}

/** True when `name` is a standard effect or one of the user-declared effects in `declared`. */
export function isKnownEffect(name: string, declared: readonly string[] = []): boolean {
  return isStandardEffect(name) || declared.includes(name);
}

/** The effect a prelude function performs when it is called.
 *
 * `print` is the one prelude function the language defines with an effect: LANG-088 says "Every
 * function that prints declares io". `panic` and `assert` are not effects — LANG-101 asks only
 * that an assertion's *message* be pure, which is a rule about the argument, not the call.
 *
 * The table is a plain `ReadonlyMap` so the checker can look a callee up by name. */
export const EFFECT_OPERATIONS: ReadonlyMap<string, string> = new Map([["print", "io"]]);

/** The canonical order of effect names: the standard effects in `STANDARD_EFFECTS` order, then
 *  user-declared names by code unit. */
export function compareEffectNames(a: string, b: string): number {
  const indexA = STANDARD_INDEX.get(a);
  const indexB = STANDARD_INDEX.get(b);
  if (indexA !== undefined && indexB !== undefined) return indexA - indexB;
  if (indexA !== undefined) return -1;
  if (indexB !== undefined) return 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** An immutable set of effect names in canonical order. Built only by `effectSetOf`. */
export interface EffectSet {
  /** The names, unique and sorted by `compareEffectNames`. */
  readonly names: readonly string[];
}

/** The set with no effects: the effect set of a pure function. */
export const EMPTY_EFFECT_SET: EffectSet = Object.freeze({
  names: Object.freeze([]) as readonly string[],
});

/** Build a set from any iterable of names: duplicates are dropped and the names are sorted. */
export function effectSetOf(names: Iterable<string>): EffectSet {
  const unique = [...new Set(names)];
  if (unique.length === 0) return EMPTY_EFFECT_SET;
  unique.sort(compareEffectNames);
  return Object.freeze({ names: Object.freeze(unique) });
}

/** The union of any number of sets. */
export function unionEffects(...sets: readonly EffectSet[]): EffectSet {
  const names: string[] = [];
  for (const set of sets) for (const name of set.names) names.push(name);
  return effectSetOf(names);
}

/** `a \ b`: the effects in `a` that are not in `b`. */
export function difference(a: EffectSet, b: EffectSet): EffectSet {
  return effectSetOf(a.names.filter((name) => !hasEffect(b, name)));
}

/** True when every effect of `a` is also in `b`. */
export function isSubsetOf(a: EffectSet, b: EffectSet): boolean {
  return a.names.every((name) => hasEffect(b, name));
}

/** True when `name` is a member of `set`. */
export function hasEffect(set: EffectSet, name: string): boolean {
  return set.names.includes(name);
}

/** True when the set is empty: a pure function's effect set. */
export function isPure(set: EffectSet): boolean {
  return set.names.length === 0;
}

/** How many effects the set holds. */
export function effectSetSize(set: EffectSet): number {
  return set.names.length;
}

/** True when the two sets hold the same names. */
export function effectSetEquals(a: EffectSet, b: EffectSet): boolean {
  return a.names.length === b.names.length && a.names.every((name, i) => b.names[i] === name);
}

/** The names of the set, in canonical order. */
export function effectSetNames(set: EffectSet): readonly string[] {
  return set.names;
}

/** Render a set for a diagnostic detail: `[io, net]`, or `[]` when it is empty. */
export function formatEffectSet(set: EffectSet): string {
  return `[${set.names.join(", ")}]`;
}

/** What a site in a function's body is: a call to an effect operation (`print`), a call to a
 *  function, or the `async` marker on the declaration itself. */
export type EffectSiteKind = "operation" | "call" | "async";

/** One place an effect enters a function: a call, an effect operation or the `async` keyword. */
export interface EffectSite {
  /** The effect the site contributes. */
  readonly effect: string;
  readonly kind: EffectSiteKind;
  /** The span the diagnostic points at: the call, or the declaration for `async`. */
  readonly span: Span;
  /** The name the effect comes through: the operation (`print`), the callee, or `async`. */
  readonly via: string;
}

/** One function's effect facts: what it declares, what its body performs, and the difference.
 *
 * `pure` is `true` when the declaration has no effect clause at all: LANG-087 makes a function
 * with no effects pure, and the language has no `pure` keyword in grammar v0.1 (the `pure fn`
 * form of LANG-087 is not a production of `grammar/setu.ebnf`), so "no clause" is the only way a
 * function is written as pure today. */
export interface FunctionEffects {
  /** The qualified name: `main`, `Point.show` for an impl method, `Agent.step` for a task. */
  readonly name: string;
  /** The span of the declaration. */
  readonly span: Span;
  /** True when the function declares no effects at all. */
  readonly pure: boolean;
  /** The effects of the `effect[...]` clause; empty when there is none. */
  readonly declared: EffectSet;
  /** The effects the body was computed to perform (the least fixed point over the call graph). */
  readonly inferred: EffectSet;
  /** `inferred \ declared`: the effects the function uses but does not declare. */
  readonly missing: EffectSet;
  /** Where each inferred effect comes from, in source order. */
  readonly sites: readonly EffectSite[];
}

/** Sort sites deterministically: by span start, then span end, then effect, then kind, then via. */
export function compareEffectSites(a: EffectSite, b: EffectSite): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.effect !== b.effect) return compareEffectNames(a.effect, b.effect);
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.via === b.via) return 0;
  return a.via < b.via ? -1 : 1;
}
