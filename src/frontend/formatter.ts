/** Setu frontend — the formatter: a CST in, canonical Setu source out.
 *
 * The formatter walks the concrete syntax tree the parser (WP-003/WP-004) built and lays it out
 * with the document algebra in `doc.ts`. It is a *layout* pass: it never adds, drops or reorders
 * a token, so `parse(lex(format(x)))` is the same tree as `parse(lex(x))` — the T-007 property.
 * Whitespace and line breaks are recomputed from the tree, so formatting is also idempotent.
 * Plan: RES-025 (formatter design), T-007 (formatter round-trip), PASS-003 (lossless CST).
 *
 * ## Entry points
 *
 * `format(source)` is the entry point: it lexes and parses the source and formats the tree, the
 * same way the rest of the frontend composes `lex` then `parse`. `formatTree(tree)` formats a CST
 * the caller already has (the CLI and the LSP will want that), and `formatTokens(tokens)` does the
 * `parse` step for them. All three are pure: the same input always gives the same text.
 *
 * ## What the layout keeps and what it recomputes
 *
 * - Every token the lexer emitted is kept, in order, with its own text. Token *positions* change;
 *   token *spelling* does not.
 * - Whitespace between tokens is recomputed by `needsSpace`: one space between tokens, except
 *   where the pair would read wrong (`f(x)`, `a.b`, `a: int`, `int?`, `_ => x`).
 * - Line breaks are recomputed from the tree, never copied from the input:
 *   - a *hard* brace container — a block, a `match` body, a declaration body — puts one item per
 *     line, indented by `indent` columns;
 *   - a *soft* container — `( … )`, `[ … ]`, a record literal, a struct pattern — is a `group`:
 *     one line when it fits in `width` columns, one item per line when it does not;
 *   - statements and declarations at file level get a line each, and the file ends with a newline.
 * - Comments are trivia on the token they precede, and are kept: a comment that shared a line
 *   with the token before it stays on that line, any other comment gets a line of its own. A line
 *   comment always ends its line. Blank lines are not preserved: they carry no meaning here.
 * - Newline *tokens* (the parser keeps them as leaves) are dropped: the layout above decides
 *   where the breaks go, which is what makes formatting idempotent.
 *
 * ## Known gaps this pass inherits from the lexer (WP-002), not bugs here
 *
 * The lexer drops the trivia that no token follows (so a comment at the very end of a file, or a
 * trailing blank line, never reaches the CST) and a leading BOM. The formatter therefore cannot
 * keep those bytes; it formats exactly the tokens the lexer emitted. See `tests/frontend/
 * cst.test.ts` ("known lexer gap") and the same note in `summary.md` of WP-006.
 */

import {
  isCstNode,
  type CstChild,
  type CstLeaf,
  type CstNode,
  type CstNodeKind,
} from "./cst.js";
import {
  cat,
  concat,
  group,
  hardline,
  join,
  line,
  nest,
  render,
  softline,
  text,
  type Doc,
} from "./doc.js";
import { lex } from "./lexer.js";
import { parse } from "./parser.js";
import type { Token, TokenKind } from "./token.js";

/** The indentation, in columns, of one nesting level. */
export const DEFAULT_INDENT = 2;

/** The width, in columns, that a soft container tries to fit into. */
export const DEFAULT_WIDTH = 80;

/** How the formatter lays a tree out. */
export interface FormatOptions {
  /** Columns a soft container may use on one line. Default 80. */
  readonly width?: number;
  /** Columns of indentation per nesting level. Default 2. */
  readonly indent?: number;
}

/** The resolved options: what the walker actually uses. */
interface Layout {
  readonly width: number;
  readonly indent: number;
}

/** Every token kind that takes no space before it: `a, b`, `a: int`, `a.b`, `int?`. */
const NO_SPACE_BEFORE: ReadonlySet<string> = new Set<string>([
  ",",
  ";",
  ":",
  ")",
  "]",
  "}",
  ".",
  "?",
]);

