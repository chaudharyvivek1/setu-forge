# Setu recovery runbook: what to do when a gate fails

**Doc ID:** GUIDE-002 | **Type:** guide | **Owner:** [WP-150](../setu-plan/07-engineering/workpackages/WP-150.md)

> Symptom, first check, action and stop rule for each failure mode the plan's recovery playbook
> names — grounded in the tooling this repository has today.

This guide is the runbook form of the plan's recovery playbook
([LONG-030](../setu-plan/11-long-tasks/recovery-playbook.md)), which is five steps long on
purpose: "a long list of options is how a recovery turns into scope creep." The five steps are
kept here as they are. What this page adds is one entry per failure mode of the plan's mistake
taxonomy ([LONG-002](../setu-plan/11-long-tasks/mistake-taxonomy.md), twelve classes), because
the playbook says *stop and read the gate result* but not *which gate, and what the result looks
like in this repository*.

It is not specification. The plan in `docs/setu-plan` is; where a guide and the plan disagree,
the plan wins and this page says so.

## The playbook in five steps

Quoted from [the recovery playbook](../setu-plan/11-long-tasks/recovery-playbook.md):

1. Stop. Do not continue to the next step.
2. Read the gate result: which check, which span, which rule.
3. If the fix is mechanical (a type error, a missing import), apply it and re-run the gate.
4. If the fix needs a new decision (a design change, a broken assumption), revert to the
   checkpoint, record the assumption that was wrong, and hand off with the ledger state.
5. If the same gate fails twice on the same cause, spend a mistake-budget unit and escalate.

Step 3 is the one with a loop in it, and step 5 is the one with a limit on the loop. The two
together are the whole of the recovery: a mechanical fix is retried, a decision is not retried
but reverted, and a repeat of the same failure is escalated rather than attempted a third time.

## How to read an entry

Every entry below has the same four parts:

- **Symptom** — what you see when this failure mode is the one you are in.
- **First check** — the one check to run before touching anything, named by its module in `src/`.
- **Action** — what the fix is, and which tool applies it.
- **Stop rule** — when to stop instead of fixing.

