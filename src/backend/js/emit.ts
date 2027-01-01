/** Setu compiler — the JavaScript backend: expressions, statements, types and imports (WP-026,
 * WP-027, WP-028).
 *
 * `emitJsModule(hir)` lowers one HIR module to JavaScript source text. WP-026 covers the
 * expressions and statements: literals, identifiers, binary and unary operators, calls, member
 * access and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks, `let`
 * bindings, `return`, `throw`/`try`/`catch`, `guard`, function declarations, arrows (a Setu
 * lambda), the pipe operator, string literals (including triple-quoted strings as template
 * literals) and the Option/Result basics (constructors and the accessor methods of the runtime
 * shim). WP-027 adds the type-level constructs: structs, enums with payload variants, type
 * aliases, erased generics, the `Option`/`Result` type forms, structural equality and the
 * `??` default.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule` from `src/hir/lower.ts`, not a SIR module. The SIR instruction set
 * (`src/sir/instructions.ts`) is a flat, register-based form and there is no `hir-to-sir` pass
 * yet, so SIR cannot be built from a source file today; the HIR is the lowest representation the
 * pipeline actually produces. Choosing the HIR also keeps this package independent of the
 * passes that have not landed: the emitter is a pure function `HirModule -> string`, and when
 * `hir-to-sir` and the backend IR exist, the mapping below is the table they lower into.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## What is emitted
 *
 *   - the runtime shim (`src/backend/js/runtime.ts`) at the top, unless `runtime: "none"`;
 *   - every Setu import (WP-028). With `imports` given, each entry is the ES import statement of
 *     the module it maps to, and every `alias.item` reference of that import is rewritten to the
 *     local binding the statement declares. Without it — one module emitted on its own — the
 *     import is kept as a comment and reported as E8906; `HirImport.path` keeps the source
 *     spelling of the path, quotes included, so it is emitted as written;
 *   - every function declaration, exported ones as `export function`;
 *   - every module-level `const` as a JS `const`;
 *   - every `struct Name { f: T, ... }` as the factory of a plain record,
 *     `const Name = __setu.structType("Name", ["f", ...]);` — one parameter per field, in field
 *     order, because field order is the layout contract (`struct-type.md`). A struct value is
 *     `{ f: ..., ... }` with a non-enumerable `__type` holding the name, so `Name(1, 2)` in Setu
 *     emits `Name(1, 2)` and `p.f` emits `p.f` unchanged;
 *   - every `enum Name { A, B(T, U) }` as the namespace of a tagged union,
 *     `const Name = __setu.enumType("Name", { A: 0, B: 2 });` — the number is the payload arity.
 *     A variant with a payload is a function returning `{ tag, payload }`, a unit variant is a
 *     frozen singleton with an empty payload; both carry a non-enumerable `enum` with the
 *     enum's name. `Name.B(1, 2)` and `Name.A` therefore emit as written;
 *   - every `type Name = T` as a comment only: a type alias is not a distinct type and the plan
 *     erases it in codegen, keeping it in the generated doc comment;
 *   - the module initialiser (the top-level statements) last, so it can call what is declared;
 *   - types, generics and effect annotations are erased (the JS target erases generics). A
 *     generic struct or enum keeps its name and loses its parameters; `Option[T]`, `Result[T, E]`
 *     and the `T?` sugar are type-level only and vanish with the annotation they appear in;
 *   - `let` becomes `const` when the binding is immutable and has an initialiser, `let` otherwise;
 *   - `==`/`!=` become `__setu.eq(a, b)` / `!__setu.eq(a, b)`, because Setu equality is
 *     structural and two struct, enum, Option or Result values with the same shape are equal;
 *     `and`/`or` become `&&`/`||`, the rest keep their spelling;
 *   - `a ?? b` becomes `__setu.unwrapOr(a, b)`: in Setu `??` supplies the default of an absent
 *     `Option` (there is no untyped null to coalesce);
 *   - `x[i]` becomes a bounds-checked `__setu.index(x, i)` read, and `x[i] = v` becomes
 *     `__setu.indexSet(x, i, v)`;
 *   - `Some`/`Ok`/`Err`/`None` and `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/
 *     `.isOk`/`.isErr`/`.isSome`/`.isNone` map to the runtime shim;
 *   - a `guard c else { body }` becomes `if (!(c)) { body }`;
 *   - a `defer` becomes a `try`/`finally` around the rest of its block (GAP-14, below);
 *   - `break` and `continue` (LANG-048, GAP-17) emit as the JavaScript statements of the same
 *     name. Inside a block that holds a `defer` they sit in the `try`, so the `finally` runs the
 *     deferred calls on the way out and the `break`/`continue` still takes effect afterwards;
 *   - a Setu lambda becomes a JS arrow, a block-bodied arrow when its body has statements;
 *   - a block used as an expression (an `if` expression branch) becomes an arrow IIFE;
 *   - a triple-quoted string becomes a JS template literal; a raw string becomes a JS string
 *     with its raw escapes decoded.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the JavaScript and reported with
 * a stable E89xx diagnostic, so the caller can see that the output is incomplete:
 *
 *   E8901  a declaration this package does not emit (trait, impl, agent)
 *   E8902  an expression or statement this package does not emit (a for-loop pattern other than
 *          a name or `_`, an assignment to a non-place, a pipe whose right side is not callable,
 *          a match pattern it cannot express: an or-pattern that binds a name, or a guard nested
 *          inside another pattern)
 *   E8903  a named call argument (JavaScript has no named arguments; the value is emitted in
 *          place, the name is dropped)
 *   E8904  an operator with no JavaScript mapping
 *   E8905  a second and later `catch` clause of one `try` (JavaScript has one catch binding;
 *          only the first clause is emitted)
 *   E8906  an import emitted without a module binding (the standard library is not mapped to
 *          modules yet)
 *   E8907  a struct field or enum variant whose name the emitted JavaScript reserves (`__type`,
 *          `__proto__`); the declaration is still emitted, the name is still the Setu name
 *   E8908  a struct or enum whose name the emitted JavaScript cannot bind (a JavaScript reserved
 *          word, `print` or the runtime namespace); the declaration is left out as a comment
 *   E8909  two modules of a program with the same module id (reported by `emitJsProgram`)
 *   E8910  an import that cannot be mapped to a JavaScript module: the module is not in the
 *          program, or the item the alias names is not exported by the target module
 *   E8911  a module id that names no file (reported by `emitJsProgram`)
 *   E8912  a local declaration shadows a parameter: the JavaScript target has one flat scope
 *          per function, so `let a = 5` inside `fn f(a: int)` would re-declare `a`
 *
 * ## `match` (GAP-8)
 *
 * `match subject { arms }` is an arrow IIFE that evaluates the subject once into one `const` and
 * then tries the arms in order as `if` statements; the first arm whose pattern matches returns
 * its body. A pattern is a condition over the value plus the `const` bindings it makes, and a
 * guard is an `if` around the body, so a guard that fails falls through to the next arm. The
 * condition is written against the runtime's value model: an enum pattern tests the enum's name
 * and the runtime's tag (`v.enum === "Shape" && v.tag === "Circle"`), a literal pattern compares
 * with the shim's structural equality, a struct pattern tests `__type` and reads the fields, a
 * list or tuple pattern tests `Array.isArray` and the length. The chain ends in a throw, because
 * a match that leaves a value out is the exhaustiveness checker's E4031 and never reaches a
 * checked program.
 *
 * A variant in a value position needs no special lowering: `Shape.Circle(2.5)` and `Color.Red`
 * are the member access and the call they look like, and the enum namespace `__setu.enumType`
 * made above answers both.
 *
 * ## `defer` (GAP-14)
 *
 * `defer` runs its body when the enclosing block exits, in reverse order of declaration
 * (LANG-053), and the plan's lowering for this target is `try`/`finally`. The emitter therefore
 * splits each block's statements into the ones that run in place and the ones that are deferred,
 * and wraps the first in a `try` whose `finally` holds the second, last-declared first:
 *
 *     let x = 1            let x = 1;
 *     defer print(x)  ->   try {
 *     print(2)               print(2);
 *                          } finally {
 *                            print(x);
 *                          }
 *
 * The deferred body is emitted at the exit point, so it reads a `mut` binding at its value at
 * block exit rather than at the declaration (the rule LANG-053 states), and the `finally` covers
 * every way a block can leave it: the end of the block, a `return`, a `break`/`continue`, and a
 * `throw` — the throw is not caught, so it still propagates after the deferred body has run. Two
 * defers of one block run in reverse order because both sit in that one `finally`, in that order.
 *
 * Two details of the emitted text are there for the JavaScript scoping rules:
 *
 *   - a deferred body that declares a name at its own top level is wrapped in its own `{ }`,
 *     because every deferred body of the block now shares the one `finally` block, and two
 *     `let x` in one scope would be a SyntaxError;
 *   - the `finally` is a scope of its own, so a binding the block declares is not visible from
 *     it. The block's own `let` bindings are therefore declared before the `try` and assigned
 *     inside it (`let x; try { x = 1; ... } finally { ... }`), which keeps them in the scope the
 *     Setu source gave them — at the module level, the module's, so a function declared above
 *     the initialiser still sees them.
 *
 * A `defer` inside a loop body runs once per iteration, because the loop body is the block it
 * belongs to; a `defer` inside a defer's own block runs when that block exits, in the same way.
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - an enum payload is not destructured by a pattern: `Shape.Circle => ...` matches the tag and
 *     the payload is still reached as `.payload` (GRAM-006 writes `enumPat = ident '.' ident`,
 *     with no payload sub-patterns);
 *   - a `?` propagation operator is not parsed by the front end yet, so it is not lowered;
 *   - `.map`/`.andThen`-style Option methods are deliberately not mapped: on a list `.map` is
 *     the JavaScript array method, and a receiver's type is not known here;
 *   - a struct is a plain record, not a class, so it carries no methods and no `instanceof`
 *     check; `impl` blocks stay E8901;
 *   - equality recurses without a visited set, so a cyclic value would not terminate (no Setu
 *     construct can build one yet).
 *
 * Plan: BACK-001 (JavaScript backend), PASS-036 (code emitter), LANG-037 (imports and exports),
 * WP-026, WP-027, WP-028.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirAgent,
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
  HirImpl,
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
  HirTask,
  HirTryStmt,
  HirType,
  HirTypeAlias,
  HirUnary,
} from "../../hir/hir.js";
import {
  parseBudgetRecord,
  parseNameList,
  positiveConstant,
} from "../../agents/check.js";
import { RUNTIME_NAME, runtimeLines } from "./runtime.js"
import { canonicalIntLiteral, exactNumberLiteral } from "../literals.js";

/** The diagnostic codes the JavaScript emitter reports. E8xxx is the range `js.md` reserves for
 *  a construct the target cannot express. */
