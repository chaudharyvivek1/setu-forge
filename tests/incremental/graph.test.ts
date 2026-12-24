/** WP-044 acceptance test — the incremental query graph, content-hash invalidation and early cutoff.
 *
 * Plan: PASS-041 (the incremental engine: "decides what to re-run after an edit using the query
 * graph and content hashes"; "It is a query in the incremental graph keyed by the content hash of
 * its input, so an edit re-runs only the queries that depend on the changed file"), ADR-040
 * ("passes are queries keyed by content hash"; "a one-line edit re-runs only the affected
 * queries"), LONG-011 (the stale-cache contract: "the hash is computed from the content, not from
 * a timestamp or a path"; "change one byte, the hash must change").
 * Work package: WP-044 (the incremental query graph).
 *
 * The graph under test is the one the compiler's passes will be queries in: a node is a query
 * keyed by `(kind, key)`, an input is a node whose result is a content hash, and an edge runs
 * from an input to every query that depends on it. A query is recomputed only when a
 * dependency's *result* hash differs from the one it recorded — so a dependency that re-ran and
 * produced the same result stops the propagation there (early cutoff).
 *
 * Sections of the test:
 *   1. "incremental: query graph and invalidation" — the acceptance test: changing one input
 *      recomputes only its dependents, an unchanged result hash stops propagation, and the stats
 *      report computed vs reused;
 *   2. the counters: memoisation, per-node stats, reset;
 *   3. early cutoff at a mid node and through a diamond (a shared dependency validated once);
 *   4. invalidation: the same hash is a no-op, `invalidate` forces one recompute, and a failing
 *      `compute` leaves the cache as it was;
 *   5. edges and ids: `dependenciesOf`, `dependentsOf`, `snapshot`, `queryId`/`parseQueryId`;
 *   6. errors: unknown query, unknown dependency, redefinition, self-dependency, bad kind,
 *      invalidating an input;
 *   7. hashing: canonical serialisation, content-keyed hashes, the one-byte mutation test, the
 *      per-query hash override;
 *   8. purity: the same operations give the same snapshot, and `compute` never runs for a reuse.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  IncrementalError,
  IncrementalGraph,
  INPUT_KIND,
  canonicalize,
  contentHash,
  hashResult,
  parseQueryId,
  queryId,
  type GraphSnapshot,
  type QueryStats,
} from "../../src/incremental/graph.js";

/** A pipeline over three source files: parse -> summarize -> link.
 *
 * `parse(x)` returns the text it read, `summarize(x)` counts its characters, and `link` adds the
 * two summaries it depends on. `c.setu` is parsed but is not an input to `link`, so an edit to it
 * must leave `link`'s branch alone. */
interface Pipeline {
  readonly graph: IncrementalGraph;
  readonly inputA: string;
  readonly inputB: string;
  readonly inputC: string;
  readonly parseA: string;
  readonly parseB: string;
  readonly parseC: string;
  readonly summarizeA: string;
  readonly summarizeB: string;
  readonly summarizeC: string;
  readonly link: string;
}

const TEXT_A = "fn a() -> Int { 1 }\n";
const TEXT_B = "fn b() -> Int { 2 }\n";
const TEXT_C = "fn c() -> Int { 3 }\n";

function buildPipeline(graph: IncrementalGraph = new IncrementalGraph()): Pipeline {
  const inputA = graph.declareInput("a.setu");
  const inputB = graph.declareInput("b.setu");
  const inputC = graph.declareInput("c.setu");
  graph.setInput("a.setu", TEXT_A, contentHash(TEXT_A));
  graph.setInput("b.setu", TEXT_B, contentHash(TEXT_B));
  graph.setInput("c.setu", TEXT_C, contentHash(TEXT_C));

  const parse = (name: string, input: string): string =>
    graph.defineQuery({
      kind: "parse",
      key: name,
      deps: [input],
      compute: (deps) => ({ text: deps.get(input) as string }),
    });
  const parseA = parse("a.setu", inputA);
  const parseB = parse("b.setu", inputB);
  const parseC = parse("c.setu", inputC);

  const summarize = (name: string, parsed: string): string =>
    graph.defineQuery({
      kind: "summarize",
      key: name,
      deps: [parsed],
      compute: (deps) => ({ chars: (deps.get(parsed) as { text: string }).text.length }),
    });
  const summarizeA = summarize("a.setu", parseA);
  const summarizeB = summarize("b.setu", parseB);
  const summarizeC = summarize("c.setu", parseC);

  const link = graph.defineQuery({
    kind: "link",
    key: "main",
    deps: [summarizeA, summarizeB],
    compute: (deps) => {
      const a = deps.get(summarizeA) as { chars: number };
      const b = deps.get(summarizeB) as { chars: number };
      return { chars: a.chars + b.chars, modules: 2 };
    },
  });

  return {
    graph,
    inputA,
    inputB,
    inputC,
    parseA,
    parseB,
    parseC,
    summarizeA,
    summarizeB,
    summarizeC,
    link,
  };
}

