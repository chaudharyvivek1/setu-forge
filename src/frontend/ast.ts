/** Setu frontend — the typed abstract syntax tree (AST): node kinds, node types and helpers.
 *
 * The CST→AST lowering (`cst-to-ast.ts`, WP-007) builds this tree from the parser's concrete
 * tree. Trivia is dropped: the AST keeps no comments, no whitespace and no layout tokens
 * (newlines, `,`, `;`, `:`, `=>`, `->`, `|`, `{`, `}`, `(`, `)`, `[`, `]`). Every token that
 * carries meaning is kept as a field of the node that owns it.
 * Plan: PASS-004 (CST to AST lowering), PASS-003 (parser), GRAM-002 (types), GRAM-003
 * (expressions), GRAM-004 (statements), GRAM-005 (declarations), GRAM-006 (patterns),
 * GRAM-009 (agents), GRAM-010 (macros), LANG-020 (optional types: `if let`), LANG-068 (the `?`
 * propagation operator).
 *
 * Spans are UTF-8 byte offsets into the source text, 0-based and half-open `[start, end)`; they
 * are the spans of the CST node the AST node was lowered from, so trivia is excluded.
 *
 * Two conventions run through the whole node set:
 *   - an absent optional part is `null`, never `undefined`, so a node's shape is stable and
 *     `assert.deepEqual` compares it directly (the compiler runs with `exactOptionalPropertyTypes`);
 *   - a required part that is missing is not represented at all: the lowering reports a
 *     diagnostic and builds no node (PASS-004, "Checks and failures").
 *
 * This module is types only (plus two tiny read-only helpers, `isAstNode` and `astChildren`).
 * It holds no state, so it is pure by construction.
 */

import type { Span } from "./token.js";

/** Every kind of node the AST has, in the order the plan's grammar groups them.
 *
 * The list is the single source of truth: `AstNodeKind` is derived from it, and the acceptance
 * test (S-004) asserts that the fixtures between them cover every entry. */
export const AST_NODE_KINDS = [
  // the whole file
  "sourceFile",
  // declarations (GRAM-005, GRAM-009, GRAM-010)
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
  "taskDecl",
  "fieldDecl",
  "variantDecl",
  "fnSig",
  "agentItem",
  "genericParam",
  "param",
  // types (GRAM-002)
  "typeRef",
  "typeUnion",
  "typeOptional",
  "fnType",
  // patterns (GRAM-006)
  "wildcardPat",
  "identPat",
  "literalPat",
  "enumPat",
  "structPat",
  "patField",
  "tuplePat",
  "listPat",
  "orPat",
  "atPat",
  "guardPat",
  // statements (GRAM-004)
  "letStmt",
  "exprStmt",
  "ifStmt",
  "forStmt",
  "whileStmt",
  "returnStmt",
  "tryStmt",
  "catchClause",
  "throwStmt",
  "deferStmt",
  "guardStmt",
  "breakStmt",
  "continueStmt",
  "block",
  // expressions (GRAM-003)
  "literal",
  "ident",
  "call",
  "arg",
  "binary",
  "unary",
  "ifExpr",
  "ifLetExpr",
  "tryExpr",
  "matchExpr",
  "matchArm",
  "lambda",
  "pipe",
  "group",
  "assign",
  "member",
  "index",
  "listLiteral",
  "recordLiteral",
] as const;

/** The kind of an AST node: one of the entries of `AST_NODE_KINDS`. */
export type AstNodeKind = (typeof AST_NODE_KINDS)[number];

/** The kinds of literal a `literal` or `literalPat` node can hold (GRAM-011). */
export type LiteralKind =
  | "int"
  | "float"
  | "string"
  | "rawString"
  | "multilineString"
  | "char"
  | "byte"
  | "bool"
  | "none";

/** What every AST node carries: its kind and the span of source it came from. */
export interface AstNodeBase {
  readonly kind: AstNodeKind;
  readonly span: Span;
}

// ---- the whole file -------------------------------------------------------------------------

/** The lowered file: every module-level item in source order. Declarations and statements are
 *  both allowed at the top level, so the list holds either. */
export interface SourceFile extends AstNodeBase {
  readonly kind: "sourceFile";
  readonly items: readonly Item[];
}

/** One module-level item: a declaration or a statement. */
export type Item = Decl | Stmt;

// ---- declarations (GRAM-005, GRAM-009, GRAM-010) ---------------------------------------------

