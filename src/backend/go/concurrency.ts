/** Setu compiler — the Go backend: the goroutine and channel mapping (WP-054).
 *
 * The Go plan (`docs/setu-plan/04-backends/go.md`, BACK-005) maps the `async` construct of its
 * feature matrix to a goroutine, and the language reference's channel type to Go's `chan`: a
 * channel is a `chan T`, a send is `ch <- v` and a receive is `<-ch`
 * (`docs/setu-plan/01-language/reference/channels.md`, `spawn.md`).
 *
 * ## What the HIR can carry today
 *
 * The HIR of this commit (`src/hir/hir.ts`) holds exactly one concurrency signal:
 *
 *   - `HirFunction.async` — the `async` keyword of `async fn` (GRAM-004). This is the construct
 *     the emitter maps: in the `goroutines: "go"` mode `emit.ts` writes the body of an `async fn`
 *     as a function literal that a `go func() { ... }()` statement runs, and the function returns
 *     at once the task handle — a `chan any` of capacity 1 that the goroutine sends the body's
 *     value on.
 *
 * Two more concurrency constructs *are* in the HIR, because the front end already parses them as
 * ordinary types, calls and method calls:
 *
 *   - a channel type — `channel[int]` is a `HirTypeRef` named `channel` (it lowers clean with no
 *     diagnostic), so a parameter or a `let` annotated `channel[T]` is mapped to Go's `chan any`;
 *   - a channel constructor and its methods — `channel[int](capacity: 16)` lowers to a `HirCall`
 *     whose callee is an index of the ident `channel`, and `tx.send(1)` / `rx.recv()` lower to
 *     `HirCall`s whose callee is a member named `send` / `recv`. So the emitter maps the
 *     constructor to `make(chan any, n)` and the two methods to Go's send and receive.
 *
 * The rest of the plan's matrix is *not* in the HIR yet:
 *
 *   - there is no `spawn` expression node: the lexer has the `spawn` keyword and
 *     `grammar/setu.ebnf` has `spawnExpr`, but `src/frontend/parser.ts` rejects it (E2001), so no
 *     Setu source can spell `spawn { ... }` and the HIR has no node for it;
 *   - there is no `await` expression node, for the same reason — `await(x)` does not parse;
 *   - there is no task-group node: an agent's `task` items (`HirTask`) sit inside an `agent`
 *     declaration, which this backend reports as E8991, so a task never reaches the emitter.
 *
 * `spawn` and `await` are therefore modelled *here*, as emitter-level functions, the way
 * `src/backend/java/concurrency.ts` models them for the Java backend: `goSpawnOpen` and
 * `goSpawnClose` are the two lines that wrap a body in a goroutine (the async fn already uses
 * them), and `goAwait` is the expression an `await` will lower to — the receive from the task
 * channel, which the runtime shim implements as `setuAwait(handle)`.
 *
 * ## The mapping table
 *
 * `GO_CONCURRENCY_MAPPING` is the table in data form: one entry per construct of the plan's
 * feature matrix, with the Go form it maps to (`null` when the HIR cannot express it yet) and the
 * runtime helpers that form reaches for. It is the table the backend IR will lower into, and the
 * acceptance test (`tests/backend/go-concurrency.test.ts`) reads it so a construct that gains a
 * mapping is recorded in one place.
 *
 * ## The value model of a task
 *
 * A Setu value is Go's `any` in this backend (`src/backend/go/emit.ts`), so a task handle is a
 * `chan any` and a channel of `T` is a `chan any` too: T is erased. The task channel is created
 * with capacity 1 and the goroutine sends the body's value on it, so the goroutine never blocks
 * on the send even when the handle is never awaited, and an `await` is one receive — no mutex,
 * no condition variable, no `sync` import.
 *
 * Plan: BACK-005 (Go backend), PASS-036 (code emitter), LANG-074 (spawn), LANG-075 (channels),
 * WP-054.
 */

import { RUNTIME_PREFIX } from "./runtime.js";

/** The Go statement that starts a goroutine. The emitter writes it through `goSpawnOpen()`, and
 *  the acceptance test asserts it is in the emitted file. */
export const GO_STATEMENT = "go";

/** The runtime helper that awaits a task handle: the receive from the task channel. */
export const AWAIT_HELPER = `${RUNTIME_PREFIX}Await`;

/** The runtime helper that sends on a channel in expression position, where Go has no send
 *  expression: `setuSend(ch, v)`. A send in statement position is Go's own `ch <- v`. */
export const SEND_HELPER = `${RUNTIME_PREFIX}Send`;

/** The local a task handle is bound to inside the emitted body of an async function. The name
 *  starts with the runtime prefix, so `goIdent` renames any Setu name that could collide with it
 *  (`setuChan` becomes `setuChan_`). */
export const TASK_CHANNEL = `${RUNTIME_PREFIX}Chan`;

/** The Setu type name of a channel: `channel[T]`. */
export const CHANNEL_TYPE_NAME = "channel";

/** The method name of a send: `tx.send(v)`. */
export const SEND_METHOD = "send";

/** The method name of a receive: `rx.recv()`. */
export const RECV_METHOD = "recv";

/** The named argument of the channel constructor that carries the buffer capacity:
 *  `channel[int](capacity: 16)`. */
export const CAPACITY_ARG = "capacity";

/** The Go type of the erased element a Setu value becomes. */
const ERASED = "any";

/** One row of the concurrency mapping: a Setu construct, the Go form it maps to, and the runtime
 *  helpers that form reaches for. */
