# SIR `map_set` - Map set

**Doc ID:** IR-048 | **Type:** SIR instruction | **Owner:** [ir-map_set-agent](../../05-agents/ir-map_set-agent.md)

> Inserts or replaces a key.

| At a glance | |
|---|---|
| Opcode | `map_set` |
| Result type | `unit` |
| Owner agent | [ir-map_set-agent](../../05-agents/ir-map_set-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
map_set: map_set %m[%k] = %v
```

## Semantics

Inserts or replaces a key.

## Example

```sir
entry:
    map_set %m[%k] = %v
```

## Lowering per target

set / put / m[k] = v.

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
- Previous: [Map get](map_get.md)
- Next: [Map has](map_has.md)
