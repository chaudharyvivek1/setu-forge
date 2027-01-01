/** Setu compiler — the Rust 1.80 backend: expressions, statements and declarations (WP-087).
 *
 * `emitRustModule(hir)` lowers one HIR module to Rust source text. The input is the same
 * `HirModule` the JavaScript backend (`src/backend/js/emit.ts`), the Python backend
 * (`src/backend/py/emit.ts`), the Java backend (`src/backend/java/emit.ts`) and the Go backend
 * (`src/backend/go/emit.ts`) take from `src/hir/lower.ts`. The set of constructs is the one those
 * backends emit today — literals, identifiers, binary and unary operators, calls, member access
 * and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks, `let`/`const`,
 * `return`, function declarations, closures (a Setu lambda), the pipe operator, string literals
 * and the Option/Result constructors and accessors of the runtime shim — plus the three the plan
 * gives this target first (BACK-006, "Emits enums, traits, Result"): a struct declaration, an
 * enum declaration and a `match` expression. Traits, impls, agents, tasks, `defer`, `guard`,
 * `throw`, `try` and an `async fn` are reported with a stable E91xx diagnostic.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR is
 * the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`; the mapping below is the table the backend IR lowers
 * into.
 *
 * ## Determinism
 *
 * The emitter holds no state outside one instance, reads no clock, no environment and no
 * filesystem, and iterates only arrays in their given order. The same HIR module always yields
 * byte-identical text (the acceptance test asserts it by emitting twice and comparing).
 *
 * ## The value model: everything is `V`
 *
 * Rust is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`). WP-087
 * therefore erases every Setu value to one Rust enum, `V`, declared by the runtime shim
 * (`src/backend/rust/runtime.ts`), and lowers every operator to a helper of that shim which
 * dispatches on the variant of its operands. Every Setu binding is `let x = ...` of a `V`, every
 * Setu function is `pub fn f(a: &V, b: &V) -> V`, and every helper takes its operands by reference
 * (`&V`), so no Setu expression ever moves a binding: `a + b` is `setu_add(&a, &b)` and both
 * bindings are still usable afterwards. Typed emission — a Rust `i64` per Setu `int`, a Rust
 * struct field per Setu field — is the package that maps Setu types, and it replaces this erasure
 * rather than adding to it.
 *
 * A lambda is `V::Func(std::rc::Rc<dyn Fn(&[&V]) -> V>)`: a closure taking its arguments as a
 * slice of references. A call through a value is the shim's `setu_call(&callee, &[&a, &b])`, and
 * a call of a function this module declares is a direct Rust call `f(&a, &b)`.
 *
 * ## Ownership and shared values (WP-088)
 *
 * The mapping table is `src/backend/rust/ownership.ts`. Two ownership signals reach the emitter,
 * because the front end parses them as ordinary expressions and the ownership checker (PASS-012)
 * reads the same two:
 *
 *   - `Shared.new(v)` is `setu_shared_new(&v)` — a `V::Shared(std::sync::Arc<std::sync::Mutex<V>>)`,
 *     the `Arc<Mutex<T>>` BACK-006 names for `Shared` (LANG-081). With option `shared: "rc"` it is
 *     `setu_shared_local(&v)`, the single-threaded `V::Local(std::rc::Rc<std::cell::RefCell<V>>)`.
 *     A `Shared` behaves like the value it holds: the shim's `setu_show`, `setu_eq`, `setu_field`,
 *     `setu_index`, `setu_iter`, `setu_truthy` and `setu_type_name` look through the handle
 *     (`setu_deref`, which takes the lock) first;
 *   - the borrow operations `x.borrow()` / `x.borrow_mut()` and their free-call forms `borrow(x)` /
 *     `borrow_mut(x)` are the borrows the ownership checker records. In an argument position a
 *     borrow is the Rust reference `&x` to the owner's own value — no copy, and a function that
 *     returns its parameter returns a reference to the caller's value. Bound to a name it is
 *     `setu_borrow(&x)` / `setu_borrow_mut(&x)`, a clone of the handle, because a binding in the
 *     erased model is a `V` and not a lifetime. A mutable borrow is the same `&x`: the erased `V`
 *     mutates through its own interior mutability, so the reference is `&V` and not `&mut V`.
 *
 * A *shared place* is a binding the emitter can see holds a `Shared` value — a parameter or a `let`
 * annotated `Shared[T]`, or a `let` whose initialiser is `Shared.new(...)`. It is tracked per
 * scope so the module that uses one carries the mapping table as a comment block at the top of the
 * emitted file, and the same table is exported as `RUST_OWNERSHIP_MAPPING`.
 *
 * The option `ownership: false` turns the mapping off and leaves `Shared.new` and the borrows to
 * the WP-087 E9104 report, so the WP-087 text is preserved byte for byte for a module that uses
 * them.
 *
 * ## Concurrency (WP-5.1.4)
 *
 * The std.sync mapping is `src/backend/rust/concurrency.ts`. The front end parses the std.sync
 * operations as ordinary member calls (there is no `spawn` node: the parser rejects the keyword,
 * E2001), so the emitter dispatches on those names over the places it can see hold one of the
 * three values — a `let m = Mutex.new(v)` binds a mutex, `channel[T](capacity: n)` a channel and
 * `Thread.spawn(f)` a thread handle, and a type annotation says the same for a parameter:
 *
 *   - `Mutex.new(v)` is the shim's `setu_mutex_new` — the existing `V::Shared(Arc<Mutex<V>>)`,
 *     the `Arc<Mutex<T>>` BACK-006 names for `Shared`, so no new `V` variant is added;
 *   - `m.with(f)` is `setu_mutex_with` (take the lock, apply `f`, store the result) and
 *     `m.value` is `setu_mutex_value` (the value read under the lock);
 *   - `Thread.spawn(f)` is `setu_thread_spawn` and `t.join()` is `setu_thread_join`;
 *   - `channel[T](capacity: n)` is `setu_channel_new`, and `c.send(v)` / `c.recv()` /
 *     `c.close()` are `setu_channel_send` / `setu_channel_recv` / `setu_channel_close`.
 *
 * The helpers live in `RUST_CONCURRENCY_SOURCE`, spliced into the shim by
 * `runtimeLines({ concurrency: true })` only when the module uses a std.sync construct
 * (`rustUsesSync`), so a module that uses none emits byte-identical text to what WP-087 emitted.
 *
 * **The `Send` limit.** The erased value `V` holds `Rc` (in `List`, `Record`, `Func` and
 * `Struct`), so `V` is neither `Send` nor `Sync` and a Setu closure — a `V::Func` over `Rc` —
 * cannot cross a `std::thread` boundary. `Thread.spawn` therefore takes a *module-level function
 * item* `fn() -> V`, which is `Send`; a closure, or a function that takes parameters, is reported
 * E9102 (the backend's existing code) and emitted as the shim's `setu_unsupported`, never as code
 * that cannot compile. The same limit is why a thread handle and a channel are a `V::Int` index
 * into a shim-side table rather than a handle inside the `V`.
 *
 * ## What is emitted
 *
 *   - the header comment, then the crate attribute `#![allow(...)]` for the lints the erased
 *     shape would otherwise raise (`dead_code`, `unused_variables`, `unused_mut`, `unused_parens`,
 *     `unreachable_code`, `non_snake_case`, `unused_imports`);
 *   - the runtime shim (`src/backend/rust/runtime.ts`) in the same file, so `rustc module.rs`
 *     compiles the module on its own — no second file, no `Cargo.toml`, no crate to resolve. With
 *     option `runtime: "none"` the shim is left out and the file carries
 *     `use crate::setu_runtime::*;` instead, for a caller that compiles `RUST_RUNTIME_SOURCE` as
 *     the module `setu_runtime` of its own crate;
 *   - every function declaration as `pub fn` (a Setu `pub fn`) or `fn` (a plain one), one `&V`
 *     parameter per Setu parameter and `V` as the result. Types, generics and effect annotations
 *     are erased. The body's value expression is the function's tail expression, and a body that
 *     does not already end in a `return` gets `V::None` as its tail, so the emitted function
 *     always type-checks;
 *   - every module-level `const` as a `pub fn` of no arguments returning the value, because a
 *     Rust `const` or `static` cannot hold an `Rc` value the shim builds at run time; a reference
 *     to the name is a call of that function, so a module-level constant holding a list or a
 *     record is built afresh at each reference;
 *   - a struct declaration as a Rust struct with one `pub` field per Setu field, typed `V`, and
 *     an enum declaration as a Rust enum with one variant per Setu variant, each payload slot
 *     typed `V`. Generics are erased: a Setu `struct Box[T]` is a Rust `struct Box` with no
 *     parameter, because a type parameter no field mentions is a Rust error. A *value* of one is
 *     the shim's tag, because the value model is erased and the HIR has no struct-literal node:
 *     `Colour.Red` is `setu_enum_of("Colour", "Red", &[])` and `Shape.Circle(1.5)` is
 *     `setu_enum_of("Shape", "Circle", &[&V::Float(1.5)])`;
 *   - `type Name = T` as `pub type Name = V;` (types are erased, so the alias names `V`);
 *   - the module initialiser (the top-level statements) as the body of `fn main()`, last, so it
 *     can call what is declared above it;
 *   - `let`/`let mut` as `let name = init;` / `let mut name = init;`; a `let` with no initialiser
 *     as `let name = V::None;`. Immutability is the compiler's business: a Setu `let` that is
 *     later assigned is a Setu type error and a Rust compile error alike, and a Setu parameter is
 *     a `&V`, which Rust will not assign to;
 *   - `if`/`else if`/`else`, `while` as `while setu_truthy(&cond) { }`, `for name in iterable` as
 *     `for name in setu_iter(&iterable) { }` (a wildcard pattern as `for _ in ...`), a nested block
 *     as a Rust block, `return` as `return value;` or `return V::None;`;
 *   - a closure (a Setu lambda) as `V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V { ... }))`
 *     with one `let name = setu_arg(setu_args, i);` per parameter;
 *   - an `if` expression as Rust's own `if ... { } else { }`, each branch ending in its value, so
 *     no closure is needed and the branches stay lazy;
 *   - a `match` expression as a Rust `match` on the subject bound as `&V` in a block of its own,
 *     with one arm per Setu arm: a literal, enum, struct or or-pattern becomes a guard on the
 *     shim's `setu_eq`, `setu_is_variant`, `setu_is_struct`, `setu_field` and their `&&`/`||`, an
 *     `identPat` becomes an irrefutable arm whose body binds the name, and a trailing
 *     `_ => V::None` makes the Rust `match` exhaustive when the last Setu arm is not a wildcard;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as `V::Bool(true)`/`V::Bool(false)`; `none` and a bare `None` as `V::None`; an
 *     int literal as `V::Int(42)`, a float as `V::Float(1.5)`; a string literal re-encoded as a
 *     Rust string literal inside `V::Text(...to_string())`, so the value is the same whatever
 *     escapes the source used; a triple-quoted string as a `V::Text` of its decoded content; a raw
 *     string as the string its raw escapes decode to; a char literal as a one-character text; a
 *     byte literal as its numeric value;
 *   - every operator as a runtime helper: `+ - * / %` as `setu_add/setu_sub/setu_mul/setu_div/
 *     setu_mod`, `< <= > >=` as `setu_lt/setu_le/setu_gt/setu_ge`, `==`/`!=` as `setu_eq(a, b)` /
 *     `!setu_eq(a, b)` because Setu equality is structural, `!` as `!setu_truthy(x)`, unary `-`/`+`
 *     as `setu_neg`/`setu_pos`, `and`/`or` as `setu_truthy(a) && setu_truthy(b)` /
 *     `setu_truthy(a) || setu_truthy(b)` (Rust's `&&` and `||` short-circuit, so the right operand
 *     is still evaluated lazily), and `a ?? b` as `setu_unwrap_or(&a, &b)`, the default of an
 *     absent Option;
 *   - a condition is a Rust `bool`: a comparison or a negation is emitted as the shim's boolean
 *     helper (`setu_lt`, `!setu_truthy`, ...), and any other expression is wrapped in
 *     `setu_truthy`, because Rust's `if` needs a `bool` and the erased value is a `V`;
 *   - `x[i]` as the bounds-checked `setu_index(&x, &i)`, `x[i] = v` as `let _ = setu_index_set(&x,
 *     &i, &v);`, and `p.x` / `p.x = v` as `setu_field(&p, "x")` / `let _ = setu_field_set(&p,
 *     "x", &v);`;
 *   - `Some`/`Ok`/`Err` as `setu_some`/`setu_ok`/`setu_err`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes `setu_unwrap_or(&x, &V::Int(0))`);
 *   - `print(x)` as `setu_print(&[&x])`, which writes the Setu printable form;
 *   - an expression statement as `let _ = expr;` (the arguments are still evaluated), except a
 *     `print` call, which returns nothing and stands alone;
 *   - a Setu name that is a Rust keyword, a Rust predeclared type or macro name, `main` or a name
 *     the runtime shim uses is emitted with one trailing underscore (`fn` -> `fn_`, `setu_add` ->
 *     `setu_add_`), at every use: a declaration, a reference, a parameter, a `for` binding and a
 *     struct field. The rule is applied consistently, so the rename never changes what a program
 *     means.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Rust and reported with a stable
 * E91xx diagnostic, so the caller can see that the output is incomplete. E91xx is the block the
 * Rust backend owns: the JavaScript backend holds E8901-E8911, the TypeScript backend
 * E8951-E8961, the Python backend E8971-E8975, the Java backend E8981-E8987 and the Go backend
 * E8991-E8997, and no other module in the compiler uses a code in E9101-E9107.
 *
 *   E9101  a declaration this package does not emit (trait, impl, agent, task)
 *   E9102  an expression or statement this package does not emit (`defer`, `guard`, `throw`,
 *          `try`, an `async fn`, an assignment used as an expression, a compound assignment to an
 *          index or a field, a for-loop pattern other than a name or `_`, a pipe whose right side
 *          is not callable, a byte literal the emitter cannot read, an assignment to a mutex
 *          value, and a `Thread.spawn` whose body is not a module function of no parameters —
 *          a Setu closure is `Rc`-based and so not `Send`)
 *   E9103  an operator with no Rust mapping
 *   E9104  a call target with no Rust form: the callee is not a function this module declares, a
 *          lambda binding, a runtime helper or a builtin the backend maps. The call is still
 *          emitted as `setu_unsupported(...)`, so the arguments are evaluated and the failure is a
 *          panic at the point of the call rather than a Rust compile error somewhere else
 *   E9105  a pattern with no Rust form: a tuple pattern, a list pattern or a guarded pattern
 *          (`inner if guard`). Literal, enum, struct, or-, at- and name patterns are emitted
 *   E9106  an import emitted without a module binding (the standard library is not mapped to Rust
 *          modules yet; the import is kept as a comment)
 *   E9107  a named call argument (Rust has no named arguments; the value is emitted in positional
 *          order, the name is dropped)
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - **No Rust toolchain has run on this text.** The sandbox this package was written in has no
 *     `rustc` and `static.rust-lang.org` is not on its egress allowlist, so the acceptance test
 *     checks the emitted source structurally — balanced delimiters, a `fn main`, every `setu_*`
 *     helper the code names is one the shim defines, no line the emitter's own grammar cannot
 *     produce — and never compiles it. Whether `rustc` accepts the shim as written is unverified
 *     and is the first thing the follow-up package with a toolchain must check;
 *   - everything is `V`, so no Rust type is checked at compile time: a Setu type error surfaces as
 *     a panic from a helper (`setu: ...`), not as a Rust compile error. Typed emission arrives
 *     with the package that maps Setu types;
 *   - a `V` value is `Rc`-shared and single threaded: a list, a record and a struct's fields sit
 *     behind `Rc<RefCell<...>>`, so the shim is not `Send` and BACK-006's `Arc<Mutex<T>>` for a
 *     shared value is not emitted;
 *   - a lambda is `move` and `'static`: it takes ownership of every local it captures, so a
 *     lambda that captures a binding the surrounding function still uses afterwards may not
 *     compile. A lambda that captures nothing (the common case, and every fixture here) is
 *     unaffected;
 *   - a struct or an enum declaration is a Rust type, but a *value* of one is a `V::Struct` or a
 *     `V::Enum` tag, because the value model is erased and the HIR has no struct-literal or
 *     enum-variant construction node yet. `match` reads those tags through the shim
 *     (`setu_is_variant`, `setu_is_struct`, `setu_field`), so a declared type and a value of it
 *     are related by name and not by Rust's type system;
 *   - a module-level `const` is a `pub fn` of no arguments, so a constant holding a list or a
 *     record is built afresh at each reference rather than shared;
 *   - `/` on two ints is integer division (as in Go and Rust, unlike the JavaScript and Python
 *     backends); `%` is defined for ints only;
 *   - an out-of-range index is a panic from `setu_index` naming the index and the length, not a
 *     Rust panic from the slice;
 *   - a `match` arm with an `identPat` is an irrefutable Rust arm, so a Setu match that puts one
 *     before another arm is a Rust `unreachable_patterns` warning: the Setu exhaustiveness
 *     checker rejects such a match before code generation, so the emitter does not guard it. An
 *     arm binds its name from a `&V`, so the bound value is a clone (`setu_value.clone()`), not
 *     a reference into the subject;
 *   - an `if` statement is emitted as a Rust `if` expression statement, and a branch whose block
 *     has a value discards it with `let _ = ...`, so a value an `if` statement computes is
 *     evaluated and dropped;
 *   - two `let`s of one name in one Rust block are a Rust redeclaration: Setu allows a shadowing
 *     `let` in the same block and Rust allows it too (the second shadows the first), but the
 *     emitted `let mut` of the second is a new binding, so a mutation through the first name
 *     after the shadow does not compile;
 *   - the crate attribute `#![allow(...)]` makes the emitted file a crate root: a caller that
 *     includes it as a module has to drop that line;
 *   - `match` on a text or a number is a chain of guards rather than Rust's own literal patterns,
 *     because the subject is a `V` and not a Rust `i64` or `String`: the emitted `match` is
 *     exhaustive at run time (the trailing `_ => V::None`) but no Rust exhaustiveness check sees
 *     the Setu variants;
 *   - a Setu `None` and a Setu `none` are the same `V::None`, and `V::Null` is a value only the
 *     shim writes: the emitter uses `V::None` for an absent Option and for the tail of a body
 *     with no value, and the shim's `setu_arg` yields `V::Null` for an argument a caller did not
 *     pass;
 *   - the shim's `setu_struct_new` and `setu_enum_new` are the API a later package's
 *     struct-literal and variant nodes will call; no Setu source reaches them today.
 *
 * Plan: BACK-006 (Rust 1.80 backend), PASS-036 (code emitter), WP-087.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";
import type { LiteralKind } from "../../frontend/ast.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirEnum,
  HirExpr,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLetStmt,
  HirLiteral,
  HirMatchExpr,
  HirMatchArm,
  HirMember,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import {
  RUNTIME_FN_TYPE,
  RUNTIME_IMPORT_LINE,
  RUNTIME_NONE,
  RUNTIME_PREFIX,
  RUNTIME_VALUE_TYPE,
  runtimeLines,
} from "./runtime.js";
import {
  RUST_BACKEND_DIAGNOSTIC_RECORDS,
  type RustBackendDiagnosticCode,
} from "./diagnostics.js";
import {
  CHANNEL_CAPACITY_ARG,
  CHANNEL_CLOSE_METHOD,
  CHANNEL_RECV_METHOD,
  CHANNEL_SEND_METHOD,
  CHANNEL_TYPE_NAME,
  MUTEX_VALUE_MEMBER,
  MUTEX_WITH_METHOD,
  THREAD_JOIN_METHOD,
  THREAD_OBJECT,
  THREAD_SPAWN_METHOD,
  isChannelCtor,
  rustChannelClose,
  rustChannelNew,
  rustChannelRecv,
  rustChannelSend,
  rustMutexNew,
  rustMutexValue,
  rustMutexWith,
  rustSyncCtorKind,
  rustSyncKindOfType,
  rustThreadJoin,
  rustThreadSpawn,
  rustUsesSync,
  type RustSyncKind,
} from "./concurrency.js";
import {
  ATOMIC_FETCH_ADD_METHOD,
  ATOMIC_LOAD_METHOD,
  ATOMIC_STORE_METHOD,
  DEFAULT_MEMORY_ORDER,
  atomicElementOfType,
  rustAtomicElementOf,
  rustAtomicFetchAdd,
  rustAtomicLoad,
  rustAtomicNew,
  rustAtomicStore,
  rustMemoryOrderOf,
  rustUsesAtomics,
  type RustAtomicElement,
  type MemoryOrder,
} from "./atomic.js";
import {
  BORROW_METHOD,
  BORROW_MUT_METHOD,
  SHARED_CONSTRUCTOR_METHOD,
  SHARED_CONSTRUCTOR_OBJECT,
  SHARED_READ_HELPER,
  rustBorrowRef,
  rustBorrowValue,
  rustOwnershipCommentLines,
  rustSharedNew,
  type RustSharedForm,
} from "./ownership.js";

export { RUST_BACKEND_DIAGNOSTIC_RECORDS, type RustBackendDiagnosticCode };

export {
  RUST_OWNERSHIP_MAPPING,
  formatRustOwnershipTable,
  rustSharedType,
  type RustOwnershipMapping,
} from "./ownership.js";

// ---- operators ---------------------------------------------------------------------------------

/** The binary operators that lower to one runtime helper of the same shape. */
const BINARY_HELPERS: Readonly<Record<string, string>> = {
  "+": "setu_add",
  "-": "setu_sub",
  "*": "setu_mul",
  "/": "setu_div",
  "%": "setu_mod",
};

