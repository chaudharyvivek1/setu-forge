/** Setu compiler — the exhaustiveness checker (WP-014, PASS-011).
 *
 * For every match expression in a file the checker answers two questions with the pattern
 * matrix (`matrix.ts`):
 *
 *   - is the match exhaustive? If a value can reach the end of the arms unmatched, the missing
 *     case is reported as a witness value (E4031, `Non-exhaustive match`), built from the
 *     constructors the arms do not cover: `Colour.Blue`, `(true, _)`, `Point { x: 1, y: _ }`;
 *   - is every arm reachable? An arm whose pattern is already covered by the arms above it is
 *     reported as W1006, `Unreachable match arm` — the plan's record, verbatim.
 *
 * What the pass reads: the AST (`src/frontend/ast.ts`), the typed view the expression checker
 * produced (`src/typecheck/view.ts`, PASS-010) for the type of each match's subject, and the
 * declarations of the file — enum variants, struct fields, type aliases — for the constructors
 * of those types. It reports and changes nothing else: the AST and the view are not modified,
 * and the same input gives the same diagnostics in the same order.
 *
 * The rules it keeps, from the plan:
 *
 *   - a match is exhaustive exactly when a row of wildcards is not useful with respect to the
 *     matrix of its arms (LANG-045, ADR-011);
 *   - a guarded arm does not make a match exhaustive (LANG-045: "a guarded arm does not make a
 *     match exhaustive"), so its row is left out of the matrix; the arm itself is still checked
 *     for reachability against the unguarded arms above it;
 *   - patterns are tried in order (GRAM-006), so the matrix is built in arm order and an arm
 *     covered by the arms above it is unreachable;
 *   - a type with infinitely many values (an `int`, a `string`, a list, an optional) has an
 *     incomplete constructor signature: only a wildcard covers all of it, and a witness for it
 *     is `_` unless the arms name the constructors that are missing.
 *
 * A match whose subject has no type in the view is left alone: the type checker has already
 * reported why, and guessing the constructors would turn one error into two.
 *
 * Plan: PASS-011 (exhaustiveness checker), PASS-016 (pattern matrix builder), PASS-010 (typed
 * view), GRAM-006 (patterns), LANG-045 (match expressions), ADR-011 (exhaustive match), WP-014.
 */

import type { EnumDecl, MatchExpr, SourceFile } from "../frontend/ast.js";
import { walkAst } from "../frontend/cst-to-ast.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import type { ResolveOptions, ResolveResult } from "../frontend/name-resolution.js";
import { checkExpressions, typeCheckSource } from "../typecheck/check.js";
import { buildDeclEnv, type DeclEnv } from "../typecheck/env.js";
import type { TypedView } from "../typecheck/view.js";
import type { TypeCheckDiagnostic } from "../typecheck/diagnostics.js";
import { createVarSupply, renderType, type Type } from "../types/types.js";
import {
  compareExhaustivenessDiagnostics,
  exhaustivenessDiagnostic,
  type ExhaustivenessDiagnostic,
} from "./diagnostics.js";

export type { ExhaustivenessDiagnostic, ExhaustivenessDiagnosticCode } from "./diagnostics.js";
import {
  INCOMPLETE_SIGNATURE,
  UNKNOWN_TYPE,
  WILD,
  expandPattern,
  hasGuard,
  renderWitness,
  stripGuards,
  useful,
  type ColumnSignature,
  type Ctor,
  type MatrixRow,
  type PatternEnv,
  type SignatureEnv,
} from "./matrix.js";

/** What the checker found for one match expression. */
export interface MatchCoverage {
  /** The span of the match expression. */
  readonly span: Span;
  /** True when the arms cover every value of the subject's type. */
  readonly exhaustive: boolean;
  /** The missing case, rendered as source-like text, or `null` when the match is exhaustive. */
  readonly witness: string | null;
  /** The type of the subject as text. */
  readonly subjectType: string;
  /** The number of arms the match has. */
  readonly arms: number;
  /** The zero-based index of each arm that no value can reach. */
  readonly unreachableArms: readonly number[];
}

