/** Setu compiler — the concurrency checker: lock order, send rules, await under a lock (WP-069).
 *
 * WP-069 ("Concurrency checker: lock order, send rules") names two checks: a lock-order check —
 * two locks acquired in conflicting orders on different paths are a deadlock risk — and a
 * send-rule check — sending a value that is not Send (a borrowed reference, a non-transferable
 * handle) is an error. The plan names the diagnostics for both, and for the third check this
 * module makes:
 *
 *     E6010  Lock order cycle              — two paths acquire the same two locks in opposite
 *                                            order (or a longer cycle of "taken before" edges);
 *                                            docs/setu-plan/02-compiler/diagnostics/E6010.md,
 *                                            ADR-048 ("Lock order is declared per type. The
 *                                            checker rejects a cycle in the declared order."),
 *                                            VER-018 ("Lock order is acyclic");
 *     E6007  Sending a non-sendable value across a task boundary — the value sent on a channel
 *                                            or captured by a spawned task is not Send: a borrowed
 *                                            reference, or a handle that cannot be transferred;
 *                                            LANG-074 ("A spawned closure may not capture a
 *                                            reference to a local mut binding; capture by value is
 *                                            required"), LANG-081 (Shared[T] is the value that
 *                                            may be sent between tasks), E6007.md;
 *     E6011  Mutex held across an await    — the plan's own code for "a lock is held while the
 *                                            task suspends"; E6011.md ("Release the lock before
 *                                            the await").
 *
 * All three codes are the plan's; the records below are the plan's "Compiler record" blocks
 * verbatim (the acceptance test compares them with the plan pages). Nothing here invents a code.
 *
 * The model
 * ---------
 * The checker is a pure function of a small fact set, `ConcurrencyModel`. It reads no AST and no
 * file of its own, and it holds no module-level state, so the same model gives the same result
 * every time.
 *
 *   lockPaths   one fact per acquisition path: `{ fn, path, locks: [a, b, ...] }` — `locks` is
 *               the order the path takes them in, `path` names the branch it is on (`then`,
 *               `else`, `entry/loop`, ...). Two paths of one function, or of two functions, that
 *               take `a` before `b` and `b` before `a` are the deadlock risk E6010 reports.
 *   lockOrders  the per-type declarations of ADR-048: `{ holder, locks }` — the order the type
 *               `holder` declares its locks are taken in. A declaration is treated as one more
 *               path (marked `declared`), so a cycle between two declarations is the plan's own
 *               E6010 case: "Two types declare mutex lock orders that form a cycle."
 *   sends       one fact per send: `{ fn, channel, value, kind }` where `kind` is `owned` (Send),
 *               `borrowed` (a reference to something the sender still owns, LANG-074) or `handle`
 *               (a mutex, channel, task handle, file handle — a value that cannot be transferred).
 *   awaits      one fact per await point: `{ fn, held: [a, b, ...] }` — the locks the task holds
 *               when it suspends. Any lock held is E6011.
 *
 * The lock-order check
 * --------------------
 * Every path contributes "taken before" edges: from a path `[a, b, c]` the edges `a -> b`, `a -> c`
 * and `b -> c`. Edges from every path of the model go into one graph, because a deadlock crosses
 * function boundaries — `main` taking `a` then `b` and a helper taking `b` then `a` deadlock
 * exactly as one function with two branches does. A cycle in that graph is a set of paths on
 * which two tasks can each hold one lock and wait for the other: the finding.
 *
 * The graph is then cut into strongly connected components (Tarjan, over the lock names in
 * sorted order). A component of one lock with no edge to itself is fine; a component of two or
 * more locks holds at least one cycle and yields one diagnostic: the shortest cycle through the
 * component's smallest lock, found by breadth-first search, so the report is deterministic and
 * names the smallest set of acquisitions that closes the loop. A path that takes the same lock
 * twice (`a` inside `a`) contributes no edge — re-entering one lock is not a second lock — so it
 * is not a cycle.
 *
 * The detail names each edge of the cycle with the path that witnesses it, which is the
 * family guide's "the message names both the holder and the waiter" applied to the lock graph:
 *
 *     Lock order cycle `a` -> `b` -> `a`: `a` is taken before `b` in `main` on the path
 *     `entry/then`, and `b` is taken before `a` in `main` on the path `entry/else`.
 *
 * The diagnostic's span is the acquisition that closes the cycle — the last edge of the cycle —
 * so the caret lands on the lock taken second.
 *
 * The send-rule check
 * -------------------
 * A send of an `owned` value is clean. `borrowed` and `handle` are E6007, each with its own
 * detail:
 *
 *     `main` sends `r`, a borrowed reference, to channel `tx`.
 *     `main` sends `m1`, a non-transferable `Mutex` handle, to channel `tx`.
 *
 * `kind` is the fact the borrow checker (PASS-012) owns: it knows which values are borrowed and
 * which are handles. This pass only reads it. A model that omits `kind` is not accepted silently
 * — `SendFact.kind` is required — so no value is assumed sendable by default.
 *
 * The await-in-lock check
 * -----------------------
 * An await fact that names at least one held lock is E6011. An await with no lock held is clean.
 *
 * Reading Setu source: `modelFromSource`
 * --------------------------------------
 * The frontend of this tree can express part of the model in Setu source and the rest not, so
 * `modelFromSource` reads what the grammar and the parser have today and nothing more:
 *
 *   - **locks** — `let m = Mutex.new(0)` binds `m` as a mutex (LANG-076), and `m.with(fn(x) ...)`
 *     takes the lock for the closure (LANG-076: "with takes the lock, runs the closure and
 *     releases it even on error"). A `with` nested inside another `with` is the inner lock taken
 *     while the outer one is held, so the closure's body contributes the longer path. An
 *     `if`/`else` splits the paths, and each branch gets its own label (`then`, `else`,
 *     `entry/loop`, ...).
 *   - **sends** — `tx.send(v)` on a channel bound by `let tx = channel[T](...)` or
 *     `Channel.new(...)` (LANG-075). The value's kind is read from the value: a literal or a call
 *     is `owned`; an identifier bound to a mutex, a channel or a declared handle type is
 *     `handle`; anything else is `owned`.
 *   - **awaits** — none. `await` is a lexer keyword with no parser production, so it cannot
 *     appear in a file that parses; await facts enter through the model.
 *   - **borrowed references** — none. GRAM-002 has no reference type (`&T` is not in the type
 *     grammar), so a borrowed value cannot be written in source; `kind: "borrowed"` enters
 *     through the model, from the borrow checker when there is one.
 *
 * A source that does not parse contributes the facts its AST holds; the frontend's own
 * diagnostics are the frontend's business, and this pass reports none of them.
 *
 * What this module does not do
 * ----------------------------
 *   - It does not decide sendability: that is the type and borrow check's job (PASS-012).
 *   - It does not check that a `with` closure actually releases the lock, or that a channel is
 *     used after close (E6008), or the channel element type (E6009).
 *   - It does not model task groups (E6012), actors (E6019, E6020) or data races (E6015).
 *   - It does not run on the typed HIR: the plan's "borrow and concurrency check" phase takes
 *     typed HIR, and the frontend has no concurrency nodes to lower yet, so this pass takes the
 *     fact set directly. Wiring `modelFromSource` into the pipeline is follow-up work.
 *
 * Plan: WP-069, ADR-048, VER-018, LANG-074, LANG-075, LANG-076, LANG-081, PASS-012,
 * diagnostics E6007, E6010, E6011.
 */

