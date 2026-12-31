# Systems and embedded

## What the job needs

- control of memory layout and allocation
- no hidden runtime, no GC pauses
- access to hardware registers, interrupts, timing
- a predictable binary

## How the mainstream stacks do it

- **C**, **C++**, **Rust**, **Zig**, **Ada**, **Fortran** (HPC), **assembly**.
- Rust adds compile-time memory safety without a GC; Zig makes allocation explicit.

## Where Setu stands

- Setu emits C++, Rust, Zig, C# and Go source — the systems targets are **toolchain-checked**
  (one probe fixture compiled and run when the toolchain is on PATH), not a systems runtime.
- Setu has no `unsafe` block, no pointer type, no volatile or interrupt construct, no
  no-std/no-GC mode: every target it emits to keeps its own runtime.
- Ownership and borrowing are checked in the compiler (`src/ownership/`), which is the closest
  piece to a systems story.

## What it would take

- a no-runtime target mode (freestanding C or Zig)
- pointer and unsafe constructs with explicit markers
- an allocation model in the type system

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
