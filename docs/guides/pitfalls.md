# Setu pitfalls by construct

**Doc ID:** GUIDE-001 | **Type:** guide | **Owner:** [WP-140](../setu-plan/07-engineering/workpackages/WP-140.md)

> What goes wrong with each core Setu construct, what the compiler does about it today, and what to write instead.

This guide is the per-construct pitfalls pass of WP-140. It covers thirteen constructs — `let` and
`const`, `if` and `else`, `match`, loops, `defer`, functions, closures, Option and Result, structs
and enums, effects, generics, `?` propagation and `if let` — and for each one gives a short entry
in three parts:

- **Pitfall** — the mistake, as a small Setu program.
- **What happens** — what `setuc check` prints for that program, with the diagnostic code.
- **What to do instead** — the form that is accepted today.

## How to read an entry

Every program in this guide was run through this repository's compiler:

```
node dist/src/cli.js check <file>            # the diagnostics quoted under "What happens"
node dist/src/cli.js build <file> --target js
node dist/src/cli.js run <file>
```

The code and the exit status in "What happens" are what that command printed on the compiler in
this repository (Node 20). They are not copied from the plan.

Where the compiler and the language reference disagree, the entry says so and calls it a **known
gap**. The plan is the specification; the compiler is what you can run today. A gap is never the
language's intent — do not build a style on it.

Two kinds of diagnostic matter when you read an entry:

- an **emission** error — lexer (`E10xx`), parser (`E20xx`), the CST to AST lowering, HIR and the
  backends — means there is no module: `setuc build` and `setuc run` stop;
- an **analysis** error — names (`E30xx`), types (`E4xxx`), effects (`E50xx`) — is printed and
  counted, but `setuc build` and `setuc run` still emit the program. Only `setuc check` exits 1 on
  it.

