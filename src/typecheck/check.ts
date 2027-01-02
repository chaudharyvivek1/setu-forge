/** Setu compiler — the type checker for expressions (WP-011, PASS-010).
 *
 * `checkExpressions(ast, resolution)` infers the type of every expression of a resolved file and
 * reports the E4xxx diagnostics the plan gives for the checks PASS-010 lists: a type mismatch, a
 * missing field and an argument count mismatch, plus the operator, index, call, condition and
 * branch checks an expression needs.
 *
 * What is checked (the expression subset of WP-011):
 *   - literals — `int`, `float`, `string` (plain, raw, multiline and character), `bytes`, `bool`
 *     and `none` (LANG-015, GRAM-011);
 *   - identifiers, through the symbol table: the name is looked up in the resolution's bindings
 *     (PASS-006) and its type is the type bound to that symbol;
 *   - calls — the callee must be a function (E4018), the argument count must match (E4005) and
 *     each argument must match its parameter (E4004); named arguments are matched by parameter
 *     name, a generic callee is instantiated at the call;
 *   - binary and unary operators, typed by precedence: arithmetic, comparison, equality, logic
 *     and `??` (E4016 when no operator exists for the operand types, E4021 for `??` on a value
 *     that is not optional);
 *   - member access on a struct (a field or a method), a tuple element (E4007 for a name the
 *     struct does not have, E4019 for `.` on a value that is not a struct), and `Enum.Variant`:
 *     a variant in a value position is the enum's value when it has no payload and a function
 *     from its payload to the enum when it has one (LANG-018), so `C.Red` and `C.Circle(2.5)`
 *     type check like any other value and call;
 *   - indexing a list, a map or a string (E4014 when the value cannot be indexed, E4015 when the
 *     index has the wrong type);
 *   - `if` and `match` expressions (E4013 for a non-bool condition, E4017 when the branches have
 *     no common type), lambdas, pipes, blocks and `let` bindings (E4001, E4012);
 *   - an assignment to an immutable binding (E4026): `let` introduces an immutable binding and
 *     rebinding the name is a compile error (LANG-031); `let mut` is the mutable form (LANG-032),
 *     and the loop variable of a `for` loop and the names a `match` arm binds are immutable too.
 *
 * What is not in this work package: declarations, generics (WP-012) and flow analysis. The
 * checker reads the declaration facts an expression needs — function signatures, struct fields,
 * impl methods, type aliases, `const` values — through `src/typecheck/env.ts`, and it does not
 * check a declaration. Generics are read but not inferred: a generic parameter is a rigid type,
 * and a call instantiates it. See summary.md for the gaps this leaves.
 *
 * The result is a typed view (span → type, `src/typecheck/view.ts`) plus the diagnostics, and
 * the pass is a pure function of its input: the same AST and resolution give the same view and
 * the same diagnostics in the same order.
 *
 * Plan: PASS-010, LANG-016 (local inference), LANG-020 (optional types), LANG-029 (never),
 * GRAM-003 (expressions), PROC-017 (diagnostic style), WP-011, LANG-031 (immutable let), LANG-032
 * (mutable bindings), GAP-18.
 */

import type {
  Arg,
  Assign,
  Binary,
  Block,
  Call,
  Expr,
  FnDecl,
  Ident,
  IfExpr,
  IfLetExpr,
  IfStmt,
  Index,
  Item,
  Lambda,
  LetStmt,
  ListLiteral,
  Literal,
  MatchExpr,
  Member,
  Param,
  Pattern,
  Pipe,
  SourceFile,
  Stmt,
  TaskDecl,
  TryExpr,
  TryStmt,
  Unary,
  WhileStmt,
} from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { stringLiteralValue } from "../frontend/module-graph.js";
import { bindingAt, resolveNames, type ResolveOptions, type ResolveResult } from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolId } from "../frontend/symbols.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import {
  BOOL,
  BYTES,
  EMPTY_SUBSTITUTION,
  FLOAT,
  INT,
  NEVER,
  STRING,
  UNIT,
  createVarSupply,
  fnOf,
  freshVar,
  listOf,
  named,
  optionalOf,
  renderType,
  resolve,
  type FunctionType,
  type Substitution,
  type Type as SType,
  type VarSupply,
} from "../types/types.js";
import { unify } from "../types/unify.js";
import {
  compareTypeCheckDiagnostics,
  labelDiagnostic,
  loopControlDiagnostic,
  typeCheckDiagnostic,
  type LabelDiagnosticCode,
  type LoopControlDiagnosticCode,
  type TypeCheckDiagnostic,
  type TypeCheckDiagnosticCode,
} from "./diagnostics.js";
import {
  buildDeclEnv,
  instantiate,
  signatureOf,
  typeFromAst,
  type BuiltinFn,
  type DeclEnv,
  type EnumInfo,
  type StructInfo,
} from "./env.js";
import { makeTypedView, typedSpanKey, type TypedEntry, type TypedView } from "./view.js";

/** The type of an expression and the diagnostics of one file. */
export interface TypeCheckResult {
  /** The AST that was checked (the resolved tree, unchanged). */
  readonly ast: SourceFile;
  /** Every checked node with its type, in source order. */
  readonly types: TypedView;
  /** The type bound to each symbol the checker typed (locals, parameters, functions). This is
   *  the map the typed HIR of a later work package reads. */
  readonly symbolTypes: ReadonlyMap<SymbolId, SType>;
  /** The diagnostics, sorted by span, then code, then detail. */
  readonly diagnostics: readonly TypeCheckDiagnostic[];
}

/** One imported module's declarations, for the member of an import alias (`m.double`). `path` is
 *  the import path as the `import` declaration writes it, quotes included — the same key the
 *  resolution's item tables use (PASS-006). `env` is the declaration environment of the
 *  imported module, built by `buildDeclEnv` from its AST; it is `null` when the module could
 *  not be loaded, which the import resolver has already reported (E3005). */
export interface ImportedModuleTypes {
  readonly path: string;
  readonly env: DeclEnv | null;
}

/** The options of the expression check. Everything is optional: with no options the checker
 *  checks a single module on its own, and a member of an import alias is E4019 as before. */
export interface CheckOptions {
  /** The declaration environments of the modules this file imports, keyed by import path. */
  readonly imports?: readonly ImportedModuleTypes[];
  /** True when a pass before the checker — the lexer, the parser or the lowering — reported an
   *  error for this file, so the tree the checker got may be a recovery tree. The flow check of
   *  audit finding B-02 (a body that can fall off its end) is skipped: an unclosed block is the
   *  parser's E2004, not a missing `return`, and reporting both would be a cascade. The default
   *  is `false`: a caller that hands the checker a tree it built itself is asking for every
   *  check. */
  readonly recoveryTree?: boolean;
}

/** The result of the whole front end plus the expression check, for a source text. */
export interface SourceCheckResult extends TypeCheckResult {
  readonly resolution: ResolveResult;
  /** The diagnostics of the passes before the checker (lexer, parser, lowering, name
   *  resolution), so a caller sees the whole picture in one place. */
  readonly frontendDiagnostics: readonly Diagnostic[];
}

/** The context an expression is checked in: the declared return type of the function whose body
 *  it appears in, or `null` at module level and inside a lambda body (a `return` there has no
 *  declared type to check against in this pass), and how many loops enclose the node. */
interface Ctx {
  readonly returnType: SType | null;
  /** The number of loops whose body encloses this node. `break` and `continue` need at least
   *  one (LANG-048: "A break outside a loop is a syntax error"); a lambda body and a `defer`
   *  body start again at 0, because neither is inside the loop it is written in. */
  readonly loopDepth: number;
  /** The labels of the labelled loops whose body encloses this node, innermost last
   *  (LANG-049). A `break outer` / `continue outer` must name one of them (E3020); a label that
   *  repeats one of them is a duplicate (E3021). A lambda body and a `defer` body start again
   *  with none, for the same reason they start at loop depth 0. */
  readonly labels: readonly string[];
}

const TOP_LEVEL: Ctx = { returnType: null, loopDepth: 0, labels: [] };

/** The context inside one loop body: the same function, one loop deeper. `label` is the name of
 *  the loop's own label (LANG-049), or `null` for an unlabelled loop. */
function inLoop(ctx: Ctx, label: string | null = null): Ctx {
  return {
    ...ctx,
    loopDepth: ctx.loopDepth + 1,
    labels: label === null ? ctx.labels : [...ctx.labels, label],
  };
}

/** The context inside a `defer` body: the defer runs when its block exits, so no loop encloses
 *  it, whatever block it is written in. */
function inDeferredBody(ctx: Ctx): Ctx {
  return { ...ctx, loopDepth: 0, labels: [] };
}

const ARITHMETIC_OPS: ReadonlySet<string> = new Set(["+", "-", "*", "/", "%"]);
const BITWISE_OPS: ReadonlySet<string> = new Set(["&", "|", "^", "<<", ">>", ">>>"]);
const ORDER_OPS: ReadonlySet<string> = new Set(["<", ">", "<=", ">="]);
const EQUALITY_OPS: ReadonlySet<string> = new Set(["==", "!="]);
const LOGIC_OPS: ReadonlySet<string> = new Set(["and", "or", "&&", "||"]);
const NEGATION_OPS: ReadonlySet<string> = new Set(["!", "not"]);
const SIGN_OPS: ReadonlySet<string> = new Set(["-", "+"]);

/** True when a type is one of the two numeric primitives (LANG-015: there is no implicit
 *  conversion, so `int` and `float` do not mix). */
function isNumeric(type: SType): boolean {
  return type.kind === "prim" && (type.name === "int" || type.name === "float");
}

/** True when a type is `int` — the operand type the bitwise operators take. */
function isInt(type: SType): boolean {
  return type.kind === "prim" && type.name === "int";
}

/** True when both types are the same numeric primitive. */
function sameNumeric(a: SType, b: SType): boolean {
  return isNumeric(a) && isNumeric(b) && a.kind === "prim" && b.kind === "prim" && a.name === b.name;
}

/** True when a type is `bool`. */
function isBool(type: SType): boolean {
  return type.kind === "prim" && type.name === "bool";
}

/** True when a type is `string`. */
function isString(type: SType): boolean {
  return type.kind === "prim" && type.name === "string";
}

/** True when an expression is the boolean literal `true` — the one loop condition the flow check
 *  (B-02) reads as always holding. Anything else, including `1 == 1`, is treated as a condition
 *  that may be false, which is the conservative reading. */
function isTrueLiteral(expr: Expr): boolean {
  return expr.kind === "literal" && expr.literalKind === "bool" && expr.text === "true";
}

/** True when a `break` in `statements` leaves the loop the flow check is asking about (B-02).
 *
 *  `depth` counts the loops entered inside that loop: an unlabelled `break` leaves the innermost
 *  loop, so it leaves the one we are asking about only at depth 0. `inner` holds the labels of
 *  those loops, so a `break` naming one of them stays inside; a `break` naming the loop itself,
 *  or a loop outside it, leaves. A lambda or `defer` body is not walked: a `break` there is
 *  already E2013 (no loop encloses it), and neither body runs inside the loop it is written in. */