/** The ordering operators, which lower to a helper that returns a Rust `bool`. */
const ORDER_HELPERS: Readonly<Record<string, string>> = {
  "<": "setu_lt",
  "<=": "setu_le",
  ">": "setu_gt",
  ">=": "setu_ge",
};

/** The unary operators that lower to a runtime helper. */
const UNARY_HELPERS: Readonly<Record<string, string>> = {
  "!": "setu_not",
  "-": "setu_neg",
  "+": "setu_pos",
};

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "setu_some",
  Ok: "setu_ok",
  Err: "setu_err",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E9104) and emitted as `setu_method_call`, because Rust has no
 *  dynamic dispatch on an erased value. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "setu_unwrap",
  unwrapOr: "setu_unwrap_or",
  unwrapOrElse: "setu_unwrap_or_else",
  unwrapErr: "setu_unwrap_err",
  expect: "setu_expect",
  isSome: "setu_is_some",
  isNone: "setu_is_none",
  isOk: "setu_is_ok",
  isErr: "setu_is_err",
};

// ---- names -------------------------------------------------------------------------------------

/** The Rust keywords (2015, 2018 and 2021 editions, plus the reserved ones). A Setu name spelled
 *  like one is emitted with a trailing underscore. */
const RUST_KEYWORDS: ReadonlySet<string> = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "become",
  "box",
  "break",
  "const",
  "continue",
  "crate",
  "do",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "final",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "macro",
  "match",
  "mod",
  "move",
  "mut",
  "override",
  "priv",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "unsafe",
  "unsized",
  "use",
  "virtual",
  "where",
  "while",
  "yield",
]);