/** The result of the exhaustiveness check for one file. */
export interface ExhaustivenessResult {
  /** The AST that was checked (unchanged). */
  readonly ast: SourceFile;
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly ExhaustivenessDiagnostic[];
  /** One coverage record per match expression, in source order. */
  readonly matches: readonly MatchCoverage[];
}

/** The result of the whole front end, the expression check and the exhaustiveness check for a
 *  source text: the convenience entry point for a caller that has a file rather than an AST. */
export interface SourceExhaustivenessResult extends ExhaustivenessResult {
  /** What the passes before the checker reported (lexer, parser, lowering, name resolution). */
  readonly frontendDiagnostics: readonly Diagnostic[];
  /** What the expression checker reported. */
  readonly typeDiagnostics: readonly TypeCheckDiagnostic[];
}

/** The exhaustiveness checker for one file. */
class Checker implements SignatureEnv, PatternEnv {
  private readonly enums = new Map<string, readonly string[]>();
  private readonly declEnv: DeclEnv;
  private readonly diagnostics: ExhaustivenessDiagnostic[] = [];
  private readonly matches: MatchCoverage[] = [];

  constructor(
    private readonly ast: SourceFile,
    private readonly types: TypedView,
  ) {
    this.declEnv = buildDeclEnv(ast, createVarSupply());
    for (const item of ast.items) {
      if (item.kind !== "enumDecl") continue;
      const decl: EnumDecl = item;
      if (this.enums.has(decl.name)) continue; // E3003 is the name resolver's report
      this.enums.set(
        decl.name,
        decl.variants.map((variant) => variant.name),
      );
    }
  }

  // ---- PatternEnv ----------------------------------------------------------------------------

  structFields(structName: string): readonly string[] | null {
    const info = this.declEnv.structs.get(structName);
    return info === undefined ? null : [...info.fields.keys()];
  }

  // ---- SignatureEnv --------------------------------------------------------------------------

  /** The constructors of a column's type.
   *
   *   - an enum has one constructor per variant and `bool` has `true` and `false`: a complete
   *     signature;
   *   - a struct and a tuple have exactly one constructor (their fields, their elements): a
   *     complete signature with one entry, so the matrix recurses into the fields;
   *   - `never` has none: complete and empty, it has no value to match;
   *   - every other type — `int`, `string`, a list, an optional, a type parameter — has
   *     infinitely many values, so its signature is incomplete and only a wildcard covers it.
   */
  signature(type: Type): ColumnSignature {
    const resolved = this.resolveAlias(type);
    if (resolved.kind === "never") return { constructors: [], complete: true };
    if (resolved.kind === "prim" && resolved.name === "bool") {
      return {
        constructors: [
          { kind: "bool", value: true },
          { kind: "bool", value: false },
        ],
        complete: true,
      };
    }
    if (resolved.kind === "tuple") {
      return {
        constructors: [{ kind: "tuple", arity: resolved.elements.length }],
        complete: true,
      };
    }
    if (resolved.kind === "named") {
      const variants = this.enums.get(resolved.name);
      if (variants !== undefined) {
        return {
          constructors: variants.map((variant) => ({
            kind: "enum" as const,
            enumName: resolved.name,
            variant,
          })),
          complete: true,
        };
      }
      const fields = this.structFields(resolved.name);
      if (fields !== null) {
        return {
          constructors: [{ kind: "struct", structName: resolved.name, fields }],
          complete: true,
        };
      }
    }
    return INCOMPLETE_SIGNATURE;
  }

  /** The types of the arguments of a constructor matched at `type`. A struct's arguments are its
   *  fields in declaration order; a tuple's are its elements; a list's are its element type
   *  repeated; every other constructor takes none. */
  argumentTypes(ctor: Ctor, type: Type): readonly Type[] {
    const resolved = this.resolveAlias(type);
    switch (ctor.kind) {
      case "struct": {
        const info = this.declEnv.structs.get(ctor.structName);
        return info === undefined ? [] : [...info.fields.values()];
      }
      case "tuple":
        return resolved.kind === "tuple" ? resolved.elements : [];
      case "list": {
        if (resolved.kind !== "list") return [];
        const out: Type[] = [];
        for (let i = 0; i < ctor.length; i += 1) out.push(resolved.element);
        return out;
      }
      default:
        return [];
    }
  }

