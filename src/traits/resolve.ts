/** Setu compiler — trait resolution and bounds (WP-015, LANG-025, LANG-026).
 *
 * WP-012 checks the shape of a declaration and reports a bound it can decide from the file
 * alone (E4011, `src/typecheck/decls.ts`). This module answers the question the rest of the
 * compiler asks: given the trait and impl declarations of a program, which impl supplies a
 * method for a type, and does a type argument satisfy a bound? It reads the trait and impl
 * table (`./table.js`) and reports one of four things:
 *
 *   - a missing impl — `implsFor(trait, type)` is empty: E3010 "Trait not implemented for type";
 *   - an unsatisfied bound — a type argument that does not implement the trait its parameter
 *     requires: E4011 "Type argument does not satisfy bound";
 *   - an ambiguous impl — more than one impl block implements a trait for one type: E3026
 *     "Ambiguous impl" (a new code; see below);
 *   - an unknown trait — a bound or an impl names a trait the file does not declare: E3009
 *     "Unknown trait".
 *
 * `checkImpls` adds the two impl-level codes the plan gives for an impl block that does not
 * match its trait: E3011 "Missing required method for trait" and E3012 "Extra method in an impl
 * block". A method the impl declares with a different signature is also E3011 (audit finding
 * B-03): the plan's catalogue has no code for a signature that does not match, and E3011's fix —
 * "Add the method with the exact signature" — is the requirement a mismatched method breaks. The
 * comparison is arity, then each parameter's written type, then the return type (see
 * `signatureDetails`).
 *
 * The records are the plan's, verbatim, from the "Compiler record" blocks of
 * `docs/setu-plan/02-compiler/diagnostics/E3xxx.md` and `E4011.md`: `code`, `severity`, `title`,
 * `cause` and `fix` are copied unchanged, and the specific names the resolver saw go in
 * `detail`, the way the type checker (WP-011, WP-012) reports its own.
 *
 * E3026 is new. The plan's catalogue has no code for two impl blocks of one trait for one type:
 * the nearest, E3002 "Ambiguous name", is about two imports bringing one name into scope and its
 * cause does not describe an impl. The resolver therefore reports E3026 with a record written in
 * the plan's style and shape — title, cause, fix — and the gap is recorded in summary.md for a
 * human to put in the plan (AGENTS.md: a defect in the plan is recorded, not edited).
 *
 * The module is a pure function of the table and the request: nothing is cached between calls,
 * the same input gives the same result and the same diagnostics, and the diagnostics come out
 * in the order `compareTraitDiagnostics` defines (span start, span end, code, detail).
 *
 * Plan: PASS-010 (the type checker), LANG-025 (traits), LANG-026 (type parameter bounds),
 * GRAM-007 (generics), WP-015.
 */

import type { Diagnostic, Span } from "../frontend/token.js";
import {
  type ImplInfo,
  type TraitGenericInfo,
  type TraitMethodInfo,
  type TraitParamInfo,
  type TraitTable,
  type TypeArgument,
} from "./table.js";

/** The diagnostic codes trait resolution reports. E3009, E3010, E3011, E3012 and E4011 are the
 *  plan's; E3026 is new (see the header). */
export type TraitDiagnosticCode = "E3009" | "E3010" | "E3011" | "E3012" | "E3026" | "E4011";

/** The fixed fields of one diagnostic record, in the shape the type checker's records have
 *  (`src/typecheck/diagnostics.ts`: `TypeCheckDiagnosticRecord`). */
