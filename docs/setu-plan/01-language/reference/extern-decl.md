# Extern declarations

**Doc ID:** LANG-041 | **Type:** language reference | **Owner:** [lang-extern-decl-agent](../../05-agents/lang-extern-decl-agent.md)

> extern declares a foreign function with a Setu signature.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `extern-decl` |
| Owner agent | [lang-extern-decl-agent](../../05-agents/lang-extern-decl-agent.md) |
| Corpus case | C-0041 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
extern fn sqlite_open(path: string) -> Result[Handle, int] from "sqlite3"
```

## Meaning

extern declares a foreign function with a Setu signature. The compiler generates the binding glue.

## Rules

Every extern call needs an unsafe block and an effect annotation; both are visible in review.

## Edge cases and pitfalls

- An extern call needs an unsafe block and an effect annotation; both are reviewed.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: a declared import; Python: ctypes or cffi shim; Java: JNI stub; Go: cgo; Rust: extern C.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Attributes](attribute.md)
- Next: [Macro declarations](macro-decl.md)
