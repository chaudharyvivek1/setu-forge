/** Setu compiler — the PHP 8.3 backend: expressions, statements and declarations (WP-095).
 *
 * `emitPhpModule(hir)` lowers one HIR module to PHP source text. The input is the same
 * `HirModule` the other backends take from `src/hir/lower.ts`, and the set of constructs is the
 * one they cover: literals, identifiers, binary and unary operators, calls, member access and
 * indexing, `if`/`else` (statement and expression), `while`, `for`, blocks, `let`, `return`,
 * function declarations, closures (a Setu lambda), the pipe operator, `match`, structs as
 * classes, enums as backed enums or classes, and the Option/Result constructors and accessors of
 * the runtime shim. Traits, impls, agents and type aliases with behaviour are not emitted
 * (E9701); `defer`, `guard`, `try`, `throw` and `async fn` are E9702.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR is
 * the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: everything is `mixed`
 *
 * PHP is dynamically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`). WP-095
 * therefore erases every Setu value to PHP's `mixed` and lowers every operator to a static method
 * of the runtime shim (`src/backend/php/runtime.ts`) that dispatches on the dynamic type of its
 * operands. Every Setu binding is a PHP variable, every Setu function is
 * `function f(mixed $a): mixed`, and every expression is a PHP expression.
 *
 * ## What is emitted
 *
 *   - `<?php`, then `declare(strict_types=1);`, then the header comment;
 *   - the runtime shim (`src/backend/php/runtime.ts`) — `SetuValue`, the tag an Option or a
 *     Result is, and `SetuRuntime`, the helper methods — in the same file, so `php module.php`
 *     runs the module on its own with no `require` and no include path;
 *   - a Setu `struct` as a `final class` with one promoted public `mixed` property per field, in
 *     the order the source wrote them, each defaulting to `null`. `Point(1, 2)` — a call of a
 *     struct name — is `new Point(1, 2)`;
 *   - a Setu `enum` whose variants all carry no payload as a PHP backed string enum
 *     (`enum Colour: string { case Red = "Red"; }`), so `Colour.Red` is `Colour::Red` and a
 *     `match` on it compares with PHP's own identity rule; an enum with a payload variant as a
 *     `final class` with a private constructor, a `public readonly string $variant`, a
 *     `public readonly array $payload` and one static factory per variant
 *     (`Shape::Circle($p0)`), so `Shape.Circle` is `Shape::Circle()` and `Shape.Circle(3)` is
 *     `Shape::Circle(3)`. Generics on a struct or an enum are erased;
 *   - every function declaration as `function name(mixed $a): mixed { ... }`. A body ends in a
 *     `return`, always: the block's value expression is the returned value and a body with no
 *     value ends in `return null;`, so the emitted function satisfies PHP's rule that a function
 *     with a return type returns on every path. A `global $x;` line is emitted at the top of the
 *     function when the body reads a module-level binding (a `const` or a top-level `let`),
 *     because PHP gives a function no access to the file's top-level variables otherwise;
 *   - every module-level `const` as `$NAME = ...;` and the module initialiser (the top-level
 *     statements) as PHP statements after the declarations, in source order;
 *   - `let` as `$name = init;` (or `$name = null;` when it has no initialiser), `if`/`else if`/
 *     `else`, `while (SetuRuntime::truthy(c))`, `for name in iterable` as
 *     `foreach (SetuRuntime::iterate(iterable) as $name)`, a nested block as a PHP block
 *     `{ ... }`, `return` as `return value;` or `return null;`;
 *   - a closure (a Setu lambda) as `static fn (mixed $x): mixed => expr` when its body is one
 *     expression — PHP's arrow function captures the variables it uses by value, automatically —
 *     and as `static function (mixed $x) use ($a): mixed { ... }` when its body is a block, with
 *     the `use` list computed from the names the body reads that it does not bind itself (see
 *     "The capture list" below);
 *   - an `if` expression as an immediately-invoked static closure
 *     `(static function () use ($c): mixed { if (...) { return a; } return b; })()`;
 *   - a `match` as PHP's own `match` expression over the subject, wrapped in an immediately-
 *     invoked static closure that evaluates the subject once:
 *
 *         (static function (mixed $setuSubject): mixed {
 *             return match (true) {
 *                 SetuRuntime::eq($setuSubject, 0) => "zero",
 *                 default => "other",
 *             };
 *         })($value)
 *
 *     The arms are tested in source order, which is what Setu's ordered arms mean; each arm is
 *     `SetuRuntime::eq($setuSubject, <label>)`, so a literal pattern compares by Setu's
 *     structural equality and an enum pattern compares against the enum case or factory. A `_`
 *     arm is PHP's `default`, an `x =>` binding arm is
 *     `default => (static fn (mixed $x): mixed => <body>)($setuSubject)`, and a match with no
 *     catch-all arm gets `default => SetuRuntime::noMatch($setuSubject)` — the exhaustiveness
 *     check is the type checker's, not this emitter's. A pattern PHP cannot test (a struct, a
 *     tuple, a list, an `or`, an `@`, a guarded pattern, a payload variant) is E9707 and its arm
 *     is left out; an arm after a catch-all arm is E9708 and is left out, because a PHP `default`
 *     matches every value whatever its position;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as PHP's `true`/`false`; `none` and a bare `None` as `SetuRuntime::none()`;
 *     an int or float literal as written; a string literal re-encoded as a PHP double-quoted
 *     string literal, so the value is the same whatever escapes the source used; a triple-quoted
 *     string as a PHP string literal of its decoded content; a raw string as the string its raw
 *     escapes decode to; a char literal as a one-character string; a byte literal as its numeric
 *     value;
 *   - every operator as a runtime helper: `+ - * / %` as `SetuRuntime::add/sub/mul/div/mod`
 *     (`/` on two ints is PHP's `intdiv`, and `+` on two strings concatenates), `< <= > >=` as
 *     `SetuRuntime::lt/le/gt/ge`, `==`/`!=` as `SetuRuntime::eq(a, b)` / `!SetuRuntime::eq(a, b)`
 *     because Setu equality is structural, `!` as `SetuRuntime::not`, unary `-`/`+` as
 *     `SetuRuntime::neg`/`pos`, `and`/`or` as `(SetuRuntime::truthy(a) && SetuRuntime::truthy(b))`
 *     / `(SetuRuntime::truthy(a) || SetuRuntime::truthy(b))` (short-circuiting is preserved: PHP's
 *     `&&` and `||` evaluate their right operand lazily), and `a ?? b` as
 *     `SetuRuntime::unwrapOr(a, b)`, the default of an absent Option;
 *   - a condition that is not already a comparison or a negation is wrapped in
 *     `SetuRuntime::truthy`, because Setu truthiness is not PHP's;
 *   - `x[i]` as the bounds-checked `SetuRuntime::index(x, i)`, `x[i] = v` as
 *     `SetuRuntime::indexSet(x, i, v)`, and `p.x` / `p.x = v` as
 *     `SetuRuntime::field(p, "x")` / `SetuRuntime::fieldSet(p, "x", v)` — the field of a struct
 *     class or of an array-shaped record, read the same way because the emitter does not know
 *     the type of `p`. A member whose receiver is a module enum's name is the enum case instead;
 *   - an assignment in expression position as a parenthesised PHP assignment
 *     `($x = v)` — PHP has assignment expressions, so this is not a diagnostic;
 *   - `Some`/`Ok`/`Err` as `SetuRuntime::some/ok/err`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's methods (`x.unwrapOr(0)` becomes `SetuRuntime::unwrapOr(x, 0)`);
 *   - `print(x)` as `SetuRuntime::write(x)`, which writes the Setu printable form;
 *   - a Setu name that is a PHP keyword, a PHP predefined name, `this`, or a name that starts with
 *     `Setu` or `setu` is emitted with one trailing underscore (`class` -> `class_`), at every
 *     use: a declaration, a reference, a parameter and a `for` binding. The rule is applied
 *     consistently, so the rename never changes what a program means.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the PHP and reported with a stable
 * E97xx diagnostic, so the caller can see that the output is incomplete. E89xx is the range the
 * backends own; the PHP backend takes the free block after the Kotlin backend's E9501-E9509,
 * E9701-E9708 (`src/backend/php/diagnostics.ts`):
 *
 *   E9701  a declaration this package does not emit (trait, impl, agent)
 *   E9702  an expression or statement this package does not emit (`defer`, `guard`, `throw`,
 *          `try`, an `async fn`, a for-loop pattern other than a name or `_`, a pipe whose right
 *          side is not callable, a compound assignment to an index or a field, an enum variant
 *          the module does not declare, a byte literal that cannot be read)
 *   E9703  an operator the PHP backend does not map
 *   E9704  a call target the PHP backend has no form for
 *   E9705  an import (kept as a comment; the standard library is not lowered to PHP yet)
 *   E9706  a named argument (the value is emitted positionally and the name is dropped)
 *   E9707  a match arm pattern a PHP match cannot test
 *   E9708  a match arm after a catch-all arm
 *
 * ## The capture list
 *
 * A PHP closure does not capture an enclosing variable unless the `use (...)` list names it, and
 * PHP's arrow function (`fn`) captures every variable its body reads, by value, on its own. The
 * emitter therefore emits an arrow function when a lambda's body is one expression, and for a
 * block body — and for the closure an `if` expression or a `match` becomes — it computes the
 * capture list: every name the body reads as a value, minus the parameters and the bindings
 * (`let`, a `for` pattern, a nested lambda's parameters) of that body, minus the module's
 * functions, structs and enums, minus the builtins. The analysis is deliberately simple and it is
 * a heuristic: a binding of a nested lambda that shadows a name the outer body also reads is
 * treated as bound, so the outer read is not captured. It is recorded as a gap rather than
 * hidden.
 *
 * ## Gaps
 *
 *   - PHP has no block scope: a Setu `let` is a PHP assignment, so a `let` in a nested block
 *     overwrites a binding of the same name in the enclosing block instead of shadowing it;
 *   - a `let` bound to an array is copied by PHP's value semantics, so `SetuRuntime::indexSet` or
 *     `fieldSet` on an array-shaped value writes to a copy. A struct is a class, and a class
 *     value is a handle, so `fieldSet` on a struct does write through;
 *   - a struct field is a mutable public property, not a `readonly` one: the plan's mapping says
 *     `readonly` classes (BACK-011), and `p.x = v` is emitted through `SetuRuntime::fieldSet`,
 *     which a readonly class would refuse at runtime. The class is `final` and its fields are
 *     typed `mixed`;
 *   - a failure is a `RuntimeException` whose message starts `setu: `, because Setu's `throw` and
 *     `try` are not emitted yet (E9702);
 *   - `async fn` is emitted as an ordinary function and reported E9702; PHP fibers are the plan's
 *     mapping (BACK-011) and belong to the work package that adds them;
 *   - there is no source map (the plan's matrix says "none" for this target);
 *   - the emitter is not registered in `src/build/targets.ts`: that file belongs to another work
 *     package, so `setuc --target php` is not wired up yet.
 *
 * Plan: BACK-011 (PHP 8.3 backend), WP-095.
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
  HirForStmt,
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
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import { hirChildren, type HirNode } from "../../hir/hir.js";
import { PHP_BACKEND_DIAGNOSTIC_RECORDS, type PhpBackendDiagnosticCode } from "./diagnostics.js";
import { RUNTIME_CLASS, RUNTIME_PREFIX, runtimeLines } from "./runtime.js";

/** The diagnostic codes of the PHP emitter, re-exported so a caller that imports the emitter can
 *  read the table from the same place. The records live in `./diagnostics.js`. */