/** Rust's predeclared types and macros, the names of the shim's own items, and `main`: the
 *  emitter's code and the shim's use these names, and a Setu declaration of one would shadow a
 *  name the emitted file needs. */
const RUST_RESERVED: ReadonlySet<string> = new Set([
  "Box",
  "Clone",
  "Err",
  "Fn",
  "None",
  "Ok",
  "Option",
  "Rc",
  "RefCell",
  "Result",
  "Self",
  "SetuFn",
  "Some",
  "String",
  "Sync",
  "Vec",
  "V",
  "bool",
  "char",
  "eprintln",
  "f32",
  "f64",
  "format",
  "i128",
  "i16",
  "i32",
  "i64",
  "i8",
  "isize",
  "main",
  "panic",
  "print",
  "println",
  "std",
  "str",
  "u128",
  "u16",
  "u32",
  "u64",
  "u8",
  "usize",
  "vec",
]);

/** The indentation of one level. Four spaces, as `rustfmt` writes. */
const INDENT = "    ";

/** The lints the erased value model would otherwise raise in the emitted file. */
const ALLOW_LINTS = [
  "dead_code",
  "unused_variables",
  "unused_mut",
  "unused_parens",
  "unreachable_code",
  "non_snake_case",
  "unused_imports",
].join(", ");

/** The names the emitter itself binds inside an emitted expression: the match subject, the value
 *  a match arm binds, a lambda's argument slice and the place a compound assignment reads. They
 *  start with the runtime prefix, so a Setu name can never collide with one. */
export const RUST_EMITTER_LOCALS: readonly string[] = [
  "setu_args",
  "setu_subject",
  "setu_value",
];

/** Options of one emit run. */
export interface RustEmitOptions {
  /** `"inline"` (the default) puts the runtime shim in the emitted file, so `rustc module.rs`
   *  compiles it on its own; `"none"` omits the shim and writes `use crate::setu_runtime::*;`
   *  instead, for a caller that compiles `RUST_RUNTIME_SOURCE` as the module `setu_runtime` of
   *  its own crate. */
  readonly runtime?: "inline" | "none";
  /** The form a Setu `Shared[T]` takes: `"arc"` (the default, and the form BACK-006 names) is
   *  `std::sync::Arc<std::sync::Mutex<V>>`, for a value shared across tasks; `"rc"` is the
   *  single-threaded `std::rc::Rc<std::cell::RefCell<V>>`. */
  readonly shared?: RustSharedForm;
  /** True (the default) maps `Shared.new`, the borrow operations `x.borrow()` / `x.borrow_mut()`
   *  and their free-call forms to the ownership mapping of `src/backend/rust/ownership.ts` and
   *  writes the mapping table at the top of a module that uses one of them; `false` leaves them
   *  to the WP-087 E9104 report, so the WP-087 text is preserved byte for byte. */
  readonly ownership?: boolean;
}