import {
  astChildren,
  type AstNode,
  type Block,
  type Call,
  type Expr,
  type SourceFile,
  type Stmt,
  type Type,
} from "../frontend/ast.js";
import { lower } from "../frontend/cst-to-ast.js";
import { lex } from "../frontend/lexer.js";
import { parse } from "../frontend/parser.js";
import type { Diagnostic, Span } from "../frontend/token.js";

// ---- the records ----------------------------------------------------------------------------

/** The span a diagnostic carries when the fact it reports has no source range: a zero-width span
 *  at the start of the file, so every diagnostic has a span and the sort order is total. */
export const EMPTY_SPAN: Span = Object.freeze({ start: 0, end: 0 });

/** The concurrency checker's codes. All three are the plan's own: E6010 (lock order cycle),
 *  E6007 (sending a non-sendable value) and E6011 (mutex held across an await). */
export type ConcurrencyDiagnosticCode = "E6007" | "E6010" | "E6011";

/** The codes the checker can report, in ascending order. */
export const CONCURRENCY_CODES: readonly ConcurrencyDiagnosticCode[] = Object.freeze([
  "E6007",
  "E6010",
  "E6011",
] as const);

/** One record of the code table: the fixed fields every diagnostic of a code carries. */
export interface ConcurrencyDiagnosticRecord {
  readonly code: ConcurrencyDiagnosticCode;
  readonly severity: "error";
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
}

/** The code table, verbatim from the plan's "Compiler record" blocks
 *  (docs/setu-plan/02-compiler/diagnostics/E6007.md, E6010.md, E6011.md). */
