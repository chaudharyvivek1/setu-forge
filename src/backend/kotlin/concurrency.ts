/** Setu compiler — the Kotlin backend: the coroutine mapping (WP-092).
 *
 * The Kotlin plan (BACK-010) maps the `async` construct of the feature matrix to coroutines. This
 * module is that mapping, in one place: the form an `async fn` takes (`suspend fun`), the form a
 * call from blocking code takes (`SetuRuntime.blocking { ... }`), the form an `await` will take,
 * and the table that records all of them in data form.
 *
 * ## What the HIR can carry today
 *
 * This module is deliberately small, because the HIR of this commit (`src/hir/hir.ts`) holds
 * exactly one concurrency signal:
 *
 *   - `HirFunction.async` — the `async` keyword of `async fn` (GRAM-004). This is the construct
 *     the emitter maps today: `emit.ts` writes an `async fn` as a Kotlin `suspend fun`, and a call
 *     to it from a context that is not suspend (the module initialiser, a plain function, a
 *     lambda) is wrapped in `SetuRuntime.blocking { ... }`, which is `runBlocking`.
 *
 * Everything else the plan's matrix lists is *not* in the HIR yet:
 *
 *   - there is no `spawn` expression node (`grammar/setu.ebnf` has `spawnExpr = 'spawn' block`,
 *     but `src/frontend/parser.ts` does not parse it and the HIR has no node for it);
 *   - there is no `await` expression node, so no Setu source can await a task;
 *   - there is no channel node and no task-group node. The SIR has `spawn`, `await`,
 *     `channel_new`, `channel_send` and `channel_recv` instructions (`src/sir/instructions.ts`),
 *     but the emitter takes the HIR, not the SIR, and no `hir-to-sir` pass exists yet;
 *   - an agent's `task` items (`HirTask`) are inside an `agent` declaration, which this backend
 *     reports as E9501 (an agent is a runtime object it has no shim for), so a task never reaches
 *     the emitter.
 *
 * So the mapping is modelled *here*, as emitter-level functions over the constructs that do
 * exist: `kotlinSuspendPrefix` is the `suspend` keyword an async function's header takes,
 * `kotlinBlockingCall` is the expression a blocking call site wraps the call in, and `kotlinAwait`
 * is the expression an `await` will lower to the day the HIR has a node for it. The runtime
 * helpers they name (`SetuRuntime.blocking`, `SetuRuntime.await`) are in
 * `src/backend/kotlin/runtime.ts` and are emitted with the shim when the module declares an async
 * function.
 *
 * ## The mapping table
 *
 * `KOTLIN_COROUTINE_MAPPING` is the table in data form: one entry per construct of the plan's
 * feature matrix, with the Kotlin form it maps to (`null` when the HIR cannot express it yet) and
 * the runtime helpers that form reaches for. It is the table the backend IR will lower into, and
 * the acceptance test reads it so a construct that gains a mapping is recorded in one place.
 *
 * ## Why suspend functions
 *
 * A Setu `async fn` is blocking code written as a task: its body does ordinary calls and returns a
 * value. A Kotlin `suspend fun` is the target's own spelling of that body, and the Kotlin
 * compiler's own state machine carries the suspension: the emitted source keeps the body as
 * written, and the runtime supplies the entry point (`blocking`, which is `runBlocking`) for the
 * one place that cannot suspend — the module's `main`. A `suspend fun` calling another `suspend
 * fun` is a plain sequential call under structured concurrency, so a nested `async fn` call needs
 * no wrapper at all.
 *
 * Plan: BACK-010 (Kotlin 1.9 backend), WP-092.
 */

import { RUNTIME_NAME } from "./runtime.js";

/** The runtime helper that runs a suspend body from blocking code: `runBlocking` in the shim. */
export const BLOCKING_HELPER = "blocking";

/** The runtime helper that awaits a suspend body inside a suspend context. */
export const AWAIT_HELPER = "await";

/** The Kotlin keyword an `async fn` is declared with. */
export const SUSPEND_KEYWORD = "suspend";

/** One row of the coroutine mapping: a Setu construct, the Kotlin form it maps to, and the
 *  runtime helpers that form reaches for. */
export interface KotlinCoroutineMapping {
  /** The Setu construct, as the plan's feature matrix names it. */
  readonly construct: string;
  /** The Kotlin form, or `null` when no HIR node carries the construct yet. */
  readonly emitted: string | null;
  /** The `SetuRuntime` helpers the Kotlin form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The coroutine mapping of the Kotlin backend, in the order of the plan's feature matrix. A
 *  `null` `emitted` is a construct the HIR cannot express yet, not a construct the target lacks:
 *  the mapping is recorded so the node that lands later has one place to read. */
export const KOTLIN_COROUTINE_MAPPING: readonly KotlinCoroutineMapping[] = [
  {
    construct: "async",
    emitted: `suspend fun f(p: Any?): Any? { ... }`,
    helpers: [],
    note:
      "the body of an async fn is the body of a suspend fun, so the Kotlin compiler carries the suspension; the emitted source keeps the body as written",
  },
  {
    construct: "await",
    emitted: `${RUNTIME_NAME}.${AWAIT_HELPER} { ... }`,
    helpers: [AWAIT_HELPER],
    note:
      "no HIR node: grammar/setu.ebnf has no awaitExpr and the parser and the HIR carry none; kotlinAwait is the emitter-level function the node will lower to",
  },
  {
    construct: "spawn",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: grammar/setu.ebnf has spawnExpr and the SIR has a spawn instruction, but the parser and the HIR do not carry it yet",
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
      "no HIR node: an agent's task items sit inside an agent declaration, which this backend reports as E9501",
  },
];

/** The keyword prefix an `async fn` header carries: `suspend ` when the coroutine mapping is on,
 *  the empty string when the `coroutines: "erased"` option keeps an async fn a plain function. */
export function kotlinSuspendPrefix(suspend: boolean): string {
  return suspend ? `${SUSPEND_KEYWORD} ` : "";
}

/** The expression a call to an async function takes from a context that is not suspend: the call
 *  wrapped in the runtime's `blocking`, which is `runBlocking`. */
export function kotlinBlockingCall(call: string): string {
  return `${RUNTIME_NAME}.${BLOCKING_HELPER} { ${call} }`;
}

/** The expression that awaits a suspend body: the runtime's `await`. No Setu source can spell
 *  `await` yet — the HIR has no node for it — so nothing in `emit.ts` calls this today; it is the
 *  emitter-level form the `await` node will lower to. */
export function kotlinAwait(block: string): string {
  return `${RUNTIME_NAME}.${AWAIT_HELPER} { ${block} }`;
}
