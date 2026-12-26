/** Setu compiler — the Kotlin 1.9 backend: expressions, statements, declarations and coroutines
 *  (WP-092).
 *
 * `emitKotlinModule(hir)` lowers one HIR module to Kotlin source text. The input is the same
 * `HirModule` the JavaScript (`src/backend/js/emit.ts`), Python (`src/backend/py/emit.ts`),
 * TypeScript (`src/backend/ts/emit.ts`), Java (`src/backend/java/emit.ts`) and Go
 * (`src/backend/go/emit.ts`) backends take from `src/hir/lower.ts`, and the set of constructs is
 * the one those backends emit: literals, identifiers, binary and unary operators, calls, member
 * access and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks, `let`,
 * `return`, `throw`/`try`/`catch`, `guard`, functions, lambdas, the pipe operator, string literals
 * and the Option/Result constructors and accessors of the runtime shim. The plan's mapping for
 * this target (`docs/setu-plan/04-backends/kotlin.md`, BACK-010) is "data classes, sealed classes,
 * coroutines", so the backend also emits:
 *
 *   struct Point { x: int, y: int }   `data class Point(val x: Any?, val y: Any?) : SetuStruct`
 *   enum Shape { Circle(float), Empty }
 *     `sealed class Shape : SetuEnum() { data class Circle(val v0: Any?) : Shape(); object Empty
 *     : Shape() }`
 *   `Point(1, 2)`                     `Point(1L, 2L)`
 *   `Shape.Circle(2.5)`               `Shape.Circle(2.5)`
 *   `match s { Shape.Circle => .. }`  `run { val __setu_subject0: Any? = s; when { ... } }`
 *   `async fn total(n: int) -> int`   `suspend fun total(n: Any?): Any? { ... }`
 *   `total(10)` from a blocking site  `SetuRuntime.blocking { total(10L) }`
 *
 * ## The shape of the emitted file
 *
 * Kotlin allows top-level functions and top-level properties, so a module becomes one `.kt` file
 * (`KOTLIN_FILE_NAME`) in five parts:
 *
 *   1. the header comment;
 *   2. the runtime shim (`src/backend/kotlin/runtime.ts`) — the `SetuValue` sealed hierarchy, the
 *      `SetuStruct` interface, the `SetuEnum` base class and the `SetuRuntime` object — unless
 *      `runtime: "none"`;
 *   3. the Setu imports, as comments (E9505);
 *   4. the module's structs and enums, in source order;
 *   5. the module's functions and constants, then `fun main()`, which runs the module's
 *      initialiser (the top-level statements of the Setu file).
 *
 * A Kotlin file has no name requirement, so the caller writes the text to `SetuModule.kt`.
 *
 * ## The value model: `Any?`, with a sealed class for the tagged values
 *
 * Every Setu value is a Kotlin `Any?` and every operation on a value is a member of the
 * `SetuRuntime` object, so no expression's Kotlin type depends on a type the emitter would have to
 * infer. The one exception is the tagged value: an Option and a Result are `SetuValue`, a
 * `sealed class` with one subclass per tag (`SetuNone`, `SetuSome`, `SetuOk`, `SetuErr`), so a
 * `when` over one is exhaustive and `truthy`, `show` and `eq` dispatch on the tag. A struct is a
 * `data class` implementing `SetuStruct` (a field read by its emitted name, and the field names),
 * and an enum is a `sealed class` extending `SetuEnum` (`tag` is the variant name and `payload` its
 * components). Nothing in the shim uses reflection: `member`, `setMember` and `show` read a struct
 * through `SetuStruct`, an enum through `SetuEnum` and a record through `Map`.
 *
 *   `a + b`           `SetuRuntime.add(a, b)`
 *   `a < b`           `SetuRuntime.lt(a, b)`
 *   `-x`              `SetuRuntime.neg(x)`
 *   `!x`              `!SetuRuntime.truthy(x)`
 *   `a == b`          `SetuRuntime.eq(a, b)`
 *   `a and b`         `(SetuRuntime.truthy(a) && SetuRuntime.truthy(b))`
 *   `x[i]`            `SetuRuntime.index(x, i)`
 *   `p.x`             `SetuRuntime.member(p, "x")`
 *   `f(x)`            a direct call when `f` is a function of the module, else `SetuRuntime.call(f, x)`
 *
 * ## `val` and `var`
 *
 * A Setu `let` is a Kotlin `val`; a `let mut` is a `var`. Both are declared `: Any?`, the one
 * value type. An assignment is a statement in Kotlin, not an expression, so the statement form is
 * `x = v` and the expression form is `run { x = v; x }` — the same value the Java backend's
 * parenthesised assignment gives.
 *
 * ## Blocks, `run` and the two places Kotlin needs one
 *
 * A bare `{ ... }` in Kotlin is a lambda literal, not a block, so a Setu block statement and the
 * branch of an `if` expression are emitted as `run { ... }`, whose value is the block's value. A
 * `while`, `for` or `if` statement body stays a plain brace block, where Kotlin reads it as a
 * block.
 *
 * ## `match` as a `when`
 *
 * A Setu `match` becomes one subject-less Kotlin `when` whose branches are boolean conditions over
 * a bound subject:
 *
 *   match n { 0 => "zero", _ if n > 10 => "big", _ => "small" }
 *     run {
 *         val __setu_subject0: Any? = n
 *         when {
 *             SetuRuntime.eq(__setu_subject0, 0L) -> "zero"
 *             SetuRuntime.truthy(SetuRuntime.gt(n, 10L)) -> "big"
 *             else -> "small"
 *         }
 *     }
 *
 * The condition of an arm, in source order: a wildcard is `else`, a name is `else` with the
 * subject bound in the arm's body, a literal is `SetuRuntime.eq(subject, <literal>)`, an enum
 * variant is `subject is Enum.Variant`, a struct pattern is `subject is Struct` with each field
 * bound in the body, and a guard appends `&& SetuRuntime.truthy(guard)` to the inner condition.
 * A binding is a fresh `__setu_bN` local declared in a `run` around the body, and the arm's body is
 * emitted with the bound name renamed to it, so a pattern binding shadows an outer name exactly as
 * it does in Setu. A guard that mentions a bound name is emitted with the same rename inside a
 * `run` in the condition, so `Point { x, y } if x == 0` works. An arm after a catch-all arm is
 * E9502 and is dropped (Kotlin rejects a branch after `else`), and a `when` with no catch-all arm
 * gets a trailing `else -> SetuRuntime.noMatch()`, because a `when` in expression position must
 * be exhaustive.
 *
 * ## The coroutine mapping (BACK-010)
 *
 * The plan maps `async` to coroutines. The HIR of this commit carries one concurrency signal,
 * `HirFunction.async`, so that is the construct the emitter maps — see
 * `src/backend/kotlin/concurrency.ts` for the mapping table:
 *
 *   `async fn total(n: int) -> int { ..body.. }`   `suspend fun total(n: Any?): Any? { ..body.. }`
 *   a call to an async fn from a non-suspend site  `SetuRuntime.blocking { total(10L) }`
 *   a call to an async fn from a `suspend fun`     `total(10L)` — a plain sequential call
 *
 * The emitter tracks whether the site it is emitting is suspend: the body of an async function is,
 * the module initialiser, a plain function and every lambda are not (a Kotlin anonymous function
 * is not a suspend function), and a call to an async function from a non-suspend site is wrapped
 * in `SetuRuntime.blocking`, which is `kotlinx.coroutines.runBlocking`. The `coroutines` option
 * turns the mapping off: `"erased"` emits an async fn as a plain `fun` and a call to it as a plain
 * call, so the text a caller of the option gets does not change under it.
 *
 * ## What this backend does not emit (E95xx)
 *
 * The diagnostic records are `src/backend/kotlin/diagnostics.ts` (E9501-E9509):
 *
 *   E9501  a declaration kind outside functions, constants, type aliases, structs and enums
 *          (a trait, an impl, an agent)
 *   E9502  a construct with no Kotlin form in this package: `defer`, a `for`-loop pattern that is
 *          not a name or a wildcard, an arm after a catch-all arm, a pipe into a non-callable
 *          expression, an assignment to a non-place expression
 *   E9503  an operator the emitter does not map
 *   E9504  a second catch clause (the first only is emitted)
 *   E9505  an import (kept as a comment)
 *   E9506  a named argument the callee has no parameter for (passed positionally)
 *   E9507  a struct or variant construction with the wrong number of arguments
 *   E9508  a match pattern with no Kotlin `when` condition, a nested pattern inside a struct
 *          pattern, a field the struct does not have, an enum pattern whose enum is not declared
 *   E9509  a `let` that rebinds a name the same block already bound (a parameter included)
 *
 * ## Gaps of the value model
 *
 *   - types, generics and effects are erased: every parameter, field and result is `Any?`, so a
 *     Setu `int` is a `Long` at run time and nothing checks it at compile time;
 *   - a Setu `let` with no initialiser is `SetuRuntime.NONE`, so reading it before the compiler's
 *     definite-assignment rule rejects it would see `None` rather than a null pointer;
 *   - a top-level `const` is a top-level `val`, which Kotlin initialises before `main` runs, so a
 *     `const` whose initialiser reads a module-level `let` sees it before the module's
 *     initialiser has run;
 *   - `p.x = v` on a struct is a run-time error: a data class property is a `val`, as a Java
 *     record component is;
 *   - the emitted file is one compilation unit, so two Setu modules cannot share a Kotlin package
 *     without a name clash on `SetuRuntime`; a program-level emitter is not part of WP-092;
 *   - no Kotlin toolchain is available to this project's sandbox, so the acceptance test checks
 *     the emitted text structurally (balanced braces, one `fun main`, every `SetuRuntime` helper
 *     the text names is in the shim) rather than compiling it.
 *
 * Plan: BACK-010 (Kotlin 1.9 backend), WP-092.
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
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLiteral,
  HirMatchArm,
  HirMatchExpr,
  HirMember,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirTryStmt,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import {
  KOTLIN_BACKEND_DIAGNOSTIC_RECORDS,
  type KotlinBackendDiagnosticCode,
} from "./diagnostics.js";
import { kotlinBlockingCall, kotlinSuspendPrefix } from "./concurrency.js";
import {
  ENUM_TYPE_NAME,
  KOTLIN_FILE_NAME,
  RUNTIME_NAME,
  STRUCT_TYPE_NAME,
  runtimeLines,
} from "./runtime.js";

export {
  KOTLIN_BACKEND_DIAGNOSTIC_RECORDS,
  type KotlinBackendDiagnosticCode,
} from "./diagnostics.js";

/** Options of one emit run. */
export interface KotlinEmitOptions {
  /** `"inline"` (the default) puts the runtime shim above the module's declarations, so the
   *  emitted file compiles on its own; `"none"` omits it, for a caller that provides `SetuRuntime`
   *  itself. */
  readonly runtime?: "inline" | "none";
  /** `"suspend"` (the default) maps an `async fn` to a Kotlin `suspend fun` and wraps a call to
   *  one from a non-suspend site in `SetuRuntime.blocking`; `"erased"` keeps an `async fn` a plain
   *  function and its calls plain calls. */
  readonly coroutines?: "suspend" | "erased";
}

