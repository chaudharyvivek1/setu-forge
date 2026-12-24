# Success metrics

**Doc ID:** OVR-006 | **Type:** overview | **Owner:** spec-writer-agent

> Success metrics.

A phase is done only when these numbers are measured. Each has a target and a way to
measure it.

| Metric | Target at v1.0 | How it is measured |
|---|---|---|
| Conformance pass rate | 100% of corpus on 6 stable targets | conformance runner, per target |
| Diagnostic precision | 95% of emitted errors are true positives | labelled sample of 500 diagnostics per release |
| Diagnostic actionability | 80% of fixes applied unchanged by an agent | replay harness on the corpus |
| Token saving on a 40-turn task | 55% fewer tokens than writing 3 targets by hand | token counter on the benchmark task set |
| Build determinism | byte-identical output on rebuild | hash the output tree in CI, twice |
| Incremental rebuild | under 200 ms for a one-line edit in a 50k-line project | benchmark suite |
| Error escape rate | fewer than 1 in 1000 programs that pass the compiler fail a type-level test | mutation testing on the corpus |
| Repair attempts per bug | median 1.4, down from 3.5 | task replay log |
| New-target onboarding | under 4 weeks for a backend that passes the corpus | measured on the wasm backend |

---

## Related

- [Folder index](INDEX.md)
