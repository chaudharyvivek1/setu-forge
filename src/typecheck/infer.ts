/** Setu compiler — type inference for `let` bindings and closures (WP-013, PASS-010, LANG-016).
 *
 * WP-011 types the expressions of a file and WP-012 checks its declarations. This pass answers
 * the two questions those two leave open, because both need a *context* rather than a single
 * node:
 *
 *   - **`let` without an annotation** — `let x = 10` (LANG-031) takes the type of its
 *     initialiser. LANG-016 is explicit that inference is local to a function body and that
 *     "function signatures are always written out in full": the binding is therefore **fixed**
 *     (monomorphic) to the initialiser's type and is never generalised into a type scheme — a
 *     `let` is not a `let`-polymorphic binding here. A binding whose type the initialiser does
 *     not determine (`let f = fn(x) x`) is E4012.
 *   - **a lambda / closure** — `fn (params) body` (LANG-056). A parameter's type comes from its
 *     annotation when it has one, and otherwise from the **context** the lambda is written in:
 *     the annotation of the `let` that binds it, the parameter type of the call it is passed to,
 *     the declared return type of the function it is returned from, the value of an assignment,
 *     or the type the left side of a `|>` pipes into it. A parameter with neither an annotation
 *     nor a context is E4012. The **return type** is inferred from the body — the body's type,
 *     unified with the context's expected result type. The **captures** are the names of the
 *     enclosing function's locals and parameters that the body reads; each is typed with the
 *     type of the binding it names (LANG-056: "a closure captures its environment by value").
 *
 * How it runs
 *   The expression checker (`check.ts`) already gives every expression node a type; that view
 *   is this pass's input, so the pass never re-types an expression and never disagrees with
 *   WP-011 about one. What it adds is the context: it walks the file a second time carrying the
 *   type each position expects, refines the type of every lambda and every `let` binding it
 *   meets, and records the refinement in its own typed view (the expression checker's entries,
 *   with the refined ones on top). `inferLetTypes(ast, resolution)` is the pass;
 *   `checkExpressionsWithInference(ast, resolution)` runs WP-011 and then this pass and merges
 *   the two; `typeCheckInferredSource(source)` runs the front end and both over a source text.
 *
 * Diagnostics (records verbatim from docs/setu-plan/02-compiler/diagnostics/)
 *   E4012  Cannot infer type — a `let` with no annotation whose initialiser does not determine
 *          its type, and a lambda parameter with neither an annotation nor a context type. No
 *          new code is added by this work package: the records are the plan's, and every code
 *          this pass reports is already in `diagnostics.ts`.
 *   E4001  Type mismatch in let binding — a lambda that does not fit the annotation of the
 *          `let` that binds it.
 *   E4003  Type mismatch in return — a lambda that does not fit the declared return type of the
 *          function returning it.
 *   E4004  Type mismatch in argument — a lambda that does not fit the parameter of the call it
 *          is passed to (and the function a `|>` pipes into).
 *   E4002  Type mismatch in assignment — a lambda assigned to a binding of another type.
 *   The expression checker reports the same mismatches for the same positions; the merge in
 *   `checkExpressionsWithInference` keeps one diagnostic per code and span, so a reader sees
 *   one message per mistake (PASS-010: a diagnostic carries a stable code, a cause and a fix).
 *
 * What is not in this work package: generalisation (LANG-016 rules it out — a signature is
 * written out, so a `let` binding is monomorphic), inference that crosses a function boundary,
 * a lambda body whose last statement is a `return` (the body's type is the block's value type,
 * as in WP-011), and flow analysis. See summary.md for the list.
 *
 * The pass is a pure function of its input: the same AST and resolution give the same view, the
 * same inference facts and the same diagnostics in the same order.
 *
 * Plan: PASS-010 (type checker), LANG-016 (local type inference), LANG-031 (immutable let),
 * LANG-032 (mutable bindings), LANG-056 (closures), LANG-061 (higher-order functions),
 * E4012, E4001, E4002, E4003, E4004, PROC-017 (diagnostic message style), WP-013.
 */

