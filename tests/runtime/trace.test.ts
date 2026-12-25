/** WP-080 acceptance test — the runtime trace sink and span model (`src/runtime/trace.ts`).
 *
 * Plan: LANG-122 (`01-language/reference/telemetry.md`) — "trace marks a span; every model call,
 * tool call and handoff inside it is recorded with its cost"; "The trace id is the join key for
 * replay and for the token report"; and the construct lowers "as structured events to the
 * runtime's trace sink". IR-084 (`02-compiler/ir/trace_span.md`) — `trace_span` "marks a span for
 * tracing and cost accounting" and lowers to "a runtime span call". ADR-029 — "Every model call
 * and tool call is recorded in a span", so that "cost per task is attributable". LONG-014
 * (`11-long-tasks/budget-overrun.md`) — a task stopped by its budget "records the stopping point
 * in the trace".
 * Work package: WP-080 (Runtime: trace sink and span model).
 *
 * Sections of the test:
 *   1. "runtime: trace sink and span model" — the acceptance test: opening and closing spans
 *      builds a tree, the trace round-trips through JSON, and `childrenOf` answers;
 *   2. the ids: deterministic, sequential, never reused, and the next id after a parsed trace;
 *   3. `openSpan`: the name, the kind, the step, the parent and the attributes are checked, every
 *      problem at once, and a rejected open leaves the sink alone;
 *   4. `closeSpan`: the status, the merged attributes, the end step, and the errors;
 *   5. the queries: `spansOf`, `childrenOf`, `tree`, `spanById`, `openSpans`, `spanCount`;
 *   6. the JSON text: deterministic, key order fixed, and `parseTrace` reporting every problem of
 *      a trace it cannot read;
 *   7. purity and determinism: no state is mutated, a frozen sink, span, attributes object and
 *      spec are handled, and two sinks built the same way are deep-equal and render the same;
 *   8. the fixtures in tests/fixtures/runtime-trace: the review trace renders and parses byte for
 *      byte, and the invalid trace reports its eight recorded problems.
 *
 * The fixtures live in tests/fixtures/runtime-trace/: `wp-080.review.json` is the trace the
 * script in this file builds, `wp-080.invalid.json` is a trace that is not a trace.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  SPAN_KINDS,
  SPAN_STATUSES,
  TRACE_ISSUE,
  TRACE_SCHEMA_VERSION,
  TraceError,
  childrenOf,
  closeSpan,
  createTraceSink,
  isSpanAttribute,
  isSpanKind,
  isSpanStatus,
  openSpan,
  openSpans,
  parseTrace,
  renderTrace,
  spanById,
  spanCount,
  spansOf,
  tree,
  type Span,
  type SpanCloseSpec,
  type SpanKind,
  type SpanNode,
  type SpanSpec,
  type TraceProblem,
  type TraceSink,
} from "../../src/runtime/trace.js";

/** The compiled test runs from dist/tests/runtime, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "runtime-trace");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The two helpers the trace scripts below read as: open a span (recording it in the sink) and
 *  close one. */
function script(sink: TraceSink): {
  open: (spec: SpanSpec) => Span;
  close: (id: string, spec: SpanCloseSpec) => Span;
  sink: () => TraceSink;
} {
  let current = sink;
  return {
    open(spec) {
      const result = openSpan(current, spec);
      current = result.sink;
      return result.span;
    },
    close(id, spec) {
      const result = closeSpan(current, id, spec);
      current = result.sink;
      return result.span;
    },
    sink: () => current,
  };
}

/** The review trace every section below builds on: a review agent step that reads a file and
 *  calls a model, then a publish agent step that hands off and fails on a push. It is the script
 *  that `tests/fixtures/runtime-trace/wp-080.review.json` was rendered from. */
