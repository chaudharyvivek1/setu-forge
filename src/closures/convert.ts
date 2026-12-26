/** Setu compiler — closure conversion over the HIR (WP-056, PASS-020).
 *
 *     convertClosures(module: HirModule) -> ClosureConversionResult
 *
 * The pass makes every captured variable explicit. A lambda that reads a variable of an
 * enclosing scope becomes a *lifted* function plus an *environment record*:
 *
 *   - the lambda is lifted to a top-level `fn` named `$closureN`, whose first parameter is the
 *     environment `$envN` (a value of the generated struct `$EnvN`), followed by the lambda's own
 *     parameters in source order;
 *   - the environment record is a struct `$EnvN` with one field per captured binding, named
 *     after the binding, declared in the module next to the lifted function;
 *   - every reference to a captured binding inside the lifted body is rewritten to a field read
 *     of the environment (`$envN.x`, an `HirMember` over an `HirIdent`);
 *   - the lambda's own site is replaced by the environment's construction: a call to `$EnvN`
 *     with one named argument per field. A lambda that captures nothing has no environment: it is
 *     lifted to a plain function and its site becomes the reference `$closureN`.
 *
 * What counts as a capture. A name a lambda reads is a capture when it resolves to a binding
 * declared *outside* the lambda but inside the same function — a parameter or a `let` of the
 * enclosing function, or a parameter or `let` of an enclosing lambda. A name that resolves to no
 * binding in that chain (a function, a type, a `const`, an imported name) is a global reference
 * and is left alone: it needs no environment. Shadowing is resolved by binding identity, not by
 * name, so an inner `let x` never makes the outer `x` a capture.
 *
 * Nested closures. The pass analyses bottom-up: an inner lambda's captures are the names it needs
 * from the scope around it, and those names are added to the outer lambda's own free names. An
 * outer lambda therefore captures, and forwards, whatever an inner lambda needs from further out;
 * at the inner lambda's site the outer body supplies each field from its own local or from its
 * own environment. One lambda's environment holds exactly the bindings it captures, never the
 * ones an inner lambda takes from it.
 *
 * Mutable captures. A binding declared `mut` is captured by reference (`byReference: true` on the
 * field) and the pass reports W1047, because LANG-056 requires an explicit capture clause for a
 * mutable capture and the HIR carries none: the HIR's lambda node has no capture-clause slot, so
 * the pass cannot tell a declared capture from an undeclared one. The warning is provisional (see
 * "Gaps" below) and does not stop the conversion: the field is still built, and a write through
 * the environment (`$envN.total += d`) is rewritten like any other capture reference.
 *
 * Purity. The pass is a pure function of the module it is given: no module-level state (every run
 * builds its own `Analyzer` and `Converter`), no mutation of the input, no clock and no random
 * name. Generated names are `$`-prefixed, and a `$`-prefixed name is not a legal source
 * identifier (the lexer reports E1016 for it), so a generated name cannot collide with one the
 * programmer wrote. Numbers are assigned in document order (a pre-order walk of the original
 * module: a lambda is numbered before the lambdas inside its body), so the same module always
 * gives the same names, the same declarations in the same order and the same diagnostics. The
 * nodes the rewrite passes through unchanged (types, patterns without a guard, a `struct`, `enum`,
 * `trait` or `type alias` declaration, an import) are shared with the input rather than copied,
 * which is safe because every HIR node is readonly.
 *
 * Shapes the HIR node set does not carry. `HirExpr` has no closure-construction node and
 * `HirField.type` and `HirFunction.returnType` are not nullable, so three things are spelled with
 * the nodes that do exist and are documented here rather than hidden:
 *   - the closure site is an `HirCall` to the environment struct's name with named arguments
 *     (`$Env0(x: x, y: y)`), which is this pass's spelling of "build environment record `$Env0`";
 *     for a non-capturing lambda the site is the `HirIdent` `$closure0`;
 *   - an expression-bodied lambda is wrapped in a one-expression `HirBlock`, because `HirFunction`
 *     holds a block;
 *   - a type the source left to inference gets the placeholder type reference `_`
 *     (`INFERRED_TYPE_NAME`): a captured `let` with no annotation, and the lifted function's
 *     return type, which no lambda writes down. The type checker fills both, as it fills the
 *     `null` type slots of the HIR's own optional parts.
 *
 * Gaps. The plan has no diagnostic page for the closure converter's check ("Escaping capture of a
 * mut binding", PASS-020), so the pass takes the next free code of the warning family, W1047,
 * the way `src/hir/lower.ts` took E2903, and reports the capture without deciding escape (the
 * escape analysis is a later pass). It does not add its table to `TABLE_SOURCES` in
 * `tools/check-diagnostic-style.mjs`: that file is not this work package's to edit, so W1047 is
 * not in the generated message catalogue yet. The record below follows the style guide.
 *
 * Plan: WP-056 (closure conversion), PASS-020 (closure converter), LANG-056 (closures),
 * PASS-017 (HIR to SIR, whose input is this pass's output).
 */

