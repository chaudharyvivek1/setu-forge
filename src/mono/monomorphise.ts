/** Setu compiler — the monomorphiser (WP-055, PASS-019).
 *
 * PASS-019: "Instantiates generic functions and types for each concrete type argument." Given the
 * generic declarations of a program, the impl facts its bounds are checked against, and the
 * instantiation requests its call sites and type uses make (`src/mono/ir.ts`), the pass produces
 * one concrete copy per distinct type-argument combination:
 *
 *     id[int]     ->  id$int      (a copy of id with T = int)
 *     id[string]  ->  id$string
 *     map[string, int] -> map$string$int
 *
 * What the pass does, in the order it does it:
 *
 *   1. index the generic declarations by name — the first declaration of a name wins, because a
 *      duplicate name is the name resolver's report (E3003), not this pass's;
 *   2. admit the root requests in the order the program lists them, each at depth 0;
 *   3. expand the admitted copies breadth-first: substitute each declaration's type parameters
 *      by its type arguments (`substituteParams`), and in the substituted signature and body
 *      find every instantiation the copy makes — a call to a generic function, a construction of
 *      a generic struct, and a type position that names a generic struct — and admit each one at
 *      the next depth;
 *   4. stop at a bound, and report it.
 *
 * Deduplication. An admitted copy is keyed by its declaration, its kind and its type arguments
 * (`typeKey` of each, so `Option[int]` and `int?` are the same argument). A request for a key
 * already in the cache adds no copy and is counted as a cache hit. This is what makes a
 * recursive generic terminate when it makes progress in a cycle: `List[T] { head: T, tail:
 * List[T]? }` asked for `List[int]` requests `List[int]` again, and the cache answers with the
 * copy that is already there. A recursive generic that keeps *growing* its type argument —
 * `grow[T]` calling `grow[list[T]]` — produces a new key at every step, and the depth bound is
 * what stops it.
 *
 * Termination. `MONO_DEPTH_BOUND` is 64: VER-015 ("Monomorphisation terminates") states the claim
 * "Generic instantiation always ends or reports a bound" and its method is "a depth bound of 64
 * with a test for the bound". A copy at depth `d` (a root request is depth 0, a copy its body
 * asks for is depth 1, and so on) is created only when `d < maxDepth`, so the default allows a
 * chain of 64 copies and refuses the 65th. The refused copy is not created, the diagnostic is
 * E4032, and `truncated` is true. `MONO_INSTANCE_BOUND` is a second, tighter-in-practice guard
 * this work package adds: a body that asks for many copies at once (a pair of copies that each
 * ask for a pair, and so on) reaches depth 64 with an exponential number of copies long before
 * the depth bound stops it, so the total number of copies is bounded too. Both bounds are
 * options, so a caller can lower them; neither can be removed.
 *
 * Checks and failures (PASS-019). "Infinite monomorphisation" is the bound above (E4032).
 * "missing trait impl" is the bound check: a type argument must satisfy the bound of the
 * parameter it fills (LANG-026, GRAM-007), which needs an impl of that trait for that type
 * (E4011). Two more checks keep the pass from accepting an instantiation it cannot name: the
 * number of type arguments must match the declaration (E4010), and a root request must name a
 * generic declaration (E3001). A refused instantiation produces no copy.
 *
 * What the pass does not do. It does not re-check that a type argument is concrete: a request
 * naming a rigid parameter (`param("T")`) would be mangled `id$_p_T` and copied like any other.
 * The request set is what inference produced, and the type checker reports a type it cannot
 * infer (E4012) before this pass runs. It also does not erase or lower the copies — the copy is
 * still a `MonoTerm` with its type arguments kept, as `docs/setu-plan/01-language/reference/
 * generic-type.md` asks ("the IR keeps the type arguments for diagnostics"); turning a copy into
 * SIR is the next pass's job, and PASS-019's stated input (verified SIR) and output
 * (monomorphised SIR) are not wired yet: see the gap in the module comment of `src/mono/ir.ts`.
 *
 * Purity and order. The pass is a function of its input: it mutates nothing, and the same
 * program gives the same result. The copies come out sorted by mangled name and the diagnostics
 * by span, code and detail, so the output order does not depend on the order the requests are
 * listed in — except where the instance bound stops the work part-way, and there the copies that
 * fit depend on the order the requests came in (the depth bound alone is order-independent).
 *
 * Plan: PASS-019 (monomorphiser), VER-015 (monomorphisation terminates), LANG-026 (bounds),
 * GRAM-007 (generics), WP-055.
 */

