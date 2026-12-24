# Risks and mitigations

**Doc ID:** OVR-007 | **Type:** overview | **Owner:** spec-writer-agent

> Risks and mitigations.

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Backend drift: targets behave differently | High | High | One conformance corpus, run on every backend in CI; a divergence blocks the release |
| Scope too wide for the team | High | High | Phase 1 ships 3 targets only; other targets start after the corpus is green |
| Error messages too terse for a model to fix | Medium | High | Every diagnostic has cause, fix and example; the replay harness scores the fix |
| Token saving smaller than claimed | Medium | Medium | Measure on the benchmark set every release; the summary form is versioned and diffed |
| Agent-generated code floods review | Medium | Medium | Patch review gate with an AST diff; a change needs a test or a contract |
| A target's toolchain changes under us | Medium | Medium | Pin the toolchain version per backend; a version bump is its own work package |
| Type system too strict; agents fight it | Medium | Medium | Escape hatch with a lint; measure the escape rate per release |
| Compiler bugs produce wrong output silently | Low | Critical | SIR verifier, output re-parse check, differential fuzzing against the target |
| Team size below plan | Medium | Medium | Work packages are sized for one engineer-week; cut by phase, not by quality gate |

---

## Related

- [Folder index](INDEX.md)
