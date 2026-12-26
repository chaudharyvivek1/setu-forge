/** Setu compiler — the Go 1.22 backend: expressions, statements and declarations (WP-052).
 *
 * `emitGoModule(hir)` lowers one HIR module to Go source text. The input is the same `HirModule`
 * the JavaScript backend (`src/backend/js/emit.ts`) and the Python backend
 * (`src/backend/py/emit.ts`) take from `src/hir/lower.ts`, and the set of constructs is the one
 * those backends emit today: literals, identifiers, binary and unary operators, calls, member
 * access and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks,
 * `let`/`const`, `return`, function declarations, closures (a Setu lambda), the pipe operator,
 * string literals and the Option/Result constructors and accessors of the runtime shim. Structs,
 * enums, traits, impls and agents are a later package (E8991); `match`, `defer`, `guard`,
 * `throw` and `try` are E8992. Goroutines and channels are WP-054 and live behind the
 * `goroutines` option (`"erased"` by default, `"go"` for the mapping described under "Goroutines
 * and channels" below); error returns are WP-053 and
 * live behind the `errors` option (`"shim"` by default, `"go"` for the lowering described under
 * "Error returns" below), so the text this file emitted for WP-052 is unchanged.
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
 * ## The value model: everything is `any`
 *
 * Go is statically typed and the Setu type checker has not fed the backend yet (the HIR's type
 * slots hold the annotations as written, and a lambda parameter's slot is `null`). WP-052
 * therefore erases every Setu value to Go's `any` and lowers every operator to a helper of the
 * runtime shim (`src/backend/go/runtime.ts`) that dispatches on the dynamic type of its
 * operands. Every Setu binding is declared `var x any = ...`, every Setu function is
 * `func f(a any, b any) any`, and a Go value that is a lambda keeps its Go function type so that
 * a call to it compiles. Typed emission — a Go struct per Setu struct, a Go `int` per Setu `int`,
 * generics for monomorphised types (BACK-005) — is the package that maps Setu types, and it
 * replaces this erasure rather than adding to it.
 *
 * ## What is emitted
 *
 *   - the header comment, then `package main`;
 *   - the import block (`fmt`, `reflect`, `sort`, `strconv`, `strings`), the five packages the
 *     runtime shim uses, when the runtime is inline. A Go file that imports a package it does
 *     not use does not compile, and the shim uses every one of them;
 *   - the runtime shim (`src/backend/go/runtime.ts`), in the same file and the same package, so
 *     `go run module.go` compiles the module on its own — no second directory, no `go.mod`, no
 *     import path to resolve;
 *   - every function declaration as a `func` with one `any` parameter per Setu parameter and
 *     `any` as its result. Types, generics and effect annotations are erased. A function body
 *     ends in a `return`, so the emitted function always satisfies Go's missing-return rule: the
 *     block's value expression is the returned value, and a body with no value ends in
 *     `return nil` (a Setu function that falls off the end of its body is a Setu type error
 *     anyway, and WP-053 replaces this with an error return);
 *   - every module-level `const` as a package-level `var NAME any = ...`;
 *   - the module initialiser (the top-level statements) as the body of `func main()`, last, so it
 *     can call what is declared above it;
 *   - `let`/`let mut` as `var name any = init`; a `let` with no initialiser as `var name any`
 *     (Go's zero value is `nil`, which the definite-assignment rule then guards). Immutability is
 *     the compiler's business, not the emitted text's — Go has no `const` for a runtime value;
 *   - `if`/`else if`/`else`, `while` as `for cond { }`, `for name in iterable` as
 *     `for _, name := range setuIter(iterable) { }` (a wildcard pattern as `for range ...`), a
 *     nested block as a Go block `{ ... }`, `return` as `return value` or `return nil`;
 *   - a closure (a Setu lambda) as a Go function literal `func(x any) any { ... }`, called
 *     directly, because the variable it is bound to keeps the function type;
 *   - an `if` expression as an immediately-invoked function literal:
 *     `func() any { if cond { return a } else { return b } }()`;
 *   - a pipe `left |> right` as `right(left)` — the direct form of the plan's desugaring;
 *   - `true`/`false` as Go's `true`/`false`; `none` and a bare `None` as `setuNoneValue`; an int
 *     or float literal as written; a string literal re-encoded as a Go string literal, so the
 *     value is the same whatever escapes the source used; a triple-quoted string as a Go string
 *     literal of its decoded content; a raw string as the string its raw escapes decode to; a
 *     char literal as a one-character Go string; a byte literal as its numeric value;
 *   - every operator as a runtime helper: `+ - * / %` as `setuAdd/setuSub/setuMul/setuDiv/setuMod`
 *     (`/` on two ints is Go's integer division), `< <= > >=` as `setuLt/setuLe/setuGt/setuGe`,
 *     `==`/`!=` as `setuEq(a, b)` / `!setuEq(a, b)` because Setu equality is structural, `!` as
 *     `setuNot`, unary `-`/`+` as `setuNeg`/`setuPos`, `and`/`or` as
 *     `setuTruthy(a) && setuTruthy(b)` / `setuTruthy(a) || setuTruthy(b)` (short-circuiting is
 *     preserved: Go's `&&` evaluates its right operand lazily), and `a ?? b` as
 *     `setuUnwrapOr(a, b)`, the default of an absent Option;
 *   - a condition that is not already a comparison or a negation is wrapped in `setuTruthy`,
 *     because a Go `if` needs a `bool` and the erased value is an `any`;
 *   - `x[i]` as the bounds-checked `setuIndex(x, i)`, `x[i] = v` as `setuIndexSet(x, i, v)`, and
 *     `p.x` / `p.x = v` as `setuField(p, "x")` / `setuFieldSet(p, "x", v)`;
 *   - `Some`/`Ok`/`Err` as `setuSome`/`setuOk`/`setuErr`; the accessors
 *     `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/`.expect`/`.isSome`/`.isNone`/`.isOk`/
 *     `.isErr` as the shim's functions (`x.unwrapOr(0)` becomes `setuUnwrapOr(x, 0)`);
 *   - `print(x)` as `setuPrint(x)`, which writes the Setu printable form;
 *   - an expression statement as `_ = expr`, Go's discard, because Go rejects a value that is
 *     evaluated and not used — except a `print` call, which returns nothing and stands alone;
 *   - a Setu name that is a Go keyword, a predeclared Go name, `main` or a name the runtime shim
 *     uses is emitted with one trailing underscore (`func` -> `func_`), at every use: a
 *     declaration, a reference, a parameter and a `for` binding. The rule is applied
 *     consistently, so the rename never changes what a program means.
 *
 * ## Error returns: `errors: "go"` (WP-053)
 *
 * BACK-005 maps a Setu exception to a Go error return. Setu's errors are values, not exceptions:
 * `Result[T, E]`. With `errors: "go"` the emitter lowers that one type at the function boundary,
 * and leaves the rest of the WP-052 value model alone:
 *
 *   - a function whose declared result is `Result[T, E]` is emitted with Go's `(T, error)`
 *     result: `func f(a any) (any, error)`. T is erased to `any` like every other Setu value
 *     (there is no type mapping yet) and E is Go's `error`;
 *   - `return Ok(x)` is `return x, nil`; `return Err(e)` is `return nil, setuErrorOf(e)` — the
 *     zero value of T is `nil`, the zero of `any` — and a bare `return`, or a body that falls off
 *     its end, is `return nil, nil`;
 *   - a `return` of a call of another Result-returning function is Go's own `return f(args)`,
 *     which passes both results on: the shape Go gives error propagation;
 *   - a `return` of anything else goes through `setuToResult(v)`, which reads a Setu Result value
 *     (the shim's `ok`/`err` tag) as the pair and passes any other value through as a success. A
 *     Result that travelled through an if-expression or a local binding therefore still lands in
 *     the pair;
 *   - a call of a Result-returning function at a statement boundary (`let x = f(..)`, `x = f(..)`,
 *     `f(..)` alone) is checked: the pair is bound to `setuResultValue, setuResultErr` in a block
 *     of its own, then `if setuResultErr != nil { return nil, setuResultErr }` inside a
 *     Result-returning function, and `if setuResultErr != nil { setuFail(setuResultErr.Error()) }`
 *     — the panic every helper reports through — anywhere else, because a function that does not
 *     return Result has no error to return;
 *   - a call in expression position (an argument, an operand) cannot be a two-valued expression
 *     in Go, so it is `setuMust(f(args))`: the same check, reported through the same panic;
 *   - inside a function body a Result value is still the runtime shim's tag: `let r = Ok(n)` is
 *     `var r any = setuOk(n)` and `r.isOk()`/`r.unwrap()` keep working. Go's `(T, error)` is the
 *     function boundary only.
 *
 * `?` (LANG-068) is the propagation operator, and the HIR has no node for it: `src/hir/lower.ts`
 * reports E2903 and lowers the operand in its place. So there is no `?` in the HIR for this
 * emitter to lower, and the propagation is emitted at every checked call site instead — the
 * `if setuResultErr != nil { return nil, setuResultErr }` above is what `x?` would have become.
 * When the HIR gains a node for it, the lowering is that same check at the place the node sits.
 *
 * The mode is one option: `errors: "shim"` (the default) is WP-052's lowering, byte for byte,
 * where a Result is the shim's tag and a function returns `any`. `errors: "go"` changes the
 * signature of a Result-returning function and its call sites, and nothing else: a function that
 * returns `int` or `Option[T]` is emitted exactly as before.
 *
 * ## Goroutines and channels (`goroutines: "go"`, WP-054)
 *
 * BACK-005's feature matrix maps Setu's `async` construct to a goroutine, and the language
 * reference maps a channel to Go's `chan`: a channel is a `chan T`, a send is `ch <- v` and a
 * receive is `<-ch`. The mapping itself lives in `src/backend/go/concurrency.ts` (the table
 * `GO_CONCURRENCY_MAPPING` and the emitter-level functions the mapping is written with); this is
 * what the emitter writes in the `goroutines: "go"` mode.
 *
 * An `async fn` is a Go function that returns its task handle at once. Its body is the body of a
 * function literal that a `go func() { ... }()` statement runs, and the handle is a `chan any` of
 * capacity 1 that the goroutine sends the body's value on:
 *
 *   func total(n any) any {
 *       setuChan := make(chan any, 1)
 *       go func() {
 *           setuChan <- func() any {
 *               return sum
 *           }()
 *       }()
 *       return setuChan
 *   }
 *
 * The capacity of 1 is what makes the goroutine safe to start even when the handle is never
 * awaited: the send never blocks. An await is one receive from that channel, which the shim's
 * `setuAwait(handle)` does; Setu source cannot spell `await` yet (the parser rejects the keyword
 * and the HIR has no node for it), so `setuAwait` is reached from Go, exactly as the Java
 * backend's `SetuRuntime.await` is. `spawn { ... }` does not parse either, so `goSpawnOpen` /
 * `goSpawnClose` — the two lines an async body is wrapped in — are the emitter-level form the
 * node will lower to.
 *
 * The channel constructs *are* in the HIR, because the front end already parses them as ordinary
 * types, calls and method calls, and the mode maps them:
 *
 *   channel[int] as a type      chan any (a parameter or a let annotated with it)
 *   channel[int](capacity: 16)  make(chan any, 16); channel[int]() is make(chan any)
 *   tx.send(v), in a statement  tx <- v
 *   tx.send(v), in a value      setuSend(tx, v), because Go has no send expression
 *   rx.recv()                   <-tx
 *
 * A send or a receive is mapped only on a receiver the emitter knows is a channel: a parameter
 * or a `let` annotated `channel[T]`, or a `let` bound to a channel constructor. Anything else
 * keeps the WP-052 treatment (`setuMethodCall` and E8994), because this backend has no struct
 * methods of its own and so cannot tell a `send` method from a channel's. A `let` bound to a
 * channel keeps the channel type (`var tx chan any = make(chan any, 16)`) rather than `any`,
 * because Go rejects a send on an `any`.
 *
 * The mode is one option, `goroutines`: `"erased"` (the default) is the WP-052 treatment, byte
 * for byte, where an `async fn` is reported E8992 and emitted as an ordinary `func` and a
 * channel is a call the backend does not map; `"go"` is the mapping above. The concurrency
 * helpers (`GO_CONCURRENCY_SOURCE`) are spliced into the runtime shim only when the mode is on
 * and the module uses a concurrency construct, so no other module's text changes.
 *
 * Gaps of the mode:
 *
 *   - a task handle is `any` like every other Setu value, so an await on something that is not a
 *     task panics at the `setuAwait` type check rather than failing to compile;
 *   - the task's value and a channel's element are erased to `any`, so no Go type checks a send;
 *   - a receive on a closed channel yields `nil`, Go's zero value for `any`, not the Setu `none`
 *     the channels reference asks for (`docs/setu-plan/01-language/reference/channels.md`).
 *     Go's two-value receive is the form that tells the two apart; the emitted `<-ch` does not
 *     use it, and this is recorded as a gap rather than hidden;
 *   - `spawn`, `await` and a task group have no HIR node, so nothing in a Setu module can reach
 *     them: `spawn { ... }` and `await(x)` are parse errors (E2001), and a task group is an
 *     agent's `task` item, which is E8991;
 *   - in `errors: "go"` mode an `async fn` still returns the handle as `any`, not `(any, error)`:
 *     the body's value travels on the task channel, so the pair has nothing to carry and a
 *     Result value in an async body is the shim's tag. A synchronous Result-returning function
 *     is unaffected by the mode.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Go and reported with a stable
 * E89xx diagnostic, so the caller can see that the output is incomplete. E89xx is the range the
 * backends own: the JavaScript backend holds E8901-E8911, the TypeScript backend E8951-E8960, the
 * Python backend E8971-E8975, and the Go backend takes the next free block, E8991-E8997.
 *
 *   E8991  a declaration this package does not emit (struct, enum, trait, impl, agent)
 *   E8992  an expression or statement this package does not emit (`match`, `defer`, `guard`,
 *          `throw`, `try`, an `async fn` in the default `goroutines: "erased"` mode, an
 *          assignment used as an expression, a
 *          compound assignment to an index or a field, a for-loop pattern other than a name or
 *          `_`, a pipe whose right side is not callable, a byte literal the emitter cannot read)
 *   E8993  an operator with no Go mapping
 *   E8994  a call target with no Go form: the callee is not a function this module declares, a
 *          lambda binding, a runtime helper or a builtin the backend maps. The call is still
 *          emitted as `setuUnsupported(...)`, so the arguments are evaluated and the failure is a
 *          panic at the point of the call rather than a Go compile error somewhere else
 *   E8995  an import emitted without a module binding (the standard library is not mapped to Go
 *          packages yet; the import is kept as a comment)
 *   E8996  a named call argument (Go has no named arguments; the value is emitted in positional
 *          order, the name is dropped)
 *   E8997  a Result-returning function used as a value in `errors: "go"` mode (its Go type is
 *          `func(...) (any, error)`, so a call through the value cannot be checked)
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - everything is `any`, so no Go type is checked at compile time: a Setu type error surfaces as
 *     a runtime panic from a helper, not as a Go compile error. Typed emission arrives with the
 *     package that maps Setu types;
 *   - a failing helper panics (`setu: ...`). BACK-005 maps Setu exceptions to error returns: that
 *     is the `errors: "go"` mode of WP-053, which lowers a Result-returning function and its call
 *     sites to Go's `(T, error)`; `throw`/`try`/`catch` are still E8992, and in the default mode
 *     a failing helper still panics;
 *   - `async fn` is E8992 in the default `goroutines: "erased"` mode: goroutines and channels
 *     are WP-054 and live behind `goroutines: "go"` (see "Goroutines and channels" above). The
 *     function is still emitted, as an ordinary `func`;
 *   - a struct or an enum is E8991, so a field is reachable only on a `map[string]any` the module
 *     was handed from elsewhere: `p.x` emits `setuField(p, "x")`, which reads a record;
 *   - an index read is bounds-checked by the shim (`setuIndex`), so a Go slice does not panic on
 *     an out-of-range index — the shim's own check reports it first;
 *   - `/` on two ints is Go's integer division (the JavaScript and Python backends divide to a
 *     float); `%` is defined for ints only;
 *   - a comparison of two ints is exact; a comparison of a Setu `int` with a `float64` goes
 *     through `float64`, so two ints beyond 2^53 that differ only in the last bits compare equal;
 *   - a `let` binding the module never mentions, a `for` binding the loop body never mentions and
 *     a `let` with no initialiser and no use are Go's own "declared and not used" errors: the
 *     emitter adds `_ = name` for a `let` the enclosing function never mentions and for a `for`
 *     binding the loop body never mentions, and reports nothing for it (the emitted Go compiles);
 *   - a Setu name that is `print` is emitted as `print_`, while a call to `print` is the standard
 *     library's print (`setuPrint`): the two do not meet;
 *   - a parameter the Setu source annotated as a function type keeps its Go function type
 *     (`fn(int) -> int` becomes `func(any) any`), so a call through it compiles; a value whose
 *     Setu type is not a function type is `any`, and a call to it is E8994 rather than a Go
 *     compile error. A function value returned by a call is `any` for the same reason;
 *   - `print` has no result, so a `print` call is a statement: the emitter stands it alone and
 *     never puts it in a value position. `let x = print(1)` is therefore emitted as
 *     `var x any = setuPrint(1)`, which Go rejects — a Setu type error in the first place;
 *   - two `let`s of one name in one Go block are a Go redeclaration error: Setu allows a shadowing
 *     `let` in the same block, and the emitted Go does not;
 *   - `match` is E8992, so an Option or a Result can be built, compared, unwrapped and printed
 *     but not destructured;
 *   - types, generics and effects are erased: no Go type declaration is emitted yet.
 *
 * Gaps of the `errors: "go"` mode in particular:
 *
 *   - T is `any`, so the value half of the pair is not typed and `return nil, nil` is the zero
 *     value of every T. E is Go's `error` whatever the Setu error type is; the payload is kept
 *     inside `setuError`, whose `Error()` is the Setu printable form, and it is not typed;
 *   - an error that reaches a function that does not return Result — `main`, or any function
 *     whose declared result is not Result — cannot be returned, so the emitted Go panics with
 *     the error's message (`setuFail`). That is the honest form of the failure, not a silent
 *     drop, but it is a panic and not a Go error the caller of `main` could inspect;
 *   - a call of a Result-returning function in expression position is `setuMust(f(args))` and
 *     panics on an error for the same reason: Go has no two-valued expression, and the emitter
 *     does not hoist the call into a temporary in front of its statement;
 *   - a Result-returning function used as a value (rather than called) is E8997: its Go type is
 *     `func(...) (any, error)`, so a call through the binding could not be checked;
 *   - a lambda's Go type is `func(...) any`, so a `return` inside a lambda that sits in a
 *     Result-returning function returns one value, and a checked call inside it reports the
 *     error rather than propagating it out of the enclosing function;
 *   - `?` has no HIR node (`src/hir/lower.ts` reports E2903 and drops it), so propagation is
 *     emitted per checked call site and there is nothing to emit for the operator itself;
 *   - the Go `error` a Result-returning function returns is not comparable to a Setu value: a
 *     Setu `Err(e)` payload is reachable through the Go error's `Error()` text (or the
 *     `setuError` value), not through `.unwrapErr()` on a Result tag, because the pair has no
 *     tag. A caller that wants the tag back is in the default `errors: "shim"` mode;
 *   - a module in `errors: "go"` mode is not a superset of the same module in `errors: "shim"`:
 *     the two signatures differ, so a caller of the emitted Go must pick one.
 *
 * Plan: BACK-005 (Go backend), PASS-036 (code emitter), WP-052, WP-053, WP-054.
 */

