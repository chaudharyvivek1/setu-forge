/** Setu compiler — the Python 3 backend: expressions, statements and declarations (WP-036,
 * extended by WP-037 with the Result/Option combinators).
 *
 * `emitPyModule(hir)` lowers one HIR module to Python 3 source text. The input is the same
 * `HirModule` the JavaScript backend (`src/backend/js/emit.ts`) takes from `src/hir/lower.ts`,
 * and the set of constructs is the one that backend emits today: literals, identifiers, binary
 * and unary operators, calls, member access and indexing, `if`/`else` (statement and
 * expression), `while`, `for`, blocks, `let`/`const`, `return`, function declarations, lambdas,
 * string literals, structs, enums, and the Option/Result constructors and accessors of the
 * runtime shim. Traits, impls and agents are a later package (E8971); `match` and `defer` are
 * E8972.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR
 * is the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`; the mapping below is the table the backend IR will
 * lower into.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## What is emitted
 *
 *   - the runtime shim (`src/backend/py/runtime.ts`) after the header, unless `runtime: "none"`;
 *   - a header comment naming the backend and the Setu module;
 *   - every `struct Name { f: T, ... }` as a Python class: one attribute per field, in field
 *     order (the layout contract), a positional constructor in the same order, and the runtime's
 *     base class, which supplies the printed form (`Name { f: 1 }`) and the structural equality.
 *     `Point(1, 2)` in Setu is `Point(1, 2)`, `p.x` is `p.x`, and `p.x = 9` is an ordinary
 *     attribute assignment. The fields are named as the Setu fields are, with the trailing
 *     underscore the name rule adds when a field is a Python keyword;
 *   - every `enum Name { A, B(T, U) }` as the namespace of a tagged union,
 *     `Name = __setu.enum_type("Name", [("A", "A", 0), ("B", "B", 2)])` — each entry is the
 *     attribute, the variant's Setu name and its payload arity. `Name.A` is then a value and
 *     `Name.B(1, 2)` a call; the value carries `.tag` (the variant's name) and `.payload` (a
 *     tuple of the payload values), and the shim's `eq` and `show` compare and print it;
 *   - a type alias as a comment: the plan erases it in codegen, and the emitted Python depends on
 *     nothing in it;
 *   - every function declaration as a `def`; an `async fn` becomes `async def`; parameters are
 *     the Setu names in order; types, generics and effect annotations are erased (the Python
 *     target erases generics, and an annotation the emitter cannot map would be a lie about the
 *     value it labels — `typing` annotations arrive with the package that maps the types);
 *   - every module-level `const` as an assignment;
 *   - every `let`/`let mut` as an assignment: Python has no `const`, so immutability is the
 *     compiler's business and not the emitted text's. A `let` with no initialiser is bound to
 *     Python's `None`, a placeholder the compiler's definite-assignment rule then guards;
 *   - the module initialiser (the top-level statements) last, so it can call what is declared;
 *   - `if`/`elif`/`else`, `while`, `for name in iterable`, `return`, `guard` as
 *     `if not (cond):`, a nested block as its statements (Python has no block scope), `try` as
 *     `try`/`except Exception as name`, `throw` as `raise __setu.SetuError(value)`;
 *   - a lambda as a Python `lambda`, when its body is an expression or a block with no
 *     statements; an `if` expression as the conditional expression `a if cond else b` (with a
 *     `then` branch that is itself a conditional expression parenthesised, because Python reads
 *     the bare form right-associatively);
 *   - a lambda whose body is a block with statements, and an `if`-expression branch that holds
 *     statements (which is what `src/hir/lower` makes of a nested `if` expression), as a `def`
 *     hoisted immediately before the statement whose expression needs it — nested in the
 *     enclosing function, so it closes over that function's locals — with the expression
 *     replaced by the helper's name or by a call to it. Python has no expression that runs
 *     statements, so this is its form of the JavaScript backend's arrow IIFE;
 *   - `%` as `__setu.mod(a, b)`, the remainder truncated toward zero: Setu's `%` is JavaScript's,
 *     and Python's `%` floors (`-7 % 3` is -1 in Setu and 2 in Python);
 *   - a pipe `left |> right` as `right(left)` (or `right(left, args...)` when the right side is
 *     a call), the direct form of the plan's desugaring;
 *   - `true`/`false` as `True`/`False`; `none` and a bare `None` as `__setu.NONE`; an int or
 *     float literal as written; a string literal re-encoded as a Python string literal, so the
 *     value is the same whatever escapes the source used; a triple-quoted string as a Python
 *     triple-quoted string; a raw string as the string its raw escapes decode to; a byte literal
 *     as its numeric value;
 *   - `==`/`!=` as `__setu.eq(a, b)` / `not __setu.eq(a, b)`, because Setu equality is
 *     structural; `and`/`or` as `and`/`or`; `!` as `not`; the arithmetic operators as written,
 *     `%` excepted (below);
 *     `a ?? b` as `__setu.unwrap_or(a, b)`;
 *   - `x[i]` as the bounds-checked `__setu.index(x, i)`, and `x[i] = v` as
 *     `__setu.index_set(x, i, v)` (an assignment to a name or an attribute is a Python
 *     assignment statement);
 *   - `Some`/`Ok`/`Err` as `__setu.some`/`__setu.ok`/`__setu.err`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.expectErr`/`.isOk`/`.isErr`/
 *     `.isSome`/`.isNone` and the combinators `.map`/`.mapErr`/`.andThen`/`.orElse`/`.okOr`/
 *     `.okOrElse` (WP-037) as the shim's functions (`__setu.unwrap_or(recv, d)` and so on). The
 *     shim is a tag plus a field, so a combinator keeps the tag and transforms the contents;
 *   - a named call argument as a Python keyword argument (`call(1, label: "x")` becomes
 *     `call(1, label="x")`): Python has keyword arguments, so the name is kept, not dropped.
 *     A positional argument written after a named one is E8972, because Python forbids it;
 *   - `print(x)` as `print(x)`, which the shim's module-level `print` binds to `__setu.show`;
 *   - the std.math prelude functions (`abs`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`,
 *     `ln`, `cos`, `sin`, STD-005) and `.len()` as the runtime shim's helpers
 *     (`__setu.sqrt(4.0)`, `__setu.len("abc")`): the same calls the JavaScript backend lowers
 *     to `Math.*` and the shim's `len`, so `sqrt(4.0)` is 2 and `"abc".len()` is 3 on both
 *     targets. `ln` is the natural logarithm (`math.log`), and `round` is Python's, which
 *     rounds halfway to even — the known divergence of audit finding B-05, not changed here.
 *     The ten names lower to the prelude function even where the module declares a function of
 *     that name, which is what the JavaScript backend does too; every other callee name stays
 *     an ordinary call;
 *   - a Setu name that is a Python keyword or one of the names the shim reserves is emitted with
 *     one trailing underscore (`class` -> `class_`), at every use: a declaration, a reference, a
 *     parameter, a `for` binding, a catch binding and an attribute name. The rule is applied
 *     consistently, so the rename never changes what a program means.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Python and reported with a
 * stable E89xx diagnostic, so the caller can see that the output is incomplete. E89xx is the
 * range the backends own; the JavaScript backend holds E8901-E8911, and the Python backend
 * takes the next block:
 *
 *   E8971  a declaration this package does not emit (trait, impl, agent), or a struct or enum
 *          whose name the emitted module cannot bind because a call to that name lowers to the
 *          runtime shim (`Some`, `Ok`, `Err`, `None`)
 *   E8972  an expression or statement this package does not emit (`match`, `defer`, a for-loop
 *          pattern other than a name or `_`, an assignment used as an expression, a pipe whose
 *          right side is not callable, a positional argument after a named one, and a block in
 *          expression position that cannot be hoisted into a `def` without changing what it
 *          means — a `break` or `continue` that leaves a loop outside the block, a `return`
 *          that is not a lambda's own, an assignment to a name the block does not bind)
 *   E8973  an operator with no Python mapping
 *   E8974  a second and later `catch` clause of one `try` (one Python `except` clause catches
 *          every Setu clause at once; only the first clause is emitted)
 *   E8975  an import emitted without a module binding (the standard library is not mapped to
 *          Python modules yet)
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - a trait, an impl and an agent are E8971: the Python target has no protocol or impl
 *     lowering yet, so a module that declares one is reported and the declaration is left out as
 *     a comment. A struct or enum named `Some`, `Ok`, `Err` or `None` is E8971 as well, because
 *     a call to one of those names lowers to the Option/Result constructor of the shim and a
 *     struct with that name would therefore never be built;
 *   - a struct is a plain mutable Python object with one attribute per field: the fields are
 *     read and written as attributes (`p.x`, `p.x = 9`), and the class carries no methods of its
 *     own, because Setu's `impl` is E8971. Equality is structural (`__setu.eq`, and the class's
 *     own `__eq__`), and `print` writes `Name { f: value }`, the same form the JavaScript
 *     backend writes;
 *   - an enum value is an instance of the shim's value class: `.tag` is the variant's name and
 *     `.payload` is a tuple, so `s.payload[0]` reads the first payload value through the
 *     bounds-checked index. A payload cannot be destructured: `match` is E8972. Generics are
 *     erased, so `enum Name<T>` keeps its name and loses its parameter;
 *   - a struct field whose Setu name starts with a double underscore (and does not end with one)
 *     is Python's private name: inside the class body the emitted attribute is mangled, so the
 *     field could not be read back. Such a struct is E8971 and is left out as a comment. A
 *     field named like the base class's own method (`__eq__`, `__repr__`) is emitted as written:
 *     an instance attribute does not shadow a special method, which Python looks up on the type;
 *   - a struct or enum named `print` is emitted as written, and then shadows the shim's `print`:
 *     the module's `print(...)` calls reach the Setu declaration, as they do in Setu, so the file
 *     prints nothing. The same rule the function names follow applies to the type names;
 *   - the Option/Result combinators are `__setu` functions, not methods on the value: the
 *     emitter maps the method names listed above and nothing else. `__setu.ok_or`,
 *     `__setu.ok_or_else`, `__setu.expect_err`, `__setu.tag` and the rest of the shim are
 *     reachable from emitted code only through the namespace, because the table is keyed by
 *     method name and a name it does not list is an ordinary attribute call;
 *   - `match` is E8972: an Option or Result can be built, compared, unwrapped, mapped and
 *     chained but not destructured;
 *   - a nested block emits its statements at the enclosing indentation, because Python has no
 *     block scope: a name declared inside the block is visible after it;
 *   - a `try`/`catch` binds the *Setu* value, not the Python exception: the emitter writes
 *     `except Exception as err:` and then `err = __setu.caught(err)`, so a `throw "boom"` read
 *     in the catch clause is the string `"boom"`;
 *   - `for` over a Setu list, tuple or string iterates the Python object, so it visits
 *     characters of a `str` and items of a `list`, as the JavaScript backend does;
 *   - an index assignment writes into a mutable container: `__setu.index_set` assigns into a
 *     Python list, and a `str` is immutable, so assigning into a string raises TypeError;
 *   - an `if` expression written as the last statement of a block is lowered by `src/hir/lower`
 *     to an `ifStmt` with no value, so a block in expression position that holds one holds a
 *     statement and no value: the branch is hoisted into a `def` (see above) that returns
 *     nothing, so the value is Python's `None`, which `__setu.show` writes as `undefined`. The
 *     JavaScript backend emits an arrow IIFE for the same HIR, which returns `undefined` too, so
 *     the two targets print the same thing;
 *   - a hoisted `def` is named `_setu_fn_N` (a lambda body) or `_setu_block_N` (a branch), with
 *     one counter per module. A Setu name that starts with the shim's `_setu_` prefix is emitted
 *     with a trailing underscore, so no Setu name can collide with a helper's;
 *   - `int` division is Python's: `/` on two ints is true division and yields a float, which
 *     `__setu.show` writes without a fractional part (`5.0` prints as `5`);
 *   - types, generics and effects are erased: no `typing` annotation is emitted yet. A struct
 *     is a class with the runtime's base class rather than a `dataclasses` dataclass, because
 *     the shim imports nothing but `json` and `sys`.
 *
 * Plan: BACK-003 (Python backend), PASS-036 (code emitter), WP-036, WP-037, GAP-9.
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
  HirNode,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirTryStmt,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import { hirChildren } from "../../hir/hir.js";
import { RUNTIME_NAME, runtimeLines } from "./runtime.js"
import { canonicalIntLiteral } from "../literals.js";

/** The diagnostic codes the Python emitter reports. E89xx is the range the backends own; the
 *  JavaScript backend holds E8901-E8911, and this backend takes the next block. */