export const DIAGNOSTIC_RECORDS: Readonly<Record<ConcurrencyDiagnosticCode, ConcurrencyDiagnosticRecord>> =
  Object.freeze({
    E6007: Object.freeze({
      code: "E6007" as const,
      severity: "error" as const,
      title: "Sending a non-sendable value across a task boundary",
      cause: "A spawned task captures a value that is not safe to send.",
      fix: "Make the value Shared, or copy it.",
    }),
    E6010: Object.freeze({
      code: "E6010" as const,
      severity: "error" as const,
      title: "Lock order cycle",
      cause: "Two types declare mutex lock orders that form a cycle.",
      fix: "Break the cycle by copying a value or reordering the locks.",
    }),
    E6011: Object.freeze({
      code: "E6011" as const,
      severity: "error" as const,
      title: "Mutex held across an await",
      cause: "A lock is held while the task suspends.",
      fix: "Release the lock before the await.",
    }),
  });

/** A diagnostic of the concurrency checker: the record, the span, and the specific case as text.
 *  `detail` names the locks, the paths and the values the record's template leaves open. */
export interface ConcurrencyDiagnostic extends Diagnostic {
  readonly code: ConcurrencyDiagnosticCode;
  readonly detail: string;
}

/** Build a diagnostic from the code table. The record's fields are copied unchanged. */
export function concurrencyDiagnostic(
  code: ConcurrencyDiagnosticCode,
  span: Span,
  detail: string,
): ConcurrencyDiagnostic {
  const record = DIAGNOSTIC_RECORDS[code];
  return {
    code: record.code,
    severity: record.severity,
    title: record.title,
    cause: record.cause,
    fix: record.fix,
    span,
    detail,
  };
}

/** The order the checker reports its diagnostics in: by span start, then span end, then code,
 *  then detail — the same order the effect checker uses, so the list is the same on every run. */
export function compareConcurrencyDiagnostics(a: ConcurrencyDiagnostic, b: ConcurrencyDiagnostic): number {
  if (a.span.start !== b.span.start) return a.span.start - b.span.start;
  if (a.span.end !== b.span.end) return a.span.end - b.span.end;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.detail === b.detail) return 0;
  return a.detail < b.detail ? -1 : 1;
}

// ---- the model ------------------------------------------------------------------------------

/** How sendable a value is: `owned` is Send, `borrowed` is a reference to a value the sender
 *  still owns (LANG-074), `handle` is a value that cannot be transferred (a mutex, a channel, a
 *  task handle, a file handle). */
export type SendValueKind = "owned" | "borrowed" | "handle";

/** True when a value of this kind may cross a task boundary: only an owned value may. */
export function isSendable(kind: SendValueKind): boolean {
  return kind === "owned";
}

/** One path through a function and the locks it takes, in order. `path` labels the branch
 *  (`entry`, `then`, `else`, `entry/loop`, ...). */
export interface LockPathFact {
  readonly fn: string;
  readonly path: string;
  readonly locks: readonly string[];
  readonly span?: Span;
}

/** A per-type lock order declaration (ADR-048): `holder` declares that its locks are taken in
 *  the order `locks`. */
export interface LockOrderDeclaration {
  readonly holder: string;
  readonly locks: readonly string[];
  readonly span?: Span;
}

/** One send: `fn` sends `value` (of kind `kind`, declared type `type`) to channel `channel`. */
export interface SendFact {
  readonly fn: string;
  readonly channel: string;
  readonly value: string;
  readonly kind: SendValueKind;
  readonly type?: string;
  readonly span?: Span;
}

/** One await point: `fn` suspends while holding `held`. */
export interface AwaitFact {
  readonly fn: string;
  readonly held: readonly string[];
  readonly span?: Span;
}

/** The whole fact set the checker reads. Every list defaults to empty. */
export interface ConcurrencyModel {
  readonly lockPaths?: readonly LockPathFact[];
  readonly lockOrders?: readonly LockOrderDeclaration[];
  readonly sends?: readonly SendFact[];
  readonly awaits?: readonly AwaitFact[];
}

/** One "taken before" edge of the lock graph: `before` is taken before `after`. `declared` is
 *  true when the edge comes from a per-type declaration rather than from a path. */
export interface LockOrderEdge {
  readonly before: string;
  readonly after: string;
  readonly fn: string;
  readonly path: string;
  readonly declared: boolean;
  readonly span?: Span;
}

/** One cycle of the lock graph, as the lock names around it: `["a", "b", "a"]`. */
export interface LockCycle {
  readonly locks: readonly string[];
}