import type { Diagnostic, Span } from "../frontend/token.js";
import type {
  HirAgentMember,
  HirBlock,
  HirCatchClause,
  HirConst,
  HirDeclaration,
  HirEffectSet,
  HirExpr,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirImpl,
  HirLambda,
  HirModule,
  HirParam,
  HirPattern,
  HirRawLiteral,
  HirStmt,
  HirStruct,
  HirTask,
  HirType,
  HirTypeRef,
} from "../hir/hir.js";

// ---- the names the pass generates --------------------------------------------------------------

/** The lifted function of closure `index`: `$closure0`, `$closure1`, ... */
export function closureName(index: number): string {
  return `$closure${index}`;
}

/** The environment record type of closure `index`: `$Env0`, `$Env1`, ... */
export function environmentName(index: number): string {
  return `$Env${index}`;
}

/** The environment parameter of closure `index`: `$env0`, `$env1`, ... */
export function environmentParam(index: number): string {
  return `$env${index}`;
}

/** The placeholder type reference for a type the source left to inference. */
export const INFERRED_TYPE_NAME = "_";

/** A type the source did not write: the placeholder `_`, with the given span. */
function inferredType(span: Span): HirTypeRef {
  return { kind: "typeRef", name: INFERRED_TYPE_NAME, args: [], span };
}

/** An empty effect set: a lambda carries no effect annotation. */
function noEffects(span: Span): HirEffectSet {
  return { kind: "effectSet", effects: [], span };
}

/** A name used as an expression. */
function ident(name: string, span: Span): HirExpr {
  return { kind: "ident", name, span };
}

// ---- diagnostics -------------------------------------------------------------------------------

/** The diagnostic codes this pass can report. */
export type ClosureDiagnosticCode = "W1047";

/** A stable diagnostic record: the fields every code of this pass carries. */
export interface ClosureDiagnosticRecord {
  readonly code: ClosureDiagnosticCode;
  readonly severity: "warning";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, one per check. The captured names, when there are any,
 *  are appended to the cause by the report. */
export const CLOSURE_DIAGNOSTIC_RECORDS: Readonly<
  Record<ClosureDiagnosticCode, ClosureDiagnosticRecord>
> = {
  W1047: {
    code: "W1047",
    severity: "warning",
    title: "Closure captures a mutable binding",
    cause:
      "A lambda reads a mut binding declared in an enclosing scope and the source writes no capture clause.",
    fix: "Copy the binding into a fresh let before the lambda.",
  },
};

// ---- the result --------------------------------------------------------------------------------

/** One field of an environment record: a binding the closure captured. */
export interface CapturedBinding {
  /** The name the binding has in the source. */
  readonly name: string;
  /** The field name in the environment record; the same as `name`. */
  readonly field: string;
  /** The declared type, or `null` when the source left it to inference. */
  readonly type: HirType | null;
  /** True when the binding was declared `mut`. */
  readonly mutable: boolean;
  /** True when the record holds the binding itself rather than a copy: a `mut` capture. */
  readonly byReference: boolean;
  /** The span of the binding's declaration. */
  readonly span: Span;
}

/** The environment record of one closure: the struct and its fields. */
export interface ClosureEnvironment {
  /** The record's type name: `$EnvN`. */
  readonly name: string;
  /** The lifted function the record belongs to: `$closureN`. */
  readonly closure: string;
  readonly span: Span;
  readonly fields: readonly CapturedBinding[];
  /** The struct declaration this pass adds to the module. */
  readonly struct: HirStruct;
}

/** One lifted closure: the function, its environment and the closures nested inside it. */
export interface LiftedClosure {
  /** The lifted function's name: `$closureN`. */
  readonly name: string;
  readonly span: Span;
  /** The environment record's type name, or `null` when the lambda captures nothing. */
  readonly environment: string | null;
  /** The environment parameter's name, or `null` when the lambda captures nothing. */
  readonly environmentParam: string | null;
  /** The captured names, in the order they are first read in the lambda's body. */
  readonly captures: readonly string[];
  /** The names of every closure created inside this one's body, at any depth, in document
   *  order. */
  readonly nested: readonly string[];
  /** The lifted function declaration this pass adds to the module. */
  readonly function: HirFunction;
}

/** The result of one closure-conversion run. */
export interface ClosureConversionResult {
  /** The rewritten module: the input's declarations, then one struct per environment, then the
   *  lifted functions, in that order. */
  readonly module: HirModule;
  /** One record per capturing closure, in document order. */
  readonly environments: readonly ClosureEnvironment[];
  /** Every lifted closure, in document order. */
  readonly closures: readonly LiftedClosure[];
  /** The pass's diagnostics, in source order. */
  readonly diagnostics: readonly Diagnostic[];
  /** True when the module held at least one lambda and the pass lifted it. */
  readonly changed: boolean;
}

// ---- scopes ------------------------------------------------------------------------------------

/** One binding the pass knows about: a parameter, a `let`, a pattern binding or a catch name. */
interface Binding {
  readonly name: string;
  readonly mutable: boolean;
  readonly type: HirType | null;
  readonly span: Span;
  /** The depth of the scope that declares the binding. A deeper binding is a nearer one, so a
   *  lambda captures a binding exactly when the binding's depth is less than the lambda's. */
  readonly depth: number;
}

/** A lexical scope: the bindings it declares and the scope around it. */
class Scope {
  readonly depth: number;
  private readonly bindings = new Map<string, Binding>();

