# String literals

**Doc ID:** LANG-003 | **Type:** language reference | **Owner:** [lang-string-literal-agent](../../05-agents/lang-string-literal-agent.md)

> Strings are immutable UTF-8 sequences with C-style escapes and interpolation with {expr}.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `string-literal` |
| Owner agent | [lang-string-literal-agent](../../05-agents/lang-string-literal-agent.md) |
| Corpus case | C-0003 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let name = "Setu"   let esc = "tab\there"
```

## Meaning

Strings are immutable UTF-8 sequences with C-style escapes and interpolation with {expr}.

## Rules

Interpolation is lowered to a concatenation or a format call per target, never to eval.

## Edge cases and pitfalls

- A brace in text must be doubled ({{) or the parser reads it as interpolation.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: template literal; Python: f-string; Java: String.format or concat; Go: fmt.Sprintf.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Float literals](float-literal.md)
- Next: [Template strings](template-string.md)
