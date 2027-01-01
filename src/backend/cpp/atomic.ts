/** Setu compiler — the C++ backend: the `atomic[T]` / `memory_order` mapping (WP-5.4.3).
 *
 * The language reference (`docs/setu-plan/01-language/reference/atomic.md`, LANG-077) gives Setu
 * one atomic type, `atomic[T]`, with three operations — `load()`, `store(v)` and `fetch_add(n)` —
 * and WP-5.4.2 added the optional `memory_order` argument (`relaxed`, `acquire_release`,
 * `seq_cst`, the last being the default). This module is the backend half for the C++20 target:
 * the form each of those takes, the `setu_rt` helper it reaches for, and the table that records
 * both in data form. It is the counterpart of `src/backend/cpp/concurrency.ts`.
 *
 * ## The mapping
 *
 * Unlike the Rust target, this backend is typed, so an `atomic[int]` binding is a real
 * `std::atomic<std::int64_t>` — the C++ standard library's own atomic, not a shim class:
 *
 *   let c: atomic[int] = 0   ->  std::atomic<std::int64_t> c = setu_rt::atomic_new<std::int64_t>(...)
 *   c.load(o)                ->  setu_rt::atomic_load(c, std::memory_order_seq_cst)
 *   c.store(v, o)            ->  setu_rt::atomic_store(c, std::int64_t(5), std::memory_order_relaxed)
 *   c.fetch_add(n, o)        ->  setu_rt::atomic_fetch_add(c, std::int64_t(1), std::memory_order_acq_rel)
 *
 * The binding is written without `const`, although a Setu `let` is: `std::atomic`'s `store` and
 * `fetch_add` are non-const members, and an atomic is mutated through its handle. (The concurrency
 * shim makes its state `mutable` instead; `std::atomic` cannot be wrapped that way without losing
 * the type the brief names.)
 *
 * `fetch_add` yields the **old** value (02-compiler/ir/atomic_rmw.md), which is what
 * `std::atomic::fetch_add` returns; `load` yields the element and `store` yields `void`, the
 * target's unit.
 *
 * ## The orderings
 *
 * The three Setu orderings map onto C++'s `std::memory_order`, which has exactly the same three:
 * `relaxed` -> `std::memory_order_relaxed`, `acquire_release` -> `std::memory_order_acq_rel`,
 * `seq_cst` -> `std::memory_order_seq_cst`. The Rust mapping in `src/backend/rust/atomic.ts`
 * carries the same three names, so the two targets give the same guarantee for the same source —
 * the branch mission of WP-5.4. The default, when the source writes no ordering, is sequentially
 * consistent.
 *
 * ## What the target cannot express
 *
 * An ordering the source computes rather than names (`memory_order.<name>` is the only form this
 * mapping reads) is reported **E9302** naming the C++ target — the backend's existing code — and
 * emitted as sequentially consistent, the documented default. `fetch_add` on `atomic[bool]` is
 * reported the same way: `std::atomic<bool>` has no `fetch_add`. An atomic function parameter is
 * reported E9302 and emitted as `auto`, because `std::atomic` is neither copyable nor movable and
 * a parameter is taken by value here.
 *
 * Plan: LANG-077 (atomic), STD-042 (std.sync), IR-075 (atomic_rmw), BACK-008 (C++20), WP-5.4.3.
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
export const CPP_ATOMIC_METHODS: readonly string[] = [
  ATOMIC_LOAD_METHOD,
  ATOMIC_STORE_METHOD,
  ATOMIC_FETCH_ADD_METHOD,
];

/** The three orderings the `memory_order` namespace names (WP-5.4.2). */
export const MEMORY_ORDER_NAMES: readonly MemoryOrder[] = ["relaxed", "acquire_release", "seq_cst"];

/** The ordering a call with no `memory_order` argument has: sequentially consistent. */
export const DEFAULT_MEMORY_ORDER: MemoryOrder = "seq_cst";

/** One of the three Setu memory orderings. */
export type MemoryOrder = "relaxed" | "acquire_release" | "seq_cst";

/** The C++ standard library's atomic template: `std::atomic<int64_t>` is the type a Setu
 *  `atomic[int]` is. The name is the one the brief asks for (`std::atomic`). */
