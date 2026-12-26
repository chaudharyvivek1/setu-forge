/** Setu compiler — the Java backend: expressions and statements (WP-049).
 *
 * `emitJavaModule(hir)` lowers one HIR module to Java 21 source text. The input is the same
 * `HirModule` the JavaScript backend (`src/backend/js/emit.ts`) and the Python backend
 * (`src/backend/py/emit.ts`) take from `src/hir/lower.ts`, and the set of constructs is the one
 * those backends emit today: literals, identifiers, binary and unary operators, calls, member
 * access and indexing, `if`/`else` (statement and expression), `while`, `for`, blocks,
 * `let`/`const`, `return`, `throw`/`try`/`catch`, `guard`, functions as static methods, lambdas,
 * the pipe operator, string literals and the Option/Result constructors and accessors of the
 * runtime shim. With the `types: "native"` option (WP-050) it also emits the Java-native shapes
 * the plan names: a Setu struct as a Java `record`, a Setu enum as a `sealed interface` with one
 * nested `record` per variant, and a `match` as a Java `switch` expression over pattern labels.
 * Virtual threads are WP-051: an `async fn` is started on a Java virtual thread
 * (`Thread.ofVirtual().start(...)`) and returns its task handle at once, and `await` is the join
 * of that thread — see "The virtual-thread mapping" below.
 *
 * ## The two modes: `types: "erased"` (default) and `types: "native"`
 *
 * `types: "erased"`, the default, is the WP-049 shape: a struct, an enum and a `match` are
 * reported as E8981/E8982 and left out of the Java. It is the default so that the text a WP-049
 * caller gets does not change under it.
 *
 * `types: "native"` (WP-050) emits the type declarations and the `match`, still with the same
 * value model — every field, every payload and every arm body is an `Object`:
 *
 *   `struct Point { x: int, y: int }`   `record Point(Object x, Object y) { }`
 *   `enum Shape { Circle(float), Empty }`
 *     `sealed interface Shape permits Shape.Circle, Shape.Empty {`
 *       `record Circle(Object v0) implements Shape { }`
 *       `record Empty() implements Shape { }`
 *     `}`
 *   `Point(1, 2)`                       `new Point(1L, 2L)`
 *   `Shape.Circle(2.5)`                 `new Shape.Circle(2.5)`
 *   `Shape.Empty`                       `new Shape.Empty()`
 *   `match s { Shape.Circle(c) => .., _ => .. }`
 *     `switch (s) { case Shape.Circle __setu_m0 -> ...; default -> ...; }`
 *   `match p { Point { x, y } => .. }`  `case Point(Object x, Object y) -> ...`
 *   `match n { 0 => .., _ => .. }`      `case Object __setu_lit0 when SetuRuntime.eq(__setu_lit0, 0L) -> ...;`
 *
 * The type declarations are top-level types beside the runtime shim and the module class, in the
 * same compilation unit (only `SetuModule` is public, which is what a Java file requires). A
 * record's components are `Object`: the emitter does not infer a Java type for a field, exactly
 * as it does not for a parameter or a `let`. A member read `p.x` stays `SetuRuntime.member(p,
 * "x")`, and the shim reads a record component through its accessor, so the emitter never has to
 * know the static type of `p`; `p.x = v` is a run-time error, because a record is immutable.
 *
 * A `match` becomes one Java `switch` expression. The arm labels, in the order the source wrote
 * them: `_` is `default`, a name is `case Object name` (it binds the whole subject), a literal is
 * `case Object __setu_litN when SetuRuntime.eq(__setu_litN, <literal>)` (Java has no constant
 * label for a selector of type `Object`), `Enum.Variant` is `case Enum.Variant __setu_mN`, and
 * `Name { a, b }` is the record pattern `case Name(Object a, Object b)`. A guard `pat if cond`
 * adds Java's `when cond` to the label. When no arm is a catch-all the switch gets a trailing
 * `default -> SetuRuntime.noMatch();`, because a switch *expression* must be exhaustive and a
 * Java `switch` over `Object` cannot see that the Setu match was exhaustive; `noMatch` throws
 * `SetuError` with "match: no arm matched", so a fall-through is a run-time error, never a
 * silently wrong value. An arm after a catch-all arm, and a pattern with no Java label (`a | b`,
 * a tuple or list pattern, a nested literal pattern, `name @ pat`), are E8982 and the arm is
 * emitted inert (`when false`) or dropped, so the file still compiles.
 *
 * ## Input: the HIR
 *
 * The input is a `HirModule`, not a SIR module: there is no `hir-to-sir` pass yet, so the HIR
 * is the lowest representation the pipeline produces. The emitter is a pure function
 * `HirModule -> { code, diagnostics }`; the mapping below is the table the backend IR will
 * lower into.
 *
 * ## The shape of the emitted file
 *
 * Java has no top-level functions and no top-level statements, so a module becomes one
 * compilation unit — one `.java` file — in four parts:
 *
 *   1. the imports the runtime shim needs (`java.util.ArrayList`, `java.util.List`,
 *      `java.util.Map`, `java.util.function.Supplier`);
 *   2. the runtime shim (`src/backend/java/runtime.ts`) as the package-private class
 *      `SetuRuntime`, unless `runtime: "none"`;
 *   3. the module class `SetuModule` (`JAVA_CLASS_NAME`), holding every Setu function as a
 *      static method and every module-level `const` as a static field;
 *   4. `public static void main(String[] args)` in that class, which runs the module's
 *      initialiser — the top-level statements of the Setu file.
 *
 * A Java file must be named after its public class, so the emitted file is always
 * `SetuModule.java`, whatever the Setu module is called. `emitJavaModule` therefore returns the
 * text only; the caller writes it to that name.
 *
 * ## The value model: everything is an `Object`
 *
 * WP-049 is the expression and statement package. The typed mapping — a Setu `int` to a Java
 * `long`, a struct to a record, an enum to a sealed interface — is WP-050's, and a type
 * annotation in the HIR is erased here, as it is by the JavaScript and Python backends. So
 * every Setu value is a Java `Object` and every operation on a value is a static helper of
 * `SetuRuntime`:
 *
 *   `a + b`           `SetuRuntime.add(a, b)`
 *   `a < b`           `SetuRuntime.lt(a, b)`
 *   `-x`              `SetuRuntime.neg(x)`
 *   `!x`              `!SetuRuntime.truthy(x)`
 *   `a == b`          `SetuRuntime.eq(a, b)`
 *   `a and b`         `(SetuRuntime.truthy(a) && SetuRuntime.truthy(b))`
 *   `x[i]`            `SetuRuntime.index(x, i)`
 *   `p.x`             `SetuRuntime.member(p, "x")`
 *   `f(x)`            a static method call when `f` is a function of the module, else
 *                     `SetuRuntime.call(f, x)`
 *
 * The representation of each value is in the header of `src/backend/java/runtime.ts`: `Long`,
 * `Double`, `Boolean`, `String`, `java.util.List`, a `Tagged` for an Option or Result, and an
 * `Fn` for a lambda. Keeping one Java type for every Setu type is what lets the emitted file
 * compile without the type checker having run: no expression's Java type depends on a type the
 * emitter would have to infer.
 *
 * ## The virtual-thread mapping (WP-051)
 *
 * The plan's matrix (BACK-004) maps an `async` construct to a virtual thread and `await` to a
 * join. The HIR of this commit carries one concurrency signal — `HirFunction.async`, the keyword
 * of `async fn` — so that is the construct the emitter maps:
 *
 *   `async fn total(n: int) -> int { ..body.. }`
 *     `static Object total(Object n) {`
 *     `  return SetuRuntime.spawn(() -> {`
 *     `    ..body, its returns returning from the lambda..`
 *     `  });`
 *     `}`
 *
 * `SetuRuntime.spawn` (`src/backend/java/runtime.ts`) starts the lambda on
 * `Thread.ofVirtual().start(...)` and returns a `Task` handle — a `CompletableFuture` — at once,
 * so calling the emitted method is the spawn and its value is the handle. The body is an
 * ordinary block inside the lambda, so blocking code in the body parks a virtual thread rather
 * than an OS thread, and a `throw` in the body fails the future. `await` is the join of that
 * thread, `SetuRuntime.await(handle)`, which is `CompletableFuture.get()` and rethrows what the
 * body threw.
 *
 * What is *not* in the HIR yet, and so not emitted: a `spawn` expression (`grammar/setu.ebnf`
 * has `spawnExpr`, the parser does not), an `await` expression, a channel and a task group. The
 * mapping for those is recorded in data form in `src/backend/java/concurrency.ts`
 * (`JAVA_CONCURRENCY_MAPPING`), together with the emitter-level functions `javaSpawnOpen`,
 * `javaSpawnClose` and `javaAwait` that the nodes will lower to; the emitter writes the two
 * `javaSpawn*` lines for an `async fn` today. The option `threads: "erased"` turns the mapping
 * off and emits the WP-049 shape — an `async fn` as a plain static method.
 *
 * The shim's concurrency members need Java 21 (`Thread.ofVirtual`), so the emitter splices them
 * into `SetuRuntime` — and adds the two `java.util.concurrent` imports — only when the module
 * declares an async function. A module without one emits exactly the text it emitted before.
 *
 * ## What is emitted, construct by construct
 *
 *   - a function becomes `static Object name(Object p1, Object p2)`, the parameters in order and
 *     every type erased; an `async fn` is the same method wrapped in `SetuRuntime.spawn(() -> {
 *     ... })`, so calling it returns the task handle (WP-051);
 *   - a module-level `const` becomes a static field `static Object NAME = <value>;`;
 *   - a `let`/`let mut` becomes a local `Object name = <value>;`; a `let` with no initialiser is
 *     bound to `SetuRuntime.NONE`, the placeholder the compiler's definite-assignment rule
 *     guards. Java has no `const` local, so immutability is the compiler's business;
 *   - a block's value is the method's `return`, and a statement position expression is an
 *     expression statement — `SetuRuntime.discard(v);` when the expression is not a Java
 *     statement expression (a literal, say), so the emitted statement always compiles;
 *   - a function body that cannot complete normally is not given a trailing return; one that
 *     can (an empty body, a body ending in a `while`) gets `return SetuRuntime.NONE;`, because
 *     Java requires a value-returning method to return on every path;
 *   - `if`/`else if`/`else`, `while (SetuRuntime.truthy(c))`, `for (Object x :
 *     SetuRuntime.iterable(e))`, `return`, `guard` as `if (!SetuRuntime.truthy(c))`, a nested
 *     block as a Java block, `throw v` as `throw SetuRuntime.thrown(v);`;
 *   - `try`/`catch` as `try { ... } catch (RuntimeException __setu_error) { Object err =
 *     SetuRuntime.caught(__setu_error); ... }`, so the catch clause reads the *Setu* value a
 *     `throw` carried. The first clause only (see E8984);
 *   - a lambda becomes `SetuRuntime.fn((Object... __setu_args) -> { Object x = __setu_args[0];
 *     ... })`: one varargs lambda shape for every arity, with the parameters unpacked into
 *     locals of their Setu names so the body reads them by name;
 *   - an `if` expression becomes `SetuRuntime.choice(SetuRuntime.truthy(c), () -> a, () -> b)`,
 *     each branch a `Supplier<Object>` lambda, so a branch that has statements is a block lambda
 *     that returns;
 *   - `left |> right` becomes `right(left)`, or `right(left, args...)` when the right side is a
 *     call — the direct form of the plan's desugaring;
 *   - `Some`/`Ok`/`Err` become `SetuRuntime.some`/`ok`/`err`; a bare `None` and the literal
 *     `none` become `SetuRuntime.NONE`; `.unwrap`/`.unwrapOr`/`.unwrapOrElse`/`.unwrapErr`/
 *     `.expect`/`.expectErr`/`.isOk`/`.isErr`/`.isSome`/`.isNone` become the shim's functions,
 *     `SetuRuntime.unwrap(recv)` and so on;
 *   - `print(x)` becomes `SetuRuntime.print(x)`;
 *   - `true`/`false` become `Boolean.TRUE`/`Boolean.FALSE`, an int literal becomes a Java `long`
 *     literal (`42L`, whatever base the source wrote it in), a float literal a Java `double`
 *     literal, a string literal a Java string literal re-encoded from the value the source
 *     spelled (so `\x41` and `\u{41}` come out as `"A"`), a char literal a one-character Java
 *     string, a raw string the string its raw escapes decode to, a triple-quoted string a Java
 *     string literal with its newlines escaped, and a byte literal its numeric value (`97L`);
 *   - a Setu name that is a Java keyword, or one of the names the emitted file already binds
 *     (`SetuRuntime`, `SetuModule`, `Object`, `String`, `var` and the rest of the set below), is
 *     emitted with one trailing underscore, at every use: a declaration, a reference, a
 *     parameter, a lambda parameter, a `for` binding and a catch binding. The rename is applied
 *     consistently, so it never changes what a program means.
 *
 * ## The type declarations (only with `types: "native"`)
 *
 * `emitModule` writes the module's structs and enums, in source order, between the runtime shim
 * and the module class:
 *
 *   - a struct is a top-level `record Name(Object f1, Object f2) { }`, its components the fields
 *     in declaration order (the layout contract the JavaScript backend's factory has too). An
 *     empty struct is `record Name() { }`; a field whose Setu name is a Java keyword is spelled
 *     with the same trailing underscore `javaIdent` gives it everywhere else, and a member read
 *     of that field is renamed the same way, so `p.class` reads the component `class_`;
 *   - an enum is a top-level `sealed interface Name permits Name.V1, Name.V2 { ... }` holding one
 *     nested `record` per variant, `record V1(Object v0, Object v1) implements Name { }` (the
 *     payload components are positional: `v0`, `v1`, ...). A unit variant is the empty record
 *     `record V0() implements Name { }`;
 *   - a trait, an impl and an agent are still E8981: a trait's methods have no bodies to emit
 *     yet, and an agent is a runtime object the backend has no shim for.
 *
 * In the class body the declaration's own line becomes a comment pointing at the record above.
 *
 * ## What is not emitted (each reported, never silent)
 *
 * A construct outside this work package's scope is left out of the Java and reported with a
 * stable E89xx diagnostic, so the caller can see that the output is incomplete. The JavaScript
 * backend holds E8901-E8911 and the Python backend E8971-E8975; the Java backend takes the next
 * block:
 *
 *   E8981  a declaration this package does not emit (trait, impl, agent), and in the default
 *          `types: "erased"` mode also a struct or an enum (records and sealed types are the
 *          `types: "native"` mode of WP-050)
 *   E8982  an expression or statement this package does not emit (`defer`, a `match` in the
 *          erased mode, a pattern with no Java switch label or no Java record pattern, a
 *          `match` arm after a catch-all arm, an enum pattern whose enum is not declared in the
 *          module, a for-loop pattern other than a name or `_`, an assignment to a non-place, a
 *          pipe whose right side is not callable, a byte literal or numeric literal that cannot
 *          be read)
 *   E8983  an operator with no Java mapping
 *   E8984  a second and later `catch` clause of one `try` (a Java catch clause has no Setu
 *          pattern to match on, so the later clauses would be unreachable; only the first is
 *          emitted)
 *   E8985  an import emitted without a module binding (the standard library is not mapped to
 *          Java classes yet)
 *   E8986  a named call argument (Java has no named arguments; the value is emitted in place,
 *          the name is dropped)
 *   E8987  a struct or enum-variant construction with the wrong number of arguments (a record's
 *          canonical constructor takes exactly one argument per component)
 *
 * ## Gaps (what a reader of the emitted file should know)
 *
 *   - every value is an `Object` and every operator a runtime call, so the emitted Java is not
 *     the code a hand-written Java program would be: `a + b` is `SetuRuntime.add(a, b)` and not
 *     `a + b`. The typed lowering — `long` arithmetic, typed record components — is not part of
 *     WP-050 either: a record component is an `Object`, and a `switch` is emitted for a `match`,
 *     not for a hand-written `if` chain;
 *   - in the erased mode a struct, an enum, a trait, an impl and an agent are E8981, so `p.x` on
 *     a struct value emits `SetuRuntime.member(p, "x")`, which reads a key of a `java.util.Map`
 *     at run time. In the native mode `member` reads a record component through its accessor by
 *     reflection, so a member read costs one reflective call;
 *   - in the erased mode `match` is E8982, so an Option or Result can be built, compared and
 *     unwrapped but not destructured. In the native mode a `match` is a Java `switch` expression
 *     whose subject is an `Object`: a literal arm becomes a guarded `case Object`, and a switch
 *     with no catch-all arm gets a `default` that throws, because Java cannot see the Setu
 *     exhaustiveness check;
 *   - a struct value is a Java record and a record is immutable, so `p.x = v` compiles to
 *     `SetuRuntime.setMember(p, "x", v)` and fails at run time;
 *   - a unit variant is `new Shape.Empty()` at every use and a payload variant
 *     `new Shape.Circle(2.5)`: a record is a value, so `==` and `show` compare components, but
 *     there is no shared singleton per variant;
 *   - a struct or an enum is a Java type of the compilation unit, so two Setu modules that
 *     declare the same struct name cannot share a Java package;
 *   - a `for` over a Setu list or string iterates the `Iterable<Object>` the shim builds, so a
 *     `String` visits its characters and a `List` its items, as the other backends do;
 *   - `/` on two integers is Java's integer division (`7 / 2` is `3`), while the JavaScript and
 *     Python backends divide to a float. Both operands being `long` is what selects it;
 *   - there is no alpha-renaming: two `let`s of the same name in one Java method body, or a
 *     `let` that shadows a parameter, are a Java compile error. Setu scoping allows the shadow
 *     the emitted Java rejects;
 *   - a statement after a `return` in the same block is emitted as written, which Java rejects
 *     as unreachable code. Setu's reachability rules are the compiler's, not this package's;
 *   - an `async fn` is a plain static method whose body is started on a Java virtual thread
 *     (`SetuRuntime.spawn`), and its value is the task handle: the emitted Java has no typed
 *     task, and Setu source cannot await one yet — the HIR has no `await` node, so `await` is
 *     the emitter-level `javaAwait` of `concurrency.ts` and is reached only from Java. A
 *     channel and a task group have no HIR node at all; an agent's `task` items are inside an
 *     agent, which is E8981;
 *   - a task handle printed with `print` shows as `<task>`, not as a value: awaiting is the only
 *     way to read it, and only Java can await;
 *   - a `let` with no initialiser is `SetuRuntime.NONE`, so reading it before the compiler's
 *     definite-assignment rule rejects it would see `None` rather than a null pointer;
 *   - the emitted file is one compilation unit with one public class, so two Setu modules cannot
 *     share a Java package without a name clash on `SetuRuntime`. A program-level emitter (the
 *     analogue of `emitJsProgram`) is not part of WP-049.
 *
 * Plan: BACK-004 (Java backend), PASS-036 (code emitter), WP-049, WP-050, WP-051.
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
  HirEnum,
  HirExpr,
  HirFunction,
  HirGuardPat,
  HirIfExpr,
  HirIfStmt,
  HirLambda,
  HirLiteral,
  HirMember,
  HirMatchExpr,
  HirModule,
  HirPattern,
  HirPipe,
  HirStmt,
  HirStruct,
  HirStructPat,
  HirTryStmt,
  HirType,
  HirUnary,
} from "../../hir/hir.js";
import { JAVA_CLASS_NAME, RUNTIME_NAME, runtimeLines } from "./runtime.js";
import { javaSpawnClose, javaSpawnOpen } from "./concurrency.js";

/** The diagnostic codes the Java emitter reports. E89xx is the range the backends own; the
 *  JavaScript backend holds E8901-E8911, the Python backend E8971-E8975, and this backend takes
 *  the next block. */