/** The result of emitting one module: the Kotlin text and the pass's own diagnostics. */
export interface KotlinEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** The two precedence ranks the emitter compares. Almost every Setu expression lowers to a call
 *  or a parenthesised form, which is a primary, so only `assign` differs. */
const PREC = {
  primary: 100,
  assign: 5,
} as const;

/** The arithmetic binary operators, by the runtime helper each lowers to. */
const ARITHMETIC_FUNCS: Readonly<Record<string, string>> = {
  "+": "add",
  "-": "sub",
  "*": "mul",
  "/": "div",
  "%": "mod",
};

/** The comparison binary operators, by the runtime helper each lowers to. */
const COMPARE_FUNCS: Readonly<Record<string, string>> = {
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
};

/** The assignment operators Setu writes, which all have a Kotlin form. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result accessor methods that map to the runtime shim. Every other method name is
 *  an ordinary member call, which the shim's `member`/`call` pair resolves at run time. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "unwrap",
  unwrapOr: "unwrapOr",
  unwrapOrElse: "unwrapOrElse",
  unwrapErr: "unwrapErr",
  expect: "expect",
  expectErr: "expectErr",
  isOk: "isOk",
  isErr: "isErr",
  isSome: "isSome",
  isNone: "isNone",
};

/** The name the catch clause binds the thrown value to. */
const CAUGHT_NAME = "__setu_error";

/** The name of the parameter an emitted lambda unpacks its arguments from. */
const LAMBDA_ARGS = "__setu_args";

/** The Kotlin hard keywords, and the two soft keywords that open a clause of the emitted text
 *  (`catch`, `finally`). A Setu name spelled like one of these is emitted with a trailing
 *  underscore. Kotlin's other soft keywords (`data`, `value`, `out`, `inner`, ...) are legal
 *  identifiers, so a Setu name that matches one is emitted unchanged. */
const KOTLIN_KEYWORDS: ReadonlySet<string> = new Set([
  "as",
  "break",
  "catch",
  "class",
  "continue",
  "do",
  "else",
  "false",
  "finally",
  "for",
  "fun",
  "if",
  "in",
  "interface",
  "is",
  "null",
  "object",
  "package",
  "return",
  "super",
  "this",
  "throw",
  "true",
  "try",
  "typealias",
  "typeof",
  "val",
  "var",
  "when",
  "while",
]);

