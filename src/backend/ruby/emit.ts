/** Setu compiler — the Ruby 3.3 backend: expressions, statements and declarations (WP-096).
 *
 * `emitRubyModule(hir)` lowers one HIR module to Ruby source text. The input is the same
 * `HirModule` the JavaScript (`src/backend/js/emit.ts`), Python (`src/backend/py/emit.ts`),
 * TypeScript (`src/backend/ts/emit.ts`), Java (`src/backend/java/emit.ts`), Go
 * (`src/backend/go/emit.ts`) and Kotlin (`src/backend/kotlin/emit.ts`) backends take from
 * `src/hir/lower.ts`, and the set of constructs is the one those backends emit: literals,
 * identifiers, binary and unary operators, calls, member access and indexing, `if`/`else`
 * (statement and expression), `while`, `for`, blocks, `let`, `return`, `throw`/`try`/`catch`,
 * `guard`, `defer`, functions, lambdas, the pipe operator, string literals and the Option/Result
 * constructors and accessors of the runtime shim. The plan's mapping for this target
 * (`docs/setu-plan/04-backends/ruby.md`, BACK-012) is "emits plain classes", so the backend also
 * emits:
 *
 *   struct Point { x: int, y: int }   `Point = Struct.new(:x, :y)` inside `module Setu`
 *   enum Shape { Circle(float), Empty }
 *     `class Shape` with one class method per variant, `Shape.circle(2.5)` a tagged SetuValue
 *   `match n { 0 => "zero", _ => "small" }`   a Ruby `case` with `when` conditions
 *   `guard c else { .. }`   `unless Setu.truthy(c)` ... `end`
 *   `defer cleanup()`   an `ensure` clause at the end of the enclosing function body
 *   `if !c { .. }`   `unless Setu.truthy(c)` ... `end`
 *
 * ## The shape of the emitted file
 *
 * Ruby has modules and top-level constants, so a module becomes one `.rb` file (`RUBY_FILE_NAME`)
 * in five parts:
 *
 *   1. the header comment;
 *   2. `module Setu`, which opens the file and holds everything below;
 *   3. the runtime shim (`src/backend/ruby/runtime.ts`) — `SetuValue`, `SetuError`, `NONE` and the
 *      module functions — unless `runtime: "none"`;
 *   4. the module's structs and enums, in source order, then its functions and constants;
 *   5. `def self.main`, the module initialiser (the top-level statements of the Setu file), and
 *      the closing `end`; then `Setu.main if $PROGRAM_NAME == __FILE__`, so `ruby file.rb` runs
 *      the module and `require`ing the file does not.
 *
 * ## The value model: plain Ruby objects, one module of helpers
 *
 * Every Setu value is a plain Ruby object and every operation on a value is a module function of
 * `Setu`, so no expression's Ruby type depends on a type the emitter would have to infer:
 *
 *   `a + b`           `Setu.add(a, b)`
 *   `a < b`           `Setu.lt(a, b)`
 *   `-x`              `Setu.neg(x)`
 *   `!x`              `!Setu.truthy(x)`
 *   `a == b`          `Setu.eq(a, b)`
 *   `a and b`         `(Setu.truthy(a) && Setu.truthy(b))`
 *   `x[i]`            `Setu.index(x, i)`
 *   `p.x`             `Setu.member(p, "x")`
 *   `f(x)`            `Setu.f(x)` for a function of the module, else `Setu.call(f, x)`
 *   `f()` of a lambda `Setu.call(inc, 41)`
 *
 * An Option and a Result are `SetuValue` instances (`:none`, `:some`, `:ok`, `:err`), an enum
 * variant is a `SetuValue` whose tag is the qualified variant name (`"Shape::Circle"`), and a
 * struct is a Ruby `Struct` — a plain class with one member per field. Nothing in the shim needs
 * a type the emitter would have to know.
 *
 * ## `if`, `unless`, `while`, `each`, `case`
 *
 * Ruby's `if`, `case` and `begin` are expressions, so an if-expression is
 * `(if <cond> ... else ... end)`, a block in value position is `(begin ... end)`, and a `match`
 * is a `case` with no subject over a bound subject:
 *
 *   match n { 0 => "zero", _ if n > 10 => "big", _ => "small" }
 *     (begin
 *       __setu_subject0 = n
 *       case
 *       when Setu.eq(__setu_subject0, 0)
 *         "zero"
 *       when Setu.truthy(Setu.gt(n, 10))
 *         "big"
 *       else
 *         "small"
 *       end
 *     end)
 *
 * The condition of an arm, in source order: a wildcard is `when true`, a name is `when true`
 * with the subject bound in the arm's body, a literal is `Setu.eq(subject, <literal>)`, an enum
 * variant is `Setu.is_variant(subject, "Enum::Variant")`, a struct pattern is
 * `subject.is_a?(Struct)` with each field bound in the body, and a guard appends
 * `&& Setu.truthy(guard)` to the inner condition. A binding is a fresh `__setu_bN` local declared
 * in a `(begin ... end)` around the body, and the arm's body is emitted with the bound name
 * renamed to it, so a pattern binding shadows an outer name exactly as it does in Setu. A guard
 * that mentions a bound name is emitted with the same rename inside a `(begin ... end)` in the
 * condition, so `Point { x, y } if x == 0` works. An arm after a catch-all arm is E9802 and is
 * dropped, and a `case` with no catch-all arm gets a trailing `else` with `Setu.no_match`,
 * because the emitter reads every `match` as a value.
 *
 * `for` is `Setu.iterable(x).each do |v| ... end`; `while` is `while Setu.truthy(c) ... end`;
 * `guard` and an `if` whose condition is a `!` with no else branch are `unless`; a bare block
 * statement is `begin ... end`; `try`/`catch` is `begin ... rescue StandardError => e ... end`.
 *
 * ## `defer` is `ensure`
 *
 * The plan maps `defer` to `ensure`. A `defer` at the top level of a function body (or of the
 * module initialiser) is collected and emitted as an `ensure` clause of a `begin` that wraps the
 * rest of the body, in reverse source order, so it runs on a normal return and on a `throw`
 * alike. A `defer` anywhere else — inside a loop, a branch, a block, a lambda or a match arm — has
 * no Ruby form in this package and is E9802.
 *
 * ## What this backend does not emit (E98xx)
 *
 * The diagnostic records are `src/backend/ruby/diagnostics.ts` (E9801-E9808):
 *
 *   E9801  a declaration kind outside functions, constants, type aliases, structs and enums
 *          (a trait, an impl, an agent), and a `const` whose name is not a Ruby constant name
 *   E9802  a construct with no Ruby form in this package: a `defer` outside a function body, an
 *          `async fn`, a `for`-loop pattern that is not a name or a wildcard, an arm after a
 *          catch-all arm, a pipe into a non-callable expression, an assignment to a non-place
 *          expression, a literal the emitter cannot read
 *   E9803  an operator the emitter does not map
 *   E9804  a second catch clause (the first only is emitted)
 *   E9805  an import (kept as a comment)
 *   E9806  a named argument (passed positionally, because the emitted function takes positional
 *          parameters only)
 *   E9807  a struct or variant construction with the wrong number of arguments
 *   E9808  a match pattern with no Ruby `case` branch, a nested pattern inside a struct pattern,
 *          a field the struct does not have, an enum pattern whose enum is not declared
 *
 * ## `async` and the plan's feature matrix
 *
 * BACK-012 maps `async` to fibers (shim). The HIR of this commit carries one concurrency signal,
 * `HirFunction.async`, and no `await` node, so a fiber could never be resumed by emitted code;
 * the emitter therefore reports E9802 for an `async fn` and emits it as a sequential function
 * rather than inventing a semantics nothing can consume. A fiber mapping is a later package.
 *
 * ## Gaps of the value model
 *
 *   - types, generics and effects are erased: every value is a plain Ruby object and nothing
 *     checks a type at compile time;
 *   - a Setu `let` with no initialiser is `Setu::NONE`, so reading it before the compiler's
 *     definite-assignment rule rejects it would see `None` rather than a nil;
 *   - a top-level `const` is a Ruby constant inside `module Setu`, so its initialiser runs when
 *     the file loads, before `Setu.main` runs;
 *   - an integer division truncates toward zero (Setu's `/`), not Ruby's floor division, and a
 *     modulo takes the sign of the dividend;
 *   - a struct field is named as Setu spelled it, and read through `Setu.member`, so a field
 *     called `class` is `point[:class]` and never `Object#class`;
 *   - an enum variant's `tag` is the qualified name (`"Shape::Circle"`), not the bare variant
 *     name;
 *   - the emitted file is one Ruby module, so two Setu modules cannot share one Ruby process
 *     without a name clash on `Setu`; a program-level emitter is not part of WP-096;
 *   - no Ruby toolchain is available to this project's sandbox, so the acceptance test checks the
 *     emitted text structurally (balanced `end`s and braces, one `module Setu`, every `Setu.x`
 *     helper the text names is defined by the file) rather than running it.
 *
 * Plan: BACK-012 (Ruby 3.3 backend), WP-096.
 */

