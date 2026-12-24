/** Setu compiler — the type representation (WP-010).
 *
 * The types the type checker (PASS-010) reasons about, as plain immutable data. The set is the
 * one the language reference defines:
 *
 *   - the closed primitive set `int float string bool bytes unit` (LANG-015) — `never` is the
 *     bottom type and sits beside them, not among them (LANG-029);
 *   - named and generic types `Name[a, b]` (LANG-017, GRAM-007), a qualified name such as
 *     `Map.Entry` kept as one string with dots, the way the AST's `typeRef` carries it;
 *   - optional types `T?` (LANG-020) — sugar for `Option[T]`, so `normalize` reads
 *     `Option[T]` as `T?` and the two are the same type;
 *   - unions `A | B` (LANG-021), kept flat, de-duplicated and in a canonical order;
 *   - function types `fn(int, string) -> bool` (GRAM-002);
 *   - tuples, fixed-length heterogeneous products (LANG-011) and `list[T]` (LANG-013), the
 *     collection spelling the reference uses; `list[T]` normalizes to the `list` node;
 *   - type variables `?0`, the flexible variables unification binds, and rigid parameters `T`,
 *     the named parameters of a generic signature, which unify with nothing but themselves.
 *
 * The mapping from the frontend AST (`src/frontend/ast.ts`: `typeRef`, `typeOptional`,
 * `typeUnion`, `fnType`) to this module is one-to-one: a `typeRef` is `named` (or a primitive,
 * or `list`), a `typeOptional` is `optionalOf`, a `typeUnion` is `unionOf`, an `fnType` is
 * `fnOf`. Building that bridge is the type checker's job (WP-011); this module stays free of
 * imports so it can be used on its own.
 *
 * Every value is immutable data and every function here is pure: the same input gives the same
 * output, and no function mutates its arguments. `normalize` is the canonical form: two types
 * are equal exactly when their normalized `typeKey` is equal.
 *
 * Plan: PASS-010 (type checker), LANG-015, LANG-016, LANG-020, LANG-021, LANG-029, GRAM-002,
 * GRAM-007, WP-010.
 */

/** The closed primitive set (LANG-015). `never` is not a primitive; see `NeverType`. */
export type PrimitiveName = "int" | "float" | "string" | "bool" | "bytes" | "unit";

/** Every primitive name, in the order the reference lists them. */
export const PRIMITIVE_NAMES: readonly PrimitiveName[] = Object.freeze([
  "int",
  "float",
  "string",
  "bool",
  "bytes",
  "unit",
] as const);

/** A primitive type: `int`, `float`, `string`, `bool`, `bytes` or `unit`. */
export interface PrimitiveType {
  readonly kind: "prim";
  readonly name: PrimitiveName;
}

/** The bottom type `never`: the type of an expression that does not return (LANG-029). */
export interface NeverType {
  readonly kind: "never";
}

/** A named or generic type: `Name` or `Name[a, b]`. A qualified name keeps its dots. */
export interface NamedType {
  readonly kind: "named";
  readonly name: string;
  readonly args: readonly Type[];
}

/** `T?`: an optional value (LANG-020). `T?` is sugar for `Option[T]`. */
export interface OptionalType {
  readonly kind: "optional";
  readonly inner: Type;
}

/** `A | B`: a union. `members` is kept flat and in canonical order by `normalize`. */
export interface UnionType {
  readonly kind: "union";
  readonly members: readonly Type[];
}

/** `fn(int, string) -> bool`: a function type. */
export interface FunctionType {
  readonly kind: "fn";
  readonly params: readonly Type[];
  readonly result: Type;
}

/** A tuple type: fixed length, heterogeneous, positional (LANG-011). */
export interface TupleType {
  readonly kind: "tuple";
  readonly elements: readonly Type[];
}

/** `list[T]`: a list of `T` (LANG-013). */
export interface ListType {
  readonly kind: "list";
  readonly element: Type;
}

/** A flexible unification variable. `id` is the identity; `hint` is a display name only
 *  (`null` when the variable has none), so two variables with the same hint are still two
 *  variables. */
