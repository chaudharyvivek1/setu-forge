# SIR `add` - Add

**Doc ID:** IR-021 | **Type:** SIR instruction | **Owner:** [ir-add-agent](../../05-agents/ir-add-agent.md)

> Integer addition with overflow check in debug builds.

| At a glance | |
|---|---|
| Opcode | `add` |
| Result type | `int` |
| Owner agent | [ir-add-agent](../../05-agents/ir-add-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
add: add %d = %a + %b : int
```

## Semantics

Integer addition with overflow check in debug builds.

## Example

```sir
entry:
    add %0 = %a + %b : int
```

## Lowering per target

Native +.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `int` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Phi](phi.md)
- Next: [Sub](sub.md)