  constructor(readonly parent: Scope | null) {
    this.depth = parent === null ? 0 : parent.depth + 1;
  }

  /** Declare one binding in this scope. A second declaration of the same name in the same scope
   *  is the name-resolution pass's error, not this pass's: the first one is kept. */
  declare(name: string, mutable: boolean, type: HirType | null, span: Span): void {
    if (this.bindings.has(name)) return;
    this.bindings.set(name, { name, mutable, type, span, depth: this.depth });
  }

  /** The binding a name resolves to, walking outwards, or `null` when it resolves to no local. */
  lookup(name: string): Binding | null {
    for (let scope: Scope | null = this; scope !== null; scope = scope.parent) {
      const found = scope.bindings.get(name);
      if (found !== undefined) return found;
    }
    return null;
  }
}

/** One name a piece of the module reads, with the binding it resolves to (`null` for a global). */
interface FreeRef {
  readonly name: string;
  readonly binding: Binding | null;
}

/** The names read inside one expression or body, in first-reference order, deduplicated. */
class FreeAcc {
  readonly entries: FreeRef[] = [];
  private readonly bound = new Set<Binding>();
  private readonly globals = new Set<string>();

  add(name: string, binding: Binding | null): void {
    if (binding === null) {
      if (this.globals.has(name)) return;
      this.globals.add(name);
    } else {
      if (this.bound.has(binding)) return;
      this.bound.add(binding);
    }
    this.entries.push({ name, binding });
  }
}

// ---- pass 1: the captures ----------------------------------------------------------------------

/** What the analysis learned about one lambda. */
interface LambdaFacts {
  /** The lambda's number, in document order. */
  readonly index: number;
  /** The bindings it captures, in first-reference order. */
  readonly captures: CapturedBinding[];
  /** The numbers of the closures created inside it. */
  readonly nested: number[];
}

/** A captured binding together with the binding it came from, for forwarding to the enclosing
 *  accumulator. */
interface Captured {
  readonly capture: CapturedBinding;
  readonly binding: Binding;
}

/** Pass 1: walk the module once, in document order, and record the captures of every lambda.
 *
 * The walk keeps the lexical scope of the point it is at, so a name is resolved where it is
 * written. At a lambda it starts a fresh accumulator for the lambda's body, keeps the names that
 * resolve to a binding declared outside the lambda, records them as the lambda's captures, and
 * adds them to the enclosing accumulator: that is how a name an inner lambda needs from further
 * out becomes a capture of every lambda between them. */
class Analyzer {
  readonly facts = new Map<HirLambda, LambdaFacts>();
  readonly order: HirLambda[] = [];
  readonly diagnostics: Diagnostic[] = [];
  private readonly factList: LambdaFacts[] = [];
  private readonly open: number[] = [];

  /** Analyse one module. */
  analyzeModule(module: HirModule): void {
    const scope = new Scope(null);
    for (const declaration of module.declarations) this.declaration(declaration, scope);
    this.block(module.init, scope, new FreeAcc());
  }

  // ---- declarations ----

  private declaration(node: HirDeclaration, scope: Scope): void {
    switch (node.kind) {
      case "function":
        this.functionDecl(node, scope);
        return;
      case "const":
        this.constDecl(node, scope);
        return;
      case "agent":
        for (const member of node.items) this.agentMember(member, scope);
        return;
      case "impl":
        for (const method of node.methods) this.functionDecl(method, scope);
        return;
      case "struct":
      case "enum":
      case "trait":
      case "typeAlias":
        return;
    }
  }