export type JsBackendDiagnosticCode =
  | "E8901"
  | "E8902"
  | "E8903"
  | "E8904"
  | "E8905"
  | "E8906"
  | "E8907"
  | "E8908"
  | "E8909"
  | "E8910"
  | "E8911"
  | "E8912";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const JS_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<JsBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8901: {
    code: "E8901",
    severity: "error",
    title: "Declaration not emitted by the JavaScript backend yet",
    cause: "This work package emits functions, constants, structs, enums and type aliases only.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8902: {
    code: "E8902",
    severity: "error",
    title: "Construct not emitted by the JavaScript backend yet",
    cause: "The construct is outside the expressions and statements this work package covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8903: {
    code: "E8903",
    severity: "error",
    title: "Named argument dropped by the JavaScript backend",
    cause: "JavaScript has no named arguments, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E8904: {
    code: "E8904",
    severity: "error",
    title: "Operator has no JavaScript mapping",
    cause: "The operator is not one of the operators this backend maps.",
    fix: "Use an operator from the precedence table that the JavaScript target maps.",
  },
  E8905: {
    code: "E8905",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause: "JavaScript has one catch binding per try, so the later catch clauses of this try are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E8906: {
    code: "E8906",
    severity: "error",
    title: "Import not mapped by the JavaScript backend",
    cause: "The standard library is not lowered to JavaScript modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E8907: {
    code: "E8907",
    severity: "error",
    title: "Name reserved by the JavaScript backend",
    cause: "The emitted JavaScript keeps its own tag in this name, so a Setu declaration using it would collide with the tag and not with the value.",
    fix: "Rename the field or variant: `__type` and `__proto__` are the two names the backend reserves.",
  },
  E8908: {
    code: "E8908",
    severity: "error",
    title: "Type name cannot be bound in JavaScript",
    cause: "The name is a JavaScript reserved word, or the name of a binding the emitted module already declares.",
    fix: "Rename the struct or enum so that its name is a free JavaScript identifier.",
  },
  E8909: {
    code: "E8909",
    severity: "error",
    title: "Duplicate module id in the JavaScript program",
    cause: "Two modules of the program have the same module id, so they would be emitted to the same file.",
    fix: "Give every module its own file, and so its own module id, before emitting the program.",
  },
  E8910: {
    code: "E8910",
    severity: "error",
    title: "Import cannot be mapped to a JavaScript module",
    cause: "The import names a module that is not part of the program, or an item that the target module does not export.",
    fix: "Import a module of the same program, and only the items that module marks `pub`.",
  },
  E8911: {
    code: "E8911",
    severity: "error",
    title: "Module id does not name a JavaScript file",
    cause: "The module id is empty or has a segment that is not an identifier, so no file path can be derived from it.",
    fix: "Pass the module id of the source file, whose segments are identifiers (`billing.invoice`).",
  },
  E8912: {
    code: "E8912",
    severity: "error",
    title: "Local declaration shadows a parameter",
    cause: "A `let` in the function body re-declares a parameter name; the JavaScript target has one flat scope per function and would re-declare it.",
    fix: "Rename the local or the parameter so the two names differ.",
  },
};

/** One name an emitted import statement binds: the name the target module exports, and the
 *  local binding the importing module uses for it. They differ when the name is already taken
 *  in the importing module (`total` imported as `invoice_total`). */
export interface JsImportItem {
  readonly name: string;
  readonly local: string;
}

/** One emitted import statement (WP-028): the Setu import it comes from, the JavaScript
 *  specifier it is rewritten to, and the items it binds. */