import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirDeferStmt,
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
  RUBY_BACKEND_DIAGNOSTIC_RECORDS,
  type RubyBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  CAUGHT_NAME,
  ERROR_TYPE_NAME,
  RUNTIME_NAME,
  RUNTIME_NONE,
  RUBY_FILE_NAME,
  VALUE_TYPE_NAME,
  runtimeLines,
} from "./runtime.js";

export {
  RUBY_BACKEND_DIAGNOSTIC_RECORDS,
  type RubyBackendDiagnosticCode,
} from "./diagnostics.js";

/** Options of one emit run. */
export interface RubyEmitOptions {
  /** `"inline"` (the default) puts the runtime shim inside `module Setu` above the module's own
   *  declarations, so the emitted file runs on its own; `"none"` omits it, for a caller that
   *  provides the `Setu` helpers itself. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the Ruby text and the pass's own diagnostics. */
export interface RubyEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- operators ---------------------------------------------------------------------------------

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

/** The assignment operators Setu writes, which all have a Ruby form. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result accessor methods, by the runtime helper each lowers to. Every other method
 *  name is an ordinary member call, which the shim's `member`/`call` pair resolves at run time. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "unwrap",
  unwrapOr: "unwrap_or",
  unwrapOrElse: "unwrap_or_else",
  unwrapErr: "unwrap_err",
  expect: "expect",
  expectErr: "expect_err",
  isOk: "is_ok",
  isErr: "is_err",
  isSome: "is_some",
  isNone: "is_none",
};

// ---- names -------------------------------------------------------------------------------------

/** The Ruby keywords. A Setu name spelled like one is emitted with a trailing underscore. */
const RUBY_KEYWORDS: ReadonlySet<string> = new Set([
  "BEGIN",
  "END",
  "__ENCODING__",
  "__END__",
  "__FILE__",
  "__LINE__",
  "alias",
  "and",
  "begin",
  "break",
  "case",
  "class",
  "def",
  "defined?",
  "do",
  "else",
  "elsif",
  "end",
  "ensure",
  "false",
  "for",
  "if",
  "in",
  "module",
  "next",
  "nil",
  "not",
  "or",
  "redo",
  "rescue",
  "retry",
  "return",
  "self",
  "super",
  "then",
  "true",
  "undef",
  "unless",
  "until",
  "when",
  "while",
  "yield",
]);

/** The names the emitted file already binds at the scope a Setu name could shadow them from: the
 *  module and its classes, the runtime helpers the emitted text calls, the Ruby names the emitted
 *  text spells, and `main`, which the module initialiser takes. A Setu name spelled like one of
 *  them is emitted with a trailing underscore. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  RUNTIME_NAME,
  VALUE_TYPE_NAME,
  ERROR_TYPE_NAME,
  "NONE",
  "Struct",
  "Data",
  "Object",
  "Kernel",
  "Array",
  "Hash",
  "String",
  "Integer",
  "Float",
  "Numeric",
  "Symbol",
  "Proc",
  "Method",
  "Range",
  "StandardError",
  "Exception",
  "main",
  "print",
  "puts",
  "p",
  "new",
  "to_s",
  "inspect",
  "method",
  "send",
  "public_send",
  "freeze",
  "raise",
  "lambda",
  "proc",
  "each",
  // the runtime shim's own module functions, which a Setu function of the same name would
  // overwrite on the same module
  "add",
  "call",
  "caught",
  "compare",
  "div",
  "eq",
  "err",
  "expect",
  "expect_err",
  "ge",
  "gt",
  "index",
  "index_set",
  "is_err",
  "is_float",
  "is_none",
  "is_ok",
  "is_some",
  "is_variant",
  "iterable",
  "le",
  "lt",
  "member",
  "mod",
  "mul",
  "neg",
  "no_match",
  "ok",
  "payload_of",
  "present?",
  "print_fn",
  "print_value",
  "set_member",
  "show",
  "show_value",
  "some",
  "sub",
  "tag_of",
  "thrown",
  "to_float",
  "to_int",
  "truthy",
  "unwrap",
  "unwrap_err",
  "unwrap_or",
  "unwrap_or_else",
  "variant",
]);

const INDENT = "  ";

/** What a block's statements produce: `return <value>` (a function body), the value as the last
 *  expression (a `(begin ... end)` or a lambda), or nothing (a loop body, a statement block). */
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
class RubyEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The module's own functions, by Setu name: a call to one is a direct `Setu.<name>` call. */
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

