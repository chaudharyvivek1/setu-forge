/** Setu compiler — the Rust backend: the ownership and Arc mapping (WP-088).
 *
 * The Rust plan (BACK-006) maps the language's shared state to `Arc<Mutex<T>>`: "Emits enums,
 * traits, Result, and uses Arc<Mutex<T>> for Shared." This module is that mapping, in one place:
 * the form a `Shared[T]` takes, the form a borrow of a place takes, and the table that records
 * both in data form. It is the Rust counterpart of `src/backend/go/concurrency.ts` and
 * `src/backend/kotlin/concurrency.ts`, the way `src/backend/java/concurrency.ts` is Java's.
 *
 * ## What the HIR can carry today
 *
 * The HIR (`src/hir/hir.ts`) has no type information beyond the annotations as written, and no
 * node for a reference, a move or a lock. Two ownership signals do reach the emitter, because the
 * front end parses them as ordinary expressions and the ownership checker (PASS-012,
 * `src/ownership/check.ts`) reads the same two:
 *
 *   - `Shared.new(v)` — the constructor of LANG-081 ("Shared[T] is an atomically reference-counted
 *     value that may be sent between tasks"). The concurrency checker recognises exactly this
 *     call as producing a `Shared` value (`src/concurrency/check.ts`, the `Shared.new` rule).
 *   - the borrow operations `x.borrow()` / `x.borrow_mut()`, and their free-call forms
 *     `borrow(x)` / `borrow_mut(x)` — `BORROW_OPERATIONS` of the ownership checker. Grammar v0.1
 *     has no `&`, so a borrow is spelled as a call; this module maps the same two names to the
 *     Rust reference the borrow stands for.
 *
 * A *shared place* is a binding the emitter can see holds a `Shared` value: a parameter or a
 * `let` annotated `Shared[T]`, or a `let` whose initialiser is `Shared.new(...)`. That is the only
 * place the HIR names a shared value, and it is what the emitter keys the shared form on.
 *
 * Everything else the plan's ownership model lists is *not* in the HIR yet:
 *
 *   - there is no reference type in `grammar/setu.ebnf` (no `&`, no `&mut`, no `move` keyword);
 *   - there is no `spawn` node, so a value sent to another task never reaches the emitter — the
 *     `Send` half of "may be sent between tasks" is recorded in the table and not emitted;
 *   - there is no lock form in the surface syntax, so a write through a `Shared` value has no
 *     source spelling (the type checker rejects a plain write as E6006);
 *   - `defer` is reported E9102 by WP-087, so no `Drop` impl is generated.
 *
 * ## The mapping table
 *
 * `RUST_OWNERSHIP_MAPPING` is the table in data form: one entry per ownership construct, with the
 * Rust form it maps to (`null` when the HIR cannot express it yet) and the shim helpers that form
 * reaches for. `formatRustOwnershipTable()` renders the same table as markdown, and the emitter
 * writes it as a comment block at the top of a module that uses one of the constructs — the
 * emitted file then states why an `Arc<Mutex<V>>` is there. (The Go, Java and Kotlin tables are
 * source-level only; the Rust plan page names no emission site for its table, so this is the
 * backend's own choice and it is recorded in summary.md.)
 *
 * ## Why `Arc<Mutex<V>>` and `Rc<RefCell<V>>`
 *
 * A shared value is reference-counted, and there are two forms of that count:
 *
 *   - `arc` (the default, and the form the plan names): `V::Shared(std::sync::Arc<std::sync::Mutex<V>>)`
 *     — an atomically reference-counted handle around a mutex. It is the form for a value shared
 *     across tasks.
 *   - `rc` (option `shared: "rc"`): `V::Local(std::rc::Rc<std::cell::RefCell<V>>)` — the
 *     single-threaded count the rest of the shim already uses (`V::List`, `V::Record`,
 *     `V::Func` are all `Rc`-backed), for a value shared between closures in one thread.
 *
 * Both are *mutable* shared values: the mutex and the `RefCell` are the interior mutability that
 * lets a write go through a shared handle. The shim reads the value under the lock
 * (`setu_deref`) and every helper that reads a value looks through a shared handle first, so a
 * `Shared` behaves like the value it holds: `print(s)` shows the value, `s.x` reads a field,
 * `s == other` compares the values.
 *
 * The limit is honest and worth stating: the shim's `V` holds `Rc` in three variants, so `V` is
 * neither `Send` nor `Sync` and an `Arc<Mutex<V>>` is `Send` in form but not in fact. No emitted
 * program can reach that bound today (no `spawn` node exists, so nothing is sent to a thread); the
 * day the value model is typed, the bound is available without changing this mapping.
 *
 * ## The borrow
 *
 * A borrow maps to a Rust reference where it can. The erased value model passes every operand and
 * every argument as `&V`, so a borrow in an argument position is written as the Rust reference
 * `&x` to the owner's own value — no copy, and a function that returns its parameter returns a
 * reference to the caller's value. Where a borrow cannot be a reference — bound to a name, since
 * a binding is a `V` and not a lifetime — the emitter writes `setu_borrow(&x)`, which is a clone
 * of the handle (for a `Shared` value, an `Arc`/`Rc` clone: the same cell). A mutable borrow is
 * the same reference: the erased `V` mutates through its own interior mutability (`RefCell`), so
 * the emitted reference is `&V` and not `&mut V`.
 *
 * Plan: BACK-006 (Rust 1.80 backend), LANG-081 (shared state), PASS-012 (ownership and borrow
 * checker), WP-088.
 */

