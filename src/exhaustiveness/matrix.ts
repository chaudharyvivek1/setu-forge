/** Setu compiler — the pattern matrix (WP-014, PASS-016).
 *
 * The pattern matrix is the Maranget-style table the exhaustiveness checker (PASS-011) and a
 * later match lowering both read. A matrix is a list of rows; a row is one pattern per column,
 * one column per value the match tests. The first column is the value being matched, and after
 * a constructor is chosen its arguments become the leading columns of the specialised matrix.
 *
 * The module is pure: every function takes its input and returns a new value, nothing is
 * mutated and nothing is held between calls. It works on the AST's pattern nodes
 * (`src/frontend/ast.ts`, GRAM-006) and on the compiler's types (`src/types/types.ts`) only
 * through the two hooks of `SignatureEnv`, so it can be used on its own.
 *
 * The three operations are the ones the plan's pass page names (PASS-016, PASS-011):
 *
 *   - `expandPattern` — turn one AST pattern into the matrix patterns it stands for. An
 *     or-pattern (`A | B`) becomes one pattern per branch, and a tuple or struct pattern becomes
 *     a constructor pattern whose arguments are its sub-patterns. A wildcard, an identifier
 *     pattern and a binding (`x @ p`) all cover every value, so they become `WILD`. A guard
 *     (`p if e`) is stripped here: the checker (`check.ts`) decides what a guarded arm covers.
 *   - `specialize` / `defaultMatrix` — the two matrix operations of Maranget's algorithm: keep
 *     the rows whose first pattern is the constructor `c` (replacing it by its arguments) and
 *     the rows whose first pattern is a wildcard (dropping it).
 *   - `useful` — is a row useful with respect to the matrix above it? It answers "is there a
 *     value that this row matches and none of the rows above it match", and it returns a
 *     witness of such a value, or `null` when there is none. A match is exhaustive exactly when
 *     a row of wildcards is not useful with respect to the matrix of its arms; an arm is
 *     unreachable exactly when its row is not useful with respect to the arms above it.
 *
 * Constructors and their universe. A column's type decides which constructors exist
 * (`ColumnSignature`): an enum has one constructor per variant, `bool` has `true` and `false`,
 * and a type with infinitely many values (an `int`, a `string`, a list, an optional) has an
 * incomplete signature — only a wildcard covers all of it. A pattern's constructor is the head
 * it tests (`Ctor`); a wildcard has none. The witness is built from the constructors, so it
 * reads like a value the user could write: `Colour.Blue`, `(true, _)`, `Point { x: 1, y: _ }`.
 *
 * Plan: PASS-016 (pattern matrix builder), PASS-011 (exhaustiveness checker), GRAM-006
 * (patterns), LANG-045 (match expressions), ADR-011 (exhaustive match), WP-014.
 */

import type { LiteralKind, Pattern } from "../frontend/ast.js";
import { named, type Type } from "../types/types.js";

// ---- constructors ------------------------------------------------------------------------------

/** `Enum.Variant`: one constructor of an enum type. Variant payloads carry no sub-patterns in
 *  the pattern grammar (GRAM-006: `enumPat = ident '.' ident`), so its arity is zero. */
export interface EnumCtor {
  readonly kind: "enum";
  readonly enumName: string;
  readonly variant: string;
}

/** `Name { f1, f2 }`: the single constructor of a struct type, with its fields in declaration
 *  order. Its arity is the number of fields. */
export interface StructCtor {
  readonly kind: "struct";
  readonly structName: string;
  readonly fields: readonly string[];
}

/** `(p1, p2)`: the single constructor of a tuple type of that arity. */
export interface TupleCtor {
  readonly kind: "tuple";
  readonly arity: number;
}

/** `[p1, p2]`: a list of exactly that many elements. A list type has infinitely many such
 *  constructors, so a signature that lists them is never complete. */
export interface ListCtor {
  readonly kind: "list";
  readonly length: number;
}

/** `true` / `false`: the two constructors of `bool`. */
export interface BoolCtor {
  readonly kind: "bool";
  readonly value: boolean;
}