  /** The pattern bindings in scope, by Setu name: a match arm's body reads a bound name through
   *  the local the arm declared. */
  private renames: ReadonlyMap<string, string> = new Map();

  constructor(
    private readonly inlineRuntime: boolean,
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
    this.line("# Generated by the Setu Ruby backend (WP-096). Do not edit.");
    if (module.name !== null) this.line(`# Setu module: ${module.name}`);
    this.line(`# Run: ruby ${RUBY_FILE_NAME}`);
    this.line("");
    this.line(`module ${RUNTIME_NAME}`);
    if (this.inlineRuntime) {
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine, 1);
      this.line("");
    }
    this.emitImports(module);
    this.emitTypeDeclarations(module);
    this.line("# ---- declarations ----", 1);
    for (const declaration of module.declarations) this.emitDeclaration(declaration);
    this.line("# ---- module initialiser ----", 1);
    this.line("def self.main", 1);
    this.emitBody(module.init, 2, "discard");
    this.line("end", 1);
    this.line("end");
    this.line("");
    this.line(`${RUNTIME_NAME}.main if $PROGRAM_NAME == __FILE__`);
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The module's structs and enums as Ruby types, in source order, between the runtime shim and
   *  the module's own declarations: a struct is a `Struct.new`, an enum a plain class. */
  private emitTypeDeclarations(module: HirModule): void {
    const lines: string[] = [];
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") lines.push(...structLines(declaration));
      if (declaration.kind === "enum") lines.push(...enumLines(declaration));
      if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
    }
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length === 0) return;
    this.line("# ---- types (Setu structs and enums) ----", 1);
    for (const text of lines) this.line(text, 1);
    this.line("");
  }

  /** The import section: an import is not mapped to Ruby declarations yet, so it is a comment and
   *  an E9805 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    for (const imported of module.imports) {
      this.report("E9805", imported.span, `import ${imported.path}`);
      this.line(`# import ${imported.path} is not mapped by the Ruby backend yet.`, 1);
    }
    this.line("");
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const": {
        const name = declaration.name;
        if (!/^[A-Z]/.test(name) || RESERVED_NAMES.has(name)) {
          this.report("E9801", declaration.span, `const '${name}' whose name is not a Ruby constant`);
          this.line(
            `# const '${name}' is not emitted: a Ruby constant name starts with an uppercase letter.`,
            1,
          );
          return;
        }
        this.line(`${name} = ${this.expr(declaration.value)}`, 1);
        return;
      }
      case "typeAlias":
        this.line(
          `# type ${declaration.name} = ${typeText(declaration.type)} -- erased: every Setu value is a plain Ruby object.`,
          1,
        );
        return;
      case "struct":
      case "enum":
        // The type itself is declared above, beside the runtime shim; this notes where it went.
        this.line(
          `# ${declaration.kind} ${declaration.name} -> ${declaration.kind === "struct" ? "Struct" : "class"} ${rubyTopName(declaration.name)} (above).`,
          1,
        );
        return;
      default:
        this.report("E9801", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `# ${declaration.kind} '${declaration.name}' is not emitted by the Ruby backend yet.`,
          1,
        );
        return;
    }
  }

  /** One function: `def self.name(params)` inside `module Setu`. An `async fn` has no fiber
   *  mapping yet, so it is reported (E9802) and emitted as a sequential function. */
  private emitFunction(fn: HirFunction): void {
    if (fn.async) {
      this.report("E9802", fn.span, `async fn '${fn.name}'`);
      this.line(
        "# async fn: a fiber mapping needs an await the HIR does not have yet; the body runs sequentially.",
        1,
      );
    }
    const name = rubyTopName(fn.name);
    const params = fn.params.map((param) => rubyIdent(param.name)).join(", ");
    this.line(params.length === 0 ? `def self.${name}` : `def self.${name}(${params})`, 1);
    this.emitBody(fn.body, 2, "return");
    this.line("end", 1);
    this.line("", 1);
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function or of the module initialiser: a block whose top-level `defer`
   *  statements become an `ensure` clause around the rest. */
  private emitBody(block: HirBlock, depth: number, mode: BlockMode): void {
    const defers = block.statements.filter(
      (statement): statement is HirDeferStmt => statement.kind === "deferStmt",
    );
    if (defers.length === 0) {
      this.emitBlock(block, depth, mode);
      return;
    }
    const rest = block.statements.filter((statement) => statement.kind !== "deferStmt");
    this.line("begin", depth);
    this.emitBlock({ ...block, statements: rest }, depth + 1, mode);
    this.line("ensure", depth);
    // A `defer` inside a `defer` body is not covered by the same `ensure`; it is reported.
    for (const deferred of [...defers].reverse()) {
      this.emitBlock(deferred.body, depth + 1, "discard");
    }
    this.line("end", depth);
  }

  /** The statements of a block and then its value, in the shape `mode` asks for. */
  private emitBlock(block: HirBlock, depth: number, mode: BlockMode): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    if (block.value !== null) {
      if (mode === "return") this.line(`return ${this.expr(block.value)}`, depth);
      else if (mode === "discard" && block.value.kind === "assign") {
        this.line(this.assign(block.value, false), depth);
      } else this.line(this.expr(block.value), depth);
      return;
    }
    if (mode === "return" && !bodyReturns(block)) this.line(`return ${RUNTIME_NONE}`, depth);
    if (mode === "value" && !blockExits(block)) this.line(RUNTIME_NONE, depth);
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const init =
          stmt.initializer === null ? RUNTIME_NONE : this.expr(stmt.initializer);
        this.line(`${rubyIdent(stmt.name)} = ${init}`, depth);
        return;
      }
      case "exprStmt":
        // Ruby's assignment is a statement as well as an expression, so the statement form is the
        // assignment itself, with no parentheses around it.
        if (stmt.expression.kind === "assign") {
          this.line(this.assign(stmt.expression, false), depth);
          return;
        }
        this.line(this.expr(stmt.expression), depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while ${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})`, depth);
        this.emitBlock(stmt.body, depth + 1, "discard");
        this.line("end", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(
          `${RUNTIME_NAME}.iterable(${this.expr(stmt.iterable)}).each do |${binding}|`,
          depth,
        );
        this.emitBlock(stmt.body, depth + 1, "discard");
        this.line("end", depth);
        return;
      }
      case "returnStmt":
        this.line(
          stmt.value === null
            ? `return ${RUNTIME_NONE}`
            : `return ${this.expr(stmt.value)}`,
          depth,
        );
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`raise ${RUNTIME_NAME}.thrown(${this.expr(stmt.value)})`, depth);
        return;
      case "deferStmt":
        // A top-level `defer` of a function body was taken by `emitBody` and became an `ensure`.
        this.report("E9802", stmt.span, "'defer' outside the top level of a function body");
        this.line(
          "# defer is emitted as an ensure clause only at the top level of a function body.",
          depth,
        );
        return;
      case "guardStmt":
        this.line(`unless ${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})`, depth);
        this.emitBlock(stmt.body, depth + 1, "discard");
        this.line("end", depth);
        return;
      case "block":
        // A bare `{ ... }` is a block statement; `begin ... end` is Ruby's plain block form.
        this.line("begin", depth);
        this.emitBlock(stmt, depth + 1, "discard");
        this.line("end", depth);
        return;
    }
  }

  /** `if` with its `elsif` chain, each branch a block. An `if` whose condition is a negation and
   *  which has no else branch reads as `unless`. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    if (
      stmt.else === null &&
      stmt.condition.kind === "unary" &&
      stmt.condition.op === "!"
    ) {
      this.line(`unless ${RUNTIME_NAME}.truthy(${this.expr(stmt.condition.operand)})`, depth);
      this.emitBlock(stmt.then, depth + 1, "discard");
      this.line("end", depth);
      return;
    }
    let current: HirIfStmt = stmt;
    this.line(`if ${RUNTIME_NAME}.truthy(${this.expr(current.condition)})`, depth);
    this.emitBlock(current.then, depth + 1, "discard");
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("end", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`elsif ${RUNTIME_NAME}.truthy(${this.expr(current.condition)})`, depth);
        this.emitBlock(current.then, depth + 1, "discard");
        continue;
      }
      this.line("else", depth);
      this.emitBlock(otherwise, depth + 1, "discard");
      this.line("end", depth);
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `__item` for the wildcard. */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return rubyIdent(pattern.name);
    if (pattern.kind === "wildcardPat") return "__item";
    this.report("E9802", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `begin ... rescue StandardError => e ... end`: the first catch clause only (E9804). The
   *  clause binds the *Setu* value, so the emitter rebinds the name through `Setu.caught`. */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("begin", depth);
    this.emitBlock(stmt.body, depth + 1, "discard");
    const first = stmt.catches[0];
    if (stmt.catches.length > 1) {
      this.report("E9804", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    this.line(`rescue StandardError => ${CAUGHT_NAME}`, depth);
    if (first === undefined) {
      this.line("end", depth);
      return;
    }
    if (first.name !== null) {
      this.line(`${rubyIdent(first.name)} = ${RUNTIME_NAME}.caught(${CAUGHT_NAME})`, depth + 1);
    }
    this.emitBlock(first.body, depth + 1, "discard");
    this.line("end", depth);
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident": {
        // A pattern binding shadows the outer name the arm was written in.
        const renamed = this.renames.get(node.name);
        if (renamed !== undefined) return renamed;
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return RUNTIME_NONE;
        // A bare `print` is the shim's function value; a module that declares its own `print`
        // wins, because `functions` holds the module's own names.
        if (node.name === "print" && !this.functions.has("print")) {
          return `${RUNTIME_NAME}.print_fn`;
        }
        // A function of the module used as a value is a Ruby Method object, which `Setu.call`
        // invokes like a lambda.
        if (this.functions.has(node.name)) {
          return `${RUNTIME_NAME}.method(${rubyString(rubyTopName(node.name))})`;
        }
        return rubyIdent(node.name);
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
        return `${RUNTIME_NAME}.index(${object}, ${index})`;
      }
      case "listLiteral":
        this.report("E9802", node.span, "list literal");
        return "nil";
      case "matchExpr":
        return this.matchExpr(node);
    }
  }

  /** A literal, re-spelled for Ruby: `true`/`false` are Ruby's, `none` is the runtime's empty
   *  Option, a string a Ruby string literal holding the same value, a char a one-character
   *  string, a byte its numeric value, an int a decimal literal and a float a Ruby float literal. */
  private literal(node: HirLiteral): string {
    const text = this.literalText(node.literalKind, node.text);
    if (text === null) {
      this.report("E9802", node.span, `${node.literalKind} literal ${node.text}`);
      return RUNTIME_NONE;
    }
    return text;
  }

  /** The Ruby text of a literal of `kind` spelled `text`, or `null` when the emitter cannot read
   *  it (the caller reports). The same helper spells a literal match arm, so a literal pattern
   *  and the value it compares against always come out the same way. */
  private literalText(kind: HirLiteral["literalKind"], text: string): string | null {
    switch (kind) {
      case "none":
        return RUNTIME_NONE;
      case "bool":
        return text === "true" ? "true" : "false";
      case "int":
        return rubyInt(text);
      case "float":
        return rubyFloat(text);
      case "string":
      case "char":
        return rubyString(decodeEscapes(quotedContent(text, 1)));
      case "rawString":
        return rubyString(decodeRawString(text));
      case "multilineString":
        return rubyString(decodeEscapes(quotedContent(text, 3)));
      case "byte": {
        const value = decodeByte(text);
        return value === null ? null : `${value}`;
      }
    }
  }

  private member(node: HirMember): string {
    // A unit variant read as a value (`Shape.Empty`) is that variant's object.
    const variant = this.variantOf(node);
    if (variant !== null) {
      if (variant.arity > 0) {
        this.report(
          "E9807",
          node.span,
          `enum variant '${variant.enumName}.${node.name}' takes ${variant.arity} argument(s), got 0`,
        );
        return RUNTIME_NONE;
      }
      return variant.rubyName;
    }
    const object = this.expr(node.object);
    return `${RUNTIME_NAME}.member(${object}, ${rubyString(node.name)})`;
  }

  /** The enum variant a member expression names (`Shape.Circle`), when the enum is declared in
   *  this module and has that variant; `null` otherwise, so the member stays an ordinary member
   *  access. */
  private variantOf(
    node: HirMember,
  ): { enumName: string; arity: number; rubyName: string } | null {
    if (node.object.kind !== "ident") return null;
    const enumDecl = this.enums.get(node.object.name);
    if (enumDecl === undefined) return null;
    const variant = enumDecl.variants.find((candidate) => candidate.name === node.name);
    if (variant === undefined) return null;
    return {
      enumName: enumDecl.name,
      arity: variant.payload.length,
      rubyName: `${rubyTopName(enumDecl.name)}.${variantMethod(variant.name)}`,
    };
  }

  /** Report E9807 when a construction supplies a number of arguments other than the one the Ruby
   *  Struct or the variant's class method takes. The construction is emitted as written either
   *  way. */
  private checkArity(what: string, expected: number, actual: number, span: Span): void {
    if (expected === actual) return;
    this.report("E9807", span, `${what} takes ${expected} argument(s), got ${actual}`);
  }

  /** A fresh temporary: `__setu_subject0`, `__setu_b1`, ... */
  private nextTemp(): number {
    const value = this.tempCount;
    this.tempCount += 1;
    return value;
  }

  private call(node: HirCall): string {
    return this.callText(node.callee, node.args, []);
  }

  /** A call of `callee` with its arguments, after `prefix` (the piped value, when there is one).
   *  A module function is a `Setu.<name>` call; `print`, the Option/Result constructors and the
   *  accessors are the runtime's; `Point(1, 2)` is `Point.new(1, 2)`; `Shape.Circle(2.5)` is the
   *  variant's class method; any other callee is a function value, invoked through
   *  `Setu.call`. */
  private callText(callee: HirExpr, args: readonly HirArg[], prefix: readonly string[]): string {
    if (callee.kind === "ident") {
      const name = callee.name;
      // `Point(1, 2)` on a struct is the Struct class's constructor.
      const struct = this.structs.get(name);
      if (struct !== undefined) {
        const rendered = this.callArgs(args, prefix);
        this.checkArity(`struct '${name}'`, struct.fields.length, rendered.length, callee.span);
        return `${rubyTopName(name)}.new(${rendered.join(", ")})`;
      }
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        const rendered = this.callArgs(args, prefix);
        return `${RUNTIME_NAME}.${ctor}(${rendered.join(", ")})`;
      }
      if (name === "None") return RUNTIME_NONE;
      const fn = this.functions.get(name);
      if (fn !== undefined) {
        const rendered = this.callArgs(args, prefix);
        return `${RUNTIME_NAME}.${rubyTopName(name)}(${rendered.join(", ")})`;
      }
      if (name === "print") {
        const rendered = this.callArgs(args, prefix);
        return `${RUNTIME_NAME}.print_value(${rendered.join(", ")})`;
      }
      const rendered = this.callArgs(args, prefix);
      return `${RUNTIME_NAME}.call(${[rubyIdent(name), ...rendered].join(", ")})`;
    }
    if (callee.kind === "member") {
      // `Shape.Circle(2.5)` is the variant's class method; a unit variant is the method's value.
      const variant = this.variantOf(callee);
      if (variant !== null) {
        const rendered = this.callArgs(args, prefix);
        this.checkArity(
          `enum variant '${variant.enumName}.${callee.name}'`,
          variant.arity,
          rendered.length,
          callee.span,
        );
        return variant.arity === 0
          ? variant.rubyName
          : `${variant.rubyName}(${rendered.join(", ")})`;
      }
      const method = RESULT_METHODS[callee.name];
      if (method !== undefined) {
        const receiver = this.expr(callee.object);
        const rendered = this.callArgs(args, prefix);
        return `${RUNTIME_NAME}.${method}(${[receiver, ...rendered].join(", ")})`;
      }
    }
    const renderedCallee = this.expr(callee);
    const rendered = this.callArgs(args, prefix);
    return `${RUNTIME_NAME}.call(${[renderedCallee, ...rendered].join(", ")})`;
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one). The
   *  emitted function takes positional parameters only, so a named argument is passed
   *  positionally and reported as E9806. */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    for (const arg of args) {
      if (arg.name !== null) this.report("E9806", arg.span, `argument '${arg.name}'`);
      rendered.push(this.expr(arg.value));
    }
    return rendered;
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null).
    if (node.op === "??") {
      return `${RUNTIME_NAME}.unwrap_or(${left}, ${right})`;
    }
    // `==`/`!=` are Setu's structural equality: the shim compares Options, Results and lists by
    // shape, numbers by value, and the rest with Ruby's `==`.
    if (node.op === "==") return `${RUNTIME_NAME}.eq(${left}, ${right})`;
    if (node.op === "!=") return `!${RUNTIME_NAME}.eq(${left}, ${right})`;
    // `and`/`or` must not evaluate the right side when the left decides the answer, so they stay
    // Ruby's short-circuit operators over the shim's truthiness test.
    if (node.op === "and") {
      return `(${RUNTIME_NAME}.truthy(${left}) && ${RUNTIME_NAME}.truthy(${right}))`;
    }
    if (node.op === "or") {
      return `(${RUNTIME_NAME}.truthy(${left}) || ${RUNTIME_NAME}.truthy(${right}))`;
    }
    const arithmetic = ARITHMETIC_FUNCS[node.op];
    if (arithmetic !== undefined) {
      return `${RUNTIME_NAME}.${arithmetic}(${left}, ${right})`;
    }
    const compare = COMPARE_FUNCS[node.op];
    if (compare !== undefined) {
      return `${RUNTIME_NAME}.${compare}(${left}, ${right})`;
    }
    this.report("E9803", node.span, `operator '${node.op}'`);
    return RUNTIME_NONE;
  }

  private unary(node: HirUnary): string {
    const operand = this.expr(node.operand);
    switch (node.op) {
      case "!":
        return `!${RUNTIME_NAME}.truthy(${operand})`;
      case "-":
        return `${RUNTIME_NAME}.neg(${operand})`;
      case "+":
        // Unary plus is the identity on a number; the value model has no sign to flip.
        return operand;
      default:
        this.report("E9803", node.span, `operator '${node.op}'`);
        return RUNTIME_NONE;
    }
  }

  /** An `if` expression. Ruby's `if` is an expression already, so the branches are the block
   *  values and the whole form is parenthesised because `end` would otherwise close a call. */
  private ifExpr(node: HirIfExpr): string {
    const condition = `${RUNTIME_NAME}.truthy(${this.expr(node.condition)})`;
    const thenText = this.blockValue(node.then);
    const elseText =
      node.else.kind === "ifExpr" ? this.expr(node.else) : this.blockValue(node.else);
    return `(if ${condition}\n${indentLines([thenText])}\nelse\n${indentLines([elseText])}\nend)`;
  }

  /** A block in value position: its value expression, or a `(begin ... end)` when it has
   *  statements. */
  private blockValue(block: HirBlock): string {
    if (block.statements.length === 0) {
      return block.value === null ? RUNTIME_NONE : this.expr(block.value);
    }
    const statements = this.blockStatements(block, "value");
    return `(begin\n${indentLines(statements)}\nend)`;
  }

  /** A Setu lambda as a Ruby lambda: `->(x) { ... }`, parenthesised so a `do ... end` body never
   *  attaches to a surrounding call. A `return` inside the body returns from the lambda. */
  private lambda(node: HirLambda): string {
    const params = node.params.map((param) => rubyIdent(param.name)).join(", ");
    const body = node.body;
    const inner =
      body.kind === "block" ? this.blockStatements(body, "value") : [this.expr(body)];
    return `(->(${params}) do\n${indentLines(inner)}\nend)`;
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): string {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") return this.callText(right.callee, right.args, [left]);
    if (right.kind === "ident" || right.kind === "member") return this.callText(right, [], [left]);
    this.report("E9802", node.span, "pipe into a non-callable expression");
    return RUNTIME_NONE;
  }

  /** `target op value`. Ruby's assignment is an expression, so the expression form is the
   *  assignment parenthesised and the statement form is the bare assignment. A target that is not
   *  a name, a member or an index is E9802. */
  private assign(node: HirAssign, wrap: boolean): string {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E9803", node.span, `operator '${node.op}'`);
      return RUNTIME_NONE;
    }
    const value = this.expr(node.value);
    const target = node.target;
    const helper = ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add";
    if (target.kind === "index") {
      const object = this.expr(target.object);
      const index = this.expr(target.index);
      if (node.op === "=") {
        return `${RUNTIME_NAME}.index_set(${object}, ${index}, ${value})`;
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      const update = `${RUNTIME_NAME}.${helper}(${read}, ${value})`;
      return `${RUNTIME_NAME}.index_set(${object}, ${index}, ${update})`;
    }
    if (target.kind === "member") {
      const object = this.expr(target.object);
      const name = rubyString(target.name);
      if (node.op === "=") {
        return `${RUNTIME_NAME}.set_member(${object}, ${name}, ${value})`;
      }
      const read = `${RUNTIME_NAME}.member(${object}, ${name})`;
      const update = `${RUNTIME_NAME}.${helper}(${read}, ${value})`;
      return `${RUNTIME_NAME}.set_member(${object}, ${name}, ${update})`;
    }
    if (target.kind === "ident") {
      const name = this.renames.get(target.name) ?? rubyIdent(target.name);
      const statement =
        node.op === "="
          ? `${name} = ${value}`
          : `${name} = ${RUNTIME_NAME}.${helper}(${name}, ${value})`;
      return wrap ? `(${statement})` : statement;
    }
    this.report("E9802", node.span, "assignment to a non-place expression");
    return RUNTIME_NONE;
  }

  /** The statements of a block, one line each, rendered into a scratch buffer so the result can be
   *  indented and joined into an expression such as a `(begin ... end)` or a lambda body. */
  private blockStatements(block: HirBlock, mode: BlockMode): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      this.emitBlock(block, 0, mode);
      return [...this.lines];
    } finally {
      this.lines = saved;
    }
  }

  // ---- match ----------------------------------------------------------------------------------

  /** A `match` as a Ruby `case` with no subject over a bound subject. See the module comment for
   *  the condition of each arm shape and for the trailing `else` a `case` without a catch-all arm
   *  needs. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = `__setu_subject${this.nextTemp()}`;
    const lines: string[] = [];
    lines.push("(begin");
    lines.push(`${INDENT}${subject} = ${this.expr(node.subject)}`);
    lines.push(`${INDENT}case`);
    let catchAll = false;
    for (const arm of node.arms) {
      if (catchAll) {
        // A `when true` branch already matched every value, so the arms after it are dead; they
        // are left out and reported.
        this.report("E9802", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const compiled = this.compileArm(arm.pattern, subject);
      const body = this.armBody(arm, compiled.bindings);
      lines.push(`${INDENT}when ${compiled.condition}`);
      for (const part of indentLines([body]).split("\n")) lines.push(`${INDENT}${part}`);
      if (compiled.catchAll) catchAll = true;
    }
    if (!catchAll) {
      lines.push(`${INDENT}else`);
      lines.push(`${INDENT}${INDENT}${RUNTIME_NAME}.no_match`);
    }
    lines.push(`${INDENT}end`);
    lines.push("end)");
    return lines.join("\n");
  }

  /** The `when` condition of one match arm, the names it binds, and whether it matches every
   *  value (in which case no arm may follow it). */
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
            "E9808",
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
            "E9808",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return { condition: "false", catchAll: false, bindings: [] };
        }
        return {
          condition: `${RUNTIME_NAME}.is_variant(${subject}, ${rubyString(`${enumDecl.name}::${variant.name}`)})`,
          catchAll: false,
          bindings: [],
        };
      }
      case "structPat": {
        const struct = this.structs.get(pattern.structName);
        if (struct === undefined) {
          this.report(
            "E9808",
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
              "E9808",
              given.span,
              `field '${given.name}' of struct pattern '${pattern.structName}'`,
            );
            continue;
          }
          // `Point { x }` binds the field's own name; `Point { x: a }` binds `a`.
          const bound = given.pattern;
          if (bound !== null && bound.kind !== "identPat") {
            this.report("E9808", given.span, `pattern '${bound.kind}' inside a struct pattern`);
            continue;
          }
          const name = bound === null ? given.name : bound.name;
          bindings.push(
            this.binding(
              name,
              `${RUNTIME_NAME}.member(${subject}, ${rubyString(field.name)})`,
            ),
          );
        }
        return {
          condition: `${subject}.is_a?(${rubyTopName(struct.name)})`,
          catchAll: false,
          bindings,
        };
      }
      case "guardPat": {
        const inner = this.compileArm(pattern.pattern, subject);
        const guard = this.withRenames(this.renameMap(inner.bindings), () =>
          this.expr(pattern.guard),
        );
        // A guard that reads a name its own pattern binds evaluates inside a `(begin ... end)`
        // that declares those bindings, so `Point { x, y } if x == 0` reads the bound field.
        const guardCondition =
          inner.bindings.length === 0
            ? `${RUNTIME_NAME}.truthy(${guard})`
            : `(begin\n${indentLines([...this.bindingLines(inner.bindings), `${RUNTIME_NAME}.truthy(${guard})`])}\nend)`;
        const condition =
          inner.condition === "true"
            ? guardCondition
            : `(${inner.condition} && ${guardCondition})`;
        // A guarded pattern is not unconditional, so no arm is dominated.
        return { condition, catchAll: false, bindings: inner.bindings };
      }
      default:
        this.report("E9808", pattern.span, `match pattern '${pattern.kind}'`);
        return { condition: "false", catchAll: false, bindings: [] };
    }
  }

  /** The body of one match arm: the arm's expression, with each name the pattern bound renamed to
   *  the local the arm declares, inside a `(begin ... end)` that declares them. */
  private armBody(arm: HirMatchArm, bindings: readonly ArmBinding[]): string {
    const body = this.withRenames(this.renameMap(bindings), () => this.expr(arm.body));
    if (bindings.length === 0) return body;
    return `(begin\n${indentLines([...this.bindingLines(bindings), body])}\nend)`;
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
    return bindings.map((binding) => `${binding.temp} = ${binding.value}`);
  }

  // ---- scoped state ---------------------------------------------------------------------------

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

  private report(code: RubyBackendDiagnosticCode, span: Span, detail: string): void {
    const record = RUBY_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Ruby source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline, and is the content of `setu_module.rb`. See the module comment for what
 * is emitted and what is reported. */
export function emitRubyModule(module: HirModule, options: RubyEmitOptions = {}): RubyEmitResult {
  const functions = new Map<string, HirFunction>();
  const structs = new Map<string, HirStruct>();
  const enums = new Map<string, HirEnum>();
  for (const declaration of module.declarations) {
    if (declaration.kind === "function") functions.set(declaration.name, declaration);
    if (declaration.kind === "struct") structs.set(declaration.name, declaration);
    if (declaration.kind === "enum") enums.set(declaration.name, declaration);
  }
  const emitter = new RubyEmitter((options.runtime ?? "inline") === "inline", functions, structs, enums);
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type declaration helpers -----------------------------------------------------------------

/** A Setu struct as a Ruby `Struct`: one member per field, in declaration order, so the fields
 *  are a plain class's members and `Setu.member` reads them by name. */
function structLines(struct: HirStruct): string[] {
  const name = rubyTopName(struct.name);
  const fields = struct.fields.map((field) => rubySymbol(field.name));
  const written = struct.fields
    .map((field) => `${field.name}: ${typeText(field.type)}`)
    .join(", ");
  return [
    `# struct ${struct.name} { ${written} }`,
    `${name} = Struct.new(${fields.join(", ")})`,
  ];
}

