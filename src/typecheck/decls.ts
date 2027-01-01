/** Setu compiler — the type checker for declarations and generics (WP-012, PASS-010).
 *
 * WP-011 checks what an expression means. This pass checks the declarations around it: a
 * function's signature, a struct's fields, an enum's variants, a trait and an impl, a type
 * alias, a `const`, and every generic parameter list and generic instantiation in the file.
 *
 * What is checked:
 *
 *   - a generic parameter list: a name that repeats is E3016;
 *   - a type reference, wherever it appears in a declaration (a parameter, a return type, a
 *     field, a variant payload, a trait signature, an impl's `for` type, an alias, a type
 *     argument):
 *       - a generic type used with the wrong number of type arguments is E4010 — a declared
 *         struct, enum or trait by its own parameter count, a primitive or a type parameter
 *         with any argument at all, and the standard generic types by the arity the reference
 *         gives them (`Option[T]`, `list[T]`, `map[K, V]`, `Result[T, E]`, `set[T]`,
 *         `queue[T]`, `deque[T]`, LANG-013, LANG-102);
 *       - a type argument that does not satisfy the bound of the parameter it fills is E4011
 *         (LANG-026, GRAM-007). A type argument satisfies a bound `Trait` when it is a rigid
 *         parameter whose own bound is that trait, or when the file declares
 *         `impl Trait for ThatType`. Impls are matched by the type's name, so `impl Ord for Box`
 *         also covers `Box[int]` (the AST has no generic impl, see summary.md);
 *   - a generic type that contains itself with the same type arguments, by value, is E4024;
 *   - a struct with two fields of one name is E3013; an enum with two cases of one name is
 *     E3015;
 *   - a function's effect clause: a name outside the standard effects the reference pages list
 *     (`io`, `net`, `fs`, `db`, `time`, `random`, `async`) is E2033 (GRAM-008: an unknown
 *     effect name is reported at the declaration);
 *   - a `const` whose initialiser is `none` is E4012: a `const` has no annotation, so there is
 *     nothing that could give `none` a type (LANG-020, LANG-016).
 *
 * What is not in this work package: the bodies (WP-011), flow analysis, and the checks a
 * declaration needs beyond its types — whether an impl supplies every trait method, whether a
 * bound names a trait rather than a struct, and the type of a `const`'s initialiser, which the
 * expression pass computes. See summary.md for the list.
 *
 * `checkDeclarations(ast, resolution)` is the pass; `typeCheckDeclsSource(source)` runs the
 * front end and the pass over a source text; `typeCheckProgram(source)` runs this pass and the
 * expression pass (WP-011) over one resolution and merges what they report. The pass is a pure
 * function of its input, and the diagnostics come out in the same order every run
 * (`compareTypeCheckDiagnostics`).
 *
 * Plan: PASS-010, GRAM-007 (generics), GRAM-008 (effects), LANG-013 (collection types), LANG-015
 * (primitive types), LANG-016 (local inference), LANG-017 (named and generic types), LANG-020
 * (optional types), LANG-025 (traits), LANG-026 (type parameter bounds), LANG-102 (prelude),
 * WP-012.
 */

import type {
  AgentDecl,
  ConstDecl,
  EnumDecl,
  Expr,
  FnDecl,
  FnSig,
  GenericParam,
  ImplDecl,
  Item,
  Param,
  SourceFile,
  StructDecl,
  TaskDecl,
  TraitDecl,
  Type,
  TypeAlias,
  TypeRef,
} from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import {
  bindingAt,
  resolveNames,
  type ResolveOptions,
  type ResolveResult,
} from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolId } from "../frontend/symbols.js";
import type { Span } from "../frontend/token.js";
import {
  createVarSupply,
  fnOf,
  freshVar,
  isPrimitiveName,
  named,
  param,
  renderType,
  type Type as SType,
  type VarSupply,
} from "../types/types.js";
import { checkExpressions, type SourceCheckResult, type TypeCheckResult } from "./check.js";
import {
  compareTypeCheckDiagnostics,
  typeCheckDiagnostic,
  type TypeCheckDiagnostic,
  type TypeCheckDiagnosticCode,
} from "./diagnostics.js";
import { buildDeclEnv, typeFromAst, type DeclEnv, type FnSignature } from "./env.js";
import { makeTypedView, type TypedEntry, type TypedView } from "./view.js";

