/** Setu frontend — CST to AST lowering (PASS-004).
 *
 * `lower(tree)` turns the parser's concrete syntax tree into the typed AST of `ast.ts`. It drops
 * trivia (comments, whitespace, layout tokens) and keeps every token that carries meaning as a
 * field of the node that owns it.
 * Plan: PASS-004 (CST to AST lowering), PASS-003 (parser).
 *
 * API:
 *
 *   lower(tree: CstNode): LowerResult      // LowerResult = { ast: SourceFile, diagnostics }
 *
 * `tree` is the CST root the parser returned (`parse(tokens).tree`); `ast` is always a
 * `sourceFile` node and `diagnostics` is the pass's own diagnostic list, in source order.
 * The parser's diagnostics are the parser's: this pass does not re-report them, and it does not
 * read them — a lowering decision depends on the tree alone.
 *
 * Purity: `lower` is a pure function of its input. It holds no module-level state, it never
 * mutates the CST it is given, and the same tree always gives the same AST and the same
 * diagnostics (a fresh object graph each call).
 *
 * Checks and failures (PASS-004), both reported as diagnostics instead of an AST node:
 *   - E2901 "Malformed syntax node": a node the parser kept for recovery (`error`) has no
 *     abstract meaning. Every such node in the tree is reported once, in source order, before
 *     any other diagnostic of the pass.
 *   - E2902 "Missing required clause": a node is missing a part the AST requires (a declaration
 *     name, a return type, a body, an if-expression's else branch, a match arm, ...). The node
 *     is dropped, the diagnostic names the missing clause, and lowering continues with the next
 *     sibling, so one broken construct does not cascade.
 *
 * Diagnostics carry a stable code, a cause and a fix, as PASS-004 requires. The plan's
 * diagnostic catalogue has no E-code for this pass, so the pass uses E2901 and E2902 from the
 * syntax family (E20xx), which no other pass claims today; see `AST_DIAGNOSTIC_RECORDS`.
 */

import { astChildren } from "./ast.js";
import {
  isCstNode,
  type CstLeaf,
  type CstNode,
  type CstNodeKind,
} from "./cst.js";
import type { Diagnostic, Span, Token } from "./token.js";
import type {
  AgentDecl,
  AgentItem,
  AgentMember,
  Arg,
  AstNode,
  AtPat,
  Binary,
  Block,
  Call,
  CatchClause,
  ConstDecl,
  BreakStmt,
  ContinueStmt,
  Decl,
  DeferStmt,
  EnumDecl,
  EnumPat,
  Expr,
  ExprStmt,
  FieldDecl,
  FnDecl,
  FnSig,
  FnType,
  ForStmt,
  GenericParam,
  GuardPat,
  GuardStmt,
  Ident,
  IdentPat,
  IfExpr,
  IfLetExpr,
  IfStmt,
  ImplDecl,
  ImportDecl,
  Item,
  Lambda,
  LetStmt,
  Literal,
  LiteralKind,
  LiteralPat,
  ListLiteral,
  ListPat,
  MacroDecl,
  MatchArm,
  MatchExpr,
  Member,
  ModuleDecl,
  OrPat,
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
  TryExpr,
  TryStmt,
  TuplePat,
  Type,
  TypeAlias,
  TypeOptional,
  TypeRef,
  TypeUnion,
  Unary,
  VariantDecl,
  WhileStmt,
} from "./ast.js";

/** The diagnostic codes the lowering pass can report.
 *
 * The plan's catalogue (`docs/setu-plan/02-compiler/diagnostics/`) has no page for either of the
 * two checks PASS-004 names, so the pass picks the next free codes of the syntax family; they
 * stay here until the catalogue grows a page for the pass. */
export type AstDiagnosticCode = "E2901" | "E2902";

/** A stable diagnostic record: the fields every E29xx code carries. */
export interface AstDiagnosticRecord {
  readonly code: AstDiagnosticCode;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The diagnostic records of this pass, one per check of PASS-004 ("Malformed node",
 * "missing required clause"). The missing clause, when there is one, is appended to the cause. */
export const AST_DIAGNOSTIC_RECORDS: Readonly<Record<AstDiagnosticCode, AstDiagnosticRecord>> = {
  E2901: {
    code: "E2901",
    severity: "error",
    title: "Malformed syntax node",
    cause: "A node the parser kept for error recovery has no abstract meaning.",
    fix: "Fix the syntax error reported at this position, then re-run the check.",
  },
  E2902: {
    code: "E2902",
    severity: "error",
    title: "Missing required clause",
    cause: "A syntax node is missing a clause the abstract syntax tree requires.",
    fix: "Write the missing clause named in the message.",
  },
};

/** The result of lowering one CST: the AST and the pass's own diagnostics. */
export interface LowerResult {
  readonly ast: SourceFile;
  readonly diagnostics: Diagnostic[];
}

// ---- node-kind sets, for telling children apart ----------------------------------------------

const EXPR_KINDS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "literal",
  "ident",
  "call",
  "binary",
  "unary",
  "ifExpr",
  "matchExpr",
  "lambda",
  "pipe",
  "group",
  "assign",
  "member",
  "index",
  // The two nodes the parser builds for the Option/Result ergonomics (`?` propagation, `if let`).
  // They are expressions like any other: `expr` lowers them to the AST's `tryExpr` and
  // `ifLetExpr`, so `exprChild`/`exprChildren` find them inside a statement or another
  // expression.
  "tryExpr",
  "ifLetExpr",
  // A list literal (GRAM-011): `[1, 2, 3]`. The same CST kind also holds an agent's whole
  // `tools: [...]` text; that one is lowered by `agentItem`, never through `expr`.
  "listLiteral",
]);