export { PHP_BACKEND_DIAGNOSTIC_RECORDS, type PhpBackendDiagnosticCode };

/** Options of one emit run. */
export interface PhpEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so `php module.php`
   *  runs it on its own; `"none"` omits it, for a caller that includes the shim from another
   *  file. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the PHP text and the pass's own diagnostics. */
export interface PhpEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- operators ---------------------------------------------------------------------------------

/** The binary operators that lower to one runtime helper of the same shape. */
const BINARY_HELPERS: Readonly<Record<string, string>> = {
  "+": "add",
  "-": "sub",
  "*": "mul",
  "/": "div",
  "%": "mod",
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
};

/** The comparison and logical operators whose result is already a PHP `bool`, so a condition
 *  built from one needs no `SetuRuntime::truthy` wrapper. */
const BOOL_OPS: ReadonlySet<string> = new Set(["<", "<=", ">", ">=", "==", "!=", "and", "or"]);

/** The unary operators that lower to a runtime helper. */
const UNARY_HELPERS: Readonly<Record<string, string>> = {
  "!": "not",
  "-": "neg",
  "+": "pos",
};

/** The assignment operators, which the emitter maps to an assignment or a runtime helper. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E9704) and emitted as `SetuRuntime::methodCall`, because PHP
 *  has no method to call on a value whose class the emitter does not know. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "unwrap",
  unwrapOr: "unwrapOr",
  unwrapOrElse: "unwrapOrElse",
  unwrapErr: "unwrapErr",
  expect: "expect",
  isSome: "isSome",
  isNone: "isNone",
  isOk: "isOk",
  isErr: "isErr",
};

/** The names that are builtins of the Setu language rather than variables, so they are never a
 *  capture and never a call this backend does not map. */