/** The arity of the generic types the language defines or the prelude imports (LANG-013,
 *  LANG-102, LANG-020). A name outside this table is looked up among the file's declarations. */
export const STANDARD_TYPE_ARITY: ReadonlyMap<string, number> = new Map<string, number>([
  ["Option", 1],
  ["list", 1],
  ["map", 2],
  ["Result", 2],
  ["set", 1],
  ["queue", 1],
  ["deque", 1],
  ["atomic", 1],
]);

/** The standard effects the reference pages name (LANG-078 io, LANG-079 net, LANG-080 fs,
 *  LANG-081 db, LANG-082 time, LANG-083 random, LANG-084 async). An effect clause naming
 *  anything else is E2033: the AST has no `effect` declaration yet, so the standard set is the
 *  only set a declaration can be checked against. */
export const STANDARD_EFFECTS: readonly string[] = Object.freeze([
  "io",
  "net",
  "fs",
  "db",
  "time",
  "random",
  "async",
] as const);

const KNOWN_EFFECTS: ReadonlySet<string> = new Set<string>(STANDARD_EFFECTS);

const NO_GENERICS: ReadonlyMap<string, GenericParam> = new Map<string, GenericParam>();

// ---- the declaration table --------------------------------------------------------------------

/** One generic parameter of a declaration: its name and the trait it is bound to, if any. */
export interface GenericDecl {
  readonly name: string;
  readonly bound: string | null;
  readonly span: Span;
}

/** One field of a struct: its name, its type and where it was written. */
export interface DeclField {
  readonly name: string;
  readonly type: SType;
  readonly span: Span;
}

/** One case of an enum: its name and the types of its payload, in order. */
export interface DeclVariant {
  readonly name: string;
  readonly payload: readonly SType[];
  readonly span: Span;
}

/** A method: a function inside an impl, or a signature inside a trait. */
export interface DeclMethod {
  readonly name: string;
  readonly signature: FnSignature;
  /** The effect names of the method's `effect[...]` clause; empty when it has none. */
  readonly effects: readonly string[];
  readonly span: Span;
}

/** A struct declaration: its generic parameters and its fields, in declaration order. */
export interface DeclStruct {
  readonly name: string;
  readonly generics: readonly GenericDecl[];
  readonly fields: readonly DeclField[];
  readonly span: Span;
}

/** An enum declaration: its generic parameters and its cases, in declaration order. */
export interface DeclEnum {
  readonly name: string;
  readonly generics: readonly GenericDecl[];
  readonly variants: readonly DeclVariant[];
  readonly span: Span;
}

/** A trait declaration: its generic parameters and the signatures it requires. */
export interface DeclTrait {
  readonly name: string;
  readonly generics: readonly GenericDecl[];
  readonly methods: readonly DeclMethod[];
  readonly span: Span;
}

/** An impl declaration. `trait` is the name before `for` (`null` for an inherent impl) and
 *  `target` the type it is for — the name after `for`, or the impl's own name when there is
 *  no `for`; `null` when the target is not a named type. */
export interface DeclImpl {
  readonly trait: string | null;
  readonly target: string | null;
  readonly methods: readonly DeclMethod[];
  readonly span: Span;
}

/** A function declaration (`fn` or `task`): its signature, its generic parameters and its
 *  effect clause. */
export interface DeclFn {
  readonly name: string;
  readonly signature: FnSignature;
  readonly generics: readonly GenericDecl[];
  readonly effects: readonly string[];
  readonly span: Span;
}

/** A type alias: the name and the type it stands for. */
export interface DeclAlias {
  readonly name: string;
  readonly type: SType;
  readonly span: Span;
}