import type { Span } from "../frontend/token.js";
import {
  fnOf,
  listOf,
  named,
  normalize,
  optionalOf,
  renderType,
  tupleOf,
  typeKey,
  unionOf,
  type Type,
} from "../types/types.js";
import {
  compareMonoDiagnostics,
  monoDiagnostic,
  type MonoDiagnostic,
  type MonoDiagnosticCode,
} from "./diagnostics.js";
import type {
  InstantiationKind,
  MonoField,
  MonoGenericFunction,
  MonoGenericStruct,
  MonoParam,
  MonoProgram,
  MonoTerm,
} from "./ir.js";
import { mangleName, monoTypeName } from "./mangle.js";

/** The depth bound of VER-015: "A depth bound of 64 with a test for the bound". */
export const MONO_DEPTH_BOUND = 64;

/** The bound on the number of copies one run may produce. Not a plan figure: this work package
 *  adds it because the depth bound alone does not stop a body that doubles its copies at every
 *  step. */
export const MONO_INSTANCE_BOUND = 4096;

/** The options of one run. Both bounds have a default and neither can be removed. */
export interface MonomorphiseOptions {
  /** The deepest a copy may sit in the instantiation chain. A root request is depth 0, so the
   *  default of 64 allows a chain of 64 copies. */
  readonly maxDepth?: number;
  /** The most copies one run may produce. */
  readonly maxInstances?: number;
}

/** A concrete copy of a generic function: `fn id$int(x: int) -> int { x }`. */
export interface MonoFunction {
  /** The mangled name: `id$int`. */
  readonly name: string;
  /** The name of the generic declaration the copy was made from: `id`. */
  readonly base: string;
  /** The type arguments, normalized, in parameter order. */
  readonly typeArgs: readonly Type[];
  /** The names of the declaration's type parameters, in order. */
  readonly typeParams: readonly string[];
  /** The parameters, with the type arguments substituted. */
  readonly params: readonly MonoParam[];
  /** The result type, with the type arguments substituted. */
  readonly result: Type;
  /** The body, with the type arguments substituted and every generic callee replaced by the
   *  mangled name of its copy. */
  readonly body: MonoTerm;
  /** The depth of the copy in the instantiation chain: 0 for a root request. */
  readonly depth: number;
  /** The span of the declaration the copy was made from. */
  readonly span: Span;
}

/** A concrete copy of a generic struct: `struct Box$int { value: int }`. */
export interface MonoStruct {
  /** The mangled name: `Box$int`. */
  readonly name: string;
  /** The name of the generic declaration the copy was made from: `Box`. */
  readonly base: string;
  /** The type arguments, normalized, in parameter order. */
  readonly typeArgs: readonly Type[];
  /** The names of the declaration's type parameters, in order. */
  readonly typeParams: readonly string[];
  /** The fields, with the type arguments substituted. */
  readonly fields: readonly MonoField[];
  /** The depth of the copy in the instantiation chain: 0 for a root request. */
  readonly depth: number;
  /** The span of the declaration the copy was made from. */
  readonly span: Span;
}

/** What one run did, in numbers. */
export interface MonomorphiseStats {
  /** How many root requests the program made. */
  readonly requests: number;
  /** How many copies the run produced: functions and structs together. */
  readonly instances: number;
  /** How many requests named a copy that already existed. */
  readonly cacheHits: number;
  /** How many distinct requests were refused by a check (one per refused copy, not per request
   *  that named it). */
  readonly refusals: number;
}

/** The result of one run of the pass. */
export interface MonomorphiseResult {
  /** The concrete functions, sorted by mangled name. */
  readonly functions: readonly MonoFunction[];
  /** The concrete structs, sorted by mangled name. */
  readonly structs: readonly MonoStruct[];
  /** The diagnostics, sorted by span, code and detail. */
  readonly diagnostics: readonly MonoDiagnostic[];
  /** True when a bound stopped the work: the copies are then incomplete and the diagnostics
   *  carry an error. */
  readonly truncated: boolean;
  /** What the run did, in numbers. */
  readonly stats: MonomorphiseStats;
}