function reviewTrace(): TraceSink {
  const run = script(createTraceSink());
  const review = run.open({
    name: "review",
    kind: "agent-step",
    startStep: 0,
    attributes: { agent: "AGT-0103", task: "WP-080" },
  });
  const read = run.open({
    name: "read-src",
    kind: "tool-call",
    parentId: review.id,
    startStep: 0,
    attributes: { tool: "read", path: "src/runtime/trace.ts" },
  });
  run.close(read.id, { endStep: 1, attributes: { bytes: 1204 } });
  const summarise = run.open({
    name: "summarise",
    kind: "llm-call",
    parentId: review.id,
    startStep: 1,
    attributes: { model: "setu-mini", tokens: 812 },
  });
  run.close(summarise.id, { endStep: 3 });
  run.close(review.id, { endStep: 4 });

  const publish = run.open({
    name: "publish",
    kind: "agent-step",
    startStep: 5,
    attributes: { agent: "AGT-0104" },
  });
  const handoff = run.open({
    name: "handoff-to-publish",
    kind: "handoff",
    parentId: publish.id,
    startStep: 5,
    attributes: { priority: 0, target: "AGT-0104" },
  });
  run.close(handoff.id, { endStep: 5 });
  const push = run.open({
    name: "push",
    kind: "tool-call",
    parentId: publish.id,
    startStep: 6,
    attributes: { attempts: 1, tool: "git" },
  });
  run.close(push.id, { endStep: 6, status: "error", attributes: { error: "exit 1" } });
  run.close(publish.id, { endStep: 6, status: "error" });
  return run.sink();
}

/** The codes and paths of a list of problems, as one string, for a compact assertion. */
function codes(problems: readonly TraceProblem[]): readonly string[] {
  return problems.map((problem) => `${problem.code} ${problem.path}`);
}

/** The names of a list of spans. */
function names(spans: readonly Span[]): readonly string[] {
  return spans.map((span) => span.name);
}

/** A node of the tree, printed as `name(children)` — enough to pin the shape down. */
function shape(nodes: readonly SpanNode[]): readonly string[] {
  return nodes.map((node) =>
    node.children.length === 0
      ? node.span.name
      : `${node.span.name}(${shape(node.children).join(",")})`,
  );
}

/** The problems `parseTrace` reports for a text, asserting that it throws. */
function parseProblems(text: string): readonly TraceProblem[] {
  try {
    parseTrace(text);
  } catch (error) {
    assert.ok(error instanceof TraceError, `expected a TraceError, got ${String(error)}`);
    return error.problems;
  }
  throw new assert.AssertionError({ message: "expected parseTrace to throw" });
}

test("runtime: trace sink and span model", () => {
  const sink = reviewTrace();

  // The sink holds every span the script opened, in open order.
  assert.equal(spanCount(sink), 6);
  assert.deepEqual(
    sink.spans.map((span) => `${span.id} ${span.name} ${span.kind} ${span.status}`),
    [
      "span-1 review agent-step ok",
      "span-2 read-src tool-call ok",
      "span-3 summarise llm-call ok",
      "span-4 publish agent-step error",
      "span-5 handoff-to-publish handoff ok",
      "span-6 push tool-call error",
    ],
  );

  // Opening and closing spans builds a tree: two roots, each with its children in open order.
  assert.deepEqual(shape(tree(sink)), ["review(read-src,summarise)", "publish(handoff-to-publish,push)"]);
  const roots = tree(sink);
  assert.equal(roots.length, 2);
  assert.deepEqual(
    roots.map((node) => node.span.parentId),
    [undefined, undefined],
  );
  assert.deepEqual(names(childrenOf(sink, "span-1")), ["read-src", "summarise"]);
  assert.deepEqual(names(childrenOf(sink, "span-4")), ["handoff-to-publish", "push"]);

  // A leaf has no children, and a child is not a root.
  assert.deepEqual(childrenOf(sink, "span-2"), []);
  assert.equal(sink.spans.filter((span) => span.parentId === undefined).length, 2);

  // The handoff is inside the publish step, not the review step.
  assert.deepEqual(names(spansOf(sink, "handoff")), ["handoff-to-publish"]);
  assert.equal(spansOf(sink, "handoff")[0]?.parentId, "span-4");

  // A closed span carries the step it closed on and the outcome; an open one carries neither.
  assert.equal(spanById(sink, "span-6")?.endStep, 6);
  assert.equal(spanById(sink, "span-6")?.status, "error");
  assert.deepEqual(openSpans(sink), []);

  // The trace round-trips through JSON: the text parses back to the same sink, and the sink
  // renders back to the same text, byte for byte.
  const text = renderTrace(sink);
  const parsed = parseTrace(text);
  assert.deepEqual(parsed, sink);
  assert.equal(renderTrace(parsed), text);
  assert.deepEqual(shape(tree(parsed)), shape(tree(sink)));
  assert.deepEqual(names(childrenOf(parsed, "span-1")), ["read-src", "summarise"]);
  assert.deepEqual(names(childrenOf(parsed, "span-4")), ["handoff-to-publish", "push"]);
});

