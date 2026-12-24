# SIR `call` - Call

**Doc ID:** IR-012 | **Type:** SIR instruction | **Owner:** [ir-call-agent](../../05-agents/ir-call-agent.md)

> Calls a function or a closure.

| At a glance | |
|---|---|
| Opcode | `call` |
| Result type | `T` |
| Owner agent | [ir-call-agent](../../05-agents/ir-call-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
call: call %d = %f(%a, %b) : T
```

## Semantics

Calls a function or a closure.

## Example

```sir
entry:
    call %0 = %f(%a, %b) : T
```

## Lowering per target

A direct call in every target.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `T` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Len](len.md)
- Next: [Indirect call](call_indirect.md)