/** A `const` declaration. Its type is the initialiser's, which the expression pass computes
 *  (WP-011), so the table records the declaration alone. */
export interface DeclConst {
  readonly name: string;
  readonly span: Span;
}

/** Every declaration fact of one file, in declaration order. Built once by `buildDeclTable`. */
export interface DeclTable {
  readonly structs: ReadonlyMap<string, DeclStruct>;
  readonly enums: ReadonlyMap<string, DeclEnum>;
  readonly traits: ReadonlyMap<string, DeclTrait>;
  readonly impls: readonly DeclImpl[];
  readonly aliases: ReadonlyMap<string, DeclAlias>;
  readonly fns: ReadonlyMap<string, DeclFn>;
  readonly consts: ReadonlyMap<string, DeclConst>;
}

/** The name an `impl Trait for Type` implements the trait for: the type's head name — a
 *  primitive's, a declared type's, `list`'s or `Option`'s — or `null` when the type has no
 *  single name to match an impl by (a union, a tuple or a function type). */
function implTargetName(type: SType): string | null {
  switch (type.kind) {
    case "named":
      return type.name;
    case "prim":
      return type.name;
    case "list":
      return "list";
    case "optional":
      return "Option";
    case "param":
      return type.name;
    default:
      return null;
  }
}

/** The generic parameters of a declaration, in order. */
function genericsOf(params: readonly GenericParam[]): readonly GenericDecl[] {
  return params.map((one) => ({ name: one.name, bound: one.bound, span: one.span }));
}

/** The signature of a function-like declaration, from its parts.
 *
 * The same reading `env.signatureOf` makes for a `fn` or a `task`, with the parts passed in so
 * that a trait's signature (`FnSig`, which is not a declaration with a body) gets the same
 * treatment: a parameter with no annotation becomes a fresh variable, and each generic
 * parameter of the declaration is a rigid type parameter `T`. */
function signatureOfParts(
  params: readonly Param[],
  returnType: Type,
  generics: readonly string[],
  env: DeclEnv,
  supply: VarSupply,
): FnSignature {
  const names = new Set(generics);
  const paramTypes = params.map((one: Param) =>
    one.type === null ? freshVar(supply, one.name) : typeFromAst(one.type, env, names),
  );
  const result = typeFromAst(returnType, env, names);
  return { type: fnOf(paramTypes, result), paramTypes, returnType: result, generics };
}

/** Collect the declaration table of a file. Pure: the same AST and environment give the same
 *  table. The table holds every declaration the file makes, whether or not it type checks —
 *  the checker reads it while it checks, so a declaration that is wrong still has a shape. */
