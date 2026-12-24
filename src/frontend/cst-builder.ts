/** Setu frontend — CST builder: the API a parser uses to wrap tokens into nodes.
 *
 * The builder is the one place where "lossless" can be enforced mechanically: it owns a cursor
 * over the token stream, and a token can only enter the tree by being consumed at that cursor,
 * in source order, exactly once. `end()` then refuses a tree that left any token behind, so a
 * tree built through this API always carries every token and its trivia — which is what makes
 * `cstText(tree)` reproduce the source (PASS-003, T-006).
 *
 * Pure and typed: an instance holds all its state, nothing lives at module level, the same
 * tokens and the same calls always give the same tree, and the module adds no dependency.
 * Plan: PASS-003 (parser), T-006 (CST losslessness), GRAM-014 (comments are trivia).
 *
 * Usage:
 *
 *   const b = cstBuilder(tokens);
 *   b.startNode("sourceFile");
 *   b.startNode("exprStmt");
 *   b.startNode("literal");
 *   b.token();                       // consumes the next token as a leaf
 *   b.child(b.finishNode());         // `literal` is a child of `exprStmt`
 *   b.child(b.finishNode());         // `exprStmt` is a child of `sourceFile`
 *   const tree = b.end();            // throws if a token was dropped
 */

import {
  cstLeaf,
  cstNode,
  type CstChild,
  type CstNode,
  type CstNodeKind,
} from "./cst.js";
import type { Token } from "./token.js";

/** Raised when the builder is used in a way that would lose or reorder a token.
 *
 * This is a programming error in the parser, never a source-level diagnostic: the builder has
 * no span to report, because the fault is in the caller's bookkeeping, not in the input. */
export class CstBuilderError extends Error {
  constructor(message: string) {
    super(`cst-builder: ${message}`);
    this.name = "CstBuilderError";
  }
}

/** A node under construction: its kind and the children pushed so far. */
interface Frame {
  readonly kind: CstNodeKind;
  readonly children: CstChild[];
}

/** Options for `CstBuilder.end`. */
export interface CstBuilderEndOptions {
  /** Byte offset a zero-width root sits at when it has no children. Defaults to the builder's. */
  readonly emptyAt?: number;
  /** When false, tokens left unconsumed are allowed (a deliberately partial parse).
   *  Defaults to true: the tree must cover the whole token stream. */
  readonly requireAllTokens?: boolean;
}

/** A CST node builder over one token stream.
 *
 * The stack of open nodes is the parser's nesting; `token()` consumes the next token and pushes
 * it as a leaf of the innermost open node; `child()` pushes an already finished node; `finishNode()`
 * closes the innermost node and hands it back for the caller to place; `end()` closes the root and
 * checks that every token was used. */
export class CstBuilder {
  private readonly tokens: readonly Token[];
  private readonly emptyAt: number;
  private pos = 0;
  private readonly stack: Frame[] = [];

  /** `tokens` is the whole stream to cover; `emptyAt` is where a zero-width node sits. */
  constructor(tokens: readonly Token[] = [], emptyAt = 0) {
    this.tokens = tokens;
    this.emptyAt = emptyAt;
  }

  // ---- reading the stream (no tree effect) ----

  /** How many nodes are open right now (0 before `startNode`, 1 for the root, more inside). */
  get depth(): number {
    return this.stack.length;
  }

  /** How many tokens have been consumed into the tree so far. */
  get consumed(): number {
    return this.pos;
  }

  /** The token at `offset` from the cursor, or undefined past the end of the stream. */
  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  /** True when the cursor has reached the end of the token stream. */
  atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  /** The tokens not yet consumed, in source order: what `end()` would complain about. */
  unconsumed(): Token[] {
    return this.tokens.slice(this.pos);
  }

  // ---- building the tree ----

  /** Open a node of `kind`; its children are what is pushed until `finishNode`. */
  startNode(kind: CstNodeKind): this {
    this.stack.push({ kind, children: [] });
    return this;
  }

  /** Consume the next token and push it as a leaf of the innermost open node.
   *  Returns the token. Throws when the stream is exhausted — a token cannot be invented. */
  token(): Token {
    const tok = this.tokens[this.pos];
    if (tok === undefined) {
      throw new CstBuilderError("token() past the end of the token stream");
    }
    this.pos += 1;
    this.top().children.push(cstLeaf(tok));
    return tok;
  }

  /** Push an already built child — a nested node or a token leaf — onto the innermost open node. */
  child(child: CstChild): this {
    this.top().children.push(child);
    return this;
  }

  /** Close the innermost node and hand it back. It is NOT attached to its parent: the caller
   *  decides where it goes, which is what lets a parser re-parent a finished node. */
  finishNode(emptyAt = this.emptyAt): CstNode {
    const frame = this.stack.pop();
    if (frame === undefined) throw new CstBuilderError("finishNode() with no open node");
    return cstNode(frame.kind, frame.children, emptyAt);
  }

  /** `startNode(kind)`, run `body`, `finishNode()` — the common case in one call.
   *  The finished node is returned unattached, exactly as with `finishNode`. */
  wrap(kind: CstNodeKind, body: (builder: CstBuilder) => void, emptyAt = this.emptyAt): CstNode {
    this.startNode(kind);
    body(this);
    return this.finishNode(emptyAt);
  }

  /** Close the root and return it, insisting the tree is complete: one open node, and — unless
   *  `requireAllTokens` is false — every token of the stream consumed. Throws otherwise. */
  end(options: CstBuilderEndOptions = {}): CstNode {
    const requireAllTokens = options.requireAllTokens ?? true;
    const emptyAt = options.emptyAt ?? this.emptyAt;
    if (this.stack.length !== 1) {
      throw new CstBuilderError(
        `end() needs exactly one open node (the root), found ${this.stack.length}`,
      );
    }
    if (requireAllTokens) {
      const first = this.tokens[this.pos];
      if (first !== undefined) {
        throw new CstBuilderError(
          `end() left ${this.tokens.length - this.pos} token(s) out of the tree; ` +
            `first is ${first.kind} ${JSON.stringify(first.text)} at token ${this.pos}`,
        );
      }
    }
    return this.finishNode(emptyAt);
  }

  // ---- internals ----

  /** The innermost open node; throws when nothing is open, so a stray child cannot be lost. */
  private top(): Frame {
    const frame = this.stack[this.stack.length - 1];
    if (frame === undefined) throw new CstBuilderError("no open node: call startNode() first");
    return frame;
  }
}

/** A builder over `tokens`, with a zero-width node sitting at `emptyAt` (default 0). */
export function cstBuilder(tokens: readonly Token[] = [], emptyAt = 0): CstBuilder {
  return new CstBuilder(tokens, emptyAt);
}
