# SIR `const` - Const

**Doc ID:** IR-001 | **Type:** SIR instruction | **Owner:** [ir-const-agent](../../05-agents/ir-const-agent.md)

> Loads a compile-time constant.

| At a glance | |
|---|---|
| Opcode | `const` |
| Result type | `T` |
| Owner agent | [ir-const-agent](../../05-agents/ir-const-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
const: const %d = value : T
```

## Semantics

Loads a compile-time constant.

## Example

```sir
entry:
    const %0 = value : T
```

## Lowering per target

Literal in every target.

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
- Next: [Copy](copy.md)