  private agentMember(node: HirAgentMember, scope: Scope): void {
    if (node.kind === "function") this.functionDecl(node, scope);
    else if (node.kind === "task") this.taskDecl(node, scope);
  }

  private constDecl(node: HirConst, scope: Scope): void {
    this.expr(node.value, scope, new FreeAcc());
  }

  private functionDecl(node: HirFunction, scope: Scope): void {
    const inner = new Scope(scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    this.block(node.body, inner, new FreeAcc());
  }

  private taskDecl(node: HirTask, scope: Scope): void {
    const inner = new Scope(scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    this.block(node.body, inner, new FreeAcc());
  }

  // ---- statements ----

  private block(node: HirBlock, scope: Scope, acc: FreeAcc): void {
    const inner = new Scope(scope);
    for (const statement of node.statements) this.stmt(statement, inner, acc);
    if (node.value !== null) this.expr(node.value, inner, acc);
  }

  private stmt(node: HirStmt, scope: Scope, acc: FreeAcc): void {
    switch (node.kind) {
      case "letStmt":
        if (node.initializer !== null) this.expr(node.initializer, scope, acc);
        scope.declare(node.name, node.mutable, node.type, node.span);
        return;
      case "exprStmt":
        this.expr(node.expression, scope, acc);
        return;
      case "ifStmt":
        this.expr(node.condition, scope, acc);
        this.block(node.then, scope, acc);
        if (node.else !== null) {
          if (node.else.kind === "ifStmt") this.stmt(node.else, scope, acc);
          else this.block(node.else, scope, acc);
        }
        return;
      case "forStmt": {
        this.expr(node.iterable, scope, acc);
        const inner = new Scope(scope);
        this.pattern(node.pattern, inner, acc);
        this.block(node.body, inner, acc);
        return;
      }
      case "whileStmt":
        this.expr(node.condition, scope, acc);
        this.block(node.body, scope, acc);
        return;
      case "returnStmt":
        if (node.value !== null) this.expr(node.value, scope, acc);
        return;
      case "tryStmt":
        this.block(node.body, scope, acc);
        for (const clause of node.catches) this.catchClause(clause, scope, acc);
        return;
      case "throwStmt":
        this.expr(node.value, scope, acc);
        return;
      case "deferStmt":
        this.block(node.body, scope, acc);
        return;
      case "guardStmt":
        this.expr(node.condition, scope, acc);
        this.block(node.body, scope, acc);
        return;
      case "breakStmt":
      case "continueStmt":
        // No expression, so no free variable to collect (GAP-17). A label (LANG-049) is a name
        // of a loop, not a variable, so it is not a free variable either.
        return;
      case "block":
        this.block(node, scope, acc);
        return;
    }
  }

  private catchClause(node: HirCatchClause, scope: Scope, acc: FreeAcc): void {
    const inner = new Scope(scope);
    if (node.name !== null) inner.declare(node.name, false, null, node.span);
    this.block(node.body, inner, acc);
  }

  // ---- patterns ----

  private pattern(node: HirPattern, scope: Scope, acc: FreeAcc): void {
    switch (node.kind) {
      case "wildcardPat":
      case "literalPat":
      case "enumPat":
        return;
      case "identPat":
        scope.declare(node.name, false, null, node.span);
        return;
      case "structPat":
        for (const field of node.fields) {
          if (field.pattern === null) scope.declare(field.name, false, null, field.span);
          else this.pattern(field.pattern, scope, acc);
        }
        return;
      case "tuplePat":
      case "listPat":
        for (const element of node.elements) this.pattern(element, scope, acc);
        return;
      case "orPat":
        this.pattern(node.left, scope, acc);
        this.pattern(node.right, scope, acc);
        return;
      case "atPat":
        scope.declare(node.name, false, null, node.span);
        this.pattern(node.pattern, scope, acc);
        return;
      case "guardPat":
        this.pattern(node.pattern, scope, acc);
        this.expr(node.guard, scope, acc);
        return;
    }
  }

  // ---- expressions ----

  private expr(node: HirExpr, scope: Scope, acc: FreeAcc): void {
    switch (node.kind) {
      case "literal":
        return;
      case "ident":
        acc.add(node.name, scope.lookup(node.name));
        return;
      case "call":
        this.expr(node.callee, scope, acc);
        for (const arg of node.args) this.expr(arg.value, scope, acc);
        return;
      case "binary":
        this.expr(node.left, scope, acc);
        this.expr(node.right, scope, acc);
        return;
      case "unary":
        this.expr(node.operand, scope, acc);
        return;
      case "ifExpr":
        this.expr(node.condition, scope, acc);
        this.block(node.then, scope, acc);
        if (node.else.kind === "ifExpr") this.expr(node.else, scope, acc);
        else this.block(node.else, scope, acc);
        return;
      case "matchExpr":
        this.expr(node.subject, scope, acc);
        for (const arm of node.arms) {
          const inner = new Scope(scope);
          this.pattern(arm.pattern, inner, acc);
          this.expr(arm.body, inner, acc);
        }
        return;
      case "lambda":
        this.lambda(node, scope, acc);
        return;
      case "pipe":
        this.expr(node.left, scope, acc);
        this.expr(node.right, scope, acc);
        return;
      case "assign":
        this.expr(node.target, scope, acc);
        this.expr(node.value, scope, acc);
        return;
      case "member":
        this.expr(node.object, scope, acc);
        return;
      case "index":
        this.expr(node.object, scope, acc);
        this.expr(node.index, scope, acc);
        return;
    }
  }

  /** Analyse one lambda: its captures, its nested closures and the warning a mutable capture
   *  draws. The lambda is numbered before its body is walked, so the numbering is document
   *  order. */
  private lambda(node: HirLambda, scope: Scope, acc: FreeAcc): void {
    const index = this.factList.length;
    const facts: LambdaFacts = { index, captures: [], nested: [] };
    this.factList.push(facts);
    this.order.push(node);
    this.facts.set(node, facts);
    for (const enclosing of this.open) {
      const parent = this.factList[enclosing];
      if (parent !== undefined) parent.nested.push(index);
    }

    this.open.push(index);
    const inner = new Scope(scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    const innerAcc = new FreeAcc();
    if (node.body.kind === "block") this.block(node.body, inner, innerAcc);
    else this.expr(node.body, inner, innerAcc);
    this.open.pop();

    const captured: Captured[] = [];
    for (const ref of innerAcc.entries) {
      const binding = ref.binding;
      if (binding === null) continue; // a global name: no environment needed
      if (binding.depth >= inner.depth) continue; // bound inside the lambda: not a capture
      if (facts.captures.some((capture) => capture.name === ref.name)) continue;
      const capture: CapturedBinding = {
        name: ref.name,
        field: ref.name,
        type: binding.type,
        mutable: binding.mutable,
        byReference: binding.mutable,
        span: binding.span,
      };
      facts.captures.push(capture);
      captured.push({ capture, binding });
    }

    for (const entry of captured) acc.add(entry.capture.name, entry.binding);

    const mutable = facts.captures.filter((capture) => capture.mutable).map((capture) => capture.name);
    if (mutable.length > 0) this.report(node.span, mutable);
  }

  /** Report W1047 for one lambda's mutable captures. */
  private report(span: Span, names: readonly string[]): void {
    const record = CLOSURE_DIAGNOSTIC_RECORDS.W1047;
    const detail = names.map((name) => `'${name}'`).join(", ");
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

// ---- pass 2: the rewrite -----------------------------------------------------------------------

/** Where the rewrite is: the scope it is in, how deep the current lambda starts, and the
 *  environment a capture is read from. */
interface Ctx {
  readonly scope: Scope;
  /** A binding at or below this depth is local to the current function or lambda. */
  readonly boundary: number;
  /** The environment parameter's name, or `null` outside a capturing lambda. */
  readonly env: string | null;
  /** The field names of that environment. */
  readonly envFields: ReadonlySet<string>;
}

const NO_FIELDS: ReadonlySet<string> = new Set<string>();

/** Pass 2: rewrite the module with the analysis's captures. Every lambda becomes a lifted
 *  function plus, when it captures something, an environment record; every capture reference
 *  becomes a field read of the environment. */
class Converter {
  private readonly closureSlots: (LiftedClosure | undefined)[];
  private readonly environmentSlots: (ClosureEnvironment | undefined)[];

  constructor(
    private readonly facts: ReadonlyMap<HirLambda, LambdaFacts>,
    count: number,
  ) {
    this.closureSlots = new Array<LiftedClosure | undefined>(count).fill(undefined);
    this.environmentSlots = new Array<ClosureEnvironment | undefined>(count).fill(undefined);
  }

  /** Every lifted closure, in document order. */
  get closures(): readonly LiftedClosure[] {
    return this.closureSlots.filter((closure): closure is LiftedClosure => closure !== undefined);
  }

  /** Every environment record, in document order. */
  get environments(): readonly ClosureEnvironment[] {
    return this.environmentSlots.filter(
      (environment): environment is ClosureEnvironment => environment !== undefined,
    );
  }

  // ---- the module ----

  module(input: HirModule): HirModule {
    const scope = new Scope(null);
    const declarations = input.declarations.map((declaration) => this.declaration(declaration, scope));
    return {
      kind: "module",
      name: input.name,
      imports: input.imports.map((item) => ({
        kind: "import",
        path: item.path,
        alias: item.alias,
        span: item.span,
      })),
      declarations,
      init: this.block(input.init, top(scope)),
      span: input.span,
    };
  }

  // ---- declarations ----

  private declaration(node: HirDeclaration, scope: Scope): HirDeclaration {
    switch (node.kind) {
      case "function":
        return this.functionDecl(node, scope);
      case "const":
        return this.constDecl(node, scope);
      case "agent":
        return { ...node, items: node.items.map((member) => this.agentMember(member, scope)) };
      case "impl": {
        const impl: HirImpl = { ...node, methods: node.methods.map((method) => this.functionDecl(method, scope)) };
        return impl;
      }
      case "struct":
      case "enum":
      case "trait":
      case "typeAlias":
        return node;
    }
  }

  private agentMember(node: HirAgentMember, scope: Scope): HirAgentMember {
    if (node.kind === "function") return this.functionDecl(node, scope);
    if (node.kind === "task") return this.taskDecl(node, scope);
    return { kind: "agentItem", name: node.name, value: this.rawLiteral(node.value), span: node.span };
  }

  private rawLiteral(node: HirRawLiteral): HirRawLiteral {
    return node.kind === "listLiteral"
      ? { kind: "listLiteral", raw: node.raw, span: node.span, elements: [] }
      : { kind: "recordLiteral", raw: node.raw, span: node.span };
  }

  private constDecl(node: HirConst, scope: Scope): HirConst {
    return { ...node, value: this.expr(node.value, top(scope)) };
  }

  private functionDecl(node: HirFunction, scope: Scope): HirFunction {
    const inner = new Scope(scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    return { ...node, body: this.block(node.body, top(inner)) };
  }

  private taskDecl(node: HirTask, scope: Scope): HirTask {
    const inner = new Scope(scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    return { ...node, body: this.block(node.body, top(inner)) };
  }

  // ---- statements ----

  private block(node: HirBlock, ctx: Ctx): HirBlock {
    const inner: Ctx = { ...ctx, scope: new Scope(ctx.scope) };
    const statements = node.statements.map((statement) => this.stmt(statement, inner));
    const value = node.value === null ? null : this.expr(node.value, inner);
    return { kind: "block", statements, value, span: node.span };
  }

  private stmt(node: HirStmt, ctx: Ctx): HirStmt {
    switch (node.kind) {
      case "letStmt": {
        const initializer = node.initializer === null ? null : this.expr(node.initializer, ctx);
        ctx.scope.declare(node.name, node.mutable, node.type, node.span);
        return {
          kind: "letStmt",
          mutable: node.mutable,
          name: node.name,
          type: node.type,
          initializer,
          span: node.span,
        };
      }
      case "exprStmt":
        return { kind: "exprStmt", expression: this.expr(node.expression, ctx), span: node.span };
      case "ifStmt":
        return this.ifStmt(node, ctx);
      case "forStmt": {
        const iterable = this.expr(node.iterable, ctx);
        const inner: Ctx = { ...ctx, scope: new Scope(ctx.scope) };
        const pattern = this.pattern(node.pattern, inner);
        return {
          kind: "forStmt",
          label: node.label,
          pattern,
          iterable,
          body: this.block(node.body, inner),
          span: node.span,
        };
      }
      case "whileStmt":
        return {
          kind: "whileStmt",
          label: node.label,
          condition: this.expr(node.condition, ctx),
          body: this.block(node.body, ctx),
          span: node.span,
        };
      case "returnStmt":
        return {
          kind: "returnStmt",
          value: node.value === null ? null : this.expr(node.value, ctx),
          span: node.span,
        };
      case "tryStmt":
        return {
          kind: "tryStmt",
          body: this.block(node.body, ctx),
          catches: node.catches.map((clause) => this.catchClause(clause, ctx)),
          span: node.span,
        };
      case "throwStmt":
        return { kind: "throwStmt", value: this.expr(node.value, ctx), span: node.span };
      case "deferStmt":
        return { kind: "deferStmt", body: this.block(node.body, ctx), span: node.span };
      case "guardStmt":
        return {
          kind: "guardStmt",
          condition: this.expr(node.condition, ctx),
          body: this.block(node.body, ctx),
          span: node.span,
        };
      case "breakStmt":
        return { kind: "breakStmt", span: node.span, label: node.label };
      case "continueStmt":
        return { kind: "continueStmt", span: node.span, label: node.label };
      case "block":
        return this.block(node, ctx);
    }
  }

  private ifStmt(node: HirIfStmt, ctx: Ctx): HirIfStmt {
    let elseBranch: HirBlock | HirIfStmt | null = null;
    if (node.else !== null) {
      elseBranch = node.else.kind === "ifStmt" ? this.ifStmt(node.else, ctx) : this.block(node.else, ctx);
    }
    return {
      kind: "ifStmt",
      condition: this.expr(node.condition, ctx),
      then: this.block(node.then, ctx),
      else: elseBranch,
      span: node.span,
    };
  }

  private catchClause(node: HirCatchClause, ctx: Ctx): HirCatchClause {
    const inner: Ctx = { ...ctx, scope: new Scope(ctx.scope) };
    if (node.name !== null) inner.scope.declare(node.name, false, null, node.span);
    return { kind: "catchClause", name: node.name, body: this.block(node.body, inner), span: node.span };
  }

  // ---- patterns ----

  /** Rewrite a pattern's guards and declare the names it binds in `ctx.scope`. */
  private pattern(node: HirPattern, ctx: Ctx): HirPattern {
    switch (node.kind) {
      case "wildcardPat":
      case "literalPat":
      case "enumPat":
      case "identPat":
        if (node.kind === "identPat") ctx.scope.declare(node.name, false, null, node.span);
        return node;
      case "structPat":
        return {
          ...node,
          fields: node.fields.map((field) => {
            if (field.pattern === null) {
              ctx.scope.declare(field.name, false, null, field.span);
              return field;
            }
            return { kind: "patField" as const, name: field.name, pattern: this.pattern(field.pattern, ctx), span: field.span };
          }),
        };
      case "tuplePat":
        return { ...node, elements: node.elements.map((element) => this.pattern(element, ctx)) };
      case "listPat":
        return { ...node, elements: node.elements.map((element) => this.pattern(element, ctx)) };
      case "orPat":
        return { ...node, left: this.pattern(node.left, ctx), right: this.pattern(node.right, ctx) };
      case "atPat":
        ctx.scope.declare(node.name, false, null, node.span);
        return { ...node, pattern: this.pattern(node.pattern, ctx) };
      case "guardPat":
        return {
          ...node,
          pattern: this.pattern(node.pattern, ctx),
          guard: this.expr(node.guard, ctx),
        };
    }
  }

  // ---- expressions ----

  private expr(node: HirExpr, ctx: Ctx): HirExpr {
    switch (node.kind) {
      case "listLiteral":
        return { ...node, elements: node.elements.map((element) => this.expr(element, ctx)) };
      case "literal":
        return node;
      case "ident":
        return this.reference(node.name, node.span, ctx);
      case "call":
        return {
          ...node,
          callee: this.expr(node.callee, ctx),
          args: node.args.map((arg) => ({
            kind: "arg" as const,
            name: arg.name,
            value: this.expr(arg.value, ctx),
            span: arg.span,
          })),
        };
      case "binary":
        return { ...node, left: this.expr(node.left, ctx), right: this.expr(node.right, ctx) };
      case "unary":
        return { ...node, operand: this.expr(node.operand, ctx) };
      case "ifExpr":
        return this.ifExpr(node, ctx);
      case "matchExpr":
        return {
          ...node,
          subject: this.expr(node.subject, ctx),
          arms: node.arms.map((arm) => {
            const inner: Ctx = { ...ctx, scope: new Scope(ctx.scope) };
            const pattern = this.pattern(arm.pattern, inner);
            return { kind: "matchArm" as const, pattern, body: this.expr(arm.body, inner), span: arm.span };
          }),
        };
      case "lambda":
        return this.closure(node, ctx);
      case "pipe":
        return { ...node, left: this.expr(node.left, ctx), right: this.expr(node.right, ctx) };
      case "assign":
        return { ...node, target: this.expr(node.target, ctx), value: this.expr(node.value, ctx) };
      case "member":
        return { ...node, object: this.expr(node.object, ctx) };
      case "index":
        return { ...node, object: this.expr(node.object, ctx), index: this.expr(node.index, ctx) };
    }
  }

  private ifExpr(node: HirIfExpr, ctx: Ctx): HirIfExpr {
    const elseBranch: HirBlock | HirIfExpr =
      node.else.kind === "ifExpr" ? this.ifExpr(node.else, ctx) : this.block(node.else, ctx);
    return {
      kind: "ifExpr",
      condition: this.expr(node.condition, ctx),
      then: this.block(node.then, ctx),
      else: elseBranch,
      span: node.span,
    };
  }

  /** A name reference: a capture reads the environment, everything else stays a name. */
  private reference(name: string, span: Span, ctx: Ctx): HirExpr {
    if (ctx.env !== null && ctx.envFields.has(name)) {
      const binding = ctx.scope.lookup(name);
      if (binding === null || binding.depth < ctx.boundary) {
        return { kind: "member", object: ident(ctx.env, span), name, span };
      }
    }
    return ident(name, span);
  }

  // ---- closures ----

  /** Lift one lambda and return the expression that replaces it. */
  private closure(node: HirLambda, ctx: Ctx): HirExpr {
    const facts = this.facts.get(node);
    if (facts === undefined) {
      // The analysis walks the same tree in the same order, so this cannot happen on a module
      // the pass has seen; a lambda it did not record would mean the two walks disagree.
      throw new Error("closure conversion: a lambda was rewritten that the analysis did not record");
    }
    const index = facts.index;
    const captures = facts.captures;
    const capturing = captures.length > 0;
    const envName = capturing ? environmentName(index) : null;
    const envParam = capturing ? environmentParam(index) : null;

    // The body is rewritten in the lambda's own scope, with its captures read from the
    // environment.
    const inner = new Scope(ctx.scope);
    for (const param of node.params) inner.declare(param.name, false, param.type, param.span);
    const bodyCtx: Ctx = {
      scope: inner,
      boundary: inner.depth,
      env: envParam,
      envFields: new Set(captures.map((capture) => capture.field)),
    };
    const body: HirBlock =
      node.body.kind === "block"
        ? this.block(node.body, bodyCtx)
        : {
            kind: "block",
            statements: [],
            value: this.expr(node.body, bodyCtx),
            span: node.body.span,
          };

    const params: HirParam[] = [];
    if (envParam !== null && envName !== null) {
      params.push({
        kind: "param",
        name: envParam,
        type: { kind: "typeRef", name: envName, args: [], span: node.span },
        span: node.span,
      });
    }
    for (const param of node.params) {
      params.push({ kind: "param", name: param.name, type: param.type, span: param.span });
    }

    const lifted: HirFunction = {
      kind: "function",
      name: closureName(index),
      exported: false,
      async: false,
      generics: [],
      params,
      returnType: inferredType(node.span),
      effects: noEffects(node.span),
      body,
      span: node.span,
    };

    this.closureSlots[index] = {
      name: closureName(index),
      span: node.span,
      environment: envName,
      environmentParam: envParam,
      captures: captures.map((capture) => capture.name),
      nested: facts.nested.map((nested) => closureName(nested)),
      function: lifted,
    };

    if (envName === null || envParam === null) return ident(closureName(index), node.span);

    const struct: HirStruct = {
      kind: "struct",
      name: envName,
      generics: [],
      fields: captures.map((capture) => ({
        kind: "field" as const,
        name: capture.field,
        type: capture.type === null ? inferredType(capture.span) : capture.type,
        span: capture.span,
      })),
      span: node.span,
    };
    this.environmentSlots[index] = {
      name: envName,
      closure: closureName(index),
      span: node.span,
      fields: captures,
      struct,
    };

    // The environment record is built where the lambda was written, from the values the
    // enclosing scope holds now.
    return {
      kind: "call",
      callee: ident(envName, node.span),
      args: captures.map((capture) => ({
        kind: "arg" as const,
        name: capture.field,
        value: this.reference(capture.name, node.span, ctx),
        span: node.span,
      })),
      span: node.span,
    };
  }
}

/** The context of a function body or a module initialiser: no environment, and every binding of
 *  the chain is local. */
function top(scope: Scope): Ctx {
  return { scope, boundary: scope.depth, env: null, envFields: NO_FIELDS };
}

// ---- the pass ----------------------------------------------------------------------------------

/** Convert one HIR module's closures to functions plus environment records.
 *
 * Pure and deterministic: the input module is not modified, the same module gives a deep-equal
 * result, and two runs share no rewritten node. See the header for the names the pass generates
 * and for what it does where the HIR node set has no node. */
export function convertClosures(module: HirModule): ClosureConversionResult {
  const analyzer = new Analyzer();
  analyzer.analyzeModule(module);
  const converter = new Converter(analyzer.facts, analyzer.order.length);
  const rewritten = converter.module(module);
  const environments = converter.environments;
  const closures = converter.closures;
  return {
    module: {
      ...rewritten,
      declarations: [
        ...rewritten.declarations,
        ...environments.map((environment) => environment.struct),
        ...closures.map((closure) => closure.function),
      ],
    },
    environments,
    closures,
    diagnostics: analyzer.diagnostics,
    changed: closures.length > 0,
  };
}