import type {
  Assign,
  Block,
  Call,
  Expr,
  FnDecl,
  IfExpr,
  IfLetExpr,
  Item,
  Lambda,
  LetStmt,
  MatchExpr,
  Param,
  Pipe,
  SourceFile,
  Stmt,
  TaskDecl,
} from "../frontend/ast.js";
import { lower, walkAst } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import {
  bindingAt,
  resolveNames,
  spanKey,
  type ResolveOptions,
  type ResolveResult,
} from "../frontend/name-resolution.js";
import { parse } from "../frontend/parser.js";
import type { SymbolId } from "../frontend/symbols.js";
import type { Span } from "../frontend/token.js";
import {
  UNIT,
  createVarSupply,
  fnOf,
  freeVars,
  freshVar,
  renderType,
  substitute,
  type FunctionType,
  type Type as SType,
  type VarSupply,
} from "../types/types.js";
import { unify } from "../types/unify.js";
import { checkExpressions, type SourceCheckResult, type TypeCheckResult } from "./check.js";
import {
  compareTypeCheckDiagnostics,
  typeCheckDiagnostic,
  type TypeCheckDiagnostic,
  type TypeCheckDiagnosticCode,
} from "./diagnostics.js";
import { buildDeclEnv, typeFromAst, type DeclEnv } from "./env.js";
import { makeTypedView, type TypedEntry, type TypedView } from "./view.js";

/** One name a closure captures: the name it reads, the symbol that name is bound to, and the
 *  type of that binding — which is the type the capture has inside the closure body. */
export interface Capture {
  readonly name: string;
  readonly symbol: SymbolId;
  readonly type: SType;
}

/** What the pass inferred for one `let` binding. `annotated` says the binding wrote its type
 *  out; an unannotated binding's `type` is the type of its initialiser (LANG-016). */
export interface InferredLet {
  readonly span: Span;
  readonly name: string;
  readonly mutable: boolean;
  /** The symbol the binding declares, or `null` when the resolution left the name unbound. */
  readonly symbol: SymbolId | null;
  readonly annotated: boolean;
  readonly type: SType;
}

/** What the pass inferred for one lambda: its function type, the type of each parameter, the
 *  inferred return type, and the captures of its body. */
export interface InferredLambda {
  readonly span: Span;
  readonly type: FunctionType;
  readonly paramTypes: readonly SType[];
  readonly returnType: SType;
  readonly captures: readonly Capture[];
}

/** The result of the inference pass over one file.
 *
 *   - `types` is the typed view of the file with the inferred `let` and lambda types on top of
 *     the expression checker's entries;
 *   - `symbolTypes` is the expression checker's symbol table with the inferred binding and
 *     parameter types applied;
 *   - `lets` and `lambdas` are the inference facts themselves, in source order;
 *   - `diagnostics` are the diagnostics this pass adds, sorted.
 */
export interface InferResult {
  readonly types: TypedView;
  readonly symbolTypes: ReadonlyMap<SymbolId, SType>;
  readonly diagnostics: readonly TypeCheckDiagnostic[];
  readonly lets: readonly InferredLet[];
  readonly lambdas: readonly InferredLambda[];
}

/** The result of the expression check plus the inference pass, over one AST. */
export interface InferredCheckResult extends TypeCheckResult {
  readonly inference: InferResult;
}

/** The result of the whole front end plus the expression check and the inference pass, for a
 *  source text. */
export interface InferredSourceCheckResult extends SourceCheckResult {
  readonly inference: InferResult;
}

/** The type a position expects of the expression written there, and the diagnostic code to use
 *  when a lambda at that position does not fit it. `null` for a position that expects nothing
 *  in particular. */
