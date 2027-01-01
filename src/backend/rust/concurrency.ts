/** Setu compiler — the Rust backend: the std.sync concurrency mapping (WP-5.1.4).
 *
 * The Rust plan (`docs/setu-plan/04-backends/rust.md`, BACK-006) gives this target `std::thread`
 * for its threads row, and the std.sync module (`docs/setu-plan/03-stdlib/sync.md`, STD-042) asks
 * every stable backend to provide Mutex and a channel. This module is that mapping, in one place:
 * the form each std.sync construct takes on Rust 1.80, the shim helper it reaches for, and the
 * table that records both in data form. It is the Rust counterpart of
 * `src/backend/go/concurrency.ts` and `src/backend/java/concurrency.ts`.
 *
 * ## What the HIR can carry today
 *
 * The HIR of this commit (`src/hir/hir.ts`) has no `spawn` node and no `await` node: the lexer
 * has the `spawn` keyword and `grammar/setu.ebnf` has `spawnExpr`, but `src/frontend/parser.ts`
 * rejects the keyword (E2001), so no Setu source can spell `spawn { ... }`. What the front end
 * *does* accept — and what the fixtures therefore use — is the member-call spelling of the same
 * operations, because the front end parses them as ordinary calls:
 *
 *   - `Mutex.new(v)`  is a `HirCall` whose callee is the member `new` of the ident `Mutex`;
 *   - `m.with(f)` and `m.value` are a member call and a member access on the local `m`;
 *   - `Thread.spawn(f)` is a member call on the ident `Thread`, and `t.join()` a member call on
 *     the local `t`;
 *   - `channel[int](capacity: n)` is a `HirCall` whose callee is an index of the ident `channel`,
 *     and `c.send(v)` / `c.recv()` / `c.close()` are member calls on the local `c`.
 *
 * The channels reference writes the constructor as a tuple binding, `let (tx, rx) =
 * channel[int](capacity: 16)` (`docs/setu-plan/01-language/reference/channels.md`); that tuple
 * binding is E2002/E2001 in the parser today, so the fixture binds the channel to one name and
 * uses `c.send` / `c.recv` on it. The gap is recorded in the mapping table below, not hidden.
 *
 * `emit.ts` therefore dispatches on these names over the places it can see hold a mutex, a
 * channel or a thread handle, and this module owns both the table and the text each form is
 * written as. The helpers they name are the `RUST_CONCURRENCY_SOURCE` block of
 * `src/backend/rust/runtime.ts`, spliced into the emitted shim only when the module uses a
 * std.sync construct (`runtimeLines({ concurrency: true })`), so a module that uses none emits
 * byte-identical text to what WP-087 emitted.
 *
 * ## The `Send` limit — the one std.sync form this target cannot express
 *
 * The erased value type `V` of the Rust shim holds `std::rc::Rc` in four variants (`List`,
 * `Record`, `Func`, `Struct`), so `V` is neither `Send` nor `Sync`, and `SetuFn` is
 * `Rc<dyn Fn(&[&V]) -> V>`. A Setu closure is a `V::Func`, so a closure can never cross a
 * `std::thread` boundary, and `Thread.spawn` cannot take one. Two consequences, both recorded in
 * the table and in the emitted file's own comment:
 *
 *   - `Thread.spawn(f)` takes a *module-level function item* `fn() -> V`, which IS `Send`. That
 *     is the one thread body the backend emits, and `setu_thread_spawn` spawns it with
 *     `std::thread::spawn(move || { f(); })`;
 *   - `Thread.spawn(fn() { ... })` — a closure, or a function that takes parameters — is reported
 *     with the backend's own E9102 ("Construct not emitted by the Rust backend yet") and emitted
 *     as the shim's `setu_unsupported`, so the text still compiles and the failure is a panic at
 *     the point of the call rather than a Rust compile error somewhere else. It is never emitted
 *     as code that cannot compile.
 *
 * The mutex is the shim's existing `V::Shared(std::sync::Arc<std::sync::Mutex<V>>)` variant — the
 * form BACK-006 names for `Shared` and WP-088 already emits (`setu_shared_new` / `setu_deref`) —
 * so no new `V` variant is needed and the base shim is untouched. The limit is the same one WP-088
 * recorded: an `Arc<Mutex<V>>` is `Send` in form and not in fact, so a mutex cannot cross a
 * thread either; the counter a thread increments is therefore the thread's own.
 *
 * A thread handle and a channel are both a `V::Int` index into a shim-side table, because `V`
 * derives `Clone` and a `JoinHandle` is neither `Clone` nor `Send`-holdable in a `V`. The thread
 * table is a `static` (it holds no `V`, only `JoinHandle<()>` of a `fn()` body, which is `Send`);
 * the channel table is `thread_local!` (it holds `V` values, which are not `Send`), so a channel
 * handle is usable only on the thread that created it. Both limits are stated in the shim's own
 * comments and in the table below.
 *
 * ## The mapping table
 *
 * `RUST_CONCURRENCY_MAPPING` is the table in data form: one entry per construct, with the Rust
 * form it maps to (`null` when the HIR cannot express it or the target cannot carry it) and the
 * shim helpers that form reaches for. `rustUsesSync(module)` is the scan that decides whether the
 * concurrency block is spliced into the shim at all.
 *
 * Plan: BACK-006 (Rust 1.80 backend), STD-042 (std.sync), LANG-075 (channels), LANG-076 (mutex),
 * LANG-074 (spawn), WP-5.1.4.
 */

