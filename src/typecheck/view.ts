/** Setu compiler — the typed view an expression check produces (WP-011, PASS-010).
 *
 * The type checker answers "what type does this expression have?" for every node it checks and
 * keeps the answers in one map: node span → type. That map is the typed view: the AST plus the
 * type of each of its expression nodes, which is what PASS-010's output ("typed HIR") is built
 * from in a later work package.
 *
 * The key is the node's span, the same key PASS-006 uses for its identifier bindings
 * (`spanKey`: `"start:end"`), because the AST's nodes are immutable data with no identity of
 * their own and two nodes never share a span.
 */

import type { AstNode, AstNodeKind } from "../frontend/ast.js";
import type { Span } from "../frontend/token.js";
import { renderType, type Type } from "../types/types.js";

/** One entry of the view: the node's span, its kind and its type. */
export interface TypedEntry {
  readonly span: Span;
  readonly kind: AstNodeKind;
  readonly type: Type;
}

/** The typed view: every checked node with its type.
 *
 *   - `entries` is in source order (span start, then span end, then kind), so a snapshot of it is
 *     stable;
 *   - `bySpan` is the same data as a map keyed by `"start:end"`.
 */
export interface TypedView {
  readonly entries: readonly TypedEntry[];
  readonly bySpan: ReadonlyMap<string, Type>;
  /** The type of a node, or `null` when the checker recorded none for it. */
  typeAt(node: AstNode): Type | null;
  /** The type recorded at a span, or `null`. */
  typeAtSpan(span: Span): Type | null;
  /** The type of a node as text (`renderType`), or `null`. */
  typeTextAt(node: AstNode): string | null;
}

/** The key a span is stored under: `"start:end"`. The same shape PASS-006 uses. */
export function typedSpanKey(span: Span): string {
  return `${span.start}:${span.end}`;
}

/** Sort entries into source order: span start, span end, then kind. */
function compareEntries(a: TypedEntry, b: TypedEntry): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.kind === b.kind) return 0;
  return a.kind < b.kind ? -1 : 1;
}

/** Build the view from the entries the checker collected. Two entries at one span keep the last
 *  one recorded (a node is checked once, so this only matters if a caller records twice). */
export function makeTypedView(entries: readonly TypedEntry[]): TypedView {
  const sorted = [...entries].sort(compareEntries);
  const bySpan = new Map<string, Type>();
  for (const entry of sorted) bySpan.set(typedSpanKey(entry.span), entry.type);
  const view: TypedView = {
    entries: sorted,
    bySpan,
    typeAt(node: AstNode): Type | null {
      return view.bySpan.get(typedSpanKey(node.span)) ?? null;
    },
    typeAtSpan(span: Span): Type | null {
      return view.bySpan.get(typedSpanKey(span)) ?? null;
    },
    typeTextAt(node: AstNode): string | null {
      const type = view.bySpan.get(typedSpanKey(node.span));
      return type === undefined ? null : renderType(type);
    },
  };
  return view;
}