/** A literal pattern (`1`, `"a"`, `'c'`, `none`, ...). A literal's type has infinitely many
 *  values, so a literal is a constructor of an incomplete signature. */
export interface LiteralCtor {
  readonly kind: "literal";
  readonly literalKind: LiteralKind;
  readonly text: string;
}

/** The head a non-wildcard pattern tests. */
export type Ctor = EnumCtor | StructCtor | TupleCtor | ListCtor | BoolCtor | LiteralCtor;

/** A stable key for a constructor, used to compare heads and to de-duplicate them. */
export function ctorKey(ctor: Ctor): string {
  switch (ctor.kind) {
    case "enum":
      return `enum:${ctor.enumName}.${ctor.variant}`;
    case "struct":
      return `struct:${ctor.structName}`;
    case "tuple":
      return `tuple:${ctor.arity}`;
    case "list":
      return `list:${ctor.length}`;
    case "bool":
      return `bool:${ctor.value ? "true" : "false"}`;
    case "literal":
      return `literal:${ctor.literalKind}:${ctor.text}`;
  }
}

/** The number of sub-patterns a constructor takes: the columns it opens when specialised. */
export function ctorArity(ctor: Ctor): number {
  switch (ctor.kind) {
    case "enum":
    case "bool":
    case "literal":
      return 0;
    case "struct":
      return ctor.fields.length;
    case "tuple":
      return ctor.arity;
    case "list":
      return ctor.length;
  }
}

// ---- matrix patterns ---------------------------------------------------------------------------

/** A pattern in the matrix: a wildcard, or a constructor applied to its arguments. */
export type MatrixPattern =
  | { readonly kind: "wild" }
  | { readonly kind: "ctor"; readonly ctor: Ctor; readonly args: readonly MatrixPattern[] };

/** The wildcard: the pattern that matches every value. */
export const WILD: MatrixPattern = Object.freeze({ kind: "wild" });

/** `ctor` applied to `args`. The constructor's own type is kept in the result, so a caller that
 *  built the pattern from an enum constructor can read it back without a cast. */
export function ctorPattern<K extends Ctor>(
  ctor: K,
  args: readonly MatrixPattern[],
): { readonly kind: "ctor"; readonly ctor: K; readonly args: readonly MatrixPattern[] } {
  return { kind: "ctor", ctor, args };
}

/** `count` wildcards, the row a constructor of that arity opens. */
export function wildArgs(count: number): readonly MatrixPattern[] {
  const out: MatrixPattern[] = [];
  for (let i = 0; i < count; i += 1) out.push(WILD);
  return out;
}

/** One row of the matrix: one pattern per column. */
export type MatrixRow = readonly MatrixPattern[];

/** The matrix: its rows, top to bottom, in the order the arms are written. */
export type Matrix = readonly MatrixRow[];

// ---- the two matrix operations ----------------------------------------------------------------

/** Specialise the matrix for constructor `ctor`: a row whose first pattern is a wildcard keeps
 *  its tail with `arity` wildcards in front; a row whose first pattern is `ctor` keeps its
 *  arguments with its tail; every other row is dropped. */
export function specialize(matrix: Matrix, ctor: Ctor): Matrix {
  const key = ctorKey(ctor);
  const arity = ctorArity(ctor);
  const opened = wildArgs(arity);
  const out: MatrixRow[] = [];
  for (const row of matrix) {
    const head = row[0];
    if (head === undefined) continue;
    const tail = row.slice(1);
    if (head.kind === "wild") out.push([...opened, ...tail]);
    else if (ctorKey(head.ctor) === key) out.push([...head.args, ...tail]);
  }
  return out;
}

/** The default matrix: the rows whose first pattern is a wildcard, with that wildcard dropped. */
export function defaultMatrix(matrix: Matrix): Matrix {
  const out: MatrixRow[] = [];
  for (const row of matrix) {
    const head = row[0];
    if (head !== undefined && head.kind === "wild") out.push(row.slice(1));
  }
  return out;
}