export type PyBackendDiagnosticCode = "E8971" | "E8972" | "E8973" | "E8974" | "E8975";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const PY_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<PyBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8971: {
    code: "E8971",
    severity: "error",
    title: "Declaration not emitted by the Python backend yet",
    cause: "The declaration is a kind the Python backend does not emit: it emits functions, constants, structs and enums only.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8972: {
    code: "E8972",
    severity: "error",
    title: "Construct not emitted by the Python backend yet",
    cause: "The construct has no Python form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8973: {
    code: "E8973",
    severity: "error",
    title: "Operator has no Python mapping",
    cause: "The operator is not one of the operators the Python backend maps.",
    fix: "Use an operator from the precedence table that the Python target maps.",
  },
  E8974: {
    code: "E8974",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause: "One Python except clause catches every Setu catch clause at once, so the later clauses of the try are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E8975: {
    code: "E8975",
    severity: "error",
    title: "Import not mapped by the Python backend",
    cause: "The standard library is not lowered to Python modules yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
};

/** Options of one emit run. */
export interface PyEmitOptions {
  /** `"inline"` (the default) puts the runtime shim at the top of the module, so the emitted
   *  file runs on its own; `"none"` omits it, for a caller that provides the runtime itself. */
  readonly runtime?: "inline" | "none";
}

