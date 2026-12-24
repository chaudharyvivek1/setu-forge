# Edge-case corpus is applied

**Doc ID:** VER-050 | **Type:** verification claim | **Owner:** [verify-edge-corpus-agent](../05-agents/verify-edge-corpus-agent.md)

> Every function with a list, number or string input is tested on the 60 inputs.

| At a glance | |
|---|---|
| Claim | Every function with a list, number or string input is tested on the 60 inputs. |
| Method | Coverage report per function. |
| Owner agent | [verify-edge-corpus-agent](../05-agents/verify-edge-corpus-agent.md) |

## Claim

Every function with a list, number or string input is tested on the 60 inputs.

## Method

Coverage report per function.

## Evidence required

- A test or a measurement that would fail if the claim were false.
- The evidence is linked from this page and reruns in CI.

## If the claim is false

- A counterexample is filed as a corpus case before the fix.
- The claim page is marked open until the case passes.

## Status

Open until the evidence is attached to this page.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Duplicate helpers are reported](duplicate-helper.md)
- Next: [The 200-step benchmark runs](benchmark-200.md)