/** The names the emitted file already binds at the scope a Setu name could shadow them from: the
 *  shim's types and object, the Kotlin names the emitted text spells, the stdlib scopes the
 *  emitted text reaches for (`run`), and `main`, which the module initialiser takes. A Setu name
 *  spelled like one of them is emitted with a trailing underscore. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  RUNTIME_NAME,
  ENUM_TYPE_NAME,
  STRUCT_TYPE_NAME,
  "SetuValue",
  "SetuNone",
  "SetuSome",
  "SetuOk",
  "SetuErr",
  "SetuError",
  "Any",
  "Boolean",
  "Double",
  "Function1",
  "Int",
  "List",
  "Long",
  "Map",
  "Math",
  "MutableList",
  "MutableMap",
  "Nothing",
  "Number",
  "Pair",
  "String",
  "Throwable",
  "Unit",
  "field",
  "fieldNames",
  "main",
  "print",
  "println",
  "run",
]);

const INDENT = "    ";

/** One rendered expression: its text and the precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** What a block's statements produce: `return <value>` (a function body), the value as the last
 *  expression (a `run { }` or an anonymous function), or nothing (a loop body, a statement block). */
type BlockMode = "return" | "value" | "discard";

/** One name a match pattern binds, and the local the arm reads it from. */
interface ArmBinding {
  readonly name: string;
  readonly temp: string;
  readonly value: string;
}

/** One match arm compiled to a `when` condition and the bindings its body needs. */
interface CompiledArm {
  readonly condition: string;
  readonly catchAll: boolean;
  readonly bindings: readonly ArmBinding[];
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class KotlinEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The module's own functions, by Setu name: a call to one is a direct call, and an async one
   *  needs the `blocking` wrapper from a site that cannot suspend. */
  private readonly functions: ReadonlyMap<string, HirFunction>;

  /** The module's struct declarations, by Setu name: a construction and a struct pattern need
   *  the field list. */
  private readonly structs: ReadonlyMap<string, HirStruct>;

  /** The module's enum declarations, by Setu name: a variant construction, a variant pattern and
   *  a unit variant read need the variant list. */
  private readonly enums: ReadonlyMap<string, HirEnum>;

  /** How many temporaries (`__setu_subject0`, `__setu_b1`, ...) have been bound so far, so every
   *  one of a module gets its own name. */
  private tempCount = 0;

  /** True while the site being emitted can suspend: the body of an async function, and nowhere
   *  else. A call to an async function from a site that cannot suspend is wrapped in
   *  `SetuRuntime.blocking`. */
  private suspendContext = false;

  /** The pattern bindings in scope, by Setu name: a match arm's body reads a bound name through
   *  the local the arm declared. */
  private renames: ReadonlyMap<string, string> = new Map();

