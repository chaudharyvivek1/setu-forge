/** Setu compiler — the Zig 0.13 backend: expressions, statements and declarations (WP-099).
 *
 * `emitZigModule(hir)` lowers one HIR module to Zig source text. The input is the same
 * `HirModule` the other backends take from `src/hir/lower.ts`, and the set of constructs is the
 * one the Dart backend (`src/backend/dart/emit.ts`) and the Go backend
 * (`src/backend/go/emit.ts`) emit. Zig adds three things the plan's Zig page
 * (`docs/setu-plan/04-backends/zig.md`) names for this target: a struct as a record builder, a
 * `match` over enum variants as a Zig `switch`, and `defer` as Zig's own `defer`.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: one tagged union, `SetuValue`
 *
 * Zig is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`), so WP-099
 * gives every Setu value one Zig type, `SetuValue`: a `union(enum)` of the runtime shim
 * (`src/backend/zig/runtime.ts`) with one field per shape — `none`, `some`, `ok`, `err`, `int`,
 * `double`, `boolean`, `text`, `list`, `record`, `function` and `variant`. Every Setu binding is
 * a `SetuValue`, every Setu function is `fn f(a: SetuValue) SetuValue`, and every operator is a
 * helper that switches on the shape of its operands. Typed emission — a Zig `i64` per Setu `int`,
 * a Zig struct per Setu struct that travels as itself — is the package that maps Setu types, and
 * it replaces this erasure rather than adding to it.
 *
 * ## What is emitted
 *
 *   - the header comment, `const std = @import("std");` and the runtime shim
 *     (`runtime: "inline"`, the default), so `zig build-exe module.zig` builds the module on its
 *     own — no `build.zig`, no package, no import but `std`;
 *   - every function declaration as a top-level `fn name(a: SetuValue, ...) SetuValue`; types,
 *     generics and effect annotations are erased. The body ends in a `return`, because a Zig
 *     function must return on every path: the block's value expression is the returned value, and
 *     a body with no value ends in `return setuNone;` unless its last statement already exits;
 *   - a Setu struct as a record builder `fn SetuStruct_Point(x: SetuValue, y: SetuValue)
 *     SetuValue` that returns `setuRecord(&.{ .{ .name = "x", .value = x }, ... })`, and a
 *     construction `Point(1, 2)` as a call of it;
 *   - a Setu enum as one top-level constant per variant, `SetuVariant_Colour_Red = setuVariant(
 *     "Colour", "Red", 0)`, where the third argument is the variant's position in the enum (what
 *     a `switch` dispatches on). A variant with a payload is reported (E8809) and the enum is
 *     left out with a comment;
 *   - a module-level `const` as a container-level `var SetuConst_name: SetuValue = undefined;`
 *     that `main` fills in, in declaration order, before the module's statements run, because a
 *     Zig top-level `const` must be comptime-known and a Setu constant may call a function;
 *   - a type alias as `const Name = SetuValue;` — every Setu type is erased, so the alias names
 *     no distinct Zig type;
 *   - the module initialiser (the top-level statements) as the body of `pub fn main() void { }`,
 *     last, so it can call what is declared above it;
 *   - `let` as `const name: SetuValue = init;` and, when the binding is assigned somewhere later
 *     in its block, `var name: SetuValue = init;` — Zig rejects a `var` that is never mutated and
 *     a `const` that is, so the emitter decides by scanning the rest of the block. A binding the
 *     source left without a value starts as the empty Option (`setuNone`). A binding that is
 *     never read is followed by `_ = &name;`, because Zig rejects an unused local;
 *   - `if`/`else if`/`else`, `while (setuTruthy(cond)) { }`, `for x in iterable` as
 *     `var setuIter_1 = setuIter(iterable); while (setuIter_1.next()) |x| { }`, a nested block as
 *     a Zig block `{ ... }`, `return` as `return value;` or `return setuNone;`;
 *   - `defer body` as Zig's own `defer { ... }` — the one construct of the plan's feature matrix
 *     that Zig maps natively;
 *   - a closure (a Setu lambda) as a *lifted* top-level function plus an environment:
 *     `fn SetuClosure_1(env: []const SetuValue, args: []const SetuValue) SetuValue` binds each
 *     captured name from `env` with `setuArg` and each parameter from `args`, and the lambda
 *     site builds `setuFnValue(arity, setuEnv(&.{ captured, ... }), &SetuClosure_1)`. Zig has no
 *     nested functions, so the free variables of the lambda — the names its body reads that
 *     neither it nor an enclosing block binds and that are not module-level names — are what the
 *     environment holds. A module function used as a value becomes a wrapper with the same
 *     signature, `fn SetuWrap_add(env, args) SetuValue { return add(setuArg(args, 0), ...); }`;
 *   - an `if` expression as a labelled block `SetuIf_1: { if (cond) { ... break :SetuIf_1 a; }
 *     else { ... break :SetuIf_1 b; } }`, because the branches hold statements and Zig's own `if`
 *     expression cannot hold a statement;
 *   - `match` as a Zig `switch` when every arm is an enum variant of one module enum or a
 *     catch-all: `switch (setuVariantCode(setuSubject)) { 0 => ..., 2 => ..., else => ... }`
 *     inside a labelled block. A Zig `switch` dispatches only on comptime-known values and a Setu
 *     value is a runtime tagged union, so a match over literals, bindings or guards is the same
 *     labelled block with one `if (guard) break :SetuMatch_1 <value>;` per arm. An arm the emitter
 *     cannot see a catch-all for is closed with `break :SetuMatch_1 setuNoMatch();`;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as `setuBool(true)`/`setuBool(false)`; `none` and a bare `None` as
 *     `setuNone`; an int or float literal as written inside `setuInt`/`setuDouble`; a string
 *     literal re-encoded as a Zig string literal (a backslash, a quote and a control character
 *     escaped, every other character written as the UTF-8 it is), so the value is the same
 *     whatever escapes the source used; a triple-quoted string as a Zig string of its decoded
 *     content; a raw string as the string its raw escapes decode to; a char literal as a
 *     one-character text; a byte literal as its numeric value;
 *   - every operator as a runtime helper: `+ - * / %` as `setuAdd/setuSub/setuMul/setuDiv/setuMod`
 *     (`/` on two ints is integer division), `< <= > >=` as `setuLt/setuLe/setuGt/setuGe`,
 *     `==`/`!=` as `setuEq(a, b)` / `!setuEq(a, b)`, `!` as `setuNot`, unary `-`/`+` as
 *     `setuNeg`/`setuPos`, `and`/`or` as `setuBool(setuTruthy(a) and setuTruthy(b))` /
 *     `setuBool(setuTruthy(a) or setuTruthy(b))` (Zig's `and`/`or` short-circuit, so the program's
 *     short-circuit is preserved), and `a ?? b` as `setuUnwrapOr(a, b)`, the default of an absent
 *     Option;
 *   - a condition that is not already a comparison or a negation is wrapped in `setuTruthy`,
 *     because a Zig `if` needs a `bool` and the erased value is a `SetuValue`; a comparison used
 *     as a value is wrapped in `setuBool(...)`;
 *   - `x[i]` as the bounds-checked `setuIndex(x, i)`, `x[i] = v` as `setuIndexSet(x, i, v)`, and
 *     `p.x` / `p.x = v` as `setuField(p, "x")` / `setuFieldSet(p, "x", v)`; a write to an index or
 *     a field is assigned back to the binding, because a record and a list are copied on write;
 *   - `Some`/`Ok`/`Err` as `setuSome`/`setuOk`/`setuErr`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes `setuUnwrapOr(x, setuInt(0))`);
 *   - `print(x)` as `setuPrint(&.{x})`, which writes the Setu printable form;
 *   - a Setu name that is a Zig keyword, a Zig builtin type, a name the emitted file binds (`main`,
 *     `std`) or a name that starts with `setu` or `Setu` is emitted with one trailing underscore
 *     (`const` -> `const_`), at every use. A local that would shadow another binding, or a
 *     module-level declaration, is renamed with a numeric suffix (`x_1`) at every use inside its
 *     scope, because Zig rejects a shadowing local. The rule is applied consistently, so the
 *     rename never changes what a program means.
 *
 * ## What is reported, never dropped silently
 *
 * Imports (E8805), declarations this package does not emit — a trait, an impl, an agent (E8801) —,
 * an enum variant with a payload (E8809), constructs without a Zig form in this package —
 * `try`/`catch`, `throw`, `guard`, `async fn`, an assignment used as an expression, a compound
 * assignment to an index or a field, an assignment to a binding Zig cannot assign to (a
 * parameter, a `for` binding, a captured value), a for-loop pattern other than a name, a match
 * pattern without a guard form, a guard over a binding (`x if x > 10`) (E8802) —, an operator
 * outside the mapped table (E8803), a call target the module binds nowhere — not a function, not
 * a struct, not a local (E8804) —, a named argument (E8806, passed positionally), the wrong
 * number of arguments for a struct (E8807) and an arm after a catch-all arm (E8808). Every code
 * is a record of `ZIG_BACKEND_DIAGNOSTIC_RECORDS` (`src/backend/zig/diagnostics.ts`), and the
 * E88xx block is this backend's own.
 *
 * ## Not in this package
 *
 * `async`/`await` and threads (the plan's mapping for Setu's `async` and `threads`), error unions
 * for `Result` (the plan's `exceptions`), generics monomorphisation through `comptime`, typed
 * emission and a source map are later packages. A closure cannot assign to a value it captured:
 * its environment is a copy, so the assignment is reported (E8802) rather than silently lost. The
 * value of an `if` *statement* whose branches end in a value is dropped, as it is in every backend
 * of this package: the HIR's `ifStmt` has no value, and an `if` in value position is the `ifExpr`
 * the emitter does emit. There is no Zig toolchain in the sandbox this package was written in, so
 * the emitted text is checked structurally by `tests/backend/zig-emit.test.ts` and not by
 * `zig build-exe`.
 *
 * Plan: BACK-017 (Zig 0.13 backend), WP-099.
 */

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
  HirExprStmt,
  HirForStmt,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLetStmt,
  HirLiteral,
  HirMatchArm,
  HirMatchExpr,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirUnary,
  HirWhileStmt,
} from "../../hir/hir.js";
import { ZIG_BACKEND_DIAGNOSTIC_RECORDS, type ZigBackendDiagnosticCode } from "./diagnostics.js";
import { RUNTIME_PREFIX, SETU_NONE, SETU_VALUE_TYPE, runtimeLines } from "./runtime.js";

