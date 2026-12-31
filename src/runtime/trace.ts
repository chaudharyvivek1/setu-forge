/** Setu compiler — the runtime trace sink and span model (WP-080).
 *
 * Plan: LANG-122 / `01-language/reference/telemetry.md` — "trace marks a span; every model call,
 * tool call and handoff inside it is recorded with its cost" and "The trace id is the join key
 * for replay and for the token report"; the same page lowers the construct "as structured events
 * to the runtime's trace sink". IR-084 / `02-compiler/ir/trace_span.md` — the `trace_span`
 * instruction "marks a span for tracing and cost accounting" and is lowered to "a runtime span
 * call". ADR-029 — "Every model call and tool call is recorded in a span", so that "cost per task
 * is attributable". LONG-014 / `11-long-tasks/budget-overrun.md` — a task stopped by its budget
 * "keeps the partial result and records the stopping point in the trace".
 * Work package: WP-080 (Runtime: trace sink and span model).
 *
 * What this module is
 * -------------------
 * The scheduler (WP-078, `src/runtime/scheduler.ts`) records the order its steps ran in as a flat
 * list of task ids, and the handoff queue (WP-079, `src/runtime/handoff-queue.ts`) records the
 * handoffs a session passed on. Neither says which model call, tool call or handoff happened
 * *inside* which step, and neither carries the attributes a report needs. This module is that
 * record: the span a runtime opens around a piece of work, the sink that keeps every span it was
 * told about, and the queries that turn the flat list back into the tree the run was.
 *
 * The model
 * ---------
 *   Span       — one span: `{ id, parentId, name, kind, startStep, endStep, attributes, status }`.
 *   SpanKind   — `agent-step` | `tool-call` | `llm-call` | `handoff`: the four things the plan
 *                says are recorded.
 *   SpanStatus — `open` | `ok` | `error`. A span is `open` from `openSpan` until `closeSpan`.
 *   TraceSink  — the whole state, a value: `{ spans }`, the spans in the order they were opened.
 *                Nothing is mutated; every operation returns a new sink.
 *   SpanNode   — one node of the tree: `{ span, children }`.
 *
 * A span's `id` is `span-1`, `span-2`, …: assigned by the sink in open order, never reused, and
 * derived from the highest id in the sink rather than from a counter — so a sink parsed back from
 * its JSON text hands out the next id exactly as the sink that wrote it would. A root span has no
 * `parentId`; a span that is still open has no `endStep`. `attributes` are flat and always
 * present (`{}` when there are none); a value is a string, a finite number or a boolean.
 *
 * The API
 * -------
 *   createTraceSink()                          -> the empty sink
 *   openSpan(sink, { name, kind, startStep, parentId?, attributes? })
 *                                              -> { sink, span }: the span is recorded as `open`
 *   closeSpan(sink, id, { endStep, status?, attributes? })
 *                                              -> { sink, span }: the span is closed and the
 *                                                 attributes given are merged over its own
 *   spanById(sink, id)                         -> the span, or `undefined`
 *   spansOf(sink, kind)                        -> the spans of one kind, in open order
 *   childrenOf(sink, id)                       -> the direct children of a span, in open order
 *   tree(sink)                                 -> the roots, each with its children
 *   openSpans(sink)                            -> the spans that have not been closed
 *   spanCount(sink)                            -> how many spans the sink holds
 *   renderTrace(sink)                          -> the deterministic JSON text of a sink
 *   parseTrace(text)                           -> the sink that text describes
 *
 * Every check is reported as a `TraceProblem` — `{ code, path, message }`, the shape WP-124 and
 * WP-079 use, `path` pointing into the call's argument (`$.name`, `$.parentId`, `$.spans[2].kind`)
 * and a lowercase `message` with no closing period, so a problem reads `path: message`. The codes
 * are this module's own family, `trace/…`, not the compiler's `E`-code catalogue.
 *
 * The tree
 * --------
 * `tree(sink)` is the shape the plan's `trace span "review" { … }` asks for: the roots are the
 * spans with no parent, in open order, and each node's `children` are the spans that name it as
 * their parent, in the order they were opened. A parent is always opened before its child — a
 * `parentId` that names a span the sink does not have yet is a problem — so the tree is finite
 * and the ordering is the run's own order, not a sort.
 *
 * Determinism and purity
 * ----------------------
 * There is no I/O, no clock, no randomness and no global state: the same sink and the same call
 * always give the same result, and two sinks built by the same opens and closes are deep-equal,
 * and render byte for byte. Nothing the caller passes in is modified — a frozen sink, span,
 * attributes object or spec is handled without a throw. The steps are the caller's counters
 * (`startStep`, `endStep`): this module never reads a clock, so a trace is as reproducible as the
 * scheduler that drove it.
 *
 * What is not here
 * ----------------
 * There is no cost arithmetic, no sampling, no exporter and no clock: a span records the steps
 * and the attributes it was given, and a token report (the plan's "cost per task is
 * attributable") reads `spansOf(sink, "llm-call")` and its own `attributes`. The sink is
 * in-memory and unbounded — a long run is a long trace — and it never drops or rewrites a span it
 * already holds: a trace that lost spans is not a trace.
 */