/** A Setu enum as a plain Ruby class with one class method per variant: the method builds the
 *  variant's `SetuValue`, whose tag is the qualified variant name (`"Shape::Circle"`) and whose
 *  payload is the array of its components. A unit variant's method takes no argument. */
function enumLines(declaration: HirEnum): string[] {
  const name = rubyTopName(declaration.name);
  const written = declaration.variants
    .map((variant) =>
      variant.payload.length === 0
        ? variant.name
        : `${variant.name}(${variant.payload.map(typeText).join(", ")})`,
    )
    .join(", ");
  const lines: string[] = [`# enum ${declaration.name} { ${written} }`];
  lines.push(`class ${name}`);
  let first = true;
  for (const variant of declaration.variants) {
    if (!first) lines.push("");
    first = false;
    const components = variant.payload.map((_, index) => `v${index}`);
    const tag = rubyString(`${declaration.name}::${variant.name}`);
    lines.push(`  # variant ${variant.name}`);
    lines.push(
      components.length === 0
        ? `  def self.${variantMethod(variant.name)}`
        : `  def self.${variantMethod(variant.name)}(${components.join(", ")})`,
    );
    lines.push(
      components.length === 0
        ? `    ${RUNTIME_NAME}.variant(${tag})`
        : `    ${RUNTIME_NAME}.variant(${tag}, ${components.join(", ")})`,
    );
    lines.push("  end");
  }
  lines.push("end");
  return lines;
}