function hasBreakOutOf(
  statements: readonly Stmt[],
  label: string | null,
  depth: number,
  inner: readonly string[],
): boolean {
  for (const statement of statements) {
    switch (statement.kind) {
      case "breakStmt":
        if (statement.label === null) {
          if (depth === 0) return true;
        } else if (statement.label === label || !inner.includes(statement.label)) {
          return true;
        }
        break;
      case "block":
        if (hasBreakOutOf(statement.statements, label, depth, inner)) return true;
        break;
      case "ifStmt": {
        if (hasBreakOutOf(statement.then.statements, label, depth, inner)) return true;
        const otherwise = statement.else;
        if (otherwise === null) break;
        const branches = otherwise.kind === "ifStmt" ? [otherwise] : otherwise.statements;
        if (hasBreakOutOf(branches, label, depth, inner)) return true;
        break;
      }
      case "whileStmt":
      case "forStmt": {
        const labels = statement.label === null ? inner : [...inner, statement.label];
        if (hasBreakOutOf(statement.body.statements, label, depth + 1, labels)) return true;
        break;
      }
      case "tryStmt":
        if (hasBreakOutOf(statement.body.statements, label, depth, inner)) return true;
        for (const clause of statement.catches) {
          if (hasBreakOutOf(clause.body.statements, label, depth, inner)) return true;
        }
        break;
      case "guardStmt":
        if (hasBreakOutOf(statement.body.statements, label, depth, inner)) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

/** True when a type is `int`, `float` or `string`: the operand types `<`, `>` and `+` accept. */
function isNumericOrString(type: SType): boolean {
  return isNumeric(type) || isString(type);
}

/** The type of an `if` or `match` arm given the types of its branches: the one they unify to,
 *  and the other one when one of them is `never` (LANG-029: a branch of type `never` is
 *  compatible with every other branch type). */
function commonType(a: SType, b: SType, substitution: Substitution): SType {
  const left = resolve(a, substitution);
  const right = resolve(b, substitution);
  if (left.kind === "never") return right;
  if (right.kind === "never") return left;
  return left;
}

/** The span of the label that closes a `break outer` / `continue outer` statement: the label is
 *  the last token of the statement's span. */
function labelSpan(span: Span, label: string): Span {
  return { start: span.end - label.length, end: span.end };
}

/** The span of the label that opens a labelled loop (`outer: for …`): the label is the first
 *  token of the loop's span. */
function loopLabelSpan(span: Span, label: string): Span {
  return { start: span.start, end: span.start + label.length };
}

/** True when a node is a statement rather than a declaration (the module level holds both). */
function isStmt(node: Item): node is Stmt {
  switch (node.kind) {
    case "letStmt":
    case "exprStmt":
    case "ifStmt":
    case "forStmt":
    case "whileStmt":
    case "returnStmt":
    case "tryStmt":
    case "throwStmt":
    case "deferStmt":
    case "guardStmt":
    case "breakStmt":
    case "continueStmt":
    case "block":
      return true;
    default:
      return false;
  }
}

/** The type checker of one file. One instance per call; it holds the maps it fills. */
class Checker {
  private readonly env: DeclEnv;
  private readonly symbolTypes = new Map<SymbolId, SType>();
  private readonly entries: TypedEntry[] = [];
  /** The same types as `entries`, keyed by span, for the flow check of a function body (B-02):
   *  a statement whose expression is `never` cannot complete. */
  private readonly typeBySpan = new Map<string, SType>();
  private readonly diagnostics: TypeCheckDiagnostic[] = [];
  /** The bindings an assignment may not target (LANG-031, LANG-032, E4026), by symbol id, each
   *  with the sentence the diagnostic's detail carries: a `let` binding declared without `mut`,
   *  a parameter declared without `mut` (a declared function's, a method's, a task's or a
   *  lambda's), and a name a pattern binds — the loop variable of a `for` loop is immutable
   *  inside the body (LANG-031, for-loop.md) and a `match` arm binds its names the same way. A
   *  `mut` parameter is not recorded and stays assignable. A binding is never removed: shadowing
   *  gives the inner name a symbol of its own. */
  private readonly immutable = new Map<SymbolId, string>();
  private readonly supply: VarSupply;
  /** True when the tree may be a parser recovery tree (see `CheckOptions.recoveryTree`). */
  private readonly recoveryTree: boolean;
  /** The declaration environment of every imported module, by the import path with its quotes
   *  removed. Empty when the caller supplied no imported module (a single-module check). */
  private readonly importedEnvs: ReadonlyMap<string, DeclEnv | null>;

  constructor(
    private readonly ast: SourceFile,
    private readonly resolution: ResolveResult,
    supply: VarSupply,
    options: CheckOptions = {},
  ) {
    this.supply = supply;
    this.env = buildDeclEnv(ast, supply);
    this.recoveryTree = options.recoveryTree === true;
    const envs = new Map<string, DeclEnv | null>();
    for (const imported of options.imports ?? []) {
      envs.set(stringLiteralValue(imported.path), imported.env);
    }
    this.importedEnvs = envs;
  }

  /** Run the check: bind the signatures, check the bodies, sort the diagnostics. */
  run(): TypeCheckResult {
    this.bindSignatures();
    this.checkItems();
    this.diagnostics.sort(compareTypeCheckDiagnostics);
    return {
      ast: this.ast,
      types: makeTypedView(this.entries),
      symbolTypes: new Map(this.symbolTypes),
      diagnostics: this.diagnostics,
    };
  }

  // ---- bookkeeping ---------------------------------------------------------------------------

  private record(node: { readonly span: Span; readonly kind: TypedEntry["kind"] }, type: SType): void {
    this.entries.push({ span: node.span, kind: node.kind, type });
    this.typeBySpan.set(typedSpanKey(node.span), type);
  }

  /** Bind the type of the symbol declared at `span`, when the resolution has one there. */
  private bindSymbolAt(span: Span, type: SType): void {
    const binding = bindingAt(this.resolution, span);
    if (binding !== null) this.symbolTypes.set(binding.symbol, type);
  }

  /** Record that the symbol declared at `span` is an immutable binding; `detail` is the sentence
   *  an assignment to it reports as the E4026 detail. */
  private markImmutable(span: Span, detail: string): void {
    const binding = bindingAt(this.resolution, span);
    if (binding !== null) this.immutable.set(binding.symbol, detail);
  }

  /** `markImmutable` for a name the resolution declares at the tail of `span` (the convention
   *  `bindName` follows for a name inside a node). */
  private markImmutableName(name: string, span: Span, detail: string): void {
    const tail: Span = { start: span.end - name.length, end: span.end };
    const binding = bindingAt(this.resolution, span) ?? bindingAt(this.resolution, tail);
    if (binding !== null) this.immutable.set(binding.symbol, detail);
  }

  /** Bind a name that the resolution declares at `span` or, when the node's span covers more
   *  than the name, at its tail (the convention PASS-006 uses for a name inside a node). */
  private bindName(name: string, span: Span, type: SType): void {
    const tail: Span = { start: span.end - name.length, end: span.end };
    const binding = bindingAt(this.resolution, span) ?? bindingAt(this.resolution, tail);
    if (binding !== null) this.symbolTypes.set(binding.symbol, type);
  }

  private report(code: TypeCheckDiagnosticCode, span: Span, detail: string): void {
    this.diagnostics.push(typeCheckDiagnostic(code, span, detail));
  }

  /** Report one of the two loop-control codes (E2013, E2014) from the plan's own record. */
  private reportLoopControl(
    code: LoopControlDiagnosticCode,
    span: Span,
    detail: string,
  ): void {
    this.diagnostics.push(loopControlDiagnostic(code, span, detail));
  }

  /** Report one of the two label codes (E3020, E3021) from the plan's own record. */
  private reportLabel(code: LabelDiagnosticCode, span: Span, detail: string): void {
    this.diagnostics.push(labelDiagnostic(code, span, detail));
  }

  /** Report a failed unification of `found` against `expected` with the pass's code for the
   *  position, in the family's wording: what you have first, what the position wants second. */
  private reportMismatch(
    code: TypeCheckDiagnosticCode,
    span: Span,
    found: SType,
    expected: SType,
  ): void {
    this.report(code, span, `Found \`${renderType(found)}\`, expected \`${renderType(expected)}\`.`);
  }

  /** Unify an argument with its parameter type, reporting E4004 on a mismatch. The substitution
   *  is returned either way: a failed unification leaves it unchanged (`unify` is pure).
   *
   *  A `buffer_view[U]` argument is accepted where the parameter is an owned `buffer[T]` when `U`
   *  unifies with `T` — "Kernels accept views as well as owned buffers" (WP-4.5.3): a kernel
   *  reads its weights through the view, with no copy. The rule is one-way and lives here only,
   *  in the argument position of a call to a same-file function whose body only reads that
   *  parameter (`allowView`, decided by `viewArgumentAllowed`): a view handed to a callee that
   *  returns or stores the parameter would launder the borrow into an owned `buffer[T]`, so the
   *  rule does not apply there and the ordinary E4004 stands. A struct field, a builtin and a
   *  pipe pass `allowView = false`: a `buffer[T]` where a `buffer_view[T]` is expected, and
   *  every other position (a let binding, a return, an assignment), is unchanged. */
  private unifyArgument(
    found: SType,
    expected: SType,
    span: Span,
    substitution: Substitution,
    allowView = false,
  ): Substitution {
    if (allowView) {
      const viewed = unifyBufferViewArgument(found, expected, substitution);
      if (viewed !== null) return viewed;
    }
    const result = unify(found, expected, substitution);
    if (result.ok) return result.substitution;
    this.reportMismatch("E4004", span, found, expected);
    return substitution;
  }

  // ---- pass 1: the signatures ----------------------------------------------------------------

  /** Bind every function symbol and parameter symbol to its type, and record them in the view.
   *  Done for the whole file before any body is checked, so a function may call one declared
   *  later (hoisting) and may call itself. */
  private bindSignatures(): void {
    for (const item of this.ast.items) {
      if (item.kind === "fnDecl") this.bindSignature(item);
      else if (item.kind === "implDecl") for (const method of item.methods) this.bindSignature(method);
      else if (item.kind === "agentDecl") {
        for (const member of item.items) {
          if (member.kind === "fnDecl" || member.kind === "taskDecl") this.bindSignature(member);
        }
      }
    }
  }

  private bindSignature(decl: FnDecl | TaskDecl): void {
    const signature = signatureOf(decl, this.env);
    this.bindSymbolAt(decl.span, signature.type);
    this.record(decl, signature.type);
    decl.params.forEach((param, index) => {
      const type = signature.paramTypes[index];
      if (type === undefined) return;
      this.bindSymbolAt(param.span, type);
      this.record(param, type);
      this.markParamBinding(param);
    });
  }

  /** A parameter is an immutable binding unless it is declared `mut` (LANG-031, LANG-032): an
   *  assignment to a plain parameter is E4026, the same code a `let` without `mut` reports, and
   *  `mut self` / `mut x: T` is assignable. The receiver `self` is an ordinary parameter here, so
   *  `self = other` is E4026 while `self.field = 1` — a member assignment, not a binding one —
   *  stays legal, which is what mutation through `self` has always meant. */
  private markParamBinding(param: Param): void {
    if (param.mutable === true) return;
    this.markImmutable(param.span, `\`${param.name}\` is a parameter without \`mut\`.`);
  }

  // ---- pass 2: the bodies --------------------------------------------------------------------

  private checkItems(): void {
    for (const item of this.ast.items) {
      switch (item.kind) {
        case "fnDecl":
          this.checkFunction(item);
          break;
        case "implDecl":
          for (const method of item.methods) this.checkFunction(method);
          break;
        case "agentDecl":
          for (const member of item.items) {
            if (member.kind === "fnDecl" || member.kind === "taskDecl") this.checkFunction(member);
          }
          break;
        case "constDecl": {
          // `const NAME = expr`: the binding's type is the initialiser's (LANG-016). A `const` is
          // immutable like a `let` without `mut`, so assigning to it is E4026 — without this the
          // check passed and the emitted JavaScript failed at run time (TypeError: Assignment to
          // constant variable).
          const type = this.typeOf(item.value, TOP_LEVEL);
          this.bindSymbolAt(item.span, type);
          this.record(item, type);
          this.markImmutable(item.span, `\`${item.name}\` is declared with \`const\`.`);
          break;
        }
        default:
          if (isStmt(item)) this.checkStmt(item, TOP_LEVEL);
          break;
      }
    }
  }

  /** Check one function body against its declared return type. */
  private checkFunction(decl: FnDecl | TaskDecl): void {
    const signature = signatureOf(decl, this.env);
    const ctx: Ctx = { returnType: signature.returnType, loopDepth: 0, labels: [] };
    const bodyType = this.checkBlock(decl.body, ctx);
    // The block's last expression is the function's value; when the body has none, the return
    // has to come from a statement, and `checkReturnsOnEveryPath` asks whether one does.
    if (decl.body.value !== null) {
      const result = unify(bodyType, signature.returnType);
      if (!result.ok) {
        this.reportMismatch("E4003", decl.body.value.span, bodyType, signature.returnType);
      }
      return;
    }
    this.checkReturnsOnEveryPath(decl, signature.returnType);
  }

  // ---- B-02: a function that declares a value must return one on every path -------------------

  /** Audit finding B-02. A function that declares a return type other than `unit` (or `never`)
   *  and whose body has no tail expression must reach a `return` (or a statement that cannot
   *  complete: `throw`, a `panic`, a loop with no exit) on every path. A path that reaches the
   *  end of the body produces `unit`, which is not the declared type — the same mismatch the
   *  pass already reports as E4003 when a `return` carries the wrong type, so a body that falls
   *  off its end is E4003 too, reported at the body's closing brace.
   *
   *  A body that has a tail expression returns that expression's value (checked by the caller),
   *  so it never reaches here. A `-> unit` body falls off its end by design and is never an
   *  error; `-> never` promises no return at all and is not this check's business. */
  private checkReturnsOnEveryPath(decl: FnDecl | TaskDecl, returnType: SType): void {
    if (this.recoveryTree) return;
    if (returnType.kind === "never") return;
    if (returnType.kind === "prim" && returnType.name === "unit") return;
    if (!this.blockFallsThrough(decl.body)) return;
    // Reported at the body's closing brace: the point a path reaches with no value to return.
    const brace: Span = { start: decl.body.span.end - 1, end: decl.body.span.end };
    this.report(
      "E4003",
      brace,
      `Found \`${renderType(UNIT)}\`, expected \`${renderType(returnType)}\`: the body can reach its end without returning a value.`,
    );
  }

  /** True when control can reach the end of `block` and carry on after it.
   *
   *  A block's value is discarded outside a value position, so a value alone does not make a
   *  statement-position block return (`if x > 0 { 1 } else { 2 }` computes 1 or 2 and goes on).
   *  The one exception is a value of type `never` — `else { panic("no") }` — which never
   *  produces a value at all, so the block cannot complete. In the position this check asks
   *  about — the body of a function that has no tail expression — `value` is `null` anyway. */
  private blockFallsThrough(block: Block): boolean {
    if (!this.statementsFallThrough(block.statements)) return false;
    return block.value === null || !this.isNeverExpr(block.value);
  }

  /** True when control can pass through every statement of the list and reach the end. */
  private statementsFallThrough(statements: readonly Stmt[]): boolean {
    for (const statement of statements) {
      if (!this.statementFallsThrough(statement)) return false;
    }
    return true;
  }

  /** True when control can reach the end of one statement. A `return`, `throw`, `break` or
   *  `continue` leaves it; an expression of type `never` (`panic`, a `throw` expression) never
   *  produces a value, so the statement cannot complete (LANG-029). */
  private statementFallsThrough(statement: Stmt): boolean {
    switch (statement.kind) {
      case "returnStmt":
      case "throwStmt":
      case "breakStmt":
      case "continueStmt":
        return false;
      case "exprStmt":
        return !this.isNeverExpr(statement.expression);
      case "letStmt":
        return statement.initializer === null || !this.isNeverExpr(statement.initializer);
      case "ifStmt":
        return this.ifStatementFallsThrough(statement);
      case "whileStmt":
        // A loop runs zero times unless its condition is `true` and nothing breaks out of it.
        return !this.isExitlessLoop(statement);
      case "forStmt":
        // A `for` loop over an empty list runs zero times, so it always falls through.
        return true;
      case "tryStmt":
        return this.tryStatementFallsThrough(statement);
      case "guardStmt":
        // `guard cond else { ... }`: when `cond` holds, control carries on after the statement.
        return true;
      case "deferStmt":
        // A `defer` body runs when its block exits; the statement itself completes.
        return true;
      case "block":
        return this.blockFallsThrough(statement);
    }
  }

  /** `if` with no `else` always falls through (the condition may be false). With an `else` it
   *  falls through when either branch does. */
  private ifStatementFallsThrough(statement: IfStmt): boolean {
    if (statement.else === null) return true;
    if (this.blockFallsThrough(statement.then)) return true;
    const otherwise = statement.else;
    return otherwise.kind === "ifStmt"
      ? this.ifStatementFallsThrough(otherwise)
      : this.blockFallsThrough(otherwise);
  }

  /** `try { ... } catch { ... }`: the body falls through when it completes, and a catch clause
   *  that completes falls through whatever the body did. */
  private tryStatementFallsThrough(statement: TryStmt): boolean {
    if (this.blockFallsThrough(statement.body)) return true;
    return statement.catches.some((clause) => this.blockFallsThrough(clause.body));
  }

  /** True when a loop can never finish: `while true` whose body holds no `break` that leaves it.
   *  A `break` inside a nested loop leaves that loop, not this one; a `break` that names a label
   *  other than a loop inside this one leaves this loop too. */
  private isExitlessLoop(statement: WhileStmt): boolean {
    if (!isTrueLiteral(statement.condition)) return false;
    return !hasBreakOutOf(statement.body.statements, statement.label, 0, []);
  }

  /** True when the expression's recorded type is `never`. An expression the checker could not
   *  type is also `never`, so an error already reported does not cascade into a missing return. */
  private isNeverExpr(expression: Expr): boolean {
    const type = this.typeBySpan.get(typedSpanKey(expression.span));
    return type !== undefined && type.kind === "never";
  }

  // ---- statements ----------------------------------------------------------------------------

  /** The type of a block: the type of its last expression, or `unit` when it has none. */
  private checkBlock(block: Block, ctx: Ctx): SType {
    this.checkSiblingLabels(block);
    for (const stmt of block.statements) this.checkStmt(stmt, ctx);
    const type = block.value === null ? UNIT : this.typeOf(block.value, ctx);
    this.record(block, type);
    return type;
  }

  /** LANG-049: "a duplicate label in the same block is an error" (E3021). Two loops of one block
   *  that carry the same label are reported here, at the second loop's label. */
  private checkSiblingLabels(block: Block): void {
    const seen = new Set<string>();
    for (const stmt of block.statements) {
      if (stmt.kind !== "forStmt" && stmt.kind !== "whileStmt") continue;
      const label = stmt.label;
      if (label === null) continue;
      if (seen.has(label)) {
        this.reportLabel("E3021", loopLabelSpan(stmt.span, label), `Two loops in this block share the label '${label}'.`);
        continue;
      }
      seen.add(label);
    }
  }

  /** A loop's own label must not repeat a label an enclosing loop already carries: the inner
   *  loop would shadow the outer one, and JavaScript rejects a label declared twice in one label
   *  scope (`SyntaxError: Label 'x' has already been declared`), so the module would not run at
   *  all. LANG-049's rule — labels are lexical — makes it E3021. */
  private checkLabel(ctx: Ctx, label: string | null, span: Span): void {
    if (label === null) return;
    if (!ctx.labels.includes(label)) return;
    this.reportLabel(
      "E3021",
      loopLabelSpan(span, label),
      `The label '${label}' is already the label of an enclosing loop.`,
    );
  }

  /** `break outer` / `continue outer` (LANG-049): the label must name a labelled loop whose
   *  body encloses the statement. One that does not is E3020, reported at the label. */
  private checkTargetLabel(keyword: string, label: string, ctx: Ctx, span: Span): void {
    if (ctx.labels.includes(label)) return;
    this.reportLabel(
      "E3020",
      labelSpan(span, label),
      `No labelled loop named '${label}' encloses this '${keyword}'.`,
    );
  }

  private checkStmt(stmt: Stmt, ctx: Ctx): void {
    switch (stmt.kind) {
      case "letStmt":
        this.checkLet(stmt, ctx);
        return;
      case "exprStmt":
        this.typeOf(stmt.expression, ctx);
        return;
      case "ifStmt": {
        this.checkCondition(stmt.condition, ctx);
        this.checkBlock(stmt.then, ctx);
        if (stmt.else !== null) {
          if (stmt.else.kind === "ifStmt") this.checkStmt(stmt.else, ctx);
          else this.checkBlock(stmt.else, ctx);
        }
        return;
      }
      case "forStmt": {
        const iterable = this.typeOf(stmt.iterable, ctx);
        const element = this.elementType(iterable, stmt.iterable.span);
        this.bindPattern(stmt.pattern, element, ctx);
        this.checkLabel(ctx, stmt.label, stmt.span);
        this.checkBlock(stmt.body, inLoop(ctx, stmt.label));
        return;
      }
      case "whileStmt":
        this.checkCondition(stmt.condition, ctx);
        this.checkLabel(ctx, stmt.label, stmt.span);
        this.checkBlock(stmt.body, inLoop(ctx, stmt.label));
        return;
      case "returnStmt": {
        if (ctx.returnType === null) {
          if (stmt.value !== null) this.typeOf(stmt.value, ctx);
          return;
        }
        const valueType = stmt.value === null ? UNIT : this.typeOf(stmt.value, ctx);
        const result = unify(valueType, ctx.returnType);
        if (!result.ok) {
          const span = stmt.value === null ? stmt.span : stmt.value.span;
          this.reportMismatch("E4003", span, valueType, ctx.returnType);
        }
        return;
      }
      case "tryStmt":
        this.checkBlock(stmt.body, ctx);
        for (const clause of stmt.catches) {
          if (clause.name !== null) this.bindName(clause.name, clause.span, freshVar(this.supply, clause.name));
          this.checkBlock(clause.body, ctx);
        }
        return;
      case "throwStmt":
        this.typeOf(stmt.value, ctx);
        return;
      case "deferStmt": {
        // A deferred body runs when its block exits, not inside the loop it is written in: no
        // loop encloses it, so a `break` there is E2013.
        const deferred = inDeferredBody(ctx);
        if (stmt.body.kind === "block") this.checkBlock(stmt.body, deferred);
        else this.checkStmt(stmt.body, deferred);
        return;
      }
      case "guardStmt":
        this.checkCondition(stmt.condition, ctx);
        this.checkBlock(stmt.body, ctx);
        return;
      case "breakStmt":
        // LANG-048: `break` leaves the innermost loop; with no loop around it there is nothing
        // to leave (E2013). LANG-049: `break outer` leaves the loop that label names, so the
        // label must name an enclosing labelled loop (E3020). A statement that transfers control
        // has type `never` (LANG-029).
        if (stmt.label === null) {
          if (ctx.loopDepth === 0) {
            this.reportLoopControl("E2013", stmt.span, "No loop encloses this 'break'.");
          }
        } else {
          this.checkTargetLabel("break", stmt.label, ctx, stmt.span);
        }
        this.record(stmt, NEVER);
        return;
      case "continueStmt":
        if (stmt.label === null) {
          if (ctx.loopDepth === 0) {
            this.reportLoopControl("E2014", stmt.span, "No loop encloses this 'continue'.");
          }
        } else {
          this.checkTargetLabel("continue", stmt.label, ctx, stmt.span);
        }
        this.record(stmt, NEVER);
        return;
      case "block":
        this.checkBlock(stmt, ctx);
        return;
    }
  }

  /** `let name [: T] [= init]`: the initialiser is typed, checked against the annotation when
   *  there is one (E4001), and the binding takes the annotated type or the inferred one. */
  private checkLet(stmt: LetStmt, ctx: Ctx): void {
    const annotation = stmt.type === null ? null : typeFromAst(stmt.type, this.env);
    let binding: SType;
    if (stmt.initializer !== null) {
      const initial = this.typeOf(stmt.initializer, ctx);
      if (annotation === null) {
        binding = initial;
      } else {
        // `let counter: atomic[int] = 0` (LANG-077): an atomic is declared from a plain value
        // of its element type, so the initialiser unifies with T, not with `atomic[T]`.
        const expected = atomicElement(annotation) ?? annotation;
        const result = unify(initial, expected);
        if (!result.ok) {
          this.reportMismatch("E4001", stmt.initializer.span, initial, expected);
        }
        binding = annotation;
      }
    } else if (annotation !== null) {
      binding = annotation;
    } else {
      this.report("E4012", stmt.span, `\`${stmt.name}\` has no initialiser and no type annotation.`);
      binding = freshVar(this.supply, stmt.name);
    }
    this.bindSymbolAt(stmt.span, binding);
    this.record(stmt, binding);
    if (!stmt.mutable) {
      this.markImmutable(
        stmt.span,
        `\`${stmt.name}\` is declared with \`let\` and no \`mut\`.`,
      );
    }
  }

  /** An `if` or `while` condition must be `bool` (E4013). A `never` condition is accepted: the
   *  expression never produces a value, and the error that made it `never` is already reported. */
  private checkCondition(condition: Expr, ctx: Ctx): void {
    const type = this.typeOf(condition, ctx);
    if (type.kind === "never") return;
    if (!isBool(type)) {
      this.report("E4013", condition.span, `The condition has type \`${renderType(type)}\`.`);
    }
  }

  /** The element type of a `for` loop's iterable: `list[T]` iterates `T`; a string is not
   *  iterable as characters here (E4030); anything else cannot be indexed (E4014). */
  private elementType(iterable: SType, span: Span): SType {
    if (iterable.kind === "never") return NEVER;
    if (iterable.kind === "list") return iterable.element;
    if (iterable.kind === "named" && iterable.name === "map") {
      const pair = iterable.args[0];
      if (pair !== undefined) return pair;
    }
    if (isString(iterable)) {
      this.report("E4030", span, "A for loop over a string is not allowed.");
      return NEVER;
    }
    this.report("E4014", span, `\`${renderType(iterable)}\` does not support [ ].`);
    return NEVER;
  }

  /** Bind the names a pattern introduces. A name bound by a pattern has the type of the value
   *  the pattern matched; a sub-pattern of an unknown shape binds `never`, which unifies with
   *  every type and so never invents an error of its own. */
  private bindPattern(pattern: Pattern, type: SType, ctx: Ctx): void {
    switch (pattern.kind) {
      case "wildcardPat":
      case "literalPat":
        return;
      case "identPat":
        this.bindSymbolAt(pattern.span, type);
        this.markImmutable(
          pattern.span,
          `\`${pattern.name}\` is bound by a pattern, which is immutable.`,
        );
        return;
      case "atPat":
        this.bindName(pattern.name, pattern.span, type);
        this.markImmutableName(
          pattern.name,
          pattern.span,
          `\`${pattern.name}\` is bound by a pattern, which is immutable.`,
        );
        this.bindPattern(pattern.pattern, type, ctx);
        return;
      case "orPat":
        this.bindPattern(pattern.left, type, ctx);
        this.bindPattern(pattern.right, type, ctx);
        return;
      case "guardPat":
        this.bindPattern(pattern.pattern, type, ctx);
        this.typeOf(pattern.guard, ctx);
        return;
      case "tuplePat":
        pattern.elements.forEach((element, index) => {
          const elementType =
            type.kind === "tuple" ? (type.elements[index] ?? NEVER) : NEVER;
          this.bindPattern(element, elementType, ctx);
        });
        return;
      case "listPat": {
        const elementType = type.kind === "list" ? type.element : NEVER;
        for (const element of pattern.elements) this.bindPattern(element, elementType, ctx);
        return;
      }
      case "enumPat":
        return;
      case "structPat": {
        const info = this.env.structs.get(pattern.structName);
        for (const field of pattern.fields) {
          const fieldType = info?.fields.get(field.name) ?? NEVER;
          if (field.pattern === null) {
            this.bindSymbolAt(field.span, fieldType);
            this.markImmutableName(
              field.name,
              field.span,
              `\`${field.name}\` is bound by a pattern, which is immutable.`,
            );
          } else this.bindPattern(field.pattern, fieldType, ctx);
        }
        return;
      }
    }
  }

  // ---- expressions ---------------------------------------------------------------------------

  /** The type of an expression, recorded in the typed view. */
  private typeOf(expr: Expr, ctx: Ctx): SType {
    const type = this.computeType(expr, ctx);
    this.record(expr, type);
    return type;
  }

  private computeType(expr: Expr, ctx: Ctx): SType {
    switch (expr.kind) {
      case "literal":
        return this.literalType(expr);
      case "ident":
        return this.identType(expr);
      case "group":
        return this.typeOf(expr.expression, ctx);
      case "call":
        return this.callType(expr, ctx);
      case "binary":
        return this.binaryType(expr, ctx);
      case "unary":
        return this.unaryType(expr, ctx);
      case "ifExpr":
        return this.ifExprType(expr, ctx);
      case "ifLetExpr":
        return this.ifLetExprType(expr, ctx);
      case "tryExpr":
        return this.tryExprType(expr, ctx);
      case "matchExpr":
        return this.matchType(expr, ctx);
      case "lambda":
        return this.lambdaType(expr, ctx);
      case "pipe":
        return this.pipeType(expr, ctx);
      case "assign":
        return this.assignType(expr, ctx);
      case "member":
        return this.memberType(expr, ctx);
      case "index":
        return this.indexType(expr, ctx);
      case "listLiteral":
        return this.listLiteralType(expr, ctx);
    }
  }

  /** `[a, b, c]` (GRAM-011): `list[T]` where every element has the type `T`. The first element
   *  fixes `T`; a later element whose type does not unify with it is E4017 at that element, the
   *  code the pass already uses when two values have no common type. The empty list `[]` has a
   *  fresh element type, so it takes the element type of wherever it is used. */
  private listLiteralType(expr: ListLiteral, ctx: Ctx): SType {
    const first = expr.elements[0];
    if (first === undefined) return listOf(freshVar(this.supply, "element"));
    let element = this.typeOf(first, ctx);
    for (const next of expr.elements.slice(1)) {
      const type = this.typeOf(next, ctx);
      const result = unify(element, type);
      if (!result.ok) {
        this.report(
          "E4017",
          next.span,
          `The list elements have types \`${renderType(element)}\` and \`${renderType(type)}\`.`,
        );
        continue;
      }
      element = commonType(element, type, result.substitution);
    }
    return listOf(element);
  }

  /** The type of a literal: `int`, `float`, `string` (a character literal included), `bytes`,
   *  `bool`, and `none`, which is the absent value of any `T?` — typed `never?`, so it fits any
   *  optional type (LANG-020, LANG-029). */
  private literalType(expr: Literal): SType {
    switch (expr.literalKind) {
      case "int":
        return INT;
      case "float":
        return FLOAT;
      case "string":
      case "rawString":
      case "multilineString":
      case "char":
        return STRING;
      case "byte":
        return BYTES;
      case "bool":
        return BOOL;
      case "none":
        return optionalOf(NEVER);
    }
  }

  /** The type of a name, through the symbol table: the identifier's binding names a symbol, and
   *  the symbol's type is the one the checker bound to it. A name the resolution left unbound
   *  (E3001, reported by PASS-006) gets a fresh variable, so it does not cause a second error. */
  private identType(ident: Ident): SType {
    const binding = bindingAt(this.resolution, ident.span);
    if (binding === null) return freshVar(this.supply, ident.name);
    const known = this.symbolTypes.get(binding.symbol);
    if (known !== undefined) return known;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind === "preludeItem") {
      const builtin = this.env.builtins.get(symbol.name);
      if (builtin !== undefined) {
        this.symbolTypes.set(symbol.id, builtin.type);
        return builtin.type;
      }
      // `None` is the empty Option (LANG-102): a value, not a call.
      if (symbol.name === "None") {
        const t = optionalOf(freshVar(this.supply, "T"));
        this.symbolTypes.set(symbol.id, t);
        return t;
      }
      // `memory_order` (LANG-077, WP-5.4.2): the namespace of the three orderings an atomic
      // method takes as its optional argument — a value whose members are the orderings, like
      // an enum namespace (see memberTypeOn).
      if (symbol.name === "memory_order") {
        this.symbolTypes.set(symbol.id, MEMORY_ORDER);
        return MEMORY_ORDER;
      }
    }
    return freshVar(this.supply, ident.name);
  }

  /** The prelude function a callee names, when it is one: `print`, `panic` or `assert` and not a
   *  local that shadows the name. */
  /** The prelude constructor a callee names — `Some`, `Ok` or `Err` — when it is one and no
   *  local shadows the name. `None` is a value, not a call; see `identType`. */
  private preludeCtor(callee: Expr): "Some" | "Ok" | "Err" | undefined {
    if (callee.kind !== "ident") return undefined;
    const binding = bindingAt(this.resolution, callee.span);
    if (binding === null) return undefined;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "preludeItem") return undefined;
    return symbol.name === "Some" || symbol.name === "Ok" || symbol.name === "Err" ? symbol.name : undefined;
  }

  /** `Some(x)` is `T?`; `Ok(x)` is `Result[T, E]` and `Err(x)` is `Result[T, E]` with the other
   *  side still a variable. One argument each (LANG-102). */
  private preludeCtorType(call: Call, ctor: "Some" | "Ok" | "Err", ctx: Ctx): SType {
    const arg = call.args[0];
    if (call.args.length !== 1 || arg === undefined) {
      for (const a of call.args) this.typeOf(a.value, ctx);
      this.report("E4018", call.span, `\`${ctor}\` takes exactly one argument.`);
      return NEVER;
    }
    const argType = this.typeOf(arg.value, ctx);
    if (ctor === "Some") return optionalOf(argType);
    const other = freshVar(this.supply, ctor === "Ok" ? "E" : "T");
    return named("Result", ctor === "Ok" ? [argType, other] : [other, argType]);
  }

  private builtinFor(callee: Expr): BuiltinFn | undefined {
    if (callee.kind !== "ident") return undefined;
    const binding = bindingAt(this.resolution, callee.span);
    if (binding === null) return undefined;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    // A prelude function, or a primitive type name that is also a conversion function: `float`
    // and `int` are declared as the primitive types and as the explicit conversions
    // (primitive-types.md), so the symbol is the builtinType and the builtin table has the call.
    if (symbol.kind !== "preludeItem" && symbol.kind !== "builtinType") return undefined;
    return this.env.builtins.get(symbol.name);
  }

  // ---- calls ---------------------------------------------------------------------------------

  private callType(call: Call, ctx: Ctx): SType {
    const ctor = this.preludeCtor(call.callee);
    if (ctor !== undefined) return this.preludeCtorType(call, ctor, ctx);
    const builtin = this.builtinFor(call.callee);
    if (builtin !== undefined) return this.builtinCallType(call, builtin, ctx);

    // `Point(1, 2)` — a struct name in callee position is the struct's constructor (LANG-017):
    // the fields, in declaration order, are the parameters, and the value has the struct's
    // named type. Before this check a struct constructor was E4018 "cannot call a non-function".
    if (call.callee.kind === "ident") {
      const info = this.env.structs.get(call.callee.name);
      if (info !== undefined) return this.structCtorType(call, info, ctx);
    }

    // `c.fetch_add(1, memory_order.relaxed)` (LANG-077, WP-5.4.2): an atomic method takes an
    // optional memory_order argument, which the fixed parameter list of a method's function
    // type cannot express, so an atomic method call is typed here. Any other member callee
    // takes the ordinary path, its member type computed once.
    if (call.callee.kind === "member") {
      const object = this.typeOf(call.callee.object, ctx);
      const atomic = this.atomicCallType(call, call.callee, object, ctx);
      if (atomic !== null) return atomic;
      const memberType = this.memberTypeOn(object, call.callee, ctx);
      this.record(call.callee, memberType);
      return this.calleeCallType(call, memberType, ctx);
    }
    return this.calleeCallType(call, this.typeOf(call.callee, ctx), ctx);
  }

  /** A call whose callee's type is already known: a `never` callee swallows its arguments, a
   *  callee that is not a function is E4018, and a function type is an ordinary call. */
  private calleeCallType(call: Call, calleeType: SType, ctx: Ctx): SType {
    if (calleeType.kind === "never") {
      for (const arg of call.args) this.typeOf(arg.value, ctx);
      return NEVER;
    }
    if (calleeType.kind !== "fn") {
      this.report("E4018", call.callee.span, `\`${renderType(calleeType)}\` is not a function.`);
      for (const arg of call.args) this.typeOf(arg.value, ctx);
      return NEVER;
    }
    return this.userCallType(call, instantiate(calleeType, this.supply), ctx);
  }

  /** The type of a call of one of the three atomic methods (LANG-077, WP-5.4.2): `load()` and
   *  `fetch_add(n)` take an optional memory_order argument, `store(v)` takes the value and the
   *  optional ordering. The ordering is a `memory_order` value, and omitting it is sequentially
   *  consistent, the default (atomic.md). `null` when the callee is not an atomic method, so
   *  the caller takes the ordinary path. */
  private atomicCallType(call: Call, member: Member, object: SType, ctx: Ctx): SType | null {
    const element = atomicElement(object);
    if (element === null) return null;
    const method = member.name;
    if (method !== "load" && method !== "store" && method !== "fetch_add") return null;
    // The value argument is required by store and fetch_add and absent from load; the ordering
    // is the optional last argument of all three.
    const least = method === "load" ? 0 : 1;
    const most = least + 1;
    if (call.args.length < least || call.args.length > most) {
      for (const arg of call.args) this.typeOf(arg.value, ctx);
      this.report(
        "E4005",
        call.span,
        `Expected ${least === most ? `${least}` : `${least} or ${most}`} argument(s), found ${call.args.length}.`,
      );
      return NEVER;
    }
    let substitution: Substitution = EMPTY_SUBSTITUTION;
    const value = call.args[0];
    if (method !== "load" && value !== undefined) {
      substitution = this.unifyArgument(
        this.typeOf(value.value, ctx),
        element,
        value.value.span,
        substitution,
      );
    }
    const ordering = method === "load" ? call.args[0] : call.args[1];
    if (ordering !== undefined) {
      substitution = this.unifyArgument(
        this.typeOf(ordering.value, ctx),
        MEMORY_ORDER,
        ordering.value.span,
        substitution,
      );
    }
    return resolve(method === "store" ? UNIT : element, substitution);
  }

  /** `Point(1, 2)`: a struct name called as its constructor. The fields, in declaration order,
   *  are the parameters — a wrong count is E4005 and a wrong field type is E4004, the codes a
   *  call to a function reports. */
  private structCtorType(call: Call, info: StructInfo, ctx: Ctx): SType {
    const fields = [...info.fields.values()];
    if (call.args.length !== fields.length) {
      this.report(
        "E4005",
        call.span,
        `Expected ${fields.length} argument(s), found ${call.args.length}.`,
      );
    }
    let substitution: Substitution = EMPTY_SUBSTITUTION;
    call.args.forEach((arg, index) => {
      const argType = this.typeOf(arg.value, ctx);
      const fieldType = fields[index];
      if (fieldType === undefined) return;
      substitution = this.unifyArgument(argType, fieldType, arg.value.span, substitution);
    });
    return named(info.name, []);
  }

  /** A call to a function the program declares (or to a function value). */
  private userCallType(call: Call, fnType: FunctionType, ctx: Ctx): SType {
    const argumentTargets = this.argumentTargets(call, fnType);
    let substitution: Substitution = EMPTY_SUBSTITUTION;
    const decl = this.calleeFnDecl(call.callee);

    if (argumentTargets === null) {
      if (call.args.length !== fnType.params.length) {
        this.report(
          "E4005",
          call.span,
          `Expected ${fnType.params.length} argument(s), found ${call.args.length}.`,
        );
      }
      call.args.forEach((arg, index) => {
        const argType = this.typeOf(arg.value, ctx);
        const paramType = fnType.params[index];
        if (paramType === undefined) return;
        substitution = this.unifyArgument(
          argType,
          paramType,
          arg.value.span,
          substitution,
          this.viewArgumentAllowed(decl, index),
        );
      });
    } else {
      const targets = argumentTargets.targets;
      const supplied = new Set(targets.filter((target) => target >= 0));
      // A named argument that names no parameter is already reported; counting the arguments
      // again would say the same thing twice.
      if (!argumentTargets.unknownName && supplied.size !== fnType.params.length) {
        this.report(
          "E4005",
          call.span,
          `Expected ${fnType.params.length} argument(s), found ${supplied.size}.`,
        );
      }
      call.args.forEach((arg, index) => {
        const target = targets[index];
        const argType = this.typeOf(arg.value, ctx);
        const paramType = target === undefined || target < 0 ? undefined : fnType.params[target];
        if (paramType === undefined) return;
        substitution = this.unifyArgument(
          argType,
          paramType,
          arg.value.span,
          substitution,
          target === undefined || target < 0 ? false : this.viewArgumentAllowed(decl, target),
        );
      });
    }
    return resolve(fnType.result, substitution);
  }

  /** The top-level `fn` declaration a plain-name callee names, when it is declared in this
   *  file; `null` for a method, a task, a function value, an imported name or a builtin. */
  private calleeFnDecl(callee: Expr): FnDecl | null {
    const inner = ungroupExpr(callee);
    if (inner.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, inner.span);
    if (binding === null) return null;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "fn") return null;
    for (const item of this.ast.items) {
      if (item.kind !== "fnDecl") continue;
      if (item.name !== symbol.name) continue;
      if (
        item.span.start === symbol.declaration.start &&
        item.span.end === symbol.declaration.end
      ) {
        return item;
      }
    }
    return null;
  }

  /** True when the argument at `index` of a call to `decl` may be a `buffer_view` where the
   *  parameter is an owned `buffer` (WP-4.5.3): only when the callee is a same-file function
   *  whose body only reads that parameter, so the borrow cannot leave the call. Conservative:
   *  no declaration, or any use of the parameter other than a data-field read or an index
   *  base, is false. */
  private viewArgumentAllowed(decl: FnDecl | null, index: number): boolean {
    if (decl === null) return false;
    const param = decl.params[index];
    if (param === undefined) return false;
    const generics = new Set(decl.generics.map((one) => one.name));
    const paramType = param.type === null ? null : typeFromAst(param.type, this.env, generics);
    return !escapesByName(decl.body, param.name, false, (member) =>
      this.isFieldRead(member, param.name, paramType),
    );
  }

  /** True when the `member` node is a plain read of a data field of the parameter `name`: every
   *  step of the chain is a field of the struct its base has as its type, and no step names a
   *  method. A method value (`let f = w.leak`) carries the receiver out as an owned value, so
   *  it is not a read. Conservative: an unknown name, a method, a chain through a non-struct
   *  or a parameter type that is not a struct is not a field read. */
  private isFieldRead(node: unknown, name: string, paramType: SType | null): boolean {
    if (paramType === null) return false;
    return this.fieldReadType(node, name, paramType) !== null;
  }

  /** The type of the member chain `node` when every step is a data-field read rooted at the
   *  parameter `name` of type `type`, and `null` otherwise. */
  private fieldReadType(node: unknown, name: string, type: SType): SType | null {
    if (node === null || typeof node !== "object") return null;
    const record = node as Record<string, unknown>;
    const kind = record["kind"];
    if (kind === "group") return this.fieldReadType(record["expression"], name, type);
    if (kind === "ident") return record["name"] === name ? type : null;
    if (kind !== "member") return null;
    const base = this.fieldReadType(record["object"], name, type);
    if (base === null) return null;
    const resolved = resolve(base, EMPTY_SUBSTITUTION);
    if (resolved.kind !== "named") return null;
    const info = this.env.structs.get(resolved.name);
    if (info === undefined) return null;
    const memberName = record["name"];
    if (typeof memberName !== "string") return null;
    if (info.methods.has(memberName)) return null;
    const field = info.fields.get(memberName);
    // A field whose own type can carry a borrow out of the call — `string`, `bytes`, a struct
    // such as `buffer` or `buffer_view`, a list, a tuple, an optional, a union or a `fn` — is
    // not a read-only use: returning it hands the borrowed view to the caller as an owned value.
    // Only a scalar field is a read (WP-4.5.3, round-033 blocker at :1308).
    return field === undefined || !isScalarFieldType(field) ? null : field;
  }

  /** For each argument, the index of the parameter it fills, when the call uses named arguments
   *  and the callee is a function whose parameter names are known; `null` for a plain positional
   *  call, which the caller checks in order. `unknownName` says a named argument named no
   *  parameter, which has already been reported. */
  private argumentTargets(
    call: Call,
    fnType: FunctionType,
  ): { readonly targets: readonly number[]; readonly unknownName: boolean } | null {
    if (!call.args.some((arg) => arg.name !== null)) return null;
    const names = this.calleeParamNames(call.callee);
    if (names === null) return null;
    const targets: number[] = [];
    const used = new Set<number>();
    let unknownName = false;
    let next = 0;
    for (const arg of call.args) {
      if (arg.name === null) {
        while (used.has(next)) next += 1;
        targets.push(next);
        used.add(next);
        next += 1;
        continue;
      }
      const index = names.indexOf(arg.name);
      if (index === -1 || index >= fnType.params.length) {
        this.report("E4005", arg.span, `No parameter named \`${arg.name}\`.`);
        targets.push(-1);
        unknownName = true;
        continue;
      }
      targets.push(index);
      used.add(index);
    }
    return { targets, unknownName };
  }

  /** The parameter names of the function a callee names, or `null` when the callee is not a
   *  plain name of a declared function. */
  private calleeParamNames(callee: Expr): readonly string[] | null {
    if (callee.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, callee.span);
    if (binding === null) return null;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "fn" && symbol.kind !== "task") return null;
    return this.env.paramNames.get(symbol.name) ?? null;
  }

  /** A call to a prelude function: `print` takes one or more values of any type, `panic` one
   *  string and returns `never`, `assert` a bool and an optional string message. */
  private builtinCallType(call: Call, builtin: BuiltinFn, ctx: Ctx): SType {
    const argTypes = call.args.map((arg) => this.typeOf(arg.value, ctx));
    const count = call.args.length;
    if (count < builtin.minArgs || (builtin.maxArgs !== null && count > builtin.maxArgs)) {
      const expected =
        builtin.maxArgs === null
          ? `at least ${builtin.minArgs}`
          : builtin.minArgs === builtin.maxArgs
            ? `${builtin.minArgs}`
            : `${builtin.minArgs} to ${builtin.maxArgs}`;
      this.report("E4005", call.span, `Expected ${expected} argument(s), found ${count}.`);
    }
    // A builtin with a type parameter (std.math's `abs`, `min`, `max`) gets a fresh variable per
    // call, so `abs(-3)` is `int` and `abs(-3.0)` is `float` (STD-005).
    const instantiated = instantiate(builtin.type, this.supply);
    let substitution: Substitution = EMPTY_SUBSTITUTION;
    call.args.forEach((arg: Arg, index: number) => {
      const paramType = instantiated.params[index];
      const argType = argTypes[index];
      if (paramType === undefined || argType === undefined) return;
      substitution = this.unifyArgument(argType, paramType, arg.value.span, substitution);
      // `abs`, `min`, `max` take an int or a float and nothing else: the type parameter binds to
      // the argument's type, so the check is on the resolved parameter.
      if (builtin.numeric === true && !isNumeric(resolve(paramType, substitution))) {
        this.reportMismatch("E4004", arg.value.span, argType, FLOAT);
      }
    });
    return resolve(instantiated.result, substitution);
  }

  // ---- operators -----------------------------------------------------------------------------

  /** A binary operator, typed by precedence: the operands are typed first, then the operator
   *  rule for that operator decides the result. There is no implicit conversion (LANG-015). */
  private binaryType(expr: Binary, ctx: Ctx): SType {
    const left = this.typeOf(expr.left, ctx);
    const right = this.typeOf(expr.right, ctx);
    const op = expr.op;
    if (left.kind === "never" || right.kind === "never") return NEVER;
    if (op === "??") return this.coalesceType(expr, left, right);
    if (LOGIC_OPS.has(op)) {
      if (isBool(left) && isBool(right)) return BOOL;
      if (this.inferredOperand(left, right, isBool) !== null) return BOOL;
      return this.operatorError(expr.span, op, left, right);
    }
    if (EQUALITY_OPS.has(op)) {
      const result = unify(left, right);
      if (result.ok) return BOOL;
      return this.operatorError(expr.span, op, left, right);
    }
    if (ORDER_OPS.has(op)) {
      if (sameNumeric(left, right) || (isString(left) && isString(right))) return BOOL;
      if (this.inferredOperand(left, right, isNumericOrString) !== null) return BOOL;
      return this.operatorError(expr.span, op, left, right);
    }
    if (BITWISE_OPS.has(op)) {
      if (isInt(left) && isInt(right)) return INT;
      const inferred = this.inferredOperand(left, right, isInt);
      if (inferred !== null) return inferred;
      return this.operatorError(expr.span, op, left, right);
    }
    if (ARITHMETIC_OPS.has(op)) {
      if (op === "+" && isString(left) && isString(right)) return STRING;
      if (sameNumeric(left, right)) return left;
      // An unannotated lambda parameter is still a variable: arithmetic fixes its type, which is
      // the local inference LANG-016 describes.
      const inferred = this.inferredOperand(left, right, op === "+" ? isNumericOrString : isNumeric);
      if (inferred !== null) return inferred;
      return this.operatorError(expr.span, op, left, right);
    }
    return this.operatorError(expr.span, op, left, right);
  }

  /** The common type of two operands when one of them is still a variable (an unannotated
   *  lambda parameter): the type unification gives them, when that type is one the operator
   *  accepts. `null` when the operands do not agree or the type is not allowed. */
  private inferredOperand(
    left: SType,
    right: SType,
    allowed: (type: SType) => boolean,
  ): SType | null {
    if (left.kind !== "var" && right.kind !== "var") return null;
    const result = unify(left, right);
    if (!result.ok) return null;
    const type = resolve(left, result.substitution);
    if (type.kind === "var") return type;
    return allowed(type) ? type : null;
  }

  /** `a ?? b`: the left operand must be optional (E4021 otherwise), the right must unify with
   *  its inner type (E4016 otherwise), and the result is that inner type — or the right type
   *  when the inner type is `never` (an `none` default). */
  private coalesceType(expr: Binary, left: SType, right: SType): SType {
    if (left.kind !== "optional") {
      this.report("E4021", expr.span, `The left operand has type \`${renderType(left)}\`.`);
      return NEVER;
    }
    const result = unify(left.inner, right);
    if (!result.ok) return this.operatorError(expr.span, expr.op, left, right);
    return commonType(left.inner, right, result.substitution);
  }

  private unaryType(expr: Unary, ctx: Ctx): SType {
    const operand = this.typeOf(expr.operand, ctx);
    if (operand.kind === "never") return NEVER;
    if (NEGATION_OPS.has(expr.op)) {
      if (isBool(operand)) return BOOL;
      return this.unaryError(expr.span, expr.op, operand);
    }
    if (SIGN_OPS.has(expr.op)) {
      if (isNumeric(operand)) return operand;
      return this.unaryError(expr.span, expr.op, operand);
    }
    return this.unaryError(expr.span, expr.op, operand);
  }

  private operatorError(span: Span, op: string, left: SType, right: SType): SType {
    this.report(
      "E4016",
      span,
      `\`${op}\` is not defined for \`${renderType(left)}\` and \`${renderType(right)}\`.`,
    );
    return NEVER;
  }

  private unaryError(span: Span, op: string, operand: SType): SType {
    this.report("E4016", span, `\`${op}\` is not defined for \`${renderType(operand)}\`.`);
    return NEVER;
  }

  // ---- branches ------------------------------------------------------------------------------

  private ifExprType(expr: IfExpr, ctx: Ctx): SType {
    this.checkCondition(expr.condition, ctx);
    const thenType = this.checkBlock(expr.then, ctx);
    if (expr.else.kind === "ifExpr") {
      const elseType = this.typeOf(expr.else, ctx);
      return this.branchType(thenType, elseType, expr.else.span);
    }
    const elseType = this.checkBlock(expr.else, ctx);
    return this.branchType(thenType, elseType, expr.else.span);
  }

  /** `expr?` (LANG-068): the operand must be optional (E4021 otherwise) and the value is the
   *  type it unwraps to. The early return the operator performs on an absent value is control
   *  flow, which this pass does not model (see the header); the type is the unwrapped one. */
  private tryExprType(expr: TryExpr, ctx: Ctx): SType {
    const operand = this.typeOf(expr.operand, ctx);
    if (operand.kind === "never") return NEVER;
    if (operand.kind !== "optional") {
      this.report("E4021", expr.span, `The operand of '?' has type \`${renderType(operand)}\`.`);
      return NEVER;
    }
    return operand.inner;
  }

  /** `if let pat = value { then } [else ...]`: the pattern is bound to the value the pattern can
   *  match — the inner type of an optional value, the value's own type otherwise — and each
   *  branch is typed on its own. An `if let` without an `else` is a statement, so its type is
   *  `unit`; with one, the type is the common type of the branches (E4017 when they have none). */
  private ifLetExprType(expr: IfLetExpr, ctx: Ctx): SType {
    const value = this.typeOf(expr.value, ctx);
    const matched = value.kind === "optional" ? value.inner : value;
    this.bindPattern(expr.pattern, matched, ctx);
    const thenType = this.checkBlock(expr.then, ctx);
    if (expr.else === null) return UNIT;
    if (expr.else.kind === "ifLetExpr" || expr.else.kind === "ifExpr") {
      const elseType = this.typeOf(expr.else, ctx);
      return this.branchType(thenType, elseType, expr.else.span);
    }
    const elseType = this.checkBlock(expr.else, ctx);
    return this.branchType(thenType, elseType, expr.else.span);
  }

  private matchType(expr: MatchExpr, ctx: Ctx): SType {
    const subject = this.typeOf(expr.subject, ctx);
    let result: SType | null = null;
    for (const arm of expr.arms) {
      this.bindPattern(arm.pattern, subject, ctx);
      const armType = this.typeOf(arm.body, ctx);
      this.record(arm, armType);
      result = result === null ? armType : this.branchType(result, armType, arm.body.span);
    }
    return result ?? NEVER;
  }

  /** The type of two branches: the one they unify to, or E4017 when they have none. */
  private branchType(a: SType, b: SType, span: Span): SType {
    const result = unify(a, b);
    if (!result.ok) {
      this.report(
        "E4017",
        span,
        `The branches have types \`${renderType(a)}\` and \`${renderType(b)}\`.`,
      );
      return NEVER;
    }
    return commonType(a, b, result.substitution);
  }

  // ---- lambdas, pipes, assignment, member access, indexing -----------------------------------

  /** `fn (params) body`: a function type from the parameter types (annotated, or fresh
   *  variables when a lambda leaves one out) to the type of the body. */
  private lambdaType(expr: Lambda, ctx: Ctx): SType {
    const params: SType[] = [];
    for (const param of expr.params) {
      const type = param.type === null ? freshVar(this.supply, param.name) : typeFromAst(param.type, this.env);
      params.push(type);
      this.bindSymbolAt(param.span, type);
      this.record(param, type);
      // A lambda parameter is a parameter too: immutable unless written `mut`.
      this.markParamBinding(param);
    }
    const result =
      expr.body.kind === "block" ? this.checkBlock(expr.body, TOP_LEVEL) : this.typeOf(expr.body, ctx);
    return fnOf(params, result);
  }

  /** `left |> right`: the left value is the first argument of the right function. The right side
   *  is either a function value (`x |> f`) or a call that receives the value first
   *  (`x |> f(a)`). */
  private pipeType(expr: Pipe, ctx: Ctx): SType {
    const left = this.typeOf(expr.left, ctx);
    if (expr.right.kind === "call") return this.pipedCallType(expr, left, expr.right, ctx);
    const fnType = this.typeOf(expr.right, ctx);
    if (fnType.kind === "never") return NEVER;
    if (fnType.kind !== "fn") {
      this.report("E4018", expr.right.span, `\`${renderType(fnType)}\` is not a function.`);
      return NEVER;
    }
    const instantiated = instantiate(fnType, this.supply);
    const param = instantiated.params[0];
    if (instantiated.params.length !== 1 || param === undefined) {
      this.report(
        "E4005",
        expr.span,
        `A pipe passes one argument, but the function takes ${instantiated.params.length}.`,
      );
      return NEVER;
    }
    if (left.kind === "never") return NEVER;
    const substitution = this.unifyArgument(left, param, expr.left.span, EMPTY_SUBSTITUTION);
    return resolve(instantiated.result, substitution);
  }

  private pipedCallType(expr: Pipe, left: SType, call: Call, ctx: Ctx): SType {
    const calleeType = this.typeOf(call.callee, ctx);
    const argTypes = call.args.map((arg) => this.typeOf(arg.value, ctx));
    if (calleeType.kind === "never") return NEVER;
    if (calleeType.kind !== "fn") {
      this.report("E4018", call.callee.span, `\`${renderType(calleeType)}\` is not a function.`);
      return NEVER;
    }
    const instantiated = instantiate(calleeType, this.supply);
    const expected = call.args.length + 1;
    if (instantiated.params.length !== expected) {
      this.report(
        "E4005",
        expr.span,
        `A pipe passes one argument, so the function must take ${expected}; it takes ${instantiated.params.length}.`,
      );
      return NEVER;
    }
    let substitution: Substitution = EMPTY_SUBSTITUTION;
    const first = instantiated.params[0];
    if (first !== undefined && left.kind !== "never") {
      substitution = this.unifyArgument(left, first, expr.left.span, substitution);
    }
    call.args.forEach((arg, index) => {
      const paramType = instantiated.params[index + 1];
      const argType = argTypes[index];
      if (paramType === undefined || argType === undefined) return;
      substitution = this.unifyArgument(argType, paramType, arg.value.span, substitution);
    });
    const type = resolve(instantiated.result, substitution);
    this.record(call, type);
    return type;
  }

  /** `target = value` (E4002 when the value does not match the target) and the compound forms
   *  `+=` and `-=`, which also need the operator to exist for the operand types (E4016). An
   *  assignment is a statement-like expression and has type `unit`. A target that names an
   *  immutable binding is E4026: `let` introduces an immutable binding and rebinding it is a
   *  compile error (LANG-031), and only `let mut` allows reassignment (LANG-032). The target is
   *  still typed and the value still checked, so the program gets every other diagnostic too. */
  private assignType(expr: Assign, ctx: Ctx): SType {
    if (expr.target.kind === "ident") {
      const binding = bindingAt(this.resolution, expr.target.span);
      const detail = binding === null ? undefined : this.immutable.get(binding.symbol);
      if (detail !== undefined) this.report("E4026", expr.target.span, detail);
    }
    const target = this.typeOf(expr.target, ctx);
    const value = this.typeOf(expr.value, ctx);
    if (target.kind === "never" || value.kind === "never") return UNIT;
    if (expr.op === "=") {
      const result = unify(target, value);
      if (!result.ok) this.reportMismatch("E4002", expr.span, value, target);
      return UNIT;
    }
    const defined =
      (sameNumeric(target, value) && ARITHMETIC_OPS.has(expr.op.slice(0, -1))) ||
      (expr.op === "+=" && isString(target) && isString(value));
    if (!defined) this.operatorError(expr.span, expr.op, target, value);
    return UNIT;
  }

  /** The enum a `Enum.Variant` member expression names, or `null` when the object of the `.` is
   *  not an enum declaration. `C.Red` is a variant constructor, not a field read: the object is a
   *  type name, so the checker looks the name up in the resolution (symbol kind `enum`) and then
   *  reads the enum's shape from the declaration environment. */
  private enumNamespace(expr: Member): EnumInfo | null {
    if (expr.object.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, expr.object.span);
    if (binding === null) return null;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "enum") return null;
    return this.env.enums.get(symbol.name) ?? null;
  }

  /** The struct a `Struct.associated` member expression names, or `null` when the object of the
   *  `.` is not a struct declaration. An associated function is a method of an impl block with no
   *  `self` receiver (LANG-035: `Point.new(3)`): the object is the type's name, so the checker
   *  looks the name up in the resolution (symbol kind `struct`) and then reads the struct's shape
   *  from the declaration environment. */
  private structNamespace(expr: Member): StructInfo | null {
    if (expr.object.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, expr.object.span);
    if (binding === null) return null;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "struct") return null;
    return this.env.structs.get(symbol.name) ?? null;
  }

  /** `Enum.Variant` in a value position (LANG-018): a unit variant is a value of the enum, a
   *  variant with a payload is a function from its payload to the enum, so `C.Circle(2.5)` type
   *  checks as a call of that function. A name the enum does not have a variant for is E4007.
   *  The enum's generic parameters become fresh variables, so one declaration serves every use. */
  private variantType(expr: Member, info: EnumInfo): SType {
    const payload = info.variants.get(expr.name);
    if (payload === undefined) {
      this.report("E4007", expr.span, `\`${info.name}\` has no variant \`${expr.name}\`.`);
      return NEVER;
    }
    const mapping = new Map<string, SType>();
    const args = info.generics.map((generic) => {
      const variable = freshVar(this.supply, generic);
      mapping.set(generic, variable);
      return variable;
    });
    const result = named(info.name, args);
    const payloadTypes = payload.map((one) => instantiate(one, this.supply, mapping));
    return payloadTypes.length === 0 ? result : fnOf(payloadTypes, result);
  }

  /** `object.name`: a struct field or method, or a tuple element. A name the struct does not
   *  have is E4007; `.` on a value that is not a struct is E4019 (which is also what reading
   *  through an optional is: LANG-020, a field read through an optional needs `??` or `match`). */
  private memberType(expr: Member, ctx: Ctx): SType {
    return this.memberTypeOn(this.typeOf(expr.object, ctx), expr, ctx);
  }

  /** `object.name` for an object whose type is already computed, so a caller that holds the
   *  object's type (an atomic method call) does not type the expression twice. */
  private memberTypeOn(object: SType, expr: Member, ctx: Ctx): SType {
    if (object.kind === "never") return NEVER;
    // `m.double` where `m` is an import alias: the member is the imported item, and its type is
    // the item's signature from the imported module's declarations (A-11, A-07a).
    const imported = this.importMemberType(expr);
    if (imported !== null) return imported;
    // `Enum.Variant` builds a variant value: the object is a type name, not a struct value.
    const variantOf = this.enumNamespace(expr);
    if (variantOf !== null) return this.variantType(expr, variantOf);
    // `Point.new` reads an associated function: the object is a type name, not a value.
    const associatedOf = this.structNamespace(expr);
    if (associatedOf !== null) {
      const associated = associatedOf.associated.get(expr.name);
      if (associated !== undefined) return associated;
    }
    if (object.kind === "named") {
      const info: StructInfo | undefined = this.env.structs.get(object.name);
      if (info !== undefined) {
        const field = info.fields.get(expr.name);
        if (field !== undefined) return field;
        const method = info.methods.get(expr.name);
        if (method !== undefined) return method;
        this.report("E4007", expr.span, `\`${object.name}\` has no field \`${expr.name}\`.`);
        return NEVER;
      }
    }
    if (object.kind === "tuple" && /^\d+$/.test(expr.name)) {
      const index = Number(expr.name);
      const element = object.elements[index];
      if (element !== undefined) return element;
      this.report("E4019", expr.span, `The tuple has no element \`${expr.name}\`.`);
      return NEVER;
    }
    // `.len()` on a list or a string (LANG-030, the Len trait): a method of no arguments that
    // gives an `int`. The JS backend lowers the call to the runtime shim's `len` helper.
    if ((object.kind === "list" || isString(object)) && expr.name === "len") {
      return fnOf([], INT);
    }
    // The Result methods the emitter lowers to the shim (see RESULT_METHODS in
    // src/backend/js/emit.ts): isOk, isErr, unwrap, expect, unwrapOr, unwrapOrElse, unwrapErr.
    if (object.kind === "named" && object.name === "Result" && object.args.length === 2) {
      const okT = object.args[0];
      const errT = object.args[1];
      if (okT !== undefined && errT !== undefined) {
        if (expr.name === "isOk" || expr.name === "isErr") return fnOf([], BOOL);
        if (expr.name === "unwrap") return fnOf([], okT);
        if (expr.name === "expect") return fnOf([STRING], okT);
        if (expr.name === "unwrapOr") return fnOf([okT], okT);
        if (expr.name === "unwrapOrElse") return fnOf([fnOf([], okT)], okT);
        if (expr.name === "unwrapErr") return fnOf([], errT);
      }
    }
    // The Option methods LANG-102 names: isSome, isNone, unwrap, unwrapOr, map and andThen.
    if (object.kind === "optional") {
      const inner = object.inner;
      if (expr.name === "isSome" || expr.name === "isNone") return fnOf([], BOOL);
      if (expr.name === "unwrap") return fnOf([], inner);
      if (expr.name === "unwrapOr") return fnOf([inner], inner);
      if (expr.name === "map" || expr.name === "andThen") {
        const out = freshVar(this.supply, "U");
        const param = expr.name === "map" ? out : optionalOf(out);
        return fnOf([fnOf([inner], param)], optionalOf(out));
      }
    }
    // `memory_order.relaxed` (LANG-077, WP-5.4.2): the three orderings an atomic method takes
    // as its optional argument. Like an enum's unit variant each has the type `memory_order`;
    // a name that is not one of the three is E4007, the code an unknown variant is.
    if (object.kind === "named" && object.name === "memory_order" && object.args.length === 0) {
      if (MEMORY_ORDERINGS.has(expr.name)) return object;
      this.report("E4007", expr.span, `\`memory_order\` has no ordering \`${expr.name}\`.`);
      return NEVER;
    }
    // The atomic type (LANG-077, WP-5.4.1): `atomic[T]` has the three methods the reference
    // page names. load() gives the element type, store(v) takes it and gives unit, and
    // fetch_add(n) takes it and gives the old value (02-compiler/ir/atomic_rmw.md). The default
    // ordering is sequentially consistent; the memory_order argument is WP-5.4.2.
    if (object.kind === "named" && object.name === "atomic" && object.args.length === 1) {
      const element = object.args[0];
      if (element !== undefined) {
        if (expr.name === "load") return fnOf([], element);
        if (expr.name === "store") return fnOf([element], UNIT);
        if (expr.name === "fetch_add") return fnOf([element], element);
      }
    }
    this.report(
      "E4019",
      expr.object.span,
      `The value has type \`${renderType(object)}\`, which is not a struct.`,
    );
    return NEVER;
  }

  /** The type of `alias.name` when `alias` is an import alias: the signature the imported
   *  module declares for `name`.
   *
   *  Returns `null` when the object of the `.` is not an import alias, or when the caller
   *  supplied no declaration environment for the module the import names: the member is then an
   *  ordinary member access, which is what a single-module check has always done. An import whose
   *  module could not be loaded (E3005) gives `never`, so one mistake gives one diagnostic, and
   *  an item that is not a function gives `never` too: the import resolver has already reported
   *  an item the module does not export (E3006), and a struct, enum or const reached through an
   *  alias is not typed here (see summary.md). */
  private importMemberType(expr: Member): SType | null {
    if (expr.object.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, expr.object.span);
    if (binding === null) return null;
    if (this.resolution.symbols.symbol(binding.symbol).kind !== "import") return null;
    const env = this.importedEnvOf(expr.object.name);
    if (env === undefined) return null;
    if (env === null) return NEVER;
    const signature = env.fns.get(expr.name);
    if (signature === undefined) return NEVER;
    return signature;
  }

  /** The declaration environment of the module the import alias names, `null` when the module
   *  could not be loaded, or `undefined` when the alias names no import the caller supplied. */
  private importedEnvOf(alias: string): DeclEnv | null | undefined {
    for (const item of this.ast.items) {
      if (item.kind !== "importDecl" || item.alias !== alias) continue;
      return this.importedEnvs.get(stringLiteralValue(item.path));
    }
    return undefined;
  }

  /** `object[index]`: a list takes an `int` and gives its element type, a string an `int` and
   *  gives a string, a map its key type and gives its value type (E4015 for a wrong index type,
   *  E4014 for a value that cannot be indexed). */
  private indexType(expr: Index, ctx: Ctx): SType {
    const object = this.typeOf(expr.object, ctx);
    const index = this.typeOf(expr.index, ctx);
    if (object.kind === "never") return NEVER;
    if (object.kind === "list") {
      this.checkIndexType(index, INT, expr.index.span);
      return object.element;
    }
    if (isString(object)) {
      this.checkIndexType(index, INT, expr.index.span);
      return STRING;
    }
    if (object.kind === "named" && object.name === "map") {
      const key = object.args[0];
      const value = object.args[1];
      if (key !== undefined && value !== undefined) {
        this.checkIndexType(index, key, expr.index.span);
        return value;
      }
    }
    this.report("E4014", expr.object.span, `\`${renderType(object)}\` does not support [ ].`);
    return NEVER;
  }

  private checkIndexType(index: SType, expected: SType, span: Span): void {
    if (index.kind === "never") return;
    const result = unify(index, expected);
    if (!result.ok) this.reportMismatch("E4015", span, index, expected);
  }
}