import type { HandoffProblem } from "../../process/handoff/schema.js";

/** The four kinds of span the plan records: a step of an agent, a tool call, a model call and a
 *  handoff. The list is the order `SPAN_KINDS` reports them in. */
export const SPAN_KINDS: readonly SpanKind[] = ["agent-step", "tool-call", "llm-call", "handoff"];

/** One kind of span. */
export type SpanKind = "agent-step" | "tool-call" | "llm-call" | "handoff";

/** The statuses a span takes: `open` from `openSpan` until `closeSpan`, then `ok` or `error`. */
export const SPAN_STATUSES: readonly SpanStatus[] = ["open", "ok", "error"];

/** One status of a span. */
export type SpanStatus = "open" | "ok" | "error";

/** One attribute value: a string, a finite number or a boolean. Anything else is a problem. */
export type SpanAttribute = string | number | boolean;

/** The attributes of a span: a flat record, never nested. */
export type SpanAttributes = Readonly<Record<string, SpanAttribute>>;

/** One span: a named piece of work of one kind, inside a parent span when it has one. */
export interface Span {
  /** The span's id, `span-1`, `span-2`, …, unique in the sink it belongs to. */
  readonly id: string;
  /** The id of the span this one runs inside, or `undefined` for a root span. */
  readonly parentId: string | undefined;
  /** The span's name: the `trace span "review" { … }` name, a constant in the source. */
  readonly name: string;
  /** What the span records: an agent step, a tool call, a model call or a handoff. */
  readonly kind: SpanKind;
  /** The step the span opened on, 0-based, counted by the caller. */
  readonly startStep: number;
  /** The step the span closed on, or `undefined` while the span is `open`. */
  readonly endStep: number | undefined;
  /** The span's attributes, always present; `{}` when there are none. */
  readonly attributes: SpanAttributes;
  /** Whether the span is still open, closed well, or closed in error. */
  readonly status: SpanStatus;
}

/** The trace sink: the spans recorded so far, in the order they were opened. */
export interface TraceSink {
  readonly spans: readonly Span[];
}

/** What `openSpan` is given: everything a span has but its id, its end and its status. */
export interface SpanSpec {
  /** The span's name: a non-empty string. */
  readonly name: string;
  /** The kind of span. */
  readonly kind: SpanKind;
  /** The step the span opens on: a non-negative integer. */
  readonly startStep: number;
  /** The id of the span this one runs inside, when it is not a root. */
  readonly parentId?: string;
  /** The span's attributes; `{}` when absent. */
  readonly attributes?: SpanAttributes;
}