export function buildDeclTable(ast: SourceFile, env: DeclEnv): DeclTable {
  const structs = new Map<string, DeclStruct>();
  const enums = new Map<string, DeclEnum>();
  const traits = new Map<string, DeclTrait>();
  const impls: DeclImpl[] = [];
  const aliases = new Map<string, DeclAlias>();
  const fns = new Map<string, DeclFn>();
  const consts = new Map<string, DeclConst>();

  const methodOf = (method: FnDecl): DeclMethod => {
    const generics = method.generics.map((one) => one.name);
    return {
      name: method.name,
      signature: signatureOfParts(method.params, method.returnType, generics, env, env.supply),
      effects: method.effects,
      span: method.span,
    };
  };

  for (const item of ast.items) {
    switch (item.kind) {
      case "structDecl":
        structs.set(item.name, {
          name: item.name,
          generics: genericsOf(item.generics),
          fields: item.fields.map((field) => ({
            name: field.name,
            type: typeFromAst(field.type, env, new Set(item.generics.map((one) => one.name))),
            span: field.span,
          })),
          span: item.span,
        });
        break;
      case "enumDecl": {
        const names = new Set(item.generics.map((one) => one.name));
        enums.set(item.name, {
          name: item.name,
          generics: genericsOf(item.generics),
          variants: item.variants.map((variant) => ({
            name: variant.name,
            payload: variant.payload.map((one) => typeFromAst(one, env, names)),
            span: variant.span,
          })),
          span: item.span,
        });
        break;
      }
      case "traitDecl": {
        const names = item.generics.map((one) => one.name);
        traits.set(item.name, {
          name: item.name,
          generics: genericsOf(item.generics),
          methods: item.signatures.map((signature: FnSig) => ({
            name: signature.name,
            signature: signatureOfParts(
              signature.params,
              signature.returnType,
              names,
              env,
              env.supply,
            ),
            effects: signature.effects,
            span: signature.span,
          })),
          span: item.span,
        });
        break;
      }
      case "implDecl": {
        const trait = item.forType === null ? null : item.name;
        const target =
          item.forType === null ? item.name : implTargetName(typeFromAst(item.forType, env));
        impls.push({ trait, target, methods: item.methods.map(methodOf), span: item.span });
        break;
      }
      case "typeAlias":
        aliases.set(item.name, {
          name: item.name,
          type: typeFromAst(item.type, env),
          span: item.span,
        });
        break;
      case "fnDecl":
        fns.set(item.name, {
          name: item.name,
          signature: signatureOfParts(
            item.params,
            item.returnType,
            item.generics.map((one) => one.name),
            env,
            env.supply,
          ),
          generics: genericsOf(item.generics),
          effects: item.effects,
          span: item.span,
        });
        break;
      case "agentDecl":
        for (const member of item.items) {
          if (member.kind === "fnDecl") {
            fns.set(member.name, {
              name: member.name,
              signature: signatureOfParts(
                member.params,
                member.returnType,
                member.generics.map((one) => one.name),
                env,
                env.supply,
              ),
              generics: genericsOf(member.generics),
              effects: member.effects,
              span: member.span,
            });
          } else if (member.kind === "taskDecl") {
            fns.set(member.name, {
              name: member.name,
              signature: signatureOfParts(member.params, member.returnType, [], env, env.supply),
              generics: [],
              effects: [],
              span: member.span,
            });
          }
        }
        break;
      case "constDecl": {
        consts.set(item.name, { name: item.name, span: item.span });
        break;
      }
      default:
        break;
    }
  }

  return { structs, enums, traits, impls, aliases, fns, consts };
}

// ---- the pass ---------------------------------------------------------------------------------

/** The result of the declaration check: the type check result plus the declaration table. */
export interface DeclarationCheckResult extends TypeCheckResult {
  /** Every declaration the file makes, with its signature and its generic parameters. */
  readonly decls: DeclTable;
}

/** The declaration check over a source text: the front end, then the pass. */
export interface DeclarationSourceCheckResult extends SourceCheckResult {
  readonly decls: DeclTable;
}

/** The result of both type-checking passes over one file: the declarations (WP-012) and the
 *  expressions (WP-011), merged. */
export interface ProgramCheckResult extends SourceCheckResult {
  readonly decls: DeclTable;
  /** What the declaration pass alone reported. */
  readonly declarationDiagnostics: readonly TypeCheckDiagnostic[];
  /** What the expression pass alone reported. */
  readonly expressionDiagnostics: readonly TypeCheckDiagnostic[];
}

/** True when a type declaration has the shape `Name[params]` in the source and `node` names the
 *  declaration with its own parameters, in order: the instantiation makes no progress. */
function isSelfInstantiation(
  node: TypeRef,
  name: string,
  paramNames: readonly string[],
): boolean {
  if (node.name !== name) return false;
  if (node.args.length !== paramNames.length) return false;
  return node.args.every((arg, index) => {
    const expected = paramNames[index];
    if (expected === undefined) return false;
    return arg.kind === "typeRef" && arg.name === expected && arg.args.length === 0;
  });
}

/** The declaration checker of one file. One instance per call; it holds the maps it fills. */
class DeclarationChecker {
  private readonly env: DeclEnv;
  private readonly table: DeclTable;
  private readonly symbolTypes = new Map<SymbolId, SType>();
  private readonly entries: TypedEntry[] = [];
  private readonly diagnostics: TypeCheckDiagnostic[] = [];
  private readonly supply: VarSupply;

