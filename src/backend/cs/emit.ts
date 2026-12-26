/** Setu compiler — the C# backend: expressions, statements, records and `match` (WP-089).
 *
 * `emitCsModule(hir)` lowers one HIR module to C# 12 source text (.NET 8). The input is the same
 * `HirModule` the JavaScript, Python, Java and Go backends take from `src/hir/lower.ts`, and the
 * set of constructs is the one those backends emit today: literals, identifiers, binary and unary
 * operators, calls, member access and indexing, `if`/`else` (statement and expression), `while`,
 * `for`, blocks, `let`/`const`, `return`, `throw`/`try`/`catch`, `guard`, functions as static
 * methods, lambdas, the pipe operator, string literals and the Option/Result constructors and
 * accessors of the runtime shim. On top of that it emits the C#-native shapes the plan page
 * (BACK-007) names: a Setu struct as a C# `record`, a Setu enum as an abstract record with one
 * nested record per variant, and a `match` as a C# `switch` expression over pattern labels.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR is
 * the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`; the mapping below is the table the backend IR will lower
 * into.
 *
 * ## The shape of the emitted file
 *
 * C# has no top-level functions, so a module becomes one `.cs` file — one compilation unit — in
 * this order:
 *
 *   1. `#nullable enable`, then the `using` directives the runtime shim needs (`System`,
 *      `System.Collections`, `System.Collections.Generic`, `System.Globalization`,
 *      `System.Reflection`, `System.Text`), plus `System.Threading.Tasks` when the module
 *      declares an `async fn`;
 *   2. `namespace Setu`, holding
 *      a. the runtime shim (`src/backend/cs/runtime.ts`) as `public static class SetuRuntime`,
 *         unless `runtime: "none"`;
 *      b. the module's structs and enums, as records;
 *      c. `public static class Program` (`CS_CLASS_NAME`), holding every Setu function as a
 *         static method, every module-level `const` as a `static readonly` field, and
 *         `public static void Main(string[] args)`, which runs the module's initialiser — the
 *         top-level statements of the Setu file.
 *
 * The emitted file is one C# file of any name; `Program.Main` is the entry point, so
 * `dotnet run` on a console project that holds it runs the module.
 *
 * ## The value model: everything is an `object?`
 *
 * A type annotation in the HIR is erased, as it is by the JavaScript, Python and Java backends:
 * every Setu value is a C# `object?` and every operation on a value is a static helper of
 * `SetuRuntime`. Keeping one C# type for every Setu type is what lets the emitted file compile
 * without the type checker having run: no expression's C# type depends on a type the emitter
 * would have to infer.
 *
 *   `a + b`           `SetuRuntime.add(a, b)`
 *   `a < b`           `SetuRuntime.lt(a, b)`
 *   `-x`              `SetuRuntime.neg(x)`
 *   `!x`              `!SetuRuntime.truthy(x)`
 *   `a == b`          `SetuRuntime.eq(a, b)`
 *   `a and b`         `(SetuRuntime.truthy(a) && SetuRuntime.truthy(b))`
 *   `x[i]`            `SetuRuntime.index(x, i)`
 *   `p.x`             `SetuRuntime.member(p, "x")`
 *   `f(x)`            a direct static call when `f` is a function of the module, else
 *                     `SetuRuntime.call(f, x)`
 *
 * The representation of each value is in the header of `src/backend/cs/runtime.ts`: `long`,
 * `double`, `bool`, `string`, `IList<object?>`, a `Tagged` for an Option or Result, an `Fn` for a
 * lambda.
 *
 * ## What is emitted, construct by construct
 *
 *   - a function becomes `public static object? name(object? p1, object? p2)` — the parameters in
 *     order, every type erased, and the method `public` so a second module in the same project
 *     can call it. An `async fn` is the same method with `async` and the return type
 *     `Task<object?>`, so a call returns a task the shim prints as `<task>`;
 *   - a module-level `const` becomes `public static readonly object? NAME = <value>;`;
 *   - a `let`/`let mut` becomes `var name = <value>;`; a `let` with no initialiser is bound to
 *     `SetuRuntime.NONE`, the placeholder the compiler's definite-assignment rule guards;
 *   - a block's value is the method's `return`, and a statement-position expression is an
 *     expression statement — `SetuRuntime.discard(v);` when the expression is not a C# statement
 *     expression (a literal, say), so the emitted statement always compiles;
 *   - a function body that cannot complete normally is not given a trailing return; one that can
 *     (an empty body, a body ending in a `while`) gets `return SetuRuntime.NONE;`, because C#
 *     requires a value-returning method to return on every path;
 *   - `if`/`else if`/`else`, `while (SetuRuntime.truthy(c))`, `foreach (var x in
 *     SetuRuntime.iterable(e))`, `return`, `guard` as `if (!SetuRuntime.truthy(c))`, a nested
 *     block as a C# block, `throw v` as `throw SetuRuntime.thrown(v);`;
 *   - `try`/`catch` as `try { ... } catch (Exception __setu_error) { var err =
 *     SetuRuntime.caught(__setu_error); ... }`, so the catch clause reads the *Setu* value a
 *     `throw` carried. The first clause only (see E9204);
 *   - a lambda becomes `SetuRuntime.fn((object?[] __setu_args) => { var x = __setu_args[0]; ... })`:
 *     one delegate shape for every arity, with the parameters unpacked into locals of their Setu
 *     names so the body reads them by name;
 *   - an `if` expression becomes `SetuRuntime.choice(SetuRuntime.truthy(c), () => a, () => b)`,
 *     each branch a `Func<object?>` lambda, so a branch that has statements is a block lambda
 *     that returns;
 *   - `left |> right` becomes `right(left)`, or `right(left, args...)` when the right side is a
 *     call — the direct form of the plan's desugaring;
 *   - `Some`/`Ok`/`Err` become `SetuRuntime.some`/`ok`/`err`; a bare `None` and the literal
 *     `none` become `SetuRuntime.NONE`; `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/
 *     `.expect`/`.expectErr`/`.isOk`/`.isErr`/`.isSome`/`.isNone` become the shim's functions,
 *     `SetuRuntime.unwrap(recv)` and so on;
 *   - `print(x)` becomes `SetuRuntime.print(x)`;
 *   - `true`/`false` stay C# `true`/`false`, an int literal becomes a C# `long` literal (`42L`,
 *     whatever base the source wrote it in), a float literal a C# `double` literal, a string
 *     literal a C# string literal re-encoded from the value the source spelled (so `\x41` and
 *     `\u{41}` come out as `"A"`), a char literal a one-character C# string, a raw string the
 *     string its raw escapes decode to, a triple-quoted string a C# string literal with its
 *     newlines escaped, and a byte literal its numeric value (`97L`);
 *   - a Setu name that is a C# keyword, or one of the names the emitted file already binds
 *     (`SetuRuntime`, `Program`, `Setu`, `System`, `object`, `var` and the rest of the set
 *     below), is emitted with one trailing underscore, at every use: a declaration, a reference,
 *     a parameter, a lambda parameter, a `foreach` binding and a catch binding. The rename is
 *     applied consistently, so it never changes what a program means.
 *
 * ## The type declarations (only with `types: "records"`, the default)
 *
 * `emitModule` writes the module's structs and enums, in source order, between the runtime shim
 * and `Program`:
 *
 *   - a struct is `public record Name(object? f1, object? f2);`, its positional parameters the
 *     fields in declaration order (the layout contract the JavaScript backend's factory has
 *     too). An empty struct is `public record Name();`; a field whose Setu name is a C# keyword
 *     is spelled with the same trailing underscore `csIdent` gives it everywhere else, and a
 *     member read of that field is renamed the same way, so `p.class` reads `class_`;
 *   - an enum is an abstract record with one nested record per variant:
 *     `public abstract record Shape { public sealed record Circle(object? v0) : Shape; public
 *     sealed record Empty : Shape; }` — the payload components are positional (`v0`, `v1`, ...)
 *     and a unit variant is a record with no parameters;
 *   - a construction is `new Point(1L, 2L)` for a struct, `new Shape.Circle(2.5)` for a variant
 *     and `new Shape.Empty()` for a unit variant; a member read of a unit variant is the same
 *     `new Shape.Empty()` value;
 *   - a trait, an impl and an agent are E9201: a trait's methods have no bodies to emit yet, and
 *     an agent is a runtime object the backend has no shim for.
 *
 * ## `match`
 *
 * A `match` becomes one C# `switch` expression over pattern labels, the labels in the order the
 * source wrote the arms:
 *
 *   `_`                 `_ => body`
 *   `x`                 `var x => body`
 *   `0`                 `var __setu_lit0 when SetuRuntime.eq(__setu_lit0, 0L) => body`
 *   `Shape.Circle(c)`   `Shape.Circle __setu_m0 => body`
 *   `Point { x, y }`    `Point(var x, var y) => body`
 *   `pat if cond`       `<pat> when SetuRuntime.truthy(cond) => body`
 *
 * A literal arm is a guarded `var` pattern rather than a C# constant pattern, so every literal
 * kind compares with the same structural `eq` the language uses everywhere else. A pattern with
 * no C# form (`a | b`, a tuple, a list, `name @ pat`, a literal nested inside a record pattern)
 * is E9202 and the arm is emitted inert (`var __setu_mN when false => body`), so the file still
 * compiles. An arm after a catch-all arm is E9202 and dropped, because C# rejects a case the
 * arm before it dominates. When no arm is a catch-all the switch gets a trailing `_ =>
 * SetuRuntime.noMatch(),`, because a C# `switch` over `object?` cannot see that the Setu match
 * was exhaustive; `noMatch` throws `SetuError` with "match: no arm matched", so a fall-through is
 * a run-time error, never a silently wrong value.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the C# and reported with a stable
 * E92xx diagnostic from `src/backend/cs/diagnostics.ts`, so the caller can see that the output is
 * incomplete:
 *
 *   E9201  a declaration this package does not emit (trait, impl, agent), and in the
 *          `types: "erased"` mode also a struct or an enum
 *   E9202  an expression, statement or pattern this package does not emit (`defer`, a `match` in
 *          the erased mode, a pattern with no C# form, an arm after a catch-all arm, a `for`
 *          binding that is not a name or `_`, an assignment to a non-place, a pipe into a
 *          non-callable expression)
 *   E9203  an operator with no C# mapping
 *   E9204  a second catch clause, which the emitter drops
 *   E9205  an import, which is not mapped to a C# namespace yet
 *   E9206  a named argument (C# has no named arguments; the value is emitted in place, the name
 *          is dropped)
 *   E9207  a struct or enum-variant construction with the wrong number of arguments
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - every value is an `object?` and every operator a runtime call, so the emitted C# is not the
 *     code a hand-written C# program would be: `a + b` is `SetuRuntime.add(a, b)`. The typed
 *     lowering — `long` arithmetic, typed record components, a `switch` over a closed hierarchy
 *     — is not part of this package;
 *   - a struct is a C# record, so it is immutable: `p.x = v` compiles to
 *     `SetuRuntime.setMember(p, "x", v)` and fails at run time, because a record's properties are
 *     init-only;
 *   - `member` reads a record property by reflection, so a member read costs one reflective call,
 *     and a struct's printed form is the C# record `ToString` shape (`Point { x = 1, y = 2 }`),
 *     not the JavaScript backend's `Point { x: 1, y: 2 }`;
 *   - a unit variant is `new Shape.Empty()` at every use: a record is a value, so `==` and `show`
 *     compare components, but there is no shared singleton per variant;
 *   - a struct or an enum is a type of the emitted namespace, so two Setu modules that declare
 *     the same struct name cannot share a C# namespace;
 *   - a `for` over a Setu list or string iterates the `IEnumerable<object?>` the shim builds, so
 *     a string visits its characters and a list its items, as the other backends do;
 *   - `/` on two integers is C#'s integer division (`7 / 2` is `3`), while the JavaScript and
 *     Python backends divide to a float. Both operands being `long` is what selects it;
 *   - there is no alpha-renaming: two `let`s of the same name in one C# method body, or a `let`
 *     that shadows a parameter, are a C# compile error. Setu scoping allows the shadow the
 *     emitted C# rejects;
 *   - a statement after a `return` in the same block is emitted as written, which C# rejects as
 *     unreachable code. Setu's reachability rules are the compiler's, not this package's;
 *   - an `async fn` is `async Task<object?>` and its value is a task: the HIR has no `await`
 *     node, so no Setu source can await one yet, and the shim only prints a task as `<task>`;
 *   - a task, a channel and a task group have no HIR node at all; an agent's `task` items are
 *     inside an agent, which is E9201;
 *   - a `let` with no initialiser is `SetuRuntime.NONE`, so reading it before the compiler's
 *     definite-assignment rule rejects it would see `None` rather than a null reference;
 *   - there is no program-level emitter (the analogue of `emitJsProgram`): one module is one file;
 *   - the emitted text is checked structurally only. There is no `dotnet` toolchain in the
 *     sandbox this package was written in, so the acceptance test asserts the emitted text, the
 *     shape of the file and the diagnostics, and does not compile it.
 *
 * Plan: BACK-007 (C# backend), PASS-036 (code emitter), WP-089.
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
  HirGuardPat,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLiteral,
  HirMember,
  HirMatchExpr,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirStructPat,
  HirTryStmt,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import {
  CS_BACKEND_DIAGNOSTIC_RECORDS,
  type CsBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  CS_CLASS_NAME,
  CS_NAMESPACE,
  CS_RUNTIME_IMPORTS,
  CS_TASKS_IMPORT,
  RUNTIME_NAME,
  runtimeLines,
} from "./runtime.js";

/** Options of one emit run. */
export interface CsEmitOptions {
  /** `"inline"` (the default) puts the runtime shim above the module class, so the emitted file
   *  compiles on its own; `"none"` omits it, for a caller that provides `SetuRuntime` itself. */
  readonly runtime?: "inline" | "none";
  /** `"records"` (the default) emits a struct as a C# `record`, an enum as an abstract record
   *  with one nested record per variant, and a `match` as a `switch` expression; `"erased"` leaves
   *  a struct, an enum and a `match` out of the C# and reports them as E9201/E9202. */
  readonly types?: "records" | "erased";
}