/** The three orderings the `memory_order` namespace names (LANG-077, WP-5.4.2): relaxed,
 *  acquire_release and seq_cst, the last being the default an omitted argument means. */
const MEMORY_ORDERINGS: ReadonlySet<string> = new Set(["relaxed", "acquire_release", "seq_cst"]);

/** The type of an ordering value, `memory_order` — what `memory_order.relaxed` and its two
 *  siblings have and what the optional ordering argument of an atomic method takes. */
/** True when a field of this type is a plain scalar that cannot carry a borrow out of a call:
 *  `int`, `float`, `bool` or `unit`. Every other type — `string`, `bytes`, a struct (including
 *  `buffer` and `buffer_view`), a list, a tuple, an optional, a union, a `fn` — can, so a read
 *  of such a field counts as an escape in `fieldReadType` (WP-4.5.3). */
function isScalarFieldType(type: SType): boolean {
  const resolved = resolve(type, EMPTY_SUBSTITUTION);
  if (resolved.kind === "never") return true;
  if (resolved.kind !== "prim") return false;
  return resolved.name === "int" || resolved.name === "float" || resolved.name === "bool" || resolved.name === "unit";
}

const MEMORY_ORDER: SType = named("memory_order", []);

/** The element type of `atomic[T]` (LANG-077, WP-5.4.1), or `null` for any other type. An
 *  atomic is initialised from a plain value of its element type — `let counter: atomic[int] = 0`
 *  is the Syntax line of atomic.md — so the initialiser unifies with T, not with `atomic[T]`. */
