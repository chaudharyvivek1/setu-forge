/** Setu compiler — formal proof obligations for the type checker core (WP-102).
 *
 * The type soundness claim (VER-001) is "a well-typed program does not get stuck at runtime",
 * argued by progress and preservation. A proof over the whole compiler is not something a test
 * suite can check, so this module states the claim's obligations as *checkable properties over
 * a finite domain* and runs them: every obligation either holds for every enumerated case, or
 * it fails and names a counterexample.
 *
 * What the obligations cover:
 *
 *   - the unification step (`src/types/unify.ts`) — that it is total, deterministic, pure, that
 *     the substitution it returns really unifies the two types, that `never` unifies with
 *     everything, that its result is acyclic, that it is symmetric and reflexive;
 *   - substitution and normalization (`src/types/types.ts`) — idempotence and that a
 *     substituted type is in normal form;
 *   - the core term rules (`src/proofs/terms.ts`) — that the typing rules accept the
 *     enumerated terms at their types and reject the ill-typed ones, that progress and
 *     preservation hold, and that the reduction of every enumerated term reaches a value;
 *   - the compiler's own checker (`src/typecheck/check.ts`) — that it never throws (it never
 *     crashes at the unify step) on the enumerated programs, that its diagnostics are
 *     well-formed and that it is deterministic.
 *
 * A deliberately broken rule is an engine (`ProofEngine`) whose `unify`, `normalize`,
 * `substitute`, `inferTerm`, `step` or `checkSource` gets one rule wrong. `runObligations`
 * takes the engine, so the acceptance test can hand it a broken one and watch the matching
 * obligation fail with a counterexample.
 *
 * The domain is the one `src/proofs/domain.ts` enumerates: 34 types (so 1156 ordered pairs),
 * the closed well-typed terms of the core calculus, a fixed list of ill-typed terms and a list
 * of small Setu programs. The checks are pure and take well under a second.
 *
 * Plan: VER-001 (type soundness), VER-009 (determinism), WP-102.
 */

import {
  NEVER,
  bindingsOf,
  normalize as normalizeType,
  occursIn,
  renderType,
  substitute as substituteType,
  typeKey,
  typesEqual,
  varOf,
  type Substitution,
  type Type,
} from "../types/types.js";
import { unify as unifyProduction } from "../types/unify.js";
import { typeCheckSource } from "../typecheck/check.js";
import {
  ILL_TYPED_TERMS,
  TYPE_DOMAIN,
  enumeratePrograms,
  enumerateTerms,
  freshSubstitution,
  mentionsNever,
  sampleSubstitution,
  typePairs,
  type ProgramCase,
} from "./domain.js";
import {
  EMPTY_TERM_ENV,
  isValue,
  inferTerm,
  renderTerm,
  step,
  type Term,
  type TermTypeResult,
  type TypeOps,
} from "./terms.js";

// ---- the engine -------------------------------------------------------------------------

/** What the compiler's checker gave for one program: the diagnostics and how many nodes it
 *  typed. That is what the compiler-level obligations look at. */
export interface SourceCheckOutcome {
  readonly diagnostics: readonly SourceDiagnostic[];
  readonly typedNodes: number;
}

/** One diagnostic, reduced to what a proof obligation checks: the code and the message. */
export interface SourceDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly start: number;
  readonly end: number;
}

/** The rules under test. `PRODUCTION_ENGINE` is the compiler's own; a broken rule is a copy of
 *  it with one member replaced. */
export interface ProofEngine {
  /** The type operations the core term rules use (the same `unify` and `normalize`). */
  readonly ops: TypeOps;
  readonly unify: (left: Type, right: Type, substitution: Substitution) => ReturnType<typeof unifyProduction>;
  readonly normalize: (t: Type) => Type;
  readonly substitute: (t: Type, substitution: Substitution) => Type;
  readonly occursIn: (t: Type, id: number) => boolean;
  readonly inferTerm: (term: Term) => TermTypeResult;
  readonly step: (term: Term) => Term | null;
  readonly isValue: (term: Term) => boolean;
  readonly checkSource: (source: string) => SourceCheckOutcome;
}

/** Check one source text with the compiler's own checker. Throws if the checker throws, which
 *  is exactly what the `typecheck-no-crash` obligation catches. */