/** What one check reports: the diagnostics, whether the model is clean, the lock graph it built
 *  and the cycles it found. */
export interface ConcurrencyResult {
  readonly diagnostics: readonly ConcurrencyDiagnostic[];
  readonly ok: boolean;
  readonly edges: readonly LockOrderEdge[];
  readonly cycles: readonly LockCycle[];
  readonly counts: {
    readonly paths: number;
    readonly sends: number;
    readonly awaits: number;
  };
}

// ---- the lock graph -------------------------------------------------------------------------

interface NormalizedPath {
  readonly fn: string;
  readonly path: string;
  readonly locks: readonly string[];
  readonly declared: boolean;
  readonly span: Span | null;
}

function normalizePaths(model: ConcurrencyModel): NormalizedPath[] {
  const out: NormalizedPath[] = [];
  for (const p of model.lockPaths ?? []) {
    out.push({ fn: p.fn, path: p.path, locks: p.locks, declared: false, span: p.span ?? null });
  }
  for (const d of model.lockOrders ?? []) {
    out.push({ fn: d.holder, path: "declared", locks: d.locks, declared: true, span: d.span ?? null });
  }
  return out;
}

function edgeKey(before: string, after: string): string {
  return `${before}\u0000${after}`;
}

function compareEdges(a: LockOrderEdge, b: LockOrderEdge): number {
  if (a.before !== b.before) return a.before < b.before ? -1 : 1;
  if (a.after !== b.after) return a.after < b.after ? -1 : 1;
  if (a.fn !== b.fn) return a.fn < b.fn ? -1 : 1;
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  return 0;
}

/** The "taken before" edges of every path, one edge per ordered pair of distinct locks, the first
 *  witness kept when two paths give the same pair. Sorted by (before, after, fn, path). */
export function lockOrderEdges(model: ConcurrencyModel): LockOrderEdge[] {
  const edges = new Map<string, LockOrderEdge>();
  for (const p of normalizePaths(model)) {
    for (let i = 0; i < p.locks.length; i++) {
      const before = p.locks[i];
      if (before === undefined) continue;
      for (let j = i + 1; j < p.locks.length; j++) {
        const after = p.locks[j];
        if (after === undefined) continue;
        if (before === after) continue;
        const key = edgeKey(before, after);
        if (edges.has(key)) continue;
        const base = { before, after, fn: p.fn, path: p.path, declared: p.declared };
        edges.set(key, p.span === null ? base : { ...base, span: p.span });
      }
    }
  }
  return [...edges.values()].sort(compareEdges);
}

/** The adjacency map of the graph: lock name to its sorted successors. */
function adjacency(edges: readonly LockOrderEdge[]): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.before);
    if (list === undefined) adj.set(e.before, [e.after]);
    else if (!list.includes(e.after)) list.push(e.after);
  }
  for (const list of adj.values()) list.sort();
  return adj;
}

/** The strongly connected components of the graph (Tarjan), each a sorted list of lock names,
 *  the components sorted by their smallest member. */
function stronglyConnected(adj: Map<string, string[]>): string[][] {
  const nodes = new Set<string>();
  for (const [from, tos] of adj) {
    nodes.add(from);
    for (const to of tos) nodes.add(to);
  }
  const sorted = [...nodes].sort();

  let index = 0;
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  const visit = (v: string): void => {
    indices.set(v, index);
    low.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v) ?? 0, indices.get(w) ?? 0));
      }
    }
    if ((low.get(v) ?? 0) === (indices.get(v) ?? 0)) {
      const component: string[] = [];
      for (;;) {
        const w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      component.sort();
      components.push(component);
    }
  };

  for (const node of sorted) if (!indices.has(node)) visit(node);
  components.sort((a, b) => ((a[0] ?? "") < (b[0] ?? "") ? -1 : 1));
  return components;
}

/** The shortest cycle through `start` inside its component, as `[start, ..., start]`, found by
 *  breadth-first search; `null` when no edge returns to `start`. */
function shortestCycleThrough(start: string, component: ReadonlySet<string>, adj: Map<string, string[]>): string[] | null {
  const prev = new Map<string, string | null>();
  prev.set(start, null);
  let frontier: string[] = [start];
  let closing: string | null = null;
  while (frontier.length > 0 && closing === null) {
    const next: string[] = [];
    for (const u of frontier) {
      for (const w of adj.get(u) ?? []) {
        if (!component.has(w)) continue;
        if (w === start) {
          closing = u;
          break;
        }
        if (!prev.has(w)) {
          prev.set(w, u);
          next.push(w);
        }
      }
      if (closing !== null) break;
    }
    frontier = next;
  }
  if (closing === null) return null;
  const cycle: string[] = [];
  let cursor: string | null = closing;
  while (cursor !== null) {
    cycle.push(cursor);
    cursor = prev.get(cursor) ?? null;
  }
  cycle.reverse();
  cycle.push(start);
  return cycle;
}