export interface JsImportBinding {
  /** The Setu import path as written, without its quotes (`billing/invoice`). */
  readonly source: string;
  /** The JavaScript module specifier the path is rewritten to (`./billing/invoice.mjs`). */
  readonly specifier: string;
  /** The `as` name of the Setu import, or `null` when it names none. */
  readonly alias: string | null;
  /** The module id of the module the specifier names (`billing.invoice`), for the comment. */
  readonly moduleId: string;
  /** The names the statement binds, in the order they are emitted. Empty for a side-effect
   *  import (`import "./billing/money.mjs";`), which still runs the target module's initialiser. */
  readonly items: readonly JsImportItem[];
}

/** Options of one emit run. */
export interface JsEmitOptions {
  /** `"inline"` (the default) puts the runtime shim at the top of the module, so the emitted
   *  file runs on its own; `"none"` omits it, for a caller that provides the runtime itself. */
  readonly runtime?: "inline" | "none";
  /** The import statements to emit, one entry per `module.imports` entry in the same order
   *  (WP-028); a `null` entry leaves that import unmapped. Absent, every import is unmapped:
   *  a comment and E8906, which is what a module emitted on its own gets. `emitJsProgram`
   *  builds these. */
  readonly imports?: readonly (JsImportBinding | null)[];
}

/** The result of emitting one module: the JavaScript text and the pass's own diagnostics. */
export interface JsEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** JavaScript operator precedence, higher binds tighter. The values are this emitter's own
 *  ranking; only their order matters. */
const PREC = {
  primary: 100,
  postfix: 90,
  unary: 80,
  mul: 70,
  add: 60,
  shift: 55,
  rel: 50,
  eq: 40,
  bit_and: 36,
  bit_xor: 34,
  bit_or: 32,
  and: 30,
  or: 20,
  nullish: 15,
  conditional: 10,
  assign: 5,
} as const;

/** A binary operator: its JavaScript spelling and its precedence. */
interface BinaryOp {
  readonly js: string;
  readonly prec: number;
}

/** Setu binary operators (GRAM-012) mapped to JavaScript. `==`, `!=` and `??` are handled by
 *  `binary` itself: they lower to the runtime shim's structural equality and Option default. */
const BINARY_OPS: Readonly<Record<string, BinaryOp>> = {
  or: { js: "||", prec: PREC.or },
  and: { js: "&&", prec: PREC.and },
  "<": { js: "<", prec: PREC.rel },
  "<=": { js: "<=", prec: PREC.rel },
  ">": { js: ">", prec: PREC.rel },
  ">=": { js: ">=", prec: PREC.rel },
  "+": { js: "+", prec: PREC.add },
  "-": { js: "-", prec: PREC.add },
  "*": { js: "*", prec: PREC.mul },
  "/": { js: "/", prec: PREC.mul },
  "%": { js: "%", prec: PREC.mul },
  "<<": { js: "<<", prec: PREC.shift },
  ">>": { js: ">>", prec: PREC.shift },
  ">>>": { js: ">>>", prec: PREC.shift },
  "&": { js: "&", prec: PREC.bit_and },
  "^": { js: "^", prec: PREC.bit_xor },
  "|": { js: "|", prec: PREC.bit_or },
};

/** The unary operators, which keep their spelling in JavaScript. */
const UNARY_OPS: ReadonlySet<string> = new Set(["-", "+", "!"]);

/** The assignment operators, which keep their spelling in JavaScript. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
/** std.math (STD-005) prelude functions, each lowered to the runtime shim's helper of the same
 *  name (the value is the helper's name in the shim). The reference goes through the shim's
 *  namespace, never through the global `Math`: a Setu program may bind a name of its own
 *  (`let Math = 1`) that would shadow the global (audit finding B-07), and `ln` is `Math.log`
 *  (JavaScript has no `ln`). Only a call the lowering marked as a prelude call is lowered this
 *  way — a local `fn round` is the user's function (audit finding B-01). */
const MATH_BUILTINS: Readonly<Record<string, string>> = {
  abs: "abs",
  min: "min",
  max: "max",
  floor: "floor",
  ceil: "ceil",
  round: "round",
  sqrt: "sqrt",
  ln: "ln",
  cos: "cos",
  sin: "sin",
  float: "toFloat",
  int: "toInt",
};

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

/** The names the emitted JavaScript reserves for its own tags: a struct field or an enum variant
 *  with one of these names would collide with the tag that carries the type, not with a value
 *  (E8907). */
const RESERVED_FIELD_NAMES: ReadonlySet<string> = new Set(["__type", "__proto__"]);

/** The names a struct or enum cannot take in the emitted module: the JavaScript reserved words,
 *  the bindings the module itself declares at top level (`print`, the runtime namespace), and the
 *  Option/Result constructors a call site lowers to the shim (E8908). */
const RESERVED_TYPE_NAMES: ReadonlySet<string> = new Set([
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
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
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "print",
  RUNTIME_NAME,
  // The Option and Result constructors: a call to one of these names lowers to the runtime shim
  // at every call site, so a struct or enum with the same name would be mis-lowered.
  "Some",
  "Ok",
  "Err",
  "None",
]);

const INDENT = "  ";

/** The label that opens a JavaScript loop statement (LANG-049: "JS: labels"), or the empty
 *  string for an unlabelled loop. A Setu label is an identifier, so it is written as it stands:
 *  `outer: for (const i of xs) { … }`. */
function labelPrefix(label: string | null): string {
  return label === null ? "" : `${label}: `;
}

/** The `const` a match keeps its subject in: `match` is an if-chain over one evaluation of the
 *  subject, so the subject is named once. Derived from the runtime namespace so it is not a name
 *  a Setu program is likely to have written itself. */
const MATCH_TEMP = `${RUNTIME_NAME}Match`;

