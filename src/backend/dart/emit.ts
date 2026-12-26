/** Setu compiler — the Dart 3 backend: expressions, statements and declarations (WP-098).
 *
 * `emitDartModule(hir)` lowers one HIR module to Dart source text. The input is the same
 * `HirModule` the other backends take from `src/hir/lower.ts`, and the set of constructs is the
 * one the Go backend (`src/backend/go/emit.ts`) and the Swift backend
 * (`src/backend/swift/emit.ts`) emit, plus the two the plan's Dart page
 * (`docs/setu-plan/04-backends/dart.md`) names for this target: a struct emitted as a class and
 * `match` emitted as a Dart 3 switch expression.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: one Dart type, `SetuValue`
 *
 * Dart is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`), so WP-098 gives
 * every Setu value one Dart type, `SetuValue`: a `sealed class` of the runtime shim
 * (`src/backend/dart/runtime.ts`) with one `final class` per shape — `SetuNone`, `SetuSome`,
 * `SetuOk`, `SetuErr`, `SetuInt`, `SetuDouble`, `SetuBool`, `SetuText`, `SetuList`, `SetuRecord`,
 * `SetuFn` and `SetuEnum`. Every Setu binding is a `SetuValue`, every Setu function is
 * `SetuValue f(SetuValue a)`, and every operator is a helper that switches on the shape of its
 * operands. Typed emission — a Dart `int` per Setu `int`, a Dart class per Setu struct that
 * travels as itself — is the package that maps Setu types, and it replaces this erasure rather
 * than adding to it.
 *
 * ## What is emitted
 *
 *   - the header comment, then the runtime shim (`runtime: "inline"`, the default), so
 *     `dart run module.dart` runs the module on its own — no pubspec, no package, no import;
 *   - every function declaration as a top-level function `SetuValue name(SetuValue a, ...)`;
 *     types, generics and effect annotations are erased. The body ends in a `return`, so the
 *     emitted function satisfies Dart's definite-return rule: the block's value expression is the
 *     returned value, and a body with no value ends in `return const SetuNone();`;
 *   - every module-level `const` as a top-level `final SetuValue NAME = ...;`;
 *   - a type alias as `typedef Name = SetuValue;` — every Setu type is erased, so the alias names
 *     no distinct Dart type;
 *   - a Setu struct as a Dart class with one `final SetuValue` field per Setu field, a `const`
 *     constructor in field order and a `setuValue` getter that reads the struct as the record a
 *     Setu value is; a construction `Point(1, 2)` is `Point(SetuInt(1), SetuInt(2)).setuValue`;
 *   - a Setu enum as a Dart `enum` whose values carry a `setuValue` getter that wraps the variant
 *     in `SetuEnum('Colour', name)`, and a reference to a variant as `Colour.Red.setuValue`. A
 *     variant with a payload is reported (E8970) and the enum is left out with a comment;
 *   - the module initialiser (the top-level statements) as the body of `void main() { ... }`,
 *     last, so it can call what is declared above it;
 *   - `let` as `final SetuValue name = init;` and `let mut` as `SetuValue name = init;`; a binding
 *     with no initialiser starts as the empty Option (Dart has no uninitialised `final`);
 *   - `if`/`else if`/`else`, `while (cond) { }`, `for x in iterable` as
 *     `for (final x in setuIter(iterable)) { }` (a wildcard pattern binds `setuItem`), a nested
 *     block as a Dart block `{ ... }`, `return` as `return value;` or `return const SetuNone();`;
 *   - a closure (a Setu lambda) as `SetuFn((List<SetuValue> setuArgs) { ... })`, which is the one
 *     shape `setuCall` can call; a module function used as a value becomes the same closure,
 *     forwarding its arguments;
 *   - an `if` expression as an immediately-invoked function literal `(() { if (...) { return a; }
 *     else { return b; } })()`, because Dart has no conditional expression that yields a value
 *     and the closure keeps the branches lazy;
 *   - `match` as a Dart 3 switch expression over the subject: an arm with a literal, enum or
 *     guarded pattern is `final setuSubject when <guard> => <value>,` and a wildcard, a binding
 *     pattern or an `or` that contains one is `_ => <value>,` or `final x => <value>,`. The arms
 *     are closed with `_ => setuNoMatch(),` when the emitter cannot see a catch-all, because a
 *     switch expression must be exhaustive;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as `SetuBool(true)`/`SetuBool(false)`; `none` and a bare `None` as
 *     `const SetuNone()`; an int or float literal as written inside `SetuInt`/`SetuDouble`; a
 *     string literal re-encoded as a Dart string literal (a `$` is escaped, so it never becomes
 *     an interpolation), so the value is the same whatever escapes the source used; a
 *     triple-quoted string as a Dart string of its decoded content; a raw string as the string its
 *     raw escapes decode to; a char literal as a one-character text; a byte literal as its
 *     numeric value;
 *   - every operator as a runtime helper: `+ - * / %` as `setuAdd/setuSub/setuMul/setuDiv/setuMod`
 *     (`/` on two ints is integer division), `< <= > >=` as `setuLt/setuLe/setuGt/setuGe`,
 *     `==`/`!=` as `setuEq(a, b)` / `!setuEq(a, b)`, `!` as `setuNot`, unary `-`/`+` as
 *     `setuNeg`/`setuPos`, `and`/`or` as `setuTruthy(a) && setuTruthy(b)` /
 *     `setuTruthy(a) || setuTruthy(b)` (short-circuiting is preserved), and `a ?? b` as
 *     `setuUnwrapOr(a, b)`, the default of an absent Option;
 *   - a condition that is not already a comparison or a negation is wrapped in `setuTruthy`,
 *     because a Dart `if` needs a `bool` and the erased value is a `SetuValue`; a comparison used
 *     as a value is wrapped in `SetuBool(...)`;
 *   - `x[i]` as the bounds-checked `setuIndex(x, i)`, `x[i] = v` as `setuIndexSet(x, i, v)`, and
 *     `p.x` / `p.x = v` as `setuField(p, "x")` / `setuFieldSet(p, "x", v)`; a write to an index or
 *     a field is assigned back to the binding, because a `SetuList` and a `SetuRecord` are copied
 *     on write;
 *   - `Some`/`Ok`/`Err` as `SetuSome`/`SetuOk`/`SetuErr`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes `setuUnwrapOr(x, SetuInt(0))`);
 *   - `print(x)` as `setuPrint([x])`, which writes the Setu printable form;
 *   - a Setu name that is a Dart keyword, a name the core library predeclares, `main` or a name
 *     the runtime shim uses is emitted with one trailing underscore (`class` -> `class_`), at
 *     every use: a declaration, a reference, a parameter and a `for` binding. The rule is applied
 *     consistently, so the rename never changes what a program means.
 *
 * ## What is reported, never dropped silently
 *
 * Imports (E8966), declarations this package does not emit — a trait, an impl, an agent, a task
 * (E8962) —, an enum variant with a payload (E8970), constructs without a Dart form in this
 * package — `try`/`catch`, `throw`, `defer`, `guard`, `async fn`, a compound assignment to a
 * non-place, an assignment used as an expression, a match pattern without a guard form (E8963) —,
 * an operator outside the mapped table (E8964), a call target that is not a function of this
 * module, a lambda binding, a struct, a runtime helper or a builtin (E8965), a named argument
 * (E8967, passed positionally), the wrong number of arguments for a struct (E8968) and an arm
 * after a catch-all arm (E8969). Every code is a record of `DART_BACKEND_DIAGNOSTIC_RECORDS`
 * (`src/backend/dart/diagnostics.ts`), and the E96xx block is this backend's own.
 *
 * ## Not in this package
 *
 * `async`/`await` and isolates (the plan's mapping for Setu's `async` and `threads`), generics
 * monomorphisation, typed emission and a source map are later packages. There is no Dart
 * toolchain in the sandbox this package was written in, so the emitted text is checked
 * structurally by `tests/backend/dart-emit.test.ts` and not by `dart analyze`.
 *
 * Plan: BACK-016 (Dart 3 backend), WP-098.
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
  DART_BACKEND_DIAGNOSTIC_RECORDS,
  type DartBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  RUNTIME_PREFIX,
  SETU_NONE,
  SETU_VALUE_TYPE,
  runtimeLines,
} from "./runtime.js";

export { DART_BACKEND_DIAGNOSTIC_RECORDS } from "./diagnostics.js";
export type { DartBackendDiagnosticCode } from "./diagnostics.js";

/** Options of one emit run. */
export interface DartEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so
   *  `dart run module.dart` runs it on its own; `"none"` omits it, for a caller that keeps the
   *  shim in another library of the same package. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the Dart text and the pass's own diagnostics. */
