# Learn Setu

Setu is a small typed language with a compiler that checks a program and can emit it for 17
targets. Backend support and verification vary by target — the [target matrix](languages.md) says
what each one has today. This page takes you from installing the compiler to
a multi-module program you can run.

Every snippet here is a working program: put it in a `.setu` file and run `setuc check` and
`setuc run` on it.

## 1. Install the compiler

```bash
npm install -g setuc
setuc --version
```

The compiler is one Node package with no runtime dependency (Node 20 or newer). From a clone of
the repository you can also build it yourself — see [Set up the compiler](guides-setup.md).

## 2. Hello, Setu

```setu
print("hello, Setu")
```

```bash
setuc check hello.setu     # ok (0 diagnostics)
setuc run hello.setu       # hello, Setu
```

`setuc check` runs the whole front end — lexer, parser, name resolution, type checker, effect
checker, and the exhaustiveness, ownership, concurrency and trait checks — and prints the
diagnostics. `setuc run` builds the JavaScript target and runs it with node.

`setuc check` is the command that refuses a program: it exits 1 when any diagnostic is an error.
`setuc build` and `setuc run` exit 1 only when an *emission* pass (lexer, parser, lowering, the
backend) reports an error; an analysis diagnostic — name resolution, the type checker, the effect
check — is printed beside the output and the code is still emitted. Run `setuc check` before
building.

## 3. Values and bindings

```setu
let answer = 42             // immutable: assigning to it is E4026
let mut count = 0           // mutable
count += 1

let name = "Setu"
let ratio = 1.5
let ok = true
let items = [1, 2, 3]
```

There is no implicit conversion between `int` and `float`: `1 + 1.5` is a type error (E4016).
Write `1.0 + 1.5`. `int / int` is integer division: `9 / 2` is 4.

Dividing an `int` by zero is a runtime error on every target — `1 / 0` and `1 % 0` throw
`RangeError: division by zero` on JavaScript and TypeScript and raise `ZeroDivisionError:
division by zero` on Python. Float division is not checked: `1.0 / 0.0` prints `Infinity`
on JavaScript and TypeScript and raises on Python.

## 4. Functions

```setu
fn add(a: int, b: int) -> int {
  return a + b
}

fn double(x: int) -> int {
  x * 2                      // the last expression is the value
}

print(add(2, 3))             // 5
print(double(21))            // 42
```

## 5. Control flow

```setu
let mut i = 0
let mut total = 0
while i < 4 {
  total += i
  i += 1
}

for x in [1, 2, 3, 4] {
  if x == 2 {
    continue
  }
  if x == 4 {
    break
  }
  total += x
}

let label = if total > 5 { "big" } else { "small" }
print(label)
```

`if` is an expression when it has both branches; a `while` loop with `break` and `continue`
works as in any C-family language.

## 6. Structs and enums

```setu
struct Point {
  x: int,
  y: int
}

enum Colour { Red, Green, Blue }

fn describe(c: Colour) -> string {
  return match c {
    Colour.Red => "red",
    Colour.Green => "green",
    Colour.Blue => "blue"
  }
}

let p = Point(1, 2)
print(p.x + p.y)             // 3
print(describe(Colour.Green)) // green
```

A `match` that leaves a variant out is **E4031** from `setuc check` — the compiler refuses the
program before it runs. An arm that no value can reach is the warning **W1006**.

## 7. Option and Result

```setu
fn divide(a: int, b: int) -> Option[int] {
  if b == 0 {
    return None
  }
  return Some(a / b)
}

let value = divide(9, 2)
print(value.unwrapOr(0))     // 4
```

`Option` and `Result` are built in; `Some`, `None`, `Ok` and `Err` are the constructors, and
`unwrapOr`, `unwrap`, `isSome`, `isNone`, `map` and `andThen` are their methods.

## 8. Effects

```setu
fn greet(name: string) -> string effect[io] {
  print("hello, " + name)
  return name
}

print(greet("Setu"))
```

An `effect` declaration says what a function does. `setuc check` reports a call that needs an
effect the caller does not declare (E5002).

## 9. More than one file

```setu
// math.setu
module math

pub fn double(x: int) -> int {
  return x * 2
}
```

```setu
// main.setu
import "math" as m

print(m.double(21))          // 42
```

An import path is a file beside the importing file (`"math"` → `math.setu`; `"lib/triple"` →
`lib/triple.setu`). The JavaScript target emits one file per module. A missing module is E3005,
an unknown item E3006, a private item E3004.

## 10. Build for another target

```bash
setuc build hello.setu --target py     # Python source on stdout
setuc build hello.setu --target rust --out hello.rs
```

`setuc build --target` accepts all 17 emitters: `js`, `py`, `ts`, `java`, `go`, `rust`, `cs`,
`cpp`, `swift`, `kotlin`, `wasm`, `sql`, `php`, `ruby`, `lua`, `dart`, `zig`. Each target has its
own page under [Targets](languages.md) that says what it emits today.

## 11. Read the diagnostics

Every diagnostic has a code, a title, a cause and a fix:

```text
hello.setu:3:10: error[E4031]: Non-exhaustive match
  cause: A match does not cover every case of the value it matches on.
  fix: Add an arm for the missing case, or add a wildcard arm.
```

`setuc check --format json` prints the same diagnostics as a JSON document for a tool, and
`--format sarif` prints a SARIF 2.1.0 log. The catalogue of every code is
[the diagnostics index](diagnostics.md); the family guide says how to read each family:
[diagnostics families](diagnostics-families.md).

## 12. Tools around the compiler

| Command | What it does |
|---|---|
| `setuc check <file>` | run the front end and print the diagnostics |
| `setuc build <file> --target <t>` | emit a target's source |
| `setuc run <file>` | build JavaScript and run it with node |
| `setuc explain <file>` | a compact JSON description of the module (the module summary) |
| `setuc duplicates <file>` | the duplicate-helper report |
| `setuc fmt <file> [--check] [--write]` | the canonical layout |
| `setuc sir <file> [--passes a,b,c]` | lower to SIR and print it |
| `setuc ledger …` | the work-package ledger |

## Where to go next

- [Documentation](docs.md) — every page of the site in one index.
- [Errors and warnings](guides-errors.md) — how to read a diagnostic and fix the common ones.
- [Build an application](guides-build-apps.md) — applications, libraries and frameworks.
- [Convert code](guides-convert-code.md) — from another language to Setu, and from Setu to a target.
- [The repository layout](guides-structure.md) — where everything lives.
