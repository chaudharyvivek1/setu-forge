/** Setu compiler — the C++ backend: the std.sync concurrency mapping (WP-5.1.4).
 *
 * The C++ plan (`docs/setu-plan/04-backends/cpp.md`, BACK-008) gives this target `std::thread` for
 * its threads row, and the std.sync module (`docs/setu-plan/03-stdlib/sync.md`, STD-042) asks
 * every stable backend to provide Mutex and a channel. This module is that mapping, in one place:
 * the form each std.sync construct takes on C++20, the `setu_rt` helper it reaches for, and the
 * table that records both in data form. It is the C++ counterpart of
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
 * ## Typed, not erased
 *
 * Unlike the Rust backend, this one is typed (`src/backend/cpp/emit.ts`): a Setu `int` is
 * `std::int64_t`, a mutex is `setu_rt::Mutex<std::int64_t>` and a channel is
 * `setu_rt::Channel<std::int64_t>`. The element type is deduced from the argument the source
 * wrote (`mutex_new(0)`), and the emitter records it for the binding so that `m.value` and
 * `m.with(...)` are told from a struct field access. The shim's state is `mutable`, so a `let`
 * binding — which this emitter writes `const` — can still take the lock.
 *
 * Because the target is typed, a closure *can* cross a thread here (`std::thread` copies it), so
 * `Thread.spawn(fn() { ... })` is emitted rather than reported. The one limit worth naming: the
 * emitter's lambdas capture by reference (`[&]`), so a thread body written as a closure must be
 * joined inside the scope that created it.
 *
 * ## The mapping table
 *
 * `CPP_CONCURRENCY_MAPPING` is the table in data form: one entry per construct, with the C++ form
 * it maps to (`null` when the HIR cannot express it) and the `setu_rt` helpers that form reaches
 * for. `cppUsesSync(module)` is the scan that decides whether the concurrency block of the shim —
 * and the standard headers it needs — is spliced into the emitted file at all, so a module that
 * uses no std.sync construct emits byte-identical text to what WP-090 emitted.
 *
 * Plan: BACK-008 (C++20 backend), STD-042 (std.sync), LANG-075 (channels), LANG-076 (mutex),
 * LANG-074 (spawn), WP-5.1.4.
 */

import type { HirCall, HirModule, HirNode } from "../../hir/hir.js";
import { hirChildren } from "../../hir/hir.js";
import { CPP_RUNTIME_NAMESPACE } from "./runtime.js";

/** The runtime namespace, as the emitted C++ spells it. */
const RT = CPP_RUNTIME_NAMESPACE;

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

/** The methods of a `setu_rt::Mutex` the emitter dispatches to. */
export const CPP_MUTEX_METHODS: readonly string[] = [MUTEX_WITH_METHOD, MUTEX_VALUE_MEMBER];

/** The methods of a `setu_rt::Channel` the emitter dispatches to. */
export const CPP_CHANNEL_METHODS: readonly string[] = [
  CHANNEL_SEND_METHOD,
  CHANNEL_RECV_METHOD,
  CHANNEL_CLOSE_METHOD,
];

/** The methods of a `setu_rt::Thread` the emitter dispatches to. */
export const CPP_THREAD_METHODS: readonly string[] = [THREAD_JOIN_METHOD];

/** The C++ type of a thread handle. */
export const CPP_THREAD_TYPE = `${RT}::Thread`;

/** The `setu_rt` class a Setu mutex is. */
export const CPP_MUTEX_CLASS = `${RT}::Mutex`;

/** The `setu_rt` class a Setu channel is. */
export const CPP_CHANNEL_CLASS = `${RT}::Channel`;

/** The `setu_rt` helper `Mutex.new(v)` reaches for. */
export const CPP_MUTEX_NEW_HELPER = `${RT}::mutex_new`;

/** The `setu_rt` helper `Thread.spawn(f)` reaches for. */
export const CPP_THREAD_SPAWN_HELPER = `${RT}::thread_spawn`;

/** The `setu_rt` helper `channel[T](capacity: n)` reaches for. */
export const CPP_CHANNEL_NEW_HELPER = `${RT}::channel_new`;

/** One row of the concurrency mapping: a Setu construct, the C++ form it maps to, and the
 *  `setu_rt` helpers that form reaches for. */
