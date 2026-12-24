# Effect handler inlining

**Doc ID:** OPT-020 | **Type:** optimisation | **Owner:** [opt-effect-handler-inline-agent](../../05-agents/opt-effect-handler-inline-agent.md)

> Replaces a handler call with a direct call when the handler is statically known.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | None. |
| Owner agent | [opt-effect-handler-inline-agent](../../05-agents/opt-effect-handler-inline-agent.md) |

## What it does

Replaces a handler call with a direct call when the handler is statically known.

## Correctness risk

None.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Comptime unrolling](comptime-unroll.md)
- Next: [Dead import removal](dead-import-removal.md)
