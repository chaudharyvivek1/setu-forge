# Integer literals

**Doc ID:** LANG-001 | **Type:** language reference | **Owner:** [lang-int-literal-agent](../../05-agents/lang-int-literal-agent.md)

> Integers are written in decimal, hex (0x), binary (0b) or octal (0o) with underscore separators.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `int-literal` |
| Owner agent | [lang-int-literal-agent](../../05-agents/lang-int-literal-agent.md) |
| Corpus case | C-0001 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let n = 1_000_000   // int (64-bit signed)
```

## Meaning

Integers are written in decimal, hex (0x), binary (0b) or octal (0o) with underscore separators.

## Rules

A literal that does not fit int64 is a compile error, not a silent wrap. Use bigint(...) for arbitrary size.

## Edge cases and pitfalls

- A literal above 2^53 loses precision on the js target; use bigint() there.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: BigInt only above 2^53; TS: number with a lint for precision loss; Python: int; Java: long.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Next: [Float literals](float-literal.md)
