/** Setu compiler — the Lua 5.4 backend: expressions, statements and declarations (WP-097).
 *
 * `emitLuaModule(hir)` lowers one HIR module to Lua 5.4 source text. The input is the same
 * `HirModule` the JavaScript backend (`src/backend/js/emit.ts`) and the Go backend
 * (`src/backend/go/emit.ts`) take from `src/hir/lower.ts`, and the set of constructs is the one
 * those backends emit today: literals, identifiers, binary and unary operators, calls, member
 * access and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks,
 * `let`/`const`, `return`, function declarations, closures (a Setu lambda), the pipe operator,
 * string literals, `match` as an if-chain, and the Option/Result constructors and accessors of
 * the runtime shim. Structs, enums, traits, impls and agents are a later package (E9901);
 * `defer`, `guard`, `throw`, `try` and an `async fn` are E9902.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR is
 * the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`; the mapping below is the table the backend IR lowers
 * into.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: Lua values, with a tag for Option and Result
 *
 * Lua is dynamically typed, so unlike the Go backend this one does not erase every Setu value to
 * one target type: it maps each Setu value onto the Lua value that already has the right
 * behaviour and gives the rest a tag (see `src/backend/lua/runtime.ts`).
 *
 *   Setu int / float      a Lua number (Lua 5.4 keeps an integer and a float apart)
 *   Setu Text             a Lua string
 *   Setu Bool             a Lua boolean
 *   Setu list             an array table, 1-based
 *   Setu record / struct  a table keyed by field name
 *   Setu Option           a table tagged `__setu = "none"` or `"some"`
 *   Setu Result           a table tagged `__setu = "ok"` or `"err"`
 *
 * `nil` is not a Setu value — Setu has no null, an absent value is an Option — so `nil` appears
 * only as "no value": the result of a function that falls off its end and the missing key of a
 * table. Because Setu indexing is 0-based and a Lua array is 1-based, every index goes through
 * `setu.index` / `setu.index_set`, which translate and bounds-check; every field read goes
 * through `setu.field` / `setu.field_set`, which report a missing field instead of returning
 * `nil`.
 *
 * ## What is emitted
 *
 *   - the header comment, then the runtime shim (`src/backend/lua/runtime.ts`) as one
 *     `local setu = { ... }` table, so `lua module.lua` runs the module on its own — no second
 *     file, no `require`, no module path;
 *   - every function declaration as `local function name(a, b) ... end`. Types, generics and
 *     effect annotations are erased: Lua has none of them. A function body ends in a `return`,
 *     so the emitted function always returns a value: the block's value expression is the
 *     returned value, and a body with no value ends in `return nil`;
 *   - every module-level `const` as a local (`local NAME`, forward-declared at the top of the
 *     declarations section so a function declared above it still sees it, then `NAME = value` at
 *     the const's own place);
 *   - the module initialiser (the top-level statements) last, so it can call what is declared
 *     above it;
 *   - `let` / `let mut` as `local name = init`; a `let` with no initialiser as `local name`
 *     (Lua's value for it is `nil`). Immutability is the compiler's business, not the emitted
 *     text's: Lua has no `const` for a runtime value;
 *   - `if` / `elseif` / `else`, `while cond do ... end`, `for name in iterable` as
 *     `for _, name in setu.iter(iterable) do ... end` (a wildcard pattern walks the loop with an
 *     unused control variable), a nested block as `do ... end`, `return` as `return value` or
 *     `return nil`;
 *   - a closure (a Setu lambda) as `function(x, y) ... end`, called directly, because a Lua
 *     function is a value like any other;
 *   - an `if` expression as an immediately-invoked anonymous function:
 *     `(function() if cond then return a else return b end end)()`;
 *   - `match subject { arms }` as the same immediately-invoked function holding an if-chain:
 *     `local setuMatch = subject`, then `if <cond> then ... elseif <cond> then ... else ... end`,
 *     with one condition per arm. A pattern the backend has no condition for is reported E9908
 *     and the arm is emitted as a catch-all;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true` / `false` as Lua's `true` / `false`; `none` and a bare `None` as `setu.NONE`; an int
 *     literal as a Lua numeral of the same value (a `0b...` or `0o...` literal becomes decimal,
 *     and a leading zero and an underscore are dropped); a float literal as written, with the
 *     underscore dropped; a string literal re-encoded as a Lua string literal, so the value is
 *     the same whatever escapes the source used; a triple-quoted string as a Lua string literal
 *     of its decoded content; a raw string as the string its raw escapes decode to; a char
 *     literal as a one-character Lua string; a byte literal as its numeric value;
 *   - every operator as a shim helper: `+ - * / %` as `setu.add/setu.sub/setu.mul/setu.div/
 *     setu.mod` (`+` on two strings concatenates, `/` on two ints is truncating integer
 *     division), `< <= > >=` as `setu.lt/setu.le/setu.gt/setu.ge`, `==` / `!=` as
 *     `setu.eq(a, b)` / `setu.ne(a, b)` because Setu equality is structural, `!` as
 *     `setu.negate`, unary `-` / `+` as `setu.neg` / `setu.pos`, `and` / `or` as
 *     `setu.truthy(a) and setu.truthy(b)` / `setu.truthy(a) or setu.truthy(b)` (Lua's own
 *     `and` / `or` keep the short-circuit), and `a ?? b` as `setu.unwrap_or(a, b)`, the default
 *     of an absent Option;
 *   - a condition that is not already a comparison, a logical operator or a negation is wrapped
 *     in `setu.truthy`, because Lua treats every value but `nil` and `false` as true and Setu
 *     does not;
 *   - `x[i]` as `setu.index(x, i)`, `x[i] = v` as `setu.index_set(x, i, v)`, and `p.x` / `p.x = v`
 *     as `setu.field(p, "x")` / `setu.field_set(p, "x", v)`;
 *   - `Some` / `Ok` / `Err` as `setu.some` / `setu.ok` / `setu.err`; the accessors
 *     `.unwrap` / `.unwrapOr` / `.unwrapOrElse` / `.unwrapErr` / `.expect` / `.isSome` /
 *     `.isNone` / `.isOk` / `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes
 *     `setu.unwrap_or(x, 0)`);
 *   - `print(x)` as `setu.print(x)`, which writes the Setu printable form;
 *   - an expression statement that is not a call as `setu.discard(expr)`, because Lua rejects an
 *     expression statement that is not a call;
 *   - a Setu name that is a Lua keyword, a Lua global the shim uses, or starts with `setu` is
 *     emitted with one trailing underscore (`and` -> `and_`), at every use: a declaration, a
 *     reference, a parameter and a `for` binding. The rule is applied consistently, so the
 *     rename never changes what a program means.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Lua and reported with a stable
 * E99xx diagnostic, so the caller can see that the output is incomplete. E99xx is the block this
 * backend takes: the JavaScript backend holds E8901-E8912, the C# backend E8941-E8949, the
 * TypeScript backend E8951-E8961, the Python backend E8971-E8975, the Rust backend E8981-E8987,
 * the Go backend E8991-E8997, the C++ backend E9101-E9107, the Swift backend E9401-E9408 and the
 * Kotlin backend E9501-E9509, and no other module uses E99xx. The records are
 * `src/backend/lua/diagnostics.ts`.
 *
 *   E9901  a declaration this package does not emit (struct, enum, trait, impl, agent)
 *   E9902  an expression or statement this package does not emit (`defer`, `guard`, `throw`,
 *          `try`, an `async fn`, an assignment used as an expression, a compound assignment to
 *          an index or a field, a for-loop pattern other than a name or `_`, a pipe whose right
 *          side is not callable)
 *   E9903  an operator the backend has no mapping for
 *   E9904  a call whose callee is not a function this module declares, a lambda binding, a
 *          runtime helper or a builtin the backend maps
 *   E9905  an import, which is kept as a comment
 *   E9906  a named argument, which is passed positionally and its name dropped
 *   E9907  a byte literal the emitter cannot read
 *   E9908  a match pattern the backend has no condition for
 *
 * ## Gaps
 *
 *   - a module-level name is visible to the code after its declaration only, as in Lua: a
 *     function may call a function declared above it, not one declared below it. (Module
 *     constants are forward-declared, so a function above a `const` still sees it.) Mutual
 *     recursion between two module functions therefore needs a work package of its own;
 *   - a Setu `match` over an enum, a struct, a tuple, a list or a guarded pattern is E9908: this
 *     package emits the if-chain, and those patterns need the enum and struct values a later
 *     package defines;
 *   - `let` and `let mut` both become a Lua `local`, so immutability is not checked in the
 *     emitted text;
 *   - a tail of the module that is a `const` whose initialiser reads another `const` below it
 *     reads `nil` at that point: the forward declaration reserves the name, not the value;
 *   - there is no source map (BACK-013 lists "none" for the target), and no Lua toolchain was
 *     available to the sandbox this package was written in, so the emitted text is checked
 *     structurally (balanced blocks, every helper defined, the expected lines) and not by
 *     running it.
 *
 * Plan: BACK-013 (Lua 5.4 backend), WP-097.
 */