/** The result of emitting one module: the Rust text and the pass's own diagnostics. */
export interface RustEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class RustEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, so a call knows what it may emit by name. */
  private readonly functions: Set<string> = new Set();

  /** The number of parameters each module-level function takes, so a function used as a value can
   *  be wrapped in a closure of that arity. */
  private readonly arities: Map<string, number> = new Map();

  /** The names of the module-level constants, which are emitted as functions of no arguments. */
  private readonly constants: Set<string> = new Set();

  /** The variants of each enum the module declares, so `Colour.Red` in an expression is the enum
   *  value the shim tags and not a field read of a name that is not a value. */
  private readonly enums: Map<string, Set<string>> = new Map();

  /** The scopes of the lambda bindings in the function being emitted, innermost last. */
  private readonly scopes: Set<string>[] = [];

  /** The shared places (`Shared[T]`) of each scope, innermost last, so a borrow of one is known
   *  to be a borrow of a shared value. Pushed and popped with `scopes`. */
  private readonly sharedPlaces: Set<string>[] = [];

  /** True once the module has used one of the ownership constructs, so the mapping table is
   *  written at the top of the file only for a module that needs it. */
  private usesOwnership = false;

  /** The std.sync value each scope binds, innermost last: a `let m = Mutex.new(v)` binds a mutex,
   *  a `let c = channel[int](...)` a channel and a `let t = Thread.spawn(f)` a thread handle. The
   *  emitter keys `m.with(...)`, `m.value`, `t.join()` and `c.send/recv/close` on it, so a method
   *  of another receiver is still the WP-087 E9104 report. Pushed and popped with `scopes`. */
  private readonly syncPlaces: Map<string, RustSyncKind>[] = [];

  /** The element each scope's atomic bindings hold, innermost last: a `let c: atomic[int] = 0`
   *  binds an atomic of an int and a `let f: atomic[bool] = true` one of a bool. The emitter keys
   *  `c.load(...)`, `c.store(...)` and `c.fetch_add(...)` on it, so a `.load` of another receiver
   *  is still the WP-087 E9104 report. Pushed and popped with `scopes` (WP-5.4.3). */
  private readonly atomicPlaces: Map<string, RustAtomicElement>[] = [];

  /** The line the ownership mapping table is spliced at: just after the header comments. */
  private tableIndex = 0;

  constructor(
    private readonly inlineRuntime: boolean,
    private readonly ownership: boolean,
    private readonly shared: RustSharedForm,
  ) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Rust backend (WP-087). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.tableIndex = this.lines.length;
    this.line(`#![allow(${ALLOW_LINTS})]`);
    for (const declaration of module.declarations) {
      if (declaration.kind === "function") {
        this.functions.add(declaration.name);
        this.arities.set(declaration.name, declaration.params.length);
      }
      if (declaration.kind === "const") this.constants.add(declaration.name);
      if (declaration.kind === "enum") {
        this.enums.set(declaration.name, new Set(declaration.variants.map((v) => v.name)));
      }
    }
    this.emitImports(module);
    // The concurrency and atomic helpers of the shim are spliced in only when the module uses a
    // std.sync construct or an atomic, so a module that uses neither emits exactly the WP-087
    // text.
    const concurrency = rustUsesSync(module);
    const atomics = rustUsesAtomics(module);
    if (this.inlineRuntime) {
      this.line("");
      this.line("// ---- Setu runtime shim (src/backend/rust/runtime.ts) ----");
      for (const runtimeLine of runtimeLines({ concurrency, atomics })) this.line(runtimeLine);
    } else {
      this.line("");
      this.line("// The Setu runtime shim (src/backend/rust/runtime.ts) is compiled as the module");
      this.line("// `setu_runtime` of this crate.");
      this.line(RUNTIME_IMPORT_LINE);
      if (concurrency) {
        // A std.sync module emitted without the inline shim calls helpers RUST_RUNTIME_SOURCE does
        // not define, so the file records which runtime source the caller must compile (WP-5.1.4).
        this.line("");
        this.line("// This module uses std.sync: the runtime source compiled as `setu_runtime` must");
        this.line("// include the concurrency helpers — rustRuntimeSource({ concurrency: true }) of");
        this.line("// src/backend/rust/runtime.ts; RUST_RUNTIME_SOURCE alone does not define them.");
      }
      if (atomics) {
        this.line("");
        this.line("// This module uses atomic: the runtime source compiled as `setu_runtime` must");
        this.line("// include the atomic helpers — rustRuntimeSource({ atomics: true }) of");
        this.line("// src/backend/rust/runtime.ts; RUST_RUNTIME_SOURCE alone does not define them.");
      }
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    this.line("");
    this.line("// ---- module initialiser ----");
    this.line("fn main() {");
    this.pushScope();
    this.emitBlockDiscard(module.init, 1);
    this.popScope();
    this.line("}");
    // The ownership and Arc mapping table, as a comment block at the top of the file, for a module
    // that used one of the constructs of the mapping. Splice it after the header comments, so the
    // crate attribute is still the first item of the file.
    if (this.usesOwnership) {
      const table = ["", ...rustOwnershipCommentLines(), ""];
      this.lines.splice(this.tableIndex, 0, ...table);
    }
    const body: string[] = [];
    for (const text of this.lines) {
      if (
        text === "" &&
        body.length >= 2 &&
        body[body.length - 1] === "" &&
        body[body.length - 2] === ""
      ) {
        continue;
      }
      body.push(text);
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The import section: an import is not mapped to a Rust module yet, so it is a comment and an
   *  E9106 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E9106", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Rust backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "struct":
        this.emitStruct(declaration);
        return;
      case "enum":
        this.emitEnum(declaration);
        return;
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)}: erased, so the alias names V.`,
        );
        this.line(`pub type ${rustIdent(declaration.name)} = ${RUNTIME_VALUE_TYPE};`);
        this.line("");
        return;
      case "const": {
        // A Rust `const` or `static` cannot hold a value the shim builds at run time (an `Rc`,
        // a `RefCell`), so a Setu module-level constant is a function of no arguments and a
        // reference to the name is a call of it.
        this.line(`/// Setu const ${declaration.name}: built at each reference.`);
        this.line(`pub fn ${rustIdent(declaration.name)}() -> ${RUNTIME_VALUE_TYPE} {`);
        this.pushScope();
        this.emitTail(declaration.value, 1);
        this.popScope();
        this.line("}");
        this.line("");
        return;
      }
      default:
        this.report("E9101", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Rust backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async) this.report("E9102", fn.span, `async fn '${fn.name}'`);
    const params = fn.params
      .map((param) => `${rustIdent(param.name)}: &${RUNTIME_VALUE_TYPE}`)
      .join(", ");
    const visibility = fn.exported ? "pub " : "";
    this.line(`${visibility}fn ${rustIdent(fn.name)}(${params}) -> ${RUNTIME_VALUE_TYPE} {`);
    this.pushScope();
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      if (this.isSharedType(param.type)) this.bindShared(param.name);
      const sync = rustSyncKindOfType(param.type);
      if (sync !== null) this.bindSync(param.name, sync);
      // An atomic cannot be a parameter on this target: every Setu parameter is a `&V`, and a
      // `&V` is not a core::sync::atomic::AtomicI64. Reported, not silently dropped (WP-5.4.3).
      if (atomicElementOfType(param.type) !== null) {
        this.report(
          "E9102",
          param.span,
          `atomic parameter '${param.name}': the Rust target emits an atomic as a core::sync::atomic::AtomicI64 binding, and a Setu parameter is a &V`,
        );
      }
    }
    this.emitBlockValue(fn.body, 1);
    this.popScope();
    this.line("}");
    this.line("");
  }

  /** A struct declaration as a Rust struct whose fields are all `V`. Generics are erased: a Rust
   *  type parameter no field mentions is a Rust error. */
  private emitStruct(decl: HirStruct): void {
    const generics = decl.generics.length === 0 ? "" : " (generics erased)";
    this.line(`/// Setu struct ${decl.name}${generics}.`);
    this.line("#[derive(Clone)]");
    this.line(`pub struct ${rustIdent(decl.name)} {`);
    for (const field of decl.fields) {
      this.line(`pub ${rustIdent(field.name)}: ${RUNTIME_VALUE_TYPE},`, 1);
    }
    this.line("}");
    this.line("");
  }

  /** An enum declaration as a Rust enum whose payload slots are all `V`. */
  private emitEnum(decl: HirEnum): void {
    const generics = decl.generics.length === 0 ? "" : " (generics erased)";
    this.line(`/// Setu enum ${decl.name}${generics}.`);
    this.line("#[derive(Clone)]");
    this.line(`pub enum ${rustIdent(decl.name)} {`);
    for (const variant of decl.variants) {
      const payload = variant.payload.map(() => RUNTIME_VALUE_TYPE).join(", ");
      this.line(
        variant.payload.length === 0
          ? `${rustIdent(variant.name)},`
          : `${rustIdent(variant.name)}(${payload}),`,
        1,
      );
    }
    this.line("}");
    this.line("");
  }

  // ---- statements ---------------------------------------------------------------------------

  /** Emit a block whose value is its result: the tail expression of a function body, a lambda
   *  body, a branch of an `if` expression or a `match` arm. A block with no value ends in
   *  `V::None`, unless its last statement already returned. */
  private emitBlockValue(block: HirBlock, depth: number): void {
    const before = this.lines.length;
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      this.emitTail(value, depth);
      return;
    }
    if (this.endsInReturn(before)) return;
    this.line(RUNTIME_NONE, depth);
  }

  /** Emit a block whose value is discarded: a loop body, a branch of an `if` statement, a nested
   *  block, the module initialiser. */
  private emitBlockDiscard(block: HirBlock, depth: number): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    if (block.value !== null) this.discardValue(block.value, depth);
  }

  /** True when the lines emitted since `before` end in a `return` statement. */
  private endsInReturn(before: number): boolean {
    for (let i = this.lines.length - 1; i >= before; i -= 1) {
      const text = this.lines[i];
      if (text === undefined || text.trim().length === 0) continue;
      return text.trimStart().startsWith("return ");
    }
    return false;
  }

  /** Emit an expression as a block's tail expression: the value the block produces. */
  private emitTail(node: HirExpr, depth: number): void {
    if (node.kind === "assign") {
      this.emitAssign(node, depth);
      this.line(this.placeText(node), depth);
      return;
    }
    if (this.isPrintCall(node)) {
      // `setu_print` returns nothing, so the call stands alone and the block's value is `V::None`.
      this.line(`${this.expr(node)};`, depth);
      this.line(RUNTIME_NONE, depth);
      return;
    }
    this.line(this.expr(node), depth);
  }

  /** Emit an expression whose value is not used. Rust allows a discarded expression statement,
   *  but `let _ = ...;` states the discard and keeps the value's evaluation. */
  private discardValue(node: HirExpr, depth: number): void {
    if (node.kind === "assign") {
      this.emitAssign(node, depth);
      return;
    }
    if (this.isPrintCall(node)) {
      this.line(`${this.expr(node)};`, depth);
      return;
    }
    this.line(`let _ = ${this.expr(node)};`, depth);
  }

  /** True for a call to `print`, which the shim binds to a Rust function with no result. */
  private isPrintCall(node: HirExpr): boolean {
    return node.kind === "call" && node.callee.kind === "ident" && node.callee.name === "print";
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const name = rustIdent(stmt.name);
        const mut = stmt.mutable ? "mut " : "";
        const initializer = stmt.initializer;
        // `let c: atomic[int] = 0` (WP-5.4.3): the binding is a core::sync::atomic::AtomicI64, not
        // a V, so it is emitted before the erased-value path below.
        const atomicElement = atomicElementOfType(stmt.type);
        if (atomicElement !== null) {
          const element = rustAtomicElementOf(stmt.type);
          if (element === null) {
            this.report(
              "E9102",
              stmt.span,
              `atomic[${typeText(atomicElement)}]: the Rust target emits atomic[int] and atomic[bool]`,
            );
          }
          const kind: RustAtomicElement = element ?? "int";
          this.bindAtomic(stmt.name, kind);
          const initial =
            initializer === null
              ? kind === "bool"
                ? "&V::Bool(false)"
                : "&V::Int(0)"
              : `&${this.expr(initializer)}`;
          this.line(`let ${mut}${name} = ${rustAtomicNew(initial, kind)};`, depth);
          return;
        }
        if (initializer === null) {
          this.line(`let ${mut}${name} = ${RUNTIME_NONE};`, depth);
          return;
        }
        if (this.isCallable(initializer)) this.bindFunction(stmt.name);
        if (this.isSharedValue(stmt, initializer)) this.bindShared(stmt.name);
        const sync = this.syncValueKind(stmt, initializer);
        if (sync !== null) this.bindSync(stmt.name, sync);
        const rendered = this.expr(initializer);
        // A parameter is `&V`, so `let out = text` must clone: the local is a `V` and it is
        // assigned and returned as one (rustc E0308 otherwise). A bare variable name is the only
        // case — a constant is a call and a function value is a closure expression.
        const init =
          initializer.kind === "ident" && rendered === rustIdent(initializer.name)
            ? `${rendered}.clone()`
            : rendered;
        this.line(`let ${mut}${name} = ${init};`, depth);
        return;
      }
      case "exprStmt": {
        const expression = stmt.expression;
        if (expression.kind === "assign") {
          this.emitAssign(expression, depth);
          return;
        }
        this.discardValue(expression, depth);
        return;
      }
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while ${this.cond(stmt.condition)} {`, depth);
        this.pushScope();
        this.emitBlockDiscard(stmt.body, depth + 1);
        this.popScope();
        this.line("}", depth);
        return;
      case "forStmt":
        this.emitForStmt(stmt.pattern, stmt.iterable, stmt.body, stmt.span, depth);
        return;
      case "returnStmt":
        this.line(
          stmt.value === null ? `return ${RUNTIME_NONE};` : `return ${this.expr(stmt.value)};`,
          depth,
        );
        return;
      case "tryStmt":
        this.report("E9102", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the Rust backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E9102", stmt.span, "'throw'");
        this.line("// throw is not emitted by the Rust backend yet: Rust has Result only.", depth);
        return;
      case "deferStmt":
        this.report("E9102", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Rust backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E9102", stmt.span, "'guard'");
        this.line("// guard is not emitted by the Rust backend yet.", depth);
        return;
      case "block":
        this.line("{", depth);
        this.pushScope();
        this.emitBlockDiscard(stmt, depth + 1);
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    this.line(`if ${this.cond(stmt.condition)} {`, depth);
    this.pushScope();
    this.emitBlockDiscard(stmt.then, depth + 1);
    this.popScope();
    let otherwise = stmt.else;
    while (otherwise !== null) {
      if (otherwise.kind === "ifStmt") {
        this.line(`} else if ${this.cond(otherwise.condition)} {`, depth);
        this.pushScope();
        this.emitBlockDiscard(otherwise.then, depth + 1);
        this.popScope();
        otherwise = otherwise.else;
      } else {
        this.line("} else {", depth);
        this.pushScope();
        this.emitBlockDiscard(otherwise, depth + 1);
        this.popScope();
        otherwise = null;
      }
    }
    this.line("}", depth);
  }

  /** `for pattern in iterable { body }`: a Rust `for` over the shim's `setu_iter`. The pattern is
   *  a name or `_`; anything else is reported and the loop binds `_`. */
  private emitForStmt(
    pattern: HirPattern,
    iterable: HirExpr,
    body: HirBlock,
    span: Span,
    depth: number,
  ): void {
    let name = "_";
    if (pattern.kind === "identPat") {
      name = rustIdent(pattern.name);
    } else if (pattern.kind !== "wildcardPat") {
      this.report("E9102", span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`for ${name} in setu_iter(&${this.expr(iterable)}) {`, depth);
    this.pushScope();
    this.emitBlockDiscard(body, depth + 1);
    this.popScope();
    this.line("}", depth);
  }

  /** An assignment as a statement. `=`, `+=` and `-=` are the operators the grammar gives; a
   *  compound assignment to an index or a field is reported, because the place would be read
   *  twice. */
  private emitAssign(node: HirAssign, depth: number): void {
    const target = node.target;
    if (node.op === "=") {
      if (target.kind === "ident") {
        this.line(`${rustIdent(target.name)} = ${this.expr(node.value)};`, depth);
        return;
      }
      if (target.kind === "index") {
        this.line(
          `let _ = setu_index_set(&${this.expr(target.object)}, &${this.expr(target.index)}, &${this.expr(node.value)});`,
          depth,
        );
        return;
      }
      if (target.kind === "member") {
        // `m.value = v` has no form: a mutex is written through `m.with(f)`, never assigned to.
        if (this.mutexValueOf(target) !== null) {
          this.report("E9102", node.span, "assignment to a mutex value");
          return;
        }
        this.line(
          `let _ = setu_field_set(&${this.expr(target.object)}, ${rustString(target.name)}, &${this.expr(node.value)});`,
          depth,
        );
        return;
      }
      this.report("E9102", node.span, "assignment to a non-place expression");
      return;
    }
    const helper = node.op === "+=" ? "setu_add" : node.op === "-=" ? "setu_sub" : null;
    if (helper === null) {
      this.report("E9102", node.span, `assignment operator '${node.op}'`);
      return;
    }
    if (target.kind !== "ident") {
      this.report("E9102", node.span, `compound assignment to a ${target.kind} expression`);
      return;
    }
    const name = rustIdent(target.name);
    this.line(`${name} = ${helper}(&${name}, &${this.expr(node.value)});`, depth);
  }

  /** The place an assignment writes, read back as a value: the tail expression of an assignment
   *  used as a value. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return rustIdent(target.name);
    if (target.kind === "index") {
      return `setu_index(&${this.expr(target.object)}, &${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `setu_field(&${this.expr(target.object)}, ${rustString(target.name)})`;
    }
    return RUNTIME_NONE;
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident": {
        // A bare `None` is the shim's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return RUNTIME_NONE;
        const name = node.name;
        // A module-level constant is a function of no arguments.
        if (this.constants.has(name) && !this.isLocalFunction(name)) {
          return `${rustIdent(name)}()`;
        }
        // A function used as a value is a closure over its own parameters: the erased value model
        // has no function item type, so `f` as a value is a `V::Func`.
        if (this.functions.has(name) && !this.isLocalFunction(name)) {
          return this.functionValue(name);
        }
        return rustIdent(name);
      }
      case "call":
        return this.call(node);
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe":
        return this.pipe(node);
      case "member": {
        // `Colour.Red`: a variant of an enum this module declares, as the shim's enum tag.
        const enumName = this.enumNameOf(node);
        if (enumName !== null) {
          return `setu_enum_of(${rustString(enumName)}, ${rustString(node.name)}, &[])`;
        }
        // `m.value`: the guarded value of a mutex, read under the lock.
        const guarded = this.mutexValueOf(node);
        if (guarded !== null) return guarded;
        return `setu_field(&${this.expr(node.object)}, ${rustString(node.name)})`;
      }
      case "index":
        return `setu_index(&${this.expr(node.object)}, &${this.expr(node.index)})`;
      case "assign":
        // Rust has no assignment expression: an assignment is emitted as a statement only.
        this.report("E9102", node.span, "assignment used as an expression");
        return RUNTIME_NONE;
      case "listLiteral":
        this.report("E9102", node.span, "list literal");
        return RUNTIME_NONE;
      case "matchExpr":
        return this.matchExpr(node);
    }
  }

  /** A literal, re-spelled for Rust: `true`/`false` are `V::Bool`, `none` is the shim's empty
   *  Option, a string is a Rust string literal inside `V::Text`, a char a one-character text, a
   *  byte literal its numeric value. */
  private literal(node: HirLiteral): string {
    switch (node.literalKind) {
      case "none":
        return RUNTIME_NONE;
      case "bool":
        return `V::Bool(${node.text === "true" ? "true" : "false"})`;
      case "rawString":
        return this.text(decodeRawString(node.text));
      case "multilineString":
        return this.text(decodeEscapes(quotedContent(node.text, 3)));
      case "string":
      case "char":
        return this.text(decodeEscapes(quotedContent(node.text, 1)));
      case "byte": {
        const value = decodeByte(node.text);
        if (value === null) {
          this.report("E9102", node.span, `byte literal ${node.text}`);
          return RUNTIME_NONE;
        }
        return `V::Int(${value})`;
      }
      case "int":
        return `V::Int(${node.text})`;
      case "float":
        return `V::Float(${node.text})`;
    }
  }

  /** A string value: `V::Text("...".to_string())`. */
  private text(value: string): string {
    return `V::Text(${rustString(value)}.to_string())`;
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies).
   *  An argument string is already a reference (`&expr`), so a direct call is `f(&a, &b)` and an
   *  indirect one is `setu_call(&f, &[&a, &b])`. */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    // The std.sync constructs (WP-5.1.4) are dispatched first: `Thread.spawn(f)` takes a fn item
    // and not a `&V`, so it cannot go through the ordinary argument rendering, and the channel
    // constructor's `capacity` is a named argument the ordinary path would report.
    if (prefix.length === 0) {
      const sync = this.syncCall(node);
      if (sync !== null) return sync;
    }
    const args = [...prefix];
    for (const arg of node.args) this.argument(arg, args);
    // A borrow used as a value: `x.borrow()` / `x.borrow_mut()` and their free-call forms. At an
    // argument position `argument` has already written the Rust reference `&x`; here the borrow is
    // a value, so it is the shim's clone of the handle. A borrow of a shared place reads the value
    // under its lock (`setu_deref`), and a mutable borrow of one is a write, which has no form.
    const borrow = this.ownership && prefix.length === 0 ? this.borrowOf(node) : null;
    if (borrow !== null) {
      this.usesOwnership = true;
      const place = rustIdent(borrow.place);
      if (this.isSharedPlace(borrow.place)) {
        if (borrow.kind === "shared") return `${SHARED_READ_HELPER}(&${place})`;
        this.report("E9102", node.span, "mutable borrow of a Shared value");
        return `setu_method_call(&${place}, ${rustString(BORROW_MUT_METHOD)}, &[])`;
      }
      return rustBorrowValue(place, borrow.kind);
    }
    return this.callee(node.callee, args, node.span);
  }

  /** One argument, appended to `args` as a reference to the value. Rust has no named arguments,
   *  so the name is reported (E9107) and the value is emitted in positional order. A borrow in
   *  this position is the Rust reference the borrow stands for (`&x`), not a copy. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E9107", arg.span, `argument '${arg.name}'`);
    const borrow = this.ownership ? this.borrowOf(arg.value) : null;
    if (borrow !== null) {
      this.usesOwnership = true;
      args.push(rustBorrowRef(borrow.place));
      return;
    }
    args.push(`&${this.expr(arg.value)}`);
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const list = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) return `${ctor}(${list})`;
      if (name === "None") return RUNTIME_NONE;
      if (name === "print") return `setu_print(&[${list}])`;
      if (this.constants.has(name) && !this.isLocalFunction(name)) {
        return `setu_call(&${rustIdent(name)}(), &[${list}])`;
      }
      if (this.functions.has(name) && !this.isLocalFunction(name)) {
        return `${rustIdent(name)}(${list})`;
      }
      // A lambda binding or a parameter of function type holds a `V::Func`, so the call goes
      // through the shim.
      if (this.isLocalFunction(name)) {
        return `setu_call(&${rustIdent(name)}, &[${list}])`;
      }
      this.report("E9104", span, `call to '${name}'`);
      return `setu_unsupported(${[rustString(name), `&[${list}]`].join(", ")})`;
    }
    if (callee.kind === "member") {
      // `Colour.Circle(1.0)`: a variant construction of an enum this module declares.
      const enumName = this.enumNameOf(callee);
      if (enumName !== null) {
        return `setu_enum_of(${[rustString(enumName), rustString(callee.name), `&[${list}]`].join(", ")})`;
      }
      // `Shared.new(v)`: a shared value in the form the `shared` option names.
      if (this.ownership && this.isSharedNew(callee, args.length)) {
        this.usesOwnership = true;
        return rustSharedNew(list, this.shared);
      }
      const receiver = `&${this.expr(callee.object)}`;
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E9104", span, `method '${callee.name}'`);
      return `setu_method_call(${[receiver, rustString(callee.name), `&[${list}]`].join(", ")})`;
    }
    this.report("E9104", span, "call of a computed expression");
    return `setu_unsupported(${[rustString("<expression>"), `&[${list}]`].join(", ")})`;
  }

  /** A binary operator as a `V` value. */
  private binary(node: HirBinary): string {
    const left = `&${this.expr(node.left)}`;
    const right = `&${this.expr(node.right)}`;
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrap-or rather than a Rust operator.
    if (node.op === "??") return `setu_unwrap_or(${left}, ${right})`;
    // `==`/`!=` are Setu's structural equality; a `V` is not a Rust type that compares with `==`
    // in the emitted code without the shim.
    if (node.op === "==") return `V::Bool(setu_eq(${left}, ${right}))`;
    if (node.op === "!=") return `V::Bool(!setu_eq(${left}, ${right}))`;
    // `and`/`or` keep Rust's short-circuit: `&&` and `||` evaluate their right operand lazily.
    if (node.op === "and") return `V::Bool(setu_truthy(${left}) && setu_truthy(${right}))`;
    if (node.op === "or") return `V::Bool(setu_truthy(${left}) || setu_truthy(${right}))`;
    const order = ORDER_HELPERS[node.op];
    if (order !== undefined) return `V::Bool(${order}(${left}, ${right}))`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E9103", node.span, `operator '${node.op}'`);
    return RUNTIME_NONE;
  }

  /** A unary operator as a `V` value. */
  private unary(node: HirUnary): string {
    if (node.op === "!") return `V::Bool(!setu_truthy(&${this.expr(node.operand)}))`;
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E9103", node.span, `operator '${node.op}'`);
      return RUNTIME_NONE;
    }
    return `${helper}(&${this.expr(node.operand)})`;
  }

  /** A condition as a Rust `bool`: a comparison or a negation is emitted as the shim's boolean
   *  helper directly, and anything else is wrapped in `setu_truthy`, because Rust's `if` needs a
   *  `bool` and the erased value is a `V`. */
  private cond(node: HirExpr): string {
    if (node.kind === "binary") {
      const left = `&${this.expr(node.left)}`;
      const right = `&${this.expr(node.right)}`;
      if (node.op === "==") return `setu_eq(${left}, ${right})`;
      if (node.op === "!=") return `!setu_eq(${left}, ${right})`;
      const order = ORDER_HELPERS[node.op];
      if (order !== undefined) return `${order}(${left}, ${right})`;
      if (node.op === "and") return `(setu_truthy(${left}) && ${this.cond(node.right)})`;
      if (node.op === "or") return `(setu_truthy(${left}) || ${this.cond(node.right)})`;
    }
    if (node.kind === "unary" && node.op === "!") {
      return `!setu_truthy(&${this.expr(node.operand)})`;
    }
    return `setu_truthy(&${this.expr(node)})`;
  }

  /** An `if` expression: Rust's own `if`, with each branch ending in its value. Nothing is
   *  hoisted into a closure, so the branches stay lazy and a `return` in a branch still returns
   *  from the enclosing function. */
  private ifExpr(node: HirIfExpr): string {
    return this.capture(() => this.emitIfExprBody(node, 0));
  }

  private emitIfExprBody(node: HirIfExpr, depth: number): void {
    this.line(`if ${this.cond(node.condition)} {`, depth);
    this.pushScope();
    this.emitBlockValue(node.then, depth + 1);
    this.popScope();
    const otherwise = node.else;
    this.line("} else {", depth);
    this.pushScope();
    if (otherwise.kind === "ifExpr") this.emitIfExprBody(otherwise, depth + 1);
    else this.emitBlockValue(otherwise, depth + 1);
    this.popScope();
    this.line("}", depth);
  }

  /** A module function used as a value: a closure over its own parameters, which calls the
   *  function with them. The erased value model has no function item type, so this is how a
   *  function name reaches a position that expects a `V`. */
  private functionValue(name: string): string {
    const arity = this.arities.get(name) ?? 0;
    const params: string[] = [];
    const args: string[] = [];
    for (let index = 0; index < arity; index += 1) {
      params.push(`let setu_p${index} = setu_arg(setu_args, ${index});`);
      args.push(`&setu_p${index}`);
    }
    const call = `${rustIdent(name)}(${args.join(", ")})`;
    const body = [...params, call].join("\n");
    return `V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V {\n${body}\n}))`;
  }

  /** A Setu lambda as a `V::Func`: a Rust closure taking its arguments as a slice of references,
   *  with one `let name = setu_arg(setu_args, i);` per parameter. The closure is `move`, so it
   *  owns what it captures. */
  private lambda(node: HirLambda): string {
    const body = node.body;
    const inner = this.capture(() => {
      this.pushScope();
      for (const [index, param] of node.params.entries()) {
        this.line(`let ${rustIdent(param.name)} = setu_arg(setu_args, ${index});`, 1);
        if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      }
      if (body.kind === "block") this.emitBlockValue(body, 1);
      else this.emitTail(body, 1);
      this.popScope();
    });
    return `V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V {\n${inner}\n}))`;
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call. The
   *  desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): string {
    const left = `&${this.expr(node.left)}`;
    const right = node.right;
    if (right.kind === "call") return this.call(right, [left]);
    if (right.kind === "ident" || right.kind === "member") {
      return this.callee(right, [left], node.span);
    }
    this.report("E9102", node.span, "pipe into a non-callable expression");
    return RUNTIME_NONE;
  }

  /** A `match` expression as a Rust `match` on a reference to the subject. A literal, enum,
   *  struct or or-pattern becomes a guard built from the shim's tag and equality helpers, so the
   *  subject stays a `V`; an `identPat` becomes an irrefutable arm that binds the name. */
  private matchExpr(node: HirMatchExpr): string {
    const subject = this.expr(node.subject);
    const arms = node.arms;
    const inner = this.capture(() => {
      this.line("match setu_subject {", 1);
      for (const arm of arms) this.emitMatchArm(arm, 2);
      const last = arms[arms.length - 1];
      if (last === undefined || !isCatchAll(last.pattern)) {
        this.line(`_ => ${RUNTIME_NONE},`, 2);
      }
      this.line("}", 1);
    });
    // The subject is bound as `&V` by an explicit annotation, so a match arm binds `&V` too and a
    // guard may use the binding (Rust rejects a by-value binding in a guarded pattern).
    return `{\n${INDENT}let setu_subject: &V = &${subject};\n${inner}\n}`;
  }

  private emitMatchArm(arm: HirMatchArm, depth: number): void {
    const pattern = arm.pattern;
    const body = this.capture(() => {
      this.pushScope();
      for (const binding of patternBindings(pattern)) {
        this.line(
          binding.field === null
            ? `let ${rustIdent(binding.name)} = setu_value.clone();`
            : `let ${rustIdent(binding.name)} = setu_field(setu_value, ${rustString(binding.field)});`,
          0,
        );
      }
      this.emitTail(arm.body, 0);
      this.popScope();
    });
    const head =
      pattern.kind === "wildcardPat"
        ? "_ => {"
        : pattern.kind === "identPat"
          ? "setu_value => {"
          : `setu_value if ${this.patternGuard(pattern, "setu_value", arm.span)} => {`;
    this.line(head, depth);
    const pad = INDENT.repeat(depth + 1);
    for (const text of body.split("\n")) this.lines.push(text.length === 0 ? "" : `${pad}${text}`);
    this.line("}", depth);
  }

  /** The Rust guard that tests one Setu pattern against the `V` named by `subject`. A struct
   *  field pattern becomes a guard on the field the shim reads out of the value, so
   *  `Point { x: 0 }` is `setu_is_struct(setu_value, "Point") && setu_eq(&setu_field(setu_value,
   *  "x"), &V::Int(0))`. */
  private patternGuard(pattern: HirPattern, subject: string, span: Span): string {
    switch (pattern.kind) {
      case "wildcardPat":
      case "identPat":
        return "true";
      case "literalPat":
        return `setu_eq(${subject}, &${literalValue(pattern.literalKind, pattern.text)})`;
      case "enumPat":
        return `setu_is_variant(${subject}, ${rustString(pattern.enumName)}, ${rustString(pattern.variant)})`;
      case "structPat": {
        const guards = [`setu_is_struct(${subject}, ${rustString(pattern.structName)})`];
        for (const field of pattern.fields) {
          if (field.pattern === null) continue;
          if (field.pattern.kind === "identPat" || field.pattern.kind === "wildcardPat") {
            continue;
          }
          const fieldSubject = `&setu_field(${subject}, ${rustString(field.name)})`;
          guards.push(this.patternGuard(field.pattern, fieldSubject, span));
        }
        return guards.join(" && ");
      }
      case "orPat":
        return `(${this.patternGuard(pattern.left, subject, span)} || ${this.patternGuard(pattern.right, subject, span)})`;
      case "atPat":
        return this.patternGuard(pattern.pattern, subject, span);
      case "tuplePat":
      case "listPat":
      case "guardPat":
        this.report("E9105", span, `'${pattern.kind}'`);
        return "false";
    }
  }

  // ---- helpers of the emitter ----------------------------------------------------------------

  /** The enum a member access names a variant of, or `null` when it names a field of a value.
   *  `Colour.Red` is a variant only when `Colour` is an enum this module declares and `Red` one
   *  of its variants. */
  private enumNameOf(node: HirMember): string | null {
    if (node.object.kind !== "ident") return null;
    const variants = this.enums.get(node.object.name);
    if (variants === undefined || !variants.has(node.name)) return null;
    return node.object.name;
  }

  /** True when the expression is a lambda or names a function, so the binding it initialises is a
   *  function value the emitter calls through `setu_call`. */
  private isCallable(node: HirExpr): boolean {
    if (node.kind === "lambda") return true;
    if (node.kind === "ident") {
      return this.functions.has(node.name) || this.isLocalFunction(node.name);
    }
    return false;
  }

  private bindFunction(name: string): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope !== undefined) scope.add(name);
  }

  // ---- std.sync (WP-5.1.4) -----------------------------------------------------------------

  /** True when the module itself declares `name` as a function, a constant or an enum, in which
   *  case the ident is that declaration and not a std.sync constructor object. */
  private declaresName(name: string): boolean {
    return this.functions.has(name) || this.constants.has(name) || this.enums.has(name);
  }

  /** The std.sync kind a `let` binds, or `null`: a mutex for `Mutex.new(v)`, a channel for
   *  `channel[T](...)`, a thread handle for `Thread.spawn(f)`, and for an annotated binding the
   *  type annotation. */
  private syncValueKind(stmt: HirLetStmt, initializer: HirExpr): RustSyncKind | null {
    const annotated = rustSyncKindOfType(stmt.type);
    if (annotated !== null) return annotated;
    if (initializer.kind !== "call") return null;
    const callee = initializer.callee;
    if (callee.kind === "member") {
      if (callee.object.kind !== "ident" || this.declaresName(callee.object.name)) return null;
      return rustSyncCtorKind(callee, initializer.args.length);
    }
    if (isChannelCtor(initializer) && !this.declaresName(CHANNEL_TYPE_NAME)) return "channel";
    return null;
  }

  private bindSync(name: string, kind: RustSyncKind): void {
    const scope = this.syncPlaces[this.syncPlaces.length - 1];
    if (scope !== undefined) scope.set(name, kind);
  }

  // ---- atomics (WP-5.4.3) ------------------------------------------------------------------

  /** Record that a binding of this scope holds an atomic of `element`. */
  private bindAtomic(name: string, element: RustAtomicElement): void {
    const scope = this.atomicPlaces[this.atomicPlaces.length - 1];
    if (scope !== undefined) scope.set(name, element);
  }

  /** The element an atomic place holds, innermost scope first, or `null` when the name is not an
   *  atomic binding in scope. */
  private atomicElementOfPlace(name: string): RustAtomicElement | null {
    for (let index = this.atomicPlaces.length - 1; index >= 0; index -= 1) {
      const element = this.atomicPlaces[index]?.get(name);
      if (element !== undefined) return element;
    }
    return null;
  }

  /** The memory ordering of an optional `memory_order` argument, or the default (sequentially
   *  consistent) when the call gave none. An ordering the emitter cannot read — a name the
   *  namespace does not have, or an ordering bound to a variable — is reported E9102 naming the
   *  Rust target and emitted as the default, which is never a weaker guarantee. */
  private atomicOrder(arg: HirArg | undefined, method: string): MemoryOrder {
    if (arg === undefined) return DEFAULT_MEMORY_ORDER;
    if (arg.name !== null) this.report("E9107", arg.span, `argument '${arg.name}'`);
    const order = rustMemoryOrderOf(arg.value);
    if (order === null) {
      this.report(
        "E9102",
        arg.span,
        `the memory_order argument of atomic ${method}: the Rust target emits memory_order.relaxed, memory_order.acquire_release and memory_order.seq_cst, written out at the call`,
      );
      return DEFAULT_MEMORY_ORDER;
    }
    return order;
  }

  /** An atomic method call: `c.load(order)`, `c.store(v, order)` and `c.fetch_add(n, order)`
   *  (WP-5.4.3). The ordering argument is consumed here — it is a `memory_order.<name>` the
   *  ordinary argument path would report E9104 for — and the value argument is an ordinary
   *  `&V`. */
  private atomicCall(node: HirCall, callee: HirMember, element: RustAtomicElement): string | null {
    if (callee.object.kind !== "ident") return null;
    const place = rustIdent(callee.object.name);
    const args = node.args;
    if (callee.name === ATOMIC_LOAD_METHOD) {
      if (args.length > 1) {
        this.report("E9102", node.span, `atomic load with ${args.length} arguments`);
      }
      return rustAtomicLoad(place, this.atomicOrder(args[0], ATOMIC_LOAD_METHOD), element);
    }
    if (callee.name === ATOMIC_STORE_METHOD) {
      const value = args[0];
      if (value === undefined) {
        this.report("E9102", node.span, "atomic store with no value");
        return rustAtomicStore(place, `&${RUNTIME_NONE}`, DEFAULT_MEMORY_ORDER, element);
      }
      if (args.length > 2) {
        this.report("E9102", node.span, `atomic store with ${args.length} arguments`);
      }
      const order = this.atomicOrder(args[1], ATOMIC_STORE_METHOD);
      return rustAtomicStore(place, `&${this.expr(value.value)}`, order, element);
    }
    if (callee.name === ATOMIC_FETCH_ADD_METHOD) {
      const value = args[0];
      if (value === undefined) {
        this.report("E9102", node.span, "atomic fetch_add with no increment");
        return rustAtomicFetchAdd(place, `&${RUNTIME_NONE}`, DEFAULT_MEMORY_ORDER);
      }
      if (args.length > 2) {
        this.report("E9102", node.span, `atomic fetch_add with ${args.length} arguments`);
      }
      const order = this.atomicOrder(args[1], ATOMIC_FETCH_ADD_METHOD);
      if (element === "bool") {
        // A core::sync::atomic::AtomicI64 holding a boolean has no add to reach for, and neither
        // does a Rust atomic of a bool: reported, never emitted as an int add.
        this.report(
          "E9102",
          node.span,
          "atomic fetch_add on atomic[bool]: the Rust target's atomic of a boolean has no fetch_add",
        );
      }
      return rustAtomicFetchAdd(place, `&${this.expr(value.value)}`, order);
    }
    return null;
  }

  /** The std.sync kind a name holds, innermost scope first, or `null`. */
  private syncKindOf(name: string): RustSyncKind | null {
    for (let index = this.syncPlaces.length - 1; index >= 0; index -= 1) {
      const kind = this.syncPlaces[index]?.get(name);
      if (kind !== undefined) return kind;
    }
    return null;
  }

  /** `m.value` on a mutex place, as the shim's read under the lock; `null` for any other member
   *  access, which stays a `setu_field`. */
  private mutexValueOf(node: HirMember): string | null {
    if (node.name !== MUTEX_VALUE_MEMBER) return null;
    if (node.object.kind !== "ident") return null;
    if (this.syncKindOf(node.object.name) !== "mutex") return null;
    return rustMutexValue(rustIdent(node.object.name));
  }

  /** True when a member callee is `Thread.spawn` of a module that declares no `Thread`. */
  private isThreadSpawn(callee: HirMember): boolean {
    return (
      callee.object.kind === "ident" &&
      callee.object.name === THREAD_OBJECT &&
      callee.name === THREAD_SPAWN_METHOD &&
      !this.declaresName(callee.object.name)
    );
  }

  /** The std.sync call a call expression is, or `null` when it is an ordinary call. */
  private syncCall(node: HirCall): string | null {
    // channel[T](capacity: n) / channel[T](): the callee is an index of the ident `channel`.
    if (isChannelCtor(node) && !this.declaresName(CHANNEL_TYPE_NAME)) return this.channelNew(node);
    const callee = node.callee;
    if (callee.kind !== "member") return null;
    if (this.isThreadSpawn(callee)) return this.threadSpawn(node);
    if (callee.object.kind !== "ident") return null;
    // Mutex.new(v): the constructor object is an ident the module does not declare.
    if (!this.declaresName(callee.object.name) && rustSyncCtorKind(callee, node.args.length) === "mutex") {
      return rustMutexNew(this.renderedArgs(node).join(", "));
    }
    const kind = this.syncKindOf(callee.object.name);
    if (kind === null) {
      // An atomic method (WP-5.4.3): `c.load(...)`, `c.store(...)` and `c.fetch_add(...)` on a
      // place the emitter can see holds an atomic. Any other receiver keeps the WP-087 report.
      const element = this.atomicElementOfPlace(callee.object.name);
      if (element !== null) return this.atomicCall(node, callee, element);
      return null;
    }
    const place = rustIdent(callee.object.name);
    if (kind === "thread" && callee.name === THREAD_JOIN_METHOD && node.args.length === 0) {
      return rustThreadJoin(place);
    }
    if (kind === "mutex" && callee.name === MUTEX_WITH_METHOD && node.args.length === 1) {
      return rustMutexWith(place, this.renderedArgs(node).join(", "));
    }
    if (kind === "channel") {
      if (callee.name === CHANNEL_SEND_METHOD && node.args.length === 1) {
        return rustChannelSend(place, this.renderedArgs(node).join(", "));
      }
      if (callee.name === CHANNEL_RECV_METHOD && node.args.length === 0) {
        return rustChannelRecv(place);
      }
      if (callee.name === CHANNEL_CLOSE_METHOD && node.args.length === 0) {
        return rustChannelClose(place);
      }
    }
    return null;
  }

  /** The argument list of a call, rendered the way `call()` renders it: one `&expr` per argument,
   *  with a named argument reported E9107. */
  private renderedArgs(node: HirCall): string[] {
    const args: string[] = [];
    for (const arg of node.args) this.argument(arg, args);
    return args;
  }

  /** `Thread.spawn(f)`: the shim's `setu_thread_spawn` over a module-level function item, which
   *  is `Send`. A closure — or a function that takes parameters, or a binding that is neither —
   *  cannot cross a std::thread boundary on this target, because `V` holds `Rc` and is not
   *  `Send`: it is reported E9102 and emitted as the shim's `setu_unsupported`, so the text still
   *  compiles and the failure is a panic at the point of the call. */
  private threadSpawn(node: HirCall): string {
    const arg = node.args[0];
    const name =
      node.args.length === 1 && arg !== undefined && arg.name === null && arg.value.kind === "ident"
        ? arg.value.name
        : null;
    const usable =
      name !== null &&
      this.functions.has(name) &&
      !this.isLocalFunction(name) &&
      (this.arities.get(name) ?? 0) === 0;
    if (usable && name !== null) return rustThreadSpawn(rustIdent(name));
    const what =
      name === null
        ? "a closure"
        : !this.functions.has(name)
          ? `'${name}'`
          : (this.arities.get(name) ?? 0) !== 0
            ? `'${name}', which takes parameters`
            : `'${name}'`;
    this.report(
      "E9102",
      node.span,
      `Thread.spawn with ${what}: a Rust thread body must be a module function of no parameters, because a Setu closure is Rc-based and not Send`,
    );
    return `setu_unsupported(${[rustString("Thread.spawn"), `&[${this.renderedArgs(node).join(", ")}]`].join(", ")})`;
  }

  /** `channel[T](capacity: n)`: the shim's bounded channel. The `capacity` named argument is the
   *  one the channels reference writes, so it is consumed here rather than reported E9107. */
  private channelNew(node: HirCall): string {
    if (node.args.length > 1) {
      this.report("E9102", node.span, `channel constructor with ${node.args.length} arguments`);
    }
    const first = node.args[0];
    if (first === undefined) return rustChannelNew(null);
    if (first.name !== null && first.name !== CHANNEL_CAPACITY_ARG) {
      this.report("E9107", first.span, `argument '${first.name}'`);
    }
    return rustChannelNew(`&${this.expr(first.value)}`);
  }

  private isLocalFunction(name: string): boolean {
    return this.scopes.some((scope) => scope.has(name));
  }

  private pushScope(): void {
    this.scopes.push(new Set<string>());
    this.sharedPlaces.push(new Set<string>());
    this.syncPlaces.push(new Map<string, RustSyncKind>());
    this.atomicPlaces.push(new Map<string, RustAtomicElement>());
  }

  private popScope(): void {
    this.scopes.pop();
    this.sharedPlaces.pop();
    this.syncPlaces.pop();
    this.atomicPlaces.pop();
  }

  /** True when a type annotation names a Setu `Shared[T]`. */
  private isSharedType(type: HirType | null): boolean {
    return type !== null && type.kind === "typeRef" && type.name === SHARED_CONSTRUCTOR_OBJECT;
  }

  /** True when a `let` binds a shared value: annotated `Shared[T]`, or initialised by
   *  `Shared.new(...)`. Such a binding is a shared place of the scope it is declared in. */
  private isSharedValue(stmt: HirLetStmt, initializer: HirExpr): boolean {
    if (this.isSharedType(stmt.type)) return true;
    if (initializer.kind !== "call") return false;
    const callee = initializer.callee;
    if (callee.kind !== "member") return false;
    return this.isSharedNew(callee, initializer.args.length);
  }

  /** True when a member callee is `Shared.new` with one argument: the constructor of a shared
   *  value (LANG-081). `Shared` must not be a name this module declares. */
  private isSharedNew(callee: HirMember, argCount: number): boolean {
    if (callee.object.kind !== "ident") return false;
    if (callee.object.name !== SHARED_CONSTRUCTOR_OBJECT) return false;
    if (callee.name !== SHARED_CONSTRUCTOR_METHOD) return false;
    if (argCount !== 1) return false;
    if (this.functions.has(SHARED_CONSTRUCTOR_OBJECT)) return false;
    if (this.constants.has(SHARED_CONSTRUCTOR_OBJECT)) return false;
    if (this.enums.has(SHARED_CONSTRUCTOR_OBJECT)) return false;
    return true;
  }

  /** The borrow a call expression is, or `null`: `x.borrow()` / `x.borrow_mut()` on a place, and
   *  the free-call forms `borrow(x)` / `borrow_mut(x)` — the same two operations the ownership
   *  checker reads (PASS-012). A free call is a borrow only when the module declares no function
   *  of that name, the rule the checker applies. */
  private borrowOf(node: HirExpr): { kind: "shared" | "mutable"; place: string } | null {
    if (node.kind !== "call") return null;
    const callee = node.callee;
    if (callee.kind === "member") {
      if (node.args.length !== 0) return null;
      if (callee.object.kind !== "ident") return null;
      const kind = borrowKindOf(callee.name);
      if (kind === null) return null;
      return { kind, place: callee.object.name };
    }
    if (callee.kind === "ident") {
      const kind = borrowKindOf(callee.name);
      if (kind === null || node.args.length !== 1) return null;
      if (this.functions.has(callee.name) || this.constants.has(callee.name)) return null;
      if (this.isLocalFunction(callee.name)) return null;
      const arg = node.args[0];
      if (arg === undefined || arg.value.kind !== "ident") return null;
      return { kind, place: arg.value.name };
    }
    return null;
  }

  private bindShared(name: string): void {
    const scope = this.sharedPlaces[this.sharedPlaces.length - 1];
    if (scope !== undefined) scope.add(name);
  }

  private isSharedPlace(name: string): boolean {
    return this.sharedPlaces.some((scope) => scope.has(name));
  }

  /** Emit into a fresh buffer and return its text: what a lambda body, an `if` expression body and
   *  a `match` body need, since they are expressions that hold lines. */
  private capture(build: () => void): string {
    const saved = this.lines;
    this.lines = [];
    build();
    const out = this.lines.join("\n");
    this.lines = saved;
    return out;
  }

  private line(text: string, depth = 0): void {
    if (text.length === 0) {
      this.lines.push("");
      return;
    }
    const pad = INDENT.repeat(depth);
    for (const part of text.split("\n")) {
      this.lines.push(part.length === 0 ? "" : `${pad}${part}`);
    }
  }

  private report(code: RustBackendDiagnosticCode, span: Span, detail: string): void {
    const record = RUST_BACKEND_DIAGNOSTIC_RECORDS[code];
    this.diagnostics.push({
      code: record.code,
      severity: record.severity,
      title: record.title,
      cause: `${record.cause} (${detail})`,
      fix: record.fix,
      span,
    });
  }
}