test("the ids are deterministic, sequential and never reused", () => {
  assert.deepEqual(createTraceSink(), { spans: [] });
  assert.equal(spanCount(createTraceSink()), 0);
  assert.deepEqual(tree(createTraceSink()), []);
  assert.equal(renderTrace(createTraceSink()), `{\n  "schemaVersion": 1,\n  "spans": []\n}\n`);

  const run = script(createTraceSink());
  const a = run.open({ name: "a", kind: "agent-step", startStep: 0 });
  const b = run.open({ name: "b", kind: "tool-call", parentId: a.id, startStep: 0 });
  const c = run.open({ name: "c", kind: "llm-call", parentId: a.id, startStep: 0 });
  assert.deepEqual([a.id, b.id, c.id], ["span-1", "span-2", "span-3"]);

  // A root span has no parent, and its end step and status are absent until it is closed.
  assert.equal(a.parentId, undefined);
  assert.equal(a.endStep, undefined);
  assert.equal(a.status, "open");
  assert.deepEqual(a.attributes, {});
  assert.deepEqual(
    openSpans(run.sink()).map((span) => span.id),
    ["span-1", "span-2", "span-3"],
  );

  // Two sinks built the same way are deep-equal: the ids are not a global counter.
  assert.deepEqual(reviewTrace(), reviewTrace());

  // A sink parsed back from its text hands out the next id the same way the original would.
  const parsed = parseTrace(renderTrace(reviewTrace()));
  const next = openSpan(parsed, { name: "after-parse", kind: "agent-step", startStep: 7 });
  assert.equal(next.span.id, "span-7");
  assert.equal(spanCount(next.sink), 7);
  // and the original sink, given the same call, agrees.
  assert.equal(openSpan(reviewTrace(), { name: "after-parse", kind: "agent-step", startStep: 7 }).span.id, "span-7");
});

