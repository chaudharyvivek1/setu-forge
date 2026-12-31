/** Setu compiler — the type checker's declaration environment (WP-011, PASS-010).
 *
 * The expression checker needs to know what the names around an expression mean: the signature
 * of a function it calls, the fields and methods of a struct it reads, the alias behind a type
 * name, and the handful of prelude functions. That is what this module collects from the AST.
 *
 * Scope of this work package: declarations are WP-012. This module therefore reads only what an
 * expression needs — a function's parameter and return types, a struct's fields, an impl's
 * methods, a type alias and a `const` — and does not check a declaration. Nothing here reports a
 * diagnostic.
 *
 * The AST's type nodes (`TypeRef`, `TypeUnion`, `TypeOptional`, `FnType`) are turned into the
 * type representation of `src/types/types.ts` by `typeFromAst`, the mapping LANG-015 (primitive
 * types), LANG-017 (named and generic types), LANG-020 (`T?` is `Option[T]`), LANG-021 (unions)
 * and GRAM-002 describe. A generic parameter of the enclosing declaration becomes a rigid
 * parameter `T` (types.ts `param`), so `fn id[T](v: T) -> T` has type `fn(T) -> T`; a call
 * instantiates it (see `instantiate`).
 */

import type {
  FieldDecl,
  FnDecl,
  Param,
  SourceFile,
  TaskDecl,
  Type,
  TypeAlias,
  TypeRef,
} from "../frontend/ast.js";
import {
  FLOAT,
  NEVER,
  fnOf,
  freshVar,
  isPrimitiveName,
  listOf,
  named,
  optionalOf,
  param,
  prim,
  tupleOf,
  unionOf,
  type FunctionType,
  type Type as SType,
  type VarSupply,
} from "../types/types.js";

/** One struct's shape: the fields an expression may read and the methods it may call. */
export interface StructInfo {
  readonly name: string;
  /** Field name → field type, in declaration order. */
  readonly fields: ReadonlyMap<string, SType>;
  /** Method name → the method type with its receiver (`self`) parameter dropped, so that
   *  `p.sum` has the type of the remaining parameters and `p.sum(a)` checks like a call. */
  readonly methods: ReadonlyMap<string, FunctionType>;
  /** Associated function name → its whole signature: a method of an impl block with no `self`
   *  receiver is called on the type, not on a value (`Point.new(3)`, LANG-035), so there is no
   *  receiver to drop and the member access is read through the struct's name. */
  readonly associated: ReadonlyMap<string, FunctionType>;
}

/** One enum's shape: its variants, each with the types of its payload in declaration order, and
 *  its generic parameter names. It is what `C.Red` and `C.Circle(2.5)` are typed from: a variant
 *  with no payload is a value of the enum, a variant with a payload is a function from the
 *  payload to the enum (LANG-018: enums are tagged unions, each case may carry a payload). */
export interface EnumInfo {
  readonly name: string;
  /** The generic parameter names of the declaration, in order. */
  readonly generics: readonly string[];
  /** Variant name → its payload types, in order (an empty list for a unit variant). */
  readonly variants: ReadonlyMap<string, readonly SType[]>;
}

/** One prelude function the checker knows the shape of. The prelude is LANG-102: the auto-
 *  imported items are `Option`, `Result`, `list`, `map`, `print`, `panic`, `assert`; the first
 *  four are type names, the last three are the functions modelled here. */
export interface BuiltinFn {
  readonly name: string;
  /** The declared parameter types used for argument checking, in order. */
  readonly params: readonly SType[];
  /** The type of the value the name has in an expression. */
  readonly type: FunctionType;
  /** True when a type parameter of this builtin must be bound to a numeric type (`int` or
   *  `float`): std.math's `abs`, `min` and `max` take either, and nothing else. */
  readonly numeric?: true;
  /** The fewest arguments a call may pass. */
  readonly minArgs: number;
  /** The most arguments a call may pass, or `null` when the function is variadic. */
  readonly maxArgs: number | null;
}

/** The declaration facts an expression check reads. Built once per file by `buildDeclEnv`. */
export interface DeclEnv {
  /** Struct name → its fields and methods. */
  readonly structs: ReadonlyMap<string, StructInfo>;
  /** Enum name → its variants and payload types, so a variant in a value position has a type. */
  readonly enums: ReadonlyMap<string, EnumInfo>;
  /** Function name → its signature (a top-level `fn`, a method and a `task` are all here). */
  readonly fns: ReadonlyMap<string, FunctionType>;
  /** Type alias name → the type it stands for. */
  readonly aliases: ReadonlyMap<string, SType>;
  /** Function name → its parameter names, for checking named arguments. */
  readonly paramNames: ReadonlyMap<string, readonly string[]>;
  /** Function name → its generic parameter names. */
  readonly generics: ReadonlyMap<string, readonly string[]>;
  /** Prelude function name → its shape. */
  readonly builtins: ReadonlyMap<string, BuiltinFn>;
  /** The variable supply the types built here take their variables from. */
  readonly supply: VarSupply;
}