function atomicElement(type: SType): SType | null {
  if (type.kind !== "named" || type.name !== "atomic" || type.args.length !== 1) return null;
  return type.args[0] ?? null;
}

/** The one rule of WP-4.5.3: an argument of type `buffer_view[U]` is accepted where the
 *  parameter is the owned `buffer[T]` when `U` unifies with `T` ("Kernels accept views as well
 *  as owned buffers" — "matmul runs on a view").
 *
 *  Returns the substitution after the element unification when the rule applies and the elements
 *  unify, and `null` otherwise — the caller then runs the ordinary `unify`, which reports E4004
 *  with the existing wording and the outer types ("Found `buffer_view[float]`, expected
 *  `buffer[int]`."). Pure: no state, no diagnostic; the same types and substitution give the
 *  same answer. */
function unifyBufferViewArgument(
  found: SType,
  expected: SType,
  substitution: Substitution,
): Substitution | null {
  const argument = resolve(found, substitution);
  const parameter = resolve(expected, substitution);
  if (argument.kind !== "named" || argument.name !== "buffer_view" || argument.args.length !== 1) {
    return null;
  }
  if (parameter.kind !== "named" || parameter.name !== "buffer" || parameter.args.length !== 1) {
    return null;
  }
  const element = argument.args[0];
  const wanted = parameter.args[0];
  if (element === undefined || wanted === undefined) return null;
  const result = unify(element, wanted, substitution);
  return result.ok ? result.substitution : null;
}