test("openSpan checks the name, the kind, the step, the parent and the attributes", () => {
  const sink = createTraceSink();
  const refused = (spec: SpanSpec): readonly TraceProblem[] => {
    try {
      openSpan(sink, spec);
    } catch (error) {
      assert.ok(error instanceof TraceError);
      return error.problems;
    }
    throw new assert.AssertionError({ message: "expected openSpan to throw" });
  };

  assert.deepEqual(codes(refused({ name: "", kind: "agent-step", startStep: 0 })), [
    `${TRACE_ISSUE.badName} $.name`,
  ]);
  assert.deepEqual(codes(refused({ name: "   ", kind: "agent-step", startStep: 0 })), [
    `${TRACE_ISSUE.badName} $.name`,
  ]);
  assert.deepEqual(codes(refused({ name: "x", kind: "llm" as SpanKind, startStep: 0 })), [
    `${TRACE_ISSUE.badKind} $.kind`,
  ]);
  assert.deepEqual(codes(refused({ name: "x", kind: "agent-step", startStep: -1 })), [
    `${TRACE_ISSUE.badStep} $.startStep`,
  ]);
  assert.deepEqual(codes(refused({ name: "x", kind: "agent-step", startStep: 1.5 })), [
    `${TRACE_ISSUE.badStep} $.startStep`,
  ]);
  assert.deepEqual(codes(refused({ name: "x", kind: "agent-step", startStep: 0, parentId: "span-9" })), [
    `${TRACE_ISSUE.unknownParent} $.parentId`,
  ]);
  assert.deepEqual(codes(refused({ name: "x", kind: "agent-step", startStep: 0, parentId: "" })), [
    `${TRACE_ISSUE.badId} $.parentId`,
  ]);
  assert.deepEqual(
    codes(
      refused({
        name: "x",
        kind: "agent-step",
        startStep: 0,
        attributes: { ok: true, bad: Number.NaN, worse: null as unknown as string },
      }),
    ),
    [`${TRACE_ISSUE.badAttribute} $.attributes.bad`, `${TRACE_ISSUE.badAttribute} $.attributes.worse`],
  );
  assert.deepEqual(
    codes(refused({ name: "x", kind: "agent-step", startStep: 0, attributes: [] as unknown as Record<string, string> })),
    [`${TRACE_ISSUE.badAttribute} $.attributes`],
  );

  // Every problem is reported at once, and the message reads `path: message`.
  try {
    openSpan(sink, { name: "", kind: "llm" as SpanKind, startStep: -3, parentId: "span-1" });
    throw new assert.AssertionError({ message: "expected openSpan to throw" });
  } catch (error) {
    assert.ok(error instanceof TraceError);
    assert.deepEqual(codes(error.problems), [
      `${TRACE_ISSUE.badName} $.name`,
      `${TRACE_ISSUE.badKind} $.kind`,
      `${TRACE_ISSUE.badStep} $.startStep`,
      `${TRACE_ISSUE.unknownParent} $.parentId`,
    ]);
    assert.equal(error.message, "$.name: must be a non-empty string");
    assert.equal(error.name, "TraceError");
  }

  // A rejected open leaves the sink alone.
  assert.equal(spanCount(sink), 0);
  assert.deepEqual(sink, { spans: [] });

  // A parent must be opened before its child, and the child's attributes are its own.
  const parent = openSpan(sink, { name: "parent", kind: "agent-step", startStep: 0 });
  const child = openSpan(parent.sink, {
    name: "child",
    kind: "tool-call",
    parentId: parent.span.id,
    startStep: 0,
    attributes: { tool: "read" },
  });
  assert.equal(child.span.parentId, "span-1");
  assert.deepEqual(child.span.attributes, { tool: "read" });
  assert.deepEqual(childrenOf(child.sink, "span-1"), [child.span]);
});

test("closeSpan sets the end step and the status, and merges the attributes", () => {
  const opened = openSpan(createTraceSink(), {
    name: "summarise",
    kind: "llm-call",
    startStep: 2,
    attributes: { model: "setu-mini", tokens: 812 },
  });
  const sink = opened.sink;

  // The default status is ok, and the attributes given on close are merged over the span's own.
  const ok = closeSpan(sink, "span-1", { endStep: 4, attributes: { tokens: 900, finish: "stop" } });
  assert.equal(ok.span.status, "ok");
  assert.equal(ok.span.endStep, 4);
  assert.deepEqual(ok.span.attributes, { finish: "stop", model: "setu-mini", tokens: 900 });
  assert.equal(ok.span.startStep, 2);
  assert.deepEqual(openSpans(ok.sink), []);
  // The open sink is unchanged: the span it holds is still open with its original attributes.
  assert.equal(spanById(sink, "span-1")?.status, "open");
  assert.deepEqual(spanById(sink, "span-1")?.attributes, { model: "setu-mini", tokens: 812 });

  // A span may close on the step it opened on, with the status error.
  const error = closeSpan(sink, "span-1", { endStep: 2, status: "error" });
  assert.equal(error.span.status, "error");
  assert.equal(error.span.endStep, 2);
  assert.deepEqual(error.span.attributes, { model: "setu-mini", tokens: 812 });

  const refused = (id: string, spec: SpanCloseSpec, from: TraceSink): readonly TraceProblem[] => {
    try {
      closeSpan(from, id, spec);
    } catch (e) {
      assert.ok(e instanceof TraceError);
      return e.problems;
    }
    throw new assert.AssertionError({ message: "expected closeSpan to throw" });
  };

  // Closing an unknown span names the id.
  assert.deepEqual(codes(refused("span-9", { endStep: 3 }, sink)), [
    `${TRACE_ISSUE.unknownSpan} span-9`,
  ]);
  // A span is closed once.
  assert.deepEqual(codes(refused("span-1", { endStep: 3 }, ok.sink)), [
    `${TRACE_ISSUE.alreadyClosed} span-1`,
  ]);
  // The status of a close is ok or error: `open` is not a way to close a span.
  assert.deepEqual(codes(refused("span-1", { endStep: 3, status: "open" as unknown as "ok" }, sink)), [
    `${TRACE_ISSUE.badStatus} $.status`,
  ]);
  // The end step is a non-negative integer, never before the start step.
  assert.deepEqual(codes(refused("span-1", { endStep: 1 }, sink)), [`${TRACE_ISSUE.badStep} $.endStep`]);
  assert.deepEqual(codes(refused("span-1", { endStep: -1 }, sink)), [`${TRACE_ISSUE.badStep} $.endStep`]);
  assert.deepEqual(codes(refused("span-1", { endStep: 2.5 }, sink)), [`${TRACE_ISSUE.badStep} $.endStep`]);
  assert.deepEqual(
    codes(refused("span-1", { endStep: 3, attributes: { bad: { n: 1 } as unknown as string } }, sink)),
    [`${TRACE_ISSUE.badAttribute} $.attributes.bad`],
  );
  // A rejected close leaves the sink alone.
  assert.equal(spanById(sink, "span-1")?.status, "open");
});