/** The prelude functions an expression may call (LANG-102, LANG-067, LANG-070).
 *
 * `print` is variadic: it takes one or more values of any type and returns `unit`. `panic`
 * takes one `string` and has type `never` (LANG-029: the type of an expression that does not
 * return). `assert` takes a `bool` and an optional `string` message and returns `unit`.
 */
export function builtinFns(): ReadonlyMap<string, BuiltinFn> {
  const print: BuiltinFn = {
    name: "print",
    params: [],
    type: fnOf([], prim("unit")),
    minArgs: 1,
    maxArgs: null,
  };
  const panic: BuiltinFn = {
    name: "panic",
    params: [prim("string")],
    type: fnOf([prim("string")], NEVER),
    minArgs: 1,
    maxArgs: 1,
  };
  const assert: BuiltinFn = {
    name: "assert",
    params: [prim("bool"), prim("string")],
    type: fnOf([prim("bool"), prim("string")], prim("unit")),
    minArgs: 1,
    maxArgs: 2,
  };
  // std.math (STD-005): unary float functions and the two-argument min / max. The JS backend
  // lowers each to the runtime shim's helper of the same name (see MATH_BUILTINS in
  // src/backend/js/emit.ts), and only when the call resolves to this prelude item.
  const unary = (name: string): BuiltinFn => ({
    name,
    params: [FLOAT],
    type: fnOf([FLOAT], FLOAT),
    minArgs: 1,
    maxArgs: 1,
  });
  const binary = (name: string): BuiltinFn => ({
    name,
    params: [FLOAT, FLOAT],
    type: fnOf([FLOAT, FLOAT], FLOAT),
    minArgs: 2,
    maxArgs: 2,
  });
  // `abs`, `min` and `max` take an int or a float and give back the same type (STD-005: "integer
  // and float maths"). The parameter is a type parameter, so the checker binds it to the
  // argument's type — `abs(-3)` is `int`, `abs(-3.0)` is `float`. `builtinCallType` instantiates
  // the type per call, so each call gets its own variable.
  const numericUnary = (name: string): BuiltinFn => ({
    name,
    params: [param("T")],
    type: fnOf([param("T")], param("T")),
    numeric: true,
    minArgs: 1,
    maxArgs: 1,
  });
  const numericBinary = (name: string): BuiltinFn => ({
    name,
    params: [param("T"), param("T")],
    type: fnOf([param("T"), param("T")], param("T")),
    numeric: true,
    minArgs: 2,
    maxArgs: 2,
  });
  // The explicit numeric conversions (primitive-types.md: "int to float needs float(x); the
  // conversion is explicit and total"): each takes an int or a float (numeric: true binds the
  // parameter to the argument's type) and gives float or int.
  const toFloat: BuiltinFn = {
    name: "float",
    params: [param("T")],
    type: fnOf([param("T")], FLOAT),
    numeric: true,
    minArgs: 1,
    maxArgs: 1,
  };
  const toInt: BuiltinFn = {
    name: "int",
    params: [param("T")],
    type: fnOf([param("T")], prim("int")),
    numeric: true,
    minArgs: 1,
    maxArgs: 1,
  };
  return new Map<string, BuiltinFn>([
    ["float", toFloat],
    ["int", toInt],
    ["print", print],
    ["panic", panic],
    ["assert", assert],
    ["abs", numericUnary("abs")],
    ["floor", unary("floor")],
    ["ceil", unary("ceil")],
    ["round", unary("round")],
    ["sqrt", unary("sqrt")],
    ["ln", unary("ln")],
    ["cos", unary("cos")],
    ["sin", unary("sin")],
    ["min", numericBinary("min")],
    ["max", numericBinary("max")],
  ]);
}

const NO_GENERICS: ReadonlySet<string> = new Set<string>();

/** Turn an AST type node into a type of `src/types/types.ts`.
 *
 * `generics` holds the names of the generic parameters of the declaration the type appears in;
 * each becomes a rigid parameter, so it unifies with itself and nothing else.
 *
 * The rules:
 *   - a primitive name (`int`, `float`, `string`, `bool`, `bytes`, `unit`) is that primitive;
 *   - `never` is the bottom type (LANG-029);
 *   - `Option[T]` and `T?` are the same type, and so are `list[T]` and the list node (LANG-020);
 *   - a type alias is replaced by the type it stands for;
 *   - anything else is a named type with its arguments.
 */
