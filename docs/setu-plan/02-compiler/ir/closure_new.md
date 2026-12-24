# SIR `closure_new` - Closure new

**Doc ID:** IR-058 | **Type:** SIR instruction | **Owner:** [ir-closure_new-agent](../../05-agents/ir-closure_new-agent.md)

> Creates a closure with an explicit capture list.

| At a glance | |
|---|---|
| Opcode | `closure_new` |
| Result type | `unit` |
| Owner agent | [ir-closure_new-agent](../../05-agents/ir-closure_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
closure_new: closure_new %d = fn(%a) { ... } captures [%x]
```

## Semantics

Creates a closure with an explicit capture list.

## Example

```sir
entry:
    closure_new %0 = fn(%a) { ... } captures [%x]
```

## Lowering per target

An arrow function or a lambda object.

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
- Previous: [Enum payload](enum_payload.md)
- Next: [Closure call](closure_call.md)