  constructor(
    private readonly ast: SourceFile,
    private readonly resolution: ResolveResult,
    supply: VarSupply,
  ) {
    this.supply = supply;
    this.env = buildDeclEnv(ast, supply);
    this.table = buildDeclTable(ast, this.env);
  }

  run(): DeclarationCheckResult {
    for (const item of this.ast.items) this.checkItem(item);
    this.diagnostics.sort(compareTypeCheckDiagnostics);
    return {
      ast: this.ast,
      types: makeTypedView(this.entries),
      symbolTypes: new Map(this.symbolTypes),
      diagnostics: this.diagnostics,
      decls: this.table,
    };
  }

  // ---- bookkeeping ---------------------------------------------------------------------------

  private record(node: { readonly span: Span; readonly kind: TypedEntry["kind"] }, type: SType): void {
    this.entries.push({ span: node.span, kind: node.kind, type });
  }

  private bindSymbolAt(span: Span, type: SType): void {
    const binding = bindingAt(this.resolution, span);
    if (binding !== null) this.symbolTypes.set(binding.symbol, type);
  }

  private report(code: TypeCheckDiagnosticCode, span: Span, detail: string): void {
    this.diagnostics.push(typeCheckDiagnostic(code, span, detail));
  }

  // ---- items ---------------------------------------------------------------------------------

  private checkItem(item: Item): void {
    switch (item.kind) {
      case "fnDecl":
        this.checkFn(item);
        break;
      case "structDecl":
        this.checkStruct(item);
        break;
      case "enumDecl":
        this.checkEnum(item);
        break;
      case "traitDecl":
        this.checkTrait(item);
        break;
      case "implDecl":
        this.checkImpl(item);
        break;
      case "typeAlias":
        this.checkAlias(item);
        break;
      case "constDecl":
        this.checkConst(item);
        break;
      case "agentDecl":
        this.checkAgent(item);
        break;
      default:
        // A statement, an import, a module declaration or a macro: nothing at this level.
        break;
    }
  }

  /** The generic parameter list of a declaration: each parameter is recorded with its rigid
   *  type, and a name that repeats is E3016 (a type parameter list repeats a name). The map is
   *  the scope the declaration's type nodes are read in. */
  private checkGenerics(params: readonly GenericParam[]): ReadonlyMap<string, GenericParam> {
    const scope = new Map<string, GenericParam>();
    for (const generic of params) {
      if (scope.has(generic.name)) {
        this.report(
          "E3016",
          generic.span,
          `\`${generic.name}\` is declared twice in this type parameter list.`,
        );
        continue;
      }
      scope.set(generic.name, generic);
      this.record(generic, param(generic.name));
    }
    return scope;
  }

  // ---- function signatures -------------------------------------------------------------------

  private checkFn(decl: FnDecl | TaskDecl): void {
    const generics: readonly GenericParam[] = decl.kind === "fnDecl" ? decl.generics : [];
    const scope = this.checkGenerics(generics);
    const signature = signatureOfParts(
      decl.params,
      decl.returnType,
      generics.map((one) => one.name),
      this.env,
      this.supply,
    );
    this.bindSymbolAt(decl.span, signature.type);
    this.record(decl, signature.type);
    decl.params.forEach((one, index) => {
      const type = signature.paramTypes[index];
      if (type !== undefined) {
        this.record(one, type);
        this.bindSymbolAt(one.span, type);
      }
      if (one.type !== null) this.checkTypeNode(one.type, scope);
    });
    this.checkTypeNode(decl.returnType, scope);
    if (decl.kind === "fnDecl") this.checkEffects(decl.effects, decl.span);
  }

  /** A function's effect clause: every name must be one of the standard effects (GRAM-008: an
   *  unknown effect name is reported at the declaration). The AST carries no span for a name in
   *  the clause, so the diagnostic points at the declaration. */
  private checkEffects(effects: readonly string[], span: Span): void {
    for (const effect of effects) {
      if (KNOWN_EFFECTS.has(effect)) continue;
      this.report("E2033", span, `\`${effect}\` is not a known effect.`);
    }
  }