test("the queries answer for one kind, one parent, the whole tree, one id and the open spans", () => {
  const sink = reviewTrace();

  // spansOf: one kind, in open order; an unknown kind answers nothing.
  assert.deepEqual(names(spansOf(sink, "agent-step")), ["review", "publish"]);
  assert.deepEqual(names(spansOf(sink, "tool-call")), ["read-src", "push"]);
  assert.deepEqual(names(spansOf(sink, "llm-call")), ["summarise"]);
  assert.deepEqual(names(spansOf(sink, "handoff")), ["handoff-to-publish"]);
  assert.deepEqual(spansOf(sink, "other" as SpanKind), []);
  // Every span is of exactly one kind.
  const counted = SPAN_KINDS.reduce((total, kind) => total + spansOf(sink, kind).length, 0);
  assert.equal(counted, spanCount(sink));

  // childrenOf: the direct children only, in open order.
  assert.deepEqual(names(childrenOf(sink, "span-1")), ["read-src", "summarise"]);
  assert.deepEqual(names(childrenOf(sink, "span-4")), ["handoff-to-publish", "push"]);
  assert.deepEqual(childrenOf(sink, "span-3"), []);
  // childrenOf on an id the sink does not hold is an error, not an empty list.
  assert.throws(
    () => childrenOf(sink, "span-99"),
    (error: unknown) => {
      assert.ok(error instanceof TraceError);
      assert.equal(error.problems[0]?.code, TRACE_ISSUE.unknownSpan);
      assert.equal(error.problems[0]?.path, "span-99");
      return true;
    },
  );

  // spanById: the span, or undefined.
  assert.equal(spanById(sink, "span-1")?.name, "review");
  assert.equal(spanById(sink, "span-99"), undefined);

  // tree: roots in open order, children in open order, three levels deep when a span nests.
  const run = script(createTraceSink());
  const outer = run.open({ name: "outer", kind: "agent-step", startStep: 0 });
  const middle = run.open({ name: "middle", kind: "tool-call", parentId: outer.id, startStep: 0 });
  const inner = run.open({ name: "inner", kind: "llm-call", parentId: middle.id, startStep: 1 });
  const sibling = run.open({ name: "sibling", kind: "handoff", parentId: outer.id, startStep: 1 });
  run.close(inner.id, { endStep: 1 });
  run.close(sibling.id, { endStep: 2 });
  run.close(middle.id, { endStep: 2 });
  run.close(outer.id, { endStep: 2 });
  assert.deepEqual(shape(tree(run.sink())), ["outer(middle(inner),sibling)"]);
  assert.deepEqual(names(childrenOf(run.sink(), "span-1")), ["middle", "sibling"]);

  // openSpans: the spans that are still open, in open order — a partial tree is a valid trace.
  const partial = script(createTraceSink());
  const root = partial.open({ name: "root", kind: "agent-step", startStep: 0 });
  const leaf = partial.open({ name: "leaf", kind: "tool-call", parentId: root.id, startStep: 0 });
  partial.close(leaf.id, { endStep: 0 });
  assert.deepEqual(
    openSpans(partial.sink()).map((span) => span.id),
    ["span-1"],
  );
  assert.deepEqual(shape(tree(partial.sink())), ["root(leaf)"]);
  assert.equal(spanById(partial.sink(), "span-1")?.endStep, undefined);

  // spanCount counts every span, open or closed.
  assert.equal(spanCount(run.sink()), 4);
});