export function typeFromAst(node: Type, env: DeclEnv, generics: ReadonlySet<string> = NO_GENERICS): SType {
  switch (node.kind) {
    case "typeRef": {
      const ref: TypeRef = node;
      const args = ref.args.map((arg) => typeFromAst(arg, env, generics));
      const name = ref.name;
      if (generics.has(name)) return param(name);
      if (name === "never") return NEVER;
      if (isPrimitiveName(name)) return prim(name);
      const first = args[0];
      if (name === "Option" && args.length === 1 && first !== undefined) return optionalOf(first);
      if (name === "list" && args.length === 1 && first !== undefined) return listOf(first);
      const alias = env.aliases.get(name);
      if (alias !== undefined) return alias;
      return named(name, args);
    }
    case "typeUnion":
      return unionOf([typeFromAst(node.left, env, generics), typeFromAst(node.right, env, generics)]);
    case "typeOptional":
      return optionalOf(typeFromAst(node.inner, env, generics));
    case "fnType":
      return fnOf(
        node.params.map((one) => typeFromAst(one, env, generics)),
        typeFromAst(node.result, env, generics),
      );
  }
}

/** The name of a named type, or `null` for any other type. */
export function namedTypeName(type: SType): string | null {
  return type.kind === "named" ? type.name : null;
}

/** The signature of a function-like declaration (`fn`, method or `task`): its type, the type of
 *  each parameter and the type it returns. */
export interface FnSignature {
  readonly type: FunctionType;
  readonly paramTypes: readonly SType[];
  readonly returnType: SType;
  /** The generic parameter names of the declaration; empty for a plain function. */
  readonly generics: readonly string[];
}

/** Read the signature of a function-like declaration (`fn`, method or `task`).
 *
 * A parameter with no annotation (only a lambda may have one) gets a fresh variable, so the
 * signature is still a function type; a declared function's parameters are always annotated
 * (E2007 otherwise). A generic parameter of the declaration becomes a rigid parameter `T`
 * (types.ts `param`), so `fn id[T](v: T) -> T` has the type `fn(T) -> T`. */
export function signatureOf(decl: FnDecl | TaskDecl, env: DeclEnv): FnSignature {
  const generics = "generics" in decl ? decl.generics.map((one) => one.name) : [];
  const names = new Set(generics);
  const paramTypes = decl.params.map((one: Param) =>
    one.type === null ? freshVar(env.supply, one.name) : typeFromAst(one.type, env, names),
  );
  const returnType = typeFromAst(decl.returnType, env, names);
  return { type: fnOf(paramTypes, returnType), paramTypes, returnType, generics };
}

/** The type of a function-like declaration: `signatureOf(decl, env).type`. */
export function fnTypeOf(decl: FnDecl | TaskDecl, env: DeclEnv): FunctionType {
  return signatureOf(decl, env).type;
}

/** Replace every rigid parameter of `type` with a fresh variable, so that one generic signature
 *  can be used at several call sites.
 *
 * `fn id[T](v: T) -> T` has type `fn(T) -> T`; a call `id(1)` instantiates it to
 * `fn(?0) -> ?0`, unifying `int` with `?0` binds `?0` and the call has type `int`. The same
 * parameter name always maps to the same variable within one instantiation.
 */
export function instantiate(type: FunctionType, supply: VarSupply): FunctionType;
export function instantiate(
  type: SType,
  supply: VarSupply,
  mapping?: Map<string, SType>,
): SType;
export function instantiate(
  type: SType,
  supply: VarSupply,
  mapping: Map<string, SType> = new Map<string, SType>(),
): SType {
  switch (type.kind) {
    case "prim":
    case "never":
    case "var":
      return type;
    case "param": {
      const bound = mapping.get(type.name);
      if (bound !== undefined) return bound;
      const fresh = freshVar(supply, null);
      mapping.set(type.name, fresh);
      return fresh;
    }
    case "named":
      return named(type.name, type.args.map((arg) => instantiate(arg, supply, mapping)));
    case "optional":
      return optionalOf(instantiate(type.inner, supply, mapping));
    case "list":
      return listOf(instantiate(type.element, supply, mapping));
    case "fn":
      return fnOf(
        type.params.map((one) => instantiate(one, supply, mapping)),
        instantiate(type.result, supply, mapping),
      );
    case "tuple":
      return tupleOf(type.elements.map((one) => instantiate(one, supply, mapping)));
    case "union":
      return unionOf(type.members.map((one) => instantiate(one, supply, mapping)));
  }
}

