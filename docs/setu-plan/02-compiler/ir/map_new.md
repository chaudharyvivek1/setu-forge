# SIR `map_new` - Map new

**Doc ID:** IR-046 | **Type:** SIR instruction | **Owner:** [ir-map_new-agent](../../05-agents/ir-map_new-agent.md)

> Creates an empty map.

| At a glance | |
|---|---|
| Opcode | `map_new` |
| Result type | `unit` |
| Owner agent | [ir-map_new-agent](../../05-agents/ir-map_new-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
map_new: map_new %d = map[K,V]()
```

## Semantics

Creates an empty map.

## Example

```sir
entry:
    map_new %0 = map[K,V]()
```

## Lowering per target

new Map() / {} / LinkedHashMap.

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
- Previous: [Iter next](iter_next.md)
- Next: [Map get](map_get.md)