test("the trace renders to deterministic JSON text and parses back", () => {
  const sink = reviewTrace();
  const text = renderTrace(sink);

  // Two-space indent, one trailing newline, keys in the order the Span interface declares them.
  assert.ok(text.endsWith("}\n"));
  assert.ok(!text.endsWith("}\n\n"));
  assert.match(text, /^\{\n {2}"schemaVersion": 1,\n {2}"spans": \[\n {4}\{\n {6}"id": "span-1",\n {6}"name": "review",/);
  const wire = JSON.parse(text) as { schemaVersion: number; spans: Record<string, unknown>[] };
  assert.equal(wire.schemaVersion, TRACE_SCHEMA_VERSION);
  assert.equal(wire.spans.length, 6);
  assert.deepEqual(Object.keys(wire.spans[0] ?? {}), [
    "id",
    "name",
    "kind",
    "startStep",
    "endStep",
    "attributes",
    "status",
  ]);
  // A span with a parent carries the parentId right after the id; a root span has no parentId.
  assert.deepEqual(Object.keys(wire.spans[1] ?? {}), [
    "id",
    "parentId",
    "name",
    "kind",
    "startStep",
    "endStep",
    "attributes",
    "status",
  ]);
  assert.equal(wire.spans[0]?.["parentId"], undefined);

  // An open span has no endStep on the wire, and a span with no attributes still has `{}`.
  const partial = openSpan(createTraceSink(), { name: "only", kind: "agent-step", startStep: 0 });
  const partialText = renderTrace(partial.sink);
  assert.equal(JSON.parse(partialText).spans[0].endStep, undefined);
  assert.deepEqual(JSON.parse(partialText).spans[0].attributes, {});
  assert.deepEqual(parseTrace(partialText), partial.sink);

  // The text is deterministic: the same sink renders the same text, whatever order the
  // attributes were written in.
  assert.equal(renderTrace(reviewTrace()), text);
  const one = openSpan(createTraceSink(), {
    name: "x",
    kind: "llm-call",
    startStep: 0,
    attributes: { b: 2, a: 1, c: 3 },
  });
  const two = openSpan(createTraceSink(), {
    name: "x",
    kind: "llm-call",
    startStep: 0,
    attributes: { c: 3, a: 1, b: 2 },
  });
  assert.equal(renderTrace(one.sink), renderTrace(two.sink));
  assert.deepEqual(Object.keys(one.span.attributes), ["a", "b", "c"]);

  // The round trip is exact both ways.
  assert.deepEqual(parseTrace(text), sink);
  assert.equal(renderTrace(parseTrace(text)), text);

  // Text that is not JSON at all.
  assert.deepEqual(codes(parseProblems("{ not json")), [`${TRACE_ISSUE.notJson} $`]);

  // JSON that is not a trace.
  assert.deepEqual(codes(parseProblems("[]")), [`${TRACE_ISSUE.notTrace} $`]);
  assert.deepEqual(codes(parseProblems('{"schemaVersion":1}')), [`${TRACE_ISSUE.notTrace} $.spans`]);
  assert.deepEqual(codes(parseProblems('{"schemaVersion":2,"spans":[]}')), [
    `${TRACE_ISSUE.badVersion} $.schemaVersion`,
  ]);

  // A trace whose span is not a span, one problem per field, every problem at once.
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [
            {
              id: "",
              name: "",
              kind: "mystery",
              startStep: -1,
              attributes: { tokens: null },
              status: "finished",
            },
          ],
        }),
      ),
    ),
    [
      `${TRACE_ISSUE.badId} $.spans[0].id`,
      `${TRACE_ISSUE.badName} $.spans[0].name`,
      `${TRACE_ISSUE.badKind} $.spans[0].kind`,
      `${TRACE_ISSUE.badStep} $.spans[0].startStep`,
      `${TRACE_ISSUE.badStatus} $.spans[0].status`,
      `${TRACE_ISSUE.badAttribute} $.spans[0].attributes.tokens`,
    ],
  );

  // The status and the end step have to agree.
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [{ id: "span-1", name: "open-with-end", kind: "handoff", startStep: 0, endStep: 2, attributes: {}, status: "open" }],
        }),
      ),
    ),
    [`${TRACE_ISSUE.inconsistentState} $.spans[0].endStep`],
  );
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [{ id: "span-1", name: "closed-without-end", kind: "handoff", startStep: 0, attributes: {}, status: "ok" }],
        }),
      ),
    ),
    [`${TRACE_ISSUE.inconsistentState} $.spans[0].endStep`],
  );

  // A span that ends before it starts is a bad step.
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [{ id: "span-1", name: "backwards", kind: "tool-call", startStep: 4, endStep: 3, attributes: {}, status: "ok" }],
        }),
      ),
    ),
    [`${TRACE_ISSUE.badStep} $.spans[0].endStep`],
  );

  // A parent has to be a span opened before its child: a missing parent and a cycle are both
  // refused, which is what makes the tree finite.
  const cyclic = JSON.stringify({
    schemaVersion: 1,
    spans: [
      { id: "span-1", parentId: "span-2", name: "a", kind: "agent-step", startStep: 0, endStep: 1, attributes: {}, status: "ok" },
      { id: "span-2", parentId: "span-1", name: "b", kind: "tool-call", startStep: 0, endStep: 1, attributes: {}, status: "ok" },
    ],
  });
  assert.deepEqual(codes(parseProblems(cyclic)), [`${TRACE_ISSUE.unknownParent} $.spans[0].parentId`]);
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [{ id: "span-1", parentId: "span-9", name: "orphan", kind: "handoff", startStep: 0, endStep: 0, attributes: {}, status: "ok" }],
        }),
      ),
    ),
    [`${TRACE_ISSUE.unknownParent} $.spans[0].parentId`],
  );

  // A duplicate id is refused, naming the span that already has it.
  assert.deepEqual(
    codes(
      parseProblems(
        JSON.stringify({
          schemaVersion: 1,
          spans: [
            { id: "span-1", name: "a", kind: "agent-step", startStep: 0, endStep: 0, attributes: {}, status: "ok" },
            { id: "span-1", name: "b", kind: "agent-step", startStep: 1, endStep: 1, attributes: {}, status: "ok" },
          ],
        }),
      ),
    ),
    [`${TRACE_ISSUE.duplicateId} $.spans[1].id`],
  );
});