export const CPP_ATOMIC_CLASS = "std::atomic";

/** The Setu ordering -> the C++ `std::memory_order` enumerator. Total: every one of the three
 *  Setu orderings has a C++ ordering with the same guarantee, and the Rust mapping carries the
 *  same three (the branch mission of WP-5.4). */
export const CPP_MEMORY_ORDER: Readonly<Record<MemoryOrder, string>> = {
  relaxed: "std::memory_order_relaxed",
  acquire_release: "std::memory_order_acq_rel",
  seq_cst: "std::memory_order_seq_cst",
};

/** The Setu method name -> the `std::atomic` method it is. The names coincide; the mapping is
 *  recorded so a reader of the emitted file can see that they do. */
export const CPP_ATOMIC_METHOD_NAMES: Readonly<Record<string, string>> = {
  load: "load",
  store: "store",
  fetch_add: "fetch_add",
};

/** The `setu_rt` helper `let c: atomic[int] = 0` reaches for. */
export const CPP_ATOMIC_NEW_HELPER = "setu_rt::atomic_new";
export const CPP_ATOMIC_LOAD_HELPER = "setu_rt::atomic_load";
export const CPP_ATOMIC_STORE_HELPER = "setu_rt::atomic_store";
export const CPP_ATOMIC_FETCH_ADD_HELPER = "setu_rt::atomic_fetch_add";

/** One row of the atomic mapping: a Setu construct, the C++ form it maps to, and the `setu_rt`
 *  helpers that form reaches for. */