import type { DiagnosticSpec } from "../../diagnostics/record.js";
import type { Diagnostic, Span } from "../../frontend/token.js";
import type {
  HirArg,
  HirAssign,
  HirBinary,
  HirBlock,
  HirCall,
  HirDeclaration,
  HirExpr,
  HirFunction,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLetStmt,
  HirLiteral,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import { hirChildren, type HirNode } from "../../hir/hir.js";
import {
  CAPACITY_ARG,
  CHANNEL_TYPE_NAME,
  RECV_METHOD,
  SEND_METHOD,
  TASK_CHANNEL,
  goChannelNew,
  goChannelType,
  goRecv,
  goSend,
  goSendCall,
  goSpawnClose,
  goSpawnOpen,
} from "./concurrency.js";
import {
  RUNTIME_IMPORTS,
  RUNTIME_NONE,
  RUNTIME_PREFIX,
  runtimeLines,
} from "./runtime.js";

/** The diagnostic codes the Go emitter reports. E89xx is the range the backends own; the Go
 *  backend takes the free block after the Python backend's E8971-E8975. */
export type GoBackendDiagnosticCode =
  | "E8991"
  | "E8992"
  | "E8993"
  | "E8994"
  | "E8995"
  | "E8996"
  | "E8997";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const GO_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<GoBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8991: {
    code: "E8991",
    severity: "error",
    title: "Declaration not emitted by the Go backend yet",
    cause:
      "The declaration is a kind the Go backend does not emit: it emits functions and constants only.",
    fix:
      "Keep the declaration in a module this backend does not have to emit yet, or wait for the work package that emits it.",
  },
  E8992: {
    code: "E8992",
    severity: "error",
    title: "Construct not emitted by the Go backend yet",
    cause: "The construct has no Go form among the expressions and statements this backend covers.",
    fix:
      "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8993: {
    code: "E8993",
    severity: "error",
    title: "Operator has no Go mapping",
    cause: "The operator is not one of the operators the Go backend maps.",
    fix: "Use an operator from the precedence table that the Go target maps.",
  },
  E8994: {
    code: "E8994",
    severity: "error",
    title: "Call target has no Go form",
    cause:
      "The callee is not a function this module declares, a lambda binding, a runtime helper or a builtin the backend maps.",
    fix:
      "Call a function this module declares, or wait for the work package that maps the standard library.",
  },
  E8995: {
    code: "E8995",
    severity: "error",
    title: "Import not mapped by the Go backend",
    cause:
      "The standard library is not lowered to Go packages yet, so the import is kept as a comment only.",
    fix:
      "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E8996: {
    code: "E8996",
    severity: "error",
    title: "Named argument has no Go form",
    cause:
      "Go has no named arguments, so the argument value is emitted in positional order and its name is dropped.",
    fix: "Pass the argument positionally, or wait for the package that maps named arguments.",
  },
  E8997: {
    code: "E8997",
    severity: "error",
    title: "Result-returning function used as a value",
    cause:
      "In error-return mode a function that returns Result[T, E] has Go's (T, error) signature, so a use of it as a value has no checkable Go type.",
    fix:
      "Call the function directly, or wrap it in a lambda, and wait for the package that lowers function values with error returns.",
  },
};