/** `moduleDecl = 'module' ident`. */
export interface ModuleDecl extends AstNodeBase {
  readonly kind: "moduleDecl";
  readonly name: string;
}

/** `importDecl = 'import' string [ 'as' ident ]`. `path` is the string's source spelling, quotes
 *  included, so nothing is lost; `alias` is the name after `as`, or `null`. */
export interface ImportDecl extends AstNodeBase {
  readonly kind: "importDecl";
  readonly path: string;
  readonly alias: string | null;
}

/** `fnDecl = ['pub'] ['async'] 'fn' ident [generic] '(' params ')' '->' type [effects] block`.
 *  The return type is required: a function without one is E2006 in the parser, and the lowering
 *  reports it again as a missing required clause (E2902). */
export interface FnDecl extends AstNodeBase {
  readonly kind: "fnDecl";
  readonly name: string;
  /** True when the declaration is marked `pub`. */
  readonly exported: boolean;
  /** True when the declaration is marked `async`. */
  readonly async: boolean;
  readonly generics: readonly GenericParam[];
  readonly params: readonly Param[];
  readonly returnType: Type;
  /** The effect names of `effect[a, b]`, or an empty list when there is no effect clause. */
  readonly effects: readonly string[];
  readonly body: Block;
}

/** `structDecl = 'struct' ident [generic] '{' { fieldDecl } '}'`. */
export interface StructDecl extends AstNodeBase {
  readonly kind: "structDecl";
  readonly name: string;
  readonly generics: readonly GenericParam[];
  readonly fields: readonly FieldDecl[];
}

/** `enumDecl = 'enum' ident [generic] '{' { variantDecl } '}'`. */
export interface EnumDecl extends AstNodeBase {
  readonly kind: "enumDecl";
  readonly name: string;
  readonly generics: readonly GenericParam[];
  readonly variants: readonly VariantDecl[];
}

/** `traitDecl = 'trait' ident [generic] '{' { fnSig } '}'`. */
export interface TraitDecl extends AstNodeBase {
  readonly kind: "traitDecl";
  readonly name: string;
  readonly generics: readonly GenericParam[];
  readonly signatures: readonly FnSig[];
}

/** `implDecl = 'impl' ident [ 'for' type ] '{' { fnDecl } '}'`. */
export interface ImplDecl extends AstNodeBase {
  readonly kind: "implDecl";
  readonly name: string;
  /** The type after `for`, or `null` for an inherent impl. */
  readonly forType: Type | null;
  readonly methods: readonly FnDecl[];
}

/** `typeAlias = 'type' ident '=' type`. */
export interface TypeAlias extends AstNodeBase {
  readonly kind: "typeAlias";
  readonly name: string;
  readonly type: Type;
}

/** `constDecl = 'const' ident '=' expr`. */
export interface ConstDecl extends AstNodeBase {
  readonly kind: "constDecl";
  readonly name: string;
  readonly value: Expr;
}

/** `agentDecl = 'agent' ident '{' { agentItem | fnDecl | taskDecl } '}'` (GRAM-009). */
export interface AgentDecl extends AstNodeBase {
  readonly kind: "agentDecl";
  readonly name: string;
  readonly items: readonly AgentMember[];
}

/** What may appear in an agent body: a `tools`/`budget` item, a function or a task. */
export type AgentMember = AgentItem | FnDecl | TaskDecl;

/** `'tools' ':' list | 'budget' ':' record` inside an agent body (GRAM-009). */
export interface AgentItem extends AstNodeBase {
  readonly kind: "agentItem";
  readonly name: string;
  readonly value: ListLiteral | RecordLiteral;
}

/** `taskDecl = 'task' ident '(' params ')' '->' type block` inside an agent body (GRAM-009). */
export interface TaskDecl extends AstNodeBase {
  readonly kind: "taskDecl";
  readonly name: string;
  readonly params: readonly Param[];
  readonly returnType: Type;
  readonly body: Block;
}

/** `macroDecl = 'macro' ident '(' macroParams ')' block` (GRAM-010). Macro parameters are plain
 *  names, so they are strings rather than `param` nodes. */
export interface MacroDecl extends AstNodeBase {
  readonly kind: "macroDecl";
  readonly name: string;
  readonly params: readonly string[];
  readonly body: Block;
}

