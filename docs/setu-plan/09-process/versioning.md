# Versioning and compatibility

**Doc ID:** PROC-009 | **Type:** process | **Owner:** [process-versioning-agent](../05-agents/process-versioning-agent.md)

> Semver for the language, the compiler and the standard library separately.

| At a glance | |
|---|---|
| Rule | Semver for the language, the compiler and the standard library separately. |
| Owner agent | [process-versioning-agent](../05-agents/process-versioning-agent.md) |

## Rule

Semver for the language, the compiler and the standard library separately.

## Steps

1. Read the rule and the example in this page.
2. Apply it in the pull request that needs it.
3. Run the check named below; a failure blocks the merge.

## How it is enforced

Checked in CI where a machine can check it; reviewed by the owning agent otherwise.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Release process](release-process.md)
- Next: [Deprecation policy](deprecation.md)
