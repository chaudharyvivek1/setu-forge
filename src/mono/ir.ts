/** Setu compiler — the monomorphisation IR (WP-055, PASS-019).
 *
 * PASS-019 instantiates generic functions and types for each concrete type argument. This module
 * is the *small representation* the pass works over: a generic declaration (a function or a
 * struct, with its type parameters), the instantiation requests that name a declaration and its
 * concrete type arguments, and the impl facts a bound check needs.
 *
 * Why a representation of its own, and not the AST or the HIR:
 *
 *   - the source language has no explicit instantiation syntax at a call site — GRAM-007 gives
 *     `generic` to declarations only, and `call = expr '(' [arg {',' arg}] ')'` (grammar/setu.ebnf)
 *     carries no type arguments — so an instantiation request is not something a parser can
 *     produce; it is what inference works out, and the type checker (PASS-010) does not record
 *     one today;
 *   - the HIR (`src/hir/hir.ts`) carries `generics` on `HirFunction`/`HirStruct`/`HirEnum`, but
 *     its `call` node has no type-argument slot, and no pass yet produces the typed view a
 *     monomorphiser would read;
 *   - PASS-019 names verified SIR as its input, and `src/sir/instructions.ts` has no opcode or
 *     operand that names an instantiation.
 *
 * So the pass takes the declarations and the requests as data (`MonoProgram`) and hands back
 * concrete copies. The types are the compiler's own (`src/types/types.ts`), so a type argument is
 * the same value the type checker produced; a generic parameter of a declaration is the rigid
 * parameter `Type` (`param("T")`) the type system already has (LANG-017).
 *
 * Everything here is plain immutable data. Every function is pure and returns a new value; no
 * function mutates its arguments.
 *
 * Plan: PASS-019 (monomorphiser), GRAM-007 (generic grammar), LANG-017 (generics), WP-055.
 */

import type { Span } from "../frontend/token.js";
import type { Type } from "../types/types.js";

/** The span a node carries when the caller has none: an empty range at offset 0. */
export const ZERO_SPAN: Span = Object.freeze({ start: 0, end: 0 });

// ---- declarations --------------------------------------------------------------------------

/** One type parameter of a generic declaration: its name and its bound.
 *
 * GRAM-007: "Bounds are traits separated by +". The bound is kept as written — `"Eq"`, or
 * `"Eq + Ord"` — and the pass splits it on `+` when it checks an argument. `null` is a parameter
 * with no bound (the shape `GenericParam.bound` has in the AST, `src/frontend/ast.ts`). */
export interface MonoTypeParam {
  readonly name: string;
  readonly bound: string | null;
}

/** One parameter of a generic function: its name and its declared type, which may name a type
 *  parameter of the function. */
export interface MonoParam {
  readonly name: string;
  readonly type: Type;
}

/** One field of a generic struct: its name and its declared type, which may name a type
 *  parameter of the struct. */
export interface MonoField {
  readonly name: string;
  readonly type: Type;
}

/** A generic function: `fn id[T](x: T) -> T { x }`. */
export interface MonoGenericFunction {
  readonly name: string;
  readonly typeParams: readonly MonoTypeParam[];
  readonly params: readonly MonoParam[];
  readonly result: Type;
  readonly body: MonoTerm;
  /** Where the declaration is written; a diagnostic about the declaration points here. */
  readonly span: Span;
}

/** A generic struct: `struct Box[T] { value: T }`. */
export interface MonoGenericStruct {
  readonly name: string;
  readonly typeParams: readonly MonoTypeParam[];
  readonly fields: readonly MonoField[];
  readonly span: Span;
}

/** One `impl Trait for Type` fact. The bound check (PASS-019's "missing trait impl") reads
 *  these: `trait` is the trait name and `type` the name an impl is matched by (a primitive's
 *  name, a struct's name, `list`, `Option` — the mapping `monoTypeName` in `mangle.ts`). */
export interface MonoImpl {
  readonly trait: string;
  readonly type: string;
}

// ---- the term language of a generic body -----------------------------------------------------

/** A variable reference: a parameter or a `let`-bound name. */
export interface MonoVar {
  readonly kind: "var";
  readonly name: string;
}

/** A literal, with its source spelling (`1`, `"hi"`) and its type. The type may name a type
 *  parameter, so the pass substitutes it. */
export interface MonoLit {
  readonly kind: "lit";
  readonly value: string;
  readonly type: Type;
}

/** `let name: type = value; body`. */
export interface MonoLet {
  readonly kind: "let";
  readonly name: string;
  readonly type: Type;
  readonly value: MonoTerm;
  readonly body: MonoTerm;
}

/** A call: `callee[typeArgs](args)`. `callee` is the declaration's name in a generic body and
 *  the mangled name in a concrete copy. `typeArgs` is empty for a call to a non-generic
 *  function. The concrete copy keeps the type arguments: `docs/setu-plan/01-language/reference/
 *  generic-type.md` says "the IR keeps the type arguments for diagnostics". */