  constructor(
    private readonly inlineRuntime: boolean,
    /** True when the coroutine mapping is on and this module declares an async function: an async
     *  fn is a `suspend fun`, a call from a blocking site is wrapped, and the shim gets the
     *  coroutine members. */
    private readonly coroutines: boolean,
    functions: ReadonlyMap<string, HirFunction>,
    structs: ReadonlyMap<string, HirStruct>,
    enums: ReadonlyMap<string, HirEnum>,
  ) {
    this.functions = functions;
    this.structs = structs;
    this.enums = enums;
  }

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Kotlin backend (WP-092). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line(
      `// kotlinc ${KOTLIN_FILE_NAME} -include-runtime -d setu.jar && java -jar setu.jar`,
    );
    if (this.coroutines) {
      this.line(
        `// Needs kotlinx-coroutines-core on the classpath: kotlinc -cp kotlinx-coroutines-core.jar ${KOTLIN_FILE_NAME} -include-runtime -d setu.jar`,
      );
    }
    if (this.inlineRuntime) {
      this.line("");
      for (const runtimeLine of runtimeLines({ coroutines: this.coroutines })) {
        this.line(runtimeLine);
      }
    }
    this.emitImports(module);
    this.emitTypeDeclarations(module);
    this.line("");
    this.line("// ---- declarations ----");
    for (const declaration of module.declarations) this.emitDeclaration(declaration);
    this.line("// ---- module initialiser ----");
    this.line("fun main() {");
    this.emitBlock(module.init, 1, "discard", new Set());
    this.line("}");
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The module's structs and enums as Kotlin types, in source order, between the runtime shim
   *  and the module's own declarations: a struct is a `data class` implementing `SetuStruct`, an
   *  enum a `sealed class` extending `SetuEnum`. */
  private emitTypeDeclarations(module: HirModule): void {
    const lines: string[] = [];
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") lines.push(...structLines(declaration));
      if (declaration.kind === "enum") lines.push(...enumLines(declaration));
      if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
    }
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length === 0) return;
    this.line("");
    this.line("// ---- types (Setu structs and enums) ----");
    for (const text of lines) this.line(text);
  }

  /** The import section: an import is not mapped to Kotlin declarations yet, so it is a comment
   *  and an E9505 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9505", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Kotlin backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.line(`val ${kotlinIdent(declaration.name)}: Any? = ${this.expr(declaration.value)}`);
        return;
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)} -- erased: every Setu type is Any? in Kotlin.`,
        );
        return;
      case "struct":
      case "enum":
        // The type itself is declared above, beside the runtime shim; this notes where it went.
        this.line(
          `// ${declaration.kind} ${declaration.name} -> ${declaration.kind === "struct" ? "data class" : "sealed class"} ${kotlinIdent(declaration.name)} (above).`,
        );
        return;
      default:
        this.report("E9501", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(`// ${declaration.kind} '${declaration.name}' is not emitted by the Kotlin backend yet.`);
        return;
    }
  }

  /** One function. An `async fn` is a `suspend fun` when the coroutine mapping is on, and a plain
   *  `fun` under `coroutines: "erased"`. */
  private emitFunction(fn: HirFunction): void {
    const name = kotlinIdent(fn.name);
    const params = fn.params.map((param) => `${kotlinIdent(param.name)}: Any?`).join(", ");
    const suspend = fn.async && this.coroutines;
    this.line(`${kotlinSuspendPrefix(suspend)}fun ${name}(${params}): Any? {`);
    const scope = new Set(fn.params.map((param) => kotlinIdent(param.name)));
    this.withSuspend(suspend, () => this.emitBlock(fn.body, 1, "return", scope));
    this.line("}");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The statements of a block and then its value, in the shape `mode` asks for. `scope` is the
   *  set of names the block already binds (the enclosing function's parameters, or the loop
   *  variable): a `let` of one of those names is E9509, because a Kotlin block binds each name
   *  once. */
  private emitBlock(block: HirBlock, depth: number, mode: BlockMode, scope: Set<string>): void {
    for (const statement of block.statements) {
      if (statement.kind === "letStmt") {
        const name = kotlinIdent(statement.name);
        if (scope.has(name)) this.report("E9509", statement.span, `'${statement.name}'`);
        scope.add(name);
      }
      this.emitStmt(statement, depth);
    }
    if (block.value !== null) {
      if (mode === "return") this.line(`return ${this.expr(block.value)}`, depth);
      else if (mode === "discard" && block.value.kind === "assign") {
        this.line(this.assign(block.value, false).text, depth);
      } else this.line(this.expr(block.value), depth);
      return;
    }
    if (mode === "return" && !bodyReturns(block)) this.line(`return ${RUNTIME_NAME}.NONE`, depth);
    if (mode === "value" && !blockExits(block)) this.line(`${RUNTIME_NAME}.NONE`, depth);
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const keyword = stmt.mutable ? "var" : "val";
        const init =
          stmt.initializer === null ? `${RUNTIME_NAME}.NONE` : this.expr(stmt.initializer);
        this.line(`${keyword} ${kotlinIdent(stmt.name)}: Any? = ${init}`, depth);
        return;
      }
      case "exprStmt":
        // An assignment is a statement in Kotlin, so the statement form is the assignment itself
        // and not the `run { ... }` the expression form needs.
        if (stmt.expression.kind === "assign") {
          this.line(this.assign(stmt.expression, false).text, depth);
          return;
        }
        this.line(this.expr(stmt.expression), depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while (${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})) {`, depth);
        this.emitBlock(stmt.body, depth + 1, "discard", new Set());
        this.line("}", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(
          `for (${binding} in ${RUNTIME_NAME}.iterable(${this.expr(stmt.iterable)})) {`,
          depth,
        );
        this.emitBlock(stmt.body, depth + 1, "discard", new Set([binding]));
        this.line("}", depth);
        return;
      }
      case "returnStmt":
        this.line(
          stmt.value === null
            ? `return ${RUNTIME_NAME}.NONE`
            : `return ${this.expr(stmt.value)}`,
          depth,
        );
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`throw ${RUNTIME_NAME}.thrown(${this.expr(stmt.value)})`, depth);
        return;
      case "deferStmt":
        this.report("E9502", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Kotlin backend yet.", depth);
        return;
      case "guardStmt":
        this.line(`if (!${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})) {`, depth);
        this.emitBlock(stmt.body, depth + 1, "discard", new Set());
        this.line("}", depth);
        return;
      case "block":
        // A bare `{ ... }` is a lambda literal in Kotlin, so a block statement is a `run`.
        this.line("run {", depth);
        this.emitBlock(stmt, depth + 1, "discard", new Set());
        this.line("}", depth);
        return;
    }
  }

  /** `if` with its `else if` chain, each branch a block. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)})) {`, depth);
    this.emitBlock(current.then, depth + 1, "discard", new Set());
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`} else if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)})) {`, depth);
        this.emitBlock(current.then, depth + 1, "discard", new Set());
        continue;
      }
      this.line("} else {", depth);
      this.emitBlock(otherwise, depth + 1, "discard", new Set());
      this.line("}", depth);
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `__item` for the wildcard. */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return kotlinIdent(pattern.name);
    if (pattern.kind === "wildcardPat") return "__item";
    this.report("E9502", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try { ... } catch (e: Throwable) { ... }`: the first catch clause only (E9504). The clause
   *  binds the *Setu* value, so the emitter rebinds the name through `SetuRuntime.caught`. */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("try {", depth);
    this.emitBlock(stmt.body, depth + 1, "discard", new Set());
    const first = stmt.catches[0];
    if (first === undefined) {
      this.line(`} catch (${CAUGHT_NAME}: Throwable) {`, depth);
      this.line("}", depth);
      return;
    }
    if (stmt.catches.length > 1) {
      this.report("E9504", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    this.line(`} catch (${CAUGHT_NAME}: Throwable) {`, depth);
    const scope = new Set<string>();
    if (first.name !== null) {
      const bound = kotlinIdent(first.name);
      this.line(`val ${bound}: Any? = ${RUNTIME_NAME}.caught(${CAUGHT_NAME})`, depth + 1);
      scope.add(bound);
    }
    this.emitBlock(first.body, depth + 1, "discard", scope);
    this.line("}", depth);
  }

  // ---- expressions --------------------------------------------------------------------------

  /** Render `node`, parenthesised when its precedence is below `parentPrec`. */
  private expr(node: HirExpr, parentPrec = 0): string {
    const rendered = this.exprPrec(node);
    return rendered.prec < parentPrec ? `(${rendered.text})` : rendered.text;
  }

  private exprPrec(node: HirExpr): Rendered {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident": {
        // A pattern binding shadows the outer name the arm was written in.
        const renamed = this.renames.get(node.name);
        if (renamed !== undefined) return { text: renamed, prec: PREC.primary };
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
        // A bare `print` is the shim's function value; a module that declares its own `print`
        // wins, because `functions` holds the module's own names.
        if (node.name === "print" && !this.functions.has("print")) {
          return { text: `${RUNTIME_NAME}.PRINT`, prec: PREC.primary };
        }
        return { text: kotlinIdent(node.name), prec: PREC.primary };
      }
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
        return this.assign(node, true);
      case "member":
        return this.member(node);
      case "index": {
        const object = this.expr(node.object);
        const index = this.expr(node.index);
        return { text: `${RUNTIME_NAME}.index(${object}, ${index})`, prec: PREC.primary };
      }
      case "listLiteral":
        this.report("E9502", node.span, "list literal");
        return { text: "null", prec: PREC.primary };
      case "matchExpr":
        return this.matchExpr(node);
    }
  }

  /** A literal, re-spelled for Kotlin: `true`/`false` are Kotlin's, `none` is the runtime's empty
   *  Option, a string a Kotlin string literal holding the same value, a char a one-character
   *  string, a byte its numeric value as a `Long`, an int a `Long` literal and a float a `Double`
   *  literal. */
  private literal(node: HirLiteral): Rendered {
    const text = this.literalText(node.literalKind, node.text);
    if (text === null) {
      this.report("E9502", node.span, `${node.literalKind} literal ${node.text}`);
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    return { text, prec: PREC.primary };
  }

  /** The Kotlin text of a literal of `kind` spelled `text`, or `null` when the emitter cannot
   *  read it (the caller reports). The same helper spells a literal match arm, so a literal
   *  pattern and the value it compares against always come out the same way. */
  private literalText(kind: HirLiteral["literalKind"], text: string): string | null {
    switch (kind) {
      case "none":
        return `${RUNTIME_NAME}.NONE`;
      case "bool":
        return text === "true" ? "true" : "false";
      case "int":
        return kotlinInt(text);
      case "float":
        return kotlinFloat(text);
      case "string":
      case "char":
        return kotlinString(decodeEscapes(quotedContent(text, 1)));
      case "rawString":
        return kotlinString(decodeRawString(text));
      case "multilineString":
        return kotlinString(decodeEscapes(quotedContent(text, 3)));
      case "byte": {
        const value = decodeByte(text);
        return value === null ? null : `${value}L`;
      }
    }
  }

  private member(node: HirMember): Rendered {
    // A unit variant read as a value (`Shape.Empty`) is that variant's object.
    const variant = this.variantOf(node);
    if (variant !== null) {
      if (variant.arity > 0) {
        this.report(
          "E9507",
          node.span,
          `enum variant '${variant.enumName}.${node.name}' takes ${variant.arity} argument(s), got 0`,
        );
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      }
      return { text: variant.kotlinName, prec: PREC.primary };
    }
    const object = this.expr(node.object);
    return {
      text: `${RUNTIME_NAME}.member(${object}, ${kotlinString(this.memberName(node.name))})`,
      prec: PREC.primary,
    };
  }

  /** The name a member read or write spells in the emitted Kotlin: a struct field is named by
   *  `kotlinIdent`, so a Setu field whose name is a Kotlin keyword (`class`) is read as `class_`. */
  private memberName(name: string): string {
    return kotlinIdent(name);
  }

  /** The enum variant a member expression names (`Shape.Circle`), when the enum is declared in
   *  this module and has that variant; `null` otherwise, so the member stays an ordinary member
   *  access. */
  private variantOf(
    node: HirMember,
  ): { enumName: string; arity: number; kotlinName: string } | null {
    if (node.object.kind !== "ident") return null;
    const enumDecl = this.enums.get(node.object.name);
    if (enumDecl === undefined) return null;
    const variant = enumDecl.variants.find((candidate) => candidate.name === node.name);
    if (variant === undefined) return null;
    return {
      enumName: enumDecl.name,
      arity: variant.payload.length,
      kotlinName: `${kotlinIdent(enumDecl.name)}.${kotlinIdent(variant.name)}`,
    };
  }

  /** Report E9507 when a construction supplies a number of arguments other than the one the data
   *  class takes. The construction is emitted as written either way. */
  private checkArity(what: string, expected: number, actual: number, span: Span): void {
    if (expected === actual) return;
    this.report("E9507", span, `${what} takes ${expected} argument(s), got ${actual}`);
  }

  /** A fresh temporary: `__setu_subject0`, `__setu_b1`, ... */
  private nextTemp(): number {
    const value = this.tempCount;
    this.tempCount += 1;
    return value;
  }

  private call(node: HirCall): Rendered {
    return this.callText(node.callee, node.args, []);
  }

  /** A call of `callee` with its arguments, after `prefix` (the piped value, when there is one). A
   *  module function is a direct call; `print`, the Option/Result constructors and the accessors
   *  are the runtime's; a member call that is not an accessor is resolved by the runtime's
   *  `member`/`call` pair; any other callee is a function value, invoked through the runtime's
   *  `call`. A call to an async function from a site that cannot suspend is wrapped in
   *  `SetuRuntime.blocking`. */
  private callText(callee: HirExpr, args: readonly HirArg[], prefix: readonly string[]): Rendered {
    if (callee.kind === "ident") {
      const name = callee.name;
      // `Point(1, 2)` on a struct is the data class's constructor.
      const struct = this.structs.get(name);
      if (struct !== undefined) {
        const names = struct.fields.map((field) => kotlinIdent(field.name));
        const rendered = this.callArgs(args, prefix, names);
        this.checkArity(`struct '${name}'`, struct.fields.length, rendered.length, callee.span);
        return { text: `${kotlinIdent(name)}(${rendered.join(", ")})`, prec: PREC.primary };
      }
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        const rendered = this.callArgs(args, prefix, null);
        return { text: `${RUNTIME_NAME}.${ctor}(${rendered.join(", ")})`, prec: PREC.primary };
      }
      if (name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      const fn = this.functions.get(name);
      if (fn !== undefined) {
        const names = fn.params.map((param) => kotlinIdent(param.name));
        const rendered = this.callArgs(args, prefix, names);
        const call = `${kotlinIdent(name)}(${rendered.join(", ")})`;
        if (fn.async && this.coroutines && !this.suspendContext) {
          return { text: kotlinBlockingCall(call), prec: PREC.primary };
        }
        return { text: call, prec: PREC.primary };
      }
      if (name === "print") {
        const rendered = this.callArgs(args, prefix, null);
        return { text: `${RUNTIME_NAME}.print(${rendered.join(", ")})`, prec: PREC.primary };
      }
      const rendered = this.callArgs(args, prefix, null);
      return {
        text: `${RUNTIME_NAME}.call(${[kotlinIdent(name), ...rendered].join(", ")})`,
        prec: PREC.primary,
      };
    }
    if (callee.kind === "member") {
      // `Shape.Circle(2.5)` is the variant's data class constructor; a unit variant is its object.
      const variant = this.variantOf(callee);
      if (variant !== null) {
        const rendered = this.callArgs(args, prefix, null);
        this.checkArity(
          `enum variant '${variant.enumName}.${callee.name}'`,
          variant.arity,
          rendered.length,
          callee.span,
        );
        return {
          text:
            variant.arity === 0
              ? variant.kotlinName
              : `${variant.kotlinName}(${rendered.join(", ")})`,
          prec: PREC.primary,
        };
      }
      const method = RESULT_METHODS[callee.name];
      if (method !== undefined) {
        const receiver = this.expr(callee.object);
        const rendered = this.callArgs(args, prefix, null);
        return {
          text: `${RUNTIME_NAME}.${method}(${[receiver, ...rendered].join(", ")})`,
          prec: PREC.primary,
        };
      }
    }
    const renderedCallee = this.expr(callee);
    const rendered = this.callArgs(args, prefix, null);
    return {
      text: `${RUNTIME_NAME}.call(${[renderedCallee, ...rendered].join(", ")})`,
      prec: PREC.primary,
    };
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one). A named
   *  argument is a Kotlin named argument when the callee declares that parameter name and no
   *  positional argument follows it (Kotlin forbids a positional argument after a named one);
   *  otherwise it is passed positionally and reported as E9506. */
  private callArgs(
    args: readonly HirArg[],
    prefix: readonly string[],
    names: readonly string[] | null,
  ): string[] {
    const rendered = [...prefix];
    let seenNamed = false;
    let ordered = true;
    for (const arg of args) {
      if (arg.name !== null) seenNamed = true;
      else if (seenNamed) ordered = false;
    }
    for (const arg of args) {
      const value = this.expr(arg.value);
      if (arg.name === null) {
        rendered.push(value);
        continue;
      }
      const paramName = kotlinIdent(arg.name);
      if (ordered && names !== null && names.includes(paramName)) {
        rendered.push(`${paramName} = ${value}`);
        continue;
      }
      this.report("E9506", arg.span, `argument '${arg.name}'`);
      rendered.push(value);
    }
    return rendered;
  }

  private binary(node: HirBinary): Rendered {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null).
    if (node.op === "??") {
      return { text: `${RUNTIME_NAME}.unwrapOr(${left}, ${right})`, prec: PREC.primary };
    }
    // `==`/`!=` are Setu's structural equality: the shim compares Options, Results and lists by
    // shape, numbers by value, and the rest with `equals`.
    if (node.op === "==") {
      return { text: `${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    if (node.op === "!=") {
      return { text: `!${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    // `and`/`or` must not evaluate the right side when the left decides the answer, so they stay
    // Kotlin's short-circuit operators over the shim's truthiness test.
    if (node.op === "and") {
      return {
        text: `(${RUNTIME_NAME}.truthy(${left}) && ${RUNTIME_NAME}.truthy(${right}))`,
        prec: PREC.primary,
      };
    }
    if (node.op === "or") {
      return {
        text: `(${RUNTIME_NAME}.truthy(${left}) || ${RUNTIME_NAME}.truthy(${right}))`,
        prec: PREC.primary,
      };
    }
    const arithmetic = ARITHMETIC_FUNCS[node.op];
    if (arithmetic !== undefined) {
      return { text: `${RUNTIME_NAME}.${arithmetic}(${left}, ${right})`, prec: PREC.primary };
    }
    const compare = COMPARE_FUNCS[node.op];
    if (compare !== undefined) {
      return { text: `${RUNTIME_NAME}.${compare}(${left}, ${right})`, prec: PREC.primary };
    }
    this.report("E9503", node.span, `operator '${node.op}'`);
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  private unary(node: HirUnary): Rendered {
    const operand = this.expr(node.operand);
    switch (node.op) {
      case "!":
        return { text: `!${RUNTIME_NAME}.truthy(${operand})`, prec: PREC.primary };
      case "-":
        return { text: `${RUNTIME_NAME}.neg(${operand})`, prec: PREC.primary };
      case "+":
        // Unary plus is the identity on a number; the value model has no sign to flip.
        return { text: operand, prec: PREC.primary };
      default:
        this.report("E9503", node.span, `operator '${node.op}'`);
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
  }

  /** An `if` expression. Kotlin's `if` is an expression already, so the branches are the block
   *  values; the whole form is parenthesised because it binds looser than a call. */
  private ifExpr(node: HirIfExpr): Rendered {
    const condition = `${RUNTIME_NAME}.truthy(${this.expr(node.condition)})`;
    const thenText = this.blockValue(node.then);
    const elseText = node.else.kind === "ifExpr" ? this.expr(node.else) : this.blockValue(node.else);
    return { text: `(if (${condition}) ${thenText} else ${elseText})`, prec: PREC.primary };
  }

  /** A block in value position: its value expression, or `run { ... }` when it has statements. */
  private blockValue(block: HirBlock): string {
    if (block.statements.length === 0) {
      return block.value === null ? `${RUNTIME_NAME}.NONE` : this.expr(block.value);
    }
    const statements = this.blockStatements(block, "value", new Set());
    return `run {\n${indentLines(statements)}\n}`;
  }

  /** A Setu lambda as an anonymous function wrapped by the shim's `fn`: the parameters are
   *  unpacked from the one list argument into locals of their Setu names, and a `return` inside
   *  the body returns from the anonymous function. An anonymous function is not a suspend
   *  function, so a call to an async function inside one is wrapped in `blocking`. */
  private lambda(node: HirLambda): Rendered {
    const params = node.params.map((param) => kotlinIdent(param.name));
    const unpack = params.map((name, index) => `val ${name}: Any? = ${LAMBDA_ARGS}[${index}]`);
    const body = node.body;
    const inner = this.withSuspend(false, () =>
      body.kind === "block"
        ? this.blockStatements(body, "value", new Set(params))
        : [this.expr(body)],
    );
    const lines = [...unpack, ...inner];
    return {
      text: `${RUNTIME_NAME}.fn(fun(${LAMBDA_ARGS}: List<Any?>): Any? {\n${indentLines(lines)}\n})`,
      prec: PREC.primary,
    };
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): Rendered {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") return this.callText(right.callee, right.args, [left]);
    if (right.kind === "ident" || right.kind === "member") return this.callText(right, [], [left]);
    this.report("E9502", node.span, "pipe into a non-callable expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** `target op value`. An assignment is a statement in Kotlin, so the statement form is the
   *  assignment itself and the expression form is `run { <assignment>; <target> }`. A target that
   *  is not a name, a member or an index is E9502. */
  private assign(node: HirAssign, wrap: boolean): Rendered {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E9503", node.span, `operator '${node.op}'`);
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    const value = this.expr(node.value);
    const target = node.target;
    if (target.kind === "index") {
      const object = this.expr(target.object);
      const index = this.expr(target.index);
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${value})`,
          prec: PREC.primary,
        };
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${update})`,
        prec: PREC.primary,
      };
    }
    if (target.kind === "member") {
      const object = this.expr(target.object);
      const name = kotlinString(this.memberName(target.name));
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${value})`,
          prec: PREC.primary,
        };
      }
      const read = `${RUNTIME_NAME}.member(${object}, ${name})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${update})`,
        prec: PREC.primary,
      };
    }
    if (target.kind === "ident") {
      const name = this.renames.get(target.name) ?? kotlinIdent(target.name);
      const statement =
        node.op === "="
          ? `${name} = ${value}`
          : `${name} = ${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${name}, ${value})`;
      return {
        text: wrap ? `run { ${statement}; ${name} }` : statement,
        prec: PREC.primary,
      };
    }
    this.report("E9502", node.span, "assignment to a non-place expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** The statements of a block, one line each, rendered into a scratch buffer so the result can be
   *  indented and joined into an expression such as a `run { }` or an anonymous function body. */
  private blockStatements(block: HirBlock, mode: BlockMode, scope: Set<string>): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      this.emitBlock(block, 0, mode, scope);
      return [...this.lines];
    } finally {
      this.lines = saved;
    }
  }

  // ---- match ----------------------------------------------------------------------------------

  /** A `match` as one subject-less Kotlin `when` over a bound subject. See the module comment for
   *  the condition of each arm shape and for the trailing `else` a `when` without a catch-all arm
   *  needs. */
  private matchExpr(node: HirMatchExpr): Rendered {
    const subject = `__setu_subject${this.nextTemp()}`;
    const lines = [
      "run {",
      `${INDENT}val ${subject}: Any? = ${this.expr(node.subject)}`,
      `${INDENT}when {`,
    ];
    let catchAll = false;
    for (const arm of node.arms) {
      if (catchAll) {
        // Kotlin rejects a branch after `else`, so the arms after a catch-all arm are left out
        // and reported.
        this.report("E9502", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const compiled = this.compileArm(arm.pattern, subject);
      const body = this.armBody(arm, compiled.bindings);
      if (compiled.catchAll) {
        catchAll = true;
        lines.push(`${INDENT}${INDENT}else -> ${body}`);
        continue;
      }
      lines.push(`${INDENT}${INDENT}${compiled.condition} -> ${body}`);
    }
    if (!catchAll) lines.push(`${INDENT}${INDENT}else -> ${RUNTIME_NAME}.noMatch()`);
    lines.push(`${INDENT}}`);
    lines.push("}");
    return { text: lines.join("\n"), prec: PREC.primary };
  }

  /** The `when` condition of one match arm, the names it binds, and whether it matches every
   *  value (in which case it is the `else` branch and no arm may follow it). */
  private compileArm(pattern: HirPattern, subject: string): CompiledArm {
    switch (pattern.kind) {
      case "wildcardPat":
        return { condition: "true", catchAll: true, bindings: [] };
      case "identPat":
        // A name pattern binds the whole subject, so it matches every value.
        return {
          condition: "true",
          catchAll: true,
          bindings: [this.binding(pattern.name, subject)],
        };
      case "literalPat": {
        const value = this.literalText(pattern.literalKind, pattern.text);
        if (value === null) {
          this.report(
            "E9508",
            pattern.span,
            `${pattern.literalKind} literal pattern ${pattern.text}`,
          );
          return { condition: "false", catchAll: false, bindings: [] };
        }
        return {
          condition: `${RUNTIME_NAME}.eq(${subject}, ${value})`,
          catchAll: false,
          bindings: [],
        };
      }
      case "enumPat": {
        const enumDecl = this.enums.get(pattern.enumName);
        const variant = enumDecl?.variants.find(
          (candidate) => candidate.name === pattern.variant,
        );
        if (enumDecl === undefined || variant === undefined) {
          this.report(
            "E9508",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return { condition: "false", catchAll: false, bindings: [] };
        }
        return {
          condition: `${subject} is ${kotlinIdent(enumDecl.name)}.${kotlinIdent(variant.name)}`,
          catchAll: false,
          bindings: [],
        };
      }
      case "structPat": {
        const struct = this.structs.get(pattern.structName);
        if (struct === undefined) {
          this.report(
            "E9508",
            pattern.span,
            `struct pattern '${pattern.structName}' whose struct is not declared in this module`,
          );
          return { condition: "false", catchAll: false, bindings: [] };
        }
        const bindings: ArmBinding[] = [];
        for (const given of pattern.fields) {
          const field = struct.fields.find((candidate) => candidate.name === given.name);
          if (field === undefined) {
            this.report(
              "E9508",
              given.span,
              `field '${given.name}' of struct pattern '${pattern.structName}'`,
            );
            continue;
          }
          // `Point { x }` binds the field's own name; `Point { x: a }` binds `a`.
          const bound = given.pattern;
          if (bound !== null && bound.kind !== "identPat") {
            this.report("E9508", given.span, `pattern '${bound.kind}' inside a struct pattern`);
            continue;
          }
          const name = bound === null ? given.name : bound.name;
          bindings.push(
            this.binding(
              name,
              `(${subject} as ${kotlinIdent(struct.name)}).${kotlinIdent(field.name)}`,
            ),
          );
        }
        return {
          condition: `${subject} is ${kotlinIdent(struct.name)}`,
          catchAll: false,
          bindings,
        };
      }
      case "guardPat": {
        const inner = this.compileArm(pattern.pattern, subject);
        const guard = this.withRenames(this.renameMap(inner.bindings), () =>
          this.expr(pattern.guard),
        );
        // A guard that reads a name its own pattern binds evaluates inside a `run` that declares
        // those bindings, so `Point { x, y } if x == 0` reads the field the pattern bound.
        const guardCondition =
          inner.bindings.length === 0
            ? `${RUNTIME_NAME}.truthy(${guard})`
            : `run { ${this.bindingLines(inner.bindings).join("; ")}; ${RUNTIME_NAME}.truthy(${guard}) }`;
        const condition =
          inner.condition === "true"
            ? guardCondition
            : `(${inner.condition} && ${guardCondition})`;
        // A guarded pattern is not unconditional, so no arm is dominated.
        return { condition, catchAll: false, bindings: inner.bindings };
      }
      default:
        this.report("E9508", pattern.span, `match pattern '${pattern.kind}'`);
        return { condition: "false", catchAll: false, bindings: [] };
    }
  }

  /** The body of one match arm: the arm's expression, with each name the pattern bound renamed to
   *  the local the arm declares, inside a `run` that declares them. */
  private armBody(arm: HirMatchArm, bindings: readonly ArmBinding[]): string {
    const body = this.withRenames(this.renameMap(bindings), () => this.expr(arm.body));
    if (bindings.length === 0) return body;
    return `run { ${this.bindingLines(bindings).join("; ")}; ${body} }`;
  }

  /** One binding of a match arm: the Setu name, the local it is read from, and the expression the
   *  local is initialised with. */
  private binding(name: string, value: string): ArmBinding {
    return { name, temp: `__setu_b${this.nextTemp()}`, value };
  }

  private renameMap(bindings: readonly ArmBinding[]): ReadonlyMap<string, string> {
    const map = new Map<string, string>();
    for (const binding of bindings) map.set(binding.name, binding.temp);
    return map;
  }

  private bindingLines(bindings: readonly ArmBinding[]): string[] {
    return bindings.map((binding) => `val ${binding.temp}: Any? = ${binding.value}`);
  }

  // ---- scoped state ---------------------------------------------------------------------------

  /** Emit `body` with the suspend context set to `value`. */
  private withSuspend<T>(value: boolean, body: () => T): T {
    const saved = this.suspendContext;
    this.suspendContext = value;
    try {
      return body();
    } finally {
      this.suspendContext = saved;
    }
  }

  /** Emit `body` with `entries` added to the pattern bindings in scope. */
  private withRenames<T>(entries: ReadonlyMap<string, string>, body: () => T): T {
    const saved = this.renames;
    this.renames = new Map([...saved, ...entries]);
    try {
      return body();
    } finally {
      this.renames = saved;
    }
  }

  // ---- output -------------------------------------------------------------------------------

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

  private report(code: KotlinBackendDiagnosticCode, span: Span, detail: string): void {
    const record = KOTLIN_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Kotlin source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline, and is the content of `SetuModule.kt`. See the module comment for what is
 * emitted and what is reported. */
export function emitKotlinModule(
  module: HirModule,
  options: KotlinEmitOptions = {},
): KotlinEmitResult {
  const functions = new Map<string, HirFunction>();
  const structs = new Map<string, HirStruct>();
  const enums = new Map<string, HirEnum>();
  let hasAsync = false;
  for (const declaration of module.declarations) {
    if (declaration.kind === "function") {
      functions.set(declaration.name, declaration);
      if (declaration.async) hasAsync = true;
    }
    if (declaration.kind === "struct") structs.set(declaration.name, declaration);
    if (declaration.kind === "enum") enums.set(declaration.name, declaration);
  }
  const emitter = new KotlinEmitter(
    (options.runtime ?? "inline") === "inline",
    (options.coroutines ?? "suspend") === "suspend" && hasAsync,
    functions,
    structs,
    enums,
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type declaration helpers -----------------------------------------------------------------

/** A Setu struct as a Kotlin `data class` implementing `SetuStruct`: one `Any?` property per
 *  field, in declaration order, a field read by its emitted name and the list of field names. A
 *  struct with no fields is a plain `class`, because a data class needs at least one property. */
function structLines(struct: HirStruct): string[] {
  const name = kotlinIdent(struct.name);
  const fields = struct.fields.map((field) => kotlinIdent(field.name));
  const lines: string[] = [];
  if (fields.length === 0) {
    lines.push(`class ${name} : ${STRUCT_TYPE_NAME} {`);
    lines.push("    override fun field(name: String): Any? = null");
    lines.push("    override val fieldNames: List<String>");
    lines.push("        get() = emptyList()");
    lines.push("}");
    return lines;
  }
  const properties = fields.map((field) => `val ${field}: Any?`).join(", ");
  lines.push(`data class ${name}(${properties}) : ${STRUCT_TYPE_NAME} {`);
  lines.push("    override fun field(name: String): Any? = when (name) {");
  for (const field of fields) {
    lines.push(`        ${kotlinString(field)} -> ${field}`);
  }
  lines.push("        else -> null");
  lines.push("    }");
  lines.push("");
  lines.push("    override val fieldNames: List<String>");
  lines.push(`        get() = listOf(${fields.map((field) => kotlinString(field)).join(", ")})`);
  lines.push("}");
  return lines;
}

/** A Setu enum as a Kotlin `sealed class` extending `SetuEnum`, with one nested subclass per
 *  variant: a variant with a payload is a `data class` over its components (`v0`, `v1`, ...), a
 *  unit variant is an `object`. `tag` is the variant's Setu name and `payload` its components. */
function enumLines(declaration: HirEnum): string[] {
  const name = kotlinIdent(declaration.name);
  if (declaration.variants.length === 0) return [`sealed class ${name} : ${ENUM_TYPE_NAME}()`];
  const lines = [`sealed class ${name} : ${ENUM_TYPE_NAME}() {`];
  for (const variant of declaration.variants) {
    const variantName = kotlinIdent(variant.name);
    const components = variant.payload.map((_, index) => `v${index}`);
    if (components.length === 0) {
      lines.push(`    object ${variantName} : ${name}() {`);
    } else {
      const parts = components.map((component) => `val ${component}: Any?`).join(", ");
      lines.push(`    data class ${variantName}(${parts}) : ${name}() {`);
    }
    lines.push("        override val tag: String");
    lines.push(`            get() = ${kotlinString(variant.name)}`);
    lines.push("");
    lines.push("        override val payload: List<Any?>");
    lines.push(
      `            get() = ${components.length === 0 ? "emptyList()" : `listOf(${components.join(", ")})`}`,
    );
    lines.push("    }");
  }
  lines.push("}");
  return lines;
}

// ---- name helper ------------------------------------------------------------------------------

/** The Kotlin spelling of a Setu name. A name that is a Kotlin keyword or one of the names the
 *  emitted file binds gets one trailing underscore, at every use, so the rename is consistent and
 *  never changes what a program means. */
function kotlinIdent(name: string): string {
  if (KOTLIN_KEYWORDS.has(name) || RESERVED_NAMES.has(name)) return `${name}_`;
  return name;
}

// ---- return analysis --------------------------------------------------------------------------

/** True when `stmt` cannot complete normally in statement position: it is a `return`, a `throw`,
 *  or an `if` whose every branch cannot. The emitter uses it to decide whether a value position
 *  needs a trailing `SetuRuntime.NONE`. A block's own value is discarded in statement position,
 *  so a block value does not count as an exit here. */
function stmtExits(stmt: HirStmt): boolean {
  switch (stmt.kind) {
    case "returnStmt":
    case "throwStmt":
      return true;
    case "block":
      return blockExits(stmt);
    case "ifStmt": {
      if (!blockExits(stmt.then)) return false;
      const otherwise = stmt.else;
      if (otherwise === null) return false;
      if (otherwise.kind === "ifStmt") return stmtExits(otherwise);
      return blockExits(otherwise);
    }
    default:
      return false;
  }
}

/** True when the statements of `block` cannot complete normally: its last statement cannot. */
function blockExits(block: HirBlock): boolean {
  const last = block.statements[block.statements.length - 1];
  return last !== undefined && stmtExits(last);
}

/** True when a value-returning body needs no trailing `return SetuRuntime.NONE`: the body has a
 *  value of its own (emitted as `return value`), or its last statement cannot complete. */
function bodyReturns(block: HirBlock): boolean {
  if (block.value !== null) return true;
  return blockExits(block);
}

// ---- type helper ------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Kotlin depends on this text. */
function typeText(type: HirType): string {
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

// ---- indentation ------------------------------------------------------------------------------

/** Indent the lines of a nested expression by one level, so a `run { }` or an anonymous function
 *  body reads as a block. */
function indentLines(lines: readonly string[]): string {
  return lines.map((text) => (text.length === 0 ? "" : `${INDENT}${text}`)).join("\n");
}

// ---- literal helpers --------------------------------------------------------------------------

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const content = text.slice(quotes);
  const close = `"`.repeat(quotes);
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

/** A Kotlin string literal for `value`: double-quoted, with a backslash, a quote, a dollar sign
 *  (which would open a Kotlin template) and a control character escaped, and every non-ASCII
 *  character written as a `\uXXXX` escape, so the literal is the same value whatever the source
 *  spelling was and whatever encoding kotlinc reads it in. */
function kotlinString(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        continue;
      case '"':
        out += '\\"';
        continue;
      case "$":
        out += "\\$";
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
    if (code < 0x20 || code === 0x7f || code > 0x7e) {
      for (let unit = 0; unit < ch.length; unit += 1) {
        out += `\\u${ch.charCodeAt(unit).toString(16).padStart(4, "0")}`;
      }
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

/** A Setu int literal as a Kotlin `Long` literal: the value in decimal, whatever base the source
 *  wrote it in, so a leading zero stays decimal (`017` is seventeen, not Kotlin's octal fifteen —
 *  Kotlin has no octal literal, but the value must still be the decimal one). Returns `null` when
 *  the text is not an integer the emitter can read. */
function kotlinInt(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  try {
    return `${BigInt(cleaned).toString()}L`;
  } catch {
    return null;
  }
}

/** A Setu float literal as a Kotlin `Double` literal. Kotlin requires a digit before the decimal
 *  point, so `.5` is spelled `0.5`. Returns `null` when the text is not a finite number. */
function kotlinFloat(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  if (!/[.eE]/.test(cleaned)) return `${cleaned}.0`;
  return cleaned.startsWith(".") ? `0${cleaned}` : cleaned;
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
