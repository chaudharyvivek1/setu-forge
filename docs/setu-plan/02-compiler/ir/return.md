# SIR `return` - Return

**Doc ID:** IR-015 | **Type:** SIR instruction | **Owner:** [ir-return-agent](../../05-agents/ir-return-agent.md)

> Returns from the current function.

| At a glance | |
|---|---|
| Opcode | `return` |
| Result type | `unit` |
| Owner agent | [ir-return-agent](../../05-agents/ir-return-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
return: return %v
```

## Semantics

Returns from the current function.

## Example

```sir
entry:
    return %v
```

## Lowering per target

return statement.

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
- Previous: [Method call](method_call.md)
- Next: [Jump](jump.md)