function statsOf(graph: IncrementalGraph): QueryStats {
  return graph.stats();
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test.
// ---------------------------------------------------------------------------------------------

test("incremental: query graph and invalidation", () => {
  const p = buildPipeline();

  // (a) The first get computes the whole dependency closure of `link` and nothing else.
  const first = p.graph.get<{ chars: number; modules: number }>(p.link);
  assert.deepEqual(first, { chars: TEXT_A.length + TEXT_B.length, modules: 2 });
  assert.deepEqual(statsOf(p.graph), { computed: 5, reused: 0, invalidated: 0 });
  assert.deepEqual(p.graph.queryStats(p.link), { computed: 1, reused: 0, invalidated: 0 });
  // c.setu is parsed by no query in link's closure: it never ran.
  assert.deepEqual(p.graph.queryStats(p.parseC), { computed: 0, reused: 0, invalidated: 0 });

  // (b) A second get with nothing changed reuses every result and computes nothing.
  p.graph.resetStats();
  assert.deepEqual(p.graph.get(p.link), first);
  assert.deepEqual(statsOf(p.graph), { computed: 0, reused: 5, invalidated: 0 });

  // (c) Changing one input recomputes only its dependents — and an unchanged result hash stops
  //     the propagation. The edited text differs (`parse(a.setu)` returns it, so `parse`
  //     recomputes and its hash changes) but has the same length, so `summarize(a.setu)` hashes
  //     the same result as before and `link` is reused. That is early cutoff.
  p.graph.resetStats();
  assert.equal(
    p.graph.setInput("a.setu", "fn a() -> Int { 2 }\n", contentHash("fn a() -> Int { 2 }\n")),
    true,
  );
  const cutoff = p.graph.get<{ chars: number }>(p.link);
  assert.deepEqual(cutoff, first);
  assert.deepEqual(statsOf(p.graph), { computed: 2, reused: 3, invalidated: 2 });
  assert.deepEqual(p.graph.queryStats(p.parseA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(p.graph.queryStats(p.summarizeA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(p.graph.queryStats(p.link), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(p.graph.queryStats(p.parseB), { computed: 0, reused: 1, invalidated: 0 });

  // (d) An edit that changes the result hash propagates: parse(a.setu) -> summarize(a.setu) ->
  //     link recompute; b.setu's branch is reused.
  p.graph.resetStats();
  const longer = "fn a() -> Int { 2 }\nfn extra() -> Int { 9 }\n";
  assert.equal(p.graph.setInput("a.setu", longer, contentHash(longer)), true);
  const afterEdit = p.graph.get<{ chars: number }>(p.link);
  assert.equal(afterEdit.chars, longer.length + TEXT_B.length);
  assert.deepEqual(statsOf(p.graph), { computed: 3, reused: 2, invalidated: 3 });
  assert.deepEqual(p.graph.queryStats(p.parseA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(p.graph.queryStats(p.summarizeA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(p.graph.queryStats(p.link), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(p.graph.queryStats(p.parseB), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(p.graph.queryStats(p.summarizeB), { computed: 0, reused: 1, invalidated: 0 });

  // (e) An edit to an unrelated input recomputes only the query that reads it; `link`'s branch is
  //     untouched.
  p.graph.resetStats();
  assert.equal(
    p.graph.setInput("c.setu", "fn c() -> Int { 30 }\n", contentHash("fn c() -> Int { 30 }\n")),
    true,
  );
  assert.deepEqual(p.graph.get(p.parseC), { text: "fn c() -> Int { 30 }\n" });
  assert.deepEqual(statsOf(p.graph), { computed: 1, reused: 0, invalidated: 0 });
  p.graph.resetStats();
  assert.deepEqual(p.graph.get(p.link), afterEdit);
  assert.deepEqual(statsOf(p.graph), { computed: 0, reused: 5, invalidated: 0 });
});

// ---------------------------------------------------------------------------------------------
// 2. The counters.
// ---------------------------------------------------------------------------------------------

test("incremental: the stats report computed vs reused", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("a.setu");
  graph.setInput("a.setu", "one", contentHash("one"));
  let calls = 0;
  const q = graph.defineQuery({
    kind: "length",
    key: "a.setu",
    deps: [input],
    compute: (deps) => {
      calls += 1;
      return (deps.get(input) as string).length;
    },
  });

  assert.equal(graph.get<number>(q), 3);
  assert.deepEqual(graph.stats(), { computed: 1, reused: 0, invalidated: 0 });
  assert.equal(calls, 1);

  for (let i = 0; i < 3; i += 1) {
    assert.equal(graph.get<number>(q), 3);
  }
  assert.equal(calls, 1, "compute must not run for a reused result");
  assert.deepEqual(graph.stats(), { computed: 1, reused: 3, invalidated: 0 });
  assert.deepEqual(graph.queryStats(q), { computed: 1, reused: 3, invalidated: 0 });

  // resetStats zeroes the totals and every node's counters and keeps the cached results.
  graph.resetStats();
  assert.deepEqual(graph.stats(), { computed: 0, reused: 0, invalidated: 0 });
  assert.deepEqual(graph.queryStats(q), { computed: 0, reused: 0, invalidated: 0 });
  assert.equal(graph.get<number>(q), 3);
  assert.deepEqual(graph.stats(), { computed: 0, reused: 1, invalidated: 0 });

  // An input read is not a query: it counts nothing, and its value is what the caller set.
  graph.resetStats();
  assert.equal(graph.get<string>(input), "one");
  assert.deepEqual(graph.stats(), { computed: 0, reused: 0, invalidated: 0 });
});

// ---------------------------------------------------------------------------------------------
// 3. Early cutoff.
// ---------------------------------------------------------------------------------------------

test("incremental: early cutoff stops propagation at an unchanged result hash", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  const base = graph.defineQuery({
    kind: "base",
    key: "x",
    deps: [input],
    compute: (deps) => ({ input: deps.get(input) as string }),
  });
  // A query whose result does not depend on its input's hash: it always answers "same".
  const constant = graph.defineQuery({
    kind: "constant",
    key: "x",
    deps: [base],
    compute: () => ({ answer: "same" }),
  });
  const leaf = graph.defineQuery({
    kind: "leaf",
    key: "x",
    deps: [constant],
    compute: (deps) => ({ seen: deps.get(constant) as { answer: string } }),
  });

  assert.deepEqual(graph.get(leaf), { seen: { answer: "same" } });
  assert.deepEqual(graph.stats(), { computed: 3, reused: 0, invalidated: 0 });

  graph.resetStats();
  assert.equal(graph.setInputHash("x", "h1"), true);
  assert.deepEqual(graph.get(leaf), { seen: { answer: "same" } });
  // base recomputed; constant recomputed but its result hash is unchanged, so leaf is reused.
  assert.deepEqual(statsOf(graph), { computed: 2, reused: 1, invalidated: 2 });
  assert.deepEqual(graph.queryStats(base), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(graph.queryStats(constant), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(graph.queryStats(leaf), { computed: 0, reused: 1, invalidated: 0 });

  // The other direction: a change that reaches the leaf's dependency hash does propagate.
  graph.resetStats();
  const changing = graph.defineQuery({
    kind: "changing",
    key: "x",
    deps: [base],
    compute: (deps) => ({ input: (deps.get(base) as { input: string }).input }),
  });
  const afterChanging = graph.defineQuery({
    kind: "after",
    key: "x",
    deps: [changing],
    compute: (deps) => ({ copy: deps.get(changing) as { input: string } }),
  });
  assert.deepEqual(graph.get(afterChanging), { copy: { input: "h1" } });
  graph.resetStats();
  graph.setInputHash("x", "h2");
  assert.deepEqual(graph.get(afterChanging), { copy: { input: "h2" } });
  assert.deepEqual(graph.queryStats(afterChanging), { computed: 1, reused: 0, invalidated: 1 });
});

test("incremental: a diamond validates its shared dependency once", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  const shared = graph.defineQuery({
    kind: "shared",
    key: "x",
    deps: [input],
    compute: (deps) => ({ v: deps.get(input) as string }),
  });
  const left = graph.defineQuery({
    kind: "left",
    key: "x",
    deps: [shared],
    compute: (deps) => ({ l: (deps.get(shared) as { v: string }).v }),
  });
  const right = graph.defineQuery({
    kind: "right",
    key: "x",
    deps: [shared],
    compute: (deps) => ({ r: (deps.get(shared) as { v: string }).v }),
  });
  const top = graph.defineQuery({
    kind: "top",
    key: "x",
    deps: [left, right],
    compute: (deps) => {
      const l = deps.get(left) as { l: string };
      const r = deps.get(right) as { r: string };
      return `${l.l}${r.r}`;
    },
  });

  assert.equal(graph.get<string>(top), "h0h0");
  assert.deepEqual(graph.stats(), { computed: 4, reused: 0, invalidated: 0 });
  assert.deepEqual(graph.queryStats(shared), { computed: 1, reused: 0, invalidated: 0 });

  graph.resetStats();
  assert.equal(graph.get<string>(top), "h0h0");
  // The shared node is counted once, not once per branch.
  assert.deepEqual(graph.stats(), { computed: 0, reused: 4, invalidated: 0 });

  graph.resetStats();
  graph.setInputHash("x", "h9");
  assert.equal(graph.get<string>(top), "h9h9");
  assert.deepEqual(graph.stats(), { computed: 4, reused: 0, invalidated: 4 });
});

// ---------------------------------------------------------------------------------------------
// 4. Invalidation.
// ---------------------------------------------------------------------------------------------

test("incremental: setting the same input hash invalidates nothing", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  const q = graph.defineQuery({
    kind: "q",
    key: "x",
    deps: [input],
    compute: (deps) => ({ v: deps.get(input) as string }),
  });

  graph.get(q);
  graph.resetStats();
  const before = graph.generation;
  assert.equal(graph.setInputHash("x", "h0"), false);
  assert.equal(graph.generation, before, "a no-op set must not bump the generation");
  graph.get(q);
  assert.deepEqual(graph.stats(), { computed: 0, reused: 1, invalidated: 0 });
});

test("incremental: invalidate forces one recompute and dependents still cut off", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  let calls = 0;
  const mid = graph.defineQuery({
    kind: "mid",
    key: "x",
    deps: [input],
    compute: (deps) => {
      calls += 1;
      return { stable: true, input: deps.get(input) as string };
    },
  });
  const top = graph.defineQuery({
    kind: "top",
    key: "x",
    deps: [mid],
    compute: (deps) => ({ mid: deps.get(mid) as { stable: boolean } }),
  });

  graph.get(top);
  assert.equal(calls, 1);
  graph.resetStats();

  graph.invalidate(mid);
  graph.get(top);
  assert.equal(calls, 2, "invalidate must recompute the node even though its input is unchanged");
  assert.deepEqual(graph.queryStats(mid), { computed: 1, reused: 0, invalidated: 1 });
  // The recomputed result hashed the same, so the dependent is reused.
  assert.deepEqual(graph.queryStats(top), { computed: 0, reused: 1, invalidated: 0 });

  // The forced flag is one-shot: the next get reuses again.
  graph.resetStats();
  graph.get(top);
  assert.equal(calls, 2);
  assert.deepEqual(graph.stats(), { computed: 0, reused: 2, invalidated: 0 });
});

test("incremental: a failing compute leaves the cache as it was", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  let fail = false;
  const q = graph.defineQuery({
    kind: "q",
    key: "x",
    deps: [input],
    compute: (deps) => {
      if (fail) throw new Error("boom");
      return { v: deps.get(input) as string };
    },
  });

  assert.deepEqual(graph.get(q), { v: "h0" });
  graph.resetStats();
  graph.invalidate(q);
  fail = true;
  assert.throws(() => graph.get(q), /boom/);
  // The failed run left no result behind: the node is still the one computed before, and the
  // next get retries.
  assert.deepEqual(graph.queryStats(q), { computed: 0, reused: 0, invalidated: 0 });
  fail = false;
  assert.deepEqual(graph.get(q), { v: "h0" });
  assert.deepEqual(graph.queryStats(q), { computed: 1, reused: 0, invalidated: 1 });
});

// ---------------------------------------------------------------------------------------------
// 5. Edges, ids and the snapshot.
// ---------------------------------------------------------------------------------------------

test("incremental: edges run from an input to its dependents", () => {
  const p = buildPipeline();

  assert.deepEqual(p.graph.dependenciesOf(p.summarizeA), [p.parseA]);
  assert.deepEqual(p.graph.dependenciesOf(p.parseA), [p.inputA]);
  assert.deepEqual(p.graph.dependenciesOf(p.inputA), []);
  assert.deepEqual(p.graph.dependentsOf(p.inputA), [p.parseA]);
  assert.deepEqual(p.graph.dependentsOf(p.parseA), [p.summarizeA]);
  assert.deepEqual(p.graph.dependentsOf(p.summarizeA), [p.link]);
  assert.deepEqual(p.graph.dependentsOf(p.link), []);
  assert.deepEqual(p.graph.dependentsOf(p.summarizeC), []);
  assert.deepEqual(p.graph.dependentsOf(p.parseC), [p.summarizeC]);

  assert.equal(p.graph.has(p.link), true);
  assert.equal(p.graph.has("nope:nope"), false);
  assert.deepEqual(p.graph.ids(), [...p.graph.ids()].sort());

  // The snapshot names every node, sorted by id, with the result hash a get recorded.
  p.graph.get(p.link);
  const snapshot = p.graph.snapshot();
  assert.equal(snapshot.nodes.length, p.graph.ids().length);
  assert.deepEqual(
    snapshot.nodes.map((node) => node.id),
    [...snapshot.nodes.map((node) => node.id)].sort(),
  );
  const linkNode = snapshot.nodes.find((node) => node.id === p.link);
  assert.ok(linkNode !== undefined);
  assert.equal(linkNode.kind, "link");
  assert.equal(linkNode.key, "main");
  assert.equal(linkNode.input, false);
  assert.deepEqual(linkNode.deps, [p.summarizeA, p.summarizeB]);
  assert.deepEqual(linkNode.dependents, []);
  assert.equal(linkNode.resultHash, p.graph.resultHash(p.link));
  assert.deepEqual(linkNode.stats, p.graph.queryStats(p.link));

  const inputNode = snapshot.nodes.find((node) => node.id === p.inputA);
  assert.ok(inputNode !== undefined);
  assert.equal(inputNode.input, true);
  assert.equal(inputNode.kind, INPUT_KIND);
  assert.equal(inputNode.resultHash, contentHash(TEXT_A));
  assert.equal(p.graph.getInputHash("a.setu"), contentHash(TEXT_A));

  // A node that never ran reports a null result hash.
  const parseC = snapshot.nodes.find((node) => node.id === p.parseC);
  assert.ok(parseC !== undefined);
  assert.equal(parseC.resultHash, null);
});

test("incremental: an id is a kind and a key, and the key may hold anything", () => {
  assert.equal(queryId("parse", "a.setu"), "parse:a.setu");
  assert.deepEqual(parseQueryId("parse:a.setu"), { kind: "parse", key: "a.setu" });
  assert.deepEqual(parseQueryId(queryId("parse", "a:b/c.setu")), {
    kind: "parse",
    key: "a:b/c.setu",
  });
  assert.deepEqual(parseQueryId(queryId(INPUT_KIND, "src/a.setu")), {
    kind: "input",
    key: "src/a.setu",
  });
  assert.throws(
    () => parseQueryId("no-colon"),
    (error: unknown) => error instanceof IncrementalError && error.reason === "unknown-query",
  );

  // Duplicate dependencies collapse; the declared order is kept.
  const graph = new IncrementalGraph();
  const a = graph.declareInput("a", "h");
  const q = graph.defineQuery({
    kind: "q",
    key: "k",
    deps: [a, a],
    compute: (deps) => deps.size,
  });
  assert.deepEqual(graph.dependenciesOf(q), [a]);
  assert.equal(graph.get<number>(q), 1);
});

// ---------------------------------------------------------------------------------------------
// 6. Errors.
// ---------------------------------------------------------------------------------------------

test("incremental: a misuse of the graph raises IncrementalError with a reason", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("a.setu", "h");
  graph.defineQuery({ kind: "q", key: "a.setu", deps: [input], compute: () => 1 });

  const reasonIs = (reason: string) => (error: unknown): boolean =>
    error instanceof IncrementalError && error.reason === reason;

  assert.throws(() => graph.get("q:missing"), reasonIs("unknown-query"));
  assert.throws(() => graph.resultHash("q:missing"), reasonIs("unknown-query"));
  assert.throws(() => graph.dependenciesOf("q:missing"), reasonIs("unknown-query"));
  assert.throws(() => graph.dependentsOf("q:missing"), reasonIs("unknown-query"));
  assert.throws(() => graph.getInputHash("missing"), reasonIs("unknown-query"));
  assert.throws(() => graph.resultHash("q:never-ran"), reasonIs("unknown-query"));

  // A dependency must already exist: the definition order is a topological order.
  assert.throws(
    () => graph.defineQuery({ kind: "q", key: "b.setu", deps: ["q:nope"], compute: () => 1 }),
    reasonIs("bad-dependency"),
  );
  // A query that lists itself is a cycle.
  assert.throws(
    () =>
      graph.defineQuery({
        kind: "q",
        key: "self",
        deps: ["q:self"],
        compute: () => 1,
      }),
    reasonIs("cycle"),
  );
  // The same (kind, key) twice is a redefinition; so is a kind that would break the id.
  assert.throws(
    () => graph.defineQuery({ kind: "q", key: "a.setu", deps: [input], compute: () => 2 }),
    reasonIs("redefinition"),
  );
  assert.throws(
    () => graph.defineQuery({ kind: "a:b", key: "k", deps: [], compute: () => 1 }),
    reasonIs("redefinition"),
  );
  assert.throws(
    () => graph.defineQuery({ kind: "", key: "k", deps: [], compute: () => 1 }),
    reasonIs("redefinition"),
  );
  assert.throws(
    () => graph.defineQuery({ kind: INPUT_KIND, key: "k", deps: [], compute: () => 1 }),
    reasonIs("redefinition"),
  );
  assert.throws(() => graph.declareInput(""), reasonIs("redefinition"));

  // An input's hash is set with setInputHash, not invalidated.
  assert.throws(() => graph.invalidate(input), reasonIs("not-a-query"));

  // A value that cannot be hashed is an error, not a wrong hash.
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  assert.throws(() => canonicalize(cyclic), reasonIs("hash"));
});

// ---------------------------------------------------------------------------------------------
// 7. Hashing.
// ---------------------------------------------------------------------------------------------

test("incremental: result hashes are canonical, content-keyed and change with one byte", () => {
  // Key order and Map/Set order do not change the hash; the values do.
  assert.equal(canonicalize({ b: 1, a: 2 }), canonicalize({ a: 2, b: 1 }));
  assert.equal(hashResult({ a: [1, 2], b: "x" }), hashResult({ b: "x", a: [1, 2] }));
  assert.equal(hashResult(new Set([2, 1])), hashResult(new Set([1, 2])));
  assert.equal(
    hashResult(new Map<string, number>([["b", 2], ["a", 1]])),
    hashResult(new Map<string, number>([["a", 1], ["b", 2]])),
  );

  // Distinct values hash distinctly — including the ones JS would otherwise conflate.
  const distinct: unknown[] = [null, undefined, 0, -0, 1, "1", true, "true", "", [], {}, [1], { a: 1 }];
  const hashes = distinct.map((value) => hashResult(value));
  assert.equal(new Set(hashes).size, distinct.length);
  assert.notEqual(hashResult(1), hashResult("1"));
  assert.notEqual(hashResult(null), hashResult(undefined));
  assert.notEqual(hashResult([1, 2]), hashResult([2, 1]));
  assert.notEqual(hashResult({ a: 1 }), hashResult({ a: 2 }));
  assert.notEqual(hashResult({ a: 1 }), hashResult({ a: 1, b: undefined }));

  // Nested values are canonical at every depth.
  assert.equal(
    hashResult({ outer: { list: [{ z: 1, a: 2 }], when: new Date(0) } }),
    hashResult({ outer: { when: new Date(0), list: [{ a: 2, z: 1 }] } }),
  );

  // The hash of a text: one changed byte changes the hash (LONG-011's mutation test).
  const text = "fn a() -> Int { 1 }\n";
  assert.equal(contentHash(text), contentHash(text));
  assert.match(contentHash(text), /^[0-9a-f]{64}$/);
  for (const mutated of [text.replace("1", "2"), `${text} `, text.slice(0, -1), text.toUpperCase()]) {
    assert.notEqual(contentHash(mutated), contentHash(text), `mutation must change the hash: ${mutated}`);
  }
  // The hash is of the content, not of the name or the time.
  assert.equal(contentHash("same"), contentHash("same"));
});

test("incremental: a query may name the part of its result that counts", () => {
  const graph = new IncrementalGraph();
  const input = graph.declareInput("x", "h0");
  const q = graph.defineQuery({
    kind: "q",
    key: "x",
    deps: [input],
    compute: (deps) => ({ counted: (deps.get(input) as string).length, noise: Math.random() }),
    hash: (result) => hashResult(result.counted),
  });
  const dependent = graph.defineQuery({
    kind: "d",
    key: "x",
    deps: [q],
    compute: (deps) => ({ counted: (deps.get(q) as { counted: number }).counted }),
  });

  assert.equal(graph.get<{ counted: number }>(dependent).counted, 2);
  graph.resetStats();
  // Same length, different content: the counted part is unchanged, so the dependent is reused
  // even though the whole result (with its noise) differs.
  graph.setInputHash("x", "hh");
  assert.equal(graph.get<{ counted: number }>(dependent).counted, 2);
  assert.deepEqual(graph.queryStats(q), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(graph.queryStats(dependent), { computed: 0, reused: 1, invalidated: 0 });
});

test("incremental: the graph's hash option is the default hash of every result", () => {
  const graph = new IncrementalGraph({ hash: (value) => `custom-${canonicalize(value)}` });
  const input = graph.declareInput("x", "h");
  const q = graph.defineQuery({
    kind: "q",
    key: "x",
    deps: [input],
    compute: (deps) => ({ v: deps.get(input) as string }),
  });
  graph.get(q);
  assert.equal(graph.resultHash(q), 'custom-{"v":"h"}');
});

// ---------------------------------------------------------------------------------------------
// 8. Purity.
// ---------------------------------------------------------------------------------------------

test("incremental: the same operations give the same graph", () => {
  const run = (): GraphSnapshot => {
    const p = buildPipeline();
    p.graph.get(p.link);
    p.graph.setInput("a.setu", "fn a() -> Int { 7 }\n", contentHash("fn a() -> Int { 7 }\n"));
    p.graph.get(p.link);
    p.graph.setInput("c.setu", "fn c() -> Int { 8 }\n", contentHash("fn c() -> Int { 8 }\n"));
    p.graph.get(p.parseC);
    p.graph.get(p.link);
    return p.graph.snapshot();
  };

  const first = run();
  const second = run();
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(second), JSON.stringify(first), "the snapshot serialises identically");

  // Two pipelines fed the same inputs hold the same result hashes.
  const one = buildPipeline();
  const two = buildPipeline();
  for (const pipeline of [one, two]) {
    pipeline.graph.get(pipeline.link);
    pipeline.graph.get(pipeline.parseC);
    pipeline.graph.get(pipeline.summarizeC);
  }
  for (const id of one.graph.ids()) {
    assert.equal(two.graph.resultHash(id), one.graph.resultHash(id), `hash of ${id}`);
  }
});

test("incremental: compute sees exactly its dependencies' results", () => {
  const graph = new IncrementalGraph();
  const a = graph.declareInput("a", "ha");
  const b = graph.declareInput("b", "hb");
  graph.setInput("b", "the text of b", "hb");
  const seen: string[][] = [];
  const q = graph.defineQuery({
    kind: "q",
    key: "k",
    deps: [a, b],
    compute: (deps) => {
      seen.push([...deps.keys()]);
      return [deps.get(a) as string, deps.get(b) as string];
    },
  });
  assert.deepEqual(graph.get(q), ["ha", "the text of b"]);
  assert.deepEqual(seen, [[a, b]]);

  // An input's result is its value; its hash is what validation compares. Setting the same hash
  // again with the same value invalidates nothing, and a new hash recomputes.
  graph.resetStats();
  graph.setInput("b", "the text of b", "hb");
  assert.deepEqual(graph.get(q), ["ha", "the text of b"]);
  assert.deepEqual(graph.stats(), { computed: 0, reused: 1, invalidated: 0 });

  graph.setInput("b", "the text of B", "hb2");
  assert.deepEqual(graph.get(q), ["ha", "the text of B"]);
  assert.deepEqual(graph.stats(), { computed: 1, reused: 1, invalidated: 1 });

  graph.setInputHash("a", "ha2");
  assert.deepEqual(graph.get(q), ["ha2", "the text of B"]);
  assert.deepEqual(seen, [
    [a, b],
    [a, b],
    [a, b],
  ]);
});