// ---- substituting type parameters --------------------------------------------------------------

/** How deep `substituteParams` follows a parameter before it gives up. A parameter is replaced by
 *  a concrete type, so a chain this long means the type arguments nest 64 deep; the type is then
 *  left as it is rather than followed further, which keeps the substitution total. */
const MAX_SUBSTITUTION_DEPTH = 64;

/** Replace every rigid type parameter of `params` in `t` by its type argument (LANG-017), and
 *  normalize the result (so `Option[int]` is `int?` and a union is flat and ordered).
 *
 * `t` is the declared type of a parameter, a field, a `let` or a literal of a generic
 * declaration; `params` maps each type parameter's name to the concrete type it stands for. A
 * parameter that `params` does not name is left as it is. */
export function substituteParams(t: Type, params: ReadonlyMap<string, Type>): Type {
  return normalize(applyParams(t, params, 0));
}

function applyParams(t: Type, params: ReadonlyMap<string, Type>, depth: number): Type {
  if (params.size === 0 || depth > MAX_SUBSTITUTION_DEPTH) return t;
  switch (t.kind) {
    case "prim":
    case "never":
    case "var":
      return t;
    case "param":
      return params.get(t.name) ?? t;
    case "named":
      return named(
        t.name,
        t.args.map((arg) => applyParams(arg, params, depth + 1)),
      );
    case "optional":
      return optionalOf(applyParams(t.inner, params, depth + 1));
    case "list":
      return listOf(applyParams(t.element, params, depth + 1));
    case "union":
      return unionOf(t.members.map((member) => applyParams(member, params, depth + 1)));
    case "fn":
      return fnOf(
        t.params.map((p) => applyParams(p, params, depth + 1)),
        applyParams(t.result, params, depth + 1),
      );
    case "tuple":
      return tupleOf(t.elements.map((e) => applyParams(e, params, depth + 1)));
  }
}

// ---- the copies while they are being built -----------------------------------------------------

/** A copy that has been admitted but whose body has not been substituted yet. `body`, `params`,
 *  `result` and `fields` are filled when the copy is expanded, before the result is built. */
interface FunctionBuild {
  readonly kind: "function";
  readonly name: string;
  readonly base: string;
  readonly typeArgs: readonly Type[];
  readonly typeParams: readonly string[];
  readonly depth: number;
  readonly span: Span;
  params: readonly MonoParam[];
  result: Type | null;
  body: MonoTerm | null;
}

interface StructBuild {
  readonly kind: "struct";
  readonly name: string;
  readonly base: string;
  readonly typeArgs: readonly Type[];
  readonly typeParams: readonly string[];
  readonly depth: number;
  readonly span: Span;
  fields: readonly MonoField[] | null;
}

type Build = FunctionBuild | StructBuild;

/** The declaration a request names: a generic function or a generic struct. */
type GenericDecl = MonoGenericFunction | MonoGenericStruct;

/** `1 type argument`, `2 type arguments`. */
function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** One run of the pass. */
class Monomorphiser {
  private readonly functions = new Map<string, MonoGenericFunction>();
  private readonly structs = new Map<string, MonoGenericStruct>();
  /** Every admitted copy, by the key of its kind, declaration and type arguments. */
  private readonly cache = new Map<string, Build>();
  /** The copies whose expansion is still to do, in admission order (breadth-first). */
  private readonly queue: Build[] = [];
  /** The keys of the requests already reported, so one refused copy is reported once. */
  private readonly reported = new Set<string>();
  private readonly diagnostics: MonoDiagnostic[] = [];
  private cacheHits = 0;
  private truncated = false;
  private full = false;

  constructor(
    private readonly program: MonoProgram,
    private readonly maxDepth: number,
    private readonly maxInstances: number,
  ) {
    for (const fn of program.functions) {
      if (!this.functions.has(fn.name)) this.functions.set(fn.name, fn);
    }
    for (const struct of program.structs) {
      if (!this.structs.has(struct.name)) this.structs.set(struct.name, struct);
    }
  }

