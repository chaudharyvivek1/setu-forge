/** Setu compiler — the trait and impl table (WP-015, LANG-025, LANG-026, GRAM-007).
 *
 * A trait is a set of method signatures a type may implement (LANG-025); an impl block supplies
 * those methods for one type; a bound `T: Ord` requires a type argument to implement a trait
 * (LANG-026). Trait resolution needs one fact about the program before it can answer anything:
 * which traits exist, which methods each one declares, and which impl blocks implement which
 * trait for which type. That is what this module collects from the AST, and nothing else: the
 * table holds the *written* signature of each method as text (parameter names and types, and
 * the return type — audit finding B-03), reports no diagnostic and makes no judgement. It
 * resolves nothing: a type is the spelling the file uses, not a `SType`.
 *
 * The table is keyed the way the plan's diagnostics name it: a trait by its name, an impl by
 * the pair (trait name, type name). `implsFor(trait, type)` is the lookup the resolver makes;
 * `traitsFor(type)` and `typesFor(trait)` are the same index read the other way round. Every
 * list is in declaration order, so the same AST always gives the same table
 * (`renderTraitTable` is the text form of it, and the test compares that text).
 *
 * What the table records:
 *
 *   - `traits`: trait name → its generic parameters, its method signatures (name, span, the
 *     parameters with their written types, the return type) and the span of the declaration;
 *   - `impls`: one entry per `impl Trait for Type`, in declaration order, with the trait name,
 *     the type name, the methods the block declares (name, span, signature) and the spans of
 *     the block and of the `for` type;
 *   - `typeGenerics`: the generic parameters of every struct, enum and trait in the file, by
 *     name, so that a bound check can read `Box[T: Ord]` from the same table it resolves
 *     against (`genericsOf("Box")`).
 *
 * What it does not record, and why:
 *
 *   - an inherent impl (`impl Point { ... }`, no `for` type) is not a trait impl: its methods
 *     belong to the type, and `src/typecheck/env.ts` already puts them in the declaration
 *     environment. The table skips it;
 *   - an impl whose `for` type has no single name to match by — a union, a tuple or a function
 *     type — is skipped, because no type name can ever name it;
 *   - a type argument is matched by the type's head name, the way WP-012's bound check matches
 *     it (`src/typecheck/decls.ts`): `impl Ord for Box` covers `Box[int]`, `T?` is named
 *     `Option`, and `list[T]` is named `list`. The AST has no generic impl and no impl
 *     parameters, so a type name is the finest key the program offers;
 *   - a type alias is not resolved to the type it stands for: `impl Ord for P` where
 *     `type P = Point` records the impl for `P`, not for `Point` (see summary.md).
 *
 * Plan: PASS-010 (the type checker reads this table), LANG-025 (traits), LANG-026 (type
 * parameter bounds), GRAM-007 (generics), WP-015.
 */

import type {
  EnumDecl,
  GenericParam,
  ImplDecl,
  Param,
  SourceFile,
  StructDecl,
  TraitDecl,
  Type,
} from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { parse } from "../frontend/parser.js";
import type { Span } from "../frontend/token.js";

/** One parameter of a method signature: its name and its declared type as source-shaped text
 *  (`int`, `list[int]`, `Point?`), or `null` when the parameter declares no type. A declared
 *  function's parameter and a trait signature's always has one (E2007 otherwise); a lambda's
 *  may not, which is why the field is nullable. */
export interface TraitParamInfo {
  readonly name: string;
  readonly type: string | null;
}

/** One method of a trait, or of an impl block: its name, where it is written, and its signature —
 *  the parameters it declares, in order (the `self` receiver included when it is written), and
 *  its return type. The types are the *written* types as source-shaped text, not resolved
 *  `SType`s: the table reads the AST and nothing else, and `src/traits/resolve.ts` compares the
 *  text of a trait's signature with the text of the impl's (audit finding B-03). */
export interface TraitMethodInfo {
  readonly name: string;
  readonly span: Span;
  readonly params: readonly TraitParamInfo[];
  readonly returnType: string;
}

/** One generic parameter of a declaration: its name and the trait it is bound to, if any
 *  (`T: Ord` → `{ name: "T", bound: "Ord" }`; `T` → `{ name: "T", bound: null }`). The AST's
 *  `GenericParam` carries one bound, not a list (GRAM-007). */
export interface TraitGenericInfo {
  readonly name: string;
  readonly bound: string | null;
}

/** One trait declaration: its name, its generic parameters, the methods it requires (each with
 *  its signature) and where it is written. */