const TYPE_KINDS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "typeRef",
  "typeUnion",
  "typeOptional",
  "fnType",
]);

const PATTERN_KINDS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "wildcardPat",
  "identPat",
  "literalPat",
  "enumPat",
  "structPat",
  "tuplePat",
  "listPat",
  "orPat",
  "atPat",
  "guardPat",
]);

const STMT_KINDS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "letStmt",
  "exprStmt",
  "ifStmt",
  "forStmt",
  "whileStmt",
  "returnStmt",
  "tryStmt",
  "throwStmt",
  "deferStmt",
  "guardStmt",
  "breakStmt",
  "continueStmt",
  "block",
]);

const DECL_KINDS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "moduleDecl",
  "importDecl",
  "fnDecl",
  "structDecl",
  "enumDecl",
  "traitDecl",
  "implDecl",
  "typeAlias",
  "constDecl",
  "agentDecl",
  "macroDecl",
]);

// ---- reading the CST -------------------------------------------------------------------------

/** The nested nodes of `node`, in source order (token leaves dropped). */
function nodes(node: CstNode): CstNode[] {
  return node.children.filter(isCstNode);
}

/** The tokens of `node` that carry meaning: every direct leaf except the layout newline. */
function tokens(node: CstNode): Token[] {
  const out: Token[] = [];
  for (const child of node.children) {
    if (child.kind === "token" && child.token.kind !== "newline") out.push(child.token);
  }
  return out;
}

/** The source text of `node` with trivia dropped: every leaf's token spelling, nothing else. */
function codeText(node: CstNode): string {
  let out = "";
  const walk = (child: CstNode | CstLeaf): void => {
    if (child.kind === "token") out += child.token.text;
    else for (const grandchild of child.children) walk(grandchild);
  };
  walk(node);
  return out;
}

/** The text of the first `ident` token directly under `node`, or undefined. */
function firstIdent(node: CstNode): string | undefined {
  for (const token of tokens(node)) if (token.kind === "ident") return token.text;
  return undefined;
}

/** The text of the first name token (an `ident` or a keyword) directly under `node`, or undefined.
 *  A member name and an effect name may be a keyword, so `member` and `effects` read this. */
function firstName(node: CstNode): string | undefined {
  for (const token of tokens(node)) {
    if (token.kind === "ident" || token.kind === "keyword") return token.text;
  }
  return undefined;
}

/** The first leaf of `node` that is a literal, as its kind and spelling, or null. */
function literalOf(node: CstNode): { readonly literalKind: LiteralKind; readonly text: string } | null {
  for (const child of node.children) {
    if (child.kind !== "token") continue;
    const literalKind = literalKindOf(child.token);
    if (literalKind !== null) return { literalKind, text: child.token.text };
  }
  return null;
}

/** The literal kind of a token, or null when the token is not a literal (GRAM-011). */
function literalKindOf(token: Token): LiteralKind | null {
  switch (token.kind) {
    case "int":
    case "float":
    case "string":
    case "rawString":
    case "multilineString":
    case "char":
    case "byte":
      return token.kind;
    case "keyword":
      if (token.text === "true" || token.text === "false") return "bool";
      if (token.text === "none") return "none";
      return null;
    default:
      return null;
  }
}

/** Keep only the non-null entries of a lowered child list. */
function compact<T>(values: readonly (T | null)[]): T[] {
  const out: T[] = [];
  for (const value of values) if (value !== null) out.push(value);
  return out;
}

// ---- the lowering ----------------------------------------------------------------------------

/** One lowering run: the diagnostics it has collected so far. A fresh instance per call is what
 *  keeps `lower` pure — nothing lives at module level. */
class Lowerer {
  readonly diagnostics: Diagnostic[] = [];

