# Guides

**Doc ID:** GUIDE-000 | **Type:** guide index | **Owner:** docs owner

> The index of `docs/guides`: the how-to pages that are not part of the plan document set.

These guides describe how to use the Setu compiler that exists in this repository today. They are
not specification: the plan in `docs/setu-plan` is. Where a guide and the plan disagree, the plan
wins and the guide says so.

| Guide | What it covers |
|---|---|
| [Pitfalls by construct](pitfalls.md) | The mistake, what the compiler prints for it, and the form that is accepted instead, for each core construct: `let` and `const`, `if` and `else`, `match`, loops, functions, closures, Option and Result, structs and enums, effects, generics, `?` propagation and `if let`. |

## Related

- [Diagnostic messages catalogue](../diagnostics/messages.md)
- [Diagnostic message style guide](../diagnostics/style-guide.md)
- [Documentation style guide](../setu-plan/09-process/docs-style.md)
- [Repository layout](../setu-plan/09-process/repo-layout.md)