/** `fieldDecl = ident ':' type` inside a struct body. */
export interface FieldDecl extends AstNodeBase {
  readonly kind: "fieldDecl";
  readonly name: string;
  readonly type: Type;
}

/** `variantDecl = ident [ '(' [ type { ',' type } ] ')' ]` inside an enum body. */
export interface VariantDecl extends AstNodeBase {
  readonly kind: "variantDecl";
  readonly name: string;
  /** The payload types; empty for a unit variant. */
  readonly payload: readonly Type[];
}

/** `fnSig = 'fn' ident '(' params ')' '->' type [effects]` inside a trait body. */
export interface FnSig extends AstNodeBase {
  readonly kind: "fnSig";
  readonly name: string;
  readonly params: readonly Param[];
  readonly returnType: Type;
  readonly effects: readonly string[];
}

/** `genericParam = ident [ ':' bound ]` (GRAM-007). A bound is a plain name. */
export interface GenericParam extends AstNodeBase {
  readonly kind: "genericParam";
  readonly name: string;
  readonly bound: string | null;
}

/** `param = ['mut'] ident [ ':' type ]`. A declared function's parameter always has a type (E2007
 *  otherwise); a lambda's may not, so `type` is nullable.
 *
 *  `mutable` is present (`true`) exactly when the parameter is written `mut`
 *  (`fn bump(mut self: P)`, `fn add(mut x: int)`), and absent otherwise. A parameter without
 *  `mut` is immutable — an assignment to it is E4026 (LANG-031, LANG-032) — so the field records
 *  the exception only, and an absent field and `false` mean the same thing. */
export interface Param extends AstNodeBase {
  readonly kind: "param";
  readonly name: string;
  readonly type: Type | null;
  readonly mutable?: boolean;
}

/** Every declaration node that may stand at module level. */
export type Decl =
  | ModuleDecl
  | ImportDecl
  | FnDecl
  | StructDecl
  | EnumDecl
  | TraitDecl
  | ImplDecl
  | TypeAlias
  | ConstDecl
  | AgentDecl
  | MacroDecl;

// ---- types (GRAM-002) ------------------------------------------------------------------------

/** `name [ '[' type { ',' type } ']' ]`. A qualified name (`Map.Entry`) is joined with dots into
 *  one string; the generic arguments, if any, are in `args`. */
export interface TypeRef extends AstNodeBase {
  readonly kind: "typeRef";
  readonly name: string;
  readonly args: readonly Type[];
}

/** `type '|' type`, left-associative. */
export interface TypeUnion extends AstNodeBase {
  readonly kind: "typeUnion";
  readonly left: Type;
  readonly right: Type;
}

/** `type '?'`: binds tighter than `|`. */
export interface TypeOptional extends AstNodeBase {
  readonly kind: "typeOptional";
  readonly inner: Type;
}

/** `fnType = 'fn' '(' [type { ',' type }] ')' '->' type`. */
export interface FnType extends AstNodeBase {
  readonly kind: "fnType";
  readonly params: readonly Type[];
  readonly result: Type;
}

/** A type expression. */
export type Type = TypeRef | TypeUnion | TypeOptional | FnType;

// ---- patterns (GRAM-006) ---------------------------------------------------------------------

/** `_`: the catch-all pattern. It carries nothing but its span. */
export interface WildcardPat extends AstNodeBase {
  readonly kind: "wildcardPat";
}

/** A name that binds the matched value. */
export interface IdentPat extends AstNodeBase {
  readonly kind: "identPat";
  readonly name: string;
}

/** A literal pattern: a number, a string, a character, a byte, `true`, `false` or `none`. */
export interface LiteralPat extends AstNodeBase {
  readonly kind: "literalPat";
  readonly literalKind: LiteralKind;
  /** The literal's source spelling, quotes included. */
  readonly text: string;
}

/** `enumPat = ident '.' ident`. */
export interface EnumPat extends AstNodeBase {
  readonly kind: "enumPat";
  readonly enumName: string;
  readonly variant: string;
}

/** `structPat = ident '{' [ patField { ',' patField } ] '}'`. */
export interface StructPat extends AstNodeBase {
  readonly kind: "structPat";
  readonly structName: string;
  readonly fields: readonly PatField[];
}

/** `patField = ident [ ':' pat ]`. A shorthand field (`Point { x }`) has `pattern: null`. */
export interface PatField extends AstNodeBase {
  readonly kind: "patField";
  readonly name: string;
  readonly pattern: Pattern | null;
}