export interface TraitInfo {
  readonly name: string;
  readonly generics: readonly TraitGenericInfo[];
  readonly methods: readonly TraitMethodInfo[];
  readonly span: Span;
}

/** One `impl Trait for Type` block: the trait it implements, the type name it implements the
 *  trait for, the methods the block declares (each with its signature), and the spans of the
 *  block and of the `for` type. */
export interface ImplInfo {
  readonly trait: string;
  readonly target: string;
  readonly methods: readonly TraitMethodInfo[];
  readonly span: Span;
  readonly forSpan: Span;
}

/** A type argument as a bound check names it: the type's head name and the span it is written
 *  at. `T?` is named `Option`, `list[int]` is named `list`, `Box[int]` is named `Box`. */
export interface TypeArgument {
  readonly type: string;
  readonly span: Span;
}

/** The trait and impl facts of one file. Built once by `buildTraitTable`; pure. */
export interface TraitTable {
  /** Trait name → its declaration, in declaration order. */
  readonly traits: ReadonlyMap<string, TraitInfo>;
  /** Every `impl Trait for Type` block, in declaration order. */
  readonly impls: readonly ImplInfo[];
  /** Type name → its generic parameters (every struct, enum and trait in the file). */
  readonly typeGenerics: ReadonlyMap<string, readonly TraitGenericInfo[]>;
  /** The impl blocks that implement `trait` for `type`, in declaration order. Empty when the
   *  trait has no impl for that type, or when either name is unknown to the table. */
  implsFor(trait: string, type: string): readonly ImplInfo[];
  /** The trait names implemented for `type`, in the order their first impl is declared. */
  traitsFor(type: string): readonly string[];
  /** The type names `trait` is implemented for, in the order their first impl is declared. */
  typesFor(trait: string): readonly string[];
  /** The generic parameters of a declared type, or an empty list when the type declares none
   *  or is not in the table. */
  genericsOf(name: string): readonly TraitGenericInfo[];
}

/** The name a type is matched by when an impl is looked up: a named type's own name, a
 *  primitive's, `list`, `Option` — or `null` when the type has no single name (a union, a tuple
 *  or a function type), in which case no impl can be matched by name. */
export function typeNameOf(type: Type): string | null {
  switch (type.kind) {
    case "typeRef":
      return type.name;
    case "typeOptional":
      return "Option";
    case "typeUnion":
    case "fnType":
      return null;
  }
}

/** A type node as a bound check names it: its head name and its span, or `null` when the type
 *  has no single name. */
export function typeArgumentOf(node: Type): TypeArgument | null {
  const name = typeNameOf(node);
  return name === null ? null : { type: name, span: node.span };
}

/** The generic parameters of a declaration, in order. */
function genericsOf(params: readonly GenericParam[]): readonly TraitGenericInfo[] {
  return params.map((one) => ({ name: one.name, bound: one.bound }));
}

/** An AST type as source-shaped text: `int`, `list[int]`, `Point?`, `fn(int) -> bool`,
 *  `int | string`. The rendering `src/tasks/lower.ts:renderAstType` does, repeated here so the
 *  table stays a leaf that reads the AST and nothing else. */
export function typeText(type: Type): string {
  switch (type.kind) {
    case "typeRef":
      return type.args.length === 0
        ? type.name
        : `${type.name}[${type.args.map(typeText).join(", ")}]`;
    case "typeUnion":
      return `${typeText(type.left)} | ${typeText(type.right)}`;
    case "typeOptional":
      return `${typeText(type.inner)}?`;
    case "fnType":
      return `fn(${type.params.map(typeText).join(", ")}) -> ${typeText(type.result)}`;
  }
}

/** The parameters of a signature, in order, each with its written type. */
function paramInfos(params: readonly Param[]): readonly TraitParamInfo[] {
  return params.map((one) => ({
    name: one.name,
    type: one.type === null ? null : typeText(one.type),
  }));
}

function traitInfoOf(decl: TraitDecl): TraitInfo {
  return {
    name: decl.name,
    generics: genericsOf(decl.generics),
    methods: decl.signatures.map((one) => ({
      name: one.name,
      span: one.span,
      params: paramInfos(one.params),
      returnType: typeText(one.returnType),
    })),
    span: decl.span,
  };
}

/** The table entry of an impl block, or `null` for an impl the table does not record: an
 *  inherent impl (no `for` type) or an impl for a type with no single name to match by. */
