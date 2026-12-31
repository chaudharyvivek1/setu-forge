# Ownership and borrowing

## What is checked

`src/ownership/check.ts` implements the move, borrow and lifetime rules of the language design;
the diagnostics are the E60xx family. It is wired into `setuc check` (audit item A-06).

## What it means in practice

- a value is moved or borrowed by the rules the checker enforces
- the checker runs before emission on every target

## What is not there yet

- no `unsafe` marker and no FFI boundary
- ownership is a Setu-level check; the emitted target keeps its own memory model (garbage
  collection on js, py, java, go, cs; manual on cpp, rust, zig)

## See also

- [How the compiler works](../compiler.html) · [Rust](rust.html) — the language whose ownership
  model Setu's borrows