export type JavaBackendDiagnosticCode =
  | "E8981"
  | "E8982"
  | "E8983"
  | "E8984"
  | "E8985"
  | "E8986"
  | "E8987";

/** The stable records of those codes. Title, cause and fix follow the diagnostic style guide:
 *  what is wrong, why, and what to do about it. */
export const JAVA_BACKEND_DIAGNOSTIC_RECORDS: Readonly<
  Record<JavaBackendDiagnosticCode, DiagnosticSpec>
> = {
  E8981: {
    code: "E8981",
    severity: "error",
    title: "Declaration not emitted by the Java backend yet",
    cause:
      "The declaration is a kind the Java backend does not emit: it emits functions, constants, type aliases, and with the native types option structs and enums.",
    fix: "Keep the declaration in a module this backend does not have to emit yet, or emit with the native types option for a struct or an enum.",
  },
  E8982: {
    code: "E8982",
    severity: "error",
    title: "Construct not emitted by the Java backend yet",
    cause: "The construct has no Java form among the expressions and statements this backend covers.",
    fix: "Rewrite the construct with the forms this backend emits, or wait for the work package that covers it.",
  },
  E8983: {
    code: "E8983",
    severity: "error",
    title: "Operator has no Java mapping",
    cause: "The operator is not one of the operators the Java backend maps.",
    fix: "Use an operator from the precedence table that the Java target maps.",
  },
  E8984: {
    code: "E8984",
    severity: "error",
    title: "Only the first catch clause is emitted",
    cause:
      "A Java catch clause has no Setu pattern to match on, so the later catch clauses of this try are unreachable and are dropped.",
    fix: "Use a single catch clause and dispatch on the error inside it.",
  },
  E8985: {
    code: "E8985",
    severity: "error",
    title: "Import not mapped by the Java backend",
    cause:
      "The standard library is not lowered to Java classes yet, so the import is kept as a comment only.",
    fix: "Call the module's functions from a module this backend can emit, or wait for the work package that maps the standard library.",
  },
  E8986: {
    code: "E8986",
    severity: "error",
    title: "Named argument dropped by the Java backend",
    cause:
      "Java has no named arguments, so the argument is passed positionally and its name is lost.",
    fix: "Pass the argument positionally at the call site.",
  },
  E8987: {
    code: "E8987",
    severity: "error",
    title: "Wrong number of arguments for a struct or a variant",
    cause:
      "A Setu struct is a Java record and an enum variant is a record too, so constructing one takes exactly one argument per field or per payload type.",
    fix: "Pass one argument for every field of the struct or every payload type of the variant.",
  },
};