/** Strip the `group` nodes the AST keeps for parentheses. */
function ungroupExpr(expr: Expr): Expr {
  let current = expr;
  while (current.kind === "group") current = current.expression;
  return current;
}

/** True when the name `name` appears anywhere in `node` other than as the base of a member
 *  access or an index — the positions that read the value without moving it. A returned value, an
 *  assignment, an argument of another call, an element of a literal and a field of a struct
 *  constructor all count as an escape. The walk is generic over the AST node's fields and is
 *  conservative: a shadowing binding of the same name is counted too.
 *
 *  `isFieldRead` says whether a `member` node on the parameter is a plain data-field read;
 *  a member that is not (a method value, `let f = w.leak`) escapes, and so does a closure or
 *  a nested function that names the parameter: the closure converter captures the binding by
 *  value into an environment struct, so the borrow outlives the call. */
function escapesByName(
  node: unknown,
  name: string,
  asBase: boolean,
  isFieldRead: (member: unknown) => boolean,
): boolean {
  if (Array.isArray(node)) {
    return node.some((child) => escapesByName(child, name, false, isFieldRead));
  }
  if (node === null || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  if (record["kind"] === "ident" && record["name"] === name) return !asBase;
  const kind = record["kind"];
  if ((kind === "lambda" || kind === "fnDecl") && namesIdent(node, name)) return true;
  for (const [key, value] of Object.entries(record)) {
    // A member or index on the parameter is a read only while nothing writes through it or
    // calls a method on it: the target of an assignment and the callee of a call escape.
    if (kind === "assign" && key === "target" && isBaseOfName(value, name)) return true;
    if (kind === "call" && key === "callee" && isBaseOfName(value, name)) return true;
    // A member on the parameter is a read only when it is a data-field read: a method value
    // carries the receiver out of the call as an owned value.
    if (kind === "member" && key === "object" && isBaseOfName(value, name) && !isFieldRead(node)) {
      return true;
    }
    const childBase = (kind === "member" || kind === "index") && key === "object";
    if (escapesByName(value, name, childBase, isFieldRead)) return true;
  }
  return false;
}

/** True when the identifier `name` appears anywhere in `node`. */
function namesIdent(node: unknown, name: string): boolean {
  if (Array.isArray(node)) return node.some((child) => namesIdent(child, name));
  if (node === null || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  if (record["kind"] === "ident" && record["name"] === name) return true;
  return Object.values(record).some((value) => namesIdent(value, name));
}

/** True when `node` is the identifier `name` itself, or a member or index chain whose base is
 *  `name` (`w.size`, `w[i]`, `w.a.b`). */
function isBaseOfName(node: unknown, name: string): boolean {
  if (node === null || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  const kind = record["kind"];
  if (kind === "ident") return record["name"] === name;
  if (kind === "member" || kind === "index") return isBaseOfName(record["object"], name);
  if (kind === "group") return isBaseOfName(record["expression"], name);
  return false;
}

/** Check the expressions of a resolved file (PASS-010).
 *
 * `ast` is the file and `resolution` the result of PASS-006 over it (`resolveNames`): the
 * bindings in `resolution` are what tells the checker which symbol an identifier names. Pass
 * `resolution.ast` as `ast`; a different tree would have no bindings.
 *
 * The result is the typed view plus the diagnostics. The pass reports a diagnostic and gives
 * the expression the type `never`, so one mistake gives one message instead of a cascade.
 */
export function checkExpressions(
  ast: SourceFile,
  resolution: ResolveResult,
  options: CheckOptions = {},
): TypeCheckResult {
  return new Checker(ast, resolution, createVarSupply(), options).run();
}

/** The whole front end plus the expression check, for a source text: lex, parse, lower, resolve
 *  names, then check. The convenience entry point for a caller that has a file rather than an
 *  AST; `frontendDiagnostics` holds what the earlier passes reported, so the caller can see
 *  whether the tree it got is sound. */
export function typeCheckSource(source: string, options: ResolveOptions = {}): SourceCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = resolveNames(lowered.ast, options);
  const frontendDiagnostics: Diagnostic[] = [
    ...lexed.diagnostics,
    ...parsed.diagnostics,
    ...lowered.diagnostics,
    ...resolution.diagnostics,
  ];
  const syntaxBroken = frontendDiagnostics.some(
    (diagnostic) => diagnostic.severity === "error",
  );
  const result = checkExpressions(resolution.ast, resolution, { recoveryTree: syntaxBroken });
  return {
    ...result,
    resolution,
    frontendDiagnostics,
  };
}