interface Expect {
  readonly type: SType;
  readonly code: TypeCheckDiagnosticCode | null;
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

/** True when `inner` lies inside `outer` (the spans are half-open byte ranges). */
function inside(inner: Span, outer: Span): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

/** True when the expression mentions a name the resolution could not bind. Such a name is
 *  already E3001 from PASS-006, so the pass does not report the same mistake again as an
 *  inference failure. */
function hasUnboundIdent(expr: Expr, resolution: ResolveResult): boolean {
  let found = false;
  walkAst(expr, (node) => {
    if (node.kind !== "ident" || found) return;
    if (bindingAt(resolution, node.span) === null) found = true;
  });
  return found;
}

/** A variable supply that starts after every type variable the expression check used, so a
 *  variable this pass mints can never collide with one of WP-011's. */
function supplyAfter(base: TypeCheckResult): VarSupply {
  let next = 0;
  const note = (type: SType): void => {
    for (const id of freeVars(type)) if (id >= next) next = id + 1;
  };
  for (const entry of base.types.entries) note(entry.type);
  for (const type of base.symbolTypes.values()) note(type);
  return createVarSupply(next);
}

/** The type of a node as the expression checker recorded it, or a fresh variable when it
 *  recorded none (the node is then unconstrained rather than wrongly typed as `never`). */
function baseTypeAt(base: TypeCheckResult, supply: VarSupply, node: { readonly span: Span }): SType {
  return base.types.typeAtSpan(node.span) ?? freshVar(supply, null);
}

/** Merge the two passes' diagnostics: sorted the way either pass sorts its own, and one
 *  diagnostic per code and span — the expression checker's wording wins when both reported the
 *  same mismatch at the same place. */
function mergeDiagnostics(
  first: readonly TypeCheckDiagnostic[],
  second: readonly TypeCheckDiagnostic[],
): readonly TypeCheckDiagnostic[] {
  const seen = new Set<string>();
  const out: TypeCheckDiagnostic[] = [];
  for (const diagnostic of [...first, ...second]) {
    const key = `${diagnostic.code}@${diagnostic.span.start}:${diagnostic.span.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out.sort(compareTypeCheckDiagnostics);
}

/** The inference pass of one file. One instance per call; it holds the maps it fills. */
class Inferencer {
  private readonly env: DeclEnv;
  private readonly symbolTypes: Map<SymbolId, SType>;
  private readonly entries: TypedEntry[];
  private readonly refined = new Map<string, SType>();
  private readonly diagnostics: TypeCheckDiagnostic[] = [];
  private readonly lets: InferredLet[] = [];
  private readonly lambdas: InferredLambda[] = [];
  private readonly supply: VarSupply;

  constructor(
    private readonly ast: SourceFile,
    private readonly resolution: ResolveResult,
    private readonly base: TypeCheckResult,
  ) {
    this.supply = supplyAfter(base);
    this.env = buildDeclEnv(ast, this.supply);
    this.symbolTypes = new Map(base.symbolTypes);
    this.entries = [...base.types.entries];
  }

  /** Run the pass: walk the file, then sort what it reported. */
  run(): InferResult {
    this.visitItems();
    this.diagnostics.sort(compareTypeCheckDiagnostics);
    const byStart = (a: { readonly span: Span }, b: { readonly span: Span }): number =>
      a.span.start - b.span.start;
    return {
      types: makeTypedView(this.entries),
      symbolTypes: new Map(this.symbolTypes),
      diagnostics: this.diagnostics,
      lets: [...this.lets].sort(byStart),
      lambdas: [...this.lambdas].sort(byStart),
    };
  }

  // ---- bookkeeping ---------------------------------------------------------------------------

  /** The type of a node: this pass's refinement of it when it made one, else the expression
   *  checker's. */
  private typeOf(node: { readonly span: Span }): SType {
    const refined = this.refined.get(spanKey(node.span));
    if (refined !== undefined) return refined;
    return baseTypeAt(this.base, this.supply, node);
  }

  /** Record a refined type for a node. It is appended after the expression checker's entries, so
   *  it wins for that span in the merged view. */
  private refine(node: { readonly span: Span; readonly kind: TypedEntry["kind"] }, type: SType): void {
    this.refined.set(spanKey(node.span), type);
    this.entries.push({ span: node.span, kind: node.kind, type });
  }

  private report(code: TypeCheckDiagnosticCode, span: Span, detail: string): void {
    this.diagnostics.push(typeCheckDiagnostic(code, span, detail));
  }

  /** True when this pass reported an E4012 since the diagnostics list had `mark` entries. */
  private reportedUninferableSince(mark: number): boolean {
    return this.diagnostics
      .slice(mark)
      .some((diagnostic) => diagnostic.code === "E4012");
  }

  // ---- the walk ------------------------------------------------------------------------------

  private visitItems(): void {
    for (const item of this.ast.items) this.visitItem(item);
  }

  private visitItem(item: Item): void {
    switch (item.kind) {
      case "fnDecl":
        this.visitFn(item);
        return;
      case "implDecl":
        for (const method of item.methods) this.visitFn(method);
        return;
      case "agentDecl":
        for (const member of item.items) {
          if (member.kind === "fnDecl" || member.kind === "taskDecl") this.visitFn(member);
        }
        return;
      case "constDecl":
        // A `const` has no annotation either: its type is the initialiser's (LANG-033).
        this.visitExpr(item.value, null);
        return;
      case "macroDecl":
        this.visitBlock(item.body, null, null);
        return;
      default:
        if (isStmt(item)) this.visitStmt(item, null);
        return;
    }
  }

  /** Walk a function body: a `return` inside it is expected to have the declared return type,
   *  and a lambda it returns gets that type as its context. */
  private visitFn(decl: FnDecl | TaskDecl): void {
    const signature = this.typeOf(decl);
    const returnType = signature.kind === "fn" ? signature.result : null;
    this.visitBlock(decl.body, returnType, null);
  }

  private visitBlock(block: Block, returnType: SType | null, valueExpect: Expect | null): void {
    for (const stmt of block.statements) this.visitStmt(stmt, returnType);
    if (block.value !== null) this.visitExpr(block.value, valueExpect);
  }

  private visitStmt(stmt: Stmt, returnType: SType | null): void {
    switch (stmt.kind) {
      case "letStmt":
        this.visitLet(stmt);
        return;
      case "exprStmt":
        this.visitExpr(stmt.expression, null);
        return;
      case "ifStmt":
        this.visitExpr(stmt.condition, null);
        this.visitBlock(stmt.then, returnType, null);
        if (stmt.else !== null) {
          if (stmt.else.kind === "ifStmt") this.visitStmt(stmt.else, returnType);
          else this.visitBlock(stmt.else, returnType, null);
        }
        return;
      case "forStmt":
        this.visitExpr(stmt.iterable, null);
        this.visitBlock(stmt.body, returnType, null);
        return;
      case "whileStmt":
        this.visitExpr(stmt.condition, null);
        this.visitBlock(stmt.body, returnType, null);
        return;
      case "returnStmt":
        if (stmt.value !== null) {
          this.visitExpr(
            stmt.value,
            returnType === null ? null : { type: returnType, code: "E4003" },
          );
        }
        return;
      case "tryStmt":
        this.visitBlock(stmt.body, returnType, null);
        for (const clause of stmt.catches) this.visitBlock(clause.body, returnType, null);
        return;
      case "throwStmt":
        this.visitExpr(stmt.value, null);
        return;
      case "deferStmt":
        if (stmt.body.kind === "block") this.visitBlock(stmt.body, returnType, null);
        else this.visitStmt(stmt.body, returnType);
        return;
      case "guardStmt":
        this.visitExpr(stmt.condition, null);
        this.visitBlock(stmt.body, returnType, null);
        return;
      case "breakStmt":
      case "continueStmt":
        // Neither holds an expression, so there is nothing to infer (LANG-048).
        return;
      case "block":
        this.visitBlock(stmt, returnType, null);
        return;
    }
  }

  /** `let name [: T] [= init]`: the initialiser's type is the binding's type when the binding
   *  writes no annotation (LANG-016), and the binding is fixed to it — never generalised. */
  private visitLet(stmt: LetStmt): void {
    const annotation = stmt.type === null ? null : typeFromAst(stmt.type, this.env);
    const mark = this.diagnostics.length;
    let binding: SType;
    if (stmt.initializer !== null) {
      this.visitExpr(stmt.initializer, annotation === null ? null : { type: annotation, code: "E4001" });
      const initial = this.typeOf(stmt.initializer);
      if (annotation === null) {
        binding = initial;
        // The initialiser did not determine the type: `let f = fn(x) x` and friends. One
        // message per mistake — when the lambda parameter inside already said E4012, or the
        // initialiser names something the resolution could not bind (E3001), this says nothing.
        if (
          freeVars(binding).length > 0 &&
          !this.reportedUninferableSince(mark) &&
          !hasUnboundIdent(stmt.initializer, this.resolution)
        ) {
          this.report(
            "E4012",
            stmt.span,
            `\`${stmt.name}\` has no annotation and its initialiser has no determined type.`,
          );
        }
      } else {
        binding = annotation;
      }
    } else if (annotation !== null) {
      binding = annotation;
    } else {
      this.report("E4012", stmt.span, `\`${stmt.name}\` has no initialiser and no type annotation.`);
      binding = freshVar(this.supply, stmt.name);
    }
    const symbol = bindingAt(this.resolution, stmt.span)?.symbol ?? null;
    if (symbol !== null) this.symbolTypes.set(symbol, binding);
    this.refine(stmt, binding);
    this.lets.push({
      span: stmt.span,
      name: stmt.name,
      mutable: stmt.mutable,
      symbol,
      annotated: annotation !== null,
      type: binding,
    });
  }

  /** Walk an expression, carrying the type its position expects. The expected type is what a
   *  lambda written here reads its parameter types from. */
  private visitExpr(expr: Expr, expect: Expect | null): void {
    switch (expr.kind) {
      case "literal":
      case "ident":
        return;
      case "group":
        this.visitExpr(expr.expression, expect);
        return;
      case "lambda":
        this.visitLambda(expr, expect);
        return;
      case "call":
        this.visitCall(expr);
        return;
      case "binary":
        this.visitExpr(expr.left, null);
        this.visitExpr(expr.right, null);
        return;
      case "unary":
        this.visitExpr(expr.operand, null);
        return;
      case "ifExpr":
        this.visitIfExpr(expr, expect);
        return;
      case "ifLetExpr":
        this.visitIfLetExpr(expr, expect);
        return;
      case "tryExpr":
        this.visitExpr(expr.operand, null);
        return;
      case "matchExpr":
        this.visitMatchExpr(expr, expect);
        return;
      case "pipe":
        this.visitPipe(expr);
        return;
      case "assign":
        this.visitAssign(expr);
        return;
      case "member":
        this.visitExpr(expr.object, null);
        return;
      case "index":
        this.visitExpr(expr.object, null);
        this.visitExpr(expr.index, null);
        return;
    }
  }

  /** `if c { .. } else { .. }` as a value: each branch is expected to have the type the whole
   *  expression is expected to have. */
  private visitIfExpr(expr: IfExpr, expect: Expect | null): void {
    this.visitExpr(expr.condition, null);
    this.visitBlock(expr.then, null, expect);
    if (expr.else.kind === "ifExpr") this.visitIfExpr(expr.else, expect);
    else this.visitBlock(expr.else, null, expect);
  }

  /** `if let pat = value { then } [else ...]`: the branches are walked the way `if`'s are. The
   *  `then` branch is a value only when an `else` branch is written — without one the `if let`
   *  is a statement and its block expects nothing. */
  private visitIfLetExpr(expr: IfLetExpr, expect: Expect | null): void {
    this.visitExpr(expr.value, null);
    this.visitBlock(expr.then, null, expr.else === null ? null : expect);
    if (expr.else === null) return;
    if (expr.else.kind === "ifLetExpr") this.visitIfLetExpr(expr.else, expect);
    else if (expr.else.kind === "ifExpr") this.visitIfExpr(expr.else, expect);
    else this.visitBlock(expr.else, null, expect);
  }

  private visitMatchExpr(expr: MatchExpr, expect: Expect | null): void {
    this.visitExpr(expr.subject, null);
    for (const arm of expr.arms) this.visitExpr(arm.body, expect);
  }

  /** A call: an argument is expected to have the type of the parameter it fills, so a lambda
   *  passed to a function takes its parameter types from the callee's signature. */
  private visitCall(call: Call): void {
    this.visitExpr(call.callee, null);
    const calleeType = this.typeOf(call.callee);
    const fnType = calleeType.kind === "fn" ? calleeType : null;
    const names = this.paramNamesOf(call.callee);
    for (const [index, arg] of call.args.entries()) {
      let target = index;
      if (arg.name !== null) {
        const found = names === null ? -1 : names.indexOf(arg.name);
        target = found;
      }
      const paramType = fnType === null || target < 0 ? undefined : fnType.params[target];
      this.visitExpr(arg.value, paramType === undefined ? null : { type: paramType, code: "E4004" });
    }
  }

  /** The parameter names of the function a callee names, or `null` when the callee is not a
   *  plain name of a declared function (the same rule `check.ts` uses for named arguments). */
  private paramNamesOf(callee: Expr): readonly string[] | null {
    if (callee.kind !== "ident") return null;
    const binding = bindingAt(this.resolution, callee.span);
    if (binding === null) return null;
    const symbol = this.resolution.symbols.symbol(binding.symbol);
    if (symbol.kind !== "fn" && symbol.kind !== "task") return null;
    return this.env.paramNames.get(symbol.name) ?? null;
  }

  /** `left |> right`: the right side is expected to take the left value as its one argument, so
   *  a lambda on the right takes its parameter type from the left side. */
  private visitPipe(expr: Pipe): void {
    this.visitExpr(expr.left, null);
    if (expr.right.kind === "lambda") {
      const leftType = this.typeOf(expr.left);
      this.visitExpr(expr.right, {
        type: fnOf([leftType], freshVar(this.supply, null)),
        code: "E4004",
      });
      return;
    }
    this.visitExpr(expr.right, null);
  }

  /** `target = value`: the value is expected to have the type of the binding it is assigned to. */
  private visitAssign(expr: Assign): void {
    this.visitExpr(expr.target, null);
    let expect: Expect | null = null;
    if (expr.target.kind === "ident") {
      const binding = bindingAt(this.resolution, expr.target.span);
      const type = binding === null ? undefined : this.symbolTypes.get(binding.symbol);
      if (type !== undefined) expect = { type, code: "E4002" };
    }
    this.visitExpr(expr.value, expect);
  }

  // ---- lambdas -------------------------------------------------------------------------------

  /** `fn (params) body` (LANG-056).
   *
   *  The parameters take their types from their annotations or from the context, the return type
   *  is the body's type unified with the context's expected result, and the captures are the
   *  enclosing bindings the body reads. A lambda that does not fit the type its position
   *  expects is reported with that position's code, in the family's wording (what you have
   *  first, what the position wants second). */
  private visitLambda(lambda: Lambda, expect: Expect | null): void {
    const expected = expect !== null && expect.type.kind === "fn" ? expect.type : null;

    const paramTypes: SType[] = [];
    for (const [index, param] of lambda.params.entries()) {
      paramTypes.push(this.paramType(param, index, expected));
    }
    for (const [index, param] of lambda.params.entries()) {
      const type = paramTypes[index];
      if (type === undefined) continue;
      this.bindParam(param, type);
    }

    // Walk the body before typing the lambda, so a nested lambda's refined type is what the
    // outer lambda's return type is computed from.
    const bodyExpect: Expect | null =
      expected === null || expect === null ? null : { type: expected.result, code: expect.code };
    if (lambda.body.kind === "block") this.visitBlock(lambda.body, null, bodyExpect);
    else this.visitExpr(lambda.body, bodyExpect);

    const bodyType = this.bodyType(lambda);
    const own = fnOf(paramTypes, bodyType);
    let type: FunctionType = own;
    if (expected !== null && expect !== null) {
      const result = unify(own, expected);
      if (result.ok) {
        const resolved = substitute(own, result.substitution);
        if (resolved.kind === "fn") type = resolved;
      } else if (expect.code !== null) {
        this.report(
          expect.code,
          lambda.span,
          `Found \`${renderType(own)}\`, expected \`${renderType(expected)}\`.`,
        );
      }
    }

    for (const [index, param] of lambda.params.entries()) {
      const resolved = type.params[index];
      if (resolved === undefined) continue;
      this.bindParam(param, resolved);
    }
    this.refine(lambda, type);
    this.refine(lambda.body, type.result);
    this.lambdas.push({
      span: lambda.span,
      type,
      paramTypes: type.params,
      returnType: type.result,
      captures: this.capturesOf(lambda),
    });
  }

  /** The type of one lambda parameter: its annotation, else the type the context gives that
   *  position, else an undetermined variable — reported as E4012 when the context gave nothing
   *  at all (a context that gives the position nothing because it has too few parameters is the
   *  arity mismatch, which the lambda-level check reports). */
  private paramType(param: Param, index: number, expected: FunctionType | null): SType {
    if (param.type !== null) return typeFromAst(param.type, this.env);
    if (expected !== null) {
      const fromContext = expected.params[index];
      if (fromContext !== undefined) return fromContext;
      return freshVar(this.supply, param.name);
    }
    this.report(
      "E4012",
      param.span,
      `Parameter \`${param.name}\` has no annotation and no expected type.`,
    );
    return freshVar(this.supply, param.name);
  }

  /** The type of a lambda's body: the body expression's type, or the type of the value a block
   *  body ends in (`unit` when it has none, as in WP-011). */
  private bodyType(lambda: Lambda): SType {
    if (lambda.body.kind !== "block") return this.typeOf(lambda.body);
    if (lambda.body.value === null) return UNIT;
    return this.typeOf(lambda.body.value);
  }

  /** Bind a lambda parameter's type: in the typed view, and on the symbol the name declares. */
  private bindParam(param: Param, type: SType): void {
    const binding = bindingAt(this.resolution, param.span);
    if (binding !== null) this.symbolTypes.set(binding.symbol, type);
    this.refine(param, type);
  }

  /** The names a lambda's body reads from outside it (LANG-056: a closure captures its
   *  environment by value). A capture is an identifier whose symbol is a local or a parameter of
   *  an enclosing function, declared outside the lambda: a module-level function, a type or a
   *  prelude item is a name the file can reach anyway, not a capture. The capture's type is the
   *  type of the binding it names. */
  private capturesOf(lambda: Lambda): readonly Capture[] {
    const captures: Capture[] = [];
    const seen = new Set<SymbolId>();
    walkAst(lambda.body, (node) => {
      if (node.kind !== "ident") return;
      const binding = bindingAt(this.resolution, node.span);
      if (binding === null || seen.has(binding.symbol)) return;
      const symbol = this.resolution.symbols.symbol(binding.symbol);
      if (symbol.kind !== "local" && symbol.kind !== "param") return;
      if (inside(symbol.declaration, lambda.span)) return;
      seen.add(binding.symbol);
      const type = this.symbolTypes.get(binding.symbol) ?? this.typeOf(node);
      captures.push({ name: symbol.name, symbol: symbol.id, type });
    });
    return captures;
  }
}