export interface MonoCall {
  readonly kind: "call";
  readonly callee: string;
  readonly typeArgs: readonly Type[];
  readonly args: readonly MonoTerm[];
  readonly span: Span;
}

/** One field initialiser of a struct construction. */
export interface MonoFieldValue {
  readonly name: string;
  readonly value: MonoTerm;
}

/** A struct construction: `Box[int] { value: x }`. */
export interface MonoStructNew {
  readonly kind: "structNew";
  readonly name: string;
  readonly typeArgs: readonly Type[];
  readonly fields: readonly MonoFieldValue[];
  readonly span: Span;
}

/** A term of a generic body, or of a concrete copy. */
export type MonoTerm = MonoVar | MonoLit | MonoLet | MonoCall | MonoStructNew;

/** Every term kind, in the order of the `MonoTerm` union. */
export const MONO_TERM_KINDS: readonly MonoTerm["kind"][] = Object.freeze([
  "var",
  "lit",
  "let",
  "call",
  "structNew",
] as const);

// ---- instantiation requests and the program --------------------------------------------------

/** What a request asks for: a generic function, or a generic struct. */
export type InstantiationKind = "function" | "struct";

/** One instantiation request: "give me a concrete copy of `callee` for these type arguments".
 *
 * `kind` says which namespace the name is looked up in — a function and a struct may share a
 * name, and the request is the one place that says which one is meant. `span` is where the
 * request is written (a call site, a type use, or the declaration a root request comes from),
 * and is the span of any diagnostic the request produces. */
export interface InstantiationRequest {
  readonly kind: InstantiationKind;
  readonly callee: string;
  readonly typeArgs: readonly Type[];
  readonly span: Span;
}

/** The whole input of the pass: the generic declarations, the impl facts, and the requests the
 *  program makes. A declaration the program never requests is never instantiated. */
export interface MonoProgram {
  readonly functions: readonly MonoGenericFunction[];
  readonly structs: readonly MonoGenericStruct[];
  readonly impls: readonly MonoImpl[];
  readonly requests: readonly InstantiationRequest[];
}

// ---- constructors ----------------------------------------------------------------------------

/** A type parameter, with its bound (GRAM-007) or `null` when it has none. */
export function typeParam(name: string, bound: string | null = null): MonoTypeParam {
  return { name, bound };
}

/** A function parameter. */
export function monoParam(name: string, type: Type): MonoParam {
  return { name, type };
}

/** A struct field. */
export function monoField(name: string, type: Type): MonoField {
  return { name, type };
}

/** A variable reference. */
export function varTerm(name: string): MonoVar {
  return { kind: "var", name };
}

/** A literal with its type. */
export function litTerm(value: string, type: Type): MonoLit {
  return { kind: "lit", value, type };
}

/** `let name: type = value; body`. */
export function letTerm(name: string, type: Type, value: MonoTerm, body: MonoTerm): MonoLet {
  return { kind: "let", name, type, value, body };
}

/** A call, with the span of the call site. */
export function callTerm(
  callee: string,
  typeArgs: readonly Type[],
  args: readonly MonoTerm[],
  span: Span = ZERO_SPAN,
): MonoCall {
  return { kind: "call", callee, typeArgs, args, span };
}

/** One field initialiser of a struct construction. */
export function fieldValue(name: string, value: MonoTerm): MonoFieldValue {
  return { name, value };
}

/** A struct construction, with the span of the construction site. */
export function structNewTerm(
  name: string,
  typeArgs: readonly Type[],
  fields: readonly MonoFieldValue[],
  span: Span = ZERO_SPAN,
): MonoStructNew {
  return { kind: "structNew", name, typeArgs, fields, span };
}

/** An instantiation request, with the span of the site that makes it. */
export function instantiationRequest(
  kind: InstantiationKind,
  callee: string,
  typeArgs: readonly Type[],
  span: Span = ZERO_SPAN,
): InstantiationRequest {
  return { kind, callee, typeArgs, span };
}

/** A program. Every list defaults to empty, so a test states only what its case needs. */
export function monoProgram(spec: Partial<MonoProgram> = {}): MonoProgram {
  return {
    functions: spec.functions ?? [],
    structs: spec.structs ?? [],
    impls: spec.impls ?? [],
    requests: spec.requests ?? [],
  };
}

/** Visit every term of `term`, the term itself first, then its children in source order. */
export function walkTerm(term: MonoTerm, visit: (term: MonoTerm) => void): void {
  visit(term);
  switch (term.kind) {
    case "var":
    case "lit":
      return;
    case "let":
      walkTerm(term.value, visit);
      walkTerm(term.body, visit);
      return;
    case "call":
      for (const arg of term.args) walkTerm(arg, visit);
      return;
    case "structNew":
      for (const field of term.fields) walkTerm(field.value, visit);
      return;
  }
}