export interface DartEmitResult {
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

/** The Option/Result constructors that map to a class of the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "SetuSome",
  Ok: "SetuOk",
  Err: "SetuErr",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E8965) and emitted as `setuMethodCall`, because a `SetuValue`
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

/** The Dart keywords: the reserved words, the built-in identifiers and the contextual keywords.
 *  A Setu name spelled like one is emitted with a trailing underscore. */
const DART_KEYWORDS: ReadonlySet<string> = new Set([
  "abstract",
  "as",
  "assert",
  "async",
  "await",
  "base",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "covariant",
  "default",
  "deferred",
  "do",
  "dynamic",
  "else",
  "enum",
  "export",
  "extends",
  "extension",
  "external",
  "factory",
  "false",
  "final",
  "finally",
  "for",
  "get",
  "hide",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "is",
  "late",
  "library",
  "mixin",
  "new",
  "null",
  "of",
  "on",
  "operator",
  "part",
  "required",
  "rethrow",
  "return",
  "sealed",
  "set",
  "show",
  "static",
  "super",
  "switch",
  "sync",
  "this",
  "throw",
  "true",
  "try",
  "typedef",
  "var",
  "void",
  "when",
  "while",
  "with",
  "yield",
]);

/** The names the core library predeclares, plus the types and the entry point the emitted file
 *  binds (`SetuValue` and its subclasses, `SetuRuntime`, `SetuFailure`, `main`): a Setu
 *  declaration of one would shadow something the emitted file needs, so it is renamed with a
 *  trailing underscore. */
const DART_RESERVED: ReadonlySet<string> = new Set([
  "BigInt",
  "Comparable",
  "DateTime",
  "Duration",
  "Enum",
  "Error",
  "Exception",
  "Function",
  "Future",
  "Iterable",
  "Iterator",
  "List",
  "Map",
  "Match",
  "Never",
  "Null",
  "Object",
  "Pattern",
  "RegExp",
  "Set",
  "Stopwatch",
  "Stream",
  "String",
  "StringBuffer",
  "Symbol",
  "Type",
  "Uri",
  "bool",
  "double",
  "int",
  "main",
  "num",
  "print",
  "runes",
]);

const INDENT = "  ";

/** The emitter of one module. One instance per call: no state is shared between runs. */
class DartEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, and their arity: a call knows what it may emit by
   *  name, and a function used as a value becomes a closure that forwards that many arguments. */
  private readonly functions: Map<string, number> = new Map();