  run(): MonomorphiseResult {
    for (const request of this.program.requests) {
      this.request(request.kind, request.callee, request.typeArgs, 0, request.span);
    }
    while (this.queue.length > 0 && !this.full) {
      this.expand(this.queue.shift() as Build);
    }

    const functions: MonoFunction[] = [];
    const structs: MonoStruct[] = [];
    for (const build of this.cache.values()) {
      if (build.kind === "function") {
        // Every admitted copy is expanded before the result is built.
        functions.push({
          name: build.name,
          base: build.base,
          typeArgs: build.typeArgs,
          typeParams: build.typeParams,
          params: build.params,
          result: build.result as Type,
          body: build.body as MonoTerm,
          depth: build.depth,
          span: build.span,
        });
      } else {
        structs.push({
          name: build.name,
          base: build.base,
          typeArgs: build.typeArgs,
          typeParams: build.typeParams,
          fields: build.fields as readonly MonoField[],
          depth: build.depth,
          span: build.span,
        });
      }
    }
    functions.sort(compareByName);
    structs.sort(compareByName);
    return {
      functions,
      structs,
      diagnostics: [...this.diagnostics].sort(compareMonoDiagnostics),
      truncated: this.truncated,
      stats: {
        requests: this.program.requests.length,
        instances: functions.length + structs.length,
        cacheHits: this.cacheHits,
        refusals: this.reported.size,
      },
    };
  }

  // ---- admitting a request ---------------------------------------------------------------------

  /** The cache key of an instantiation: its kind, its declaration and its type arguments. */
  private keyOf(kind: InstantiationKind, base: string, typeArgs: readonly Type[]): string {
    return `${kind}|${base}|${typeArgs.map(typeKey).join(",")}`;
  }

  /** Report a diagnostic once per distinct failure. */
  private report(code: MonoDiagnosticCode, span: Span, detail: string, key: string): void {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.diagnostics.push(monoDiagnostic(code, span, detail));
  }

  /** Admit one instantiation: check it, dedupe it, bound it, and create the copy. */
  private request(
    kind: InstantiationKind,
    base: string,
    typeArgs: readonly Type[],
    depth: number,
    span: Span,
  ): void {
    // A type argument is normalized once, here, so `Option[int]` and `int?` are one copy: the
    // cache key, the bound check, the mangled name and the copy all read the same type.
    const args = typeArgs.map((arg) => normalize(arg));
    const decl: GenericDecl | undefined =
      kind === "function" ? this.functions.get(base) : this.structs.get(base);
    if (decl === undefined) {
      this.report(
        "E3001",
        span,
        `No generic ${kind} named \`${base}\` is declared, so the instantiation request cannot be resolved.`,
        `missing|${kind}|${base}`,
      );
      return;
    }

    if (decl.typeParams.length !== args.length) {
      this.report(
        "E4010",
        span,
        `\`${base}\` takes ${count(decl.typeParams.length, "type argument")}, and the instantiation gives ${args.length}.`,
        `arity|${kind}|${base}|${args.length}`,
      );
      return;
    }

    if (!this.boundsHold(kind, decl, args, span)) return;

    const key = this.keyOf(kind, base, args);
    if (this.cache.has(key)) {
      this.cacheHits += 1;
      return;
    }

    const name = mangleName(base, args);
    if (depth >= this.maxDepth) {
      this.truncated = true;
      this.report(
        "E4032",
        span,
        `\`${name}\` is not created: its instantiation depth ${depth} reaches the bound of ${this.maxDepth}.`,
        `depth|${key}`,
      );
      return;
    }
    if (this.cache.size >= this.maxInstances) {
      this.truncated = true;
      this.full = true;
      this.report(
        "E4032",
        span,
        `\`${name}\` is not created: the bound of ${this.maxInstances} copies is reached.`,
        `count|${key}`,
      );
      return;
    }

    const typeParams = decl.typeParams.map((param) => param.name);
    const build: Build =
      kind === "function"
        ? {
            kind: "function",
            name,
            base,
            typeArgs: args,
            typeParams,
            depth,
            span: decl.span,
            params: [],
            result: null,
            body: null,
          }
        : {
            kind: "struct",
            name,
            base,
            typeArgs: args,
            typeParams,
            depth,
            span: decl.span,
            fields: null,
          };
    this.cache.set(key, build);
    this.queue.push(build);
  }