export interface CppConcurrencyMapping {
  /** The Setu construct, as the fixtures and the std.sync module name it. */
  readonly construct: string;
  /** The C++ form, or `null` when the HIR cannot carry the construct yet. */
  readonly emitted: string | null;
  /** The `setu_rt` helpers the C++ form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The concurrency mapping of the C++ backend, in the order of the std.sync surface: threads, the
 *  mutex, the channel, then the constructs the front end cannot spell. A `null` `emitted` is a
 *  construct the HIR cannot express today, not one the mapping has forgotten. */
export const CPP_CONCURRENCY_MAPPING: readonly CppConcurrencyMapping[] = [
  {
    construct: "Thread.spawn",
    emitted: cppThreadSpawn("f"),
    helpers: [CPP_THREAD_SPAWN_HELPER],
    note:
      "a setu_rt::Thread over std::thread: the argument is a function item or a closure, which std::thread copies. A closure the emitter writes captures by reference ([&]), so a thread started from one must be joined inside the scope that created it",
  },
  {
    construct: "Thread.join",
    emitted: "t.join()",
    helpers: [],
    note:
      "std::thread::join through setu_rt::Thread, whose join is a const member (the emitter writes a Setu let as a const binding) and whose destructor detaches a thread that was never joined instead of terminating the program",
  },
  {
    construct: "Mutex.new",
    emitted: cppMutexNew("v"),
    helpers: [CPP_MUTEX_NEW_HELPER],
    note:
      "a setu_rt::Mutex<T> over std::mutex, the element type deduced from the argument; the mutex and the value it guards are mutable members, so a const binding can still take the lock",
  },
  {
    construct: "Mutex.with",
    emitted: "m.with(f)",
    helpers: [],
    note:
      "take the lock with a std::lock_guard, apply f to the guarded value, store what it returned and yield it; the guard is released when the call returns, so the lock is released even when f throws",
  },
  {
    construct: "Mutex.value",
    emitted: "m.value()",
    helpers: [],
    note: "the guarded value, read under the lock",
  },
  {
    construct: "channel new",
    emitted: cppChannelNew("T", "n"),
    helpers: [CPP_CHANNEL_NEW_HELPER],
    note:
      "a setu_rt::Channel<T>: a bounded queue over std::mutex and std::condition_variable, capacity 0 being an unbuffered rendezvous channel. The channels reference's tuple binding `let (tx, rx) = channel[int](capacity: 16)` is E2002/E2001 in the parser today, so the fixture binds the channel to one name",
  },
  {
    construct: "channel send",
    emitted: "c.send(v)",
    helpers: [],
    note:
      "blocks while the queue is full; a send on a closed channel is a setu_rt::fail (a thrown std::runtime_error), which is what the channels reference asks for",
  },
  {
    construct: "channel recv",
    emitted: "c.recv()",
    helpers: [],
    note:
      "blocks while the queue is empty; a receive on a drained, closed channel yields the element type's default value — this target is typed and has no none for a non-Option T, which is a documented difference from the Rust target's V::None",
  },
  {
    construct: "channel close",
    emitted: "c.close()",
    helpers: [],
    note: "marks the channel closed and wakes every waiter; a second close is a no-op",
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
];

/** The C++ form of `Thread.spawn(f)`: the `setu_rt` helper applied to the function item or the
 *  closure. `body` is the emitted C++ text of the argument. */
export function cppThreadSpawn(body: string): string {
  return `${CPP_THREAD_SPAWN_HELPER}(${body})`;
}

/** The C++ form of `Mutex.new(v)`. `value` is the emitted C++ text of the argument. */
export function cppMutexNew(value: string): string {
  return `${CPP_MUTEX_NEW_HELPER}(${value})`;
}

/** The C++ type of a mutex of `elem`: `setu_rt::Mutex<std::int64_t>`. */
export function cppMutexType(elem: string): string {
  return `${CPP_MUTEX_CLASS}<${elem}>`;
}

/** The C++ type of a channel of `elem`: `setu_rt::Channel<std::int64_t>`. */
export function cppChannelType(elem: string): string {
  return `${CPP_CHANNEL_CLASS}<${elem}>`;
}

/** The C++ form of `channel[T](capacity: n)`: the `setu_rt` helper with the element type as its
 *  template argument and the capacity as its one argument. */
export function cppChannelNew(elem: string, capacity: string): string {
  return `${CPP_CHANNEL_NEW_HELPER}<${elem}>(${capacity})`;
}

/** The C++ method call a concurrency method is: `receiver.name(args)`, or `null` when the method
 *  name is not one this mapping covers. The emitter dispatches on the receiver's type first, so a
 *  `.with` on a struct is never mistaken for a mutex's. */
export function cppSyncMethodCall(
  receiver: string,
  name: string,
  args: readonly string[],
): string | null {
  if (
    !CPP_MUTEX_METHODS.includes(name) &&
    !CPP_CHANNEL_METHODS.includes(name) &&
    !CPP_THREAD_METHODS.includes(name)
  ) {
    return null;
  }
  return `${receiver}.${name}(${args.join(", ")})`;
}

/** True when the module uses a std.sync construct, so the concurrency block of the runtime shim —
 *  and the standard headers it needs — is spliced into the emitted file: an ident `Mutex`,
 *  `Thread` or `channel` (the constructor objects and the channel type), a type annotation naming
 *  one of them, or a member named after one of the std.sync methods. The scan is deliberately
 *  generous — an extra unused template is legal C++, while a missing one is a compile error — and
 *  it is a pure function of the module, so the emitted text stays deterministic. */
export function cppUsesSync(module: HirModule): boolean {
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
          CPP_CHANNEL_METHODS.includes(node.name)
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
