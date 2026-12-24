# Constant folding

**Doc ID:** OPT-001 | **Type:** optimisation | **Owner:** [opt-constant-folding-agent](../../05-agents/opt-constant-folding-agent.md)

> Evaluates constant expressions at compile time.

| At a glance | |
|---|---|
| Kind | scalar |
| Correctness risk | None; pure transform. |
| Owner agent | [opt-constant-folding-agent](../../05-agents/opt-constant-folding-agent.md) |

## What it does

Evaluates constant expressions at compile time.

## Correctness risk

None; pure transform.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Next: [Copy propagation](copy-propagation.md)