// ---- the pass ----------------------------------------------------------------------------------

/** Infer the types of the `let` bindings and the closures of a resolved file (WP-013, PASS-010).
 *
 * `ast` is the file and `resolution` the result of PASS-006 over it (`resolveNames`): pass
 * `resolution.ast` as `ast`, the way the expression and declaration checks do. The pass runs the
 * expression check (WP-011) first and refines its view, so it may be called on its own.
 *
 * The result is the refined typed view, the symbol types, the diagnostics and the inference
 * facts (`lets`, `lambdas`). The pass reports a diagnostic and keeps going: one un-inferable
 * binding does not stop the rest of the file from being inferred.
 */
export function inferLetTypes(ast: SourceFile, resolution: ResolveResult): InferResult {
  return inferWithBase(ast, resolution, checkExpressions(ast, resolution));
}

/** The inference pass over an expression check that has already run. */
function inferWithBase(
  ast: SourceFile,
  resolution: ResolveResult,
  base: TypeCheckResult,
): InferResult {
  return new Inferencer(ast, resolution, base).run();
}

/** Check the expressions of a resolved file and then infer its `let` bindings and closures
 *  (WP-011 and WP-013 over one resolution): the expression check runs first and the inference
 *  pass refines its view.
 *
 * The diagnostics are the expression checker's and the inference pass's merged, one per code and
 * span, sorted the way both passes sort their own; the typed view and the symbol types are the
 * refined ones. `inference` keeps what the inference pass alone produced. */
export function checkExpressionsWithInference(
  ast: SourceFile,
  resolution: ResolveResult,
): InferredCheckResult {
  const base = checkExpressions(ast, resolution);
  const inference = inferWithBase(ast, resolution, base);
  return {
    ast: base.ast,
    types: inference.types,
    symbolTypes: inference.symbolTypes,
    diagnostics: mergeDiagnostics(base.diagnostics, inference.diagnostics),
    inference,
  };
}

/** The whole front end plus the expression check and the inference pass, for a source text: lex,
 *  parse, lower, resolve names, check the expressions, then infer (WP-011, WP-013). The
 *  convenience entry point for a caller that has a file rather than an AST;
 *  `frontendDiagnostics` holds what the passes before the checker reported. */
export function typeCheckInferredSource(
  source: string,
  options: ResolveOptions = {},
): InferredSourceCheckResult {
  const lexed = lex(source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const resolution = resolveNames(lowered.ast, options);
  const checked = checkExpressionsWithInference(resolution.ast, resolution);
  return {
    ...checked,
    resolution,
    frontendDiagnostics: [
      ...lexed.diagnostics,
      ...parsed.diagnostics,
      ...lowered.diagnostics,
      ...resolution.diagnostics,
    ],
  };
}
