# SIR `assert` - Assert

**Doc ID:** IR-067 | **Type:** SIR instruction | **Owner:** [ir-assert-agent](../../05-agents/ir-assert-agent.md)

> Checks a condition in debug builds.

| At a glance | |
|---|---|
| Opcode | `assert` |
| Result type | `unit` |
| Owner agent | [ir-assert-agent](../../05-agents/ir-assert-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
assert: assert %c, %msg
```

## Semantics

Checks a condition in debug builds.

## Example

```sir
entry:
    assert %c, %msg
```

## Lowering per target

assert or an if-throw helper.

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
- Previous: [Panic](panic.md)
- Next: [Spawn](spawn.md)