/** `tuplePat = '(' [ pat { ',' pat } ] ')'`. */
export interface TuplePat extends AstNodeBase {
  readonly kind: "tuplePat";
  readonly elements: readonly Pattern[];
}

/** `listPat = '[' [ pat { ',' pat } ] ']'`. */
export interface ListPat extends AstNodeBase {
  readonly kind: "listPat";
  readonly elements: readonly Pattern[];
}

/** `pat '|' pat`, left-associative. */
export interface OrPat extends AstNodeBase {
  readonly kind: "orPat";
  readonly left: Pattern;
  readonly right: Pattern;
}

/** `ident '@' pat`: bind the name and match the inner pattern. */
export interface AtPat extends AstNodeBase {
  readonly kind: "atPat";
  readonly name: string;
  readonly pattern: Pattern;
}

/** `pat 'if' expr`: the pattern and its guard. */
export interface GuardPat extends AstNodeBase {
  readonly kind: "guardPat";
  readonly pattern: Pattern;
  readonly guard: Expr;
}

/** A pattern. */
export type Pattern =
  | WildcardPat
  | IdentPat
  | LiteralPat
  | EnumPat
  | StructPat
  | TuplePat
  | ListPat
  | OrPat
  | AtPat
  | GuardPat;

// ---- statements (GRAM-004) -------------------------------------------------------------------

/** `letStmt = 'let' ['mut'] ident [':' type] ['=' expr]`. */
export interface LetStmt extends AstNodeBase {
  readonly kind: "letStmt";
  readonly mutable: boolean;
  readonly name: string;
  readonly type: Type | null;
  readonly initializer: Expr | null;
}

/** `exprStmt = expr [';']`: an expression evaluated for its effects. The trailing `;` is layout
 *  and is dropped; a block's last expression without one becomes the block's `value` instead. */
export interface ExprStmt extends AstNodeBase {
  readonly kind: "exprStmt";
  readonly expression: Expr;
}

/** `ifStmt = 'if' expr block ['else' (ifStmt | block)]`. */
export interface IfStmt extends AstNodeBase {
  readonly kind: "ifStmt";
  readonly condition: Expr;
  readonly then: Block;
  readonly else: Block | IfStmt | null;
}

/** `['label' ':'] 'for' pat 'in' expr block`. `label` is the name of the loop's label, or `null`
 *  when the loop is not labelled (LANG-049). */
export interface ForStmt extends AstNodeBase {
  readonly kind: "forStmt";
  readonly label: string | null;
  readonly pattern: Pattern;
  readonly iterable: Expr;
  readonly body: Block;
}

/** `['label' ':'] 'while' expr block`. `label` is the name of the loop's label, or `null`. */
export interface WhileStmt extends AstNodeBase {
  readonly kind: "whileStmt";
  readonly label: string | null;
  readonly condition: Expr;
  readonly body: Block;
}

/** `returnStmt = 'return' [expr]`. */
export interface ReturnStmt extends AstNodeBase {
  readonly kind: "returnStmt";
  readonly value: Expr | null;
}

/** `tryStmt = 'try' block { 'catch' [ident] block }`. */
export interface TryStmt extends AstNodeBase {
  readonly kind: "tryStmt";
  readonly body: Block;
  readonly catches: readonly CatchClause[];
}

/** One `catch [ident] block` clause of a try statement. */
export interface CatchClause extends AstNodeBase {
  readonly kind: "catchClause";
  readonly name: string | null;
  readonly body: Block;
}

/** `throwStmt = 'throw' expr`. */
export interface ThrowStmt extends AstNodeBase {
  readonly kind: "throwStmt";
  readonly value: Expr;
}

/** `deferStmt = 'defer' (block | stmt)`. */
export interface DeferStmt extends AstNodeBase {
  readonly kind: "deferStmt";
  readonly body: Block | Stmt;
}

/** `guardStmt = 'guard' expr 'else' block`. */
export interface GuardStmt extends AstNodeBase {
  readonly kind: "guardStmt";
  readonly condition: Expr;
  readonly body: Block;
}

/** `break [label]`: leave the innermost loop (LANG-048, `loop-control.md`), or the loop the label
 *  names (LANG-049, `reference/labelled-break.md`: `break outer`). `label` is `null` for the
 *  unlabelled form. Whether the label names an enclosing labelled loop is the type checker's
 *  question (E3020), as is whether any loop encloses an unlabelled `break` (E2013). */