// ---- name helpers -----------------------------------------------------------------------------

/** The Ruby spelling of a Setu name used as a local: a parameter, a `let`, a loop variable or a
 *  pattern binding. A name that is a Ruby keyword gets one trailing underscore, at every use, so
 *  the rename is consistent and never changes what a program means. */
function rubyIdent(name: string): string {
  if (RUBY_KEYWORDS.has(name)) return `${name}_`;
  return name;
}

/** The Ruby spelling of a Setu name the emitted file binds at module level: a function of the
 *  module, a struct or enum class. On top of the keywords, the names the module already binds —
 *  `Setu`, its classes and the runtime shim's module functions — get the same trailing
 *  underscore, so a Setu function named `add` is `Setu.add_` and never overwrites `Setu.add`. */
function rubyTopName(name: string): string {
  if (RUBY_KEYWORDS.has(name) || RESERVED_NAMES.has(name)) return `${name}_`;
  return name;
}

/** The Ruby method name of an enum variant: Ruby's method names start lowercase, so `Circle`
 *  becomes `circle` and `TwoWords` becomes `twoWords`. The variant's tag keeps its Setu name. */
function variantMethod(name: string): string {
  const first = name.charAt(0);
  const rest = name.slice(1);
  return first === "" ? name : `${first.toLowerCase()}${rest}`;
}

