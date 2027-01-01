/** Setu compiler — the TypeScript backend: expressions, statements, types and declarations
 *  (WP-038, WP-039).
 *
 * `emitTsModule(hir)` lowers one HIR module to TypeScript source text. The TypeScript target is
 * the JavaScript target with the types kept: the emitted code is the JavaScript the JS backend
 * emits (WP-026, WP-027) — same value model, same runtime shim shape, same operator mapping —
 * with a type annotation wherever the HIR carries a type. A reader of the emitted file, and
 * their editor, get the types; the TypeScript compiler re-checks them.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule` from `src/hir/lower.ts`, not a SIR module: the SIR instruction set
 * (`src/sir/instructions.ts`) is a flat, register-based form and there is no `hir-to-sir` pass
 * yet, so SIR cannot be built from a source file today. The HIR is the lowest representation the
 * pipeline actually produces. The lowering is a pure function of its input: the same module and
 * options always give the same text and the same diagnostics, and the text ends in one newline.
 *
 * ## What is emitted
 *
 *   - declarations: functions, module constants, structs, enums and type aliases. A struct is an
 *     `interface` plus the factory the runtime's `structType` returns, cast to a typed
 *     constructor; an enum is a discriminated union `type` plus the `enumType` namespace, cast to
 *     a typed object literal; a type alias is a real `type` (the JS backend can only comment it
 *     out). Generics are kept in the *types* (`interface Box<T>`, `type Either<L, R>`,
 *     `function wrap<T>(...)`) and erased in the *values*, which is the plan's "generics: erased,
 *     types kept";
 *   - annotations: a parameter's type (`x: number`), a function's return type (`: number`, or
 *     `: void` for `unit`; `: Promise<T>` for an `async` function, because TypeScript requires
 *     an async function to return a promise — WP-039), a `let`'s type when the source wrote one,
 *     a struct field's type, an enum variant's payload types, and a lambda parameter's type when
 *     the source wrote one. A place the source left to inference gets no annotation, so the
 *     TypeScript compiler infers it exactly as the Setu type checker would;
 *   - the type mapping: `int` and `float` to `number`, `string` to `string`, `bool` to
 *     `boolean`, `bytes` to `number` (the byte literal emits its numeric value, as on the JS
 *     backend), `unit` to `void`, `T?` to `Option<T>`, `A | B` to `A | B`, `fn(A) -> B` to
 *     `(p0: A) => B` (the parameters are unnamed in Setu, so the target's are positional),
 *     `Option[T]`/`Result[T, E]` to `Option<T>`/`Result<T, E>`, and the collection constructors
 *     `list[T]`, `map[K, V]`, `set[T]`, `queue[T]`, `deque[T]` to `Array<T>`, `Map<K, V>`,
 *     `Set<T>`, `Array<T>`, `Array<T>`. Any other name is written through as the Setu name, which
 *     is what a declared struct, enum, alias or generic parameter is. The mapping itself is
 *     `src/backend/ts/types.ts` (WP-039), where `emitTsType` renders one type on its own;
 *   - expressions and statements: the same mapping the JS backend uses — `==`/`!=` to the
 *     shim's structural `eq`, `??` to the shim's `unwrapOr`, `x[i]` to the bounds-checked
 *     `__setu.index`, `Some`/`Ok`/`Err`/`None` and the accessor methods to the shim, `guard` to
 *     `if (!(c))`, a lambda to an arrow, a block in expression position to an arrow IIFE, a
 *     triple-quoted string to a template literal, a raw string to its decoded value, a byte
 *     literal to its numeric value;
 *   - the std.math prelude functions (`abs`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`,
 *     `ln`, `cos`, `sin`, STD-005) to their `Math` function through `globalThis.Math`
 *     (`sqrt(4.0)` is `globalThis.Math.sqrt(4.0)`), `ln` being `Math.log`, and `.len()` to the
 *     shim's `__setu.len("abc")` — the same lowerings the JavaScript backend makes, so
 *     `sqrt(4.0)` is 2 and `"abc".len()` is 3 on both targets. `round` is `Math.round`, which
 *     rounds halfway up, as on the JavaScript target (the Python target's `round` rounds
 *     halfway to even: audit finding B-05);
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the TypeScript and reported with
 * a stable E89xx diagnostic, so the caller can see that the output is incomplete. The codes are
 * this backend's own: the JS backend's E8901-E8911 are a different table.
 *
 *   E8951  a declaration this package does not emit (trait, impl, agent)
 *   E8952  an expression or statement this package does not emit (`match`, `defer`, a for-loop
 *          pattern other than a name or `_`, an assignment to a non-place, a pipe whose right
 *          side is not callable, a byte literal that cannot be read)
 *   E8953  a named call argument (TypeScript has no named arguments; the value is emitted in
 *          place, the name is dropped)
 *   E8954  an operator with no TypeScript mapping
 *   E8955  a second and later `catch` clause of one `try` (one catch binding per try; only the
 *          first clause is emitted)
 *   E8956  an import (the standard library and the program's own modules are not lowered to
 *          TypeScript modules yet; the import is kept as a comment)
 *   E8957  a struct field or enum variant whose name the emitted TypeScript reserves (`__type`,
 *          `__proto__`); the declaration is still emitted, the name is still the Setu name
 *   E8958  a struct, enum or type alias whose name the emitted TypeScript cannot bind (a
 *          TypeScript keyword, `print`, the runtime namespace, `Option`, `Result`, `Some`, `Ok`,
 *          `Err`, `None`, and the globals the emitted module's own text refers to: `Array`,
 *          `Map`, `Set`, `Promise`, `Record`, `Readonly`, `Object`, `Number`, `String`, `Error`,
 *          `RangeError`, `JSON`, `console`); the declaration is left out as a comment
 *   E8959  a type constructor applied to the wrong number of type arguments for the target
 *          (`Option[int, int]`); the type is emitted as `unknown`
 *   E8960  a generic parameter bound (`T: Ord`); the bound names a trait, and traits are not
 *          emitted as types in this package, so the parameter keeps its name without the bound
 *
 * An expression the emitter cannot write out is replaced by `(undefined as never)`, which
 * type-checks in every position, so one unsupported expression does not produce a cascade of
 * TypeScript errors.
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - `match` is still E8952, so an enum payload can be built and compared but not destructured;
 *   - imports are comments (E8956): there is no `emitTsProgram` yet, so a multi-module program
 *     is not emitted;
 *   - a struct is a typed factory over a plain record, not a class, so it carries no methods and
 *     no `instanceof` check; `impl` blocks stay E8951 and traits stay E8951;
 *   - the emitted file is always a module: a module with no exported declaration ends in
 *     `export {};`, so two emitted modules in one program do not share a global scope, and the
 *     shim's `print` shadows the DOM library's `print(): void` global instead of redeclaring it;
 *   - `bytes` is emitted as `number` (the byte literal emits its numeric value, as on the JS
 *     backend), not as `Uint8Array`;
 *   - the collection types are emitted as `Array`/`Map`/`Set`, but the runtime shim has no
 *     collection helpers, so a program that builds or indexes a map or a set has nothing to run
 *     against yet;
 *   - an `async` function's return type is written `Promise<T>`; the body's value is returned
 *     as written, and `await` is not mapped yet.
 *
 * The emitted text is checked by `typeCheckTsSource` in `src/backend/ts/tscheck.ts` (WP-039),
 * which type-checks one emitted module in memory with the TypeScript compiler API and reports
 * the compiler's diagnostics in the compiler's own shape.
 *
 * Plan: BACK-002 (TypeScript backend), PASS-036 (code emitter), WP-038, WP-039.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirEnum,
  HirExpr,
  HirFunction,
  HirGenericParam,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLiteral,
  HirMember,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirTryStmt,
  HirType,
  HirTypeAlias,
  HirUnary,
  HirVariant,
} from "../../hir/hir.js";
import { TS_BACKEND_DIAGNOSTIC_RECORDS, type TsBackendDiagnosticCode } from "./diagnostics.js";
import { RUNTIME_NAME, runtimeLines } from "./runtime.js"
import { canonicalIntLiteral, exactNumberLiteral } from "../literals.js";
import { TsTypeWriter } from "./types.js";

export type { TsBackendDiagnosticCode } from "./diagnostics.js";
export { TS_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";

/** Options of one emit run. */
export interface TsEmitOptions {
  /** `"inline"` (the default) puts the runtime shim at the top of the module, so the emitted
   *  file type-checks and runs on its own; `"none"` omits it, for a caller that provides the
   *  runtime itself. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the TypeScript text and the pass's own diagnostics. */
export interface TsEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** TypeScript operator precedence, higher binds tighter. The values are this emitter's own
 *  ranking; only their order matters. */
const PREC = {
  primary: 100,
  postfix: 90,
  unary: 80,
  mul: 70,
  add: 60,
  rel: 50,
  eq: 40,
  and: 30,
  or: 20,
  nullish: 15,
  conditional: 10,
  assign: 5,
} as const;

/** A binary operator: its TypeScript spelling and its precedence. */
interface BinaryOp {
  readonly ts: string;
  readonly prec: number;
}

/** Setu binary operators (GRAM-012) mapped to TypeScript. `==`, `!=` and `??` are handled by
 *  `binary` itself: they lower to the runtime shim's structural equality and Option default. */
const BINARY_OPS: Readonly<Record<string, BinaryOp>> = {
  or: { ts: "||", prec: PREC.or },
  and: { ts: "&&", prec: PREC.and },
  "<": { ts: "<", prec: PREC.rel },
  "<=": { ts: "<=", prec: PREC.rel },
  ">": { ts: ">", prec: PREC.rel },
  ">=": { ts: ">=", prec: PREC.rel },
  "+": { ts: "+", prec: PREC.add },
  "-": { ts: "-", prec: PREC.add },
  "*": { ts: "*", prec: PREC.mul },
  "/": { ts: "/", prec: PREC.mul },
  "%": { ts: "%", prec: PREC.mul },
};

/** The unary operators, which keep their spelling in TypeScript. */
const UNARY_OPS: ReadonlySet<string> = new Set(["-", "+", "!"]);

/** The assignment operators, which keep their spelling in TypeScript. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** std.math (STD-005) prelude functions lowered to their `Math` function, as the JavaScript
 *  backend lowers them (`MATH_BUILTINS` in src/backend/js/emit.ts; `ln` is `Math.log`). The
 *  reference goes through `globalThis` so that a Setu declaration named `Math` cannot shadow
 *  it — the same shape the JavaScript emitter uses for its math builtins (audit finding B-04).
 *  Integer division and the remainder do not go through `Math` at all: they lower to the shim's
 *  `idiv` and `mod`, which trap on a zero divisor (audit finding B-06). */
const MATH_BUILTINS: Readonly<Record<string, string>> = {
  abs: "globalThis.Math.abs",
  min: "globalThis.Math.min",
  max: "globalThis.Math.max",
  floor: "globalThis.Math.floor",
  ceil: "globalThis.Math.ceil",
  round: "globalThis.Math.round",
  sqrt: "globalThis.Math.sqrt",
  ln: "globalThis.Math.log",
  cos: "globalThis.Math.cos",
  sin: "globalThis.Math.sin",
  // the explicit numeric conversions (primitive-types.md)
  float: "Number",
  int: "globalThis.Math.trunc",
};

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result accessor methods that map to the runtime shim. The names are the Option and
 *  Result ones only: `map` and `andThen` are left alone, because on a list they are the
 *  JavaScript array methods and the emitter does not know a receiver's type. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "unwrap",
  unwrapOr: "unwrapOr",
  unwrapOrElse: "unwrapOrElse",
  unwrapErr: "unwrapErr",
  expect: "expect",
  isOk: "isOk",
  isErr: "isErr",
  isSome: "isSome",
  isNone: "isNone",
};