export interface CppAtomicMapping {
  /** The Setu construct, as the reference and the fixtures name it. */
  readonly construct: string;
  /** The C++ form, or `null` when the target cannot express the construct. */
  readonly emitted: string | null;
  /** The `setu_rt` helpers the C++ form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The atomic mapping of the C++ backend, in the order of the `atomic[T]` surface: the binding,
 *  then load, store and fetch_add, then the orderings. */
export const CPP_ATOMIC_MAPPING: readonly CppAtomicMapping[] = [
  {
    construct: "let c: atomic[int] = 0",
    emitted: cppAtomicNew("std::int64_t", "std::int64_t(0)"),
    helpers: [CPP_ATOMIC_NEW_HELPER],
    note:
      "a std::atomic<std::int64_t>, built by the setu_rt::atomic_new template. The binding is written without const although a Setu let is one: store and fetch_add are non-const members of std::atomic",
  },
  {
    construct: "c.load(order)",
    emitted: cppAtomicLoad("c", "seq_cst"),
    helpers: [CPP_ATOMIC_LOAD_HELPER],
    note:
      "std::atomic::load with the std::memory_order the source named. The setu_rt helper is overloaded on the element type, so atomic[bool] reads a bool. With no ordering argument the call is std::memory_order_seq_cst, the documented default",
  },
  {
    construct: "c.store(v, order)",
    emitted: cppAtomicStore("c", "std::int64_t(5)", "relaxed"),
    helpers: [CPP_ATOMIC_STORE_HELPER],
    note:
      "std::atomic::store with the std::memory_order the source named; the result is void, the target's unit, so store() -> unit is a statement",
  },
  {
    construct: "c.fetch_add(n, order)",
    emitted: cppAtomicFetchAdd("c", "std::int64_t(1)", "acquire_release"),
    helpers: [CPP_ATOMIC_FETCH_ADD_HELPER],
    note:
      "std::atomic::fetch_add, which yields the old value — the 'Atomic add returning the old value' of 02-compiler/ir/atomic_rmw.md. fetch_add on atomic[bool] is reported E9302: std::atomic<bool> has no fetch_add",
  },
  {
    construct: "memory_order.relaxed",
    emitted: CPP_MEMORY_ORDER.relaxed,
    helpers: [],
    note: "no ordering constraints: only the atomicity of the operation is guaranteed",
  },
  {
    construct: "memory_order.acquire_release",
    emitted: CPP_MEMORY_ORDER.acquire_release,
    helpers: [],
    note:
      "std::memory_order_acq_rel: acquire on a load, release on a store, both on a read-modify-write — the same three roles Rust's Ordering::AcqRel has",
  },
  {
    construct: "memory_order.seq_cst",
    emitted: CPP_MEMORY_ORDER.seq_cst,
    helpers: [],
    note: "the default ordering of atomic.md, and the one a call with no argument gets",
  },
  {
    construct: "atomic[T] function parameter",
    emitted: null,
    helpers: [],
    note:
      "reported E9302 naming the C++ target and emitted as auto: std::atomic is neither copyable nor movable, and this emitter takes a parameter by value. A module-level atomic binding is the form this package maps",
  },
  {
    construct: "atomic element other than int or bool",
    emitted: null,
    helpers: [],
    note:
      "reported E9302 naming the C++ target: std::atomic<T> needs a trivially copyable T, and the shim's helpers are overloaded for std::int64_t and bool only",
  },
];

/** The C++ type of an atomic of `elem`: `std::atomic<std::int64_t>`. */
export function cppAtomicType(elem: string): string {
  return `${CPP_ATOMIC_CLASS}<${elem}>`;
}

/** The C++ form of `let c: atomic[int] = 0`: the `setu_rt::atomic_new` template with the element
 *  type as its template argument. */
export function cppAtomicNew(elem: string, value: string): string {
  return `${CPP_ATOMIC_NEW_HELPER}<${elem}>(${value})`;
}

/** The C++ form of `c.load(order)`. */
export function cppAtomicLoad(place: string, order: MemoryOrder = DEFAULT_MEMORY_ORDER): string {
  return `${CPP_ATOMIC_LOAD_HELPER}(${place}, ${CPP_MEMORY_ORDER[order]})`;
}

/** The C++ form of `c.store(v, order)`. */
export function cppAtomicStore(
  place: string,
  value: string,
  order: MemoryOrder = DEFAULT_MEMORY_ORDER,
): string {
  return `${CPP_ATOMIC_STORE_HELPER}(${place}, ${value}, ${CPP_MEMORY_ORDER[order]})`;
}

/** The C++ form of `c.fetch_add(n, order)`: the old value. */
export function cppAtomicFetchAdd(
  place: string,
  value: string,
  order: MemoryOrder = DEFAULT_MEMORY_ORDER,
): string {
  return `${CPP_ATOMIC_FETCH_ADD_HELPER}(${place}, ${value}, ${CPP_MEMORY_ORDER[order]})`;
}

/** The ordering a `memory_order.<name>` expression names, or `null` when the expression is not
 *  one of the three. */
export function cppMemoryOrderOf(node: HirExpr): MemoryOrder | null {
  if (node.kind !== "member") return null;
  if (node.object.kind !== "ident" || node.object.name !== MEMORY_ORDER_NAMESPACE) return null;
  return MEMORY_ORDER_NAMES.find((order) => order === node.name) ?? null;
}

/** The C++ ordering text of an optional `memory_order` argument, or `null` when the argument is
 *  present and is not one of the three. An absent argument is the default. */
export function cppOrderingText(arg: HirArg | undefined): string | null {
  if (arg === undefined) return CPP_MEMORY_ORDER[DEFAULT_MEMORY_ORDER];
  const order = cppMemoryOrderOf(arg.value);
  return order === null ? null : CPP_MEMORY_ORDER[order];
}

/** The element type of an `atomic[T]` annotation, or `null` when the type is not an atomic. */
export function atomicElementOfType(type: HirType | null): HirType | null {
  if (type === null || type.kind !== "typeRef") return null;
  if (type.name !== ATOMIC_TYPE_NAME) return null;
  if (type.args.length !== 1) return null;
  return type.args[0] ?? null;
}

/** True when a member name is one of the atomic methods this backend maps. */
export function isAtomicMethodName(name: string): boolean {
  return CPP_ATOMIC_METHODS.includes(name);
}

/** True when the module uses an atomic, so the atomics block of the shim — and the `<atomic>`
 *  header it needs — is spliced into the emitted file: a type annotation naming `atomic`, or a
 *  member named after one of the three atomic methods. Generous, pure, and therefore
 *  deterministic, exactly as `cppUsesSync` is. */
export function cppUsesAtomics(module: HirModule): boolean {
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