/** A Ruby symbol literal for `name`: `:x` when the name is a plain identifier, else the quoted
 *  form `:"..."`. */
function rubySymbol(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? `:${name}` : `:${rubyString(name)}`;
}

// ---- return analysis --------------------------------------------------------------------------

/** True when `stmt` cannot complete normally in statement position: it is a `return`, a `throw`,
 *  or an `if` whose every branch cannot. The emitter uses it to decide whether a value position
 *  needs a trailing `Setu::NONE`. A block's own value is discarded in statement position, so a
 *  block value does not count as an exit here. */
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

/** True when a value-returning body needs no trailing `return Setu::NONE`: the body has a value
 *  of its own (emitted as `return value`), or its last statement cannot complete. */
function bodyReturns(block: HirBlock): boolean {
  if (block.value !== null) return true;
  return blockExits(block);
}

// ---- type helper ------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Ruby depends on this text. */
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

/** Indent the lines of a nested expression by one level, so a `(begin ... end)` or a lambda body
 *  reads as a block. A multi-line text counts as several lines. */
function indentLines(lines: readonly string[]): string {
  const out: string[] = [];
  for (const text of lines) {
    for (const part of text.split("\n")) out.push(part.length === 0 ? "" : `${INDENT}${part}`);
  }
  return out.join("\n");
}