/** The names the emitted TypeScript reserves for its own tags: a struct field or an enum variant
 *  with one of these names would collide with the tag that carries the type, not with a value
 *  (E8957). */
const RESERVED_FIELD_NAMES: ReadonlySet<string> = new Set(["__type", "__proto__"]);

/** The names a struct, enum or type alias cannot take in the emitted module: the TypeScript
 *  keywords, the type and value names the runtime shim declares (`Option`, `Result`, `print`,
 *  the namespace), and the Option/Result constructors a call site lowers to the shim (E8958). */
const RESERVED_TYPE_NAMES: ReadonlySet<string> = new Set([
  "any",
  "as",
  "asserts",
  "async",
  "await",
  "bigint",
  "boolean",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "constructor",
  "continue",
  "debugger",
  "declare",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "global",
  "if",
  "implements",
  "import",
  "in",
  "infer",
  "instanceof",
  "interface",
  "is",
  "keyof",
  "let",
  "module",
  "namespace",
  "never",
  "new",
  "null",
  "number",
  "object",
  "of",
  "package",
  "private",
  "protected",
  "public",
  "readonly",
  "require",
  "return",
  "satisfies",
  "set",
  "static",
  "string",
  "super",
  "switch",
  "symbol",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "unique",
  "unknown",
  "var",
  "void",
  "while",
  "with",
  "yield",
  // The runtime shim's own declarations and the constructors a call site lowers to it.
  "Option",
  "Result",
  "print",
  RUNTIME_NAME,
  "Some",
  "Ok",
  "Err",
  "None",
  // The globals the emitted module's own text refers to (WP-039). The type text names `Array`,
  // `Map` and `Set` for the collection constructors and `Promise<T>` for an async function's
  // result; the runtime shim's text names `Record` and `Readonly` in its type annotations and
  // `Object`, `Number`, `String`, `Error`, `RangeError`, `JSON` and `console` in its values. A
  // declaration of one of these names shadows the global for the whole module, the shim
  // included, and the module stops type-checking: `struct Record { ... }` makes every
  // `Record<string, unknown>` in the shim "Type 'Record' is not generic".
  "Array",
  "Map",
  "Set",
  "Promise",
  "Record",
  "Readonly",
  "Object",
  "Number",
  "String",
  "Error",
  "RangeError",
  "JSON",
  "console",
]);

