/** Setu compiler — the Java backend: the virtual-thread mapping (WP-051).
 *
 * The Java plan (BACK-004) names three concurrency shapes for this target: an `async` construct
 * becomes a Java virtual thread (`Thread.ofVirtual().start(...)`), an `await` becomes a join of
 * that thread — the `CompletableFuture.get()` of the handle the start returned — and a channel or
 * a task group is a construct the plan lists without a Java form yet.
 *
 * ## What the HIR can carry today
 *
 * This module is the mapping, and it is deliberately small, because the HIR of this commit
 * (`src/hir/hir.ts`) holds exactly one concurrency signal:
 *
 *   - `HirFunction.async` — the `async` keyword of `async fn` (GRAM-004). This is the construct
 *     the emitter maps today: `emit.ts` writes the body of an `async fn` as the body of the
 *     `Supplier<Object>` lambda that `SetuRuntime.spawn` starts on a virtual thread, so calling
 *     the emitted method returns the task handle at once.
 *
 * Everything else the plan's matrix lists is *not* in the HIR yet:
 *
 *   - there is no `spawn` expression node (`grammar/setu.ebnf` has `spawnExpr = 'spawn' block`,
 *     but `src/frontend/parser.ts` does not parse it and the HIR has no node for it);
 *   - there is no `await` expression node, so no Setu source can await a task;
 *   - there is no channel node and no task-group node. The SIR has `spawn`, `await`,
 *     `channel_new`, `channel_send` and `channel_recv` instructions (`src/sir/instructions.ts`),
 *     but the Java emitter takes the HIR, not the SIR, and no `hir-to-sir` pass exists yet;
 *   - an agent's `task` items (`HirTask`) are inside an `agent` declaration, which this backend
 *     reports as E8981 (an agent is a runtime object it has no shim for), so a task never
 *     reaches the emitter.
 *
 * So the mapping is modelled *here*, as emitter-level functions over the constructs that do
 * exist: `javaSpawnOpen`/`javaSpawnClose` are the two lines an async body is wrapped in, and
 * `javaAwait` is the expression an `await` will lower to the day the HIR has a node for it. The
 * runtime helpers they name (`SetuRuntime.spawn`, `SetuRuntime.await`) are in
 * `src/backend/java/runtime.ts` and are emitted with the shim when the module declares an async
 * function. The acceptance test (`tests/backend/java-threads.test.ts`) asserts the emitted text
 * and, with a JDK 21 on `PATH`, compiles and runs the emitted Java — including a driver that
 * awaits a task through `SetuRuntime.await`, because Setu source cannot spell `await` yet.
 *
 * ## The mapping table
 *
 * `JAVA_CONCURRENCY_MAPPING` is the table in data form: one entry per construct of the plan's
 * feature matrix, with the Java form it maps to (`null` when the HIR cannot express it yet) and
 * the runtime helpers that form reaches for. It is the table the backend IR will lower into, and
 * the test reads it so a construct that gains a mapping is recorded in one place.
 *
 * ## Why virtual threads
 *
 * A Setu `async fn` is blocking code written as a task: the body does ordinary blocking calls
 * (an `http` request, a file read) and returns a value. A Java 21 virtual thread is the one
 * target shape that runs that body as written — the JVM parks the carrier thread on a blocking
 * call, so thousands of tasks cost thousands of heap objects rather than thousands of OS threads
 * — and `CompletableFuture` carries the value (or the failure) back to the `await`. The emitted
 * Java therefore needs no state machine, no `async`/`await` rewriting and no colored methods: the
 * body stays a plain block inside a lambda.
 *
 * Plan: BACK-004 (Java backend), WP-051.
 */

import { RUNTIME_NAME } from "./runtime.js";

/** The Java call that starts a task body on a virtual thread. The emitter never writes this text
 *  itself — `SetuRuntime.spawn` does, in the runtime shim — but it is the shape this mapping
 *  targets and the acceptance test asserts it is in the emitted file. */
export const VIRTUAL_THREAD_START = "Thread.ofVirtual().start";

/** The runtime helper that starts a task body on a virtual thread and returns its handle. */
export const SPAWN_HELPER = "spawn";

/** The runtime helper that awaits a task handle: the join of the virtual thread. */
export const AWAIT_HELPER = "await";

/** One row of the concurrency mapping: a Setu construct, the Java form it maps to, and the
 *  runtime helpers that form reaches for. */
export interface JavaConcurrencyMapping {
  /** The Setu construct, as the plan's feature matrix names it. */
  readonly construct: string;
  /** The Java form, or `null` when no HIR node carries the construct yet. */
  readonly emitted: string | null;
  /** The `SetuRuntime` helpers the Java form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The concurrency mapping of the Java backend, in the order of the plan's feature matrix. A
 *  `null` `emitted` is a construct the HIR cannot express yet, not a construct the target lacks:
 *  the mapping is recorded so the node that lands later has one place to read. */
export const JAVA_CONCURRENCY_MAPPING: readonly JavaConcurrencyMapping[] = [
  {
    construct: "async fn",
    emitted: `static Object f(Object p) { return ${RUNTIME_NAME}.${SPAWN_HELPER}(() -> { ... }); }`,
    helpers: [SPAWN_HELPER],
    note:
      "the method starts the body on a virtual thread and returns the task handle at once; the body is an ordinary block, so it may block",
  },
  {
    construct: "spawn",
    emitted: `${RUNTIME_NAME}.${SPAWN_HELPER}(() -> ...)`,
    helpers: [SPAWN_HELPER],
    note:
      "no HIR node: grammar/setu.ebnf has spawnExpr and the SIR has a spawn instruction, but the parser and the HIR do not carry it yet; javaSpawnOpen/javaSpawnClose are the emitter-level form the node will lower to",
  },
  {
    construct: "await",
    emitted: `${RUNTIME_NAME}.${AWAIT_HELPER}(handle)`,
    helpers: [AWAIT_HELPER],
    note:
      "the join of the task's virtual thread, which is CompletableFuture.get(); no HIR node yet, so javaAwait is the emitter-level function the node will lower to",
  },
  {
    construct: "channel",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: the SIR has channel_new, channel_send and channel_recv, but the emitter takes the HIR and no hir-to-sir pass exists yet",
  },
  {
    construct: "task group",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: an agent's task items sit inside an agent declaration, which this backend reports as E8981",
  },
];

/** The line that opens the body of an async function: the `return` of the call that starts the
 *  body on a virtual thread. The body's statements follow, indented one level deeper, and
 *  `javaSpawnClose()` closes the lambda and the call. */
export function javaSpawnOpen(): string {
  return `return ${RUNTIME_NAME}.${SPAWN_HELPER}(() -> {`;
}

/** The line that closes the body `javaSpawnOpen()` opened. */
export function javaSpawnClose(): string {
  return "});";
}

/** The expression that awaits a task handle: the join of the task's virtual thread, which the
 *  runtime shim implements as `CompletableFuture.get()`. No Setu source can spell `await` yet —
 *  the HIR has no node for it — so nothing in `emit.ts` calls this today; it is the emitter-level
 *  form the `await` node will lower to. */
export function javaAwait(handle: string): string {
  return `${RUNTIME_NAME}.${AWAIT_HELPER}(${handle})`;
}

/** The Java type of a task handle, as the runtime shim declares it. The emitted method of an
 *  async function is still declared `static Object`, because every Setu value is an `Object` in
 *  this backend; this is the name a reader of the shim sees. */
export function javaTaskType(): string {
  return `${RUNTIME_NAME}.Task`;
}
