/** WP-044 — the incremental session API and the module-pipeline fixture.
 *
 * Plan: PASS-041 (the incremental engine), ADR-040 ("passes are queries keyed by content hash";
 * "a one-line edit re-runs only the affected queries"), LONG-011 ("a cache is only as good as its
 * key … the hash is computed from the content, not from a timestamp or a path").
 * Work package: WP-044.
 *
 * The fixture `tests/fixtures/incremental/pipeline.json` is three Setu modules driven through a
 * `parse -> summarize -> link` pipeline: a comment-only edit re-runs `parse` but its result
 * hashes the same, so `summarize` and `link` are reused (early cutoff); a new fn changes the
 * parse result hash and propagates; setting a module to the content it already has invalidates
 * nothing. The fixture states the counters each step must produce, so the test compares the
 * session's stats against the file rather than against numbers written twice.
 *
 * Sections:
 *   1. "incremental: module pipeline fixture" — the scenario above, driven by the fixture;
 *   2. the session API: inputs, queries, results, counters, snapshot;
 *   3. errors travel out of the session unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  IncrementalError,
  contentHash,
  queryId,
  type QueryStats,
} from "../../src/incremental/graph.js";
import { IncrementalSession } from "../../src/incremental/session.js";

/** The compiled test runs from dist/tests/incremental, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "incremental");

interface FixtureModule {
  readonly name: string;
  readonly content: string;
}

interface FixtureEdit {
  readonly note: string;
  readonly input: string;
  readonly content: string;
  readonly changed: boolean;
  readonly expect: QueryStats;
  readonly linked: readonly string[];
}

interface Fixture {
  readonly description: string;
  readonly modules: readonly FixtureModule[];
  readonly expected: {
    readonly initial: QueryStats;
    readonly warm: QueryStats;
    readonly linked: readonly string[];
  };
  readonly edits: readonly FixtureEdit[];
}

const fixture = JSON.parse(
  readFileSync(join(FIXTURES, "pipeline.json"), "utf8"),
) as Fixture;

/** The declaration names in a module: the `fn` lines, ignoring blank lines and `//` comments. */
function declNames(text: string): string[] {
  const names: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith("//")) continue;
    const match = /^fn\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
    if (match !== null && match[1] !== undefined) names.push(match[1]);
  }
  return names;
}

/** A `parse -> summarize -> link` pipeline over the fixture's modules. */
function buildPipeline(modules: readonly FixtureModule[]): {
  readonly session: IncrementalSession;
  readonly link: string;
  readonly parse: (name: string) => string;
  readonly summarize: (name: string) => string;
} {
  const session = new IncrementalSession();
  const parseIds = new Map<string, string>();
  const summarizeIds = new Map<string, string>();

  for (const module of modules) {
    const input = session.input(module.name);
    session.setInputContent(module.name, module.content);
    const parsed = session.defineQuery({
      kind: "parse",
      key: module.name,
      deps: [input],
      compute: (deps) => ({ decls: declNames(deps.get(input) as string) }),
    });
    parseIds.set(module.name, parsed);
    const summarized = session.defineQuery({
      kind: "summarize",
      key: module.name,
      deps: [parsed],
      compute: (deps) => {
        const decls = (deps.get(parsed) as { decls: string[] }).decls;
        return { names: decls.join(",") };
      },
    });
    summarizeIds.set(module.name, summarized);
  }

  const deps: string[] = [];
  for (const module of modules) {
    const summarized = summarizeIds.get(module.name);
    if (summarized === undefined) throw new Error(`no summarize query for ${module.name}`);
    deps.push(summarized);
  }
  const link = session.defineQuery({
    kind: "link",
    key: "main",
    deps,
    compute: (input) => ({
      modules: deps.map((dep) => (input.get(dep) as { names: string }).names),
    }),
  });

  const parse = (name: string): string => {
    const id = parseIds.get(name);
    if (id === undefined) throw new Error(`no parse query for ${name}`);
    return id;
  };
  const summarize = (name: string): string => {
    const id = summarizeIds.get(name);
    if (id === undefined) throw new Error(`no summarize query for ${name}`);
    return id;
  };

  return { session, link, parse, summarize };
}