  /** Follow a type alias to the type it names. A cycle stops at its first repeat (the
   *  type checker reports E4024 for a recursive alias). */
  private resolveAlias(type: Type): Type {
    let current = type;
    const seen = new Set<string>();
    for (let depth = 0; depth < 16; depth += 1) {
      if (current.kind !== "named") return current;
      const alias = this.declEnv.aliases.get(current.name);
      if (alias === undefined || seen.has(current.name)) return current;
      seen.add(current.name);
      current = alias;
    }
    return current;
  }

  // ---- the check -----------------------------------------------------------------------------

  run(): ExhaustivenessResult {
    walkAst(this.ast, (node) => {
      if (node.kind === "matchExpr") this.checkMatch(node as MatchExpr);
    });
    this.diagnostics.sort(compareExhaustivenessDiagnostics);
    return { ast: this.ast, diagnostics: this.diagnostics, matches: this.matches };
  }

  private checkMatch(match: MatchExpr): void {
    const subjectType = this.types.typeAt(match.subject);
    if (subjectType === null) return; // untyped: the expression checker already reported why
    if (match.arms.length === 0) return; // E2011 is the parser's report

    const matrix: MatrixRow[] = [];
    const unreachableArms: number[] = [];

    match.arms.forEach((arm, index) => {
      const guarded = hasGuard(arm.pattern);
      const alternatives = expandPattern(stripGuards(arm.pattern), this);
      const reachable = alternatives.some(
        (alternative) => useful(matrix, [alternative], [subjectType], this) !== null,
      );
      if (!reachable) {
        unreachableArms.push(index);
        this.diagnostics.push(
          exhaustivenessDiagnostic("W1006", arm.pattern.span, "This arm is covered by an earlier arm."),
        );
      }
      // A guarded arm covers nothing: a guard may fail, so the arm does not make the match
      // exhaustive and does not hide the arms below it (LANG-045).
      if (guarded) return;
      for (const alternative of alternatives) matrix.push([alternative]);
    });

    const witness = useful(matrix, [WILD], [subjectType], this);
    if (witness !== null) {
      const missing = witness[0] ?? { kind: "wild" as const };
      this.diagnostics.push(
        exhaustivenessDiagnostic(
          "E4031",
          match.span,
          `This match does not cover \`${renderWitness(missing)}\`.`,
        ),
      );
    }

    this.matches.push({
      span: match.span,
      exhaustive: witness === null,
      witness: witness === null ? null : renderWitness(witness[0] ?? { kind: "wild" }),
      subjectType: renderType(subjectType),
      arms: match.arms.length,
      unreachableArms,
    });
  }
}

/** Check every match expression of a resolved file (PASS-011).
 *
 * `ast` is the file and `types` the typed view of the expression checker (`checkExpressions`)
 * over the same tree: the type of each match's subject is read from it. A file whose
 * expressions have not been typed has no subject types, so nothing is reported for its matches.
 *
 * The pass is a pure function of its input: it returns new records and modifies neither the AST
 * nor the view.
 */
export function checkExhaustiveness(ast: SourceFile, types: TypedView): ExhaustivenessResult {
  return new Checker(ast, types).run();
}

/** The whole front end, the expression check and the exhaustiveness check, for a source text.
 *  The convenience entry point for a caller that has a file rather than an AST. */
export function checkExhaustivenessSource(
  source: string,
  options: ResolveOptions = {},
): SourceExhaustivenessResult {
  const checked = typeCheckSource(source, options);
  const result = checkExhaustiveness(checked.ast, checked.types);
  return {
    ...result,
    frontendDiagnostics: checked.frontendDiagnostics,
    typeDiagnostics: checked.diagnostics,
  };
}

/** Check a resolved file whose expressions have already been typed: the shape a caller that
 *  runs the passes in order uses (lex, parse, lower, resolve, type check, then this pass). */
export function checkResolvedFile(ast: SourceFile, resolution: ResolveResult): ExhaustivenessResult {
  return checkExhaustiveness(ast, checkExpressions(ast, resolution).types);
}

/** The codes this pass can report, in the order the plan lists them. */
export const EXHAUSTIVENESS_CODES: readonly ("E4031" | "W1006")[] = Object.freeze([
  "E4031",
  "W1006",
] as const);
