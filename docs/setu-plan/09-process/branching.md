# Branching and review

**Doc ID:** PROC-002 | **Type:** process | **Owner:** [process-branching-agent](../05-agents/process-branching-agent.md)

> Trunk-based development, one work package per branch, review by one owner.

| At a glance | |
|---|---|
| Rule | Trunk-based development, one work package per branch, review by one owner. |
| Owner agent | [process-branching-agent](../05-agents/process-branching-agent.md) |

## Rule

Trunk-based development, one work package per branch, review by one owner.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Repository layout](repo-layout.md)
- Next: [Commit message style](commit-style.md)