const BUILTIN_NAMES: ReadonlySet<string> = new Set([
  "None",
  "Some",
  "Ok",
  "Err",
  "print",
  "true",
  "false",
]);

// ---- names -------------------------------------------------------------------------------------

/** The PHP keywords and predefined names. A Setu name spelled like one is emitted with a trailing
 *  underscore, at every use. The list is compared in lower case, because PHP keywords and function
 *  names are case-insensitive. */
const PHP_RESERVED: ReadonlySet<string> = new Set([
  "__class__",
  "__dir__",
  "__file__",
  "__function__",
  "__halt_compiler",
  "__line__",
  "__method__",
  "__namespace__",
  "__trait__",
  "abstract",
  "and",
  "array",
  "as",
  "bool",
  "break",
  "callable",
  "case",
  "catch",
  "class",
  "clone",
  "const",
  "continue",
  "declare",
  "default",
  "die",
  "do",
  "echo",
  "else",
  "elseif",
  "empty",
  "enddeclare",
  "endfor",
  "endforeach",
  "endif",
  "endswitch",
  "endwhile",
  "enum",
  "eval",
  "exit",
  "extends",
  "false",
  "final",
  "finally",
  "float",
  "fn",
  "for",
  "foreach",
  "function",
  "global",
  "goto",
  "if",
  "implements",
  "include",
  "include_once",
  "instanceof",
  "insteadof",
  "int",
  "interface",
  "isset",
  "iterable",
  "list",
  "match",
  "mixed",
  "namespace",
  "never",
  "new",
  "null",
  "numeric",
  "object",
  "or",
  "parent",
  "print",
  "private",
  "protected",
  "public",
  "readonly",
  "require",
  "require_once",
  "resource",
  "return",
  "self",
  "static",
  "string",
  "switch",
  "this",
  "throw",
  "trait",
  "true",
  "try",
  "unset",
  "use",
  "var",
  "void",
  "while",
  "xor",
  "yield",
]);

/** The temporary a `match` binds its subject to inside the closure the match is emitted as. It
 *  starts with the runtime prefix, so no Setu name can collide with it: the emitter renames every
 *  such name. */
const MATCH_SUBJECT = "setuSubject";

/** The loop variable of a `for` whose pattern binds no name (`_`). It starts with the runtime
 *  prefix for the same reason. */
const FOR_IGNORED = "setuItem";

const INDENT = "    ";

/** The PHP form of a Setu enum: whether it is a backed string enum (every variant unit) or a
 *  class with factories, and the payload arity of each variant. */
interface PhpEnumInfo {
  readonly name: string;
  readonly backed: boolean;
  readonly variants: ReadonlyMap<string, number>;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class PhpEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, so a call knows what it may emit by name. */
  private readonly functions: Set<string> = new Set();

  /** The module's structs, by Setu name, with their field names in source order. */
  private readonly structs: Map<string, readonly string[]> = new Map();

  /** The module's enums, by Setu name. */
  private readonly enums: Map<string, PhpEnumInfo> = new Map();

  /** The module-level `const` names. */
  private readonly consts: Set<string> = new Set();

  /** The names the module's top-level statements bind: its consts and its top-level `let`s. A
   *  function whose body reads one of these emits a `global` line for it. */
  private readonly moduleBindings: Set<string> = new Set();

  /** The names bound in the function or lambda being emitted, innermost last. A name in one of
   *  these is a PHP variable, so a call of it is `$name(...)`. */
  private readonly scopes: Set<string>[] = [];

  /** How many levels the lines being written are nested inside: the level of the statement a
   *  closure is part of. */
  private captureDepth = 0;

