# Standard library API design

**Doc ID:** PROC-019 | **Type:** process | **Owner:** [process-api-design-agent](../05-agents/process-api-design-agent.md)

> Small modules, explicit errors, no hidden effects, one obvious way.

| At a glance | |
|---|---|
| Rule | Small modules, explicit errors, no hidden effects, one obvious way. |
| Owner agent | [process-api-design-agent](../05-agents/process-api-design-agent.md) |

## Rule

Small modules, explicit errors, no hidden effects, one obvious way.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Naming conventions](naming-conventions.md)
- Next: [Standard library deprecation](deprecation-of-stdlib.md)