// ---- literal helpers --------------------------------------------------------------------------

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  // The opening delimiter as written: a string is double-quoted, a char literal single-quoted,
  // and a triple-quoted string opens with three double quotes.
  const open = text.slice(0, quotes);
  const content = text.slice(quotes);
  return content.endsWith(open) ? content.slice(0, content.length - quotes) : content;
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

/** A Ruby string literal for `value`: double-quoted, with a backslash, a quote, an interpolation
 *  opener (`#{`, `#@`, `#$`) and a control character escaped, and every non-ASCII character
 *  written as a `\u{...}` escape, so the literal is the same value whatever the source spelling
 *  was and whatever encoding Ruby reads it in. */
function rubyString(value: string): string {
  let out = '"';
  const chars = [...value];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? "";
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
      case "#": {
        // `#{`, `#@` and `#$` open a Ruby interpolation, so the hash is escaped when one follows.
        const next = chars[i + 1] ?? "";
        out += next === "{" || next === "@" || next === "$" ? "\\#" : "#";
        continue;
      }
      default:
        break;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || code > 0x7e) {
      out += `\\u{${code.toString(16)}}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

/** A Setu int literal as a Ruby Integer literal: the value in decimal, whatever base the source
 *  wrote it in, because Ruby reads a leading zero as octal (`017` is fifteen, not seventeen).
 *  Returns `null` when the text is not an integer the emitter can read. */
function rubyInt(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  try {
    return BigInt(cleaned).toString();
  } catch {
    return null;
  }
}

/** A Setu float literal as a Ruby Float literal. Ruby requires a digit before the decimal point,
 *  so `.5` is spelled `0.5`. Returns `null` when the text is not a finite number. */
function rubyFloat(text: string): string | null {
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
