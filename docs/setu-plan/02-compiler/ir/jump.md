# SIR `jump` - Jump

**Doc ID:** IR-016 | **Type:** SIR instruction | **Owner:** [ir-jump-agent](../../05-agents/ir-jump-agent.md)

> Unconditional branch to a basic block.

| At a glance | |
|---|---|
| Opcode | `jump` |
| Result type | `unit` |
| Owner agent | [ir-jump-agent](../../05-agents/ir-jump-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
jump: jump bb3
```

## Semantics

Unconditional branch to a basic block.

## Example

```sir
entry:
    jump bb3
```

## Lowering per target

goto equivalent; structured in most targets.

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
- Previous: [Return](return.md)
- Next: [Branch](branch.md)