function checkSourceProduction(source: string): SourceCheckOutcome {
  const result = typeCheckSource(source);
  const reduce = (diagnostic: {
    readonly code: string;
    readonly title: string;
    readonly cause: string;
    readonly span: { readonly start: number; readonly end: number };
  }): SourceDiagnostic => ({
    code: diagnostic.code,
    message: `${diagnostic.title}: ${diagnostic.cause}`,
    start: diagnostic.span.start,
    end: diagnostic.span.end,
  });
  const diagnostics: SourceDiagnostic[] = [
    ...result.frontendDiagnostics.map(reduce),
    ...result.diagnostics.map(reduce),
  ];
  return { diagnostics, typedNodes: result.types.entries.length };
}

/** The compiler's own rules: `src/types/unify.ts`, `src/types/types.ts`, `src/proofs/terms.ts`
 *  and `src/typecheck/check.ts`. */
export const PRODUCTION_ENGINE: ProofEngine = Object.freeze({
  ops: Object.freeze({
    unify: (left: Type, right: Type, substitution: Substitution) =>
      unifyProduction(left, right, substitution),
    normalize: normalizeType,
  }),
  unify: (left: Type, right: Type, substitution: Substitution) =>
    unifyProduction(left, right, substitution),
  normalize: normalizeType,
  substitute: substituteType,
  occursIn,
  inferTerm: (term: Term): TermTypeResult => inferTerm(term, PRODUCTION_ENGINE.ops, EMPTY_TERM_ENV),
  step,
  isValue,
  checkSource: checkSourceProduction,
});

/** A copy of `engine` with some rules replaced — how the acceptance test builds a broken
 *  checker. The `ops` the term rules use follow `unify` and `normalize` unless overridden. */
export function brokenEngine(
  overrides: Partial<ProofEngine>,
): ProofEngine {
  const unify = overrides.unify ?? PRODUCTION_ENGINE.unify;
  const normalize = overrides.normalize ?? PRODUCTION_ENGINE.normalize;
  const ops = overrides.ops ?? Object.freeze({ unify, normalize });
  // The term rules are typed with the engine's own `ops`, so overriding `unify` or
  // `normalize` reaches the term-level obligations too.
  const infer = overrides.inferTerm ?? ((term: Term): TermTypeResult => inferTerm(term, ops, EMPTY_TERM_ENV));
  return Object.freeze({ ...PRODUCTION_ENGINE, ...overrides, unify, normalize, ops, inferTerm: infer });
}

// ---- the report -------------------------------------------------------------------------

/** One case that failed its obligation: the case's label and what went wrong. */
export interface ProofCounterexample {
  readonly case: string;
  readonly detail: string;
}

/** The result of one obligation: what it states, how many cases it checked, and what failed. */
export interface ObligationResult {
  readonly id: string;
  readonly title: string;
  readonly statement: string;
  readonly status: "pass" | "fail";
  readonly checked: number;
  readonly failed: number;
  readonly counterexamples: readonly ProofCounterexample[];
}

/** How large the enumerated domain was: the checked-cases report. */
export interface ProofDomainSize {
  readonly types: number;
  readonly typePairs: number;
  readonly terms: number;
  readonly illTypedTerms: number;
  readonly programs: number;
}

/** The whole run: every obligation, the case counts and the failures. */
export interface ProofReport {
  readonly status: "pass" | "fail";
  readonly obligations: readonly ObligationResult[];
  readonly checked: number;
  readonly failures: number;
  readonly domain: ProofDomainSize;
}

/** How many counterexamples per obligation the report keeps. The failure count is still the
 *  real one. */
const MAX_COUNTEREXAMPLES = 3;

/** The result of one obligation as the report holds it. */
interface ObligationDefinition {
  readonly id: string;
  readonly title: string;
  readonly statement: string;
  /** Check every case, calling `fail` for one that does not hold; return how many cases were
   *  checked. */
  readonly check: (
    engine: ProofEngine,
    fail: (caseLabel: string, detail: string) => void,
    programs: readonly ProgramCase[],
  ) => number;
}

// ---- helpers ----------------------------------------------------------------------------

/** `text` cut to `limit` characters, so a counterexample on an infinite type stays readable. */
function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The substitution as a stable text, for a counterexample. */
function substitutionText(substitution: Substitution): string {
  const bindings = bindingsOf(substitution).map(([id, type]) => `?${id} := ${renderType(type)}`);
  return bindings.length === 0 ? "{}" : `{ ${bindings.join(", ")} }`;
}