import type { LiteralKind } from "../../frontend/ast.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirExpr,
  HirExprStmt,
  HirForStmt,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirIndex,
  HirLambda,
  HirLiteral,
  HirMatchArm,
  HirMatchExpr,
  HirMember,
  HirModule,
  HirPattern,
  HirPipe,
  HirReturnStmt,
  HirStmt,
  HirUnary,
  HirType,
  HirWhileStmt,
} from "../../hir/hir.js";
import {
  LUA_BACKEND_DIAGNOSTIC_RECORDS,
  type LuaBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  LUA_KEYWORDS,
  LUA_RESERVED,
  RUNTIME_NAME,
  RUNTIME_NONE,
  runtimeLines,
} from "./runtime.js";

export { LUA_BACKEND_DIAGNOSTIC_RECORDS, type LuaBackendDiagnosticCode };

/** Options of one emit run. */
export interface LuaEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so
   *  `lua module.lua` runs it on its own; `"none"` omits it, for a caller that loads the shim
   *  itself as a `setu` table before the module. */
  readonly runtime?: "inline" | "none";
}

/** What one emit run produces: the Lua text and the diagnostics of what it could not emit. */
export interface LuaEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** The operator -> shim helper table of the operators that are a call to one helper. */
const BINARY_HELPERS: Readonly<Record<string, string>> = {
  "+": "setu.add",
  "-": "setu.sub",
  "*": "setu.mul",
  "/": "setu.div",
  "%": "setu.mod",
  "<": "setu.lt",
  "<=": "setu.le",
  ">": "setu.gt",
  ">=": "setu.ge",
};