/** Options of one emit run. */
export interface JavaEmitOptions {
  /** `"inline"` (the default) puts the runtime shim above the module class, so the emitted file
   *  compiles on its own; `"none"` omits it, for a caller that provides `SetuRuntime` itself. */
  readonly runtime?: "inline" | "none";
  /** `"erased"` (the default, WP-049) leaves a struct, an enum and a `match` out of the Java and
   *  reports them as E8981/E8982; `"native"` (WP-050) emits a struct as a Java `record`, an enum
   *  as a `sealed interface` with one nested `record` per variant, and a `match` as a `switch`
   *  expression. */
  readonly types?: "erased" | "native";
  /** `"virtual"` (the default, WP-051) emits an `async fn` as a method that starts its body on a
   *  Java virtual thread (`SetuRuntime.spawn`, which calls `Thread.ofVirtual().start`) and returns
   *  the task handle; `"erased"` keeps the WP-049 shape, an `async fn` as a plain static method.
   *  The virtual-thread mapping needs Java 21. */
  readonly threads?: "virtual" | "erased";
}

/** The result of emitting one module: the Java text and the pass's own diagnostics. */
export interface JavaEmitResult {
  readonly code: string;
  readonly diagnostics: readonly Diagnostic[];
}

// ---- precedence ---------------------------------------------------------------------------------

/** Java precedence, higher binds tighter. The values are this emitter's own ranking; only their
 *  order matters. Almost every Setu expression lowers to a method call, which is a primary, so
 *  the only two ranks the emitter actually compares are `assign` and `primary`. */
const PREC = {
  primary: 100,
  assign: 5,
} as const;

/** The arithmetic binary operators, by the runtime helper each lowers to. */
const ARITHMETIC_FUNCS: Readonly<Record<string, string>> = {
  "+": "add",
  "-": "sub",
  "*": "mul",
  "/": "div",
  "%": "mod",
};

/** The comparison binary operators, by the runtime helper each lowers to. */
const COMPARE_FUNCS: Readonly<Record<string, string>> = {
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
};

/** The assignment operators Setu writes, which all have a Java form. */
const ASSIGN_OPS: ReadonlySet<string> = new Set(["=", "+=", "-="]);

/** The Option/Result constructors that map to the runtime shim. */
const OPTION_CTORS: Readonly<Record<string, string>> = {
  Some: "some",
  Ok: "ok",
  Err: "err",
};

/** The Option/Result accessor methods that map to the runtime shim. Every other method name is
 *  an ordinary member call, which the shim's `member`/`call` pair resolves at run time. */
const RESULT_METHODS: Readonly<Record<string, string>> = {
  unwrap: "unwrap",
  unwrapOr: "unwrapOr",
  unwrapOrElse: "unwrapOrElse",
  unwrapErr: "unwrapErr",
  expect: "expect",
  expectErr: "expectErr",
  isOk: "isOk",
  isErr: "isErr",
  isSome: "isSome",
  isNone: "isNone",
};

/** The name of the parameter a catch clause binds the Java exception to. */
const CAUGHT_NAME = "__setu_error";

/** The name of the varargs parameter of an emitted lambda. */
const LAMBDA_ARGS = "__setu_args";

/** The Java reserved words: a Setu name spelled like one of these is emitted with a trailing
 *  underscore. `var`, `yield`, `record`, `sealed`, `permits` and `_` are not keywords in every
 *  position, but each is rejected as a local variable or a parameter name, so they are in the
 *  set too. */