  private report(code: AstDiagnosticCode, span: Span, detail?: string): void {
    const record = AST_DIAGNOSTIC_RECORDS[code];
    const cause = detail === undefined ? record.cause : `${record.cause} ${detail}`;
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause,
      fix: record.fix,
      span,
    });
  }

  /** E2901: a recovery node the parser kept. It becomes no AST node. */
  private malformed(node: CstNode): null {
    this.report("E2901", node.span, `Found a node of kind '${node.kind}'.`);
    return null;
  }

  /** E2902: the node is missing a required clause. It becomes no AST node. */
  private missing(node: CstNode, what: string): null {
    this.report("E2902", node.span, `Missing ${what} in a '${node.kind}' node.`);
    return null;
  }

  /** Report every recovery node of the tree once, in source order, before anything else. */
  reportRecoveryNodes(node: CstNode): void {
    if (node.kind === "error") {
      this.malformed(node);
      return;
    }
    for (const child of node.children) if (isCstNode(child)) this.reportRecoveryNodes(child);
  }

  // ---- the file ------------------------------------------------------------------------------

  sourceFile(node: CstNode): SourceFile {
    const items: Item[] = [];
    if (node.kind === "sourceFile") {
      for (const child of nodes(node)) {
        if (child.kind === "error") continue; // already reported by reportRecoveryNodes
        const item = this.item(child);
        if (item !== null) items.push(item);
      }
    } else {
      this.malformed(node);
    }
    return { kind: "sourceFile", span: node.span, items };
  }

  private item(node: CstNode): Item | null {
    if (DECL_KINDS.has(node.kind)) return this.decl(node);
    if (STMT_KINDS.has(node.kind)) return this.stmt(node);
    if (node.kind === "error") return null;
    return this.malformed(node);
  }

  // ---- declarations --------------------------------------------------------------------------

  private decl(node: CstNode): Decl | null {
    switch (node.kind) {
      case "moduleDecl":
        return this.moduleDecl(node);
      case "importDecl":
        return this.importDecl(node);
      case "fnDecl":
        return this.fnDecl(node);
      case "structDecl":
        return this.structDecl(node);
      case "enumDecl":
        return this.enumDecl(node);
      case "traitDecl":
        return this.traitDecl(node);
      case "implDecl":
        return this.implDecl(node);
      case "typeAlias":
        return this.typeAlias(node);
      case "constDecl":
        return this.constDecl(node);
      case "agentDecl":
        return this.agentDecl(node);
      case "macroDecl":
        return this.macroDecl(node);
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private moduleDecl(node: CstNode): ModuleDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the module name");
    return { kind: "moduleDecl", span: node.span, name };
  }

  private importDecl(node: CstNode): ImportDecl | null {
    const all = tokens(node);
    const pathToken = all.find(
      (t) => t.kind === "string" || t.kind === "rawString" || t.kind === "multilineString",
    );
    if (pathToken === undefined) return this.missing(node, "the module path");
    let alias: string | null = null;
    const asIndex = all.findIndex((t) => t.kind === "ident" && t.text === "as");
    if (asIndex >= 0) {
      const aliasToken = all[asIndex + 1];
      if (aliasToken === undefined || aliasToken.kind !== "ident") {
        return this.missing(node, "the import alias");
      }
      alias = aliasToken.text;
    }
    return { kind: "importDecl", span: node.span, path: pathToken.text, alias };
  }

  private fnDecl(node: CstNode): FnDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the function name");
    const keywords = tokens(node)
      .filter((t) => t.kind === "keyword")
      .map((t) => t.text);
    const returnType = this.typeChild(node);
    if (returnType === null) return this.missing(node, "the return type");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the function body");
    return {
      kind: "fnDecl",
      span: node.span,
      name,
      exported: keywords.includes("pub"),
      async: keywords.includes("async"),
      generics: this.genericsOf(node),
      params: this.paramsOf(node),
      returnType,
      effects: this.effectsOf(node),
      body,
    };
  }

  private structDecl(node: CstNode): StructDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the struct name");
    const fields = compact(
      nodes(node)
        .filter((c) => c.kind === "fieldDecl")
        .map((c) => this.fieldDecl(c)),
    );
    return { kind: "structDecl", span: node.span, name, generics: this.genericsOf(node), fields };
  }

  private fieldDecl(node: CstNode): FieldDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the field name");
    const type = this.typeChild(node);
    if (type === null) return this.missing(node, "the field type");
    return { kind: "fieldDecl", span: node.span, name, type };
  }

  private enumDecl(node: CstNode): EnumDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the enum name");
    const variants = compact(
      nodes(node)
        .filter((c) => c.kind === "variantDecl")
        .map((c) => this.variantDecl(c)),
    );
    return { kind: "enumDecl", span: node.span, name, generics: this.genericsOf(node), variants };
  }

  private variantDecl(node: CstNode): VariantDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the variant name");
    const payload = compact(
      nodes(node)
        .filter((c) => TYPE_KINDS.has(c.kind))
        .map((c) => this.type(c)),
    );
    return { kind: "variantDecl", span: node.span, name, payload };
  }

  private traitDecl(node: CstNode): TraitDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the trait name");
    const signatures = compact(
      nodes(node)
        .filter((c) => c.kind === "fnSig")
        .map((c) => this.fnSig(c)),
    );
    return {
      kind: "traitDecl",
      span: node.span,
      name,
      generics: this.genericsOf(node),
      signatures,
    };
  }

  private fnSig(node: CstNode): FnSig | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the signature name");
    const returnType = this.typeChild(node);
    if (returnType === null) return this.missing(node, "the return type");
    return {
      kind: "fnSig",
      span: node.span,
      name,
      params: this.paramsOf(node),
      returnType,
      effects: this.effectsOf(node),
    };
  }

  private implDecl(node: CstNode): ImplDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the trait name");
    const methods = compact(
      nodes(node)
        .filter((c) => c.kind === "fnDecl")
        .map((c) => this.fnDecl(c)),
    );
    return { kind: "implDecl", span: node.span, name, forType: this.typeChild(node), methods };
  }

  private typeAlias(node: CstNode): TypeAlias | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the type alias name");
    const type = this.typeChild(node);
    if (type === null) return this.missing(node, "the aliased type");
    return { kind: "typeAlias", span: node.span, name, type };
  }

  private constDecl(node: CstNode): ConstDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the constant name");
    const value = this.exprChild(node);
    if (value === null) return this.missing(node, "the constant value");
    return { kind: "constDecl", span: node.span, name, value };
  }

  private agentDecl(node: CstNode): AgentDecl | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the agent name");
    const items = compact(
      nodes(node)
        .filter((c) => c.kind === "agentItem" || c.kind === "fnDecl" || c.kind === "taskDecl")
        .map((c) => this.agentMember(c)),
    );
    return { kind: "agentDecl", span: node.span, name, items };
  }

  private agentMember(node: CstNode): AgentMember | null {
    switch (node.kind) {
      case "agentItem":
        return this.agentItem(node);
      case "fnDecl":
        return this.fnDecl(node);
      case "taskDecl":
        return this.taskDecl(node);
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private agentItem(node: CstNode): AgentItem | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the agent item name");
    const valueNode = nodes(node).find(
      (c) => c.kind === "listLiteral" || c.kind === "recordLiteral",
    );
    if (valueNode === undefined) return this.missing(node, "the agent item value");
    const value = valueNode.kind === "listLiteral" ? this.listLiteral(valueNode) : this.recordLiteral(valueNode);
    return { kind: "agentItem", span: node.span, name, value };
  }

  /** An agent's `tools: [...]` item: the text is kept whole, so it carries no elements. */
  private listLiteral(node: CstNode): ListLiteral {
    return { kind: "listLiteral", span: node.span, raw: codeText(node), elements: [] };
  }

  /** `list = '[' [ expr { ',' expr } ] ']'` (GRAM-011): the element expressions, in source order,
   *  plus the literal's source text. The empty list `[]` has no elements. An element that does not
   *  lower (a syntax error already reported) is left out rather than invented. */
  private listLiteralExpr(node: CstNode): ListLiteral {
    return {
      kind: "listLiteral",
      span: node.span,
      raw: codeText(node),
      elements: this.exprChildren(node),
    };
  }

  private recordLiteral(node: CstNode): RecordLiteral {
    return { kind: "recordLiteral", span: node.span, raw: codeText(node) };
  }

  private taskDecl(node: CstNode): TaskDecl | null {
    // `task` is contextual: the lexer spells it as an ident, so the name is the ident after it.
    const idents = tokens(node)
      .filter((t) => t.kind === "ident")
      .map((t) => t.text);
    const name = idents[0] === "task" ? idents[1] : idents[0];
    if (name === undefined) return this.missing(node, "the task name");
    const returnType = this.typeChild(node);
    if (returnType === null) return this.missing(node, "the return type");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the task body");
    return {
      kind: "taskDecl",
      span: node.span,
      name,
      params: this.paramsOf(node),
      returnType,
      body,
    };
  }

  private macroDecl(node: CstNode): MacroDecl | null {
    const idents = tokens(node)
      .filter((t) => t.kind === "ident")
      .map((t) => t.text);
    const name = idents[0];
    if (name === undefined) return this.missing(node, "the macro name");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the macro body");
    return { kind: "macroDecl", span: node.span, name, params: idents.slice(1), body };
  }

  // ---- declaration pieces --------------------------------------------------------------------

  private genericsOf(node: CstNode): GenericParam[] {
    const out: GenericParam[] = [];
    for (const child of nodes(node)) {
      if (child.kind !== "generic") continue;
      for (const param of nodes(child)) {
        if (param.kind !== "genericParam") continue;
        const lowered = this.genericParam(param);
        if (lowered !== null) out.push(lowered);
      }
    }
    return out;
  }

  private genericParam(node: CstNode): GenericParam | null {
    const idents = tokens(node)
      .filter((t) => t.kind === "ident")
      .map((t) => t.text);
    const name = idents[0];
    if (name === undefined) return this.missing(node, "the type parameter name");
    const bound = idents[1];
    return { kind: "genericParam", span: node.span, name, bound: bound ?? null };
  }

  private paramsOf(node: CstNode): Param[] {
    return compact(
      nodes(node)
        .filter((c) => c.kind === "param")
        .map((c) => this.param(c)),
    );
  }

  private param(node: CstNode): Param | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the parameter name");
    // `mut` is a keyword token inside the `param` node; a type annotation never holds one, so a
    // `mut` token in the node is the modifier on the parameter. The field is recorded only when
    // the modifier is there: a plain parameter is the unchanged node it has always been.
    const mutable = tokens(node).some((t) => t.kind === "keyword" && t.text === "mut");
    return {
      kind: "param",
      span: node.span,
      name,
      type: this.typeChild(node),
      ...(mutable ? { mutable: true } : {}),
    };
  }

  private effectsOf(node: CstNode): string[] {
    for (const child of nodes(node)) {
      if (child.kind !== "effects") continue;
      // `'effect' '[' effectName { ',' effectName } ']'`: the first name token is the `effect`
      // keyword itself (it is contextual, so the lexer spells it as an ident).
      return tokens(child)
        .filter((t) => t.kind === "ident" || t.kind === "keyword")
        .slice(1)
        .map((t) => t.text);
    }
    return [];
  }

  // ---- types ---------------------------------------------------------------------------------

  private type(node: CstNode): Type | null {
    switch (node.kind) {
      case "typeRef":
        return this.typeRef(node);
      case "typeUnion":
        return this.typeUnion(node);
      case "typeOptional":
        return this.typeOptional(node);
      case "fnType":
        return this.fnType(node);
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private typeRef(node: CstNode): TypeRef | null {
    const name = tokens(node)
      .filter((t) => t.kind === "ident")
      .map((t) => t.text)
      .join(".");
    if (name === "") return this.missing(node, "the type name");
    const args = compact(
      nodes(node)
        .filter((c) => TYPE_KINDS.has(c.kind))
        .map((c) => this.type(c)),
    );
    return { kind: "typeRef", span: node.span, name, args };
  }

  private typeUnion(node: CstNode): TypeUnion | null {
    const parts = nodes(node).filter((c) => TYPE_KINDS.has(c.kind));
    const leftNode = parts[0];
    const rightNode = parts[1];
    if (leftNode === undefined || rightNode === undefined) return this.missing(node, "a union operand");
    const left = this.type(leftNode);
    if (left === null) return null;
    const right = this.type(rightNode);
    if (right === null) return null;
    return { kind: "typeUnion", span: node.span, left, right };
  }

  private typeOptional(node: CstNode): TypeOptional | null {
    const inner = this.typeChild(node);
    if (inner === null) return this.missing(node, "the optional type's inner type");
    return { kind: "typeOptional", span: node.span, inner };
  }

  private fnType(node: CstNode): FnType | null {
    const parts = nodes(node).filter((c) => TYPE_KINDS.has(c.kind));
    const resultNode = parts[parts.length - 1];
    if (resultNode === undefined) return this.missing(node, "the result type");
    const params = compact(parts.slice(0, -1).map((c) => this.type(c)));
    const result = this.type(resultNode);
    if (result === null) return null;
    return { kind: "fnType", span: node.span, params, result };
  }

  /** The one direct type child of `node`, or null. */
  private typeChild(node: CstNode): Type | null {
    for (const child of nodes(node)) {
      if (TYPE_KINDS.has(child.kind)) return this.type(child);
    }
    return null;
  }

  // ---- patterns ------------------------------------------------------------------------------

  private pattern(node: CstNode): Pattern | null {
    switch (node.kind) {
      case "wildcardPat":
        return { kind: "wildcardPat", span: node.span };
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
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private identPat(node: CstNode): IdentPat | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the pattern name");
    return { kind: "identPat", span: node.span, name };
  }

  private literalPat(node: CstNode): LiteralPat | null {
    const literal = literalOf(node);
    if (literal === null) return this.missing(node, "the literal");
    return { kind: "literalPat", span: node.span, literalKind: literal.literalKind, text: literal.text };
  }

  private enumPat(node: CstNode): EnumPat | null {
    const idents = tokens(node)
      .filter((t) => t.kind === "ident")
      .map((t) => t.text);
    const enumName = idents[0];
    const variant = idents[1];
    if (enumName === undefined || variant === undefined) {
      return this.missing(node, "the enum variant name");
    }
    return { kind: "enumPat", span: node.span, enumName, variant };
  }

  private structPat(node: CstNode): StructPat | null {
    const structName = firstIdent(node);
    if (structName === undefined) return this.missing(node, "the struct name");
    const fields = compact(
      nodes(node)
        .filter((c) => c.kind === "patField")
        .map((c) => this.patField(c)),
    );
    return { kind: "structPat", span: node.span, structName, fields };
  }

  private patField(node: CstNode): PatField | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the field name");
    const inner = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    const pattern = inner === undefined ? null : this.pattern(inner);
    return { kind: "patField", span: node.span, name, pattern };
  }

  private tuplePat(node: CstNode): TuplePat | null {
    const elements = compact(
      nodes(node)
        .filter((c) => PATTERN_KINDS.has(c.kind))
        .map((c) => this.pattern(c)),
    );
    return { kind: "tuplePat", span: node.span, elements };
  }

  private listPat(node: CstNode): ListPat | null {
    const elements = compact(
      nodes(node)
        .filter((c) => PATTERN_KINDS.has(c.kind))
        .map((c) => this.pattern(c)),
    );
    return { kind: "listPat", span: node.span, elements };
  }

  private orPat(node: CstNode): OrPat | null {
    const parts = nodes(node).filter((c) => PATTERN_KINDS.has(c.kind));
    const leftNode = parts[0];
    const rightNode = parts[1];
    if (leftNode === undefined || rightNode === undefined) {
      return this.missing(node, "an or-pattern operand");
    }
    const left = this.pattern(leftNode);
    if (left === null) return null;
    const right = this.pattern(rightNode);
    if (right === null) return null;
    return { kind: "orPat", span: node.span, left, right };
  }

  private atPat(node: CstNode): AtPat | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the binding name");
    const inner = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    if (inner === undefined) return this.missing(node, "the bound pattern");
    const pattern = this.pattern(inner);
    if (pattern === null) return null;
    return { kind: "atPat", span: node.span, name, pattern };
  }

  private guardPat(node: CstNode): GuardPat | null {
    const inner = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    if (inner === undefined) return this.missing(node, "the guarded pattern");
    const pattern = this.pattern(inner);
    if (pattern === null) return null;
    const guard = this.exprChild(node);
    if (guard === null) return this.missing(node, "the pattern guard");
    return { kind: "guardPat", span: node.span, pattern, guard };
  }

  // ---- statements ----------------------------------------------------------------------------

  private stmt(node: CstNode): Stmt | null {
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
        return this.breakStmt(node);
      case "continueStmt":
        return this.continueStmt(node);
      case "block":
        return this.block(node);
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private letStmt(node: CstNode): LetStmt | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the name after 'let'");
    const mutable = tokens(node).some((t) => t.kind === "keyword" && t.text === "mut");
    return {
      kind: "letStmt",
      span: node.span,
      mutable,
      name,
      type: this.typeChild(node),
      initializer: this.exprChild(node),
    };
  }

  private exprStmt(node: CstNode): ExprStmt | null {
    const expression = this.exprChild(node);
    if (expression === null) return this.missing(node, "the expression");
    return { kind: "exprStmt", span: node.span, expression };
  }

  private ifStmt(node: CstNode): IfStmt | null {
    const condition = this.exprChild(node);
    if (condition === null) return this.missing(node, "the if condition");
    const then = this.blockChild(node);
    if (then === null) return this.missing(node, "the then block");
    const clause = nodes(node).find((c) => c.kind === "elseClause");
    const branch = clause === undefined ? null : this.elseBranchOf(clause, "ifStmt");
    return { kind: "ifStmt", span: node.span, condition, then, else: branch };
  }

  private forStmt(node: CstNode): ForStmt | null {
    const patternNode = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    if (patternNode === undefined) return this.missing(node, "the loop pattern");
    const pattern = this.pattern(patternNode);
    if (pattern === null) return null;
    const iterable = this.exprChild(node);
    if (iterable === null) return this.missing(node, "the iterated expression");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the loop body");
    return { kind: "forStmt", span: node.span, label: this.loopLabel(node), pattern, iterable, body };
  }

  private whileStmt(node: CstNode): WhileStmt | null {
    const condition = this.exprChild(node);
    if (condition === null) return this.missing(node, "the while condition");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the loop body");
    return { kind: "whileStmt", span: node.span, label: this.loopLabel(node), condition, body };
  }

  /** The label of a loop (LANG-049), or `null` when it has none.
   *
   * The parser keeps the label's `ident` and `:` leaves as the first children of the loop's node,
   * before the `for`/`while` keyword, so the first two tokens of a labelled loop are the name and
   * the colon. An unlabelled loop starts with its keyword instead. */
  private loopLabel(node: CstNode): string | null {
    const first = tokens(node)[0];
    if (first === undefined || first.kind !== "ident") return null;
    const colon = tokens(node)[1];
    if (colon === undefined || colon.kind !== ":") return null;
    return first.text;
  }

  private returnStmt(node: CstNode): ReturnStmt {
    return { kind: "returnStmt", span: node.span, value: this.exprChild(node) };
  }

  private tryStmt(node: CstNode): TryStmt | null {
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the try body");
    const catches = compact(
      nodes(node)
        .filter((c) => c.kind === "catchClause")
        .map((c) => this.catchClause(c)),
    );
    return { kind: "tryStmt", span: node.span, body, catches };
  }

  private catchClause(node: CstNode): CatchClause | null {
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the catch body");
    return { kind: "catchClause", span: node.span, name: firstIdent(node) ?? null, body };
  }

  private throwStmt(node: CstNode): ThrowStmt | null {
    const value = this.exprChild(node);
    if (value === null) return this.missing(node, "the thrown expression");
    return { kind: "throwStmt", span: node.span, value };
  }

  private deferStmt(node: CstNode): DeferStmt | null {
    const body = this.blockChild(node);
    if (body !== null) return { kind: "deferStmt", span: node.span, body };
    const statementNode = nodes(node).find((c) => STMT_KINDS.has(c.kind));
    if (statementNode === undefined) return this.missing(node, "the deferred statement");
    const statement = this.stmt(statementNode);
    if (statement === null) return null;
    return { kind: "deferStmt", span: node.span, body: statement };
  }

  private guardStmt(node: CstNode): GuardStmt | null {
    const condition = this.exprChild(node);
    if (condition === null) return this.missing(node, "the guard condition");
    const body = this.blockChild(node);
    if (body === null) return this.missing(node, "the guard body");
    return { kind: "guardStmt", span: node.span, condition, body };
  }

  /** `break [label]` (LANG-048, LANG-049): the label is the `ident` token after the keyword, or
   *  `null` for the unlabelled form. The node carries nothing else, so nothing can be missing. */
  private breakStmt(node: CstNode): BreakStmt {
    return { kind: "breakStmt", span: node.span, label: this.statementLabel(node) };
  }

  /** `continue [label]` (LANG-048, LANG-049): the same shape as `break`. */
  private continueStmt(node: CstNode): ContinueStmt {
    return { kind: "continueStmt", span: node.span, label: this.statementLabel(node) };
  }

  /** The label after `break`/`continue`, or `null` when the keyword stands alone. The parser
   *  keeps at most one `ident` leaf after the keyword, on the same line. */
  private statementLabel(node: CstNode): string | null {
    const all = tokens(node);
    const first = all[0];
    if (first === undefined || first.kind !== "keyword") return null;
    const second = all[1];
    if (second === undefined || second.kind !== "ident") return null;
    return second.text;
  }

  /** `block = '{' { stmt } [expr] '}'`. A block always lowers: a broken statement inside it has
   *  already produced its own diagnostic and is simply absent from `statements`. */
  private block(node: CstNode): Block {
    const statements: Stmt[] = [];
    let value: Expr | null = null;
    for (const child of nodes(node)) {
      if (child.kind === "blockValue") {
        const lowered = this.exprChild(child);
        if (lowered === null) this.missing(child, "the block value expression");
        else value = lowered;
      } else if (STMT_KINDS.has(child.kind)) {
        const statement = this.stmt(child);
        if (statement !== null) statements.push(statement);
      }
    }
    return { kind: "block", span: node.span, statements, value };
  }

  /** The block child of `node`, or null. */
  private blockChild(node: CstNode): Block | null {
    for (const child of nodes(node)) {
      if (child.kind === "block") return this.block(child);
    }
    return null;
  }

  /** The `else` branch of an if: a block, or the nested if of an `else if`. */
  private elseBranchOf(clause: CstNode, want: "ifStmt"): Block | IfStmt | null;
  private elseBranchOf(clause: CstNode, want: "ifExpr"): Block | IfExpr | null;
  private elseBranchOf(
    clause: CstNode,
    want: "ifStmt" | "ifExpr",
  ): Block | IfStmt | IfExpr | null {
    const block = this.blockChild(clause);
    if (block !== null) return block;
    for (const child of nodes(clause)) {
      if (child.kind !== "ifStmt" && child.kind !== "ifExpr") continue;
      if (child.kind !== want) return this.malformed(child);
      return want === "ifStmt" ? this.ifStmt(child) : this.ifExpr(child);
    }
    return this.missing(clause, "the else branch");
  }

  // ---- expressions ---------------------------------------------------------------------------

  private expr(node: CstNode): Expr | null {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        return this.identExpr(node);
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
        return this.group(node);
      case "assign":
        return this.assign(node);
      case "member":
        return this.member(node);
      case "index":
        return this.index(node);
      case "tryExpr":
        return this.tryExpr(node);
      case "ifLetExpr":
        return this.ifLetExpr(node);
      case "listLiteral":
        return this.listLiteralExpr(node);
      case "error":
        return null;
      default:
        return this.malformed(node);
    }
  }

  private literal(node: CstNode): Literal | null {
    const literal = literalOf(node);
    if (literal === null) return this.missing(node, "the literal");
    return { kind: "literal", span: node.span, literalKind: literal.literalKind, text: literal.text };
  }

  private identExpr(node: CstNode): Ident | null {
    const name = firstIdent(node);
    if (name === undefined) return this.missing(node, "the name");
    return { kind: "ident", span: node.span, name };
  }

  private call(node: CstNode): Call | null {
    const callee = this.exprChild(node);
    if (callee === null) return this.missing(node, "the called expression");
    const args = compact(
      nodes(node)
        .filter((c) => c.kind === "arg")
        .map((c) => this.arg(c)),
    );
    return { kind: "call", span: node.span, callee, args };
  }

  private arg(node: CstNode): Arg | null {
    const value = this.exprChild(node);
    if (value === null) return this.missing(node, "the argument value");
    return { kind: "arg", span: node.span, name: firstIdent(node) ?? null, value };
  }

  private binary(node: CstNode): Binary | null {
    const parts = this.exprChildren(node);
    const left = parts[0];
    const right = parts[1];
    if (left === undefined || right === undefined) return this.missing(node, "a binary operand");
    const op = tokens(node)[0];
    if (op === undefined) return this.missing(node, "the operator");
    return { kind: "binary", span: node.span, op: op.text, left, right };
  }

  private unary(node: CstNode): Unary | null {
    const operand = this.exprChild(node);
    if (operand === null) return this.missing(node, "the operand");
    const op = tokens(node)[0];
    if (op === undefined) return this.missing(node, "the operator");
    return { kind: "unary", span: node.span, op: op.text, operand };
  }

  private ifExpr(node: CstNode): IfExpr | null {
    const condition = this.exprChild(node);
    if (condition === null) return this.missing(node, "the if condition");
    const then = this.blockChild(node);
    if (then === null) return this.missing(node, "the then block");
    const clause = nodes(node).find((c) => c.kind === "elseClause");
    if (clause === undefined) return this.missing(node, "the else branch of an if-expression");
    const branch = this.elseBranchOf(clause, "ifExpr");
    if (branch === null) return null;
    return { kind: "ifExpr", span: node.span, condition, then, else: branch };
  }

  /** `ifLetExpr = 'if' 'let' pat '=' expr block ['else' (block | ifExpr | ifLetExpr)]`. The
   *  `else` branch is optional: an `if let` without one is a statement, so `else` is `null`. */
  private ifLetExpr(node: CstNode): IfLetExpr | null {
    const patternNode = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    if (patternNode === undefined) return this.missing(node, "the pattern of the 'if let'");
    const pattern = this.pattern(patternNode);
    if (pattern === null) return null;
    const value = this.exprChild(node);
    if (value === null) return this.missing(node, "the value the 'if let' matches against");
    const then = this.blockChild(node);
    if (then === null) return this.missing(node, "the then block of the 'if let'");
    const clause = nodes(node).find((c) => c.kind === "elseClause");
    const branch = clause === undefined ? null : this.ifLetElseBranch(clause);
    return { kind: "ifLetExpr", span: node.span, pattern, value, then, else: branch };
  }

  /** The `else` branch of an `if let`: a block, the `if` of an `else if`, or the `if let` of an
   *  `else if let`. A clause that holds none of them is a missing required clause (E2902). */
  private ifLetElseBranch(clause: CstNode): Block | IfExpr | IfLetExpr | null {
    const block = this.blockChild(clause);
    if (block !== null) return block;
    for (const child of nodes(clause)) {
      if (child.kind === "ifLetExpr") return this.ifLetExpr(child);
      if (child.kind === "ifExpr") return this.ifExpr(child);
      if (child.kind === "ifStmt") return this.malformed(child);
    }
    return this.missing(clause, "the else branch");
  }

  /** `tryExpr = expr '?'`: the propagation postfix operator (LANG-068) over its one operand. */
  private tryExpr(node: CstNode): TryExpr | null {
    const operand = this.exprChild(node);
    if (operand === null) return this.missing(node, "the operand of '?'");
    return { kind: "tryExpr", span: node.span, operand };
  }

  private matchExpr(node: CstNode): MatchExpr | null {
    const subject = this.exprChild(node);
    if (subject === null) return this.missing(node, "the matched expression");
    const arms = compact(
      nodes(node)
        .filter((c) => c.kind === "matchArm")
        .map((c) => this.matchArm(c)),
    );
    if (arms.length === 0) return this.missing(node, "a match arm");
    return { kind: "matchExpr", span: node.span, subject, arms };
  }

  private matchArm(node: CstNode): MatchArm | null {
    const patternNode = nodes(node).find((c) => PATTERN_KINDS.has(c.kind));
    if (patternNode === undefined) return this.missing(node, "the arm pattern");
    const pattern = this.pattern(patternNode);
    if (pattern === null) return null;
    const body = this.exprChild(node);
    if (body === null) return this.missing(node, "the arm body");
    return { kind: "matchArm", span: node.span, pattern, body };
  }

  private lambda(node: CstNode): Lambda | null {
    const body = this.blockChild(node) ?? this.exprChild(node);
    if (body === null) return this.missing(node, "the lambda body");
    return { kind: "lambda", span: node.span, params: this.paramsOf(node), body };
  }

  private pipe(node: CstNode): Pipe | null {
    const parts = this.exprChildren(node);
    const left = parts[0];
    const right = parts[1];
    if (left === undefined || right === undefined) return this.missing(node, "a pipe operand");
    return { kind: "pipe", span: node.span, left, right };
  }

  private group(node: CstNode): Expr | null {
    const expression = this.exprChild(node);
    if (expression === null) return this.missing(node, "the parenthesised expression");
    return { kind: "group", span: node.span, expression };
  }

  private assign(node: CstNode): Expr | null {
    const parts = this.exprChildren(node);
    const target = parts[0];
    const value = parts[1];
    if (target === undefined || value === undefined) return this.missing(node, "an assignment operand");
    const op = tokens(node)[0];
    if (op === undefined) return this.missing(node, "the operator");
    return { kind: "assign", span: node.span, target, op: op.text, value };
  }

  private member(node: CstNode): Member | null {
    const object = this.exprChild(node);
    if (object === null) return this.missing(node, "the member's object");
    const name = firstName(node);
    if (name === undefined) return this.missing(node, "the member name");
    return { kind: "member", span: node.span, object, name };
  }

  private index(node: CstNode): Expr | null {
    const parts = this.exprChildren(node);
    const object = parts[0];
    const at = parts[1];
    if (object === undefined || at === undefined) return this.missing(node, "an index operand");
    return { kind: "index", span: node.span, object, index: at };
  }

  /** The one direct expression child of `node`, or null. */
  private exprChild(node: CstNode): Expr | null {
    for (const child of nodes(node)) {
      if (EXPR_KINDS.has(child.kind)) return this.expr(child);
    }
    return null;
  }

  /** The direct expression children of `node`, lowered, in source order (nulls dropped). */
  private exprChildren(node: CstNode): Expr[] {
    const out: Expr[] = [];
    for (const child of nodes(node)) {
      if (!EXPR_KINDS.has(child.kind)) continue;
      const lowered = this.expr(child);
      if (lowered !== null) out.push(lowered);
    }
    return out;
  }
}

/** Lower one concrete syntax tree to its typed AST.
 *
 * `tree` is the parser's CST root. The result carries the AST (always a `sourceFile` node) and
 * the pass's diagnostics. Pure: no module state, no mutation of the input, and the same tree
 * always gives deep-equal results.
 */
export function lower(tree: CstNode): LowerResult {
  const lowerer = new Lowerer();
  lowerer.reportRecoveryNodes(tree);
  const ast = lowerer.sourceFile(tree);
  return { ast, diagnostics: lowerer.diagnostics };
}

/** Every node of an AST, depth first in source order. A small convenience for tests and for a
 *  later pass that walks the tree; the lowering itself does not use it. */
export function walkAst(node: AstNode, visit: (node: AstNode) => void): void {
  visit(node);
  for (const child of astChildren(node)) walkAst(child, visit);
}