/** Emit one HIR module as Rust source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The text
 * ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitRustModule(module: HirModule, options: RustEmitOptions = {}): RustEmitResult {
  const emitter = new RustEmitter(
    (options.runtime ?? "inline") === "inline",
    options.ownership ?? true,
    options.shared ?? "arc",
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- name helpers ------------------------------------------------------------------------------

/** The borrow operation a method or function name is: `borrow` is a shared borrow and `borrow_mut`
 *  a mutable one, the two names `BORROW_OPERATIONS` of the ownership checker reads. */
function borrowKindOf(name: string): "shared" | "mutable" | null {
  if (name === BORROW_METHOD) return "shared";
  if (name === BORROW_MUT_METHOD) return "mutable";
  return null;
}

/** The Rust spelling of a Setu name. A name that is a Rust keyword, a Rust predeclared type or
 *  macro name, `main` or a name the runtime shim uses gets one trailing underscore, at every use,
 *  so the rename is consistent and never changes what a program means. */
export function rustIdent(name: string): string {
  if (RUST_KEYWORDS.has(name) || RUST_RESERVED.has(name) || name.startsWith(RUNTIME_PREFIX)) {
    return `${name}_`;
  }
  return name;
}

/** The function type the shim defines, for a caller that wants to name it. */
export const RUST_FN_TYPE = RUNTIME_FN_TYPE;