  /** The indentation level of the statement being emitted, so a closure body it holds is
   *  indented one level deeper and its closing brace lines up with the statement. */
  private currentDepth = 0;

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("<?php");
    this.line("");
    this.line("declare(strict_types=1);");
    this.line("");
    this.line("// Generated by the Setu PHP backend (WP-095). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.collectDeclarations(module);
    this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      this.line("");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    if (module.init.statements.length > 0 || module.init.value !== null) {
      this.line("");
      this.line("// ---- module initialiser ----");
      this.line("");
      this.pushScope();
      for (const statement of module.init.statements) this.emitStmt(statement, 0);
      const value = module.init.value;
      if (value !== null) this.line(`${this.expr(value)};`);
      this.popScope();
    }
    const body: string[] = [];
    for (const text of this.lines) {
      if (text === "" && body.length >= 1 && body[body.length - 1] === "") continue;
      body.push(text);
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** Read the module's declarations once: which names are functions, structs, enums and consts,
   *  so a call, a member access and a capture list know what a name means. */
  private collectDeclarations(module: HirModule): void {
    for (const declaration of module.declarations) {
      switch (declaration.kind) {
        case "function":
          this.functions.add(declaration.name);
          break;
        case "const":
          this.consts.add(declaration.name);
          break;
        case "struct":
          this.structs.set(
            declaration.name,
            declaration.fields.map((field) => field.name),
          );
          break;
        case "enum": {
          const variants = new Map<string, number>();
          for (const variant of declaration.variants) {
            variants.set(variant.name, variant.payload.length);
          }
          this.enums.set(declaration.name, {
            name: phpIdent(declaration.name),
            backed: declaration.variants.every((variant) => variant.payload.length === 0),
            variants,
          });
          break;
        }
        default:
          break;
      }
    }
    for (const name of this.consts) this.moduleBindings.add(name);
    for (const statement of module.init.statements) {
      if (statement.kind === "letStmt") this.moduleBindings.add(statement.name);
    }
  }

  /** The import section: an import is not mapped to a PHP include yet, so it is a comment and an
   *  E9705 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9705", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the PHP backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.currentDepth = 0;
        this.line(`$${phpIdent(declaration.name)} = ${this.expr(declaration.value)};`);
        this.line("");
        return;
      case "struct":
        this.emitStruct(declaration);
        return;
      case "enum":
        this.emitEnum(declaration);
        return;
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)}: erased, PHP has no alias for a mixed value.`,
        );
        this.line("");
        return;
      default:
        this.report("E9701", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the PHP backend yet.`,
        );
        this.line("");
        return;
    }
  }

  /** A struct as a `final class` with one promoted public `mixed` property per field, in source
   *  order. `Point(1, 2)` is `new Point(1, 2)`. */
  private emitStruct(node: HirStruct): void {
    const name = phpIdent(node.name);
    this.line(`final class ${name}`);
    this.line("{");
    if (node.fields.length === 0) {
      this.line(`${INDENT}public function __construct()`);
      this.line(`${INDENT}{`);
      this.line(`${INDENT}}`);
    } else {
      this.line(`${INDENT}public function __construct(`);
      for (const field of node.fields) {
        this.line(`${INDENT}${INDENT}public mixed $${phpIdent(field.name)} = null,`);
      }
      this.line(`${INDENT})`);
      this.line(`${INDENT}{`);
      this.line(`${INDENT}}`);
    }
    this.line("}");
    this.line("");
  }

  /** An enum as a backed string enum when every variant is unit, and as a class with one static
   *  factory per variant when a variant carries a payload. */
  private emitEnum(node: HirEnum): void {
    const info = this.enums.get(node.name);
    if (info === undefined) return;
    if (info.backed) {
      this.line(`enum ${info.name}: string`);
      this.line("{");
      for (const variant of node.variants) {
        this.line(`${INDENT}case ${phpIdent(variant.name)} = ${phpString(variant.name)};`);
      }
      this.line("}");
      this.line("");
      return;
    }
    this.line(`final class ${info.name}`);
    this.line("{");
    this.line(`${INDENT}private function __construct(`);
    this.line(`${INDENT}${INDENT}public readonly string $variant,`);
    this.line(`${INDENT}${INDENT}public readonly array $payload = [],`);
    this.line(`${INDENT})`);
    this.line(`${INDENT}{`);
    this.line(`${INDENT}}`);
    for (const variant of node.variants) {
      const name = phpIdent(variant.name);
      const params = variant.payload.map((_, index) => `mixed $p${index}`);
      const values = variant.payload.map((_, index) => `$p${index}`);
      this.line("");
      this.line(
        params.length === 0
          ? `${INDENT}public static function ${name}(): self`
          : `${INDENT}public static function ${name}(${params.join(", ")}): self`,
      );
      this.line(`${INDENT}{`);
      this.line(
        `${INDENT}${INDENT}return new self(${phpString(variant.name)}, [${values.join(", ")}]);`,
      );
      this.line(`${INDENT}}`);
    }
    this.line("}");
    this.line("");
  }

  private emitFunction(fn: HirFunction): void {
    this.currentDepth = 0;
    if (fn.async) this.report("E9702", fn.span, `async fn '${fn.name}'`);
    const name = phpIdent(fn.name);
    const params = fn.params
      .map((param) => `mixed $${phpIdent(param.name)}`)
      .join(", ");
    this.line(`function ${name}(${params}): mixed`);
    this.line("{");
    this.pushScope();
    for (const param of fn.params) this.addLocal(param.name);
    const globals = this.globalsFor(fn.body, new Set(fn.params.map((param) => param.name)));
    if (globals.length > 0) {
      this.line(`global ${globals.map((global) => `$${phpIdent(global)}`).join(", ")};`, 1);
    }
    this.emitBlockBody(fn.body, 1, "return");
    this.popScope();
    this.line("}");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value when
   *  the block has one, `null` otherwise, so the emitted function satisfies PHP's rule that a
   *  function with a return type returns on every path. A control-flow body (`mode: "discard"`)
   *  evaluates the value and drops it, because PHP has no rule against a value that is not used. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      this.currentDepth = depth + this.captureDepth;
      if (value.kind === "assign") {
        this.line(`${this.assignText(value)};`, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)};`, depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text};`, depth);
      else this.line(`${text};`, depth);
      return;
    }
    if (mode === "return") this.line("return null;", depth);
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    this.currentDepth = depth + this.captureDepth;
    switch (stmt.kind) {
      case "letStmt": {
        const name = `$${phpIdent(stmt.name)}`;
        if (stmt.initializer === null) {
          this.addLocal(stmt.name);
          this.line(`${name} = null;`, depth);
          return;
        }
        this.line(`${name} = ${this.expr(stmt.initializer)};`, depth);
        this.addLocal(stmt.name);
        return;
      }
      case "exprStmt":
        this.line(`${this.expr(stmt.expression)};`, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while (${this.cond(stmt.condition)}) {`, depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
      case "forStmt":
        this.emitForStmt(stmt, depth);
        return;
      case "returnStmt":
        this.line(stmt.value === null ? "return null;" : `return ${this.expr(stmt.value)};`, depth);
        return;
      case "tryStmt":
        this.report("E9702", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the PHP backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E9702", stmt.span, "'throw'");
        this.line("// throw is not emitted by the PHP backend yet.", depth);
        return;
      case "deferStmt":
        this.report("E9702", stmt.span, "'defer'");
        this.line("// defer is not emitted by the PHP backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E9702", stmt.span, "'guard'");
        this.line("// guard is not emitted by the PHP backend yet.", depth);
        return;
      case "block":
        this.line("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  /** `foreach (SetuRuntime::iterate(iterable) as $name) { ... }`. A wildcard pattern binds
   *  nothing, so the loop variable is the emitter's own name. A pattern that is not a name or `_`
   *  is reported (E9702) and the loop visits the items without binding them. */
  private emitForStmt(stmt: HirForStmt, depth: number): void {
    const items = `${RUNTIME_CLASS}::iterate(${this.expr(stmt.iterable)})`;
    let binding = `$${FOR_IGNORED}`;
    const pattern: HirPattern = stmt.pattern;
    if (pattern.kind === "identPat") {
      this.addLocal(pattern.name);
      binding = `$${phpIdent(pattern.name)}`;
    } else if (pattern.kind !== "wildcardPat") {
      this.report("E9702", stmt.span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`foreach (${items} as ${binding}) {`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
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

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return `${RUNTIME_CLASS}::none()`;
        // A module function used as a value is PHP's first-class callable form, `f(...)`.
        if (this.functions.has(node.name)) return `${phpIdent(node.name)}(...)`;
        return `$${phpIdent(node.name)}`;
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "listLiteral":
        this.report("E9702", node.span, "list literal");
        return "null";
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "assign":
        return this.assignText(node);
      case "member":
        return this.member(node);
      case "index":
        return `${RUNTIME_CLASS}::index(${this.expr(node.object)}, ${this.expr(node.index)})`;
    }
  }

  /** A literal, re-spelled for PHP where the target spells it differently: `true`/`false` are
   *  PHP's, `none` is the runtime's empty Option, a string is re-encoded as a PHP string literal,
   *  a char as a one-character string, a byte literal as its numeric value. */
  private literal(node: HirLiteral): string {
    const value = literalText(node.literalKind, node.text);
    if (value === null) {
      this.report("E9702", node.span, `${node.literalKind} literal ${node.text}`);
      return "null";
    }
    return value;
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args`. PHP arguments are positional, so a named argument's name
   *  is reported (E9706) and its value is emitted in the position the source wrote it in. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E9706", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) return `${RUNTIME_CLASS}::${ctor}(${joined})`;
      if (name === "None") return `${RUNTIME_CLASS}::none()`;
      if (name === "print") return `${RUNTIME_CLASS}::write(${joined})`;
      if (this.structs.has(name)) return `new ${phpIdent(name)}(${joined})`;
      if (this.functions.has(name)) return `${phpIdent(name)}(${joined})`;
      if (this.isLocal(name) || this.moduleBindings.has(name)) return `$${phpIdent(name)}(${joined})`;
      this.report("E9704", span, `call to '${name}'`);
      return `${RUNTIME_CLASS}::unsupported(${[phpString(name), ...args].join(", ")})`;
    }
    if (callee.kind === "member") {
      const object = callee.object;
      if (object.kind === "ident") {
        const info = this.enums.get(object.name);
        if (info !== undefined) return this.enumCase(info, callee.name, args, span);
      }
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${RUNTIME_CLASS}::${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E9704", span, `method '${callee.name}'`);
      return `${RUNTIME_CLASS}::methodCall(${[receiver, phpString(callee.name), ...args].join(", ")})`;
    }
    this.report("E9704", span, "call of a computed expression");
    return `${RUNTIME_CLASS}::unsupported(${[phpString("<expression>"), ...args].join(", ")})`;
  }

  /** An enum variant applied to arguments: a backed enum's case (which takes none) or the class
   *  enum's factory for that variant. */
  private enumCase(
    info: PhpEnumInfo,
    variant: string,
    args: readonly string[],
    span: Span,
  ): string {
    if (!info.variants.has(variant)) {
      this.report("E9702", span, `enum variant '${variant}'`);
    }
    if (info.backed) {
      if (args.length > 0) {
        this.report("E9704", span, `arguments on enum case '${variant}'`);
      }
      return `${info.name}::${phpIdent(variant)}`;
    }
    return `${info.name}::${phpIdent(variant)}(${args.join(", ")})`;
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than a PHP operator.
    if (node.op === "??") return `${RUNTIME_CLASS}::unwrapOr(${left}, ${right})`;
    // `==`/`!=` are Setu's structural equality, which PHP's own operators are not.
    if (node.op === "==") return `${RUNTIME_CLASS}::eq(${left}, ${right})`;
    if (node.op === "!=") return `!${RUNTIME_CLASS}::eq(${left}, ${right})`;
    // `and`/`or` keep PHP's short-circuit: the right operand is inside the second call, which PHP
    // evaluates only when the left one decided nothing.
    if (node.op === "and") {
      return `(${RUNTIME_CLASS}::truthy(${left}) && ${RUNTIME_CLASS}::truthy(${right}))`;
    }
    if (node.op === "or") {
      return `(${RUNTIME_CLASS}::truthy(${left}) || ${RUNTIME_CLASS}::truthy(${right}))`;
    }
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${RUNTIME_CLASS}::${helper}(${left}, ${right})`;
    this.report("E9703", node.span, `operator '${node.op}'`);
    return "null";
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E9703", node.span, `operator '${node.op}'`);
      return "null";
    }
    return `${RUNTIME_CLASS}::${helper}(${this.expr(node.operand)})`;
  }

  /** A condition: already a PHP `bool` when it is a comparison, a logical operator or a negation,
   *  and wrapped in `SetuRuntime::truthy` otherwise, because Setu truthiness is not PHP's. */
  private cond(node: HirExpr): string {
    const text = this.expr(node);
    if (node.kind === "binary" && BOOL_OPS.has(node.op)) return text;
    if (node.kind === "unary" && node.op === "!") return text;
    return `${RUNTIME_CLASS}::truthy(${text})`;
  }

  /** `object.name`: the case of a module enum, or the field of a struct or a record. */
  private member(node: HirMember): string {
    const object = node.object;
    if (object.kind === "ident") {
      const info = this.enums.get(object.name);
      if (info !== undefined) {
        if (!info.variants.has(node.name)) {
          this.report("E9702", node.span, `enum variant '${object.name}.${node.name}'`);
        }
        return info.backed
          ? `${info.name}::${phpIdent(node.name)}`
          : `${info.name}::${phpIdent(node.name)}()`;
      }
    }
    return `${RUNTIME_CLASS}::field(${this.expr(node.object)}, ${phpString(node.name)})`;
  }

  /** An `if` expression as an immediately-invoked static closure: PHP has no conditional
   *  expression that holds statements, and the closure keeps the branches lazy. */
  private ifExpr(node: HirIfExpr): string {
    const bound = new Set<string>();
    collectBindings(node, bound);
    const use = this.useClause(node, bound);
    const inner = this.capture(() => this.emitIfExprBody(node, 1));
    return `(static function ()${use}: mixed {\n${inner}\n${this.closeIndent()}})()`;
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
   *  of `null` when the branch has none), because the closure returns it. */
  private emitBranchValue(block: HirBlock, depth: number): void {
    this.pushScope();
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value === null) {
      this.line("return null;", depth);
    } else if (value.kind === "assign") {
      this.line(`${this.assignText(value)};`, depth);
      this.line(`return ${this.placeText(value)};`, depth);
    } else {
      this.line(`return ${this.expr(value)};`, depth);
    }
    this.popScope();
  }

  /** A `match` as PHP's own `match` expression over the subject, inside a static closure that
   *  evaluates the subject once. Each arm is `SetuRuntime::eq($setuSubject, <label>)`, so the
   *  comparison is Setu's structural equality and the arms are tested in source order. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = `$${MATCH_SUBJECT}`;
    const bound = new Set<string>([MATCH_SUBJECT]);
    collectBindings(node, bound);
    for (const arm of node.arms) {
      if (arm.pattern.kind === "identPat") bound.add(arm.pattern.name);
    }
    const use = this.useClause(node, bound);
    const subjectText = this.expr(node.subject);
    const arms: string[] = [];
    let catchAll = false;
    for (const arm of node.arms) {
      if (catchAll) {
        this.report("E9708", arm.span, `match arm '${patternText(arm.pattern)}'`);
        continue;
      }
      const label = this.matchLabel(arm, subject);
      if (label === null) continue;
      if (label.catchAll) catchAll = true;
      arms.push(`${label.text} => ${label.body ?? this.expr(arm.body)}`);
    }
    if (arms.length === 0) {
      // No arm survived: the subject is still evaluated, and the match fails at runtime.
      return `${RUNTIME_CLASS}::noMatch(${subjectText})`;
    }
    if (!catchAll) arms.push(`default => ${RUNTIME_CLASS}::noMatch(${subject})`);
    const inner = this.capture(() => {
      this.line("return match (true) {", 1);
      for (const arm of arms) this.line(`${arm},`, 2);
      this.line("};", 1);
    });
    return `(static function (mixed ${subject})${use}: mixed {\n${inner}\n${this.closeIndent()}})(${subjectText})`;
  }

  /** The PHP match label of one Setu match arm, or `null` when the pattern has no PHP form (the
   *  pattern is reported). `catchAll` marks an arm that matches every value, which is PHP's
   *  `default`; `body` carries the arm body when the pattern binds a name, because a PHP match arm
   *  cannot bind one. */
  private matchLabel(
    arm: HirMatchArm,
    subject: string,
  ): { readonly text: string; readonly catchAll: boolean; readonly body?: string } | null {
    const pattern = arm.pattern;
    switch (pattern.kind) {
      case "wildcardPat":
        return { text: "default", catchAll: true };
      case "identPat":
        return { text: "default", catchAll: true, body: this.bindingArm(pattern.name, subject, arm) };
      case "literalPat": {
        const value = this.literalPattern(pattern.literalKind, pattern.text, pattern.span);
        if (value === null) return null;
        return { text: `${RUNTIME_CLASS}::eq(${subject}, ${value})`, catchAll: false };
      }
      case "enumPat": {
        const info = this.enums.get(pattern.enumName);
        if (info === undefined) {
          this.report("E9707", pattern.span, `enum pattern '${pattern.enumName}.${pattern.variant}'`);
          return null;
        }
        const arity = info.variants.get(pattern.variant);
        if (arity === undefined) {
          this.report("E9707", pattern.span, `enum variant '${pattern.enumName}.${pattern.variant}'`);
          return null;
        }
        if (arity > 0) {
          this.report(
            "E9707",
            pattern.span,
            `payload variant pattern '${pattern.enumName}.${pattern.variant}'`,
          );
          return null;
        }
        const label = info.backed
          ? `${info.name}::${phpIdent(pattern.variant)}`
          : `${info.name}::${phpIdent(pattern.variant)}()`;
        return { text: `${RUNTIME_CLASS}::eq(${subject}, ${label})`, catchAll: false };
      }
      default:
        this.report("E9707", pattern.span, `'${pattern.kind}'`);
        return null;
    }
  }

  /** A binding arm: PHP's `default` arm, whose body is an arrow function that names the subject
   *  — a PHP match arm cannot bind a variable of its own. */
  private bindingArm(name: string, subject: string, arm: HirMatchArm): string {
    this.pushScope();
    this.addLocal(name);
    const body = this.expr(arm.body);
    this.popScope();
    return `(static fn (mixed $${phpIdent(name)}): mixed => ${body})(${subject})`;
  }

  /** The PHP literal of a literal pattern, or `null` when the literal cannot be read. */
  private literalPattern(
    kind: HirLiteral["literalKind"],
    text: string,
    span: Span,
  ): string | null {
    const value = literalText(kind, text);
    if (value === null) {
      this.report("E9702", span, `${kind} literal ${text}`);
      return null;
    }
    return value;
  }

  /** A Setu lambda: an arrow function when its body is one expression (PHP captures what the
   *  body uses, by value, on its own), and a static closure with a computed `use` list when its
   *  body is a block. */
  private lambda(node: HirLambda): string {
    const params = node.params
      .map((param) => `mixed $${phpIdent(param.name)}`)
      .join(", ");
    const body = node.body;
    const bound = new Set<string>(node.params.map((param) => param.name));
    collectBindings(body, bound);
    if (body.kind !== "block") {
      this.pushScope();
      for (const param of node.params) this.addLocal(param.name);
      const text = this.expr(body);
      this.popScope();
      return `static fn (${params}): mixed => ${text}`;
    }
    const use = this.useClause(body, bound);
    const inner = this.capture(() => {
      this.pushScope();
      for (const param of node.params) this.addLocal(param.name);
      this.emitBlockBody(body, 1, "return");
      this.popScope();
    });
    return `static function (${params})${use}: mixed {\n${inner}\n${this.closeIndent()}}`;
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call. */
  private pipe(node: HirPipe): string {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") return this.call(right, [left]);
    if (right.kind === "ident" || right.kind === "member") {
      return this.callee(right, [left], node.span);
    }
    this.report("E9702", node.span, "pipe into a non-callable expression");
    return "null";
  }

  /** An assignment as an expression: PHP has assignment expressions, so `$x = v` is wrapped in
   *  parentheses and stands where Setu wrote the assignment. */
  private assignText(node: HirAssign): string {
    const op = node.op;
    if (!ASSIGN_OPS.has(op)) {
      this.report("E9703", node.span, `operator '${op}'`);
      return "null";
    }
    const target = node.target;
    if (target.kind === "ident") {
      const name = `$${phpIdent(target.name)}`;
      const value = this.expr(node.value);
      if (op === "=") return `(${name} = ${value})`;
      const helper = op === "+=" ? "add" : "sub";
      return `(${name} = ${RUNTIME_CLASS}::${helper}(${name}, ${value}))`;
    }
    if (op !== "=") {
      this.report("E9702", node.span, `compound assignment to a ${target.kind}`);
      return "null";
    }
    if (target.kind === "index") {
      return `${RUNTIME_CLASS}::indexSet(${this.expr(target.object)}, ${this.expr(target.index)}, ${this.expr(node.value)})`;
    }
    if (target.kind === "member") {
      return `${RUNTIME_CLASS}::fieldSet(${this.expr(target.object)}, ${phpString(target.name)}, ${this.expr(node.value)})`;
    }
    this.report("E9702", node.span, "assignment to a non-place expression");
    return "null";
  }

  /** The place an assignment writes to, as the text that reads its value back. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return `$${phpIdent(target.name)}`;
    if (target.kind === "index") {
      return `${RUNTIME_CLASS}::index(${this.expr(target.object)}, ${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `${RUNTIME_CLASS}::field(${this.expr(target.object)}, ${phpString(target.name)})`;
    }
    return "null";
  }

  // ---- captures ------------------------------------------------------------------------------

  /** The `use (...)` clause of a closure over `node`: every name the node reads as a value that it
   *  does not bind itself. Empty when the closure captures nothing. */
  private useClause(node: HirNode, bound: ReadonlySet<string>): string {
    const names = this.freeNames(node, bound);
    if (names.length === 0) return "";
    return ` use (${names.map((name) => `$${phpIdent(name)}`).join(", ")})`;
  }

  /** The module-level bindings a function body reads, which PHP only gives a function through a
   *  `global` line. */
  private globalsFor(node: HirNode, bound: ReadonlySet<string>): string[] {
    return this.freeNames(node, bound).filter((name) => this.moduleBindings.has(name));
  }

  /** The names `node` reads as a value and does not bind, in first-appearance order. A module
   *  function, a struct, an enum and a builtin are not variables, so they are left out. */
  private freeNames(node: HirNode, bound: ReadonlySet<string>): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (name: string): void => {
      if (bound.has(name) || seen.has(name)) return;
      if (this.functions.has(name)) return;
      if (this.structs.has(name) || this.enums.has(name)) return;
      if (BUILTIN_NAMES.has(name)) return;
      seen.add(name);
      out.push(name);
    };
    const visit = (current: HirNode): void => {
      if (current.kind === "ident") {
        add(current.name);
        return;
      }
      if (current.kind === "call") {
        const callee = current.callee;
        if (callee.kind === "ident") {
          // A callee that is a module function, a builtin or a struct constructor is not a
          // variable; a callee that is a local binding or a module binding is one.
          if (!this.functions.has(callee.name) && !BUILTIN_NAMES.has(callee.name)) {
            if (this.isLocal(callee.name) || this.moduleBindings.has(callee.name)) {
              add(callee.name);
            }
          }
        } else if (callee.kind === "member") {
          visit(callee.object);
        } else {
          visit(callee);
        }
        for (const arg of current.args) visit(arg);
        return;
      }
      for (const child of hirChildren(current)) visit(child);
    };
    visit(node);
    return out;
  }

  // ---- helpers of the emitter ----------------------------------------------------------------

  private pushScope(): void {
    this.scopes.push(new Set<string>());
  }

  private popScope(): void {
    this.scopes.pop();
  }

  private addLocal(name: string): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope !== undefined) scope.add(name);
  }

  private isLocal(name: string): boolean {
    return this.scopes.some((scope) => scope.has(name));
  }

  /** Run `emit` into a list of its own and return the text, so a closure body can be placed
   *  inside an expression. The closure's own lines are indented one level deeper than the
   *  expression that holds it. */
  private capture(emit: () => void): string {
    const saved = this.lines;
    const savedCapture = this.captureDepth;
    const savedDepth = this.currentDepth;
    this.lines = [];
    this.captureDepth = savedDepth;
    try {
      emit();
      return this.lines.join("\n");
    } finally {
      this.lines = saved;
      this.captureDepth = savedCapture;
      this.currentDepth = savedDepth;
    }
  }

  private line(text: string, depth = 0): void {
    const level = depth + this.captureDepth;
    this.lines.push(level === 0 ? text : `${INDENT.repeat(level)}${text}`);
    this.currentDepth = level;
  }

  /** The indentation of the line that closes a closure whose body is being built now: the level
   *  of the statement the closure is part of, so the closing brace lines up with it. */
  private closeIndent(): string {
    return INDENT.repeat(this.currentDepth);
  }

  private report(code: PhpBackendDiagnosticCode, span: Span, detail: string): void {
    const record: DiagnosticSpec = PHP_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as PHP source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitPhpModule(module: HirModule, options: PhpEmitOptions = {}): PhpEmitResult {
  const emitter = new PhpEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- name helpers ------------------------------------------------------------------------------

/** The shape of an int literal the emitter can spell in PHP, and of a float literal. A literal
 *  the lexer already rejected is reported and emitted as `null` rather than passed through. */
const INTEGER_LITERAL = /^(0[xX][0-9a-fA-F][0-9a-fA-F_]*|0[bB][01][01_]*|0[oO][0-7][0-7_]*|[0-9][0-9_]*)$/;

const FLOAT_LITERAL = /^[0-9][0-9_]*(\.[0-9][0-9_]*)?([eE][+-]?[0-9]+)?$/;

/** The PHP spelling of a literal, or `null` when a byte literal cannot be read. One rule for a
 *  literal in an expression and a literal in a match arm. */
function literalText(kind: HirLiteral["literalKind"], text: string): string | null {
  switch (kind) {
    case "none":
      return `${RUNTIME_CLASS}::none()`;
    case "bool":
      return text === "true" ? "true" : "false";
    case "rawString":
      return phpString(decodeRawString(text));
    case "multilineString":
      return phpString(decodeEscapes(quotedContent(text, 3)));
    case "string":
    case "char":
      return phpString(decodeEscapes(quotedContent(text, 1)));
    case "byte": {
      const value = decodeByte(text);
      return value === null ? null : String(value);
    }
    case "int":
      // A number the lexer rejected is never emitted as written: PHP would reject it too.
      return INTEGER_LITERAL.test(text) ? text : null;
    case "float":
      return FLOAT_LITERAL.test(text) ? text : null;
  }
}

/** The PHP spelling of a Setu name. A name that is a PHP keyword or predefined name, or that
 *  starts with the runtime shim's prefix, gets one trailing underscore, at every use, so the
 *  rename is consistent and never changes what a program means. */
function phpIdent(name: string): string {
  if (PHP_RESERVED.has(name.toLowerCase())) return `${name}_`;
  if (name.startsWith(RUNTIME_PREFIX) || name.startsWith("setu")) return `${name}_`;
  return name;
}

/** A PHP double-quoted string literal for `value`: a backslash, a quote, a dollar sign, a control
 *  character or a non-printable character is escaped, so the literal is the same value whatever
 *  the source spelling was. The dollar sign is escaped so PHP never interpolates a variable. */
function phpString(value: string): string {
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
      out += `\\x${code.toString(16).padStart(2, "0")}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

// ---- type helper -------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted PHP depends on this text. */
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

/** A pattern as Setu wrote it, for the detail of a diagnostic. */
function patternText(pattern: HirPattern): string {
  switch (pattern.kind) {
    case "wildcardPat":
      return "_";
    case "identPat":
      return pattern.name;
    case "literalPat":
      return pattern.text;
    case "enumPat":
      return `${pattern.enumName}.${pattern.variant}`;
    case "structPat":
      return pattern.structName;
    case "tuplePat":
      return "tuple";
    case "listPat":
      return "list";
    case "orPat":
      return "or";
    case "atPat":
      return pattern.name;
    case "guardPat":
      return patternText(pattern.pattern);
  }
}

// ---- HIR helpers -------------------------------------------------------------------------------

/** Every name a subtree binds: the `let` names, the `for` patterns and the parameters of a nested
 *  lambda. A binding is not a capture, so the capture list leaves these out. */
function collectBindings(node: HirNode, out: Set<string>): void {
  if (node.kind === "letStmt") out.add(node.name);
  else if (node.kind === "identPat") out.add(node.name);
  else if (node.kind === "lambda") for (const param of node.params) out.add(param.name);
  for (const child of hirChildren(node)) collectBindings(child, out);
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