/** The distinct constructors that appear at the head of the first column, in the order they
 *  first appear. A wildcard is not a constructor and is not listed. */
export function headCtors(matrix: Matrix): readonly Ctor[] {
  const seen = new Set<string>();
  const out: Ctor[] = [];
  for (const row of matrix) {
    const head = row[0];
    if (head === undefined || head.kind !== "ctor") continue;
    const key = ctorKey(head.ctor);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(head.ctor);
  }
  return out;
}

// ---- signatures: the constructors a column's type has -----------------------------------------

/** The constructors of one column's type.
 *
 * `complete` is true when `constructors` is the whole universe of the type — an enum's variants
 * and `bool`'s two values are; `int`, `string`, a list and an optional are not, because no
 * finite list names all their values. A complete signature with no constructors is an
 * uninhabited type (`never`): it has no value to match. */
export interface ColumnSignature {
  readonly constructors: readonly Ctor[];
  readonly complete: boolean;
}

/** The signature of a type this module knows nothing about: no constructor listed, not
 *  complete, so only a wildcard covers it. */
export const INCOMPLETE_SIGNATURE: ColumnSignature = Object.freeze({
  constructors: Object.freeze([]),
  complete: false,
});

/** The two hooks the matrix needs from the type it is matching on. The checker supplies them
 *  (`check.ts`); a test can supply its own. */
export interface SignatureEnv {
  /** The constructors of `type`. */
  signature(type: Type): ColumnSignature;
  /** The types of the arguments of `ctor` when it is matched at `type`, in the order the
   *  constructor's sub-patterns are written. Empty when the constructor has no arguments. */
  argumentTypes(ctor: Ctor, type: Type): readonly Type[];
}

/** The type the matrix uses for a column it has no type for: a name no declaration answers to,
 *  so its signature is incomplete and only a wildcard covers it. */
export const UNKNOWN_TYPE: Type = named("?unknown");

// ---- witnesses ---------------------------------------------------------------------------------

/** A value the matrix can build to show what is missing: a wildcard (any value of the type) or
 *  a constructor applied to the witnesses of its arguments. */
export type Witness =
  | { readonly kind: "wild" }
  | { readonly kind: "ctor"; readonly ctor: Ctor; readonly args: readonly Witness[] };

/** The witness of an arbitrary value of a type: `_`. */
export const WILD_WITNESS: Witness = Object.freeze({ kind: "wild" });

/** Render a witness as source-like text: `Colour.Blue`, `(true, _)`, `Point { x: 1, y: _ }`. */
export function renderWitness(witness: Witness): string {
  if (witness.kind === "wild") return "_";
  const { ctor } = witness;
  const args = witness.args.map(renderWitness);
  switch (ctor.kind) {
    case "enum":
      return `${ctor.enumName}.${ctor.variant}`;
    case "struct": {
      if (ctor.fields.length === 0) return `${ctor.structName} {}`;
      const parts = ctor.fields.map((field, index) => `${field}: ${args[index] ?? "_"}`);
      return `${ctor.structName} { ${parts.join(", ")} }`;
    }
    case "tuple":
      return `(${args.join(", ")})`;
    case "list":
      return `[${args.join(", ")}]`;
    case "bool":
      return ctor.value ? "true" : "false";
    case "literal":
      return ctor.text;
  }
}

// ---- usefulness --------------------------------------------------------------------------------

/** Is `row` useful with respect to `matrix`: is there a value that `row` matches and none of
 *  the rows of `matrix` matches?
 *
 * `types` gives the type of each column, in column order; a column past the end of the list is
 * treated as `UNKNOWN_TYPE` (only a wildcard covers it). Returns a witness of such a value, one
 * entry per column, or `null` when the row is covered by the matrix.
 *
 * The recursion is Maranget's:
 *
 *   - an empty row is useful exactly when the matrix has no rows (there is nothing above it);
 *   - a row that starts with a constructor is useful when its specialisation for that
 *     constructor is useful, and the witness puts the constructor back in front;
 *   - a row that starts with a wildcard is useful when either every constructor of the column's
 *     type is covered by the matrix (then one branch is still useful) or, when the signature is
 *     incomplete, the default matrix still leaves the rest of the row useful — and the witness
 *     names a constructor the matrix does not cover when one exists.
 */