// ---- pattern helpers ---------------------------------------------------------------------------

/** True for a pattern that matches every value, so a Rust arm carrying it needs no guard and no
 *  trailing `_` arm is added after it. */
function isCatchAll(pattern: HirPattern): boolean {
  if (pattern.kind === "wildcardPat" || pattern.kind === "identPat") return true;
  if (pattern.kind === "atPat") return isCatchAll(pattern.pattern);
  return false;
}

/** The names a match arm binds, and the field each one comes from (`null` when it binds the
 *  matched value itself). A struct field pattern nested deeper than a name is reported and binds
 *  nothing. */
function patternBindings(
  pattern: HirPattern,
): { readonly name: string; readonly field: string | null }[] {
  if (pattern.kind === "identPat") return [{ name: pattern.name, field: null }];
  if (pattern.kind === "atPat") {
    return [{ name: pattern.name, field: null }, ...patternBindings(pattern.pattern)];
  }
  if (pattern.kind === "structPat") {
    const out: { readonly name: string; readonly field: string | null }[] = [];
    for (const field of pattern.fields) {
      if (field.pattern === null) {
        out.push({ name: field.name, field: field.name });
        continue;
      }
      if (field.pattern.kind === "identPat") {
        out.push({ name: field.pattern.name, field: field.name });
      }
    }
    return out;
  }
  return [];
}

