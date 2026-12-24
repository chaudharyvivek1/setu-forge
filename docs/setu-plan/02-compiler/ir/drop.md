# SIR `drop` - Drop

**Doc ID:** IR-078 | **Type:** SIR instruction | **Owner:** [ir-drop-agent](../../05-agents/ir-drop-agent.md)

> Runs the destructor of a value.

| At a glance | |
|---|---|
| Opcode | `drop` |
| Result type | `unit` |
| Owner agent | [ir-drop-agent](../../05-agents/ir-drop-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
drop: drop %v
```

## Semantics

Runs the destructor of a value.

## Example

```sir
entry:
    drop %v
```

## Lowering per target

A destructor call or a finally block.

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
- Previous: [Handler install](handler_install.md)
- Next: [Defer push](defer_push.md)