export function useful(
  matrix: Matrix,
  row: MatrixRow,
  types: readonly Type[],
  env: SignatureEnv,
): readonly Witness[] | null {
  const head = row[0];
  if (head === undefined) return matrix.length === 0 ? [] : null;

  const rest = row.slice(1);
  const type = types[0] ?? UNKNOWN_TYPE;
  const restTypes = types.slice(1);

  if (head.kind === "ctor") {
    const arity = head.args.length;
    const witness = useful(
      specialize(matrix, head.ctor),
      [...head.args, ...rest],
      [...env.argumentTypes(head.ctor, type), ...restTypes],
      env,
    );
    if (witness === null) return null;
    return [
      { kind: "ctor", ctor: head.ctor, args: witness.slice(0, arity) },
      ...witness.slice(arity),
    ];
  }

  // The row starts with a wildcard.
  const signature = env.signature(type);
  if (signature.complete && signature.constructors.length === 0) return null; // uninhabited type
  const present = new Set(headCtors(matrix).map(ctorKey));
  const covered =
    signature.complete && signature.constructors.every((ctor) => present.has(ctorKey(ctor)));

  if (covered) {
    for (const ctor of signature.constructors) {
      const arity = ctorArity(ctor);
      const witness = useful(
        specialize(matrix, ctor),
        [...wildArgs(arity), ...rest],
        [...env.argumentTypes(ctor, type), ...restTypes],
        env,
      );
      if (witness === null) continue;
      return [{ kind: "ctor", ctor, args: witness.slice(0, arity) }, ...witness.slice(arity)];
    }
    return null;
  }

  const witness = useful(defaultMatrix(matrix), rest, restTypes, env);
  if (witness === null) return null;
  const missing = signature.complete
    ? (signature.constructors.find((ctor) => !present.has(ctorKey(ctor))) ?? null)
    : null;
  const headWitness: Witness =
    missing === null
      ? WILD_WITNESS
      : { kind: "ctor", ctor: missing, args: wildArgs(ctorArity(missing)).map(() => WILD_WITNESS) };
  return [headWitness, ...witness];
}

// ---- from AST patterns to matrix patterns ------------------------------------------------------

/** The declarations `expandPattern` needs to know the shape of a struct pattern: the field names
 *  a struct declares, in declaration order, and whether the name is a declared struct at all. */
export interface PatternEnv {
  /** The field names of `structName` in declaration order, or `null` when no struct has that
   *  name. */
  structFields(structName: string): readonly string[] | null;
}

/** One AST pattern as the matrix patterns it stands for: one per or-branch, in source order.
 *
 *   - `_`, an identifier and `x @ p` (a binding matches whatever its inner pattern matches) cover
 *     every value: `WILD` (for `x @ p`, the expansion of `p`);
 *   - a literal becomes a literal constructor (`true`/`false` are the two `bool` constructors);
 *   - `E.V` becomes the enum constructor `E.V` with no arguments;
 *   - a struct pattern becomes the struct constructor with one argument per declared field, in
 *     declaration order — a field the pattern leaves out is a wildcard, as is the shorthand
 *     `Point { x }`. A struct name no declaration answers to becomes a constructor of unknown
 *     shape with no arguments, so it can never complete a signature (a sound, conservative
 *     reading: the pattern is not counted as covering anything);
 *   - a tuple and a list pattern become their constructor applied to the cross product of their
 *     elements' expansions;
 *   - `A | B` is the concatenation of the two sides' expansions;
 *   - `p if e` expands as `p`: a guard is the checker's business, not the matrix's.
 */