/** The result of emitting one module: the Python text and the pass's own diagnostics. */
export interface PyEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** Python operator precedence, higher binds tighter. The values are this emitter's own ranking;
 *  only their order matters. `lambda` sits below the conditional expression, as Python ranks it. */
const PREC = {
  primary: 100,
  postfix: 90,
  unary: 80,
  mul: 70,
  add: 60,
  rel: 50,
  and: 30,
  or: 20,
  conditional: 10,
  lambda: 5,
} as const;

/** A binary operator: its Python spelling and its precedence. */
interface BinaryOp {
  readonly py: string;
  readonly prec: number;
}

/** Setu binary operators (GRAM-012) mapped to Python. `==`, `!=`, `??` and `%` are handled by
 *  `binary` itself: they lower to the runtime shim's structural equality, Option default and
 *  truncated remainder. */
const BINARY_OPS: Readonly<Record<string, BinaryOp>> = {
  or: { py: "or", prec: PREC.or },
  and: { py: "and", prec: PREC.and },
  "<": { py: "<", prec: PREC.rel },
  "<=": { py: "<=", prec: PREC.rel },
  ">": { py: ">", prec: PREC.rel },
  ">=": { py: ">=", prec: PREC.rel },
  "+": { py: "+", prec: PREC.add },
  "-": { py: "-", prec: PREC.add },
  "*": { py: "*", prec: PREC.mul },
  "/": { py: "/", prec: PREC.mul },
};

/** The unary operators Setu writes, mapped to their Python spelling. */
const UNARY_OPS: Readonly<Record<string, string>> = {
  "-": "-",
  "+": "+",
  "!": "not ",
};

/** The assignment operators, which keep their spelling in Python. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** std.math (STD-005) prelude functions, lowered to the runtime shim's helpers (audit finding
 *  B-04). The JavaScript backend lowers the same names to `Math.*` (`MATH_BUILTINS` in
 *  src/backend/js/emit.ts) and `ln` is `Math.log`; here the shim's helper is the name, so a Setu
 *  declaration called `abs` or `min` cannot shadow the prelude function the way a plain `abs(...)`
 *  would, and the emitted module keeps one import surface (`math` lives in the shim). */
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
};

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result methods that map to the runtime shim: the accessors of WP-036 and the
 *  combinators of WP-037. Unlike the JavaScript backend, this table also maps `map` and
 *  `andThen`: a Python `list` has no `.map` method, so the name can only mean the Option/Result
 *  combinator here, and the shim raises a clear error when the receiver is not a tag. Every
 *  other method name is left alone and emitted as an attribute call on the Python object. */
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
  map: "map",
  mapErr: "map_err",
  andThen: "and_then",
  orElse: "or_else",
  okOr: "ok_or",
  okOrElse: "ok_or_else",
};

/** The Python keywords: a Setu name spelled like one of these is emitted with a trailing
 *  underscore. `match`, `case` and `type` are soft keywords and stay as written, because Python
 *  binds them as ordinary names outside their own statement forms. */
const PY_KEYWORDS: ReadonlySet<string> = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

/** The names the runtime shim binds at module level: the namespace object, the two modules the
 *  shim imports, and the underscore prefix every helper name starts with. A Setu name spelled
 *  like one of them is emitted with a trailing underscore, so the shim and the module cannot
 *  collide. `print` is not in the set: the shim's `print` is the binding a Setu `print` call
 *  reaches, so a module-level `print` of its own is a Setu declaration that wins, as in Setu. */
const SHIM_NAMES: ReadonlySet<string> = new Set([RUNTIME_NAME, "_json", "_math", "_sys"]);