/** Options of one emit run. */
export interface GoEmitOptions {
  /** `"inline"` (the default) puts the runtime shim and its imports in the emitted file, so
   *  `go run module.go` compiles it on its own; `"none"` omits both, for a caller that links the
   *  shim in as a file of the same package. */
  readonly runtime?: "inline" | "none";
  /** How a Setu `Result[T, E]` is lowered (WP-053).
   *
   *  `"shim"` (the default) is the WP-052 value model: a Result is the runtime shim's tag, the
   *  function still returns `any`, and the caller unwraps or tests the tag. The text WP-052's
   *  tests assert is this mode, byte for byte.
   *
   *  `"go"` is Go's own error return: a function whose declared result is `Result[T, E]` is
   *  emitted as `func f(params) (any, error)` (T erased to `any` like every other Setu value, E
   *  carried as Go's `error`), `return Ok(x)` as `return x, nil`, `return Err(e)` as
   *  `return nil, setuErrorOf(e)`, and every call of such a function at a statement boundary is
   *  checked (`if setuResultErr != nil { ... }`). The header of this file states the mode's
   *  rules and its gaps. */
  readonly errors?: "shim" | "go";
  /** How a Setu concurrency construct is lowered (WP-054).
   *
   *  `"erased"` (the default) is the WP-052 treatment, byte for byte: an `async fn` is reported
   *  E8992 and emitted as an ordinary Go function, and a channel is a call or a method this
   *  backend does not map (E8994).
   *
   *  `"go"` is the mapping of `docs/setu-plan/04-backends/go.md` and
   *  `src/backend/go/concurrency.ts`: an `async fn` returns its task handle at once and its body
   *  runs in a `go func() { ... }()` goroutine; `channel[T]` is a `chan any`, the constructor is
   *  `make(chan any, n)`, a send is `ch <- v` and a receive is `<-ch`. The header of this file
   *  states the mode's rules and its gaps. */
  readonly goroutines?: "erased" | "go";
}