export function expandPattern(pattern: Pattern, env: PatternEnv): readonly MatrixPattern[] {
  switch (pattern.kind) {
    case "wildcardPat":
    case "identPat":
      return [WILD];
    case "atPat":
      return expandPattern(pattern.pattern, env);
    case "guardPat":
      return expandPattern(pattern.pattern, env);
    case "orPat":
      return [...expandPattern(pattern.left, env), ...expandPattern(pattern.right, env)];
    case "literalPat":
      if (pattern.literalKind === "bool") {
        return [ctorPattern({ kind: "bool", value: pattern.text === "true" }, [])];
      }
      return [
        ctorPattern(
          { kind: "literal", literalKind: pattern.literalKind, text: pattern.text },
          [],
        ),
      ];
    case "enumPat":
      return [
        ctorPattern(
          { kind: "enum", enumName: pattern.enumName, variant: pattern.variant },
          [],
        ),
      ];
    case "structPat": {
      const declared = env.structFields(pattern.structName);
      if (declared === null) {
        return [ctorPattern({ kind: "struct", structName: pattern.structName, fields: [] }, [])];
      }
      const written = new Map<string, Pattern>();
      for (const field of pattern.fields) {
        if (field.pattern !== null) written.set(field.name, field.pattern);
      }
      const parts = declared.map((name) => {
        const inner = written.get(name);
        return inner === undefined ? [WILD] : expandPattern(inner, env);
      });
      return product(parts).map((args) =>
        ctorPattern({ kind: "struct", structName: pattern.structName, fields: declared }, args),
      );
    }
    case "tuplePat": {
      const parts = pattern.elements.map((element) => expandPattern(element, env));
      return product(parts).map((args) =>
        ctorPattern({ kind: "tuple", arity: pattern.elements.length }, args),
      );
    }
    case "listPat": {
      const parts = pattern.elements.map((element) => expandPattern(element, env));
      return product(parts).map((args) =>
        ctorPattern({ kind: "list", length: pattern.elements.length }, args),
      );
    }
  }
}

/** The cross product of the alternatives of each position: `[[a, b], [c]]` gives `[[a, c], [b, c]]`. */
function product(parts: readonly (readonly MatrixPattern[])[]): readonly (readonly MatrixPattern[])[] {
  let rows: (readonly MatrixPattern[])[] = [[]];
  for (const part of parts) {
    const next: (readonly MatrixPattern[])[] = [];
    for (const row of rows) {
      for (const alternative of part) next.push([...row, alternative]);
    }
    rows = next;
  }
  return rows;
}

/** True when the pattern carries a guard anywhere in it. The grammar puts a guard at the top of
 *  an arm (`pat 'if' expr`, GRAM-006), but a guard nested inside a group is handled the same
 *  way: the whole arm is guarded. */
export function hasGuard(pattern: Pattern): boolean {
  switch (pattern.kind) {
    case "guardPat":
      return true;
    case "orPat":
      return hasGuard(pattern.left) || hasGuard(pattern.right);
    case "atPat":
      return hasGuard(pattern.pattern);
    case "structPat":
      return pattern.fields.some((field) => field.pattern !== null && hasGuard(field.pattern));
    case "tuplePat":
    case "listPat":
      return pattern.elements.some(hasGuard);
    default:
      return false;
  }
}

/** The pattern with its guards removed: the part a guard tests. `p if e` gives `p`, an or-pattern
 *  gives both sides with their guards removed, and a struct, tuple or list pattern gives the
 *  same pattern with its sub-patterns stripped. A pattern with no guard is returned unchanged. */
export function stripGuards(pattern: Pattern): Pattern {
  switch (pattern.kind) {
    case "guardPat":
      return stripGuards(pattern.pattern);
    case "orPat":
      return { ...pattern, left: stripGuards(pattern.left), right: stripGuards(pattern.right) };
    case "atPat":
      return { ...pattern, pattern: stripGuards(pattern.pattern) };
    case "structPat":
      return {
        ...pattern,
        fields: pattern.fields.map((field) =>
          field.pattern === null ? field : { ...field, pattern: stripGuards(field.pattern) },
        ),
      };
    case "tuplePat":
    case "listPat":
      return { ...pattern, elements: pattern.elements.map(stripGuards) };
    default:
      return pattern;
  }
}
