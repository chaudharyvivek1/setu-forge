/** Setu frontend — lossless concrete syntax tree (CST): node kinds, node type and helpers.
 *
 * The parser (WP-003) builds this tree. Every token the lexer produced is kept as a leaf,
 * together with the trivia it carries, so concatenating the leaves reproduces the source text
 * byte-for-byte and the formatter can round-trip (PASS-003).
 * Plan: PASS-003 (parser), GRAM-003 (expressions), GRAM-004 (statements), GRAM-018 (ambiguities).
 * Spans are UTF-8 byte offsets into the source text, 0-based and half-open [start, end); a node's
 * span runs from the start of its first leaf to the end of its last leaf, trivia excluded.
 */

import type { Span, Token } from "./token.js";

/** Every kind of node the parser builds.
 *
 * Expression productions follow GRAM-003 (`literal`, `ident`, `call`, `binary`, `unary`, `ifExpr`,
 * `matchExpr`, `lambda`, `pipe`); statement productions follow GRAM-004 (`letStmt`, `exprStmt`,
 * `ifStmt`, `forStmt`, `whileStmt`, `returnStmt`, `tryStmt`, `throwStmt`, `deferStmt`, `guardStmt`,
 * `block`). The remaining kinds are the pieces those productions are made of, plus `error` for
 * tokens kept by panic-mode recovery.
 *
 * A labelled loop (LANG-049) adds no kind: the label's `ident` and `:` leaves are the first
 * children of the `forStmt`/`whileStmt` node, before its `for`/`while` keyword.
 */
export type CstNodeKind =
  // the whole file
  | "sourceFile"
  // expressions (GRAM-003)
  | "literal"
  | "ident"
  | "call"
  | "arg"
  | "binary"
  | "unary"
  | "ifExpr"
  /** `'if' 'let' pat '=' expr block ['else' (block | ifExpr)]`: the `if let` expression. */
  | "ifLetExpr"
  /** `expr '?'`: the propagation (try) postfix operator (LANG-068). It binds tighter than every
   *  binary operator and sits in the postfix chain, after a call or member access. A `?` that
   *  follows a *type* is `typeOptional` (GRAM-002), a different production. */
  | "tryExpr"
  | "elseClause"
  | "matchExpr"
  | "matchArm"
  | "lambda"
  | "param"
  | "pipe"
  | "group"
  | "assign"
  | "member"
  | "index"
  | "typeRef"
  // statements (GRAM-004)
  | "letStmt"
  | "exprStmt"
  | "ifStmt"
  | "forStmt"
  | "whileStmt"
  | "returnStmt"
  | "tryStmt"
  | "catchClause"
  | "throwStmt"
  | "deferStmt"
  | "guardStmt"
  /** `'break' [ident]` — leaves the innermost loop (LANG-048), or the loop the label names
   *  (LANG-049: `break outer`). The label, when there is one, is the `ident` leaf after the
   *  keyword; whether it names an enclosing labelled loop is the type checker's question. */
  | "breakStmt"
  /** `'continue' [ident]` — skips to the next iteration of the innermost loop (LANG-048), or of
   *  the loop the label names (LANG-049). */
  | "continueStmt"
  | "block"
  /** The last expression of a block, with no trailing semicolon: the block's value (GRAM-004). */
  | "blockValue"
  // declarations (GRAM-005)
  | "moduleDecl"
  | "importDecl"
  | "fnDecl"
  | "structDecl"
  | "enumDecl"
  | "traitDecl"
  | "implDecl"
  | "typeAlias"
  | "constDecl"
  | "agentDecl"
  | "macroDecl"
  /** `fieldDecl = ident ':' type` inside a struct body (GRAM-005). */
  | "fieldDecl"
  /** `variantDecl = ident [ '(' [ type { ',' type } ] ')' ]` inside an enum body (GRAM-005). */
  | "variantDecl"
  /** `fnSig = 'fn' ident '(' params ')' [ '->' type ] [effects]` inside a trait body. */
  | "fnSig"
  /** `'tools' ':' list` or `'budget' ':' record` inside an agent body (GRAM-009). */
  | "agentItem"
  /** `taskDecl = 'task' ident '(' params ')' '->' type block` inside an agent body (GRAM-009). */
  | "taskDecl"
  /** `generic = '[' ident { ':' bound } { ',' ident { ':' bound } } ']'` (GRAM-007). */
  | "generic"
  /** One `ident [ ':' bound ]` of a generic parameter list. */
  | "genericParam"
  /** `effects = 'effect' '[' effectName { ',' effectName } ']'` (GRAM-008). */
  | "effects"
  // types (GRAM-002)
  /** `type '|' type`, left-associative: the union of two types. */
  | "typeUnion"
  /** `type '?'`: an optional type. It binds tighter than `|`, so `A? | B` is `(A?) | B`. */
  | "typeOptional"
  /** `fnType = 'fn' '(' [type { ',' type }] ')' '->' type`. */
  | "fnType"
  // patterns (GRAM-006)
  /** `_`: the catch-all pattern. */
  | "wildcardPat"
  /** A name that binds the matched value. */
  | "identPat"
  /** A literal pattern: a number, a string, a character, a byte, `true`, `false` or `none`. */
  | "literalPat"
  /** `enumPat = ident '.' ident`. */
  | "enumPat"
  /** `structPat = ident '{' [ patField { ',' patField } ] '}'`. */
  | "structPat"
  /** One `ident [ ':' pat ]` of a struct pattern. */
  | "patField"
  /** `tuplePat = '(' [ pat { ',' pat } ] ')'`. */
  | "tuplePat"
  /** `listPat = '[' [ pat { ',' pat } ] ']'`. */
  | "listPat"
  /** `pat '|' pat`, left-associative: an or-pattern. */
  | "orPat"
  /** `ident '@' pat`: bind the name and match the inner pattern (GRAM-006). */
  | "atPat"
  /** `pat 'if' expr`: the pattern and its guard. */
  | "guardPat"
  // literals (GRAM-011)
  /** `list = '[' [ expr { ',' expr } ] ']'` — a list literal. Two shapes share this kind: an
   *  expression list literal, whose children are the element expressions (and the `[`, `,` and
   *  `]` leaves), and an agent's `tools: [...]` item, which the parser keeps whole as leaves
   *  (GRAM-009; the agent checker reads its text). */
  | "listLiteral"
  /** An agent's `budget: {...}` item, kept whole as leaves. */
  | "recordLiteral"
  // recovery
  /** Tokens the parser could not place in the grammar; kept so the tree stays lossless. */
  | "error";