  /** The module's structs, by Setu name: a construction `Point(1, 2)` is `Point(...).setuValue`. */
  private readonly structs: Map<string, HirStruct> = new Map();

  /** The module's enums, by Setu name. */
  private readonly enums: Map<string, HirEnum> = new Map();

  /** Every variant of a module enum, by Setu variant name: a reference to `Red` is
   *  `Colour.Red.setuValue`. */
  private readonly variants: Map<string, { readonly enumName: string; readonly variant: string }> =
    new Map();

  /** The scopes of the bindings the emitter knows hold a closure (a lambda), innermost last. */
  private readonly scopes: Set<string>[] = [];

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Dart backend (WP-098). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line("// Run as one file: dart run module.dart");
    for (const declaration of module.declarations) {
      if (declaration.kind === "function") {
        this.functions.set(declaration.name, declaration.params.length);
      } else if (declaration.kind === "struct") {
        this.structs.set(declaration.name, declaration);
      } else if (declaration.kind === "enum") {
        this.enums.set(declaration.name, declaration);
        for (const variant of declaration.variants) {
          this.variants.set(variant.name, { enumName: declaration.name, variant: variant.name });
        }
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
    this.line("");
    this.line("void main() {");
    this.pushScope();
    this.emitBlockBody(module.init, 1, "discard");
    this.popScope();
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

  /** The import section: an import is not mapped to a Dart library yet, so it is a comment and an
   *  E8966 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8966", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Dart backend yet.`);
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
        const text = this.expr(declaration.value);
        this.line(`final ${SETU_VALUE_TYPE} ${dartIdent(declaration.name)} = ${text};`);
        this.line("");
        return;
      }
      case "typeAlias":
        // Every Setu type is erased to SetuValue, so the alias names no distinct Dart type.
        this.line(`typedef ${dartIdent(declaration.name)} = ${SETU_VALUE_TYPE};`);
        this.line("");
        return;
      default:
        this.report("E8962", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Dart backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async) this.report("E8963", fn.span, `async fn '${fn.name}'`);
    const params = fn.params
      .map((param) => `${SETU_VALUE_TYPE} ${dartIdent(param.name)}`)
      .join(", ");
    this.line(`${SETU_VALUE_TYPE} ${dartIdent(fn.name)}(${params}) {`);
    this.pushScope();
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
    }
    this.emitBlockBody(fn.body, 1, "return");
    this.popScope();
    this.line("}");
    this.line("");
  }

  /** A Setu struct as a Dart class: one `final SetuValue` field per Setu field, a `const`
   *  constructor in field order and a `setuValue` getter that reads the struct as the record a
   *  Setu value is. */
  private emitStruct(declaration: HirStruct): void {
    const name = dartIdent(declaration.name);
    const fields = declaration.fields.map((field) => ({
      setu: field.name,
      dart: dartIdent(field.name),
    }));
    this.line(`final class ${name} {`);
    for (const field of fields) this.line(`final ${SETU_VALUE_TYPE} ${field.dart};`, 1);
    if (fields.length > 0) this.line("");
    if (fields.length === 0) {
      this.line(`const ${name}();`, 1);
    } else {
      this.line(`const ${name}(${fields.map((field) => `this.${field.dart}`).join(", ")});`, 1);
    }
    this.line("");
    this.line("/// The Setu value of a " + declaration.name + ": a record keyed by field name.", 1);
    this.line(`SetuValue get setuValue => SetuRecord(<String, SetuValue>{`, 1);
    for (const field of fields) {
      this.line(`${dartString(field.setu)}: ${field.dart},`, 2);
    }
    this.line("});", 1);
    this.line("}");
    this.line("");
  }

  /** A Setu enum as a Dart enum: one value per variant, and a `setuValue` getter that wraps the
   *  value in `SetuEnum`. A variant that carries a payload has no Dart enum form here, so the
   *  enum is reported (E8970) and left out with a comment. */
  private emitEnum(declaration: HirEnum): void {
    const payload = declaration.variants.find((variant) => variant.payload.length > 0);
    if (payload !== undefined) {
      this.report("E8970", declaration.span, `enum '${declaration.name}' variant '${payload.name}'`);
      this.line(`// enum '${declaration.name}' is not emitted by the Dart backend yet.`);
      this.line("");
      return;
    }
    const name = dartIdent(declaration.name);
    const variants = declaration.variants.map((variant) => dartIdent(variant.name));
    if (variants.length === 0) {
      this.line(`// enum '${declaration.name}' has no variants to emit.`);
      this.line("");
      return;
    }
    this.line(`enum ${name} {`);
    for (const [index, variant] of variants.entries()) {
      const comma = index === variants.length - 1 ? ";" : ",";
      this.line(`${variant}${comma}`, 1);
    }
    this.line("");
    this.line(`SetuValue get setuValue => SetuEnum(${dartString(declaration.name)}, name);`, 1);
    this.line("}");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value
   *  when the block has one, the empty Option otherwise, so the emitted function satisfies Dart's
   *  definite-return rule. A control-flow body (`mode: "discard"`) drops the value as a plain
   *  expression statement. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    const before = this.lines.length;
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)};`, depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text};`, depth);
      else this.line(`${text};`, depth);
      return;
    }
    // A body that already ends in a `return` needs no second one. The last statement is checked
    // with the statement-exit analysis, and the emitted lines as well, because a `return` whose
    // value is a multi-line expression (a lambda, an if expression, a match) does not end them
    // with `return`.
    const last = block.statements[block.statements.length - 1];
    const returned = last !== undefined && stmtExits(last);
    if (mode === "return" && !returned && !this.endsInReturn(before)) {
      this.line(`return ${SETU_NONE};`, depth);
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

  /** True for a call to the standard library's `print`, which the shim's `setuPrint` binds to a
   *  function that returns the empty Option. */
  private isPrintCall(node: HirExpr): boolean {
    return node.kind === "call" && node.callee.kind === "ident" && node.callee.name === "print";
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt":
        this.emitLetStmt(stmt, depth);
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
      case "tryStmt":
        this.report("E8963", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the Dart backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E8963", stmt.span, "'throw'");
        this.line("// throw is not emitted by the Dart backend yet.", depth);
        return;
      case "deferStmt":
        this.report("E8963", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Dart backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E8963", stmt.span, "'guard'");
        this.line("// guard is not emitted by the Dart backend yet.", depth);
        return;
      case "block":
        // A nested block is a Dart block statement: it opens a scope and takes no value.
        this.line("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  /** An expression statement: an assignment, or any other expression, which Dart accepts as a
   *  statement as written. */
  private emitExprStmt(stmt: HirExprStmt, depth: number): void {
    const expression = stmt.expression;
    if (expression.kind === "assign") {
      this.emitAssign(expression, depth);
      return;
    }
    this.line(`${this.expr(expression)};`, depth);
  }

  private emitLetStmt(stmt: HirLetStmt, depth: number): void {
    const name = dartIdent(stmt.name);
    if (stmt.initializer === null) {
      // Dart has no uninitialised `final`: a binding the source left without a value starts as the
      // empty Option and is assigned before it is read.
      this.line(`${SETU_VALUE_TYPE} ${name} = ${SETU_NONE};`, depth);
      return;
    }
    if (stmt.initializer.kind === "lambda") this.bindFunction(stmt.name);
    const keyword = stmt.mutable ? "" : "final ";
    this.line(`${keyword}${SETU_VALUE_TYPE} ${name} = ${this.expr(stmt.initializer)};`, depth);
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
    this.line(`while (${this.cond(stmt.condition)}) {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `for (final x in setuIter(iterable)) { ... }`. A wildcard pattern binds nothing, so the loop
   *  binds the shim's own name; any other pattern is reported (E8963) and the loop binds it. */
  private emitForStmt(stmt: HirForStmt, depth: number): void {
    const items = `setuIter(${this.expr(stmt.iterable)})`;
    const pattern = stmt.pattern;
    let name = "setuItem";
    if (pattern.kind === "identPat") {
      if (pattern.name !== "_") name = dartIdent(pattern.name);
    } else if (pattern.kind !== "wildcardPat") {
      this.report("E8963", stmt.span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`for (final ${name} in ${items}) {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `target op value` in statement position. A compound assignment to a name reads the name back
   *  through the operator's helper; a compound assignment to an index or a field would evaluate
   *  the place twice, so it is reported (E8963) rather than emitted with a side effect the Setu
   *  program does not have. */
  private emitAssign(node: HirAssign, depth: number): void {
    const op = node.op;
    if (!ASSIGN_OPS.has(op)) {
      this.report("E8964", node.span, `operator '${op}'`);
      this.line("// assignment with an operator the Dart backend does not map.", depth);
      return;
    }
    const value = this.expr(node.value);
    const target = node.target;
    if (target.kind === "ident") {
      const name = dartIdent(target.name);
      if (op === "=") {
        this.line(`${name} = ${value};`, depth);
      } else {
        const helper = op === "+=" ? "setuAdd" : "setuSub";
        this.line(`${name} = ${helper}(${name}, ${value});`, depth);
      }
      return;
    }
    if (op !== "=") {
      this.report("E8963", node.span, `compound assignment to a ${placeName(target)}`);
      this.line(
        `// compound assignment to a ${placeName(target)} is not emitted by the Dart backend yet.`,
        depth,
      );
      return;
    }
    if (target.kind === "index" && target.object.kind === "ident") {
      // A SetuList and a SetuRecord are copied on write, so the write is assigned back to the
      // binding.
      const name = dartIdent(target.object.name);
      const index = this.expr(target.index);
      this.line(`${name} = setuIndexSet(${name}, ${index}, ${value});`, depth);
      return;
    }
    if (target.kind === "member" && target.object.kind === "ident") {
      const name = dartIdent(target.object.name);
      this.line(
        `${name} = setuFieldSet(${name}, ${dartString(target.name)}, ${value});`,
        depth,
      );
      return;
    }
    this.report("E8963", node.span, "assignment to a non-place expression");
    this.line(
      "// assignment to a non-place expression is not emitted by the Dart backend yet.",
      depth,
    );
  }

  /** The place an assignment writes to, as the text that reads its value back. It is what the
   *  assignment evaluates to in Setu, and what a `return` of a block whose value is an assignment
   *  returns. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return dartIdent(target.name);
    if (target.kind === "index") {
      return `setuIndex(${this.expr(target.object)}, ${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `setuField(${this.expr(target.object)}, ${dartString(target.name)})`;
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
        if (variant !== undefined) {
          return `${dartIdent(variant.enumName)}.${dartIdent(variant.variant)}.setuValue`;
        }
        const arity = this.functions.get(node.name);
        if (arity !== undefined && !this.isLocalFunction(node.name)) {
          return this.functionValue(node.name, arity);
        }
        return dartIdent(node.name);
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
        this.report("E8963", node.span, "list literal");
        return "null";
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "member":
        return `setuField(${this.expr(node.object)}, ${dartString(node.name)})`;
      case "index":
        return `setuIndex(${this.expr(node.object)}, ${this.expr(node.index)})`;
      case "assign":
        // Dart has no assignment expression: an assignment is emitted as a statement only.
        this.report("E8963", node.span, "assignment used as an expression");
        return SETU_NONE;
    }
  }

  /** A module function used as a value: a closure that forwards its arguments to the function,
   *  because a Dart function is not a `SetuValue` and a `SetuFn` is. */
  private functionValue(name: string, arity: number): string {
    const params: string[] = [];
    for (let index = 0; index < arity; index += 1) params.push(`setuArg(setuArgs, ${index})`);
    const call = `${dartIdent(name)}(${params.join(", ")})`;
    return `SetuFn((List<${SETU_VALUE_TYPE}> setuArgs) { return ${call}; })`;
  }

  /** A literal, re-spelled for Dart: `true`/`false` are `SetuBool`, `none` is `SetuNone`, a
   *  string is re-encoded as a Dart string literal, a char as a one-character text, a byte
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
        return text === "true" ? "SetuBool(true)" : "SetuBool(false)";
      case "int":
        return `SetuInt(${text})`;
      case "float":
        return `SetuDouble(${text})`;
      case "string":
      case "char":
        return `SetuText(${dartString(decodeEscapes(quotedContent(text, 1)))})`;
      case "rawString":
        return `SetuText(${dartString(decodeRawString(text))})`;
      case "multilineString":
        return `SetuText(${dartString(decodeEscapes(quotedContent(text, 3)))})`;
      case "byte": {
        const value = decodeByte(text);
        if (value === null) {
          this.report("E8963", span, `byte literal ${text}`);
          return null;
        }
        return `SetuInt(${value})`;
      }
    }
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args`. The emitted Dart function takes positional parameters, so
   *  a named argument is reported (E8967) and the value is passed positionally. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E8967", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    const list = `[${joined}]`;
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        if (args.length !== 1) {
          this.report("E8965", span, `${name} with ${args.length} argument(s)`);
        }
        return `${ctor}(${joined})`;
      }
      if (name === "None") return SETU_NONE;
      if (name === "print") return `setuPrint(${list})`;
      const struct = this.structs.get(name);
      if (struct !== undefined) return this.structConstruction(struct, args, span);
      if (this.functions.has(name)) return `${dartIdent(name)}(${joined})`;
      if (this.isLocalFunction(name)) return `setuCall(${dartIdent(name)}, ${list})`;
      this.report("E8965", span, `call to '${name}'`);
      return `setuUnsupported(${dartString(name)}, ${list})`;
    }
    if (callee.kind === "member") {
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E8965", span, `method '${callee.name}'`);
      return `setuMethodCall(${receiver}, ${dartString(callee.name)}, ${list})`;
    }
    this.report("E8965", span, "call of a computed expression");
    return `setuUnsupported(${dartString("<expression>")}, ${list})`;
  }

  /** A struct construction: the class's constructor takes the positional arguments in field
   *  order and its `setuValue` getter builds the record. A number of arguments other than one per
   *  field is reported (E8968). */
  private structConstruction(
    struct: HirStruct,
    args: readonly string[],
    span: Span,
  ): string {
    if (args.length !== struct.fields.length) {
      this.report(
        "E8968",
        span,
        `struct '${struct.name}' takes ${struct.fields.length} argument(s), got ${args.length}`,
      );
    }
    return `${dartIdent(struct.name)}(${args.join(", ")}).setuValue`;
  }

  /** The Dart `bool` text of an operator whose result is a truth value, or `null` when the
   *  operator is not one of them. A comparison and a logical operator are already a Dart `bool`
   *  (a condition needs no wrapper) and a comparison used as a value is wrapped in `SetuBool`. */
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
    if (bool !== null) return `SetuBool(${bool})`;
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than a Dart operator.
    if (node.op === "??") return `setuUnwrapOr(${left}, ${right})`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E8964", node.span, `operator '${node.op}'`);
    return SETU_NONE;
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E8964", node.span, `operator '${node.op}'`);
      return SETU_NONE;
    }
    return `${helper}(${this.expr(node.operand)})`;
  }

  /** A condition, as the Dart `bool` an `if` or a `while` needs: a comparison or a logical
   *  operator already is one, and any other value is wrapped in `setuTruthy`. */
  private cond(node: HirExpr): string {
    if (node.kind === "binary") {
      const bool = this.boolOp(node.op, this.expr(node.left), this.expr(node.right));
      if (bool !== null) return bool;
      this.report("E8964", node.span, `operator '${node.op}'`);
      return "false";
    }
    return `setuTruthy(${this.expr(node)})`;
  }

  /** An `if` expression as an immediately-invoked function literal: Dart has no conditional
   *  expression that yields a `SetuValue`, and the closure keeps the branches lazy. */
  private ifExpr(node: HirIfExpr): string {
    const inner = this.capture(() => this.emitIfExprBody(node, 1));
    return `(() {\n${inner}\n})()`;
  }

  private emitIfExprBody(node: HirIfExpr, depth: number): void {
    this.line(`if (${this.cond(node.condition)}) {`, depth);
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
   *  of the empty Option when the branch has none), because the branch returns from the closure. */
  private emitBranchValue(block: HirBlock, depth: number): void {
    this.pushScope();
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value === null) {
      this.line(`return ${SETU_NONE};`, depth);
    } else if (value.kind === "assign") {
      this.emitAssign(value, depth);
      this.line(`return ${this.placeText(value)};`, depth);
    } else {
      this.line(`return ${this.expr(value)};`, depth);
    }
    this.popScope();
  }

  /** A Setu lambda as the `SetuFn` shape of `SetuValue`: a Dart closure whose parameters are
   *  bound from `setuArg(setuArgs, i)`, so the closure has the one shape `setuCall` can call. */
  private lambda(node: HirLambda): string {
    const body = node.body;
    const inner = this.capture(() => {
      this.pushScope();
      for (const param of node.params) {
        if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      }
      for (const [index, param] of node.params.entries()) {
        this.line(`final ${SETU_VALUE_TYPE} ${dartIdent(param.name)} = setuArg(setuArgs, ${index});`, 1);
      }
      if (body.kind === "block") {
        this.emitBlockBody(body, 1, "return");
      } else {
        this.line(`return ${this.expr(body)};`, 1);
      }
      this.popScope();
    });
    return `SetuFn((List<${SETU_VALUE_TYPE}> setuArgs) {\n${inner}\n})`;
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
    this.report("E8963", node.span, "pipe into a non-callable expression");
    return SETU_NONE;
  }

  // ---- match as a switch expression ---------------------------------------------------------

  /** A `match` as a Dart 3 switch expression: a value wherever Setu allows a `match`. The subject
   *  is a `SetuValue`, so every arm is a guard over its shape. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = this.expr(node.subject);
    let catchAll = false;
    const inner = this.capture(() => {
      for (const arm of node.arms) {
        if (catchAll) {
          this.report("E8969", arm.span, "match arm after a catch-all arm");
          continue;
        }
        const pattern = this.patternGuard(arm.pattern);
        if (pattern === null) continue;
        const body = this.armBody(arm.body);
        if (pattern.catchAll) {
          const prefix = pattern.binding === null ? "_" : `final ${pattern.binding}`;
          this.line(`${prefix} => ${body},`, 1);
          catchAll = true;
        } else {
          this.line(`final setuSubject when ${pattern.guard ?? "true"} => ${body},`, 1);
        }
      }
      if (!catchAll) {
        // A Dart switch expression must be exhaustive, and the emitter cannot see that the Setu
        // match was exhaustive, so the arms are closed with one that reports the gap.
        this.line("_ => setuNoMatch(),", 1);
      }
    });
    return `switch (${subject}) {\n${inner}\n}`;
  }

  /** The value of one match arm, as the single expression a switch expression arm holds: the
   *  expression itself, or an immediately-invoked closure when the arm is an assignment, which
   *  Dart cannot spell as an expression. */
  private armBody(body: HirExpr): string {
    if (body.kind === "assign") {
      const inner = this.capture(() => {
        this.emitAssign(body, 1);
        this.line(`return ${this.placeText(body)};`, 1);
      });
      return `(() {\n${inner}\n})()`;
    }
    return this.expr(body);
  }

  /** The guard of one match arm: `guard` is the condition the arm tests the bound subject
   *  against and is `null` for a wildcard or a binding pattern, `binding` is the name such a
   *  pattern binds, and `catchAll` says the arm matches every value, so no arm may follow it.
   *  `null` when the pattern has no guard form (reported, and the arm is left out). */
  private patternGuard(
    pattern: HirPattern,
  ): { guard: string | null; binding: string | null; catchAll: boolean } | null {
    switch (pattern.kind) {
      case "wildcardPat":
        return { guard: null, binding: null, catchAll: true };
      case "identPat": {
        if (pattern.name === "_") return { guard: null, binding: null, catchAll: true };
        // A name pattern that names a variant of a module enum is that variant, the way Setu
        // spells an enum value (`Red`); any other name binds the whole subject.
        const variant = this.variants.get(pattern.name);
        if (variant !== undefined) {
          const value = `${dartIdent(variant.enumName)}.${dartIdent(variant.variant)}.setuValue`;
          return { guard: `setuEq(setuSubject, ${value})`, binding: null, catchAll: false };
        }
        return { guard: null, binding: dartIdent(pattern.name), catchAll: true };
      }
      case "literalPat": {
        const value = this.literalValue(pattern.literalKind, pattern.text, pattern.span);
        if (value === null) return null;
        return { guard: `setuEq(setuSubject, ${value})`, binding: null, catchAll: false };
      }
      case "enumPat": {
        const variant = this.variants.get(pattern.variant);
        if (variant === undefined || variant.enumName !== pattern.enumName) {
          this.report("E8963", pattern.span, `match pattern 'enumPat' ${pattern.enumName}`);
          return null;
        }
        const value = `${dartIdent(variant.enumName)}.${dartIdent(variant.variant)}.setuValue`;
        return { guard: `setuEq(setuSubject, ${value})`, binding: null, catchAll: false };
      }
      case "orPat": {
        // `a | b` is one guard with `||` between the two halves.
        const left = this.patternGuard(pattern.left);
        const right = this.patternGuard(pattern.right);
        if (left === null || right === null) return null;
        if (left.catchAll || right.catchAll) {
          return { guard: null, binding: null, catchAll: true };
        }
        return {
          guard: `(${left.guard ?? "true"}) || (${right.guard ?? "true"})`,
          binding: null,
          catchAll: false,
        };
      }
      case "guardPat": {
        const inner = this.patternGuard(pattern.pattern);
        if (inner === null) return null;
        const guard = `setuTruthy(${this.expr(pattern.guard)})`;
        if (inner.catchAll) return { guard, binding: null, catchAll: false };
        return { guard: `(${inner.guard ?? "true"}) && ${guard}`, binding: null, catchAll: false };
      }
      default:
        this.report("E8963", pattern.span, `match pattern '${pattern.kind}'`);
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

  private report(code: DartBackendDiagnosticCode, span: Span, detail: string): void {
    const record = DART_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Dart source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitDartModule(
  module: HirModule,
  options: DartEmitOptions = {},
): DartEmitResult {
  const emitter = new DartEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- statement-exit analysis -------------------------------------------------------------------

/** True when `stmt` cannot complete normally: it is a `return`, a block that exits, or an `if`
 *  whose every branch exits. The emitter uses it to decide whether a value-returning body needs
 *  a trailing `return const SetuNone();` for Dart's definite-return rule. A block's own value does
 *  not count here: the caller emits it as a `return` before this analysis is asked. */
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

/** The Dart spelling of a Setu name. A name that is a Dart keyword, a name the core library
 *  predeclares, `main`, or a name that starts with `setu` or `Setu` (the prefix of every runtime
 *  helper and of every class the emitted file binds) gets one trailing underscore, at every use,
 *  so the rename is consistent and never changes what a program means. */
function dartIdent(name: string): string {
  if (DART_KEYWORDS.has(name) || DART_RESERVED.has(name)) return `${name}_`;
  if (name.startsWith(RUNTIME_PREFIX) || name.startsWith("Setu")) return `${name}_`;
  return name;
}

/** What an assignment target is, for the comment an unsupported compound assignment writes. */
function placeName(target: HirExpr): string {
  return target.kind === "index" ? "index" : "field";
}

/** A Dart string literal for `value`: double-quoted, with a backslash, a quote, a `$` (which
 *  would start an interpolation), a control character or a non-printable character escaped, so
 *  the literal is the same value whatever the source spelling was. */
function dartString(value: string): string {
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
