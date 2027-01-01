/** Setu compiler — the Rust backend: the `atomic[T]` / `memory_order` mapping (WP-5.4.3).
 *
 * The language reference (`docs/setu-plan/01-language/reference/atomic.md`, LANG-077) gives Setu
 * one atomic type, `atomic[T]`, with three operations — `load()`, `store(v)` and `fetch_add(n)` —
 * and the stdlib note (STD-042) asks that every primitive document its memory order. WP-5.4.1
 * added the type and its three methods to the type checker and WP-5.4.2 the optional
 * `memory_order` argument (`relaxed`, `acquire_release`, `seq_cst`, the last being the default).
 * This module is the backend half: the form each of those takes on Rust 1.80, the shim helper it
 * reaches for, and the table that records both in data form. It is the counterpart of
 * `src/backend/rust/concurrency.ts`.
 *
 * ## The mapping
 *
 * A `let c: atomic[int] = 0` binding is `core::sync::atomic::AtomicI64` — not a `V`: an atomic is
 * a handle to a machine word, not an erased Setu value, and it never crosses a function boundary
 * as one. The three methods are the shim's helpers over that handle, because the Setu element type
 * is erased to `V` at the call site and the shim is where the `V` is read:
 *
 *   let c: atomic[int] = 0        ->  let c = setu_atomic_new(&V::Int(0));
 *   c.load(o)                     ->  setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)
 *   c.store(v, o)                 ->  setu_atomic_store(&c, &V::Int(5), Ordering::Relaxed)
 *   c.fetch_add(n, o)             ->  setu_atomic_fetch_add(&c, &V::Int(1), Ordering::AcqRel)
 *
 * `fetch_add` yields the **old** value (02-compiler/ir/atomic_rmw.md, "Atomic add returning the
 * old value"), which is what `core::sync::atomic::AtomicI64::fetch_add` returns; `load` yields the
 * element and `store` yields `V::None`, the unit value.
 *
 * ## The orderings
 *
 * The three Setu orderings map onto Rust's `core::sync::atomic::Ordering`: `relaxed` ->
 * `Ordering::Relaxed`, `seq_cst` -> `Ordering::SeqCst`. `acquire_release` is the one ordering
 * that is not a single Rust variant, because Rust's `load` panics on `AcqRel` and its `store`
 * panics on `Acquire`/`AcqRel`: it is translated per operation — `load` -> `Ordering::Acquire`,
 * `store` -> `Ordering::Release`, `fetch_add` -> `Ordering::AcqRel` — which is the same three
 * roles C++'s `std::memory_order_acq_rel` has. The mapping is total, so the two targets give
 * the same guarantee for the same Setu source — the branch mission of WP-5.4 ("the same
 * ordering guarantees on both"). The default, when the source writes no ordering, is
 * sequentially consistent, as atomic.md says.
 *
 * ## What the target cannot express
 *
 * An ordering the source computes rather than names (`memory_order.<name>` is the only form this
 * mapping reads, so a name bound from one is not read) is reported **E9102** naming the Rust
 * target — the backend's existing code — and emitted as sequentially consistent, which is the
 * documented default and therefore never a weaker guarantee than the source asked for. An atomic
 * whose element is neither `int` nor `bool`, an atomic function parameter, and `fetch_add` on
 * `atomic[bool]` (a Rust atomic of a boolean has no add) are reported the same way, never dropped
 * silently (rust.md, Limits).
 *
 * Plan: LANG-077 (atomic), STD-042 (std.sync), IR-075 (atomic_rmw), BACK-006 (Rust 1.80),
 * WP-5.4.3.
 */

import type { HirArg, HirExpr, HirModule, HirNode, HirType } from "../../hir/hir.js";
import { hirChildren } from "../../hir/hir.js";

/** The Setu name of the atomic type constructor: `atomic[T]`. */
export const ATOMIC_TYPE_NAME = "atomic";

/** The Setu namespace the orderings live in: `memory_order.seq_cst`. */
export const MEMORY_ORDER_NAMESPACE = "memory_order";

/** The three atomic methods this backend maps. */
export const ATOMIC_LOAD_METHOD = "load";
export const ATOMIC_STORE_METHOD = "store";
export const ATOMIC_FETCH_ADD_METHOD = "fetch_add";

/** The atomic methods the emitter dispatches on. */
export const RUST_ATOMIC_METHODS: readonly string[] = [
  ATOMIC_LOAD_METHOD,
  ATOMIC_STORE_METHOD,
  ATOMIC_FETCH_ADD_METHOD,
];

/** The three orderings the `memory_order` namespace names (WP-5.4.2): relaxed, acquire_release
 *  and seq_cst. */