test("nothing is mutated, a frozen value is handled, and two builds agree", () => {
  // A frozen sink, span, attributes object and spec are all handled without a throw.
  const spec: SpanSpec = Object.freeze({
    name: "frozen",
    kind: "llm-call" as const,
    startStep: 0,
    attributes: Object.freeze({ model: "setu-mini", tokens: 10 }),
  });
  const opened = openSpan(createTraceSink(), spec);
  const frozen = Object.freeze({
    spans: Object.freeze([Object.freeze(opened.span)]),
  });
  const closed = closeSpan(frozen, "span-1", Object.freeze({ endStep: 1, attributes: Object.freeze({ tokens: 12 }) }));
  assert.equal(closed.span.status, "ok");
  assert.deepEqual(closed.span.attributes, { model: "setu-mini", tokens: 12 });
  assert.equal(spanById(frozen, "span-1")?.status, "open");
  assert.deepEqual(shape(tree(frozen)), ["frozen"]);
  assert.deepEqual(openSpans(frozen).map((span) => span.id), ["span-1"]);
  assert.equal(renderTrace(frozen).includes('"endStep": 1'), false);
  assert.equal(parseTrace(renderTrace(closed.sink)).spans[0]?.endStep, 1);

  // The sink and the attributes object given in are never written to.
  const sink = createTraceSink();
  const attributes = { tool: "read", path: "a.ts" };
  const child = openSpan(sink, { name: "read", kind: "tool-call", startStep: 0, attributes });
  const before = JSON.stringify(attributes);
  attributes.tool = "write";
  assert.equal(JSON.stringify({ ...attributes, tool: "read" }), before);
  assert.deepEqual(child.span.attributes, { path: "a.ts", tool: "read" });
  assert.deepEqual(sink, { spans: [] });
  const closedSink = closeSpan(child.sink, "span-1", { endStep: 1, attributes: { bytes: 3 } }).sink;
  assert.equal(spanById(child.sink, "span-1")?.status, "open");
  assert.equal(spanById(closedSink, "span-1")?.status, "ok");

  // A snapshot of the review trace is unchanged by reading it.
  const review = reviewTrace();
  const snapshot = JSON.stringify(review);
  renderTrace(review);
  tree(review);
  spansOf(review, "llm-call");
  childrenOf(review, "span-1");
  openSpans(review);
  assert.equal(JSON.stringify(review), snapshot);

  // Two builds from the same script are deep-equal and render the same text.
  assert.deepEqual(reviewTrace(), reviewTrace());
  assert.equal(renderTrace(reviewTrace()), renderTrace(reviewTrace()));

  // The type guards answer for the values the model admits and nothing else.
  for (const kind of SPAN_KINDS) assert.equal(isSpanKind(kind), true);
  for (const status of SPAN_STATUSES) assert.equal(isSpanStatus(status), true);
  assert.equal(isSpanKind("trace"), false);
  assert.equal(isSpanKind(7), false);
  assert.equal(isSpanStatus("done"), false);
  assert.equal(isSpanAttribute("a"), true);
  assert.equal(isSpanAttribute(0), true);
  assert.equal(isSpanAttribute(false), true);
  assert.equal(isSpanAttribute(Number.POSITIVE_INFINITY), false);
  assert.equal(isSpanAttribute(null), false);
  assert.equal(isSpanAttribute({ n: 1 }), false);
});