const INDENT = "  ";

/** One rendered expression: its text and the TypeScript precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** What an expression the emitter cannot write out is replaced by. It type-checks in every
 *  position (`never` is assignable to everything), so one unsupported expression does not
 *  produce a cascade of TypeScript errors, and the parentheses make it safe as an operand. */
const UNEMITTED_EXPRESSION = "(undefined as never)";

/** The emitter of one module. One instance per call: no state is shared between runs. */
class TsEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** Whether any declaration of this module is exported. When none is, the emitter writes
   *  `export {};` at the end so that the file is an ES module rather than a global script: two
   *  emitted modules in one program then do not share a global scope, and the shim's `print`
   *  shadows the DOM's `print(): void` global instead of colliding with it. */
  private exported = false;

  /** The type writer, bound to this emitter's own diagnostic sink. */
  private readonly types: TsTypeWriter;

  constructor(private readonly inlineRuntime: boolean) {
    this.types = new TsTypeWriter((code, span, detail) => this.report(code, span, detail));
  }

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu TS backend (WP-038). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    if (this.inlineRuntime) {
      this.line("");
      this.line("// ---- Setu runtime shim (src/backend/ts/runtime.ts) ----");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    this.emitImports(module);
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    if (module.init.statements.length > 0 || module.init.value !== null) {
      this.line("");
      this.line("// ---- module initialiser ----");
      this.emitBlockBody(module.init, 0, "discard");
    }
    if (!this.exported) {
      this.line("");
      this.line("export {};");
    }
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The import section: one comment and one E8956 per import. The backend does not map the
   *  standard library, or another module of the program, to a TypeScript module yet. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8956", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the TS backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.line(`const ${declaration.name} = ${this.expr(declaration.value, 0)};`);
        return;
      case "struct":
        this.emitStruct(declaration);
        return;
      case "enum":
        this.emitEnum(declaration);
        return;
      case "typeAlias":
        this.emitTypeAlias(declaration);
        return;
      default:
        this.report("E8951", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(`// ${declaration.kind} '${declaration.name}' is not emitted by the TS backend yet.`);
        return;
    }
  }

  /** A struct is an interface plus the factory the runtime's `structType` returns, cast to a
   *  typed constructor: one parameter per field, in field order (the layout contract). `Point(1,
   *  2)` in Setu emits as `Point(1, 2)` and `p.x` as `p.x`, and both `Point`s — the type and the
   *  value — keep their name. */
  private emitStruct(declaration: HirStruct): void {
    if (!this.checkTypeName(declaration.name, declaration.span, "struct")) return;
    this.checkBounds(declaration.generics);
    const suffix = typeParamList(declaration.generics);
    const applied = appliedType(declaration.name, declaration.generics);
    const fields = declaration.fields.map((field) => ({ field, type: this.types.text(field.type) }));
    if (fields.length === 0) {
      this.line(`interface ${declaration.name}${suffix} { }`);
    } else {
      this.line(`interface ${declaration.name}${suffix} {`);
      for (const { field, type } of fields) {
        if (RESERVED_FIELD_NAMES.has(field.name)) {
          this.report("E8957", field.span, `field '${field.name}' of struct '${declaration.name}'`);
          this.line(
            `  // field '${field.name}' of struct '${declaration.name}' is a name the emitted TypeScript reserves.`,
          );
        }
        this.line(`  ${field.name}: ${type};`);
      }
      this.line("}");
    }
    const signature = fields.map(({ field, type }) => `${field.name}: ${type}`).join(", ");
    const genericPrefix =
      declaration.generics.length === 0
        ? ""
        : `<${declaration.generics.map((generic) => generic.name).join(", ")}>`;
    const fieldList = fields.map(({ field }) => JSON.stringify(field.name)).join(", ");
    this.line(
      `const ${declaration.name} = ${RUNTIME_NAME}.structType(${JSON.stringify(declaration.name)}, [${fieldList}]) as ${genericPrefix}(${signature}) => ${applied};`,
    );
  }

  /** An enum is a discriminated union `type` plus the namespace of tagged values: one property
   *  per variant, a function when the variant carries a payload and a value when it does not.
   *  The number in the emitted table is the payload arity. */
  private emitEnum(declaration: HirEnum): void {
    if (!this.checkTypeName(declaration.name, declaration.span, "enum")) return;
    this.checkBounds(declaration.generics);
    const params = declaration.generics.map((generic) => generic.name);
    const suffix = typeParamList(declaration.generics);
    const applied = appliedType(declaration.name, declaration.generics);
    const members = declaration.variants.map((variant) => {
      if (RESERVED_FIELD_NAMES.has(variant.name)) {
        this.report(
          "E8957",
          variant.span,
          `variant '${variant.name}' of enum '${declaration.name}'`,
        );
        this.line(
          `// variant '${variant.name}' of enum '${declaration.name}' is a name the emitted TypeScript reserves.`,
        );
      }
      return { variant, payload: variant.payload.map((type) => this.types.text(type)) };
    });
    const union = members.map(
      ({ variant, payload }) =>
        `{ readonly tag: ${JSON.stringify(variant.name)}; readonly payload: readonly [${payload.join(", ")}] }`,
    );
    this.line(
      `type ${declaration.name}${suffix} = ${union.length === 0 ? "never" : union.join(" | ")};`,
    );
    const arities = members
      .map(({ variant }) => `${variant.name}: ${variant.payload.length}`)
      .join(", ");
    const table = members.length === 0 ? "{}" : `{ ${arities} }`;
    if (members.length === 0) {
      this.line(
        `const ${declaration.name} = ${RUNTIME_NAME}.enumType(${JSON.stringify(declaration.name)}, ${table}) as Record<string, never>;`,
      );
      return;
    }
    this.line(
      `const ${declaration.name} = ${RUNTIME_NAME}.enumType(${JSON.stringify(declaration.name)}, ${table}) as {`,
    );
    for (const { variant, payload } of members) {
      const member = this.variantType(declaration.name, variant, payload, params);
      this.line(`  readonly ${variant.name}: ${member};`);
    }
    this.line("};");
  }

  /** The type of one variant member of an enum's value namespace. A variant that carries a
   *  payload is a function over its payload types; a unit variant is a value. A generic enum's
   *  members carry the enum's type parameters: the payload variant as function type parameters,
   *  the unit variant as `never` arguments (an empty payload fits any type). */
  private variantType(
    name: string,
    variant: HirVariant,
    payload: readonly string[],
    params: readonly string[],
  ): string {
    const args = payload.map((type, i) => `a${i}: ${type}`).join(", ");
    const applied = params.length === 0 ? name : `${name}<${params.join(", ")}>`;
    if (variant.payload.length === 0) {
      return params.length === 0 ? name : `${name}<${params.map(() => "never").join(", ")}>`;
    }
    return params.length === 0
      ? `(${args}) => ${applied}`
      : `<${params.join(", ")}>(${args}) => ${applied}`;
  }

  /** A type alias is a distinct name in the type checker and is kept as one here: the JS
   *  backend can only comment it out, TypeScript has `type`. */
  private emitTypeAlias(declaration: HirTypeAlias): void {
    if (!this.checkTypeName(declaration.name, declaration.span, "type alias")) return;
    this.line(`type ${declaration.name} = ${this.types.text(declaration.type)};`);
  }

  /** A struct, enum or type alias name that the emitted module cannot bind is reported (E8958)
   *  and the declaration is left out as a comment: emitting `interface class { ... }` would be a
   *  syntax error. */
  private checkTypeName(name: string, span: Span, kind: string): boolean {
    if (!RESERVED_TYPE_NAMES.has(name)) return true;
    this.report("E8958", span, `${kind} '${name}'`);
    this.line(`// ${kind} '${name}' cannot be emitted: '${name}' is reserved in the emitted TypeScript.`);
    return false;
  }

  /** A generic parameter bound (`T: Ord`) names a trait. Traits are not emitted as types in
   *  this package, so the bound cannot be written and is reported (E8960) rather than dropped
   *  in silence; the parameter keeps its name. */
  private checkBounds(generics: readonly HirGenericParam[]): void {
    for (const generic of generics) {
      if (generic.bound === null) continue;
      this.report("E8960", generic.span, `type parameter '${generic.name}' bounded by '${generic.bound}'`);
    }
  }

  /**
   * E8961: a `let` at the top of the function body that re-declares a parameter name. Setu lets a
   * local shadow a parameter; TypeScript has one flat scope per function, so the emitted
   * `const a = 5` inside `function f(a)` would be a redeclaration.
   */
  private checkShadowedParams(fn: HirFunction): void {
    const params = new Set(fn.params.map((param) => param.name));
    if (params.size === 0) return;
    for (const statement of fn.body.statements) {
      if (statement.kind === "letStmt" && params.has(statement.name)) {
        this.report("E8961", statement.span, `\`${statement.name}\``);
      }
    }
  }

  private emitFunction(fn: HirFunction): void {
    this.checkBounds(fn.generics);
    this.checkShadowedParams(fn);
    const params = fn.params.map((param) => this.paramText(param.name, param.type)).join(", ");
    const generics = typeParamList(fn.generics);
    const prefix = `${fn.exported ? "export " : ""}${fn.async ? "async " : ""}`;
    if (fn.exported) this.exported = true;
    const result = fn.async
      ? `Promise<${this.types.text(fn.returnType)}>`
      : this.types.text(fn.returnType);
    this.line(`${prefix}function ${fn.name}${generics}(${params}): ${result} {`);
    this.emitBlockBody(fn.body, 1, "return");
    this.line("}");
  }

  /** `name: T` when the source wrote a type for the parameter, `name` when it left it to
   *  inference (a lambda parameter): the target then infers it, as the Setu type checker would. */
  private paramText(name: string, type: HirType | null): string {
    return type === null ? name : `${name}: ${this.types.text(type)}`;
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a loop, a branch or a block: its statements, then the block's value
   *  — as `return value;` when the block is a function body (`mode: "return"`), as an expression
   *  statement when the block is a control-flow body or a plain block (`mode: "discard"`). */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    if (block.value === null) return;
    const value = this.expr(block.value, 0);
    this.line(mode === "return" ? `return ${value};` : `${value};`, depth);
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const keyword = stmt.mutable || stmt.initializer === null ? "let" : "const";
        const annotation = stmt.type === null ? "" : `: ${this.types.text(stmt.type)}`;
        const init = stmt.initializer === null ? "" : ` = ${this.expr(stmt.initializer, 0)}`;
        this.line(`${keyword} ${stmt.name}${annotation}${init};`, depth);
        return;
      }
      case "exprStmt":
        this.line(`${this.expr(stmt.expression, 0)};`, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while (${this.expr(stmt.condition, 0)}) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(`for (const ${binding} of ${this.expr(stmt.iterable, 0)}) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      }
      case "returnStmt":
        this.line(
          stmt.value === null ? "return;" : `return ${this.expr(stmt.value, 0)};`,
          depth,
        );
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`throw ${this.expr(stmt.value, 0)};`, depth);
        return;
      case "deferStmt":
        this.report("E8952", stmt.span, "'defer'");
        this.line("// defer is not emitted by the TS backend yet.", depth);
        return;
      case "guardStmt":
        this.line(`if (!(${this.expr(stmt.condition, 0)})) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "block":
        this.line("{", depth);
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.line("}", depth);
        return;
    }
  }

  /** `if` with its `else if` chain, each branch a block. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if (${this.expr(current.condition, 0)}) {`, depth);
    this.emitBlockBody(current.then, depth + 1, "discard");
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`} else if (${this.expr(current.condition, 0)}) {`, depth);
        this.emitBlockBody(current.then, depth + 1, "discard");
        continue;
      }
      this.line("} else {", depth);
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.line("}", depth);
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `_` for the wildcard. */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return pattern.name;
    if (pattern.kind === "wildcardPat") return "_";
    this.report("E8952", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try { ... } catch (name) { ... }`: the first catch clause only (see E8955). */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("try {", depth);
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    const first = stmt.catches[0];
    if (first === undefined) {
      this.line("} catch {", depth);
      this.line("}", depth);
      return;
    }
    if (stmt.catches.length > 1) {
      this.report("E8955", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    this.line(first.name === null ? "} catch {" : `} catch (${first.name}) {`, depth);
    this.emitBlockBody(first.body, depth + 1, "discard");
    this.line("}", depth);
  }

  // ---- expressions --------------------------------------------------------------------------

  /** Render `node`, parenthesised when its precedence is below `parentPrec`. */
  private expr(node: HirExpr, parentPrec: number): string {
    const rendered = this.exprPrec(node);
    return rendered.prec < parentPrec ? `(${rendered.text})` : rendered.text;
  }

  private exprPrec(node: HirExpr): Rendered {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return { text: `${RUNTIME_NAME}.none`, prec: PREC.postfix };
        return { text: node.name, prec: PREC.primary };
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "assign":
        return this.assign(node);
      case "member":
        return this.member(node);
      case "index": {
        const object = this.expr(node.object, 0);
        const index = this.expr(node.index, 0);
        return { text: `${RUNTIME_NAME}.index(${object}, ${index})`, prec: PREC.postfix };
      }
      case "listLiteral":
        this.report("E8952", node.span, "list literal");
        return { text: "undefined", prec: PREC.primary };
      case "matchExpr":
        this.report("E8952", node.span, "'match'");
        return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
    }
  }

  /** A literal keeps its source spelling, except where the target spells it differently:
   *  `none` is the runtime's empty Option, a raw string loses its `r` prefix, a triple-quoted
   *  string becomes a template literal, and a byte literal becomes its numeric value. */
  private literal(node: HirLiteral): Rendered {
    switch (node.literalKind) {
      case "none":
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.postfix };
      case "rawString":
        return { text: JSON.stringify(decodeRawString(node.text)), prec: PREC.primary };
      case "multilineString":
        return { text: templateLiteral(node.text), prec: PREC.primary };
      case "byte": {
        const value = decodeByte(node.text);
        if (value === null) {
          this.report("E8952", node.span, `byte literal ${node.text}`);
          return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
        }
        return { text: String(value), prec: PREC.primary };
      }
      case "int":
        if (!exactNumberLiteral(node.text)) {
          this.report("E8952", node.span, `integer literal ${node.text} would lose precision`);
          return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
        }
        return { text: canonicalIntLiteral(node.text), prec: PREC.primary };
      case "float":
      case "string":
      case "char":
      case "bool":
        return { text: node.text, prec: PREC.primary };
    }
  }

  private member(node: HirMember): Rendered {
    const object = node.object;
    // `1.x` is a syntax error in TypeScript: a numeric literal needs parentheses as an object.
    const numeric =
      object.kind === "literal" && (object.literalKind === "int" || object.literalKind === "float");
    const text = numeric
      ? `(${this.expr(object, 0)})`
      : this.expr(object, PREC.postfix);
    return { text: `${text}.${node.name}`, prec: PREC.postfix };
  }

  private call(node: HirCall): Rendered {
    const args = this.callArgs(node.args, []);
    if (node.callee.kind === "ident") {
      const ctor = Object.hasOwn(OPTION_CTORS, node.callee.name)
        ? OPTION_CTORS[node.callee.name]
        : undefined;
      if (ctor !== undefined) {
        return { text: `${RUNTIME_NAME}.${ctor}(${args.join(", ")})`, prec: PREC.postfix };
      }
      if (node.callee.name === "None") {
        return { text: `${RUNTIME_NAME}.none`, prec: PREC.postfix };
      }
      // Only a genuine prelude call is lowered: a user `fn round` of the same name is the one
      // that runs (audit B-01 — the HIR lowering marks the prelude call with `preludeCall`).
      const mathFn =
        node.preludeCall === true && Object.hasOwn(MATH_BUILTINS, node.callee.name)
          ? MATH_BUILTINS[node.callee.name]
          : undefined;
      if (mathFn !== undefined) {
        return { text: `${mathFn}(${args.join(", ")})`, prec: PREC.postfix };
      }
    }
    if (node.callee.kind === "member") {
      const method = Object.hasOwn(RESULT_METHODS, node.callee.name)
        ? RESULT_METHODS[node.callee.name]
        : undefined;
      if (method !== undefined) {
        const receiver = this.expr(node.callee.object, 0);
        return {
          text: `${RUNTIME_NAME}.${method}(${[receiver, ...args].join(", ")})`,
          prec: PREC.postfix,
        };
      }
      // `.len()` on a string or a list (LANG-030, the Len trait), lowered exactly as the
      // JavaScript backend lowers it: the shim reads `.length`, so the two targets agree on
      // the count, and still calls a struct's own `len` method when it has one.
      if (node.callee.name === "len" && node.args.length === 0) {
        const receiver = this.expr(node.callee.object, 0);
        return { text: `${RUNTIME_NAME}.len(${receiver})`, prec: PREC.postfix };
      }
    }
    const callee = this.expr(node.callee, PREC.postfix);
    return { text: `${callee}(${args.join(", ")})`, prec: PREC.postfix };
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one).
   *  A named argument loses its name: TypeScript has no named arguments (E8953). */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    for (const arg of args) {
      if (arg.name !== null) this.report("E8953", arg.span, `argument '${arg.name}'`);
      rendered.push(this.expr(arg.value, 0));
    }
    return rendered;
  }

  private binary(node: HirBinary): Rendered {
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than TypeScript's nullish coalescing.
    if (node.op === "??") {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      return { text: `${RUNTIME_NAME}.unwrapOr(${left}, ${right})`, prec: PREC.eq };
    }
    // `==`/`!=` are Setu's structural equality: the shim compares structs, enums, Options and
    // Results by shape, and primitives strictly.
    if (node.op === "==" || node.op === "!=") {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      const call = `${RUNTIME_NAME}.eq(${left}, ${right})`;
      return { text: node.op === "==" ? call : `!${call}`, prec: PREC.eq };
    }
    const op = BINARY_OPS[node.op];
    if (op === undefined) {
      this.report("E8954", node.span, `operator '${node.op}'`);
      return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
    }
    // `int / int` is integer division, truncated toward zero (audit finding A-12), and it traps
    // on a zero divisor (audit finding B-06), as the SIR `div` and the wasm `i64.div_s` do:
    // TypeScript's `/` gives Infinity, so the shim checks the divisor and truncates.
    if (node.op === "/" && node.intDivision === true) {
      const left = this.expr(node.left, PREC.mul);
      const right = this.expr(node.right, PREC.mul + 1);
      return { text: `${RUNTIME_NAME}.idiv(${left}, ${right})`, prec: PREC.primary };
    }
    // `%` is Setu's remainder: TypeScript's `a % b` is the operation itself, but a zero divisor
    // gives NaN where Setu traps (audit finding B-06), so the shim checks the divisor.
    if (node.op === "%") {
      const left = this.expr(node.left, PREC.mul);
      const right = this.expr(node.right, PREC.mul + 1);
      return { text: `${RUNTIME_NAME}.mod(${left}, ${right})`, prec: PREC.primary };
    }
    const left = this.expr(node.left, op.prec);
    const right = this.expr(node.right, op.prec + 1);
    return { text: `${left} ${op.ts} ${right}`, prec: op.prec };
  }

  private unary(node: HirUnary): Rendered {
    if (!UNARY_OPS.has(node.op)) {
      this.report("E8954", node.span, `operator '${node.op}'`);
      return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
    }
    const operand = this.expr(node.operand, PREC.unary);
    // `- -x` must not glue into `--x`.
    const glue = (node.op === "-" || node.op === "+") && operand.startsWith(node.op) ? " " : "";
    return { text: `${node.op}${glue}${operand}`, prec: PREC.unary };
  }

  private ifExpr(node: HirIfExpr): Rendered {
    const condition = this.expr(node.condition, PREC.conditional + 1);
    const thenText = this.blockAsExpr(node.then);
    const elseText =
      node.else.kind === "ifExpr"
        ? this.expr(node.else, PREC.conditional)
        : this.blockAsExpr(node.else);
    return { text: `${condition} ? ${thenText} : ${elseText}`, prec: PREC.conditional };
  }

  private lambda(node: HirLambda): Rendered {
    const params = node.params.map((param) => this.paramText(param.name, param.type)).join(", ");
    const body = node.body;
    if (body.kind !== "block") {
      return { text: `(${params}) => ${this.expr(body, PREC.assign)}`, prec: PREC.assign };
    }
    if (body.statements.length === 0) {
      const value = body.value === null ? "undefined" : this.expr(body.value, 0);
      return { text: `(${params}) => ${value}`, prec: PREC.assign };
    }
    const statements = this.blockStatements(body, "return");
    return { text: `(${params}) => { ${statements.join(" ")} }`, prec: PREC.assign };
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): Rendered {
    const left = this.expr(node.left, 0);
    const right = node.right;
    if (right.kind === "call") {
      const args = this.callArgs(right.args, [left]);
      const callee = this.expr(right.callee, PREC.postfix);
      return { text: `${callee}(${args.join(", ")})`, prec: PREC.postfix };
    }
    if (right.kind === "ident" || right.kind === "member") {
      const callee = this.expr(right, PREC.postfix);
      return { text: `${callee}(${left})`, prec: PREC.postfix };
    }
    this.report("E8952", node.span, "pipe into a non-callable expression");
    return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
  }

  private assign(node: HirAssign): Rendered {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E8954", node.span, `operator '${node.op}'`);
      return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
    }
    const value = this.expr(node.value, PREC.assign);
    if (node.target.kind === "index") {
      const object = this.expr(node.target.object, 0);
      const index = this.expr(node.target.index, 0);
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${value})`,
          prec: PREC.assign,
        };
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      const op = node.op.slice(0, 1);
      return {
        text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${read} ${op} ${value})`,
        prec: PREC.assign,
      };
    }
    if (node.target.kind === "ident" || node.target.kind === "member") {
      const target = this.expr(node.target, PREC.postfix);
      return { text: `${target} ${node.op} ${value}`, prec: PREC.assign };
    }
    this.report("E8952", node.span, "assignment to a non-place expression");
    return { text: UNEMITTED_EXPRESSION, prec: PREC.primary };
  }

  /** A block in expression position: its value when it has no statements, else an arrow IIFE
   *  that returns the value. */
  private blockAsExpr(block: HirBlock): string {
    if (block.statements.length === 0) {
      return block.value === null ? "undefined" : this.expr(block.value, 0);
    }
    const statements = this.blockStatements(block, "return");
    return `(() => { ${statements.join(" ")} })()`;
  }

  /** The statements of a block, one line each, and then its value: `return value;` when the
   *  block is a function or arrow body (`mode: "return"`), an expression statement otherwise.
   *  Rendered into a scratch buffer, so the result can be joined onto one line. */
  private blockStatements(block: HirBlock, mode: "return" | "discard"): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      for (const statement of block.statements) this.emitStmt(statement, 0);
      if (block.value !== null) {
        const value = this.expr(block.value, 0);
        this.line(mode === "return" ? `return ${value};` : `${value};`, 0);
      }
      return this.lines;
    } finally {
      this.lines = saved;
    }
  }

  // ---- output -------------------------------------------------------------------------------

  private line(text: string, depth = 0): void {
    this.lines.push(text.length === 0 ? "" : `${INDENT.repeat(depth)}${text}`);
  }

  private report(code: TsBackendDiagnosticCode, span: Span, detail: string): void {
    const record = TS_BACKEND_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }
}

/** Emit one HIR module as TypeScript source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitTsModule(module: HirModule, options: TsEmitOptions = {}): TsEmitResult {
  const emitter = new TsEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type helpers -----------------------------------------------------------------------------

/** The bracket suffix of a generic declaration: `<T, U>`, or the empty string when the
 *  declaration is not generic. */
function typeParamList(generics: readonly HirGenericParam[]): string {
  if (generics.length === 0) return "";
  return `<${generics.map((generic) => generic.name).join(", ")}>`;
}

/** The type a generic declaration is applied to itself with: `Box<T>`, or `Point` when the
 *  declaration is not generic. */
function appliedType(name: string, generics: readonly HirGenericParam[]): string {
  if (generics.length === 0) return name;
  return `${name}<${generics.map((generic) => generic.name).join(", ")}>`;
}

// ---- literal helpers --------------------------------------------------------------------------

/** Decode a raw string (`r"..."`, `r'...'`): only `\"` and `\\` are escapes; every other
 *  backslash is literal. Returns the text between the quotes. */