test("incremental: module pipeline fixture", () => {
  const { session, link, parse, summarize } = buildPipeline(fixture.modules);
  const linked = (): readonly string[] =>
    session.get<{ modules: string[] }>(link).modules;

  // (a) The first get computes every query in link's closure: 3 parse + 3 summarize + link.
  assert.deepEqual(linked(), fixture.expected.linked);
  assert.deepEqual(session.stats(), fixture.expected.initial);
  assert.deepEqual(session.stats(), { computed: 7, reused: 0, invalidated: 0 });

  // (b) Nothing changed: every result is reused and nothing is computed.
  session.resetStats();
  assert.deepEqual(linked(), fixture.expected.linked);
  assert.deepEqual(session.stats(), fixture.expected.warm);

  // (c) Each edit: only the queries the edit reaches recompute, and an unchanged result hash
  //     stops the propagation.
  for (const edit of fixture.edits) {
    session.resetStats();
    assert.equal(
      session.setInputContent(edit.input, edit.content),
      edit.changed,
      `setInputContent(${edit.input}) for "${edit.note}"`,
    );
    assert.deepEqual(linked(), edit.linked, edit.note);
    assert.deepEqual(session.stats(), edit.expect, edit.note);
  }

  // The counters are per query since the last reset, so after the loop they describe the last
  // edit — the one that changed nothing: every query in link's closure is reused, none ran.
  assert.deepEqual(session.queryStats(parse("a.setu")), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.queryStats(summarize("a.setu")), {
    computed: 0,
    reused: 1,
    invalidated: 0,
  });
  assert.deepEqual(session.queryStats(parse("c.setu")), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.queryStats(link), { computed: 0, reused: 1, invalidated: 0 });
});