/** Drop the receiver parameter of a method: `fn sum(self: Point, other: Point) -> int` becomes
 *  the type `fn(Point) -> int` that `p.sum` has. The receiver is recognised by its name, `self`
 *  (GRAM-005, method-decl). A method without a `self` parameter is kept whole. */
function methodType(fn: FunctionType, paramNames: readonly string[]): FunctionType {
  if (paramNames[0] !== "self") return fn;
  return fnOf(fn.params.slice(1), fn.result);
}

interface MutableStruct {
  name: string;
  fields: Map<string, SType>;
  methods: Map<string, FunctionType>;
  associated: Map<string, FunctionType>;
}

/** Collect the declaration facts of a file: struct fields, impl methods, type aliases, function
 *  signatures and the prelude functions. Pure: the same AST gives the same environment. */
export function buildDeclEnv(ast: SourceFile, supply: VarSupply): DeclEnv {
  const structs = new Map<string, MutableStruct>();
  const enums = new Map<string, EnumInfo>();
  const fns = new Map<string, FunctionType>();
  const aliases = new Map<string, SType>();
  const paramNames = new Map<string, readonly string[]>();
  const generics = new Map<string, readonly string[]>();
  const env: DeclEnv = {
    structs,
    enums,
    fns,
    aliases,
    paramNames,
    generics,
    builtins: builtinFns(),
    supply,
  };

  // Aliases first, in declaration order, so a later alias may name an earlier one. An alias that
  // names a later one keeps the name as a named type (one pass, no fixpoint; see summary.md).
  for (const item of ast.items) {
    if (item.kind !== "typeAlias") continue;
    const alias: TypeAlias = item;
    aliases.set(alias.name, typeFromAst(alias.type, env));
  }

  // Struct fields.
  for (const item of ast.items) {
    if (item.kind !== "structDecl") continue;
    const fields = new Map<string, SType>();
    for (const field of item.fields) {
      const decl: FieldDecl = field;
      fields.set(decl.name, typeFromAst(decl.type, env));
    }
    structs.set(item.name, { name: item.name, fields, methods: new Map(), associated: new Map() });
  }

  // Enum variants: a variant's payload types, with the enum's generic parameters kept as rigid
  // parameters so that `C.Circle(2.5)` on `enum C[T]` instantiates like any generic declaration.
  for (const item of ast.items) {
    if (item.kind !== "enumDecl") continue;
    const enumGenerics = item.generics.map((one) => one.name);
    const names = new Set(enumGenerics);
    const variants = new Map<string, readonly SType[]>();
    for (const variant of item.variants) {
      variants.set(
        variant.name,
        variant.payload.map((one) => typeFromAst(one, env, names)),
      );
    }
    enums.set(item.name, { name: item.name, generics: enumGenerics, variants });
  }

  // Impl methods: `impl Point { ... }` and `impl Trait for Point { ... }` both belong to the
  // struct named by the type after `for`, or by the impl's own name when there is none.
  for (const item of ast.items) {
    if (item.kind !== "implDecl") continue;
    const target = item.forType === null ? item.name : namedTypeName(typeFromAst(item.forType, env));
    if (target === null) continue;
    const info = structs.get(target);
    if (info === undefined) continue;
    for (const method of item.methods) {
      const fn = fnTypeOf(method, env);
      const paramNames = method.params.map((one) => one.name);
      info.methods.set(method.name, methodType(fn, paramNames));
      // A method without a `self` receiver is an associated function: it is reached through the
      // struct's name (`Point.new(3)`), so its signature keeps every parameter.
      if (paramNames[0] !== "self") info.associated.set(method.name, fn);
    }
  }

  // Function signatures.
  for (const item of ast.items) {
    if (item.kind === "fnDecl") {
      fns.set(item.name, fnTypeOf(item, env));
      paramNames.set(item.name, item.params.map((one) => one.name));
      generics.set(item.name, item.generics.map((one) => one.name));
    } else if (item.kind === "agentDecl") {
      for (const member of item.items) {
        if (member.kind === "fnDecl" || member.kind === "taskDecl") {
          fns.set(member.name, fnTypeOf(member, env));
          paramNames.set(member.name, member.params.map((one) => one.name));
          generics.set(member.name, member.kind === "fnDecl" ? member.generics.map((g) => g.name) : []);
        }
      }
    }
  }

  return env;
}