function implInfoOf(decl: ImplDecl): ImplInfo | null {
  if (decl.forType === null) return null;
  const target = typeNameOf(decl.forType);
  if (target === null) return null;
  return {
    trait: decl.name,
    target,
    methods: decl.methods.map((one) => ({
      name: one.name,
      span: one.span,
      params: paramInfos(one.params),
      returnType: typeText(one.returnType),
    })),
    span: decl.span,
    forSpan: decl.forType.span,
  };
}

/** Collect the trait and impl table of a file. Pure: the same AST gives the same table. The
 *  table holds every trait and every trait impl the file declares, whether or not the program
 *  type checks: the resolver reads it to say what is missing. */
export function buildTraitTable(ast: SourceFile): TraitTable {
  const traits = new Map<string, TraitInfo>();
  const impls: ImplInfo[] = [];
  const typeGenerics = new Map<string, readonly TraitGenericInfo[]>();

  for (const item of ast.items) {
    switch (item.kind) {
      case "traitDecl": {
        const decl: TraitDecl = item;
        traits.set(decl.name, traitInfoOf(decl));
        typeGenerics.set(decl.name, genericsOf(decl.generics));
        break;
      }
      case "structDecl": {
        const decl: StructDecl = item;
        typeGenerics.set(decl.name, genericsOf(decl.generics));
        break;
      }
      case "enumDecl": {
        const decl: EnumDecl = item;
        typeGenerics.set(decl.name, genericsOf(decl.generics));
        break;
      }
      case "implDecl": {
        const impl = implInfoOf(item);
        if (impl !== null) impls.push(impl);
        break;
      }
      default:
        break;
    }
  }

  // The (trait, type) index, built once in declaration order: `implsFor` is a lookup, not a scan.
  const byTrait = new Map<string, Map<string, ImplInfo[]>>();
  for (const impl of impls) {
    let forTrait = byTrait.get(impl.trait);
    if (forTrait === undefined) {
      forTrait = new Map<string, ImplInfo[]>();
      byTrait.set(impl.trait, forTrait);
    }
    const list = forTrait.get(impl.target);
    if (list === undefined) forTrait.set(impl.target, [impl]);
    else list.push(impl);
  }

  const traitsFor = new Map<string, string[]>();
  const typesFor = new Map<string, string[]>();
  for (const impl of impls) {
    const forType = traitsFor.get(impl.target);
    if (forType === undefined) traitsFor.set(impl.target, [impl.trait]);
    else if (!forType.includes(impl.trait)) forType.push(impl.trait);
    const forTrait = typesFor.get(impl.trait);
    if (forTrait === undefined) typesFor.set(impl.trait, [impl.target]);
    else if (!forTrait.includes(impl.target)) forTrait.push(impl.target);
  }

  const empty: readonly TraitGenericInfo[] = [];
  return {
    traits,
    impls,
    typeGenerics,
    implsFor(trait: string, type: string): readonly ImplInfo[] {
      return byTrait.get(trait)?.get(type) ?? [];
    },
    traitsFor(type: string): readonly string[] {
      return traitsFor.get(type) ?? [];
    },
    typesFor(trait: string): readonly string[] {
      return typesFor.get(trait) ?? [];
    },
    genericsOf(name: string): readonly TraitGenericInfo[] {
      return typeGenerics.get(name) ?? empty;
    },
  };
}

/** The trait and impl table of a source text: lex, parse, lower, then build the table. The
 *  front end's diagnostics are not read here; a file that does not parse gives whatever table
 *  the AST it produced describes. */
export function traitTableOfSource(source: string): TraitTable {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  return buildTraitTable(lowered.ast);
}

/** The table as text, one line per trait and then one line per impl, in declaration order:
 *
 *     trait Ord { cmp, lt }
 *     impl Ord for Point { cmp, lt }
 *
 *  A trait with no method is `trait Marker {}`. The text names the methods only — the signatures
 *  are compared by `src/traits/resolve.ts`, not rendered here. Two tables that render the same
 *  text have the same traits, impls and method names in the same order. */
export function renderTraitTable(table: TraitTable): string {
  const lines: string[] = [];
  const methods = (list: readonly TraitMethodInfo[]): string =>
    list.length === 0 ? "{}" : `{ ${list.map((one) => one.name).join(", ")} }`;
  for (const trait of table.traits.values()) {
    lines.push(`trait ${trait.name} ${methods(trait.methods)}`);
  }
  for (const impl of table.impls) {
    lines.push(`impl ${impl.trait} for ${impl.target} ${methods(impl.methods)}`);
  }
  return lines.join("\n");
}