/** The cycles of the lock graph: one per strongly connected component of two or more locks, the
 *  shortest cycle through the component's smallest lock. Sorted by the first lock of the cycle. */
export function findLockOrderCycles(edges: readonly LockOrderEdge[]): LockCycle[] {
  const adj = adjacency(edges);
  const cycles: LockCycle[] = [];
  for (const component of stronglyConnected(adj)) {
    const first = component[0];
    if (component.length < 2 || first === undefined) continue;
    const cycle = shortestCycleThrough(first, new Set(component), adj);
    if (cycle !== null) cycles.push({ locks: cycle });
  }
  return cycles;
}

/** How an edge's witness reads in a detail: the path, or the declaration. */
function edgeWhere(edge: LockOrderEdge): string {
  return edge.declared
    ? `the lock order declared for \`${edge.fn}\``
    : `\`${edge.fn}\` on the path \`${edge.path}\``;
}

/** The detail of an E6010 finding: the cycle, then each edge of it with its witness. */
function lockCycleDetail(cycle: readonly string[], edges: readonly LockOrderEdge[]): string {
  const byKey = new Map<string, LockOrderEdge>();
  for (const e of edges) if (!byKey.has(edgeKey(e.before, e.after))) byKey.set(edgeKey(e.before, e.after), e);
  const steps: string[] = [];
  for (let i = 0; i + 1 < cycle.length; i++) {
    const before = cycle[i];
    const after = cycle[i + 1];
    if (before === undefined || after === undefined) continue;
    const edge = byKey.get(edgeKey(before, after));
    const where = edge === undefined ? "another path" : edgeWhere(edge);
    steps.push(`\`${before}\` is taken before \`${after}\` in ${where}`);
  }
  const chain = cycle.map((l) => `\`${l}\``).join(" -> ");
  const tail = steps.length > 1 ? `${steps.slice(0, -1).join(", ")}, and ${steps[steps.length - 1]}` : (steps[0] ?? "");
  return `Lock order cycle ${chain}: ${tail}.`;
}

// ---- the checks -----------------------------------------------------------------------------

function checkLockOrder(model: ConcurrencyModel): { diagnostics: ConcurrencyDiagnostic[]; edges: LockOrderEdge[]; cycles: LockCycle[] } {
  const edges = lockOrderEdges(model);
  const cycles = findLockOrderCycles(edges);
  const diagnostics: ConcurrencyDiagnostic[] = [];
  const byKey = new Map<string, LockOrderEdge>();
  for (const e of edges) if (!byKey.has(edgeKey(e.before, e.after))) byKey.set(edgeKey(e.before, e.after), e);

  for (const cycle of cycles) {
    const last = cycle.locks.length >= 2 ? cycle.locks[cycle.locks.length - 2] : undefined;
    const closing = cycle.locks.length >= 1 ? cycle.locks[cycle.locks.length - 1] : undefined;
    const witness = last === undefined || closing === undefined ? undefined : byKey.get(edgeKey(last, closing));
    diagnostics.push(concurrencyDiagnostic("E6010", witness?.span ?? EMPTY_SPAN, lockCycleDetail(cycle.locks, edges)));
  }
  return { diagnostics, edges, cycles };
}

function checkSends(model: ConcurrencyModel): ConcurrencyDiagnostic[] {
  const diagnostics: ConcurrencyDiagnostic[] = [];
  for (const send of model.sends ?? []) {
    if (isSendable(send.kind)) continue;
    const what =
      send.kind === "borrowed"
        ? "a borrowed reference"
        : send.type === undefined
          ? "a non-transferable handle"
          : `a non-transferable \`${send.type}\` handle`;
    diagnostics.push(
      concurrencyDiagnostic(
        "E6007",
        send.span ?? EMPTY_SPAN,
        `\`${send.fn}\` sends \`${send.value}\`, ${what}, to channel \`${send.channel}\`.`,
      ),
    );
  }
  return diagnostics;
}