  /** The bound check of one instantiation (LANG-026: "a bound restricts a type parameter to types
   *  that implement the named trait"). Every bound of every parameter is checked, and a failure
   *  is E4011 — the plan's "Type argument does not satisfy bound", which is PASS-019's "missing
   *  trait impl". Returns true when every bound holds. */
  private boundsHold(
    kind: InstantiationKind,
    decl: GenericDecl,
    typeArgs: readonly Type[],
    span: Span,
  ): boolean {
    let ok = true;
    decl.typeParams.forEach((param, index) => {
      const bound = param.bound;
      if (bound === null) return;
      const arg = typeArgs[index] as Type;
      const typeName = monoTypeName(arg);
      const traits = bound
        .split("+")
        .map((trait) => trait.trim())
        .filter((trait) => trait !== "");
      for (const trait of traits) {
        if (typeName !== null && this.implementsTrait(trait, typeName)) continue;
        ok = false;
        this.report(
          "E4011",
          span,
          typeName === null
            ? `\`${renderType(arg)}\` has no name an impl can be matched by, so it does not satisfy \`${trait}\`, which the parameter \`${param.name}\` of \`${decl.name}\` requires.`
            : `\`${typeName}\` has no impl of \`${trait}\`, which the parameter \`${param.name}\` of \`${decl.name}\` requires.`,
          `bound|${kind}|${decl.name}|${param.name}|${trait}|${typeKey(arg)}`,
        );
      }
    });
    return ok;
  }

  /** True when the program has an `impl trait for type`. */
  private implementsTrait(trait: string, type: string): boolean {
    return this.program.impls.some((impl) => impl.trait === trait && impl.type === type);
  }

  // ---- expanding a copy ------------------------------------------------------------------------

  /** Substitute the copy's declaration and find the instantiations it makes. */
  private expand(build: Build): void {
    if (build.kind === "function") {
      const decl = this.functions.get(build.base) as MonoGenericFunction;
      const params = this.substitution(build);
      build.params = decl.params.map((param) => ({
        name: param.name,
        type: substituteParams(param.type, params),
      }));
      build.result = substituteParams(decl.result, params);
      for (const param of build.params) this.instantiateTypes(param.type, build.depth, build.span);
      this.instantiateTypes(build.result, build.depth, build.span);
      build.body = this.substituteTerm(decl.body, params, build.depth, build.span);
      return;
    }
    const decl = this.structs.get(build.base) as MonoGenericStruct;
    const params = this.substitution(build);
    const fields = decl.fields.map((field) => ({
      name: field.name,
      type: substituteParams(field.type, params),
    }));
    build.fields = fields;
    for (const field of fields) this.instantiateTypes(field.type, build.depth, build.span);
  }

  /** The map from the declaration's type parameter names to the copy's type arguments. */
  private substitution(build: Build): ReadonlyMap<string, Type> {
    const params = new Map<string, Type>();
    build.typeParams.forEach((name, index) => {
      // The arity was checked when the copy was admitted.
      params.set(name, build.typeArgs[index] as Type);
    });
    return params;
  }