/** Two results are the same when both are ok with the same bindings, or both are errors with
 *  the same kind, message and path. */
function resultsEqual(a: ReturnType<typeof unifyProduction>, b: ReturnType<typeof unifyProduction>): boolean {
  if (a.ok !== b.ok) return false;
  if (a.ok && b.ok) {
    const left = bindingsOf(a.substitution).map(([id, type]) => `?${id}=${typeKey(type)}`);
    const right = bindingsOf(b.substitution).map(([id, type]) => `?${id}=${typeKey(type)}`);
    return JSON.stringify(left) === JSON.stringify(right);
  }
  if (!a.ok && !b.ok) {
    return (
      a.error.kind === b.error.kind &&
      a.error.message === b.error.message &&
      a.error.pathText === b.error.pathText
    );
  }
  return false;
}

/** Every binding of `inner` is in `outer` with the same type. */
function containsAll(outer: Substitution, inner: Substitution): boolean {
  for (const [id, type] of inner) {
    const bound = outer.get(id);
    if (bound === undefined) return false;
    if (typeKey(bound) !== typeKey(type)) return false;
  }
  return true;
}

/** A type as a stable key, tolerant of a broken engine returning something odd. */
function keyOf(type: Type): string {
  return typeKey(type);
}

// ---- the obligations --------------------------------------------------------------------

