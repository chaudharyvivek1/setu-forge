/** Setu compiler — the Swift 5.10 backend: expressions, statements and declarations (WP-091).
 *
 * `emitSwiftModule(hir)` lowers one HIR module to Swift source text. The input is the same
 * `HirModule` the other backends take from `src/hir/lower.ts`, and the set of constructs is the
 * one the Go backend (`src/backend/go/emit.ts`) emits, plus the two the plan's Swift page
 * (`docs/setu-plan/04-backends/swift.md`) names for this target: a struct and a `match` lowered to
 * a Swift `switch`.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: one Swift type, `SetuValue`
 *
 * Swift is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`), so WP-091 gives
 * every Setu value one Swift type, `SetuValue`: an `indirect enum` of the runtime shim
 * (`src/backend/swift/runtime.ts`) with a case per shape — `none`, `some`, `ok`, `err`, `int`,
 * `double`, `bool`, `text`, `list`, `record`, `fn`. Every Setu binding is a `SetuValue`, every
 * Setu function is `func f(_ a: SetuValue) -> SetuValue`, and every operator is a helper that
 * switches on the cases of its operands. Typed emission — a Swift `Int` per Setu `int`, a Swift
 * `struct` that travels as itself — is the package that maps Setu types, and it replaces this
 * erasure rather than adding to it.
 *
 * ## What is emitted
 *
 *   - the header comment, then the import section (an import is a comment and an E9405
 *     diagnostic, because the standard library is not lowered to Swift modules yet);
 *   - the runtime shim (`src/backend/swift/runtime.ts`), in the same file, so
 *     `swiftc module.swift` compiles the module on its own — no package, no `Package.swift`;
 *   - every function declaration as a `func` with one unlabelled `SetuValue` parameter per Setu
 *     parameter and `SetuValue` as its result. Types, generics and effect annotations are erased.
 *     A function body ends in a `return`, always: the block's value expression is the returned
 *     value, and a body with no value ends in `return .none`. An `async fn` is reported (E9402)
 *     and emitted as an ordinary function;
 *   - every struct declaration as a Swift `struct` whose stored fields are `SetuValue`, with a
 *     `setuValue` computed property and a `static func fromSetu(_:)` that builds the record the
 *     struct's values are. `Point(1, 2)` in Setu is `Point.fromSetu([.int(1), .int(2)])`, and a
 *     construction with the wrong number of arguments is reported (E9407);
 *   - every module-level `const` as a file-scope `let NAME: SetuValue = ...`, and every type
 *     alias as `typealias NAME = SetuValue` (the alias names no distinct Swift type — every Setu
 *     type is erased to `SetuValue`);
 *   - the module initialiser (the top-level statements) as the body of
 *     `@main enum SetuMain { static func main() { ... } }`, last, so the file has no top-level
 *     code and `swiftc` accepts it;
 *   - `let` as `let name: SetuValue = init` and `let mut` as `var name: SetuValue = init`; a
 *     binding with no initialiser is `var name: SetuValue = .none`;
 *   - `if`/`else if`/`else`, `while` as `while setuTruthy(cond) { }`, `for name in iterable` as
 *     `for name in setuIter(iterable) { }` (a wildcard pattern as `for _ in ...`), a nested block
 *     as `do { ... }`, `return` as `return value` or `return .none`;
 *   - a closure (a Setu lambda) as the `fn` case of `SetuValue`:
 *     `.fn({ (setuArgs: [SetuValue]) -> SetuValue in ... })`, its parameters bound from
 *     `setuArg(setuArgs, i)`. A call of a binding the emitter knows holds a closure is
 *     `setuCall(callee, [args])`, and a module function used as a value is a closure that calls
 *     it;
 *   - an `if` expression as an immediately-invoked closure:
 *     `{ () -> SetuValue in if ... { return a } else { return b } }()`;
 *   - a `match` as a Swift `switch` inside the same closure form: `case .int(0): return ...`,
 *     `case let x:`, `case .text("a"), .text("b"):` for an or-pattern, `case .int(1) where
 *     setuTruthy(guard):` for a guard. A subject the arms do not cover gets a trailing
 *     `default: return setuNoMatch()`, because Swift requires an exhaustive switch and the
 *     emitter cannot see that the Setu match was exhaustive;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as `.bool(true)`/`.bool(false)`; `none` and a bare `None` as `.none`; an int
 *     literal as `.int(n)`, a float as `.double(x)`; a string literal re-encoded as a Swift
 *     string literal of its decoded content, so the value is the same whatever escapes the source
 *     used; a triple-quoted string as the same; a raw string as the string its raw escapes decode
 *     to; a char literal as `.text("c")`; a byte literal as `.int(n)`;
 *   - every operator as a runtime helper: `+ - * / %` as `setuAdd/setuSub/setuMul/setuDiv/setuMod`,
 *     `< <= > >=` as `setuLt/setuLe/setuGt/setuGe`, `==`/`!=` as `setuEq(a, b)` / `!setuEq(a, b)`,
 *     `!` as `setuNot`, unary `-`/`+` as `setuNeg`/`setuPos`, `and`/`or` as
 *     `setuTruthy(a) && setuTruthy(b)` / `setuTruthy(a) || setuTruthy(b)` (short-circuiting is
 *     preserved: Swift's `&&` evaluates its right operand lazily), and `a ?? b` as
 *     `setuUnwrapOr(a, b)`, the default of an absent Option. A comparison is a Swift `Bool`, so a
 *     comparison used as a value is wrapped: `.bool(setuLt(a, b))`;
 *   - a condition is a Swift `Bool`: a comparison or a logical operator is already one, and any
 *     other value is wrapped in `setuTruthy(...)`;
 *   - `x[i]` as `setuIndex(x, i)`, `x[i] = v` as `x = setuIndexSet(x, i, v)` and `p.x` /
 *     `p.x = v` as `setuField(p, "x")` / `p = setuFieldSet(p, "x", v)`. The write assigns the new
 *     value back to the binding, because a `SetuValue` is a Swift enum and therefore copied on
 *     write — unlike a Go map or slice, which the Go backend mutates in place;
 *   - `Some`/`Ok`/`Err` as `.some(x)`/`.ok(x)`/`.err(x)`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes `setuUnwrapOr(x, .int(0))`);
 *   - `print(x)` as `setuPrint(x)`, which writes the Setu printable form and returns `.none`;
 *   - an expression statement as `_ = expr`, because a Swift expression statement that is not a
 *     call is not allowed, and `setuPrint(...)` stands alone;
 *   - a Setu name that is a Swift keyword, a name the standard library predeclares, `SetuMain` or
 *     a name that starts with `setu` or `Setu` is emitted with one trailing underscore
 *     (`func` -> `func_`), at every use: a declaration, a reference, a parameter, a struct field
 *     and a `for` binding. The rule is applied consistently, so the rename never changes what a
 *     program means.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Swift and reported with a
 * stable E94xx diagnostic, so the caller can see that the output is incomplete. E9xxx is the
 * range the backends own: the JavaScript backend holds E8901-E8912, the TypeScript backend
 * E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987 and the Go backend
 * E8991-E8997, so the Swift backend takes the next free block, E9401-E9408.
 *
 *   E9401  a declaration this package does not emit (enum, trait, impl, agent)
 *   E9402  an expression or statement this package does not emit (`try`, `catch`, `throw`,
 *          `defer`, `guard`, an `async fn`, an assignment used as an expression, a compound
 *          assignment to an index or a field, an assignment to a non-place expression, a
 *          `for`-loop pattern other than a name or `_`, a pipe whose right side is not callable,
 *          a match pattern other than a wildcard, a name, a literal, an or-pattern or a guarded
 *          pattern, a byte literal the emitter cannot read)
 *   E9403  an operator the emitter does not map
 *   E9404  a call target with no Swift form (a function the module does not declare, a method
 *          that is not an Option/Result accessor, a call of a computed expression, `Some`/`Ok`/
 *          `Err` applied to a number of arguments other than one)
 *   E9405  an import, kept as a comment (the standard library is not mapped)
 *   E9406  a named argument, whose name is dropped (the emitted Swift takes unlabelled parameters)
 *   E9407  a struct construction with the wrong number of arguments
 *   E9408  a match arm after a catch-all arm (Swift rejects the case as dominated)
 *
 * ## Gaps of this package
 *
 *   - no Swift toolchain runs in the package's sandbox, so the emitted text is checked
 *     structurally and not compiled: balanced braces and brackets, the `@main` entry point, the
 *     declarations a fixture expects, and the runtime helpers the emitted code calls;
 *   - a Setu `enum` is not emitted (E9401), so a variant construction is an E9404 call and an
 *     enum pattern is an E9402 arm; `Result` and `Option` are the `SetuValue` cases instead;
 *   - a struct value travels as a `.record`; the Swift `struct` is the declaration of the field
 *     list and the arity check, and a typed package is what makes it travel as itself;
 *   - `try`/`catch`/`throw` are not lowered to Swift `throws` (E9402): Swift's error model needs a
 *     throwing signature on every function that can throw, which is the package that maps Setu
 *     exceptions (BACK-009's matrix);
 *   - `async fn` is not lowered to Swift's `async`/`await` (E9402) and a `DispatchQueue` mapping of
 *     Setu threads is a later package;
 *   - a `match` whose arms the emitter cannot see as exhaustive gets a `default` that traps
 *     (`setuNoMatch`), because Swift requires the switch to be exhaustive;
 *   - a `match` arm is an expression, so a `match` in statement position is emitted as a closure
 *     call whose value is discarded (`_ = { ... }()`);
 *   - a `SetuValue.fn` cannot be compared: `setuEq` of two closures is `false`, because Swift has
 *     no structural equality for a function value.
 *
 * Plan: BACK-009 (Swift 5.10 backend), WP-091.
 */