// ---- type helper -------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Rust depends on this text. */
function typeText(type: HirType): string {
  switch (type.kind) {
    case "typeRef":
      return type.args.length === 0
        ? type.name
        : `${type.name}[${type.args.map(typeText).join(", ")}]`;
    case "typeUnion":
      return `${typeText(type.left)} | ${typeText(type.right)}`;
    case "typeOptional":
      return `${typeText(type.inner)}?`;
    case "fnType":
      return `fn(${type.params.map(typeText).join(", ")}) -> ${typeText(type.result)}`;
  }
}

// ---- literal helpers ---------------------------------------------------------------------------

/** The `V` value a literal pattern compares against. */
function literalValue(literalKind: LiteralKind, text: string): string {
  switch (literalKind) {
    case "none":
      return RUNTIME_NONE;
    case "bool":
      return `V::Bool(${text === "true" ? "true" : "false"})`;
    case "rawString":
      return `V::Text(${rustString(decodeRawString(text))}.to_string())`;
    case "multilineString":
      return `V::Text(${rustString(decodeEscapes(quotedContent(text, 3)))}.to_string())`;
    case "string":
    case "char":
      return `V::Text(${rustString(decodeEscapes(quotedContent(text, 1)))}.to_string())`;
    case "byte": {
      const value = decodeByte(text);
      if (value === null) return RUNTIME_NONE;
      return `V::Int(${value})`;
    }
    case "int":
      return `V::Int(${text})`;
    case "float":
      return `V::Float(${text})`;
  }
}