/** Every token kind that takes no space after it: `f(x)`, `[1]`, `a.b`. */
const NO_SPACE_AFTER: ReadonlySet<string> = new Set<string>(["(", "[", "."]);

/** The prefix operators and the propagation `?`: two of them are never written against each
 *  other, because the pair would read as one token or as a run of signs.
 *
 *  - `?` followed by `?` would be `??`, which is a *different* token kind (the null-coalescing
 *    operator): `print(x? ?)` is two propagations, `print(x??)` is a parse error.
 *  - `-` `-`, `+` `+`, `!` `!` and the mixed pairs are two nested unary operators: `- -8` is
 *    `-( -8 )`, and writing it `--8` reads as one operator that the lexer does not have today
 *    but that a later grammar may add.
 *
 *  The space is a layout choice only: the tokens, their order and their spelling are unchanged. */
const KEEP_APART: ReadonlySet<string> = new Set<string>(["-", "+", "!", "?"]);

/** Token kinds that an opening `(` or `[` glues to: `f(x)`, `fn f(x)`, `list[int]`, `items[0]`. */
const GLUES_TO_OPENER: ReadonlySet<string> = new Set<string>([
  "ident",
  ")",
  "]",
  "int",
  "float",
  "string",
  "rawString",
  "multilineString",
  "char",
  "byte",
  "?",
]);

