/** Setu compiler — the incremental query graph (WP-044).
 *
 * Plan: PASS-041 (the incremental engine: "decides what to re-run after an edit using the query
 * graph and content hashes"; "It is a query in the incremental graph keyed by the content hash of
 * its input, so an edit re-runs only the queries that depend on the changed file"), ADR-040
 * ("passes are queries keyed by content hash"; "a one-line edit re-runs only the affected
 * queries"), LONG-011 (the stale-cache contract: "the hash is computed from the content, not from
 * a timestamp or a path"; "change one byte, the hash must change").
 *
 * The graph
 * ---------
 * A node is a query: a `(kind, key)` pair with a list of dependencies and a `compute` function.
 * An input is a node of the reserved kind `input`: its key is the input's name, its value is
 * what a dependent reads (a source file's text, say) and its content hash is what validation
 * compares. `setInput(name, value, hash)` sets both, `setInputHash(name, hash)` sets an input
 * whose value is the hash itself, and `setInputContent` in the session hashes the text for you.
 * The caller's contract is that equal hashes stand for equal values: the graph compares hashes
 * and never looks at the value. A dependency is named by the id of the node it refers to
 * (`queryId(kind, key)`), so an edge runs from an input or a query to every query that lists it
 * as a dependency (`dependentsOf` walks that edge in reverse).
 *
 * A node caches three things: the value `compute` returned, the hash of that value, and the hash
 * of each dependency's result at the moment it computed.
 *
 * Validation and early cutoff
 * ---------------------------
 * `get` is pull-based. To validate a node the graph first validates its dependencies, then
 * compares each dependency's *result* hash with the hash it recorded the last time it computed:
 *
 *   - every recorded hash still matches -> the node is reused: `compute` does not run and its
 *     result hash is unchanged (`reused` counts it);
 *   - some dependency's result hash differs (or the node was never computed, or `invalidate`
 *     forced it) -> the node is recomputed (`computed` counts it; if it had a cached result,
 *     `invalidated` counts it too).
 *
 * The comparison is on the dependency's result hash, never on whether the dependency re-ran. A
 * dependency whose own input changed, and whose new result hashes the same as the old one, stops
 * the propagation there: its dependents compare equal and are reused. That is early cutoff.
 *
 * Cycles are impossible by construction: a dependency must already exist when a query is defined,
 * so the definition order is a topological order, and a query that lists itself is rejected.
 *
 * Within one `get` each node is validated once, so a dependency shared by two branches of a
 * diamond is counted once. Across `get` calls nothing is skipped: the second `get` of an
 * unchanged query walks its dependency closure again (no `compute` runs) and counts every node in
 * it as reused. That is the whole cost model — the counters mean the same thing on every call,
 * whatever ran before them.
 *
 * Setting an input's hash to the value it already has is a no-op and invalidates nothing; a
 * changed hash bumps the generation, which is only an observability number (the comparison of
 * hashes is what decides).
 *
 * Purity: the same definitions, the same inputs and the same `get` sequence give the same values,
 * the same result hashes, the same ids and the same counters, in every run. Result hashing is
 * `hashResult`, a sha256 over a canonical serialisation (object keys sorted, `Map` and `Set`
 * order-independent), so it depends on the content and never on insertion order or a path.
 *
 * Errors are `IncrementalError` with a `reason`, not diagnostics: this module is a data structure
 * the compiler calls, and the plan's diagnostic catalogue has no family for it.
 */

import { createHash } from "node:crypto";

/** A content hash: lowercase sha256 hex, as `contentHash` and `hashResult` produce. */
export type ContentHash = string;

/** The reserved kind of an input node. `queryId("input", name)` names the input `name`. */
export const INPUT_KIND = "input";

/** The three counters the graph keeps, per node and in total.
 *
 *   - `computed`    — `compute` ran (first time, or after its input changed);
 *   - `reused`      — a cached result was returned and `compute` did not run;
 *   - `invalidated` — a cached result was discarded: an input's content hash changed, or
 *                     `invalidate` forced the node (a subset of `computed`: a recomputation
 *                     that had a previous result).
 *
 * They are cumulative until `resetStats`.
 */