/** The operators whose emitted text is already a Lua boolean, so a condition that is one of
 *  them needs no `setu.truthy` wrapper. */
const BOOL_OPS: ReadonlySet<string> = new Set(["<", "<=", ">", ">=", "==", "!=", "and", "or"]);

/** The unary operators the backend maps. */
const UNARY_HELPERS: Readonly<Record<string, string>> = {
  "!": "setu.negate",
  "-": "setu.neg",
  "+": "setu.pos",
};

/** The Setu constructors of the Option and Result values, as shim helpers. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "setu.some",
  Ok: "setu.ok",
  Err: "setu.err",
};

/** The Option/Result accessors a method call maps to, as shim helpers. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "setu.unwrap",
  unwrapOr: "setu.unwrap_or",
  unwrapOrElse: "setu.unwrap_or_else",
  unwrapErr: "setu.unwrap_err",
  expect: "setu.expect",
  isSome: "setu.is_some",
  isNone: "setu.is_none",
  isOk: "setu.is_ok",
  isErr: "setu.is_err",
};

/** The Lua keywords, as a lookup set. */
const LUA_KEYWORD_SET: ReadonlySet<string> = new Set(LUA_KEYWORDS);

/** The Lua globals the shim uses, as a lookup set. */
const LUA_RESERVED_SET: ReadonlySet<string> = new Set(LUA_RESERVED);

/** The local a `match` expression binds its subject to. No Setu name can collide with it: every
 *  Setu name starting with `setu` is renamed. */
const MATCH_SUBJECT = "setuMatch";

const INDENT = "  ";