function decodeRawString(text: string): string {
  const quote = text.charAt(1);
  const content = text.slice(2, text.endsWith(quote) ? text.length - 1 : text.length);
  let out = "";
  for (let i = 0; i < content.length; i++) {
    const ch = content.charAt(i);
    if (ch === "\\" && i + 1 < content.length) {
      const next = content.charAt(i + 1);
      if (next === quote || next === "\\") {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** A triple-quoted string (`"""..."""`) as a template literal. The content is kept verbatim (no
 *  indentation stripping, which belongs to the string's own lowering); a backtick and a `${` are
 *  escaped so the template stays a template. */
function templateLiteral(text: string): string {
  const content = text.startsWith('"""') ? text.slice(3) : text;
  const inner = content.endsWith('"""') ? content.slice(0, content.length - 3) : content;
  const escaped = inner.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
  return `\`${escaped}\``;
}

/** The numeric value of a byte literal (`b'a'`, `b'\x7f'`), or `null` when it cannot be read. */
function decodeByte(text: string): number | null {
  if (!text.startsWith("b'")) return null;
  const inner = text.endsWith("'") ? text.slice(2, text.length - 1) : text.slice(2);
  if (inner === "\\\\" || inner === "\\'") return inner.charCodeAt(1);
  if (inner === "\\0") return 0;
  const hex = /^\\x([0-9a-fA-F]{2})$/.exec(inner);
  if (hex !== null) {
    const digits = hex[1];
    return digits === undefined ? null : Number.parseInt(digits, 16);
  }
  if (inner.length === 1) return inner.charCodeAt(0);
  return null;
}
