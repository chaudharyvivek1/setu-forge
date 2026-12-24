# SIR `catch_tag` - Catch tag

**Doc ID:** IR-065 | **Type:** SIR instruction | **Owner:** [ir-catch_tag-agent](../../05-agents/ir-catch_tag-agent.md)

> Dispatches a caught error by its type tag.

| At a glance | |
|---|---|
| Opcode | `catch_tag` |
| Result type | `unit` |
| Owner agent | [ir-catch_tag-agent](../../05-agents/ir-catch_tag-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
catch_tag: catch_tag %e { E1 => bb1, _ => bb2 }
```

## Semantics

Dispatches a caught error by its type tag.

## Example

```sir
entry:
    catch_tag %e { E1 => bb1, _ => bb2 }
```

## Lowering per target

catch clause chain.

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
- Previous: [Throw](throw.md)
- Next: [Panic](panic.md)