function joinLocks(locks: readonly string[]): string {
  const quoted = locks.map((l) => `\`${l}\``);
  if (quoted.length <= 1) return quoted.join("");
  if (quoted.length === 2) return `${quoted[0]} and ${quoted[1]}`;
  return `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

function checkAwaits(model: ConcurrencyModel): ConcurrencyDiagnostic[] {
  const diagnostics: ConcurrencyDiagnostic[] = [];
  for (const site of model.awaits ?? []) {
    if (site.held.length === 0) continue;
    const noun = site.held.length === 1 ? "the lock" : "the locks";
    diagnostics.push(
      concurrencyDiagnostic(
        "E6011",
        site.span ?? EMPTY_SPAN,
        `\`${site.fn}\` suspends at an await while holding ${noun} ${joinLocks(site.held)}.`,
      ),
    );
  }
  return diagnostics;
}

/** Check a concurrency model: the lock order (E6010), the send rules (E6007) and await under a
 *  lock (E6011). A pure function of the model: it mutates nothing and reports the same
 *  diagnostics in the same order on every run. */
export function checkConcurrency(model: ConcurrencyModel): ConcurrencyResult {
  const lockOrder = checkLockOrder(model);
  const diagnostics = [...lockOrder.diagnostics, ...checkSends(model), ...checkAwaits(model)].sort(
    compareConcurrencyDiagnostics,
  );
  return {
    diagnostics,
    ok: diagnostics.length === 0,
    edges: lockOrder.edges,
    cycles: lockOrder.cycles,
    counts: {
      paths: normalizePaths(model).length,
      sends: (model.sends ?? []).length,
      awaits: (model.awaits ?? []).length,
    },
  };
}

// ---- reading Setu source --------------------------------------------------------------------

/** The type names whose values are handles that cannot be sent to another task: the mutex of
 *  LANG-076, the channel ends of LANG-075, the task handle of LANG-074, the actor of LANG-085 and
 *  the opaque handles (LANG-024: "Opaque types are how Setu models handles such as file
 *  descriptors and connection pools safely"). A caller adds its own with
 *  `SourceCheckOptions.handleTypes`. */
export const HANDLE_TYPE_NAMES: readonly string[] = Object.freeze([
  "Mutex",
  "Channel",
  "Sender",
  "Receiver",
  "Task",
  "Actor",
  "FileHandle",
  "DirHandle",
  "Connection",
  "Socket",
  "Transaction",
  "Cursor",
] as const);

/** Options for reading a model out of source. */
export interface SourceCheckOptions {
  /** Extra type names to treat as non-transferable handles, beside `HANDLE_TYPE_NAMES`. */
  readonly handleTypes?: readonly string[];
  /** The AST the caller has already parsed and lowered. When given, the model is built from it
   *  instead of lexing and parsing the source again (the compiler's front end passes its own). */
  readonly ast?: SourceFile;
}

type BindingKind = "mutex" | "channel" | "handle" | "other";

interface Binding {
  readonly kind: BindingKind;
  readonly typeName: string | null;
}

/** The traversal state of one function: the bindings in scope, the locks held (the current
 *  prefix) and the branch label. */
interface WalkState {
  readonly prefix: readonly string[];
  readonly label: string;
}

interface Collect {
  readonly paths: LockPathFact[];
  readonly sends: SendFact[];
}

/** The base name of a type: `Shared[int]` is `Shared`, `int?` is `int`, a union is its left side. */
function baseTypeName(type: Type): string {
  switch (type.kind) {
    case "typeRef":
      return type.name;
    case "typeOptional":
      return baseTypeName(type.inner);
    case "typeUnion":
      return baseTypeName(type.left);
    case "fnType":
      return "fn";
  }
}

function isHandleType(name: string, handleTypes: ReadonlySet<string>): boolean {
  return handleTypes.has(name);
}

/** The expression's text, for the detail of a send: the name, the literal, or `a.b`. */
function exprText(expr: Expr): string {
  switch (expr.kind) {
    case "ident":
      return expr.name;
    case "literal":
      return expr.text;
    case "member":
      return `${exprText(expr.object)}.${expr.name}`;
    case "group":
      return exprText(expr.expression);
    case "call":
      return `${exprText(expr.callee)}(...)`;
    default:
      return "the value";
  }
}

/** Read a concurrency model out of Setu source, for the constructs the frontend can express
 *  today: `Mutex.new` / `.with(...)` lock acquisitions (LANG-076) and `channel[T](...)` /
 *  `Channel.new(...)` sends (LANG-075). Await points and borrowed references have no syntax yet
 *  and are not read — see the module comment. */