export { ZIG_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";
export type { ZigBackendDiagnosticCode } from "./diagnostics.js";

/** Options of one emit run. */
export interface ZigEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so
   *  `zig build-exe module.zig` builds it on its own; `"none"` omits it, for a caller that keeps
   *  the shim in another file of the same module. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the Zig text and the pass's own diagnostics. */
export interface ZigEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- operators ---------------------------------------------------------------------------------

/** The binary operators that lower to one runtime helper of the same shape. */
const BINARY_HELPERS: Readonly<Record<string, string>> = {
  "+": "setuAdd",
  "-": "setuSub",
  "*": "setuMul",
  "/": "setuDiv",
  "%": "setuMod",
};

/** The unary operators that lower to a runtime helper. */
const UNARY_HELPERS: Readonly<Record<string, string>> = {
  "!": "setuNot",
  "-": "setuNeg",
  "+": "setuPos",
};

/** The assignment operators, which the emitter maps to an assignment or a runtime helper. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to a helper of the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "setuSome",
  Ok: "setuOk",
  Err: "setuErr",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E8804) and emitted as `setuMethodCall`, because a `SetuValue`
 *  has no methods of its own. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "setuUnwrap",
  unwrapOr: "setuUnwrapOr",
  unwrapOrElse: "setuUnwrapOrElse",
  unwrapErr: "setuUnwrapErr",
  expect: "setuExpect",
  isSome: "setuIsSome",
  isNone: "setuIsNone",
  isOk: "setuIsOk",
  isErr: "setuIsErr",
};

// ---- names -------------------------------------------------------------------------------------

/** The Zig keywords. A Setu name spelled like one is emitted with a trailing underscore. */
const ZIG_KEYWORDS: ReadonlySet<string> = new Set([
  "addrspace",
  "align",
  "allowzero",
  "and",
  "anyframe",
  "anytype",
  "asm",
  "async",
  "await",
  "break",
  "callconv",
  "catch",
  "comptime",
  "const",
  "continue",
  "defer",
  "else",
  "enum",
  "errdefer",
  "error",
  "export",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "inline",
  "linksection",
  "noalias",
  "noinline",
  "nosuspend",
  "null",
  "opaque",
  "or",
  "orelse",
  "packed",
  "pub",
  "resume",
  "return",
  "struct",
  "suspend",
  "switch",
  "test",
  "threadlocal",
  "true",
  "try",
  "undefined",
  "union",
  "unreachable",
  "usingnamespace",
  "var",
  "volatile",
  "while",
]);

/** The names a Zig file already means: the builtin types and the names the emitted file binds
 *  (`std`, `main`) plus the value type the shim defines. A Setu declaration of one would shadow
 *  something the emitted file needs, so it is renamed with a trailing underscore. */
const ZIG_RESERVED: ReadonlySet<string> = new Set([
  "SetuValue",
  "anyopaque",
  "bool",
  "c_char",
  "c_int",
  "c_long",
  "c_longdouble",
  "c_longlong",
  "c_short",
  "c_uint",
  "c_ulong",
  "c_ulonglong",
  "c_ushort",
  "comptime_float",
  "comptime_int",
  "f128",
  "f16",
  "f32",
  "f64",
  "f80",
  "i128",
  "i16",
  "i32",
  "i64",
  "i8",
  "isize",
  "main",
  "noreturn",
  "std",
  "type",
  "u128",
  "u16",
  "u32",
  "u64",
  "u8",
  "usize",
  "void",
]);

const INDENT = "    ";

// ---- the emitter -------------------------------------------------------------------------------

/** One binding the emitter has declared: the Zig spelling and whether Zig may assign to it. */
interface Binding {
  readonly zig: string;
  readonly immutable: boolean;
}

/** One lexical scope of the emitter: the Setu names it binds, and the names that hold a closure
 *  (a lambda), so a call of one becomes `setuCall` rather than a direct call. */
interface Scope {
  readonly bindings: Map<string, Binding>;
  readonly lambdas: Set<string>;
}

/** How one match arm reads the subject: the guard that tests it, the name a catch-all binds, and
 *  the enum variant code the arm stands for when it is an enum arm. */
interface GuardInfo {
  readonly guard: string | null;
  readonly binding: string | null;
  readonly catchAll: boolean;
  readonly code: number | null;
  readonly enumName: string | null;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class ZigEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, and their arity: a call knows what it may emit by
   *  name, and a function used as a value becomes a wrapper that forwards that many arguments. */
  private readonly functions: Map<string, number> = new Map();

  /** The module's structs, by Setu name: a construction `Point(1, 2)` is `SetuStruct_Point(...)`. */
  private readonly structs: Map<string, HirStruct> = new Map();

  /** The module's enums, by Setu name. */
  private readonly enums: Map<string, HirEnum> = new Map();

  /** Every variant of a module enum, by Setu variant name: a reference to `Red` is
   *  `SetuVariant_Colour_Red`, and a match over it dispatches on its code. */
  private readonly variants: Map<
    string,
    { readonly enumName: string; readonly variant: string; readonly code: number }
  > = new Map();

  /** The Zig names the module binds at file scope, so a local never shadows one of them. */
  private readonly moduleNames: Set<string> = new Set();

  /** The Setu names that are module-level declarations: a lambda does not capture those. */
  private readonly moduleSetuNames: Set<string> = new Set(["None", "Ok", "Err", "Some", "print"]);

  /** The scopes of the bindings the emitter knows, innermost last. A lifted closure body is
   *  emitted with a scope stack of its own, because a lifted function sees none of the locals of
   *  the function that builds it. */
  private scopes: Scope[] = [];

  /** The lifted closure functions and the wrappers of functions used as values, in the order
   *  they were first needed. */
  private readonly closures: string[] = [];

  /** The wrappers emitted so far, by Setu function name. */
  private readonly wrappers: Map<string, string> = new Map();

  /** The module-level constants, emitted as container-level `var`s that `main` fills in. */
  private readonly constants: { readonly zig: string; readonly value: HirExpr }[] = [];

  /** The Setu names of the module-level constants, so a reference to one is its global's name
   *  even before the constant itself has been emitted. */
  private readonly constNames: Set<string> = new Set();

  private closureCount = 0;
  private matchCount = 0;
  private ifCount = 0;
  private loopCount = 0;
  private armCount = 0;

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Zig backend (WP-099). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line("// Build as one file: zig build-exe module.zig");
    this.line('const std = @import("std");');
    this.collectModule(module);
    this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    if (this.constants.length > 0) {
      this.line("");
      this.line("// ---- module constants ----");
      for (const constant of this.constants) {
        this.line(`var ${constant.zig}: ${SETU_VALUE_TYPE} = undefined;`);
      }
    }
    // `main` is emitted into a buffer of its own, because a lambda in a top-level statement lifts
    // a closure that must be written before the entry point that calls it.
    const mainText = this.capture(() => this.emitMain(module));
    if (this.closures.length > 0) {
      this.line("");
      this.line("// ---- lifted closures ----");
      this.line("");
      for (const closure of this.closures) {
        this.line(closure);
        this.line("");
      }
    }
    this.line("");
    this.line(mainText);
    const body: string[] = [];
    for (const text of this.lines) {
      if (
        text === "" &&
        body.length >= 2 &&
        body[body.length - 1] === "" &&
        body[body.length - 2] === ""
      ) {
        continue;
      }
      body.push(text);
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The entry point: the module's constants, then the module's top-level statements. */
  private emitMain(module: HirModule): void {
    this.line("pub fn main() void {");
    this.pushScope();
    for (const constant of this.constants) {
      this.line(`${constant.zig} = ${this.expr(constant.value)};`, 1);
    }
    this.emitBlockBody(module.init, 1, "discard");
    this.popScope();
    this.line("}");
  }

  /** The table of what the module declares: the functions with their arity, the structs, the
   *  enums with the code of every variant, and the Zig names a local must not shadow. */
  private collectModule(module: HirModule): void {
    this.moduleNames.add("main");
    this.moduleNames.add("std");
    this.moduleNames.add(SETU_VALUE_TYPE);
    for (const declaration of module.declarations) {
      this.moduleSetuNames.add(declaration.name);
      switch (declaration.kind) {
        case "function":
          this.functions.set(declaration.name, declaration.params.length);
          this.moduleNames.add(zigIdent(declaration.name));
          break;
        case "struct":
          this.structs.set(declaration.name, declaration);
          this.moduleNames.add(structName(declaration.name));
          break;
        case "enum":
          this.enums.set(declaration.name, declaration);
          for (const [index, variant] of declaration.variants.entries()) {
            this.variants.set(variant.name, {
              enumName: declaration.name,
              variant: variant.name,
              code: index,
            });
            this.moduleNames.add(variantName(declaration.name, variant.name));
            this.moduleSetuNames.add(variant.name);
          }
          break;
        case "const":
          this.moduleNames.add(constantName(declaration.name));
          this.constNames.add(declaration.name);
          break;
        case "typeAlias":
          this.moduleNames.add(zigIdent(declaration.name));
          break;
        default:
          break;
      }
    }
  }

  /** The import section: an import is not mapped to a Zig module yet, so it is a comment and an
   *  E8805 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8805", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Zig backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "struct":
        this.emitStruct(declaration);
        return;
      case "enum":
        this.emitEnum(declaration);
        return;
      case "const": {
        // A Zig top-level `const` must be comptime-known, and a Setu constant may call a function,
        // so the constant is a container-level `var` that `main` fills in, in declaration order.
        this.constants.push({ zig: constantName(declaration.name), value: declaration.value });
        this.line(`// const ${declaration.name} = ... (assigned at the top of main)`);
        return;
      }
      case "typeAlias":
        // Every Setu type is erased to SetuValue, so the alias names no distinct Zig type.
        this.line(`const ${zigIdent(declaration.name)} = ${SETU_VALUE_TYPE};`);
        this.line("");
        return;
      default:
        this.report("E8801", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Zig backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async) this.report("E8802", fn.span, `async fn '${fn.name}'`);
    const name = zigIdent(fn.name);
    this.pushScope();
    const params = fn.params.map((param) => this.declare(param.name, true));
    const signature = fn.params
      .map((param, index) => `${SETU_VALUE_TYPE} ${params[index] ?? zigIdent(param.name)}`)
      .join(", ");
    this.line(`fn ${name}(${signature}) ${SETU_VALUE_TYPE} {`);
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindLambda(param.name);
    }
    this.emitBlockBody(fn.body, 1, "return");
    this.popScope();
    this.line("}");
    this.line("");
  }

  /** A Setu struct as a record builder: one `SetuValue` parameter per field, in declaration
   *  order, and a `setuRecord` of the name/value pairs. */
  private emitStruct(declaration: HirStruct): void {
    const name = structName(declaration.name);
    const fields = declaration.fields.map((field) => ({
      setu: field.name,
      zig: zigIdent(field.name),
    }));
    this.line(
      `// struct ${declaration.name} { ${declaration.fields.map((f) => f.name).join(", ")} }`,
    );
    this.line(`fn ${name}(${fields.map((field) => `${SETU_VALUE_TYPE} ${field.zig}`).join(", ")}) ${SETU_VALUE_TYPE} {`);
    if (fields.length === 0) {
      this.line(`return setuRecord(&.{});`, 1);
    } else {
      this.line(`return setuRecord(&.{`, 1);
      for (const field of fields) {
        this.line(`.{ .name = ${zigString(field.setu)}, .value = ${field.zig} },`, 2);
      }
      this.line(`});`, 1);
    }
    this.line("}");
    this.line("");
  }

  /** A Setu enum as one top-level constant per variant. The constant carries the variant's name
   *  and its code — the variant's position in the enum — which is what a `switch` over a match
   *  dispatches on. A variant that carries a payload has no Zig form here, so the enum is
   *  reported (E8809) and left out with a comment. */
  private emitEnum(declaration: HirEnum): void {
    const payload = declaration.variants.find((variant) => variant.payload.length > 0);
    if (payload !== undefined) {
      this.report("E8809", declaration.span, `enum '${declaration.name}' variant '${payload.name}'`);
      this.line(`// enum '${declaration.name}' is not emitted by the Zig backend yet.`);
      this.line("");
      return;
    }
    if (declaration.variants.length === 0) {
      this.line(`// enum '${declaration.name}' has no variants to emit.`);
      this.line("");
      return;
    }
    this.line(
      `// enum ${declaration.name} { ${declaration.variants.map((variant) => variant.name).join(", ")} }`,
    );
    for (const [index, variant] of declaration.variants.entries()) {
      this.line(
        `const ${variantName(declaration.name, variant.name)}: ${SETU_VALUE_TYPE} = setuVariant(${zigString(declaration.name)}, ${zigString(variant.name)}, ${index});`,
      );
    }
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value
   *  when the block has one, the empty Option otherwise — because a Zig function must return on
   *  every path. A control-flow body (`mode: "discard"`) drops the value into `_ = ...`. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const [index, statement] of block.statements.entries()) {
      this.emitStmt(statement, depth, block, index);
    }
    const value = block.value;
    if (value !== null) {
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)};`, depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text};`, depth);
      else this.line(`_ = ${text};`, depth);
      return;
    }
    if (mode === "return" && !blockExits(block)) this.line(`return ${SETU_NONE};`, depth);
  }

  private emitStmt(stmt: HirStmt, depth: number, block: HirBlock, index: number): void {
    switch (stmt.kind) {
      case "letStmt":
        this.emitLetStmt(stmt, depth, block, index);
        return;
      case "exprStmt":
        this.emitExprStmt(stmt, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.emitWhileStmt(stmt, depth);
        return;
      case "forStmt":
        this.emitForStmt(stmt, depth);
        return;
      case "returnStmt":
        this.line(
          stmt.value === null ? `return ${SETU_NONE};` : `return ${this.expr(stmt.value)};`,
          depth,
        );
        return;
      case "deferStmt":
        // Zig's own `defer`: the body runs when the enclosing block leaves, as the plan's feature
        // matrix maps it.
        this.line("defer {", depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
      case "tryStmt":
        this.report("E8802", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the Zig backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E8802", stmt.span, "'throw'");
        this.line("// throw is not emitted by the Zig backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E8802", stmt.span, "'guard'");
        this.line("// guard is not emitted by the Zig backend yet.", depth);
        return;
      case "block":
        // A nested block is a Zig block statement: it opens a scope and takes no value.
        this.line("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  /** An expression statement: an assignment, or any other expression. Zig rejects an ignored
   *  value, so every other expression is discarded with `_ = ...`. */
  private emitExprStmt(stmt: HirExprStmt, depth: number): void {
    const expression = stmt.expression;
    if (expression.kind === "assign") {
      this.emitAssign(expression, depth);
      return;
    }
    this.line(`_ = ${this.expr(expression)};`, depth);
  }

  /** A binding: `const` when the rest of the block never assigns to it, `var` when it does,
   *  because Zig rejects both a `var` that is never mutated and an assignment to a `const`. A
   *  binding the source left without a value starts as the empty Option. */
  private emitLetStmt(stmt: HirLetStmt, depth: number, block: HirBlock, index: number): void {
    const uses = scanBlockUses(block, index + 1, stmt.name);
    const mutable = uses.assigned;
    const name = this.declare(stmt.name, !mutable);
    const keyword = mutable ? "var" : "const";
    if (stmt.initializer === null) {
      this.line(`${keyword} ${name}: ${SETU_VALUE_TYPE} = ${SETU_NONE};`, depth);
      return;
    }
    if (this.holdsClosure(stmt.initializer)) this.bindLambda(stmt.name);
    this.line(`${keyword} ${name}: ${SETU_VALUE_TYPE} = ${this.expr(stmt.initializer)};`, depth);
    // Zig rejects a local that is never read, so a binding the rest of the block never reads is
    // marked as used by taking its address.
    if (!uses.read) this.line(`_ = &${name};`, depth);
  }

  /** `if` with its `else if` chain. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if (${this.cond(current.condition)}) {`, depth);
    this.pushScope();
    this.emitBlockBody(current.then, depth + 1, "discard");
    this.popScope();
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`} else if (${this.cond(current.condition)}) {`, depth);
        this.pushScope();
        this.emitBlockBody(current.then, depth + 1, "discard");
        this.popScope();
        continue;
      }
      this.line("} else {", depth);
      this.pushScope();
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.popScope();
      this.line("}", depth);
      return;
    }
  }

  private emitWhileStmt(stmt: HirWhileStmt, depth: number): void {
    // `while true` is spelled as Zig's own `while (true)`, the one loop the compiler knows never
    // falls through, which is what the statement-exit analysis assumes of it.
    const condition = isTrueLiteral(stmt.condition) ? "true" : this.cond(stmt.condition);
    this.line(`while (${condition}) {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `for x in iterable`: a cursor of the shim and a Zig `while` over its optional result. A
   *  wildcard pattern binds nothing, so the loop binds the shim's own name; any other pattern is
   *  reported (E8802) and the loop binds it. */
  private emitForStmt(stmt: HirForStmt, depth: number): void {
    const iterable = this.expr(stmt.iterable);
    const id = (this.loopCount += 1);
    const pattern = stmt.pattern;
    let bound: string | null = null;
    if (pattern.kind === "identPat") {
      if (pattern.name !== "_") bound = pattern.name;
    } else if (pattern.kind !== "wildcardPat") {
      this.report("E8802", stmt.span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`var setuIter_${id} = setuIter(${iterable});`, depth);
    this.pushScope();
    const loopVariable = bound === null ? "setuItem" : this.declare(bound, true);
    this.line(`while (setuIter_${id}.next()) |${loopVariable}| {`, depth);
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `target op value` in statement position. A compound assignment to a name reads the name back
   *  through the operator's helper; a compound assignment to an index or a field would evaluate
   *  the place twice, so it is reported (E8802). An assignment to a binding Zig cannot assign to
   *  — a parameter, a `for` binding, a value a closure captured — is reported too. */
  private emitAssign(node: HirAssign, depth: number): void {
    const op = node.op;
    if (!ASSIGN_OPS.has(op)) {
      this.report("E8803", node.span, `operator '${op}'`);
      this.line("// assignment with an operator the Zig backend does not map.", depth);
      return;
    }
    const value = this.expr(node.value);
    const target = node.target;
    if (target.kind === "ident") {
      const binding = this.bindingOf(target.name);
      if (binding !== undefined && binding.immutable) {
        this.report("E8802", node.span, `assignment to '${target.name}', which Zig cannot assign to`);
        this.line(
          `// assignment to '${target.name}' is not emitted: a Zig parameter, loop binding and captured value are constants.`,
          depth,
        );
        return;
      }
      const name = this.zigFor(target.name);
      if (op === "=") {
        this.line(`${name} = ${value};`, depth);
      } else {
        const helper = op === "+=" ? "setuAdd" : "setuSub";
        this.line(`${name} = ${helper}(${name}, ${value});`, depth);
      }
      return;
    }
    if (op !== "=") {
      this.report("E8802", node.span, `compound assignment to a ${placeName(target)}`);
      this.line(
        `// compound assignment to a ${placeName(target)} is not emitted by the Zig backend yet.`,
        depth,
      );
      return;
    }
    if (target.kind === "index" && target.object.kind === "ident") {
      // A record and a list are copied on write, so the write is assigned back to the binding.
      const binding = this.bindingOf(target.object.name);
      if (binding !== undefined && binding.immutable) {
        this.report(
          "E8802",
          node.span,
          `assignment to '${target.object.name}', which Zig cannot assign to`,
        );
        this.line(
          `// assignment to '${target.object.name}' is not emitted: a Zig parameter, loop binding and captured value are constants.`,
          depth,
        );
        return;
      }
      const name = this.zigFor(target.object.name);
      const index = this.expr(target.index);
      this.line(`${name} = setuIndexSet(${name}, ${index}, ${value});`, depth);
      return;
    }
    if (target.kind === "member" && target.object.kind === "ident") {
      const binding = this.bindingOf(target.object.name);
      if (binding !== undefined && binding.immutable) {
        this.report(
          "E8802",
          node.span,
          `assignment to '${target.object.name}', which Zig cannot assign to`,
        );
        this.line(
          `// assignment to '${target.object.name}' is not emitted: a Zig parameter, loop binding and captured value are constants.`,
          depth,
        );
        return;
      }
      const name = this.zigFor(target.object.name);
      this.line(
        `${name} = setuFieldSet(${name}, ${zigString(target.name)}, ${value});`,
        depth,
      );
      return;
    }
    this.report("E8802", node.span, "assignment to a non-place expression");
    this.line(
      "// assignment to a non-place expression is not emitted by the Zig backend yet.",
      depth,
    );
  }

  /** The place an assignment writes to, as the text that reads its value back. It is what the
   *  assignment evaluates to in Setu, and what a `return` of a block whose value is an assignment
   *  returns. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return this.zigFor(target.name);
    if (target.kind === "index") {
      return `setuIndex(${this.expr(target.object)}, ${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `setuField(${this.expr(target.object)}, ${zigString(target.name)})`;
    }
    return SETU_NONE;
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident": {
        // A bare `None` is the empty Option, the same value the literal `none` gives.
        if (node.name === "None") return SETU_NONE;
        const variant = this.variants.get(node.name);
        if (variant !== undefined) return variantName(variant.enumName, variant.variant);
        const arity = this.functions.get(node.name);
        if (arity !== undefined && this.bindingOf(node.name) === undefined) {
          return this.functionValue(node.name, arity);
        }
        return this.zigFor(node.name);
      }
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "listLiteral":
        this.report("E8802", node.span, "list literal");
        return "undefined";
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "member":
        return `setuField(${this.expr(node.object)}, ${zigString(node.name)})`;
      case "index":
        return `setuIndex(${this.expr(node.object)}, ${this.expr(node.index)})`;
      case "assign":
        // Zig has no assignment expression: an assignment is emitted as a statement only.
        this.report("E8802", node.span, "assignment used as an expression");
        return SETU_NONE;
    }
  }

  /** A module function used as a value: a wrapper with the closure signature that forwards its
   *  arguments, because a Zig function is not a `SetuValue` and a `SetuFn` is. */
  private functionValue(name: string, arity: number): string {
    let wrapper = this.wrappers.get(name);
    if (wrapper === undefined) {
      wrapper = `SetuWrap_${zigIdent(name)}`;
      this.wrappers.set(name, wrapper);
      const forwarded: string[] = [];
      for (let index = 0; index < arity; index += 1) forwarded.push(`setuArg(args, ${index})`);
      this.closures.push(
        [
          `fn ${wrapper}(env: []const SetuValue, args: []const SetuValue) SetuValue {`,
          `    _ = env;`,
          `    return ${zigIdent(name)}(${forwarded.join(", ")});`,
          `}`,
        ].join("\n"),
      );
    }
    return `setuFnValue(${arity}, &.{}, &${wrapper})`;
  }

  /** A literal, re-spelled for Zig: `true`/`false` are `setuBool`, `none` is `setuNone`, a
   *  string is re-encoded as a Zig string literal, a char as a one-character text, a byte
   *  literal as an int. */
  private literal(node: HirLiteral): string {
    return this.literalValue(node.literalKind, node.text, node.span) ?? SETU_NONE;
  }

  /** The `SetuValue` text of one literal, or `null` when the emitter cannot read it (reported). */
  private literalValue(
    kind: HirLiteral["literalKind"],
    text: string,
    span: Span,
  ): string | null {
    switch (kind) {
      case "none":
        return SETU_NONE;
      case "bool":
        return text === "true" ? "setuBool(true)" : "setuBool(false)";
      case "int":
        return `setuInt(${text})`;
      case "float":
        return `setuDouble(${text})`;
      case "string":
      case "char":
        return `setuText(${zigString(decodeEscapes(quotedContent(text, 1)))})`;
      case "rawString":
        return `setuText(${zigString(decodeRawString(text))})`;
      case "multilineString":
        return `setuText(${zigString(decodeEscapes(quotedContent(text, 3)))})`;
      case "byte": {
        const value = decodeByte(text);
        if (value === null) {
          this.report("E8802", span, `byte literal ${text}`);
          return null;
        }
        return `setuInt(${value})`;
      }
    }
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args`. The emitted Zig function takes positional parameters, so
   *  a named argument is reported (E8806) and the value is passed positionally. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E8806", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    const slice = joined.length === 0 ? "&.{}" : `&.{ ${joined} }`;
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        if (args.length !== 1) {
          this.report("E8804", span, `${name} with ${args.length} argument(s)`);
        }
        return `${ctor}(${joined})`;
      }
      if (name === "None") return SETU_NONE;
      if (name === "print") return `setuPrint(${slice})`;
      const struct = this.structs.get(name);
      if (struct !== undefined) return this.structConstruction(struct, args, span);
      if (this.functions.has(name) && this.bindingOf(name) === undefined) {
        return `${zigIdent(name)}(${joined})`;
      }
      // A local that holds a value is called through the value model: a binding the emitter knows
      // holds a closure always, and any other local the program bound (a parameter, or a binding a
      // call produced) at run time. Only a name the module never binds is reported.
      if (this.isLambda(name) || this.bindingOf(name) !== undefined) {
        return `setuCall(${this.zigFor(name)}, ${slice})`;
      }
      this.report("E8804", span, `call to '${name}'`);
      return `setuUnsupported(${zigString(name)})`;
    }
    if (callee.kind === "member") {
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E8804", span, `method '${callee.name}'`);
      return `setuMethodCall(${receiver}, ${zigString(callee.name)})`;
    }
    this.report("E8804", span, "call of a computed expression");
    return `setuUnsupported(${zigString("<expression>")})`;
  }

  /** A struct construction: the record builder takes the positional arguments in field order. A
   *  number of arguments other than one per field is reported (E8807). */
  private structConstruction(struct: HirStruct, args: readonly string[], span: Span): string {
    if (args.length !== struct.fields.length) {
      this.report(
        "E8807",
        span,
        `struct '${struct.name}' takes ${struct.fields.length} argument(s), got ${args.length}`,
      );
    }
    return `${structName(struct.name)}(${args.join(", ")})`;
  }

  /** The Zig `bool` text of an operator whose result is a truth value, or `null` when the
   *  operator is not one of them. A comparison and a logical operator are already a Zig `bool`
   *  (a condition needs no wrapper) and a comparison used as a value is wrapped in `setuBool`. */
  private boolOp(op: string, left: string, right: string): string | null {
    switch (op) {
      case "==":
        return `setuEq(${left}, ${right})`;
      case "!=":
        return `!setuEq(${left}, ${right})`;
      case "<":
        return `setuLt(${left}, ${right})`;
      case "<=":
        return `setuLe(${left}, ${right})`;
      case ">":
        return `setuGt(${left}, ${right})`;
      case ">=":
        return `setuGe(${left}, ${right})`;
      case "and":
        return `setuTruthy(${left}) and setuTruthy(${right})`;
      case "or":
        return `setuTruthy(${left}) or setuTruthy(${right})`;
      default:
        return null;
    }
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    const bool = this.boolOp(node.op, left, right);
    if (bool !== null) return `setuBool(${bool})`;
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than a Zig operator.
    if (node.op === "??") return `setuUnwrapOr(${left}, ${right})`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E8803", node.span, `operator '${node.op}'`);
    return SETU_NONE;
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E8803", node.span, `operator '${node.op}'`);
      return SETU_NONE;
    }
    return `${helper}(${this.expr(node.operand)})`;
  }

  /** A condition, as the Zig `bool` an `if` or a `while` needs: a comparison or a logical operator
   *  already is one, and any other value is wrapped in `setuTruthy`. */
  private cond(node: HirExpr): string {
    if (node.kind === "binary") {
      const bool = this.boolOp(node.op, this.expr(node.left), this.expr(node.right));
      if (bool !== null) return bool;
      this.report("E8803", node.span, `operator '${node.op}'`);
      return "false";
    }
    return `setuTruthy(${this.expr(node)})`;
  }

  /** An `if` expression as a labelled block whose branches break out with their value: Zig's own
   *  `if` expression cannot hold the statements a Setu branch may have. */
  private ifExpr(node: HirIfExpr): string {
    const label = `SetuIf_${(this.ifCount += 1)}`;
    const inner = this.capture(() => this.emitIfExprBody(node, 1, label));
    return `${label}: {\n${inner}\n}`;
  }

  private emitIfExprBody(node: HirIfExpr, depth: number, label: string): void {
    this.line(`if (${this.cond(node.condition)}) {`, depth);
    this.emitBranchValue(node.then, depth + 1, label);
    const otherwise = node.else;
    if (otherwise.kind === "ifExpr") {
      this.line("} else {", depth);
      this.emitIfExprBody(otherwise, depth + 1, label);
      this.line("}", depth);
      return;
    }
    this.line("} else {", depth);
    this.emitBranchValue(otherwise, depth + 1, label);
    this.line("}", depth);
  }

  /** The value of an `if` expression's branch: its statements, then a `break` of its value (or of
   *  the empty Option when the branch has none), unless the branch already returns or breaks. */
  private emitBranchValue(block: HirBlock, depth: number, label: string): void {
    this.pushScope();
    for (const [index, statement] of block.statements.entries()) {
      this.emitStmt(statement, depth, block, index);
    }
    const value = block.value;
    if (blockExits(block)) {
      this.popScope();
      return;
    }
    if (value === null) {
      this.line(`break :${label} ${SETU_NONE};`, depth);
    } else if (value.kind === "assign") {
      this.emitAssign(value, depth);
      this.line(`break :${label} ${this.placeText(value)};`, depth);
    } else {
      this.line(`break :${label} ${this.expr(value)};`, depth);
    }
    this.popScope();
  }

  /** A Setu lambda as a lifted top-level function plus the environment of the values it captured.
   *  Zig has no nested functions, so the body becomes `fn SetuClosure_n(env, args) SetuValue`,
   *  which binds each captured name from `env` and each parameter from `args`; the lambda site
   *  builds the `SetuFn` that carries both. */
  private lambda(node: HirLambda): string {
    const id = (this.closureCount += 1);
    const fnName = `SetuClosure_${id}`;
    const free = freeVariables(node, (name) => this.moduleSetuNames.has(name));
    const body = node.body;
    const declared: string[] = [];
    const outerScopes = this.scopes;
    this.scopes = [];
    const inner = this.capture(() => {
      this.pushScope();
      for (const name of free) declared.push(this.declare(name, true));
      for (const [index, param] of node.params.entries()) {
        const declared = this.declare(param.name, true);
        this.line(`const ${declared} = setuArg(args, ${index});`, 1);
      }
      if (body.kind === "block") {
        this.emitBlockBody(body, 1, "return");
      } else {
        this.line(`return ${this.expr(body)};`, 1);
      }
      this.popScope();
    });
    this.scopes = outerScopes;
    const binds: string[] = [];
    for (const [index, zig] of declared.entries()) {
      binds.push(`    const ${zig} = setuArg(env, ${index});`);
    }
    this.closures.push(
      [
        `fn ${fnName}(env: []const SetuValue, args: []const SetuValue) SetuValue {`,
        ...binds,
        inner,
        `}`,
      ].join("\n"),
    );
    const env =
      free.length === 0
        ? "&.{}"
        : `setuEnv(&.{ ${free.map((name) => this.zigFor(name)).join(", ")} })`;
    const label = `SetuLambda_${id}`;
    return `${label}: {\n    const setuFunction = setuFnValue(${node.params.length}, ${env}, &${fnName});\n    break :${label} setuFunction;\n}`;
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): string {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") return this.call(right, [left]);
    if (right.kind === "ident" || right.kind === "member") {
      return this.callee(right, [left], node.span);
    }
    this.report("E8802", node.span, "pipe into a non-callable expression");
    return SETU_NONE;
  }

  // ---- match: a switch over enum variants, a guard chain otherwise ---------------------------

  /** A `match`. Every arm of one module enum, or a catch-all, becomes a Zig `switch` on the
   *  variant's code; anything else becomes one guard per arm inside a labelled block. The arms
   *  are read once, so a pattern without a guard form is reported once. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = this.expr(node.subject);
    const label = `SetuMatch_${(this.matchCount += 1)}`;
    const arms = node.arms;
    const infos = arms.map((arm) => this.patternGuard(arm.pattern));
    const enumName = enumMatchName(infos);
    const inner = this.capture(() => {
      if (enumName !== null) {
        this.line(`const setuSubject = ${subject};`, 1);
        this.line("switch (setuVariantCode(setuSubject)) {", 1);
        this.emitEnumArms(arms, infos, label);
        this.line("}", 1);
        return;
      }
      this.emitGuardArms(arms, infos, label, subject);
    });
    return `${label}: {\n${inner}\n}`;
  }

  /** The arms of a `switch`: one `code => break` per variant arm and one `else =>` for the
   *  catch-all, or `else => break :label setuNoMatch();` when the arms do not cover the subject. */
  private emitEnumArms(
    arms: readonly HirMatchArm[],
    infos: readonly (GuardInfo | null)[],
    label: string,
  ): void {
    let catchAll = false;
    for (const [index, arm] of arms.entries()) {
      if (catchAll) {
        this.report("E8808", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const info = infos[index];
      if (info === undefined || info === null) continue;
      if (info.catchAll) {
        catchAll = true;
        this.emitCatchAllArm(arm.body, label, info.binding, "else => ", 2);
        continue;
      }
      this.line(`${info.code ?? -1} => ${this.armBreak(arm.body, label)},`, 2);
    }
    if (!catchAll) this.line(`else => break :${label} setuNoMatch(),`, 2);
  }

  /** The arms of the guard form: one `if (guard) break :label value;` per arm, then the
   *  catch-all, or a `setuNoMatch()` break when the arms do not cover the subject. */
  private emitGuardArms(
    arms: readonly HirMatchArm[],
    infos: readonly (GuardInfo | null)[],
    label: string,
    subject: string,
  ): void {
    let catchAll = false;
    let usesSubject = false;
    for (const info of infos) {
      if (info !== null && info !== undefined && info.guard !== null) usesSubject = true;
    }
    if (usesSubject) this.line(`const setuSubject = ${subject};`, 1);
    else this.line(`_ = ${subject};`, 1);
    for (const [index, arm] of arms.entries()) {
      if (catchAll) {
        this.report("E8808", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const info = infos[index];
      if (info === undefined || info === null) continue;
      if (info.catchAll) {
        catchAll = true;
        if (info.binding === null) {
          this.emitArmBody(arm.body, label, 1);
        } else {
          this.pushScope();
          const name = this.declare(info.binding, true);
          this.line("{", 1);
          this.line(`const ${name} = setuSubject;`, 2);
          this.emitArmBody(arm.body, label, 2);
          this.line("}", 1);
          this.popScope();
        }
        continue;
      }
      this.line(
        `if (${info.guard ?? "true"}) break :${label} ${this.armValue(arm.body, label)};`,
        1,
      );
    }
    if (!catchAll) this.line(`break :${label} setuNoMatch();`, 1);
  }

  /** The `else =>` arm of a switch: a plain `break :label <value>,` or a block that binds the
   *  subject to the name the catch-all names. */
  private emitCatchAllArm(
    body: HirExpr,
    label: string,
    binding: string | null,
    prefix: string,
    depth: number,
  ): void {
    if (binding === null) {
      this.line(`${prefix}${this.armBreak(body, label)},`, depth);
      return;
    }
    this.pushScope();
    const name = this.declare(binding, true);
    this.line(`${prefix}{`, depth);
    this.line(`const ${name} = setuSubject;`, depth + 1);
    this.emitArmBody(body, label, depth + 1);
    this.line("},", depth);
    this.popScope();
  }

  /** The body of one arm as a statement that ends in `break :label <value>;`. */
  private emitArmBody(body: HirExpr, label: string, depth: number): void {
    if (body.kind === "assign") {
      this.emitAssign(body, depth);
      this.line(`break :${label} ${this.placeText(body)};`, depth);
      return;
    }
    this.line(`break :${label} ${this.expr(body)};`, depth);
  }

  /** The body of one arm as the single expression a `switch` prong holds, or a labelled block
   *  when the arm is an assignment, which Zig cannot spell as an expression. */
  private armBreak(body: HirExpr, label: string): string {
    if (body.kind === "assign") {
      const inner = this.capture(() => this.emitArmBody(body, label, 1));
      return `{\n${inner}\n}`;
    }
    return `break :${label} ${this.expr(body)}`;
  }

  /** The value one arm yields, for the guard form: the expression, or a labelled block when the
   *  arm is an assignment. */
  private armValue(body: HirExpr, label: string): string {
    if (body.kind !== "assign") return this.expr(body);
    const inner = `SetuArm_${(this.armCount += 1)}`;
    const text = this.capture(() => {
      this.emitAssign(body, 1);
      this.line(`break :${inner} ${this.placeText(body)};`, 1);
    });
    return `${inner}: {\n${text}\n}`;
  }

  /** The guard of one match arm: `guard` is the condition the arm tests the subject against and
   *  is `null` for a wildcard or a binding pattern, `binding` is the name such a pattern binds,
   *  `catchAll` says the arm matches every value, and `code`/`enumName` name the enum variant the
   *  arm stands for. `null` when the pattern has no guard form (reported, and the arm is left
   *  out). */
  private patternGuard(pattern: HirPattern): GuardInfo | null {
    switch (pattern.kind) {
      case "wildcardPat":
        return { guard: null, binding: null, catchAll: true, code: null, enumName: null };
      case "identPat": {
        if (pattern.name === "_") {
          return { guard: null, binding: null, catchAll: true, code: null, enumName: null };
        }
        // A name pattern that names a variant of a module enum is that variant, the way Setu
        // spells an enum value (`Red`); any other name binds the whole subject.
        const variant = this.variants.get(pattern.name);
        if (variant !== undefined) {
          return {
            guard: `setuEq(setuSubject, ${variantName(variant.enumName, variant.variant)})`,
            binding: null,
            catchAll: false,
            code: variant.code,
            enumName: variant.enumName,
          };
        }
        return { guard: null, binding: pattern.name, catchAll: true, code: null, enumName: null };
      }
      case "literalPat": {
        const value = this.literalValue(pattern.literalKind, pattern.text, pattern.span);
        if (value === null) return null;
        return {
          guard: `setuEq(setuSubject, ${value})`,
          binding: null,
          catchAll: false,
          code: null,
          enumName: null,
        };
      }
      case "enumPat": {
        const variant = this.variants.get(pattern.variant);
        if (variant === undefined || variant.enumName !== pattern.enumName) {
          this.report("E8802", pattern.span, `match pattern 'enumPat' ${pattern.enumName}`);
          return null;
        }
        return {
          guard: `setuEq(setuSubject, ${variantName(variant.enumName, variant.variant)})`,
          binding: null,
          catchAll: false,
          code: variant.code,
          enumName: variant.enumName,
        };
      }
      case "orPat": {
        // `a | b` is one guard with `or` between the two halves.
        const left = this.patternGuard(pattern.left);
        const right = this.patternGuard(pattern.right);
        if (left === null || right === null) return null;
        if (left.catchAll || right.catchAll) {
          return { guard: null, binding: null, catchAll: true, code: null, enumName: null };
        }
        return {
          guard: `(${left.guard ?? "true"}) or (${right.guard ?? "true"})`,
          binding: null,
          catchAll: false,
          code: null,
          enumName: null,
        };
      }
      case "guardPat": {
        const inner = this.patternGuard(pattern.pattern);
        if (inner === null) return null;
        if (inner.binding !== null) {
          // A guard over a binding (`x if x > 10`) would need the name bound inside the guard,
          // which the one-line guard of an arm has nowhere to do.
          this.report("E8802", pattern.span, "match pattern 'guardPat' over a binding");
          return null;
        }
        const guard = `setuTruthy(${this.expr(pattern.guard)})`;
        if (inner.catchAll) {
          return { guard, binding: null, catchAll: false, code: null, enumName: null };
        }
        return {
          guard: `(${inner.guard ?? "true"}) and ${guard}`,
          binding: null,
          catchAll: false,
          code: null,
          enumName: null,
        };
      }
      default:
        this.report("E8802", pattern.span, `match pattern '${pattern.kind}'`);
        return null;
    }
  }

  // ---- helpers of the emitter ---------------------------------------------------------------

  /** Declare a Setu binding in the innermost scope and return the Zig name it takes. A name that
   *  is a Zig keyword, a Zig builtin type, a name the emitted file binds or a shim name gets one
   *  trailing underscore; a name that would shadow a visible binding or a module-level declaration
   *  gets a numeric suffix, because Zig rejects a shadowing local. */
  private declare(name: string, immutable: boolean): string {
    const scope = this.scopes[this.scopes.length - 1];
    const taken = this.visibleZigNames();
    const base = zigIdent(name);
    let candidate = base;
    let suffix = 0;
    while (taken.has(candidate)) {
      suffix += 1;
      candidate = `${base}_${suffix}`;
    }
    scope?.bindings.set(name, { zig: candidate, immutable });
    return candidate;
  }

  /** The binding a Setu name resolves to, or `undefined` when it is not a local. */
  private bindingOf(name: string): Binding | undefined {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      const binding = this.scopes[index]?.bindings.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  }

  /** The Zig name a Setu name is emitted as: the local binding's name when there is one, the
   *  constant's name for a module-level `const`, the variant's name for an enum variant, and the
   *  renamed Setu name otherwise. */
  private zigFor(name: string): string {
    const binding = this.bindingOf(name);
    if (binding !== undefined) return binding.zig;
    if (this.constNames.has(name)) return constantName(name);
    return zigIdent(name);
  }

  /** Every Zig name a local must not take: the visible locals, the module's own names, and the
   *  names of the runtime shim. */
  private visibleZigNames(): Set<string> {
    const taken = new Set<string>(this.moduleNames);
    for (const scope of this.scopes) {
      for (const binding of scope.bindings.values()) taken.add(binding.zig);
    }
    for (const constant of this.constants) taken.add(constant.zig);
    return taken;
  }

  /** True when the expression's value is a `SetuFn`: a lambda, a binding that already holds a
   *  closure, or a module function used as a value. A binding of one is called through
   *  `setuCall`, not directly, because a Zig function is not a `SetuValue`. */
  private holdsClosure(expr: HirExpr): boolean {
    if (expr.kind === "lambda") return true;
    if (expr.kind !== "ident") return false;
    if (this.variants.has(expr.name)) return false;
    if (this.isLambda(expr.name)) return true;
    return this.functions.has(expr.name) && this.bindingOf(expr.name) === undefined;
  }

  private bindLambda(name: string): void {
    const scope = this.scopes[this.scopes.length - 1];
    scope?.lambdas.add(name);
  }

  private isLambda(name: string): boolean {
    return this.scopes.some((scope) => scope.lambdas.has(name));
  }

  private pushScope(): void {
    this.scopes.push({ bindings: new Map(), lambdas: new Set() });
  }

  private popScope(): void {
    this.scopes.pop();
  }

  /** Emit into a fresh buffer and return its text: what a lambda body, an if expression and a
   *  match need, since they are expressions that hold lines. */
  private capture(build: () => void): string {
    const saved = this.lines;
    this.lines = [];
    build();
    const out = this.lines.join("\n");
    this.lines = saved;
    return out;
  }

  /** One line, or the lines of a multi-line expression, each indented at `depth`. */
  private line(text: string, depth = 0): void {
    if (text.length === 0) {
      this.lines.push("");
      return;
    }
    const pad = INDENT.repeat(depth);
    for (const part of text.split("\n")) {
      this.lines.push(part.length === 0 ? "" : `${pad}${part}`);
    }
  }

  private report(code: ZigBackendDiagnosticCode, span: Span, detail: string): void {
    const record = ZIG_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Zig source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitZigModule(
  module: HirModule,
  options: ZigEmitOptions = {},
): ZigEmitResult {
  const emitter = new ZigEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- statement-exit analysis -------------------------------------------------------------------

/** True when `stmt` cannot complete normally: it is a `return`, a block that exits, an `if` whose
 *  every branch exits, or a `while true` whose body exits. The emitter uses it to decide whether
 *  a value-returning body needs a trailing `return setuNone;` — Zig rejects both a function that
 *  can fall off its end and code after a statement that never completes. A block's own value does
 *  not count here: the caller emits it as a `return` before this analysis is asked. */
function stmtExits(stmt: HirStmt): boolean {
  switch (stmt.kind) {
    case "returnStmt":
      return true;
    case "block":
      return blockExits(stmt);
    case "whileStmt":
      return isTrueLiteral(stmt.condition) && blockExits(stmt.body);
    case "ifStmt": {
      if (!blockExits(stmt.then)) return false;
      const otherwise = stmt.else;
      if (otherwise === null) return false;
      return otherwise.kind === "ifStmt" ? stmtExits(otherwise) : blockExits(otherwise);
    }
    default:
      return false;
  }
}

/** True for the literal `true`, the condition of the one loop Zig knows never falls through. */
function isTrueLiteral(expr: HirExpr): boolean {
  return expr.kind === "literal" && expr.literalKind === "bool" && expr.text === "true";
}

/** True when the statements of `block` cannot complete normally: its last statement exits. */
function blockExits(block: HirBlock): boolean {
  const last = block.statements[block.statements.length - 1];
  return last !== undefined && stmtExits(last);
}

/** The name of the enum a match dispatches on, or `null` when the arms are not one enum's
 *  variants and catch-alls: a Zig `switch` over the variant code is only exact when every arm
 *  that is not a catch-all names a variant of the same enum. */
function enumMatchName(infos: readonly (GuardInfo | null)[]): string | null {
  let enumName: string | null = null;
  let arms = 0;
  for (const info of infos) {
    if (info === null || info === undefined) return null;
    if (info.catchAll) continue;
    if (info.code === null || info.enumName === null) return null;
    if (enumName === null) enumName = info.enumName;
    else if (enumName !== info.enumName) return null;
    arms += 1;
  }
  return arms === 0 ? null : enumName;
}

// ---- name helpers ------------------------------------------------------------------------------

/** The Zig spelling of a Setu name. A name that is a Zig keyword, a Zig builtin type, a name the
 *  emitted file binds (`main`, `std`, `SetuValue`) or a name that starts with `setu` or `Setu`
 *  (the prefix of every runtime helper and of every generated declaration) gets one trailing
 *  underscore, at every use, so the rename is consistent and never changes what a program means. */
function zigIdent(name: string): string {
  if (ZIG_KEYWORDS.has(name) || ZIG_RESERVED.has(name)) return `${name}_`;
  if (name.startsWith(RUNTIME_PREFIX) || name.startsWith("Setu")) return `${name}_`;
  return name;
}

/** The Zig name of a struct's record builder. */
function structName(name: string): string {
  return `SetuStruct_${zigIdent(name)}`;
}

/** The Zig name of an enum variant's constant. */
function variantName(enumName: string, variant: string): string {
  return `SetuVariant_${zigIdent(enumName)}_${zigIdent(variant)}`;
}

/** The Zig name of a module-level constant. */
function constantName(name: string): string {
  return `SetuConst_${zigIdent(name)}`;
}

/** What an assignment target is, for the comment an unsupported compound assignment writes. */
function placeName(target: HirExpr): string {
  return target.kind === "index" ? "index" : "field";
}

/** A Zig string literal for `value`: double-quoted, with a backslash, a quote, a control
 *  character or a non-printable character escaped, so the literal is the same value whatever the
 *  source spelling was. Every other character is written as the UTF-8 it is: Zig source is UTF-8
 *  and has no `\u` escape to spell a character with. */
function zigString(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        continue;
      case '"':
        out += '\\"';
        continue;
      case "\n":
        out += "\\n";
        continue;
      case "\r":
        out += "\\r";
        continue;
      case "\t":
        out += "\\t";
        continue;
      default:
        break;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

// ---- uses of a binding -------------------------------------------------------------------------

/** How the rest of a block uses one binding: whether it assigns to it and whether it reads it.
 *  The emitter needs both to pick `var` or `const` and to know whether Zig would reject the
 *  local as unused. */
interface NameUse {
  readonly assigned: boolean;
  readonly read: boolean;
}

/** The uses of `name` in `block`, from statement `start` on. */
function scanBlockUses(block: HirBlock, start: number, name: string): NameUse {
  const use = { assigned: false, read: false };
  const shadowed = scanStatements(block.statements, start, name, use);
  if (!shadowed && block.value !== null) scanExprUses(block.value, name, use);
  return use;
}

/** Walk the statements from `start`, recording the uses of `name`. Returns true when a statement
 *  binds the name again, after which the name means the new binding. */
function scanStatements(
  statements: readonly HirStmt[],
  start: number,
  name: string,
  use: { assigned: boolean; read: boolean },
): boolean {
  for (let index = start; index < statements.length; index += 1) {
    const stmt = statements[index];
    if (stmt === undefined) continue;
    if (scanStmt(stmt, name, use)) return true;
  }
  return false;
}

function scanStmt(
  stmt: HirStmt,
  name: string,
  use: { assigned: boolean; read: boolean },
): boolean {
  switch (stmt.kind) {
    case "breakStmt":
    case "continueStmt":
      // `break` and `continue` name nothing, so the scan of `name` ends here (GAP-17).
      return false;
    case "letStmt":
      if (stmt.initializer !== null) scanExprUses(stmt.initializer, name, use);
      return stmt.name === name;
    case "exprStmt":
      scanExprUses(stmt.expression, name, use);
      return false;
    case "ifStmt": {
      scanExprUses(stmt.condition, name, use);
      scanNested(stmt.then, name, use);
      const otherwise = stmt.else;
      if (otherwise === null) return false;
      if (otherwise.kind === "ifStmt") {
        scanStmt(otherwise, name, use);
        return false;
      }
      scanNested(otherwise, name, use);
      return false;
    }
    case "whileStmt":
      scanExprUses(stmt.condition, name, use);
      scanNested(stmt.body, name, use);
      return false;
    case "forStmt":
      scanExprUses(stmt.iterable, name, use);
      if (!patternBinds(stmt.pattern, name)) scanNested(stmt.body, name, use);
      return false;
    case "returnStmt":
      if (stmt.value !== null) scanExprUses(stmt.value, name, use);
      return false;
    case "throwStmt":
      scanExprUses(stmt.value, name, use);
      return false;
    case "tryStmt":
      scanNested(stmt.body, name, use);
      for (const clause of stmt.catches) scanNested(clause.body, name, use);
      return false;
    case "deferStmt":
      scanNested(stmt.body, name, use);
      return false;
    case "guardStmt":
      scanExprUses(stmt.condition, name, use);
      scanNested(stmt.body, name, use);
      return false;
    case "block":
      // A shadow inside a nested block ends the search only inside that block, so the outer
      // scan goes on: the name still means the outer binding after the block closes.
      scanNested(stmt, name, use);
      return false;
  }
}

/** Walk one nested block, recording the uses of `name`. */
function scanNested(
  block: HirBlock,
  name: string,
  use: { assigned: boolean; read: boolean },
): boolean {
  const shadowed = scanStatements(block.statements, 0, name, use);
  if (!shadowed && block.value !== null) scanExprUses(block.value, name, use);
  return shadowed;
}

/** Record how one expression uses `name`. A lambda is its own scope: a read inside it is a read
 *  of a captured copy, and an assignment inside it is reported where the lambda is emitted. */
function scanExprUses(
  node: HirExpr,
  name: string,
  use: { assigned: boolean; read: boolean },
): void {
  switch (node.kind) {
    case "literal":
      return;
    case "ident":
      if (node.name === name) use.read = true;
      return;
    case "call":
      scanExprUses(node.callee, name, use);
      for (const arg of node.args) scanExprUses(arg.value, name, use);
      return;
    case "binary":
      scanExprUses(node.left, name, use);
      scanExprUses(node.right, name, use);
      return;
    case "unary":
      scanExprUses(node.operand, name, use);
      return;
    case "ifExpr":
      scanExprUses(node.condition, name, use);
      scanNested(node.then, name, use);
      if (node.else.kind === "ifExpr") scanExprUses(node.else, name, use);
      else scanNested(node.else, name, use);
      return;
    case "matchExpr":
      scanExprUses(node.subject, name, use);
      for (const arm of node.arms) scanExprUses(arm.body, name, use);
      return;
    case "lambda":
      // A lambda is its own scope: the name is read here when the lambda captures it, which is
      // what its free variables are.
      if (freeVariables(node, () => false).includes(name)) use.read = true;
      return;
    case "pipe":
      scanExprUses(node.left, name, use);
      scanExprUses(node.right, name, use);
      return;
    case "member":
      scanExprUses(node.object, name, use);
      return;
    case "index":
      scanExprUses(node.object, name, use);
      scanExprUses(node.index, name, use);
      return;
    case "assign": {
      const target = node.target;
      if (target.kind === "ident") {
        if (target.name === name) {
          use.assigned = true;
          if (node.op !== "=") use.read = true;
        }
      } else if (target.kind === "index" || target.kind === "member") {
        // A write to an index or a field is written back to the binding it belongs to, so it both
        // reads and assigns that binding.
        if (target.object.kind === "ident" && target.object.name === name) {
          use.assigned = true;
          use.read = true;
        } else {
          scanExprUses(target, name, use);
        }
      }
      scanExprUses(node.value, name, use);
      return;
    }
  }
}

/** True when `pattern` binds `name`. */
function patternBinds(pattern: HirPattern, name: string): boolean {
  switch (pattern.kind) {
    case "wildcardPat":
      return false;
    case "identPat":
      return pattern.name === name;
    case "literalPat":
      return false;
    case "enumPat":
      return false;
    case "structPat":
      return pattern.fields.some(
        (field) =>
          (field.pattern === null && field.name === name) ||
          (field.pattern !== null && patternBinds(field.pattern, name)),
      );
    case "tuplePat":
      return pattern.elements.some((element) => patternBinds(element, name));
    case "listPat":
      return pattern.elements.some((element) => patternBinds(element, name));
    case "orPat":
      return patternBinds(pattern.left, name) || patternBinds(pattern.right, name);
    case "atPat":
      return pattern.name === name || patternBinds(pattern.pattern, name);
    case "guardPat":
      return patternBinds(pattern.pattern, name);
  }
}

// ---- free variables of a lambda ----------------------------------------------------------------

/** The names a lambda's body reads that neither it nor an enclosing block of it binds, and that
 *  are not module-level names: the values its environment carries. In order of first appearance,
 *  each once, so the environment is deterministic. */
function freeVariables(
  lambda: HirLambda,
  isModuleName: (name: string) => boolean,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const bound = new Set<string>();
  for (const param of lambda.params) bound.add(param.name);
  const add = (name: string, scope: ReadonlySet<string>): void => {
    if (scope.has(name)) return;
    if (seen.has(name)) return;
    if (isModuleName(name)) return;
    seen.add(name);
    out.push(name);
  };
  if (lambda.body.kind === "block") collectFreeBlock(lambda.body, bound, add);
  else collectFreeExpr(lambda.body, bound, add);
  return out;
}

type FreeAdd = (name: string, scope: ReadonlySet<string>) => void;

function collectFreeBlock(block: HirBlock, bound: Set<string>, add: FreeAdd): void {
  const inner = new Set(bound);
  for (const stmt of block.statements) collectFreeStmt(stmt, inner, add);
  if (block.value !== null) collectFreeExpr(block.value, inner, add);
}

function collectFreeStmt(stmt: HirStmt, bound: Set<string>, add: FreeAdd): void {
  switch (stmt.kind) {
    case "letStmt":
      if (stmt.initializer !== null) collectFreeExpr(stmt.initializer, bound, add);
      bound.add(stmt.name);
      return;
    case "exprStmt":
      collectFreeExpr(stmt.expression, bound, add);
      return;
    case "ifStmt":
      collectFreeExpr(stmt.condition, bound, add);
      collectFreeBlock(stmt.then, bound, add);
      if (stmt.else !== null) {
        if (stmt.else.kind === "ifStmt") collectFreeStmt(stmt.else, bound, add);
        else collectFreeBlock(stmt.else, bound, add);
      }
      return;
    case "whileStmt":
      collectFreeExpr(stmt.condition, bound, add);
      collectFreeBlock(stmt.body, bound, add);
      return;
    case "forStmt": {
      collectFreeExpr(stmt.iterable, bound, add);
      const inner = new Set(bound);
      bindPattern(stmt.pattern, inner);
      collectFreeBlock(stmt.body, inner, add);
      return;
    }
    case "returnStmt":
      if (stmt.value !== null) collectFreeExpr(stmt.value, bound, add);
      return;
    case "throwStmt":
      collectFreeExpr(stmt.value, bound, add);
      return;
    case "tryStmt":
      collectFreeBlock(stmt.body, bound, add);
      for (const clause of stmt.catches) {
        const inner = new Set(bound);
        if (clause.name !== null) inner.add(clause.name);
        collectFreeBlock(clause.body, inner, add);
      }
      return;
    case "deferStmt":
      collectFreeBlock(stmt.body, bound, add);
      return;
    case "guardStmt":
      collectFreeExpr(stmt.condition, bound, add);
      collectFreeBlock(stmt.body, bound, add);
      return;
    case "block":
      collectFreeBlock(stmt, bound, add);
      return;
  }
}

function collectFreeExpr(node: HirExpr, bound: ReadonlySet<string>, add: FreeAdd): void {
  switch (node.kind) {
    case "literal":
      return;
    case "ident":
      add(node.name, bound);
      return;
    case "call":
      collectFreeExpr(node.callee, bound, add);
      for (const arg of node.args) collectFreeExpr(arg.value, bound, add);
      return;
    case "binary":
      collectFreeExpr(node.left, bound, add);
      collectFreeExpr(node.right, bound, add);
      return;
    case "unary":
      collectFreeExpr(node.operand, bound, add);
      return;
    case "ifExpr":
      collectFreeExpr(node.condition, bound, add);
      collectFreeBlock(node.then, new Set(bound), add);
      if (node.else.kind === "ifExpr") collectFreeExpr(node.else, bound, add);
      else collectFreeBlock(node.else, new Set(bound), add);
      return;
    case "matchExpr":
      collectFreeExpr(node.subject, bound, add);
      for (const arm of node.arms) {
        const inner = new Set(bound);
        bindPattern(arm.pattern, inner);
        collectFreeExpr(arm.body, inner, add);
      }
      return;
    case "lambda": {
      const inner = new Set(bound);
      for (const param of node.params) inner.add(param.name);
      if (node.body.kind === "block") collectFreeBlock(node.body, inner, add);
      else collectFreeExpr(node.body, inner, add);
      return;
    }
    case "pipe":
      collectFreeExpr(node.left, bound, add);
      collectFreeExpr(node.right, bound, add);
      return;
    case "member":
      collectFreeExpr(node.object, bound, add);
      return;
    case "index":
      collectFreeExpr(node.object, bound, add);
      collectFreeExpr(node.index, bound, add);
      return;
    case "assign":
      collectFreeExpr(node.target, bound, add);
      collectFreeExpr(node.value, bound, add);
      return;
  }
}

/** Add the names a pattern binds to `bound`. */
function bindPattern(pattern: HirPattern, bound: Set<string>): void {
  switch (pattern.kind) {
    case "wildcardPat":
    case "literalPat":
    case "enumPat":
      return;
    case "identPat":
      bound.add(pattern.name);
      return;
    case "structPat":
      for (const field of pattern.fields) {
        if (field.pattern === null) bound.add(field.name);
        else bindPattern(field.pattern, bound);
      }
      return;
    case "tuplePat":
    case "listPat":
      for (const element of pattern.elements) bindPattern(element, bound);
      return;
    case "orPat":
      bindPattern(pattern.left, bound);
      bindPattern(pattern.right, bound);
      return;
    case "atPat":
      bound.add(pattern.name);
      bindPattern(pattern.pattern, bound);
      return;
    case "guardPat":
      bindPattern(pattern.pattern, bound);
      return;
  }
}

// ---- literal helpers ---------------------------------------------------------------------------

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const quote = text.charAt(0);
  const content = text.slice(quotes);
  const close = quote.repeat(quotes);
  return content.endsWith(close) ? content.slice(0, content.length - quotes) : content;
}

/** Decode the escapes a Setu string literal allows (`\\`, `\n`, `\t`, `\r`, `\0`, `\"`, `\'`,
 *  `\xNN`, `\u{...}`) to the text they stand for. An escape the lexer would reject is kept as
 *  written: the emitter never invents a value. */
function decodeEscapes(content: string): string {
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch !== "\\" || i + 1 >= content.length) {
      out += ch;
      continue;
    }
    const next = content.charAt(i + 1);
    switch (next) {
      case "n":
        out += "\n";
        i += 1;
        continue;
      case "t":
        out += "\t";
        i += 1;
        continue;
      case "r":
        out += "\r";
        i += 1;
        continue;
      case "0":
        out += "\0";
        i += 1;
        continue;
      case "\\":
        out += "\\";
        i += 1;
        continue;
      case '"':
        out += '"';
        i += 1;
        continue;
      case "'":
        out += "'";
        i += 1;
        continue;
      case "x": {
        const digits = content.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(digits)) {
          out += String.fromCharCode(Number.parseInt(digits, 16));
          i += 3;
          continue;
        }
        break;
      }
      case "u": {
        if (content.charAt(i + 2) === "{") {
          const end = content.indexOf("}", i + 3);
          const digits = end === -1 ? "" : content.slice(i + 3, end);
          const code = /^[0-9a-fA-F]+$/.test(digits) ? Number.parseInt(digits, 16) : Number.NaN;
          if (end !== -1 && Number.isFinite(code) && code <= 0x10ffff) {
            out += String.fromCodePoint(code);
            i = end;
            continue;
          }
        }
        break;
      }
      default:
        break;
    }
    out += ch;
  }
  return out;
}

/** Decode a raw string (`r"..."`, `r'...'`): only `\"` and `\\` are escapes; every other
 *  backslash is literal. */
function decodeRawString(text: string): string {
  const quote = text.charAt(1);
  const content = text.slice(2, text.endsWith(quote) ? text.length - 1 : text.length);
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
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

/** The numeric value of a byte literal (`b'a'`, `b'\x7f'`), or `null` when it cannot be read. */
function decodeByte(text: string): number | null {
  if (!text.startsWith("b'")) return null;
  const inner = text.endsWith("'") ? text.slice(2, text.length - 1) : text.slice(2);
  if (inner === "\\" || inner === "\\'") return inner.charCodeAt(1);
  if (inner === "\\0") return 0;
  const hex = /^\\x([0-9a-fA-F]{2})$/.exec(inner);
  if (hex !== null) {
    const digits = hex[1];
    return digits === undefined ? null : Number.parseInt(digits, 16);
  }
  if (inner.length === 1) return inner.charCodeAt(0);
  return null;
}