const JAVA_KEYWORDS: ReadonlySet<string> = new Set([
  "_",
  "abstract",
  "assert",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "extends",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "instanceof",
  "int",
  "interface",
  "long",
  "native",
  "new",
  "null",
  "package",
  "permits",
  "private",
  "protected",
  "public",
  "record",
  "return",
  "sealed",
  "short",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "transient",
  "true",
  "try",
  "var",
  "void",
  "volatile",
  "while",
  "yield",
]);

/** The names the emitted file already binds at the scope a Setu name could shadow them from: the
 *  runtime class and its members the emitted code calls, the module class, and the Java types the
 *  emitted text names. A Setu name spelled like one of them is emitted with a trailing
 *  underscore. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  JAVA_CLASS_NAME,
  RUNTIME_NAME,
  "ArrayList",
  "Boolean",
  "CompletableFuture",
  "Double",
  "ExecutionException",
  "Fn",
  "Integer",
  "List",
  "Long",
  "Map",
  "Object",
  "String",
  "Supplier",
  "System",
  "Tagged",
  "Task",
  "Thread",
]);

const INDENT = "  ";

/** One rendered expression: its text and the Java precedence of that text. */
interface Rendered {
  readonly text: string;
  readonly prec: number;
}

/** The emitter of one module. One instance per call: no state is shared between runs. */
class JavaEmitter {
  readonly diagnostics: Diagnostic[] = [];

  private lines: string[] = [];

  /** The names of the module's own functions, as emitted. A call to one of them is a direct
   *  static method call; a call to any other name goes through the runtime's `call`. */
  private readonly functions: ReadonlySet<string>;

  /** The module's struct declarations, by Setu name: a struct construction and a struct pattern
   *  need the field list. Read only in the native mode. */
  private readonly structs: ReadonlyMap<string, HirStruct>;

  /** The module's enum declarations, by Setu name: a variant construction, a variant pattern and
   *  a member read of a unit variant need the variant list. Read only in the native mode. */
  private readonly enums: ReadonlyMap<string, HirEnum>;

  /** How many pattern temporaries (`__setu_m0`, `__setu_lit0`, ...) the match labels have bound so
   *  far, so every label of a module gets its own name. */
  private tempCount = 0;

  constructor(
    private readonly inlineRuntime: boolean,
    /** True for `types: "native"` (WP-050): structs as records, enums as sealed interfaces,
     *  `match` as a `switch` expression. False for the WP-049 erased shape. */
    private readonly nativeTypes: boolean,
    /** True for `threads: "virtual"` (WP-051): an `async fn` starts its body on a virtual thread.
     *  False for the WP-049 shape, an `async fn` as a plain static method. */
    private readonly virtualThreads: boolean,
    /** True when this module actually needs the shim's virtual-thread members: the option is on
     *  and the module declares at least one `async fn`. Only then are the Java 21 members
     *  spliced into `SetuRuntime` and the `java.util.concurrent` imports added. */
    private readonly concurrency: boolean,
    functions: ReadonlySet<string>,
    structs: ReadonlyMap<string, HirStruct>,
    enums: ReadonlyMap<string, HirEnum>,
  ) {
    this.functions = functions;
    this.structs = structs;
    this.enums = enums;
  }

  // ---- the module ---------------------------------------------------------------------------

  emitModule(module: HirModule): string {
    this.line("// Generated by the Setu Java backend (WP-049). Do not edit.");
    if (module.name !== null) this.line(`// Setu module: ${module.name}`);
    this.line(`// javac ${JAVA_CLASS_NAME}.java && java ${JAVA_CLASS_NAME}`);
    this.line("");
    this.line("import java.util.ArrayList;");
    this.line("import java.util.List;");
    this.line("import java.util.Map;");
    if (this.concurrency) {
      this.line("import java.util.concurrent.CompletableFuture;");
      this.line("import java.util.concurrent.ExecutionException;");
    }
    this.line("import java.util.function.Supplier;");
    if (this.inlineRuntime) {
      this.line("");
      this.line("// ---- Setu runtime shim (src/backend/java/runtime.ts) ----");
      for (const runtimeLine of runtimeLines({ concurrency: this.concurrency })) {
        this.line(runtimeLine);
      }
    }
    this.emitImports(module);
    this.emitTypeDeclarations(module);
    this.line("");
    this.line(`public final class ${JAVA_CLASS_NAME} {`);
    this.line(`  private ${JAVA_CLASS_NAME}() {`);
    this.line("  }");
    if (module.declarations.length > 0) {
      this.line("");
      this.line("  // ---- declarations ----");
      for (const declaration of module.declarations) this.emitDeclaration(declaration);
    }
    this.line("");
    this.line("  // ---- module initialiser ----");
    this.line("  public static void main(String[] args) {");
    this.emitBlockBody(module.init, 2, "discard");
    this.line("  }");
    this.line("}");
    const body = [...this.lines];
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    return `${body.join("\n")}\n`;
  }

  /** The module's structs and enums as Java types, in source order, between the runtime shim and
   *  the module class: a struct is a `record`, an enum a `sealed interface` with one nested
   *  `record` per variant. The native mode only; the erased mode leaves them to `emitDeclaration`,
   *  which reports each as E8981. */
  private emitTypeDeclarations(module: HirModule): void {
    if (!this.nativeTypes) return;
    const lines: string[] = [];
    for (const declaration of module.declarations) {
      if (declaration.kind === "struct") lines.push(...recordLines(declaration));
      if (declaration.kind === "enum") lines.push(...sealedInterfaceLines(declaration));
    }
    if (lines.length === 0) return;
    this.line("");
    this.line("// ---- types (Setu structs and enums) ----");
    for (const text of lines) this.line(text);
  }

  /** The import section: an import is not mapped to a Java class yet, so it is a comment and an
   *  E8985 diagnostic. */
  private emitImports(module: HirModule): void {
    if (module.imports.length === 0) return;
    this.line("");
    for (const imported of module.imports) {
      this.report("E8985", imported.span, `import ${imported.path}`);
      this.line(`// import ${imported.path} is not mapped by the Java backend yet.`);
    }
  }

  // ---- declarations -------------------------------------------------------------------------

  private emitDeclaration(declaration: HirDeclaration): void {
    switch (declaration.kind) {
      case "function":
        this.emitFunction(declaration);
        return;
      case "const":
        this.line(
          `static Object ${javaIdent(declaration.name)} = ${this.expr(declaration.value)};`,
          1,
        );
        return;
      case "typeAlias":
        this.line(
          `// type ${declaration.name} = ${typeText(declaration.type)} -- erased: a type alias is not a distinct type.`,
          1,
        );
        return;
      case "struct":
      case "enum":
        if (this.nativeTypes) {
          // The type itself is a top-level declaration above the module class; the class body
          // only notes where it went.
          this.line(
            `// ${declaration.kind} ${declaration.name} -> ${declaration.kind === "struct" ? "record" : "sealed interface"} ${javaIdent(declaration.name)} (above).`,
            1,
          );
          return;
        }
        this.report("E8981", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Java backend yet.`,
          1,
        );
        return;
      default:
        this.report("E8981", declaration.span, `${declaration.kind} '${declaration.name}'`);
        this.line(
          `// ${declaration.kind} '${declaration.name}' is not emitted by the Java backend yet.`,
          1,
        );
        return;
    }
  }

  /** One function as a static method. An `async fn` (WP-051) is the same method with its body
   *  wrapped in `SetuRuntime.spawn(() -> { ... })`: the lambda is the body, the method returns the
   *  task handle the shim's `Thread.ofVirtual().start(...)` produced, and a `return` in the body
   *  is a `return` from the lambda, which is what completes the handle. With `threads: "erased"`
   *  an `async fn` is emitted as a plain static method, the WP-049 shape. */
  private emitFunction(fn: HirFunction): void {
    const params = fn.params.map((param) => `Object ${javaIdent(param.name)}`).join(", ");
    const name = javaIdent(fn.name);
    if (!fn.async || !this.virtualThreads) {
      this.line(`static Object ${name}(${params}) {`, 1);
      this.emitBlockBody(fn.body, 2, "return");
      this.line("}", 1);
      return;
    }
    this.line(`static Object ${name}(${params}) {`, 1);
    this.line(javaSpawnOpen(), 2);
    this.emitBlockBody(fn.body, 3, "return");
    this.line(javaSpawnClose(), 2);
    this.line("}", 1);
  }

  // ---- statements ---------------------------------------------------------------------------