/** The result of emitting one module: the Go text and the pass's own diagnostics. */
export interface GoEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- operators ---------------------------------------------------------------------------------

/** The binary operators that lower to one runtime helper of the same shape. */
const BINARY_HELPERS: Readonly<Record<string, string>> = {
  "+": "setuAdd",
  "-": "setuSub",
  "*": "setuMul",
  "/": "setuDiv",
  "%": "setuMod",
  "<": "setuLt",
  "<=": "setuLe",
  ">": "setuGt",
  ">=": "setuGe",
};

/** The comparison and logical operators whose result is already a Go `bool`, so a condition
 *  built from one needs no `setuTruthy` wrapper. */
const BOOL_OPS: ReadonlySet<string> = new Set(["<", "<=", ">", ">=", "==", "!=", "and", "or"]);

/** The unary operators that lower to a runtime helper. */
const UNARY_HELPERS: Readonly<Record<string, string>> = {
  "!": "setuNot",
  "-": "setuNeg",
  "+": "setuPos",
};

/** The assignment operators, which the emitter maps to an assignment or a runtime helper. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "setuSome",
  Ok: "setuOk",
  Err: "setuErr",
};

/** The Option/Result methods that map to the runtime shim: the accessors and the testers. Every
 *  other method name is reported (E8994) and emitted as `setuMethodCall`, because Go has no
 *  dynamic dispatch on an erased value. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "setuUnwrap",
  unwrapOr: "setuUnwrapOr",
  unwrapOrElse: "setuUnwrapOrElse",
  unwrapErr: "setuUnwrapErr",
  expect: "setuExpect",
  isSome: "setuIsSome",
  isNone: "setuIsNone",
  isOk: "setuIsOk",
  isErr: "setuIsErr",
};

// ---- names -------------------------------------------------------------------------------------

/** The Go keywords. A Setu name spelled like one is emitted with a trailing underscore. */
const GO_KEYWORDS: ReadonlySet<string> = new Set([
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "type",
  "var",
]);

/** Go's predeclared identifiers, plus `main`: the emitter's own code and the shim's use these
 *  names, and a Setu declaration of one would shadow a type the emitted file needs. */
const GO_RESERVED: ReadonlySet<string> = new Set([
  "any",
  "append",
  "bool",
  "byte",
  "cap",
  "clear",
  "close",
  "comparable",
  "complex",
  "complex64",
  "complex128",
  "copy",
  "delete",
  "error",
  "false",
  "float32",
  "float64",
  "imag",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "iota",
  "len",
  "main",
  "make",
  "max",
  "min",
  "new",
  "nil",
  "panic",
  "print",
  "println",
  "real",
  "recover",
  "rune",
  "string",
  "true",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uintptr",
]);

const INDENT = "\t";