import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirExpr,
  HirForStmt,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLetStmt,
  HirLiteral,
  HirMatchExpr,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirUnary,
  HirWhileStmt,
} from "../../hir/hir.js";
import {
  SWIFT_BACKEND_DIAGNOSTIC_RECORDS,
  type SwiftBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  RUNTIME_PREFIX,
  SETU_MAIN_TYPE,
  SETU_NONE,
  SETU_VALUE_TYPE,
  runtimeLines,
} from "./runtime.js";

export { SWIFT_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";
export type { SwiftBackendDiagnosticCode } from "./diagnostics.js";

/** Options of one emit run. */
export interface SwiftEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so `swiftc
   *  module.swift` compiles it on its own; `"none"` omits it, for a caller that links the shim in
   *  as another file of the same module. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the Swift text and the pass's own diagnostics. */
export interface SwiftEmitResult {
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

/** The Option/Result constructors that map to a case of `SetuValue`. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: ".some",
  Ok: ".ok",
  Err: ".err",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E9404) and emitted as `setuMethodCall`, because a `SetuValue`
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

/** The Swift keywords. A Setu name spelled like one is emitted with a trailing underscore. */
const SWIFT_KEYWORDS: ReadonlySet<string> = new Set([
  "Any",
  "Self",
  "Type",
  "actor",
  "as",
  "associatedtype",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "continue",
  "default",
  "defer",
  "deinit",
  "do",
  "else",
  "enum",
  "extension",
  "fallthrough",
  "false",
  "fileprivate",
  "for",
  "func",
  "guard",
  "if",
  "import",
  "in",
  "init",
  "inout",
  "internal",
  "is",
  "let",
  "nil",
  "open",
  "operator",
  "private",
  "protocol",
  "public",
  "repeat",
  "rethrows",
  "return",
  "self",
  "some",
  "static",
  "struct",
  "subscript",
  "super",
  "switch",
  "throw",
  "throws",
  "true",
  "try",
  "typealias",
  "var",
  "where",
  "while",
]);

/** The names the standard library predeclares, plus the two types the emitted file binds
 *  (`SetuValue`, `SetuMain`): a Setu declaration of one would shadow something the emitted file
 *  needs, so it is renamed with a trailing underscore. */
const SWIFT_RESERVED: ReadonlySet<string> = new Set([
  "Array",
  "Bool",
  "Character",
  "Codable",
  "Collection",
  "Dictionary",
  "Double",
  "Equatable",
  "Error",
  "Float",
  "Hashable",
  "Int",
  "Mirror",
  "Never",
  "Optional",
  "Option",
  "Result",
  "Sequence",
  "Set",
  "SetuMain",
  "SetuValue",
  "String",
  "UInt",
  "Void",
  "abs",
  "assert",
  "debugPrint",
  "dump",
  "fatalError",
  "max",
  "min",
  "precondition",
  "print",
  "readLine",
  "stride",
  "swap",
  "zip",
]);

const INDENT = "    ";

/** The emitter of one module. One instance per call: no state is shared between runs. */
class SwiftEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, and their arity: a call knows what it may emit by
   *  name, and a function used as a value becomes a closure that forwards that many arguments. */
  private readonly functions: Map<string, number> = new Map();

  /** The module's structs, by Setu name: a construction `Point(1, 2)` is `Point.fromSetu`. */
  private readonly structs: Map<string, HirStruct> = new Map();

  /** The scopes of the bindings the emitter knows hold a closure (a lambda), innermost last. */
  private readonly scopes: Set<string>[] = [];

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Swift backend (WP-091). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line("// Compile as one file: swiftc module.swift -o module");
    for (const declaration of module.declarations) {
      if (declaration.kind === "function") {
        this.functions.set(declaration.name, declaration.params.length);
      } else if (declaration.kind === "struct") {
        this.structs.set(declaration.name, declaration);
      }
    }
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
    this.line("");
    this.line("// ---- module initialiser ----");
    this.line("@main");
    this.line(`enum ${SETU_MAIN_TYPE} {`);
    this.line("static func main() {", 1);
    this.pushScope();
    this.emitBlockBody(module.init, 2, "discard");
    this.popScope();
    this.line("}", 1);
    this.line("}");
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

  /** The import section: an import is not mapped to a Swift module yet, so it is a comment and an
   *  E9405 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9405", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Swift backend yet.`);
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
      case "const": {
        const text = this.expr(declaration.value);
        this.line(`let ${swiftIdent(declaration.name)}: ${SETU_VALUE_TYPE} = ${text}`);
        this.line("");
        return;
      }
      case "typeAlias":
        // Every Setu type is erased to `SetuValue`, so the alias names no distinct Swift type.
        this.line(`typealias ${swiftIdent(declaration.name)} = ${SETU_VALUE_TYPE}`);
        this.line("");
        return;
      default:
        this.report("E9401", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Swift backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async) this.report("E9402", fn.span, `async fn '${fn.name}'`);
    const params = fn.params
      .map((param) => `_ ${swiftIdent(param.name)}: ${SETU_VALUE_TYPE}`)
      .join(", ");
    this.line(`func ${swiftIdent(fn.name)}(${params}) -> ${SETU_VALUE_TYPE} {`);
    this.pushScope();
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
    }
    this.emitBlockBody(fn.body, 1, "return");
    this.popScope();
    this.line("}");
    this.line("");
  }

  /** A Setu struct as a Swift struct: one `SetuValue` stored field per Setu field, a `setuValue`
   *  computed property that reads the struct as the record a Setu value is, and a `fromSetu`
   *  constructor that builds that record from the positional arguments of `Point(...)`. */
  private emitStruct(declaration: HirStruct): void {
    const name = swiftIdent(declaration.name);
    const fields = declaration.fields.map((field) => ({
      setu: field.name,
      swift: swiftIdent(field.name),
    }));
    this.line(`struct ${name} {`);
    for (const field of fields) this.line(`var ${field.swift}: ${SETU_VALUE_TYPE}`, 1);
    if (fields.length > 0) this.line("");
    this.line(`/// The Setu value of a ${declaration.name}: a record keyed by field name.`, 1);
    this.line(`var setuValue: ${SETU_VALUE_TYPE} {`, 1);
    this.line(`return .record([${recordEntries(fields)}])`, 2);
    this.line("}", 1);
    this.line("");
    this.line("/// Builds the record of a struct from the arguments of its Setu constructor.", 1);
    this.line(
      `static func fromSetu(_ setuArgs: [${SETU_VALUE_TYPE}]) -> ${SETU_VALUE_TYPE} {`,
      1,
    );
    if (fields.length === 0) {
      this.line("return .record([:])", 2);
    } else {
      this.line("return .record([", 2);
      for (const [index, field] of fields.entries()) {
        this.line(`${swiftString(field.setu)}: setuArg(setuArgs, ${index}),`, 3);
      }
      this.line("])", 2);
    }
    this.line("}", 1);
    this.line("}");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value
   *  when the block has one, `.none` otherwise, so the emitted function satisfies Swift's
   *  missing-return rule. A control-flow body (`mode: "discard"`) drops the value with `_ =`. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    const before = this.lines.length;
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)}`, depth);
        return;
      }
      if (this.isPrintCall(value)) {
        this.line(this.expr(value), depth);
        if (mode === "return") this.line(`return ${SETU_NONE}`, depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text}`, depth);
      else this.discard(value, text, depth);
      return;
    }
    // A body that already ends in a `return` needs no second one. The last statement is checked
    // with the statement-exit analysis, and the emitted lines as well, because a `return` whose
    // value is a multi-line expression (a lambda, an if expression) does not end them with
    // `return`.
    const last = block.statements[block.statements.length - 1];
    const returned = last !== undefined && stmtExits(last);
    if (mode === "return" && !returned && !this.endsInReturn(before)) {
      this.line(`return ${SETU_NONE}`, depth);
    }
  }

  /** True when the lines emitted since `before` end in a `return` statement. */
  private endsInReturn(before: number): boolean {
    for (let i = this.lines.length - 1; i >= before; i -= 1) {
      const text = this.lines[i];
      if (text === undefined || text.length === 0) continue;
      return text.trimStart().startsWith("return ");
    }
    return false;
  }

  /** Emit an expression whose value is not used: `setuPrint` stands alone (it is
   *  `@discardableResult`), everything else is assigned to `_`, because Swift rejects an
   *  expression statement that is not a call. */
  private discard(node: HirExpr, text: string, depth: number): void {
    if (this.isPrintCall(node)) {
      this.line(text, depth);
      return;
    }
    this.line(`_ = ${this.typedValue(text)}`, depth);
  }

  /** A value expression written where Swift has no contextual type: an implicit member such as
   *  `.none` or `.int(2)` on its own (`_ = .none`, `switch .int(2)`) cannot be type-checked, so
   *  the type name is spelled out. */
  private typedValue(text: string): string {
    return text.startsWith(".") ? `${SETU_VALUE_TYPE}${text}` : text;
  }

  /** True for a call to the standard library's `print`, which the shim's `setuPrint` binds to a
   *  function that returns the empty Option. Such a call stands alone as a statement. */
  private isPrintCall(node: HirExpr): boolean {
    return node.kind === "call" && node.callee.kind === "ident" && node.callee.name === "print";
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt":
        this.emitLetStmt(stmt, depth);
        return;
      case "exprStmt": {
        const expression = stmt.expression;
        if (expression.kind === "assign") {
          this.emitAssign(expression, depth);
          return;
        }
        this.discard(expression, this.expr(expression), depth);
        return;
      }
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
          stmt.value === null ? `return ${SETU_NONE}` : `return ${this.expr(stmt.value)}`,
          depth,
        );
        return;
      case "tryStmt":
        this.report("E9402", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the Swift backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E9402", stmt.span, "'throw'");
        this.line("// throw is not emitted by the Swift backend yet.", depth);
        return;
      case "deferStmt":
        this.report("E9402", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Swift backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E9402", stmt.span, "'guard'");
        this.line("// guard is not emitted by the Swift backend yet.", depth);
        return;
      case "block":
        // A nested block is Swift's `do { ... }`, the form that opens a scope and takes no value.
        this.line("do {", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  private emitLetStmt(stmt: HirLetStmt, depth: number): void {
    const name = swiftIdent(stmt.name);
    if (stmt.initializer === null) {
      // Swift has no uninitialised `let`: a binding the source left without a value starts as the
      // empty Option and is assigned before it is read.
      this.line(`var ${name}: ${SETU_VALUE_TYPE} = ${SETU_NONE}`, depth);
      return;
    }
    if (stmt.initializer.kind === "lambda") this.bindFunction(stmt.name);
    const keyword = stmt.mutable ? "var" : "let";
    this.line(`${keyword} ${name}: ${SETU_VALUE_TYPE} = ${this.expr(stmt.initializer)}`, depth);
  }

  /** `if` with its `else if` chain. Swift writes the closing brace and the next keyword on one
   *  line, the form the emitted text keeps. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if ${this.cond(current.condition)} {`, depth);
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
        this.line(`} else if ${this.cond(current.condition)} {`, depth);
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
    this.line(`while ${this.cond(stmt.condition)} {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `for name in setuIter(iterable) { ... }`. A wildcard pattern binds nothing, so the loop is
   *  `for _ in ...`; any other pattern is reported (E9402) and emitted as `for _ in ...`. */
  private emitForStmt(stmt: HirForStmt, depth: number): void {
    const items = `setuIter(${this.expr(stmt.iterable)})`;
    const pattern = stmt.pattern;
    let name: string | null = null;
    if (pattern.kind === "identPat" && pattern.name !== "_") {
      name = swiftIdent(pattern.name);
    } else if (pattern.kind !== "wildcardPat" && pattern.kind !== "identPat") {
      this.report("E9402", stmt.span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`for ${name === null ? "_" : name} in ${items} {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `target op value` in statement position. A compound assignment to a name reads the name
   *  back through the operator's helper; a compound assignment to an index or a field would
   *  evaluate the place twice, so it is reported (E9402) rather than emitted with a side effect
   *  the Setu program does not have. */
  private emitAssign(node: HirAssign, depth: number): void {
    const op = node.op;
    if (!ASSIGN_OPS.has(op)) {
      this.report("E9403", node.span, `operator '${op}'`);
      this.line("// assignment with an operator the Swift backend does not map.", depth);
      return;
    }
    const value = this.expr(node.value);
    const target = node.target;
    if (target.kind === "ident") {
      const name = swiftIdent(target.name);
      if (op === "=") {
        this.line(`${name} = ${value}`, depth);
      } else {
        const helper = op === "+=" ? "setuAdd" : "setuSub";
        this.line(`${name} = ${helper}(${name}, ${value})`, depth);
      }
      return;
    }
    if (op !== "=") {
      this.report("E9402", node.span, `compound assignment to a ${placeName(target)}`);
      this.line(
        `// compound assignment to a ${placeName(target)} is not emitted by the Swift backend yet.`,
        depth,
      );
      return;
    }
    if (target.kind === "index" && target.object.kind === "ident") {
      // A SetuValue is a Swift enum, so the write is assigned back to the binding.
      const name = swiftIdent(target.object.name);
      const index = this.expr(target.index);
      this.line(`${name} = setuIndexSet(${name}, ${index}, ${value})`, depth);
      return;
    }
    if (target.kind === "member" && target.object.kind === "ident") {
      const name = swiftIdent(target.object.name);
      this.line(
        `${name} = setuFieldSet(${name}, ${swiftString(target.name)}, ${value})`,
        depth,
      );
      return;
    }
    this.report("E9402", node.span, "assignment to a non-place expression");
    this.line(
      "// assignment to a non-place expression is not emitted by the Swift backend yet.",
      depth,
    );
  }

  /** The place an assignment writes to, as the text that reads its value back. It is what the
   *  assignment evaluates to in Setu, and what a `return` of a block whose value is an assignment
   *  returns. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return swiftIdent(target.name);
    if (target.kind === "index") {
      return `setuIndex(${this.expr(target.object)}, ${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `setuField(${this.expr(target.object)}, ${swiftString(target.name)})`;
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
        const arity = this.functions.get(node.name);
        if (arity !== undefined && !this.isLocalFunction(node.name)) {
          return this.functionValue(node.name, arity);
        }
        return swiftIdent(node.name);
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
        this.report("E9402", node.span, "list literal");
        return "nil";
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "member":
        return `setuField(${this.expr(node.object)}, ${swiftString(node.name)})`;
      case "index":
        return `setuIndex(${this.expr(node.object)}, ${this.expr(node.index)})`;
      case "assign":
        // Swift has no assignment expression: an assignment is emitted as a statement only.
        this.report("E9402", node.span, "assignment used as an expression");
        return SETU_NONE;
    }
  }

  /** A module function used as a value: a closure that forwards its arguments to the function,
   *  because a Swift function is not a `SetuValue` and a closure is. */
  private functionValue(name: string, arity: number): string {
    const params: string[] = [];
    for (let index = 0; index < arity; index += 1) params.push(`setuArg(setuArgs, ${index})`);
    const call = `${swiftIdent(name)}(${params.join(", ")})`;
    return `.fn({ (setuArgs: [${SETU_VALUE_TYPE}]) -> ${SETU_VALUE_TYPE} in\n${INDENT}return ${call}\n})`;
  }

  /** A literal, re-spelled for Swift: `true`/`false` are `.bool`, `none` is `.none`, a string is
   *  re-encoded as a Swift string literal, a char as a one-character text, a byte literal as an
   *  int. */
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
        return text === "true" ? ".bool(true)" : ".bool(false)";
      case "int":
        return `.int(${text})`;
      case "float":
        return `.double(${text})`;
      case "string":
      case "char":
        return `.text(${swiftString(decodeEscapes(quotedContent(text, 1)))})`;
      case "rawString":
        return `.text(${swiftString(decodeRawString(text))})`;
      case "multilineString":
        return `.text(${swiftString(decodeEscapes(quotedContent(text, 3)))})`;
      case "byte": {
        const value = decodeByte(text);
        if (value === null) {
          this.report("E9402", span, `byte literal ${text}`);
          return null;
        }
        return `.int(${value})`;
      }
    }
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args`. The emitted Swift function takes unlabelled parameters,
   *  so a named argument is reported (E9406) and the value is passed positionally. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E9406", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        if (args.length !== 1) {
          this.report("E9404", span, `${name} with ${args.length} argument(s)`);
        }
        return `${ctor}(${joined})`;
      }
      if (name === "None") return SETU_NONE;
      if (name === "print") return `setuPrint(${joined})`;
      const struct = this.structs.get(name);
      if (struct !== undefined) return this.structConstruction(struct, args, span);
      if (this.functions.has(name)) return `${swiftIdent(name)}(${joined})`;
      if (this.isLocalFunction(name)) return `setuCall(${swiftIdent(name)}, [${joined}])`;
      this.report("E9404", span, `call to '${name}'`);
      return `setuUnsupported(${swiftString(name)}, [${joined}])`;
    }
    if (callee.kind === "member") {
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E9404", span, `method '${callee.name}'`);
      return `setuMethodCall(${[receiver, swiftString(callee.name), `[${joined}]`].join(", ")})`;
    }
    this.report("E9404", span, "call of a computed expression");
    return `setuUnsupported(${swiftString("<expression>")}, [${joined}])`;
  }

  /** A struct construction: the struct's `fromSetu` builds the record from the positional
   *  arguments, and a number of arguments other than one per field is reported (E9407). */
  private structConstruction(
    struct: HirStruct,
    args: readonly string[],
    span: Span,
  ): string {
    if (args.length !== struct.fields.length) {
      this.report(
        "E9407",
        span,
        `struct '${struct.name}' takes ${struct.fields.length} argument(s), got ${args.length}`,
      );
    }
    return `${swiftIdent(struct.name)}.fromSetu([${args.join(", ")}])`;
  }

  /** The Swift `Bool` text of an operator whose result is a truth value, or `null` when the
   *  operator is not one of them. A comparison and a logical operator are already a Swift `Bool`
   *  (a condition needs no wrapper) and a comparison used as a value is wrapped in `.bool(...)`. */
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
        return `setuTruthy(${left}) && setuTruthy(${right})`;
      case "or":
        return `setuTruthy(${left}) || setuTruthy(${right})`;
      default:
        return null;
    }
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    const bool = this.boolOp(node.op, left, right);
    if (bool !== null) return `.bool(${bool})`;
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than a Swift operator.
    if (node.op === "??") return `setuUnwrapOr(${left}, ${right})`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E9403", node.span, `operator '${node.op}'`);
    return SETU_NONE;
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E9403", node.span, `operator '${node.op}'`);
      return SETU_NONE;
    }
    return `${helper}(${this.expr(node.operand)})`;
  }

  /** A condition, as the Swift `Bool` a Swift `if` or `while` needs: a comparison or a logical
   *  operator already is one, and any other value is wrapped in `setuTruthy`. */
  private cond(node: HirExpr): string {
    if (node.kind === "binary") {
      const bool = this.boolOp(node.op, this.expr(node.left), this.expr(node.right));
      if (bool !== null) return bool;
      this.report("E9403", node.span, `operator '${node.op}'`);
      return "false";
    }
    return `setuTruthy(${this.expr(node)})`;
  }

  /** An `if` expression as an immediately-invoked closure: Swift has no conditional expression
   *  that yields a `SetuValue`, and the closure keeps the branches lazy. */
  private ifExpr(node: HirIfExpr): string {
    const inner = this.capture(() => this.emitIfExprBody(node, 1));
    return `{ () -> ${SETU_VALUE_TYPE} in\n${inner}\n}()`;
  }

  private emitIfExprBody(node: HirIfExpr, depth: number): void {
    this.line(`if ${this.cond(node.condition)} {`, depth);
    this.emitBranchValue(node.then, depth + 1);
    const otherwise = node.else;
    if (otherwise.kind === "ifExpr") {
      this.line("} else {", depth);
      this.emitIfExprBody(otherwise, depth + 1);
      this.line("}", depth);
      return;
    }
    this.line("} else {", depth);
    this.emitBranchValue(otherwise, depth + 1);
    this.line("}", depth);
  }

  /** The value of an `if` expression's branch: its statements, then a `return` of its value (or
   *  of `.none` when the branch has none), because Swift needs the branch to return from the
   *  closure. */
  private emitBranchValue(block: HirBlock, depth: number): void {
    this.pushScope();
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value === null) {
      this.line(`return ${SETU_NONE}`, depth);
    } else if (value.kind === "assign") {
      this.emitAssign(value, depth);
      this.line(`return ${this.placeText(value)}`, depth);
    } else if (this.isPrintCall(value)) {
      this.line(this.expr(value), depth);
      this.line(`return ${SETU_NONE}`, depth);
    } else {
      this.line(`return ${this.expr(value)}`, depth);
    }
    this.popScope();
  }

  /** A Setu lambda as the `fn` case of `SetuValue`: a Swift closure whose parameters are bound
   *  from `setuArg(setuArgs, i)`, so the closure has the one shape `setuCall` can call. */
  private lambda(node: HirLambda): string {
    const body = node.body;
    const inner = this.capture(() => {
      this.pushScope();
      for (const param of node.params) {
        if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      }
      for (const [index, param] of node.params.entries()) {
        this.line(`let ${swiftIdent(param.name)} = setuArg(setuArgs, ${index})`, 1);
      }
      if (body.kind === "block") {
        this.emitBlockBody(body, 1, "return");
      } else if (this.isPrintCall(body)) {
        this.line(this.expr(body), 1);
        this.line(`return ${SETU_NONE}`, 1);
      } else {
        this.line(`return ${this.expr(body)}`, 1);
      }
      this.popScope();
    });
    return `.fn({ (setuArgs: [${SETU_VALUE_TYPE}]) -> ${SETU_VALUE_TYPE} in\n${inner}\n})`;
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
    this.report("E9402", node.span, "pipe into a non-callable expression");
    return SETU_NONE;
  }

  // ---- match as a switch --------------------------------------------------------------------

  /** A `match` as a Swift `switch` inside an immediately-invoked closure, so a `match` is a
   *  value wherever Setu allows one. The subject is a `SetuValue`, so every arm is a pattern
   *  over its cases. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = this.typedValue(this.expr(node.subject));
    const inner = this.capture(() => {
      this.line(`switch ${subject} {`, 1);
      let catchAll = false;
      for (const arm of node.arms) {
        if (catchAll) {
          this.report("E9408", arm.span, "match arm after a catch-all arm");
          continue;
        }
        const pattern = this.patternText(arm.pattern);
        if (pattern === null) continue;
        this.line(pattern.text === "default" ? "default:" : `case ${pattern.text}:`, 1);
        this.emitArmBody(arm.body, 2);
        if (pattern.catchAll) catchAll = true;
      }
      if (!catchAll) {
        // Swift requires an exhaustive switch, and the emitter cannot see that the Setu match was
        // exhaustive, so the arms are closed with a default that reports the gap.
        this.line("default:", 1);
        this.line("return setuNoMatch()", 2);
      }
      this.line("}", 1);
    });
    return `{ () -> ${SETU_VALUE_TYPE} in\n${inner}\n}()`;
  }

  /** The value of one match arm: its expression, or the statement form of an assignment or a
   *  print call, because a Swift `switch` case holds statements. */
  private emitArmBody(body: HirExpr, depth: number): void {
    if (body.kind === "assign") {
      this.emitAssign(body, depth);
      this.line(`return ${this.placeText(body)}`, depth);
      return;
    }
    if (this.isPrintCall(body)) {
      this.line(this.expr(body), depth);
      this.line(`return ${SETU_NONE}`, depth);
      return;
    }
    this.line(`return ${this.expr(body)}`, depth);
  }

  /** The Swift case of one match arm, and whether it matches every value (a `default` or a
   *  binding pattern), in which case no arm may follow it. `null` when the pattern has no Swift
   *  case (reported, and the arm is left out). */
  private patternText(pattern: HirPattern): { text: string; catchAll: boolean } | null {
    switch (pattern.kind) {
      case "wildcardPat":
        return { text: "default", catchAll: true };
      case "identPat":
        // A name pattern binds the whole subject: `case let x:` matches every value.
        if (pattern.name === "_") return { text: "default", catchAll: true };
        return { text: `let ${swiftIdent(pattern.name)}`, catchAll: true };
      case "literalPat": {
        const value = this.literalValue(pattern.literalKind, pattern.text, pattern.span);
        if (value === null) return null;
        return { text: value, catchAll: false };
      }
      case "orPat": {
        // `a | b` is Swift's comma-separated case list: `case .int(1), .int(2):`.
        const left = this.patternText(pattern.left);
        const right = this.patternText(pattern.right);
        if (left === null || right === null) return null;
        if (left.catchAll || right.catchAll) return { text: "default", catchAll: true };
        return { text: `${left.text}, ${right.text}`, catchAll: false };
      }
      case "guardPat": {
        const inner = this.patternText(pattern.pattern);
        if (inner === null) return null;
        const guard = `setuTruthy(${this.expr(pattern.guard)})`;
        // `default` has nowhere to put a `where`, so a guarded wildcard is a binding pattern
        // instead: it matches every value and binds it.
        const base = inner.text === "default" ? "let setuGuarded" : inner.text;
        return { text: `${base} where ${guard}`, catchAll: false };
      }
      default:
        this.report("E9402", pattern.span, `match pattern '${pattern.kind}'`);
        return null;
    }
  }

  // ---- helpers of the emitter ----------------------------------------------------------------

  private bindFunction(name: string): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope !== undefined) scope.add(name);
  }

  private isLocalFunction(name: string): boolean {
    return this.scopes.some((scope) => scope.has(name));
  }

  private pushScope(): void {
    this.scopes.push(new Set<string>());
  }

  private popScope(): void {
    this.scopes.pop();
  }

  /** Emit into a fresh buffer and return its text: what a lambda body, an if-expression body and
   *  a match need, since they are expressions that hold lines. */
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

  private report(code: SwiftBackendDiagnosticCode, span: Span, detail: string): void {
    const record = SWIFT_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Swift source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitSwiftModule(
  module: HirModule,
  options: SwiftEmitOptions = {},
): SwiftEmitResult {
  const emitter = new SwiftEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- statement-exit analysis -------------------------------------------------------------------

/** True when `stmt` cannot complete normally: it is a `return`, a block that exits, or an `if`
 *  whose every branch exits. The emitter uses it to decide whether a value-returning body needs
 *  a trailing `return .none` for Swift's missing-return rule. A block's own value does not count
 *  here: the caller emits it as a `return` before this analysis is asked. */
function stmtExits(stmt: HirStmt): boolean {
  switch (stmt.kind) {
    case "returnStmt":
      return true;
    case "block":
      return blockExits(stmt);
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

/** True when the statements of `block` cannot complete normally: its last statement exits. */
function blockExits(block: HirBlock): boolean {
  const last = block.statements[block.statements.length - 1];
  return last !== undefined && stmtExits(last);
}

// ---- name helpers ------------------------------------------------------------------------------

/** The Swift spelling of a Setu name. A name that is a Swift keyword, a name the standard library
 *  predeclares, `SetuMain`, `SetuValue` or a name that starts with `setu` or `Setu` (the prefix of
 *  every runtime helper and of the two types the emitted file binds) gets one trailing underscore,
 *  at every use, so the rename is consistent and never changes what a program means. */
function swiftIdent(name: string): string {
  if (SWIFT_KEYWORDS.has(name) || SWIFT_RESERVED.has(name)) return `${name}_`;
  if (name.startsWith(RUNTIME_PREFIX) || name.startsWith("Setu")) return `${name}_`;
  return name;
}

/** The `"name": value` entries of a record literal, from the fields of a struct. */
function recordEntries(
  fields: readonly { readonly setu: string; readonly swift: string }[],
): string {
  return fields.map((field) => `${swiftString(field.setu)}: ${field.swift}`).join(", ");
}

/** What an assignment target is, for the comment an unsupported compound assignment writes. */
function placeName(target: HirExpr): string {
  return target.kind === "index" ? "index" : "field";
}

/** A Swift string literal for `value`: double-quoted, with a backslash, a quote, a control
 *  character or a non-printable character escaped, so the literal is the same value whatever the
 *  source spelling was. A backslash is escaped first, which is what keeps a Setu `\(` from
 *  becoming a Swift interpolation. */
function swiftString(value: string): string {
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
      out += `\\u{${code.toString(16)}}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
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