export function modelFromSource(source: string, options: SourceCheckOptions = {}): ConcurrencyModel {
  const handleTypes = new Set<string>([...HANDLE_TYPE_NAMES, ...(options.handleTypes ?? [])]);
  let ast: SourceFile;
  if (options.ast !== undefined) {
    ast = options.ast;
  } else {
    const lexed = lex(source);
    const parsed = parse(lexed.tokens);
    const lowered = lower(parsed.tree);
    ast = lowered.ast;
  }

  const collect: Collect = { paths: [], sends: [] };
  const bindings = new Map<string, Binding>();

  const walkBlock = (block: Block, fn: string, state: WalkState, into: Collect): void => {
    for (const stmt of block.statements) walkStmt(stmt, fn, state, into);
    if (block.value !== null) walkExpr(block.value, fn, state, into);
  };

  const walkStmt = (stmt: Stmt, fn: string, state: WalkState, into: Collect): void => {
    switch (stmt.kind) {
      case "letStmt": {
        if (stmt.initializer !== null) {
          bindings.set(stmt.name, bindingOf(stmt.initializer, stmt.type, handleTypes));
          walkExpr(stmt.initializer, fn, state, into);
        } else {
          const declared = stmt.type === null ? null : baseTypeName(stmt.type);
          bindings.set(stmt.name, {
            kind: declared !== null && isHandleType(declared, handleTypes) ? "handle" : "other",
            typeName: declared,
          });
        }
        return;
      }
      case "exprStmt":
        walkExpr(stmt.expression, fn, state, into);
        return;
      case "ifStmt":
        walkExpr(stmt.condition, fn, state, into);
        walkBlock(stmt.then, fn, { prefix: state.prefix, label: `${state.label}/then` }, into);
        if (stmt.else !== null) {
          if (stmt.else.kind === "block") {
            walkBlock(stmt.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
          } else {
            walkStmt(stmt.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
          }
        }
        return;
      case "forStmt":
        walkExpr(stmt.iterable, fn, state, into);
        walkBlock(stmt.body, fn, { prefix: state.prefix, label: `${state.label}/loop` }, into);
        return;
      case "whileStmt":
        walkExpr(stmt.condition, fn, state, into);
        walkBlock(stmt.body, fn, { prefix: state.prefix, label: `${state.label}/loop` }, into);
        return;
      case "tryStmt":
        walkBlock(stmt.body, fn, { prefix: state.prefix, label: `${state.label}/try` }, into);
        for (const clause of stmt.catches) {
          walkBlock(clause.body, fn, { prefix: state.prefix, label: `${state.label}/catch` }, into);
        }
        return;
      case "returnStmt":
        if (stmt.value !== null) walkExpr(stmt.value, fn, state, into);
        return;
      case "throwStmt":
        walkExpr(stmt.value, fn, state, into);
        return;
      case "deferStmt":
        if (stmt.body.kind === "block") walkBlock(stmt.body, fn, state, into);
        else walkStmt(stmt.body, fn, state, into);
        return;
      case "guardStmt":
        walkExpr(stmt.condition, fn, state, into);
        walkBlock(stmt.body, fn, state, into);
        return;
      case "block":
        walkBlock(stmt, fn, state, into);
        return;
      default:
        return;
    }
  };

  const walkExpr = (expr: Expr, fn: string, state: WalkState, into: Collect): void => {
    switch (expr.kind) {
      case "call": {
        const call = expr;
        const callee = call.callee;
        if (callee.kind === "member" && callee.object.kind === "ident") {
          const receiver = callee.object.name;
          const binding = bindings.get(receiver);
          if (callee.name === "with" && binding?.kind === "mutex") {
            const locks = [...state.prefix, receiver];
            into.paths.push({ fn, path: state.label, locks, span: call.span });
            for (const arg of call.args) {
              walkExpr(arg.value, fn, { prefix: locks, label: state.label }, into);
            }
            return;
          }
          if (callee.name === "send" && binding?.kind === "channel") {
            const first = call.args[0];
            if (first !== undefined) {
              const classified = classifyValue(first.value, bindings, handleTypes);
              const base = { fn, channel: receiver, value: classified.value, kind: classified.kind };
              into.sends.push(
                classified.typeName === null ? base : { ...base, type: classified.typeName },
              );
            }
            for (const arg of call.args) walkExpr(arg.value, fn, state, into);
            return;
          }
        }
        walkExpr(call.callee, fn, state, into);
        for (const arg of call.args) walkExpr(arg.value, fn, state, into);
        return;
      }
      case "lambda":
        if (expr.body.kind === "block") walkBlock(expr.body, fn, state, into);
        else walkExpr(expr.body, fn, state, into);
        return;
      case "ifExpr":
        walkExpr(expr.condition, fn, state, into);
        walkBlock(expr.then, fn, { prefix: state.prefix, label: `${state.label}/then` }, into);
        if (expr.else.kind === "block") {
          walkBlock(expr.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
        } else {
          walkExpr(expr.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
        }
        return;
      case "ifLetExpr":
        walkExpr(expr.value, fn, state, into);
        walkBlock(expr.then, fn, { prefix: state.prefix, label: `${state.label}/then` }, into);
        if (expr.else !== null) {
          if (expr.else.kind === "block") {
            walkBlock(expr.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
          } else {
            walkExpr(expr.else, fn, { prefix: state.prefix, label: `${state.label}/else` }, into);
          }
        }
        return;
      case "matchExpr":
        walkExpr(expr.subject, fn, state, into);
        for (const arm of expr.arms) walkExpr(arm.body, fn, state, into);
        return;
      default: {
        for (const child of astChildren(expr as AstNode)) {
          if (child.kind === "block") walkBlock(child, fn, state, into);
          else if (child.kind === "lambda") walkExpr(child, fn, state, into);
          else if (isExprKind(child.kind)) walkExpr(child as Expr, fn, state, into);
        }
        return;
      }
    }
  };

  const visitFn = (name: string, body: Block): void => {
    walkBlock(body, name, { prefix: [], label: "entry" }, collect);
  };

  for (const item of ast.items) {
    if (item.kind === "fnDecl") visitFn(item.name, item.body);
    else if (item.kind === "implDecl") {
      for (const method of item.methods) visitFn(`${item.name}.${method.name}`, method.body);
    } else if (item.kind === "agentDecl") {
      for (const member of item.items) {
        if (member.kind === "taskDecl") visitFn(`${item.name}.${member.name}`, member.body);
      }
    }
  }

  return { lockPaths: collect.paths, sends: collect.sends, awaits: [], lockOrders: [] };
}

const EXPR_KINDS: ReadonlySet<string> = new Set([
  "literal",
  "ident",
  "call",
  "binary",
  "unary",
  "ifExpr",
  "ifLetExpr",
  "tryExpr",
  "matchExpr",
  "lambda",
  "pipe",
  "group",
  "assign",
  "member",
  "index",
  "listLiteral",
  "recordLiteral",
]);

function isExprKind(kind: string): boolean {
  return EXPR_KINDS.has(kind);
}

/** The binding a `let` introduces, read from its initializer and its declared type. */
function bindingOf(initializer: Expr, declared: Type | null, handleTypes: ReadonlySet<string>): Binding {
  const typeName = declared === null ? null : baseTypeName(declared);
  if (initializer.kind === "call") {
    const callee = initializer.callee;
    if (callee.kind === "member" && callee.object.kind === "ident") {
      const object = callee.object.name;
      if (object === "Mutex" && callee.name === "new") return { kind: "mutex", typeName: "Mutex" };
      if (object === "Channel" && callee.name === "new") return { kind: "channel", typeName: "Channel" };
      if (object === "Shared" && callee.name === "new") return { kind: "other", typeName: "Shared" };
    }
    if (callee.kind === "index" && callee.object.kind === "ident" && callee.object.name === "channel") {
      return { kind: "channel", typeName: "Channel" };
    }
  }
  if (typeName !== null && isHandleType(typeName, handleTypes)) return { kind: "handle", typeName };
  return { kind: "other", typeName };
}

/** What is being sent: its name, its kind and its declared type when one is known. */
function classifyValue(
  expr: Expr,
  bindings: ReadonlyMap<string, Binding>,
  handleTypes: ReadonlySet<string>,
): { value: string; kind: SendValueKind; typeName: string | null } {
  if (expr.kind === "ident") {
    const binding = bindings.get(expr.name);
    if (binding === undefined) return { value: expr.name, kind: "owned", typeName: null };
    if (binding.kind === "mutex" || binding.kind === "channel" || binding.kind === "handle") {
      return { value: expr.name, kind: "handle", typeName: binding.typeName };
    }
    if (binding.typeName !== null && isHandleType(binding.typeName, handleTypes)) {
      return { value: expr.name, kind: "handle", typeName: binding.typeName };
    }
    return { value: expr.name, kind: "owned", typeName: null };
  }
  return { value: exprText(expr), kind: "owned", typeName: null };
}

/** Check Setu source: read the model the frontend can express (`modelFromSource`) and check it. */
export function checkConcurrencySource(source: string, options: SourceCheckOptions = {}): ConcurrencyResult {
  return checkConcurrency(modelFromSource(source, options));
}