/** One rendered expression: its text and the JavaScript precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class JsEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The local binding of every imported item, by the Setu alias it is reached through:
   *  `invoice` -> `total` -> `invoice_total`. Empty when the imports are not mapped. */
  private readonly importItems: ReadonlyMap<string, ReadonlyMap<string, string>>;

  /** The struct names this module emitted as a factory. An `impl` is installed on the factory
   *  of its target, so it needs that name to be bound; an impl whose target is not here is
   *  E8901. */
  private readonly emittedStructs = new Set<string>();

  /** The `impl` blocks of the module, emitted after every declaration (see `emitImpl`). */
  private readonly impls: HirImpl[] = [];

  constructor(
    private readonly inlineRuntime: boolean,
    private readonly importBindings: readonly (JsImportBinding | null)[] | null,
  ) {
    const byAlias = new Map<string, Map<string, string>>();
    for (const binding of importBindings ?? []) {
      if (binding === null || binding.alias === null) continue;
      const items = byAlias.get(binding.alias) ?? new Map<string, string>();
      for (const item of binding.items) items.set(item.name, item.local);
      byAlias.set(binding.alias, items);
    }
    this.importItems = byAlias;
  }

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu JS backend (WP-026). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    // A module of a program puts its import statements first, where a reader of the file
    // expects them; a module emitted on its own keeps the comments after the runtime shim.
    const importsFirst = this.importBindings !== null;
    if (importsFirst) this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      this.line("// ---- Setu runtime shim (src/backend/js/runtime.ts) ----");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    if (!importsFirst) this.emitImports(module);
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    if (this.impls.length > 0) {
      this.line("");
      this.line("// ---- impl blocks ----");
      for (const impl of this.impls) this.emitImpl(impl);
    }
    if (module.init.statements.length > 0 || module.init.value !== null) {
      this.line("");
      this.line("// ---- module initialiser ----");
      this.emitBlockBody(module.init, 0, "discard");
    }
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The import section: the ES import statements of the mapped imports, in the order the Setu
   *  imports are written, and the comment + E8906 of an import left unmapped. */
  private emitImports(module: HirModule): void {
    const bindings = this.importBindings;
    const count = Math.max(module.imports.length, bindings === null ? 0 : bindings.length);
    if (count === 0) return;
    this.line("");
    for (let i = 0; i < count; i += 1) {
      const binding = bindings === null ? null : (bindings[i] ?? null);
      if (binding !== null) {
        this.emitImportBinding(binding);
        continue;
      }
      const imported = module.imports[i];
      if (imported === undefined) continue;
      this.report("E8906", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the JS backend yet.`);
    }
  }

  /** One ES import statement: a named import of the items the target module exports, or a
   *  side-effect import when the importing module uses none of them. */
  private emitImportBinding(binding: JsImportBinding): void {
    const alias = binding.alias === null ? "" : ` as ${binding.alias}`;
    this.line(`// import "${binding.source}"${alias} -> ${binding.moduleId} (${binding.specifier})`);
    if (binding.items.length === 0) {
      this.line(`import ${JSON.stringify(binding.specifier)};`);
      return;
    }
    const names = binding.items
      .map((item) => (item.name === item.local ? item.name : `${item.name} as ${item.local}`))
      .join(", ");
    this.line(`import { ${names} } from ${JSON.stringify(binding.specifier)};`);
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
      case "impl":
        // Collected and emitted after every declaration: a method is installed on the struct's
        // factory, which the module may declare below the impl (see `emitImpl`).
        this.impls.push(declaration);
        return;
      case "agent":
        this.emitAgent(declaration);
        return;
      default:
        this.report("E8901", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(`// ${declaration.kind} '${declaration.name}' is not emitted by the JS backend yet.`);
        return;
    }
  }

  /** A struct is a factory over a plain record: one parameter per field, in field order (the
   *  layout contract). `Point(1, 2)` in Setu then emits as `Point(1, 2)` and `p.x` as `p.x`. */
  private emitStruct(declaration: HirStruct): void {
    const fields = declaration.fields.map((field) => field.name);
    const signature = declaration.fields
      .map((field) => `${field.name}: ${typeText(field.type)}`)
      .join(", ");
    const body = signature.length === 0 ? "{ }" : `{ ${signature} }`;
    const head = `// struct ${declaration.name}${genericSuffix(declaration.generics)} ${body}`;
    if (!this.checkTypeName(declaration.name, declaration.span, "struct")) return;
    this.line(head);
    for (const field of declaration.fields) {
      if (RESERVED_FIELD_NAMES.has(field.name)) {
        this.report("E8907", field.span, `field '${field.name}' of struct '${declaration.name}'`);
        this.line(
          `// field '${field.name}' of struct '${declaration.name}' is a name the emitted JavaScript reserves.`,
        );
      }
    }
    const fieldList = fields.map((field) => JSON.stringify(field)).join(", ");
    this.line(
      `const ${declaration.name} = ${RUNTIME_NAME}.structType(${JSON.stringify(declaration.name)}, [${fieldList}]);`,
    );
    this.emittedStructs.add(declaration.name);
  }

  /** An enum is the namespace of a tagged union: one property per variant, a function when the
   *  variant carries a payload and a frozen singleton when it does not. The number in the
   *  emitted table is the payload arity. */
  private emitEnum(declaration: HirEnum): void {
    const variants = declaration.variants
      .map((variant) =>
        variant.payload.length === 0
          ? variant.name
          : `${variant.name}(${variant.payload.map(typeText).join(", ")})`,
      )
      .join(" | ");
    const body = variants.length === 0 ? "{ }" : `{ ${variants} }`;
    const head = `// enum ${declaration.name}${genericSuffix(declaration.generics)} ${body}`;
    if (!this.checkTypeName(declaration.name, declaration.span, "enum")) return;
    this.line(head);
    for (const variant of declaration.variants) {
      if (RESERVED_FIELD_NAMES.has(variant.name)) {
        this.report("E8907", variant.span, `variant '${variant.name}' of enum '${declaration.name}'`);
        this.line(
          `// variant '${variant.name}' of enum '${declaration.name}' is a name the emitted JavaScript reserves.`,
        );
      }
    }
    const arities = declaration.variants
      .map((variant) => `${variant.name}: ${variant.payload.length}`)
      .join(", ");
    this.line(
      `const ${declaration.name} = ${RUNTIME_NAME}.enumType(${JSON.stringify(declaration.name)}, { ${arities} });`,
    );
  }

  /** A type alias is not a distinct type: the plan erases it in codegen and keeps it in the
   *  generated doc comment, which is all that is emitted here. */
  private emitTypeAlias(declaration: HirTypeAlias): void {
    this.line(
      `// type ${declaration.name} = ${typeText(declaration.type)} — erased; a type alias is not a distinct type.`,
    );
  }

  // ---- impl blocks --------------------------------------------------------------------------

  /** The struct name an `impl` attaches its methods to: the type after `for`, or the impl's own
   *  name for an inherent impl. `null` when the target is not a plain named type (`impl T for
   *  int | Text` has no descriptor to attach to). */
  private implTarget(impl: HirImpl): string | null {
    if (impl.forType === null) return impl.name;
    return impl.forType.kind === "typeRef" ? impl.forType.name : null;
  }

  /** An `impl` block: every method becomes a property of its target struct type's prototype, so
   *  that `p.get()` in Setu emits `p.get()` in JavaScript and runs with `p` as the receiver.
   *
   *  The runtime installs the wrapper (`__setu.method`): the emitted function keeps the Setu
   *  signature, `self` first, and the wrapper passes the JavaScript `this` of the call as that
   *  first argument. `mut self` therefore mutates the receiver itself, which is the object the
   *  call site holds.
   *
   *  A method without a `self` parameter is an associated function (`Point.new(3)`, LANG-035):
   *  there is no receiver, so it is emitted on the factory itself, where the call site looks.
   *
   *  The block is emitted after every declaration, so an `impl` written above its `struct` still
   *  finds the factory bound. An impl whose target is not a struct this module emitted — a
   *  primitive, an enum, a type from another module, a struct the module had to skip as E8908 —
   *  has nothing to attach to and is E8901. */
  private emitImpl(impl: HirImpl): void {
    const target = this.implTarget(impl);
    const trait = impl.forType === null ? "" : ` for ${typeText(impl.forType)}`;
    const head = `// impl ${impl.name}${trait}`;
    if (target === null || !this.emittedStructs.has(target)) {
      this.report("E8901", impl.span, `impl '${impl.name}${trait}'`);
      this.line(
        `${head} — not emitted: its target is not a struct this module declares.`,
      );
      return;
    }
    this.line(head);
    for (const method of impl.methods) {
      if (RESERVED_FIELD_NAMES.has(method.name)) {
        this.report("E8907", method.span, `method '${method.name}' of impl '${impl.name}'`);
        this.line(
          `// method '${method.name}' of impl '${impl.name}' is a name the emitted JavaScript reserves.`,
        );
        continue;
      }
      this.emitMethod(target, method);
    }
  }

  /** One method of an impl: a prototype method when its first parameter is the receiver `self`
   *  (the rule `src/typecheck/env.ts` uses to drop the receiver), an associated function on the
   *  factory otherwise. */
  private emitMethod(target: string, method: HirFunction): void {
    const params = method.params.map((param) => param.name).join(", ");
    this.checkShadowedParams(method);
    const receiver = method.params[0]?.name === "self";
    if (receiver) {
      this.line(
        `${RUNTIME_NAME}.method(${target}, ${JSON.stringify(method.name)}, function (${params}) {`,
      );
    } else {
      this.line(`${target}.${method.name} = function (${params}) {`);
    }
    this.emitBlockBody(method.body, 1, "return");
    this.line(receiver ? "});" : "};");
  }

  // ---- agent blocks --------------------------------------------------------------------------

  /** An `agent` block as a module-level descriptor: `const Reviewer = __setu.agent("Reviewer",
   *  spec)` where `spec` holds the declared tools, the budget caps, and the block's tasks and
   *  functions as the emitted functions themselves.
   *
   *      agent Reviewer {                       const Reviewer = __setu.agent("Reviewer", (() => {
   *        tools: [read_file, run_tests]          function review(diff) {
   *        budget: { tokens: 20_000 }               return check(diff);
   *        task review(diff) -> V { ... }         }
   *      }                                        return {
   *                                                 tools: ["read_file", "run_tests"],
   *                                                 budget: { tokens: 20000 },
   *                                                 tasks: { review: review },
   *                                                 fns: { },
   *                                               };
   *                                             })());
   *
   *  The functions live inside the closure so that a task calling another task or function of the
   *  same agent resolves to the name the agent scope gave it (E3001 keeps those names out of the
   *  module scope), and the descriptor exposes them so a caller can reach them as
   *  `Reviewer.tasks.review(...)`.
   *
   *  The tools list becomes the names it declared (LANG-114: a tool is a name from the registry,
   *  not a value in the module) and the budget becomes a record of numbers (LANG-117: a cap is a
   *  positive integer constant). A value that is neither — an item that is not `tools`, `budget`
   *  or `model`, a list whose elements are not names, a cap that is not a positive constant — has
   *  no place in the descriptor and is E8901, with the source text kept as a comment. */
  private emitAgent(agent: HirAgent): void {
    if (!this.checkTypeName(agent.name, agent.span, "agent")) return;
    const tools: string[] = [];
    const budget: string[] = [];
    const extra: string[] = [];
    for (const member of agent.items) {
      if (member.kind !== "agentItem") continue;
      if (member.name === "tools") {
        const parsed = parseNameList(member.value.raw);
        if (!parsed.ok) {
          this.report("E8901", member.span, `tools of agent '${agent.name}'`);
          this.line(`// tools of agent '${agent.name}': ${member.value.raw} — not a list of tool names.`);
        }
        for (const name of parsed.names) tools.push(JSON.stringify(name));
        continue;
      }
      if (member.name === "budget") {
        const parsed = parseBudgetRecord(member.value.raw);
        if (!parsed.ok) {
          this.report("E8901", member.span, `budget of agent '${agent.name}'`);
          this.line(`// budget of agent '${agent.name}': ${member.value.raw} — not a record of caps.`);
        }
        for (const field of parsed.fields) {
          const value = positiveConstant(field.value);
          if (value === null) {
            this.report("E8901", member.span, `budget cap '${field.name}' of agent '${agent.name}'`);
            this.line(
              `// budget cap '${field.name}' of agent '${agent.name}': ${field.value} — not a positive integer constant.`,
            );
            continue;
          }
          budget.push(`${field.name}: ${String(value)}`);
        }
        continue;
      }
      if (member.name === "model") {
        const text = member.value.raw.trim();
        const quoted =
          text.length >= 2 && (text.startsWith('"') || text.startsWith("'")) ? text : null;
        if (quoted === null) {
          this.report("E8901", member.span, `model of agent '${agent.name}'`);
          this.line(`// model of agent '${agent.name}': ${member.value.raw} — not a model name.`);
          continue;
        }
        extra.push(`model: ${JSON.stringify(quoted.slice(1, -1))}`);
        continue;
      }
      this.report("E8901", member.span, `item '${member.name}' of agent '${agent.name}'`);
      this.line(`// item '${member.name}' of agent '${agent.name}' is not emitted by the JS backend.`);
    }
    const fns: HirFunction[] = [];
    const tasks: HirTask[] = [];
    for (const member of agent.items) {
      if (member.kind === "function") fns.push(member);
      else if (member.kind === "task") tasks.push(member);
    }
    this.line(`// agent ${agent.name}`);
    this.line(`const ${agent.name} = ${RUNTIME_NAME}.agent(${JSON.stringify(agent.name)}, (() => {`);
    for (const fn of fns) this.emitAgentFn(fn, 1);
    for (const task of tasks) this.emitAgentFn(task, 1);
    this.line("return {", 1);
    this.line(`tools: [${tools.join(", ")}],`, 2);
    this.line(budget.length === 0 ? "budget: { }," : `budget: { ${budget.join(", ")} },`, 2);
    for (const one of extra) this.line(`${one},`, 2);
    const taskEntries = tasks.map((task) => `${task.name}: ${task.name}`).join(", ");
    const fnEntries = fns.map((fn) => `${fn.name}: ${fn.name}`).join(", ");
    this.line(taskEntries.length === 0 ? "tasks: { }," : `tasks: { ${taskEntries} },`, 2);
    this.line(fnEntries.length === 0 ? "fns: { }," : `fns: { ${fnEntries} },`, 2);
    this.line("};", 1);
    this.line("})());");
  }

  /** One function or task of an agent, as a function declaration inside the agent's closure. */
  private emitAgentFn(fn: HirFunction | HirTask, depth: number): void {
    const params = fn.params.map((param) => param.name).join(", ");
    this.checkShadowedParams(fn);
    this.line(`function ${fn.name}(${params}) {`, depth);
    this.emitBlockBody(fn.body, depth + 1, "return");
    this.line("}", depth);
  }

  /** A struct or enum name that the emitted module cannot bind is reported (E8908) and the
   *  declaration is left out as a comment: emitting `const class = ...` would be a syntax error. */
  private checkTypeName(name: string, span: Span, kind: string): boolean {
    if (!RESERVED_TYPE_NAMES.has(name)) return true;
    this.report("E8908", span, `${kind} '${name}'`);
    this.line(`// ${kind} '${name}' cannot be emitted: '${name}' is reserved in the emitted JavaScript.`);
    return false;
  }

  private emitFunction(fn: HirFunction): void {
    const params = fn.params.map((param) => param.name).join(", ");
    const prefix = `${fn.exported ? "export " : ""}${fn.async ? "async " : ""}`;
    this.checkShadowedParams(fn);
    this.line(`${prefix}function ${fn.name}(${params}) {`);
    this.emitBlockBody(fn.body, 1, "return");
    this.line("}");
  }

  /**
   * E8912: a `let` at the top of the function body that re-declares a parameter name.
   *
   * Setu lets a local shadow a parameter (name resolution: "an inner declaration hides an outer
   * one"), but JavaScript has one flat scope per function: `function f(a) { const a = 5; }` is a
   * SyntaxError. A nested block is a scope of its own in JavaScript too, so only the body's own
   * statements are checked.
   */
  private checkShadowedParams(fn: HirFunction | HirTask): void {
    const params = new Set(fn.params.map((param) => param.name));
    if (params.size === 0) return;
    for (const statement of fn.body.statements) {
      if (statement.kind === "letStmt" && params.has(statement.name)) {
        this.report("E8912", statement.span, `\`${statement.name}\``);
      }
    }
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The statements of a block, split into the ones that run in place and the ones that are
   *  deferred to its exit (GAP-14). Both lists keep the source order; the deferred one is emitted
   *  in reverse, which is the LIFO order LANG-053 gives. */
  private splitDefers(block: HirBlock): {
    readonly body: readonly HirStmt[];
    readonly deferred: readonly HirDeferStmt[];
  } {
    const body: HirStmt[] = [];
    const deferred: HirDeferStmt[] = [];
    for (const statement of block.statements) {
      if (statement.kind === "deferStmt") deferred.push(statement);
      else body.push(statement);
    }
    return { body, deferred };
  }

  /** The body of a function, a loop, a branch or a block: its statements, then the block's value
   *  — as `return value;` when the block is a function body (`mode: "return"`), as an expression
   *  statement when the block is a control-flow body or a plain block (`mode: "discard"`).
   *
   *  A block with a `defer` in it is emitted as `try { <the rest> } finally { <the deferred> }`:
   *  the `finally` is what makes the deferred body run on normal exit, on `return`, on
   *  `break`/`continue` and on a `throw`, and the throw still propagates afterwards.
   *
   *  The `finally` is a scope of its own in JavaScript, so a binding declared inside the `try` is
   *  not visible to the deferred body. The block's own top-level `let` bindings are therefore
   *  declared before the `try` and assigned inside it, which keeps them in the block's scope —
   *  the scope the Setu source gave them:
   *
   *      let x = 1;        let x;  try { x = 1; ... } finally { print(x); }
   *      defer print(x);
   *      ...
   *
   *  At the module level that scope is the module's, so the same hoisting is what keeps a
   *  module-level binding visible to the functions declared above the initialiser. A block with
   *  no defer in it is emitted exactly as it was. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    const { body, deferred } = this.splitDefers(block);
    if (deferred.length === 0) {
      for (const statement of body) this.emitStmt(statement, depth);
      if (block.value !== null) {
        const value = this.expr(block.value, 0);
        this.line(mode === "return" ? `return ${value};` : `${value};`, depth);
      }
      return;
    }
    for (const statement of body) {
      if (statement.kind === "letStmt") this.line(`let ${statement.name};`, depth);
    }
    this.line("try {", depth);
    for (const statement of body) {
      if (statement.kind !== "letStmt") {
        this.emitStmt(statement, depth + 1);
        continue;
      }
      if (statement.initializer === null) continue;
      this.line(`${statement.name} = ${this.expr(statement.initializer, 0)};`, depth + 1);
    }
    if (block.value !== null) {
      const value = this.expr(block.value, 0);
      this.line(mode === "return" ? `return ${value};` : `${value};`, depth + 1);
    }
    this.line("} finally {", depth);
    this.emitDeferred(deferred, depth + 1);
    this.line("}", depth);
  }

  /** The deferred bodies of one block, at its exit, in reverse order of declaration (LANG-053).
   *  A body that declares a name at its own top level gets a block of its own: every deferred
   *  body of the block shares the one `finally` block, and two `let x` in one scope would be a
   *  JavaScript SyntaxError, while in the Setu source each defer body is its own block. */
  private emitDeferred(deferred: readonly HirDeferStmt[], depth: number): void {
    for (const statement of [...deferred].reverse()) {
      const body = statement.body;
      if (!body.statements.some((one) => one.kind === "letStmt")) {
        this.emitBlockBody(body, depth, "discard");
        continue;
      }
      this.line("{", depth);
      this.emitBlockBody(body, depth + 1, "discard");
      this.line("}", depth);
    }
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const keyword = stmt.mutable || stmt.initializer === null ? "let" : "const";
        const init = stmt.initializer === null ? "" : ` = ${this.expr(stmt.initializer, 0)}`;
        this.line(`${keyword} ${stmt.name}${init};`, depth);
        return;
      }
      case "exprStmt":
        this.line(`${this.expr(stmt.expression, 0)};`, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        // LANG-049: `while` in JavaScript takes a label the same way a `for` does.
        this.line(`${labelPrefix(stmt.label)}while (${this.expr(stmt.condition, 0)}) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(
          `${labelPrefix(stmt.label)}for (const ${binding} of ${this.expr(stmt.iterable, 0)}) {`,
          depth,
        );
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
        // A defer is lifted out of its block by `splitDefers` and emitted in that block's
        // `finally` (GAP-14). Reaching this case means a statement outside a block body, which
        // the emitter does not produce; the body is emitted in place so nothing is dropped.
        this.emitBlockBody(stmt.body, depth, "discard");
        return;
      case "guardStmt":
        this.line(`if (!(${this.expr(stmt.condition, 0)})) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "breakStmt":
        // LANG-048: "All targets have a direct mapping" — JavaScript has `break`. Inside a
        // block that holds a `defer` the statement sits in the `try` of a `try`/`finally`, and
        // JavaScript runs the `finally` before the `break` takes effect: the deferred calls
        // still run (see the GAP-17 note at the top of this file and summary.md).
        // LANG-049: "JS: labels" — `break outer;` leaves the loop the label names.
        this.line(stmt.label === null ? "break;" : `break ${stmt.label};`, depth);
        return;
      case "continueStmt":
        // The same for `continue`: a `finally` on the way out runs first, then the loop
        // advances to its next iteration.
        this.line(stmt.label === null ? "continue;" : `continue ${stmt.label};`, depth);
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
    this.report("E8902", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try { ... } catch (name) { ... }`: the first catch clause only (see E8905). */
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
      this.report("E8905", stmt.span, `${stmt.catches.length} catch clauses`);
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
      case "listLiteral": {
        const items = node.elements.map((element) => this.expr(element, 0));
        return { text: `${RUNTIME_NAME}.list(${items.join(", ")})`, prec: PREC.postfix };
      }
      case "matchExpr":
        return this.matchExpr(node);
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
          this.report("E8902", node.span, `byte literal ${node.text}`);
          return { text: "undefined", prec: PREC.primary };
        }
        return { text: String(value), prec: PREC.primary };
      }
      case "int":
        if (!exactNumberLiteral(node.text)) {
          this.report("E8902", node.span, `integer literal ${node.text} would lose precision`);
          return { text: "undefined", prec: PREC.primary };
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
    // `invoice.total` where `invoice` is an import alias: the item is the local binding the
    // import statement declares (WP-028). A name the target module does not export has no
    // binding: the reference is left as written and reported (E8910).
    if (object.kind === "ident") {
      const items = this.importItems.get(object.name);
      if (items !== undefined) {
        const local = items.get(node.name);
        if (local !== undefined) return { text: local, prec: PREC.primary };
        this.report("E8910", node.span, `'${object.name}.${node.name}'`);
      }
    }
    // `1.x` is a syntax error in JavaScript: a numeric literal needs parentheses as an object.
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
      // Only a call the lowering resolved to a prelude item is the builtin: a local `fn round`
      // shadows the prelude name and is an ordinary call to the user's function (B-01).
      const mathFn =
        node.preludeCall === true && Object.hasOwn(MATH_BUILTINS, node.callee.name)
          ? MATH_BUILTINS[node.callee.name]
          : undefined;
      if (mathFn !== undefined) {
        return { text: `${RUNTIME_NAME}.${mathFn}(${args.join(", ")})`, prec: PREC.postfix };
      }
    }
    if (node.callee.kind === "member") {
      // An imported item is a plain function call; it is never a Result method, even when the
      // item is named like one (WP-028).
      if (this.importedLocal(node.callee) !== null) {
        return { text: `${this.expr(node.callee, PREC.postfix)}(${args.join(", ")})`, prec: PREC.postfix };
      }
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
      // `.len()` on a list or a string (LANG-030, the Len trait): the shim reads `.length` on
      // the JS target, and still calls a struct's own `len` method when it has one.
      if (node.callee.name === "len" && node.args.length === 0) {
        const receiver = this.expr(node.callee.object, 0);
        return { text: `${RUNTIME_NAME}.len(${receiver})`, prec: PREC.postfix };
      }
    }
    const callee = this.expr(node.callee, PREC.postfix);
    return { text: `${callee}(${args.join(", ")})`, prec: PREC.postfix };
  }

  /** The local binding of `alias.item` when `alias` is an import alias and the item is bound by
   *  its import statement, else `null`. Side-effect free: `member` does the reporting. */
  private importedLocal(node: HirMember): string | null {
    if (node.object.kind !== "ident") return null;
    const items = this.importItems.get(node.object.name);
    if (items === undefined) return null;
    return items.get(node.name) ?? null;
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one).
   *  A named argument loses its name: JavaScript has no named arguments (E8903). */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    for (const arg of args) {
      if (arg.name !== null) this.report("E8903", arg.span, `argument '${arg.name}'`);
      rendered.push(this.expr(arg.value, 0));
    }
    return rendered;
  }

  private binary(node: HirBinary): Rendered {
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than JavaScript's nullish coalescing.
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
      this.report("E8904", node.span, `operator '${node.op}'`);
      return { text: "undefined", prec: PREC.primary };
    }
    // `int / int` is integer division: the type checker types it `int` and the SIR has a separate
    // `div` (audit finding A-12). JavaScript's `/` is a float division, so the shim truncates —
    // through its own helper, not the global `Math.trunc`, which a Setu `let Math` would shadow
    // (audit finding B-07) — and traps on a zero divisor, which JavaScript's `/` does not: it
    // gives Infinity (audit finding B-06).
    if (node.op === "/" && node.intDivision === true) {
      const left = this.expr(node.left, PREC.mul);
      const right = this.expr(node.right, PREC.mul + 1);
      return { text: `${RUNTIME_NAME}.idiv(${left}, ${right})`, prec: PREC.primary };
    }
    // `%` is Setu's remainder: JavaScript's `a % b` is the operation itself, but a zero divisor
    // gives NaN where Setu traps (audit finding B-06), so the shim checks the divisor.
    if (node.op === "%") {
      const left = this.expr(node.left, PREC.mul);
      const right = this.expr(node.right, PREC.mul + 1);
      return { text: `${RUNTIME_NAME}.mod(${left}, ${right})`, prec: PREC.primary };
    }
    const left = this.expr(node.left, op.prec);
    const right = this.expr(node.right, op.prec + 1);
    return { text: `${left} ${op.js} ${right}`, prec: op.prec };
  }

  private unary(node: HirUnary): Rendered {
    if (!UNARY_OPS.has(node.op)) {
      this.report("E8904", node.span, `operator '${node.op}'`);
      return { text: "undefined", prec: PREC.primary };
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

  /** `match subject { arms }` (LANG-045): an arrow IIFE that evaluates the subject once and then
   *  tries the arms in order as a chain of `if` statements, so the first arm whose pattern
   *  matches returns its body. A pattern is a condition over the value plus the `const` bindings
   *  it makes, and a guard is an `if` around the body, so a guard that fails falls through to
   *  the arms below it.
   *
   *  An enum pattern tests the runtime's tag: an enum value is `{ tag, payload }` with the enum's
   *  name in a non-enumerable `enum` (WP-027), so `Shape.Circle => ...` becomes
   *  `__setuMatch.enum === "Shape" && __setuMatch.tag === "Circle"`. The chain ends in a throw:
   *  a match that leaves a value out is E4031 from the exhaustiveness checker, so reaching the
   *  end means the program did not check. The subject is held in one `const` whose name is
   *  derived from the runtime namespace (`__setuMatch`), so no Setu declaration shadows it by
   *  accident.
   */
  private matchExpr(node: HirMatchExpr): Rendered {
    const parts: string[] = [`const ${MATCH_TEMP} = ${this.expr(node.subject, 0)};`];
    for (const arm of node.arms) {
      const text = this.matchArm(arm, MATCH_TEMP);
      if (text !== null) parts.push(text);
    }
    parts.push('throw new Error("non-exhaustive match");');
    return { text: `(() => { ${parts.join(" ")} })()`, prec: PREC.postfix };
  }

  /** One arm as an `if` statement over the matched value: `if (condition) { bindings;
   *  return body; }`, with the body behind the guard's `if` when the arm has one. `null` when
   *  the pattern is one this backend does not emit — `patternMatch` has already reported it. */
  private matchArm(arm: HirMatchArm, value: string): string | null {
    let pattern: HirPattern = arm.pattern;
    let guard: string | null = null;
    if (pattern.kind === "guardPat") {
      guard = this.expr(pattern.guard, 0);
      pattern = pattern.pattern;
    }
    const matched = this.patternMatch(pattern, value);
    if (matched === null) return null;
    const body = this.expr(arm.body, 0);
    const statements = [...matched.bindings];
    if (guard === null) statements.push(`return ${body};`);
    else statements.push(`if (${guard}) { return ${body}; }`);
    return `if (${matched.condition}) { ${statements.join(" ")} }`;
  }

  /** A pattern as the condition that tests it and the `const` bindings it introduces, over the
   *  JavaScript expression `value` that holds the value being matched. `null` when the pattern is
   *  one this backend does not emit, after reporting it (E8902): an or-pattern whose alternatives
   *  bind names, and a guard nested inside another pattern.
   *
   *  The shapes are the runtime's value model: an enum value is `{ tag, payload }` with its enum's
   *  name in `enum`, a struct value is a plain record with its name in `__type`, a list and a
   *  tuple are arrays. */
  private patternMatch(
    pattern: HirPattern,
    value: string,
  ): { readonly condition: string; readonly bindings: string[] } | null {
    switch (pattern.kind) {
      case "wildcardPat":
        return { condition: "true", bindings: [] };
      case "identPat":
        return { condition: "true", bindings: [`const ${pattern.name} = ${value};`] };
      case "literalPat": {
        const literal: HirLiteral = {
          kind: "literal",
          literalKind: pattern.literalKind,
          text: pattern.text,
          span: pattern.span,
        };
        const text = this.literal(literal).text;
        return { condition: `${RUNTIME_NAME}.eq(${value}, ${text})`, bindings: [] };
      }
      case "enumPat":
        return {
          condition: `${value}.enum === ${JSON.stringify(pattern.enumName)} && ${value}.tag === ${JSON.stringify(pattern.variant)}`,
          bindings: [],
        };
      case "atPat": {
        const inner = this.patternMatch(pattern.pattern, value);
        if (inner === null) return null;
        return {
          condition: inner.condition,
          bindings: [`const ${pattern.name} = ${value};`, ...inner.bindings],
        };
      }
      case "orPat": {
        const left = this.patternMatch(pattern.left, value);
        const right = this.patternMatch(pattern.right, value);
        if (left === null || right === null) return null;
        if (left.bindings.length > 0 || right.bindings.length > 0) {
          this.report("E8902", pattern.span, "or-pattern that binds a name");
          return null;
        }
        return { condition: `(${left.condition}) || (${right.condition})`, bindings: [] };
      }
      case "structPat": {
        const conditions = [`${value}.__type === ${JSON.stringify(pattern.structName)}`];
        const bindings: string[] = [];
        for (const field of pattern.fields) {
          const path = `${value}.${field.name}`;
          if (field.pattern === null) {
            bindings.push(`const ${field.name} = ${path};`);
            continue;
          }
          const inner = this.patternMatch(field.pattern, path);
          if (inner === null) return null;
          conditions.push(inner.condition);
          bindings.push(...inner.bindings);
        }
        return { condition: conditions.join(" && "), bindings };
      }
      case "tuplePat":
      case "listPat": {
        const conditions = [`Array.isArray(${value})`, `${value}.length === ${pattern.elements.length}`];
        const bindings: string[] = [];
        for (const [index, element] of pattern.elements.entries()) {
          const inner = this.patternMatch(element, `${value}[${index}]`);
          if (inner === null) return null;
          conditions.push(inner.condition);
          bindings.push(...inner.bindings);
        }
        return { condition: conditions.join(" && "), bindings };
      }
      case "guardPat":
        // A guard belongs to its arm, which `matchArm` puts around the body; a guard nested in
        // another pattern has nowhere to go in an `if` chain.
        this.report("E8902", pattern.span, "a guard inside a nested pattern");
        return null;
    }
  }

  private lambda(node: HirLambda): Rendered {
    const params = node.params.map((param) => param.name).join(", ");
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
    this.report("E8902", node.span, "pipe into a non-callable expression");
    return { text: "undefined", prec: PREC.primary };
  }

  private assign(node: HirAssign): Rendered {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E8904", node.span, `operator '${node.op}'`);
      return { text: "undefined", prec: PREC.primary };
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
    this.report("E8902", node.span, "assignment to a non-place expression");
    return { text: "undefined", prec: PREC.primary };
  }

  /** A block in expression position: its value when it has no statements, else an arrow IIFE
   *  that returns the value. */
  private blockAsExpr(block: HirBlock): string {
    if (block.statements.length === 0) {
      return block.value === null ? "undefined" : this.expr(block.value, 0);
    }
    // A branch with statements becomes an arrow IIFE, and JavaScript has no `break` that leaves
    // a loop from inside a function: the target cannot express it, so it is reported (E8902)
    // rather than emitted as text node would reject (LANG-048: "a target that cannot express it
    // fails with an E8xxx code, never by changing behaviour").
    if (this.hasLoopControl(block, [])) {
      this.report("E8902", block.span, "a break or continue inside a block used as an expression");
    }
    const statements = this.blockStatements(block, "return");
    return `(() => { ${statements.join(" ")} })()`;
  }

  /** True when `block` holds a `break` or `continue` that no loop of the block's own encloses.
   *  A nested `for`/`while` is not searched: a `break` inside it leaves that loop, which the
   *  arrow IIFE can express. `labels` are the labels of the loops of the block's own that enclose
   *  the statement being looked at, so a `break outer` is not reported when `outer` is one of
   *  them, and is reported when it names a loop outside the IIFE (LANG-049). */
  private hasLoopControl(block: HirBlock, labels: readonly string[]): boolean {
    const inBlock = (one: HirBlock, inner: readonly string[]): boolean =>
      one.statements.some((statement) => inStmt(statement, inner));
    const inStmt = (statement: HirStmt, inner: readonly string[]): boolean => {
      switch (statement.kind) {
        case "breakStmt":
        case "continueStmt":
          return statement.label === null || !inner.includes(statement.label);
        case "ifStmt": {
          if (inBlock(statement.then, inner)) return true;
          if (statement.else === null) return false;
          return statement.else.kind === "ifStmt"
            ? inStmt(statement.else, inner)
            : inBlock(statement.else, inner);
        }
        case "tryStmt":
          return (
            inBlock(statement.body, inner) ||
            statement.catches.some((clause) => inBlock(clause.body, inner))
          );
        case "deferStmt":
          return inBlock(statement.body, inner);
        case "guardStmt":
          return inBlock(statement.body, inner);
        case "block":
          return inBlock(statement, inner);
        // A loop of its own owns the `break` inside it; a labelled loop adds its label to the
        // set a labelled `break` may name.
        case "forStmt":
        case "whileStmt":
          return (
            statement.label !== null &&
            inBlock(statement.body, [...inner, statement.label])
          );
        // The other statements hold no statement.
        case "letStmt":
        case "exprStmt":
        case "returnStmt":
        case "throwStmt":
          return false;
      }
    };
    return inBlock(block, labels);
  }

  /** The statements of a block, one line each, and then its value: `return value;` when the
   *  block is a function or arrow body (`mode: "return"`), an expression statement otherwise.
   *  Rendered into a scratch buffer at depth 0, so the result can be joined onto one line; the
   *  lowering is `emitBlockBody`'s, `defer` included. */
  private blockStatements(block: HirBlock, mode: "return" | "discard"): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      this.emitBlockBody(block, 0, mode);
      return this.lines;
    } finally {
      this.lines = saved;
    }
  }

  // ---- output -------------------------------------------------------------------------------

  private line(text: string, depth = 0): void {
    this.lines.push(text.length === 0 ? "" : `${INDENT.repeat(depth)}${text}`);
  }

  private report(code: JsBackendDiagnosticCode, span: Span, detail: string): void {
    const record = JS_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as JavaScript source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitJsModule(module: HirModule, options: JsEmitOptions = {}): JsEmitResult {
  const emitter = new JsEmitter(
    (options.runtime ?? "inline") === "inline",
    options.imports ?? null,
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type helpers -----------------------------------------------------------------------------

/** The bracket suffix of a generic declaration in a comment: `[T, U]`, or the empty string when
 *  the declaration is not generic. The emitted JavaScript erases the parameters. */
function genericSuffix(generics: readonly { readonly name: string }[]): string {
  if (generics.length === 0) return "";
  return `[${generics.map((generic) => generic.name).join(", ")}]`;
}

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted JavaScript depends on this text. */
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

/** A triple-quoted string (`"""..."""`) as a JavaScript template literal. The content is kept
 *  verbatim (no indentation stripping, which belongs to the string's own lowering); a backtick
 *  and a `${` are escaped so the template stays a template. */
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
