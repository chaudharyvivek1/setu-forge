/** Setu compiler — the AST→HIR lowering (WP-022, between PASS-004 and PASS-010/PASS-017).
 *
 *     lowerAst(ast: SourceFile) -> { hir: HirModule, diagnostics: Diagnostic[] }
 *
 * One HIR module per source file. The module's `imports`, `declarations` (one per declaration,
 * in source order) and its top-level statements as the initialiser block `init`. Every `fn`
 * declaration becomes one `HirFunction`; an `impl` method and an agent's `fn` become one too,
 * nested where they were written.
 *
 * The lowering is a pure function of its input: no module state, no mutation of the AST, and the
 * same AST gives a deep-equal `hir` and the same `diagnostics` (in source order). Every call
 * builds a fresh object graph.
 *
 * What is lowered, and what is not. Every AST node kind is lowered except:
 *   - `group`: dropped, because the tree already carries the grouping it expresses;
 *   - `macroDecl`: reported as E2903 and dropped. Macro expansion (PASS-009) runs before the HIR
 *     is built, so a macro that reaches this pass is an unsupported construct rather than
 *     something the HIR could hold.
 * Two expression kinds are reported as E2903 and lowered as the expression they wrap, because
 * the closed `HirExpr` union of `hir.ts` has no node for them yet:
 *   - `tryExpr` (`expr?`, LANG-068): the operand is lowered in its place;
 *   - `ifLetExpr` (`if let pat = expr { .. } [else ..]`): the value expression is lowered in its
 *     place. The HIR holds no early-return form and no Option/Result unwrap, so there is no
 *     honest node to build, and a dropped `if let` must never look like a plain expression.
 * Both report the diagnostic, so the compile fails and no code is emitted for the dropped part.
 * Nothing else is dropped silently: a construct the lowering cannot represent reports a
 * diagnostic instead of vanishing.
 *
 * Missing optional parts stay `null` (a lambda parameter without a type, a `let` without a type
 * or an initialiser). Type inference and the filling of those slots belong to the type checker
 * (PASS-010); see the header of `src/hir/hir.ts`.
 *
 * Plan: WP-022 (HIR design and lowering from AST), PASS-010 (type checker, whose input is the
 * typed HIR), PASS-017 (HIR to SIR). The plan's diagnostic catalogue
 * (`docs/setu-plan/02-compiler/diagnostics/`) has no page for this pass's check, so the pass
 * takes the next free code of the syntax family, as PASS-004 did for E2901 and E2902.
 */

import type {
  AgentDecl,
  AgentItem,
  AgentMember,
  Arg,
  AstNode,
  Binary,
  Block,
  Call,
  CatchClause,
  ConstDecl,
  DeferStmt,
  EnumDecl,
  Expr,
  ExprStmt,
  FieldDecl,
  FnDecl,
  FnSig,
  ForStmt,
  GenericParam,
  GuardStmt,
  GuardPat,
  Ident,
  IfExpr,
  IfStmt,
  ImplDecl,
  Index,
  Item,
  Lambda,
  LetStmt,
  ListLiteral,
  Literal,
  LiteralPat,
  MatchArm,
  MatchExpr,
  Member,
  Param,
  PatField,
  Pattern,
  Pipe,
  RecordLiteral,
  ReturnStmt,
  SourceFile,
  Stmt,
  StructDecl,
  StructPat,
  TaskDecl,
  ThrowStmt,
  TraitDecl,
  TryStmt,
  Type,
  TypeAlias,
  TypeRef,
  TypeUnion,
  TypeOptional,
  FnType,
  Unary,
  VariantDecl,
  WhileStmt,
  Assign,
  WildcardPat,
  IdentPat,
  EnumPat,
  TuplePat,
  ListPat,
  OrPat,
  AtPat,
} from "../frontend/ast.js";
import { bindingAt, PRELUDE_ITEMS, type ResolveResult } from "../frontend/name-resolution.js";
import type { Diagnostic, Span } from "../frontend/token.js";
import type { TypedView } from "../typecheck/view.js";
import type {
  HirAgent,
  HirAgentItem,
  HirAgentMember,
  HirArg,
  HirAssign,
  HirAtPat,
  HirBinary,
  HirBlock,
  HirCall,
  HirCatchClause,
  HirConst,
  HirDeclaration,
  HirDeferStmt,
  HirEffect,
  HirEffectSet,
  HirEnum,
  HirEnumPat,
  HirExpr,
  HirExprStmt,
  HirField,
  HirFnSig,
  HirFnType,
  HirForStmt,
  HirFunction,
  HirGenericParam,
  HirGuardPat,
  HirGuardStmt,
  HirIdent,
  HirIdentPat,
  HirIfExpr,
  HirIfStmt,
  HirImpl,
  HirImport,
  HirIndex,
  HirLambda,
  HirLetStmt,
  HirListLiteral,
  HirListPat,
  HirLiteral,
  HirLiteralPat,
  HirMatchArm,
  HirMatchExpr,
  HirMember,
  HirModule,
  HirOrPat,
  HirParam,
  HirPatField,
  HirPattern,
  HirPipe,
  HirRecordLiteral,
  HirReturnStmt,
  HirStmt,
  HirStruct,
  HirStructPat,
  HirTask,
  HirThrowStmt,
  HirTrait,
  HirTryStmt,
  HirTuplePat,
  HirType,
  HirTypeAlias,
  HirTypeOptional,
  HirTypeRef,
  HirTypeUnion,
  HirUnary,
  HirVariant,
  HirWhileStmt,
  HirWildcardPat,
} from "./hir.js";