export interface TypeVar {
  readonly kind: "var";
  readonly id: number;
  readonly hint: string | null;
}

/** A rigid type parameter, the `T` of `fn first[T](xs: list[T]) -> T?` (LANG-017). It is
 *  named, not numbered: it stands for whatever the caller passes, and unifies only with
 *  another parameter of the same name. */
export interface RigidParam {
  readonly kind: "param";
  readonly name: string;
}

/** Any type. The discriminant is `kind`. */
export type Type =
  | PrimitiveType
  | NeverType
  | NamedType
  | OptionalType
  | UnionType
  | FunctionType
  | TupleType
  | ListType
  | TypeVar
  | RigidParam;

/** Every type kind, in the order of the `Type` union. */
export const TYPE_KINDS: readonly Type["kind"][] = Object.freeze([
  "prim",
  "never",
  "named",
  "optional",
  "union",
  "fn",
  "tuple",
  "list",
  "var",
  "param",
] as const);

// ---- constructors --------------------------------------------------------------------------

/** The primitive type named `name`. */
export function prim(name: PrimitiveName): PrimitiveType {
  return Object.freeze({ kind: "prim", name });
}

/** The primitive type `int`. */
export const INT: PrimitiveType = prim("int");
/** The primitive type `float`. */
export const FLOAT: PrimitiveType = prim("float");
/** The primitive type `string`. */
export const STRING: PrimitiveType = prim("string");
/** The primitive type `bool`. */
export const BOOL: PrimitiveType = prim("bool");
/** The primitive type `bytes`. */
export const BYTES: PrimitiveType = prim("bytes");
/** The primitive type `unit`. */
export const UNIT: PrimitiveType = prim("unit");
/** The bottom type `never`. */
export const NEVER: NeverType = Object.freeze({ kind: "never" });

/** A named type `name` with generic arguments `args` (none when omitted). */
export function named(name: string, args: readonly Type[] = []): NamedType {
  return Object.freeze({ kind: "named", name, args: Object.freeze([...args]) });
}

/** `inner?`. */
export function optionalOf(inner: Type): OptionalType {
  return Object.freeze({ kind: "optional", inner });
}

/** The union of `members`. An empty union is `never`, and a one-member union is that member;
 *  anything else is a `union` node as given (run `normalize` to flatten and order it). */
export function unionOf(members: readonly Type[]): Type {
  if (members.length === 0) return NEVER;
  if (members.length === 1) {
    const only = members[0];
    if (only !== undefined) return only;
  }
  return Object.freeze({ kind: "union", members: Object.freeze([...members]) });
}

/** `fn(params) -> result`. */
export function fnOf(params: readonly Type[], result: Type): FunctionType {
  return Object.freeze({ kind: "fn", params: Object.freeze([...params]), result });
}

/** The tuple of `elements`. */
export function tupleOf(elements: readonly Type[]): TupleType {
  return Object.freeze({ kind: "tuple", elements: Object.freeze([...elements]) });
}

/** `list[element]`. */
export function listOf(element: Type): ListType {
  return Object.freeze({ kind: "list", element });
}

/** The unification variable `id`, displayed as `hint` when one is given. */
export function varOf(id: number, hint: string | null = null): TypeVar {
  return Object.freeze({ kind: "var", id, hint });
}

/** The rigid type parameter `name`. */
export function param(name: string): RigidParam {
  return Object.freeze({ kind: "param", name });
}

/** True when `name` is one of the six primitive names. */
export function isPrimitiveName(name: string): name is PrimitiveName {
  return (PRIMITIVE_NAMES as readonly string[]).includes(name);
}

/** A deterministic source of fresh type variables.
 *
 * The counter is a plain object so that a pass can thread one through a function body: the
 * variables are `0, 1, 2, ...` in the order they are asked for, so two runs of the same pass
 * over the same input produce the same variable ids. */
export interface VarSupply {
  next: number;
}

/** A fresh variable supply whose first variable is `start` (0 by default). */
export function createVarSupply(start = 0): VarSupply {
  return { next: start };
}