/** The emitter of one module. One instance per call: no state is shared between runs. */
class LuaEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, so a call knows what it may emit by name. */
  private readonly functions: Set<string> = new Set();

  /** The scopes of the lambdas bound in the function being emitted, innermost last. */
  private readonly scopes: Set<string>[] = [];

  constructor(private readonly inlineRuntime: boolean) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("-- Generated by the Setu Lua backend (WP-097). Do not edit.");
    if (module.name !== null) this.line(`-- Setu module: ${module.name}`);
    this.line("-- Lua 5.4. Every Setu value is a Lua value; Option and Result carry a __setu tag.");
    for (const declaration of module.declarations) {
      if (declaration.kind === "function") this.functions.add(declaration.name);
    }
    this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      for (const runtimeLine of runtimeLines()) this.line(runtimeLine);
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("-- ---- declarations ----");
      this.emitDeclarationHoist(module);
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    this.line("");
    this.line("-- ---- module initialiser ----");
    this.line("");
    if (module.init.statements.length === 0 && module.init.value === null) {
      this.line("-- (no top-level statements)");
    } else {
      this.pushScope();
      this.emitBlockBody(module.init, 0, "discard");
      this.popScope();
    }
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

  /** The import section: an import is not mapped to a Lua module yet, so it is a comment and an
   *  E9905 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9905", imported.span, `import ${imported.path}`);
      this.line(`-- import ${imported.path} is not mapped by the Lua backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  /** The module constants, forward-declared as locals at the top of the declarations section.
   *  Lua resolves a name where it is written, so without this a function declared above a
   *  `const` would read a global (`nil`) instead of the constant. The value is assigned at the
   *  const's own place, in source order. */
  private emitDeclarationHoist(module: HirModule): void {
    const names: string[] = [];
    for (const declaration of module.declarations) {
      if (declaration.kind === "const") names.push(luaIdent(declaration.name));
    }
    if (names.length === 0) return;
    this.line("-- module constants, forward-declared so a function above one still sees it");
    this.line(`local ${names.join(", ")}`);
    this.line("");
  }

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const": {
        const value = declaration.value;
        const text = this.expr(value);
        if (this.isCallable(value)) this.bindFunction(declaration.name);
        // The `local` of a module constant is hoisted (emitDeclarationHoist); the value is
        // assigned here, in source order.
        this.line(`${luaIdent(declaration.name)} = ${text}`);
        this.line("");
        return;
      }
      case "typeAlias":
        this.line(
          `-- type ${declaration.name} = ${typeText(declaration.type)}: erased, Lua has no type alias.`,
        );
        this.line("");
        return;
      default:
        this.report("E9901", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `-- ${declaration.kind} '${declaration.name}' is not emitted by the Lua backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async) this.report("E9902", fn.span, `async fn '${fn.name}'`);
    const params = fn.params.map((param) => luaIdent(param.name)).join(", ");
    this.line(`local function ${luaIdent(fn.name)}(${params})`);
    this.pushScope();
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
    }
    this.emitBlockBody(fn.body, 1, "return");
    this.popScope();
    this.line("end");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value
   *  when the block has one, `nil` otherwise, so the emitted function always returns a value. A
   *  control-flow body (`mode: "discard"`) drops the value. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") this.line(`return ${this.placeText(value)}`, depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text}`, depth);
      else this.statement(value, text, depth);
      return;
    }
    // A body whose last statement already returns needs no second `return`.
    if (mode === "return" && !this.blockReturns(block)) this.line("return nil", depth);
  }

  /** True when the block's last statement always leaves the function: a `return`, or an if
   *  chain whose every branch does. A body that ends in one needs no trailing `return nil`. */
  private blockReturns(block: HirBlock): boolean {
    if (block.value !== null) return true;
    const last = block.statements[block.statements.length - 1];
    return last !== undefined && this.stmtReturns(last);
  }

  /** True when the statement always returns from the function it is in. */
  private stmtReturns(stmt: HirStmt): boolean {
    if (stmt.kind === "returnStmt") return true;
    if (stmt.kind === "block") return this.blockReturns(stmt);
    if (stmt.kind === "ifStmt") {
      if (!this.blockReturns(stmt.then)) return false;
      const otherwise = stmt.else;
      if (otherwise === null) return false;
      if (otherwise.kind === "ifStmt") return this.stmtReturns(otherwise);
      return this.blockReturns(otherwise);
    }
    return false;
  }

  /** Emit an expression whose value is not used. Lua accepts an expression statement only when
   *  it is a call, so everything but a call goes through `setu.discard`. */
  private statement(node: HirExpr, text: string, depth: number): void {
    if (node.kind === "call" || node.kind === "pipe") {
      this.line(text, depth);
      return;
    }
    this.line(`setu.discard(${text})`, depth);
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const name = luaIdent(stmt.name);
        const initializer = stmt.initializer;
        if (initializer === null) {
          this.line(`local ${name}`, depth);
          return;
        }
        const text = this.expr(initializer);
        if (this.isCallable(initializer)) this.bindFunction(stmt.name);
        this.line(`local ${name} = ${text}`, depth);
        return;
      }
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
        this.emitReturnStmt(stmt, depth);
        return;
      case "tryStmt":
        this.report("E9902", stmt.span, "'try'");
        this.line("-- try/catch is not emitted by the Lua backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E9902", stmt.span, "'throw'");
        this.line("-- throw is not emitted by the Lua backend yet.", depth);
        return;
      case "deferStmt":
        this.report("E9902", stmt.span, "'defer'");
        this.line("-- defer is not emitted by the Lua backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E9902", stmt.span, "'guard'");
        this.line("-- guard is not emitted by the Lua backend yet.", depth);
        return;
      case "block":
        this.line("do", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("end", depth);
        return;
    }
  }

  private emitExprStmt(stmt: HirExprStmt, depth: number): void {
    const expression = stmt.expression;
    if (expression.kind === "assign") {
      this.emitAssign(expression, depth);
      return;
    }
    this.statement(expression, this.expr(expression), depth);
  }

  private emitReturnStmt(stmt: HirReturnStmt, depth: number): void {
    this.line(stmt.value === null ? "return nil" : `return ${this.expr(stmt.value)}`, depth);
  }

  /** `if` / `elseif` / `else` / `end`. A Setu `else if` is an `elseif` in Lua, so the chain
   *  stays one statement. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    this.line(`if ${this.cond(stmt.condition)} then`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.then, depth + 1, "discard");
    this.popScope();
    let otherwise: HirBlock | HirIfStmt | null = stmt.else;
    while (otherwise !== null) {
      if (otherwise.kind !== "ifStmt") break;
      this.line(`elseif ${this.cond(otherwise.condition)} then`, depth);
      this.pushScope();
      this.emitBlockBody(otherwise.then, depth + 1, "discard");
      this.popScope();
      otherwise = otherwise.else;
    }
    if (otherwise !== null) {
      this.line("else", depth);
      this.pushScope();
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.popScope();
    }
    this.line("end", depth);
  }

  private emitWhileStmt(stmt: HirWhileStmt, depth: number): void {
    this.line(`while ${this.cond(stmt.condition)} do`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("end", depth);
  }

  /** `for _, name in setu.iter(iterable) do ... end`. A wildcard pattern binds nothing, so the
   *  loop walks with a control variable the body never reads. */
  private emitForStmt(stmt: HirForStmt, depth: number): void {
    const items = `setu.iter(${this.expr(stmt.iterable)})`;
    const pattern = stmt.pattern;
    let name = "setuItem";
    if (pattern.kind === "identPat" && pattern.name !== "_") {
      name = luaIdent(pattern.name);
    } else if (pattern.kind !== "identPat" && pattern.kind !== "wildcardPat") {
      this.report("E9902", stmt.span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`for _, ${name} in ${items} do`, depth);
    this.pushScope();
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    this.popScope();
    this.line("end", depth);
  }

  /** `target = value`, `target += value`, `target -= value`. A compound assignment reads the
   *  target and writes it back; on an index or a field that would evaluate the object twice, so
   *  it is reported instead (E9902) as the Go backend does. */
  private emitAssign(node: HirAssign, depth: number): void {
    const target = node.target;
    if (node.op === "=") {
      const value = this.expr(node.value);
      if (target.kind === "ident") {
        this.line(`${luaIdent(target.name)} = ${value}`, depth);
        return;
      }
      if (target.kind === "index") {
        this.line(`${this.indexSetText(target, value)}`, depth);
        return;
      }
      if (target.kind === "member") {
        this.line(`${this.fieldSetText(target, value)}`, depth);
        return;
      }
      this.report("E9902", node.span, `assignment to '${target.kind}'`);
      return;
    }
    const helper = node.op === "+=" ? "setu.add" : node.op === "-=" ? "setu.sub" : null;
    if (helper === null) {
      this.report("E9903", node.span, `operator '${node.op}'`);
      return;
    }
    if (target.kind !== "ident") {
      this.report("E9902", node.span, `compound assignment to '${target.kind}'`);
      return;
    }
    const name = luaIdent(target.name);
    this.line(`${name} = ${helper}(${name}, ${this.expr(node.value)})`, depth);
  }

  /** The text that writes `value` to an index target: `setu.index_set(object, index, value)`. */
  private indexSetText(target: HirIndex, value: string): string {
    return `setu.index_set(${this.expr(target.object)}, ${this.expr(target.index)}, ${value})`;
  }

  /** The text that writes `value` to a field target: `setu.field_set(object, "name", value)`. */
  private fieldSetText(target: HirMember, value: string): string {
    return `setu.field_set(${this.expr(target.object)}, ${luaString(target.name)}, ${value})`;
  }

  /** The text that reads an assignment target, for a block whose value is an assignment. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return luaIdent(target.name);
    if (target.kind === "index") return this.expr(target);
    if (target.kind === "member") return this.expr(target);
    return "nil";
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return RUNTIME_NONE;
        return luaIdent(node.name);
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "listLiteral":
        this.report("E9902", node.span, "list literal");
        return "nil";
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "assign":
        // An assignment in expression position: Lua has no assignment expression.
        this.report("E9902", node.span, "assignment used as an expression");
        return "nil";
      case "member":
        return `setu.field(${this.expr(node.object)}, ${luaString(node.name)})`;
      case "index":
        return `setu.index(${this.expr(node.object)}, ${this.expr(node.index)})`;
    }
  }

  private literal(node: HirLiteral): string {
    return this.literalText(node.literalKind, node.text, node.span);
  }

  /** One literal in Lua's spelling: the value the source wrote, not the source's own escapes. */
  private literalText(kind: LiteralKind, text: string, span: Span): string {
    switch (kind) {
      case "none":
        return RUNTIME_NONE;
      case "bool":
        return text === "true" ? "true" : "false";
      case "rawString":
        return luaString(decodeRawString(text));
      case "multilineString":
        return luaString(decodeEscapes(quotedContent(text, 3)));
      case "string":
      case "char":
        return luaString(decodeEscapes(quotedContent(text, 1)));
      case "byte": {
        const value = decodeByte(text);
        if (value === null) {
          this.report("E9907", span, `byte literal ${text}`);
          return "nil";
        }
        return String(value);
      }
      case "int":
        return luaInteger(text);
      case "float":
        return luaFloat(text);
    }
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args`. Lua has no named arguments, so the name is reported
   *  (E9906) and the value is emitted in positional order. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E9906", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) return `${ctor}(${joined})`;
      if (name === "None") return RUNTIME_NONE;
      if (name === "print") return `setu.print(${joined})`;
      if (this.functions.has(name) || this.isLocalFunction(name)) {
        return `${luaIdent(name)}(${joined})`;
      }
      this.report("E9904", span, `call to '${name}'`);
      return `setu.unsupported(${[luaString(name), ...args].join(", ")})`;
    }
    if (callee.kind === "member") {
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E9904", span, `method '${callee.name}'`);
      return `setu.method_call(${[receiver, luaString(callee.name), ...args].join(", ")})`;
    }
    this.report("E9904", span, "call of a computed expression");
    return `setu.unsupported(${[luaString("<expression>"), ...args].join(", ")})`;
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrap_or rather than a Lua operator.
    if (node.op === "??") return `setu.unwrap_or(${left}, ${right})`;
    // `==` / `!=` are Setu's structural equality: two tables are equal when their contents are,
    // and Lua's `==` compares two tables by identity.
    if (node.op === "==") return `setu.eq(${left}, ${right})`;
    if (node.op === "!=") return `setu.ne(${left}, ${right})`;
    // `and` / `or` keep Lua's short-circuit: `and` evaluates its right operand only when the
    // left one is true, and `or` only when it is false.
    if (node.op === "and") return `setu.truthy(${left}) and setu.truthy(${right})`;
    if (node.op === "or") return `setu.truthy(${left}) or setu.truthy(${right})`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E9903", node.span, `operator '${node.op}'`);
    return "nil";
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E9903", node.span, `operator '${node.op}'`);
      return "nil";
    }
    return `${helper}(${this.expr(node.operand)})`;
  }

  /** A condition: already a Lua boolean when it is a comparison, a logical operator or a
   *  negation, and wrapped in `setu.truthy` otherwise, because Lua treats every value but `nil`
   *  and `false` as true and Setu does not. */
  private cond(node: HirExpr): string {
    const text = this.expr(node);
    if (node.kind === "binary" && BOOL_OPS.has(node.op)) return text;
    if (node.kind === "unary" && node.op === "!") return text;
    return `setu.truthy(${text})`;
  }

  /** An `if` expression as an immediately-invoked anonymous function: Lua has no conditional
   *  expression, and the closure is the form that keeps the branches lazy. */
  private ifExpr(node: HirIfExpr): string {
    const inner = this.capture(() => this.emitIfExprBody(node, 1));
    return `(function()\n${inner}\nend)()`;
  }

  private emitIfExprBody(node: HirIfExpr, depth: number): void {
    this.line(`if ${this.cond(node.condition)} then`, depth);
    this.emitBranchValue(node.then, depth + 1);
    const otherwise = node.else;
    this.line("else", depth);
    if (otherwise.kind === "ifExpr") this.emitIfExprBody(otherwise, depth + 1);
    else this.emitBranchValue(otherwise, depth + 1);
    this.line("end", depth);
  }

  /** The value of an `if` expression's branch: its statements, then a `return` of its value (or
   *  of `nil` when the branch has none), because the branch returns from the closure. */
  private emitBranchValue(block: HirBlock, depth: number): void {
    this.pushScope();
    this.emitBlockBody(block, depth, "return");
    this.popScope();
  }

  /** A `match` expression as an if-chain inside an immediately-invoked anonymous function: the
   *  subject is bound once to `setuMatch`, then one condition per arm. The pattern a backend has
   *  no condition for is reported E9908 and its arm is emitted as a catch-all, so the rest of
   *  the chain is still emitted. */
  private matchExpr(node: HirMatchExpr): string {
    const inner = this.capture(() => this.emitMatchBody(node, 1));
    return `(function()\n${inner}\nend)()`;
  }

  private emitMatchBody(node: HirMatchExpr, depth: number): void {
    this.line(`local ${MATCH_SUBJECT} = ${this.expr(node.subject)}`, depth);
    this.pushScope();
    let opened = false;
    let terminated = false;
    for (const arm of node.arms) {
      const branch = this.matchBranch(arm.pattern, MATCH_SUBJECT);
      if (branch.cond === null) {
        // A wildcard or a name matches every value: it is the `else` of the chain, and the arms
        // after it are unreachable.
        if (opened) {
          this.line("else", depth);
          this.emitMatchArm(arm, branch.bindings, depth + 1);
        } else {
          this.emitMatchArm(arm, branch.bindings, depth);
        }
        terminated = true;
        break;
      }
      this.line(`${opened ? "elseif" : "if"} ${branch.cond} then`, depth);
      opened = true;
      this.emitMatchArm(arm, branch.bindings, depth + 1);
    }
    if (opened && !terminated) {
      this.line("else", depth);
      this.line('setu.fail("match: no arm matched")', depth + 1);
    }
    if (opened) this.line("end", depth);
    this.popScope();
  }

  /** One arm: the names its pattern binds (each read from `setuMatch`), then the body's value. */
  private emitMatchArm(arm: HirMatchArm, bindings: readonly string[], depth: number): void {
    for (const binding of bindings) {
      this.line(`local ${luaIdent(binding)} = ${MATCH_SUBJECT}`, depth);
    }
    this.line(`return ${this.expr(arm.body)}`, depth);
  }

  /** The condition of one match arm, or `null` when the pattern matches every value. `bindings`
   *  are the names the pattern binds to the subject. */
  private matchBranch(
    pattern: HirPattern,
    subject: string,
  ): { readonly cond: string | null; readonly bindings: readonly string[] } {
    switch (pattern.kind) {
      case "wildcardPat":
        return { cond: null, bindings: [] };
      case "identPat":
        if (pattern.name === "_") return { cond: null, bindings: [] };
        return { cond: null, bindings: [pattern.name] };
      case "literalPat":
        return {
          cond: `setu.eq(${subject}, ${this.literalText(pattern.literalKind, pattern.text, pattern.span)})`,
          bindings: [],
        };
      case "orPat": {
        const left = this.matchBranch(pattern.left, subject);
        const right = this.matchBranch(pattern.right, subject);
        if (left.bindings.length > 0 || right.bindings.length > 0) {
          this.report("E9908", pattern.span, "or-pattern that binds a name");
          return { cond: "true", bindings: [] };
        }
        return {
          cond: `(${left.cond ?? "true"}) or (${right.cond ?? "true"})`,
          bindings: [],
        };
      }
      case "atPat": {
        const inner = this.matchBranch(pattern.pattern, subject);
        return {
          cond: inner.cond === null ? null : inner.cond,
          bindings: [pattern.name, ...inner.bindings],
        };
      }
      default:
        this.report("E9908", pattern.span, `pattern '${pattern.kind}'`);
        return { cond: "true", bindings: [] };
    }
  }

  /** A Setu lambda as a Lua function value. A Lua function is a value like any other, so it
   *  needs none of the type the Go backend has to keep for it. */
  private lambda(node: HirLambda): string {
    const params = node.params.map((param) => luaIdent(param.name)).join(", ");
    const body = node.body;
    const inner = this.capture(() => {
      this.pushScope();
      for (const param of node.params) {
        if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      }
      if (body.kind === "block") {
        this.emitBlockBody(body, 1, "return");
      } else {
        this.line(`return ${this.expr(body)}`, 1);
      }
      this.popScope();
    });
    return `function(${params})\n${inner}\nend`;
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
    this.report("E9902", node.span, "pipe into a non-callable expression");
    return "nil";
  }

  // ---- helpers of the emitter ----------------------------------------------------------------

  /** True when the expression is a lambda or names a function, so a binding of it is a name a
   *  later call may use (and is not reported E9904). */
  private isCallable(node: HirExpr): boolean {
    if (node.kind === "lambda") return true;
    if (node.kind === "ident") {
      return this.functions.has(node.name) || this.isLocalFunction(node.name);
    }
    return false;
  }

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

  /** Emit into a fresh buffer and return its text: what a lambda body, an `if` expression, a
   *  `match` expression and the runtime shim need, since they are expressions that hold lines. */
  private capture(build: () => void): string {
    const saved = this.lines;
    this.lines = [];
    build();
    const out = this.lines.join("\n");
    this.lines = saved;
    return out;
  }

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

  private report(code: LuaBackendDiagnosticCode, span: Span, detail: string): void {
    const record = LUA_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Lua 5.4 source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitLuaModule(module: HirModule, options: LuaEmitOptions = {}): LuaEmitResult {
  const emitter = new LuaEmitter((options.runtime ?? "inline") === "inline");
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- name helpers ------------------------------------------------------------------------------

/** The Lua spelling of a Setu name. A name that is a Lua keyword, a Lua global the shim uses,
 *  or starts with `setu` (the shim table) gets one trailing underscore, at every use, so the
 *  rename is consistent and never changes what a program means. */
function luaIdent(name: string): string {
  if (LUA_KEYWORD_SET.has(name) || LUA_RESERVED_SET.has(name)) return `${name}_`;
  if (name.startsWith(RUNTIME_NAME)) return `${name}_`;
  return name;
}

// ---- type helper -------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: Lua has no types, so nothing in the emitted text depends on
 *  it. */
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

// ---- literal helpers ---------------------------------------------------------------------------

/** A Lua string literal for the value: `"` and `\` escaped, a control character as `\xNN`, and
 *  the text itself as UTF-8. */
function luaString(value: string): string {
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

/** A Setu int literal as a Lua numeral of the same value. Lua 5.4 reads `0x` hexadecimal, but
 *  not `0b` binary, `0o` octal or an underscore digit separator, and a decimal literal with a
 *  leading zero is spelled without it (the canonical spelling the other text targets emit). */
function luaInteger(text: string): string {
  const t = text.replace(/_/g, "");
  const binary = /^0[bB]([01]+)$/.exec(t);
  if (binary !== null) return BigInt(`0b${binary[1] ?? ""}`).toString();
  const octal = /^0[oO]([0-7]+)$/.exec(t);
  if (octal !== null) return BigInt(`0o${octal[1] ?? ""}`).toString();
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) return t;
  return t.replace(/^0+(?=\d)/, "");
}

/** A Setu float literal as a Lua numeral: the underscore digit separator dropped, and a
 *  trailing `.` given a `0` so Lua reads it as a float. */
function luaFloat(text: string): string {
  const t = text.replace(/_/g, "");
  if (t.endsWith(".")) return `${t}0`;
  return t;
}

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
