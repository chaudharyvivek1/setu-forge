# SIR `and` - And

**Doc ID:** IR-031 | **Type:** SIR instruction | **Owner:** [ir-and-agent](../../05-agents/ir-and-agent.md)

> Short-circuit conjunction.

| At a glance | |
|---|---|
| Opcode | `and` |
| Result type | `bool` |
| Owner agent | [ir-and-agent](../../05-agents/ir-and-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
and: and %d = %a && %b : bool
```

## Semantics

Short-circuit conjunction.

## Example

```sir
entry:
    and %0 = %a && %b : bool
```

## Lowering per target

&&

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `bool` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Not](not.md)
- Next: [Or](or.md)
