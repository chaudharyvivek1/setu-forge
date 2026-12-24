/** Setu compiler — the incremental session (WP-044).
 *
 * A thin, small API over `IncrementalGraph` for a caller that thinks in files and queries rather
 * than in nodes and edges: name an input, give it a content hash, define queries over it, read a
 * query's result, read the counters.
 *
 * Plan: PASS-041 (the incremental engine: "decides what to re-run after an edit using the query
 * graph and content hashes"), ADR-040 ("passes are queries keyed by content hash"), LONG-011 (a
 * cache is keyed by the hash of the content, never by a path or a timestamp).
 *
 * ```ts
 * const session = new IncrementalSession();
 * const src = session.input("a.setu");                 // an input named "a.setu"
 * session.setInputContent("a.setu", "fn a() -> Int { 1 }\n");
 * const parsed = session.defineQuery({
 *   kind: "parse", key: "a.setu", deps: [src],
 *   compute: (deps) => ({ text: deps.get(src) as string }),
 * });
 * session.get(parsed);                                  // computes
 * session.stats();                                      // { computed: 1, reused: 0, invalidated: 0 }
 * session.get(parsed);                                  // reused
 * ```
 *
 * The session owns nothing else: no file reads, no caching of its own. `setInputContent` hashes
 * the text with `contentHash` and hands the hash to the graph, so a caller that reads a file has
 * one place to compute its hash and one place to set it.
 */

import {
  IncrementalGraph,
  contentHash,
  type ContentHash,
  type GraphOptions,
  type GraphSnapshot,
  type NodeSnapshot,
  type QuerySpec,
  type QueryStats,
} from "./graph.js";

/** A query as the session takes it: the same shape as `QuerySpec` (`kind`, `key`, `deps`,
 *  `compute`, optional `hash`). Spelled out so a caller can import one name. */
export type SessionQuerySpec<T> = QuerySpec<T>;

/** The session API over an `IncrementalGraph`. */
export class IncrementalSession {
  /** The graph the session drives. Exposed so a caller can walk edges or snapshot directly. */
  readonly graph: IncrementalGraph;

  constructor(options: GraphOptions = {}) {
    this.graph = new IncrementalGraph(options);
  }

  /** Declare the input `name` (idempotent) and return its node id. */
  input(name: string): string {
    return this.graph.declareInput(name);
  }

  /** Set the input's content hash, with the hash itself as the input's value. Returns true when
   *  the hash changed, false when it was already that value. */
  setInput(name: string, hash: ContentHash): boolean {
    return this.graph.setInputHash(name, hash);
  }

  /** Set the input's value to `content` and its content hash to the hash of that text. Returns
   *  true when the hash changed, false when the content was already that. This is the
   *  content-hash invalidation the plan asks for: one changed byte changes the hash. */
  setInputContent(name: string, content: string): boolean {
    return this.graph.setInput(name, content, contentHash(content));
  }

  /** The input's current content hash. */
  inputHash(name: string): ContentHash {
    return this.graph.getInputHash(name);
  }

  /** Define a query and return its node id. Its dependencies are node ids: an input's
   *  (`input(name)`) or another query's. Declare the inputs and the dependencies first. */
  defineQuery<T>(spec: SessionQuerySpec<T>): string {
    return this.graph.defineQuery(spec);
  }

  /** Validate the query and return its result. */
  get<T>(id: string): T {
    return this.graph.get<T>(id);
  }

  /** The hash of the query's cached result, as of the last `get`. */
  resultHash(id: string): ContentHash {
    return this.graph.resultHash(id);
  }

  /** The session's counters since the last `resetStats`. */
  stats(): QueryStats {
    return this.graph.stats();
  }

  /** One query's counters since the last `resetStats`. */
  queryStats(id: string): QueryStats {
    return this.graph.queryStats(id);
  }

  /** Zero the counters; the cached results are kept. */
  resetStats(): void {
    this.graph.resetStats();
  }

  /** Force the query to recompute on its next `get` (dependents still cut off on an equal hash). */
  invalidate(id: string): void {
    this.graph.invalidate(id);
  }

  /** Whether a node with this id exists. */
  has(id: string): boolean {
    return this.graph.has(id);
  }

  /** Every node id, sorted. */
  ids(): readonly string[] {
    return this.graph.ids();
  }

  /** The ids this node depends on, in declaration order. */
  dependenciesOf(id: string): readonly string[] {
    return this.graph.dependenciesOf(id);
  }

  /** The ids that depend on this node, sorted. */
  dependentsOf(id: string): readonly string[] {
    return this.graph.dependentsOf(id);
  }

  /** One node as the graph reports it: deps, dependents, result hash and counters. */
  node(id: string): NodeSnapshot {
    return this.graph.nodeSnapshot(id);
  }

  /** The whole graph: epoch, totals and every node sorted by id. */
  snapshot(): GraphSnapshot {
    return this.graph.snapshot();
  }
}