/** A Rust string literal for `value`: double-quoted, with a backslash, a quote, a control
 *  character or a non-printable character escaped, so the literal is the same value whatever the
 *  source spelling was. */
function rustString(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        continue;
      case '"':
        out += '\\"';
        continue;
      case "\n":
        out += "\\n";
        continue;
      case "\r":
        out += "\\r";
        continue;
      case "\t":
        out += "\\t";
        continue;
      case "\0":
        out += "\\0";
        continue;
      default:
        break;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      out += `\\u{${code.toString(16)}}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const quote = text.charAt(0);
  const content = text.slice(quotes);
  const close = quote.repeat(quotes);
  return content.endsWith(close) ? content.slice(0, content.length - quotes) : content;
}

/** Decode the escapes a Setu string literal allows (`\\`, `\n`, `\t`, `\r`, `\0`, `\"`, `\'`,
 *  `\xNN`, `\u{...}`) to the text they stand for. An escape the lexer would reject is kept as
 *  written: the emitter never invents a value. */
function decodeEscapes(content: string): string {
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch !== "\\" || i + 1 >= content.length) {
      out += ch;
      continue;
    }
    const next = content.charAt(i + 1);
    switch (next) {
      case "n":
        out += "\n";
        i += 1;
        continue;
      case "t":
        out += "\t";
        i += 1;
        continue;
      case "r":
        out += "\r";
        i += 1;
        continue;
      case "0":
        out += "\0";
        i += 1;
        continue;
      case "\\":
        out += "\\";
        i += 1;
        continue;
      case '"':
        out += '"';
        i += 1;
        continue;
      case "'":
        out += "'";
        i += 1;
        continue;
      case "x": {
        const digits = content.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(digits)) {
          out += String.fromCharCode(Number.parseInt(digits, 16));
          i += 3;
          continue;
        }
        break;
      }
      case "u": {
        if (content.charAt(i + 2) === "{") {
          const end = content.indexOf("}", i + 3);
          const digits = end === -1 ? "" : content.slice(i + 3, end);
          const code = /^[0-9a-fA-F]+$/.test(digits) ? Number.parseInt(digits, 16) : Number.NaN;
          if (end !== -1 && Number.isFinite(code) && code <= 0x10ffff) {
            out += String.fromCodePoint(code);
            i = end;
            continue;
          }
        }
        break;
      }
      default:
        break;
    }
    out += ch;
  }
  return out;
}

/** Decode a raw string (`r"..."`, `r'...'`): only `\"` and `\\` are escapes; every other
 *  backslash is literal. */
function decodeRawString(text: string): string {
  const quote = text.charAt(1);
  const content = text.slice(2, text.endsWith(quote) ? text.length - 1 : text.length);
  let out = "";
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch === "\\" && i + 1 < content.length) {
      const next = content.charAt(i + 1);
      if (next === quote || next === "\\") {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/** The numeric value of a byte literal (`b'a'`, `b'\x7f'`), or `null` when it cannot be read. */
function decodeByte(text: string): number | null {
  if (!text.startsWith("b'")) return null;
  const inner = text.endsWith("'") ? text.slice(2, text.length - 1) : text.slice(2);
  if (inner === "\\" || inner === "\\'") return inner.charCodeAt(1);
  if (inner === "\\0") return 0;
  const hex = /^\\x([0-9a-fA-F]{2})$/.exec(inner);
  if (hex !== null) {
    const digits = hex[1];
    return digits === undefined ? null : Number.parseInt(digits, 16);
  }
  if (inner.length === 1) return inner.charCodeAt(0);
  return null;
}