export interface BreakStmt extends AstNodeBase {
  readonly kind: "breakStmt";
  readonly label: string | null;
}

/** `continue [label]`: skip to the next iteration of the innermost loop (LANG-048), or of the loop
 *  the label names (LANG-049). */
export interface ContinueStmt extends AstNodeBase {
  readonly kind: "continueStmt";
  readonly label: string | null;
}

/** `block = '{' { stmt } [expr] '}'`. The last expression without a trailing `;` is the block's
 *  value (CST `blockValue`); every other statement is in `statements`. */
export interface Block extends AstNodeBase {
  readonly kind: "block";
  readonly statements: readonly Stmt[];
  readonly value: Expr | null;
}

/** A statement. A block is a statement too. */
export type Stmt =
  | LetStmt
  | ExprStmt
  | IfStmt
  | ForStmt
  | WhileStmt
  | ReturnStmt
  | TryStmt
  | ThrowStmt
  | DeferStmt
  | GuardStmt
  | BreakStmt
  | ContinueStmt
  | Block;

// ---- expressions (GRAM-003) ------------------------------------------------------------------

/** A literal: a number, a string, a character, a byte, `true`, `false` or `none`. */
export interface Literal extends AstNodeBase {
  readonly kind: "literal";
  readonly literalKind: LiteralKind;
  /** The literal's source spelling, quotes included. */
  readonly text: string;
}

/** A name used as an expression. */
export interface Ident extends AstNodeBase {
  readonly kind: "ident";
  readonly name: string;
}

/** `call = expr '(' [arg { ',' arg }] ')'`. */
export interface Call extends AstNodeBase {
  readonly kind: "call";
  readonly callee: Expr;
  readonly args: readonly Arg[];
}

/** `arg = [ident ':'] expr`. `name` is the argument name of a named argument, else `null`. */
export interface Arg extends AstNodeBase {
  readonly kind: "arg";
  readonly name: string | null;
  readonly value: Expr;
}

/** `left op right` for every binary operator, including `??`, `and`, `or`, the comparisons and
 *  the arithmetic operators. `op` is the operator's source spelling. */
export interface Binary extends AstNodeBase {
  readonly kind: "binary";
  readonly op: string;
  readonly left: Expr;
  readonly right: Expr;
}

/** `op operand` for `-`, `!` and `+`. `op` is the operator's source spelling. */
export interface Unary extends AstNodeBase {
  readonly kind: "unary";
  readonly op: string;
  readonly operand: Expr;
}

/** `ifExpr = 'if' expr block 'else' (ifExpr | block)`. An if used as a value must have an else
 *  branch (E2005 in the parser; the lowering reports the missing clause as E2902). */
export interface IfExpr extends AstNodeBase {
  readonly kind: "ifExpr";
  readonly condition: Expr;
  readonly then: Block;
  readonly else: Block | IfExpr;
}

/** `ifLetExpr = 'if' 'let' pat '=' expr block ['else' (block | ifExpr | ifLetExpr)]` (LANG-020).
 *  The pattern is tried against `value`: when it matches, the pattern's bindings are in scope in
 *  the `then` block. Unlike an `if` expression the `else` branch is optional — an `if let`
 *  without one is a statement that runs its block on a match — so `else` is `null` when it is
 *  absent, and the branch is a block, the `if` of an `else if` or the `if let` of an
 *  `else if let`. */
export interface IfLetExpr extends AstNodeBase {
  readonly kind: "ifLetExpr";
  readonly pattern: Pattern;
  readonly value: Expr;
  readonly then: Block;
  readonly else: Block | IfExpr | IfLetExpr | null;
}

/** `expr '?'` — the propagation postfix operator (LANG-068): the operand's value is unwrapped,
 *  and an absent (None/Err) value returns from the enclosing function early. The early return is
 *  flow the later passes add; the AST keeps the operator over its operand. `?` binds tighter
 *  than every binary operator and sits in the postfix chain, after a call or member access. */
export interface TryExpr extends AstNodeBase {
  readonly kind: "tryExpr";
  readonly operand: Expr;
}

/** `matchExpr = 'match' expr '{' { matchArm } '}'`. At least one arm is required (E2011). */
export interface MatchExpr extends AstNodeBase {
  readonly kind: "matchExpr";
  readonly subject: Expr;
  readonly arms: readonly MatchArm[];
}