/** The result of emitting one module: the C# text and the pass's own diagnostics. */
export interface CsEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** C# precedence, higher binds tighter. The values are this emitter's own ranking; only their
 *  order matters. Almost every Setu expression lowers to a method call, which is a primary, so
 *  the only two ranks the emitter actually compares are `assign` and `primary`. */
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

/** The assignment operators Setu writes, which all have a C# form. */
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

/** The name of the parameter a catch clause binds the C# exception to. */
const CAUGHT_NAME = "__setu_error";

/** The name of the array parameter of an emitted lambda. */
const LAMBDA_ARGS = "__setu_args";

/** The C# reserved words, and the contextual keywords that C# rejects in a declaration position
 *  (`var`, `async`, `await`, `value`, `when`, `where`, `yield`, ...). A Setu name spelled like
 *  one of these is emitted with a trailing underscore. */
const CS_KEYWORDS: ReadonlySet<string> = new Set([
  "abstract",
  "add",
  "alias",
  "as",
  "ascending",
  "async",
  "await",
  "base",
  "bool",
  "break",
  "by",
  "byte",
  "case",
  "catch",
  "char",
  "checked",
  "class",
  "const",
  "continue",
  "decimal",
  "default",
  "delegate",
  "descending",
  "do",
  "double",
  "dynamic",
  "else",
  "enum",
  "equals",
  "event",
  "explicit",
  "extern",
  "false",
  "file",
  "finally",
  "fixed",
  "float",
  "for",
  "foreach",
  "from",
  "get",
  "global",
  "goto",
  "group",
  "if",
  "implicit",
  "in",
  "init",
  "int",
  "interface",
  "internal",
  "into",
  "is",
  "join",
  "let",
  "lock",
  "long",
  "nameof",
  "namespace",
  "new",
  "nint",
  "not",
  "null",
  "nuint",
  "object",
  "on",
  "operator",
  "or",
  "orderby",
  "out",
  "override",
  "params",
  "partial",
  "private",
  "protected",
  "public",
  "readonly",
  "record",
  "ref",
  "remove",
  "required",
  "return",
  "sbyte",
  "scoped",
  "sealed",
  "select",
  "set",
  "short",
  "sizeof",
  "stackalloc",
  "static",
  "string",
  "struct",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "uint",
  "ulong",
  "unchecked",
  "unmanaged",
  "unsafe",
  "ushort",
  "using",
  "value",
  "var",
  "virtual",
  "void",
  "volatile",
  "when",
  "where",
  "while",
  "with",
  "yield",
]);

