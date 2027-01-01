# The Setu memory model

**Doc ID:** GUIDE-004 | **Type:** guide | **Owner:** [WP-5.4.4](../setu-plan/07-engineering/workpackages/WP-5.4.4.md) | **Sources:** [atomic.md](../setu-plan/01-language/reference/atomic.md) (LANG-077), [shared-state.md](../setu-plan/01-language/reference/shared-state.md) (LANG-081), [sync.md](../setu-plan/03-stdlib/sync.md) (STD-042)

> One page: what Setu guarantees when two threads touch the same memory. The plan is the
> specification; where this page and the plan disagree, the plan wins.

Setu has one documented memory model. It is the same model on both backends that emit atomics
today — C++ `std::atomic` and Rust `core::sync::atomic` — with the same ordering guarantees on
both.

## The default: sequentially consistent

Every atomic operation is **sequentially consistent** unless the `memory_order` argument says
otherwise ([atomic.md](../setu-plan/01-language/reference/atomic.md), Rules):

> Atomic operations are sequentially consistent unless the memory_order argument says otherwise.

That is the guarantee when the argument is omitted, and the argument is optional: an atomic
`load`, `store` or `fetch_add` with no ordering is a sequentially consistent operation.

Sequentially consistent is the strongest of the three orderings Setu names. A program that does
not want to reason about reordering does not have to: write the atomic call with no ordering
argument and the compiler treats it as sequentially consistent on every target.

## The memory_order argument

An atomic method takes an optional ordering as its last argument, from the `memory_order`
namespace: `c.load(order)`, `c.store(v, order)`, `c.fetch_add(n, order)` (WP-5.4.2). There are
three orderings:

| Ordering (Setu) | Rust emit | C++ emit | Meaning |
|---|---|---|---|
| `memory_order.relaxed` | `Ordering::Relaxed` | `std::memory_order_relaxed` | No ordering between this operation and any other: only the operation's own atomicity is guaranteed. |
| `memory_order.acquire_release` | `load` -> `Ordering::Acquire`, `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel` | `std::memory_order_acq_rel` | Acquire on a load, release on a store, both on a read-modify-write — one synchronises-with edge, not a total order. |
| `memory_order.seq_cst` | `Ordering::SeqCst` | `std::memory_order_seq_cst` | Sequentially consistent — the default when no ordering is written. |

Omitting the argument means `memory_order.seq_cst`. A name that is not one of the three is
rejected by the type checker (E4007); a value that is not an ordering is E4004.

## One model, two backends

The model is emitted, not just described: `atomic[T]` lowers to a `std::atomic<std::int64_t>`
on the C++ backend and a `core::sync::atomic::AtomicI64` handle on the Rust backend (WP-5.4.3),
and the three Setu orderings map onto the orderings of each target's atomic library, as in the
table above. `relaxed` and `seq_cst` are one Rust variant each (`Ordering::Relaxed`,
`Ordering::SeqCst`); `acquire_release` is translated per operation on Rust — `load` ->
`Ordering::Acquire`, `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel` — because
Rust's `AtomicI64::load` panics on `AcqRel` and its `store` panics on `Acquire`/`AcqRel`. The
three roles are the ones C++'s single `std::memory_order_acq_rel` has, so the two targets give
the same ordering guarantee for the same Setu program.

## A target that cannot express it: E8xxx, never a silent change

The rule holds for every target, not only the two that emit atomics today
([atomic.md](../setu-plan/01-language/reference/atomic.md), Edge cases and pitfalls):

> The rule holds for every target: a target that cannot express it fails with an E8xxx code,
> never by changing behaviour.

A backend that cannot express an ordering, or cannot express an atomic construct at all, is a
compile error in the E8xxx range naming the target — never a weaker ordering, never a lock
quietly substituted for an atomic. The same rule is stated in the backend pages
([rust.md](../setu-plan/04-backends/rust.md), [cpp.md](../setu-plan/04-backends/cpp.md)): "Any
construct the target cannot express is a compile error naming the target (E8xxx), never a silent
change."

## Fairness and memory order of every primitive

The standard library's synchronisation primitives follow the same model
([sync.md](../setu-plan/03-stdlib/sync.md), Notes):

> Every primitive documents its fairness and memory order.

Each primitive of `std.sync` — `Mutex`, `channel`, `atomic`, `Once`, `Barrier`, the thread pool
and the work-stealing deque — states, on its own page, whether it is fair and which memory order
its operations use. The primitives in `src/stdlib/sync/` carry that statement in their own
"Fairness and memory order" comment: they synchronise with sequentially consistent atomics.

## Shared state and locks

`Shared[T]` is an atomically reference-counted value that may be sent between tasks
([shared-state.md](../setu-plan/01-language/reference/shared-state.md)). Mutating through a
`Shared[T]` requires a lock or an atomic field; the type system enforces the rule. A plain write
to a shared field is [E6006](../setu-plan/02-compiler/diagnostics/E6006.md), an atomic operation
on a type that is not atomic is [E6014](../setu-plan/02-compiler/diagnostics/E6014.md), and a
data race on a shared field is [E6015](../setu-plan/02-compiler/diagnostics/E6015.md).

## What is true today

- The atomic type, the three methods (`load`, `store`, `fetch_add`) and the `memory_order`
  argument exist in the type checker (WP-5.4.1, WP-5.4.2).
- The C++ and Rust backends emit the atomics and the three orderings (WP-5.4.3); on Rust
  `acquire_release` is emitted per operation (`Ordering::Acquire` on a load, `Ordering::Release`
  on a store, `Ordering::AcqRel` on `fetch_add`), as the table above states. No other backend
  emits `atomic[T]` yet.
- `std.sync` — `Mutex`, `Thread`, `channel`, `Pool`, `WorkStealingDeque` — exists in
  `src/stdlib/sync/` and is documented by its own tests.

## Related

- [Atomic operations](../setu-plan/01-language/reference/atomic.md) — LANG-077, the language reference
- [Shared state](../setu-plan/01-language/reference/shared-state.md) — LANG-081
- [std.sync](../setu-plan/03-stdlib/sync.md) — STD-042, the synchronisation primitives
- [Guides index](README.md)