export interface GoConcurrencyMapping {
  /** The Setu construct, as the plan's feature matrix names it. */
  readonly construct: string;
  /** The Go form, or `null` when no HIR node carries the construct yet. */
  readonly emitted: string | null;
  /** The runtime helpers the Go form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The concurrency mapping of the Go backend, in the order of the plan's feature matrix. A `null`
 *  `emitted` is a construct the HIR cannot express yet, not a construct the target lacks: the
 *  mapping is recorded so the node that lands later has one place to read. */
export const GO_CONCURRENCY_MAPPING: readonly GoConcurrencyMapping[] = [
  {
    construct: "async fn",
    emitted: `func f(p any) any { ${TASK_CHANNEL} := ${goChannelNew("1")}; go func() { ${TASK_CHANNEL} <- func() any { ... }() }(); return ${TASK_CHANNEL} }`,
    helpers: [],
    note:
      "the function returns the task handle at once: a chan any of capacity 1 that the goroutine sends the body's value on; the body is an ordinary block inside the goroutine, so it may block, and the buffered send never blocks even if the handle is never awaited",
  },
  {
    construct: "spawn",
    emitted: "go func() { ... }()",
    helpers: [],
    note:
      "no HIR node: the lexer has the spawn keyword and grammar/setu.ebnf has spawnExpr, but the parser rejects it (E2001); goSpawnOpen/goSpawnClose are the emitter-level form the node will lower to, and an async fn already uses them",
  },
  {
    construct: "await",
    emitted: `${AWAIT_HELPER}(handle)`,
    helpers: [AWAIT_HELPER],
    note:
      "the receive from the task channel a spawn or an async fn returned; no HIR node (await does not parse), so goAwait is the emitter-level function the node will lower to",
  },
  {
    construct: "channel type",
    emitted: goChannelType(ERASED),
    helpers: [],
    note:
      "a Setu channel[T] is a chan any: T is erased like every other Setu type in this backend, so a channel[T] parameter is declared chan any",
  },
  {
    construct: "channel new",
    emitted: goChannelNew("n"),
    helpers: [],
    note:
      "channel[T](capacity: n) is make(chan any, n), and channel[T]() is make(chan any), Go's unbuffered channel",
  },
  {
    construct: "channel send",
    emitted: goSend("ch", "v"),
    helpers: [SEND_HELPER],
    note:
      "a send in statement position is Go's send statement ch <- v; in expression position, where Go has no send expression, it is setuSend(ch, v), which sends and returns none",
  },
  {
    construct: "channel recv",
    emitted: goRecv("ch"),
    helpers: [],
    note:
      "Go's receive expression; a receive on a closed channel yields nil (Go's zero value for any) rather than the Setu none the language reference asks for — that is a gap of the erased value model, recorded here rather than hidden",
  },
  {
    construct: "task group",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: an agent's task items sit inside an agent declaration, which this backend reports as E8991",
  },
];

/** The line that opens the body of a goroutine: Go's `go` statement applied to a function
 *  literal. The body's statements follow, indented one level deeper, and `goSpawnClose()` closes
 *  the literal and calls it. */
export function goSpawnOpen(): string {
  return `${GO_STATEMENT} func() {`;
}

/** The line that closes the goroutine `goSpawnOpen()` opened: the end of the function literal and
 *  the call that starts it. */
export function goSpawnClose(): string {
  return "}()";
}

/** The expression that awaits a task handle: the receive from the task channel the spawn
 *  returned, which the runtime shim implements as `setuAwait`. No Setu source can spell `await`
 *  yet — the parser rejects the keyword and the HIR has no node for it — so nothing in `emit.ts`
 *  calls this today; it is the emitter-level form the `await` node will lower to. */
export function goAwait(handle: string): string {
  return `${AWAIT_HELPER}(${handle})`;
}

/** The Go type of a channel of `elem`: `chan T`. The emitter passes the erased element (`any`),
 *  because every Setu value in this backend is Go's `any`. */
export function goChannelType(elem: string): string {
  return `chan ${elem}`;
}

/** The Go expression that creates a channel: `make(chan any, capacity)`, or `make(chan any)` for
 *  an unbuffered channel when the Setu source gave no capacity. */
export function goChannelNew(capacity: string | null): string {
  return capacity === null
    ? `make(${goChannelType(ERASED)})`
    : `make(${goChannelType(ERASED)}, ${capacity})`;
}

/** The Go send statement: `ch <- v`. Go has no send *expression*, so this form is used in
 *  statement position only; `goSendCall` is the expression form. */
export function goSend(channel: string, value: string): string {
  return `${channel} <- ${value}`;
}

/** The expression form of a send: the runtime shim's `setuSend(ch, v)`, which sends the value on
 *  the channel and returns none. It is what a `send` in expression position lowers to, because Go
 *  rejects a send statement in a value position. */
export function goSendCall(channel: string, value: string): string {
  return `${SEND_HELPER}(${channel}, ${value})`;
}

/** The Go receive expression: `<-ch`. Go allows a receive as an expression statement as well, so
 *  the one form serves both positions. */
export function goRecv(channel: string): string {
  return `<-${channel}`;
}

/** The Go type of a task handle: a channel of the erased value type. The emitted function of an
 *  async function is declared `func f(params) any` — the handle travels as an `any` like every
 *  other Setu value — and this is the type a reader of the runtime shim sees. */
export function goTaskType(): string {
  return goChannelType(ERASED);
}
