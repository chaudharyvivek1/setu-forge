# SIR `call_indirect` - Indirect call

**Doc ID:** IR-013 | **Type:** SIR instruction | **Owner:** [ir-call_indirect-agent](../../05-agents/ir-call_indirect-agent.md)

> Calls through a function pointer or a trait object.

| At a glance | |
|---|---|
| Opcode | `call_indirect` |
| Result type | `T` |
| Owner agent | [ir-call_indirect-agent](../../05-agents/ir-call_indirect-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
call_indirect: call_indirect %d = %f(%a) : T
```

## Semantics

Calls through a function pointer or a trait object.

## Example

```sir
entry:
    call_indirect %0 = %f(%a) : T
```

## Lowering per target

A dynamic dispatch call.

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
- Previous: [Call](call.md)
- Next: [Method call](method_call.md)