import { RUNTIME_VALUE_TYPE } from "./runtime.js";

/** The shim helper that builds a shared value in the Send form: `V::Shared(Arc<Mutex<V>>)`. */
export const SHARED_NEW_HELPER = "setu_shared_new";

/** The shim helper that builds a shared value in the single-threaded form: `V::Local(Rc<RefCell<V>>)`. */
export const SHARED_LOCAL_HELPER = "setu_shared_local";

/** The shim helper that reads the value a shared handle holds, under its lock. */
export const SHARED_READ_HELPER = "setu_deref";

/** The shim helper a borrow bound to a name takes: a clone of the handle. */
export const BORROW_HELPER = "setu_borrow";

/** The shim helper a mutable borrow bound to a name takes: a clone of the handle. */
export const BORROW_MUT_HELPER = "setu_borrow_mut";

/** The method a `Shared` value is constructed with: `Shared.new(v)` (LANG-081). */
export const SHARED_CONSTRUCTOR_OBJECT = "Shared";
export const SHARED_CONSTRUCTOR_METHOD = "new";

/** The two borrow operations the ownership checker reads (`BORROW_OPERATIONS` of
 *  `src/ownership/check.ts`): a shared borrow and a mutable borrow. */
export const BORROW_METHOD = "borrow";
export const BORROW_MUT_METHOD = "borrow_mut";

/** The Rust type of a shared value in the Send form: the form BACK-006 names for `Shared`. */
export const SHARED_ARC_TYPE = `std::sync::Arc<std::sync::Mutex<${RUNTIME_VALUE_TYPE}>>`;

/** The Rust type of a shared value in the single-threaded form. */
export const SHARED_RC_TYPE = `std::rc::Rc<std::cell::RefCell<${RUNTIME_VALUE_TYPE}>>`;

/** The two forms a shared value takes. `"arc"` is the default and the plan's form; `"rc"` is the
 *  single-threaded form for a value shared between closures of one thread. */
export type RustSharedForm = "arc" | "rc";

/** The variant of `V` that carries a shared value in each form. */
export function rustSharedVariant(form: RustSharedForm): string {
  return form === "arc" ? "Shared" : "Local";
}

/** The Rust type of a shared value in one form: `Arc<Mutex<V>>` or `Rc<RefCell<V>>`. */
export function rustSharedType(form: RustSharedForm): string {
  return form === "arc" ? SHARED_ARC_TYPE : SHARED_RC_TYPE;
}

/** The expression `Shared.new(v)` emits: `setu_shared_new(&v)` in the Send form,
 *  `setu_shared_local(&v)` in the single-threaded form. `value` is already a reference
 *  (`&expr`), as every argument of a shim helper is. */
export function rustSharedNew(value: string, form: RustSharedForm): string {
  return form === "arc" ? `${SHARED_NEW_HELPER}(${value})` : `${SHARED_LOCAL_HELPER}(${value})`;
}

/** The Rust reference a borrow of the place `place` is emitted as where a reference can be kept:
 *  `&place` for both a shared and a mutable borrow, because the erased `V` mutates through its
 *  own interior mutability, so a mutable borrow is `&V` and not `&mut V`. */
export function rustBorrowRef(place: string): string {
  return `&${place}`;
}

/** The expression a borrow bound to a name is emitted as: `setu_borrow(&place)` for a shared
 *  borrow, `setu_borrow_mut(&place)` for a mutable one. Both are a clone of the handle, because a
 *  binding in the erased model is a `V` and not a reference. */
export function rustBorrowValue(place: string, kind: "shared" | "mutable"): string {
  const helper = kind === "mutable" ? BORROW_MUT_HELPER : BORROW_HELPER;
  return `${helper}(&${place})`;
}

/** One row of the ownership mapping: a Setu ownership construct, the Rust form it maps to, and
 *  the shim helpers that form reaches for. */
export interface RustOwnershipMapping {
  /** The Setu construct, as LANG-081 and PASS-012 name it. */
  readonly construct: string;
  /** The Rust form, or `null` when no HIR node carries the construct yet. */
  readonly emitted: string | null;
  /** The shim helpers the Rust form calls. */
  readonly helpers: readonly string[];
  /** What a reader of the emitted file should know about the mapping. */
  readonly note: string;
}