  /** The body of a function, a loop, a branch or a block: its statements, then the block's value
   *  — as `return value;` when the block is a function body or a lambda body (`mode: "return"`),
   *  as an expression statement when the block is a control-flow body or a plain block
   *  (`mode: "discard"`). A `return` mode body that can complete normally gets a trailing
   *  `return SetuRuntime.NONE;`, because Java requires a value-returning method to return on
   *  every path. */
  private emitBlockBody(block: HirBlock, depth: number, mode: "return" | "discard"): void {
    for (const statement of block.statements) this.emitStmt(statement, depth);
    if (block.value !== null) {
      this.emitValue(block.value, depth, mode);
      return;
    }
    if (mode === "return" && !bodyReturns(block)) {
      this.line(`return ${RUNTIME_NAME}.NONE;`, depth);
    }
  }

  private emitStmt(stmt: HirStmt, depth: number): void {
    switch (stmt.kind) {
      case "letStmt": {
        const init =
          stmt.initializer === null ? `${RUNTIME_NAME}.NONE` : this.expr(stmt.initializer);
        this.line(`Object ${javaIdent(stmt.name)} = ${init};`, depth);
        return;
      }
      case "exprStmt":
        this.emitValue(stmt.expression, depth, "discard");
        return;
      case "ifStmt":
        this.emitIfStmt(stmt, depth);
        return;
      case "whileStmt":
        this.line(`while (${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "forStmt": {
        const binding = this.forBinding(stmt.pattern);
        this.line(
          `for (Object ${binding} : ${RUNTIME_NAME}.iterable(${this.expr(stmt.iterable)})) {`,
          depth,
        );
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      }
      case "returnStmt":
        this.line(
          stmt.value === null
            ? `return ${RUNTIME_NAME}.NONE;`
            : `return ${this.expr(stmt.value)};`,
          depth,
        );
        return;
      case "tryStmt":
        this.emitTryStmt(stmt, depth);
        return;
      case "throwStmt":
        this.line(`throw ${RUNTIME_NAME}.thrown(${this.expr(stmt.value)});`, depth);
        return;
      case "deferStmt":
        this.report("E8982", stmt.span, "'defer'");
        this.line("// defer is not emitted by the Java backend yet.", depth);
        return;
      case "guardStmt":
        this.line(`if (!${RUNTIME_NAME}.truthy(${this.expr(stmt.condition)})) {`, depth);
        this.emitBlockBody(stmt.body, depth + 1, "discard");
        this.line("}", depth);
        return;
      case "block":
        this.line("{", depth);
        this.emitBlockBody(stmt, depth + 1, "discard");
        this.line("}", depth);
        return;
    }
  }

  /** One expression in value position: `return <expr>;` when the position is a `return`, an
   *  expression statement otherwise. Java accepts only a statement expression (a call, an
   *  assignment, a construction) as a statement, so anything else is handed to the runtime's
   *  `discard`, which is a call and always a legal statement. */
  private emitValue(node: HirExpr, depth: number, mode: "return" | "discard"): void {
    if (mode === "return") {
      this.line(`return ${this.expr(node)};`, depth);
      return;
    }
    if (node.kind === "assign") {
      // A parenthesised assignment is not a Java statement expression, so the statement form is
      // written without the parentheses the expression form needs.
      this.line(`${this.assign(node, false).text};`, depth);
      return;
    }
    if (node.kind === "call") {
      this.line(`${this.expr(node)};`, depth);
      return;
    }
    this.line(`${RUNTIME_NAME}.discard(${this.expr(node)});`, depth);
  }

  /** `if` with its `else if` chain, each branch a block. */
  private emitIfStmt(stmt: HirIfStmt, depth: number): void {
    let current: HirIfStmt = stmt;
    this.line(`if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)})) {`, depth);
    this.emitBlockBody(current.then, depth + 1, "discard");
    for (;;) {
      const otherwise = current.else;
      if (otherwise === null) {
        this.line("}", depth);
        return;
      }
      if (otherwise.kind === "ifStmt") {
        current = otherwise;
        this.line(`} else if (${RUNTIME_NAME}.truthy(${this.expr(current.condition)})) {`, depth);
        this.emitBlockBody(current.then, depth + 1, "discard");
        continue;
      }
      this.line("} else {", depth);
      this.emitBlockBody(otherwise, depth + 1, "discard");
      this.line("}", depth);
      return;
    }
  }

  /** The loop binding of a `for` pattern: a name, or `__item` for the wildcard (`_` is not a
   *  legal Java identifier since Java 9). */
  private forBinding(pattern: HirPattern): string {
    if (pattern.kind === "identPat") return javaIdent(pattern.name);
    if (pattern.kind === "wildcardPat") return "__item";
    this.report("E8982", pattern.span, `for-loop pattern '${pattern.kind}'`);
    return "__item";
  }

  /** `try { ... } catch (RuntimeException e) { ... }`: the first catch clause only (see E8984).
   *  The clause binds the *Setu* value, so the emitter rebinds the name through
   *  `SetuRuntime.caught`. */
  private emitTryStmt(stmt: HirTryStmt, depth: number): void {
    this.line("try {", depth);
    this.emitBlockBody(stmt.body, depth + 1, "discard");
    const first = stmt.catches[0];
    if (first === undefined) {
      this.line(`} catch (RuntimeException ${CAUGHT_NAME}) {`, depth);
      this.line("}", depth);
      return;
    }
    if (stmt.catches.length > 1) {
      this.report("E8984", stmt.span, `${stmt.catches.length} catch clauses`);
    }
    this.line(`} catch (RuntimeException ${CAUGHT_NAME}) {`, depth);
    if (first.name !== null) {
      this.line(
        `Object ${javaIdent(first.name)} = ${RUNTIME_NAME}.caught(${CAUGHT_NAME});`,
        depth + 1,
      );
    }
    this.emitBlockBody(first.body, depth + 1, "discard");
    this.line("}", depth);
  }

  // ---- expressions --------------------------------------------------------------------------

  /** Render `node`, parenthesised when its precedence is below `parentPrec`. */
  private expr(node: HirExpr, parentPrec = 0): string {
    const rendered = this.exprPrec(node);
    return rendered.prec < parentPrec ? `(${rendered.text})` : rendered.text;
  }

  private exprPrec(node: HirExpr): Rendered {
    switch (node.kind) {
      case "literal":
        return this.literal(node);
      case "ident":
        // A bare `None` is the runtime's empty Option, the same value the literal `none` gives.
        if (node.name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
        // A bare `print` is the shim's function value; a module that declares its own `print`
        // wins, because `functions` holds the module's own names.
        if (node.name === "print" && !this.functions.has("print")) {
          return { text: `${RUNTIME_NAME}.PRINT`, prec: PREC.primary };
        }
        return { text: javaIdent(node.name), prec: PREC.primary };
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
      case "assign":
        return this.assign(node, true);
      case "member":
        return this.member(node);
      case "index": {
        const object = this.expr(node.object);
        const index = this.expr(node.index);
        return { text: `${RUNTIME_NAME}.index(${object}, ${index})`, prec: PREC.primary };
      }
      case "listLiteral":
        this.report("E8982", node.span, "list literal");
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      case "matchExpr":
        return this.matchExpr(node);
    }
  }

  /** A literal, re-spelled for Java: `true`/`false` become the boxed constants, `none` the
   *  runtime's empty Option, a string a Java string literal holding the same value, a
   *  triple-quoted string a Java string literal with its newlines escaped, a raw string the text
   *  its raw escapes decode to, a byte literal its numeric value, and an int or float literal a
   *  Java `long` or `double` literal. */
  private literal(node: HirLiteral): Rendered {
    const rendered = this.literalText(node.literalKind, node.text);
    if (rendered === null) {
      this.report("E8982", node.span, `${node.literalKind} literal ${node.text}`);
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    return rendered;
  }

  /** The Java text of a literal of `kind` spelled `text`, or `null` when the emitter cannot read
   *  it (the caller reports the E8982). The same helper spells a literal match arm, so a literal
   *  pattern and the value it compares against always come out the same way. */
  private literalText(kind: HirLiteral["literalKind"], text: string): Rendered | null {
    switch (kind) {
      case "none":
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      case "bool":
        return { text: text === "true" ? "Boolean.TRUE" : "Boolean.FALSE", prec: PREC.primary };
      case "int": {
        const value = javaInt(text);
        return value === null ? null : { text: value, prec: PREC.primary };
      }
      case "float": {
        const value = javaFloat(text);
        return value === null ? null : { text: value, prec: PREC.primary };
      }
      case "string":
        return { text: javaString(decodeEscapes(quotedContent(text, 1))), prec: PREC.primary };
      case "char":
        return { text: javaString(decodeEscapes(quotedContent(text, 1))), prec: PREC.primary };
      case "rawString":
        return { text: javaString(decodeRawString(text)), prec: PREC.primary };
      case "multilineString":
        return {
          text: javaString(decodeEscapes(quotedContent(text, 3))),
          prec: PREC.primary,
        };
      case "byte": {
        const value = decodeByte(text);
        return value === null ? null : { text: `${value}L`, prec: PREC.primary };
      }
    }
  }

  private member(node: HirMember): Rendered {
    // A unit variant read as a value (`Shape.Empty`) is the empty record of that variant.
    const variant = this.variantOf(node);
    if (variant !== null) {
      if (variant.arity > 0) {
        this.report(
          "E8987",
          node.span,
          `enum variant '${variant.enumName}.${node.name}' takes ${variant.arity} argument(s), got 0`,
        );
        return { text: "null", prec: PREC.primary };
      }
      return { text: `new ${variant.javaName}()`, prec: PREC.primary };
    }
    const object = this.expr(node.object);
    return {
      text: `${RUNTIME_NAME}.member(${object}, ${javaString(this.memberName(node.name))})`,
      prec: PREC.primary,
    };
  }

  /** The name a member read or write spells in the emitted Java. In the native mode a record
   *  component is named by `javaIdent`, so a Setu field whose name is a Java keyword
   *  (`class`) is read as the component `class_`. */
  private memberName(name: string): string {
    return this.nativeTypes ? javaIdent(name) : name;
  }

  /** The enum variant a member expression names (`Shape.Circle`), when the native mode knows the
   *  enum and the variant in this module; `null` otherwise, so the member stays an ordinary
   *  member access. */
  private variantOf(
    node: HirMember,
  ): { enumName: string; arity: number; javaName: string } | null {
    if (!this.nativeTypes) return null;
    if (node.object.kind !== "ident") return null;
    const enumDecl = this.enums.get(node.object.name);
    if (enumDecl === undefined) return null;
    const variant = enumDecl.variants.find((candidate) => candidate.name === node.name);
    if (variant === undefined) return null;
    return {
      enumName: enumDecl.name,
      arity: variant.payload.length,
      javaName: `${javaIdent(enumDecl.name)}.${javaIdent(variant.name)}`,
    };
  }

  /** Report E8987 when a record construction supplies a number of arguments other than the one
   *  its canonical constructor takes. The construction is emitted as written either way. */
  private checkArity(what: string, expected: number, actual: number, span: Span): void {
    if (expected === actual) return;
    this.report("E8987", span, `${what} takes ${expected} argument(s), got ${actual}`);
  }

  /** A fresh pattern temporary: `__setu_m0`, `__setu_lit1`, ... */
  private nextTemp(): number {
    const value = this.tempCount;
    this.tempCount += 1;
    return value;
  }

  private call(node: HirCall): Rendered {
    return this.callText(node.callee, this.callArgs(node.args, []));
  }

  /** A call of `callee` with the already-rendered `args`. A module function is a direct static
   *  method call; `print`, the Option/Result constructors and the accessors are the runtime's;
   *  a member call that is not an accessor is resolved by the runtime's `member`/`call` pair;
   *  any other callee is a function value, invoked through the runtime's `call`. */
  private callText(callee: HirExpr, args: readonly string[]): Rendered {
    const text = args.join(", ");
    if (callee.kind === "ident") {
      const name = callee.name;
      // `Point(1, 2)` on a struct is the record's canonical constructor.
      const struct = this.structs.get(name);
      if (this.nativeTypes && struct !== undefined) {
        this.checkArity(`struct '${name}'`, struct.fields.length, args.length, callee.span);
        return { text: `new ${javaIdent(name)}(${text})`, prec: PREC.primary };
      }
      const ctor = OPTION_CTORS[name];
      if (ctor !== undefined) {
        return { text: `${RUNTIME_NAME}.${ctor}(${text})`, prec: PREC.primary };
      }
      if (name === "None") return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
      if (this.functions.has(name)) {
        return { text: `${javaIdent(name)}(${text})`, prec: PREC.primary };
      }
      if (name === "print") {
        return { text: `${RUNTIME_NAME}.print(${text})`, prec: PREC.primary };
      }
      return {
        text: `${RUNTIME_NAME}.call(${[javaIdent(name), ...args].join(", ")})`,
        prec: PREC.primary,
      };
    }
    if (callee.kind === "member") {
      // `Shape.Circle(2.5)` is the variant record's canonical constructor.
      const variant = this.variantOf(callee);
      if (variant !== null) {
        this.checkArity(
          `enum variant '${variant.enumName}.${callee.name}'`,
          variant.arity,
          args.length,
          callee.span,
        );
        return { text: `new ${variant.javaName}(${text})`, prec: PREC.primary };
      }
      const method = RESULT_METHODS[callee.name];
      if (method !== undefined) {
        const receiver = this.expr(callee.object);
        return {
          text: `${RUNTIME_NAME}.${method}(${[receiver, ...args].join(", ")})`,
          prec: PREC.primary,
        };
      }
    }
    const rendered = this.expr(callee);
    return {
      text: `${RUNTIME_NAME}.call(${[rendered, ...args].join(", ")})`,
      prec: PREC.primary,
    };
  }

  /** Render the arguments of a call, after `prefix` (the piped value, when there is one). A
   *  named argument loses its name: Java has no named arguments (E8986). */
  private callArgs(args: readonly HirArg[], prefix: readonly string[]): string[] {
    const rendered = [...prefix];
    for (const arg of args) {
      if (arg.name !== null) this.report("E8986", arg.span, `argument '${arg.name}'`);
      rendered.push(this.expr(arg.value));
    }
    return rendered;
  }

  private binary(node: HirBinary): Rendered {
    const left = this.expr(node.left);
    const right = this.expr(node.right);
    // `a ?? b`: in Setu `??` supplies the default of an absent Option (there is no untyped null).
    if (node.op === "??") {
      return { text: `${RUNTIME_NAME}.unwrapOr(${left}, ${right})`, prec: PREC.primary };
    }
    // `==`/`!=` are Setu's structural equality: the shim compares Options, Results and lists by
    // shape, numbers by value, and the rest with `equals`.
    if (node.op === "==") {
      return { text: `${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    if (node.op === "!=") {
      return { text: `!${RUNTIME_NAME}.eq(${left}, ${right})`, prec: PREC.primary };
    }
    // `and`/`or` must not evaluate the right side when the left decides the answer, so they stay
    // Java's short-circuit operators over the shim's truthiness test.
    if (node.op === "and") {
      return {
        text: `(${RUNTIME_NAME}.truthy(${left}) && ${RUNTIME_NAME}.truthy(${right}))`,
        prec: PREC.primary,
      };
    }
    if (node.op === "or") {
      return {
        text: `(${RUNTIME_NAME}.truthy(${left}) || ${RUNTIME_NAME}.truthy(${right}))`,
        prec: PREC.primary,
      };
    }
    const arithmetic = ARITHMETIC_FUNCS[node.op];
    if (arithmetic !== undefined) {
      return { text: `${RUNTIME_NAME}.${arithmetic}(${left}, ${right})`, prec: PREC.primary };
    }
    const compare = COMPARE_FUNCS[node.op];
    if (compare !== undefined) {
      return { text: `${RUNTIME_NAME}.${compare}(${left}, ${right})`, prec: PREC.primary };
    }
    this.report("E8983", node.span, `operator '${node.op}'`);
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  private unary(node: HirUnary): Rendered {
    const operand = this.expr(node.operand);
    switch (node.op) {
      case "!":
        return { text: `!${RUNTIME_NAME}.truthy(${operand})`, prec: PREC.primary };
      case "-":
        return { text: `${RUNTIME_NAME}.neg(${operand})`, prec: PREC.primary };
      case "+":
        // Unary plus is the identity on a number; the value model has no sign to flip.
        return { text: operand, prec: PREC.primary };
      default:
        this.report("E8983", node.span, `operator '${node.op}'`);
        return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
  }

  /** An `if` expression as the runtime's `choice`, each branch a `Supplier<Object>` lambda, so a
   *  branch with statements is a block lambda that returns and one without is a plain lambda. */
  private ifExpr(node: HirIfExpr): Rendered {
    const condition = `${RUNTIME_NAME}.truthy(${this.expr(node.condition)})`;
    const thenText = this.supplier(node.then);
    const elseText =
      node.else.kind === "ifExpr"
        ? `() -> ${this.expr(node.else)}`
        : this.supplier(node.else);
    return {
      text: `${RUNTIME_NAME}.choice(${condition}, ${thenText}, ${elseText})`,
      prec: PREC.primary,
    };
  }

  /** A block as the body of a `Supplier<Object>` lambda. */
  private supplier(block: HirBlock): string {
    if (block.statements.length === 0) {
      const value = block.value === null ? `${RUNTIME_NAME}.NONE` : this.expr(block.value);
      return `() -> ${value}`;
    }
    const statements = this.blockStatements(block, "return");
    return `() -> {\n${indentLines(statements)}\n}`;
  }

  /** A Setu lambda as an `Fn` value: one varargs lambda for every arity, with the parameters
   *  unpacked into locals of their Setu names so the body reads them by name. */
  private lambda(node: HirLambda): Rendered {
    const unpacks = node.params.map(
      (param, index) => `Object ${javaIdent(param.name)} = ${LAMBDA_ARGS}[${index}];`,
    );
    const body = node.body;
    const inner =
      body.kind === "block" ? this.blockStatements(body, "return") : [`return ${this.expr(body)};`];
    const lines = [...unpacks, ...inner];
    return {
      text: `${RUNTIME_NAME}.fn((Object... ${LAMBDA_ARGS}) -> {\n${indentLines(lines)}\n})`,
      prec: PREC.primary,
    };
  }

  /** `left |> right`: `right(left)`, or `right(left, args...)` when the right side is a call.
   *  The desugaring belongs to `hir-to-sir` in the plan; this is its direct form. */
  private pipe(node: HirPipe): Rendered {
    const left = this.expr(node.left);
    const right = node.right;
    if (right.kind === "call") {
      return this.callText(right.callee, this.callArgs(right.args, [left]));
    }
    if (right.kind === "ident" || right.kind === "member") {
      return this.callText(right, [left]);
    }
    this.report("E8982", node.span, "pipe into a non-callable expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** `target op value`. A Java assignment is an expression, so the same node serves both
   *  positions; `wrap` adds the parentheses the expression form needs and the statement form
   *  must not have. A target that is not a name, a member or an index is E8982. */
  private assign(node: HirAssign, wrap: boolean): Rendered {
    if (!ASSIGN_OPS.has(node.op)) {
      this.report("E8983", node.span, `operator '${node.op}'`);
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    const value = this.expr(node.value);
    const target = node.target;
    if (target.kind === "index") {
      const object = this.expr(target.object);
      const index = this.expr(target.index);
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${value})`,
          prec: PREC.assign,
        };
      }
      const read = `${RUNTIME_NAME}.index(${object}, ${index})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.indexSet(${object}, ${index}, ${update})`,
        prec: PREC.assign,
      };
    }
    if (target.kind === "member") {
      const object = this.expr(target.object);
      const name = javaString(this.memberName(target.name));
      if (node.op === "=") {
        return {
          text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${value})`,
          prec: PREC.assign,
        };
      }
      const read = `${RUNTIME_NAME}.member(${object}, ${name})`;
      const update = `${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${read}, ${value})`;
      return {
        text: `${RUNTIME_NAME}.setMember(${object}, ${name}, ${update})`,
        prec: PREC.assign,
      };
    }
    if (target.kind === "ident") {
      const name = javaIdent(target.name);
      const assigned =
        node.op === "="
          ? `${name} = ${value}`
          : `${name} = ${RUNTIME_NAME}.${ARITHMETIC_FUNCS[node.op.slice(0, 1)] ?? "add"}(${name}, ${value})`;
      return { text: wrap ? `(${assigned})` : assigned, prec: PREC.assign };
    }
    this.report("E8982", node.span, "assignment to a non-place expression");
    return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
  }

  /** The statements of a block, one line each, and then its value: `return value;` when the
   *  block is a function or lambda body (`mode: "return"`), an expression statement otherwise.
   *  Rendered into a scratch buffer, so the result can be indented and joined into an expression
   *  such as a lambda body. */
  private blockStatements(block: HirBlock, mode: "return" | "discard"): string[] {
    const saved = this.lines;
    this.lines = [];
    try {
      for (const statement of block.statements) this.emitStmt(statement, 0);
      if (block.value !== null) {
        this.emitValue(block.value, 0, mode);
      } else if (mode === "return" && !bodyReturns(block)) {
        this.line(`return ${RUNTIME_NAME}.NONE;`, 0);
      }
      return [...this.lines];
    } finally {
      this.lines = saved;
    }
  }

  // ---- match (native mode only) --------------------------------------------------------------

  /** A `match` as one Java `switch` expression over pattern labels, the labels in the order the
   *  source wrote the arms. See the module comment for the label of each Setu pattern and for the
   *  trailing `default` a switch without a catch-all arm needs. In the erased mode a `match` is
   *  E8982 and its value is the runtime's `NONE`. */
  private matchExpr(node: HirMatchExpr): Rendered {
    if (!this.nativeTypes) {
      this.report("E8982", node.span, "'match'");
      return { text: `${RUNTIME_NAME}.NONE`, prec: PREC.primary };
    }
    const lines = [`switch (${this.expr(node.subject)}) {`];
    let catchAll = false;
    for (const arm of node.arms) {
      if (catchAll) {
        // Java rejects a case dominated by an unconditional pattern before it, so the arms after
        // a catch-all are left out and reported.
        this.report("E8982", arm.span, "match arm after a catch-all arm");
        continue;
      }
      const label = this.armLabel(arm.pattern);
      lines.push(`  ${label.text} -> ${this.expr(arm.body)};`);
      if (label.catchAll) catchAll = true;
    }
    if (!catchAll) lines.push(`  default -> ${RUNTIME_NAME}.noMatch();`);
    lines.push("}");
    return { text: lines.join("\n"), prec: PREC.primary };
  }

  /** The switch label of one match arm, and whether it is unconditional (`default` or a pattern
   *  that matches every value), in which case no arm may follow it. */
  private armLabel(pattern: HirPattern): { text: string; catchAll: boolean } {
    switch (pattern.kind) {
      case "wildcardPat":
        return { text: "default", catchAll: true };
      case "identPat":
        // A name pattern binds the whole subject: `case Object x` matches every value.
        return { text: `case Object ${javaIdent(pattern.name)}`, catchAll: true };
      case "literalPat": {
        // Java has no constant label for a selector of type Object, so a literal arm is a guarded
        // pattern over every value, compared with the runtime's structural `eq`.
        const temp = `__setu_lit${this.nextTemp()}`;
        const value = this.literalText(pattern.literalKind, pattern.text);
        if (value === null) {
          this.report(
            "E8982",
            pattern.span,
            `${pattern.literalKind} literal pattern ${pattern.text}`,
          );
          return { text: `case Object ${temp} when false`, catchAll: false };
        }
        return {
          text: `case Object ${temp} when ${RUNTIME_NAME}.eq(${temp}, ${value.text})`,
          catchAll: false,
        };
      }
      case "enumPat": {
        const bind = `__setu_m${this.nextTemp()}`;
        if (!this.enums.has(pattern.enumName)) {
          this.report(
            "E8982",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return { text: `case Object ${bind} when false`, catchAll: false };
        }
        return {
          text: `case ${javaIdent(pattern.enumName)}.${javaIdent(pattern.variant)} ${bind}`,
          catchAll: false,
        };
      }
      case "structPat": {
        const record = this.recordPattern(pattern);
        if (record === null) {
          return { text: `case Object __setu_m${this.nextTemp()} when false`, catchAll: false };
        }
        return { text: `case ${record}`, catchAll: false };
      }
      case "guardPat": {
        const guarded: HirGuardPat = pattern;
        const guard = this.expr(guarded.guard);
        const inner = this.armLabel(guarded.pattern);
        // `default` has nowhere to put a `when`, so the guarded wildcard is a pattern over every
        // value instead: a guarded pattern is not unconditional, so no arm is dominated.
        if (inner.text === "default") {
          return {
            text: `case Object __setu_m${this.nextTemp()} when ${guard}`,
            catchAll: false,
          };
        }
        return { text: `${inner.text} when ${guard}`, catchAll: false };
      }
      default:
        this.report("E8982", pattern.span, `match pattern '${pattern.kind}'`);
        return { text: `case Object __setu_m${this.nextTemp()} when false`, catchAll: false };
    }
  }

  /** The record pattern of a struct pattern: `Point(Object x, Object y)`, one component per field
   *  of the struct in declaration order, a field the pattern does not mention bound to a fresh
   *  `__setu_wN`. `null` when the struct is not declared in this module (the caller reports). */
  private recordPattern(pattern: HirStructPat): string | null {
    const struct = this.structs.get(pattern.structName);
    if (struct === undefined) {
      this.report(
        "E8982",
        pattern.span,
        `struct pattern '${pattern.structName}' whose struct is not declared in this module`,
      );
      return null;
    }
    for (const given of pattern.fields) {
      if (!struct.fields.some((field) => field.name === given.name)) {
        this.report(
          "E8982",
          given.span,
          `field '${given.name}' of struct pattern '${pattern.structName}'`,
        );
      }
    }
    const parts = struct.fields.map((field) => {
      const given = pattern.fields.find((candidate) => candidate.name === field.name);
      if (given === undefined) return `Object __setu_w${this.nextTemp()}`;
      if (given.pattern === null) return `Object ${javaIdent(field.name)}`;
      return this.componentPattern(given.pattern);
    });
    return `${javaIdent(pattern.structName)}(${parts.join(", ")})`;
  }

  /** The Java pattern of one field of a record pattern. A record pattern has no constant label,
   *  no `when` and no or-pattern, so those are E8982 and the component is bound to a fresh name
   *  so the record pattern still matches the field. */
  private componentPattern(pattern: HirPattern): string {
    switch (pattern.kind) {
      case "identPat":
        return `Object ${javaIdent(pattern.name)}`;
      case "wildcardPat":
        return `Object __setu_w${this.nextTemp()}`;
      case "structPat": {
        const record = this.recordPattern(pattern);
        return record === null ? `Object __setu_w${this.nextTemp()}` : record;
      }
      case "enumPat": {
        if (!this.enums.has(pattern.enumName)) {
          this.report(
            "E8982",
            pattern.span,
            `enum pattern '${pattern.enumName}.${pattern.variant}' whose enum is not declared in this module`,
          );
          return `Object __setu_w${this.nextTemp()}`;
        }
        return `${javaIdent(pattern.enumName)}.${javaIdent(pattern.variant)} __setu_m${this.nextTemp()}`;
      }
      default:
        this.report("E8982", pattern.span, `pattern '${pattern.kind}' inside a record pattern`);
        return `Object __setu_w${this.nextTemp()}`;
    }
  }

  // ---- output -------------------------------------------------------------------------------

  /** One line, or the lines of a multi-line expression, each indented at `depth`. */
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

  private report(code: JavaBackendDiagnosticCode, span: Span, detail: string): void {
    const record = JAVA_BACKEND_DIAGNOSTIC_RECORDS[code];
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

/** Emit one HIR module as Java source text.
 *
 * Pure: the same module and options always give the same text and the same diagnostics. The
 * text ends in one newline, and is the content of `SetuModule.java`. See the module comment for
 * what is emitted and what is reported. */
export function emitJavaModule(module: HirModule, options: JavaEmitOptions = {}): JavaEmitResult {
  const functions = new Set<string>();
  const structs = new Map<string, HirStruct>();
  const enums = new Map<string, HirEnum>();
  for (const declaration of module.declarations) {
    if (declaration.kind === "function") functions.add(declaration.name);
    if (declaration.kind === "struct") structs.set(declaration.name, declaration);
    if (declaration.kind === "enum") enums.set(declaration.name, declaration);
  }
  const emitter = new JavaEmitter(
    (options.runtime ?? "inline") === "inline",
    (options.types ?? "erased") === "native",
    (options.threads ?? "virtual") === "virtual",
    (options.threads ?? "virtual") === "virtual" &&
      module.declarations.some((declaration) => declaration.kind === "function" && declaration.async),
    functions,
    structs,
    enums,
  );
  const code = emitter.emitModule(module);
  return { code, diagnostics: emitter.diagnostics };
}

// ---- type declaration helpers -----------------------------------------------------------------

/** A Setu struct as a Java record: one `Object` component per field, in declaration order. The
 *  record is a top-level type of the compilation unit beside the module class, package-private
 *  like the runtime shim, because a Java file may hold only one public type. */
function recordLines(struct: HirStruct): string[] {
  const components = struct.fields.map((field) => `Object ${javaIdent(field.name)}`).join(", ");
  return [`record ${javaIdent(struct.name)}(${components}) {`, "}"];
}

/** A Setu enum as a Java sealed interface with one nested record per variant: the interface is
 *  the type of every value of the enum, and each variant's record is a permitted subtype whose
 *  components are the payload, positionally (`v0`, `v1`, ...). An enum with no variants has
 *  nothing to permit, and a sealed interface must permit at least one subtype, so it is a plain
 *  interface. */
function sealedInterfaceLines(declaration: HirEnum): string[] {
  const name = javaIdent(declaration.name);
  if (declaration.variants.length === 0) return [`interface ${name} {`, "}"];
  const permitted = declaration.variants
    .map((variant) => `${name}.${javaIdent(variant.name)}`)
    .join(", ");
  const lines = [`sealed interface ${name} permits ${permitted} {`];
  for (const variant of declaration.variants) {
    const components = variant.payload.map((_, index) => `Object v${index}`).join(", ");
    lines.push(`  record ${javaIdent(variant.name)}(${components}) implements ${name} {`);
    lines.push("  }");
  }
  lines.push("}");
  return lines;
}

// ---- name helper ------------------------------------------------------------------------------

/** The Java spelling of a Setu name. A name that is a Java keyword or one of the names the
 *  emitted file binds gets one trailing underscore, at every use, so the rename is consistent
 *  and never changes what a program means. */
function javaIdent(name: string): string {
  if (JAVA_KEYWORDS.has(name) || RESERVED_NAMES.has(name)) return `${name}_`;
  return name;
}

// ---- return analysis --------------------------------------------------------------------------

/** True when `stmt` cannot complete normally in statement position: it is a `return`, a `throw`,
 *  or an `if` whose every branch cannot. The emitter uses it to decide whether a value-returning
 *  body needs a trailing `return SetuRuntime.NONE;` for Java's definite-return rule. A block's
 *  own value is discarded in statement position — the branch of an `if` statement that ends in
 *  an expression discards it, as it does in the JavaScript and Python backends — so a block
 *  value does not count as an exit here. */
function stmtExits(stmt: HirStmt): boolean {
  switch (stmt.kind) {
    case "returnStmt":
    case "throwStmt":
      return true;
    case "block":
      return blockExits(stmt);
    case "ifStmt": {
      if (!blockExits(stmt.then)) return false;
      const otherwise = stmt.else;
      if (otherwise === null) return false;
      if (otherwise.kind === "ifStmt") return stmtExits(otherwise);
      return blockExits(otherwise);
    }
    default:
      return false;
  }
}

/** True when the statements of `block` cannot complete normally: its last statement cannot. */
function blockExits(block: HirBlock): boolean {
  const last = block.statements[block.statements.length - 1];
  return last !== undefined && stmtExits(last);
}

/** True when a value-returning body needs no trailing `return SetuRuntime.NONE;`: the body has a
 *  value of its own (emitted as `return value;`), or its last statement cannot complete. */
function bodyReturns(block: HirBlock): boolean {
  if (block.value !== null) return true;
  return blockExits(block);
}

// ---- type helper ------------------------------------------------------------------------------

/** A type annotation as Setu wrote it, for the comments the emitter writes above a declaration.
 *  The annotation itself is erased: nothing in the emitted Java depends on this text. */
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

// ---- indentation ------------------------------------------------------------------------------

/** Indent the lines of a nested expression by one level, so a lambda body reads as a block. */
function indentLines(lines: readonly string[]): string {
  return lines.map((text) => (text.length === 0 ? "" : `${INDENT}${text}`)).join("\n");
}

// ---- literal helpers --------------------------------------------------------------------------

/** The text between the quotes of a quoted literal: `quotes` is 1 for a string or char literal
 *  and 3 for a triple-quoted string. */
function quotedContent(text: string, quotes: number): string {
  const content = text.slice(quotes);
  const close = `"`.repeat(quotes);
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

/** A Java string literal for `value`: double-quoted, with a backslash, a quote and a control
 *  character escaped, and every non-ASCII character written as a `\uXXXX` escape, so the literal
 *  is the same value whatever the source spelling was and whatever encoding javac reads it in. */
function javaString(value: string): string {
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
    if (code < 0x20 || code === 0x7f || code > 0x7e) {
      for (let unit = 0; unit < ch.length; unit += 1) {
        out += `\\u${ch.charCodeAt(unit).toString(16).padStart(4, "0")}`;
      }
      continue;
    }
    out += ch;
  }
  return `${out}"`;
}

/** A Setu int literal as a Java `long` literal: the value in decimal, whatever base the source
 *  wrote it in, so a leading zero stays decimal (`017` is seventeen, not Java's octal fifteen).
 *  Returns `null` when the text is not an integer the emitter can read. */
function javaInt(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  try {
    return `${BigInt(cleaned).toString()}L`;
  } catch {
    return null;
  }
}

/** A Setu float literal as a Java `double` literal. Returns `null` when the text is not a finite
 *  number the emitter can read. */
function javaFloat(text: string): string | null {
  const cleaned = text.replace(/_/g, "");
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return /[.eE]/.test(cleaned) ? cleaned : `${cleaned}.0`;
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
