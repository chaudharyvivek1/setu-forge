# Measurement plan: how the claims get tested

**Doc ID:** OVR-019 | **Type:** overview | **Owner:** spec-writer-agent

> Measurement plan: how the claims get tested.

Every claim in the plan has a test id and a benchmark. The measurement runs in three tiers.

| Tier | When | What it answers |
|---|---|---|
| Unit and property | every commit | does the mechanism work on its own |
| Corpus and conformance | every commit | does it behave the same on every target |
| Benchmark | nightly | does the long task get cheaper and cleaner |

The benchmark is the only place a "fewer tokens" claim is allowed to be made. It is a fixed
task (200 steps, 40 files), a fixed grader and a fixed baseline, run nightly, reported as
four numbers: gate failure rate, turns after the first green test, tokens per accepted
patch, and ledger match on the final diff.

---

## Related

- [Folder index](INDEX.md)