/** The prefix every helper of the runtime shim starts with. */
const SHIM_PREFIX = "_setu_";

/** The names a struct or enum cannot take in the emitted module: the Option and Result
 *  constructors, which a call site lowers to the runtime shim (`Some(1)` is `__setu.some(1)`), so
 *  a struct or enum with one of those names would never be built (E8971). Every other name is
 *  bindable: a Python keyword or a name the shim binds is spelled with a trailing underscore. */
const RESERVED_TYPE_NAMES: ReadonlySet<string> = new Set(["Some", "Ok", "Err", "None"]);

const INDENT = "    ";

/** One rendered expression: its text and the Python precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class PyEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The `def`s hoisted out of expression position, queued until `line` writes them before the
   *  statement that needs them. Each entry is one line at depth 0 relative to that statement. */
  private hoists: string[] = [];

  /** How many helpers have been hoisted so far, so every one gets its own name. */
  private hoistCount = 0;

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("# Generated by the Setu Python backend (WP-036). Do not edit.");
    if (module.name !== null) this.line(`# Setu module: ${module.name}`);
    this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("");
      this.line("# ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    if (module.init.statements.length > 0 || module.init.value !== null) {
      this.line("");
      this.line("");
      this.line("# ---- module initialiser ----");
      this.emitBlockBody(module.init, 0, "discard");
    }
    const body: string[] = [];
    for (const text of this.lines) {
      if (text === "" && body.length >= 2 && body[body.length - 1] === "" && body[body.length - 2] === "") {
        continue;
      }
      body.push(text);
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The import section: an import is not mapped to a Python module yet, so it is a comment and
   *  an E8975 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8975", imported.span, `import ${imported.path}`);
      this.line(`# import ${imported.path} is not mapped by the Python backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.line(`${pyIdent(declaration.name)} = ${this.expr(declaration.value, 0)}`);
        return;
      case "struct":
        this.emitStruct(declaration);
        return;
      case "enum":
        this.emitEnum(declaration);
        return;
      case "typeAlias":
        this.line(
          `# type ${declaration.name} = ${typeText(declaration.type)}: erased, a type alias is not a distinct type.`,
        );
        return;
      default:
        this.report("E8971", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `# ${declaration.kind} '${declaration.name}' is not emitted by the Python backend yet.`,
        );
        return;
    }
  }

  /** A struct is a Python class: one attribute per field, in field order (the layout contract),
   *  a positional constructor in the same order, and the runtime shim's base class, which gives
   *  the value its printed form and its structural equality. `Point(1, 2)` in Setu is
   *  `Point(1, 2)` in Python, `p.x` is `p.x`, and `p.x = 9` is an ordinary attribute assignment.
   *
   *  The constructor's receiver is `_setu_self`, so a field named `self` needs no rename. A field
   *  whose name Python mangles inside a class body (a leading double underscore) is reported
   *  (E8971) and the declaration is left out: the attribute could not be read back. */
  private emitStruct(declaration: HirStruct): void {
    const labels = declaration.fields.map((field) => field.name);
    const signature = declaration.fields
      .map((field) => `${field.name}: ${typeText(field.type)}`)
      .join(", ");
    this.line(`# struct ${declaration.name}${genericSuffix(declaration.generics)} { ${signature} }`);
    const mangled = declaration.fields.find((field) => isMangled(field.name));
    if (mangled !== undefined) {
      this.report(
        "E8971",
        mangled.span,
        `field '${mangled.name}' of struct '${declaration.name}'`,
      );
      this.line(
        `# struct '${declaration.name}' is not emitted: the field '${mangled.name}' is a Python private name.`,
      );
      return;
    }
    if (this.reserveTypeName(declaration.name, declaration.span, "struct")) return;
    const attrs = labels.map(pyIdent);
    this.line(`class ${pyIdent(declaration.name)}(${RUNTIME_NAME}.Struct):`);
    this.line(`_setu_name = ${pyString(declaration.name)}`, 1);
    this.line(`_setu_fields = ${pyTuple(labels)}`, 1);
    if (attrs.some((attr, index) => attr !== labels[index])) {
      // Only when a field is spelled differently in Python (a Python keyword, or a name the shim
      // reserves): the printed form keeps the Setu name and reads the Python attribute.
      this.line(`_setu_attrs = ${pyTuple(attrs)}`, 1);
    }
    this.line("");
    const params = attrs.length === 0 ? "" : `_setu_self, ${attrs.join(", ")}`;
    this.line(`def __init__(${params.length === 0 ? "_setu_self" : params}):`, 1);
    if (attrs.length === 0) {
      this.line("pass", 2);
    } else {
      for (let i = 0; i < attrs.length; i += 1) {
        const attr = attrs[i] ?? "";
        this.line(`_setu_self.${attr} = ${attr}`, 2);
      }
    }
    this.line("");
    this.line("");
  }

  /** An enum is the namespace of a tagged union: one attribute per variant. A variant with no
   *  payload is a value, so `Colour.Red` is a value; a variant with a payload is a factory that
   *  takes the payload's values in declaration order, so `Shape.Circle(2.5)` builds one. Each
   *  entry of the shim's table is the attribute name, the variant's Setu name (its `.tag`) and
   *  the payload arity. */
  private emitEnum(declaration: HirEnum): void {
    const variants = declaration.variants
      .map((variant) =>
        variant.payload.length === 0
          ? variant.name
          : `${variant.name}(${variant.payload.map(typeText).join(", ")})`,
      )
      .join(" | ");
    this.line(`# enum ${declaration.name}${genericSuffix(declaration.generics)} { ${variants} }`);
    if (this.reserveTypeName(declaration.name, declaration.span, "enum")) return;
    const entries = declaration.variants
      .map(
        (variant) =>
          `(${pyString(pyIdent(variant.name))}, ${pyString(variant.name)}, ${variant.payload.length})`,
      )
      .join(", ");
    this.line(
      `${pyIdent(declaration.name)} = ${RUNTIME_NAME}.enum_type(${pyString(declaration.name)}, [${entries}]);`,
    );
    this.line("");
  }

  /** A struct or enum name the emitted module cannot bind: `Some`, `Ok`, `Err` and `None` lower to
   *  the Option/Result constructors of the runtime shim at every call site, so a struct or enum
   *  with one of those names would never be built. The declaration is reported (E8971) and left
   *  out as a comment. */
  private reserveTypeName(name: string, span: Span, kind: string): boolean {
    if (!RESERVED_TYPE_NAMES.has(name)) return false;
    this.report("E8971", span, `${kind} '${name}'`);
    this.line(
      `# ${kind} '${name}' is not emitted: a call to '${name}' lowers to the runtime shim's constructor.`,
    );
    return true;
  }

  private emitFunction(fn: HirFunction): void {
    const params = fn.params.map((param) => pyIdent(param.name)).join(", ");
    const prefix = fn.async ? "async " : "";
    this.line(`${prefix}def ${pyIdent(fn.name)}(${params}):`);
    this.emitBlockBody(fn.body, 1, "return");
    this.line("");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a loop, a branch or a block: its statements, then the block's value
   *  — as `return value` when the block is a function body (`mode: "return"`), as an expression
   *  statement when the block is a control-flow body or a plain block (`mode: "discard"`). A body
   *  that emits nothing gets `pass`, which Python requires. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    const before = this.lines.length;
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      // The last statement of a block is lowered as the block's value, so a block that ends in
      // `total += i` has an assignment here rather than in `block.statements`.
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)}`, depth);
      } else {
        const text = this.expr(value, 0);
        this.line(mode === "return" ? `return ${text}` : text, depth);
      }
    }
    if (this.lines.length === before) this.line("pass", depth);
  }

  /** The place an assignment writes to, as the text that reads its value back. It is what the
   *  assignment expression evaluates to in Setu, and what a Python `return` of a block whose
   *  value is an assignment returns. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "index") {
      const object = this.expr(target.object, 0);
      const index = this.expr(target.index, 0);
      return `${RUNTIME_NAME}.index(${object}, ${index})`;
    }
    if (target.kind === "ident" || target.kind === "member") {
      return this.expr(target, PREC.postfix);
    }
    return "None";
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const name = pyIdent(stmt.name);
        const init = stmt.initializer === null ? "None" : this.expr(stmt.initializer, 0);
        this.line(`${name} = ${init}`, depth);
        return;
      }
      case "exprStmt":
        this.emitExprStmt(stmt.expression, depth);
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while ${this.expr(stmt.condition, 0)}:`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(`for ${binding} in ${this.expr(stmt.iterable, 0)}:`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        return;
      }
      case "returnStmt":
        this.line(stmt.value === null ? "return" : `return ${this.expr(stmt.value, 0)}`, depth);
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`raise ${RUNTIME_NAME}.SetuError(${this.expr(stmt.value, 0)})`, depth);
        return;
      case "deferStmt":
        this.report("E8972", stmt.span, "'defer'");
        this.line("# defer is not emitted by the Python backend yet.", depth);
        return;
      case "guardStmt":
        this.line(`if not (${this.expr(stmt.condition, 0)}):`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        return;
      case "block":
        // Python has no block scope: the statements of a nested block are emitted at the
        // enclosing indentation.
        this.emitBlockBody(stmt, depth, "discard");
        return;
    }
  }

  /** An expression statement. An assignment is a Python assignment statement; `a[i] = v` is the
   *  shim's `index_set` call; every other expression stands alone. */
  private emitExprStmt(expression: HirExpr, depth: number): void {
    if (expression.kind === "assign") {
      this.emitAssign(expression, depth);
      return;
    }
    this.line(this.expr(expression, 0), depth);
  }

  /** `if` with its `elif` chain, each branch a body. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if ${this.expr(current.condition, 0)}:`, depth);
    this.emitBlockBody(current.then, depth + 1, "discard");
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) return;
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`elif ${this.expr(current.condition, 0)}:`, depth);
        this.emitBlockBody(current.then, depth + 1, "discard");
        continue;
      }
      this.line("else:", depth);
      this.emitBlockBody(otherwise, depth + 1, "discard");
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `_` for the wildcard. */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return pyIdent(pattern.name);
    if (pattern.kind === "wildcardPat") return "_";
    this.report("E8972", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try: ... except Exception as name:`: the first catch clause only (see E8974). The clause
   *  binds the *Setu* value, so the emitter rebinds the name through `__setu.caught`. */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("try:", depth);
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    const first = stmt.catches[0];
    if (first === undefined) {
      this.line("except Exception:", depth);
      this.line("pass", depth + 1);
      return;
    }
    if (stmt.catches.length > 1) {
      this.report("E8974", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    if (first.name === null) {
      this.line("except Exception:", depth);
      this.emitBlockBody(first.body, depth + 1, "discard");
      return;
    }
    const name = pyIdent(first.name);
    this.line(`except Exception as ${name}:`, depth);
    this.line(`${name} = ${RUNTIME_NAME}.caught(${name})`, depth + 1);
    this.emitBlockBody(first.body, depth + 1, "discard");
  }

  /** `target op value` in statement position. */
  private emitAssign(node: HirAssign, depth: number): void {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E8973", node.span, `operator '${node.op}'`);
      this.line("pass", depth);
      return;
    }
    const value = this.expr(node.value, 0);
    if (node.target.kind === "index") {
      const object = this.expr(node.target.object, 0);
      const index = this.expr(node.target.index, 0);
      if (node.op === "=") {
        this.line(`${RUNTIME_NAME}.index_set(${object}, ${index}, ${value})`, depth);
        return;
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      this.line(
        `${RUNTIME_NAME}.index_set(${object}, ${index}, ${read} ${node.op.slice(0, 1)} ${value})`,
        depth,
      );
      return;
    }
    if (node.target.kind === "ident" || node.target.kind === "member") {
      const target = this.expr(node.target, PREC.postfix);
      this.line(`${target} ${node.op} ${value}`, depth);
      return;
    }
    this.report("E8972", node.span, "assignment to a non-place expression");
    this.line("pass", depth);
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
        if (node.name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.postfix };
        return { text: pyIdent(node.name), prec: PREC.primary };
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
      case "member":
        return this.member(node);
      case "index": {
        const object = this.expr(node.object, 0);
        const index = this.expr(node.index, 0);
        return { text: `${RUNTIME_NAME}.index(${object}, ${index})`, prec: PREC.postfix };
      }
      case "assign":
        // Python has no assignment expression: an assignment is emitted as a statement only.
        this.report("E8972", node.span, "assignment used as an expression");
        return { text: "None", prec: PREC.primary };
      case "listLiteral":
        this.report("E8972", node.span, "list literal");
        return { text: "None", prec: PREC.primary };
      case "matchExpr":
        this.report("E8972", node.span, "'match'");
        return { text: "None", prec: PREC.primary };
    }
  }

  /** A literal, re-spelled for Python where the target spells it differently: `true`/`false`
   *  become `True`/`False`, `none` is the runtime's empty Option, a string is re-encoded as a
   *  Python string literal, a triple-quoted string as a Python triple-quoted string, a raw
   *  string as the text its raw escapes decode to, and a byte literal as its numeric value. */
  private literal(node: HirLiteral): Rendered {
    switch (node.literalKind) {
      case "none":
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.postfix };
      case "bool":
        return { text: node.text === "true" ? "True" : "False", prec: PREC.primary };
      case "rawString":
        return { text: pyString(decodeRawString(node.text)), prec: PREC.primary };
      case "multilineString":
        return { text: pyTripleString(decodeEscapes(quotedContent(node.text, 3))), prec: PREC.primary };
      case "string":
      case "char":
        return { text: pyString(decodeEscapes(quotedContent(node.text, 1))), prec: PREC.primary };
      case "byte": {
        const value = decodeByte(node.text);
        if (value === null) {
          this.report("E8972", node.span, `byte literal ${node.text}`);
          return { text: "None", prec: PREC.primary };
        }
        return { text: String(value), prec: PREC.primary };
      }
      case "int":
        return { text: canonicalIntLiteral(node.text), prec: PREC.primary };
      case "float":
        return { text: node.text, prec: PREC.primary };
    }
  }

  private member(node: HirMember): Rendered {
    const object = node.object;
    // `1.x` is not an attribute access in Python either: a numeric literal needs parentheses as
    // the object, or the parser reads it as a float literal.
    const numeric =
      object.kind === "literal" && (object.literalKind === "int" || object.literalKind === "float");
    const text = numeric ? `(${this.expr(object, 0)})` : this.expr(object, PREC.postfix);
    return { text: `${text}.${pyIdent(node.name)}`, prec: PREC.postfix };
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
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.postfix };
      }
      // Only a genuine prelude call is lowered: a user `fn round` of the same name is the one
      // that runs (audit B-01 — the HIR lowering marks the prelude call with `preludeCall`).
      const mathFn =
        node.preludeCall === true && Object.hasOwn(MATH_BUILTINS, node.callee.name)
          ? MATH_BUILTINS[node.callee.name]
          : undefined;
      if (mathFn !== undefined) {
        return { text: `${RUNTIME_NAME}.${mathFn}(${args.join(", ")})`, prec: PREC.postfix };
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
      // `.len()` on a string or a list (LANG-030, the Len trait), the same lowering the
      // JavaScript backend gives it: the shim's `len` counts a string the way the JavaScript
      // target's `.length` does, and still calls a struct's own `len` method when it has one.
      if (node.callee.name === "len" && node.args.length === 0) {
        const receiver = this.expr(node.callee.object, 0);
        return { text: `${RUNTIME_NAME}.len(${receiver})`, prec: PREC.postfix };
      }
    }
    const callee = this.expr(node.callee, PREC.postfix);
    return { text: `${callee}(${args.join(", ")})`, prec: PREC.postfix };
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one). A
   *  named argument is a Python keyword argument, so its name is kept. Python requires every
   *  positional argument before the first keyword argument, so a positional argument written
   *  after a named one is reported (E8972). */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    let named = false;
    for (const arg of args) {
      const value = this.expr(arg.value, 0);
      if (arg.name === null) {
        if (named) this.report("E8972", arg.span, "positional argument after a named argument");
        rendered.push(value);
        continue;
      }
      named = true;
      rendered.push(`${pyIdent(arg.name)}=${value}`);
    }
    return rendered;
  }

  private binary(node: HirBinary): Rendered {
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrap_or rather than Python's `or`.
    if (node.op === "??") {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      return { text: `${RUNTIME_NAME}.unwrap_or(${left}, ${right})`, prec: PREC.postfix };
    }
    // `==`/`!=` are Setu's structural equality: the shim compares Options, Results, lists and
    // records by shape, and primitives strictly.
    if (node.op === "==" || node.op === "!=") {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      const call = `${RUNTIME_NAME}.eq(${left}, ${right})`;
      return node.op === "=="
        ? { text: call, prec: PREC.postfix }
        : { text: `not ${call}`, prec: PREC.unary };
    }
    // Setu `%` is the remainder truncated toward zero — JavaScript's `%` — and Python's `%` is
    // not: it floors, so `-7 % 3` is -1 in Setu and 2 in Python. The shim's helper computes the
    // Setu remainder for both ints and floats (E8972 does not apply: the operator is emitted).
    if (node.op === "%") {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      return { text: `${RUNTIME_NAME}.mod(${left}, ${right})`, prec: PREC.postfix };
    }
    // `int / int` is integer division, truncated toward zero (the type checker types it `int`
    // and the SIR has a separate `div`); Python's `/` is a float division (audit finding A-12).
    if (node.op === "/" && node.intDivision === true) {
      const left = this.expr(node.left, 0);
      const right = this.expr(node.right, 0);
      return { text: `${RUNTIME_NAME}.idiv(${left}, ${right})`, prec: PREC.postfix };
    }
    const op = BINARY_OPS[node.op];
    if (op === undefined) {
      this.report("E8973", node.span, `operator '${node.op}'`);
      return { text: "None", prec: PREC.primary };
    }
    const left = this.expr(node.left, op.prec);
    const right = this.expr(node.right, op.prec + 1);
    return { text: `${left} ${op.py} ${right}`, prec: op.prec };
  }

  private unary(node: HirUnary): Rendered {
    const op = UNARY_OPS[node.op];
    if (op === undefined) {
      this.report("E8973", node.span, `operator '${node.op}'`);
      return { text: "None", prec: PREC.primary };
    }
    const operand = this.expr(node.operand, PREC.unary);
    // `not ` already ends in a space; `-` and `+` must not glue onto an operand that starts with
    // the same character (`- -x`, not `--x`).
    const glue = op === "-" || op === "+" ? (operand.startsWith(op) ? " " : "") : "";
    return { text: `${op}${glue}${operand}`, prec: PREC.unary };
  }

  /** An `if` expression as Python's conditional expression: `then if cond else otherwise`. The
   *  condition and the `then` branch are parenthesised when they are conditional expressions
   *  themselves, because Python reads the bare form right-associatively; the `else` branch needs
   *  no parentheses, because the same right-associativity is the reading Setu gives it. */
  private ifExpr(node: HirIfExpr): Rendered {
    const condition = this.expr(node.condition, PREC.conditional + 1);
    const thenBranch = this.blockAsExpr(node.then);
    // Python admits an `or_test` before `if`, so a conditional expression or a lambda in the
    // `then` position must be parenthesised or it reads as the `else` branch's neighbour.
    const thenText =
      thenBranch.prec <= PREC.conditional ? `(${thenBranch.text})` : thenBranch.text;
    const elseText =
      node.else.kind === "ifExpr"
        ? this.expr(node.else, PREC.conditional)
        : this.blockAsExpr(node.else).text;
    return { text: `${thenText} if ${condition} else ${elseText}`, prec: PREC.conditional };
  }

  private lambda(node: HirLambda): Rendered {
    const params = node.params.map((param) => pyIdent(param.name)).join(", ");
    const body = node.body;
    if (body.kind !== "block") {
      return { text: `lambda ${params}: ${this.expr(body, PREC.lambda)}`, prec: PREC.lambda };
    }
    if (body.statements.length === 0) {
      const value = body.value === null ? "None" : this.expr(body.value, PREC.lambda);
      return { text: `lambda ${params}: ${value}`, prec: PREC.lambda };
    }
    // A Python lambda takes one expression, so a body with statements becomes a `def` hoisted
    // before the statement the lambda is part of, and the lambda is that function's name. A
    // `return` inside the body returns from the lambda, which the helper keeps: it is the
    // lambda's own function.
    const blocked = this.hoistBlocker(body, true, node.params.map((param) => param.name));
    if (blocked !== null) {
      this.report("E8972", body.span, blocked);
      return { text: "None", prec: PREC.primary };
    }
    return { text: this.hoistBlock("fn", params, body), prec: PREC.primary };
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
    this.report("E8972", node.span, "pipe into a non-callable expression");
    return { text: "None", prec: PREC.primary };
  }

  /** A block in expression position: its value when it has no statements; a `def` hoisted before
   *  the statement the block is part of, called in its place, when it has statements. Python has
   *  no expression that runs statements, so the block becomes a function of its own. */
  private blockAsExpr(block: HirBlock): Rendered {
    if (block.statements.length === 0) {
      return block.value === null
        ? { text: "None", prec: PREC.primary }
        : this.exprPrec(block.value);
    }
    // `src/hir/lower` lowers an `if` expression written as the last statement of a block to an
    // `ifStmt` with no value, so a nested `if` expression arrives here as a block with a
    // statement. The JavaScript backend emits an arrow IIFE for the same HIR; this is its Python
    // form, a `def` that returns the block's value.
    const blocked = this.hoistBlocker(block, false, []);
    if (blocked !== null) {
      this.report("E8972", block.span, blocked);
      return { text: "None", prec: PREC.primary };
    }
    return { text: `${this.hoistBlock("block", "", block)}()`, prec: PREC.postfix };
  }

  // ---- blocks hoisted out of expression position ---------------------------------------------

  /** Hoist `block` into a `def` that returns its value and return the helper's name. `params` is
   *  the helper's parameter list as text (empty for an `if`-expression branch); `prefix` names the
   *  kind of helper, `fn` for a lambda body and `block` for a branch.
   *
   *  The `def` is not written here: it is queued and `line` writes it immediately before the
   *  statement whose expression needs it, at that statement's indentation. A block inside a
   *  function is therefore a nested `def`, which closes over the function's locals, and a block
   *  at module level is a module-level `def`. The name starts with the shim's `_setu_` prefix,
   *  which `pyIdent` never gives a Setu name, so it cannot collide with one. */
  private hoistBlock(prefix: string, params: string, block: HirBlock): string {
    const name = `_setu_${prefix}_${this.hoistCount}`;
    this.hoistCount += 1;
    const body = this.renderBlockLines(block);
    this.hoists.push(
      `def ${name}(${params}):`,
      ...body.map((text) => (text.length === 0 ? "" : `${INDENT}${text}`)),
    );
    return name;
  }

  /** The body lines of a hoisted block, rendered at depth 0 in a scratch buffer so the `def` can
   *  be written wherever the statement that needs it sits. A helper hoisted while the block's own
   *  value was rendered is written first, inside the same body, so it closes over the same names.
   */
  private renderBlockLines(block: HirBlock): string[] {
    const savedLines = this.lines;
    const savedHoists = this.hoists;
    this.lines = [];
    this.hoists = [];
    this.emitBlockBody(block, 0, "return");
    const body = this.lines;
    const inner = this.hoists;
    this.lines = savedLines;
    this.hoists = savedHoists;
    return [...inner, ...body];
  }

  /** The reason `block` cannot be hoisted into a `def` in expression position, or `null` when it
   *  can. Hoisting moves the block into a function body of its own, so three things would change
   *  meaning there: a `break` or `continue` that leaves a loop outside the block (Python rejects
   *  it outside a loop), a `return` that would return from the helper instead of the enclosing
   *  function, and an assignment to a name the block does not bind itself (it would write the
   *  helper's own local and leave the outer name unchanged). Each is reported (E8972) rather
   *  than emitted with a different meaning. `allowReturn` is true for a lambda body, whose
   *  `return` is the lambda's own, and `params` are the names the helper's parameters bind. */
  private hoistBlocker(
    block: HirBlock,
    allowReturn: boolean,
    params: readonly string[],
  ): string | null {
    const bound = new Set<string>(params);
    const collectBound = (node: HirNode): void => {
      if (node.kind === "letStmt") bound.add(node.name);
      // A lambda body is a scope of its own, whose bindings the block's statements cannot see.
      if (node.kind === "lambda") return;
      for (const child of hirChildren(node)) collectBound(child);
    };
    for (const statement of block.statements) collectBound(statement);

    const check = (node: HirNode, inLoop: boolean): string | null => {
      switch (node.kind) {
        case "breakStmt":
        case "continueStmt":
          return inLoop ? null : "a break or continue inside a block used as an expression";
        case "returnStmt":
          return allowReturn ? null : "a return inside a block used as an expression";
        case "assign":
          if (node.target.kind === "ident" && !bound.has(node.target.name)) {
            return "an assignment to a name bound outside a block used as an expression";
          }
          break;
        // A loop of its own owns the `break` and `continue` inside it.
        case "forStmt":
        case "whileStmt": {
          for (const child of hirChildren(node)) {
            const reason = check(child, true);
            if (reason !== null) return reason;
          }
          return null;
        }
        default:
          break;
      }
      for (const child of hirChildren(node)) {
        const reason = check(child, inLoop);
        if (reason !== null) return reason;
      }
      return null;
    };
    for (const statement of block.statements) {
      const reason = check(statement, false);
      if (reason !== null) return reason;
    }
    if (block.value !== null) return check(block.value, false);
    return null;
  }

  // ---- output -------------------------------------------------------------------------------

  private line(text: string, depth = 0): void {
    // A helper hoisted out of the expression this line carries is written immediately before the
    // line, at its indentation: a `def` nested in the enclosing function (which closes over the
    // function's locals) or one at module level. A hoisted block always follows the expression
    // that asked for it, so the queue is empty again by the time the line is written.
    if (this.hoists.length > 0) {
      for (const hoisted of this.hoists.splice(0)) {
        this.lines.push(hoisted.length === 0 ? "" : `${INDENT.repeat(depth)}${hoisted}`);
      }
    }
    this.lines.push(text.length === 0 ? "" : `${INDENT.repeat(depth)}${text}`);
  }

  private report(code: PyBackendDiagnosticCode, span: Span, detail: string): void {
    const record = PY_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Python 3 source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitPyModule(module: HirModule, options: PyEmitOptions = {}): PyEmitResult {
  const emitter = new PyEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- name helper ------------------------------------------------------------------------------

/** The Python spelling of a Setu name. A name that is a Python keyword or one of the names the
 *  runtime shim binds gets one trailing underscore, at every use, so the rename is consistent
 *  and never changes what a program means. */
function pyIdent(name: string): string {
  if (PY_KEYWORDS.has(name) || SHIM_NAMES.has(name) || name.startsWith(SHIM_PREFIX)) {
    return `${name}_`;
  }
  return name;
}

// ---- type helper ------------------------------------------------------------------------------

/** The generic parameters of a declaration as Setu wrote them (`[T, U]`), for the comment the
 *  emitter writes above a struct or an enum. The parameters themselves are erased: the Python
 *  target has one struct class per struct, not a parameterised one. */
function genericSuffix(generics: readonly HirGenericParam[]): string {
  if (generics.length === 0) return "";
  return `[${generics.map((parameter) => parameter.name).join(", ")}]`;
}

/** Whether Python mangles a name written inside a class body: a leading double underscore that
 *  does not also end the name. A struct field with such a name could not be read back as the
 *  attribute the emitter wrote, so the struct is reported (E8971) instead. */
function isMangled(name: string): boolean {
  return name.startsWith("__") && !name.endsWith("__");
}

/** A Python tuple literal of strings: `()`, `("x",)` or `("x", "y")`. A one-element tuple keeps
 *  its trailing comma, without which Python would read a plain string. */
function pyTuple(values: readonly string[]): string {
  if (values.length === 0) return "()";
  if (values.length === 1) return `(${pyString(values[0] ?? "")},)`;
  return `(${values.map(pyString).join(", ")})`;
}

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Python depends on this text. */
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

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const open = quotes;
  const content = text.slice(open);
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

/** A Python string literal for `value`: double-quoted, with a backslash, a quote, a control
 *  character or a non-printable character escaped, so the literal is the same value whatever
 *  the source spelling was. */
function pyString(value: string): string {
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

/** A Python triple-quoted string literal for `value`, which is what a Setu triple-quoted string
 *  becomes: its content verbatim, with the three characters that would end the literal escaped. */
function pyTripleString(value: string): string {
  let body = value.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"');
  if (body.endsWith('"')) body = `${body.slice(0, -1)}\\"`;
  return `"""${body}"""`;
}

/** The numeric value of a byte literal (`b'a'`, `b'\\x7f'`), or `null` when it cannot be read. */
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
