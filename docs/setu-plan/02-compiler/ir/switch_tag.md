# SIR `switch_tag` - Switch on tag

**Doc ID:** IR-018 | **Type:** SIR instruction | **Owner:** [ir-switch_tag-agent](../../05-agents/ir-switch_tag-agent.md)

> Branches on the tag of an enum value.

| At a glance | |
|---|---|
| Opcode | `switch_tag` |
| Result type | `unit` |
| Owner agent | [ir-switch_tag-agent](../../05-agents/ir-switch_tag-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
switch_tag: switch_tag %v { 0 => bb1, 1 => bb2 }
```

## Semantics

Branches on the tag of an enum value.

## Example

```sir
entry:
    switch_tag %v { 0 => bb1, 1 => bb2 }
```

## Lowering per target

switch or if-chain.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `unit` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Branch](branch.md)
- Next: [Switch on value](switch_val.md)