import type { HirCall, HirMember, HirModule, HirNode, HirType } from "../../hir/hir.js";
import { hirChildren } from "../../hir/hir.js";

/** The Setu name of the thread constructor object: `Thread.spawn(f)`. */
export const THREAD_OBJECT = "Thread";

/** The method that starts a thread: `Thread.spawn(f)`. */
export const THREAD_SPAWN_METHOD = "spawn";

/** The method that joins a thread: `t.join()`. */
export const THREAD_JOIN_METHOD = "join";

/** The Setu name of the mutex constructor object: `Mutex.new(v)`. */
export const MUTEX_CONSTRUCTOR_OBJECT = "Mutex";

/** The method that builds a mutex: `Mutex.new(v)`. */
export const MUTEX_CONSTRUCTOR_METHOD = "new";

/** The method that takes the lock, applies a function to the value and stores the result. */
export const MUTEX_WITH_METHOD = "with";

/** The member that reads the guarded value: `m.value`. */
export const MUTEX_VALUE_MEMBER = "value";

/** The Setu type name of a channel: `channel[T]`. */
export const CHANNEL_TYPE_NAME = "channel";

/** The named argument of the channel constructor that carries the capacity:
 *  `channel[int](capacity: 16)`. */
export const CHANNEL_CAPACITY_ARG = "capacity";

/** The channel methods this backend maps. */
export const CHANNEL_SEND_METHOD = "send";
export const CHANNEL_RECV_METHOD = "recv";
export const CHANNEL_CLOSE_METHOD = "close";

/** The shim helper `Thread.spawn` reaches for: `std::thread::spawn` over a fn item. */
export const THREAD_SPAWN_HELPER = "setu_thread_spawn";

/** The shim helper `t.join()` reaches for: `JoinHandle::join`. */
export const THREAD_JOIN_HELPER = "setu_thread_join";

/** The shim helper `Mutex.new(v)` reaches for: the `Arc<Mutex<V>>` shared form. */
export const MUTEX_NEW_HELPER = "setu_mutex_new";

/** The shim helper `m.with(f)` reaches for: take the lock, apply `f`, store the result. */
export const MUTEX_WITH_HELPER = "setu_mutex_with";

/** The shim helper `m.value` reaches for: the value read under the lock. */
export const MUTEX_VALUE_HELPER = "setu_mutex_value";

/** The shim helper the channel constructor reaches for: `std::sync::mpsc::sync_channel`. */
export const CHANNEL_NEW_HELPER = "setu_channel_new";