export interface QueryStats {
  readonly computed: number;
  readonly reused: number;
  readonly invalidated: number;
}

/** Why an `IncrementalError` was raised. `cycle` is a query that lists itself as a dependency;
 *  any other cycle is impossible, because a dependency must exist before the query that uses it. */
export type IncrementalErrorReason =
  | "unknown-query"
  | "bad-dependency"
  | "cycle"
  | "redefinition"
  | "not-a-query"
  | "hash";

/** A misuse of the graph: an unknown id, a cycle, a duplicate definition, a value that cannot be
 *  hashed. It is a programming error, not a diagnostic about the program under compilation. */
export class IncrementalError extends Error {
  readonly reason: IncrementalErrorReason;

  constructor(reason: IncrementalErrorReason, message: string) {
    super(message);
    this.name = "IncrementalError";
    this.reason = reason;
  }
}

/** The id of the node `(kind, key)`. `kind` carries no `:` (checked by `defineQuery`), so the
 *  first `:` separates the two halves unambiguously and the key may be any text. */
export function queryId(kind: string, key: string): string {
  return `${kind}:${key}`;
}

/** Split an id back into its kind and key. Throws when the id is not one `queryId` produced. */
export function parseQueryId(id: string): { readonly kind: string; readonly key: string } {
  const at = id.indexOf(":");
  if (at <= 0) {
    throw new IncrementalError("unknown-query", `not a query id: ${JSON.stringify(id)}`);
  }
  return { kind: id.slice(0, at), key: id.slice(at + 1) };
}

/** The content hash of a text (a source file's bytes as a string). The hash of the content, never
 *  of a path or a timestamp: one changed byte changes the hash (LONG-011). */