test("the fixtures under tests/fixtures/runtime-trace", () => {
  // The review trace the script above builds is the trace the fixture records, byte for byte.
  const text = fixture("wp-080.review.json");
  assert.equal(renderTrace(reviewTrace()), text);
  const sink = parseTrace(text);
  assert.equal(spanCount(sink), 6);
  assert.deepEqual(shape(tree(sink)), ["review(read-src,summarise)", "publish(handoff-to-publish,push)"]);
  assert.deepEqual(names(childrenOf(sink, "span-1")), ["read-src", "summarise"]);
  assert.deepEqual(names(childrenOf(sink, "span-4")), ["handoff-to-publish", "push"]);
  assert.deepEqual(
    sink.spans.map((span) => span.kind),
    ["agent-step", "tool-call", "llm-call", "agent-step", "handoff", "tool-call"],
  );
  // The two spans that failed carry the error status and the step they failed on.
  assert.deepEqual(
    sink.spans.filter((span) => span.status === "error").map((span) => `${span.name}@${span.endStep}`),
    ["publish@6", "push@6"],
  );
  // The llm-call is the one span with a token count: the cost report reads it from there.
  const model = spansOf(sink, "llm-call")[0];
  assert.equal(model?.attributes["tokens"], 812);
  assert.equal(model?.attributes["model"], "setu-mini");
  // The trace renders back to the fixture text, and parses back to the same sink.
  assert.equal(renderTrace(sink), text);
  assert.deepEqual(parseTrace(renderTrace(sink)), sink);

  // The invalid fixture is not a trace: every problem is reported, in span order.
  const problems = parseProblems(fixture("wp-080.invalid.json"));
  assert.deepEqual(codes(problems), [
    `${TRACE_ISSUE.badName} $.spans[0].name`,
    `${TRACE_ISSUE.duplicateId} $.spans[1].id`,
    `${TRACE_ISSUE.badKind} $.spans[1].kind`,
    `${TRACE_ISSUE.badStep} $.spans[1].endStep`,
    `${TRACE_ISSUE.badAttribute} $.spans[1].attributes.tokens`,
    `${TRACE_ISSUE.unknownParent} $.spans[2].parentId`,
    `${TRACE_ISSUE.inconsistentState} $.spans[3].endStep`,
    `${TRACE_ISSUE.notTrace} $.spans[4]`,
  ]);
  assert.equal(problems.length, 8);
  // Every problem reads `path: message`, a lowercase message with no closing period.
  for (const problem of problems) {
    assert.match(problem.message, /^[a-z0-9$]/);
    assert.equal(problem.message.endsWith("."), false);
  }
});