  // ---- structs, enums, traits, impls, aliases, consts ----------------------------------------

  private checkStruct(decl: StructDecl): void {
    const scope = this.checkGenerics(decl.generics);
    const type = named(decl.name, decl.generics.map((one) => param(one.name)));
    this.bindSymbolAt(decl.span, type);
    this.record(decl, type);
    const seen = new Set<string>();
    for (const field of decl.fields) {
      if (seen.has(field.name)) {
        this.report("E3013", field.span, `\`${decl.name}\` already has a field \`${field.name}\`.`);
      } else {
        seen.add(field.name);
      }
      const fieldType = typeFromAst(field.type, this.env, new Set(scope.keys()));
      this.record(field, fieldType);
      this.bindSymbolAt(field.span, fieldType);
      this.checkTypeNode(field.type, scope);
    }
    this.checkSelfInstantiation(decl.name, decl.generics, decl.fields.map((one) => one.type));
  }

  private checkEnum(decl: EnumDecl): void {
    const scope = this.checkGenerics(decl.generics);
    const type = named(decl.name, decl.generics.map((one) => param(one.name)));
    this.bindSymbolAt(decl.span, type);
    this.record(decl, type);
    const seen = new Set<string>();
    for (const variant of decl.variants) {
      if (seen.has(variant.name)) {
        this.report("E3015", variant.span, `\`${decl.name}\` already has a case \`${variant.name}\`.`);
      } else {
        seen.add(variant.name);
      }
      for (const payload of variant.payload) this.checkTypeNode(payload, scope);
    }
    this.checkSelfInstantiation(
      decl.name,
      decl.generics,
      decl.variants.flatMap((variant) => variant.payload),
    );
  }

  private checkTrait(decl: TraitDecl): void {
    const scope = this.checkGenerics(decl.generics);
    const type = named(decl.name, decl.generics.map((one) => param(one.name)));
    this.bindSymbolAt(decl.span, type);
    this.record(decl, type);
    for (const signature of decl.signatures) {
      for (const one of signature.params) {
        if (one.type !== null) this.checkTypeNode(one.type, scope);
      }
      this.checkTypeNode(signature.returnType, scope);
      this.checkEffects(signature.effects, signature.span);
    }
  }

  private checkImpl(decl: ImplDecl): void {
    if (decl.forType !== null) this.checkTypeNode(decl.forType, NO_GENERICS);
    for (const method of decl.methods) this.checkFn(method);
  }

  private checkAlias(decl: TypeAlias): void {
    this.record(decl, typeFromAst(decl.type, this.env));
    this.bindSymbolAt(decl.span, typeFromAst(decl.type, this.env));
    this.checkTypeNode(decl.type, NO_GENERICS);
  }

  /** `const NAME = value`: a `const` has no annotation, so a `none` initialiser has no type to
   *  take (E4012). Anything else is the expression pass's business (WP-011). */
  private checkConst(decl: ConstDecl): void {
    if (isNoneLiteral(decl.value)) {
      this.report(
        "E4012",
        decl.span,
        `\`${decl.name}\` has no type: \`none\` needs an annotation, and a const has none.`,
      );
    }
  }

  private checkAgent(decl: AgentDecl): void {
    for (const member of decl.items) {
      if (member.kind === "fnDecl" || member.kind === "taskDecl") this.checkFn(member);
    }
  }

  // ---- type references -----------------------------------------------------------------------

  /** Check one type node: the arity of every generic type it names, the bounds of the type
   *  arguments it supplies, and the same for the type nodes inside it. */
  private checkTypeNode(node: Type, scope: ReadonlyMap<string, GenericParam>): void {
    switch (node.kind) {
      case "typeRef":
        this.checkTypeRef(node, scope);
        return;
      case "typeUnion":
        this.checkTypeNode(node.left, scope);
        this.checkTypeNode(node.right, scope);
        return;
      case "typeOptional":
        this.checkTypeNode(node.inner, scope);
        return;
      case "fnType":
        for (const one of node.params) this.checkTypeNode(one, scope);
        this.checkTypeNode(node.result, scope);
        return;
    }
  }