/** The ownership and Arc mapping of the Rust backend, in the order of the language's own
 *  ownership model: a value, a move, a shared value, its forms, a borrow, and what the HIR cannot
 *  express yet. A `null` `emitted` is a construct the HIR cannot express today, not one the target
 *  lacks: the row is recorded so the node that lands later has one place to read. */
export const RUST_OWNERSHIP_MAPPING: readonly RustOwnershipMapping[] = [
  {
    construct: "owned value",
    emitted: `let x: ${RUNTIME_VALUE_TYPE} = ...`,
    helpers: [],
    note: "every helper takes its operands by reference (&V), so no Setu expression moves a binding; a V is an Rc-backed handle",
  },
  {
    construct: "move",
    emitted: "let y = x.clone();",
    helpers: [],
    note: "a move of an Rc-backed handle is a clone of the handle: the value is shared, and PASS-012 rejects a use after the move",
  },
  {
    construct: "shared value (Send, across tasks)",
    emitted: `V::Shared(${SHARED_ARC_TYPE})`,
    helpers: [SHARED_NEW_HELPER],
    note: "the form BACK-006 names for Shared: an atomically reference-counted handle around a mutex, built by setu_shared_new",
  },
  {
    construct: "shared value (single-threaded)",
    emitted: `V::Local(${SHARED_RC_TYPE})`,
    helpers: [SHARED_LOCAL_HELPER],
    note: "the shared: \"rc\" option: the non-atomic count the rest of the shim uses, for a value shared between closures of one thread",
  },
  {
    construct: "mutable shared value",
    emitted: `${SHARED_ARC_TYPE} / ${SHARED_RC_TYPE}`,
    helpers: [SHARED_NEW_HELPER, SHARED_READ_HELPER],
    note: "the mutex (or the RefCell's runtime borrow flag) is the interior mutability a write goes through; setu_deref reads the value under the lock",
  },
  {
    construct: "shared read",
    emitted: `${SHARED_READ_HELPER}(&s)`,
    helpers: [SHARED_READ_HELPER],
    note: "a Shared behaves like the value it holds: setu_show, setu_eq, setu_field, setu_index, setu_iter, setu_truthy and setu_type_name look through the handle first",
  },
  {
    construct: "shared write",
    emitted: null,
    helpers: [],
    note: "no HIR node: the surface syntax has no lock form, and a plain write to a Shared is E6006 in the type checker, so no write is emitted",
  },
  {
    construct: "borrow (x.borrow())",
    emitted: "&x",
    helpers: [BORROW_HELPER],
    note: "a Rust reference to the owner's own value at a call argument (no copy); bound to a name it is setu_borrow(&x), a clone of the handle, because a binding is a V and not a lifetime",
  },
  {
    construct: "mutable borrow (x.borrow_mut())",
    emitted: "&x",
    helpers: [BORROW_MUT_HELPER],
    note: "the erased V mutates through its own interior mutability, so the reference is &V and not &mut V; bound to a name it is setu_borrow_mut(&x)",
  },
  {
    construct: "shared value sent to a task",
    emitted: null,
    helpers: [],
    note: "no HIR node: grammar/setu.ebnf has spawnExpr but the parser and the HIR carry no spawn, so nothing is sent across a task boundary yet",
  },
  {
    construct: "drop (defer)",
    emitted: null,
    helpers: [],
    note: "WP-087 reports defer as E9102, so no Drop impl is generated; the value is dropped with its last Rc/Arc handle",
  },
];

/** The markdown header of the table: one line per column. */
export const RUST_OWNERSHIP_TABLE_HEADER: readonly string[] = [
  "| Setu construct | Rust form | shim helpers |",
  "| --- | --- | --- |",
];

/** The mapping table as markdown lines: a header and one row per construct. `null` (a construct
 *  the HIR cannot express yet) is written `not emitted yet`. The emitter writes these lines as a
 *  comment block; a document or a test reads the same lines. */
export function formatRustOwnershipTable(): string[] {
  const lines = [...RUST_OWNERSHIP_TABLE_HEADER];
  for (const row of RUST_OWNERSHIP_MAPPING) {
    const form = row.emitted === null ? "not emitted yet" : `\`${row.emitted}\``;
    const helpers = row.helpers.length === 0 ? "-" : row.helpers.map((name) => `\`${name}\``).join(", ");
    lines.push(`| ${row.construct} | ${form} | ${helpers} |`);
  }
  return lines;
}

/** The mapping table as the comment block the emitter writes at the top of a module that uses an
 *  ownership construct: the heading, the markdown table, and one note line per construct. */
export function rustOwnershipCommentLines(): string[] {
  const lines = ["// ---- Setu ownership and Arc mapping (WP-088, src/backend/rust/ownership.ts) ----"];
  for (const line of formatRustOwnershipTable()) lines.push(`// ${line}`);
  for (const row of RUST_OWNERSHIP_MAPPING) lines.push(`// ${row.construct}: ${row.note}`);
  return lines;
}
