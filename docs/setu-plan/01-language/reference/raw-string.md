# Raw strings

**Doc ID:** LANG-005 | **Type:** language reference | **Owner:** [lang-raw-string-agent](../../05-agents/lang-raw-string-agent.md)

> Raw strings skip escape processing; triple quotes hold multi-line text with the common indent stripped.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `raw-string` |
| Owner agent | [lang-raw-string-agent](../../05-agents/lang-raw-string-agent.md) |
| Corpus case | C-0005 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let re = r"\d+\s*[a-z]"   let block = """line1
line2"""
```

## Meaning

Raw strings skip escape processing; triple quotes hold multi-line text with the common indent stripped.

## Rules

A raw string cannot contain its own delimiter. Use a longer delimiter run when it must.

## Edge cases and pitfalls

- A raw string still ends at its quote, so a trailing backslash needs a longer delimiter.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: String.raw; Python: r''; Java: text block; Go: backtick literal.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Template strings](template-string.md)
- Next: [Boolean literals](bool-literal.md)