  private checkTypeRef(ref: TypeRef, scope: ReadonlyMap<string, GenericParam>): void {
    const name = ref.name;
    const args = ref.args;
    for (const arg of args) this.checkTypeNode(arg, scope);

    // A type parameter of the declaration: rigid, and never generic itself.
    if (scope.has(name)) {
      if (args.length !== 0) this.reportArity(name, 0, args.length, ref.span);
      return;
    }
    // A primitive or `never`: no type arguments.
    if (name === "never" || isPrimitiveName(name)) {
      if (args.length !== 0) this.reportArity(name, 0, args.length, ref.span);
      return;
    }
    // A standard generic type, by the arity the reference gives it.
    const standard = STANDARD_TYPE_ARITY.get(name);
    if (standard !== undefined) {
      if (args.length !== standard) this.reportArity(name, standard, args.length, ref.span);
      return;
    }
    // A type this file declares: the arity is its parameter list, and each argument must
    // satisfy the bound of the parameter it fills (LANG-026).
    const declared =
      this.table.structs.get(name) ?? this.table.enums.get(name) ?? this.table.traits.get(name);
    if (declared !== undefined) {
      const arity = declared.generics.length;
      if (args.length !== arity) {
        this.reportArity(name, arity, args.length, ref.span);
        return;
      }
      declared.generics.forEach((generic, index) => {
        const bound = generic.bound;
        const arg = args[index];
        if (bound === null || arg === undefined) return;
        if (this.satisfiesBound(arg, bound, scope)) return;
        this.report(
          "E4011",
          arg.span,
          `\`${this.typeText(arg, scope)}\` does not implement \`${bound}\`.`,
        );
      });
      return;
    }
    // A type alias takes no type arguments (the AST's alias has no parameter list).
    if (this.table.aliases.has(name)) {
      if (args.length !== 0) this.reportArity(name, 0, args.length, ref.span);
      return;
    }
    // Any other name is not declared: PASS-006 reports E3001 for it, and this pass says nothing
    // more about it.
  }

  private reportArity(name: string, expected: number, found: number, span: Span): void {
    this.report("E4010", span, `\`${name}\` expects ${expected} type argument(s), found ${found}.`);
  }

  /** True when a type argument satisfies a bound.
   *
   * A rigid parameter satisfies the bound when its own bound is that trait (LANG-026). Any
   * other type satisfies it when the file declares `impl Trait for ThatType`; the impl is
   * matched by the type's name, so an `impl Ord for Box` also covers `Box[int]`. */
  private satisfiesBound(
    arg: Type,
    bound: string,
    scope: ReadonlyMap<string, GenericParam>,
  ): boolean {
    if (arg.kind !== "typeRef") return false;
    const declared = scope.get(arg.name);
    if (declared !== undefined) return declared.bound === bound;
    return this.table.impls.some((impl) => impl.trait === bound && impl.target === arg.name);
  }

  /** The type an AST type node stands for, as text, for a diagnostic's detail. */
  private typeText(node: Type, scope: ReadonlyMap<string, GenericParam>): string {
    return renderType(typeFromAst(node, this.env, new Set(scope.keys())));
  }