const OBLIGATIONS: readonly ObligationDefinition[] = [
  {
    id: "U-01",
    title: "unify is total",
    statement:
      "For every pair of domain types, unify returns a result: either ok with a substitution, or a typed error whose kind is mismatch or occurs and which carries a message and a path. It never throws.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        checked += 1;
        let result: ReturnType<typeof unifyProduction>;
        try {
          result = engine.unify(left, right, freshSubstitution());
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
          continue;
        }
        if (result.ok) {
          if (!(result.substitution instanceof Map)) {
            fail(label, "an ok result did not carry a substitution");
          }
          continue;
        }
        const { kind, message, path, pathText } = result.error;
        if (kind !== "mismatch" && kind !== "occurs") {
          fail(label, `an error of unknown kind ${String(kind)}`);
        } else if (message.length === 0) {
          fail(label, "an error with an empty message");
        } else if (pathText.length === 0 || !Array.isArray(path)) {
          fail(label, "an error without a path");
        }
      }
      return checked;
    },
  },
  {
    id: "U-02",
    title: "unify is deterministic",
    statement:
      "The same call gives the same result every time: the bindings and, for a failure, the kind, message and path are equal across two calls (VER-009).",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        checked += 1;
        try {
          const first = engine.unify(left, right, freshSubstitution());
          const second = engine.unify(left, right, freshSubstitution());
          if (!resultsEqual(first, second)) {
            fail(label, `two calls disagree: ${JSON.stringify(first.ok)} vs ${JSON.stringify(second.ok)}`);
          }
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "U-03",
    title: "unify is pure",
    statement:
      "unify does not change the substitution it is given: the map handed in keeps its bindings, and every binding of it is in the result.",
    check: (engine, fail) => {
      let checked = 0;
      const base = sampleSubstitution();
      const before = bindingsOf(base).map(([id, type]) => `${id}:${keyOf(type)}`);
      for (const { left, right, label } of typePairs()) {
        checked += 1;
        try {
          const result = engine.unify(left, right, base);
          const after = bindingsOf(base).map(([id, type]) => `${id}:${keyOf(type)}`);
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            fail(label, `the input substitution changed: ${before.join(",")} became ${after.join(",")}`);
            continue;
          }
          if (result.ok && !containsAll(result.substitution, base)) {
            fail(label, `the result lost an input binding: ${substitutionText(result.substitution)}`);
          }
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "U-04",
    title: "the substitution unify returns is a unifier",
    statement:
      "When unify(a, b) succeeds and neither type mentions never, substituting the result into both makes them the same type: substitute(a, s) = substitute(b, s). This is the preservation of the answer: a success is never a false one.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        if (mentionsNever(left) || mentionsNever(right)) continue;
        checked += 1;
        try {
          const result = engine.unify(left, right, freshSubstitution());
          if (!result.ok) continue;
          const a = engine.substitute(left, result.substitution);
          const b = engine.substitute(right, result.substitution);
          if (!typesEqual(a, b)) {
            fail(
              label,
              `unify said yes with ${substitutionText(result.substitution)}, but the two sides are still ${renderType(a)} and ${renderType(b)}`,
            );
          }
        } catch (error) {
          fail(label, `the obligation threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "U-05",
    title: "never unifies with everything and binds nothing",
    statement:
      "For every domain type t, unify(never, t) and unify(t, never) both succeed and leave the substitution exactly as it was (LANG-029).",
    check: (engine, fail) => {
      let checked = 0;
      for (const type of TYPE_DOMAIN) {
        for (const [left, right, order] of [
          [NEVER, type, "never ~ t"],
          [type, NEVER, "t ~ never"],
        ] as const) {
          checked += 1;
          const label = `${order}: ${renderType(left)} ~ ${renderType(right)}`;
          try {
            const base = sampleSubstitution();
            const result = engine.unify(left, right, base);
            if (!result.ok) {
              fail(label, `never did not unify: ${result.error.message}`);
            } else if (!resultsEqual(result, { ok: true, substitution: base })) {
              fail(label, `never bound something: ${substitutionText(result.substitution)}`);
            }
          } catch (error) {
            fail(label, `unify threw: ${errorText(error)}`);
          }
        }
      }
      return checked;
    },
  },
  {
    id: "U-06",
    title: "a successful unification is acyclic",
    statement:
      "For every binding ?i := t in the substitution unify returns, t does not contain ?i after the substitution is applied: the occurs check keeps every solution finite (LANG-016).",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        checked += 1;
        try {
          const result = engine.unify(left, right, freshSubstitution());
          if (!result.ok) continue;
          for (const [id, type] of result.substitution) {
            const applied = engine.substitute(type, result.substitution);
            if (engine.occursIn(applied, id)) {
              fail(
                label,
                `the binding ?${id} := ${renderType(type)} still contains ?${id} after the substitution is applied: an infinite type`,
              );
            }
          }
        } catch (error) {
          fail(label, `the obligation threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "U-07",
    title: "unify is symmetric",
    statement: "unify(a, b) succeeds exactly when unify(b, a) succeeds.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        checked += 1;
        try {
          const forward = engine.unify(left, right, freshSubstitution());
          const backward = engine.unify(right, left, freshSubstitution());
          if (forward.ok !== backward.ok) {
            fail(
              label,
              `unify(${renderType(left)}, ${renderType(right)}) ${forward.ok ? "succeeds" : "fails"} but the reverse ${backward.ok ? "succeeds" : "fails"}`,
            );
          }
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "U-08",
    title: "unify is reflexive",
    statement: "unify(t, t) succeeds for every domain type t and binds nothing.",
    check: (engine, fail) => {
      let checked = 0;
      for (const type of TYPE_DOMAIN) {
        checked += 1;
        const label = `${renderType(type)} ~ ${renderType(type)}`;
        try {
          const base = sampleSubstitution();
          const result = engine.unify(type, type, base);
          if (!result.ok) {
            fail(label, `a type did not unify with itself: ${result.error.message}`);
          } else if (!resultsEqual(result, { ok: true, substitution: base })) {
            fail(label, `a type unified with itself by binding ${substitutionText(result.substitution)}`);
          }
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "S-01",
    title: "normalization is idempotent",
    statement:
      "For every domain type t, normalize(normalize(t)) is the same type as normalize(t).",
    check: (engine, fail) => {
      let checked = 0;
      for (const type of TYPE_DOMAIN) {
        checked += 1;
        const label = renderType(type);
        try {
          const once = engine.normalize(type);
          const twice = engine.normalize(once);
          if (keyOf(once) !== keyOf(twice)) {
            fail(label, `normalize gave ${renderType(once)} and then ${renderType(twice)}`);
          }
        } catch (error) {
          fail(label, `normalize threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "S-02",
    title: "substitution is idempotent",
    statement:
      "For every substitution s that unify returns and every domain type t, substitute(substitute(t, s), s) is the same type as substitute(t, s): applying a solution twice changes nothing.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        let result: ReturnType<typeof unifyProduction>;
        try {
          result = engine.unify(left, right, freshSubstitution());
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
          continue;
        }
        if (!result.ok) continue;
        for (const type of TYPE_DOMAIN) {
          checked += 1;
          try {
            const once = engine.substitute(type, result.substitution);
            const twice = engine.substitute(once, result.substitution);
            if (keyOf(once) !== keyOf(twice)) {
              fail(
                `${renderType(type)} under ${substitutionText(result.substitution)}`,
                `once gives ${renderType(once)}, twice gives ${renderType(twice)}`,
              );
            }
          } catch (error) {
            fail(renderType(type), `substitute threw: ${errorText(error)}`);
          }
        }
      }
      return checked;
    },
  },
  {
    id: "S-03",
    title: "a substituted type is in normal form",
    statement:
      "For every substitution s that unify returns and every domain type t, substitute(t, s) is already normalized: normalizing it again gives the same type.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        let result: ReturnType<typeof unifyProduction>;
        try {
          result = engine.unify(left, right, freshSubstitution());
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
          continue;
        }
        if (!result.ok) continue;
        for (const type of TYPE_DOMAIN) {
          checked += 1;
          try {
            const applied = engine.substitute(type, result.substitution);
            const normalized = engine.normalize(applied);
            if (keyOf(applied) !== keyOf(normalized)) {
              fail(
                `${renderType(type)} under ${substitutionText(result.substitution)}`,
                `substitute gave ${renderType(applied)}, normalize gives ${renderType(normalized)}`,
              );
            }
          } catch (error) {
            fail(renderType(type), `the obligation threw: ${errorText(error)}`);
          }
        }
      }
      return checked;
    },
  },
  {
    id: "S-04",
    title: "substitution is applied",
    statement:
      "For every binding ?i := t of a substitution s that unify returns, substitute(?i, s) is the same type as substitute(t, s): applying the solution to a variable gives exactly what the variable stands for.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { left, right, label } of typePairs()) {
        let result: ReturnType<typeof unifyProduction>;
        try {
          result = engine.unify(left, right, freshSubstitution());
        } catch (error) {
          fail(label, `unify threw: ${errorText(error)}`);
          continue;
        }
        if (!result.ok) continue;
        for (const [id, type] of result.substitution) {
          checked += 1;
          try {
            const appliedToVar = engine.substitute(varOf(id), result.substitution);
            const appliedToBinding = engine.substitute(type, result.substitution);
            if (keyOf(appliedToVar) !== keyOf(appliedToBinding)) {
              fail(
                `?${id} := ${renderType(type)} under ${substitutionText(result.substitution)}`,
                `substitute(?${id}) gives ${renderType(appliedToVar)} but substitute(${renderType(type)}) gives ${renderType(appliedToBinding)}`,
              );
            }
          } catch (error) {
            fail(`?${id}`, `the obligation threw: ${errorText(error)}`);
          }
        }
      }
      return checked;
    },
  },
  {
    id: "T-01",
    title: "the typing rules accept the enumerated terms at their types",
    statement:
      "Every closed term the domain generates is accepted by the core typing rules, and its type is the one it was generated at.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { label, term, type } of enumerateTerms()) {
        checked += 1;
        let result: TermTypeResult;
        try {
          result = engine.inferTerm(term);
        } catch (error) {
          fail(label, `the typing rules threw: ${errorText(error)}`);
          continue;
        }
        if (!result.ok) {
          fail(label, `a well-typed term was rejected: ${result.error}`);
        } else if (!typesEqual(result.type, type)) {
          fail(label, `typed at ${renderType(result.type)}, generated at ${renderType(type)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "T-02",
    title: "the typing rules reject the ill-typed terms",
    statement:
      "Every term in the ill-typed list is rejected with an error, and the typing rules never throw: a mistake is a type error, not a crash.",
    check: (engine, fail) => {
      let checked = 0;
      for (const { label, term, reason } of ILL_TYPED_TERMS) {
        checked += 1;
        let result: TermTypeResult;
        try {
          result = engine.inferTerm(term);
        } catch (error) {
          fail(label, `the typing rules threw: ${errorText(error)}`);
          continue;
        }
        if (result.ok) {
          fail(label, `accepted with type ${renderType(result.type)} (${reason})`);
        } else if (result.error.length === 0) {
          fail(label, "rejected without a reason");
        }
      }
      return checked;
    },
  },
  {
    id: "T-03",
    title: "progress",
    statement:
      "Every well-typed closed term is either a value or has a next step: it is never stuck (VER-001).",
    check: (engine, fail) => {
      let checked = 0;
      for (const { label, term } of enumerateTerms()) {
        checked += 1;
        let typed: TermTypeResult;
        try {
          typed = engine.inferTerm(term);
        } catch (error) {
          fail(label, `the typing rules threw: ${errorText(error)}`);
          continue;
        }
        if (!typed.ok) continue;
        try {
          if (engine.isValue(term)) continue;
          if (engine.step(term) === null) {
            fail(label, `a term of type ${renderType(typed.type)} is neither a value nor steppable: stuck`);
          }
        } catch (error) {
          fail(label, `stepping threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "T-04",
    title: "preservation",
    statement:
      "If a closed term is well typed at T and it steps to t', then t' is well typed at the same type: stepping preserves the type (VER-001).",
    check: (engine, fail) => {
      let checked = 0;
      for (const { label, term } of enumerateTerms()) {
        checked += 1;
        let typed: TermTypeResult;
        let next: Term | null;
        try {
          typed = engine.inferTerm(term);
          if (!typed.ok) continue;
          next = engine.step(term);
        } catch (error) {
          fail(label, `the obligation threw: ${errorText(error)}`);
          continue;
        }
        if (next === null) continue;
        let nextTyped: TermTypeResult;
        try {
          nextTyped = engine.inferTerm(next);
        } catch (error) {
          fail(label, `the typing rules threw on the step: ${errorText(error)}`);
          continue;
        }
        if (!nextTyped.ok) {
          fail(label, `the step left a term with no type: ${nextTyped.error}`);
        } else if (!typesEqual(nextTyped.type, typed.type)) {
          fail(
            label,
            `the type changed from ${renderType(typed.type)} to ${renderType(nextTyped.type)}`,
          );
        }
      }
      return checked;
    },
  },
  {
    id: "T-05",
    title: "every enumerated term reduces to a value",
    statement:
      "Reducing a well-typed closed term step by step reaches a value within the step budget, and that value has the type the term started at.",
    check: (engine, fail) => {
      let checked = 0;
      const budget = 200;
      for (const { label, term } of enumerateTerms()) {
        checked += 1;
        let current: Term = term;
        let typed: TermTypeResult;
        try {
          typed = engine.inferTerm(term);
          if (!typed.ok) continue;
          let steps = 0;
          while (!engine.isValue(current)) {
            if (steps >= budget) {
              fail(label, `no value after ${budget} steps; the term is ${renderTerm(current)}`);
              break;
            }
            const next = engine.step(current);
            if (next === null) {
              fail(label, `stuck after ${steps} steps at ${renderTerm(current)}`);
              break;
            }
            current = next;
            steps += 1;
          }
          if (engine.isValue(current)) {
            const finalTyped = engine.inferTerm(current);
            if (!finalTyped.ok) {
              fail(label, `the final value has no type: ${finalTyped.error}`);
            } else if (!typesEqual(finalTyped.type, typed.type)) {
              fail(
                label,
                `reduced to a value of type ${renderType(finalTyped.type)}, not ${renderType(typed.type)}`,
              );
            }
          }
        } catch (error) {
          fail(label, `the reduction threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
  {
    id: "C-01",
    title: "the checker never crashes at the unify step",
    statement:
      "For every enumerated program, the compiler's own type checker returns a result without throwing, and every diagnostic it reports has a code, a message and a span that runs forwards.",
    check: (engine, fail, programs) => {
      let checked = 0;
      for (const { label, source } of programs) {
        checked += 1;
        let outcome: SourceCheckOutcome;
        try {
          outcome = engine.checkSource(source);
        } catch (error) {
          fail(label, `the checker threw: ${errorText(error)}`);
          continue;
        }
        if (!Array.isArray(outcome.diagnostics)) {
          fail(label, "the checker returned no diagnostic list");
          continue;
        }
        for (const diagnostic of outcome.diagnostics) {
          if (!/^[A-Z]\d{4}$/.test(diagnostic.code)) {
            fail(label, `a diagnostic with the code ${JSON.stringify(diagnostic.code)}`);
            break;
          }
          if (diagnostic.message.length === 0) {
            fail(label, `diagnostic ${diagnostic.code} has an empty message`);
            break;
          }
          if (!(diagnostic.start >= 0 && diagnostic.end >= diagnostic.start)) {
            fail(label, `diagnostic ${diagnostic.code} has the span ${diagnostic.start}..${diagnostic.end}`);
            break;
          }
        }
      }
      return checked;
    },
  },
  {
    id: "C-02",
    title: "the checker is deterministic",
    statement:
      "Checking the same source twice gives the same diagnostics in the same order and types the same number of nodes (VER-009).",
    check: (engine, fail, programs) => {
      let checked = 0;
      for (const { label, source } of programs) {
        checked += 1;
        try {
          const first = engine.checkSource(source);
          const second = engine.checkSource(source);
          const shape = (outcome: SourceCheckOutcome): string =>
            JSON.stringify([
              outcome.typedNodes,
              outcome.diagnostics.map((d) => [d.code, d.message, d.start, d.end]),
            ]);
          if (shape(first) !== shape(second)) {
            fail(label, "two checks of the same source disagree");
          }
        } catch (error) {
          fail(label, `the checker threw: ${errorText(error)}`);
        }
      }
      return checked;
    },
  },
];

// ---- running the obligations --------------------------------------------------------------

/** What `runObligations` can be given besides the engine. */
export interface ProofOptions {
  /** The programs the compiler-level obligations check. Defaults to the enumerated domain. */
  readonly programs?: readonly ProgramCase[];
}

/** Run every obligation against `engine` and return the report: each obligation's status, the
 *  cases it checked and up to three counterexamples. */
export function runObligations(
  engine: ProofEngine = PRODUCTION_ENGINE,
  options: ProofOptions = {},
): ProofReport {
  const programs = options.programs ?? enumeratePrograms();
  const results: ObligationResult[] = [];
  let totalChecked = 0;
  let totalFailures = 0;

  for (const definition of OBLIGATIONS) {
    const counterexamples: ProofCounterexample[] = [];
    let failed = 0;
    const fail = (caseLabel: string, detail: string): void => {
      failed += 1;
      if (counterexamples.length < MAX_COUNTEREXAMPLES) {
        counterexamples.push({ case: truncate(caseLabel, 120), detail: truncate(detail, 240) });
      }
    };
    let checked = 0;
    try {
      checked = definition.check(engine, fail, programs);
    } catch (error) {
      fail("(the obligation itself)", `it threw: ${errorText(error)}`);
    }
    totalChecked += checked;
    totalFailures += failed;
    results.push({
      id: definition.id,
      title: definition.title,
      statement: definition.statement,
      status: failed === 0 ? "pass" : "fail",
      checked,
      failed,
      counterexamples,
    });
  }

  return {
    status: totalFailures === 0 ? "pass" : "fail",
    obligations: results,
    checked: totalChecked,
    failures: totalFailures,
    domain: {
      types: TYPE_DOMAIN.length,
      typePairs: typePairs().length,
      terms: enumerateTerms().length,
      illTypedTerms: ILL_TYPED_TERMS.length,
      programs: programs.length,
    },
  };
}

/** The report as text: one line per obligation with its case count, and the counterexamples
 *  under the ones that failed. */
export function renderReport(report: ProofReport): string {
  const lines: string[] = [];
  lines.push(
    `proof obligations: ${report.obligations.length} obligations, ${report.checked} cases checked, ${report.failures} failures — ${report.status.toUpperCase()}`,
  );
  lines.push(
    `domain: ${report.domain.types} types (${report.domain.typePairs} ordered pairs), ${report.domain.terms} terms, ${report.domain.illTypedTerms} ill-typed terms, ${report.domain.programs} programs`,
  );
  for (const obligation of report.obligations) {
    lines.push(
      `${obligation.status === "pass" ? "PASS" : "FAIL"} ${obligation.id} ${obligation.title} — ${obligation.checked} cases, ${obligation.failed} failed`,
    );
    for (const counterexample of obligation.counterexamples) {
      lines.push(`  counterexample: ${counterexample.case} — ${counterexample.detail}`);
    }
  }
  return lines.join("\n");
}

/** The obligation ids, in report order. */
export function obligationIds(): readonly string[] {
  return OBLIGATIONS.map((obligation) => obligation.id);
}
