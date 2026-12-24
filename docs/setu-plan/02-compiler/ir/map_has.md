# SIR `map_has` - Map has

**Doc ID:** IR-049 | **Type:** SIR instruction | **Owner:** [ir-map_has-agent](../../05-agents/ir-map_has-agent.md)

> Membership test for a key.

| At a glance | |
|---|---|
| Opcode | `map_has` |
| Result type | `bool` |
| Owner agent | [ir-map_has-agent](../../05-agents/ir-map_has-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
map_has: map_has %d = %m[%k] : bool
```

## Semantics

Membership test for a key.

## Example

```sir
entry:
    map_has %0 = %m[%k] : bool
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
- Previous: [Map set](map_set.md)
- Next: [Map delete](map_del.md)