/** The closing token kind of each opening one. */
const CLOSE_OF: ReadonlyMap<TokenKind, TokenKind> = new Map<TokenKind, TokenKind>([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);

/** The kinds whose `{ … }` body is laid out one item per line, because its items are statements,
 *  arms or declarations: a break there is a separator, not a space. Everything else — a record
 *  literal, a struct pattern, a brace inside a recovery node — is a soft container. */
const SOFT_BRACE_OWNERS: ReadonlySet<CstNodeKind> = new Set<CstNodeKind>([
  "recordLiteral",
  "structPat",
]);

/** A token the formatter has just written: what the next token is spaced against. */
interface Emitted {
  readonly kind: TokenKind | "comment";
  readonly text: string;
  readonly noSpaceAfter: boolean;
}

/** Should a space go between `prev` and a token of kind `next` inside `nextParent`? */
function needsSpace(
  prev: Emitted,
  next: TokenKind | "comment",
  nextParent: CstNodeKind | null,
): boolean {
  // Two prefix operators (or two `?`) never touch: see `KEEP_APART`. This has to come before
  // the `noSpaceAfter` check, which is what glues a unary operator to its own operand.
  if (KEEP_APART.has(prev.kind) && KEEP_APART.has(next)) return true;
  if (prev.noSpaceAfter) return false;
  if (next === "comment") return true;
  if (NO_SPACE_BEFORE.has(next)) return false;
  if (NO_SPACE_AFTER.has(prev.kind)) return false;
  // `(` and `[` glue to the value in front of them, and only to that. `fn(x: int)` too.
  if (next === "(" || next === "[") {
    if (prev.kind === "keyword" && prev.text === "fn") return false;
    return !GLUES_TO_OPENER.has(prev.kind);
  }
  // The arrow of a match arm is the two tokens `=` and `>` with nothing between them.
  if (prev.kind === "=" && next === ">" && nextParent === "matchArm") return false;
  return true;
}

/** The comment trivia of a leaf, in source order. Whitespace and newlines are dropped. */
function commentsOf(leaf: CstLeaf): readonly { readonly kind: string; readonly text: string }[] {
  const out: { readonly kind: string; readonly text: string }[] = [];
  for (const piece of leaf.token.trivia) {
    if (piece.kind === "whitespace" || piece.kind === "newline") continue;
    out.push({ kind: piece.kind, text: piece.text });
  }
  return out;
}

/** True for a comment that runs to the end of its line and so must be followed by a break. */
function endsLine(kind: string): boolean {
  return kind === "lineComment" || kind === "docComment";
}

/** The accumulator the walker writes into: a list of docs plus the spacing state.
 *
 * Keeping the state here (rather than in a string) is what lets a group be opened around a range
 * of already-built docs: `mark` / `take` / `wrapGroupSince` slice the list. */
class Sink {
  private readonly parts: Doc[] = [];
  private prev: Emitted | null = null;
  /** True at the start of the file and right after a newline token leaf was visited. */
  private afterNewlineLeaf = true;

  /** The current length of the doc list, to slice from later. */
  mark(): number {
    return this.parts.length;
  }

  /** Append a finished doc. It does not change the spacing state. */
  push(doc: Doc): void {
    if (doc.kind !== "empty") this.parts.push(doc);
  }

  /** Take everything written since `mark` out of the list, as one doc, and start a new line. */
  take(mark: number): Doc {
    const taken = this.parts.splice(mark);
    this.prev = null;
    return cat(taken);
  }

  /** Wrap everything written since `mark` in a group. */
  wrapGroupSince(mark: number): void {
    const taken = this.parts.splice(mark);
    this.parts.push(group(cat(taken)));
  }

  /** Begin a new line: the next token takes no space in front of it. */
  startLine(): void {
    this.prev = null;
  }

  /** The doc built so far. */
  doc(): Doc {
    return cat(this.parts);
  }

  /** Write one token leaf: its comments, then the token itself. */
  token(leaf: CstLeaf, parent: CstNodeKind | null, noSpaceAfter = false): void {
    if (this.comments(leaf)) this.hardline();
    this.put(leaf.token.text, leaf.token.kind, parent, noSpaceAfter);
    this.afterNewlineLeaf = leaf.token.kind === "newline";
  }

  /** Write a comment on its own, separated from what came before it. */
  comment(value: string): void {
    this.put(value, "comment", null, false);
  }

  /** Write the comments a newline leaf carries, inline, breaking the line after a line comment.
   *  Used where the surrounding construct has no line of its own to put them on. */
  newlineLeafComments(leaf: CstLeaf): void {
    this.visitNewlineLeaf();
    for (const piece of commentsOf(leaf)) {
      this.put(piece.text, "comment", null, false);
      if (endsLine(piece.kind)) this.hardline();
    }
  }

  /** Visit a newline token leaf. Returns true when it starts a line of its own, i.e. when the
   *  previous leaf was a newline too — a comment it carries is then not a trailing comment. */
  visitNewlineLeaf(): boolean {
    const ownLine = this.afterNewlineLeaf;
    this.afterNewlineLeaf = true;
    return ownLine;
  }

  hardline(): void {
    if (this.parts[this.parts.length - 1] === hardline) return;
    this.parts.push(hardline);
    this.prev = null;
  }

  line(): void {
    if (this.parts[this.parts.length - 1] === hardline) return;
    this.parts.push(line);
    this.prev = null;
  }

  softline(): void {
    if (this.parts[this.parts.length - 1] === hardline) return;
    this.parts.push(softline);
    this.prev = null;
  }

  private put(
    value: string,
    kind: TokenKind | "comment",
    parent: CstNodeKind | null,
    noSpaceAfter: boolean,
  ): void {
    if (this.prev !== null && needsSpace(this.prev, kind, parent)) this.parts.push(text(" "));
    this.parts.push(text(value));
    this.prev = { kind, text: value, noSpaceAfter };
  }

  /** Write the comment trivia of a leaf. True when one of them ends its line. */
  private comments(leaf: CstLeaf): boolean {
    let broke = false;
    for (const piece of commentsOf(leaf)) {
      this.put(piece.text, "comment", null, false);
      if (endsLine(piece.kind)) broke = true;
    }
    return broke;
  }
}

// ---- the walker ----

/** Format one source string. Lexes, parses and formats the tree; never throws on a file the
 *  parser could recover from. */
export function format(source: string, options: FormatOptions = {}): string {
  return formatTokens(lex(source).tokens, options);
}

/** Format a token stream: parses it and formats the tree the parser builds. */
export function formatTokens(tokens: readonly Token[], options: FormatOptions = {}): string {
  return formatTree(parse(tokens).tree, options);
}

/** Format a concrete syntax tree. */
export function formatTree(tree: CstNode, options: FormatOptions = {}): string {
  const layout: Layout = {
    width: options.width ?? DEFAULT_WIDTH,
    indent: options.indent ?? DEFAULT_INDENT,
  };
  const sink = new Sink();
  renderFile(tree, sink, layout);
  return render(sink.doc(), layout.width);
}

/** The file: one line per statement or declaration, and a newline at the end. */
function renderFile(node: CstNode, sink: Sink, layout: Layout): void {
  if (node.kind !== "sourceFile") {
    // A tree that is not a file (the LSP may hand over a sub-tree): lay it out as it is.
    renderNode(node, sink, layout);
    return;
  }
  const lines = renderLines(node.children, sink, layout);
  if (lines.length === 0) return;
  sink.push(join(hardline, lines));
  sink.push(hardline);
}

/** One node: a file, or a sequence of children with its containers laid out. */
function renderNode(node: CstNode, sink: Sink, layout: Layout): void {
  if (node.kind === "sourceFile") {
    renderFile(node, sink, layout);
    return;
  }
  renderSequence(node, sink, layout);
}

/** A node's children in source order: nodes as they come, tokens spaced, and any balanced
 *  `( … )`, `[ … ]` or `{ … }` among them laid out as a container. */
function renderSequence(node: CstNode, sink: Sink, layout: Layout): void {
  const children = node.children;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child === undefined) continue;
    if (isCstNode(child)) {
      renderNode(child, sink, layout);
      continue;
    }
    if (child.token.kind === "newline") {
      sink.newlineLeafComments(child);
      continue;
    }
    const close = findMatchingClose(children, i);
    if (close > i) {
      renderContainer(node, children, i, close, sink, layout);
      i = close;
      continue;
    }
    // A unary operator is written against its operand: `-x`, `!done`.
    sink.token(child, node.kind, node.kind === "unary" && i === 0);
  }
}