/** What `closeSpan` is given: the step the span ended on, and optionally its outcome. */
export interface SpanCloseSpec {
  /** The step the span closes on: a non-negative integer, never before `startStep`. */
  readonly endStep: number;
  /** The outcome; `ok` when absent. `open` is not a way to close a span. */
  readonly status?: "ok" | "error";
  /** Attributes merged over the span's own: a key here wins over the same key there. */
  readonly attributes?: SpanAttributes;
}

/** One node of the trace tree: a span and the spans that ran inside it. */
export interface SpanNode {
  readonly span: Span;
  readonly children: readonly SpanNode[];
}

/** The codes a `TraceProblem` carries. A code is stable; `path` and `message` say where and
 *  what. */
export const TRACE_ISSUE = {
  /** The span name is not a non-empty string. */
  badName: "trace/bad-name",
  /** The span kind is not one of `SPAN_KINDS`. */
  badKind: "trace/bad-kind",
  /** A step is not a non-negative integer, or a span ends before it started. */
  badStep: "trace/bad-step",
  /** The parent is not a span the sink holds, or it was opened after its child. */
  unknownParent: "trace/unknown-parent",
  /** No span of that id in the sink. */
  unknownSpan: "trace/unknown-span",
  /** The span is already closed. */
  alreadyClosed: "trace/already-closed",
  /** The status is not one a close may set (`ok` or `error`). */
  badStatus: "trace/bad-status",
  /** An attribute value is not a string, a finite number or a boolean. */
  badAttribute: "trace/bad-attribute",
  /** A span id is not a non-empty string. */
  badId: "trace/bad-id",
  /** Two spans of one trace share an id. */
  duplicateId: "trace/duplicate-id",
  /** The status and the end step disagree: `open` with an end, or closed without one. */
  inconsistentState: "trace/inconsistent-state",
  /** The text is not valid JSON. */
  notJson: "trace/not-json",
  /** The text is valid JSON but not a trace: no `spans` array, or a span that is not an object. */
  notTrace: "trace/not-trace",
  /** The trace declares a schema version this module does not read. */
  badVersion: "trace/bad-version",
} as const;

/** One issue code of `TRACE_ISSUE`. */
export type TraceIssueCode = (typeof TRACE_ISSUE)[keyof typeof TRACE_ISSUE];

/** One thing wrong with a call or with a trace's text: the WP-124 `HandoffProblem` shape (`path`
 *  and a lowercase `message` with no closing period) plus the stable `code` above. */
export interface TraceProblem extends HandoffProblem {
  readonly code: TraceIssueCode;
}

/** The schema version `renderTrace` writes and `parseTrace` reads. */
export const TRACE_SCHEMA_VERSION = 1;

/** The error every rejected call and every unreadable trace throws: the message is the first
 *  problem, `problems` is all of them, in the order they were found. */
export class TraceError extends Error {
  readonly problems: readonly TraceProblem[];

  constructor(message: string, problems: readonly TraceProblem[] = []) {
    super(message);
    this.name = "TraceError";
    this.problems = problems;
  }
}

/** A problem at a path of the call: `$.name`, `$.parentId`, `$` for the sink. */
function problem(code: TraceIssueCode, path: string, message: string): TraceProblem {
  return { code, path, message };
}

/** The error for a list of problems: the first one's path and message, and the whole list. */
function fail(problems: readonly TraceProblem[]): TraceError {
  const first = problems[0];
  if (first === undefined) throw new Error("trace: fail called with no problems");
  return new TraceError(`${first.path}: ${first.message}`, problems);
}

/** The id prefix of every span: `span-1`, `span-2`, … */
const SPAN_ID_PREFIX = "span-";

/** Whether a value is one of the four span kinds. */
export function isSpanKind(value: unknown): value is SpanKind {
  return typeof value === "string" && (SPAN_KINDS as readonly string[]).includes(value);
}

/** Whether a value is one of the three span statuses. */
export function isSpanStatus(value: unknown): value is SpanStatus {
  return typeof value === "string" && (SPAN_STATUSES as readonly string[]).includes(value);
}