/** The next variable of `supply`, as `?id` or under `hint`, and advance the supply. */
export function freshVar(supply: VarSupply, hint: string | null = null): TypeVar {
  const id = supply.next;
  supply.next = id + 1;
  return varOf(id, hint);
}

/** True when `value` is one of this module's types. The check is structural and cheap, so a
 *  reader of untrusted data (a fixture, a cache) can validate before trusting it. */
export function isType(value: unknown): value is Type {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { kind?: unknown };
  switch (candidate.kind) {
    case "prim": {
      const name = (value as { name?: unknown }).name;
      return typeof name === "string" && isPrimitiveName(name);
    }
    case "never":
      return true;
    case "named": {
      const record = value as { name?: unknown; args?: unknown };
      return (
        typeof record.name === "string" &&
        Array.isArray(record.args) &&
        record.args.every((arg) => isType(arg))
      );
    }
    case "optional": {
      return isType((value as { inner?: unknown }).inner);
    }
    case "union": {
      const members = (value as { members?: unknown }).members;
      return Array.isArray(members) && members.length > 0 && members.every((m) => isType(m));
    }
    case "fn": {
      const record = value as { params?: unknown; result?: unknown };
      return (
        Array.isArray(record.params) &&
        record.params.every((p) => isType(p)) &&
        isType(record.result)
      );
    }
    case "tuple": {
      const elements = (value as { elements?: unknown }).elements;
      return Array.isArray(elements) && elements.every((e) => isType(e));
    }
    case "list":
      return isType((value as { element?: unknown }).element);
    case "var": {
      const record = value as { id?: unknown; hint?: unknown };
      return (
        typeof record.id === "number" &&
        Number.isInteger(record.id) &&
        record.id >= 0 &&
        (record.hint === null || typeof record.hint === "string")
      );
    }
    case "param":
      return typeof (value as { name?: unknown }).name === "string";
    default:
      return false;
  }
}

// ---- rendering -----------------------------------------------------------------------------

/** The canonical display spelling of a type, for diagnostics and test expectations.
 *
 * It is a display form, not a formatter: it prints parentheses where the grammar has no
 * spelling of its own (a union or function type inside `?`, a function type or union inside a
 * union), so that the output never reads ambiguously.
 */
export function renderType(t: Type): string {
  switch (t.kind) {
    case "prim":
      return t.name;
    case "never":
      return "never";
    case "named":
      return t.args.length === 0 ? t.name : `${t.name}[${t.args.map(renderType).join(", ")}]`;
    case "optional":
      return isBareInOptional(t.inner) ? `${renderType(t.inner)}?` : `(${renderType(t.inner)})?`;
    case "union":
      return t.members.map(renderMember).join(" | ");
    case "fn":
      return `fn(${t.params.map(renderType).join(", ")}) -> ${renderType(t.result)}`;
    case "tuple":
      return t.elements.length === 1
        ? `(${renderType(t.elements[0] as Type)},)`
        : `(${t.elements.map(renderType).join(", ")})`;
    case "list":
      return `list[${renderType(t.element)}]`;
    case "var":
      return t.hint ?? `?${t.id}`;
    case "param":
      return t.name;
  }
}

/** True when `inner` can carry a postfix `?` with nothing around it. */
function isBareInOptional(inner: Type): boolean {
  return inner.kind !== "union" && inner.kind !== "fn";
}

/** One member of a union, parenthesised when it would otherwise swallow or be swallowed. */
function renderMember(member: Type): string {
  return member.kind === "union" || member.kind === "fn"
    ? `(${renderType(member)})`
    : renderType(member);
}

/** A structural key that names a type exactly: same key, same type.
 *
 * `renderType` is for people and can collide (two variables with the same hint, for instance);
 * this key never collides, and it ignores the display hint, so it is the right thing to sort
 * and de-duplicate union members by.
 */