/** `matchArm = pat '=>' expr`. */
export interface MatchArm extends AstNodeBase {
  readonly kind: "matchArm";
  readonly pattern: Pattern;
  readonly body: Expr;
}

/** `lambda = 'fn' '(' [param { ',' param }] ')' (block | expr)`. */
export interface Lambda extends AstNodeBase {
  readonly kind: "lambda";
  readonly params: readonly Param[];
  readonly body: Block | Expr;
}

/** `left |> right`, left-associative. */
export interface Pipe extends AstNodeBase {
  readonly kind: "pipe";
  readonly left: Expr;
  readonly right: Expr;
}

/** `'(' expr ')'`. Parentheses are not trivia — they carry grouping — so the node is kept; a
 *  later pass may drop it once precedence is carried by the tree alone. */
export interface Group extends AstNodeBase {
  readonly kind: "group";
  readonly expression: Expr;
}

/** `target op value` for `=`, `+=` and `-=`; right-associative. */
export interface Assign extends AstNodeBase {
  readonly kind: "assign";
  readonly target: Expr;
  readonly op: string;
  readonly value: Expr;
}

/** `object '.' name`. The member name may be a keyword, so it is kept as a string. */
export interface Member extends AstNodeBase {
  readonly kind: "member";
  readonly object: Expr;
  readonly name: string;
}

/** `object '[' index ']'`. */
export interface Index extends AstNodeBase {
  readonly kind: "index";
  readonly object: Expr;
  readonly index: Expr;
}

/** `list = '[' [ expr { ',' expr } ] ']'` (GRAM-011) — a list literal: `[1, 2, 3]` or the empty
 *  list `[]`. `elements` are the element expressions in source order (`[]` for the empty list),
 *  and `raw` is the literal's source text without trivia.
 *
 *  One node kind serves two places. In an expression it is the list literal the grammar's
 *  `literal` rule names. As an agent's `tools: [...]` item (GRAM-009) the parser keeps the
 *  delimited text whole: `raw` is that text and `elements` is empty, because element-level
 *  parsing of an agent item is the agent checker's job (`src/agents/check.ts` reads `raw`). */
export interface ListLiteral extends AstNodeBase {
  readonly kind: "listLiteral";
  readonly raw: string;
  readonly elements: readonly Expr[];
}

/** The `{...}` record of an agent's `budget` item (GRAM-011), kept whole: `raw` is its source
 *  text without trivia. Element-level parsing is out of this pass's scope. */
export interface RecordLiteral extends AstNodeBase {
  readonly kind: "recordLiteral";
  readonly raw: string;
}

/** An expression. */
export type Expr =
  | Literal
  | Ident
  | Call
  | Binary
  | Unary
  | IfExpr
  | IfLetExpr
  | TryExpr
  | MatchExpr
  | Lambda
  | Pipe
  | Group
  | Assign
  | Member
  | Index
  | ListLiteral;

/** A node that is a piece of another node rather than a whole item, statement or expression. */
export type Aux =
  | Param
  | GenericParam
  | FnSig
  | FieldDecl
  | VariantDecl
  | AgentItem
  | TaskDecl
  | CatchClause
  | Arg
  | MatchArm
  | PatField
  | ListLiteral
  | RecordLiteral;

/** Every AST node. */
export type AstNode = SourceFile | Decl | Stmt | Expr | Type | Pattern | Aux;

// ---- helpers ---------------------------------------------------------------------------------

const NODE_KIND_SET: ReadonlySet<string> = new Set<string>(AST_NODE_KINDS);

/** True when `value` is an AST node: an object with a known `kind` and a `span`. */
export function isAstNode(value: unknown): value is AstNode {
  if (typeof value !== "object" || value === null) return false;
  if (!("kind" in value) || !("span" in value)) return false;
  const kind = (value as { readonly kind: unknown }).kind;
  return typeof kind === "string" && NODE_KIND_SET.has(kind);
}

/** The child nodes of `node`, in the order the node holds them (scalars such as names, operators
 *  and flags are not nodes, so they are skipped). Useful for walks and for the S-004 coverage
 *  check; the lowering itself never needs it. */
export function astChildren(node: AstNode): AstNode[] {
  const out: AstNode[] = [];
  const record = node as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (isAstNode(value)) out.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) out.push(item);
    }
  }
  return out;
}
