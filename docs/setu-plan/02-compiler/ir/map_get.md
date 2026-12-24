# SIR `map_get` - Map get

**Doc ID:** IR-047 | **Type:** SIR instruction | **Owner:** [ir-map_get-agent](../../05-agents/ir-map_get-agent.md)

> Looks up a key.

| At a glance | |
|---|---|
| Opcode | `map_get` |
| Result type | `V?` |
| Owner agent | [ir-map_get-agent](../../05-agents/ir-map_get-agent.md) |
| Verifier rule | operand types match the signature |

## Signature

```
map_get: map_get %d = %m[%k] : V?
```

## Semantics

Looks up a key.

## Example

```sir
entry:
    map_get %0 = %m[%k] : V?
```

## Lowering per target

get / getOrDefault.

## Verifier rules

- Operand types match the signature.
- The block is terminated by a terminator instruction.
- The result type `V?` matches the declared type of the destination.

## Optimisations that touch it

Constant folding, CSE and DCE may rewrite this instruction only when it is pure; an instruction with an effect is never removed or merged.

## Acceptance checks

- A unit test emits this instruction from a Setu source and re-parses it.
- Every stable backend lowers it and the corpus case passes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Map new](map_new.md)
- Next: [Map set](map_set.md)
