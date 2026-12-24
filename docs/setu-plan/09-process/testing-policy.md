# Testing policy

**Doc ID:** PROC-006 | **Type:** process | **Owner:** [process-testing-policy-agent](../05-agents/process-testing-policy-agent.md)

> Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file.

| At a glance | |
|---|---|
| Rule | Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file. |
| Owner agent | [process-testing-policy-agent](../05-agents/process-testing-policy-agent.md) |

## Rule

Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Code review guide](code-review.md)
- Next: [CI pipeline](ci-pipeline.md)