That split is why a struct constructor can print a type error and still build (see
[Structs and enums](#structs-and-enums)).

## `let` and `const`

**Pitfall.** Changing the value of a name bound with `let`, or of a `const`.

```setu
fn main() -> int {
  let x = 1
  x = 2
  return x
}

print(main())
```

**What happens.** `setuc check` reports **`E4026` "Cannot mutate an immutable binding"** at the
target of the assignment and exits 1 — `let` introduces an immutable binding, and rebinding the
name is a compile error (LANG-031). No module is emitted. The same code is reported for a `const`
reassigned the same way, for a compound assignment to a `let` (`x += 1`), for a `for` loop
variable and for a name a `match` arm binds. A parameter is immutable too unless it is declared
`mut`: `fn f(x: int)` with `x = 2` is `E4026`, `fn f(mut x: int)` is assignable, and
`fn bump(mut self: P)` mutates the receiver.

What the checker does catch is the type of an assignment and of an annotated binding: a `let mut
x: int = 0` followed by `x = "text"` is `E4002`, and `let x: string = 1` is `E4001`. Shadowing a
name in an inner block is legal and is not reported either — the reference's lint is not
implemented.

**What to do instead.** Write `let mut x = 1` when the value changes; the mutation is then
intended, and a wrong-typed assignment is still `E4002`.

## `if` and `else`

**Pitfall.** Using `if` as a value with no `else`, or with two branches of different types.

```setu
fn pick(n: int) -> int {
  let v = if n > 0 { "pos" }
  return n
}
```

**What happens.** `E2005` — "Missing else in an if-expression" — on the `if`, plus `E4012` on the
`let` for the binding it could not type, and the parser's recovery diagnostics for the same spot.
With an `else` whose branch has another type — `if n > 0 { "pos" } else { 0 }` — the report is
`E4017` "No common type for branches". A condition that is not a `bool` (`if n { … }` with
`n: int`) is `E4013`.

**What to do instead.** Give the `if` an `else` and make both branches the same type. Use `if` as
a statement when there is nothing to choose. Write the condition as a comparison (`if n > 0`);
the checker does not treat a number as a truth value.

## `match`

**Pitfall.** A `match` that does not cover every case of the value it matches on.

```setu
enum Colour {
  Red,
  Green,
  Blue
}

fn name(c: Colour) -> string {
  match c {
    Colour.Red => "red"
    Colour.Green => "green"
  }
}

print(name(Colour.Red))
```

**What happens.** `match` works: `setuc build --target js` emits the module and `setuc run`
prints `red`. The missing `Blue` arm is a **compile error**: `setuc check` reports the
exhaustiveness checker's *Non-exhaustive match* — cause "A match does not cover every case of the
value it matches on.", fix "Add an arm for the missing case, or add a wildcard arm." — and exits
1. The checker runs on the types the expression check just computed, and its detail names the
case that is missing. An arm an earlier arm already covers is reported as the *Unreachable match
arm* warning instead. Both codes are in the diagnostics catalogue. If a program with a missing
arm is run anyway, the emitted JavaScript throws `Error: non-exhaustive match` when the
scrutinee falls through every arm.

What is caught at compile time: an empty match (`E2011`), an arm without `=>` (`E2010`), and arms
with no common type (`E4017`). A `match` used as a statement — `match c { Colour.Red => print(1),
Colour.Blue => print(2) }` — now checks clean, builds and runs. A guarded arm
(`x if x > 0 => "pos"`) checks clean and runs too, as does a `match` over an `int`, a `bool` or a
`string`.

One pattern shape is still a gap: a payload pattern does not parse. `Shape.Circle(r) => …` is
reported as `E2010`, "Match arm is missing =>", together with the parser's recovery diagnostics,
whether the case name is qualified or bare. **Known gap.** So the left of
`=>` may be a literal, a unit case name, a binding name with a guard, or `_` — and a payload case
has to be taken apart by its index instead.

An arm body is an expression, not a statement: `6 => return "weekend"` does not parse (`E2001`),
so a `match` that wants to leave the function has to be the value the `return` returns. **Known
gap.** An arm that calls something — `6 => print("weekend")` — is fine.

**What to do instead.** Always write a `_` arm, or every case, so the program cannot fall through
at run time. Case patterns may be written bare (`Red => …`) or qualified (`Colour.Red => …`);
both check clean, and the qualified form is the one the reference shows.

## Loops: `for` and `while`

**Pitfall.** Using `break` or `continue` inside a loop body, labelling a loop, iterating a string,
or a `while` condition that is not a `bool`.

```setu
fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    if x < 0 {
      continue
    }
    acc += x
  }
  return acc
}
```

**What happens.** `break` and `continue` parse, type-check and run: the snippet above is
accepted, and `if x < 0 { continue }` skips the iteration. A `break` or `continue` with no loop
around it is `E2013` / `E2014`. Loops can be labelled too — `outer: for x in xs { … break outer }`
and `outer: while cond { … continue outer }` — with `E3020` "Label not found" for a label no
enclosing loop declares and `E3021` "Duplicate label" for a second loop with the same name. Labels
go on `for` and `while`; `outer: { … }` and `outer: if …` are `E2001`.

Everything else the loop body needs works now. A list literal parses, checks clean and runs:
`let xs = [1, 2, 3]` followed by `print(xs)` prints `[1, 2, 3]`. `for x in xs` iterates it, and
so does `for x in [1, 2, 3]` — a list literal written directly as the iterable. `xs[0]` reads an
element. A `for` loop over a `list[T]` parameter is clean too.

Still reported: `for ch in "abc"` is `E4030` — a string is not iterable as characters here; `while
n` with `n: int` is `E4013`; `range(0, 3)` is `E3001` (the prelude functions are not in scope in
this build) followed by `E4018`. The list operations that belong to the prelude are not in scope
either: `len(xs)` is `E3001` plus `E4018`, and `xs.push(4)` is `E4019`, because `.push` is not a
method the checker knows. A list literal with elements of two types (`[1, "a"]`) is `E4017`.

**What to do instead.** Loop over a `list[T]` you were given or a list literal, write the
condition as a `bool`, and let the condition end the loop rather than `break`. For an early exit,
return from the function, or fold the test into the condition (`while i < n and not done`). Count
the elements with a `for` loop and a counter rather than `len`, and build a list with a literal
rather than `push`.

## `defer`

**Pitfall.** Expecting a `defer` to run where it is written, or writing one in a function that
declares no effect.

```setu
fn greet() -> int {
  defer print("bye")
  print("hi")
  return 0
}

print(greet())
```

**What happens.** `setuc check` reports `E5002` "Effect in a pure function" on each of the two
`print` calls — the deferred one and the plain one — because `print` is an effect and `greet`
declares none. That is an **analysis** error: `setuc build --target js` still emits the module
and `setuc run` still runs it, printing `hi` and then `bye`. Add `effect[io]` to the signature —
`fn greet() -> int effect[io]` — and both reports are gone. `defer` runs at the end of the block
it is written in, last in first out: two `defer` statements in one block run in reverse order, a
`defer` inside a `while` body runs once per iteration, and a `defer` at the top level of the file
runs at the end of the module.

**What to do instead.** Write `defer` in a function whose signature declares the effect the
deferred call needs, and put the deferred call in the same block as the code it is meant to run
after. Do not use `defer` in place of a plain sequence of statements when the order is what you
care about.

## Functions

**Pitfall.** Calling a function with the wrong number or type of arguments, or declaring one
without a return type.

```setu
fn add(a: int, b: int) -> int { a + b }

fn main() -> int {
  return add(1)
}
```

**What happens.** `E4005` "Wrong number of arguments". A wrong argument type is `E4004`, a
returned value of the wrong type `E4003`, a `fn` with no `-> type` `E2006`, a parameter with no
type `E2007`, two items with one name `E3003`, and a call of something that is not a function
(`n(1)` where `n: int`) `E4018`.

**What to do instead.** Write the signature out in full — the reference says inference never
crosses a function boundary, and the checker agrees — and pass exactly the arguments the
signature names. Convert explicitly: the checker does not widen `int` to `float` for you.

## Closures

**Pitfall.** Expecting a closure to capture a `let mut` local and mutate it, and assuming closure
parameters need annotations.

```setu
fn counter() -> int {
  let mut total: int = 0
  let bump = fn(d: int) { total += d }
  bump(1)
  return total
}

print(counter())
```

**What happens.** `setuc check` passes with 0 diagnostics, and `setuc run` prints `1`: on the
JavaScript target the mutation of the captured local is visible in the enclosing function. The
reference says a closure captures the locals around it by value; the checker has no capture
analysis, so nothing warns about the difference. **Known gap.**

A closure that only reads an outer `let` (`let add = fn(x: int) x + base`) checks clean, and so
does a closure parameter with no annotation (`fn(x) x + base`) — `E2007` is reported for function
declarations, not for lambdas.

**What to do instead.** Prefer a closure that reads outer values and returns a result over one
that mutates a captured local; pass the changing value in as an argument. Annotate closure
parameters anyway, so the signature survives a change of checker.

## Option and Result

**Pitfall.** Building an Option with `Some(x)` or a Result with `Ok(x)` / `Err(e)`, and calling
`.unwrap()`.

```setu
fn main() -> int {
  let maybe: int? = none
  return maybe.unwrap()
}
```

**What happens.** `E4019` "Field access on a non-struct" on `maybe.unwrap()` — the type checker
does not model the Option methods. `Some(5)`, `Ok(1)` and `Err(e)` are `E3001` (unresolved name)
followed by `E4018`: the prelude's constructors are not in scope in this build. `let x: int? = 5`
is `E4001` — a plain `int` is not an `int?`, and there is no constructor to lift it — and
`let x = none` with no annotation passes where the reference says `E4012`. **Known gaps.**

What works today: `let x: int? = none` (0 diagnostics), `x ?? 0` for a default (0 diagnostics; `??`
on a value that is not optional is `E4021`), and `if let` or `match` to take a `T?` apart.

**What to do instead.** Annotate every `none` (`let x: int? = none`). Use `??` for a default and
`if let` or `match` to unwrap. Do not write `.unwrap()` or `.unwrap_or()` until the Option methods
are modelled; do not write `Some(…)`, `Ok(…)` or `Err(…)` in this build.

## Structs and enums

**Pitfall.** Writing a struct literal with field names, reading a field the struct does not have,
and building an enum value.

```setu
struct Point {
  x: int,
  y: int
}

fn main() -> int {
  let p = Point { x: 1, y: 2 }
  return p.x
}
```

**What happens.** `E2001` at the `{`: a struct is built positionally, `Point(1, 2)`, and the brace
literal does not parse. The field name `x` inside the braces is `E3001`, and the `p.x` after it is
`E4019` (the `let` it reads was never bound). Fields go one per line with a comma; the same goes
for the cases of an enum.

`Point(1, 2)` — the positional constructor — checks clean: the type checker types a struct name
in callee position as the struct's constructor, its fields in declaration order as the
parameters (a wrong count is `E4005`, a wrong field type is `E4004`). A field the struct does not
have is `E4007` — `fn f(p: Point) -> int { p.z }` — when the type of the value is known.

Enum values work now. `let c = Colour.Red` checks clean, builds and prints `Red`; so does
`Colour.Red == Colour.Red`, a payload case such as `Shape.Circle(2.5)`, and passing a case to a
function that takes the enum. The earlier gap — a qualified case reported as `E4019`, field access
on a non-struct — is closed. **Known gap**: the named-field struct literal still does not parse.

**What to do instead.** Declare fields and cases one per line with commas. Construct structs
positionally and read fields by their declared names. Write enum values qualified
(`Colour.Red`), which is the form the reference shows.

## Effects

**Pitfall.** Calling `print` from a function with no effect clause, and declaring an effect of your
own.

```setu
fn shout(s: string) -> unit {
  print(s)
}
```

**What happens.** `E5002` "Effect in a pure function". With a clause that does not list the
effect the report is `E5001`; a pure function that calls a function declaring an effect is
`E5008`. An effect name that is not one of the seven standard effects is `E2033` — today the
accepted names are `io`, `net`, `fs`, `db`, `time`, `random` and `async`. The `effect Name { fn … }`
declaration the reference shows does not parse in this build (`E2001` on the name). **Known gap**:
a user-declared effect cannot be written yet.

**What to do instead.** Add `effect[io]` — or the effect the call needs — to the signature of the
function that makes the call, and to every caller up to the entry point. Use one of the seven
standard names, and leave the declaration of a new effect for the work package that adds it.

## Generics

**Pitfall.** Expecting the bound to be checked where the generic is called, and writing a
recursive generic type.

```setu
trait Ord {
  fn cmp(self: int, other: int) -> int
}

struct Plain {
  n: int
}

fn largest[T: Ord](a: T, b: T) -> T {
  a
}

fn main() -> int {
  let x = largest(1, 2)
  return 0
}
```

**What happens.** `ok (0 diagnostics)`: `int` has no `Ord` impl, and the call passes. A bound is
checked where the type is written out — `fn take(b: Box[Plain]) -> int` with `struct Box[T: Ord]`
is `E4011` — which is the rule the reference states as "bounds are checked at the definition, not
at the call site". A duplicate type parameter (`fn f[T, T]`) is `E3016` and `E3003`. A recursive
generic such as `struct Node { next: Node? }` passes where the reference gives `E4024`.
**Known gap** for the call-site bound and the recursion bound.

**What to do instead.** Satisfy the bound where you name the type, and add the impl for the type
you pass. Check the bound at the call site by hand until the checker reports it.

## `?` propagation

**Pitfall.** Using `?` on a `Result`.

```setu
fn parse(s: string) -> Result[int, string] {
  return 0
}

fn load(s: string) -> Result[int, string] {
  let n = parse(s)?
  return n
}
```

**What happens.** `E4021` "Cannot unwrap a non-optional" on `parse(s)?`: the type checker knows
`T?` as the optional type and does not model `Result`, so `?` on a Result is treated as unwrapping
something that is not optional. The same gap makes `return 0` from a `-> Result[int, string]`
function `E4003`, and `Ok(1)` `E3001`.

On an Option, `?` yields the inner value: `fn greet(name: string?) -> string? { name? }` is
`E4003`, because the unwrapped `string` does not match the `string?` return. And `?` in a function
that returns neither an Option nor a Result — `fn greet(name: string?) -> int { let who = name?
… }` — is not diagnosed at all: the `?` ergonomics checks live in a pass that `setuc check` does
not run. **Known gaps.**

**What to do instead.** For a `T?`, use `??` — `fn greet(name: string?) -> string { return
name ?? "anonymous" }` is clean — or `if let` / `match`. For a `Result`, do not use `?` in this
build: write the success and error paths out with `match` and `return`.

## `if let`

**Pitfall.** Writing `if let Some(n) = count`, and using `if let` with a `return` in each branch.

```setu
fn describe(count: int?) -> string {
  if let Some(n) = count { "some" } else { "none" }
}
```

**What happens.** `E2002` "Expected '=' after the pattern of an 'if let'" and `E3001` on `Some`:
the pattern grammar has no payload pattern, so `Some(n)` is not a pattern. The parser says so in
its own source. **Known gap.**

What works: `if let n = count { "some" } else { "none" }` (0 diagnostics), where `n` has the
unwrapped type — `let m: string = n` inside the then block is `E4001`, so `n` is `int`. Both
branches must have a common type (`E4017`). The `else` is optional; without it the form is a
statement. Two more gaps: `if let n = 5` on a value that is not an Option is not diagnosed (the
scrutinee check is in the ergonomics pass that `check` does not run), and an `if let` whose two
branches each `return` is reported `E4003` on the whole expression.

**What to do instead.** Bind a plain name (`if let n = count`), use the block-value form and let
the function return the `if let`, and keep both branches the same type. Pass an Option in rather
than a plain value.

## Known gaps at a glance

| Construct | What the compiler does today | What the reference asks for |
|---|---|---|
| `let` / `const` | rebinding a `let` is `E4026` at check time; `let mut` and `mut` parameters are assignable | compile error |
| `let` shadowing | silent | a lint when the shadow hides a used name |
| `match` | works; a missing arm is a compile error from `setuc check` (the exhaustiveness checker's record), an unreachable arm a warning; a payload pattern and a `return` in an arm do not parse | exhaustive patterns with payloads |
| loops | `break`, `continue`, labelled loops (`outer: for …`, `break outer`), list literals and list indexing work; a label on a bare block is `E2001` | loop control as in the reference |
| closures | mutating capture is not diagnosed; runs and prints `1` on JS | capture by value |
| Option / Result | no `Some` / `Ok` / `Err`, no `.unwrap()`, `let x = none` untyped | constructors and methods from the prelude |
| structs / enums | the brace literal does not parse; `Point(1, 2)` and `Colour.Red` work | named construction |
| effects | `effect Name { … }` does not parse; seven standard names only | a declared effect |
| generics | bound checked at the annotation only; recursive generic silent | bound at the call; `E4024` |
| `?` | `Result` not modelled; `?` in a non-Option function silent | `?` on `Result` and `Option` |
| `if let` | no payload pattern; scrutinee check not run | `if let Some(n) = …` |

## Related

- [Guides index](README.md)
- [Diagnostic messages catalogue](../diagnostics/messages.md) — every message the compiler
  defines today, including the codes whose plan pages do not exist yet
- [Diagnostic message style guide](../diagnostics/style-guide.md)
- Language reference: [let bindings](../setu-plan/01-language/reference/let-binding.md),
  [if / else](../setu-plan/01-language/reference/if-else.md),
  [match expressions](../setu-plan/01-language/reference/match-expression.md),
  [for loops](../setu-plan/01-language/reference/for-loop.md),
  [defer](../setu-plan/01-language/reference/defer.md),
  [function declarations](../setu-plan/01-language/reference/function-decl.md),
  [closures](../setu-plan/01-language/reference/closures.md),
  [optional types](../setu-plan/01-language/reference/optional-type.md),
  [result types](../setu-plan/01-language/reference/result-type.md),
  [struct types](../setu-plan/01-language/reference/struct-type.md),
  [enum types](../setu-plan/01-language/reference/enum-type.md),
  [effect declarations](../setu-plan/01-language/reference/effect-decl.md),
  [generic types](../setu-plan/01-language/reference/generic-type.md),
  [propagation](../setu-plan/01-language/reference/propagation.md)
- Plan: [WP-140](../setu-plan/07-engineering/workpackages/WP-140.md)