/** The index of the token that closes the opener at `openIndex`, among the same node's children,
 *  or -1 when the node does not contain it (a recovery node, or an unbalanced delimiter). */
function findMatchingClose(children: readonly CstChild[], openIndex: number): number {
  const open = children[openIndex];
  if (open === undefined || isCstNode(open)) return -1;
  const closeKind = CLOSE_OF.get(open.token.kind);
  if (closeKind === undefined) return -1;
  let depth = 0;
  for (let i = openIndex; i < children.length; i += 1) {
    const child = children[i];
    if (child === undefined || isCstNode(child)) continue;
    if (child.token.kind === open.token.kind) depth += 1;
    else if (child.token.kind === closeKind) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Lay out one delimited container: hard braces one item per line, everything else as a group. */
function renderContainer(
  owner: CstNode,
  children: readonly CstChild[],
  openIndex: number,
  closeIndex: number,
  sink: Sink,
  layout: Layout,
): void {
  const open = children[openIndex];
  const close = children[closeIndex];
  if (open === undefined || close === undefined || isCstNode(open) || isCstNode(close)) return;
  const inner = children.slice(openIndex + 1, closeIndex);
  if (open.token.kind === "{" && !SOFT_BRACE_OWNERS.has(owner.kind)) {
    renderHardBraces(owner, open, close, inner, sink, layout);
    return;
  }
  renderSoftContainer(owner, open, close, inner, sink, layout);
}

/** `{ … }` of a block, a match body or a declaration body: one item per line. */
function renderHardBraces(
  owner: CstNode,
  open: CstLeaf,
  close: CstLeaf,
  inner: readonly CstChild[],
  sink: Sink,
  layout: Layout,
): void {
  sink.token(open, owner.kind);
  const lines = renderLines(inner, sink, layout);
  if (lines.length === 0) {
    sink.token(close, owner.kind);
    return;
  }
  sink.push(nest(layout.indent, concat(hardline, join(hardline, lines))));
  sink.hardline();
  sink.token(close, owner.kind);
}

/** `( … )`, `[ … ]`, a record literal or a struct pattern: a group that breaks when too wide. */
function renderSoftContainer(
  owner: CstNode,
  open: CstLeaf,
  close: CstLeaf,
  inner: readonly CstChild[],
  sink: Sink,
  layout: Layout,
): void {
  const mark = sink.mark();
  sink.token(open, owner.kind);
  if (!hasContent(inner)) {
    sink.token(close, owner.kind);
    sink.wrapGroupSince(mark);
    return;
  }
  // A brace container that is not a block (`{ steps: 10 }`) keeps a space inside its braces; a
  // parenthesised or bracketed one (`f(a)`, `[1, 2]`) does not.
  const padded = open.token.kind === "{";
  const pad = (): void => {
    if (padded) sink.line();
    else sink.softline();
  };
  const innerMark = sink.mark();
  pad();
  renderSoftContents(owner, inner, sink, layout);
  sink.push(nest(layout.indent, sink.take(innerMark)));
  pad();
  sink.token(close, owner.kind);
  sink.wrapGroupSince(mark);
}

/** The contents of a soft container: children in order, one soft break after each comma. */
function renderSoftContents(
  owner: CstNode,
  inner: readonly CstChild[],
  sink: Sink,
  layout: Layout,
): void {
  for (let i = 0; i < inner.length; i += 1) {
    const child = inner[i];
    if (child === undefined) continue;
    if (isCstNode(child)) {
      renderNode(child, sink, layout);
      continue;
    }
    if (child.token.kind === "newline") {
      sink.newlineLeafComments(child);
      continue;
    }
    const close = findMatchingClose(inner, i);
    if (close > i) {
      renderContainer(owner, inner, i, close, sink, layout);
      i = close;
      continue;
    }
    sink.token(child, owner.kind, owner.kind === "unary" && i === 0);
    if (child.token.kind === ",") sink.line();
  }
}

/** True when a container has anything in it besides newline tokens. */
function hasContent(inner: readonly CstChild[]): boolean {
  for (const child of inner) {
    if (isCstNode(child)) return true;
    if (child.token.kind !== "newline") return true;
    if (commentsOf(child).length > 0) return true;
  }
  return false;
}

/** The "lines" of a list of children: one per node, comments on lines of their own (or at the
 *  end of the line they shared with a token), and stray separators (`;`, `,`) kept on the line
 *  they follow. This is what makes a block, a match body and the file itself one item per line. */
function renderLines(children: readonly CstChild[], sink: Sink, layout: Layout): Doc[] {
  const lines: Doc[] = [];
  let mark = sink.mark();
  const flush = (): void => {
    if (sink.mark() === mark) return;
    lines.push(sink.take(mark));
    mark = sink.mark();
  };
  for (const child of children) {
    if (isCstNode(child)) {
      flush();
      mark = sink.mark();
      sink.startLine();
      renderNode(child, sink, layout);
      continue;
    }
    if (child.token.kind === "newline") {
      const ownLine = sink.visitNewlineLeaf();
      const comments = commentsOf(child);
      if (comments.length === 0) continue;
      if (ownLine || sink.mark() === mark) {
        flush();
        for (const piece of comments) lines.push(text(piece.text));
      } else {
        for (const piece of comments) sink.comment(piece.text);
        flush();
      }
      continue;
    }
    sink.token(child, null);
  }
  flush();
  return lines;
}