/** A leaf: one token from the lexer, with the leading trivia it carries. */
export interface CstLeaf {
  readonly kind: "token";
  readonly token: Token;
  readonly span: Span;
}

/** A child of a node: either a nested node or a token leaf. */
export type CstChild = CstNode | CstLeaf;

/** A node of the tree: its kind, its children in source order, and the span it covers. */
export interface CstNode {
  readonly kind: CstNodeKind;
  readonly children: readonly CstChild[];
  readonly span: Span;
}

/** Wrap one lexer token as a leaf. The token keeps its trivia, so the tree stays lossless. */
export function cstLeaf(token: Token): CstLeaf {
  return { kind: "token", token, span: token.span };
}

/** Build a node from its children, deriving the span from the first and last child.
 *  An empty node has a zero-width span at `emptyAt`. */
export function cstNode(kind: CstNodeKind, children: readonly CstChild[], emptyAt = 0): CstNode {
  const first = children[0];
  const last = children[children.length - 1];
  const span: Span =
    first !== undefined && last !== undefined
      ? { start: first.span.start, end: last.span.end }
      : { start: emptyAt, end: emptyAt };
  return { kind, children, span };
}

/** True when the child is a nested node rather than a token leaf. */
export function isCstNode(child: CstChild): child is CstNode {
  return child.kind !== "token";
}

/** The source text of one leaf: its leading trivia followed by the token itself. */
function leafText(leaf: CstLeaf): string {
  let out = "";
  for (const piece of leaf.token.trivia) out += piece.text;
  return out + leaf.token.text;
}

/** The full source text of a node: every leaf's trivia and text, in source order.
 *
 * For a tree built by `parse`, `cstText(tree)` reproduces the input text byte-for-byte
 * (except trailing trivia after the last token, which the lexer drops before the parser sees it).
 */
export function cstText(node: CstNode | CstLeaf): string {
  if (node.kind === "token") return leafText(node);
  let out = "";
  for (const child of node.children) out += cstText(child);
  return out;
}

/** Every token leaf of a node, in source order. */
export function cstLeaves(node: CstNode | CstLeaf): CstLeaf[] {
  if (node.kind === "token") return [node];
  const leaves: CstLeaf[] = [];
  for (const child of node.children) {
    for (const leaf of cstLeaves(child)) leaves.push(leaf);
  }
  return leaves;
}