export function typeKey(t: Type): string {
  switch (t.kind) {
    case "prim":
      return `prim:${t.name}`;
    case "never":
      return "never";
    case "named":
      return `named:${t.name}(${t.args.map(typeKey).join(",")})`;
    case "optional":
      return `opt(${typeKey(t.inner)})`;
    case "union":
      return `union(${t.members.map(typeKey).join("|")})`;
    case "fn":
      return `fn(${t.params.map(typeKey).join(",")}->${typeKey(t.result)})`;
    case "tuple":
      return `tuple(${t.elements.map(typeKey).join(",")})`;
    case "list":
      return `list(${typeKey(t.element)})`;
    case "var":
      return `var:${t.id}`;
    case "param":
      return `param:${t.name}`;
  }
}

// ---- canonical form, equality --------------------------------------------------------------

/** The canonical form of a type.
 *
 *   - `Option[T]` is `T?` and `list[T]` is `list` (the sugar the reference defines);
 *   - a union is flat (nested unions are spliced in), holds no `never` (a branch of type
 *     `never` is compatible with every other branch, LANG-029), has no repeated member, and
 *     lists its members in `typeKey` order; a union with no member left is `never`, and one
 *     with a single member left is that member;
 *   - the transformation is applied inside every component, recursively.
 *
 * `normalize` is idempotent: `normalize(normalize(t))` is `normalize(t)`.
 */
export function normalize(t: Type): Type {
  switch (t.kind) {
    case "prim":
    case "never":
    case "param":
    case "var":
      return t;
    case "named": {
      const args = t.args.map(normalize);
      if (t.name === "Option" && args.length === 1) {
        const inner = args[0];
        if (inner !== undefined) return optionalOf(inner);
      }
      if (t.name === "list" && args.length === 1) {
        const element = args[0];
        if (element !== undefined) return listOf(element);
      }
      return named(t.name, args);
    }
    case "optional":
      return optionalOf(normalize(t.inner));
    case "list":
      return listOf(normalize(t.element));
    case "fn":
      return fnOf(t.params.map(normalize), normalize(t.result));
    case "tuple":
      return tupleOf(t.elements.map(normalize));
    case "union": {
      const members: Type[] = [];
      const seen = new Set<string>();
      for (const raw of t.members) {
        const member = normalize(raw);
        const flat = member.kind === "union" ? member.members : [member];
        for (const one of flat) {
          if (one.kind === "never") continue;
          const key = typeKey(one);
          if (seen.has(key)) continue;
          seen.add(key);
          members.push(one);
        }
      }
      members.sort(compareKeys);
      if (members.length === 0) return NEVER;
      if (members.length === 1) return members[0] as Type;
      return Object.freeze({ kind: "union", members: Object.freeze(members) });
    }
  }
}

/** A total, locale-independent order on the type keys, so sorting is the same everywhere. */
function compareKeys(a: Type, b: Type): number {
  const ka = typeKey(a);
  const kb = typeKey(b);
  if (ka === kb) return 0;
  return ka < kb ? -1 : 1;
}

/** True when `a` and `b` are the same type once both are normalized. */
export function typesEqual(a: Type, b: Type): boolean {
  return typeKey(normalize(a)) === typeKey(normalize(b));
}

// ---- substitution --------------------------------------------------------------------------

/** A substitution: a map from variable id to the type that variable stands for.
 *
 * It is a plain `ReadonlyMap` so that it compares with `assert.deepEqual` and prints
 * readably. Extending one returns a new map; the old one is never changed, which is what lets
 * unification try a case and drop it without undoing anything.
 */
export type Substitution = ReadonlyMap<number, Type>;

/** The substitution that binds nothing. */
export const EMPTY_SUBSTITUTION: Substitution = new Map<number, Type>();

/** `s` with `id` bound to `t`, as a new map. */
export function extendSubstitution(s: Substitution, id: number, t: Type): Substitution {
  const next = new Map<number, Type>(s);
  next.set(id, t);
  return next;
}

/** The bindings of `s`, sorted by variable id — a deterministic view for tests and printing. */
export function bindingsOf(s: Substitution): readonly (readonly [number, Type])[] {
  return [...s.entries()].sort((a, b) => a[0] - b[0]);
}