/** The shim helpers the channel methods reach for. */
export const CHANNEL_SEND_HELPER = "setu_channel_send";
export const CHANNEL_RECV_HELPER = "setu_channel_recv";
export const CHANNEL_CLOSE_HELPER = "setu_channel_close";

/** The Rust primitive the thread mapping is built on. The acceptance test asserts the emitted
 *  file contains it, and the shim is where it is written. */
export const RUST_THREAD_PRIMITIVE = "std::thread::spawn";

/** The Rust primitive the mutex mapping is built on. */
export const RUST_MUTEX_PRIMITIVE = "std::sync::Mutex";

/** The Rust primitive the channel mapping is built on. */
export const RUST_CHANNEL_PRIMITIVE = "std::sync::mpsc::sync_channel";

/** One row of the concurrency mapping: a Setu construct, the Rust form it maps to, and the shim
 *  helpers that form reaches for. */
export interface RustConcurrencyMapping {
  /** The Setu construct, as the fixtures and the std.sync module name it. */
  readonly construct: string;
  /** The Rust form, or `null` when the HIR cannot carry the construct or the target cannot
   *  express it. */
  readonly emitted: string | null;
  /** The shim helpers the Rust form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The concurrency mapping of the Rust backend, in the order of the std.sync surface: threads,
 *  the mutex, the channel, then the constructs the front end cannot spell. A `null` `emitted` is a
 *  construct the HIR cannot express or the target cannot carry today, not one the mapping has
 *  forgotten: the row is recorded so the node that lands later has one place to read. */
export const RUST_CONCURRENCY_MAPPING: readonly RustConcurrencyMapping[] = [
  {
    construct: "Thread.spawn",
    emitted: `${THREAD_SPAWN_HELPER}(f)`,
    helpers: [THREAD_SPAWN_HELPER],
    note:
      "f must be a module-level function item (fn() -> V), which is Send: the shim spawns it with std::thread::spawn(move || { f(); }) and returns the handle as a V::Int index into the shim's thread table. A closure or a function that takes parameters is reported E9102 instead, because V holds Rc and is not Send",
  },
  {
    construct: "Thread.join",
    emitted: `${THREAD_JOIN_HELPER}(&t)`,
    helpers: [THREAD_JOIN_HELPER],
    note:
      "the JoinHandle::join of the thread a spawn started; the handle is taken out of the shim's table, so a second join is a panic rather than a silent second wait",
  },
  {
    construct: "Mutex.new",
    emitted: `${MUTEX_NEW_HELPER}(&v)`,
    helpers: [MUTEX_NEW_HELPER],
    note:
      "the shim's existing Shared form, V::Shared(std::sync::Arc<std::sync::Mutex<V>>) — the Arc<Mutex<T>> BACK-006 names — so no new V variant is needed and the base shim is untouched",
  },
  {
    construct: "Mutex.with",
    emitted: `${MUTEX_WITH_HELPER}(&m, &f)`,
    helpers: [MUTEX_WITH_HELPER],
    note:
      "take the lock, apply f to the guarded value, store what it returned and yield it; the guard is dropped at the end of the call, so the lock is released even when f panics (the poison is recovered, not re-raised)",
  },
  {
    construct: "Mutex.value",
    emitted: `${MUTEX_VALUE_HELPER}(&m)`,
    helpers: [MUTEX_VALUE_HELPER],
    note:
      "the guarded value read under the lock; a value that is not a Mutex is a panic naming the type, never a silent clone",
  },
  {
    construct: "channel new",
    emitted: `${CHANNEL_NEW_HELPER}(&n)`,
    helpers: [CHANNEL_NEW_HELPER],
    note:
      "std::sync::mpsc::sync_channel::<V>(n) — a bounded channel, capacity 0 being the unbuffered rendezvous channel — held in a per-thread table and returned as a V::Int handle. The channels reference's tuple binding `let (tx, rx) = channel[int](capacity: 16)` is E2002/E2001 in the parser today, so the fixture binds the channel to one name",
  },
  {
    construct: "channel send",
    emitted: `${CHANNEL_SEND_HELPER}(&c, &v)`,
    helpers: [CHANNEL_SEND_HELPER],
    note:
      "a blocking send on the bounded channel; a send on a closed channel is a panic, which is what the channels reference asks for ('send on a closed channel is an error')",
  },
  {
    construct: "channel recv",
    emitted: `${CHANNEL_RECV_HELPER}(&c)`,
    helpers: [CHANNEL_RECV_HELPER],
    note:
      "a blocking receive; a receive on a drained, closed channel yields V::None, which is what the channels reference asks for ('recv on a closed channel returns none')",
  },
  {
    construct: "channel close",
    emitted: `${CHANNEL_CLOSE_HELPER}(&c)`,
    helpers: [CHANNEL_CLOSE_HELPER],
    note: "drops the sender, which is what closes a std::sync::mpsc channel; a second close is a no-op",
  },
  {
    construct: "spawn block",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: the lexer has the spawn keyword and grammar/setu.ebnf has spawnExpr, but the parser rejects it (E2001), so no Setu source can spell `spawn { ... }`; Thread.spawn is the form this package maps",
  },
  {
    construct: "await",
    emitted: null,
    helpers: [],
    note:
      "no HIR node: `await(x)` does not parse (E2001), and Thread.join is the join this package maps",
  },
  {
    construct: "channel tuple binding",
    emitted: null,
    helpers: [],
    note:
      "the channels reference writes `let (tx, rx) = channel[int](capacity: 16)`, and the parser rejects the tuple binding (E2002/E2001); the fixture binds the channel to one name and calls c.send / c.recv on it",
  },
  {
    construct: "atomic / Once / Barrier",
    emitted: null,
    helpers: [],
    note:
      "out of this work package: atomics are WP-5.4.x, and the std.sync module's Once and Barrier are not mapped to this target yet",
  },
  {
    construct: "shared value sent to a thread",
    emitted: null,
    helpers: [],
    note:
      "the Send limit: V holds std::rc::Rc, so neither a closure, a mutex nor a channel of V can cross a std::thread boundary; a thread body is a plain fn item and the state it touches is its own until the value model is typed",
  },
];

/** The Rust form of `Thread.spawn(f)`: the shim helper applied to the fn item itself. `body` is
 *  the Rust name of the function item — not a `&V`, because a `V::Func` would not be `Send`. */
export function rustThreadSpawn(body: string): string {
  return `${THREAD_SPAWN_HELPER}(${body})`;
}

/** The Rust form of `t.join()`: the shim helper applied to a reference to the handle. */
export function rustThreadJoin(handle: string): string {
  return `${THREAD_JOIN_HELPER}(&${handle})`;
}

/** The Rust form of `Mutex.new(v)`. `value` is already a reference (`&expr`), as every argument
 *  of a shim helper is. */
export function rustMutexNew(value: string): string {
  return `${MUTEX_NEW_HELPER}(${value})`;
}

/** The Rust form of `m.with(f)`. `args` is the rendered argument list (`&f`). */
export function rustMutexWith(mutex: string, args: string): string {
  return `${MUTEX_WITH_HELPER}(&${mutex}, ${args})`;
}

/** The Rust form of `m.value`: the guarded value read under the lock. */
export function rustMutexValue(mutex: string): string {
  return `${MUTEX_VALUE_HELPER}(&${mutex})`;
}

/** The Rust form of `channel[T](capacity: n)`. `capacity` is already a reference (`&V::Int(4)`),
 *  or `null` when the source gave no capacity (an unbuffered channel). */
export function rustChannelNew(capacity: string | null): string {
  return `${CHANNEL_NEW_HELPER}(${capacity ?? "&V::Int(0)"})`;
}

/** The Rust form of `c.send(v)`. `args` is the rendered argument list (`&V::Int(1)`). */
export function rustChannelSend(channel: string, args: string): string {
  return `${CHANNEL_SEND_HELPER}(&${channel}, ${args})`;
}

/** The Rust form of `c.recv()`. */
export function rustChannelRecv(channel: string): string {
  return `${CHANNEL_RECV_HELPER}(&${channel})`;
}

/** The Rust form of `c.close()`. */
export function rustChannelClose(channel: string): string {
  return `${CHANNEL_CLOSE_HELPER}(&${channel})`;
}

/** True when a member name is one of the channel methods this backend maps. */
export function isChannelMethod(name: string): boolean {
  return (
    name === CHANNEL_SEND_METHOD || name === CHANNEL_RECV_METHOD || name === CHANNEL_CLOSE_METHOD
  );
}

/** True when the module uses a std.sync construct, so the concurrency block of the runtime shim is
 *  spliced into the emitted file: an ident `Mutex`, `Thread` or `channel` (the constructor
 *  objects and the channel type), a type annotation naming one of them, or a member named after
 *  one of the std.sync methods. The scan is deliberately generous — an extra unused helper is
 *  legal Rust and the crate attribute already allows `dead_code`, while a missing one is a compile
 *  error — and it is a pure function of the module, so the emitted text stays deterministic. */
export function rustUsesSync(module: HirModule): boolean {
  let found = false;
  const visit = (node: HirNode): void => {
    if (found) return;
    switch (node.kind) {
      case "ident":
        if (
          node.name === MUTEX_CONSTRUCTOR_OBJECT ||
          node.name === THREAD_OBJECT ||
          node.name === CHANNEL_TYPE_NAME
        ) {
          found = true;
        }
        break;
      case "typeRef":
        if (
          node.name === MUTEX_CONSTRUCTOR_OBJECT ||
          node.name === THREAD_OBJECT ||
          node.name === CHANNEL_TYPE_NAME
        ) {
          found = true;
        }
        break;
      case "member":
        if (
          node.name === THREAD_SPAWN_METHOD ||
          node.name === THREAD_JOIN_METHOD ||
          node.name === MUTEX_WITH_METHOD ||
          node.name === MUTEX_VALUE_MEMBER ||
          isChannelMethod(node.name)
        ) {
          found = true;
        }
        break;
      default:
        break;
    }
    if (found) return;
    for (const child of hirChildren(node)) visit(child);
  };
  visit(module);
  return found;
}

/** The kind of std.sync value a binding holds, as the emitter tracks it. */
export type RustSyncKind = "mutex" | "channel" | "thread";

/** The kind of std.sync value a member callee constructs, or `null` when the callee is not one of
 *  the std.sync constructors: `Mutex.new(v)` builds a mutex and `Thread.spawn(f)` a thread
 *  handle. The channel constructor is not a member call — its callee is an index of the ident
 *  `channel` — and is matched by `isChannelCtor`. */
export function rustSyncCtorKind(callee: HirMember, argCount: number): RustSyncKind | null {
  if (callee.object.kind !== "ident") return null;
  if (argCount !== 1) return null;
  if (
    callee.object.name === MUTEX_CONSTRUCTOR_OBJECT &&
    callee.name === MUTEX_CONSTRUCTOR_METHOD
  ) {
    return "mutex";
  }
  if (callee.object.name === THREAD_OBJECT && callee.name === THREAD_SPAWN_METHOD) return "thread";
  return null;
}

/** True when a call is a Setu channel constructor: `channel[T](capacity: n)`, whose callee is an
 *  index of the ident `channel`, or `channel(n)`, whose callee is the ident itself. */
export function isChannelCtor(node: HirCall): boolean {
  const callee = node.callee;
  if (callee.kind === "ident") return callee.name === CHANNEL_TYPE_NAME;
  return (
    callee.kind === "index" &&
    callee.object.kind === "ident" &&
    callee.object.name === CHANNEL_TYPE_NAME
  );
}

/** The kind of std.sync value a type annotation names: `Mutex[T]` a mutex, `channel[T]` a
 *  channel, a bare `Thread` a thread handle. `null` for any other type. */
export function rustSyncKindOfType(type: HirType | null): RustSyncKind | null {
  if (type === null || type.kind !== "typeRef") return null;
  if (type.name === MUTEX_CONSTRUCTOR_OBJECT) return "mutex";
  if (type.name === CHANNEL_TYPE_NAME) return "channel";
  if (type.name === THREAD_OBJECT) return "thread";
  return null;
}