/** The diagnostic codes this pass can report.
 *
 * The plan's catalogue has no page for the lowering's one check ("unsupported construct"), so
 * the pass takes the next free code of the syntax family after PASS-004's E2901 and E2902. */
export type HirDiagnosticCode = "E2903";

/** A stable diagnostic record: the fields every E29xx code carries. */
export interface HirDiagnosticRecord {
  readonly code: HirDiagnosticCode;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, one per check. The construct, when there is one, is
 *  appended to the cause by the report. */
export const HIR_DIAGNOSTIC_RECORDS: Readonly<Record<HirDiagnosticCode, HirDiagnosticRecord>> = {
  E2903: {
    code: "E2903",
    severity: "error",
    title: "Unsupported construct in the HIR",
    cause: "The AST node has no HIR representation in this lowering.",
    fix: "Rewrite the construct, or expand it before the HIR is built, then re-run the lowering.",
  },
};

/** The result of lowering one source file: the HIR module and the pass's own diagnostics. */
export interface HirLowerResult {
  readonly hir: HirModule;
  readonly diagnostics: Diagnostic[];
}

/** One lowering run: the diagnostics it has collected so far. A fresh instance per call is what
 *  keeps the pass pure — there is no module-level state to leak between runs. */
class Lowerer {
  readonly diagnostics: Diagnostic[] = [];

  constructor(
    private readonly file: SourceFile,
    private readonly types: TypedView | null = null,
    private readonly resolution: ResolveResult | null = null,
  ) {}