export interface TraitDiagnosticRecord {
  readonly code: string;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The records trait resolution reports, verbatim from the plan's "Compiler record" blocks
 *  (`docs/setu-plan/02-compiler/diagnostics/E3009.md`, `E3010.md`, `E3011.md`, `E3012.md`,
 *  `E4011.md`), plus E3026, which is new. */
export const TRAIT_DIAGNOSTIC_RECORDS: Readonly<Record<TraitDiagnosticCode, TraitDiagnosticRecord>> =
  {
    E3009: {
      code: "E3009",
      severity: "error",
      title: "Unknown trait",
      cause: "A bound names a trait that does not exist.",
      fix: "Import the trait or fix the name.",
    },
    E3010: {
      code: "E3010",
      severity: "error",
      title: "Trait not implemented for type",
      cause: "A bound is required but the type has no impl.",
      fix: "Add an impl block or a @derive for the trait.",
    },
    E3011: {
      code: "E3011",
      severity: "error",
      title: "Missing required method for trait",
      cause: "An impl block does not implement a method the trait requires.",
      fix: "Add the method with the exact signature.",
    },
    E3012: {
      code: "E3012",
      severity: "error",
      title: "Extra method in an impl block",
      cause: "The impl block defines a method the trait does not declare.",
      fix: "Move the method to an inherent impl block.",
    },
    E3026: {
      code: "E3026",
      severity: "error",
      title: "Ambiguous impl",
      cause: "Two impl blocks implement the same trait for the same type.",
      fix: "Remove one impl block, or implement the trait for a distinct type.",
    },
    E4011: {
      code: "E4011",
      severity: "error",
      title: "Type argument does not satisfy bound",
      cause: "A type argument does not implement the required trait.",
      fix: "Use a type that implements the trait, or add the impl.",
    },
  };

/** A diagnostic of trait resolution: the record of its code, the span, and the specific names
 *  the resolver saw as text. The shape the type checker's diagnostics have
 *  (`src/typecheck/diagnostics.ts`: `TypeCheckDiagnostic`). */
export interface TraitDiagnostic extends Diagnostic {
  readonly code: TraitDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the record table. The record's fields are copied unchanged; the
 *  detail is carried beside them. */
export function traitDiagnostic(
  code: TraitDiagnosticCode,
  span: Span,
  detail: string,
): TraitDiagnostic {
  const record = TRAIT_DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code as TraitDiagnosticCode,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order trait resolution reports its diagnostics in: by span start, then span end, then
 *  code, then detail, so the list is the same on every run (PASS-010: "the pass is a pure
 *  function of its input"). */
export function compareTraitDiagnostics(a: TraitDiagnostic, b: TraitDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

/** The detail of an E3026: how many impl blocks of one trait for one type the file declares. */
function ambiguousDetail(trait: string, type: string, count: number): string {
  return `\`${trait}\` is implemented for \`${type}\` ${count} times.`;
}

/** The detail of an E3010 or an E4011: the type does not implement the trait. The wording is
 *  the one the declaration checker uses for its E4011 (`src/typecheck/decls.ts`). */
function notImplementedDetail(trait: string, type: string): string {
  return `\`${type}\` does not implement \`${trait}\`.`;
}

// ---- resolving a method ------------------------------------------------------------------------

/** One question: which impl supplies `method` of `trait` for `type`? `span` is where the use is
 *  written, and is the span of the diagnostic when the use is what fails. */
export interface MethodRequest {
  readonly trait: string;
  readonly type: string;
  readonly method: string;
  readonly span: Span;
}

/** What `resolveMethod` found.
 *
 *   - `"found"`: exactly one impl of the trait for the type, and it declares the method;
 *   - `"unknown-trait"`: the table declares no such trait (E3009);
 *   - `"missing-impl"`: the trait is declared, and no impl block implements it for the type
 *     (E3010);
 *   - `"ambiguous"`: more than one impl block implements the trait for the type (E3026) — the
 *     method cannot be attributed to one of them, so no impl is chosen;
 *   - `"missing-method"`: one impl of the trait for the type, and it does not declare the
 *     method (E3011, at the impl block: the impl is what is incomplete). */
export type MethodResolutionStatus =
  | "found"
  | "unknown-trait"
  | "missing-impl"
  | "ambiguous"
  | "missing-method";

/** The answer to one `MethodRequest`: the status, the impl that provides the method (only when
 *  the status is `"found"`), the impls of the trait for the type in declaration order, and the
 *  diagnostic to report (only when the status is not `"found"`). */
export interface MethodResolution {
  readonly trait: string;
  readonly type: string;
  readonly method: string;
  readonly status: MethodResolutionStatus;
  readonly impl: ImplInfo | null;
  readonly impls: readonly ImplInfo[];
  readonly diagnostic: TraitDiagnostic | null;
}

/** Resolve which impl provides `method` of `trait` for `type` (LANG-025: dispatch is static
 *  unless marked dyn, so the impl is chosen by the trait and the type's name).
 *
 * The order of the checks is the order a reader needs them in: an unknown trait first (nothing
 * else can be said about it), then the impls of the trait for the type — none is E3010, more
 * than one is E3026 — and then, with exactly one impl, whether it declares the method (E3011). */
export function resolveMethod(table: TraitTable, request: MethodRequest): MethodResolution {
  const { trait, type, method, span } = request;
  const answer = (
    status: MethodResolutionStatus,
    impl: ImplInfo | null,
    impls: readonly ImplInfo[],
    diagnostic: TraitDiagnostic | null,
  ): MethodResolution => ({ trait, type, method, status, impl, impls, diagnostic });

  if (!table.traits.has(trait)) {
    return answer(
      "unknown-trait",
      null,
      [],
      traitDiagnostic("E3009", span, `\`${trait}\` is not a declared trait.`),
    );
  }

  const impls = table.implsFor(trait, type);
  if (impls.length === 0) {
    return answer(
      "missing-impl",
      null,
      impls,
      traitDiagnostic("E3010", span, notImplementedDetail(trait, type)),
    );
  }
  if (impls.length > 1) {
    return answer(
      "ambiguous",
      null,
      impls,
      traitDiagnostic("E3026", span, ambiguousDetail(trait, type, impls.length)),
    );
  }

  const impl = impls[0];
  if (impl === undefined) {
    // Unreachable: `impls.length` is one here. Kept so the function is total under
    // `noUncheckedIndexedAccess`.
    return answer("missing-impl", null, impls, traitDiagnostic("E3010", span, notImplementedDetail(trait, type)));
  }
  if (impl.methods.some((one) => one.name === method)) {
    return answer("found", impl, impls, null);
  }
  return answer(
    "missing-method",
    null,
    impls,
    traitDiagnostic(
      "E3011",
      impl.span,
      `The impl of \`${trait}\` for \`${type}\` does not declare \`${method}\`.`,
    ),
  );
}

// ---- checking a bound --------------------------------------------------------------------------

/** One bound to check: does `type` satisfy `bound` (LANG-026)? `span` is where the type argument
 *  is written, and is the span of the diagnostic.
 *
 * `paramBounds` is the bound of each generic parameter in scope, when `type` may name one: a
 * rigid parameter satisfies a bound only when its own bound is that trait (`T: Ord` fills a
 * parameter bound by `Ord`), the rule WP-012's bound check follows. A parameter with no bound
 * (`null`) satisfies none. Without `paramBounds`, every type is looked up among the impls. */
export interface BoundRequest {
  readonly bound: string;
  readonly type: string;
  readonly span: Span;
  readonly paramBounds?: ReadonlyMap<string, string | null>;
}

/** What `checkBound` found: whether the bound holds, and how it was satisfied — by an impl
 *  (`"impl"`), by the bound of a rigid parameter (`"param"`), or not at all (`"none"`). The
 *  diagnostic is present exactly when the bound does not hold. */
export interface BoundCheck {
  readonly bound: string;
  readonly type: string;
  readonly satisfied: boolean;
  readonly via: "impl" | "param" | "none";
  readonly impls: readonly ImplInfo[];
  readonly diagnostic: TraitDiagnostic | null;
}

/** Check one bound against one type (LANG-026: "a bound restricts the type parameter to types
 *  that implement the named trait").
 *
 * A type satisfies the bound when the table holds exactly one impl of the trait for the type's
 * name. No impl is E4011 "Type argument does not satisfy bound"; more than one is E3026
 * "Ambiguous impl" and the bound is not counted as satisfied, because the impl the bound would
 * be discharged by cannot be chosen; a bound naming a trait the file does not declare is E3009
 * "Unknown trait". */
export function checkBound(table: TraitTable, request: BoundRequest): BoundCheck {
  const { bound, type, span } = request;
  const answer = (
    satisfied: boolean,
    via: "impl" | "param" | "none",
    impls: readonly ImplInfo[],
    diagnostic: TraitDiagnostic | null,
  ): BoundCheck => ({ bound, type, satisfied, via, impls, diagnostic });

  if (!table.traits.has(bound)) {
    return answer(
      false,
      "none",
      [],
      traitDiagnostic("E3009", span, `\`${bound}\` is not a declared trait.`),
    );
  }

  const paramBound = request.paramBounds?.get(type);
  if (paramBound !== undefined) {
    // `type` names a generic parameter of the enclosing declaration: only its own bound can
    // satisfy the requirement (LANG-026). `null` is a parameter with no bound, which satisfies
    // nothing.
    if (paramBound === bound) return answer(true, "param", [], null);
    return answer(
      false,
      "none",
      [],
      traitDiagnostic("E4011", span, notImplementedDetail(bound, type)),
    );
  }

  const impls = table.implsFor(bound, type);
  if (impls.length === 1) return answer(true, "impl", impls, null);
  if (impls.length > 1) {
    return answer(
      false,
      "none",
      impls,
      traitDiagnostic("E3026", span, ambiguousDetail(bound, type, impls.length)),
    );
  }
  return answer(
    false,
    "none",
    impls,
    traitDiagnostic("E4011", span, notImplementedDetail(bound, type)),
  );
}

/** The bound requests of one generic instantiation: each type argument against the bound of the
 *  parameter it fills, in parameter order (LANG-026, GRAM-007).
 *
 * `generics` are the generic parameters of the declaration being instantiated (from
 * `table.genericsOf(name)`), `args` the type arguments written at the use, in the same order. A
 * parameter with no bound, or an argument that fills a parameter the use leaves out, produces
 * no request: the arity of a use is WP-012's E4010, not a bound question. `paramBounds` is
 * passed through to each request (see `BoundRequest`). */
export function boundRequests(
  generics: readonly TraitGenericInfo[],
  args: readonly TypeArgument[],
  paramBounds?: ReadonlyMap<string, string | null>,
): BoundRequest[] {
  const requests: BoundRequest[] = [];
  generics.forEach((generic, index) => {
    const bound = generic.bound;
    const arg = args[index];
    if (bound === null || arg === undefined) return;
    requests.push(
      paramBounds === undefined
        ? { bound, type: arg.type, span: arg.span }
        : { bound, type: arg.type, span: arg.span, paramBounds },
    );
  });
  return requests;
}

/** The result of checking several bounds: one verdict per request, in request order, and the
 *  diagnostics of the requests that failed, sorted by `compareTraitDiagnostics`. */
export interface BoundsResult {
  readonly results: readonly BoundCheck[];
  readonly diagnostics: readonly TraitDiagnostic[];
}

/** Check every bound of a generic instantiation (`boundRequests`) and collect what fails. */
export function checkBounds(table: TraitTable, requests: readonly BoundRequest[]): BoundsResult {
  const results = requests.map((request) => checkBound(table, request));
  const diagnostics: TraitDiagnostic[] = [];
  for (const result of results) {
    if (result.diagnostic !== null) diagnostics.push(result.diagnostic);
  }
  diagnostics.sort(compareTraitDiagnostics);
  return { results, diagnostics };
}

/** The name a trait may write for the type an impl is for, in a place where the impl writes the
 *  type itself: `fn clone(self: Self) -> Self`. */
const SELF_TYPE = "Self";

/** True when a parameter is the receiver: the parameter named `self` (LANG-035, `env.ts`). */
function isReceiver(param: TraitParamInfo): boolean {
  return param.name === "self";
}

/** The type texts a trait method writes for the type being implemented: the literal `Self`, and
 *  the type the trait writes on its receiver. The fixtures write the receiver's placeholder type
 *  there (`fn cmp(self: int, other: int) -> int` for `impl Ord for Point`), so a parameter the
 *  trait gives that same type is a `Self` parameter too, and the impl supplies its own type. */
function selfTypeTexts(traitMethod: TraitMethodInfo): ReadonlySet<string> {
  const texts = new Set<string>([SELF_TYPE]);
  for (const param of traitMethod.params) {
    if (isReceiver(param) && param.type !== null) texts.add(param.type);
  }
  return texts;
}

/** "1 parameter" / "2 parameters" / "0 parameters" for a diagnostic detail. */
function parameterCount(count: number): string {
  return count === 1 ? "1 parameter" : `${count} parameters`;
}

/** Compare the signature of one impl method with the signature of the trait method it implements
 *  (LANG-025; audit finding B-03), and return one detail text per difference: the arity, then
 *  each parameter's type in order, then the return type. No difference, no detail.
 *
 * The rules, and why:
 *
 *   - the arity is the number of parameters written, the receiver included. An arity difference
 *     is reported alone: with a different count the parameters have no counterpart to compare;
 *   - the receiver's type is never compared: the trait writes `self: Self` or a placeholder and
 *     the impl writes the concrete type (`fn show(self: int)` / `fn show(self: Bar)`);
 *   - any other parameter is compared by its written type. A trait parameter whose type is
 *     `Self`, or the type the trait wrote on its receiver, stands for the type the impl is for:
 *     the impl may write that type's name, `Self`, or — because the corpus writes a plain
 *     placeholder there (`fn cmp(self: int, other: int)`) — the type the trait wrote itself;
 *   - the return type is compared by its written type, `Self` resolving to the impl's type. The
 *     receiver's placeholder type does *not* stand for the impl's type in return position: the
 *     fixtures write `fn cmp(self: int, other: int) -> int` and the impl returns `int`.
 *
 * The types are the written spellings (`./table.ts:typeText`), so an alias is not resolved to
 * the type it stands for: `type P = Point` does not make `P` equal `Point` here (see summary.md). */
function signatureDetails(
  traitMethod: TraitMethodInfo,
  implMethod: TraitMethodInfo,
  trait: string,
  target: string,
): string[] {
  const where = `\`${implMethod.name}\` in the impl of \`${trait}\` for \`${target}\``;
  const details: string[] = [];

  if (traitMethod.params.length !== implMethod.params.length) {
    details.push(
      `${where} takes ${parameterCount(implMethod.params.length)}; the trait requires ${parameterCount(traitMethod.params.length)}.`,
    );
    return details;
  }

  const selfTexts = selfTypeTexts(traitMethod);
  traitMethod.params.forEach((declared, index) => {
    const written = implMethod.params[index];
    if (written === undefined) return;
    if (isReceiver(declared)) return;
    if (declared.type === null || written.type === null) return;
    const selfTyped = selfTexts.has(declared.type);
    const required = selfTyped ? target : declared.type;
    const ok = selfTyped
      ? written.type === target || written.type === SELF_TYPE || written.type === declared.type
      : written.type === declared.type;
    if (ok) return;
    details.push(
      `${where} declares parameter ${index + 1} as \`${written.type}\`; the trait requires \`${required}\`.`,
    );
  });

  const requiredReturn = traitMethod.returnType === SELF_TYPE ? target : traitMethod.returnType;
  const returnOk =
    implMethod.returnType === requiredReturn ||
    (traitMethod.returnType === SELF_TYPE && implMethod.returnType === SELF_TYPE);
  if (!returnOk) {
    details.push(
      `${where} returns \`${implMethod.returnType}\`; the trait requires \`${requiredReturn}\`.`,
    );
  }

  return details;
}

// ---- checking the impl blocks of a file --------------------------------------------------------

/** What one impl block was checked for: the impl and the diagnostics it produced. */
export interface ImplCheck {
  readonly impl: ImplInfo;
  readonly diagnostics: readonly TraitDiagnostic[];
}

/** The result of `checkImpls`: one check per impl block in declaration order, and every
 *  diagnostic sorted by `compareTraitDiagnostics`. */
export interface ImplCheckResult {
  readonly checks: readonly ImplCheck[];
  readonly diagnostics: readonly TraitDiagnostic[];
}

/** Check every impl block of the table against the trait it names (LANG-025).
 *
 * For each impl block, in declaration order:
 *
 *   - the trait it names is not declared: E3009 at the block;
 *   - an earlier block already implements that trait for that type: E3026 at the block, and the
 *     rest of the block is not checked (the first block is the one that gets checked);
 *   - the block does not declare a method the trait requires: E3011 at the block, one per
 *     missing method, in trait declaration order;
 *   - the block declares a method whose signature is not the trait's — a different arity, a
 *     parameter of a different type, or a different return type: E3011 at the method, one per
 *     difference (`signatureDetails`);
 *   - the block declares a method the trait does not: E3012 at the method.
 *
 * An inherent impl (`impl Point { ... }`) is not in the table and is not checked here. */
export function checkImpls(table: TraitTable): ImplCheckResult {
  const seen = new Map<string, Map<string, number>>();
  const checks: ImplCheck[] = [];
  const all: TraitDiagnostic[] = [];

  for (const impl of table.impls) {
    const diagnostics: TraitDiagnostic[] = [];
    const trait = table.traits.get(impl.trait);
    if (trait === undefined) {
      diagnostics.push(
        traitDiagnostic("E3009", impl.span, `\`${impl.trait}\` is not a declared trait.`),
      );
    } else {
      let forTrait = seen.get(impl.trait);
      if (forTrait === undefined) {
        forTrait = new Map<string, number>();
        seen.set(impl.trait, forTrait);
      }
      const count = (forTrait.get(impl.target) ?? 0) + 1;
      forTrait.set(impl.target, count);
      if (count > 1) {
        diagnostics.push(
          traitDiagnostic("E3026", impl.span, ambiguousDetail(impl.trait, impl.target, count)),
        );
      } else {
        const declared = new Set<string>(trait.methods.map((one) => one.name));
        for (const method of trait.methods) {
          const written = impl.methods.filter((one) => one.name === method.name);
          if (written.length === 0) {
            diagnostics.push(
              traitDiagnostic(
                "E3011",
                impl.span,
                `The impl of \`${impl.trait}\` for \`${impl.target}\` does not declare \`${method.name}\`.`,
              ),
            );
            continue;
          }
          for (const one of written) {
            for (const detail of signatureDetails(method, one, impl.trait, impl.target)) {
              diagnostics.push(traitDiagnostic("E3011", one.span, detail));
            }
          }
        }
        for (const method of impl.methods) {
          if (declared.has(method.name)) continue;
          diagnostics.push(
            traitDiagnostic(
              "E3012",
              method.span,
              `\`${method.name}\` is not a method of \`${impl.trait}\`.`,
            ),
          );
        }
      }
    }
    diagnostics.sort(compareTraitDiagnostics);
    checks.push({ impl, diagnostics });
    all.push(...diagnostics);
  }

  all.sort(compareTraitDiagnostics);
  return { checks, diagnostics: all };
}