Each entry also names the plan page it comes from, and the tooling is named by file so that a
reader can open it. Where this repository has no tooling for the failure mode, the entry says so
in **Known gap** and the gap is repeated in [the list at the end](#known-gaps-failure-modes-with-no-tooling-yet).

## The gates, and what a gate result looks like

A gate is a named check that answers pass or fail with evidence
([LONG-019](../setu-plan/11-long-tasks/verification-gates.md)). In this repository a gate is a
`Gate` — `{ name, run }` — and `runGates(gates)` in `process/gates/runner.ts` runs them in order,
**stops at the first failure**, and reports every gate: the ones it ran with their status, and
the ones after the failure as `"not-run"`. The stop is visible in the data, not only in the
control flow. A gate that throws is a failed gate, not a crashed runner.

| Gate | Module | Name in the report | Passes when | Evidence |
|---|---|---|---|---|
| Compile | `process/gates/compile-gate.ts` | `compile` | the pipeline reports no diagnostic of severity `error` | the distinct error codes, in pass order |
| Affected tests | `process/gates/affected-tests.ts` | `affected-tests` | every test the change can reach passes | one line per affected test |
| Review | `process/gates/review-gate.ts` | `review` | `reviewLedger` answers `pass` | one line per finding |
| Signature freeze | `process/gates/signature-freeze.ts` | `signature-freeze` | no frozen public signature was removed or changed | the removed and changed signatures |

Two things about reading a result are easy to miss:

- the **compile gate** fails on errors only. A warning does not fail it, and the evidence is the
  codes, so `["E3001"]` is a name-resolution error at the reported span — look the code up in
  `docs/diagnostics/`;
- a gate reported **`not-run`** did not pass. It never ran, because an earlier gate stopped the
  run.

The repository's own gate is not one of the four: `bash tools/verify.sh` is the whole-tree
check, and it is what a change to this repository is judged by. It prints `VERIFY PASSED` only
when every step passes. Its steps are: node version; registry in sync with the plan docs; plan
docs (links, index counts, owners); commit identity (skipped when `GITHUB_ACTIONS=1`); the
ledger covers all 150 work packages; typecheck; build; tests; fleet owner check; the diagnostic
style guide and both generated catalogues; and a byte-identical rebuild.

## The stop rule: the mistake budget

The counter is `process/budget/mistake-budget.ts`. The defaults are the plan's: a limit of **3**
failed attempts ([LONG-024](../setu-plan/11-long-tasks/mistake-budget.md)) and an escalation
after **2** repeats of the same gate on the same cause
([LONG-030](../setu-plan/11-long-tasks/recovery-playbook.md)).

- `recordFailure(budget, { step, reason, gate?, cause? })` spends one unit; `recordSuccess`
  resets the streak (the lifetime `spent` is never reset);
- `canContinue(budget)` answers `{ ok, code, reason }`. `code` is `within-budget`,
  `limit-reached` (stop and hand off) or `repeated-failure` (escalate);
- two failures are a repeat only when **both** the gate and the cause are named and equal;
- `remaining(budget)` is the units left; `failedGates(budget)` is the list a handoff report
  starts with.

Three is not a target. It is a stop rule: when it is reached, the task stops with a report of
the failed gates, the diff so far, the ledger state and the assumption log.

## Context drift

*Plan: [LONG-003](../setu-plan/11-long-tasks/drift.md).*

**Symptom.** You are editing against a version of the file that no longer exists: a summary
quotes a signature the file no longer has, or the span you are about to patch does not read the
way you remember it. Nothing has failed to compile — the view is simply older than the file.

**First check.** Re-read the file, and let the hash decide. `detectStaleSummary` and
`summaryCacheLookup` in `process/summary/cache.ts` answer a cache miss with the reason `stale` when
the source hash no longer matches, and `detectStaleSummaries` in `process/summary/stale-detector.ts`
classifies a set of summaries as `fresh`, `stale` or `missing` and plans the recompute. For a
delta instead of a re-read, `IncrementalSession` in `src/incremental/session.ts` is keyed by
content hash, so a query over an unchanged file is reused and one over a changed file is
recomputed. The compiler's own compact view of a module is
`node dist/src/cli.js explain <file>`.

**Action.** Recompute the summary from the file on disk, then re-read the exact span you are
about to change. Never edit from a summary that answered `stale`.

**Stop rule.** If the file differs from what your plan assumed in a way that changes the edit,
this is not drift any more — it is a broken assumption. Stop, and take the *Stale assumption*
entry below: revert to the checkpoint and hand off with the ledger state.

## Stale assumption

*Plan: [LONG-004](../setu-plan/11-long-tasks/stale-assumptions.md),
[LONG-017](../setu-plan/11-long-tasks/assumption-log.md).*

**Symptom.** A sentence you have been treating as true — "this function is pure", "this list is
sorted", "the field is nullable" — is false by step 40. The code still compiles, because the
assumption was never written down as a type.

**First check.** Find the entry in the assumption log. `process/assumptions/log.ts` holds entries
with a status of `open`, `held`, `expired` or `refuted`. `invalidateAssumptions(log,
changedPaths, step)` marks an entry `expired` when a file in its expiry set changed;
`assumptionsDue(log, step)` lists the entries due for a re-check; `canRelyOn(log, id, step)`
answers whether you may rely on one now — it is false for an entry that is not live.

**Action.** Re-check the entry against the file and span it came from, and record the answer:
`runRecheck(log, id, step, check)` runs the check you hand it, `recheckAssumption(log, id, step,
outcome)` records an outcome you already know. The entry ends `held` or `refuted`. If it is
refuted the fix is a decision, not a repair: revert to the checkpoint and record the assumption
that was wrong.

**Stop rule.** An assumption you cannot re-check is a handoff, not a guess. Record it and stop —
do not spend a second gate failure on the same belief.

## Half-done edit

*Plan: [LONG-005](../setu-plan/11-long-tasks/half-done-edits.md),
[LONG-016](../setu-plan/11-long-tasks/progress-ledger.md).*

**Symptom.** A rename applied in two of three places; an import added but the use removed; a
ledger line that says `applied` and no check has run. This is the most expensive class in the
taxonomy, because it looks finished.

**First check.** Two checks, in this order. The compile gate (`process/gates/compile-gate.ts`): a
missed use of a renamed name is `E3001`, a missing import the same, a wrong-typed value `E4001`
or `E4002`. Then the ledger: `node dist/src/cli.js ledger status <ledger-file>` prints the count
of lines in each status and whether the task can report done, and exits 1 when it cannot. The
rule behind it is `canReportDone` in `process/ledger/writer.ts`: false while any line is `applied`
(`LEDGER-APPLIED`).

**Action.** Apply the missing edits, or drop the line with a reason. A line moves to `verified`
only when the named check ran:
`node dist/src/cli.js ledger verify <ledger-file> <id> --check <name>` — the check name must be
the one the line names, or the command exits 1 and changes nothing. New lines are added before
the edit, with `ledger add <ledger-file> --file <path> --check <name> [--span <span>]`.

**Known gap.** The CLI offers `add`, `verify` and `status` only. `markApplied` and `markFailed`
exist in `process/ledger/writer.ts` but have no subcommand, so a line added with `ledger add` is
`planned` and `ledger verify` refuses it (`LEDGER-TRANSITION`: "mark the line applied before it
is verified") until the status is changed in the ledger file by hand.

**Stop rule.** A task does not report completion with a line in `applied`. If the same line
fails its check twice on the same cause, spend the mistake-budget unit and escalate.

## Duplicate helper

*Plan: [LONG-006](../setu-plan/11-long-tasks/duplicate-helpers.md).*

**Symptom.** The same helper written twice — the two copies drift, and a later fix lands in only
one of them. A reviewer sees two functions that look alike; the compiler is happy.

**First check.** `checkDuplicates(ast, source)` in `src/duplicates/check.ts` compares the AST,
not the text: two functions with the same normalised body (names and literals ignored) are
reported as `same-body`, and two whose names have the same shape as `same-name-shape`, each with
both locations. The finding is warning severity.

**Action.** Keep one copy and call it. Where the two copies already differ in behaviour, the
difference is a real bug: write the test that shows it, then collapse the copies.

**Known gap.** The check is a library module with its own tests and nothing in the compiler
pipeline or the CLI calls it: `setuc check` does not report duplicates, and the code it would
report (`W1050`) has no page in the plan's diagnostic catalogue yet. Run `checkDuplicates`
directly over the lowered AST until the pass is wired in.

**Stop rule.** If collapsing the copies changes behaviour that no test covers, stop — that is a
*Silent behaviour change*, not a cleanup. Record the test you need first.

## Forgotten constraint

*Plan: [LONG-007](../setu-plan/11-long-tasks/forgotten-constraints.md).*

**Symptom.** A constraint stated at the start of the task — "do not change the public API", "keep
the function pure", "this file is generated" — was broken at step 30 and nobody noticed, because
it was a sentence in a prompt and not a check.

**First check.** The pin log in `src/constraints/pin.ts`. A pin has a status of `pinned`,
`violated` or `waived` and names what enforces it; `unenforcedPins(log)` lists the pins with no
check at all, `whatEnforces(log, id)` and `enforcementOf(log, id)` say what a given pin is
enforced by, and `checkChangeAgainstPins(log, change)` answers a change with findings coded
`CONSTRAINT-UNENFORCED`, `CONSTRAINT-ENFORCEMENT-MISSING`, `CONSTRAINT-ENFORCEMENT-FAILED`,
`CONSTRAINT-ENFORCEMENT-NOT-RUN` or `CONSTRAINT-VIOLATED`. For the API-freeze constraint
specifically, the check is the signature-freeze gate: `buildSignatureBaseline(source)` freezes
the exported signature list, `compareSignatureBaselines(baseline, newSource)` answers
removed/changed/added, and `createSignatureFreezeGate` fails the run when a frozen signature was
removed or changed. An *added* signature is allowed and still reported.

**Action.** Run the enforcement the pin names and record the observation. If the pin names no
check, it is a review item, not a constraint: `markPinViolated(log, id, violation)` if it broke,
`waivePin(log, id, reason)` if the break was intended, `repinPin(log, id)` if the constraint
still holds after the change.

**Stop rule.** A constraint with no check cannot be enforced by CI, only by a reviewer. If you
cannot name a check for it, stop and hand off with the pin log; do not let a pin stay
unenforced and claim the constraint was held.

## Scope creep

*Plan: [LONG-008](../setu-plan/11-long-tasks/scope-creep.md),
[LONG-020](../setu-plan/11-long-tasks/patch-review-gate.md).*

**Symptom.** The diff contains a change nobody asked for: a reformatted block, a renamed
variable, a "small cleanup". It costs review time and hides the real change.

**First check.** The review gate: `createReviewGate({ ledger, diff })` in
`process/gates/review-gate.ts` applies `reviewLedger(ledger, diff)` from `process/ledger/review-gate.ts`
and answers a verdict of `pass` or `review-required`. The findings have exactly two kinds:
`unmatched-ledger-line` (a line of the ledger that matches no change — planned and never
applied) and `unplanned-change` (a change that maps to no line of the ledger). The report's
`counts` carry `ledgerLines`, `matchedLines`, `changedFiles`, `unmatchedLedgerLines` and
`unplannedChanges`. The verdict is reproducible: `recordReviewVerdict` writes it to a small JSON
record, `renderReviewVerdict` and `parseReviewVerdict` round-trip it.

**Action.** For each finding, either add the change to the ledger with a reason, or revert it.
The gate runs on the diff, so it cannot be talked out of a change.

**Known gap.** The plan's measurable version of this is a ratio — "a ratio below 0.6 means the
patch does more than it says". The gate reports the counts above and no ratio, so read
`matchedLines / ledgerLines` and `matchedLines / changedFiles` off the counts yourself.

**Stop rule.** A change you cannot put a ledger line under is out of scope. If reverting it would
break the build, stop and hand off — do not keep it and widen the ledger to cover it.

## Hallucinated API

*Plan: [LONG-009](../setu-plan/11-long-tasks/hallucinated-api.md).*

**Symptom.** A call to a function that does not exist, or that exists with another signature.
This is the cheapest class to catch: the compiler is the detector.

**First check.** The compile gate's evidence. `E3001` is name resolution — no such name in
scope, and the message lists the closest names, because a near-miss spelling is the usual cause.
`E4005` is arity, `E4004` a type mismatch at the call. Run the same check by hand with
`node dist/src/cli.js check <file>`; an analysis error is printed and counted, and only `check`
exits 1 on it.

**Action.** This is the mechanical fix of playbook step 3: correct the name or the argument
list and re-run the gate. Do not add a stub to make the name resolve.

**Stop rule.** The same gate failing twice on the same cause is a repeat — spend the budget unit
and escalate (`canContinue` answers `repeated-failure`). A second guess at the name is not a
second attempt worth the unit.

## Silent behaviour change

*Plan: [LONG-010](../setu-plan/11-long-tasks/silent-behaviour-change.md).*

**Symptom.** A rewrite that compiles, passes the existing tests, and does something else on an
input nobody tested — a condition reordered, a branch widened. The compiler cannot catch this
one by type.

**First check.** Is there a contract or a property test on the function? `checkContracts` in
`src/contracts/check.ts` turns `requires`/`ensures` clauses into proof obligations at the call
sites and the returns, and classifies each as `trivial`, `violated` or `needs-proof`. A
violated obligation is the finding you are looking for; a `needs-proof` one is a warning that the
contract did not decide anything.

**Action.** A rewrite is accepted only when one of the three is present: a contract, a property
test written before the rewrite, or a review of the diff against the spec sentence. If none of
the three is there, write the test first, or revert to the checkpoint.

**Known gaps.** `checkContracts` is a library module: `setuc check` does not run it, and two of
the codes it would report (`E5021` for a violated clause and `W1046` for an unprovable
obligation) have no page in the plan's diagnostic catalogue yet — only `W1029` (a contract that
is trivially true) does. There is also no property-test runner in this repository: `std.prop` is
planned, not implemented, so the "property test" leg of the rule is a test you write in the
conformance corpus by hand.

**Stop rule.** No contract, no property test, no review — the change is not accepted. Stop and
revert rather than argue that the diff is obviously equivalent.

## Stale cache

*Plan: [LONG-011](../setu-plan/11-long-tasks/stale-cache.md),
[LONG-027](../setu-plan/11-long-tasks/stale-summary-detector.md).*

**Symptom.** A cache hit on an entry that describes an older version of the file: a summary that
quotes a signature that has changed, a rebuilt artifact that was not rebuilt.

**First check.** The cache lookup's own reason. A summary cache lookup in `process/summary/cache.ts`
misses with one of `missing`, `corrupt`, `stale` or `schema-mismatch`; `stale` means the content
hash no longer matches, and the entry is refused rather than used. `contentHash` and
`summaryHash` are computed from the content, not from a path or a timestamp, which is what makes
the miss reliable.

**Action.** Recompute and replace the entry. Do not "refresh" a cache by touching a timestamp,
and do not silence a `schema-mismatch` by editing the cache file: that is a version change, not
a stale entry.

**Stop rule.** If the hash matched and the content is still wrong, the key is wrong — that is a
bug in the cache, not a stale entry. Stop and report it instead of recomputing around it.

## Wrong file

*Plan: [LONG-012](../setu-plan/11-long-tasks/wrong-file.md).*

**Symptom.** An edit landed in a file with the same basename, in a generated copy instead of the
source, or behind a symlink. The edit itself is fine; the path is not.

**First check.** The review gate's `unplanned-change` findings: a change to a file no ledger
line names is a finding, and `normalizeRepoPath` in `process/ledger/review-gate.ts` is the path form
the gate compares — it drops the empty and `.` segments and turns a backslash into a slash, so
two spellings of the same path compare equal. The ledger line names the file, so the ledger is
the check.

**Action.** Revert the edit to the wrong path and re-apply it on the path the ledger names. If
the right path is genuinely a different file, add a ledger line for it rather than editing the
ledger line.

**Known gap.** The plan has the patch gate refuse a write to a generated file or outside the
package root. Nothing in this repository does that today: the review gate compares a diff
against the ledger, and there is no path check that refuses a write before the edit lands. The
ledger and the diff are the only defence.

**Stop rule.** If you cannot tell which of two same-named files is the source, stop. Editing
both is scope creep with a compile error attached.

## Missed edge case

*Plan: [LONG-013](../setu-plan/11-long-tasks/missed-edge-case.md).*

**Symptom.** The code is right on the input you tested and wrong on the empty list, zero, the
maximum value, a unicode string, a missing field.

**First check.** Two things. For the structural case, `checkExhaustiveness` in
`src/exhaustiveness/check.ts` — a `match` that does not cover its cases. For the behavioural
case, the edge-case corpus: `tests/fixtures/corpus/edge/` holds 60 cases, each a `<id>.setu`
source and a `<id>.expected.json` expectation, and `tests/conformance/corpus-edge.test.ts` runs
them. A case is a `run` (the program is compiled and executed; stdout and exit code must match)
or a `reject` (the compile must report the listed diagnostic codes).

**Action.** Add the failing input as a case: two files in the corpus directory, and the runner
reports a failure under the case id. A bug fixed once must not come back, so the case stays.

**Known gap.** `checkExhaustiveness` is a library module — `setuc check` does not run it today,
so a non-exhaustive `match` is not reported by the CLI. The corpus is real and runs in
`npm test`; the plan's rule that a property test is generated from the corpus for every patch is
not implemented (there is no property-test runner).

**Stop rule.** A case that fails and that you cannot fix inside the current step is a handoff,
not a new case: stop and record it in the ledger, rather than narrowing the expectation.

## Budget overrun

*Plan: [LONG-014](../setu-plan/11-long-tasks/budget-overrun.md),
[LONG-023](../setu-plan/11-long-tasks/context-budget.md).*

**Symptom.** The task is running out of budget — tokens, calls or wall time — before it has a
result. This is worse than a failed gate, because the work is lost unless the state was written
down.

**First check.** `canContinue(budget)` in `process/budget/mistake-budget.ts` and `remaining(budget)`:
the stop rule is `limit-reached` after 3 failed attempts, and `repeated-failure` after 2 repeats
of the same gate on the same cause. Then the checkpoint: `resume(checkpoints, state)` in
`process/checkpoint/resume.ts` takes the checkpoint list and the tree as it is now (path to content
hash) and answers a `ResumePlan` — the checkpoint to resume from, its `ledger`, `assumptions`,
`nextStep`, `lastGreenTest` and recorded effect answers, plus the files that are `unchanged`
(skip), `changed` (re-check) or `missing`. A checkpoint whose files all still match is *fresh*
and is resumed from; a stale one is passed over and the next one down is tried.

**Action.** Stop at the step boundary and write the handoff, not a partial edit. The handoff is
`makeHandoff` in `process/handoff/build.ts` — goal, ledger summary, assumption log, checkpoint, last
gate result, next step — and it is capped: `HANDOFF_MAX_BYTES` in `process/handoff/payload.ts` is
6,000 bytes, the plan's 1,500 tokens at four bytes per token, and a payload over the cap is
refused. `resumeSession(text)` in `process/handoff/resume.ts` rebuilds the context for the next
session.

**Known gap.** The mistake budget counts failed gates. There is no guard on tokens, calls or
wall time at a step boundary in this repository: `process/fleet/budget.ts` parses the per-agent
budget strings declared in `agents/registry.json` and computes group defaults, which is a
policy reader and not a runtime stop. So the token and time half of LONG-014 is not enforced by
tooling here — the checkpoint is what saves the work.

**Stop rule.** When `canContinue` answers `limit-reached` or `repeated-failure`, the task stops
with the report — failed gates, diff so far, ledger state, assumption log — and a human reads
it. Do not resume on the same budget.

## Known gaps: failure modes with no tooling yet

Collected in one place, so a reader can see what this runbook can point at and what it cannot.
Each of these is a plan page with a design and a module with tests, but no check a task can run
today:

| Failure mode | What exists | What is missing |
|---|---|---|
| Duplicate helper | `checkDuplicates` in `src/duplicates/check.ts` | not wired into the compiler pipeline or the CLI; the code it reports (`W1050`) has no plan diagnostic page |
| Silent behaviour change | `checkContracts` in `src/contracts/check.ts`; the conformance corpus | not run by `setuc check`; no property-test runner (`std.prop` is planned); `E5021` and `W1046` have no plan diagnostic page |
| Missed edge case | `checkExhaustiveness` in `src/exhaustiveness/check.ts`; 60 corpus cases in `tests/fixtures/corpus/edge` | exhaustiveness is not run by `setuc check`; no generated property tests from the corpus |
| Wrong file | the ledger, and the review gate's `unplanned-change` finding | no path check that refuses a write to a generated file or outside the package root |
| Scope creep | the review gate's counts | no ledger-to-changed ratio, so the plan's 0.6 threshold is a number to compute by hand |
| Half-done edit | `markApplied` / `markFailed` in `process/ledger/writer.ts` | no CLI subcommand for the `applied` and `failed` transitions |
| Budget overrun | the mistake budget (failed gates), the checkpoint, the handoff | no token, call or wall-time guard at the step boundary |
| Failure replay | the checkpoint records effect answers (`clock`, `randomness`, `tools`) and `resume` hands them back | no replay runner: nothing re-runs a failed run from its checkpoint with those answers |

The gates themselves — compile, affected tests, review, signature freeze — are in `process/gates/`
and are not called by the CLI either: they are built by a caller, as `runGates([...])`. The
whole-tree check this repository runs on itself is `bash tools/verify.sh`.

## Related

- [Recovery playbook](../setu-plan/11-long-tasks/recovery-playbook.md) — the five steps this page expands
- [The twelve mistake classes of a long task](../setu-plan/11-long-tasks/mistake-taxonomy.md)
- [Verification gates at each step boundary](../setu-plan/11-long-tasks/verification-gates.md)
- [The mistake budget and escalation](../setu-plan/11-long-tasks/mistake-budget.md)
- [The progress ledger](../setu-plan/11-long-tasks/progress-ledger.md)
- [Checkpointing: what a checkpoint contains](../setu-plan/11-long-tasks/checkpointing.md)
- [Session handoff: starting a fresh session cleanly](../setu-plan/11-long-tasks/session-handoff.md)
- [Guides index](README.md)
- [Pitfalls by construct](pitfalls.md)