export const MEMORY_ORDER_NAMES: readonly MemoryOrder[] = ["relaxed", "acquire_release", "seq_cst"];

/** The ordering a call with no `memory_order` argument has: sequentially consistent, the default
 *  atomic.md documents ("Atomic operations are sequentially consistent unless the memory_order
 *  argument says otherwise"). */
export const DEFAULT_MEMORY_ORDER: MemoryOrder = "seq_cst";

/** One of the three Setu memory orderings. */
export type MemoryOrder = "relaxed" | "acquire_release" | "seq_cst";

/** The Rust type an `atomic[T]` binding is: `core::sync::atomic::AtomicI64`. One Rust atomic type
 *  carries both `atomic[int]` and `atomic[bool]` here (0/1 for the boolean), so that no second
 *  erased representation has to be invented for a one-bit flag. */
export const RUST_ATOMIC_TYPE = "core::sync::atomic::AtomicI64";

/** The Rust ordering type, as the emitted call spells it. */
export const RUST_ORDERING_TYPE = "core::sync::atomic::Ordering";

/** The Setu ordering -> the Rust `core::sync::atomic::Ordering` variant for an operation that
 *  takes a full acquire-release pair: a read-modify-write (`fetch_add`). `acquire_release` on a
 *  `load` or a `store` is translated per operation by `rustOrderingFor` — Rust's `load` panics
 *  on `AcqRel` and its `store` panics on `Acquire`/`AcqRel`. */
export const RUST_MEMORY_ORDER: Readonly<Record<MemoryOrder, string>> = {
  relaxed: `${RUST_ORDERING_TYPE}::Relaxed`,
  acquire_release: `${RUST_ORDERING_TYPE}::AcqRel`,
  seq_cst: `${RUST_ORDERING_TYPE}::SeqCst`,
};

/** The three atomic operations, which is what `acquire_release` is translated per. */
export type RustAtomicOp = "load" | "store" | "fetch_add";

/** The Rust ordering `memory_order.acquire_release` becomes on each operation: acquire on a load,
 *  release on a store, both on a read-modify-write. Rust's `AtomicI64::load` panics on `AcqRel`
 *  and its `store` panics on `Acquire`/`AcqRel`, so the single C++ spelling cannot be passed
 *  through — and `Relaxed` and `SeqCst` are the same on every operation. */
export const RUST_ACQUIRE_RELEASE_ORDER: Readonly<Record<RustAtomicOp, string>> = {
  load: `${RUST_ORDERING_TYPE}::Acquire`,
  store: `${RUST_ORDERING_TYPE}::Release`,
  fetch_add: `${RUST_ORDERING_TYPE}::AcqRel`,
};

/** The Rust ordering text of a Setu ordering on one atomic operation: `relaxed` and `seq_cst` are
 *  their own variant, and `acquire_release` is the per-operation variant of
 *  `RUST_ACQUIRE_RELEASE_ORDER`. */
export function rustOrderingFor(op: RustAtomicOp, order: MemoryOrder): string {
  return order === "acquire_release" ? RUST_ACQUIRE_RELEASE_ORDER[op] : RUST_MEMORY_ORDER[order];
}

/** The Setu method name -> the `core::sync::atomic::AtomicI64` method it is. The names coincide:
 *  the mapping is recorded so a reader of the emitted file can see that they do. */
export const RUST_ATOMIC_METHOD_NAMES: Readonly<Record<string, string>> = {
  load: "load",
  store: "store",
  fetch_add: "fetch_add",
};

/** The shim helper `let c: atomic[int] = 0` reaches for. */
export const RUST_ATOMIC_NEW_HELPER = "setu_atomic_new";
export const RUST_ATOMIC_LOAD_HELPER = "setu_atomic_load";
export const RUST_ATOMIC_STORE_HELPER = "setu_atomic_store";
export const RUST_ATOMIC_FETCH_ADD_HELPER = "setu_atomic_fetch_add";
export const RUST_ATOMIC_NEW_BOOL_HELPER = "setu_atomic_new_bool";
export const RUST_ATOMIC_LOAD_BOOL_HELPER = "setu_atomic_load_bool";
export const RUST_ATOMIC_STORE_BOOL_HELPER = "setu_atomic_store_bool";

/** The element an atomic holds, as the emitter tracks it: `int` or `bool` — the two element types
 *  the reference names ("int, bool and pointer-sized values"). */
export type RustAtomicElement = "int" | "bool";

/** One row of the atomic mapping: a Setu construct, the Rust form it maps to, and the shim
 *  helpers that form reaches for. */