  /** Substitute a term, and admit every instantiation it makes. */
  private substituteTerm(
    term: MonoTerm,
    params: ReadonlyMap<string, Type>,
    depth: number,
    span: Span,
  ): MonoTerm {
    switch (term.kind) {
      case "var":
        return term;
      case "lit": {
        const type = substituteParams(term.type, params);
        this.instantiateTypes(type, depth, span);
        return { kind: "lit", value: term.value, type };
      }
      case "let": {
        const type = substituteParams(term.type, params);
        this.instantiateTypes(type, depth, span);
        const value = this.substituteTerm(term.value, params, depth, span);
        const body = this.substituteTerm(term.body, params, depth, span);
        return { kind: "let", name: term.name, type, value, body };
      }
      case "call": {
        const typeArgs = term.typeArgs.map((arg) => substituteParams(arg, params));
        for (const arg of typeArgs) this.instantiateTypes(arg, depth, span);
        const args = term.args.map((arg) => this.substituteTerm(arg, params, depth, span));
        const callee = this.resolveCallee("function", term.callee, typeArgs, depth, term.span);
        return { kind: "call", callee, typeArgs, args, span: term.span };
      }
      case "structNew": {
        const typeArgs = term.typeArgs.map((arg) => substituteParams(arg, params));
        for (const arg of typeArgs) this.instantiateTypes(arg, depth, span);
        const fields = term.fields.map((field) => ({
          name: field.name,
          value: this.substituteTerm(field.value, params, depth, span),
        }));
        const name = this.resolveCallee("struct", term.name, typeArgs, depth, term.span);
        return { kind: "structNew", name, typeArgs, fields, span: term.span };
      }
    }
  }

  /** The name a copy's body uses for a callee: the mangled name of its copy when the callee is
   *  generic, and the callee's own name when it is not. A name the pass does not know as a
   *  generic is not this pass's to resolve (name resolution has already run) — but a use that
   *  gives type arguments to a name that declares no type parameters is E4010. */
  private resolveCallee(
    kind: InstantiationKind,
    callee: string,
    typeArgs: readonly Type[],
    depth: number,
    span: Span,
  ): string {
    const decl = kind === "function" ? this.functions.get(callee) : this.structs.get(callee);
    if (decl === undefined) {
      if (typeArgs.length > 0) {
        this.report(
          "E4010",
          span,
          `\`${callee}\` declares no type parameters, and the use gives ${count(typeArgs.length, "type argument")}.`,
          `nongeneric|${kind}|${callee}|${typeArgs.length}`,
        );
      }
      return callee;
    }
    this.request(kind, callee, typeArgs, depth + 1, span);
    return mangleName(callee, typeArgs);
  }

  /** Admit every generic struct a type names, innermost first: `Box[Box[int]]` asks for `Box[int]`
   *  before it asks for `Box[Box[int]]`. A named type that is not a generic struct of the program
   *  is left alone — it is a type of the prelude or of another module, and has no copy to make. */
  private instantiateTypes(t: Type, depth: number, span: Span): void {
    switch (t.kind) {
      case "prim":
      case "never":
      case "param":
      case "var":
        return;
      case "named": {
        for (const arg of t.args) this.instantiateTypes(arg, depth, span);
        const decl = this.structs.get(t.name);
        if (decl === undefined) return;
        if (decl.typeParams.length !== t.args.length) {
          this.report(
            "E4010",
            span,
            `\`${t.name}\` takes ${count(decl.typeParams.length, "type argument")}, and the type use gives ${t.args.length}.`,
            `typearity|${t.name}|${t.args.length}`,
          );
          return;
        }
        this.request("struct", t.name, t.args, depth + 1, span);
        return;
      }
      case "list":
        this.instantiateTypes(t.element, depth, span);
        return;
      case "optional":
        this.instantiateTypes(t.inner, depth, span);
        return;
      case "tuple":
        for (const element of t.elements) this.instantiateTypes(element, depth, span);
        return;
      case "union":
        for (const member of t.members) this.instantiateTypes(member, depth, span);
        return;
      case "fn":
        for (const param of t.params) this.instantiateTypes(param, depth, span);
        this.instantiateTypes(t.result, depth, span);
        return;
    }
  }
}

/** The order the copies come out in: by mangled name, by code unit. */
function compareByName(a: { readonly name: string }, b: { readonly name: string }): number {
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

/** Run the monomorphiser over a program (PASS-019).
 *
 * Returns one concrete copy per distinct type-argument combination, the diagnostics of the
 * instantiations it refused, and whether a bound stopped the work. The program is not modified;
 * the same program and options give the same result. */
export function monomorphise(
  program: MonoProgram,
  options: MonomorphiseOptions = {},
): MonomorphiseResult {
  const maxDepth = options.maxDepth ?? MONO_DEPTH_BOUND;
  const maxInstances = options.maxInstances ?? MONO_INSTANCE_BOUND;
  return new Monomorphiser(program, maxDepth, maxInstances).run();
}