  /** A generic type that contains itself with the same type arguments, by value, never gets
   *  smaller: E4024. Only the direct case is reported — the type's own field or payload naming
   *  it with its own parameters in order — and only for a generic type. */
  private checkSelfInstantiation(
    name: string,
    generics: readonly GenericParam[],
    types: readonly Type[],
  ): void {
    if (generics.length === 0) return;
    const paramNames = generics.map((one) => one.name);
    const walk = (node: Type): void => {
      switch (node.kind) {
        case "typeRef": {
          // A standard generic type (`list`, `Option`, `map`, ...) is an indirection: a list of
          // `Box[T]` is finite, so the walk stops there.
          if (STANDARD_TYPE_ARITY.has(node.name)) return;
          if (isSelfInstantiation(node, name, paramNames)) {
            this.report(
              "E4024",
              node.span,
              `\`${name}[${paramNames.join(", ")}]\` contains \`${name}[${paramNames.join(", ")}]\` by value.`,
            );
          }
          for (const arg of node.args) walk(arg);
          return;
        }
        case "typeUnion":
          walk(node.left);
          walk(node.right);
          return;
        case "typeOptional":
          // `T?` is an indirection (LANG-020): `struct Node[T] { next: Node[T]? }` is finite.
          return;
        case "fnType":
          // A function type holds no value of the type: it is an indirection too.
          return;
      }
    };
    for (const type of types) walk(type);
  }
}

/** True when an expression is the `none` literal. */
function isNoneLiteral(expr: Expr): boolean {
  return expr.kind === "literal" && expr.literalKind === "none";
}

/** Check the declarations of a resolved file (WP-012, PASS-010).
 *
 * `ast` is the file and `resolution` the result of PASS-006 over it (`resolveNames`): the
 * bindings in `resolution` are what tells the checker which symbol a declaration names, so the
 * pass can bind the declaration's type to its symbol. Pass `resolution.ast` as `ast`.
 *
 * The result is the declaration table, the typed view of the declaration nodes, the symbol
 * types and the diagnostics. The pass reports a diagnostic and keeps checking: a wrong type
 * reference does not stop the rest of the declaration from being read.
 */
export function checkDeclarations(ast: SourceFile, resolution: ResolveResult): DeclarationCheckResult {
  return new DeclarationChecker(ast, resolution, createVarSupply()).run();
}

/** The whole front end plus the declaration check, for a source text: lex, parse, lower,
 *  resolve names, then check the declarations. The convenience entry point for a caller that
 *  has a file rather than an AST. */
export function typeCheckDeclsSource(
  source: string,
  options: ResolveOptions = {},
): DeclarationSourceCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = resolveNames(lowered.ast, options);
  const result = checkDeclarations(resolution.ast, resolution);
  return {
    ...result,
    resolution,
    frontendDiagnostics: [
      ...lexed.diagnostics,
      ...parsed.diagnostics,
      ...lowered.diagnostics,
      ...resolution.diagnostics,
    ],
  };
}

/** The whole front end plus both type-checking passes over one source text: the declarations
 *  (WP-012) and the expressions (WP-011). One resolution is shared by the two passes; the
 *  diagnostics are merged and sorted the way either pass sorts its own, the symbol types are
 *  merged with the expression pass's winning (it types the locals), and the typed view holds
 *  both passes' entries. `declarationDiagnostics` and `expressionDiagnostics` keep the two
 *  halves apart. */
export function typeCheckProgram(
  source: string,
  options: ResolveOptions = {},
): ProgramCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = resolveNames(lowered.ast, options);
  const declarations = checkDeclarations(resolution.ast, resolution);
  const expressions = checkExpressions(resolution.ast, resolution);
  const diagnostics = [...declarations.diagnostics, ...expressions.diagnostics].sort(
    compareTypeCheckDiagnostics,
  );
  const symbolTypes = new Map<SymbolId, SType>([
    ...declarations.symbolTypes,
    ...expressions.symbolTypes,
  ]);
  const types: TypedView = makeTypedView([...declarations.types.entries, ...expressions.types.entries]);
  return {
    ast: resolution.ast,
    types,
    symbolTypes,
    diagnostics,
    resolution,
    frontendDiagnostics: [
      ...lexed.diagnostics,
      ...parsed.diagnostics,
      ...lowered.diagnostics,
      ...resolution.diagnostics,
    ],
    decls: declarations.decls,
    declarationDiagnostics: declarations.diagnostics,
    expressionDiagnostics: expressions.diagnostics,
  };
}