/** Whether a value is a step counter: an integer, zero or more. */
function isStep(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Whether a value is a span attribute: a string, a finite number or a boolean. */
export function isSpanAttribute(value: unknown): value is SpanAttribute {
  if (typeof value === "string" || typeof value === "boolean") return true;
  return typeof value === "number" && Number.isFinite(value);
}

/** The problems with an attributes object: not an object, or a value that is not an attribute.
 *  The paths are rooted at `path`, e.g. `$.attributes.agent` or `$.spans[1].attributes.tokens`. */
function attributeProblems(attributes: unknown, path: string): readonly TraceProblem[] {
  if (attributes === null || typeof attributes !== "object" || Array.isArray(attributes)) {
    return [problem(TRACE_ISSUE.badAttribute, path, "must be an object of attribute values")];
  }
  const problems: TraceProblem[] = [];
  for (const [key, value] of Object.entries(attributes as Record<string, unknown>)) {
    if (!isSpanAttribute(value)) {
      problems.push(
        problem(TRACE_ISSUE.badAttribute, `${path}.${key}`, "must be a string, a finite number or a boolean"),
      );
    }
  }
  return problems;
}

/** A copy of an attributes object the caller gave, with the keys in sorted order, so two sinks
 *  built the same way render byte for byte whatever order the caller wrote the keys in. */
function copyAttributes(attributes: SpanAttributes): SpanAttributes {
  const out: Record<string, SpanAttribute> = {};
  for (const key of Object.keys(attributes).sort()) {
    const value = attributes[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The highest `span-N` suffix in a sink, or 0 when there is none: what the next id is derived
 *  from, so a sink parsed back from its text hands out the same next id as the sink that wrote
 *  it. */
function highestSpanSuffix(spans: readonly Span[]): number {
  let highest = 0;
  for (const span of spans) {
    if (!span.id.startsWith(SPAN_ID_PREFIX)) continue;
    const suffix = Number(span.id.slice(SPAN_ID_PREFIX.length));
    if (Number.isInteger(suffix) && suffix > highest) highest = suffix;
  }
  return highest;
}

/** The empty sink: no spans. */
export function createTraceSink(): TraceSink {
  return { spans: [] };
}

/** How many spans the sink holds. */
export function spanCount(sink: TraceSink): number {
  return sink.spans.length;
}

/** The span of that id, or `undefined` when the sink has none. */
export function spanById(sink: TraceSink, id: string): Span | undefined {
  return sink.spans.find((span) => span.id === id);
}

/** The spans of one kind, in the order they were opened. */
export function spansOf(sink: TraceSink, kind: SpanKind): readonly Span[] {
  return sink.spans.filter((span) => span.kind === kind);
}

/** The direct children of the span `id`, in the order they were opened. Throws `TraceError`
 *  (`trace/unknown-span`) when the sink has no span of that id. */
export function childrenOf(sink: TraceSink, id: string): readonly Span[] {
  if (spanById(sink, id) === undefined) {
    throw new TraceError(`${id}: no span of that id in the trace`, [
      problem(TRACE_ISSUE.unknownSpan, id, "no span of that id in the trace"),
    ]);
  }
  return sink.spans.filter((span) => span.parentId === id);
}

/** The spans that have not been closed, in the order they were opened. */
export function openSpans(sink: TraceSink): readonly Span[] {
  return sink.spans.filter((span) => span.status === "open");
}

/** The trace as a tree: the root spans in open order, each with its children in open order. */
export function tree(sink: TraceSink): readonly SpanNode[] {
  const nodes = new Map<string, SpanNode>();
  const childrenOfId = new Map<string, Span[]>();
  for (const span of sink.spans) {
    nodes.set(span.id, { span, children: [] });
    if (span.parentId === undefined) continue;
    const siblings = childrenOfId.get(span.parentId);
    if (siblings === undefined) childrenOfId.set(span.parentId, [span]);
    else siblings.push(span);
  }
  const build = (span: Span): SpanNode => ({
    span,
    children: (childrenOfId.get(span.id) ?? []).map(build),
  });
  return sink.spans.filter((span) => span.parentId === undefined).map(build);
}

/** Record a new span in the sink: `status` is `open` and `endStep` is `undefined` until
 *  `closeSpan`. Returns the new sink and the span; the sink given in is unchanged.
 *
 * Throws `TraceError` with every problem when the spec is not a span: the name is not a non-empty
 * string, the kind is not one of `SPAN_KINDS`, the start step is not a non-negative integer, the
 * parent is not a span the sink already holds (or was opened after its child), or an attribute is
 * not a string, a finite number or a boolean. */
export function openSpan(sink: TraceSink, spec: SpanSpec): { sink: TraceSink; span: Span } {
  const problems: TraceProblem[] = [];
  if (typeof spec.name !== "string" || spec.name.trim() === "") {
    problems.push(problem(TRACE_ISSUE.badName, "$.name", "must be a non-empty string"));
  }
  if (!isSpanKind(spec.kind)) {
    problems.push(
      problem(TRACE_ISSUE.badKind, "$.kind", `must be one of ${SPAN_KINDS.join(", ")}`),
    );
  }
  if (!isStep(spec.startStep)) {
    problems.push(problem(TRACE_ISSUE.badStep, "$.startStep", "must be an integer, zero or more"));
  }
  if (spec.parentId !== undefined) {
    if (typeof spec.parentId !== "string" || spec.parentId === "") {
      problems.push(problem(TRACE_ISSUE.badId, "$.parentId", "must be a non-empty span id"));
    } else if (spanById(sink, spec.parentId) === undefined) {
      problems.push(
        problem(
          TRACE_ISSUE.unknownParent,
          "$.parentId",
          `${spec.parentId} is not a span the sink holds yet; open the parent first`,
        ),
      );
    }
  }
  if (spec.attributes !== undefined) {
    problems.push(...attributeProblems(spec.attributes, "$.attributes"));
  }
  if (problems.length > 0) throw fail(problems);

  const id = `${SPAN_ID_PREFIX}${highestSpanSuffix(sink.spans) + 1}`;
  const span: Span = {
    id,
    parentId: spec.parentId,
    name: spec.name,
    kind: spec.kind,
    startStep: spec.startStep,
    endStep: undefined,
    attributes: spec.attributes === undefined ? {} : copyAttributes(spec.attributes),
    status: "open",
  };
  return { sink: { spans: [...sink.spans, span] }, span };
}

/** Close the span `id`: set its end step and its status (`ok` when the caller names none), and
 *  merge the attributes given over the span's own. Returns the new sink and the closed span; the
 *  sink given in is unchanged.
 *
 * Throws `TraceError` when the sink has no span of that id (`trace/unknown-span`), the span is
 * already closed (`trace/already-closed`), the status is not `ok` or `error` (`trace/bad-status`),
 * the end step is not an integer zero or more or is before the span's start step
 * (`trace/bad-step`), or an attribute is not an attribute value (`trace/bad-attribute`). */
export function closeSpan(
  sink: TraceSink,
  id: string,
  spec: SpanCloseSpec,
): { sink: TraceSink; span: Span } {
  const open = spanById(sink, id);
  if (open === undefined) {
    throw new TraceError(`${id}: no span of that id in the trace`, [
      problem(TRACE_ISSUE.unknownSpan, id, "no span of that id in the trace"),
    ]);
  }
  const problems: TraceProblem[] = [];
  if (open.status !== "open") {
    problems.push(
      problem(TRACE_ISSUE.alreadyClosed, id, `is already closed (status ${open.status})`),
    );
  }
  const status = spec.status ?? "ok";
  if (status !== "ok" && status !== "error") {
    problems.push(problem(TRACE_ISSUE.badStatus, "$.status", "must be ok or error"));
  }
  if (!isStep(spec.endStep)) {
    problems.push(problem(TRACE_ISSUE.badStep, "$.endStep", "must be an integer, zero or more"));
  } else if (spec.endStep < open.startStep) {
    problems.push(
      problem(
        TRACE_ISSUE.badStep,
        "$.endStep",
        `is before the span's start step ${open.startStep}`,
      ),
    );
  }
  if (spec.attributes !== undefined) {
    problems.push(...attributeProblems(spec.attributes, "$.attributes"));
  }
  if (problems.length > 0) throw fail(problems);

  const closed: Span = {
    id: open.id,
    parentId: open.parentId,
    name: open.name,
    kind: open.kind,
    startStep: open.startStep,
    endStep: spec.endStep,
    attributes:
      spec.attributes === undefined
        ? open.attributes
        : copyAttributes({ ...open.attributes, ...spec.attributes }),
    status,
  };
  return {
    sink: { spans: sink.spans.map((span) => (span.id === id ? closed : span)) },
    span: closed,
  };
}

/** The plain object `renderTrace` serialises: the fields in the order the `Span` interface
 *  declares them, the ones a span does not have left out. */
function wireSpan(span: Span): Record<string, unknown> {
  const wire: Record<string, unknown> = { id: span.id };
  if (span.parentId !== undefined) wire["parentId"] = span.parentId;
  wire["name"] = span.name;
  wire["kind"] = span.kind;
  wire["startStep"] = span.startStep;
  if (span.endStep !== undefined) wire["endStep"] = span.endStep;
  wire["attributes"] = copyAttributes(span.attributes);
  wire["status"] = span.status;
  return wire;
}

/** The deterministic JSON text of a trace: two-space indent, keys in the order above, one
 *  trailing newline. Two sinks built by the same opens and closes render byte for byte. */
export function renderTrace(sink: TraceSink): string {
  const wire = {
    schemaVersion: TRACE_SCHEMA_VERSION,
    spans: sink.spans.map(wireSpan),
  };
  return `${JSON.stringify(wire, null, 2)}\n`;
}

/** A span from a value `parseTrace` has already checked, with the optional fields absent from
 *  the wire left absent from the span. */
function spanFromWire(value: Record<string, unknown>): Span {
  const parentId = value["parentId"];
  const endStep = value["endStep"];
  return {
    id: value["id"] as string,
    parentId: typeof parentId === "string" ? parentId : undefined,
    name: value["name"] as string,
    kind: value["kind"] as SpanKind,
    startStep: value["startStep"] as number,
    endStep: typeof endStep === "number" ? endStep : undefined,
    attributes: copyAttributes(value["attributes"] as SpanAttributes),
    status: value["status"] as SpanStatus,
  };
}

/** The problems with one span of a trace's text: its fields, its state, and its parent. The
 *  parent has to be a span of the same trace that appears *before* this one, which is what makes
 *  a cycle impossible in a trace read back from text. */
function spanProblems(value: unknown, index: number, seen: Map<string, number>): readonly TraceProblem[] {
  const path = `$.spans[${index}]`;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [problem(TRACE_ISSUE.notTrace, path, "must be a span object")];
  }
  const span = value as Record<string, unknown>;
  const problems: TraceProblem[] = [];
  const id = span["id"];
  if (typeof id !== "string" || id === "") {
    problems.push(problem(TRACE_ISSUE.badId, `${path}.id`, "must be a non-empty string"));
  } else if (seen.has(id)) {
    problems.push(
      problem(
        TRACE_ISSUE.duplicateId,
        `${path}.id`,
        `${id} is already the id of $.spans[${seen.get(id) ?? 0}]`,
      ),
    );
  }
  if (typeof span["name"] !== "string" || span["name"].trim() === "") {
    problems.push(problem(TRACE_ISSUE.badName, `${path}.name`, "must be a non-empty string"));
  }
  if (!isSpanKind(span["kind"])) {
    problems.push(
      problem(TRACE_ISSUE.badKind, `${path}.kind`, `must be one of ${SPAN_KINDS.join(", ")}`),
    );
  }
  if (!isStep(span["startStep"])) {
    problems.push(
      problem(TRACE_ISSUE.badStep, `${path}.startStep`, "must be an integer, zero or more"),
    );
  }
  if (!isSpanStatus(span["status"])) {
    problems.push(
      problem(TRACE_ISSUE.badStatus, `${path}.status`, `must be one of ${SPAN_STATUSES.join(", ")}`),
    );
  }
  const endStep = span["endStep"];
  if (endStep !== undefined) {
    if (!isStep(endStep)) {
      problems.push(
        problem(TRACE_ISSUE.badStep, `${path}.endStep`, "must be an integer, zero or more"),
      );
    } else if (isStep(span["startStep"]) && endStep < span["startStep"]) {
      problems.push(
        problem(TRACE_ISSUE.badStep, `${path}.endStep`, `is before the span's start step ${span["startStep"]}`),
      );
    }
  }
  if (span["status"] === "open" && endStep !== undefined) {
    problems.push(
      problem(TRACE_ISSUE.inconsistentState, `${path}.endStep`, "is set on a span whose status is open"),
    );
  }
  if ((span["status"] === "ok" || span["status"] === "error") && endStep === undefined) {
    problems.push(
      problem(TRACE_ISSUE.inconsistentState, `${path}.endStep`, "is missing on a span that is not open"),
    );
  }
  const parentId = span["parentId"];
  if (parentId !== undefined) {
    if (typeof parentId !== "string" || parentId === "") {
      problems.push(
        problem(TRACE_ISSUE.badId, `${path}.parentId`, "must be a non-empty span id"),
      );
    } else if (!seen.has(parentId)) {
      problems.push(
        problem(
          TRACE_ISSUE.unknownParent,
          `${path}.parentId`,
          `${parentId} is not a span opened before this one`,
        ),
      );
    }
  }
  problems.push(...attributeProblems(span["attributes"], `${path}.attributes`));
  if (typeof id === "string" && id !== "" && !seen.has(id)) seen.set(id, index);
  return problems;
}

/** A trace sink from its JSON text: the inverse of `renderTrace`, so `parseTrace(renderTrace(s))`
 *  is deep-equal to `s`.
 *
 * Throws `TraceError` with every problem when the text is not valid JSON (`trace/not-json`), is
 * not a trace (`trace/not-trace`), declares a schema version this module does not read
 * (`trace/bad-version`), or holds a span that is not a span (`trace/bad-name`, `trace/bad-kind`,
 * `trace/bad-step`, `trace/bad-status`, `trace/bad-attribute`, `trace/bad-id`,
 * `trace/duplicate-id`, `trace/inconsistent-state`, `trace/unknown-parent`). */
export function parseTrace(text: string): TraceSink {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TraceError(`$: is not valid JSON: ${detail}`, [
      problem(TRACE_ISSUE.notJson, "$", `is not valid JSON: ${detail}`),
    ]);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw fail([problem(TRACE_ISSUE.notTrace, "$", "must be an object with a spans array")]);
  }
  const wire = value as Record<string, unknown>;
  const spans = wire["spans"];
  if (!Array.isArray(spans)) {
    throw fail([problem(TRACE_ISSUE.notTrace, "$.spans", "must be an array of spans")]);
  }
  const version = wire["schemaVersion"];
  if (version !== TRACE_SCHEMA_VERSION) {
    throw fail([
      problem(
        TRACE_ISSUE.badVersion,
        "$.schemaVersion",
        `must be ${TRACE_SCHEMA_VERSION}; a trace written by another version is not read`,
      ),
    ]);
  }
  const problems: TraceProblem[] = [];
  const seen = new Map<string, number>();
  for (let index = 0; index < spans.length; index += 1) {
    problems.push(...spanProblems(spans[index], index, seen));
  }
  if (problems.length > 0) throw fail(problems);
  return { spans: spans.map((span) => spanFromWire(span as Record<string, unknown>)) };
}