  /** Report one diagnostic of this pass. */
  private report(code: HirDiagnosticCode, span: Span, detail?: string): void {
    const record = HIR_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: detail === undefined ? record.cause : `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }

  /** Report a construct the HIR does not represent, and lower nothing for it. */
  private unsupported(node: AstNode, detail?: string): void {
    this.report("E2903", node.span, detail === undefined ? `'${node.kind}'` : `'${node.kind}' ${detail}`);
  }

  // ---- the module ---------------------------------------------------------------------------

  /** Lower the whole file to one HIR module. */
  module(): HirModule {
    const imports: HirImport[] = [];
    const declarations: HirDeclaration[] = [];
    const statements: HirStmt[] = [];
    let name: string | null = null;

    for (const item of this.file.items) {
      if (item.kind === "moduleDecl") {
        // The first `module` declaration names the module; a later one is the name-resolution
        // pass's business, not the lowering's.
        if (name === null) name = item.name;
        continue;
      }
      if (item.kind === "importDecl") {
        imports.push({
          kind: "import",
          path: item.path,
          alias: item.alias,
          span: item.span,
        });
        continue;
      }
      if (item.kind === "macroDecl") {
        // Macro expansion runs before the HIR: a macro here is unsupported, not silently dropped.
        this.unsupported(item, "is expanded before the HIR is built");
        continue;
      }
      if (item.kind === "letStmt" || item.kind === "exprStmt" || item.kind === "ifStmt" ||
          item.kind === "forStmt" || item.kind === "whileStmt" || item.kind === "returnStmt" ||
          item.kind === "tryStmt" || item.kind === "throwStmt" || item.kind === "deferStmt" ||
          item.kind === "guardStmt" || item.kind === "breakStmt" ||
          item.kind === "continueStmt" || item.kind === "block") {
        statements.push(this.stmt(item));
        continue;
      }
      declarations.push(this.declaration(item));
    }

    return {
      kind: "module",
      name,
      imports,
      declarations,
      init: {
        kind: "block",
        statements,
        value: null,
        span: this.file.span,
      },
      span: this.file.span,
    };
  }

  /** Lower one module-level declaration. The caller has already taken the module name, the
   *  imports, the macros and the statements out of the item list. */
  private declaration(item: Item): HirDeclaration {
    switch (item.kind) {
      case "fnDecl":
        return this.fnDecl(item);
      case "structDecl":
        return this.structDecl(item);
      case "enumDecl":
        return this.enumDecl(item);
      case "traitDecl":
        return this.traitDecl(item);
      case "implDecl":
        return this.implDecl(item);
      case "typeAlias":
        return this.typeAlias(item);
      case "constDecl":
        return this.constDecl(item);
      case "agentDecl":
        return this.agentDecl(item);
      default:
        throw new Error(`hir lowering: '${item.kind}' is neither a declaration nor a statement`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private fnDecl(node: FnDecl): HirFunction {
    return {
      kind: "function",
      name: node.name,
      exported: node.exported,
      async: node.async,
      generics: node.generics.map((generic) => this.genericParam(generic)),
      params: node.params.map((param) => this.param(param)),
      returnType: this.type(node.returnType),
      effects: this.effectSet(node.effects, node.span),
      body: this.block(node.body),
      span: node.span,
    };
  }

  private structDecl(node: StructDecl): HirStruct {
    return {
      kind: "struct",
      name: node.name,
      generics: node.generics.map((generic) => this.genericParam(generic)),
      fields: node.fields.map((field) => this.field(field)),
      span: node.span,
    };
  }

  private enumDecl(node: EnumDecl): HirEnum {
    return {
      kind: "enum",
      name: node.name,
      generics: node.generics.map((generic) => this.genericParam(generic)),
      variants: node.variants.map((variant) => this.variant(variant)),
      span: node.span,
    };
  }

  private traitDecl(node: TraitDecl): HirTrait {
    return {
      kind: "trait",
      name: node.name,
      generics: node.generics.map((generic) => this.genericParam(generic)),
      signatures: node.signatures.map((signature) => this.fnSig(signature)),
      span: node.span,
    };
  }

  private implDecl(node: ImplDecl): HirImpl {
    return {
      kind: "impl",
      name: node.name,
      forType: node.forType === null ? null : this.type(node.forType),
      methods: node.methods.map((method) => this.fnDecl(method)),
      span: node.span,
    };
  }

  private typeAlias(node: TypeAlias): HirTypeAlias {
    return {
      kind: "typeAlias",
      name: node.name,
      type: this.type(node.type),
      span: node.span,
    };
  }

  private constDecl(node: ConstDecl): HirConst {
    return {
      kind: "const",
      name: node.name,
      value: this.expr(node.value),
      span: node.span,
    };
  }

  private agentDecl(node: AgentDecl): HirAgent {
    return {
      kind: "agent",
      name: node.name,
      items: node.items.map((member) => this.agentMember(member)),
      span: node.span,
    };
  }

  private agentMember(node: AgentMember): HirAgentMember {
    switch (node.kind) {
      case "agentItem":
        return this.agentItem(node);
      case "fnDecl":
        return this.fnDecl(node);
      case "taskDecl":
        return this.taskDecl(node);
    }
  }

  private agentItem(node: AgentItem): HirAgentItem {
    return {
      kind: "agentItem",
      name: node.name,
      value: this.rawLiteral(node.value),
      span: node.span,
    };
  }

  private rawLiteral(node: ListLiteral | RecordLiteral): HirListLiteral | HirRecordLiteral {
    if (node.kind === "listLiteral") {
      // An agent's `tools` item: the raw text is the item, and it carries no expression elements.
      return { kind: "listLiteral", raw: node.raw, elements: [], span: node.span };
    }
    return { kind: "recordLiteral", raw: node.raw, span: node.span };
  }

  private taskDecl(node: TaskDecl): HirTask {
    return {
      kind: "task",
      name: node.name,
      params: node.params.map((param) => this.param(param)),
      returnType: this.type(node.returnType),
      // The grammar has no effect clause on a task, so the set is empty by construction.
      effects: this.effectSet([], node.span),
      body: this.block(node.body),
      span: node.span,
    };
  }

  private field(node: FieldDecl): HirField {
    return { kind: "field", name: node.name, type: this.type(node.type), span: node.span };
  }

  private variant(node: VariantDecl): HirVariant {
    return {
      kind: "variant",
      name: node.name,
      payload: node.payload.map((type) => this.type(type)),
      span: node.span,
    };
  }

  private fnSig(node: FnSig): HirFnSig {
    return {
      kind: "fnSig",
      name: node.name,
      params: node.params.map((param) => this.param(param)),
      returnType: this.type(node.returnType),
      effects: this.effectSet(node.effects, node.span),
      span: node.span,
    };
  }

  private genericParam(node: GenericParam): HirGenericParam {
    return { kind: "genericParam", name: node.name, bound: node.bound, span: node.span };
  }

  private param(node: Param): HirParam {
    return {
      kind: "param",
      name: node.name,
      // A lambda parameter may have no annotation; the type checker fills the slot.
      type: node.type === null ? null : this.type(node.type),
      // `mut` is carried through: the HIR records which parameters the source made assignable,
      // and only those. The JavaScript backend erases it — a parameter is a plain parameter
      // either way — and so does every other target.
      ...(node.mutable === true ? { mutable: true } : {}),
      span: node.span,
    };
  }

  /** The effect annotation of a declaration. The AST keeps the names as bare strings without a
   *  span of their own, so every effect takes the span of the declaration that carries them. */
  private effectSet(names: readonly string[], span: Span): HirEffectSet {
    const effects: HirEffect[] = names.map((name) => ({ kind: "effect", name, span }));
    return { kind: "effectSet", effects, span };
  }

  // ---- types --------------------------------------------------------------------------------

  private type(node: Type): HirType {
    switch (node.kind) {
      case "typeRef":
        return this.typeRef(node);
      case "typeUnion":
        return this.typeUnion(node);
      case "typeOptional":
        return this.typeOptional(node);
      case "fnType":
        return this.fnType(node);
    }
  }

  private typeRef(node: TypeRef): HirTypeRef {
    return {
      kind: "typeRef",
      name: node.name,
      args: node.args.map((arg) => this.type(arg)),
      span: node.span,
    };
  }

  private typeUnion(node: TypeUnion): HirTypeUnion {
    return {
      kind: "typeUnion",
      left: this.type(node.left),
      right: this.type(node.right),
      span: node.span,
    };
  }

  private typeOptional(node: TypeOptional): HirTypeOptional {
    return { kind: "typeOptional", inner: this.type(node.inner), span: node.span };
  }

  private fnType(node: FnType): HirFnType {
    return {
      kind: "fnType",
      params: node.params.map((param) => this.type(param)),
      result: this.type(node.result),
      span: node.span,
    };
  }

  // ---- patterns -----------------------------------------------------------------------------

  private pattern(node: Pattern): HirPattern {
    switch (node.kind) {
      case "wildcardPat":
        return this.wildcardPat(node);
      case "identPat":
        return this.identPat(node);
      case "literalPat":
        return this.literalPat(node);
      case "enumPat":
        return this.enumPat(node);
      case "structPat":
        return this.structPat(node);
      case "tuplePat":
        return this.tuplePat(node);
      case "listPat":
        return this.listPat(node);
      case "orPat":
        return this.orPat(node);
      case "atPat":
        return this.atPat(node);
      case "guardPat":
        return this.guardPat(node);
    }
  }

  private wildcardPat(node: WildcardPat): HirWildcardPat {
    return { kind: "wildcardPat", span: node.span };
  }

  private identPat(node: IdentPat): HirIdentPat {
    return { kind: "identPat", name: node.name, span: node.span };
  }

  private literalPat(node: LiteralPat): HirLiteralPat {
    return {
      kind: "literalPat",
      literalKind: node.literalKind,
      text: node.text,
      span: node.span,
    };
  }

  private enumPat(node: EnumPat): HirEnumPat {
    return {
      kind: "enumPat",
      enumName: node.enumName,
      variant: node.variant,
      span: node.span,
    };
  }

  private structPat(node: StructPat): HirStructPat {
    return {
      kind: "structPat",
      structName: node.structName,
      fields: node.fields.map((field) => this.patField(field)),
      span: node.span,
    };
  }

  private patField(node: PatField): HirPatField {
    return {
      kind: "patField",
      name: node.name,
      pattern: node.pattern === null ? null : this.pattern(node.pattern),
      span: node.span,
    };
  }

  private tuplePat(node: TuplePat): HirTuplePat {
    return {
      kind: "tuplePat",
      elements: node.elements.map((element) => this.pattern(element)),
      span: node.span,
    };
  }

  private listPat(node: ListPat): HirListPat {
    return {
      kind: "listPat",
      elements: node.elements.map((element) => this.pattern(element)),
      span: node.span,
    };
  }

  private orPat(node: OrPat): HirOrPat {
    return {
      kind: "orPat",
      left: this.pattern(node.left),
      right: this.pattern(node.right),
      span: node.span,
    };
  }

  private atPat(node: AtPat): HirAtPat {
    return {
      kind: "atPat",
      name: node.name,
      pattern: this.pattern(node.pattern),
      span: node.span,
    };
  }

  private guardPat(node: GuardPat): HirGuardPat {
    return {
      kind: "guardPat",
      pattern: this.pattern(node.pattern),
      guard: this.expr(node.guard),
      span: node.span,
    };
  }

  // ---- statements ---------------------------------------------------------------------------

  private block(node: Block): HirBlock {
    return {
      kind: "block",
      statements: node.statements.map((statement) => this.stmt(statement)),
      value: node.value === null ? null : this.expr(node.value),
      span: node.span,
    };
  }

  private stmt(node: Stmt): HirStmt {
    switch (node.kind) {
      case "letStmt":
        return this.letStmt(node);
      case "exprStmt":
        return this.exprStmt(node);
      case "ifStmt":
        return this.ifStmt(node);
      case "forStmt":
        return this.forStmt(node);
      case "whileStmt":
        return this.whileStmt(node);
      case "returnStmt":
        return this.returnStmt(node);
      case "tryStmt":
        return this.tryStmt(node);
      case "throwStmt":
        return this.throwStmt(node);
      case "deferStmt":
        return this.deferStmt(node);
      case "guardStmt":
        return this.guardStmt(node);
      case "breakStmt":
        return { kind: "breakStmt", span: node.span, label: node.label };
      case "continueStmt":
        return { kind: "continueStmt", span: node.span, label: node.label };
      case "block":
        return this.block(node);
    }
  }

  private letStmt(node: LetStmt): HirLetStmt {
    return {
      kind: "letStmt",
      mutable: node.mutable,
      name: node.name,
      type: node.type === null ? null : this.type(node.type),
      initializer: node.initializer === null ? null : this.expr(node.initializer),
      span: node.span,
    };
  }

  private exprStmt(node: ExprStmt): HirExprStmt {
    return { kind: "exprStmt", expression: this.expr(node.expression), span: node.span };
  }

  private ifStmt(node: IfStmt): HirIfStmt {
    return {
      kind: "ifStmt",
      condition: this.expr(node.condition),
      then: this.block(node.then),
      else:
        node.else === null
          ? null
          : node.else.kind === "ifStmt"
            ? this.ifStmt(node.else)
            : this.block(node.else),
      span: node.span,
    };
  }

  private forStmt(node: ForStmt): HirForStmt {
    return {
      kind: "forStmt",
      label: node.label,
      pattern: this.pattern(node.pattern),
      iterable: this.expr(node.iterable),
      body: this.block(node.body),
      span: node.span,
    };
  }

  private whileStmt(node: WhileStmt): HirWhileStmt {
    return {
      kind: "whileStmt",
      label: node.label,
      condition: this.expr(node.condition),
      body: this.block(node.body),
      span: node.span,
    };
  }

  private returnStmt(node: ReturnStmt): HirReturnStmt {
    return {
      kind: "returnStmt",
      value: node.value === null ? null : this.expr(node.value),
      span: node.span,
    };
  }

  private tryStmt(node: TryStmt): HirTryStmt {
    return {
      kind: "tryStmt",
      body: this.block(node.body),
      catches: node.catches.map((clause) => this.catchClause(clause)),
      span: node.span,
    };
  }

  private catchClause(node: CatchClause): HirCatchClause {
    return {
      kind: "catchClause",
      name: node.name,
      body: this.block(node.body),
      span: node.span,
    };
  }

  private throwStmt(node: ThrowStmt): HirThrowStmt {
    return { kind: "throwStmt", value: this.expr(node.value), span: node.span };
  }

  /** A `defer` body is always a block in the HIR: a bare statement is wrapped in a one-statement
   *  block whose span is that statement's span. */
  private deferStmt(node: DeferStmt): HirDeferStmt {
    const body: HirBlock =
      node.body.kind === "block"
        ? this.block(node.body)
        : {
            kind: "block",
            statements: [this.stmt(node.body)],
            value: null,
            span: node.body.span,
          };
    return { kind: "deferStmt", body, span: node.span };
  }

  private guardStmt(node: GuardStmt): HirGuardStmt {
    return {
      kind: "guardStmt",
      condition: this.expr(node.condition),
      body: this.block(node.body),
      span: node.span,
    };
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: Expr): HirExpr {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        return this.ident(node);
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "matchExpr":
        return this.matchExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "group":
        // Grouping is carried by the tree alone; the wrapper is dropped.
        return this.expr(node.expression);
      case "assign":
        return this.assign(node);
      case "member":
        return this.member(node);
      case "index":
        return this.index(node);
      case "tryExpr":
        // No HIR node for `?` yet (LANG-068): the HIR has no early-return form. Report the
        // construct and lower the operand in its place, so the diagnostic names what was lost.
        this.unsupported(node, "the '?' propagation operator has no HIR representation yet");
        return this.expr(node.operand);
      case "ifLetExpr":
        // No HIR node for `if let` yet: the pattern, the two blocks and the early exit have
        // nowhere to go. Report the construct and lower the value expression in its place.
        this.unsupported(node, "the 'if let' expression has no HIR representation yet");
        return this.expr(node.value);
      case "listLiteral":
        return this.listLiteral(node);
    }
  }

  /** `[a, b, c]` — a list literal: the elements, in source order, and the literal's source text.
   *  The empty list `[]` lowers to an empty `elements`. */
  private listLiteral(node: ListLiteral): HirListLiteral {
    return {
      kind: "listLiteral",
      raw: node.raw,
      elements: node.elements.map((element) => this.expr(element)),
      span: node.span,
    };
  }

  private literal(node: Literal): HirLiteral {
    return {
      kind: "literal",
      literalKind: node.literalKind,
      text: node.text,
      span: node.span,
    };
  }

  private ident(node: Ident): HirIdent {
    return { kind: "ident", name: node.name, span: node.span };
  }

  private call(node: Call): HirCall {
    const base = {
      kind: "call" as const,
      callee: this.expr(node.callee),
      args: node.args.map((arg) => this.arg(arg)),
      span: node.span,
    };
    // A call whose callee resolves to a prelude item is the prelude's function; a call to a user
    // declaration that shadows the name (`fn round`) is that function (audit finding B-01).
    if (this.isPreludeCallee(node.callee)) return { ...base, preludeCall: true };
    return base;
  }

  /** True when the callee is an identifier that resolves to a prelude item (`print`, `abs`,
   *  `round`, …). With a name resolution the answer is the symbol the binding names, so a local
   *  `fn round` — a symbol of kind `fn` — is not one. Without one the lowering has nothing but
   *  the spelling, so it answers from the prelude's own names, which is what every caller that
   *  lowers without a resolution got before (the emitter applied the same spelling test). */
  private isPreludeCallee(callee: Expr): boolean {
    if (callee.kind !== "ident") return false;
    if (this.resolution === null) return PRELUDE_ITEMS.includes(callee.name);
    const binding = bindingAt(this.resolution, callee.span);
    if (binding === null) return false;
    const kind = this.resolution.symbols.symbol(binding.symbol).kind;
    // `float` and `int` are both the primitive type name (builtinType) and the explicit
    // conversion function (primitive-types.md); a call to one is a prelude call.
    if (kind === "builtinType") return PRELUDE_ITEMS.includes(callee.name);
    return kind === "preludeItem";
  }

  private arg(node: Arg): HirArg {
    return { kind: "arg", name: node.name, value: this.expr(node.value), span: node.span };
  }

  private binary(node: Binary): HirBinary {
    const base = {
      kind: "binary" as const,
      op: node.op,
      left: this.expr(node.left),
      right: this.expr(node.right),
      span: node.span,
    };
    // `int / int` is integer division (the type checker types it `int`, the SIR has `div`).
    if (node.op === "/" && this.isIntAt(node)) return { ...base, intDivision: true };
    return base;
  }

  /** True when the type checker recorded `int` for this node. */
  private isIntAt(node: AstNode): boolean {
    if (this.types === null) return false;
    const type = this.types.typeAt(node);
    return type !== null && type.kind === "prim" && type.name === "int";
  }

  private unary(node: Unary): HirUnary {
    return {
      kind: "unary",
      op: node.op,
      operand: this.expr(node.operand),
      span: node.span,
    };
  }

  private ifExpr(node: IfExpr): HirIfExpr {
    return {
      kind: "ifExpr",
      condition: this.expr(node.condition),
      then: this.block(node.then),
      else: node.else.kind === "ifExpr" ? this.ifExpr(node.else) : this.block(node.else),
      span: node.span,
    };
  }

  private matchExpr(node: MatchExpr): HirMatchExpr {
    return {
      kind: "matchExpr",
      subject: this.expr(node.subject),
      arms: node.arms.map((arm) => this.matchArm(arm)),
      span: node.span,
    };
  }

  private matchArm(node: MatchArm): HirMatchArm {
    return {
      kind: "matchArm",
      pattern: this.pattern(node.pattern),
      body: this.expr(node.body),
      span: node.span,
    };
  }

  private lambda(node: Lambda): HirLambda {
    return {
      kind: "lambda",
      params: node.params.map((param) => this.param(param)),
      body: node.body.kind === "block" ? this.block(node.body) : this.expr(node.body),
      span: node.span,
    };
  }

  private pipe(node: Pipe): HirPipe {
    return {
      kind: "pipe",
      left: this.expr(node.left),
      right: this.expr(node.right),
      span: node.span,
    };
  }

  private assign(node: Assign): HirAssign {
    return {
      kind: "assign",
      target: this.expr(node.target),
      op: node.op,
      value: this.expr(node.value),
      span: node.span,
    };
  }

  private member(node: Member): HirMember {
    return {
      kind: "member",
      object: this.expr(node.object),
      name: node.name,
      span: node.span,
    };
  }

  private index(node: Index): HirIndex {
    return {
      kind: "index",
      object: this.expr(node.object),
      index: this.expr(node.index),
      span: node.span,
    };
  }
}

/** Lower one source file to one HIR module.
 *
 * Pure: no module state, no mutation of `ast`, and the same AST always gives a deep-equal `hir`
 * and the same `diagnostics` (in source order). The `diagnostics` are the pass's own — the
 * parser's and the CST→AST lowering's diagnostics are theirs, and are not re-reported here.
 *
 * Both options are the results of the passes after this one's place in the pipeline, and both
 * are optional so that a caller with only an AST still gets a HIR:
 *   - `types` is the type checker's view, which marks `int / int` as integer division;
 *   - `resolution` is PASS-006's name resolution, which marks a call to a prelude item
 *     (`HirCall.preludeCall`), so a user function that shadows a prelude name is not mistaken
 *     for the builtin (audit finding B-01). */
export function lowerAst(
  ast: SourceFile,
  options: { readonly types?: TypedView; readonly resolution?: ResolveResult } = {},
): HirLowerResult {
  const lowerer = new Lowerer(ast, options.types ?? null, options.resolution ?? null);
  const hir = lowerer.module();
  return { hir, diagnostics: lowerer.diagnostics };
}
