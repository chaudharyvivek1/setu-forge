# SIR `method_call` - Method call

**Doc ID:** IR-014 | **Type:** SIR instruction | **Owner:** [ir-method_call-agent](../../05-agents/ir-method_call-agent.md)

> Calls a method on a receiver.

| At a glance | |
|---|---|
| Opcode | `method_call` |
| Result type | `unit` |
| Owner agent | [ir-method_call-agent](../../05-agents/ir-method_call-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
method_call: method_call %d = %s.m(%a)
```

## Semantics

Calls a method on a receiver.

## Example

```sir
entry:
    method_call %0 = %s.m(%a)
```

## Lowering per target

Receiver method call.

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
- Previous: [Indirect call](call_indirect.md)
- Next: [Return](return.md)