test("incremental: the session names inputs, defines queries and reports their counters", () => {
  const session = new IncrementalSession();
  const a = session.input("a.setu");
  const b = session.input("b.setu");
  assert.equal(a, queryId("input", "a.setu"));
  assert.equal(session.input("a.setu"), a, "declaring an input twice returns the same id");
  assert.equal(session.has(a), true);
  assert.equal(session.inputHash("a.setu"), "");

  assert.equal(session.setInputContent("a.setu", "one"), true);
  assert.equal(session.inputHash("a.setu"), contentHash("one"));
  assert.equal(session.setInput("b.setu", "h-b"), true);
  assert.equal(session.inputHash("b.setu"), "h-b");
  assert.equal(session.setInput("b.setu", "h-b"), false);

  const count = session.defineQuery({
    kind: "count",
    key: "a.setu",
    deps: [a],
    compute: (deps) => ({ chars: (deps.get(a) as string).length }),
  });
  const both = session.defineQuery({
    kind: "both",
    key: "main",
    deps: [count, b],
    compute: (deps) => ({
      chars: (deps.get(count) as { chars: number }).chars,
      other: deps.get(b) as string,
    }),
  });

  assert.deepEqual(session.get(both), { chars: 3, other: "h-b" });
  assert.equal(session.resultHash(both), session.snapshot().nodes.find((n) => n.id === both)?.resultHash);
  assert.deepEqual(session.stats(), { computed: 2, reused: 0, invalidated: 0 });
  assert.deepEqual(session.queryStats(count), { computed: 1, reused: 0, invalidated: 0 });

  // Edges and ids come straight from the graph.
  assert.deepEqual(session.dependenciesOf(both), [count, b]);
  assert.deepEqual(session.dependentsOf(a), [count]);
  assert.deepEqual(session.dependentsOf(count), [both]);
  assert.deepEqual(session.ids(), [...session.ids()].sort());
  assert.equal(session.has("count:a.setu"), true);
  assert.equal(session.has("count:nope"), false);

  // One node, with its counters and its result hash.
  const node = session.node(count);
  assert.equal(node.id, count);
  assert.equal(node.kind, "count");
  assert.equal(node.key, "a.setu");
  assert.equal(node.input, false);
  assert.deepEqual(node.deps, [a]);
  assert.deepEqual(node.dependents, [both]);
  assert.deepEqual(node.stats, { computed: 1, reused: 0, invalidated: 0 });

  // The snapshot carries the generation, the totals and every node.
  const snapshot = session.snapshot();
  assert.equal(snapshot.nodes.length, 4);
  assert.deepEqual(snapshot.stats, session.stats());
  assert.equal(typeof snapshot.generation, "number");
  assert.deepEqual(snapshot.nodes.map((entry) => entry.id), session.ids());

  // invalidate forces one recompute of the query, and the dependent cuts off on an equal hash.
  session.resetStats();
  session.invalidate(count);
  assert.deepEqual(session.get(both), { chars: 3, other: "h-b" });
  assert.deepEqual(session.queryStats(count), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(session.queryStats(both), { computed: 0, reused: 1, invalidated: 0 });

  // resetStats zeroes the counters and keeps the results.
  session.resetStats();
  assert.deepEqual(session.stats(), { computed: 0, reused: 0, invalidated: 0 });
  assert.deepEqual(session.get(both), { chars: 3, other: "h-b" });
  assert.deepEqual(session.stats(), { computed: 0, reused: 2, invalidated: 0 });
});

test("incremental: a session edit invalidates only what reads the edited input", () => {
  const session = new IncrementalSession();
  const a = session.input("a.setu");
  const b = session.input("b.setu");
  session.setInputContent("a.setu", "alpha");
  session.setInputContent("b.setu", "beta");
  const readA = session.defineQuery({
    kind: "read",
    key: "a.setu",
    deps: [a],
    compute: (deps) => ({ text: deps.get(a) as string }),
  });
  const readB = session.defineQuery({
    kind: "read",
    key: "b.setu",
    deps: [b],
    compute: (deps) => ({ text: deps.get(b) as string }),
  });

  assert.deepEqual(session.get(readA), { text: "alpha" });
  assert.deepEqual(session.get(readB), { text: "beta" });

  session.resetStats();
  session.setInputContent("a.setu", "alpha2");
  assert.deepEqual(session.get(readA), { text: "alpha2" });
  assert.deepEqual(session.get(readB), { text: "beta" });
  assert.deepEqual(session.queryStats(readA), { computed: 1, reused: 0, invalidated: 1 });
  assert.deepEqual(session.queryStats(readB), { computed: 0, reused: 1, invalidated: 0 });
  assert.deepEqual(session.stats(), { computed: 1, reused: 1, invalidated: 1 });
});

test("incremental: session errors are the graph's errors", () => {
  const session = new IncrementalSession();
  const input = session.input("a.setu");
  session.setInputContent("a.setu", "x");

  assert.throws(
    () => session.get("q:missing"),
    (error: unknown) => error instanceof IncrementalError && error.reason === "unknown-query",
  );
  assert.throws(
    () => session.node("q:missing"),
    (error: unknown) => error instanceof IncrementalError && error.reason === "unknown-query",
  );
  assert.throws(
    () => session.defineQuery({ kind: "q", key: "k", deps: ["q:nope"], compute: () => 1 }),
    (error: unknown) => error instanceof IncrementalError && error.reason === "bad-dependency",
  );
  assert.throws(
    () => session.invalidate(input),
    (error: unknown) => error instanceof IncrementalError && error.reason === "not-a-query",
  );

  // A compute that throws propagates its own error, not a graph error, and the graph stays usable.
  const failing = session.defineQuery({
    kind: "q",
    key: "k",
    deps: [input],
    compute: () => {
      throw new RangeError("boom");
    },
  });
  assert.throws(() => session.get(failing), RangeError);
  assert.throws(() => session.get(failing), RangeError);

  // The session's hash option is the graph's default hash.
  const custom = new IncrementalSession({ hash: (value) => `h:${String(value)}` });
  const cInput = custom.input("a");
  custom.setInput("a", "v");
  const cQuery = custom.defineQuery({
    kind: "q",
    key: "k",
    deps: [cInput],
    compute: (deps) => deps.get(cInput) as string,
  });
  custom.get(cQuery);
  assert.equal(custom.resultHash(cQuery), "h:v");
});
