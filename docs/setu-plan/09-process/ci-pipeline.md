# CI pipeline

**Doc ID:** PROC-007 | **Type:** process | **Owner:** [process-ci-pipeline-agent](../05-agents/process-ci-pipeline-agent.md)

> Build, test, corpus, format check, link check, benchmark, release gate.

| At a glance | |
|---|---|
| Rule | Build, test, corpus, format check, link check, benchmark, release gate. |
| Owner agent | [process-ci-pipeline-agent](../05-agents/process-ci-pipeline-agent.md) |

## Rule

Build, test, corpus, format check, link check, benchmark, release gate.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Testing policy](testing-policy.md)
- Next: [Release process](release-process.md)
