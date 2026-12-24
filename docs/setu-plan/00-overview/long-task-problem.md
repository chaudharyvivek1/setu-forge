# The long-task problem this plan is built for

**Doc ID:** OVR-015 | **Type:** overview | **Owner:** spec-writer-agent

> The long-task problem this plan is built for.

A long task is one where the agent must hold a plan, a codebase and a set of constraints
for 50 to 200 steps. Three things go wrong that a short task never shows.

**Small mistakes accumulate.** A wrong helper name, a missed call site, a condition in the
wrong order: each is small, each compiles, and each is found late, when the change set is
large enough that fixing it costs a re-read of everything it touches.

**The context goes stale.** By step 40 the agent's picture of the repository is a sample
taken at step 5. It edits against a version of the file that no longer exists.

**The task does not stop when it should.** A failed check is treated as a hint rather than a
stop, so a 5% wrong change is carried for 40 more steps.

The plan answers each with a mechanism that is checkable by a tool: the ledger and the
patch gate for half-done edits, the hash-checked summary for drift, and the gates plus the
mistake budget for the third. None of them is a prompt instruction; each has a test in
08-testing and a claim in 06-verification.

The measurable target is stated once and measured once: on the 200-step benchmark, the
gate failure rate per step stays under 4%, and the token cost per accepted patch is 55%
below the baseline.

---

## Related

- [Folder index](INDEX.md)
