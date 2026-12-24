# SIR `set_has` - Set has

**Doc ID:** IR-053 | **Type:** SIR instruction | **Owner:** [ir-set_has-agent](../../05-agents/ir-set_has-agent.md)

> Membership test.

| At a glance | |
|---|---|
| Opcode | `set_has` |
| Result type | `bool` |
| Owner agent | [ir-set_has-agent](../../05-agents/ir-set_has-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
set_has: set_has %d = %s[%v] : bool
```

## Semantics

Membership test.

## Example

```sir
entry:
    set_has %0 = %s[%v] : bool
```

## Lowering per target

has / in.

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
- Previous: [Set add](set_add.md)
- Next: [Struct new](struct_new.md)