/** Follow the substitution from the top of `t` while it is a bound variable: `?0` bound to
 *  `?1` bound to `int` resolves to `int`. A chain that does not end (a cyclic substitution
 *  built outside this module) is returned where the cycle closes, so a bad substitution cannot
 *  hang the compiler. */
export function resolve(t: Type, s: Substitution): Type {
  let current = t;
  const seen = new Set<number>();
  while (current.kind === "var") {
    if (seen.has(current.id)) return current;
    seen.add(current.id);
    const bound = s.get(current.id);
    if (bound === undefined) return current;
    current = bound;
  }
  return current;
}

/** The deepest substitution application is followed before giving up. The occurs check keeps
 *  a substitution acyclic, so this bound is only a guard against one built elsewhere. */
const MAX_SUBSTITUTION_DEPTH = 500;

/** `t` with every bound variable replaced by what it stands for, in canonical form.
 *
 * Replacing a variable by `never` inside a union drops that member, so the result is
 * normalized: `substitute(int | ?0, {0: never})` is `int`. */
export function substitute(t: Type, s: Substitution): Type {
  return normalize(applySubstitution(t, s, 0));
}

function applySubstitution(t: Type, s: Substitution, depth: number): Type {
  if (s.size === 0) return t;
  if (depth > MAX_SUBSTITUTION_DEPTH) return t;
  switch (t.kind) {
    case "prim":
    case "never":
    case "param":
      return t;
    case "var": {
      const bound = s.get(t.id);
      if (bound === undefined) return t;
      return applySubstitution(bound, s, depth + 1);
    }
    case "named":
      return named(t.name, t.args.map((arg) => applySubstitution(arg, s, depth + 1)));
    case "optional":
      return optionalOf(applySubstitution(t.inner, s, depth + 1));
    case "list":
      return listOf(applySubstitution(t.element, s, depth + 1));
    case "union":
      return unionOf(t.members.map((member) => applySubstitution(member, s, depth + 1)));
    case "fn":
      return fnOf(
        t.params.map((p) => applySubstitution(p, s, depth + 1)),
        applySubstitution(t.result, s, depth + 1),
      );
    case "tuple":
      return tupleOf(t.elements.map((e) => applySubstitution(e, s, depth + 1)));
  }
}

/** The ids of the unbound variables in `t`, ascending and without repeats. Bound variables
 *  are not resolved here: this is the free variables of the type as written. */
export function freeVars(t: Type): readonly number[] {
  const found = new Set<number>();
  collectVars(t, found);
  return [...found].sort((a, b) => a - b);
}

function collectVars(t: Type, found: Set<number>): void {
  switch (t.kind) {
    case "prim":
    case "never":
    case "param":
      return;
    case "var":
      found.add(t.id);
      return;
    case "named":
      for (const arg of t.args) collectVars(arg, found);
      return;
    case "optional":
      collectVars(t.inner, found);
      return;
    case "list":
      collectVars(t.element, found);
      return;
    case "union":
      for (const member of t.members) collectVars(member, found);
      return;
    case "fn":
      for (const p of t.params) collectVars(p, found);
      collectVars(t.result, found);
      return;
    case "tuple":
      for (const e of t.elements) collectVars(e, found);
      return;
  }
}

/** True when `t` holds the variable `id` anywhere inside it. This is the occurs check: binding
 *  `id` to `t` would build an infinite type. */
export function occursIn(t: Type, id: number): boolean {
  switch (t.kind) {
    case "prim":
    case "never":
    case "param":
      return false;
    case "var":
      return t.id === id;
    case "named":
      return t.args.some((arg) => occursIn(arg, id));
    case "optional":
      return occursIn(t.inner, id);
    case "list":
      return occursIn(t.element, id);
    case "union":
      return t.members.some((member) => occursIn(member, id));
    case "fn":
      return t.params.some((p) => occursIn(p, id)) || occursIn(t.result, id);
    case "tuple":
      return t.elements.some((e) => occursIn(e, id));
  }
}