export function contentHash(text: string): ContentHash {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The canonical serialisation `hashResult` hashes.
 *
 *  Deterministic: object keys are sorted, `Map` entries and `Set` items are sorted, and every
 *  leaf is tagged by its type, so `1` and `"1"` and `true` and `null` and `undefined` all hash
 *  differently. A cyclic value cannot be serialised and raises `IncrementalError`. */
export function canonicalize(value: unknown): string {
  return canonical(value, new Set<object>());
}

function canonical(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "undefined":
      return "undefined";
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (Number.isNaN(value)) return "NaN";
      if (value === Infinity) return "Infinity";
      if (value === -Infinity) return "-Infinity";
      if (Object.is(value, -0)) return "-0";
      return JSON.stringify(value);
    case "bigint":
      return `${value}n`;
    case "string":
      return JSON.stringify(value);
    case "symbol":
      return String(value);
    case "function":
      return "function";
    default:
      break;
  }
  const object = value as object;
  if (seen.has(object)) {
    throw new IncrementalError("hash", "cannot hash a cyclic value");
  }
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      return `[${object.map((item) => canonical(item, seen)).join(",")}]`;
    }
    if (object instanceof Date) return `Date(${object.toISOString()})`;
    if (object instanceof Map) {
      const entries = [...object.entries()]
        .map(([key, entry]) => `${canonical(key, seen)}=>${canonical(entry, seen)}`)
        .sort();
      return `Map{${entries.join(",")}}`;
    }
    if (object instanceof Set) {
      const items = [...object].map((item) => canonical(item, seen)).sort();
      return `Set{${items.join(",")}}`;
    }
    const record = object as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key], seen)}`);
    return `{${fields.join(",")}}`;
  } finally {
    seen.delete(object);
  }
}

/** The hash of a query result: sha256 of its canonical serialisation. Two results hash the same
 *  exactly when their canonical forms are equal, which is what early cutoff compares. */
export function hashResult(value: unknown): ContentHash {
  return createHash("sha256").update(canonicalize(value), "utf8").digest("hex");
}

/** A query definition: the node's `(kind, key)`, the ids it depends on, and how to compute it.
 *
 *  `compute` receives the dependencies' results by id (an input's result is its content hash),
 *  and must be a pure function of them: it must not call `graph.get` (that would re-enter the
 *  validation walk) and must not mutate the values it is given. `hash` defaults to `hashResult`;
 *  a query may supply its own to name the part of the result that counts. */
export interface QuerySpec<T> {
  readonly kind: string;
  readonly key: string;
  readonly deps: readonly string[];
  readonly compute: (deps: ReadonlyMap<string, unknown>) => T;
  readonly hash?: (result: T) => ContentHash;
}

/** One node as `snapshot` reports it. `resultHash` is null for a node that never ran. */
export interface NodeSnapshot {
  readonly id: string;
  readonly kind: string;
  readonly key: string;
  readonly input: boolean;
  readonly deps: readonly string[];
  readonly dependents: readonly string[];
  readonly resultHash: ContentHash | null;
  readonly stats: QueryStats;
}

/** The whole graph as `snapshot` reports it: the generation, the totals, and every node sorted by id. */
export interface GraphSnapshot {
  readonly generation: number;
  readonly stats: QueryStats;
  readonly nodes: readonly NodeSnapshot[];
}

/** Options for a graph: the default hash of a result (`hashResult` when omitted). */
export interface GraphOptions {
  readonly hash?: (value: unknown) => ContentHash;
}

interface MutableStats {
  computed: number;
  reused: number;
  invalidated: number;
}

function zeroStats(): MutableStats {
  return { computed: 0, reused: 0, invalidated: 0 };
}

function copyStats(stats: MutableStats): QueryStats {
  return { computed: stats.computed, reused: stats.reused, invalidated: stats.invalidated };
}

interface GraphNode {
  readonly id: string;
  readonly kind: string;
  readonly key: string;
  readonly deps: readonly string[];
  readonly dependents: Set<string>;
  readonly isInput: boolean;
  readonly compute: ((deps: ReadonlyMap<string, unknown>) => unknown) | undefined;
  readonly hash: (value: unknown) => ContentHash;
  readonly counters: MutableStats;
  /** The last result: for an input, its value. Undefined until computed. */
  value: unknown;
  /** The hash of `value`. For an input, its content hash. Undefined until computed. */
  resultHash: ContentHash | undefined;
  /** The dependency result hashes recorded when this node last computed. */
  depHashes: ReadonlyMap<string, ContentHash> | undefined;
  /** Set by `invalidate`: recompute on the next `get` even if the hashes still match. */
  forced: boolean;
  /** For an input: its content hash. Empty string for a query node. */
  inputHash: ContentHash;
}

/** The incremental query graph.
 *
 *  `defineQuery` adds a query, `declareInput` / `setInputHash` set the content hash of an input,
 *  and `get` validates the node and returns its result. Validation is pull-based: a node is
 *  recomputed only when one of its dependencies' result hashes differs from the one it recorded.
 */
export class IncrementalGraph {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly defaultHash: (value: unknown) => ContentHash;
  private generationCount = 0;
  private totals: MutableStats = zeroStats();

  constructor(options: GraphOptions = {}) {
    this.defaultHash = options.hash ?? hashResult;
  }

  /** The generation: bumped whenever an input's content hash changes or a node is invalidated.
   *  It is an observability number only — validation compares result hashes. */
  get generation(): number {
    return this.generationCount;
  }

  /** Declare an input node `name` with the content hash `hash` (empty when omitted). Idempotent:
   *  declaring an existing input again returns its id and changes nothing. */
  declareInput(name: string, hash: ContentHash = ""): string {
    if (name.length === 0) {
      throw new IncrementalError("redefinition", "an input needs a name");
    }
    const id = queryId(INPUT_KIND, name);
    // No query can hold this id: `defineQuery` rejects the reserved kind. So an existing node
    // with it is this input.
    if (this.nodes.has(id)) return id;
    this.nodes.set(id, {
      id,
      kind: INPUT_KIND,
      key: name,
      deps: [],
      dependents: new Set<string>(),
      isInput: true,
      compute: undefined,
      hash: this.defaultHash,
      counters: zeroStats(),
      value: hash,
      resultHash: hash,
      depHashes: undefined,
      forced: false,
      inputHash: hash,
    });
    return id;
  }

  /** Set the value and the content hash of the input `name` (declaring it if it is new). Returns
   *  true when the hash changed, false when it was already that value; a changed hash bumps the
   *  generation, which is what makes every dependent recompute on its next `get`.
   *
   *  The hash is the input's identity: the caller promises that equal hashes mean equal values,
   *  so a value set under a hash the graph already has invalidates nothing. */
  setInput(name: string, value: unknown, hash: ContentHash): boolean {
    const id = this.declareInput(name);
    const node = this.require(id);
    node.value = value;
    if (node.inputHash === hash) return false;
    node.inputHash = hash;
    node.resultHash = hash;
    this.generationCount += 1;
    return true;
  }

  /** Set the content hash of the input `name` (declaring it if it is new), with the hash itself
   *  as the input's value. Returns true when the hash changed. */
  setInputHash(name: string, hash: ContentHash): boolean {
    return this.setInput(name, hash, hash);
  }

  /** The content hash of the input `name`. */
  getInputHash(name: string): ContentHash {
    const node = this.nodes.get(queryId(INPUT_KIND, name));
    if (node === undefined || !node.isInput) {
      throw new IncrementalError("unknown-query", `no input named ${JSON.stringify(name)}`);
    }
    return node.inputHash;
  }

  /** Add a query node and return its id. The kind must be non-empty and carry no `:`, the id
   *  must be new, and every dependency must already exist (declare the inputs first). Duplicate
   *  dependency ids are collapsed. */
  defineQuery<T>(spec: QuerySpec<T>): string {
    if (spec.kind.length === 0 || spec.kind.includes(":")) {
      throw new IncrementalError(
        "redefinition",
        `a query kind must be non-empty and carry no ":": ${JSON.stringify(spec.kind)}`,
      );
    }
    if (spec.kind === INPUT_KIND) {
      throw new IncrementalError("redefinition", `the kind "${INPUT_KIND}" is reserved for inputs`);
    }
    const id = queryId(spec.kind, spec.key);
    if (this.nodes.has(id)) {
      throw new IncrementalError("redefinition", `query already defined: ${id}`);
    }
    const deps: string[] = [];
    for (const dep of spec.deps) {
      if (dep === id) {
        throw new IncrementalError("cycle", `query ${id} depends on itself`);
      }
      const target = this.nodes.get(dep);
      if (target === undefined) {
        throw new IncrementalError("bad-dependency", `query ${id} depends on an unknown node: ${dep}`);
      }
      if (!deps.includes(dep)) deps.push(dep);
    }
    const specHash = spec.hash;
    const hash =
      specHash === undefined
        ? this.defaultHash
        : (value: unknown): ContentHash => specHash(value as T);
    this.nodes.set(id, {
      id,
      kind: spec.kind,
      key: spec.key,
      deps,
      dependents: new Set<string>(),
      isInput: false,
      compute: (deps: ReadonlyMap<string, unknown>): unknown => spec.compute(deps),
      hash,
      counters: zeroStats(),
      value: undefined,
      resultHash: undefined,
      depHashes: undefined,
      forced: false,
      inputHash: "",
    });
    for (const dep of deps) {
      const target = this.nodes.get(dep);
      if (target !== undefined) target.dependents.add(id);
    }
    return id;
  }

  /** Validate the node and return its result. An input's result is its value. */
  get<T>(id: string): T {
    const node = this.require(id);
    this.verify(node, new Map<string, ContentHash>());
    return node.value as T;
  }

  /** The hash of the node's cached result, as of the last `get` (or, for an input, its content
   *  hash). It does not validate: call `get` first when the graph may have changed. */
  resultHash(id: string): ContentHash {
    const node = this.require(id);
    if (node.resultHash === undefined) {
      throw new IncrementalError("unknown-query", `query has not been computed: ${id}`);
    }
    return node.resultHash;
  }

  /** Force the node to recompute on its next `get`, even if its dependencies' hashes still
   *  match. Dependents are not forced: they are reused when the recomputed result hashes the
   *  same, so early cutoff still applies. */
  invalidate(id: string): void {
    const node = this.require(id);
    if (node.isInput) {
      throw new IncrementalError(
        "not-a-query",
        `cannot invalidate the input ${JSON.stringify(node.key)}: set its hash with setInputHash`,
      );
    }
    node.forced = true;
    this.generationCount += 1;
  }

  /** Whether a node with this id exists (an input or a query). */
  has(id: string): boolean {
    return this.nodes.has(id);
  }

  /** Every node id, sorted. */
  ids(): readonly string[] {
    return [...this.nodes.keys()].sort();
  }

  /** The ids this node depends on, in the order they were declared. */
  dependenciesOf(id: string): readonly string[] {
    return [...this.require(id).deps];
  }

  /** The ids that depend on this node, sorted. */
  dependentsOf(id: string): readonly string[] {
    return [...this.require(id).dependents].sort();
  }

  /** The graph's counters since the last `resetStats`. */
  stats(): QueryStats {
    return copyStats(this.totals);
  }

  /** One node's counters since the last `resetStats`. */
  queryStats(id: string): QueryStats {
    return copyStats(this.require(id).counters);
  }

  /** Zero the totals and every node's counters. The cached results are untouched. */
  resetStats(): void {
    this.totals = zeroStats();
    for (const node of this.nodes.values()) {
      node.counters.computed = 0;
      node.counters.reused = 0;
      node.counters.invalidated = 0;
    }
  }

  /** One node as the graph reports it: deps, dependents, result hash and counters. */
  nodeSnapshot(id: string): NodeSnapshot {
    const node = this.require(id);
    return {
      id: node.id,
      kind: node.kind,
      key: node.key,
      input: node.isInput,
      deps: [...node.deps],
      dependents: [...node.dependents].sort(),
      resultHash: node.resultHash ?? null,
      stats: copyStats(node.counters),
    };
  }

  /** The whole graph: the generation, the totals and every node sorted by id. Two graphs given the
   *  same definitions, inputs and `get` sequence snapshot equal. */
  snapshot(): GraphSnapshot {
    const nodes = this.ids().map((id) => this.nodeSnapshot(id));
    return { generation: this.generationCount, stats: copyStats(this.totals), nodes };
  }

  private require(id: string): GraphNode {
    const node = this.nodes.get(id);
    if (node === undefined) {
      throw new IncrementalError("unknown-query", `no node with id ${JSON.stringify(id)}`);
    }
    return node;
  }

  /** Validate `node` and return its result hash, recomputing it when a dependency's result hash
   *  differs from the one it recorded. `verified` is this `get` call's memo: a node already
   *  validated in the walk is not walked or counted again. */
  private verify(node: GraphNode, verified: Map<string, ContentHash>): ContentHash {
    if (node.isInput) return node.inputHash;
    const known = verified.get(node.id);
    if (known !== undefined) return known;
    const depHashes = new Map<string, ContentHash>();
    const depValues = new Map<string, unknown>();
    let stale = node.resultHash === undefined || node.forced;
    for (const depId of node.deps) {
      const dep = this.require(depId);
      const depHash = this.verify(dep, verified);
      depHashes.set(depId, depHash);
      depValues.set(depId, dep.value);
      if (!stale && node.depHashes?.get(depId) !== depHash) stale = true;
    }
    if (!stale && node.resultHash !== undefined) {
      this.countReuse(node);
      verified.set(node.id, node.resultHash);
      return node.resultHash;
    }
    const hadCached = node.resultHash !== undefined;
    const value = node.compute === undefined ? undefined : node.compute(depValues);
    const hash = node.hash(value);
    node.value = value;
    node.resultHash = hash;
    node.depHashes = depHashes;
    node.forced = false;
    this.countCompute(node, hadCached);
    verified.set(node.id, hash);
    return hash;
  }

  private countReuse(node: GraphNode): void {
    node.counters.reused += 1;
    this.totals.reused += 1;
  }

  private countCompute(node: GraphNode, hadCached: boolean): void {
    node.counters.computed += 1;
    this.totals.computed += 1;
    if (hadCached) {
      node.counters.invalidated += 1;
      this.totals.invalidated += 1;
    }
  }
}
