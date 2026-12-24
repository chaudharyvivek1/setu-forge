# SIR `closure_call` - Closure call

**Doc ID:** IR-059 | **Type:** SIR instruction | **Owner:** [ir-closure_call-agent](../../05-agents/ir-closure_call-agent.md)

> Calls a closure.

| At a glance | |
|---|---|
| Opcode | `closure_call` |
| Result type | `unit` |
| Owner agent | [ir-closure_call-agent](../../05-agents/ir-closure_call-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
closure_call: closure_call %d = %f(%a)
```

## Semantics

Calls a closure.

## Example

```sir
entry:
    closure_call %0 = %f(%a)
```

## Lowering per target

Function value call.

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
- Previous: [Closure new](closure_new.md)
- Next: [Box](box.md)
