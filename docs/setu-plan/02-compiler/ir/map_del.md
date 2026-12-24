# SIR `map_del` - Map delete

**Doc ID:** IR-050 | **Type:** SIR instruction | **Owner:** [ir-map_del-agent](../../05-agents/ir-map_del-agent.md)

> Removes a key.

| At a glance | |
|---|---|
| Opcode | `map_del` |
| Result type | `unit` |
| Owner agent | [ir-map_del-agent](../../05-agents/ir-map_del-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
map_del: map_del %m, %k
```

## Semantics

Removes a key.

## Example

```sir
entry:
    map_del %m, %k
```

## Lowering per target

delete / del.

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
- Previous: [Map has](map_has.md)
- Next: [Set new](set_new.md)
