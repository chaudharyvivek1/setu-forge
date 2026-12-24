# SIR `switch_val` - Switch on value

**Doc ID:** IR-019 | **Type:** SIR instruction | **Owner:** [ir-switch_val-agent](../../05-agents/ir-switch_val-agent.md)

> Branches on an integer or string value.

| At a glance | |
|---|---|
| Opcode | `switch_val` |
| Result type | `unit` |
| Owner agent | [ir-switch_val-agent](../../05-agents/ir-switch_val-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
switch_val: switch_val %v { 1 => bb1, _ => bb2 }
```

## Semantics

Branches on an integer or string value.

## Example

```sir
entry:
    switch_val %v { 1 => bb1, _ => bb2 }
```

## Lowering per target

switch statement.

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
- Previous: [Switch on tag](switch_tag.md)
- Next: [Phi](phi.md)