/** The emitter of one module. One instance per call: no state is shared between runs. */
class GoEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module-level functions, so a call knows what it may emit by name. */
  private readonly functions: Set<string> = new Set();

  /** The scopes of the lambdas bound in the function being emitted, innermost last. */
  private readonly scopes: Set<string>[] = [];

  /** The channel bindings of the function being emitted, innermost last: a parameter or a `let`
   *  the emitter knows holds a Setu channel, so a `send` or a `recv` on it is Go's send or
   *  receive. Only the `goroutines: "go"` mode fills this in (WP-054). */
  private readonly channelScopes: Set<string>[] = [];

  /** The names the body of the function being emitted mentions, so an unused `let` can be
   *  discarded explicitly (Go rejects a local that is declared and not used). */
  private mentioned: Set<string> | null = null;

  /** The module's functions whose declared result is `Result[T, E]`: the ones the `errors: "go"`
   *  mode gives Go's `(any, error)` signature, and the ones a call site checks. */
  private readonly resultFunctions: Set<string> = new Set();

  /** True while the statements being emitted are the body of a Result-returning function in
   *  `errors: "go"` mode, so a `return` has two operands and a checked call propagates by
   *  returning. False inside a lambda or an if-expression closure, whose Go type is
   *  `func(...) any` and which therefore cannot return an error. */
  private resultReturn = false;

  constructor(
    private readonly inlineRuntime: boolean,
    private readonly goErrors: boolean,
    private readonly goroutines: boolean,
  ) {}

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Go backend (WP-052). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line("");
    this.line("package main");
    if (this.inlineRuntime) {
      this.line("");
      this.line("import (");
      for (const path of RUNTIME_IMPORTS) this.line(`${INDENT}"${path}"`);
      this.line(")");
    }
    for (const declaration of module.declarations) {
      if (declaration.kind !== "function") continue;
      this.functions.add(declaration.name);
      // An async function in the goroutine mode returns its task handle as `any`, never Go's
      // `(any, error)` pair: the body's value travels on the task channel, not on a return.
      if (this.goroutines && declaration.async) continue;
      if (isResultType(declaration.returnType)) this.resultFunctions.add(declaration.name);
    }
    this.emitImports(module);
    if (this.inlineRuntime) {
      this.line("");
      const concurrency = this.goroutines && moduleUsesConcurrency(module);
      for (const runtimeLine of runtimeLines({ concurrency })) this.line(runtimeLine);
    }
    if (module.declarations.length > 0) {
      this.line("");
      this.line("// ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    this.line("");
    this.line("// ---- module initialiser ----");
    this.line("func main() {");
    this.mentioned = mentionedNames(module.init);
    this.pushScope();
    this.emitBlockBody(module.init, 1, "discard");
    this.popScope();
    this.mentioned = null;
    this.line("}");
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

  /** The import section: an import is not mapped to a Go package yet, so it is a comment and an
   *  E8995 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8995", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Go backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const": {
        const value = declaration.value;
        const callable = this.isCallable(value);
        const text = this.expr(value);
        if (callable) this.bindFunction(declaration.name);
        this.line(
          callable
            ? `var ${goIdent(declaration.name)} = ${text}`
            : `var ${goIdent(declaration.name)} any = ${text}`,
        );
        this.line("");
        return;
      }
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)}: erased, a type alias is not a distinct type.`,
        );
        this.line("");
        return;
      default:
        this.report("E8991", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Go backend yet.`,
        );
        this.line("");
        return;
    }
  }

  private emitFunction(fn: HirFunction): void {
    if (fn.async && !this.goroutines) this.report("E8992", fn.span, `async fn '${fn.name}'`);
    const params = fn.params
      .map((param) => `${goIdent(param.name)} ${goParamType(param.type, this.goroutines)}`)
      .join(", ");
    // `errors: "go"`: a function that returns Result[T, E] has Go's (T, error) result, with T
    // erased to `any` like every other Setu value and E carried as Go's `error`.
    const result = this.goErrors && this.resultFunctions.has(fn.name);
    this.line(`func ${goIdent(fn.name)}(${params}) ${result ? "(any, error)" : "any"} {`);
    this.mentioned = mentionedNames(fn.body);
    this.pushScope();
    for (const param of fn.params) {
      if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
      if (this.goroutines && param.type !== null && isChannelType(param.type)) {
        this.bindChannel(param.name);
      }
    }
    const outer = this.resultReturn;
    this.resultReturn = result;
    if (fn.async && this.goroutines) this.emitGoroutineBody(fn.body);
    else this.emitBlockBody(fn.body, 1, "return");
    this.resultReturn = outer;
    this.popScope();
    this.mentioned = null;
    this.line("}");
    this.line("");
  }

  /** The body of an `async fn` in the `goroutines: "go"` mode (WP-054): a task channel of capacity
   *  1, the body as a function literal that a `go func() { ... }()` statement runs and sends the
   *  literal's value on the channel, and the channel returned as the task handle. The capacity of
   *  1 is what makes the goroutine safe to start when the handle is never awaited: the send never
   *  blocks. The body is an ordinary block inside the literal, so it may block. */
  private emitGoroutineBody(body: HirBlock): void {
    this.line(`${TASK_CHANNEL} := ${goChannelNew("1")}`, 1);
    this.line(goSpawnOpen(), 1);
    this.line(`${TASK_CHANNEL} <- func() any {`, 2);
    this.pushScope();
    this.emitBlockBody(body, 3, "return");
    this.popScope();
    this.line("}()", 2);
    this.line(goSpawnClose(), 1);
    this.line(`return ${TASK_CHANNEL}`, 1);
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a lambda, a loop, a branch or a block: its statements, then the
   *  block's value. A function body (`mode: "return"`) ends in a `return`, always — the value
   *  when the block has one, `nil` otherwise, so the emitted function satisfies Go's
   *  missing-return rule. A control-flow body (`mode: "discard"`) drops the value with `_ =`,
   *  Go's discard. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    const before = this.lines.length;
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value !== null) {
      if (value.kind === "assign") {
        this.emitAssign(value, depth);
        if (mode === "return") {
          const place = this.placeText(value);
          this.line(
            this.resultReturn ? `return setuToResult(${place})` : `return ${place}`,
            depth,
          );
        }
        return;
      }
      if (this.isPrintCall(value)) {
        // `setuPrint` returns nothing, so it can never be a `return` operand: the call stands
        // alone and the body returns `nil`.
        this.line(this.expr(value), depth);
        if (mode === "return") {
          this.line(this.resultReturn ? "return nil, nil" : "return nil", depth);
        }
        return;
      }
      if (mode === "return" && this.resultReturn) {
        this.line(this.resultReturnText(value), depth);
        return;
      }
      const text = this.expr(value);
      if (mode === "return") this.line(`return ${text}`, depth);
      else this.discard(value, text, depth);
      return;
    }
    // A body that already ends in a `return` needs no second one; Go's terminating-statement
    // rule accepts an unreachable statement, but the emitted file reads better without it. A
    // `return` whose value is a multi-line expression (a lambda, an if expression) does not end
    // the emitted lines with `return`, so the last statement is checked as well.
    const last = block.statements[block.statements.length - 1];
    const returned = last !== undefined && last.kind === "returnStmt";
    if (mode === "return" && !returned && !this.endsInReturn(before)) {
      this.line(this.resultReturn ? "return nil, nil" : "return nil", depth);
    }
  }

  /** True when the lines emitted since `before` end in a `return` statement. */
  private endsInReturn(before: number): boolean {
    for (let i = this.lines.length - 1; i >= before; i -= 1) {
      const text = this.lines[i];
      if (text === undefined || text.length === 0) continue;
      return text.trimStart().startsWith("return ");
    }
    return false;
  }

  /** Emit an expression whose value is not used. Go rejects an expression statement that is not
   *  a call, so everything but a `print` call is assigned to the blank identifier. */
  private discard(node: HirExpr, text: string, depth: number): void {
    if (this.isPrintCall(node)) {
      this.line(text, depth);
      return;
    }
    this.line(`_ = ${text}`, depth);
  }

  /** True for a call to the standard library's `print`, which the shim's `setuPrint` binds to a
   *  Go function with no result. Such a call stands alone as a statement and is never an
   *  operand, because Go rejects a call with no value in a value position. */
  private isPrintCall(node: HirExpr): boolean {
    return node.kind === "call" && node.callee.kind === "ident" && node.callee.name === "print";
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const name = goIdent(stmt.name);
        // WP-054: a `let` bound to a channel constructor, or annotated `channel[T]`, keeps the
        // channel type — Go rejects a send on an `any` — and is remembered as a channel, so a
        // `send` or a `recv` on it is Go's send or receive.
        const channel = this.goroutines && this.channelBinding(stmt);
        if (stmt.initializer === null) {
          this.line(channel ? `var ${name} ${goChannelType("any")}` : `var ${name} any`, depth);
          this.discardUnusedBinding(stmt.name, name, depth);
          return;
        }
        if (this.isResultCall(stmt.initializer)) {
          // `errors: "go"`: the call is checked, so the error is returned (in a Result-returning
          // function) or reported (anywhere else) before the binding is used.
          this.line(`var ${name} any`, depth);
          this.emitCheckedCall(
            this.call(stmt.initializer),
            name === "_" ? "" : `${name} = setuResultValue`,
            depth,
          );
          if (name !== "_") this.discardUnusedBinding(stmt.name, name, depth);
          return;
        }
        const callable = this.isCallable(stmt.initializer);
        const text = this.expr(stmt.initializer);
        if (callable) this.bindFunction(stmt.name);
        this.line(
          channel
            ? `var ${name} ${goChannelType("any")} = ${text}`
            : callable
              ? `var ${name} = ${text}`
              : `var ${name} any = ${text}`,
          depth,
        );
        this.discardUnusedBinding(stmt.name, name, depth);
        return;
      }
      case "exprStmt": {
        const expression = stmt.expression;
        if (expression.kind === "assign") {
          this.emitAssign(expression, depth);
          return;
        }
        // WP-054: `tx.send(v)` as a statement is Go's send statement `tx <- v`.
        if (this.goroutines && expression.kind === "call" && this.emitChannelSend(expression, depth)) {
          return;
        }
        if (this.isResultCall(expression)) {
          this.emitCheckedCall(this.call(expression), "", depth);
          return;
        }
        this.discard(expression, this.expr(expression), depth);
        return;
      }
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`for ${this.cond(stmt.condition)} {`, depth);
        this.pushScope();
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
      case "forStmt":
        this.emitForStmt(stmt.pattern, stmt.iterable, stmt.body, stmt.span, depth);
        return;
      case "returnStmt":
        if (this.resultReturn) {
          this.line(this.resultReturnText(stmt.value), depth);
          return;
        }
        this.line(
          stmt.value === null ? "return nil" : `return ${this.expr(stmt.value)}`,
          depth,
        );
        return;
      case "tryStmt":
        this.report("E8992", stmt.span, "'try'");
        this.line("// try/catch is not emitted by the Go backend yet.", depth);
        return;
      case "throwStmt":
        this.report("E8992", stmt.span, "'throw'");
        this.line("// throw is not emitted by the Go backend yet.", depth);
        return;
      case "deferStmt":
        this.report("E8992", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Go backend yet.", depth);
        return;
      case "guardStmt":
        this.report("E8992", stmt.span, "'guard'");
        this.line("// guard is not emitted by the Go backend yet.", depth);
        return;
      case "block":
        this.line("{", depth);
        this.pushScope();
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.popScope();
        this.line("}", depth);
        return;
    }
  }

  /** `for _, name := range setuIter(iterable) { ... }`. A wildcard pattern binds nothing, so the
   *  loop is Go's `for range`. A binding the loop body never mentions gets `_ = name`, because Go
   *  rejects a variable that is declared and not used. */
  private emitForStmt(
    pattern: HirPattern,
    iterable: HirExpr,
    body: HirBlock,
    span: Span,
    depth: number,
  ): void {
    const items = `setuIter(${this.expr(iterable)})`;
    if (pattern.kind === "identPat" && pattern.name !== "_") {
      const name = goIdent(pattern.name);
      this.line(`for _, ${name} := range ${items} {`, depth);
      this.pushScope();
      if (!mentionedNames(body).has(pattern.name)) this.line(`_ = ${name}`, depth + 1);
      this.emitBlockBody(body, depth + 1, "discard");
      this.popScope();
      this.line("}", depth);
      return;
    }
    if (pattern.kind !== "identPat" && pattern.kind !== "wildcardPat") {
      this.report("E8992", span, `for-loop pattern '${pattern.kind}'`);
    }
    this.line(`for range ${items} {`, depth);
    this.pushScope();
    this.emitBlockBody(body, depth + 1, "discard");
    this.popScope();
    this.line("}", depth);
  }

  /** `if` with its `else if` chain. Go requires the `}` and the `else` on one line, so the brace
   *  and the next keyword are written together. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if ${this.cond(current.condition)} {`, depth);
    this.pushScope();
    this.emitBlockBody(current.then, depth + 1, "discard");
    this.popScope();
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`} else if ${this.cond(current.condition)} {`, depth);
        this.pushScope();
        this.emitBlockBody(current.then, depth + 1, "discard");
        this.popScope();
        continue;
      }
      this.line("} else {", depth);
      this.pushScope();
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.popScope();
      this.line("}", depth);
      return;
    }
  }

  /** `target op value` in statement position. A compound assignment to a name reads the name
   *  back through the operator's helper; a compound assignment to an index or a field would
   *  evaluate the place twice, so it is reported (E8992) rather than emitted with a side effect
   *  the Setu program does not have. */
  private emitAssign(node: HirAssign, depth: number): void {
    const op = node.op;
    if (!ASSIGN_OPS.has(op)) {
      this.report("E8993", node.span, `operator '${op}'`);
      this.line("// assignment with an operator the Go backend does not map.", depth);
      return;
    }
    const target = node.target;
    if (op === "=" && this.isResultCall(node.value)) {
      // `errors: "go"`: the call is checked before the place is written.
      const assign = this.placeAssign(target);
      if (assign !== null) {
        this.emitCheckedCall(this.call(node.value), assign, depth);
        return;
      }
    }
    const value = this.expr(node.value);
    if (target.kind === "ident") {
      const name = goIdent(target.name);
      if (op === "=") this.line(`${name} = ${value}`, depth);
      else {
        const helper = op === "+=" ? "setuAdd" : "setuSub";
        this.line(`${name} = ${helper}(${name}, ${value})`, depth);
      }
      return;
    }
    if (target.kind === "index") {
      if (op !== "=") {
        this.report("E8992", node.span, "compound assignment to an index");
        this.line("// compound assignment to an index is not emitted by the Go backend yet.", depth);
        return;
      }
      const object = this.expr(target.object);
      const index = this.expr(target.index);
      this.line(`_ = setuIndexSet(${object}, ${index}, ${value})`, depth);
      return;
    }
    if (target.kind === "member") {
      if (op !== "=") {
        this.report("E8992", node.span, "compound assignment to a field");
        this.line("// compound assignment to a field is not emitted by the Go backend yet.", depth);
        return;
      }
      const object = this.expr(target.object);
      this.line(`_ = setuFieldSet(${object}, ${goString(target.name)}, ${value})`, depth);
      return;
    }
    this.report("E8992", node.span, "assignment to a non-place expression");
    this.line("// assignment to a non-place expression is not emitted by the Go backend yet.", depth);
  }

  /** The place an assignment writes to, as the text that reads its value back. It is what the
   *  assignment evaluates to in Setu, and what a `return` of a block whose value is an assignment
   *  returns. */
  private placeText(node: HirAssign): string {
    const target = node.target;
    if (target.kind === "ident") return goIdent(target.name);
    if (target.kind === "index") {
      return `setuIndex(${this.expr(target.object)}, ${this.expr(target.index)})`;
    }
    if (target.kind === "member") {
      return `setuField(${this.expr(target.object)}, ${goString(target.name)})`;
    }
    return "nil";
  }

  /** `_ = name` after a binding the enclosing function never mentions: Go rejects a local that is
   *  declared and not used, and a Setu `let` the module does not read is not an error in Setu. */
  private discardUnusedBinding(setuName: string, goName: string, depth: number): void {
    if (this.mentioned === null) return;
    if (this.mentioned.has(setuName)) return;
    this.line(`_ = ${goName}`, depth);
  }

  // ---- expressions --------------------------------------------------------------------------

  private expr(node: HirExpr): string {
    switch (node.kind) {
      case "listLiteral":
        this.report("E8992", node.span, "list literal");
        return "nil";
      case "literal":
        return this.literal(node);
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return RUNTIME_NONE;
        if (this.isResultFunctionName(node.name)) {
          // A Result-returning function has Go's (T, error) type in this mode, so a use of it as
          // a value has no Go type a call site could be checked against (E8997).
          this.report("E8997", node.span, `function '${node.name}'`);
        }
        return goIdent(node.name);
      case "call": {
        const text = this.call(node);
        // A pair cannot be an operand: in expression position the call is checked by `setuMust`,
        // which panics with the error's message when the call failed.
        return this.isResultCall(node) ? `setuMust(${text})` : text;
      }
      case "binary":
        return this.binary(node);
      case "unary":
        return this.unary(node);
      case "ifExpr":
        return this.ifExpr(node);
      case "lambda":
        return this.lambda(node);
      case "pipe": {
        const text = this.pipe(node);
        return this.isResultPipe(node) ? `setuMust(${text})` : text;
      }
      case "member":
        return `setuField(${this.expr(node.object)}, ${goString(node.name)})`;
      case "index":
        return `setuIndex(${this.expr(node.object)}, ${this.expr(node.index)})`;
      case "assign":
        // Go has no assignment expression: an assignment is emitted as a statement only.
        this.report("E8992", node.span, "assignment used as an expression");
        return "nil";
      case "matchExpr":
        this.report("E8992", node.span, "'match'");
        return "nil";
    }
  }

  /** A literal, re-spelled for Go where the target spells it differently: `true`/`false` are
   *  Go's, `none` is the runtime's empty Option, a string is re-encoded as a Go string literal,
   *  a char as a one-character string, a byte literal as its numeric value. */
  private literal(node: HirLiteral): string {
    switch (node.literalKind) {
      case "none":
        return RUNTIME_NONE;
      case "bool":
        return node.text === "true" ? "true" : "false";
      case "rawString":
        return goString(decodeRawString(node.text));
      case "multilineString":
        return goString(decodeEscapes(quotedContent(node.text, 3)));
      case "string":
      case "char":
        return goString(decodeEscapes(quotedContent(node.text, 1)));
      case "byte": {
        const value = decodeByte(node.text);
        if (value === null) {
          this.report("E8992", node.span, `byte literal ${node.text}`);
          return "nil";
        }
        return String(value);
      }
      case "int":
      case "float":
        return node.text;
    }
  }

  /** `callee(args...)`, with `prefix` emitted as the leading arguments (what a pipe supplies). */
  private call(node: HirCall, prefix: readonly string[] = []): string {
    // WP-054: `channel[T](capacity: n)` and `channel(n)` are Go's `make(chan any, n)`.
    if (this.goroutines && prefix.length === 0 && isChannelCtor(node)) return this.channelNew(node);
    const args = [...prefix];
    for (const arg of node.args) {
      this.argument(arg, args);
    }
    return this.callee(node.callee, args, node.span);
  }

  /** The channel constructor: `make(chan any, capacity)`, or `make(chan any)` when the Setu source
   *  gave no capacity. The type argument of `channel[T]` is erased like every other Setu type, and
   *  the capacity is the one argument — named `capacity`, as the channels reference writes it, or
   *  positional. */
  private channelNew(node: HirCall): string {
    if (node.args.length > 1) {
      this.report("E8992", node.span, `channel constructor with ${node.args.length} arguments`);
    }
    const first = node.args[0];
    if (first === undefined) return goChannelNew(null);
    if (first.name !== null && first.name !== CAPACITY_ARG) {
      this.report("E8996", first.span, `argument '${first.name}'`);
    }
    return goChannelNew(this.expr(first.value));
  }

  /** `tx.send(v)` as a statement: Go's send statement `tx <- v`. Returns false when the expression
   *  is not a send on a channel the emitter knows, so the caller falls through to the ordinary
   *  call path. */
  private emitChannelSend(node: HirCall, depth: number): boolean {
    const callee = node.callee;
    if (callee.kind !== "member" || callee.name !== SEND_METHOD) return false;
    if (callee.object.kind !== "ident" || !this.isChannel(callee.object.name)) return false;
    const arg = node.args[0];
    if (node.args.length !== 1 || arg === undefined) return false;
    if (arg.name !== null) this.report("E8996", arg.span, `argument '${arg.name}'`);
    this.line(goSend(goIdent(callee.object.name), this.expr(arg.value)), depth);
    return true;
  }

  /** One argument, appended to `args`. Go has no named arguments, so the name is reported
   *  (E8996) and the value is emitted in positional order. */
  private argument(arg: HirArg, args: string[]): void {
    if (arg.name !== null) this.report("E8996", arg.span, `argument '${arg.name}'`);
    args.push(this.expr(arg.value));
  }

  /** A callee applied to already-rendered arguments. */
  private callee(callee: HirExpr, args: readonly string[], span: Span): string {
    const joined = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) return `${ctor}(${joined})`;
      if (name === "None") return RUNTIME_NONE;
      if (name === "print") return `setuPrint(${joined})`;
      if (this.functions.has(name) || this.isLocalFunction(name)) {
        return `${goIdent(name)}(${joined})`;
      }
      this.report("E8994", span, `call to '${name}'`);
      return `setuUnsupported(${[goString(name), ...args].join(", ")})`;
    }
    if (callee.kind === "member") {
      // WP-054: a `send` or a `recv` on a receiver the emitter knows is a channel is Go's own
      // receive expression; a send in expression position is the shim's `setuSend`, because Go
      // has no send expression.
      if (this.goroutines && callee.object.kind === "ident" && this.isChannel(callee.object.name)) {
        const channel = goIdent(callee.object.name);
        if (callee.name === RECV_METHOD && args.length === 0) return goRecv(channel);
        const sent = args[0];
        if (callee.name === SEND_METHOD && args.length === 1 && sent !== undefined) {
          return goSendCall(channel, sent);
        }
      }
      const receiver = this.expr(callee.object);
      const helper = RESULT_METHODS[callee.name];
      if (helper !== undefined) return `${helper}(${[receiver, ...args].join(", ")})`;
      this.report("E8994", span, `method '${callee.name}'`);
      return `setuMethodCall(${[receiver, goString(callee.name), ...args].join(", ")})`;
    }
    this.report("E8994", span, "call of a computed expression");
    return `setuUnsupported(${[goString("<expression>"), ...args].join(", ")})`;
  }

  private binary(node: HirBinary): string {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null),
    // so it is the shim's unwrapOr rather than a Go operator.
    if (node.op === "??") return `setuUnwrapOr(${left}, ${right})`;
    // `==`/`!=` are Setu's structural equality, and a Go `any` cannot be compared with `==`
    // anyway when it holds a slice or a record.
    if (node.op === "==") return `setuEq(${left}, ${right})`;
    if (node.op === "!=") return `!setuEq(${left}, ${right})`;
    // `and`/`or` keep Go's short-circuit: the right operand is inside the second call, which Go
    // evaluates only when the left one decided nothing.
    if (node.op === "and") return `setuTruthy(${left}) && setuTruthy(${right})`;
    if (node.op === "or") return `setuTruthy(${left}) || setuTruthy(${right})`;
    const helper = BINARY_HELPERS[node.op];
    if (helper !== undefined) return `${helper}(${left}, ${right})`;
    this.report("E8993", node.span, `operator '${node.op}'`);
    return "nil";
  }

  private unary(node: HirUnary): string {
    const helper = UNARY_HELPERS[node.op];
    if (helper === undefined) {
      this.report("E8993", node.span, `operator '${node.op}'`);
      return "nil";
    }
    return `${helper}(${this.expr(node.operand)})`;
  }

  /** A condition: already a Go `bool` when it is a comparison, a logical operator or a negation,
   *  and wrapped in `setuTruthy` otherwise, because Go requires a `bool` and the erased value is
   *  an `any`. */
  private cond(node: HirExpr): string {
    const text = this.expr(node);
    if (node.kind === "binary" && BOOL_OPS.has(node.op)) return text;
    if (node.kind === "unary" && node.op === "!") return text;
    return `setuTruthy(${text})`;
  }

  /** An `if` expression as an immediately-invoked function literal: Go has no conditional
   *  expression, and the closure is the form that keeps the branches lazy. */
  private ifExpr(node: HirIfExpr): string {
    // The closure's Go type is `func() any`: inside it a `return` has one operand, so the
    // error-return context of the enclosing function does not reach it.
    const outer = this.resultReturn;
    this.resultReturn = false;
    const inner = this.capture(() => this.emitIfExprBody(node, 1));
    this.resultReturn = outer;
    return `func() any {\n${inner}\n}()`;
  }

  private emitIfExprBody(node: HirIfExpr, depth: number): void {
    this.line(`if ${this.cond(node.condition)} {`, depth);
    this.emitBranchValue(node.then, depth + 1);
    const otherwise = node.else;
    if (otherwise.kind === "ifExpr") {
      this.line("} else {", depth);
      this.emitIfExprBody(otherwise, depth + 1);
      this.line("}", depth);
      return;
    }
    this.line("} else {", depth);
    this.emitBranchValue(otherwise, depth + 1);
    this.line("}", depth);
  }

  /** The value of an `if` expression's branch: its statements, then a `return` of its value (or
   *  of `nil` when the branch has none), because Go needs the branch to return from the closure. */
  private emitBranchValue(block: HirBlock, depth: number): void {
    this.pushScope();
    for (const statement of block.statements) this.emitStmt(statement, depth);
    const value = block.value;
    if (value === null) {
      this.line("return nil", depth);
    } else if (value.kind === "assign") {
      this.emitAssign(value, depth);
      this.line(`return ${this.placeText(value)}`, depth);
    } else if (this.isPrintCall(value)) {
      this.line(this.expr(value), depth);
      this.line("return nil", depth);
    } else {
      this.line(`return ${this.expr(value)}`, depth);
    }
    this.popScope();
  }

  /** A Setu lambda as a Go function literal. Its parameters are `any` and its result is `any`,
   *  the erased shape every other function has; the variable it is bound to keeps the function
   *  type, so a call to it compiles. A `channel[T]` parameter keeps the channel type in the
   *  `goroutines: "go"` mode, as a function's parameter does. */
  private lambda(node: HirLambda): string {
    const params = node.params
      .map((param) => `${goIdent(param.name)} ${goParamType(param.type, this.goroutines)}`)
      .join(", ");
    const body = node.body;
    const outer = this.resultReturn;
    this.resultReturn = false;
    const inner = this.capture(() => {
      this.pushScope();
      for (const param of node.params) {
        if (param.type !== null && param.type.kind === "fnType") this.bindFunction(param.name);
        if (this.goroutines && param.type !== null && isChannelType(param.type)) {
          this.bindChannel(param.name);
        }
      }
      if (body.kind === "block") {
        this.emitBlockBody(body, 1, "return");
      } else if (this.isPrintCall(body)) {
        this.line(this.expr(body), 1);
        this.line("return nil", 1);
      } else {
        this.line(`return ${this.expr(body)}`, 1);
      }
      this.popScope();
    });
    this.resultReturn = outer;
    return `func(${params}) any {\n${inner}\n}`;
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): string {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") return this.call(right, [left]);
    if (right.kind === "ident" || right.kind === "member") {
      return this.callee(right, [left], node.span);
    }
    this.report("E8992", node.span, "pipe into a non-callable expression");
    return "nil";
  }

  // ---- error returns (`errors: "go"`, WP-053) ------------------------------------------------

  /** True when the name is a module function whose declared result is `Result[T, E]`. */
  private isResultFunctionName(name: string): boolean {
    if (!this.goErrors) return false;
    return this.resultFunctions.has(name) && !this.isLocalFunction(name);
  }

  /** True when the expression is a direct call of a Result-returning module function: the call
   *  the `errors: "go"` mode lowers to Go's (T, error) pair. */
  private isResultCall(node: HirExpr): node is HirCall {
    if (!this.goErrors) return false;
    if (node.kind !== "call" || node.callee.kind !== "ident") return false;
    return this.isResultFunctionName(node.callee.name);
  }

  /** True when a pipe's right side names a Result-returning module function, so `x |> f` is a
   *  call of one and has to be checked like any other. */
  private isResultPipe(node: HirPipe): boolean {
    if (!this.goErrors) return false;
    const right = node.right;
    if (right.kind === "call") return this.isResultCall(right);
    if (right.kind === "ident") return this.isResultFunctionName(right.name);
    return false;
  }

  /** The statement that writes the checked call's value into an assignment target, or `null`
   *  when the target is not a place this backend writes (reported by `emitAssign`). */
  private placeAssign(target: HirExpr): string | null {
    if (target.kind === "ident") return `${goIdent(target.name)} = setuResultValue`;
    if (target.kind === "index") {
      return `_ = setuIndexSet(${this.expr(target.object)}, ${this.expr(target.index)}, setuResultValue)`;
    }
    if (target.kind === "member") {
      return `_ = setuFieldSet(${this.expr(target.object)}, ${goString(target.name)}, setuResultValue)`;
    }
    return null;
  }

  /** The checked call of a Result-returning function. The call's two results are bound to a pair
   *  of locals in a block of their own — so any number of checked calls can sit in one Go block
   *  without a redeclaration — and the error is returned when the enclosing function returns
   *  Result, and reported (`setuFail`, the panic every helper uses) when it does not. `assign` is
   *  the statement that writes the value on, or empty when the caller discards it.
   *
   *  This is where a Setu `?` would land. The HIR has no node for `?` (`src/hir/lower.ts` reports
   *  E2903 and drops it), so the propagation is emitted at every call site of a Result-returning
   *  function inside a Result-returning function instead. */
  private emitCheckedCall(callText: string, assign: string, depth: number): void {
    this.line("{", depth);
    this.line(
      assign.length === 0
        ? `_, setuResultErr := ${callText}`
        : `setuResultValue, setuResultErr := ${callText}`,
      depth + 1,
    );
    this.line("if setuResultErr != nil {", depth + 1);
    if (this.resultReturn) this.line("return nil, setuResultErr", depth + 2);
    else this.line("setuFail(setuResultErr.Error())", depth + 2);
    this.line("}", depth + 1);
    if (assign.length > 0) this.line(assign, depth + 1);
    this.line("}", depth);
  }

  /** The `return` of a value from a function whose Go result is (T, error). */
  private resultReturnText(value: HirExpr | null): string {
    if (value === null) return "return nil, nil";
    const direct = this.directResultReturn(value);
    if (direct !== null) return direct;
    return `return setuToResult(${this.expr(value)})`;
  }

  /** The `return` forms that need no conversion: `Ok(x)` is `return x, nil`, `Err(e)` is
   *  `return nil, setuErrorOf(e)`, and a call of another Result-returning function is Go's own
   *  `return f(args)`, which passes both results on unchanged. Anything else is `null` here and
   *  goes through `setuToResult`, so a Result value that travelled through an if-expression or a
   *  local binding still lands in the pair. */
  private directResultReturn(value: HirExpr): string | null {
    if (value.kind !== "call" || value.callee.kind !== "ident") return null;
    const name = value.callee.name;
    if (name === "Ok" || name === "Err") {
      const arg = value.args.length === 1 ? value.args[0] : undefined;
      if (arg === undefined) return null;
      if (arg.name !== null) this.report("E8996", arg.span, `argument '${arg.name}'`);
      const payload = this.expr(arg.value);
      return name === "Ok"
        ? `return ${payload}, nil`
        : `return nil, setuErrorOf(${payload})`;
    }
    if (this.isResultCall(value)) return `return ${this.call(value)}`;
    return null;
  }

  // ---- helpers of the emitter ----------------------------------------------------------------

  /** True when the expression is a lambda or names a function, so its Go text has a function type
   *  and the binding must keep it (a `var x any = func...` could not be called). */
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

  private isLocalFunction(name: string): boolean {
    return this.scopes.some((scope) => scope.has(name));
  }

  private pushScope(): void {
    this.scopes.push(new Set<string>());
    this.channelScopes.push(new Set<string>());
  }

  private popScope(): void {
    this.scopes.pop();
    this.channelScopes.pop();
  }

  /** Remember a name as a Setu channel (WP-054), in the innermost scope. */
  private bindChannel(name: string): void {
    const scope = this.channelScopes[this.channelScopes.length - 1];
    if (scope !== undefined) scope.add(name);
  }

  /** True when the emitter knows the name holds a Setu channel. */
  private isChannel(name: string): boolean {
    return this.channelScopes.some((scope) => scope.has(name));
  }

  /** True when the `let` binds a channel — its initializer is a channel constructor, or its type
   *  annotation is `channel[T]` — and remembers it as one. */
  private channelBinding(stmt: HirLetStmt): boolean {
    const initializer = stmt.initializer;
    const channel =
      (initializer !== null && initializer.kind === "call" && isChannelCtor(initializer)) ||
      (stmt.type !== null && isChannelType(stmt.type));
    if (channel) this.bindChannel(stmt.name);
    return channel;
  }

  /** Emit into a fresh buffer and return its text: what a lambda body, an `if` expression body
   *  and the runtime shim need, since they are expressions that hold lines. */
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

  private report(code: GoBackendDiagnosticCode, span: Span, detail: string): void {
    const record = GO_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Go source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline. See the module comment for what is emitted and what is reported. */
export function emitGoModule(module: HirModule, options: GoEmitOptions = {}): GoEmitResult {
  const emitter = new GoEmitter(
    (options.runtime ?? "inline") === "inline",
    (options.errors ?? "shim") === "go",
    (options.goroutines ?? "erased") === "go",
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- name helpers ------------------------------------------------------------------------------

/** The Go spelling of a Setu name. A name that is a Go keyword, a predeclared Go name, `main` or
 *  a name the runtime shim uses gets one trailing underscore, at every use, so the rename is
 *  consistent and never changes what a program means. */
function goIdent(name: string): string {
  if (GO_KEYWORDS.has(name) || GO_RESERVED.has(name) || name.startsWith(RUNTIME_PREFIX)) {
    return `${name}_`;
  }
  return name;
}

/** True when a Setu type annotation is `Result[T, E]`: the result type the `errors: "go"` mode
 *  lowers to Go's (T, error). The type arguments are not inspected — this backend erases every
 *  Setu type — so a `Result` written with any arguments counts. */
function isResultType(type: HirType): boolean {
  return type.kind === "typeRef" && type.name === "Result";
}

/** True when a Setu type annotation is `channel[T]`: the channel type the `goroutines: "go"`
 *  mode lowers to Go's `chan any`. The element type is not inspected — this backend erases every
 *  Setu type — so a `channel` written with any argument (or none) counts. */
function isChannelType(type: HirType): boolean {
  return type.kind === "typeRef" && type.name === CHANNEL_TYPE_NAME;
}

/** True when the call is a Setu channel constructor: `channel[T](capacity: n)`, which lowers to a
 *  call whose callee is an index of the ident `channel`, or `channel(n)`, whose callee is the
 *  ident itself. */
function isChannelCtor(node: HirCall): boolean {
  const callee = node.callee;
  if (callee.kind === "ident") return callee.name === CHANNEL_TYPE_NAME;
  return (
    callee.kind === "index" &&
    callee.object.kind === "ident" &&
    callee.object.name === CHANNEL_TYPE_NAME
  );
}

/** True when the module uses a concurrency construct, so the concurrency helpers of the runtime
 *  shim are needed: an `async fn`, a `channel[T]` type or constructor, or a `send` / `recv`
 *  method. The scan is deliberately generous — an extra unused helper function is legal Go, a
 *  missing one is a compile error — and it runs only in the `goroutines: "go"` mode. */
function moduleUsesConcurrency(module: HirModule): boolean {
  let found = false;
  const visit = (node: HirNode): void => {
    if (found) return;
    switch (node.kind) {
      case "function":
        if (node.async) found = true;
        break;
      case "typeRef":
        if (node.name === CHANNEL_TYPE_NAME) found = true;
        break;
      case "ident":
        if (node.name === CHANNEL_TYPE_NAME) found = true;
        break;
      case "member":
        if (node.name === SEND_METHOD || node.name === RECV_METHOD) found = true;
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

/** The Go type of one parameter. Every parameter is `any`, except a parameter the Setu source
 *  annotated as a function type: that one keeps its Go function type, so a call to it compiles
 *  (`fn(int) -> int` becomes `func(any) any`), and — in the `goroutines: "go"` mode — a
 *  parameter annotated `channel[T]`, which becomes `chan any`, because Go rejects a send on an
 *  `any`. */
function goParamType(type: HirType | null, goroutines: boolean): string {
  if (type === null) return "any";
  if (goroutines && isChannelType(type)) return goChannelType("any");
  if (type.kind !== "fnType") return "any";
  const params = type.params.map(() => "any").join(", ");
  return `func(${params}) any`;
}

/** A Go string literal for `value`: double-quoted, with a backslash, a quote, a control character
 *  or a non-printable character escaped, so the literal is the same value whatever the source
 *  spelling was. */
function goString(value: string): string {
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
      default:
        break;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

// ---- type helper -------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Go depends on this text. */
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

// ---- HIR helpers -------------------------------------------------------------------------------

/** Every identifier name an HIR subtree mentions, so the emitter can tell a binding the module
 *  reads from one it does not (Go rejects a local that is declared and not used). */
function mentionedNames(root: HirNode): Set<string> {
  const names = new Set<string>();
  const visit = (node: HirNode): void => {
    if (node.kind === "ident") names.add(node.name);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return names;
}

// ---- literal helpers ---------------------------------------------------------------------------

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
