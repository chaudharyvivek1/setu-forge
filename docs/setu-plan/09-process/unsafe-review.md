# Unsafe and extern review

**Doc ID:** PROC-022 | **Type:** process | **Owner:** [process-unsafe-review-agent](../05-agents/process-unsafe-review-agent.md)

> Two reviewers, a safety comment, a test for the invariant.

| At a glance | |
|---|---|
| Rule | Two reviewers, a safety comment, a test for the invariant. |
| Owner agent | [process-unsafe-review-agent](../05-agents/process-unsafe-review-agent.md) |

## Rule

Two reviewers, a safety comment, a test for the invariant.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Security policy](security-policy.md)
- Next: [Benchmark method](benchmark-method.md)