export interface RustAtomicMapping {
  /** The Setu construct, as the reference and the fixtures name it. */
  readonly construct: string;
  /** The Rust form, or `null` when the HIR cannot carry the construct or the target cannot
   *  express it. */
  readonly emitted: string | null;
  /** The shim helpers the Rust form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The atomic mapping of the Rust backend, in the order of the `atomic[T]` surface: the binding,
 *  then load, store and fetch_add, then the orderings. A `null` `emitted` is a construct the
 *  target cannot express today, not one the mapping has forgotten. */
export const RUST_ATOMIC_MAPPING: readonly RustAtomicMapping[] = [
  {
    construct: "let c: atomic[int] = 0",
    emitted: `${RUST_ATOMIC_NEW_HELPER}(&V::Int(0))`,
    helpers: [RUST_ATOMIC_NEW_HELPER],
    note:
      "core::sync::atomic::AtomicI64, built from the plain value the source initialises it with. An atomic is a handle to a machine word and not a V: the three methods below are the shim's helpers over that handle",
  },
  {
    construct: "c.load(order)",
    emitted: `${RUST_ATOMIC_LOAD_HELPER}(&c, ${RUST_MEMORY_ORDER.seq_cst})`,
    helpers: [RUST_ATOMIC_LOAD_HELPER],
    note:
      "core::sync::atomic::AtomicI64::load with the Ordering the source named, as a V::Int (a V::Bool for atomic[bool]). With no ordering argument the call is Ordering::SeqCst, the documented default",
  },
  {
    construct: "c.store(v, order)",
    emitted: `${RUST_ATOMIC_STORE_HELPER}(&c, &V::Int(5), ${RUST_MEMORY_ORDER.relaxed})`,
    helpers: [RUST_ATOMIC_STORE_HELPER],
    note:
      "core::sync::atomic::AtomicI64::store with the Ordering the source named; the result is V::None, the unit value store() -> unit gives",
  },
  {
    construct: "c.fetch_add(n, order)",
    emitted: `${RUST_ATOMIC_FETCH_ADD_HELPER}(&c, &V::Int(1), ${RUST_MEMORY_ORDER.acquire_release})`,
    helpers: [RUST_ATOMIC_FETCH_ADD_HELPER],
    note:
      "core::sync::atomic::AtomicI64::fetch_add, which yields the old value — the 'Atomic add returning the old value' of 02-compiler/ir/atomic_rmw.md. fetch_add on atomic[bool] is reported E9102: a Rust atomic of a boolean has no add",
  },
  {
    construct: "memory_order.relaxed",
    emitted: RUST_MEMORY_ORDER.relaxed,
    helpers: [],
    note: "no ordering constraints: only the atomicity of the operation is guaranteed",
  },
  {
    construct: "memory_order.acquire_release",
    emitted: RUST_MEMORY_ORDER.acquire_release,
    helpers: [],
    note:
      "translated per operation: Ordering::Acquire on a load, Ordering::Release on a store, Ordering::AcqRel on a fetch_add (a read-modify-write) — the same three roles C++'s std::memory_order_acq_rel has. Rust's load panics on AcqRel and its store panics on Acquire/AcqRel, so the one C++ spelling is not passed through",
  },
  {
    construct: "memory_order.seq_cst",
    emitted: RUST_MEMORY_ORDER.seq_cst,
    helpers: [],
    note: "the default ordering of atomic.md, and the one a call with no argument gets",
  },
  {
    construct: "atomic[T] function parameter",
    emitted: null,
    helpers: [],
    note:
      "reported E9102 naming the Rust target: an erased Setu parameter is a &V, which cannot be a core::sync::atomic::AtomicI64. A module-level atomic binding is the form this package maps",
  },
  {
    construct: "atomic element other than int or bool",
    emitted: null,
    helpers: [],
    note:
      "reported E9102 naming the Rust target: the shim's atomic holds an i64 (or a 0/1 for a boolean), so an atomic of a float, a text or a struct has no form here",
  },
];

/** The Rust form of `let c: atomic[int] = 0`. `initial` is already a reference (`&V::Int(0)`),
 *  as every argument of a shim helper is; `element` picks the boolean helper when the atomic is
 *  an `atomic[bool]`. */
export function rustAtomicNew(initial: string, element: RustAtomicElement = "int"): string {
  const helper = element === "bool" ? RUST_ATOMIC_NEW_BOOL_HELPER : RUST_ATOMIC_NEW_HELPER;
  return `${helper}(${initial})`;
}

/** The Rust form of `c.load(order)`: the shim's read of the atomic with the Ordering the source
 *  named. */
export function rustAtomicLoad(
  place: string,
  order: MemoryOrder = DEFAULT_MEMORY_ORDER,
  element: RustAtomicElement = "int",
): string {
  const helper = element === "bool" ? RUST_ATOMIC_LOAD_BOOL_HELPER : RUST_ATOMIC_LOAD_HELPER;
  return `${helper}(&${place}, ${rustOrderingFor("load", order)})`;
}

/** The Rust form of `c.store(v, order)`. `value` is already a reference (`&V::Int(5)`). */
export function rustAtomicStore(
  place: string,
  value: string,
  order: MemoryOrder = DEFAULT_MEMORY_ORDER,
  element: RustAtomicElement = "int",
): string {
  const helper = element === "bool" ? RUST_ATOMIC_STORE_BOOL_HELPER : RUST_ATOMIC_STORE_HELPER;
  return `${helper}(&${place}, ${value}, ${rustOrderingFor("store", order)})`;
}

/** The Rust form of `c.fetch_add(n, order)`: the old value, as core::sync::atomic's fetch_add
 *  gives it. */
export function rustAtomicFetchAdd(
  place: string,
  value: string,
  order: MemoryOrder = DEFAULT_MEMORY_ORDER,
): string {
  return `${RUST_ATOMIC_FETCH_ADD_HELPER}(&${place}, ${value}, ${rustOrderingFor("fetch_add", order)})`;
}

/** The ordering a `memory_order.<name>` expression names, or `null` when the expression is not
 *  one of the three: `memory_order.seq_cst` is `"seq_cst"`. Anything else — a name the namespace
 *  does not have, a bound ordering, a computed value — is `null`, and the caller reports it. */
export function rustMemoryOrderOf(node: HirExpr): MemoryOrder | null {
  if (node.kind !== "member") return null;
  if (node.object.kind !== "ident" || node.object.name !== MEMORY_ORDER_NAMESPACE) return null;
  return MEMORY_ORDER_NAMES.find((order) => order === node.name) ?? null;
}

/** The Rust ordering text of an optional `memory_order` argument, or `null` when the argument is
 *  present and is not one of the three. `null` for an absent argument is not returned: the caller
 *  passes `undefined` for a call with no ordering and gets the default. */
export function rustOrderingText(arg: HirArg | undefined): string | null {
  if (arg === undefined) return RUST_MEMORY_ORDER[DEFAULT_MEMORY_ORDER];
  const order = rustMemoryOrderOf(arg.value);
  return order === null ? null : RUST_MEMORY_ORDER[order];
}

/** The element type of an `atomic[T]` annotation, or `null` when the type is not an atomic. */
export function atomicElementOfType(type: HirType | null): HirType | null {
  if (type === null || type.kind !== "typeRef") return null;
  if (type.name !== ATOMIC_TYPE_NAME) return null;
  if (type.args.length !== 1) return null;
  return type.args[0] ?? null;
}

/** The element an `atomic[T]` holds, as the emitter tracks it: `"int"` for `atomic[int]`, `"bool"`
 *  for `atomic[bool]`, and `null` for any other element — which the caller reports E9102 naming
 *  the target rather than emitting an atomic that cannot hold it. */
export function rustAtomicElementOf(type: HirType | null): RustAtomicElement | null {
  const element = atomicElementOfType(type);
  if (element === null || element.kind !== "typeRef" || element.args.length !== 0) return null;
  if (element.name === "int") return "int";
  if (element.name === "bool") return "bool";
  return null;
}

/** True when a call is an atomic method: `c.load(...)`, `c.store(...)` or `c.fetch_add(...)`,
 *  whose callee is one of the three member names. The emitter checks the receiver's binding
 *  first, so a `.load` of a struct field is never mistaken for an atomic's. */
export function isAtomicMethodName(name: string): boolean {
  return RUST_ATOMIC_METHODS.includes(name);
}

/** True when the module uses an atomic, so the atomics block of the runtime shim is spliced into
 *  the emitted file: a type annotation naming `atomic`, or a member named after one of the three
 *  atomic methods. The scan is deliberately generous — an extra unused helper is legal Rust and
 *  the crate attribute already allows `dead_code`, while a missing one is a compile error — and
 *  it is a pure function of the module, so the emitted text stays deterministic. */
export function rustUsesAtomics(module: HirModule): boolean {
  let found = false;
  const visit = (node: HirNode): void => {
    if (found) return;
    switch (node.kind) {
      case "typeRef":
        if (node.name === ATOMIC_TYPE_NAME) found = true;
        break;
      case "member":
        if (isAtomicMethodName(node.name)) found = true;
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