/** The names the emitted file already binds at the scope a Setu name could shadow them from: the
 *  namespace, the runtime class and its members the emitted code calls, the module class and its
 *  entry point, and the .NET types the emitted text names. A Setu name spelled like one of them
 *  is emitted with a trailing underscore. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  CS_CLASS_NAME,
  CS_NAMESPACE,
  RUNTIME_NAME,
  "BindingFlags",
  "Console",
  "Convert",
  "CultureInfo",
  "Double",
  "Exception",
  "Fn",
  "Func",
  "IDictionary",
  "IEnumerable",
  "IList",
  "Int64",
  "List",
  "Main",
  "Math",
  "Object",
  "SetuError",
  "String",
  "StringBuilder",
  "System",
  "Tagged",
  "Task",
  "args",
]);

const INDENT = "  ";

/** One rendered expression: its text and the C# precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class CsEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module's own functions, as emitted. A call to one of them is a direct
   *  static method call; a call to any other name goes through the runtime's `call`. */
  private readonly functions: ReadonlySet<string>;

  /** The module's struct declarations, by Setu name: a struct construction and a struct pattern
   *  need the field list. Read only in the records mode. */
  private readonly structs: ReadonlyMap<string, HirStruct>;

  /** The module's enum declarations, by Setu name: a variant construction, a variant pattern and
   *  a member read of a unit variant need the variant list. Read only in the records mode. */
  private readonly enums: ReadonlyMap<string, HirEnum>;

  /** How many pattern temporaries (`__setu_m0`, `__setu_lit0`, ...) the match labels have bound so
   *  far, so every label of a module gets its own name. */
  private tempCount = 0;

  constructor(
    private readonly inlineRuntime: boolean,
    /** True for `types: "records"` (the default): structs as records, enums as abstract records,
     *  `match` as a `switch` expression. False for the `types: "erased"` shape. */
    private readonly recordTypes: boolean,
    /** True when the module declares an `async fn`, so the emitted file needs `Task<object?>`
     *  and the `System.Threading.Tasks` using directive. */
    private readonly tasks: boolean,
    functions: ReadonlySet<string>,
    structs: ReadonlyMap<string, HirStruct>,
    enums: ReadonlyMap<string, HirEnum>,
  ) {
    this.functions = functions;
    this.structs = structs;
    this.enums = enums;
  }

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu C# backend (WP-089). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line("// dotnet run");
    this.line("");
    // The emitted file uses `object?` throughout, so it turns the nullable annotations on itself
    // rather than relying on the project file.
    this.line("#nullable enable");
    for (const directive of CS_RUNTIME_IMPORTS) this.line(directive);
    if (this.tasks) this.line(CS_TASKS_IMPORT);
    this.line("");
    this.line(`namespace ${CS_NAMESPACE}`);
    this.line("{");
    if (this.inlineRuntime) {
      this.line("");
      this.line("  // ---- Setu runtime shim (src/backend/cs/runtime.ts) ----");
      for (const runtimeLine of runtimeLines({ tasks: this.tasks })) this.line(runtimeLine);
    }
    this.emitImports(module);
    this.emitTypeDeclarations(module);
    this.line("");
    this.line(`  public static class ${CS_CLASS_NAME}`);
    this.line("  {");
    if (module.declarations.length > 0) {
      this.line("");
      this.line("    // ---- declarations ----");
      let first = true;
      for (const declaration of module.declarations) {
        if (!first) this.line("");
        first = false;
        this.emitDeclaration(declaration);
      }
    }
    this.line("");
    this.line("    // ---- module initialiser ----");
    this.line("    public static void Main(string[] args)");
    this.line("    {");
    this.emitBlockBody(module.init, 3, "discard");
    this.line("    }");
    this.line("  }");
    this.line("}");
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The module's structs and enums as C# records, in source order, between the runtime shim and
   *  the module class. The records mode only; the erased mode leaves them to `emitDeclaration`,
   *  which reports each as E9201. */
  private emitTypeDeclarations(module: HirModule): void {
    if (!this.recordTypes) return;
    const lines: string[] = [];
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") lines.push(...recordLines(declaration));
      if (declaration.kind === "enum") lines.push(...enumLines(declaration));
    }
    if (lines.length === 0) return;
    this.line("");
    this.line("  // ---- types (Setu structs and enums) ----");
    for (const text of lines) this.line(text);
  }

  /** The import section: an import is not mapped to a C# namespace yet, so it is a comment and an
   *  E9205 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9205", imported.span, `import ${imported.path}`);
      this.line(`  // import ${imported.path} is not mapped by the C# backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.line(
          `public static readonly object? ${csIdent(declaration.name)} = ${this.expr(declaration.value)};`,
          2,
        );
        return;
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)} -- erased: a type alias is not a distinct type.`,
          2,
        );
        return;
      case "struct":
      case "enum":
        if (this.recordTypes) {
          // The type itself is declared above the module class; the class body only notes where
          // it went.
          this.line(
            `// ${declaration.kind} ${declaration.name} -> record ${csIdent(declaration.name)} (above).`,
            2,
          );
          return;
        }
        this.report("E9201", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the C# backend yet.`,
          2,
        );
        return;
      default:
        this.report("E9201", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the C# backend yet.`,
          2,
        );
        return;
    }
  }

  /** One function as a static method of `Program`. An `async fn` is the same method marked
   *  `async` with the return type `Task<object?>`, so calling it returns the task; the HIR has no
   *  `await` node, so nothing in Setu source can await it yet. */
  private emitFunction(fn: HirFunction): void {
    const params = fn.params.map((param) => `object? ${csIdent(param.name)}`).join(", ");
    const name = csIdent(fn.name);
    const signature = fn.async
      ? `public static async Task<object?> ${name}(${params})`
      : `public static object? ${name}(${params})`;
    this.line(signature, 2);
    this.line("{", 2);
    this.emitBlockBody(fn.body, 3, "return");
    this.line("}", 2);
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a loop, a branch or a block: its statements, then the block's value
   *  — as `return value;` when the block is a function body or a lambda body (`mode: "return"`),
   *  as an expression statement when the block is a control-flow body or a plain block
   *  (`mode: "discard"`). A `return` mode body that can complete normally gets a trailing
   *  `return SetuRuntime.NONE;`, because C# requires a value-returning method to return on every
   *  path. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    if (block.value !== null) {
      this.emitValue(block.value, depth, mode);
      return;
    }
    if (mode === "return" && !bodyReturns(block)) {
      this.line(`return ${RUNTIME_NAME}.NONE;`, depth);
    }
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const init =
          stmt.initializer === null ? `${RUNTIME_NAME}.NONE` : this.expr(stmt.initializer);
        // `object?`, not `var`: the shim helpers return `object?`, so a local inferred as `long`
        // from its initialiser would not accept the next assignment (CS0266).
        this.line(`object? ${csIdent(stmt.name)} = ${init};`, depth);
        return;
      }
      case "exprStmt":
        this.emitValue(stmt.expression, depth, "discard");
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while (${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)}))`, depth);
        this.line("{", depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(
          `foreach (var ${binding} in ${RUNTIME_NAME}.iterable(${this.expr(stmt.iterable)}))`,
          depth,
        );
        this.line("{", depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      }
      case "returnStmt":
        this.line(
          stmt.value === null
            ? `return ${RUNTIME_NAME}.NONE;`
            : `return ${this.expr(stmt.value)};`,
          depth,
        );
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`throw ${RUNTIME_NAME}.thrown(${this.expr(stmt.value)});`, depth);
        return;
      case "deferStmt":
        // `defer` maps to a `using` in the plan's matrix, and a `using` needs an IDisposable: a
        // Setu value is not one, so the statement has no C# form here.
        this.report("E9202", stmt.span, "'defer'");
        this.line("// defer is not emitted by the C# backend yet.", depth);
        return;
      case "guardStmt":
        this.line(`if (!${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)}))`, depth);
        this.line("{", depth);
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

  /** One expression in value position: `return <expr>;` when the position is a `return`, an
   *  expression statement otherwise. C# accepts only an invocation, an object creation or an
   *  assignment as a statement, so anything else is handed to the runtime's `discard`, which is
   *  an invocation and always a legal statement. */
  private emitValue(node: HirExpr, depth: number, mode: "return" | "discard"): void {
    if (mode === "return") {
      this.line(`return ${this.expr(node)};`, depth);
      return;
    }
    if (node.kind === "assign") {
      // A parenthesised assignment is not a C# statement expression, so the statement form is
      // written without the parentheses the expression form needs.
      this.line(`${this.assign(node, false).text};`, depth);
      return;
    }
    if (node.kind === "call") {
      this.line(`${this.expr(node)};`, depth);
      return;
    }
    this.line(`${RUNTIME_NAME}.discard(${this.expr(node)});`, depth);
  }

  /** `if` with its `else if` chain, each branch a block. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)}))`, depth);
    this.line("{", depth);
    this.emitBlockBody(current.then, depth + 1, "discard");
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      this.line("}", depth);
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`else if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)}))`, depth);
        this.line("{", depth);
        this.emitBlockBody(current.then, depth + 1, "discard");
        continue;
      }
      this.line("else", depth);
      this.line("{", depth);
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.line("}", depth);
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `__item` for the wildcard (`_` is a discard
   *  in C# and not a declaration). */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return csIdent(pattern.name);
    if (pattern.kind === "wildcardPat") return "__item";
    this.report("E9202", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try { ... } catch (Exception e) { ... }`: the first catch clause only (see E9204). The
   *  clause binds the *Setu* value, so the emitter rebinds the name through
   *  `SetuRuntime.caught`. */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("try", depth);
    this.line("{", depth);
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    const first = stmt.catches[0];
    if (first === undefined) {
      this.line(`} catch (Exception ${CAUGHT_NAME})`, depth);
      this.line("{", depth);
      this.line("}", depth);
      return;
    }
    if (stmt.catches.length > 1) {
      this.report("E9204", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    this.line(`} catch (Exception ${CAUGHT_NAME})`, depth);
    this.line("{", depth);
    if (first.name !== null) {
      this.line(
        `var ${csIdent(first.name)} = ${RUNTIME_NAME}.caught(${CAUGHT_NAME});`,
        depth + 1,
      );
    }
    this.emitBlockBody(first.body, depth + 1, "discard");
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
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
        // A bare `print` is the shim's function value; a module that declares its own `print`
        // wins, because `functions` holds the module's own names.
        if (node.name === "print" && !this.functions.has("print")) {
          return { text: `${RUNTIME_NAME}.PRINT`, prec: PREC.primary };
        }
        return { text: csIdent(node.name), prec: PREC.primary };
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
        this.report("E9202", node.span, "list literal");
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      case "matchExpr":
        return this.matchExpr(node);
    }
  }

  /** A literal, re-spelled for C#: `true`/`false` stay C# bools, `none` becomes the runtime's
   *  empty Option, a string a C# string literal holding the same value, a triple-quoted string a
   *  C# string literal with its newlines escaped, a raw string the text its raw escapes decode
   *  to, a byte literal its numeric value, and an int or float literal a C# `long` or `double`
   *  literal. */
  private literal(node: HirLiteral): Rendered {
    const rendered = this.literalText(node.literalKind, node.text);
    if (rendered === null) {
      this.report("E9202", node.span, `${node.literalKind} literal ${node.text}`);
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    return rendered;
  }

  /** The C# text of a literal of `kind` spelled `text`, or `null` when the emitter cannot read
   *  it (the caller reports the E9202). The same helper spells a literal match arm, so a literal
   *  pattern and the value it compares against always come out the same way. */
  private literalText(kind: HirLiteral["literalKind"], text: string): Rendered | null {
    switch (kind) {
      case "none":
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      case "bool":
        return { text: text === "true" ? "true" : "false", prec: PREC.primary };
      case "int": {
        const value = csInt(text);
        return value === null ? null : { text: value, prec: PREC.primary };
      }
      case "float": {
        const value = csFloat(text);
        return value === null ? null : { text: value, prec: PREC.primary };
      }
      case "string":
        return { text: csString(decodeEscapes(quotedContent(text, 1))), prec: PREC.primary };
      case "char":
        return { text: csString(decodeEscapes(quotedContent(text, 1))), prec: PREC.primary };
      case "rawString":
        return { text: csString(decodeRawString(text)), prec: PREC.primary };
      case "multilineString":
        return { text: csString(decodeEscapes(quotedContent(text, 3))), prec: PREC.primary };
      case "byte": {
        const value = decodeByte(text);
        return value === null ? null : { text: `${value}L`, prec: PREC.primary };
      }
    }
  }

  private member(node: HirMember): Rendered {
    // A unit variant read as a value (`Shape.Empty`) is the empty record of that variant.
    const variant = this.variantOf(node);
    if (variant !== null) {
      if (variant.arity > 0) {
        this.report(
          "E9207",
          node.span,
          `enum variant '${variant.enumName}.${node.name}' takes ${variant.arity} argument(s), got 0`,
        );
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      }
      return { text: `new ${variant.csName}()`, prec: PREC.primary };
    }
    const object = this.expr(node.object);
    return {
      text: `${RUNTIME_NAME}.member(${object}, ${csString(this.memberName(node.name))})`,
      prec: PREC.primary,
    };
  }

  /** The name a member read or write spells in the emitted C#. In the records mode a record's
   *  property is named by `csIdent`, so a Setu field whose name is a C# keyword (`class`) is read
   *  as the property `class_`. */
  private memberName(name: string): string {
    return this.recordTypes ? csIdent(name) : name;
  }

  /** The enum variant a member expression names (`Shape.Circle`), when the records mode knows the
   *  enum and the variant in this module; `null` otherwise, so the member stays an ordinary
   *  member access. */
  private variantOf(
    node: HirMember,
  ): { enumName: string; arity: number; csName: string } | null {
    if (!this.recordTypes) return null;
    if (node.object.kind !== "ident") return null;
    const enumDecl = this.enums.get(node.object.name);
    if (enumDecl === undefined) return null;
    const variant = enumDecl.variants.find((candidate) => candidate.name === node.name);
    if (variant === undefined) return null;
    return {
      enumName: enumDecl.name,
      arity: variant.payload.length,
      csName: `${csIdent(enumDecl.name)}.${csIdent(variant.name)}`,
    };
  }

  /** Report E9207 when a record construction supplies a number of arguments other than the one
   *  its positional constructor takes. The construction is emitted as written either way. */
  private checkArity(what: string, expected: number, actual: number, span: Span): void {
    if (expected === actual) return;
    this.report("E9207", span, `${what} takes ${expected} argument(s), got ${actual}`);
  }

  /** A fresh pattern temporary: `__setu_m0`, `__setu_lit1`, ... */
  private nextTemp(): number {
    const value = this.tempCount;
    this.tempCount += 1;
    return value;
  }

  private call(node: HirCall): Rendered {
    return this.callText(node.callee, this.callArgs(node.args, []));
  }

  /** A call of `callee` with the already-rendered `args`. A module function is a direct static
   *  call; `print`, the Option/Result constructors and the accessors are the runtime's; a member
   *  call that is not an accessor is resolved by the runtime's `member`/`call` pair; any other
   *  callee is a function value, invoked through the runtime's `call`. */
  private callText(callee: HirExpr, args: readonly string[]): Rendered {
    const text = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      // `Point(1, 2)` on a struct is the record's positional constructor.
      const struct = this.structs.get(name);
      if (this.recordTypes && struct !== undefined) {
        this.checkArity(`struct '${name}'`, struct.fields.length, args.length, callee.span);
        return { text: `new ${csIdent(name)}(${text})`, prec: PREC.primary };
      }
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        return { text: `${RUNTIME_NAME}.${ctor}(${text})`, prec: PREC.primary };
      }
      if (name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      if (this.functions.has(name)) {
        return { text: `${csIdent(name)}(${text})`, prec: PREC.primary };
      }
      if (name === "print") {
        return { text: `${RUNTIME_NAME}.print(${text})`, prec: PREC.primary };
      }
      return {
        text: `${RUNTIME_NAME}.call(${[csIdent(name), ...args].join(", ")})`,
        prec: PREC.primary,
      };
    }
    if (callee.kind === "member") {
      // `Shape.Circle(2.5)` is the variant record's positional constructor.
      const variant = this.variantOf(callee);
      if (variant !== null) {
        this.checkArity(
          `enum variant '${variant.enumName}.${callee.name}'`,
          variant.arity,
          args.length,
          callee.span,
        );
        return { text: `new ${variant.csName}(${text})`, prec: PREC.primary };
      }
      const method = RESULT_METHODS[callee.name];
      if (method !== undefined) {
        const receiver = this.expr(callee.object);
        return {
          text: `${RUNTIME_NAME}.${method}(${[receiver, ...args].join(", ")})`,
          prec: PREC.primary,
        };
      }
    }
    const rendered = this.expr(callee);
    return {
      text: `${RUNTIME_NAME}.call(${[rendered, ...args].join(", ")})`,
      prec: PREC.primary,
    };
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one). A named
   *  argument loses its name: C# has no named arguments for a Setu call (E9206). */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    for (const arg of args) {
      if (arg.name !== null) this.report("E9206", arg.span, `argument '${arg.name}'`);
      rendered.push(this.expr(arg.value));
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
    // shape, numbers by value, and the rest with `Equals`.
    if (node.op === "==") {
      return { text: `${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    if (node.op === "!=") {
      return { text: `!${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    // `and`/`or` must not evaluate the right side when the left decides the answer, so they stay
    // C#'s short-circuit operators over the shim's truthiness test.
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
    this.report("E9203", node.span, `operator '${node.op}'`);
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
        this.report("E9203", node.span, `operator '${node.op}'`);
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
  }

  /** An `if` expression as the runtime's `choice`, each branch a `Func<object?>` lambda, so a
   *  branch with statements is a block lambda that returns and one without is a plain lambda. */
  private ifExpr(node: HirIfExpr): Rendered {
    const condition = `${RUNTIME_NAME}.truthy(${this.expr(node.condition)})`;
    const thenText = this.supplier(node.then);
    const elseText =
      node.else.kind === "ifExpr" ? `() => ${this.expr(node.else)}` : this.supplier(node.else);
    return {
      text: `${RUNTIME_NAME}.choice(${condition}, ${thenText}, ${elseText})`,
      prec: PREC.primary,
    };
  }

  /** A block as the body of a `Func<object?>` lambda. */
  private supplier(block: HirBlock): string {
    if (block.statements.length === 0) {
      const value = block.value === null ? `${RUNTIME_NAME}.NONE` : this.expr(block.value);
      return `() => ${value}`;
    }
    const statements = this.blockStatements(block, "return");
    return `() =>\n{\n${indentLines(statements)}\n}`;
  }

  /** A Setu lambda as an `Fn` value: one delegate shape for every arity, with the parameters
   *  unpacked into locals of their Setu names so the body reads them by name. */
  private lambda(node: HirLambda): Rendered {
    const unpacks = node.params.map(
      (param, index) => `var ${csIdent(param.name)} = ${LAMBDA_ARGS}[${index}];`,
    );
    const body = node.body;
    const inner =
      body.kind === "block" ? this.blockStatements(body, "return") : [`return ${this.expr(body)};`];
    const lines = [...unpacks, ...inner];
    return {
      text: `${RUNTIME_NAME}.fn((object?[] ${LAMBDA_ARGS}) =>\n{\n${indentLines(lines)}\n})`,
      prec: PREC.primary,
    };
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): Rendered {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") {
      return this.callText(right.callee, this.callArgs(right.args, [left]));
    }
    if (right.kind === "ident" || right.kind === "member") {
      return this.callText(right, [left]);
    }
    this.report("E9202", node.span, "pipe into a non-callable expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** `target op value`. A C# assignment is an expression, so the same node serves both positions;
   *  `wrap` adds the parentheses the expression form needs and the statement form must not have.
   *  A target that is not a name, a member or an index is E9202. */
  private assign(node: HirAssign, wrap: boolean): Rendered {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E9203", node.span, `operator '${node.op}'`);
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
          prec: PREC.assign,
        };
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${update})`,
        prec: PREC.assign,
      };
    }
    if (target.kind === "member") {
      const object = this.expr(target.object);
      const name = csString(this.memberName(target.name));
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${value})`,
          prec: PREC.assign,
        };
      }
      const read = `${RUNTIME_NAME}.member(${object}, ${name})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${update})`,
        prec: PREC.assign,
      };
    }
    if (target.kind === "ident") {
      const name = csIdent(target.name);
      const assigned =
        node.op === "="
          ? `${name} = ${value}`
          : `${name} = ${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${name}, ${value})`;
      return { text: wrap ? `(${assigned})` : assigned, prec: PREC.assign };
    }
    this.report("E9202", node.span, "assignment to a non-place expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** The statements of a block, one line each, and then its value: `return value;` when the block
   *  is a function or lambda body (`mode: "return"`), an expression statement otherwise. Rendered
   *  into a scratch buffer, so the result can be indented and joined into an expression such as a
   *  lambda body. */
  private blockStatements(block: HirBlock, mode: "return" | "discard"): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      for (const statement of block.statements) this.emitStmt(statement, 0);
      if (block.value !== null) {
        this.emitValue(block.value, 0, mode);
      } else if (mode === "return" && !bodyReturns(block)) {
        this.line(`return ${RUNTIME_NAME}.NONE;`, 0);
      }
      return [...this.lines];
    } finally {
      this.lines = saved;
    }
  }

  // ---- match (records mode only) -------------------------------------------------------------

  /** A `match` as one C# `switch` expression over pattern labels, the labels in the order the
   *  source wrote the arms. See the module comment for the label of each Setu pattern and for the
   *  trailing `_` arm a switch without a catch-all arm needs. In the erased mode a `match` is
   *  E9202 and its value is the runtime's `NONE`. */
  private matchExpr(node: HirMatchExpr): Rendered {
    if (!this.recordTypes) {
      this.report("E9202", node.span, "'match'");
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    const lines = [`${this.expr(node.subject)} switch`, "{"];
    let catchAll = false;
    for (const arm of node.arms) {
      if (catchAll) {
        // C# rejects a case the arm before it dominates, so the arms after a catch-all are left
        // out and reported.
        this.report("E9202", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const label = this.armLabel(arm.pattern);
      lines.push(`  ${label.text} => ${this.expr(arm.body)},`);
      if (label.catchAll) catchAll = true;
    }
    if (!catchAll) lines.push(`  _ => ${RUNTIME_NAME}.noMatch(),`);
    lines.push("}");
    return { text: lines.join("\n"), prec: PREC.primary };
  }

  /** The switch label of one match arm, and whether it is unconditional (`_` or a `var` pattern
   *  that matches every value), in which case no arm may follow it. */
  private armLabel(pattern: HirPattern): { text: string; catchAll: boolean } {
    switch (pattern.kind) {
      case "wildcardPat":
        return { text: "_", catchAll: true };
      case "identPat":
        // A `var` pattern binds the whole subject: `var x` matches every value.
        return { text: `var ${csIdent(pattern.name)}`, catchAll: true };
      case "literalPat": {
        // A literal arm is a guarded `var` pattern over every value, compared with the runtime's
        // structural `eq`, so every literal kind reads the same way.
        const temp = `__setu_lit${this.nextTemp()}`;
        const value = this.literalText(pattern.literalKind, pattern.text);
        if (value === null) {
          this.report(
            "E9202",
            pattern.span,
            `${pattern.literalKind} literal pattern ${pattern.text}`,
          );
          return { text: `var ${temp} when false`, catchAll: false };
        }
        return {
          text: `var ${temp} when ${RUNTIME_NAME}.eq(${temp}, ${value.text})`,
          catchAll: false,
        };
      }
      case "enumPat": {
        const bind = `__setu_m${this.nextTemp()}`;
        if (!this.enums.has(pattern.enumName)) {
          this.report(
            "E9202",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return { text: `var ${bind} when false`, catchAll: false };
        }
        return {
          text: `${csIdent(pattern.enumName)}.${csIdent(pattern.variant)} ${bind}`,
          catchAll: false,
        };
      }
      case "structPat": {
        const record = this.recordPattern(pattern);
        if (record === null) {
          return { text: `var __setu_m${this.nextTemp()} when false`, catchAll: false };
        }
        return { text: record, catchAll: false };
      }
      case "guardPat": {
        const guarded: HirGuardPat = pattern;
        const guard = `${RUNTIME_NAME}.truthy(${this.expr(guarded.guard)})`;
        const inner = this.armLabel(guarded.pattern);
        return { text: `${inner.text} when ${guard}`, catchAll: false };
      }
      default:
        this.report("E9202", pattern.span, `match pattern '${pattern.kind}'`);
        return { text: `var __setu_m${this.nextTemp()} when false`, catchAll: false };
    }
  }

  /** The positional pattern of a struct pattern: `Point(var x, var y)`, one subpattern per field of
   *  the struct in declaration order, a field the pattern does not mention bound to `_`. `null`
   *  when the struct is not declared in this module (the caller reports). */
  private recordPattern(pattern: HirStructPat): string | null {
    const struct = this.structs.get(pattern.structName);
    if (struct === undefined) {
      this.report(
        "E9202",
        pattern.span,
        `struct pattern '${pattern.structName}' whose struct is not declared in this module`,
      );
      return null;
    }
    for (const given of pattern.fields) {
      if (!struct.fields.some((field) => field.name === given.name)) {
        this.report(
          "E9202",
          given.span,
          `field '${given.name}' of struct pattern '${pattern.structName}'`,
        );
      }
    }
    const parts = struct.fields.map((field) => {
      const given = pattern.fields.find((candidate) => candidate.name === field.name);
      if (given === undefined) return "_";
      if (given.pattern === null) return `var ${csIdent(field.name)}`;
      return this.componentPattern(given.pattern);
    });
    return `${csIdent(pattern.structName)}(${parts.join(", ")})`;
  }

  /** The C# subpattern of one field of a positional pattern. A positional pattern has no
   *  constant, no `when` and no or-pattern, so those are E9202 and the component is bound to `_`
   *  so the pattern still matches the field. */
  private componentPattern(pattern: HirPattern): string {
    switch (pattern.kind) {
      case "identPat":
        return `var ${csIdent(pattern.name)}`;
      case "wildcardPat":
        return "_";
      case "structPat": {
        const record = this.recordPattern(pattern);
        return record === null ? "_" : record;
      }
      case "enumPat": {
        if (!this.enums.has(pattern.enumName)) {
          this.report(
            "E9202",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return "_";
        }
        return `${csIdent(pattern.enumName)}.${csIdent(pattern.variant)} __setu_m${this.nextTemp()}`;
      }
      default:
        this.report("E9202", pattern.span, `pattern '${pattern.kind}' inside a struct pattern`);
        return "_";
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

  private report(code: CsBackendDiagnosticCode, span: Span, detail: string): void {
    const record: DiagnosticSpec = CS_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as C# source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitCsModule(module: HirModule, options: CsEmitOptions = {}): CsEmitResult {
  const functions = new Set<string>();
  const structs = new Map<string, HirStruct>();
  const enums = new Map<string, HirEnum>();
  for (const declaration of module.declarations) {
    if (declaration.kind === "function") functions.add(declaration.name);
    if (declaration.kind === "struct") structs.set(declaration.name, declaration);
    if (declaration.kind === "enum") enums.set(declaration.name, declaration);
  }
  const tasks = module.declarations.some(
    (declaration) => declaration.kind === "function" && declaration.async,
  );
  const emitter = new CsEmitter(
    (options.runtime ?? "inline") === "inline",
    (options.types ?? "records") === "records",
    tasks,
    functions,
    structs,
    enums,
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type declaration helpers -----------------------------------------------------------------

/** A Setu struct as a C# record: one `object?` positional parameter per field, in declaration
 *  order. The record's parameters are public properties, so `p.x` reads the field `x`. */
function recordLines(struct: HirStruct): string[] {
  const components = struct.fields.map((field) => `object? ${csIdent(field.name)}`).join(", ");
  return [`  public record ${csIdent(struct.name)}(${components});`];
}

/** A Setu enum as a C# abstract record with one nested record per variant: the abstract record is
 *  the type of every value of the enum, and each variant's record derives from it, its positional
 *  parameters the payload (`v0`, `v1`, ...). A unit variant is a record with no parameters. */
function enumLines(declaration: HirEnum): string[] {
  const name = csIdent(declaration.name);
  if (declaration.variants.length === 0) {
    return [`  public abstract record ${name};`];
  }
  const lines = [`  public abstract record ${name}`, "  {"];
  for (const variant of declaration.variants) {
    const components = variant.payload.map((_, index) => `object? v${index}`).join(", ");
    const head = components.length === 0 ? "" : `(${components})`;
    lines.push(`    public sealed record ${csIdent(variant.name)}${head} : ${name};`);
  }
  lines.push("  }");
  return lines;
}

// ---- name helper ------------------------------------------------------------------------------

/** The C# spelling of a Setu name. A name that is a C# keyword or one of the names the emitted
 *  file binds gets one trailing underscore, at every use, so the rename is consistent and never
 *  changes what a program means. */
function csIdent(name: string): string {
  if (CS_KEYWORDS.has(name) || RESERVED_NAMES.has(name)) return `${name}_`;
  return name;
}

// ---- return analysis --------------------------------------------------------------------------

/** True when `stmt` cannot complete normally in statement position: it is a `return`, a `throw`,
 *  or an `if` whose every branch cannot. The emitter uses it to decide whether a value-returning
 *  body needs a trailing `return SetuRuntime.NONE;` for C#'s definite-return rule. A block's own
 *  value is discarded in statement position — the branch of an `if` statement that ends in an
 *  expression discards it, as it does in the JavaScript and Python backends — so a block value
 *  does not count as an exit here. */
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

/** True when a value-returning body needs no trailing `return SetuRuntime.NONE;`: the body has a
 *  value of its own (emitted as `return value;`), or its last statement cannot complete. */
function bodyReturns(block: HirBlock): boolean {
  if (block.value !== null) return true;
  return blockExits(block);
}

// ---- type helper ------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted C# depends on this text. */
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

/** Indent the lines of a nested expression by one level, so a lambda body reads as a block. */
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

/** A C# string literal for `value`: double-quoted, with a backslash, a quote and a control
 *  character escaped, and every non-ASCII character written as a `\uXXXX` escape, so the literal
 *  is the same value whatever the source spelling was and whatever encoding the compiler reads it
 *  in. */
function csString(value: string): string {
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

/** A Setu int literal as a C# `long` literal: the value in decimal, whatever base the source wrote
 *  it in, so a leading zero stays decimal (`017` is seventeen, not a C# octal literal — C# has
 *  none). Returns `null` when the text is not an integer the emitter can read. */
function csInt(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  try {
    return `${BigInt(cleaned).toString()}L`;
  } catch {
    return null;
  }
}

/** A Setu float literal as a C# `double` literal. Returns `null` when the text is not a finite
 *  number the emitter can read. */
function csFloat(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return /[.eE]/.test(cleaned) ? cleaned : `${cleaned}.0`;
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
